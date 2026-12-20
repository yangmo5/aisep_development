// space/drafting/draft-runner.mjs — 真实 LLM 起草运行器（LLM-CONTRACT §5）。
//
// 职责：调用 modelClient.chat（真实模型或注入的 fake client）→ 解析 JSON（允许
// ```json 围栏）→ validateDraft → compileDraft → validateCompiledSpace 确定性门禁。
// 失败进入修复回合（最多 maxAttempts 轮，总调用 ≤ maxAttempts），把确定性诊断回喂
// 给模型；全部失败返回 ok:false 且**不返回可安装 space**。模型输出永远只是草稿，
// 不会被当作确认。
import {createHash} from 'node:crypto';

import {canonicalHash} from '../../identity.mjs';
import {checkCancellation, isFlashHigh} from '../agents/workflow/model-policy.mjs';
import {compileDraft} from './draft-compiler.mjs';
import {validateDraft, splitInputClauses} from './draft-schema.mjs';
import {assembleDraftInput} from './draft-source-assembly.mjs';
import {checkCanonicalNarrative, normalizeNarrativeGate, partitionCanonicalNarrativeDiagnostics, sanitizeNarrativeTranslations} from './draft-language.mjs';
import {validateCompiledSpace} from './draft-gate.mjs';
import {PROMPT_VERSION, assembledDraftForRepair, buildDraftMessages} from './draft-prompt.mjs';
import {finalizeGeneratedDraft} from './draft-generation-finalize.mjs';
import {resolveProfile} from '../templates/odoo-profiles.mjs';
import {trustedSourceMap} from '../hci/conversation-sources.mjs';
import {modelJsonFailureContext, formatModelJsonFailure} from '../model-json-diagnostics.mjs';

export const DRAFT_RUN_SCHEMA = 'aisep-rdl-space-draft-run/1';
export const MAX_ATTEMPTS = 3;
// One wall-clock allowance covers the initial draft and at most two repairs.
// Explicit timeoutMs still controls callers with a shorter deadline.
export const DEFAULT_TIMEOUT_MS = 600000;
export const DEFAULT_TEMPERATURE = 0.1;
export const DEFAULT_MAX_TEXT_CHARS = 20000;
export const DEFAULT_MAX_RESPONSE_CHARS = 60000;

const repairableSections = new Set(['title', 'summary', 'domain', 'scope', 'entities', 'roles', 'policyFacts', 'capabilities',
  'actions', 'invariants', 'holes', 'knowledge', 'queries', 'scenarios', 'trajectory', 'qualities', 'presentation', 'notes', 'clauseKinds', 'sliceBindings', 'presentationTranslations']);

const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

const sha256 = value => createHash('sha256').update(String(value), 'utf8').digest('hex');

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// ---------------------------------------------------------------------------
// 响应解析、确定性 JSON 修复与用量归一。
// ---------------------------------------------------------------------------
//
// P5-1（task-40）：真实生成中 LLM 偶发在深层结构输出非法 JSON（p4 公开集 2/30 失败，
// 典型报错 "Expected ',' or '}' after property value"）。原实现只尝试围栏/首尾花括号切片，
// 失败即回喂模型整段重写，3 轮仍可能复现。这里增加**确定性修复**（不猜测业务内容）：
//   - 去掉围栏/BOM/零宽字符/前后散文与 JSON 注释；
//   - 字符串内裸换行/制表符/控制字符转义；
//   - 未转义的内部双引号按“下一个非空字符是 , } ] : 才算闭合”启发式转义；
//   - 尾逗号、未加引号的 key、Python 字面量 True/False/None、被截断的字符串/括号补齐。
// 修复只改变文本语法，不改写任何字符串内容；修复后仍必须过 validateDraft 逐字来源等门禁
// （错误修复会 fail-closed，不会被当作合法草稿）。
const IDENTIFIER_START = /[A-Za-z_$]/;
const IDENTIFIER_CHAR = /[A-Za-z0-9_$]/;
const PYTHON_LITERALS = Object.freeze({True: 'true', False: 'false', None: 'null'});

function lastSignificantChar(buffer) {
  for (let index = buffer.length - 1; index >= 0; index -= 1) {
    const char = buffer[index];
    if (char === ' ' || char === '\n' || char === '\t' || char === '\r') continue;
    return char;
  }
  return '';
}

function nextNonSpace(input, index) {
  let cursor = index;
  while (cursor < input.length && /\s/.test(input[cursor])) cursor += 1;
  return cursor < input.length ? input[cursor] : '';
}

/**
 * 对一段近似 JSON 文本做确定性语法修复。纯函数；只修正结构字符，不重写字符串内容。
 * @param {string} input
 * @returns {string}
 */
export function repairModelJsonText(input) {
  const source = String(input ?? '');
  let text = source.replace(/^\uFEFF/, '').replace(/[\u200B-\u200D\u2060]/g, '');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced && fenced[1]) text = fenced[1].trim();
  else {
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    if (first >= 0 && last > first) text = text.slice(first, last + 1);
  }
  const stack = [];
  let out = '';
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) { out += char; escaped = false; continue; }
      if (char === '\\') { out += char; escaped = true; continue; }
      if (char === '"') {
        const next = nextNonSpace(text, index + 1);
        // 只有后面紧跟结构字符/EOF 才视为字符串闭合；否则是文本里未转义的引号。
        if (next === '' || next === ',' || next === '}' || next === ']' || next === ':') {
          out += '"';
          inString = false;
        } else {
          out += '\\"';
        }
        continue;
      }
      if (char === '\n') { out += '\\n'; continue; }
      if (char === '\r') { out += '\\r'; continue; }
      if (char === '\t') { out += '\\t'; continue; }
      if (char.charCodeAt(0) < 0x20) { out += '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'); continue; }
      out += char;
      continue;
    }
    if (char === '"') { inString = true; out += char; continue; }
    if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      out += '\n';
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index += 1;
      index += 1;
      continue;
    }
    if (char === '\r') continue;
    if (char === ',') {
      const next = nextNonSpace(text, index + 1);
      if (next === '}' || next === ']') continue; // 尾逗号
      out += char;
      continue;
    }
    if (char === '}' || char === ']') {
      const want = char === '}' ? '{' : '[';
      if (stack.length && stack[stack.length - 1] === want) { stack.pop(); out += char; }
      else {
        const target = stack.lastIndexOf(want);
        if (target >= 0) {
          while (stack.length - 1 > target) { const open = stack.pop(); out += open === '{' ? '}' : ']'; }
          stack.pop();
          out += char;
        }
      }
      continue;
    }
    if (char === '{' || char === '[') { stack.push(char); out += char; continue; }
    if (IDENTIFIER_START.test(char)) {
      let cursor = index;
      while (cursor < text.length && IDENTIFIER_CHAR.test(text[cursor])) cursor += 1;
      const word = text.slice(index, cursor);
      const after = nextNonSpace(text, cursor);
      const last = lastSignificantChar(out);
      if (after === ':' && (last === '{' || last === ',' || last === '')) {
        out += '"' + word + '"';
        index = cursor - 1;
        continue;
      }
      if (Object.hasOwn(PYTHON_LITERALS, word) && (after === ',' || after === '}' || after === ']' || after === '')) {
        out += PYTHON_LITERALS[word];
        index = cursor - 1;
        continue;
      }
      out += word;
      index = cursor - 1;
      continue;
    }
    out += char;
  }
  if (inString) out += '"';
  while (stack.length) { const open = stack.pop(); out += open === '{' ? '}' : ']'; }
  return out;
}

function tryParseJsonObject(candidate) {
  try {
    const value = JSON.parse(candidate);
    return {ok: true, value, message: null};
  } catch (error) {
    return {ok: false, value: null, message: `JSON parsing failed: ${String(error?.message ?? error)}`};
  }
}

function errorPositionOf(message) {
  const match = /at position (\d+)/.exec(String(message ?? ''));
  return match ? Number(match[1]) : -1;
}

function isObjectJson(value) {
  return isPlainObject(value);
}

/**
 * 结构性修复（P5-1）：LLM 偶发把对象/数组的闭合符嵌套错（括号数平衡但层级错误，例如
 * `[{...}}]`），单纯括号补齐无法修复，但“删除错误位置的一个多余 `}`/`]`/`,`”通常可解。
 * 以解析错误位置为窗口做**有界、确定性**的单/双删除搜索；只在语法修复后仍失败时使用。
 * @returns {{text:string, deletions:number}|null}
 */
export function searchStructuralJsonRepair(input, {maxDeletions = 2, windowBefore = 100, windowAfter = 20, maxCandidates = 1200} = {}) {
  const source = String(input ?? '');
  // P6（task-65）：先尝试**原文**结构删除（原文删 1 个多余 { / } / 引号常可直接解析），再尝试
  // 语法修复后的文本（处理尾逗号/字符串引号）。修复后的候选必须 JSON.parse + draft schema 才采用。
  const bases = [source];
  const syntaxRepaired = repairModelJsonText(source);
  if (syntaxRepaired && syntaxRepaired !== source) bases.push(syntaxRepaired);
  for (const base of bases) {
    let frontier = [base];
    const attempted = new Set();
    for (let round = 1; round <= maxDeletions + 1; round += 1) {
      // 阶段 1：先测试**全部** frontier 候选（不可先展开前面的候选耗尽预算，导致后面的
      // 单次删除解永远轮不到——ACC-03 attempt2 曾因交错展开 + maxCandidates 截断而漏解）。
      for (const candidate of frontier) {
        const variants = [candidate];
        const repairedVariant = repairModelJsonText(candidate);
        if (repairedVariant && repairedVariant !== candidate) variants.push(repairedVariant);
        for (const text of variants) {
          if (attempted.has(text)) continue;
          attempted.add(text);
          const outcome = tryParseJsonObject(text);
          if (outcome.ok && isObjectJson(outcome.value)) return {text, deletions: round - 1};
        }
      }
      // 阶段 2：对解析失败的候选做有界单字符删除，生成下一轮搜索空间。
      const next = [];
      for (const candidate of frontier) {
        const variants = [candidate];
        const repairedVariant = repairModelJsonText(candidate);
        if (repairedVariant && repairedVariant !== candidate) variants.push(repairedVariant);
        for (const text of variants) {
          const outcome = tryParseJsonObject(text);
          if (outcome.ok) continue;
          const position = errorPositionOf(outcome.message);
          const anchor = position >= 0 ? position : text.length - 1;
          const start = Math.max(0, anchor - windowBefore);
          const end = Math.min(text.length - 1, anchor + windowAfter);
          for (let index = start; index <= end; index += 1) {
            const char = text[index];
            // P6（task-65）：除多余 }/]/，也允许删除解析错误窗口内的多余 { 与引号（LLM 常把对象
            // 起始符或引号重复）；所有候选仍必须 JSON.parse + draft schema 通过，修复在 manifest 记账。
            if (char !== '}' && char !== ']' && char !== ',' && char !== '{' && char !== '"') continue;
            next.push(text.slice(0, index) + text.slice(index + 1));
            if (next.length >= maxCandidates) break;
          }
          if (next.length >= maxCandidates) break;
        }
        if (next.length >= maxCandidates) break;
      }
      if (!next.length) break;
      frontier = next;
    }
  }
  return null;
}

/**
 * 尾部多余文档修复（P5-9）：LLM 偶发在完整 JSON 对象后再输出一段散文/第二个对象。
 * 扫描字符串外的括号平衡点，尝试“截断到第一个完整顶层对象”；只在严格/语法/结构修复都失败时使用。
 * @returns {string|null}
 */
export function repairTrailingJsonDocument(input) {
  const text = String(input ?? '');
  const first = text.indexOf('{');
  if (first < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = first; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0 && char === '}' && text.slice(index + 1).trim().length > 0) {
        return text.slice(0, index + 1);
      }
      if (depth < 0) return null;
    }
  }
  return null;
}

/**
 * Parse a model response into a JSON object. Tolerates Markdown JSON fences,
 * leading/trailing prose, and (P5-1) 常见 LLM JSON 语法错误；任何修复结果仍必须被
 * validateDraft 的确定性门禁接受，才可能成为草稿。Never returns a non-object JSON value.
 * @returns {{ok:boolean, value:object|null, message:string|null, failure?:object, repaired?:boolean, repairMethod?:'syntax'|'structural-delete', deletions?:number}}
 */
export function parseModelJson(content) {
  if (typeof content !== 'string') return {ok: false, message: 'The model response is not text', value: null};
  const trimmed = content.trim();
  if (!trimmed) return {ok: false, message: 'The model response is empty', value: null};
  const trimmedStart = content.length - content.trimStart().length;
  const candidates = [{text: trimmed, kind: 'trimmed', start: trimmedStart}];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1]) {
    const captureStart = fenced.index + fenced[0].length - 3 - fenced[1].length;
    const leading = fenced[1].length - fenced[1].trimStart().length;
    candidates.push({text: fenced[1].trim(), kind: 'fenced', start: trimmedStart + captureStart + leading});
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push({text: trimmed.slice(first, last + 1), kind: 'object-slice', start: trimmedStart + first});
  let untouchedFailure = null;
  const attempted = new Set();
  for (const {text: candidate, kind, start} of candidates) {
    if (attempted.has(candidate)) continue;
    attempted.add(candidate);
    const exact = tryParseJsonObject(candidate);
    if (exact.ok && isObjectJson(exact.value)) return {ok: true, value: exact.value, message: null, repaired: false};
    const message = exact.ok ? 'The model JSON output is not an object' : exact.message;
    const jsonBearing = /^[{\[]/.test(candidate);
    if (!untouchedFailure || (!untouchedFailure.jsonBearing && jsonBearing)) {
      untouchedFailure = {message, jsonBearing, context: modelJsonFailureContext(candidate, message, {candidateKind: kind, candidateStart: start})};
    }
  }
  for (const {text: candidate} of candidates) {
    const repaired = repairModelJsonText(candidate);
    const variants = [repaired];
    // 最后手段：把中文弯引号 “ ” 当作结构性双引号（常见于中文模型输出）；只在仍无法解析时尝试。
    if (typeof repaired === 'string' && repaired.includes('\u201C')) variants.push(repairModelJsonText(repaired.replace(/[\u201C\u201D]/g, '"')));
    for (const variant of variants) {
      if (!variant || attempted.has(variant)) continue;
      attempted.add(variant);
      const outcome = tryParseJsonObject(variant);
      if (outcome.ok && isObjectJson(outcome.value)) return {ok: true, value: outcome.value, message: null, repaired: true, repairMethod: 'syntax'};
    }
  }
  // 最后手段：括号层级错位（数平衡但嵌套错误）——有界删除多余 }/]/，再按语法修复重试。
  for (const {text: candidate} of candidates) {
    const structural = searchStructuralJsonRepair(candidate);
    if (!structural) continue;
    const outcome = tryParseJsonObject(structural.text);
    if (outcome.ok && isObjectJson(outcome.value)) {
      return {ok: true, value: outcome.value, message: null, repaired: true, repairMethod: 'structural-delete', deletions: structural.deletions};
    }
  }
  // 尾部多余文档（完整对象后跟第二段 JSON/散文）：截断到第一个完整顶层对象。
  // 同时尝试“语法修复后的文本”（部分错误只在修复后才表现为尾部多余文档）。
  for (const {text: candidate} of candidates) {
    for (const source of [candidate, repairModelJsonText(candidate)]) {
      const trailing = repairTrailingJsonDocument(source);
      if (!trailing) continue;
      const direct = tryParseJsonObject(trailing);
      if (direct.ok && isObjectJson(direct.value)) {
        return {ok: true, value: direct.value, message: null, repaired: true, repairMethod: 'trailing-document'};
      }
      const repairedTrailing = repairModelJsonText(trailing);
      const outcome = tryParseJsonObject(repairedTrailing);
      if (outcome.ok && isObjectJson(outcome.value)) {
        return {ok: true, value: outcome.value, message: null, repaired: true, repairMethod: 'trailing-document'};
      }
    }
  }
  return {ok: false, message: formatModelJsonFailure(untouchedFailure.message, untouchedFailure.context),
    failure: untouchedFailure.context, value: null, repaired: false};
}

function firstFinite(...values) {
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  return null;
}

/** 用量归一：只读取响应真实字段；未知保持 null，零不伪造。 */
export function normalizeUsage(usage) {
  if (!isPlainObject(usage)) return {promptTokens: null, completionTokens: null, totalTokens: null};
  return {
    promptTokens: firstFinite(usage.prompt_tokens, usage.input_tokens),
    completionTokens: firstFinite(usage.completion_tokens, usage.output_tokens),
    totalTokens: firstFinite(usage.total_tokens),
  };
}

function emptyUsage() {
  return {promptTokens: null, completionTokens: null, totalTokens: null};
}

function aggregateUsage(entries) {
  const total = emptyUsage();
  for (const entry of entries) {
    const usage = entry?.usage ?? null;
    if (!usage) continue;
    for (const key of ['promptTokens', 'completionTokens', 'totalTokens']) {
      if (typeof usage[key] === 'number' && Number.isFinite(usage[key])) total[key] = (total[key] ?? 0) + usage[key];
    }
  }
  return total;
}

function normalizeDiagnostics(list, fallbackCode = 'DRAFT_VALIDATION_FAILED') {
  const diagnostics = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item) continue;
    diagnostics.push({
      code: typeof item.code === 'string' && item.code ? item.code : fallbackCode,
      message: typeof item.message === 'string' ? item.message : String(item.message ?? ''),
      ...(typeof item.rawMessage === 'string' ? {rawMessage:item.rawMessage} : {}),
      path: typeof item.path === 'string' ? item.path : '',
      ...(typeof item.objectId === 'string' && item.objectId ? {objectId: item.objectId} : {}),
    });
  }
  return diagnostics;
}

function summarizeGate(gate, compiled) {
  const warnings = normalizeDiagnostics([
    ...(Array.isArray(compiled?.warnings) ? compiled.warnings : []),
    ...(Array.isArray(gate?.warnings) ? gate.warnings : []),
  ], 'DRAFT_WARNING');
  const candidates = isPlainObject(gate?.candidates) ? {...gate.candidates} : {status: 'unknown', total: 0, valid: 0};
  const obligations = isPlainObject(gate?.obligations)
    ? {total: gate.obligations.total ?? (gate.obligations.ids ?? []).length, ids: [...(gate.obligations.ids ?? [])]}
    : {total: 0, ids: []};
  const smoke = isPlainObject(gate?.smoke)
    ? {ok: gate.smoke.ok === true, steps: (gate.smoke.steps ?? []).map(step => ({id: step.id, status: step.status}))}
    : {ok: false, steps: []};
  return {
    ok: gate?.ok === true,
    diagnostics: normalizeDiagnostics(gate?.diagnostics),
    warnings,
    candidates,
    obligations,
    smoke,
  };
}

function normalizeSelection(selection) {
  const source = isPlainObject(selection) ? selection : {};
  const normalized = {};
  for (const key of ['provider', 'model', 'reasoningEffort']) {
    if (typeof source[key] === 'string' && source[key]) normalized[key] = source[key];
  }
  return normalized;
}

function resolvedModelMeta(selection, modelClient) {
  const defaultSelection = isPlainObject(modelClient?.defaultSelection) ? modelClient.defaultSelection : {};
  return {
    provider: selection.provider ?? defaultSelection.provider ?? (typeof modelClient?.provider === 'string' ? modelClient.provider : null),
    model: selection.model ?? defaultSelection.model ?? (typeof modelClient?.model === 'string' ? modelClient.model : null),
  };
}

function isModelTimeout(error) {
  return Boolean(error && ['timeout', 'MODEL_TIMEOUT', 'ETIMEDOUT'].includes(error.code)
    || (error && (error.name === 'AbortError' || error.code === 'aborted' || error.name === 'TimeoutError')));
}

function blockerForFailure(stage, diagnostics, gate) {
  if (stage === 'request') {
    return diagnostics.some(item => item.code === 'MODEL_TIMEOUT')
      ? {code: 'MODEL_TIMEOUT', message: 'The model request timed out before a verifiable draft was received.'}
      : {code: 'MODEL_REQUEST_FAILED', message: 'The model request failed before a verifiable draft was received.'};
  }
  if (stage === 'parse') return {code: 'DRAFT_JSON_INVALID', message: 'The model output is not a valid JSON object.'};
  if (stage === 'schema') {
    const sourceCode = diagnostics.find(item => typeof item.code === 'string' && item.code.startsWith('DRAFT_SOURCE'));
    if (sourceCode) return {code: 'DRAFT_SCHEMA_INVALID', message: `The draft failed verbatim source, clause or coverage validation (${sourceCode.code}).`};
    return {code: 'DRAFT_SCHEMA_INVALID', message: 'The draft failed domain draft schema validation.'};
  }
  if (stage === 'compile') return {code: 'DRAFT_COMPILE_FAILED', message: 'The draft could not compile into a complete requirement space.'};
  const candidateStatus = gate?.candidates?.status ?? null;
  if (candidateStatus === 'unknown') return {code: 'DRAFT_BUDGET_EXCEEDED', message: 'Candidate enumeration exceeded its budget, so deterministic validation could not finish.'};
  return {code: 'DRAFT_VALIDATION_FAILED', message: 'The draft failed deterministic type, candidate, trajectory or closure validation.'};
}

function terminalReport({textHash, draft, validation, attempts, meta, blockers}) {
  let draftHash = null;
  if (draft && isPlainObject(draft)) {
    try {
      draftHash = canonicalHash(draft);
    } catch {
      draftHash = null;
    }
  }
  return {
    schema: DRAFT_RUN_SCHEMA,
    ok: false,
    textHash,
    draft: draft ?? null,
    draftHash,
    space: null,
    validation: validation ?? null,
    attempts,
    meta,
    blockers,
  };
}

/**
 * 起草入口（LLM-CONTRACT §5）。
 *
 * @param {object} options
 *   text 用户业务原话（1..maxTextChars）
 *   modelClient 具备 .chat(messages, tools, options) 的客户端（真实或 fake）
 *   selection {provider?, model?, reasoningEffort?}
 *   now () => ISO string
 *   maxAttempts 1..3
 *   timeoutMs 总预算（毫秒）
 *   draftResponseAdapter optional internal message builder and response decoder.
 *   Decodes only after request and response checks. Returns {ok: true, value}
 *   or {ok: false, diagnostics} before all native draft validation gates.
 */
export async function runDrafting({
  text,
  modelClient,
  selection = {},
  now = () => new Date().toISOString(),
  maxAttempts = MAX_ATTEMPTS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxTokens: requestedMaxTokens,
  signal,
  temperature = DEFAULT_TEMPERATURE,
  maxTextChars = DEFAULT_MAX_TEXT_CHARS,
  maxResponseChars = DEFAULT_MAX_RESPONSE_CHARS,
  requireProposedAssignment = false,
  compactRecovery = false,
  draftRecovery = null,
  draftResponseAdapter = null,
  sliceContext = null,
  normContext = null,
  profileId = null,
  sourceBundle = null,
  canonicalNarrative = false,
  narrativeGate = 'strict',
} = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    throw fail('DRAFT_INPUT_INVALID', 'drafting requires non-empty business text');
  }
  if (text.length > maxTextChars) {
    throw fail('DRAFT_INPUT_INVALID', `The original business wording exceeds the ${maxTextChars} character limit.`, {maxTextChars, length: text.length});
  }
  if (!modelClient || typeof modelClient.chat !== 'function') {
    throw fail('MODEL_NOT_CONFIGURED', 'Configure a model before drafting.');
  }
  // Strict stays the low-level default; only an explicit advisory gate downgrades the
  // natural-language narrative diagnostics to non-blocking warnings.
  const narrativeGateMode = normalizeNarrativeGate(narrativeGate);
  const narrativeWarningKey = item => `${item.code ?? ''}\u0000${item.path ?? ''}\u0000${item.message ?? ''}`;
  const uniqueNarrativeWarnings = items => [...new Map(items.map(item => [narrativeWarningKey(item), item])).values()];
  if (sourceBundle !== null && sourceBundle !== undefined) {
    if (!isPlainObject(sourceBundle) || typeof sourceBundle.hash !== 'string' || !/^[a-f0-9]{64}$/.test(sourceBundle.hash)) {
      throw fail('DRAFT_SOURCE_BUNDLE_INVALID', 'The source bundle needs a valid content hash before drafting.');
    }
  }
  const trustedSources = sourceBundle ? trustedSourceMap(sourceBundle) : null;
  const activeProfileId = profileId === null || profileId === undefined ? null : resolveProfile(profileId).profileId;
  const nowFn = typeof now === 'function' ? now : () => String(now);
  if (requestedMaxTokens !== undefined && (!Number.isSafeInteger(requestedMaxTokens) || requestedMaxTokens <= 0)) {
    throw fail('DRAFT_INPUT_INVALID', 'Specify a positive integer completion allowance.');
  }
  const wantedAttempts = Number.isSafeInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= MAX_ATTEMPTS ? maxAttempts : MAX_ATTEMPTS;
  const normalizedSelection = normalizeSelection(selection);
  const configuredReasoningEffort = normalizedSelection.reasoningEffort
    ?? normalizeSelection(modelClient.defaultSelection).reasoningEffort;
  if (configuredReasoningEffort !== undefined) normalizedSelection.reasoningEffort = configuredReasoningEffort;
  const modelMeta = resolvedModelMeta(normalizedSelection, modelClient);
  const effectiveProvider = modelMeta.provider;
  const configuredThinking = effectiveProvider === 'deepseek-official' && ['low', 'high', 'max'].includes(configuredReasoningEffort);
  const startedAt = Date.now();
  const textHash = sha256(text);
  const attempts = [];
  const compactFirst = requireProposedAssignment && normalizedSelection.provider === 'deepseek-official' && splitInputClauses(text).length >= 8;
  const modelCalls = [];
  const metaBase = {modelCalls, ...modelMeta, maxAttempts: wantedAttempts,
    promptVersion: draftResponseAdapter?.promptVersion ?? PROMPT_VERSION, selection: normalizedSelection};

  const recoverableDraft = requireProposedAssignment && draftRecovery?.draft?.inputText === text ? draftRecovery.draft : null;
  let previousRaw = recoverableDraft ? JSON.stringify(recoverableDraft) : '';
  let lastDiagnostics = recoverableDraft ? draftRecovery.diagnostics : null;
  let lastDraft = recoverableDraft;
  let lastDraftDiagnostics = lastDiagnostics ?? [];
  let previousStructured = recoverableDraft ? assembledDraftForRepair(recoverableDraft) : null;
  let lastValidation = null;
  let lastGate = null;
  let terminal = null;
  let truncated = false;
  // Narrative warnings of the attempt currently being validated.
  let narrativeWarnings = [];

  for (let n = 1; n <= wantedAttempts; n += 1) {
    checkCancellation(signal);
    narrativeWarnings = [];
    const remaining = timeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) {
      const diagnostics = [{code: 'MODEL_TIMEOUT', message: 'The total drafting time allowance has been exhausted.', path: ''}];
      attempts.push({n, ok: false, stage: 'request', diagnostics, elapsedMs: 0, usage: emptyUsage()});
      terminal = {stage: 'request', diagnostics};
      break;
    }
    const repair = n === 1 && !recoverableDraft ? null : {previousRaw, diagnostics: lastDiagnostics ?? []};
    const messages = draftResponseAdapter
      ? draftResponseAdapter.buildMessages({attempt: n, diagnostics: lastDiagnostics ?? [], repair})
      : buildDraftMessages({text, repair, assembleSources: requireProposedAssignment, sliceContext, normContext, profileId: activeProfileId, sourceBundle, canonicalNarrative});
    const fastDraft = configuredReasoningEffort === undefined && requireProposedAssignment && normalizedSelection.provider === 'deepseek-official' &&
      ((n === 1 && !recoverableDraft && (compactFirst || compactRecovery)) || truncated);
    const reasoningEffort = fastDraft ? 'off' : normalizedSelection.reasoningEffort;
    // Do not pass the runner's legacy default as an explicit classic worker override.
    const maxTokens = requestedMaxTokens ?? (isFlashHigh({...modelMeta, reasoningEffort}) ? null : configuredThinking ? 65536
      : requireProposedAssignment && normalizedSelection.provider === 'deepseek-official' && !fastDraft ? 26000 : 16000);
    const call = {attempt: n, reasoningEffort: reasoningEffort ?? null, sourceAssembly: requireProposedAssignment && !draftResponseAdapter,
      maxTokens, requestTimeoutMs: Math.min(remaining, 600000)};
    modelCalls.push(call);
    const controller = new AbortController();
    let timer = null;
    const timeoutPromise = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Object.assign(new Error('Model request timed out'), {code: 'timeout', name: 'TimeoutError'}));
      }, remaining);
      if (timer && typeof timer.unref === 'function') timer.unref();
    });
    const callStartedAt = Date.now();
    let response = null;
    try {
      const chatOptions = {
        temperature,
        model: normalizedSelection.model,
        provider: normalizedSelection.provider,
        reasoningEffort,
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        requestTimeoutMs: call.requestTimeoutMs,
        responseFormat: 'json_object',
        ...(call.maxTokens === null ? {} : {maxTokens: call.maxTokens}),
      };
      if (chatOptions.model === undefined) delete chatOptions.model;
      if (chatOptions.provider === undefined) delete chatOptions.provider;
      if (chatOptions.reasoningEffort === undefined) delete chatOptions.reasoningEffort;
      response = await Promise.race([modelClient.chat(messages, [], chatOptions), timeoutPromise]);
    } catch (error) {
      const elapsedMs = Date.now() - callStartedAt;
      if (['WORKFLOW_ABORTED', 'WORKFLOW_DEADLINE_EXCEEDED', 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'].includes(error?.code)) throw error;
      const timedOut = isModelTimeout(error);
      const diagnostic = timedOut
        ? {code: 'MODEL_TIMEOUT', message: 'The model request timed out.', rawMessage: String(error?.message ?? error), path: ''}
        : {code: 'MODEL_REQUEST_FAILED', message: 'The model request failed.', rawMessage: String(error?.message ?? error), path: ''};
      attempts.push({n, ok: false, stage: 'request', diagnostics: [diagnostic], elapsedMs, usage: emptyUsage()});
      previousRaw = previousRaw || '';
      lastDiagnostics = [diagnostic];
      if (timedOut) {
        terminal = {stage: 'request', diagnostics: [diagnostic]};
        break;
      }
      if (n >= wantedAttempts) terminal = {stage: 'request', diagnostics: [diagnostic]};
      continue;
    } finally {
      if (timer) clearTimeout(timer);
    }
    const elapsedMs = Date.now() - callStartedAt;
    const usage = normalizeUsage(response?.usage);
    call.finishReason = response?.finishReason ?? null;
    const reasoningTokens = firstFinite(response?.usage?.completion_tokens_details?.reasoning_tokens, response?.usage?.reasoning_tokens);
    if (reasoningTokens !== null) call.reasoningTokens = reasoningTokens;
    const content = typeof response?.content === 'string' ? response.content : '';
    const lengthTerminated = response?.finishReason === 'length';
    const oversized = content.length > maxResponseChars;
    if (lengthTerminated || oversized) {
      truncated = lengthTerminated;
      const message = [
        ...(lengthTerminated ? ['The model output was truncated. Shorten the draft and return the complete JSON for the current business slice.'] : []),
        ...(oversized ? [`The model response exceeds the ${maxResponseChars} character limit.`] : []),
      ].join(' ');
      const diagnostics = [{code: 'DRAFT_JSON_INVALID', message, path: ''}];
      attempts.push({n, ok: false, stage: 'parse', diagnostics, elapsedMs, usage});
      if (!previousStructured) previousRaw = '';
      lastDiagnostics = diagnostics;
      terminal = {stage: 'parse', diagnostics};
      continue;
    }
    const parsed = draftResponseAdapter ? draftResponseAdapter.decode(content, {attempt: n}) : parseModelJson(content);
    if (!parsed.ok) {
      truncated = false;
      const diagnostics = draftResponseAdapter ? parsed.diagnostics : [{code: 'DRAFT_JSON_INVALID', message: parsed.message, path: ''}];
      attempts.push({n, ok: false, stage: 'parse', diagnostics, elapsedMs, usage});
      if (!previousStructured) previousRaw = content;
      lastDiagnostics = diagnostics;
      terminal = {stage: 'parse', diagnostics};
      if (draftResponseAdapter) {
        lastDraftDiagnostics = diagnostics;
        lastValidation = null;
        terminal.blocker = {...diagnostics[0], diagnostics};
      }
      continue;
    }
    truncated = false;
    let draft = parsed.value;
    if (Object.hasOwn(draft, 'repairSections')) {
      const sections = draft.repairSections;
      // A real model may add harmless top-level wrappers next to repairSections. Only
      // schema and presentationTranslations are tolerated; schema is dropped and the
      // display-translation resource is merged so it is still sanitized downstream.
      const wrapperKeys = new Set(['repairSections', 'schema', 'presentationTranslations']);
      const extraTopLevelKeys = Object.keys(draft).filter(key => !wrapperKeys.has(key));
      const sectionKeys = isPlainObject(sections) ? Object.keys(sections) : [];
      const invalidSectionKeys = sectionKeys.filter(key => !repairableSections.has(key));
      const rejected = !requireProposedAssignment || !repair || !previousStructured
        ? 'A partial repair is only allowed while repairing a previous complete draft.'
        : !isPlainObject(sections) || !sectionKeys.length
          ? 'repairSections must be a nonempty object of replaceable business declarations.'
          : extraTopLevelKeys.length
            ? `Unsupported top-level field(s) beside repairSections: ${extraTopLevelKeys.join(', ')}. Return only repairSections with an optional schema or presentationTranslations wrapper.`
            : invalidSectionKeys.length
              ? `Unsupported repairSections key(s): ${invalidSectionKeys.join(', ')}. Allowed keys are ${[...repairableSections].join(', ')}.`
              : null;
      if (rejected) {
        const diagnostics = [{code: 'DRAFT_REPAIR_INVALID', message: rejected, path: '/repairSections'}];
        attempts.push({n, ok: false, stage: 'schema', diagnostics, elapsedMs, usage});
        lastDiagnostics = diagnostics;
        terminal = {stage: 'schema', diagnostics};
        continue;
      }
      const retainedTranslations = isPlainObject(draft.presentationTranslations) ? draft.presentationTranslations : null;
      draft = {...previousStructured, ...sections,
        ...(retainedTranslations ? {presentationTranslations: retainedTranslations} : {})};
    }
    if (requireProposedAssignment) previousStructured = assembledDraftForRepair(draft);
    const presentationTranslations = canonicalNarrative ? draft.presentationTranslations : null;
    if (canonicalNarrative) delete draft.presentationTranslations;
    const sliceBindings = sliceContext ? draft.sliceBindings : undefined;
    if (sliceContext && (!Array.isArray(sliceBindings) || sliceBindings.some(binding => !binding ||
        !['entity', 'field', 'role'].includes(binding.kind) || typeof binding.fromId !== 'string' || typeof binding.toId !== 'string' ||
        !Array.isArray(binding.sourceRefs) || !binding.sourceRefs.length))) {
      const diagnostics = [{code: 'DRAFT_SLICE_BINDINGS_REQUIRED', message: 'The slice must declare explicit shared object bindings under its contract. Use an empty array only when it is independent.', path: '/sliceBindings'}];
      lastDraft = draft;
      lastDraftDiagnostics = diagnostics;
      previousRaw = JSON.stringify(draft);
      attempts.push({n, ok: false, stage: 'schema', diagnostics, elapsedMs, usage});
      lastDraftDiagnostics = diagnostics;
      lastDiagnostics = diagnostics;
      terminal = {stage: 'schema', diagnostics};
      continue;
    }
    if (sliceContext) delete draft.sliceBindings;
    draft = assembleDraftInput(draft, {inputText: text, requireProposedAssignment, sourceBundle, canonicalNarrative});
    lastDraft = draft;
    previousRaw = JSON.stringify({...draft, ...(sliceContext ? {sliceBindings} : {}),
      ...(presentationTranslations ? {presentationTranslations} : {})});
    // P0-1：提供 inputText 时，validateDraft 会执行逐字/分句/覆盖校验；
    // 旧实现忽略第二个参数，因此对旧草稿保持兼容。
    const checked = validateDraft(draft, {inputText: text, requireProposedAssignment, trustedSources});
    const narrative = canonicalNarrative
      ? partitionCanonicalNarrativeDiagnostics(checkCanonicalNarrative(draft), {narrativeGate: narrativeGateMode})
      : {blocking: [], warnings: []};
    narrativeWarnings = uniqueNarrativeWarnings(narrative.warnings);
    const originalDiagnostics = [...narrative.blocking, ...normalizeDiagnostics(checked?.diagnostics, 'DRAFT_SCHEMA_INVALID')];
    const hierarchyOnly = originalDiagnostics.length > 0 && originalDiagnostics.every(item => item.code === 'DRAFT_ROLE_HIERARCHY_CONFLICT');
    if (originalDiagnostics.length && !(activeProfileId && hierarchyOnly)) {
      const diagnostics = originalDiagnostics;
      attempts.push({n, ok: false, stage: 'schema', diagnostics, elapsedMs, usage,
        ...(narrativeWarnings.length ? {narrativeWarnings} : {})});
      lastDraftDiagnostics = diagnostics;
      lastDiagnostics = diagnostics;
      terminal = {stage: 'schema', diagnostics};
      continue;
    }
    let candidateDraft = draft;
    if (activeProfileId) {
      try {
        const finalized = finalizeGeneratedDraft(draft, {profileId: activeProfileId, preserveBindingSource: false, canonicalNarrative});
        const finalNarrative = canonicalNarrative
          ? partitionCanonicalNarrativeDiagnostics(checkCanonicalNarrative(finalized.draft), {narrativeGate: narrativeGateMode})
          : {blocking: [], warnings: []};
        narrativeWarnings = uniqueNarrativeWarnings([...narrativeWarnings, ...finalNarrative.warnings]);
        const finalDiagnostics = [
          ...normalizeDiagnostics(finalized.contract?.diagnostics, 'DRAFT_GENERATION_CONTRACT_INVALID'),
          ...finalNarrative.blocking,
          ...normalizeDiagnostics(validateDraft(finalized.draft, {inputText: text, requireProposedAssignment, trustedSources}).diagnostics, 'DRAFT_SCHEMA_INVALID'),
        ];
        if (finalDiagnostics.length) {
          attempts.push({n, ok: false, stage: 'schema', diagnostics: finalDiagnostics, elapsedMs, usage,
            ...(narrativeWarnings.length ? {narrativeWarnings} : {})});
          lastDraftDiagnostics = finalDiagnostics;
          lastDiagnostics = finalDiagnostics;
          terminal = {stage: 'schema', diagnostics: finalDiagnostics};
          continue;
        }
        candidateDraft = finalized.draft;
      } catch (error) {
        const diagnostics = normalizeDiagnostics(error?.diagnostics, 'DRAFT_GENERATION_FINALIZE_FAILED');
        if (!diagnostics.length) diagnostics.push({code: error?.code ?? 'DRAFT_GENERATION_FINALIZE_FAILED', message: String(error?.message ?? error), path: ''});
        attempts.push({n, ok: false, stage: 'schema', diagnostics, elapsedMs, usage});
        lastDraftDiagnostics = diagnostics;
        lastDiagnostics = diagnostics;
        terminal = {stage: 'schema', diagnostics};
        continue;
      }
    }
    draft = candidateDraft;
    let compiled = null;
    try {
      compiled = compileDraft(draft, {now: nowFn(), ...(trustedSources ? {trustedSources} : {})});
    } catch (error) {
      const diagnostics = normalizeDiagnostics(error?.diagnostics, 'DRAFT_COMPILE_FAILED');
      if (!diagnostics.length) diagnostics.push({code: 'DRAFT_COMPILE_FAILED', message: String(error?.message ?? error), path: ''});
      attempts.push({n, ok: false, stage: 'compile', diagnostics, elapsedMs, usage});
      lastDraftDiagnostics = diagnostics;
      lastDiagnostics = diagnostics;
      terminal = {stage: 'compile', diagnostics};
      continue;
    }
    if (!compiled || !isPlainObject(compiled.space)) {
      const diagnostics = normalizeDiagnostics(compiled?.warnings, 'DRAFT_COMPILE_FAILED');
      diagnostics.push({code: 'DRAFT_COMPILE_FAILED', message: 'The compilation result has no requirement space object.', path: ''});
      attempts.push({n, ok: false, stage: 'compile', diagnostics, elapsedMs, usage});
      lastDraftDiagnostics = diagnostics;
      lastDiagnostics = diagnostics;
      terminal = {stage: 'compile', diagnostics};
      continue;
    }
    let gate = null;
    try {
      const trajectoryId = compiled.space.trajectories?.[0]?.id ?? null;
      gate = validateCompiledSpace(compiled.space, {trajectoryId});
    } catch (error) {
      const diagnostics = normalizeDiagnostics(error?.diagnostics, 'DRAFT_VALIDATION_FAILED');
      if (!diagnostics.length) diagnostics.push({code: 'DRAFT_VALIDATION_FAILED', message: String(error?.message ?? error), path: ''});
      attempts.push({n, ok: false, stage: 'validate', diagnostics, elapsedMs, usage});
      lastValidation = {ok: false, diagnostics, warnings: [], candidates: {status: 'unknown', total: 0, valid: 0}, obligations: {total: 0, ids: []}, smoke: {ok: false, steps: []}};
      lastGate = null;
      lastDraftDiagnostics = diagnostics;
      lastDiagnostics = diagnostics;
      terminal = {stage: 'validate', diagnostics};
      continue;
    }
    lastGate = gate;
    lastValidation = summarizeGate(gate, compiled);
    if (!gate?.ok) {
      const diagnostics = lastValidation.diagnostics.length
        ? lastValidation.diagnostics
        : [{code: 'DRAFT_VALIDATION_FAILED', message: 'Deterministic validation failed without a specific diagnostic.', path: ''}];
      attempts.push({n, ok: false, stage: 'validate', diagnostics, elapsedMs, usage});
      lastDraftDiagnostics = diagnostics;
      lastDiagnostics = diagnostics;
      terminal = {stage: 'validate', diagnostics};
      continue;
    }
    attempts.push({n, ok: true, stage: 'validate', diagnostics: [], elapsedMs, usage,
      ...(narrativeWarnings.length ? {narrativeWarnings} : {})});
    const translations = canonicalNarrative ? sanitizeNarrativeTranslations(draft, presentationTranslations) : null;
    const meta = {
      ...metaBase,
      calls: attempts.length,
      usage: aggregateUsage(attempts),
      elapsedMs: Date.now() - startedAt,
    };
    return {
      schema: DRAFT_RUN_SCHEMA,
      ok: true,
      textHash,
      draft,
      draftHash: canonicalHash(draft),
      space: gate.space ?? compiled.space,
      ...(translations?.entries.length ? {presentationTranslations: {locale: translations.locale, entries: translations.entries}} : {}),
      ...(translations?.diagnostics.length ? {presentationTranslationDiagnostics: translations.diagnostics} : {}),
      ...(sliceContext ? {sliceBindings} : {}),
      ...(sourceBundle ? {sourceBundleHash: sourceBundle.hash, sources: draft.sources.map(({id, kind}) => ({id, kind}))} : {}),
      validation: lastValidation,
      attempts,
      meta,
      narrativeWarnings,
      blockers: [],
    };
  }

  const diagnostics = terminal?.diagnostics ?? lastDiagnostics ?? [];
  const failureStage = terminal?.stage ?? (attempts.length ? attempts[attempts.length - 1].stage : 'request');
  const blockers = [terminal?.blocker ?? blockerForFailure(failureStage, diagnostics, lastGate)];
  const meta = {
    ...metaBase,
    calls: attempts.length,
    usage: aggregateUsage(attempts),
    elapsedMs: Date.now() - startedAt,
  };
  return {...terminalReport({
    textHash,
    draft: lastDraft,
    validation: lastValidation ?? {
      ok: false,
      diagnostics,
      warnings: [],
      candidates: {status: 'unknown', total: 0, valid: 0},
      obligations: {total: 0, ids: []},
      smoke: {ok: false, steps: []},
    },
    attempts,
    meta,
    blockers,
  }), lastDraftDiagnostics};
}

export {compareUnits as _compareUnits};
