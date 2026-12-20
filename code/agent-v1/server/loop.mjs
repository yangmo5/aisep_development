// server/loop.mjs：单 run agent loop 状态机。
// 状态：running -> waiting_user -> running -> ... -> completed | failed | stopped
// 预算（S75 §4.2）：≤32 次模型调用、≤56 次工具调用、单 run 15 分钟；可 stop（AbortController）。
// 工具：ask_user（拦截并挂起）/ 其余交给 tools.mjs；模型客户端可注入 fake（测试不联网）。
// 闭环：本轮 run 内 publish_preview 成功后，模型自然结束时调用注入的 autoVerify()，
//   有阻断项则在轮次预算内注入结构化修复 user 消息继续；结果写 auto_verification 事件，
//   run_finished 附带 autoRepair 摘要。autoVerify 未注入时行为与旧版完全一致。

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { newQuestionId, nowIso, readJsonFile } from './store.mjs';
import { TOOL_DEFINITIONS, ToolRunner, RDL_READ_RESULT_MAX_CHARS } from './tools.mjs';
import { isRdlProject } from './engine2/requirements-package-adapter.mjs';
import { buildSystemPromptV2, describePromptAssembly, loadPromptSections, summarizeForPrompt } from './engine2/prompt.mjs';
import { modulesPromptView, readModulesFile, verifyEvidenceScope } from './engine2/modules.mjs';
import { computeRequirementAcceptance, parseRequirementsMarkdown, readAcceptanceFile } from './engine2/requirements.mjs';
import { readRequirementsReview, writeRequirementsReview } from './engine2/requirements-review.mjs';
import { agentInstructionsBlock, listSkills, readAgentInstructions, skillCatalogBlock } from './engine2/skills.mjs';
import { planHash, readPlan, writePlanReview } from './engine2/plan.mjs';
import { isReviewSnapshotFile, prototypeReviewHash, writePrototypeReview } from './engine2/prototype-review.mjs';
import { readScopeFile, scopePromptView } from './engine2/scope.mjs';
import { prepareInteractionQuestion } from './dsl/interaction/chat.mjs';

const V2_PROMPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'prompts', 'v2');
const V2_SECTIONS = (() => {
  try {
    return loadPromptSections(V2_PROMPTS_DIR);
  } catch {
    return {};
  }
})();

export const DEFAULT_LOOP_CONFIG = Object.freeze({
  maxModelCalls: 32,
  maxToolCalls: 56,
  maxQuestions: 5,
  runTimeoutMs: 15 * 60 * 1000,
  autoRepair: Object.freeze({ enabled: true, maxRounds: 2 }),
});

const DEFAULT_AUTO_REPAIR = DEFAULT_LOOP_CONFIG.autoRepair;

/** v2（真实 workspace）默认预算：软预算，不用 32 次硬失败。 */
export const V2_LOOP_CONFIG = Object.freeze({
  // 质量优先：预算放宽到「基本不会截断」，仍保留软预算优雅结束与用户 stop。
  maxModelCalls: 400,
  maxToolCalls: 1200,
  maxQuestions: 5,
  runTimeoutMs: 120 * 60 * 1000,
  tokenSoftLimit: 60_000_000,
  // P1 上下文压缩：run 内历史超过阈值时折叠为摘要，避免长 run 近似 O(n²) 的历史重发。
  // 软阈值含 system prompt；cooldown 防止“刚压缩又立刻压缩”把前缀缓存反复打穿。
  runHistorySoftLimitChars: 60000,
  runHistoryKeepChars: 16000,
  runHistoryKeepMessages: 16,
  runHistoryCompactCooldownCalls: 6,
  autoRepair: Object.freeze({ enabled: true, maxRounds: 3 }),
});

/** 合并默认配置 / 调用方 config / hooks.autoRepair（hooks 优先，便于服务端集成覆盖）。 */
function normalizeLoopConfig(config, hooks) {
  const raw = config && typeof config === 'object' ? config : {};
  const { autoRepair: rawAutoRepair, ...rest } = raw;
  const hookAutoRepair =
    hooks && typeof hooks === 'object' && hooks.autoRepair && typeof hooks.autoRepair === 'object' ? hooks.autoRepair : null;
  const autoRepair = {
    ...DEFAULT_AUTO_REPAIR,
    ...(rawAutoRepair && typeof rawAutoRepair === 'object' ? rawAutoRepair : {}),
    ...(hookAutoRepair || {}),
  };
  const maxRounds = Number(autoRepair.maxRounds);
  return {
    ...DEFAULT_LOOP_CONFIG,
    ...rest,
    autoRepair: {
      enabled: autoRepair.enabled !== false,
      maxRounds: Number.isFinite(maxRounds) ? Math.max(0, Math.floor(maxRounds)) : DEFAULT_AUTO_REPAIR.maxRounds,
    },
  };
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

/** 去掉工具结果里以 __ 开头的系统内部字段（避免 base64 图片等进入模型上下文/事件）。 */
function stripInternal(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(stripInternal);
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith('__')) continue;
      out[key] = stripInternal(item);
    }
    return out;
  }
  return value;
}

export const LOOP_VERSION = '0.2.0';


class RunFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'RunFailure';
    this.code = 'run-failed';
  }
}

class StopSignal extends Error {
  constructor(message = "Stopped") {
    super(message);
    this.name = 'StopSignal';
    this.code = 'stopped';
  }
}

function accumulateUsage(target, usage) {
  if (!usage || typeof usage !== 'object') return;
  for (const [key, value] of Object.entries(usage)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      target[key] = (target[key] || 0) + value;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
      accumulateUsage(target[key], value);
    }
  }
}

function totalUsage(usage) {
  const hasValue = Object.values(usage || {}).some((value) => typeof value === 'number' && value !== 0);
  if (!hasValue) return null;
  return { ...usage };
}

// ---------- token/call ledger（P0 度量）：阶段、缓存、上下文与前缀稳定性 ----------

const ALLOWED_EFFORTS = new Set(['off', 'low', 'high', 'max']);
// 这些阶段以工具执行/机械走查为主，允许用更低 reasoning effort 压缩输出成本；规划/实现仍用项目选择档位。
const LOW_EFFORT_STAGES = new Set(['checks', 'acceptance', 'delivery', 'verification', 'synthesis']);
const STAGE_BY_TOOL = Object.freeze({
  ask_user: 'clarify',
  write_requirements: 'requirements',
  write_requirements_ir: 'requirements',
  freeze_requirements_ir: 'requirements',
  read_requirement_interaction: 'requirements',
  read_requirements_model: 'requirements',
  patch_requirements_model: 'requirements',
  patch_requirement_interaction: 'requirements',
  review_requirements: 'requirements',
  write_plan: 'planning',
  review_plan: 'planning',
  declare_modules: 'modules',
  declare_change_scope: 'scope',
  compile_prototype: 'implement',
  write_file: 'implement',
  write_files: 'implement',
  edit_file: 'implement',
  delete_file: 'implement',
  publish_preview: 'synthesis',
  publish: 'synthesis',
  run_hard_checks: 'checks',
  record_acceptance: 'acceptance',
  present: 'delivery',
  review_prototype: 'verification',
});

function stageForTool(name) {
  const key = String(name || '');
  if (STAGE_BY_TOOL[key]) return STAGE_BY_TOOL[key];
  if (/^browser_/.test(key)) return 'verification';
  return 'implement';
}

function normalizeEffort(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  return ALLOWED_EFFORTS.has(text) ? text : fallback;
}

function numberOrNull(value) {  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 工具执行超时默认值（P1d）：防止 publish_preview/browser 等工具挂起导致 run 无限等待。 */
export const DEFAULT_TOOL_TIMEOUT_MS = 240000;
function toolTimeoutFromEnv() {
  const raw = process.env.AISEP_TOOL_TIMEOUT_MS;
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_TOOL_TIMEOUT_MS;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_TOOL_TIMEOUT_MS;
  return value > 0 ? value : 0; // 0 = 关闭超时保护
}
/** 给单个工具执行加超时保护；超时抛出 code=TOOL_TIMEOUT 的错误（调用方转成 tool_result 失败并继续）。 */
export async function runToolWithTimeout(execute, name, timeoutMs = DEFAULT_TOOL_TIMEOUT_MS) {
  if (timeoutMs === 0) return execute(); // 显式关闭超时保护
  const effective = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TOOL_TIMEOUT_MS;
  let timer = null;
  try {
    return await Promise.race([
      execute(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`Tool ${name} timed out (${Math.round(effective / 1000)}s)`);
          error.code = 'TOOL_TIMEOUT';
          reject(error);
        }, effective);
        if (timer.unref) timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 读取 usage 的若干候选路径；返回第一个数值。 */
function usageNumber(usage, ...paths) {
  if (!usage || typeof usage !== 'object') return null;
  for (const candidate of paths) {
    let current = usage;
    for (const part of String(candidate).split('.')) {
      if (!current || typeof current !== 'object') { current = null; break; }
      current = current[part];
    }
    const value = numberOrNull(current);
    if (value !== null) return value;
  }
  return null;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

/** fast 模式 review 策略：默认 deterministic（确定性检查，不调模型）；env=model 回退旧行为。 */
function normalizeFastReviewPolicy(value) {
  return value === 'model' ? 'model' : 'deterministic';
}

/** fast 模式的需求自检（确定性，不调模型）。只把真正阻断项标 P0；建议项标 P1。 */
export function deterministicRequirementsReview({ markdown, ir }) {
  const blocking = [];
  const checks = [];
  const p0 = (reqId, issue, fix) => blocking.push({ severity: 'P0', reqId: reqId || '', issue, fix: fix || '' });
  const p1 = (reqId, issue, fix) => blocking.push({ severity: 'P1', reqId: reqId || '', issue, fix: fix || '' });
  const text = String(markdown || '').trim();
  checks.push({ check: 'requirements_markdown', ok: text.length > 0 });
  if (!text) p0('', "requirements.md is empty", "First generate the requirements document with write_requirements_ir");
  checks.push({ check: 'requirements_ir', ok: Boolean(ir) });
  if (!ir) {
    p0('', "The requirements IR does not exist", "First call write_requirements_ir");
    return { clean: false, blocking, checks };
  }
  const active = Array.isArray(ir.requirements) ? ir.requirements.filter((item) => item && item.status === 'active') : [];
  checks.push({ check: 'active_requirements', ok: active.length > 0, count: active.length });
  if (!active.length) p0('', "There are no active REQs", "Write the requirements into the active requirements in the IR");
  const original = String(ir.originalText || '').trim();
  checks.push({ check: 'original_text', ok: original.length > 0 });
  if (!original) p1('', "The original user text originalText is missing", "Add originalText");
  if (ir.dataFacts !== undefined && !Array.isArray(ir.dataFacts)) p1('', "dataFacts is not an array", "Correct dataFacts");
  for (const req of active) {
    const id = String(req.id || '');
    if (!id) p1('', "A REQ is missing its id", "Add id");
    if (!String(req.title || '').trim()) p1(id, `${id || 'REQ'} is missing title`, "Add title");
    const acceptance = req.acceptance;
    const hasAcceptance = typeof acceptance === 'string' ? acceptance.trim().length > 0 : Array.isArray(acceptance) && acceptance.length > 0;
    if (!hasAcceptance) p1(id, `${id || 'REQ'} is missing acceptance`, "Add an acceptance description");
    if (!Array.isArray(req.rules) || !req.rules.length) p1(id, `${id || 'REQ'} is missing rules`, "Add rules");
    if (!req.primaryRef && !Array.isArray(req.sourceRefs)) p1(id, `${id || 'REQ'} is missing source references`, "Add primaryRef/sourceRefs");
  }
  return { clean: !blocking.some((item) => item.severity === 'P0'), blocking, checks };
}

/** fast 模式的计划自检（确定性，不调模型）。空计划是 P0；覆盖/章节建议是 P1。 */
export function deterministicPlanReview({ plan, requirementIds = [] }) {
  const blocking = [];
  const checks = [];
  const planText = String(plan || '').trim();
  checks.push({ check: 'plan_markdown', ok: planText.length > 0 });
  if (!planText) blocking.push({ severity: 'P0', reqId: '', issue: "PLAN.md is empty", fix: "First call write_plan" });
  const ids = [...new Set((Array.isArray(requirementIds) ? requirementIds : []).map(String).filter(Boolean))];
  const missing = ids.filter((id) => !planText.includes(id));
  checks.push({ check: 'plan_covers_active_reqs', ok: missing.length === 0, missing });
  if (missing.length) blocking.push({ severity: 'P1', reqId: '', issue: `PLAN does not explicitly cover ${missing.length} active REQs: ${missing.slice(0, 5).join(", ")}`, fix: "Add REQ mappings to PLAN" });
  const headings = ['目标', '验收', '范围', '步骤'];
  const englishHeadings = ['Goals', 'Acceptance', 'Scope', 'Steps'];
  const absent = headings.flatMap((heading, index) =>
    planText.includes(heading) || new RegExp(`\\b${englishHeadings[index]}\\b`, 'i').test(planText) ? [] : [englishHeadings[index]]);
  checks.push({ check: 'plan_headings', ok: absent.length === 0, absent });
  if (absent.length) blocking.push({ severity: 'P1', reqId: '', issue: `PLAN is missing sections: ${absent.join(", ")}`, fix: "Complete the plan sections" });
  return { clean: !blocking.some((item) => item.severity === 'P0'), blocking, checks };
}

/**
 * fast 模式确定性原型评审（0 模型调用）：只做结构检查（REQ 是否在快照中有标记/文本证据、
 * 文件是否为空），不做语义/视觉判断（由硬检查 + 需求验收兜底）。P1 告警不阻断。
 */
export function deterministicPrototypeReview({ requirementsMarkdown = '', files = {} } = {}) {
  const requirements = parseRequirementsMarkdown(String(requirementsMarkdown || ''));
  const active = requirements.filter((item) => item && item.id && !item.outOfScope);
  const corpus = Object.values(files || {}).map((text) => String(text || '')).join('\n');
  const checks = [];
  checks.push({ check: 'snapshot_files', ok: Object.keys(files || {}).length > 0, files: Object.keys(files || {}).length });
  const untagged = active.filter((item) => {
    const byAttr = new RegExp(`data-req\\s*=\\s*["']${item.id}["']`, 'i').test(corpus);
    return !byAttr && !corpus.includes(item.id);
  }).map((item) => item.id);
  checks.push({ check: 'req_evidence_in_snapshot', ok: untagged.length === 0, untagged });
  const warnings = [];
  if (untagged.length) warnings.push(`The snapshot has no data-req marker or text evidence for these REQs (P1; hard checks and acceptance provide the final gate): ${untagged.slice(0, 8).join(", ")}`);
  return { deterministic: true, policy: 'fast', clean: true, blocking: [], warnings, checks, checkedReqs: active.length };
}

/** 单条消息的稳定指纹（图片只保留类型，避免 dataURL 巨量哈希）。 */
function messageFingerprint(message) {
  if (!message || typeof message !== 'object') return sha256Hex('null');
  let content = message.content === undefined ? null : message.content;
  if (Array.isArray(content)) {
    content = content.map((part) => {
      if (!part || typeof part !== 'object') return part;
      if (part.type === 'image_url') return { type: 'image_url' };
      return part;
    });
  }
  return sha256Hex(JSON.stringify({
    role: message.role,
    content,
    tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : null,
    tool_call_id: message.tool_call_id || null,
  }));
}

function messageStats(messages) {
  let chars = 0;
  let images = 0;
  for (const message of asList(messages)) {
    if (!message || typeof message !== 'object') continue;
    if (typeof message.content === 'string') {
      chars += message.content.length;
    } else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (!part || typeof part !== 'object') continue;
        if (part.type === 'image_url') images += 1;
        else if (typeof part.text === 'string') chars += part.text.length;
      }
    }
    if (Array.isArray(message.tool_calls)) chars += JSON.stringify(message.tool_calls).length;
  }
  return { chars, images };
}

/** 单条消息的字符数（含 tool_calls 参数）。 */
function messageChars(message) {
  if (!message || typeof message !== 'object') return 0;
  let chars = 0;
  if (typeof message.content === 'string') {
    chars += message.content.length;
  } else if (Array.isArray(message.content)) {
    for (const part of message.content) {
      if (!part || typeof part !== 'object') continue;
      if (typeof part.text === 'string') chars += part.text.length;
      else if (part.type === 'image_url') chars += 400; // 图片按固定成本估算
    }
  }
  if (Array.isArray(message.tool_calls)) chars += JSON.stringify(message.tool_calls).length;
  return chars;
}

/** run 内历史压缩的确定性摘要：保留每个被丢弃消息的角色与短文本/工具名，不调用模型。 */
function summarizeDroppedMessages(dropped, { maxChars = 12000 } = {}) {
  const lines = [];
  for (const message of asList(dropped)) {
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'assistant') {
      const text = typeof message.content === 'string' ? message.content.replace(/\s+/g, ' ').slice(0, 160) : '';
      const tools = Array.isArray(message.tool_calls) ? message.tool_calls.map((call) => call && call.function && call.function.name).filter(Boolean).slice(0, 6) : [];
      lines.push(`- Assistant: ${text || "(no text)"}${tools.length ? `; tool calls: ${tools.join(", ")}` : ''}`);
    } else if (message.role === 'tool') {
      const text = typeof message.content === 'string' ? message.content.replace(/\s+/g, ' ').slice(0, 160) : '';
      lines.push(`- Tool result: ${text}`);
    } else if (message.role === 'user') {
      const text = typeof message.content === 'string' ? message.content.replace(/\s+/g, ' ').slice(0, 160) : "(includes images/attachments)";
      lines.push(`- User: ${text}`);
    }
  }
  return lines.join('\n').slice(-maxChars);
}

// ---------- 工具结果预算（P1）：在“插入时”裁剪，避免运行中重写历史导致缓存前缀失效 ----------

const TOOL_RESULT_INLINE_BUDGET = 6000; // 单个工具结果默认内联上限（字符）
const TOOL_RESULT_HARD_BUDGET = 800; // 累计结果过多后，新结果只用硬上限
const TOOL_RESULT_RUN_BUDGET = 60000; // 单 run 内联工具结果累计上限（字符）

/**
 * 纯函数：按预算裁剪工具结果文本（首部保留 + 尾部保留 + 明确截断说明），供插入时使用与测试。
 * @returns {{text:string, truncated:boolean, originalChars:number}}
 */
export function applyToolResultBudget(text, { budget = TOOL_RESULT_INLINE_BUDGET } = {}) {
  const original = typeof text === 'string' ? text : String(text === undefined ? '' : text);
  const limit = Number.isInteger(budget) && budget > 0 ? budget : TOOL_RESULT_INLINE_BUDGET;
  if (original.length <= limit) return { text: original, truncated: false, originalChars: original.length };
  const tailKeep = Math.min(400, Math.floor(limit / 8));
  const headKeep = Math.max(200, limit - tailKeep - 120);
  const head = original.slice(0, headKeep);
  const tail = original.slice(-tailKeep);
  const omitted = original.length - head.length - tail.length;
  return {
    text: `${head}\n...[Tool result too large; trimmed ${omitted} characters. The full result was saved under tools/ in the run directory; read workspace files in chunks for details]...\n${tail}`,
    truncated: true,
    originalChars: original.length,
  };
}

/**
 * P1e：publish_preview 因需求验收门槛失败时是否应插入「验收优先」nudge。
 * 纯函数，便于单测；只在首次失败时提示，避免刷屏。
 */
export function shouldNudgeAcceptanceFailure(name, result, alreadySent = false) {
  if (alreadySent || name !== 'publish_preview' || !result || result.ok) return false;
  const text = `${typeof result.summary === 'string' ? result.summary : ''} ${result.data && result.data.error ? result.data.error : ''}`;
  return /requirement-acceptance|Acceptance is incomplete|Acceptance records|验收未完成|验收记录/.test(text);
}

function pad4(value) {
  return String(value).padStart(4, '0');
}

export class RunLoop {
  constructor({
    store,
    events,
    project,
    run,
    modelClient = null,
    systemPrompt = '',
    images = [],
    releaseService = null,
    requirementsService = null,
    modelSelection = null,
    config = {},
    hooks = {},
    autoVerify = null,
    statusSummary = null,
    statusBuilder = null,
    gateRunner = null,
    verificationRunner = null,
    engine = 'v1',
    sessionStore = null,
    supportsImages = false,
    workspace = null,
    browserController = null,
    publishRunner = null,
    continuation = null,
  }) {
    if (!store || !events || !project || !run) {
      throw new Error("RunLoop requires store/events/project/run");
    }
    this.store = store;
    this.events = events;
    this.project = project;
    this.run = run;
    this.continuation = continuation;
    this.modelClient = modelClient;
    this.systemPrompt = typeof systemPrompt === 'string' ? systemPrompt : '';
    this.images = Array.isArray(images) ? images.filter((item) => item && item.dataUrl) : [];
    this.releaseService = releaseService;
    this.requirementsService = requirementsService;
    this.modelSelection = modelSelection && typeof modelSelection === 'object' ? { ...modelSelection } : null;
    // reasoning effort：规划/实现用项目选择档位；工具执行/走查阶段可降到 execution 档（可用 env 回退）。
    this.reasoningEffort = normalizeEffort(this.modelSelection && this.modelSelection.reasoningEffort, 'high');
    this.effortPolicy = Object.freeze({
      planning: this.reasoningEffort,
      execution: normalizeEffort(process.env.AISEP_EXECUTION_REASONING,
        (this.modelSelection?.model ?? modelClient?.model) === 'deepseek-flash' ? this.reasoningEffort : 'low'),
    });
    // P1b：review/自检类子调用 reasoning 策略。默认 inherit（不显式下发 effort，等价旧行为；
    // deepseek-flash 的 provider 默认档为 high）。实验证明该 provider 的 low/off 并不能可靠压缩子调用
    // reasoning（P1b pilot：low/off 的 reasoning 仍占 85%+），故不默认开启；可用 AISEP_SUBCALL_REASONING=low|off|high
    // 显式实验（=inherit 或 provider-default 表示不传）。
    const subcallEffortEnv = typeof process.env.AISEP_SUBCALL_REASONING === 'string' ? process.env.AISEP_SUBCALL_REASONING.trim() : '';
    this.subcallReasoningEffort = subcallEffortEnv === '' || subcallEffortEnv === 'inherit' || subcallEffortEnv === 'provider-default'
      ? null
      : normalizeEffort(subcallEffortEnv, null);
    // P1c：fast 模式 review 子调用确定性化（默认 deterministic；AISEP_FAST_REVIEW=model 回退旧行为）。
    this.fastReviewPolicy = normalizeFastReviewPolicy(typeof process.env.AISEP_FAST_REVIEW === 'string' ? process.env.AISEP_FAST_REVIEW.trim() : '');
    this.fastDeterministicReviews = 0;
    // P1e：预算收敛提示分档（0 未提示 / 1 进度收敛 / 2 紧急收敛）；fast 模式阈值更低。
    this.budgetHintTier = 0;
    // AISEP_CONVERGENCE=early：fast 模式更早收敛（实验用；默认 55%/85%）。
    this.convergenceMode = process.env.AISEP_CONVERGENCE === 'early' ? 'early' : 'default';
    // P1e：publish 因验收未完成/过期失败时，只提示一次「先重录验收」，避免 fix-4 式重复 publish 空转。
    this.acceptanceNudgeSent = false;
    // P1e 完成门禁：模型自然结束时若验收 stale/未完成，注入确定性提示继续（最多 2 轮），
    // 避免 quality-2 式「publish 后不再重录验收就结束 → deliver-confirm 409」。
    this.completionGateRounds = 0;
    this.completionGateExhausted = false;
    // P1d：工具执行超时（默认 240s；AISEP_TOOL_TIMEOUT_MS=0 关闭）。
    this.toolTimeoutMs = toolTimeoutFromEnv();
    this.config = normalizeLoopConfig(config, hooks);
    this.hooks = hooks || {};
    // 闭环注入（均可选；缺省时完全走旧逻辑）
    this.autoVerify = typeof autoVerify === 'function' ? autoVerify : null;
    this.statusSummary = typeof statusSummary === 'function' ? statusSummary : null;
    this.statusBuilder = typeof statusBuilder === 'function' ? statusBuilder : null;
    this.gateRunner = typeof gateRunner === 'function' ? gateRunner : null;
    this.verificationRunner = typeof verificationRunner === 'function' ? verificationRunner : null;
    // v2：真实 workspace + 持久会话 + 截图回传
    this.engine = engine === 'v2' ? 'v2' : 'v1';
    this.sessionStore = sessionStore || null;
    this.supportsImages = Boolean(supportsImages);
    this.workspace = workspace || null;
    this.browserController = browserController || null;
    this.publishRunner = typeof publishRunner === 'function' ? publishRunner : null;
    this.promptSections = this.engine === 'v2'
      ? (this.config.promptSections
        || (this.config.promptProfile ? loadPromptSections(V2_PROMPTS_DIR, { profile: this.config.promptProfile }) : V2_SECTIONS))
      : null;
    this.sessionSummary = '';
    this.repeatCounters = new Map();
    this.messages = null;
    // token/call ledger 状态：阶段、上一轮消息指纹（判定历史是否被重写导致缓存前缀失效）。
    this.lastFingerprints = [];
    this.currentStage = 'clarify';
    this.lastToolName = '';
    this.subcallCount = 0;
    this.toolResultChars = 0;
    this.readCache = new Map();
    this.promptAssembly = null;
    this.runHistoryCompactions = 0;
    this.lastRunHistoryCompactionCall = 0;
    this.deliveryHinted = false;
    this.budgetHinted = false;
    this.tokenUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    this.modelName =
      modelClient && typeof modelClient.model === 'string' && modelClient.model
        ? modelClient.model
        : run.model || 'unknown';
    const fastMode = project && project.deliveryMode === 'fast';
    this.runner = new ToolRunner({
      store,
      events,
      projectId: project.id,
      runId: run.id,
      run,
      modelName: this.modelName,
      releaseService: this.releaseService,
      requirementsService: this.requirementsService,
      statusBuilder: this.statusBuilder,
      gateRunner: this.gateRunner,
      verificationRunner: this.verificationRunner,
      engine: this.engine,
      workspace: this.workspace,
      browser: this.browserController,
      publishRunner: this.publishRunner,
      semanticReviewRequired: true,
      planGateRequired: true,
      frozenRequirementLock: true,
    });
    // 未注入闭环依赖时工具列表保持旧数量；注入后才向模型暴露对应闭环工具。
    this.toolDefinitions =
      typeof this.runner.availableToolDefinitions === 'function'
        ? this.runner.availableToolDefinitions()
        : TOOL_DEFINITIONS;
    // Dispatch the exact capability set advertised to this model, including
    // project-specific extensions and excluding unavailable integrations.
    this.availableToolNames = new Set(this.toolDefinitions.map(tool => tool.function.name));

    this.abortController = new AbortController();
    this.status = 'idle';
    this.pending = null; // { questionId, resolve, reject }
    this.modelCalls = 0;
    this.toolCalls = 0;
    this.usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    this.stopReason = null;
    this.promise = null;
    this.activeMs = 0;
    this.activeSince = null;
    // 闭环自动复验 / 自动修复状态
    this.pendingAutoVerify = false; // 本轮 run 内 publish_preview 成功后置 true
    this.autoRepairState = {
      active: Boolean(this.autoVerify) && Boolean(this.config.autoRepair.enabled),
      maxRounds: this.config.autoRepair.maxRounds,
      rounds: 0, // 已注入的修复轮数
      verifications: 0, // 已执行的自动复验次数
      last: null, // 最近一次 autoVerify 结果
      exhausted: false,
      budgetExhausted: false,
      stopReason: null,
    };
  }

  get pendingQuestionId() {
    return this.pending ? this.pending.questionId : null;
  }

  get modelCallCount() {
    return this.modelCalls;
  }

  get toolCallCount() {
    return this.toolCalls;
  }

  /** 启动 loop（异步执行，返回 Promise；不 await 也可） */
  start() {
    if (!this.promise) {
      if (this.activeSince === null) this.activeSince = Date.now();
      this.promise = this.#run();
    }
    return this.promise;
  }

  /** 回答当前挂起的问题；返回是否确实有等待中的问题 */
  answer(answer) {
    if (!this.pending) return false;
    const pending = this.pending;
    this.pending = null;
    pending.resolve(answer);
    return true;
  }

  /** 尽力停止：模型/等待/工具都会收到 abort */
  stop(reason = "Stopped by the user") {
    if (this.status === 'idle' || this.status === 'completed' || this.status === 'failed' || this.status === 'stopped') {
      return false;
    }
    this.stopReason = reason;
    try {
      this.abortController.abort();
    } catch {
      /* 忽略 */
    }
    if (this.pending) {
      const pending = this.pending;
      this.pending = null;
      try {
        pending.reject(new StopSignal(reason));
      } catch {
        /* 忽略 */
      }
    }
    return true;
  }

  // ---------- 内部：时钟（waiting_user 时间不计入 run 限额） ----------

  #pauseClock() {
    if (this.activeSince !== null) {
      this.activeMs += Date.now() - this.activeSince;
      this.activeSince = null;
    }
  }

  #resumeClock() {
    if (this.activeSince === null) this.activeSince = Date.now();
  }

  #activeElapsedMs() {
    return this.activeMs + (this.activeSince !== null ? Date.now() - this.activeSince : 0);
  }

  #aborted() {
    return this.abortController.signal.aborted;
  }

  #systemMessage() {
    if (this.engine === 'v2') return this.#systemMessageV2();
    const project = this.store.readProject(this.project.id) || this.project;
    const clarification = project.clarification || {};
    const asked = Number(clarification.asked) || 0;
    const max = Number(clarification.max) || this.config.maxQuestions;
    const phase = project.previewRevision ? "Feedback changes (preview exists)" : "Initial clarification (no published preview)";
    const base = this.systemPrompt.trim() || "You are the AISEP prototype generation agent. Maintain project files only through tools.";
    const lines = [
      base,
      '',
      "# Current project context (system supplied)",
      `- Project id: ${project.id}`,
      `- Project title: ${project.title}`,
      `- Current phase: ${phase}`,
      `- Clarification questions asked: ${asked}/${max}, closed=${clarification.closed ? "yes" : "no"}`,
      `- Current preview revision: ${project.previewRevision || "none"}`,
      "- Working files are under prototype/ (spec.ril / data.json / modules/*.js); you maintain requirements.md.",
      "- Do not invent file contents beyond user messages and tool results; first use read_file/list_files to inspect the current state.",
    ];
    if (project.qualityMode === 'strict' && !clarification.closed && asked < 3) {
      lines.push(
        "- Strict project constraint: complete at least 3 clarification questions before writing Requirement IR or publishing a prototype. Prioritize roles/permissions, core entities/fields, states, and exception rules; do not generate after just one question.",
      );
    }
    const statusBlock = this.#statusSummaryBlock(project);
    if (statusBlock) lines.push('', statusBlock);
    return lines.join('\n');
  }

  /** v2：装配式系统提示（固定 sections + 工具 guidance + 项目上下文 + 会话摘要）。 */
  #systemMessageV2() {
    const project = this.store.readProject(this.project.id) || this.project;
    let files = [];
    let requirementsText = '';
    let lastChecks = null;
    let delivery = null;
    try { files = this.workspace ? this.workspace.listFiles(project.id) : []; } catch { files = []; }
    try { requirementsText = this.workspace ? this.workspace.readFile(project.id, 'requirements.md') || '' : ''; } catch { requirementsText = ''; }
    try { lastChecks = readJsonFile(path.join(this.store.projectDir(project.id), 'runtime-verification.json'), null); } catch { lastChecks = null; }
    try { delivery = readJsonFile(path.join(this.store.projectDir(project.id), 'release.json'), null); } catch { delivery = null; }
    let moduleView = '';
    try {
      const moduleData = readModulesFile(this.store.projectDir(project.id));
      if (moduleData) moduleView = modulesPromptView(moduleData);
    } catch { moduleView = ''; }
    let scopeView = '';
    try {
      const scopeData = readScopeFile(this.store.projectDir(project.id));
      if (scopeData) scopeView = scopePromptView(scopeData);
    } catch { scopeView = ''; }
    const visibleTools = this.toolDefinitions.map((tool) => tool.function.name);
    const sections = this.promptSections || V2_SECTIONS;
    const extras = { files, requirementsText, lastChecks, delivery, sessionSummary: this.sessionSummary, moduleView, scopeView };
    const projectDir = this.store.projectDir(project.id);
    let base = buildSystemPromptV2({ sections, visibleTools, project, projectDir, extras });
    try {
      // P1：把本次 system prompt 装配统计（profile/phase/字符/估算 tokens）记入 ledger 与 run 汇总。
      this.promptAssembly = describePromptAssembly({ sections, visibleTools, project, projectDir, extras });
    } catch {
      this.promptAssembly = null;
    }
    if (project.rdlMode?.packageIdentity?.source === 'confirmed-space-release') {
      // The source-specific builder owns both verified and blocked routes.
      // Appending the legacy catalog/IR/clarification workflow would compete
      // with the independently verified implementation contract above.
      try {
        const blocks = readAgentInstructions({ workspaceDir: this.workspace.dir(project.id) });
        if (blocks.length) base += '\n\n---\n\n' + ['# User and workspace instructions (AGENTS.md)',
          ...blocks.map(block => `## ${block.file}\n${block.text}`)].join('\n\n');
      } catch { /* Explicit instructions use the same best-effort loading as the legacy route. */ }
      return [base, '', `- Current preview revision: ${project.previewRevision || '(none)'}. Publish with publish_preview; deliver with present.`,
        '- Tool-result fields beginning with `__` are internal and must not be used as business inputs.'].join('\n');
    }
    try {
      const workspaceDir = this.workspace.dir(project.id);
      const instructions = agentInstructionsBlock(readAgentInstructions({ workspaceDir }));
      const skills = skillCatalogBlock(listSkills({ workspaceDir }));
      if (instructions) base = `${base}\n\n---\n\n${instructions}`;
      if (skills) base = `${base}\n\n---\n\n${skills}`;
      if (project.deliveryMode === 'fast') base = `${base}\n\n---\n\n# Fast draft mode\n- **Immediately call freeze_requirements_ir** after write_requirements_ir (fast mode does not require review_requirements);\n- Skip repeated PLAN/review_plan reviews and implement/publish a draft directly;\n- Still cover every active REQ main path and record acceptance; hard checks still run;\n- Deliver a clickable version first; details may follow in later changes.`;
    } catch { /* 指令/技能加载失败不阻断 run */ }
    const clarification = project.clarification || {};
    const lines = [
      base,
      '',
      `- Clarification progress: ${Number(clarification.asked) || 0}/${Number(clarification.max) || this.config.maxQuestions}, closed=${clarification.closed ? "yes" : "no"}`,
      `- Current preview revision: ${project.previewRevision || "none"} (publish with publish_preview; deliver with present)`,
      "- Tool-result fields beginning with `__` are internal system data; do not rely on them.",
    ];
    return lines.join('\n');
  }

  /** 过滤会话历史：去掉 system、孤立 tool 消息与不完整 tool 调用；保留最近 30 条。 */
  #sanitizeHistory(messages) {
    const list = asList(messages).filter((message) => message && typeof message === 'object' && message.role && message.role !== 'system');
    const result = [];
    for (let index = 0; index < list.length; index += 1) {
      const message = list[index];
      if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        const ids = new Set(message.tool_calls.map((call) => call && call.id).filter(Boolean));
        const tools = [];
        let next = index + 1;
        while (next < list.length && list[next].role === 'tool') { tools.push(list[next]); next += 1; }
        const answered = new Set(tools.map((tool) => tool.tool_call_id));
        if (ids.size > 0 && [...ids].every((id) => answered.has(id))) {
          result.push(message, ...tools);
          index = next - 1;
          continue;
        }
        continue;
      }
      if (message.role === 'tool') continue;
      result.push(message);
    }
    return result.slice(-30);
  }

  #historyChars(messages) {
    let total = 0;
    for (const message of asList(messages)) {
      if (!message) continue;
      const content = message.content;
      if (typeof content === 'string') total += content.length;
      else if (Array.isArray(content)) {
        for (const part of content) total += part && typeof part.text === 'string' ? part.text.length : 64;
      }
      if (Array.isArray(message.tool_calls)) total += JSON.stringify(message.tool_calls).length;
    }
    return total;
  }

  /**
   * 强制工具调用消息成对：孤立的 tool 消息删除；tool_calls 不完整的 assistant 只保留文本。
   * 持久会话的历史切片/压缩可能从中间截断一对消息，DeepSeek 会直接 HTTP 400
   * （"Messages with role 'tool' must be a response to a preceding message with 'tool_calls'"）。
   * 每次模型调用前在本地做一次规范化，保证任何历史来源都不会让请求非法。
   * 返回是否修改过（用于日志/事件）。
   */
  #normalizeToolPairs(messages) {
    const list = asList(messages);
    const result = [];
    let changed = false;
    for (let index = 0; index < list.length; index += 1) {
      const message = list[index];
      if (!message || typeof message !== 'object') {
        changed = true;
        continue;
      }
      if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        const ids = new Set(message.tool_calls.map((call) => call && call.id).filter(Boolean));
        const tools = [];
        let next = index + 1;
        while (next < list.length && list[next] && list[next].role === 'tool') {
          tools.push(list[next]);
          next += 1;
        }
        const answered = new Set(tools.map((tool) => tool.tool_call_id));
        if (ids.size > 0 && [...ids].every((id) => answered.has(id))) {
          result.push(message, ...tools);
          index = next - 1;
          continue;
        }
        changed = true;
        const text = typeof message.content === 'string' ? message.content.trim() : '';
        if (text) result.push({ role: 'assistant', content: text });
        continue;
      }
      if (message.role === 'tool') {
        changed = true;
        continue;
      }
      result.push(message);
    }
    if (changed) {
      messages.length = 0;
      messages.push(...result);
    }
    return changed;
  }

  /** 把注入的 statusSummary() 精简成系统提示里的「当前验证状态」块；未注入或异常时不注入。 */
  #statusSummaryBlock(project = null) {
    if (!this.statusSummary) return null;
    let status;
    try {
      status = this.statusSummary();
    } catch {
      return null;
    }
    if (!status || typeof status !== 'object' || typeof status.then === 'function') return null;
    const blockers = asList(status.blockers);
    const advisories = asList(status.advisories);
    const nextActions = asList(status.nextActions);
    const release = status.release && typeof status.release === 'object' ? status.release : null;
    const revision = status.revision || (project && project.previewRevision) || null;
    const lines = ["## Current verification status (system supplied; use it to prioritize fixes)"];
    if (release) {
      const releaseStatus = release.status || (release.verified ? 'verified' : 'draft');
      lines.push(`- Release status: ${releaseStatus}; current preview revision: ${revision || "none"}`);
      const reasons = asList(release.reasons).filter(Boolean).slice(0, 3);
      if (reasons.length) lines.push(`- Reasons verification has not passed: ${reasons.join("; ")}`);
    } else {
      lines.push(`- Current preview revision: ${revision || "none"}`);
    }
    lines.push(`- Blockers (${blockers.length}): `);
    if (blockers.length === 0) {
      lines.push("  - None");
    } else {
      for (const blocker of blockers.slice(0, 8)) {
        const scope = blocker && blocker.scope ? blocker.scope : 'unknown';
        const id = blocker && blocker.id ? `${blocker.id} ` : '';
        const message = blocker && blocker.message ? blocker.message : "Blocker";
        const fixHint = blocker && blocker.fixHint ? ` -> Fix: ${blocker.fixHint}` : '';
        lines.push(`  - [${scope}] ${id}${message}${fixHint}`);
      }
      if (blockers.length > 8) lines.push(`  - ...See get_project_status for the other ${blockers.length - 8} items`);
    }
    if (advisories.length > 0) {
      lines.push(`- Advisories (${advisories.length}, nonblocking; do not fabricate user confirmation): `);
      for (const advisory of advisories.slice(0, 5)) {
        const kind = advisory && advisory.kind ? `[${advisory.kind}] ` : '';
        const message = advisory && advisory.message ? advisory.message : '';
        lines.push(`  - ${kind}${message}`);
      }
      if (advisories.length > 5) lines.push(`  - ...See get_project_status for the other ${advisories.length - 5} items`);
    }
    if (nextActions.length > 0) {
      lines.push(
        `- Next action: ${nextActions
          .slice(0, 5)
          .map((action) => (action && (action.label || action.reason || action.id)) || 'action')
          .join("; ")}`,
      );
    }
    return lines.join('\n');
  }

  // ---------- 内部：模型调用与快照 ----------

  #pruneModelMessages(messages) {
    if (this.engine !== 'v2') return messages;
    let imageSeen = 0;
    const pruned = new Array(messages.length);
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const original = messages[index];
      if (!original || typeof original !== 'object') { pruned[index] = original; continue; }
      let message = original;
      if (Array.isArray(original.content)) {
        const hasImage = original.content.some((part) => part && part.type === 'image_url');
        if (hasImage) {
          imageSeen += 1;
          if (imageSeen > 2) {
            const content = original.content
              .filter((part) => !part || part.type !== 'image_url')
              .map((part) => (part && part.type === 'text' ? { ...part, text: String(part.text || '').slice(0, 400) } : part));
            message = { ...original, content: content.length ? content : [{ type: 'text', text: "[Older screenshot omitted to limit context size]" }] };
          }
        }
      }
      // P1：工具结果只在“插入时”按预算裁剪（applyToolResultBudget）。这里不再逐轮重写旧工具结果，
      // 保证运行中的消息前缀稳定、provider 前缀缓存可持续命中；仅对历史遗留超长消息做一次性硬裁剪。
      if (message.role === 'tool') {
        const content = typeof message.content === 'string' ? message.content : '';
        if (content.length > 60000) {
          message = { ...message, content: `${content.slice(0, 60000)}...(older tool result was too large and has been truncated)` };
        }
      }
      pruned[index] = message;
    }
    return pruned;
  }

  async #callModel(messages, n) {
    const pid = this.project.id;
    const rid = this.run.id;
    const prunedMessages = this.#pruneModelMessages(messages);
    const stage = this.currentStage || 'clarify';
    const reasoningEffort = this.#reasoningEffortFor(stage);
    let temperature = 0.2;
    try {
      const projectNow = this.store.readProject(pid);
      const hasIr = readJsonFile(path.join(this.store.projectDir(pid), 'requirements-ir.json'), null);
      if (projectNow && !projectNow.previewRevision && !hasIr) temperature = 0;
    } catch { /* 保持默认 */ }
    const requestBody = {
      n,
      model: this.modelName,
      messages: prunedMessages,
      tools: this.toolDefinitions,
      params: { temperature, stream: false },
    };
    const supportsStream = this.engine === 'v2' && process.env.AISEP_STREAMING === '1' && typeof this.modelClient.chatStream === 'function';
    requestBody.params.stream = supportsStream;
    this.store.writeRequestSnapshot(pid, rid, n, requestBody);
    this.events.append(pid, rid, 'model_request', { n, path: `requests/${pad4(n)}.json`, stage, reasoningEffort });

    let response;
    let streamBuffer = '';
    let streamSent = 0;
    let streamKind = 'content';
    let lastDeltaAt = Date.now();
    const emitDelta = (force = false) => {
      if (streamBuffer.length <= streamSent) return;
      const now = Date.now();
      if (!force && streamBuffer.length - streamSent < 200 && now - lastDeltaAt < 200) return;
      this.events.append(pid, rid, 'assistant_delta', { n, kind: streamKind, text: streamBuffer.slice(streamSent) });
      streamSent = streamBuffer.length;
      lastDeltaAt = now;
    };
    try {
      if (supportsStream) {
        response = await this.modelClient.chatStream(prunedMessages, this.toolDefinitions, {
          signal: this.abortController.signal,
          reasoningEffort,
        }, (chunk, full, kind) => {
          streamKind = kind || 'content';
          streamBuffer += chunk;
          emitDelta(false);
        });
        emitDelta(true);
      } else {
        response = await this.modelClient.chat(prunedMessages, this.toolDefinitions, {
          signal: this.abortController.signal,
          reasoningEffort,
        });
      }
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      this.store.writeResponseSnapshot(pid, rid, n, {
        error: { name: err && err.name ? err.name : 'Error', code: err && err.code ? err.code : null, message },
      });
      this.events.append(pid, rid, 'error', { message: `Model call failed: ${message}` });
      throw err;
    }

    const snapshot = {
      content: typeof response.content === 'string' ? response.content : '',
      toolCalls: Array.isArray(response.toolCalls) ? response.toolCalls : [],
      usage: response.usage || null,
      finishReason: response.finishReason === undefined ? null : response.finishReason,
      requestId: response.requestId || null,
    };
    this.store.writeResponseSnapshot(pid, rid, n, snapshot);
    // P0 token/call ledger：缓存命中、推理 token、上下文规模与前缀稳定性（用于压缩效果归因）。
    const stats = messageStats(prunedMessages);
    const fingerprints = prunedMessages.map(messageFingerprint);
    const previousFingerprints = Array.isArray(this.lastFingerprints) ? this.lastFingerprints : [];
    const prefixStable = previousFingerprints.length > 0
      && previousFingerprints.length <= fingerprints.length
      && previousFingerprints.every((hash, index) => hash === fingerprints[index]);
    const historyRewritten = previousFingerprints.length > 0 && !prefixStable;
    this.lastFingerprints = fingerprints;
    const responseUsage = snapshot.usage && typeof snapshot.usage === 'object' ? snapshot.usage : null;
    const promptTokens = usageNumber(responseUsage, 'prompt_tokens');
    const cacheHit = usageNumber(responseUsage, 'prompt_cache_hit_tokens', 'prompt_tokens_details.cached_tokens');
    const cacheMiss = usageNumber(responseUsage, 'prompt_cache_miss_tokens')
      ?? (promptTokens !== null && cacheHit !== null ? Math.max(0, promptTokens - cacheHit) : null);
    const ledger = {
      callIndex: n,
      stage,
      reasoningEffort,
      promptTokens,
      completionTokens: usageNumber(responseUsage, 'completion_tokens'),
      promptCacheHit: cacheHit,
      promptCacheMiss: cacheMiss,
      reasoningTokens: usageNumber(responseUsage, 'completion_tokens_details.reasoning_tokens'),
      historyChars: stats.chars,
      imageCount: stats.images,
      messageCount: prunedMessages.length,
      requestBytes: JSON.stringify(requestBody).length,
      responseBytes: JSON.stringify(snapshot).length,
      toolArgChars: snapshot.toolCalls.reduce((sum, call) => sum + String(call.arguments || '').length, 0),
      toolResultChars: this.toolResultChars,
      promptProfile: this.promptAssembly ? this.promptAssembly.profile : null,
      promptPhase: this.promptAssembly ? this.promptAssembly.phase : null,
      systemChars: this.promptAssembly ? this.promptAssembly.chars : null,
      systemEstimatedTokens: this.promptAssembly ? this.promptAssembly.estimatedTokens : null,
      runHistoryCompactions: this.runHistoryCompactions || 0,
      prefixHash: sha256Hex(fingerprints.join('|')),
      prefixStable,
      historyRewritten,
    };
    this.events.append(pid, rid, 'model_response', {
      n,
      usage: snapshot.usage,
      finishReason: snapshot.finishReason,
      toolCalls: snapshot.toolCalls.map((call) => ({ name: call.name })),
      ledger,
    });
    return snapshot;
  }

  /**
   * P1：run 内历史压缩。长 run 的上下文随工具结果/助手消息线性增长并被反复重发（近似 O(n²)）；
   * 历史超过阈值时把较早消息折叠为确定性摘要（不调模型），保留 system + 最近窗口。
   * 该操作会让前缀缓存失效一次，但随后历史有界；阈值与保留窗口可由 config 覆盖。
   */
  #compactRunHistoryIfNeeded(messages) {
    if (this.engine !== 'v2' || !Array.isArray(messages) || messages.length <= 4) return messages;
    const softLimit = Number(this.config.runHistorySoftLimitChars) > 0 ? Number(this.config.runHistorySoftLimitChars) : 60000;
    if (messageStats(messages).chars <= softLimit) return messages;
    const cooldown = Number(this.config.runHistoryCompactCooldownCalls) >= 0 ? Number(this.config.runHistoryCompactCooldownCalls) : 6;
    const lastCompactionCall = Number(this.lastRunHistoryCompactionCall) || 0;
    if (cooldown > 0 && this.modelCalls - lastCompactionCall < cooldown) return messages;
    const keepChars = Number(this.config.runHistoryKeepChars) > 0 ? Number(this.config.runHistoryKeepChars) : 16000;
    const keepMessages = Number(this.config.runHistoryKeepMessages) > 0 ? Number(this.config.runHistoryKeepMessages) : 16;
    const system = messages[0];
    const rest = messages.slice(1);
    let keepFrom = rest.length;
    let chars = 0;
    for (let index = rest.length - 1; index >= 0; index -= 1) {
      chars += messageChars(rest[index]);
      keepFrom = index;
      if (rest.length - index >= keepMessages || chars >= keepChars) break;
    }
    // Keep a tool batch atomically, even when one exact result exceeds the
    // retained character window. Advancing past tool messages would discard
    // newly returned evidence before the model could consume it.
    while (keepFrom > 0 && rest[keepFrom]?.role === 'tool') keepFrom -= 1;
    // A batch can have several queued notices after it. Preserve the newest
    // assistant and all its tool results even if those notices fill the window.
    for (let index = rest.length - 1; index >= 0; index -= 1) {
      if (rest[index]?.role !== 'assistant') continue;
      if (rest[index].tool_calls?.length) keepFrom = Math.min(keepFrom, index);
      break;
    }
    const dropped = rest.slice(0, keepFrom);
    if (!dropped.length) return messages;
    const droppedSummary = summarizeDroppedMessages(dropped);
    this.sessionSummary = [this.sessionSummary, droppedSummary].filter(Boolean).join('\n').slice(-12000);
    this.runHistoryCompactions = (this.runHistoryCompactions || 0) + 1;
    this.lastRunHistoryCompactionCall = this.modelCalls;
    return [
      system,
      { role: 'user', content: `[Earlier conversation summary (deterministic system compression, not user input)]\n${this.sessionSummary}` },
      ...rest.slice(keepFrom),
    ];
  }

  /** v2 重复读取去重：同一参数重复读且内容未变时只回报哈希与“未变化”，避免大段内容反复计费。 */
  #compactToolResult(name, args, result) {    if (this.engine !== 'v2' || !result || !result.ok || !result.data) return result;
    if (name !== 'read_file' && name !== 'list_files') return result;
    let key;
    try {
      key = `${name}:${JSON.stringify(args || {})}`;
    } catch {
      return result;
    }
    if (name === 'read_file') {
      const content = typeof result.data.content === 'string' ? result.data.content : '';
      const hash = sha256Hex(content);
      const previous = this.readCache.get(key);
      if (previous && previous.hash === hash) {
        return {
          ok: true,
          summary: `Read ${result.data.path || (args && args.path) || "file"} (unchanged since the last read; duplicate content omitted)`,
          data: { path: result.data.path, unchanged: true, contentHash: hash, lines: previous.lines },
        };
      }
      this.readCache.set(key, { hash, lines: Number(result.data.lines) || 0 });
      return result;
    }
    const hash = sha256Hex(JSON.stringify(result.data));
    const previous = this.readCache.get(key);
    if (previous && previous.hash === hash) {
      return { ok: true, summary: "The workspace file list is unchanged since the last read (duplicate content omitted)", data: { unchanged: true, contentHash: hash } };
    }
    this.readCache.set(key, { hash, lines: 0 });
    return result;
  }

  /** fast 模式 + 确定性策略时，review_requirements/review_plan 不调用模型。 */
  #fastReviewEnabled() {
    return Boolean(this.project && this.project.deliveryMode === 'fast' && this.fastReviewPolicy === 'deterministic');
  }

  /** 规划/实现用项目档位；工具执行/走查阶段降档，降低 completion 与后续重计成本。 */
  #reasoningEffortFor(stage) {
    const planning = this.effortPolicy ? this.effortPolicy.planning : 'high';
    const execution = this.effortPolicy ? this.effortPolicy.execution : 'low';
    const lowTool = this.lastToolName && /^browser_/.test(String(this.lastToolName));
    const low = LOW_EFFORT_STAGES.has(stage) || lowTool;
    return low ? execution : planning;
  }

  /** review/审查类子调用的 usage 也计入 run 用量与事件账本（旧实现漏记）。 */
  #recordSubcallUsage(label, usage, reasoningEffort = null) {
    if (!usage || typeof usage !== 'object') return null;
    accumulateUsage(this.usage, usage);
    accumulateUsage(this.tokenUsage, usage);
    this.subcallCount = (this.subcallCount || 0) + 1;
    const promptTokens = usageNumber(usage, 'prompt_tokens');
    const completionTokens = usageNumber(usage, 'completion_tokens');
    const reasoningTokens = usageNumber(usage, 'completion_tokens_details.reasoning_tokens');
    const cacheHit = usageNumber(usage, 'prompt_cache_hit_tokens', 'prompt_tokens_details.cached_tokens');
    const cacheMiss = usageNumber(usage, 'prompt_cache_miss_tokens')
      ?? (promptTokens !== null && cacheHit !== null ? Math.max(0, promptTokens - cacheHit) : null);
    // P1b 度量修复：子调用不再只有 usage 快照，按 label 累计 prompt/completion/reasoning/cache。
    this.subcallUsage = this.subcallUsage || { calls: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, byLabel: {} };
    const aggregate = this.subcallUsage;
    aggregate.calls += 1;
    aggregate.promptTokens += promptTokens || 0;
    aggregate.completionTokens += completionTokens || 0;
    aggregate.reasoningTokens += reasoningTokens || 0;
    aggregate.cacheHitTokens += cacheHit || 0;
    aggregate.cacheMissTokens += cacheMiss || 0;
    const labelAggregate = aggregate.byLabel[label] || (aggregate.byLabel[label] = { calls: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0 });
    labelAggregate.calls += 1;
    labelAggregate.promptTokens += promptTokens || 0;
    labelAggregate.completionTokens += completionTokens || 0;
    labelAggregate.reasoningTokens += reasoningTokens || 0;
    this.events.append(this.project.id, this.run.id, 'model_response', {
      n: null,
      subcall: label,
      usage,
      ledger: {
        subcall: true,
        reasoningEffort,
        promptTokens,
        completionTokens,
        reasoningTokens,
        promptCacheHit: cacheHit,
        promptCacheMiss: cacheMiss,
      },
    });
    return usage;
  }

  // ---------- 内部：ask_user 挂起 / 恢复 ----------

  #rejectAsk(callId, summary) {
    this.events.append(this.project.id, this.run.id, 'tool_result', {
      callId,
      name: 'ask_user',
      ok: false,
      summary,
    });
    return JSON.stringify({ ok: false, error: summary });
  }

  async #handlePrototypeReview(callId) {
    const pid = this.project.id;
    const rid = this.run.id;
    const projectDir = this.store.projectDir(pid);
    const requirements = this.workspace.readFile(pid, 'requirements.md') || '';
    const files = {};
    let totalChars = 0;
    for (const entry of this.workspace.listFiles(pid)) {
      const name = String(entry.path || entry.name || '');
      if (!name || !isReviewSnapshotFile(name)) continue;
      const text = this.workspace.readFile(pid, name) || '';
      if (!text) continue;
      const budgeted = text.slice(0, 40000);
      if (totalChars + budgeted.length > 160000) break;
      files[name] = budgeted;
      totalChars += budgeted.length;
    }
    const hash = prototypeReviewHash({ requirements, files });
    this.events.append(pid, rid, 'tool_call', { callId, name: 'review_prototype', args: {} });
    // P1e：fast 模式确定性原型评审（0 模型子调用）；严格模式仍走双模型评审。
    if (this.#fastReviewEnabled()) {
      const deterministic = deterministicPrototypeReview({ requirementsMarkdown: requirements, files });
      writePrototypeReview(projectDir, { requirements, files, clean: true, blocking: [], raw: JSON.stringify(deterministic, null, 2) });
      const summary = `Fast deterministic prototype review: no P0 issues (checked ${deterministic.checkedReqs} REQs)${deterministic.warnings.length ? `; warnings: ${deterministic.warnings.join("; ")}` : ''}`;
      this.events.append(pid, rid, 'tool_result', { callId, name: 'review_prototype', ok: true, summary, deterministic: true });
      return JSON.stringify({ ok: true, summary, blocking: [], hash, deterministic: true });
    }
    const codeBlock = Object.entries(files).filter(([, text]) => text).map(([name, text]) => `### ${name}\n${text.slice(0, 30000)}`).join('\n\n');
    const base = `[Requirements]\n${requirements.slice(0, 20000)}\n\n[Code/design snapshot]\n${codeBlock.slice(0, 90000)}`;
    const prompts = [
      {
        role: 'requirements-coverage',
        system: "You are an independent requirements acceptance reviewer. Output only JSON: {\"blocking\":[{\"severity\":\"P0\"|\"P1\",\"reqId\":\"REQ-x\",\"issue\":\"...\",\"fix\":\"...\"}]}. Check that each active REQ has implementation evidence in the code/design snapshot; interactions, empty states, error states, roles/permissions, demo data, and counts agree with the requirements; and acceptance can actually pass. A defect that makes a requirement impossible to accept is P0.",
      },
      {
        role: 'frontend-quality',
        system: "You are an independent frontend quality reviewer. Output only JSON: {\"blocking\":[{\"severity\":\"P0\"|\"P1\",\"reqId\":\"REQ-x\",\"issue\":\"...\",\"fix\":\"...\"}]}. Check visual hierarchy, typography, branding, and generic-template artifacts; empty/loading/error states; responsiveness at 1440×900 and 1280×800; keyboard access, contrast, and accessible names; and consistency between copy and data. A clear product defect is P0; an improvement suggestion is P1.",
      },
    ];
    const results = await Promise.all(prompts.map(async (item) => {
      let errorText = '';
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const user = attempt === 0
            ? base
            : `[Requirements summary]\n${requirements.slice(0, 8000)}\n\n[Files]${Object.keys(files).join(", ")}\n\n[Code summary]\n${codeBlock.slice(0, 20000)}\n\nOutput only JSON.`;
          const response = await this.#withTimeout(this.modelClient.chat(
            [{ role: 'system', content: item.system }, { role: 'user', content: user }],
            [], { signal: this.abortController.signal, temperature: 0.1, ...(this.subcallReasoningEffort ? { reasoningEffort: this.subcallReasoningEffort } : {}) },
          ), 90000, `Prototype review ${item.role}`);
          this.#recordSubcallUsage(`review_prototype.${item.role}`, response.usage, this.subcallReasoningEffort);
          const raw = typeof response.content === 'string' && response.content.trim() ? response.content : (response.reasoningContent || '');
          const start = raw.indexOf('{'); const end = raw.lastIndexOf('}');
          const parsed = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw);
          const list = Array.isArray(parsed.blocking) ? parsed.blocking : [];
          return {
            list: list.filter((entry) => entry && typeof entry === 'object').map((entry) => ({
              severity: String(entry.severity || 'P0'),
              reqId: String(entry.reqId || '').slice(0, 40),
              issue: `[${item.role}] ${String(entry.issue || '').slice(0, 500)}`,
              fix: String(entry.fix || '').slice(0, 500),
            })),
            warning: '',
          };
        } catch (err) {
          errorText = String((err && err.message) || err);
        }
      }
      return { list: [], warning: `${item.role} review output could not be parsed twice (${errorText || "not JSON"}); proceeding as "no P0 issues" for this attempt and recording a warning` };
    }));
    const blocking = results.flatMap((item) => item.list).slice(0, 30);
    const warnings = results.map((item) => item.warning).filter(Boolean);
    let p0 = blocking.filter((item) => String(item.severity || '').toUpperCase() === 'P0');
    this.prototypeReviewCount = (this.prototypeReviewCount || 0) + 1;
    let downgraded = 0;
    if (p0.length && this.prototypeReviewCount >= 2) {
      downgraded = p0.length;
      for (const item of blocking) {
        if (String(item.severity || '').toUpperCase() === 'P0') {
          item.severity = 'P1';
          item.issue = `[Round ${this.prototypeReviewCount} downgrade] ${item.issue}`;
        }
      }
      p0 = [];
      warnings.push(`Prototype review reached ${this.prototypeReviewCount} rounds; the remaining ${downgraded} P0 issues were downgraded to P1; hard checks and acceptance remain the delivery gate`);
    }
    const p1 = blocking.filter((item) => String(item.severity || '').toUpperCase() !== 'P0');
    const clean = p0.length === 0;
    writePrototypeReview(projectDir, { requirements, files, clean, blocking, raw: JSON.stringify({ blocking, warnings }, null, 2) });
    const summary = clean
      ? `Parallel prototype reviews passed (no P0 issues)${p1.length ? `; P1 suggestions: ${p1.length} items` : ''}${warnings.length ? `; warnings: ${warnings.join("; ")}` : ''}`
      : `Parallel prototype reviews found ${p0.length} P0 issues (requirements coverage + frontend quality): ${p0.slice(0, 3).map((item) => item.issue).join("; ")}`;
    this.events.append(pid, rid, 'tool_result', { callId, name: 'review_prototype', ok: clean, summary });
    return JSON.stringify({ ok: clean, summary, blocking, hash });
  }

  #withTimeout(promise, ms, label) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label || "Model call"} timed out (${Math.round(ms / 1000)}s)`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => { if (timer) clearTimeout(timer); });
  }
  async #handlePlanReview(callId) {
    const pid = this.project.id;
    const rid = this.run.id;
    const projectDir = this.store.projectDir(pid);
    const plan = readPlan(projectDir);
    const markdown = this.workspace.readFile(pid, 'requirements.md') || '';
    this.events.append(pid, rid, 'tool_call', { callId, name: 'review_plan', args: {} });
    if (!plan.trim()) {
      const summary = "Plan review failed: PLAN.md does not exist; first call write_plan";
      this.events.append(pid, rid, 'tool_result', { callId, name: 'review_plan', ok: false, summary });
      return JSON.stringify({ ok: false, summary, blocking: [{ severity: 'P0', issue: "PLAN.md is empty" }] });
    }
    // P1c：fast 模式确定性计划评审（零模型调用）；AISEP_FAST_REVIEW=model 可回退旧行为。
    if (this.#fastReviewEnabled()) {
      const ir = readJsonFile(path.join(projectDir, 'requirements-ir.json'), null);
      const activeIds = (Array.isArray(ir?.requirements) ? ir.requirements : []).filter((item) => item && item.status === 'active').map((item) => item.id);
      const deterministic = deterministicPlanReview({ plan, requirementIds: activeIds });
      writePlanReview(projectDir, { markdown: plan, clean: deterministic.clean, blocking: deterministic.blocking, raw: JSON.stringify({ deterministic: true, policy: 'fast', checks: deterministic.checks }).slice(0, 7900) });
      this.fastDeterministicReviews = (this.fastDeterministicReviews || 0) + 1;
      const p0 = deterministic.blocking.filter((item) => item.severity === 'P0');
      const summary = deterministic.clean
        ? "Fast deterministic plan review passed (no model call, no P0 issues)"
        : `Fast deterministic plan review found ${p0.length} P0 issues (no model call): ${p0.slice(0, 3).map((item) => item.issue).join("; ")}`;
      this.events.append(pid, rid, 'tool_result', { callId, name: 'review_plan', ok: deterministic.clean, summary, deterministic: true });
      return JSON.stringify({ ok: deterministic.clean, summary, blocking: deterministic.blocking, deterministic: true });
    }
    const system = [
      "You are an independent plan reviewer. Review only the implementation plan; do not write code.",
      "Output strict JSON: {\"clean\":boolean,\"blocking\":[{\"severity\":\"P0\"|\"P1\",\"reqId\":\"REQ-x\",\"issue\":\"...\",\"fix\":\"...\"}]}.",
      "Check: 1) all active REQs in requirements.md are covered; 2) each REQ maps to implementation steps/files/acceptance; 3) the plan stays within user scope and covers boundaries, empty states, responsiveness, and accessibility; 4) dependencies, risks, and assumptions are explicit; 5) data definitions, roles, and thresholds agree with the requirements. A defect that prevents implementation or causes acceptance failure is P0; insufficient coverage is P1.",
    ].join('\n');
    const user = ["[Requirements document]", markdown.slice(0, 20000), '', "[Implementation plan PLAN.md]", plan.slice(0, 12000)].join('\n');
    let raw = ''; let parsed = null; let errorText = '';
    for (let attempt = 0; attempt < 2 && !parsed; attempt += 1) {
      try {
        const messages = attempt === 0
          ? [{ role: 'system', content: system }, { role: 'user', content: user }]
          : [{ role: 'system', content: "Output only JSON: {\"clean\":boolean,\"blocking\":[{\"severity\":\"P0\"|\"P1\",\"reqId\":\"\",\"issue\":\"\",\"fix\":\"\"}]}" }, { role: 'user', content: `${markdown.slice(0, 10000)}\n\n${plan.slice(0, 8000)}\n\nOutput only JSON.` }];
        const response = await this.#withTimeout(this.modelClient.chat(messages, [], { signal: this.abortController.signal, temperature: 0, ...(this.subcallReasoningEffort ? { reasoningEffort: this.subcallReasoningEffort } : {}) }), 90000, "Plan review");
        this.#recordSubcallUsage('review_plan', response.usage, this.subcallReasoningEffort);
        raw = typeof response.content === 'string' && response.content.trim() ? response.content : (response.reasoningContent || '');
        const start = raw.indexOf('{'); const end = raw.lastIndexOf('}');
        parsed = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw);
      } catch (err) { errorText = String((err && err.message) || err); }
    }
    const blocking = Array.isArray(parsed && parsed.blocking) ? parsed.blocking.filter((item) => item && typeof item === 'object').map((item) => ({ severity: String(item.severity || 'P0'), reqId: String(item.reqId || '').slice(0, 40), issue: String(item.issue || '').slice(0, 500), fix: String(item.fix || '').slice(0, 500) })).slice(0, 20) : [];
    if (!parsed) blocking.push({ severity: 'P0', reqId: '', issue: `The plan review model output could not be parsed${errorText ? `: ${errorText}` : ''}`, fix: "Retry review_plan" });
    let p0 = blocking.filter((item) => String(item.severity || '').toUpperCase() === 'P0');
    this.planReviewCount = (this.planReviewCount || 0) + 1;
    let planWarn = '';
    if (p0.length && this.planReviewCount >= 2) {
      planWarn = `Plan review reached ${this.planReviewCount} rounds; the remaining ${p0.length} P0 issues were downgraded to P1; implement first, with hard checks and acceptance remaining the delivery gate`;
      for (const item of blocking) {
        if (String(item.severity || '').toUpperCase() === 'P0') {
          item.severity = 'P1';
          item.issue = `[Round ${this.planReviewCount} downgrade] ${item.issue}`;
        }
      }
      p0 = [];
    }
    const p1 = blocking.filter((item) => String(item.severity || '').toUpperCase() !== 'P0');
    const clean = Boolean(parsed) && p0.length === 0;
    writePlanReview(projectDir, { markdown: plan, clean, blocking, raw });
    const summary = clean ? `Plan review passed (no P0 issues)${planWarn ? `; ${planWarn}` : ''}` : `Plan review found ${p0.length} P0 issues: ${p0.slice(0, 3).map((item) => item.issue).join("; ")}`;
    this.events.append(pid, rid, 'tool_result', { callId, name: 'review_plan', ok: clean, summary });
    return JSON.stringify({ ok: clean, summary, blocking });
  }

  async #handleRequirementsReview(callId) {
    const pid = this.project.id;
    const rid = this.run.id;
    const projectDir = this.store.projectDir(pid);
    const markdown = this.workspace.readFile(pid, 'requirements.md') || '';
    let ir = null;
    try { ir = readJsonFile(path.join(projectDir, 'requirements-ir.json'), null); } catch { ir = null; }
    this.events.append(pid, rid, 'tool_call', { callId, name: 'review_requirements', args: {} });
    if (!markdown.trim()) {
      const summary = "Requirements self-review failed: requirements.md does not exist; first call write_requirements_ir";
      this.events.append(pid, rid, 'tool_result', { callId, name: 'review_requirements', ok: false, summary });
      return JSON.stringify({ ok: false, summary, blocking: [{ severity: 'P0', issue: "requirements.md is empty" }] });
    }
    // P1c：fast 模式确定性评审（零模型调用）；AISEP_FAST_REVIEW=model 可回退旧行为。
    if (this.#fastReviewEnabled()) {
      const deterministic = deterministicRequirementsReview({ markdown, ir });
      writeRequirementsReview(projectDir, { markdown, clean: deterministic.clean, blocking: deterministic.blocking, raw: JSON.stringify({ deterministic: true, policy: 'fast', checks: deterministic.checks }).slice(0, 7900) });
      this.fastDeterministicReviews = (this.fastDeterministicReviews || 0) + 1;
      const p0 = deterministic.blocking.filter((item) => item.severity === 'P0');
      const summary = deterministic.clean
        ? "Fast deterministic requirements review passed (no model call, no P0 issues)"
        : `Fast deterministic requirements review found ${p0.length} P0 issues (no model call): ${p0.slice(0, 3).map((item) => item.issue).join("; ")}`;
      this.events.append(pid, rid, 'tool_result', { callId, name: 'review_requirements', ok: deterministic.clean, summary, deterministic: true });
      return JSON.stringify({ ok: deterministic.clean, summary, blocking: deterministic.blocking, deterministic: true });
    }
    const system = [
      "You are an independent requirements reviewer, separate from the implementer. Review only the requirements document; do not write code.",
      "Output strict JSON: {\"clean\": boolean, \"blocking\": [{\"severity\":\"P0\"|\"P1\",\"reqId\":\"REQ-x\",\"issue\":\"...\",\"fix\":\"...\"}]}. Output nothing outside JSON.",
      "Required checks: 1) every point in the original user text has a primary REQ; 2) each acceptance statement specifies the role/viewpoint, fixture, and observable values/copy/state; 3) records, titles, and members referenced by acceptance are defined in the data definitions; 4) counts add up and agree with dataFacts; 5) REQs do not conflict on role visibility, filter counts, state definitions, or overdue/on-loan definitions; 6) there is no vague wording, internal jargon, or duplicate acceptance; 7) delivery baselines such as responsiveness, accessibility, administrator capabilities, empty states, and offline behavior are covered.",
      "Severity: acceptance failure or contradictory requirements is P0; wording or coverage gaps are P1. Set clean to true only when blocking is completely empty.",
    ].join('\n');
    const user = [
      "[Original user text]",
      "(See the original-user-text section in requirements.md; the following is verbatim)",
      String(ir && ir.originalText ? ir.originalText : '').slice(0, 4000),
      '',
      "[Data definitions]",
      JSON.stringify(ir && Array.isArray(ir.dataFacts) ? ir.dataFacts : [], null, 2).slice(0, 3000),
      '',
      "[Requirements document requirements.md]",
      markdown.slice(0, 30000),
    ].join('\n');
    let raw = '';
    let parsed = null;
    let reviewError = '';
    for (let attempt = 0; attempt < 2 && !parsed; attempt += 1) {
      try {
        const reviewMessages = attempt === 0
          ? [{ role: 'system', content: system }, { role: 'user', content: user }]
          : [
            { role: 'system', content: "You are a requirements reviewer. Output exactly one valid JSON object, with no Markdown or explanation: {\"clean\":boolean,\"blocking\":[{\"severity\":\"P0\"|\"P1\",\"reqId\":\"REQ-x\",\"issue\":\"...\",\"fix\":\"...\"}]}" },
            { role: 'user', content: `${markdown.slice(0, 12000)}\n\nOutput only JSON.` },
          ];
        const response = await this.#withTimeout(this.modelClient.chat(reviewMessages, [], { signal: this.abortController.signal, temperature: 0, ...(this.subcallReasoningEffort ? { reasoningEffort: this.subcallReasoningEffort } : {}) }), 90000, "Requirements self-review");
        this.#recordSubcallUsage('review_requirements', response.usage, this.subcallReasoningEffort);
        raw = typeof response.content === 'string' && response.content.trim()
          ? response.content
          : (typeof response.reasoningContent === 'string' ? response.reasoningContent : '');
        const start = raw.indexOf('{');
        const end = raw.lastIndexOf('}');
        const candidate = start >= 0 && end > start ? raw.slice(start, end + 1) : raw;
        parsed = JSON.parse(candidate);
      } catch (error) {
        reviewError = String((error && error.message) || error);
      }
    }
    if (!parsed) {
      const summary = `The requirements self-review model output could not be parsed (retry completed): ${reviewError || "non-JSON output"}; call review_requirements again (the existing review is unchanged)`;
      this.events.append(pid, rid, 'tool_result', { callId, name: 'review_requirements', ok: false, summary });
      return JSON.stringify({ ok: false, summary, blocking: [], retry: true });
    }
    const blocking = Array.isArray(parsed && parsed.blocking)
      ? parsed.blocking.filter((item) => item && typeof item === 'object').map((item) => ({
        severity: String(item.severity || 'P0'),
        reqId: String(item.reqId || '').slice(0, 40),
        issue: String(item.issue || '').slice(0, 500),
        fix: String(item.fix || '').slice(0, 500),
      })).slice(0, 20)
      : [];
    let p0 = blocking.filter((item) => String(item.severity || '').toUpperCase() === 'P0');
    let p1 = blocking.filter((item) => String(item.severity || '').toUpperCase() !== 'P0');
    let clean = p0.length === 0;
    this.requirementReviewCount = (this.requirementReviewCount || 0) + 1;
    let downgradeNote = '';
    if (!clean && this.requirementReviewCount >= 3) {
      downgradeNote = `Requirements self-review reached ${this.requirementReviewCount} rounds; the remaining ${p0.length} P0 issues were downgraded to P1; continuing is allowed (hard checks and acceptance remain the delivery gate)`;
      for (const item of blocking) {
        if (String(item.severity || '').toUpperCase() === 'P0') {
          item.severity = 'P1';
          item.issue = `[Round ${this.requirementReviewCount} downgrade] ${item.issue}`;
        }
      }
      p1 = blocking;
      p0 = [];
      clean = true;
    } else if (this.requirementReviewCount >= 4 && p0.length) {
      this.events.append(pid, rid, 'tool_result', { callId, name: 'review_requirements', ok: false, summary: `Requirements semantic self-review still has P0 issues after ${this.requirementReviewCount} consecutive rounds; the automatic loop has stopped: ${p0.slice(0, 3).map((item) => item.issue).join("; ")}` });
      throw new RunFailure(`Requirements semantic self-review still has P0 issues after ${this.requirementReviewCount} consecutive rounds; fix the requirements manually and retry (issues: ${p0.slice(0, 2).map((item) => item.issue).join("; ")})`);
    }
    writeRequirementsReview(projectDir, { markdown, clean, blocking, raw });
    const summary = clean
      ? `Requirements semantic self-review passed (no P0 issues)${p1.length ? `; P1 suggestions: ${p1.length} items, which may be addressed later` : ''}${downgradeNote ? `; ${downgradeNote}` : ''}. Call freeze_requirements_ir immediately. Do not rewrite the IR/requirements.md again, including for P1 issues; freeze before planning/implementation.`
      : `Requirements semantic self-review found ${p0.length} P0 blockers: fix requirements.md / IR, run review_requirements again, then freeze${p1.length ? `; plus ${p1.length} P1 suggestions` : ''}`;
    this.events.append(pid, rid, 'tool_result', { callId, name: 'review_requirements', ok: clean, summary });
    return JSON.stringify({ ok: clean, summary, blocking });
  }

  async #handleAskUser(callId, args, argsError) {
    const pid = this.project.id;
    const rid = this.run.id;
    if (argsError) return this.#rejectAsk(callId, `ask_user arguments are not valid JSON: ${argsError}`);

    let linked;
    if (args.interaction !== undefined) {
      if (this.engine !== 'v2') return this.#rejectAsk(callId, "Interactive requirements questions require the v2 workbench");
      try { linked = prepareInteractionQuestion(this.store.projectDir(pid), args.interaction); }
      catch (error) { return this.#rejectAsk(callId, error.message); }
    }
    const question = linked ? linked.question : typeof args.question === 'string' ? args.question.trim() : '';
    if (!question) return this.#rejectAsk(callId, "ask_user is missing question");
    const options = linked ? linked.options : Array.isArray(args.options)
      ? args.options.map((item) => String(item).trim()).filter((item) => item.length > 0)
      : [];
    if (!linked && (options.length < 2 || options.length > 4)) {
      return this.#rejectAsk(callId, "ask_user requires 2–4 options (options)");
    }
    const project = this.store.readProject(pid) || this.project;
    const clarification = project.clarification || {};
    const phase = project.previewRevision ? 'feedback' : 'initial';
    const max = Number(clarification.max) || this.config.maxQuestions;
    const asked = Number(clarification.asked) || 0;

    if (asked >= max) {
      return this.#rejectAsk(
        callId,
        linked ? `The clarification question budget is exhausted (${asked}/${max}): preserve unresolved questions and continue interactive requirements exploration and candidate interpretations; do not confirm for the user or rewrite the imported primary IR.`
          : `The clarification question budget is exhausted (${asked}/${max}): stop calling ask_user; write requirements.md / spec.ril from the current understanding and call compile_prototype`,
      );
    }
    if (phase === 'initial' && clarification.closed) {
      return this.#rejectAsk(
        callId,
        linked ? "Initial clarification is closed (closed=true): use the interactive requirements exploration prototype and preserve pending questions; do not confirm for the user or rewrite the imported primary IR."
          : "Initial clarification is closed (closed=true): stop calling ask_user; generate or modify the prototype directly and call compile_prototype",
      );
    }

    const nextAsked = asked + 1;
    const questionId = newQuestionId();
    const payload = {
      questionId,
      question: linked ? question : question.slice(0, 500),
      options,
      allowFreeText: linked ? linked.allowFreeText : args.allowFreeText !== false,
      ...(linked ? { interaction: linked.interaction } : {}),
      why: typeof args.why === 'string' ? args.why.slice(0, 300) : '',
      mode: phase,
      questionNumber: nextAsked,
      questionTotal: max,
    };
    const autoClosed = nextAsked >= max;
    this.store.updateProject(pid, (current) => ({
      ...current,
      clarification: {
        ...current.clarification,
        asked: nextAsked,
        max,
        closed: Boolean(current.clarification.closed) || autoClosed,
        pendingQuestionId: questionId,
      },
    }));
    this.store.updateRun(pid, rid, { status: 'waiting_user' });
    this.status = 'waiting_user';
    this.events.append(pid, rid, 'question_asked', payload);
    this.#pauseClock();

    let answer;
    try {
      answer = await this.#waitForAnswer(questionId);
    } finally {
      this.#resumeClock();
    }

    if (!answer || typeof answer !== 'object') answer = { mode: 'text', value: '' };
    this.#recordAnswerConsumption(answer);
    this.store.updateRun(pid, rid, { status: 'running' });
    this.status = 'running';
    this.store.updateProject(pid, (current) => ({
      ...current,
      clarification: {
        ...current.clarification,
        pendingQuestionId: null,
        closed: Boolean(current.clarification.closed) || answer.mode === 'generate_now',
      },
    }));

    let instruction = "The user has answered.";
    if (answer.mode === 'option') {
      instruction = `The user selected the option "${answer.value === undefined ? '' : answer.value}". Continue based on this answer; do not repeat answered questions.`;
    } else if (answer.mode === 'text') {
      instruction = `User answer: ${answer.value === undefined ? '' : answer.value}`;
    } else if (answer.mode === 'ai_decide') {
      instruction =
        "The user selected \"Let AI decide\": choose a reasonable default, record the assumption in the \"AI provisional assumptions\" section of requirements.md, and continue implementation.";
    } else if (answer.mode === 'generate_now') {
      instruction =
        "The user selected \"Generate from the current understanding\": initial clarification is closed (closed=true), so stop calling ask_user. Write requirements.md / prototype/spec.ril from the current understanding, adding modules if needed; call compile_prototype, then publish_preview after compilation passes.";
    }
    const result = {
      ok: true,
      questionId,
      mode: answer.mode,
      instruction,
      ...(answer.interaction ? {interaction:answer.interaction} : {}),
    };
    if (answer.interaction) result.instruction = answer.interaction.status === 'recorded'
      ? "The host has written the real answer into the interaction DSL. Read the latest state first; do not record it for the user or require the user to answer again on the requirements page. Free text still needs an interpretation proposed for user confirmation; preserve the imported primary IR."
      : "The user is deferring the decision. The interaction DSL question stays open; delegation does not confirm business policy. Preserve the imported primary IR and use the requirements exploration prototype to validate the current limited interpretation.";
    if (answer.value !== undefined) result.value = answer.value;
    return JSON.stringify(result);
  }

  #recordAnswerConsumption(answer) {
    if(!answer?.interaction) return;
    // Persist the consumer's acknowledgement before any subsequent model/tool
    // work. It repairs a lost host handoff event after a process restart.
    this.events.append(this.project.id,this.run.id,'question_answer_consumed',{
      questionId:answer.questionId,answerId:answer.answerId,resumeRunId:this.run.id,
    });
  }

  #waitForAnswer(questionId) {
    return new Promise((resolve, reject) => {
      const signal = this.abortController.signal;
      const finish = () => {
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        finish();
        reject(new StopSignal(this.stopReason || "Stopped"));
      };
      this.pending = {
        questionId,
        resolve: (answer) => {
          finish();
          resolve(answer);
        },
        reject: (error) => {
          finish();
          reject(error);
        },
      };
      if (signal.aborted) {
        this.pending = null;
        finish();
        reject(new StopSignal(this.stopReason || "Stopped"));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  // ---------- 主循环 ----------

  async #run() {
    const pid = this.project.id;
    const rid = this.run.id;
    const firstUserContent = this.images.length > 0
      ? [
          { type: 'text', text: this.run.prompt || "Inspect the uploaded screenshot and annotations to understand the requested style or layout changes, then update the prototype accordingly." },
          ...this.images.filter(image => image.note || image.annotations?.length || image.description).map(image => ({type: 'text', text:
            'User image evidence (circle x/y normalized to image bounds; radius relative to shorter edge):\n' + JSON.stringify({
              imageId: image.originalId || null, name: image.name, evidenceHash: image.evidenceHash || null,
              annotations: image.annotations || [], note: image.note || '', description: image.description || '',
            })})),
          ...this.images.map((image) => ({ type: 'image_url', image_url: { url: image.dataUrl, detail: 'high' } })),
        ]
      : (this.run.prompt || '');
    const history = [];
    if (this.engine === 'v2' && this.sessionStore) {
      try {
        let session = this.sessionStore.load(pid);
        if (this.#historyChars(session.messages) > 80000) {
          session = this.sessionStore.compact(pid, session, { maxMessages: 24, maxChars: 60000 });
        }
        this.sessionSummary = summarizeForPrompt(session);
        this.tokenUsage = session.tokenUsage && typeof session.tokenUsage === 'object'
          ? { ...session.tokenUsage }
          : { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
        history.push(...this.#sanitizeHistory(session.messages));
      } catch {
        /* 会话读取失败不阻断新 run */
      }
    }
    let messages = [
      { role: 'system', content: this.#systemMessage() },
      ...history,
      { role: 'user', content: firstUserContent },
    ];
    this.messages = messages;
    let status = 'completed';
    let error = null;
    let finished = false;

    try {
      if (!this.modelClient) {
        throw new RunFailure(
          "No model is configured: set DEEPSEEK_API_KEY in agent-v1/.env (see .env.example), then restart the service",
        );
      }
      this.#recordAnswerConsumption(this.continuation);
      this.status = 'running';

      outer: while (true) {
        if (this.#aborted()) {
          status = 'stopped';
          error = this.stopReason || "Stopped";
          break;
        }
        if (this.modelCalls >= this.config.maxModelCalls) {
          if (this.autoRepairState.active) {
            // 预算用尽保护：先补一次状态摘要再正常结束，不抛硬失败。
            this.autoRepairState.budgetExhausted = true;
            this.autoRepairState.stopReason = 'budget-exhausted';
            await this.#captureAutoRepairState();
            break;
          }
          if (this.engine === 'v2') {
            // v2 是软预算：达到调用上限也优雅结束，保留会话与产物，用户可继续发消息迭代。
            this.autoRepairState.stopReason = 'model-budget';
            this.engineNote = `Reached the model-call limit for this run (${this.config.maxModelCalls} calls); ended gracefully. Send another message to continue iterating`;
            break;
          }
          throw new RunFailure(`Exceeded the model-call limit for this run (${this.config.maxModelCalls})`);
        }
        // v2 软预算：token 压力 / 墙钟超限都优雅结束（不抛硬失败），保证会话与产物可续。
        if (this.engine === 'v2' && Number(this.config.tokenSoftLimit) > 0
          && this.usage.prompt_tokens > Number(this.config.tokenSoftLimit)) {
          this.autoRepairState.stopReason = 'token-soft-limit';
          this.engineNote = `Reached the soft token budget (${this.config.tokenSoftLimit} prompt tokens); ended gracefully. Send another message to continue iterating`;
          if (this.autoRepairState.active) await this.#captureAutoRepairState();
          break;
        }
        if (this.#activeElapsedMs() > this.config.runTimeoutMs) {
          if (this.engine === 'v2') {
            this.autoRepairState.stopReason = 'time-soft-limit';
            this.engineNote = `Reached the soft runtime limit (${Math.round(this.config.runTimeoutMs / 60000)} minutes); ended gracefully. Send another message to continue iterating`;
            if (this.autoRepairState.active) await this.#captureAutoRepairState();
            break;
          }
          throw new RunFailure(
            `Exceeded the runtime limit for this run (${Math.round(this.config.runTimeoutMs / 60000)} minutes)`,
          );
        }

        // P1e：预算收敛分档提示。fast 模式更早提醒（交付目标是粗原型），避免把 calls 耗在打磨/重复发布上。
        if (this.engine === 'v2' && this.budgetHintTier < 2) {
          const fastMode = this.project && this.project.deliveryMode === 'fast';
          const confirmedSource = this.project?.rdlMode?.packageIdentity?.source === 'confirmed-space-release';
          const early = this.convergenceMode === 'early';
          const tier1Ratio = fastMode ? (early ? 0.40 : 0.55) : 0.65;
          const tier2Ratio = fastMode ? (early ? 0.70 : 0.85) : 0.9;
          const ratio = this.modelCalls / this.config.maxModelCalls;
          if (this.budgetHintTier < 2 && ratio >= tier2Ratio) {
            this.budgetHintTier = 2;
            messages.push({
              role: 'user',
              content: confirmedSource
                ? `Execution budget: ${this.modelCalls}/${this.config.maxModelCalls} model calls used. Finish verification of implemented artifacts within the remaining calls. If any required gate cannot pass, stop and report the exact blocker and unfinished bindings; never claim delivery or invoke present to bypass it.`
                : `[Urgent convergence] This run has used ${this.modelCalls}/${this.config.maxModelCalls} model calls and has only ${this.config.maxModelCalls - this.modelCalls} remaining. Call present immediately to deliver, listing unfinished items in the description. If no preview is published, first call publish_preview, then present. Do not spend the remaining budget on new features or visual polish.`,
            });
          } else if (this.budgetHintTier < 1 && ratio >= tier1Ratio) {
            this.budgetHintTier = 1;
            messages.push({
              role: 'user',
              content: confirmedSource
                ? `Execution budget: ${this.modelCalls}/${this.config.maxModelCalls} model calls used. Complete the prescribed contract bindings, run_rdl_hard_checks and real Web interactions, then publish_preview and present only if current source-bound gates pass. Stop adding scope or cosmetic revisions. Do not create legacy IR or REQ acceptance records.`
                : `[Progress convergence] This run has used ${this.modelCalls}/${this.config.maxModelCalls} model calls. If the core functionality works, first publish_preview, then use record_acceptance_batch to record acceptance for all active REQs with existing checks/screenshot evidence, then present. Record acceptance after the last publish_preview; publishing again requires rerecording or refreshing stale records. Do not expand scope or redo visual polish.`,
            });
          }
        }
        this.modelCalls += 1;
        const n = this.modelCalls;
        let response;
        // 每次请求前强制工具消息成对：持久会话历史可能从中间截断一对消息，
        // 直接发给 DeepSeek 会 HTTP 400（role 'tool' 必须有前置 tool_calls）。
        this.#normalizeToolPairs(messages);
        const compactedMessages = this.#compactRunHistoryIfNeeded(messages);
        if (compactedMessages !== messages) {
          messages = compactedMessages;
          this.messages = messages;
        }
        try {
          response = await this.#callModel(messages, n);
        } catch (err) {
          if (this.#aborted()) {
            status = 'stopped';
            error = this.stopReason || "Stopped";
            break;
          }
          if (this.autoRepairState.active) {
            // 稳定性：模型调用失败不再让 run 无信息崩溃；保留最后一次自动复验状态摘要。
            const message = err && err.message ? err.message : String(err);
            this.autoRepairState.stopReason = 'model-error';
            await this.#captureAutoRepairState();
            status = 'failed';
            error = `Model call failed: ${message}`;
            break;
          }
          throw err;
        }

        const content = response.content || '';
        const toolCalls = Array.isArray(response.toolCalls) ? response.toolCalls : [];
        accumulateUsage(this.usage, response.usage);
        accumulateUsage(this.tokenUsage, response.usage);
        if (content.trim()) {
          this.events.append(pid, rid, 'assistant_message', { content });
        }
        messages.push({
          role: 'assistant',
          content: content === '' ? null : content,
          ...(toolCalls.length > 0
            ? {
                tool_calls: toolCalls.map((call) => ({
                  id: call.id,
                  type: 'function',
                  function: { name: call.name, arguments: call.arguments },
                })),
              }
            : {}),
        });
        if (toolCalls.length === 0) {
          const shouldContinue = await this.#maybeAutoVerify(messages);
          if (shouldContinue) continue;
          break;
        }

        // 只读工具并行预取（DSH maxParallelToolCalls 的轻量移植）：
        // 仅当这一批全部是只读工具时才并行，避免与写/浏览器/验收的共享状态竞争。
        const PARALLEL_SAFE_TOOLS = new Set(['read_file', 'list_files', 'skill']);
        const prefetched = new Map();
        if (toolCalls.length > 1 && toolCalls.every((call) => PARALLEL_SAFE_TOOLS.has(String(call.name || '')))) {
          await Promise.all(toolCalls.map(async (call, index) => {
            try {
              const raw = typeof call.arguments === 'string' ? call.arguments : '';
              const parsed = raw.trim() ? JSON.parse(raw) : {};
              prefetched.set(index, await runToolWithTimeout(() => this.runner.execute(String(call.name || ''), parsed), String(call.name || ''), this.toolTimeoutMs));
            } catch (err) {
              prefetched.set(index, { ok: false, summary: `Tool execution exception: ${err && err.message ? err.message : err}`, data: { error: 'tool-exception' } });
            }
          }));
        }
        // The complete assistant/tool batch must stay contiguous. Queue every
        // model-facing notice and image until all corresponding results exist.
        const batchNotices = [];
        for (let callIndex = 0; callIndex < toolCalls.length; callIndex += 1) {
          const call = toolCalls[callIndex];
          if (this.#aborted()) {
            status = 'stopped';
            error = this.stopReason || "Stopped";
            break outer;
          }
          this.toolCalls += 1;
          if (this.toolCalls > this.config.maxToolCalls) {
            throw new RunFailure(`Exceeded the tool-call limit for this run (${this.config.maxToolCalls})`);
          }
          const callId = call.id || `call_${this.toolCalls}`;
          const name = typeof call.name === 'string' ? call.name : '';
          this.lastToolName = name;
          this.currentStage = stageForTool(name);
          const rawArguments = typeof call.arguments === 'string' ? call.arguments : '';
          let args = {};
          let argsError = null;
          try {
            args = rawArguments.trim() ? JSON.parse(rawArguments) : {};
            if (!args || typeof args !== 'object' || Array.isArray(args)) {
              throw new Error("arguments must be a JSON object");
            }
          } catch (err) {
            args = {};
            argsError = err.message;
          }

          if (name === 'ask_user') {
            let toolContent;
            try {
              toolContent = await this.#handleAskUser(callId, args, argsError);
            } catch (err) {
              if (err instanceof StopSignal || this.#aborted()) {
                status = 'stopped';
                error = this.stopReason || "Stopped";
                break outer;
              }
              throw err;
            }
            messages.push({ role: 'tool', tool_call_id: callId, content: toolContent });
            continue;
          }

          if (name === 'review_prototype') {
            let toolContent;
            try {
              toolContent = await this.#handlePrototypeReview(callId);
            } catch (err) {
              toolContent = JSON.stringify({ ok: false, summary: `Prototype review failed: ${(err && err.message) || err}`, blocking: [] });
            }
            messages.push({ role: 'tool', tool_call_id: callId, content: toolContent });
            continue;
          }

          if (name === 'review_plan') {
            let toolContent;
            try {
              toolContent = await this.#handlePlanReview(callId);
            } catch (err) {
              toolContent = JSON.stringify({ ok: false, summary: `Plan review failed: ${(err && err.message) || err}`, blocking: [] });
            }
            messages.push({ role: 'tool', tool_call_id: callId, content: toolContent });
            continue;
          }

          if (name === 'review_requirements') {
            let toolContent;
            try {
              toolContent = await this.#handleRequirementsReview(callId);
            } catch (err) {
              if (err instanceof StopSignal || this.#aborted()) {
                status = 'stopped';
                error = this.stopReason || "Stopped";
                break outer;
              }
              toolContent = JSON.stringify({ ok: false, summary: `Requirements self-review call failed: ${(err && err.message) || err}` });
            }
            messages.push({ role: 'tool', tool_call_id: callId, content: toolContent });
            continue;
          }

          this.events.append(pid, rid, 'tool_call', {
            callId,
            name,
            args: argsError ? { rawArguments } : args,
          });
          let result;
          if (argsError) {
            result = { ok: false, summary: `Tool arguments are not valid JSON: ${argsError}`, data: { error: 'invalid-arguments' } };
          } else if (!this.availableToolNames.has(name)) {
            result = { ok: false, summary: `Unknown tool: ${name}`, data: { error: 'unknown-tool' } };
          } else {
            try {
              result = prefetched.has(callIndex) ? prefetched.get(callIndex) : await runToolWithTimeout(() => this.runner.execute(name, args), name, this.toolTimeoutMs);
            } catch (err) {
              result = {
                ok: false,
                summary: `Tool execution exception: ${err && err.message ? err.message : err}`,
                data: { error: 'tool-exception' },
              };
            }
          }
          if (name === 'publish_preview' && result && result.ok) {
            // 本轮 run 内发布成功：模型自然结束时触发自动复验（autoVerify 未注入时不会有任何效果）。
            this.pendingAutoVerify = true;
            // 复用当前发布证据。仅修复已发现的问题。
            if (this.engine === 'v2') {
              const confirmedSource = this.project?.rdlMode?.packageIdentity?.source === 'confirmed-space-release';
              const summaryText = typeof result.summary === 'string' ? result.summary : '';
              const passed = /hard checks passed|Published successfully|硬检查通过|发布成功/i.test(summaryText);
              const fastMode = this.project && this.project.deliveryMode === 'fast';
              if (confirmedSource && !this.deliveryHinted) {
                this.deliveryHinted = true;
                batchNotices.push({ role: 'user', content: 'Inspect the actual published check report and browser evidence. Repair every blocker and run_rdl_hard_checks again before present; publication alone does not prove that implementation or browser gates passed. Do not create legacy acceptance records or republish solely for cosmetic changes. Any artifact change requires an updated manifest and rerun checks.' });
              } else if (confirmedSource) {
                // The source-specific route owns its delivery and evidence gates.
              } else if (passed && fastMode && !this.deliveryHinted) {
                // P1e：fast 模式跳过视觉打磨轮，直接推动验收记录 + present，减少无谓循环。
                this.deliveryHinted = true;
                batchNotices.push({
                  role: 'user',
                  content: "[Fast delivery convergence] Hard checks passed. Immediately use record_acceptance_batch to record acceptance for all active REQs with existing checks/screenshot evidence, then present. Acceptance must be recorded after the last publish; publishing again requires rerecording. Stop visual polish and repeated publish_preview calls.",
                });
              } else if (passed && fastMode) {
                // fast 模式已提示过交付收敛：不再追加打磨轮。
              } else if (passed && !this.polishHinted) {
                this.polishHinted = true;
                batchNotices.push({
                  role: 'user',
                  content: "[Visual review] Inspect current evidence at 1440×900 and 1280×800 for clipping, readability, keyboard access and the main task. Reuse unchanged screenshots. Fix concrete issues together and republish only changed files. With no changes, proceed to the required acceptance and review checks, then present.",
                });
              } else if (passed && !this.deliveryHinted) {
                this.deliveryHinted = true;
                batchNotices.push({
                  role: 'user',
                  content: "[Delivery reminder] Check that all required reviews and acceptance evidence match this revision before calling present. Include the file list and remaining limitations.",
                });
              }
            }
          }
          if (this.project?.rdlMode?.packageIdentity?.source !== 'confirmed-space-release' && String(process.env.AISEP_ACCEPTANCE_NUDGE || '') !== 'off' && shouldNudgeAcceptanceFailure(name, result, this.acceptanceNudgeSent)) {
            // fix-4 型空转：publish 被需求验收门槛拒绝，模型却继续改代码/重复 publish；这里强制一次「先重录验收」。
            this.acceptanceNudgeSent = true;
            batchNotices.push({
              role: 'user',
              content: "[Acceptance first] Publishing was rejected by the requirements acceptance gate; repeating publish will not pass. First use record_acceptance_batch to rerecord acceptance for all active REQs at the current revision, citing existing checks/screenshot evidence, then publish/present. If modules do not cover some REQs, first complete coverage with declare_modules.",
            });
          }
          result = this.#compactToolResult(name, args, result);
          const imageDataUrl = result && result.data && typeof result.data.__imageDataUrl === 'string'
            ? result.data.__imageDataUrl
            : null;
          const cleanedData = result && result.data !== undefined ? stripInternal(result.data) : undefined;
          const payload = { callId, name, ok: Boolean(result.ok), summary: result.summary };
          if (cleanedData !== undefined) payload.result = cleanedData;
          this.events.append(pid, rid, 'tool_result', payload);
          let toolContent = JSON.stringify({
            ok: Boolean(result.ok),
            summary: result.summary,
            ...(cleanedData === undefined ? {} : { detail: cleanedData }),
          });
          // P1：插入时预算。按单 run 累计量选择内联上限，超大结果落盘归档并给出 ref，避免旧 rule 逐轮重写。
          const resultBudget = this.toolResultChars > TOOL_RESULT_RUN_BUDGET ? TOOL_RESULT_HARD_BUDGET : TOOL_RESULT_INLINE_BUDGET;
          const losslessRdlRead = this.engine === 'v2' && isRdlProject(this.project) && result.ok === true &&
            ['read_rdl_package_semantics', 'read_rdl_development_input', 'read_rdl_task_plan', 'read_rdl_task'].includes(name) &&
            result.data?.__rdlLosslessRead === true && toolContent.length <= RDL_READ_RESULT_MAX_CHARS;
          const budgeted = losslessRdlRead
            ? { text: toolContent, truncated: false }
            : applyToolResultBudget(toolContent, { budget: resultBudget });
          if (budgeted.truncated) {
            try {
              const artifactRef = this.store.writeToolArtifact(pid, rid, callId, toolContent);
              if (artifactRef) budgeted.text = `${budgeted.text}\n[Full result: ${artifactRef}]`;
            } catch { /* 归档失败不阻断 run */ }
          }
          toolContent = budgeted.text;
          this.toolResultChars += toolContent.length;
          messages.push({ role: 'tool', tool_call_id: callId, content: toolContent });
          if (this.engine === 'v2') {
            if (imageDataUrl && this.supportsImages) {
              batchNotices.push({
                role: 'user',
                content: [
                  { type: 'text', text: this.project?.rdlMode?.packageIdentity?.source === 'confirmed-space-release'
                    ? `Screenshot returned by ${name}; inspect the actual visual and interaction state.`
                    : `This is the screenshot of the ${name} page just executed (returned by the system to inspect visual and interaction results).` },
                  { type: 'image_url', image_url: { url: imageDataUrl, detail: 'high' } },
                ],
              });
            }
            this.#noteRepeat(name, args, batchNotices);
            this.#noteFastDraft(name, result, pid, batchNotices);
            this.#noteChangeMinimal(name, result, pid, batchNotices);
          }
        }
        messages.push(...batchNotices);
      }
    } catch (err) {
      if (err instanceof StopSignal || this.#aborted()) {
        status = 'stopped';
        error = this.stopReason || "Stopped";
      } else if (err instanceof RunFailure) {
        status = 'failed';
        error = err.message;
      } else {
        status = 'failed';
        error = err && err.message ? err.message : String(err);
      }
      if (status === 'failed') {
        this.events.append(pid, rid, 'error', { message: error });
      }
    } finally {
      if (!finished) {
        finished = true;
        this.#finalize(status, error);
      }
    }
    return {
      status,
      error,
      usage: totalUsage(this.usage),
      modelCalls: this.modelCalls,
      toolCalls: this.toolCalls,
      ...(this.#autoRepairActive() ? { autoRepair: this.#autoRepairSummary() } : {}),
    };
  }

  // ---------- 内部：闭环自动复验 / 自动修复 ----------

  #autoRepairActive() {
    return Boolean(this.autoRepairState.active);
  }

  /** 调用一次注入的 autoVerify()；任何异常都转成结构化失败，绝不把 run 冲垮。 */
  async #autoVerifyOnce() {
    this.autoRepairState.verifications += 1;
    const round = this.autoRepairState.verifications;
    let outcome;
    try {
      outcome = await this.autoVerify();
    } catch (err) {
      return {
        round,
        ok: false,
        error: err && err.message ? err.message : String(err),
        blockers: [],
        advisories: [],
        failedCases: [],
        revision: null,
        summary: '',
      };
    }
    if (!outcome || typeof outcome !== 'object' || Array.isArray(outcome)) {
      return {
        round,
        ok: false,
        error: "autoVerify returned an empty result",
        blockers: [],
        advisories: [],
        failedCases: [],
        revision: null,
        summary: '',
      };
    }
    const blockers = asList(outcome.blockers);
    return {
      round,
      ok: Boolean(outcome.ok) && blockers.length === 0,
      error: null,
      revision: outcome.revision === undefined ? null : outcome.revision,
      summary: typeof outcome.summary === 'string' ? outcome.summary : '',
      blockers,
      advisories: asList(outcome.advisories),
      failedCases: asList(outcome.failedCases),
    };
  }

  /**
   * agent 真正能修的 blocker：acceptance 映射缺失需要「生成/修复用例」这类用户侧动作，
   * agent 工具集里没有对应工具；把这类阻断项也拿去注入修复轮只会空转烧预算（真实 run 已复现）。
   */
  #actionableBlockers(blockers) {
    return asList(blockers).filter((item) => {
      const scope = item && typeof item === 'object' ? String(item.scope || '') : '';
      return scope !== 'acceptance';
    });
  }

  #autoVerificationPayload(outcome, injected) {
    const blockers = asList(outcome.blockers);
    const advisories = asList(outcome.advisories);
    const failedCases = asList(outcome.failedCases);
    return {
      round: outcome.round,
      repairRound: this.autoRepairState.rounds,
      roundLimit: this.autoRepairState.maxRounds,
      ok: Boolean(outcome.ok),
      revision: outcome.revision === undefined ? null : outcome.revision,
      summary: outcome.summary || (outcome.error ? `Automatic reverification failed: ${outcome.error}` : ''),
      blockers: blockers.slice(0, 20),
      blockersTotal: blockers.length,
      actionableBlockersTotal: this.#actionableBlockers(blockers).length,
      advisories: advisories.slice(0, 20),
      advisoriesTotal: advisories.length,
      ...(failedCases.length ? { failedCases: failedCases.slice(0, 10), failedCasesTotal: failedCases.length } : {}),
      ...(outcome.error ? { error: outcome.error } : {}),
      injected: Boolean(injected),
    };
  }

  /** 模型自然结束时：若本轮发布过且配置了 autoVerify，则自动复验；必要时注入修复轮。 */
  async #maybeAutoVerify(messages) {
    // P1e：v2 完成门禁——模型想结束时，若当前 revision 的验收 stale/缺失，注入确定性提示继续，
    // 而不是直接 end（否则 present 也许成功，但 record 是旧 revision，deliver-confirm 必 409）。
    if (this.engine === 'v2' && !this.completionGateExhausted && String(process.env.AISEP_COMPLETION_GATE || '') !== 'off') {
      const problems = this.#v2CompletionProblems();
      if (problems.length) {
        this.completionGateRounds += 1;
        try {
          this.events.append(this.project.id, this.run.id, 'v2_completion_gate', {
            round: this.completionGateRounds,
            problems,
            revision: (this.store.readProject(this.project.id) || this.project).previewRevision || null,
          });
        } catch { /* 事件失败不阻断 */ }
        if (this.completionGateRounds <= 2 && !this.#aborted()) {
          messages.push({
            role: 'user',
            content: `[Delivery gate] Acceptance for the current revision is not ready (${problems.join("; ")}). Do not finish directly. First use record_acceptance_batch to rerecord acceptance for all active REQs at the current revision, citing existing checks/screenshot evidence, then present. If modules do not cover some REQs, first complete coverage with declare_modules. This is a deterministic system gate; repeatedly saying "done" will not pass.`,
          });
          return true;
        }
        this.completionGateExhausted = true;
      }
    }
    if (!this.#autoRepairActive() || !this.pendingAutoVerify) return false;
    this.pendingAutoVerify = false;
    const pid = this.project.id;
    const rid = this.run.id;
    const outcome = await this.#autoVerifyOnce();
    this.autoRepairState.last = outcome;
    const blockers = asList(outcome.blockers);
    const actionable = this.#actionableBlockers(blockers);
    const canInject =
      !outcome.ok &&
      !outcome.error &&
      actionable.length > 0 &&
      this.autoRepairState.rounds < this.autoRepairState.maxRounds &&
      !this.#aborted();
    this.events.append(pid, rid, 'auto_verification', this.#autoVerificationPayload(outcome, canInject));
    if (canInject) {
      this.autoRepairState.rounds += 1;
      messages.push({ role: 'user', content: this.#buildRepairPrompt(outcome) });
      return true;
    }
    if (!outcome.ok && !outcome.error && blockers.length > 0) {
      this.autoRepairState.exhausted = true;
      const exhaustedMessage = actionable.length === 0
        ? "Blockers remain, but none are within the agent repair scope (for example, missing executable UseCases). The user must generate/fix cases or confirm before retrying."
        : (outcome.summary || "Automatic repair rounds are exhausted and blockers remain");
      this.events.append(pid, rid, 'auto_repair_exhausted', {
        rounds: this.autoRepairState.rounds,
        maxRounds: this.autoRepairState.maxRounds,
        verifications: this.autoRepairState.verifications,
        revision: outcome.revision === undefined ? null : outcome.revision,
        summary: exhaustedMessage,
        message: exhaustedMessage,
        reason: actionable.length === 0 ? 'no-actionable-blockers' : 'rounds-exhausted',
        actionableBlockersTotal: actionable.length,
        blockers: blockers.slice(0, 20),
        blockersTotal: blockers.length,
        advisories: asList(outcome.advisories).slice(0, 20),
        advisoriesTotal: asList(outcome.advisories).length,
      });
    }
    return false;
  }

  /** v2 完成门禁：返回当前 revision 验收未就绪的问题列表（空=可结束）。 */
  #v2CompletionProblems() {
    try {
      const projectDir = this.store && typeof this.store.projectDir === 'function' ? this.store.projectDir(this.project.id) : null;
      if (!projectDir) return [];
      const enforce = fs.existsSync(path.join(projectDir, 'modules.json')) || fs.existsSync(path.join(projectDir, 'requirements-ir.json'));
      if (!enforce) return [];
      const markdown = this.workspace && typeof this.workspace.readFile === 'function'
        ? (this.workspace.readFile(this.project.id, 'requirements.md') || '')
        : '';
      const acceptance = readAcceptanceFile(projectDir);
      const project = this.store.readProject(this.project.id) || this.project;
      const currentRevision = project && project.previewRevision ? project.previewRevision : '';
      const state = computeRequirementAcceptance({
        requirementsMarkdown: markdown,
        acceptance,
        currentRevision,
        evidenceVerifier: (reqId, record) => verifyEvidenceScope({projectDir, scope: record && record.evidenceScope, requirementsMarkdown: markdown}),
      });
      if (!(state.total > 0)) return [];
      const records = acceptance && acceptance.records ? acceptance.records : {};
      const problems = [];
      const nullScoped = Object.entries(records)
        .filter(([, record]) => record && record.status === 'pass' && (!record.evidenceScope || typeof record.evidenceScope !== 'object'))
        .map(([id]) => id);
      if (nullScoped.length) problems.push(`Missing evidenceScope: ${nullScoped.slice(0, 5).join(", ")}`);
      const stale = Array.isArray(state.staleRecords) ? state.staleRecords : [];
      if (stale.length) problems.push(`Stale acceptance (older revision): ${stale.slice(0, 5).join(", ")}`);
      const missing = [...(state.missingEvidence || []), ...(state.missingArtifacts || []), ...(state.missingAtomic || []), ...(state.missingAssertions || []), ...(state.failed || [])];
      if (missing.length) problems.push(`Missing acceptance records: ${missing.slice(0, 5).join(", ")}`);
      if (!state.complete && problems.length === 0) problems.push("Acceptance is incomplete");
      return problems;
    } catch { return []; }
  }

  /** 预算用尽 / 模型失败时：若还有待复验的发布则补一次复验，保证 run_finished 有状态摘要。 */
  async #captureAutoRepairState() {
    if (!this.#autoRepairActive()) return;
    if (!this.pendingAutoVerify) return;
    this.pendingAutoVerify = false;
    const outcome = await this.#autoVerifyOnce();
    this.autoRepairState.last = outcome;
    this.events.append(this.project.id, this.run.id, 'auto_verification', this.#autoVerificationPayload(outcome, false));
  }

  /** 结构化修复指令：阻断项 + 失败用例 + 明确禁止的「作弊」修法。 */
  #buildRepairPrompt(outcome, project = null) {
    const current = project || this.store.readProject(this.project.id) || this.project;
    const revision = outcome.revision || (current && current.previewRevision) || "unknown";
    const blockers = asList(outcome.blockers);
    const advisories = asList(outcome.advisories);
    const failedCases = asList(outcome.failedCases);
    const lines = [
      "[Automatic system reverification] The revision just published failed closed-loop acceptance. Apply targeted fixes for the blockers below.",
      `Current preview revision: ${revision}`,
      '',
      `Blockers (${blockers.length}): `,
    ];
    for (const blocker of blockers.slice(0, 20)) {
      const item = blocker && typeof blocker === 'object' ? blocker : { message: String(blocker) };
      const refs = asList(item.refs).length ? `; related ${asList(item.refs).slice(0, 5).join(', ')}` : '';
      lines.push(`- [${item.scope || 'unknown'}] ${item.id ? `${item.id}: ` : ''}${item.message || ''}${refs}`);
      if (item.evidence) lines.push(`  Evidence: ${String(item.evidence).slice(0, 600)}`);
      if (item.fixHint) lines.push(`  Fix hint: ${item.fixHint}`);
    }
    if (failedCases.length) {
      lines.push('', `Failed cases (${failedCases.length}): `);
      for (const item of failedCases.slice(0, 10)) {
        const name = item.useCaseId || item.ucId || item.id || item.useCase || 'UC';
        const bits = [];
        if (item.name) bits.push(String(item.name));
        if (item.step !== undefined && item.step !== null) bits.push(`Steps ${item.step}`);
        if (item.expected !== undefined && item.expected !== null) bits.push(`Expected ${item.expected}`);
        if (item.actual !== undefined && item.actual !== null) bits.push(`Actual ${item.actual}`);
        if (item.reason) bits.push(String(item.reason));
        lines.push(`- ${name}${bits.length ? `: ${bits.join("; ")}` : ''}`);
      }
    }
    if (advisories.length) {
      lines.push('', `Advisories (${advisories.length}, nonblocking): do not fabricate user confirmation or acceptance; explain them to the user in the reply.`);
    }
    lines.push(
      '',
      "Repair requirements:",
      "1. Change requirements.md / prototype/** only for the blockers above, rerun compile_prototype, and publish a new revision with publish_preview;",
      "2. Do not pass by deleting or weakening acceptance, making assertions optional, changing test data, deleting reqRefs, or bypassing gates;",
      "3. Do not accept advisories or confirm AI assumptions on the user's behalf;",
      "4. Briefly explain the fixes in English; the system will automatically reverify once more.",
    );
    return lines.join('\n').slice(0, 6000);
  }

  /** run_finished 里的 autoRepair 摘要（未注入 autoVerify 时不产生该字段）。 */
  #autoRepairSummary() {
    if (!this.#autoRepairActive()) return null;
    const last = this.autoRepairState.last;
    const blockers = last ? asList(last.blockers) : [];
    const advisories = last ? asList(last.advisories) : [];
    const failedCases = last ? asList(last.failedCases) : [];
    return {
      enabled: true,
      rounds: this.autoRepairState.rounds,
      maxRounds: this.autoRepairState.maxRounds,
      verifications: this.autoRepairState.verifications,
      exhausted: Boolean(this.autoRepairState.exhausted),
      budgetExhausted: Boolean(this.autoRepairState.budgetExhausted),
      stopReason: this.autoRepairState.stopReason || null,
      ok: last ? Boolean(last.ok) : null,
      revision: last && last.revision !== undefined ? last.revision : null,
      lastStatus: last
        ? {
            ok: Boolean(last.ok),
            revision: last.revision === undefined ? null : last.revision,
            summary: last.summary || (last.error ? `Automatic reverification failed: ${last.error}` : ''),
            ...(last.error ? { error: last.error } : {}),
            blockers: blockers.slice(0, 20),
            blockersTotal: blockers.length,
            advisories: advisories.slice(0, 20),
            advisoriesTotal: advisories.length,
            ...(failedCases.length ? { failedCases: failedCases.slice(0, 10), failedCasesTotal: failedCases.length } : {}),
          }
        : null,
    };
  }

  /** 记录「同工具+同参数」重复次数，到 3/5 次时注入循环卫生提醒。 */
  #noteChangeMinimal(name, result, pid, messages) {
    if (this.engine !== 'v2' || name !== 'declare_change_scope' || !result || !result.ok || this.changeMinimalHinted) return;
    let project = null;
    try { project = this.store.readProject(pid); } catch { project = null; }
    if (!project || !project.pendingChange) return;
    this.changeMinimalHinted = true;
    messages.push({
      role: 'user',
      content: "[Minimal change round] This is a change task: change only the behavior/copy the user requested. Unless explicitly requested, do not polish visuals or change layout, spacing, fonts, colors, or component order. CHANGE.md should list only necessary changes. Reverify only affected REQs; unchanged modules inherit through evidenceScope.",
    });
  }

  #noteFastDraft(name, result, pid, messages) {
    if (this.engine !== 'v2') return;
    if (name === 'publish_preview' && result && result.ok) {
      this.draftPublished = true;
      return;
    }
    if (this.draftPublished) return;
    let project = null;
    try { project = this.store.readProject(pid); } catch { project = null; }
    if (!project || project.previewRevision || isRdlProject(project)) return;
    this.prePublishCalls = (this.prePublishCalls || 0) + 1;
    if (this.prePublishCalls >= 8 && !this.fastDraftHinted) {
      this.fastDraftHinted = true;
      messages.push({
        role: 'user',
        content: "[Fast first preview] You have made 8 consecutive tool calls without publishing a preview. Immediately use write_files to write the first version (skip existing index.html/styles.css), then publish_preview to publish a draft. Defer acceptance, visual polish, and repeated screenshots until after the draft to avoid delaying the first prototype.",
      });
    }
  }

  #noteRepeat(name, args, messages) {
    let signature;
    try {
      signature = `${name}:${JSON.stringify(args)}`;
    } catch {
      signature = `${name}:?`;
    }
    const count = (this.repeatCounters.get(signature) || 0) + 1;
    this.repeatCounters.set(signature, count);
    if (count === 3 || count === 5) {
      messages.push({
        role: 'user',
        content: this.project?.rdlMode?.packageIdentity?.source === 'confirmed-space-release'
          ? `Repeated tool call: ${name} has received the same arguments ${count} times. If the result is unchanged, inspect the current files or choose another approach instead of repeating the call.`
          : `[Loop hygiene reminder] You have called ${count} times with identical arguments for ${name}. If results are unchanged, try another approach or inspect the current state with read_file/list_files to avoid an idle loop.`,
      });
    }
  }

  /** 保存会话时去掉 system 与内联图片（只保留可续跑文本历史）。 */
  #historyForSession() {
    const messages = asList(this.messages);
    const result = [];
    for (const message of messages) {
      if (!message || message.role === 'system') continue;
      const content = message.content;
      if (Array.isArray(content)) {
        const textPart = content.find((part) => part && typeof part.text === 'string');
        result.push({ ...message, content: textPart ? textPart.text : "[image/attachment]" });
      } else {
        result.push(message);
      }
    }
    // 只保留最近 40 条，避免 session.json 过大；更早内容进 summary。
    if (result.length > 40) {
      const dropped = result.slice(0, result.length - 40);
      result.splice(0, result.length - 40);
      const summary = summarizeForPrompt({ summary: dropped.map((item) => `${item.role}:${typeof item.content === 'string' ? item.content.slice(0, 80) : ''}`).join('\n') });
      this.sessionSummary = [this.sessionSummary, summary].filter(Boolean).join('\n').slice(-16000);
    }
    return result;
  }

  #finalize(status, error) {
    this.status = status;
    const pid = this.project.id;
    const rid = this.run.id;
    const endedAt = nowIso();
    const usage = totalUsage(this.usage);
    const calls = this.modelCalls;
    const toolCalls = this.toolCalls;
    const subcalls = this.subcallCount || 0;
    try {
      this.store.updateRun(pid, rid, {
        status,
        endedAt,
        usage,
        error: error || null,
        calls,
        toolCalls,
        subcalls,
        usageMissing: usage === null && calls > 0,
        promptAssembly: this.promptAssembly || null,
        runHistoryCompactions: this.runHistoryCompactions || 0,
        subcallReasoningEffective: this.subcallReasoningEffort,
        fastReviewPolicy: this.fastReviewPolicy,
        fastDeterministicReviews: this.fastDeterministicReviews || 0,
        toolTimeoutMs: this.toolTimeoutMs,
        ...(subcalls ? { subcallUsage: this.subcallUsage || null } : {}),
      });
      this.store.updateProject(pid, (current) => ({
        ...current,
        activeRunId: null,
        clarification: { ...current.clarification, pendingQuestionId: null },
        updatedAt: endedAt,
      }));
      this.events.append(pid, rid, 'run_finished', {
        status,
        usage,
        calls,
        toolCalls,
        ...(subcalls ? { subcalls } : {}),
        ...(subcalls && this.subcallUsage ? { subcallUsage: this.subcallUsage } : {}),
        ...(this.promptAssembly ? { promptAssembly: { profile: this.promptAssembly.profile, phase: this.promptAssembly.phase, chars: this.promptAssembly.chars, estimatedTokens: this.promptAssembly.estimatedTokens } } : {}),
        ...(error ? { error } : {}),
        ...(this.#autoRepairActive() ? { autoRepair: this.#autoRepairSummary() } : {}),
        ...(this.autoRepairState.budgetExhausted ? { budgetExhausted: true } : {}),
        ...(this.autoRepairState.stopReason === 'budget-exhausted'
          ? { note: "Model-call budget exhausted: preserved the last verification state and ended normally" }
          : {}),
        ...(this.engineNote ? { note: this.engineNote } : {}),
      });
      // v2：每轮结束把会话写盘（失败/取消也保存，保证下次可续）。
      if (this.engine === 'v2' && this.sessionStore && Array.isArray(this.messages)) {
        try {
          this.sessionStore.save(pid, {
            messages: this.#historyForSession(),
            summary: this.sessionSummary,
            tokenUsage: this.tokenUsage,
          });
        } catch {
          /* 会话写失败不阻断 run 结束 */
        }
      }
    } catch {
      /* 落盘失败也要通知 server 释放活动 run */
    }
    try {
      if (typeof this.hooks.onFinished === 'function') {
        this.hooks.onFinished({ projectId: pid, runId: rid, status, error: error || null });
      }
    } catch {
      /* 忽略 hook 异常 */
    }
  }
}

export function createRunLoop(options) {
  return new RunLoop(options);
}







