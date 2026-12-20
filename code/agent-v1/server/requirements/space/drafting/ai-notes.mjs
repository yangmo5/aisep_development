// space/drafting/ai-notes.mjs — 需求空间的 AI 解释与回答映射（LLM-CONTRACT §6）。
//
// 两个函数都只使用**确定性事实**（空间标题/scope、洞的标题/问题/依据原文、已声明选项的
// label/consequence、当前状态/决议、受影响观察者）；不把内部对象、密钥或整个空间塞进
// prompt。AI 只产生解释或“映射建议”，绝不修改空间、绝不替用户确认。
import {createHash} from 'node:crypto';

import {legalHoleValues} from '../materialize.mjs';
import {currentDecision, effectiveHoleStatus, observerById, stageById} from '../stage.mjs';
import {normalizeUsage, parseModelJson} from './draft-runner.mjs';

export const EXPLAIN_PROMPT_VERSION = 'space-ai-explain/1';
export const MAP_PROMPT_VERSION = 'space-ai-map/1';
export const DEFAULT_AI_TIMEOUT_MS = 120000;
export const CONFIDENCE_VALUES = Object.freeze(['high', 'medium', 'low']);

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

const sha256 = value => createHash('sha256').update(String(value), 'utf8').digest('hex');
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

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

/** 单次 chat，带总超时（即使 client 忽略 signal 也不会无限等待）。 */
async function callChat({modelClient, messages, selection, timeoutMs}) {
  const controller = new AbortController();
  let timer = null;
  const timeoutPromise = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error("The model call timed out."), {code: 'timeout', name: 'TimeoutError'}));
    }, Math.max(1, timeoutMs));
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  try {
    const options = {
      temperature: 0.2,
      model: selection.model,
      provider: selection.provider,
      reasoningEffort: selection.reasoningEffort,
      signal: controller.signal,
    };
    for (const key of ['model', 'provider', 'reasoningEffort']) if (options[key] === undefined) delete options[key];
    return await Promise.race([modelClient.chat(messages, [], options), timeoutPromise]);
  } catch (error) {
    if (isModelTimeout(error)) throw fail('MODEL_TIMEOUT', `AI assistant call timed out: ${String(error?.message ?? error)}`);
    throw fail('MODEL_REQUEST_FAILED', `AI assistant request failed: ${String(error?.message ?? error)}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function requireModelClient(modelClient) {
  if (!modelClient || typeof modelClient.chat !== 'function') throw fail('MODEL_NOT_CONFIGURED', "Configure a model before using the AI assistant.");
}

function requireHole(space, holeId) {
  if (!isPlainObject(space) || !Array.isArray(space.holes)) throw fail('AI_TASK_INVALID', "The AI assistant requires an installed requirements space.");
  if (typeof holeId !== 'string' || !holeId) throw fail('AI_TASK_INVALID', "The AI assistant requires holeId.");
  const hole = space.holes.find(entry => entry?.id === holeId);
  if (!hole) throw fail('AI_TASK_INVALID', `Hole ${holeId} does not exist in the current space.`, {holeId});
  return hole;
}

function optionFactsFor(space, hole) {
  const values = legalHoleValues(hole);
  return values.map(value => {
    if (hole.kind === 'fragment') {
      const alternative = (hole.alternatives ?? []).find(entry => entry.id === value);
      return {value, label: alternative?.label ?? String(value), consequence: alternative?.consequence ?? ''};
    }
    const entry = (hole.domain ?? []).find(candidate => JSON.stringify(candidate.value) === JSON.stringify(value));
    return {value, label: entry?.label ?? String(value), consequence: entry?.consequence ?? ''};
  });
}

function basisFacts(space, hole) {
  const sources = new Map((space.sources ?? []).map(source => [source.id, source]));
  return (hole.basis ?? [])
    .filter(item => typeof item === 'string')
    .map(id => sources.get(id))
    .filter(Boolean)
    .map(source => ({id: source.id, kind: source.kind, text: source.text}));
}

function targetStageFacts(space, hole) {
  const stage = stageById(space, hole.targetStageId);
  return stage ? {id: stage.id, title: stage.title, order: stage.order} : null;
}

function affectedObserverFacts(space, hole) {
  return (hole.affects ?? [])
    .filter(id => typeof id === 'string')
    .map(id => observerById(space, id) ?? (id ? {id, title: id, kind: null} : null))
    .filter(Boolean)
    .map(observer => ({id: observer.id, title: observer.title, kind: observer.kind ?? null}));
}

function obligationFacts(space, hole) {
  return (space.seeds?.obligations ?? [])
    .filter(obligation => obligation?.targetId === hole.id)
    .map(obligation => ({id: obligation.id, kind: obligation.kind, discharge: obligation.discharge ?? null}));
}

/** 只包含确定性事实的洞摘要（测试与 prompt 共用同一事实来源）。 */
export function holeFacts(space, holeId) {
  const hole = requireHole(space, holeId);
  const decision = currentDecision(space, hole);
  return {
    space: {
      title: typeof space.title === 'string' ? space.title : '',
      scope: typeof space.scope?.description === 'string' ? space.scope.description : '',
    },
    hole: {
      id: hole.id,
      kind: hole.kind,
      title: hole.title,
      question: hole.question,
      status: effectiveHoleStatus(space, hole.id),
      decisionRole: hole.decisionRole ?? null,
      targetStage: targetStageFacts(space, hole),
      note: typeof hole.note === 'string' ? hole.note : null,
      basis: basisFacts(space, hole),
      options: optionFactsFor(space, hole),
      resolution: decision ? {value: decision.value, decisionId: decision.id, recordedAt: decision.recordedAt ?? null} : null,
      affectedObservers: affectedObserverFacts(space, hole),
      obligations: obligationFacts(space, hole),
    },
  };
}

const EXPLAIN_SYSTEM = `You are a requirements analyst. Explain the alternatives and business impact of a requirements decision hole in 2–5 English sentences.
Mandatory rules:
1. Use only deterministic facts from the input JSON: title/question, exact source, option labels/consequences, current state and affected observers/obligations.
2. Never invent policies, numbers, fields, roles or modules, or claim that the user confirmed anything.
3. Explain the business difference between alternatives and the affected stage/observation in business language without code.
4. Return plain text without JSON, Markdown headings, excessive bullets or self-declared validation success.
5. If already resolved, state the selected value and explain the alternatives without asking the user to change it.`;

const MAP_SYSTEM = `You map a user's free-text answer to one declared alternative of a requirements decision hole, or determine that no alternative matches.
Mandatory rules:
1. Select only from input JSON options. value must exactly equal a declared option value in JSON, or null.
2. This is a suggestion, never a confirmation. Never claim that the user confirmed anything.
3. Return one JSON object without Markdown, fences or explanations:
   {"value": <option value or null>, "confidence": "high|medium|low", "rationale": "English rationale, at most 200 characters"}
4. Base the rationale only on input evidence; never invent policies.`;

/**
 * 解释一个洞（§6）。返回 `{ok,text,meta}`；空响应是 ok:false（带 blockers），
 * 网络/超时错误抛 MODEL_REQUEST_FAILED / MODEL_TIMEOUT。
 */
export async function explainHole({space, holeId, modelClient, selection = {}, timeoutMs = DEFAULT_AI_TIMEOUT_MS} = {}) {
  requireModelClient(modelClient);
  const facts = holeFacts(space, holeId);
  const normalizedSelection = normalizeSelection(selection);
  const messages = [
    {role: 'system', content: EXPLAIN_SYSTEM},
    {role: 'user', content: `Deterministic facts for this hole (JSON):\n${JSON.stringify(facts, null, 2)}\n\nReturn a business explanation in 2–5 English sentences.`},
  ];
  const startedAt = Date.now();
  const response = await callChat({modelClient, messages, selection: normalizedSelection, timeoutMs});
  const elapsedMs = Date.now() - startedAt;
  const usage = normalizeUsage(response?.usage);
  const meta = {
    ...resolvedModelMeta(normalizedSelection, modelClient),
    promptVersion: EXPLAIN_PROMPT_VERSION,
    calls: 1,
    usage,
    elapsedMs,
    holeId: facts.hole.id,
  };
  const text = typeof response?.content === 'string' ? response.content.trim() : '';
  if (!text) {
    return {ok: false, text: null, meta, blockers: [{code: 'AI_RESPONSE_EMPTY', message: "The model returned no readable explanation."}]};
  }
  return {ok: true, text, meta: {...meta, textHash: sha256(text)}};
}

/**
 * 把自由回答映射到洞的已声明选项（§6）。返回 `{ok,value,confidence,rationale,meta}`；
 * value 必须在域内或 null，否则 ok:false + DRAFT_MAPPING_INVALID。
 */
export async function mapAnswer({space, holeId, answerText, modelClient, selection = {}, timeoutMs = DEFAULT_AI_TIMEOUT_MS, maxAnswerChars = 20000} = {}) {
  requireModelClient(modelClient);
  const facts = holeFacts(space, holeId);
  if (typeof answerText !== 'string' || !answerText.trim()) {
    throw fail('AI_TASK_INVALID', "Mapping an answer requires nonempty answerText.");
  }
  if (answerText.length > maxAnswerChars) {
    throw fail('AI_TASK_INVALID', `The user answer exceeds the character limit of ${maxAnswerChars} characters.`, {length: answerText.length, maxAnswerChars});
  }
  const normalizedSelection = normalizeSelection(selection);
  const promptFacts = {
    space: facts.space,
    hole: {
      id: facts.hole.id,
      title: facts.hole.title,
      question: facts.hole.question,
      status: facts.hole.status,
      basis: facts.hole.basis,
      options: facts.hole.options.map(option => ({
        value: option.value,
        valueJson: JSON.stringify(option.value),
        label: option.label,
        consequence: option.consequence,
      })),
    },
    answer: answerText,
  };
  const messages = [
    {role: 'system', content: MAP_SYSTEM},
    {role: 'user', content: `Facts and user answer to map (JSON):\n${JSON.stringify(promptFacts, null, 2)}\n\nReturn only {"value":...,"confidence":...,"rationale":...}.`},
  ];
  const startedAt = Date.now();
  const response = await callChat({modelClient, messages, selection: normalizedSelection, timeoutMs});
  const elapsedMs = Date.now() - startedAt;
  const usage = normalizeUsage(response?.usage);
  const meta = {
    ...resolvedModelMeta(normalizedSelection, modelClient),
    promptVersion: MAP_PROMPT_VERSION,
    calls: 1,
    usage,
    elapsedMs,
    holeId: facts.hole.id,
    answerHash: sha256(answerText),
  };
  const parsed = parseModelJson(response?.content);
  if (!parsed.ok) {
    return {
      ok: false,
      value: null,
      confidence: null,
      rationale: null,
      meta,
      blockers: [{code: 'DRAFT_MAPPING_INVALID', message: `The model output is not parseable mapping JSON: ${parsed.message}`}],
    };
  }
  const candidate = parsed.value;
  const rawValue = Object.hasOwn(candidate, 'value') ? candidate.value : undefined;
  const domainValues = facts.hole.options.map(option => option.value);
  let value = null;
  if (rawValue !== null && rawValue !== undefined) {
    const matched = domainValues.find(optionValue => JSON.stringify(optionValue) === JSON.stringify(rawValue));
    if (matched === undefined) {
      return {
        ok: false,
        value: null,
        confidence: null,
        rationale: typeof candidate.rationale === 'string' ? candidate.rationale.slice(0, 500) : null,
        meta,
        blockers: [{
          code: 'DRAFT_MAPPING_INVALID',
          message: `Model-proposed value ${JSON.stringify(rawValue)} is outside the declared hole domain (available values: ${domainValues.map(optionValue => JSON.stringify(optionValue)).join(', ')})`,
        }],
      };
    }
    value = matched;
  }
  const confidence = CONFIDENCE_VALUES.includes(candidate.confidence) ? candidate.confidence : 'low';
  const rationale = typeof candidate.rationale === 'string' ? candidate.rationale.slice(0, 500) : '';
  return {
    ok: true,
    value: clone(value),
    confidence,
    rationale,
    meta: {...meta, valueHash: sha256(JSON.stringify(value))},
  };
}

export {clone as _clone};
