/* 右侧面板：RIL-C 原型 iframe 与 需求 / 覆盖率 / 版本 / 轨迹 / 源码 五个数据标签页。
   动态文本全部走 textContent / DOM 节点；预览 iframe 固定 sandbox="allow-scripts"。 */

import { el, clear, icon, markdown, timeText, shortHash, oneLine, prettyJson, fmtDuration, openModal } from './dom.js';
import { api } from './api.js';
import { emptyState, segmented, stat, statusBadge } from './components.js';
import { renderRequirementInteraction } from './requirement-interaction.js';
import { renderRequirementsModelPanel } from './requirements-model.js';
import { renderProjectSpecification } from './project-specification.js';

const TABS = [
  ['preview', '原型'],
  ['specification', '规格'],
  ['requirements', '需求台账'],
  ['ir', '需求 IR'],
  ['quality', '需求质量'],
  ['iteration', '迭代'],
  ['trace', '追溯'],
  ['coverage', '覆盖率'],
  ['verification', '闭环状态'],
  ['pipeline', '流水线'],
  ['revisions', '版本'],
  ['trajectory', '轨迹'],
  ['source', '源码'],
];

const RUN_STATUS = {
  running: '运行中',
  waiting_user: '等待回答',
  stopped: '已停止',
  failed: '失败',
  completed: '已完成',
  interrupted: '已中断',
  blocked: 'Execution state unresolved',
};

/* ---------- S75 闭环状态：字段/分组/容错助手 ---------- */

const STATUS_SCOPE_LABELS = {
  gate: '门禁',
  runtime: '运行验收',
  acceptance: '验收覆盖',
  nfr: '非功能',
  consistency: '证据一致性',
  baseline: '需求基线',
  copy: '原型文案',
  compile: '编译',
  requirements: '需求',
  quality: '需求质量',
};

/** advisories 展示分组顺序；未列出的 kind 追加在最后。 */
const ADVISORY_GROUPS = [
  ['assumption', '假设'],
  ['acceptance-depth', '验收深度'],
  ['matrix', '矩阵'],
  ['open-decision', '未决决策'],
  ['baseline', '基线'],
  ['ai-review', 'AI 评审'],
  ['runtime-warn', '运行警告'],
  ['heuristic', '启发式映射'],
];

/** 状态接口不可用/超时时使用的最大等待，避免面板无限 loading。 */
const STATUS_TIMEOUT_MS = 12000;

function scopeLabel(scope) {
  return STATUS_SCOPE_LABELS[scope] || (scope ? String(scope) : '其他');
}

function advisoryLabel(kind) {
  const found = ADVISORY_GROUPS.find(([id]) => id === kind);
  return found ? found[1] : (kind ? String(kind) : '其他');
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function statusBlockers(status) {
  return status && Array.isArray(status.blockers) ? status.blockers : [];
}

function statusAdvisories(status) {
  return status && Array.isArray(status.advisories) ? status.advisories : [];
}

function statusPendingAssumptions(status) {
  return status && Array.isArray(status.pendingAssumptions) ? status.pendingAssumptions : [];
}

function statusRevisionText(status) {
  return status && status.revision ? String(status.revision) : '';
}

function statusVerified(status, fallbackRelease) {
  const release = (status && status.release) || fallbackRelease || null;
  return Boolean(release && release.verified === true);
}

function runtimeStepText(step) {
  if (typeof step === 'string') return step;
  if (!step || typeof step !== 'object') return String(step === undefined || step === null ? '' : step);
  return step.message || step.label || step.title || step.action || step.description
    || (step.index !== undefined ? `第 ${step.index} 步` : '失败步骤');
}

function withTimeout(promise, ms = STATUS_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`读取超时（${Math.round(ms / 1000)}s）`)), ms);
    Promise.resolve(promise).then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error) => { window.clearTimeout(timer); reject(error); },
    );
  });
}

function countText(value) {
  if (Array.isArray(value)) return String(value.length);
  if (typeof value === 'number') return String(value);
  return '—';
}

function eventSummary(event) {
  const payload = event.payload || {};
  switch (event.type) {
    case 'run_started': return `开始运行 · ${oneLine(payload.prompt || '', 80)}`;
    case 'user_message': return oneLine(payload.text || payload.content || '', 100);
    case 'assistant_message': return oneLine(payload.content || payload.text || '', 100);
    case 'question_asked': return oneLine(payload.question || payload.questionId || '', 100);
    case 'question_answered': return `${payload.questionId || ''} → ${payload.value || payload.answerId || payload.mode || ''}`;
    case 'model_request': return `模型请求 #${payload.n ?? ''}`;
    case 'model_response': return `模型响应 #${payload.n ?? ''}`;
    case 'tool_call': return `${payload.name || 'tool'} 调用`;
    case 'tool_result': return `${payload.name || 'tool'} · ${payload.ok === false ? '失败' : '成功'}`;
    case 'compile_result': return `编译${payload.ok ? '通过' : '失败'} · ${payload.buildHash ? String(payload.buildHash).slice(0, 10) + '…' : ''}`;
    case 'preview_published': return `发布预览 ${payload.revision || ''}`;
    case 'run_finished': return `运行结束 · ${RUN_STATUS[payload.status] || payload.status || ''}${payload.error ? ` · ${payload.error}` : ''}`;
    case 'error': return `错误 · ${payload.message || ''}`;
    default: return '';
  }
}

function levelClass(level) {
  return level === 'error' ? 'is-error' : 'is-warning';
}

// ---------- 轨迹统计（dsh 风格：运行/tokens/编译/发布聚合 + 每次运行折叠） ----------

function eventTime(event) {
  const time = event && event.time ? Date.parse(event.time) : NaN;
  return Number.isFinite(time) ? time : null;
}

export function usageNumbers(usage) {
  if (!usage || typeof usage !== 'object') return { prompt: 0, completion: 0, cached: 0, miss: 0, reasoning: 0, total: 0 };
  const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  const prompt = num(usage.prompt_tokens ?? usage.promptTokens ?? usage.input_tokens ?? usage.inputTokens);
  const completion = num(usage.completion_tokens ?? usage.completionTokens ?? usage.output_tokens ?? usage.outputTokens);
  const cached = num(usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens);
  const cachedMiss = num(usage.prompt_cache_miss_tokens);
  const miss = cachedMiss || Math.max(0, prompt - cached);
  const reasoning = num(usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoning_tokens);
  const total = num(usage.total_tokens ?? usage.totalTokens) || prompt + completion;
  return { prompt, completion, cached, miss, reasoning, total };
}

export function addUsage(target, usage) {
  const next = usageNumbers(usage);
  target.prompt += next.prompt;
  target.completion += next.completion;
  target.cached += next.cached;
  target.miss += next.miss;
  target.reasoning += next.reasoning;
  target.total += next.total;
}

function fmtTokens(value) {
  const n = Number(value) || 0;
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function fmtPct(value, digits = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(digits)}%`;
}

function fmtCostUsd(value) {
  const n = Number(value) || 0;
  if (Math.abs(n) >= 1) return `$${n.toFixed(2)}`;
  if (Math.abs(n) >= 0.01) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(4)}`;
}

// ---------- 缓存 / 费用估算（与 scripts/token-compression-report.mjs 同口径，常量可调） ----------
// 价格：USD / 1M tokens（DeepSeek flash 官方区间中值）；谷时（北京时间 00:30–08:30）×0.5 近似。
const COST_MODEL = { cacheHit: 0.0045, cacheMiss: 0.225, output: 0.9, unit: 1000000, offPeakDiscount: 0.5 };
const SHANGHAI_CLOCK = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false });

export function isOffPeakDate(timeMs) {
  const time = Number(timeMs);
  if (!Number.isFinite(time) || time <= 0) return false;
  try {
    const parts = SHANGHAI_CLOCK.formatToParts(new Date(time));
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    const minute = Number(parts.find((part) => part.type === 'minute')?.value);
    const minutes = (Number.isFinite(hour) ? hour % 24 : 0) * 60 + (Number.isFinite(minute) ? minute : 0);
    return minutes >= 30 && minutes < 8 * 60 + 30;
  } catch {
    return false;
  }
}

export function estimateCostUsd(totals, timeMs) {
  const factor = isOffPeakDate(timeMs) ? COST_MODEL.offPeakDiscount : 1;
  return (
    (totals.cached / COST_MODEL.unit) * COST_MODEL.cacheHit
    + (totals.miss / COST_MODEL.unit) * COST_MODEL.cacheMiss
    + (totals.completion / COST_MODEL.unit) * COST_MODEL.output
  ) * factor;
}

// 轨迹阶段分布小图（工具名 → 阶段；与 engine2/steps.mjs TOOL_PHASE 对齐，browser_* → implement，未知 → run）。
// planning/synthesis/verification 为 P0 ledger.stage 新词汇，保留在此以便后续优先使用 ledger 时直接展示。
const TRAJ_STAGES = [
  ['clarify', '澄清', '#22d3ee'],
  ['requirements', '需求 IR', '#60a5fa'],
  ['planning', '规划', '#818cf8'],
  ['modules', '模块/合同', '#a78bfa'],
  ['scope', '范围合同', '#f472b6'],
  ['implement', '实现', '#38bdf8'],
  ['synthesis', '综合/发布', '#0ea5e9'],
  ['checks', '硬检查', '#fbbf24'],
  ['acceptance', '验收', '#34d399'],
  ['delivery', '交付', '#fb923c'],
  ['verification', '验证/走查', '#facc15'],
  ['run', '运行/其他', '#64748b'],
];
const TRAJ_STAGE_LABELS = new Map(TRAJ_STAGES.map(([id, label]) => [id, label]));
const TRAJ_STAGE_COLORS = new Map(TRAJ_STAGES.map(([id, , color]) => [id, color]));
const TRAJ_TOOL_PHASE = new Map([
  ['ask_user', 'clarify'], ['write_requirements_ir', 'requirements'], ['write_requirements', 'requirements'],
  ['freeze_requirements_ir', 'requirements'], ['declare_modules', 'modules'], ['declare_change_scope', 'scope'],
  ['write_file', 'implement'], ['edit_file', 'implement'], ['delete_file', 'implement'], ['publish_preview', 'implement'],
  ['run_hard_checks', 'checks'], ['hard-checks', 'checks'], ['record_acceptance', 'acceptance'],
  ['present', 'delivery'], ['deliver-confirm', 'delivery'],
]);

function trajToolPhase(name) {
  const key = String(name || '');
  if (TRAJ_TOOL_PHASE.has(key)) return TRAJ_TOOL_PHASE.get(key);
  if (/^browser_/.test(key)) return 'implement';
  return 'run';
}

function emptyTrajPhases() {
  return new Map(TRAJ_STAGES.map(([id]) => [id, 0]));
}

function statusChipClass(status) {
  if (status === 'completed') return 'is-ok';
  if (status === 'failed' || status === 'stopped' || status === 'interrupted') return 'is-bad';
  if (status === 'waiting_user') return 'is-warn';
  return '';
}

export function summarizeRun(events) {
  const phases = emptyTrajPhases();
  const summary = {
    status: '',
    model: '',
    prompt: '',
    error: '',
    startedAt: null,
    endedAt: null,
    durationMs: null,
    modelCalls: 0,
    tools: 0,
    compileTotal: 0,
    compileOk: 0,
    revisions: 0,
    events: events.length,
    usage: { prompt: 0, completion: 0, cached: 0, miss: 0, reasoning: 0, total: 0 },
    costUsd: 0,
    offPeakCalls: 0,
    phases,
  };
  for (const event of events) {
    const payload = event.payload || {};
    const time = eventTime(event);
    if (event.type === 'run_started') {
      if (summary.startedAt === null) summary.startedAt = time;
      summary.status = summary.status || 'running';
      summary.model = payload.model || summary.model;
      summary.prompt = payload.prompt || summary.prompt;
    } else if (event.type === 'model_response') {
      summary.modelCalls += 1;
      const totals = usageNumbers(payload.usage);
      addUsage(summary.usage, payload.usage);
      summary.costUsd += estimateCostUsd(totals, time);
      if (isOffPeakDate(time)) summary.offPeakCalls += 1;
    } else if (event.type === 'tool_call') {
      summary.tools += 1;
      const phase = trajToolPhase(payload.name);
      phases.set(phase, (phases.get(phase) || 0) + 1);
    } else if (event.type === 'compile_result') {
      summary.compileTotal += 1;
      if (payload.ok) summary.compileOk += 1;
    } else if (event.type === 'preview_published') {
      summary.revisions += 1;
    } else if (event.type === 'run_finished') {
      summary.status = payload.status || summary.status;
      summary.endedAt = time !== null ? time : summary.endedAt;
      summary.error = payload.error || summary.error;
      const totals = usageNumbers(payload.usage);
      if (totals.total > summary.usage.total) {
        summary.usage = {
          ...totals,
          cached: totals.cached || summary.usage.cached,
          miss: totals.miss || summary.usage.miss,
        };
      }
    }
  }
  if (summary.startedAt === null && events.length) summary.startedAt = eventTime(events[0]);
  if (summary.endedAt === null && events.length) summary.endedAt = eventTime(events[events.length - 1]);
  summary.durationMs = summary.startedAt !== null && summary.endedAt !== null
    ? Math.max(0, summary.endedAt - summary.startedAt)
    : null;
  const cacheTotal = summary.usage.cached + summary.usage.miss;
  summary.cacheHitRate = cacheTotal ? summary.usage.cached / cacheTotal : null;
  return summary;
}

export function summarizeAll(runEventGroups) {
  const all = {
    runs: runEventGroups.length,
    modelCalls: 0,
    tools: 0,
    compileTotal: 0,
    compileOk: 0,
    revisions: 0,
    events: 0,
    usage: { prompt: 0, completion: 0, cached: 0, miss: 0, reasoning: 0, total: 0 },
    costUsd: 0,
    offPeakCalls: 0,
    phases: emptyTrajPhases(),
  };
  for (const events of runEventGroups) {
    const run = summarizeRun(events);
    all.modelCalls += run.modelCalls;
    all.tools += run.tools;
    all.compileTotal += run.compileTotal;
    all.compileOk += run.compileOk;
    all.revisions += run.revisions;
    all.events += run.events;
    all.usage.prompt += run.usage.prompt;
    all.usage.completion += run.usage.completion;
    all.usage.cached += run.usage.cached;
    all.usage.miss += run.usage.miss;
    all.usage.reasoning += run.usage.reasoning;
    all.usage.total += run.usage.total;
    all.costUsd += run.costUsd;
    all.offPeakCalls += run.offPeakCalls;
    for (const [phase, count] of (run.phases || new Map()).entries()) {
      all.phases.set(phase, (all.phases.get(phase) || 0) + count);
    }
  }
  const cacheTotal = all.usage.cached + all.usage.miss;
  all.cacheHitRate = cacheTotal ? all.usage.cached / cacheTotal : null;
  return all;
}

// ---------- P2-C 投影与覆盖（需求台账 DSL 面板的只读卡片） ----------

const PROJECTION_STATE_LABELS = { projected: '已投影', partial: '部分覆盖', uncompiled: '未编译', missing: '缺失' };
const PROJECTION_STATE_TONES = { projected: 'ok', partial: 'info', uncompiled: 'warn', missing: 'bad' };
const PROJECTION_STATE_COLORS = { projected: '#34d399', partial: '#38bdf8', uncompiled: '#fbbf24', missing: '#f87171' };

function normalizeProjectionState(value) {
  const text = String(value || '').toLowerCase();
  if (['projected', 'compiled', 'mapped'].includes(text)) return 'projected';
  if (['partial', 'partially_projected', 'partially_compiled'].includes(text)) return 'partial';
  if (['uncompiled', 'manual', 'unsupported'].includes(text)) return 'uncompiled';
  if (['missing', 'absent'].includes(text)) return 'missing';
  return 'uncompiled';
}

function normalizeProjectionRow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const gaps = Array.isArray(raw.gaps) ? raw.gaps : [];
  const resolvedGaps = Array.isArray(raw.resolvedGaps) ? raw.resolvedGaps : [];
  return {
    reqId: String(raw.reqId || raw.requirementId || raw.id || ''),
    title: String(raw.title || raw.statement || ''),
    nodeId: raw.nodeId || (raw.node && (raw.node.id || raw.node)) || null,
    state: normalizeProjectionState(raw.state !== undefined ? raw.state : raw.status),
    gaps: gaps.filter((gap) => gap && typeof gap === 'object').map((gap) => ({
      kind: String(gap.kind || gap.type || 'gap'),
      reasonCode: String(gap.reasonCode || gap.reason || gap.code || ''),
      rawText: String(gap.rawText || gap.statement || gap.text || ''),
    })),
    resolvedGaps: resolvedGaps.filter((gap) => gap && typeof gap === 'object').map((gap) => ({
      kind: String(gap.kind || gap.type || 'gap'),
      rawText: String(gap.rawText || gap.statement || gap.text || ''),
      resolvedBy: String(gap.resolvedBy || gap.mappedBy || ''),
      resolvedKind: String(gap.resolvedKind || gap.kind || ''),
    })),
    projectedRules: (Array.isArray(raw.projectedRules) ? raw.projectedRules : []).map((item) => (typeof item === 'string' ? item : item && (item.id || item.ruleId))).filter(Boolean),
    mappedRules: (Array.isArray(raw.mappedRules) ? raw.mappedRules : Array.isArray(raw.rules) ? raw.rules : []).map((item) => (typeof item === 'string' ? item : item && (item.id || item.ruleId))).filter(Boolean),
    executionInScope: raw.executionInScope === true ? true : raw.executionInScope === false ? false : null,
  };
}

/**
 * 由 /dsl-workspace view 与只读 /domain-coverage 视图构建“投影与覆盖”模型（纯函数，可在 Node 测试）。
 * 数据优先用 view.projection / view.coverage；缺失时返回 available:false（UI 显示“尚未投影”）。
 */
export function buildProjectionCoverageModel(workspace = null, coverageView = null) {
  const projection = workspace && workspace.projection && typeof workspace.projection === 'object' ? workspace.projection : null;
  const view = coverageView && typeof coverageView === 'object' ? coverageView : null;
  const report = view && view.report && typeof view.report === 'object' ? view.report : null;
  const summaryRaw = (report && report.summary)
    || (view && view.summary)
    || (workspace && workspace.coverage && workspace.coverage.summary)
    || (projection && projection.coverageSummary)
    || null;
  const summaryBase = summaryRaw && typeof summaryRaw === 'object'
    ? {
      total: Number(summaryRaw.total) || 0,
      projected: Number(summaryRaw.projected) || 0,
      partial: Number(summaryRaw.partial) || 0,
      uncompiled: Number(summaryRaw.uncompiled) || 0,
      missing: Number(summaryRaw.missing) || 0,
      totalRules: Number(summaryRaw.totalRules) || 0,
    }
    : null;
  const rawRows = Array.isArray(report && report.reqs) ? report.reqs
    : Array.isArray(report && report.requirements) ? report.requirements
      : [];
  const reqs = rawRows.map(normalizeProjectionRow).filter((row) => row && row.reqId);
  const gaps = [];
  const resolvedGaps = [];
  const projectedRules = [];
  for (const row of reqs) {
    for (const gap of row.gaps) gaps.push({ reqId: row.reqId, ...gap });
    for (const gap of row.resolvedGaps || []) resolvedGaps.push({ reqId: row.reqId, ...gap });
    for (const rule of row.projectedRules || []) projectedRules.push({ reqId: row.reqId, ruleId: rule });
  }
  const summary = summaryBase
    ? {
      ...summaryBase,
      gaps: gaps.length,
      resolvedGaps: resolvedGaps.length,
      projectedRules: projectedRules.length,
      passed: 0,
    }
    : null;
  const coverageSummaryValid = summary && (summary.total > 0 || summary.projected > 0 || summary.partial > 0 || summary.uncompiled > 0 || summary.missing > 0);
  const available = Boolean(projection) || Boolean(coverageSummaryValid);
  const requirementIrHash = (projection && projection.requirementIrHash)
    || (report && report.requirementIrHash)
    || (view && view.requirementIrHash)
    || null;
  const candidateRevision = (view && view.candidateRevision)
    || (projection && projection.candidateRevision)
    || (report && report.candidateRevision)
    || null;
  const coveragePath = (view && view.path) || (projection && projection.coveragePath) || null;
  const scopeRaw = (report && report.executionScope) || (workspace && workspace.scope) || null;
  const currentCompilation = workspace && Array.isArray(workspace.compilations)
    ? workspace.compilations.find((item) => item && item.id === workspace.currentCompilationId) || workspace.compilations[workspace.compilations.length - 1]
    : null;
  const executionScope = scopeRaw ? {
    scopeId: scopeRaw.scopeId || scopeRaw.id || null,
    readiness: scopeRaw.readiness || (currentCompilation && currentCompilation.readiness) || 'not_run',
    commandCount: Array.isArray(scopeRaw.commandIds) ? scopeRaw.commandIds.length : 0,
  } : null;
  const runs = workspace && Array.isArray(workspace.runs) ? workspace.runs.filter((item) => item && item.runId) : [];
  const latestRun = runs[runs.length - 1] || null;
  const run = latestRun ? {
    runId: latestRun.runId,
    execution: latestRun.execution || null,
    current: latestRun.current === true ? true : latestRun.current === false ? false : null,
    artifactIntegrity: latestRun.artifactIntegrity || null,
    verifiedAcceptance: latestRun.verifiedAcceptance === true,
  } : null;
  // P3 采用状态：fixture 技术验证 vs user_event 采用已记录（formalPolicyAdopted / adoptionId / confirmationId）。
  const trust = workspace && workspace.trust && typeof workspace.trust === 'object' ? workspace.trust : {};
  const adoptions = workspace && Array.isArray(workspace.adoptions) ? workspace.adoptions.filter((item) => item && (item.id || item.kind)) : [];
  const latestAdoption = adoptions[adoptions.length - 1] || null;
  const baseline = workspace && workspace.baseline && typeof workspace.baseline === 'object' ? workspace.baseline : null;
  const adoptionAuthority = (latestAdoption && (latestAdoption.authority || (latestAdoption.evidence && latestAdoption.evidence.authority)))
    || trust.authority
    || (baseline && baseline.mode === 'project' ? 'user_event' : baseline && baseline.mode === 'fixture' ? 'fixture_policy' : 'unadopted');
  const adoptionMode = adoptionAuthority === 'user_event'
    ? 'user_event'
    : (baseline && baseline.mode === 'fixture') || (latestAdoption && latestAdoption.kind === 'fixture') || adoptionAuthority === 'fixture_policy'
      ? 'fixture'
      : latestAdoption ? 'unknown' : 'unadopted';
  const adoptionConfirmation = workspace && workspace.adoptionConfirmations && workspace.adoptionConfirmations.latest
    ? workspace.adoptionConfirmations.latest
    : null;
  const adoption = {
    mode: adoptionMode,
    modeLabel: adoptionMode === 'user_event' ? 'user_event 采用已记录' : adoptionMode === 'fixture' ? 'fixture 技术验证' : adoptionMode === 'unadopted' ? '未采用（unadopted）' : '采用状态未知',
    tone: adoptionMode === 'user_event' ? 'ok' : adoptionMode === 'fixture' ? 'warn' : 'neutral',
    authority: adoptionAuthority,
    formalPolicyAdopted: Boolean(
      trust.formalPolicyAdopted === true
      || (latestAdoption && latestAdoption.formalPolicyAdopted === true)
      || (baseline && baseline.mode === 'project'),
    ),
    adoptionId: (latestAdoption && latestAdoption.id) || null,
    adoptionKind: (latestAdoption && latestAdoption.kind) || null,
    confirmationId: (latestAdoption && (latestAdoption.confirmationId || (latestAdoption.confirmation && latestAdoption.confirmation.confirmationId)))
      || (workspace && workspace.confirmationId)
      || (workspace && workspace.adoptionConfirmation && workspace.adoptionConfirmation.confirmationId)
      || (trust && trust.confirmationId)
      || (projection && projection.confirmationId)
      || (adoptionConfirmation && adoptionConfirmation.confirmationId)
      || null,
    confirmationStatus: adoptionConfirmation ? adoptionConfirmation.status || null : null,
    decisionCount: Number(trust.decisionCount) || (latestAdoption && Array.isArray(latestAdoption.decisionIds) ? latestAdoption.decisionIds.length : 0),
    baselineMode: baseline ? baseline.mode || null : null,
    scopeMode: workspace && workspace.scope ? workspace.scope.mode || null : null,
    verifiedAcceptance: run ? run.verifiedAcceptance : false,
  };
  return {
    available,
    requirementIrHash,
    requirementIrHashShort: requirementIrHash ? shortHash(requirementIrHash, 12) : '',
    requirementIrFrozenAt: (projection && projection.requirementIrFrozenAt) || null,
    candidateRevision,
    coveragePath,
    coverageAt: (report && report.generatedAt) || (view && view.generatedAt) || (projection && projection.generatedAt) || null,
    summary,
    reqs,
    gaps,
    resolvedGaps,
    run,
    adoption,
    executionScope,
    hasCoverageDetails: Boolean(report),
  };
}

/** 只读“投影与覆盖”卡片（纯 DOM/CSS，不引外网；不包含任何写操作按钮）。 */
export function renderProjectionCoverageCard(model) {
  const available = Boolean(model && model.available);
  const summary = (model && model.summary) || null;
  const title = available && summary
    ? `投影与覆盖 · 已投影 ${summary.projected}/${summary.total}${summary.partial ? ` · 部分 ${summary.partial}` : ''}${summary.uncompiled ? ` · 未编译 ${summary.uncompiled}` : ''}${summary.missing ? ` · 缺失 ${summary.missing}` : ''}`
    : '投影与覆盖 · 尚未投影';
  const card = el('details', {
    class: 'gate-card',
    open: true,
    'data-guide': 'projection-coverage',
    'data-readonly': 'true',
    'data-projection-available': available ? 'true' : 'false',
  }, el('summary', { text: title }));
  if (!available) {
    card.appendChild(el('p', { class: 'pane-sub', text: '尚未投影：当前项目没有 Requirement IR → DSL 的投影/覆盖数据。DSL 面板初始化投影工作区并编译后，这里会显示 REQ↔DSL 覆盖与缺口。' }));
    return card;
  }
  const gapCount = model.gaps.length;
  const resolvedCount = (model.resolvedGaps || []).length;
  const meta = [];
  if (model.requirementIrHashShort) meta.push(`frozen IR ${model.requirementIrHashShort}`);
  if (model.candidateRevision) meta.push(`candidate ${model.candidateRevision}`);
  if (model.coveragePath) meta.push(`coverage ${model.coveragePath}`);
  card.appendChild(el('p', { text: `需求台账的只读投影视图（不是业务验收）。${meta.join(' · ')}` }));
  if (model.adoption) {
    const adoption = model.adoption;
    const adoptionBadge = statusBadge(adoption.modeLabel, adoption.tone || 'neutral');
    const details = [];
    if (adoption.adoptionId) details.push(`adoptionId ${shortHash(adoption.adoptionId, 14)}`);
    if (adoption.confirmationId) details.push(`confirmationId ${shortHash(adoption.confirmationId, 14)}`);
    if (adoption.adoptionKind) details.push(`kind ${adoption.adoptionKind}`);
    if (adoption.baselineMode) details.push(`baseline ${adoption.baselineMode}`);
    card.appendChild(el('p', { class: 'pane-sub', 'data-projection-adoption': adoption.mode },
      '采用状态：', adoptionBadge,
      ` formalPolicyAdopted=${adoption.formalPolicyAdopted ? 'true' : 'false'} · verifiedAcceptance=${adoption.verifiedAcceptance ? 'true' : 'false'}（验收仍技术证据，不是业务验收）${details.length ? ` · ${details.join(' · ')}` : ''}`,
    ));
  }
  if (summary) {
    card.appendChild(el('div', { class: 'coverage-summary' },
      stat(`${summary.total}`, '覆盖行'),
      stat(`${summary.projected}`, '已投影', { tone: 'ok' }),
      stat(`${summary.partial || 0}`, '部分覆盖', { tone: (summary.partial || 0) ? 'info' : '' }),
      stat(`${summary.uncompiled}`, '未编译', { tone: 'warn' }),
      stat(`${summary.missing}`, '缺失', { tone: 'bad' }),
      stat(`${gapCount}`, '剩余 gaps', { tone: gapCount ? 'warn' : 'ok' }),
      stat(`${resolvedCount}`, 'resolved（≠pass）'),
      stat('0', 'passed'),
    ));
    const bar = el('div', {
      style: { display: 'flex', height: '10px', marginTop: '8px', borderRadius: '6px', overflow: 'hidden', background: 'rgba(148,163,184,.15)', gap: '1px' },
      title: `覆盖构成：已投影 ${summary.projected} / 部分 ${summary.partial || 0} / 未编译 ${summary.uncompiled} / 缺失 ${summary.missing}`,
    });
    for (const state of ['projected', 'partial', 'uncompiled', 'missing']) {
      const value = summary[state] || 0;
      if (!value) continue;
      bar.appendChild(el('span', {
        style: { display: 'block', height: '100%', width: `${(value / (summary.total || 1)) * 100}%`, background: PROJECTION_STATE_COLORS[state] || '#64748b' },
        title: `${PROJECTION_STATE_LABELS[state]}：${value}`,
      }));
    }
    card.appendChild(bar);
    if (summary.projectedRules || summary.totalRules) {
      card.appendChild(el('p', { class: 'pane-sub', text: `projected rules ${summary.projectedRules || 0}/${summary.totalRules || '—'} · gap 不计 pass · resolvedGaps 不等于 pass` }));
    }
  }
  if (model.executionScope) {
    card.appendChild(el('p', { class: 'pane-sub', text: `执行 scope ${model.executionScope.scopeId || '—'} · ${model.executionScope.commandCount} 个命令 · readiness ${model.executionScope.readiness}` }));
  }
  if (model.run) {
    card.appendChild(el('p', {
      class: 'pane-sub',
      'data-projection-run': 'true',
      text: `候选绑定运行：${model.run.execution || '—'} · current ${model.run.current === null ? '—' : model.run.current} · verifiedAcceptance ${model.run.verifiedAcceptance}（技术证据，不是业务验收）`,
    }));
  }
  if (model.reqs.length) {
    const shown = model.reqs.slice(0, 20);
    const columns = '86px 66px 1fr 46px 52px 62px';
    const header = el('div', {
      style: { display: 'grid', gridTemplateColumns: columns, gap: '6px', marginTop: '10px', fontSize: '10px', color: '#7c8fa8' },
    }, el('span', { text: 'REQ' }), el('span', { text: '状态' }), el('span', { text: 'DSL 节点' }), el('span', { text: 'rules' }), el('span', { text: 'gaps' }), el('span', { text: 'scope' }));
    const list = el('div', {
      style: { display: 'grid', gridTemplateColumns: columns, gap: '6px', marginTop: '4px', fontSize: '11px', alignItems: 'center' },
    });
    for (const row of shown) {
      const rules = [...new Set([...(row.mappedRules || []), ...(row.projectedRules || [])])];
      list.appendChild(el('b', { text: row.reqId }));
      list.appendChild(statusBadge(PROJECTION_STATE_LABELS[row.state] || row.state, PROJECTION_STATE_TONES[row.state] || 'neutral'));
      list.appendChild(el('code', { text: row.nodeId || '未映射', title: row.title || '' }));
      list.appendChild(el('span', { text: String(rules.length), title: rules.join('、'), style: { color: rules.length ? '#7dd3fc' : '#94a3b8' } }));
      list.appendChild(el('span', {
        text: `${row.gaps.length}${(row.resolvedGaps || []).length ? ` (res ${row.resolvedGaps.length})` : ''}`,
        title: `未消解 gaps ${row.gaps.length} · resolved ${(row.resolvedGaps || []).length}`,
        style: { color: row.gaps.length ? '#fbbf24' : row.state === 'projected' ? '#34d399' : '#94a3b8' },
      }));
      list.appendChild(el('span', { text: row.executionInScope === true ? '在 scope' : row.executionInScope === false ? '不在' : '—', style: { color: '#94a3b8' } }));
    }
    card.appendChild(header);
    card.appendChild(list);
    if (model.reqs.length > shown.length) card.appendChild(el('p', { class: 'pane-sub', text: `仅显示前 ${shown.length} 行（共 ${model.reqs.length} 行）。` }));
  }
  if (model.gaps.length || (model.resolvedGaps || []).length) {
    const gapsBox = el('details', { 'data-projection-gaps': 'true' }, el('summary', { text: `覆盖缺口：剩余 ${model.gaps.length} · resolved ${(model.resolvedGaps || []).length}（均不计 pass）` }));
    for (const gap of model.gaps.slice(0, 20)) {
      gapsBox.appendChild(el('div', { class: 'pane-sub', text: `剩余 · ${gap.reqId} · ${gap.kind || 'gap'} · ${gap.reasonCode || '—'} · ${oneLine(gap.rawText || '', 90)}` }));
    }
    for (const gap of (model.resolvedGaps || []).slice(0, 20)) {
      gapsBox.appendChild(el('div', { class: 'pane-sub', text: `resolved · ${gap.reqId} · ${gap.kind || 'gap'} → ${gap.resolvedBy || '—'} · ${oneLine(gap.rawText || '', 70)}` }));
    }
    if (model.gaps.length > 20) gapsBox.appendChild(el('div', { class: 'pane-sub', text: `…另有 ${model.gaps.length - 20} 个剩余缺口未展示。` }));
    card.appendChild(gapsBox);
  }
  if (!model.hasCoverageDetails) {
    card.appendChild(el('p', { class: 'pane-sub', text: '覆盖明细未加载（/domain-coverage 不可用或报告尚未生成），仅显示工作区 summary。' }));
  }
  card.appendChild(el('p', { class: 'pane-sub', text: 'projected / partial / 未编译 / 缺失 / gap / resolvedGaps 一律不显示为 pass；采用状态（fixture vs user_event）与 formalPolicyAdopted 见上；verifiedAcceptance=false 表示验收仍技术证据，不是业务验收。' }));
  return card;
}

export class RightPane {
  constructor({ root, toast }) {
    this.root = root;
    this.toast = toast || (() => {});
    this.projectId = null;
    this.revisions = [];
    this.latestCompile = null;
    this.project = null;
    this.pinnedUrl = '';
    this.pinnedRevision = '';
    this.activeTab = 'preview';
    this.pipelineFilter = 'all';
    this.loadToken = 0;
    this.frameLoaded = false;
    this.frameUrl = '';
    this.previewTimer = null;
    this.usecases = [];
    this.usecaseStale = false;
    this.usecaseValidation = null;
    this.usecaseResult = null;
    this.status = null;
    this.statusError = '';
    this.statusAt = 0;
    this.statusPromise = null;
    this.statusTimer = null;
    this.statusTabRef = null;
    this.requirementsModelPane = null;
    this.build();
  }

  build() {
    this.tabButtons = new Map();
    const tabs = el('nav', { class: 'tabs', role: 'tablist', 'aria-label': '项目预览视图' });
    for (const [id, label] of TABS) {
      const labelSpan = el('span', { class: 'tab-label', text: label });
      const badge = el('span', { class: 'status-tab-badge', hidden: true });
      const button = el('button', { class: 'tab', type: 'button', role: 'tab', 'aria-selected': 'false', dataset: { tab: id } }, labelSpan, badge);
      button.addEventListener('click', () => this.setActiveTab(id));
      this.tabButtons.set(id, button);
      if (id === 'verification') this.statusTabRef = { button, labelSpan, badge };
      tabs.appendChild(button);
    }
    this.revLabel = el('span', { class: 'rev-label', text: '无预览版本' });
    this.usecaseSelect = el('select', { class: 'usecase-select', hidden: true, title: '选择功能用例' });
    this.usecaseChip = el('span', { class: 'chip', hidden: true });
    this.guideButton = el('button', { class: 'btn ghost small', type: 'button', hidden: true, title: '按步骤高亮原型上的操作位置' }, '操作指引');
    this.runUseCaseButton = el('button', { class: 'btn ghost small', type: 'button', hidden: true, title: '自动执行用例并检查目标/结果' }, '运行验收');
    this.generateUseCaseButton = el('button', { class: 'btn ghost small', type: 'button', title: '根据当前需求和原型生成功能用例' }, '生成用例');
    this.planUseCaseButton = el('button', { class: 'btn ghost small', type: 'button', title: '从真实锚点确定性规划业务用例' }, '规划用例');
    this.repairUseCaseButton = el('button', { class: 'btn ghost small', type: 'button', hidden: true, title: '根据最近一次 runtime 失败修复用例' }, '修复用例');
    this.visualChip = el('span', { class: 'chip', hidden: true });
    this.visualFeedback = el('button', {
      class: 'btn ghost small',
      type: 'button',
      hidden: true,
      title: '把视觉自检问题插入输入框，交给 AI 修复',
    }, '自动修复视觉问题');
    this.visualFeedback.addEventListener('click', async () => {
      const parts = [];
      if (this.visualProblems && this.visualProblems.overflowX) parts.push('页面出现横向溢出');
      if (this.visualProblems && this.visualProblems.tinyText > 0) parts.push(`${this.visualProblems.tinyText} 处文字小于 11px`);
      const prompt = `> 视觉自检问题：${parts.join('；') || '视觉检查未通过'}。\n\n请修复这些视觉问题，保持现有需求不变，重新编译并发布。\n\n`;
      if (!this.projectId) {
        document.dispatchEvent(new CustomEvent('aisep:quote', { detail: { text: prompt } }));
        return;
      }
      if (this.visualFeedback.disabled) return;
      this.visualFeedback.disabled = true;
      this.visualFeedback.textContent = '正在发送修复请求…';
      try {
        await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/messages`, { text: prompt });
        this.toast('已发送视觉修复请求，AI 正在处理', 'success');
      } catch (error) {
        this.toast((error && error.message) || '发送修复请求失败', 'danger');
        document.dispatchEvent(new CustomEvent('aisep:quote', { detail: { text: prompt } }));
      } finally {
        this.visualFeedback.disabled = false;
        this.visualFeedback.textContent = '自动修复视觉问题';
      }
    });
    this.previewToolbar = el('div', { class: 'preview-toolbar' },
      this.revLabel,
      this.usecaseSelect,
      this.usecaseChip,
      this.guideButton,
      this.runUseCaseButton,
      this.generateUseCaseButton,
      this.planUseCaseButton,
      this.repairUseCaseButton,
      this.visualChip,
      this.visualFeedback,
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn ghost small', type: 'button', title: '回到最新版本', hidden: true },
        '回到最新'),
      el('button', { class: 'btn ghost small', type: 'button', title: '刷新预览', on: { click: () => this.reloadPreview() } }, icon('refresh')),
      el('button', { class: 'btn ghost small', type: 'button', title: '在新窗口打开', on: { click: () => this.openPreviewWindow() } }, icon('external')),
    );
    this.pinnedNotice = this.previewToolbar.querySelector('[title="回到最新版本"]');
    this.pinnedNotice.addEventListener('click', () => this.backToLatest());
    this.guideButton.addEventListener('click', () => this.sendUseCase('guide'));
    this.runUseCaseButton.addEventListener('click', () => this.sendUseCase('run'));
    this.generateUseCaseButton.addEventListener('click', async () => {
      if (!this.projectId || this.generateUseCaseButton.disabled) return;
      this.generateUseCaseButton.disabled = true;
      this.generateUseCaseButton.textContent = '生成用例中…';
      try {
        await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/usecases/generate`, {});
        this.toast('功能用例已生成', 'success');
        await this.loadUseCases();
      } catch (error) {
        this.toast((error && error.message) || '生成功能用例失败', 'danger');
      } finally {
        this.generateUseCaseButton.disabled = false;
        this.updateUseCaseControls();
      }
    });

    this.planUseCaseButton.addEventListener('click', async () => {
      if (!this.projectId || this.planUseCaseButton.disabled) return;
      this.planUseCaseButton.disabled = true;
      this.planUseCaseButton.textContent = '规划中…';
      try {
        await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/usecases/plan`, {});
        this.toast('已按真实锚点规划用例', 'success');
        await this.loadUseCases();
      } catch (error) {
        this.toast((error && error.message) || '规划用例失败', 'danger');
      } finally {
        this.planUseCaseButton.disabled = false;
        this.planUseCaseButton.textContent = '规划用例';
        this.updateUseCaseControls();
      }
    });
    this.repairUseCaseButton.addEventListener('click', async () => {
      if (!this.projectId || this.repairUseCaseButton.disabled) return;
      this.repairUseCaseButton.disabled = true;
      this.repairUseCaseButton.textContent = '修复中…';
      try {
        await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/usecases/repair`, {});
        this.toast('已按 runtime 失败修复用例', 'success');
        await this.loadUseCases();
      } catch (error) {
        this.toast((error && error.message) || '修复用例失败', 'danger');
      } finally {
        this.repairUseCaseButton.disabled = false;
        this.repairUseCaseButton.textContent = '修复用例';
        this.updateUseCaseControls();
      }
    });

    this.frame = el('iframe', {
      class: 'preview-frame',
      sandbox: 'allow-scripts',
      title: '原型预览',
    });
    this.frame.addEventListener('load', () => {
      if (!this.frameUrl) return;
      this.frameLoaded = true;
      this.hideOverlay();
    });
    this.frame.addEventListener('error', () => {
      this.frameLoaded = false;
      this.showOverlay('原型加载失败', '请确认预览地址可访问，或刷新重试。');
    });
    this.visualProblems = null;
    window.addEventListener('message', (event) => {
      if (!this.frame || event.source !== this.frame.contentWindow) return;
      const payload = event.data;
      if (!payload || payload.type !== 'aisep:ril-visual-audit') return;
      const audit = payload.audit || {};
      this.visualProblems = audit;
      const problems = [];
      if (audit.overflowX) problems.push('横向溢出');
      if (audit.tinyText > 0) problems.push(`${audit.tinyText} 处小字`);
      this.visualChip.hidden = Boolean(payload.ok);
      this.visualChip.className = `chip ${payload.ok ? 'is-ok' : 'is-bad'}`;
      this.visualChip.textContent = payload.ok ? '视觉自检通过' : `视觉自检：${problems.join(' / ')}`;
      this.visualChip.title = `page=${payload.page || '-'} · metrics=${audit.metrics || 0} · sections=${audit.sections || 0} · tables=${audit.tables || 0}`;
      this.visualFeedback.hidden = Boolean(payload.ok);
    });
    window.addEventListener('message', (event) => {
      if (!this.frame || event.source !== this.frame.contentWindow) return;
      const payload = event.data;
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'aisep:usecase-result') {
        this.usecaseResult = payload;
        const total = Array.isArray(payload.results) ? payload.results.length : 0;
        const failed = Number(payload.failed) || 0;
        this.toast(payload.ok ? `验收通过：${total}/${total} 步` : `验收失败：${failed} 步未通过`, payload.ok ? 'success' : 'danger');
      } else if (payload.type === 'aisep:guide-finished') {
        this.toast(payload.exited ? '已退出操作指引' : '操作指引完成', 'info');
      }
    });
    this.overlay = el('div', { class: 'preview-overlay' },
      el('div', { class: 'overlay-card' },
        el('h3', { text: '还没有可预览的原型' }),
        el('p', { text: '完成一次编译并发布后，这里会出现可操作的原型。' }),
      ),
    );
    this.frameWrap = el('div', { class: 'preview-frame-wrap' }, this.frame, this.overlay);
    this.previewPane = el('section', { class: 'pane preview-pane', 'aria-label': '预览' }, this.previewToolbar, this.frameWrap);
    this.dataPane = el('section', { class: 'pane data-pane is-hidden' });
    this.root.append(tabs, el('div', { class: 'right-body' }, this.previewPane, this.dataPane));
    this.setActiveTab('preview');
  }

  /* ---------------- 状态注入 ---------------- */

  reset() {
    this.projectId = null;
    this.requirementsModelPane = null;
    this.revisions = [];
    this.latestCompile = null;
    this.project = null;
    this.pinnedUrl = '';
    this.pinnedRevision = '';
    this.frameUrl = '';
    this.frameLoaded = false;
    clear(this.dataPane);
    this.frame.removeAttribute('src');
    this.showOverlay('还没有可预览的原型', '完成一次编译并发布后，这里会出现可操作的原型。');
    this.revLabel.textContent = '无预览版本';
    this.pinnedNotice.hidden = true;
    if (this.visualChip) this.visualChip.hidden = true;
    if (this.visualFeedback) this.visualFeedback.hidden = true;
    this.visualProblems = null;
    this.usecases = [];
    this.usecaseStale = false;
    this.usecaseValidation = null;
    this.status = null;
    this.statusError = '';
    this.statusAt = 0;
    this.statusPromise = null;
    if (this.statusTimer) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.updateStatusTabBadge();
    if (this.usecaseSelect) this.usecaseSelect.hidden = true;
    if (this.usecaseChip) this.usecaseChip.hidden = true;
    if (this.guideButton) this.guideButton.hidden = true;
    if (this.runUseCaseButton) this.runUseCaseButton.hidden = true;
    this.setActiveTab('preview');
  }

  setProjectId(projectId) {
    const next = projectId || null;
    if (this.projectId !== next) {
      this.requirementsModelPane = null;
      this.status = null;
      this.statusError = '';
      this.statusAt = 0;
      if (this.statusTimer) {
        window.clearTimeout(this.statusTimer);
        this.statusTimer = null;
      }
      this.updateStatusTabBadge();
    }
    this.projectId = next;
  }

  applyDetails(details) {
    if (!details) return;
    this.project = details.project || this.project;
    this.revisions = Array.isArray(details.revisions) ? details.revisions.slice() : this.revisions;
    if (details.latestCompile) this.latestCompile = details.latestCompile;
    this.refreshTabAvailability();
    if (!this.pinnedUrl) this.applyLatestRevision();
    void this.loadUseCases();
  }

  setLatestCompile(compile) {
    if (compile) this.latestCompile = compile;
    if (this.activeTab === 'coverage') this.renderCoverage();
  }

  setActiveTab(tab) {
    if (!TABS.some(([id]) => id === tab)) return;
    this.activeTab = tab;
    for (const [id, button] of this.tabButtons) {
      const active = id === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    const isPreview = tab === 'preview';
    this.previewPane.classList.toggle('is-hidden', !isPreview);
    this.dataPane.classList.toggle('is-hidden', isPreview);
    if (!isPreview) this.renderTab(tab);
    if (!this.projectId && tab !== 'preview') {
      clear(this.dataPane);
      this.dataPane.appendChild(el('div', { class: 'pane-empty', text: '先选择或新建一个项目。' }));
    }
  }

  refreshActive() {
    if (this.activeTab !== 'preview' && this.projectId) this.renderTab(this.activeTab);
  }

  refreshTabAvailability() {
    if (!this.projectId) return;
    if (!this.revisions.length) {
      this.revLabel.textContent = '无预览版本';
    }
  }

  /* ---------------- S75 闭环状态（status 唯一状态源） ---------------- */

  previewRevision() {
    return this.project && this.project.previewRevision ? String(this.project.previewRevision) : '';
  }

  /**
   * 读取 GET /api/projects/:id/status。
   * 契约仍在并行开发：404/超时/异常都不抛错，只记录 statusError，由调用方降级展示。
   */
  async fetchStatus({ force = false, timeoutMs = STATUS_TIMEOUT_MS } = {}) {
    if (!this.projectId) return null;
    if (!force && this.status && Date.now() - this.statusAt < 4000) return this.status;
    if (this.statusPromise) return this.statusPromise;
    const projectId = this.projectId;
    this.statusPromise = (async () => {
      try {
        const data = await withTimeout(
          api.getJson(`/api/projects/${encodeURIComponent(projectId)}/status`),
          timeoutMs,
        );
        if (this.projectId !== projectId) return null;
        const status = data && data.status ? data.status : null;
        if (!status || typeof status !== 'object') throw new Error('状态响应缺少 status 字段');
        this.status = status;
        this.statusError = '';
        this.statusAt = Date.now();
        this.updateStatusTabBadge();
        return status;
      } catch (error) {
        if (this.projectId !== projectId) return null;
        this.status = null;
        this.statusAt = Date.now();
        const httpStatus = Number(error && error.status);
        this.statusError = httpStatus === 404
          ? '闭环状态接口尚未就绪（HTTP 404）。'
          : (error && error.message) || '读取闭环状态失败';
        this.updateStatusTabBadge();
        return null;
      } finally {
        if (this.projectId === projectId) this.statusPromise = null;
      }
    })();
    return this.statusPromise;
  }

  updateStatusTabBadge() {
    const ref = this.statusTabRef;
    if (!ref) return;
    const status = this.status;
    if (!status) {
      ref.badge.hidden = true;
      ref.button.classList.remove('has-status-badge');
      ref.button.title = '闭环状态';
      return;
    }
    const blockers = statusBlockers(status).length;
    const advisories = statusAdvisories(status).length;
    const verified = statusVerified(status);
    ref.button.classList.add('has-status-badge');
    ref.badge.hidden = false;
    ref.badge.textContent = verified ? '✓' : String(blockers || advisories || 0);
    ref.badge.className = `status-tab-badge ${verified ? 'is-ok' : blockers ? 'is-bad' : advisories ? 'is-warn' : 'is-ok'}`;
    ref.button.title = `闭环状态 · ${verified ? 'verified' : 'draft'} · 阻断 ${blockers} · 建议 ${advisories}`;
  }

  /** 证据变化后让状态缓存失效；按当前标签页防抖重渲染。 */
  invalidateStatus({ refresh = true } = {}) {
    this.status = null;
    this.statusAt = 0;
    this.statusError = '';
    this.updateStatusTabBadge();
    if (!refresh || !this.projectId) return;
    if (this.statusTimer) window.clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => {
      this.statusTimer = null;
      if (!this.projectId) return;
      if (['verification', 'pipeline', 'coverage', 'quality'].includes(this.activeTab)) {
        this.renderTab(this.activeTab);
      } else {
        void this.fetchStatus({ force: true });
      }
    }, 500);
  }

  async loadPipelineData() {
    if (!this.projectId) return null;
    const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/pipeline`);
    return data && data.pipeline ? data.pipeline : null;
  }

  /** 闭环状态页；status 接口未就绪时降级为流水线视图而不是白屏。 */
  async loadStatusPage() {
    const status = await this.fetchStatus({ force: true });
    if (status) return this.renderStatusNode(status);
    let pipeline = null;
    try {
      pipeline = await this.loadPipelineData();
    } catch {
      pipeline = null;
    }
    const banner = el('div', { class: 'status-version is-warn' },
      el('div', { class: 'status-version-main' },
        el('b', { text: '闭环状态加载失败，已降级为流水线视图。' }),
        el('span', { text: ` ${this.statusError || '请稍后重试。'}` }),
      ),
      el('div', { class: 'status-version-actions' },
        el('button', { class: 'btn small', type: 'button', on: { click: () => this.renderTab('verification') } }, '重试'),
      ),
    );
    return this.renderPipelineNode(pipeline, [banner]);
  }

  renderStatusNode(status) {
    const wrap = el('div', { class: 'pane-inner status-pane' });
    const release = status.release || {};
    const verified = statusVerified(status, release);
    const blockers = statusBlockers(status);
    const advisories = statusAdvisories(status);
    const pending = statusPendingAssumptions(status);
    const nextActions = asArray(status.nextActions);
    const revision = statusRevisionText(status);
    const previewRevision = this.previewRevision();
    const qualityMode = status.qualityMode === 'strict' ? 'strict 严格'
      : status.qualityMode === 'light' ? 'light 轻量' : '';
    wrap.appendChild(this.paneHead('闭环状态', qualityMode, () => this.renderTab('verification')));

    const verdictTone = verified ? 'is-ok' : blockers.length ? 'is-bad' : 'is-warn';
    wrap.appendChild(el('div', { class: `status-head ${verdictTone}` },
      el('div', { class: 'status-verdict' },
        el('b', { text: verified ? '已验证 verified' : blockers.length ? '阻断中 blocked' : '草稿 draft' }),
        el('span', {
          text: verified
            ? '该 revision 的阻断项已清零，建议项已接受或不存在。'
            : blockers.length
              ? `${blockers.length} 个阻断项必须修复；另有 ${advisories.length} 个建议项。`
              : advisories.length
                ? `无阻断项；${advisories.length} 个建议项需要你显式接受后才能 verified。`
                : '无阻断项，也无需接受建议项。',
        }),
      ),
      el('div', { class: 'status-head-meta' },
        revision ? el('span', { class: 'chip mono', text: `证据 ${revision}` }) : el('span', { class: 'chip', text: '无 revision 证据' }),
        previewRevision ? el('span', { class: 'chip mono', text: `预览 ${previewRevision}` }) : null,
        status.generatedAt ? el('span', { class: 'status-time', text: `更新 ${timeText(status.generatedAt)}` }) : null,
      ),
    ));

    wrap.appendChild(this.renderVersionBanner(status));

    wrap.appendChild(el('div', { class: 'pipeline-summary ui-stats status-stats' },
      stat(blockers.length, '阻断项', { tone: blockers.length ? 'bad' : 'ok' }),
      stat(advisories.length, '建议项', { tone: advisories.length ? 'warn' : 'ok' }),
      stat(pending.length, '待确认', { tone: pending.length ? 'warn' : 'ok' }),
      stat(nextActions.length, '下一步', { tone: nextActions.length ? 'warn' : '' }),
    ));

    wrap.appendChild(this.renderStatusActions({ blockers, advisories, pending }));
    wrap.appendChild(this.renderReleaseReasons(release, verified));
    wrap.appendChild(this.renderBlockersSection(blockers));
    wrap.appendChild(this.renderAdvisoriesSection(advisories, pending, release));

    const runtimeCases = asArray(status.stages && status.stages.runtime && status.stages.runtime.failedCases);
    if (runtimeCases.length) wrap.appendChild(this.renderRuntimeFailures(runtimeCases));

    wrap.appendChild(this.renderStatusStages(status));
    if (nextActions.length) wrap.appendChild(this.renderNextActions(nextActions));
    return wrap;
  }

  renderVersionBanner(status) {
    const statusRev = statusRevisionText(status);
    const previewRev = this.previewRevision();
    const runtime = (status.stages && status.stages.runtime) || null;
    const runtimeRev = runtime && runtime.revision ? String(runtime.revision) : '';
    let tone = 'is-ok';
    let title = '证据与预览一致';
    let detail = `当前证据 revision ${statusRev}${previewRev ? `，与预览 ${previewRev} 一致` : ''}。`;
    if (!statusRev) {
      tone = 'is-warn';
      title = '还没有证据 revision';
      detail = '完成一次发布与验证后，闭环状态会绑定到具体 revision。';
    } else if (previewRev && previewRev !== statusRev) {
      tone = 'is-bad';
      title = '证据过期：面板证据与当前预览不是同一版本';
      detail = `闭环状态基于 ${statusRev}，当前预览是 ${previewRev}。请重新运行门禁/验收，或回到最新预览后刷新状态。`;
    } else if (runtime && runtime.stale) {
      tone = 'is-warn';
      title = 'runtime 证据过期';
      detail = `runtime 报告${runtimeRev ? `基于 ${runtimeRev}` : '已过期'}，与当前证据 ${statusRev} 不一致；请重新运行验收。`;
    } else if (runtime && runtime.present === true && runtimeRev && statusRev && runtimeRev !== statusRev) {
      tone = 'is-warn';
      title = 'runtime 报告版本与证据不一致';
      detail = `runtime ${runtimeRev} ≠ 证据 ${statusRev}；请重新运行验收。`;
    } else if (runtime && runtime.present === false) {
      tone = 'is-warn';
      title = '还没有运行验收报告';
      detail = '点击「运行验收」对当前预览做浏览器行为验收。';
    }
    const gateButton = el('button', {
      class: 'btn small',
      type: 'button',
      title: '重新运行确定性质量门禁（不调用模型）',
    }, '重跑门禁');
    gateButton.addEventListener('click', () => this.runGate(gateButton));
    const rerun = el('button', {
      class: 'btn small',
      type: 'button',
      title: previewRev ? '对当前预览重新运行浏览器验收' : '还没有已发布 revision',
      disabled: !previewRev,
    }, '重跑验收');
    rerun.addEventListener('click', () => this.runVerification(rerun));
    return el('div', { class: `status-version ${tone}` },
      el('div', { class: 'status-version-main' }, el('b', { text: title }), el('span', { text: ` ${detail}` })),
      el('div', { class: 'status-version-actions' }, gateButton, rerun),
    );
  }

  renderReleaseReasons(release, verified) {
    const reasons = asArray(release && release.reasons);
    if (verified || !reasons.length) return el('div', { hidden: true });
    const details = el('details', { class: 'status-section status-release-reasons' },
      el('summary', { class: 'status-section-title', text: `发布门未通过原因（${reasons.length}）` }),
    );
    for (const reason of reasons.slice(0, 8)) {
      details.appendChild(el('div', { class: 'status-release-reason', text: `· ${String(reason)}` }));
    }
    return details;
  }

  renderStatusActions({ blockers, advisories, pending }) {
    const gateButton = el('button', { class: 'btn small', type: 'button', title: '运行确定性质量门禁（不调用模型）' }, '运行门禁');
    gateButton.addEventListener('click', () => this.runGate(gateButton));
    const verifyButton = el('button', {
      class: 'btn small',
      type: 'button',
      title: '对当前预览运行 headless 浏览器验收',
      disabled: !this.previewRevision(),
    }, '运行验收');
    verifyButton.addEventListener('click', () => this.runVerification(verifyButton));
    const recompileButton = el('button', { class: 'btn small', type: 'button', title: '让 Agent 重新编译并发布当前原型' }, '重新编译');
    recompileButton.addEventListener('click', () => this.askAgentRecompile(recompileButton));
    return el('section', { class: 'status-section' },
      el('div', { class: 'status-section-head' },
        el('div', { class: 'status-section-title', text: '快捷操作' }),
        el('span', {
          class: 'status-section-sub',
          text: `阻断 ${blockers.length} · 建议 ${advisories.length} · 待确认 ${pending.length}`,
        }),
      ),
      el('div', { class: 'status-actions' }, gateButton, verifyButton, recompileButton),
    );
  }

  renderBlockersSection(blockers) {
    const section = el('section', { class: 'status-section' });
    const repair = el('button', {
      class: 'btn small primary',
      type: 'button',
      disabled: !blockers.length,
    }, '让 Agent 修复阻断项');
    repair.addEventListener('click', () => this.askAgentRepair(repair));
    section.appendChild(el('div', { class: 'status-section-head' },
      el('div', { class: 'status-section-title', text: `阻断项（${blockers.length}）` }),
      el('span', { class: 'status-section-sub', text: blockers.length ? '必须修复或由你确认后才能 verified' : '无阻断项' }),
      el('span', { class: 'spacer' }),
      repair,
    ));
    if (!blockers.length) {
      section.appendChild(el('div', { class: 'status-empty', text: '没有阻断项。' }));
      return section;
    }
    for (const blocker of blockers) {
      const refs = asArray(blocker.refs);
      section.appendChild(el('div', { class: 'status-blocker' },
        el('div', { class: 'status-blocker-head' },
          el('span', { class: 'chip is-bad', text: scopeLabel(blocker.scope) }),
          el('span', { class: 'status-blocker-id mono', text: blocker.id || '' }),
        ),
        el('div', { class: 'status-blocker-msg', text: blocker.message || blocker.id || '' }),
        blocker.evidence ? el('div', { class: 'status-blocker-evidence', text: `证据：${oneLine(blocker.evidence, 500)}` }) : null,
        blocker.fixHint ? el('div', { class: 'status-blocker-fix', text: `修复：${blocker.fixHint}` }) : null,
        refs.length
          ? el('div', { class: 'status-refs' }, ...refs.slice(0, 8).map((ref) => el('span', { class: 'status-ref mono', text: String(ref) })))
          : null,
      ));
    }
    return section;
  }

  renderAdvisoriesSection(advisories, pending, release) {
    const section = el('section', { class: 'status-section' });
    const accepted = Boolean(release && release.advisoriesAccepted);
    const acceptButton = el('button', {
      class: 'btn small',
      type: 'button',
      disabled: !advisories.length,
    }, '接受剩余建议项');
    acceptButton.addEventListener('click', () => this.acceptAdvisories(acceptButton));
    section.appendChild(el('div', { class: 'status-section-head' },
      el('div', { class: 'status-section-title', text: `建议项（${advisories.length}）` }),
      el('span', {
        class: 'status-section-sub',
        text: accepted ? '已接受当前证据集合' : advisories.length ? '不阻断，但 verified 需要你显式接受' : '无建议项',
      }),
      el('span', { class: 'spacer' }),
      acceptButton,
    ));
    if (advisories.length) {
      const groups = new Map();
      for (const advisory of advisories) {
        const kind = advisory.kind || 'other';
        if (!groups.has(kind)) groups.set(kind, []);
        groups.get(kind).push(advisory);
      }
      const knownKinds = ADVISORY_GROUPS.map(([kind]) => kind);
      const ordered = [
        ...ADVISORY_GROUPS.filter(([kind]) => groups.has(kind)),
        ...[...groups.keys()].filter((kind) => !knownKinds.includes(kind)).map((kind) => [kind, kind]),
      ];
      for (const [kind, label] of ordered) {
        const items = groups.get(kind) || [];
        if (!items.length) continue;
        const group = el('details', { class: 'status-advisory-group', open: kind === 'assumption' || kind === 'acceptance-depth' });
        group.appendChild(el('summary', null,
          el('span', { class: 'status-advisory-kind', text: label }),
          el('span', { class: 'status-advisory-count', text: `${items.length} 项` }),
        ));
        for (const item of items) {
          const refs = asArray(item.refs);
          group.appendChild(el('div', { class: 'status-advisory' },
            el('div', { class: 'status-advisory-msg', text: item.message || item.id || '' }),
            item.evidence ? el('div', { class: 'status-advisory-evidence', text: `证据：${oneLine(item.evidence, 400)}` }) : null,
            item.fixHint ? el('div', { class: 'status-advisory-fix', text: `建议：${item.fixHint}` }) : null,
            refs.length
              ? el('div', { class: 'status-refs' }, ...refs.slice(0, 8).map((ref) => el('span', { class: 'status-ref mono', text: String(ref) })))
              : null,
          ));
        }
        section.appendChild(group);
      }
    } else {
      section.appendChild(el('div', { class: 'status-empty', text: '没有建议项。' }));
    }
    if (pending.length) {
      const confirmButton = el('button', { class: 'btn small primary', type: 'button' }, `批量确认假设（${pending.length}）`);
      confirmButton.addEventListener('click', () => this.batchConfirmAssumptions(confirmButton));
      const box = el('div', { class: 'status-pending' },
        el('div', { class: 'status-pending-head' },
          el('span', { class: 'status-pending-title', text: '待确认假设 / 未决决策' }),
          el('span', { class: 'spacer' }),
          confirmButton,
        ),
      );
      for (const item of pending.slice(0, 20)) {
        box.appendChild(el('div', { class: 'status-pending-row' },
          el('span', { class: 'chip', text: item.id || '—' }),
          el('span', { class: 'status-pending-statement', text: item.statement || item.message || '' }),
          item.status ? el('span', { class: 'status-pending-status', text: String(item.status) }) : null,
        ));
      }
      section.appendChild(box);
    }
    return section;
  }

  renderRuntimeFailures(failedCases) {
    const details = el('details', { class: 'status-section status-runtime-failures', open: true });
    details.appendChild(el('summary', { class: 'status-section-title', text: `运行验收失败用例（${failedCases.length}）` }));
    for (const item of failedCases.slice(0, 10)) {
      const source = typeof item === 'string' ? { id: item } : (item || {});
      const caseId = source.usecaseId || source.ucId || source.id || source.title || '用例';
      const steps = asArray(source.failedSteps).length ? asArray(source.failedSteps) : asArray(source.steps);
      const row = el('div', { class: 'status-runtime-case' },
        el('div', { class: 'status-runtime-case-head' },
          el('span', { class: 'chip is-bad', text: String(caseId) }),
          el('span', { class: 'status-runtime-case-title', text: source.title || source.name || '' }),
        ),
      );
      if (steps.length) {
        const list = el('ol', { class: 'status-runtime-steps' });
        for (const step of steps.slice(0, 10)) list.appendChild(el('li', { text: runtimeStepText(step) }));
        row.appendChild(list);
      } else if (source.message || source.reason) {
        row.appendChild(el('div', { class: 'status-runtime-reason', text: source.message || source.reason }));
      }
      details.appendChild(row);
    }
    return details;
  }

  renderStatusStages(status) {
    const stages = status && status.stages && typeof status.stages === 'object' ? status.stages : {};
    const rows = [];
    const add = (label, value, tone = '') => {
      rows.push(el('div', { class: `status-stage${tone ? ` is-${tone}` : ''}` },
        el('span', { class: 'status-stage-label', text: label }),
        el('span', { class: 'status-stage-value', text: value }),
      ));
    };
    const gate = stages.gate;
    if (gate) {
      const gateStatus = gate.status === 'pass' ? '通过' : gate.status === 'warn' ? '警告' : gate.status === 'fail' ? '失败' : gate.status === 'stale' ? '过期' : '待运行';
      add('门禁', gate.stale ? '过期' : gateStatus, gate.status === 'pass' && !gate.stale ? 'ok' : gate.status === 'fail' ? 'bad' : 'warn');
    }
    const runtime = stages.runtime;
    if (runtime) {
      add('运行验收', runtime.present ? (runtime.ok ? '通过' : '失败') : '未运行', runtime.present ? (runtime.ok ? 'ok' : 'bad') : 'warn');
    }
    const acceptance = stages.acceptance;
    if (acceptance) {
      const total = Number(acceptance.total) || 0;
      const parts = [total ? `${acceptance.mapped ?? '—'}/${acceptance.total}` : '未映射'];
      if (acceptance.heuristic) parts.push(`启发式 ${acceptance.heuristic}`);
      if (acceptance.missing) parts.push(`缺失 ${acceptance.missing}`);
      if (acceptance.weak) parts.push(`弱映射 ${acceptance.weak}`);
      const bad = acceptance.missing || acceptance.heuristic || acceptance.weak;
      add('验收覆盖', parts.join(' · '), bad ? 'warn' : 'ok');
    }
    const nfr = stages.nfr;
    if (nfr) {
      const failed = Number(nfr.targetFailed) || 0;
      const unknown = Number(nfr.targetUnknown) || 0;
      if (nfr.present === false) {
        add('NFR', '未测量', 'warn');
      } else {
        add('NFR', `达成 ${nfr.targetMet ?? 0} · 未达成 ${failed} · 未知 ${unknown}`, failed || unknown ? 'bad' : 'ok');
      }
    }
    const consistency = stages.consistency;
    if (consistency) {
      add('证据一致性', consistency.ok ? '一致' : `冲突 ${asArray(consistency.blockers).length}`, consistency.ok ? 'ok' : 'bad');
    }
    const baseline = stages.baseline;
    if (baseline) {
      add('需求基线', `${baseline.version || '—'}${baseline.stale ? ' · 过期' : ''}${baseline.confirmed ? ' · 已确认' : ''}`, baseline.stale ? 'bad' : 'ok');
    }
    const copy = stages.copy;
    if (copy) {
      const warnings = asArray(copy.warnings);
      add('原型文案', warnings.length ? `${warnings.length} 条警告` : '通过', warnings.length ? 'bad' : 'ok');
    }
    if (!rows.length) return el('div', { hidden: true });
    return el('section', { class: 'status-section' },
      el('div', { class: 'status-section-head' }, el('div', { class: 'status-section-title', text: '阶段明细' })),
      el('div', { class: 'status-stages' }, ...rows),
    );
  }

  renderNextActions(nextActions) {
    const section = el('section', { class: 'status-section' });
    section.appendChild(el('div', { class: 'status-section-head' },
      el('div', { class: 'status-section-title', text: `下一步（${nextActions.length}）` }),
    ));
    for (const action of nextActions.slice(0, 12)) {
      const kind = action.kind === 'user' ? 'user' : 'agent';
      section.appendChild(el('div', { class: 'status-next' },
        el('span', { class: `chip${kind === 'user' ? ' is-warn' : ''}`, text: kind === 'user' ? '需要你' : 'Agent' }),
        el('span', { class: 'status-next-label', text: action.label || action.id || '' }),
        action.reason ? el('span', { class: 'status-next-reason', text: action.reason }) : null,
      ));
    }
    return section;
  }

  /** 其他面板顶部的统一结论条；无状态时不渲染。 */
  statusMiniStrip(status = this.status) {
    if (!status) return null;
    const blockers = statusBlockers(status).length;
    const advisories = statusAdvisories(status).length;
    const verified = statusVerified(status);
    const revision = statusRevisionText(status);
    const preview = this.previewRevision();
    const mismatch = Boolean(revision && preview && revision !== preview);
    const button = el('button', { class: 'btn ghost small', type: 'button', title: '打开闭环状态' }, '查看闭环状态');
    button.addEventListener('click', () => this.setActiveTab('verification'));
    return el('div', { class: 'status-mini-strip' },
      el('span', { class: `chip ${verified ? 'is-ok' : blockers ? 'is-bad' : 'is-warn'}`, text: verified ? 'verified' : blockers ? 'blocked' : 'draft' }),
      el('span', { class: `status-mini-count${blockers ? ' is-bad' : ' is-ok'}`, text: `阻断 ${blockers}` }),
      el('span', { class: `status-mini-count${advisories ? ' is-warn' : ' is-ok'}`, text: `建议 ${advisories}` }),
      revision ? el('span', { class: 'chip mono', text: revision }) : null,
      mismatch ? el('span', { class: 'chip is-bad', title: `闭环状态基于 ${revision}，当前预览 ${preview}`, text: '证据过期' }) : null,
      el('span', { class: 'spacer' }),
      button,
    );
  }

  /* ---------------- 闭环状态动作 ---------------- */

  async sendAgentMessage(text) {
    if (!this.projectId) throw new Error('未选择项目');
    const value = String(text || '').trim();
    if (!value) throw new Error('消息为空');
    await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/messages`, { text: value });
  }

  async performStatusAction(button, busyText, action) {
    if (!this.projectId) {
      this.toast('先选择或新建一个项目', 'warn');
      return null;
    }
    if (button && button.disabled) return null;
    const original = button ? button.textContent : '';
    if (button) {
      button.disabled = true;
      button.textContent = busyText;
    }
    let outcome = null;
    try {
      outcome = await action();
      if (outcome && outcome.message) this.toast(outcome.message, outcome.tone || 'success', 4200);
    } catch (error) {
      if (error && error.status === 404) {
        this.toast('该接口尚未就绪（后端开发中）', 'danger', 5000);
      } else {
        this.toast((error && error.message) || '操作失败', 'danger');
      }
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = original;
      }
      await this.afterStatusAction();
    }
    return outcome;
  }

  /** 所有状态动作完成后刷新 status 与当前面板，通知 app 刷新项目 meta。 */
  async afterStatusAction() {
    this.status = null;
    this.statusAt = 0;
    this.statusError = '';
    this.latestCompile = null;
    this.updateStatusTabBadge();
    if (!this.projectId) return;
    document.dispatchEvent(new CustomEvent('aisep:project-updated', { detail: { projectId: this.projectId } }));
    if (['verification', 'pipeline', 'coverage', 'quality', 'specification', 'requirements'].includes(this.activeTab)) {
      this.renderTab(this.activeTab);
    } else {
      void this.fetchStatus({ force: true });
    }
  }

  async runGate(button) {
    await this.performStatusAction(button, '门禁运行中…', async () => {
      const result = await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/review`, { useAi: false });
      const review = result && result.review;
      const gate = review && review.gate ? String(review.gate) : '';
      const label = gate === 'pass' ? '门禁通过'
        : gate === 'warn' ? '门禁有警告（未阻断）'
          : gate === 'fail' ? '门禁未通过，请查看阻断项'
            : '门禁已运行';
      return { message: label, tone: gate === 'fail' ? 'danger' : gate === 'warn' ? 'info' : 'success' };
    });
  }

  async runVerification(button) {
    if (!this.previewRevision()) {
      this.toast('还没有已发布 revision，不能运行验收', 'warn');
      return;
    }
    await this.performStatusAction(button, '验收中…', async () => {
      const result = await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/verify`, {});
      const report = result && result.report;
      const ok = report && report.ok === true;
      return {
        message: ok ? '浏览器验收通过' : '浏览器验收未通过，请查看失败用例',
        tone: ok ? 'success' : 'danger',
      };
    });
  }

  async askAgentRecompile(button) {
    const text = [
      '> 系统从「闭环状态」面板发起：请重新编译并发布当前原型。',
      '',
      '步骤：compile_prototype → publish_preview，然后调用 get_project_status 检查阻断项；只修阻断项，不要伪造建议项的接受。',
      '',
    ].join('\n');
    await this.performStatusAction(button, '发送中…', async () => {
      await this.sendAgentMessage(text);
      return { message: '已把「重新编译并发布」请求发给 Agent', tone: 'success' };
    });
  }

  buildRepairMessage(status) {
    const blockers = statusBlockers(status);
    const lines = [
      '> 系统从「闭环状态」面板发起：请修复以下阻断项，然后重新 compile_prototype + publish_preview。',
      '',
      `当前证据 revision：${statusRevisionText(status) || '无'}；预览 revision：${this.previewRevision() || '无'}`,
      '',
      `阻断项（${blockers.length}）：`,
    ];
    blockers.slice(0, 20).forEach((item, index) => {
      lines.push(`${index + 1}. [${scopeLabel(item.scope)}] ${item.message || item.id || ''}`);
      if (item.fixHint) lines.push(`   修复提示：${item.fixHint}`);
      if (item.evidence) lines.push(`   证据：${oneLine(item.evidence, 400)}`);
      if (asArray(item.refs).length) lines.push(`   引用：${asArray(item.refs).join('、')}`);
    });
    if (blockers.length > 20) lines.push(`…其余 ${blockers.length - 20} 项请调用 get_project_status 查看。`);
    lines.push('');
    lines.push('要求：逐条修复；不要改 optional；不要改测试数据；不要删除 reqRefs；修复后重新发布，系统会自动复验。');
    return lines.join('\n');
  }

  async askAgentRepair(button) {
    if (!this.status) await this.fetchStatus({ force: true });
    const status = this.status;
    if (!status || !statusBlockers(status).length) {
      this.toast('当前没有阻断项', 'info');
      return;
    }
    await this.performStatusAction(button, '发送中…', async () => {
      await this.sendAgentMessage(this.buildRepairMessage(status));
      return { message: '已把阻断项发给 Agent，等待自动修复轮次', tone: 'success' };
    });
  }

  /** 批量确认假设：优先新路由；404 时降级为旧的逐条确认接口。 */
  async submitAssumptionsBatch(ids, decision) {
    const base = `/api/projects/${encodeURIComponent(this.projectId)}`;
    try {
      return await api.postJson(`${base}/requirements/assumptions/batch`, {
        ids,
        decision,
        confirmedBy: 'user',
      });
    } catch (error) {
      if (!(error && error.status === 404)) throw error;
      let done = 0;
      let firstError = null;
      for (const id of ids) {
        try {
          await api.postJson(`${base}/requirements/assumptions`, { id, decision, confirmedBy: 'user' });
          done += 1;
        } catch (inner) {
          if (!firstError) firstError = inner;
        }
      }
      if (!done) throw firstError || new Error('批量确认接口不可用，且逐条确认也失败');
      this.toast(`批量接口未就绪，已逐条确认 ${done}/${ids.length} 条`, 'warn', 5000);
      return { assumptions: [], rerunRecommended: true, degraded: true };
    }
  }

  async batchConfirmAssumptions(button) {
    if (!this.status) await this.fetchStatus({ force: true });
    const status = this.status;
    const pending = statusPendingAssumptions(status);
    if (!pending.length) {
      this.toast('没有待确认的假设或决策', 'info');
      return;
    }
    const ids = pending.map((item) => item.id).filter(Boolean);
    if (!ids.length) {
      this.toast('待确认项缺少稳定 id，无法批量确认', 'warn');
      return;
    }
    const list = el('div', { class: 'status-assumption-list' });
    for (const item of pending.slice(0, 30)) {
      list.appendChild(el('div', { class: 'status-assumption' },
        el('span', { class: 'chip', text: item.id || '—' }),
        el('span', { class: 'status-assumption-text', text: item.statement || item.message || '' }),
      ));
    }
    const modal = openModal({
      title: `批量确认 ${ids.length} 条假设/决策`,
      body: el('div', {},
        el('p', { class: 'status-modal-hint', text: '确认会把你的决定写入需求。这是你的显式确认，AI 不能代你接受。' }),
        list,
      ),
      actions: [
        { label: '取消', onClick: () => modal.close() },
        {
          label: '全部确认',
          primary: true,
          onClick: async () => {
            try {
              await this.submitAssumptionsBatch(ids, 'confirmed');
              modal.close();
              this.toast(`已确认 ${ids.length} 条假设/决策`, 'success');
              await this.afterStatusAction();
            } catch (error) {
              this.toast((error && error.message) || '批量确认失败', 'danger');
            }
          },
        },
      ],
    });
  }

  async acceptAdvisories(button) {
    if (!this.status) await this.fetchStatus({ force: true });
    const status = this.status;
    const advisories = statusAdvisories(status);
    if (!advisories.length) {
      this.toast('当前没有建议项', 'info');
      return;
    }
    const release = (status && status.release) || {};
    const hash = release.advisoriesHash || '';
    const list = el('ul', { class: 'status-modal-list' });
    for (const item of advisories.slice(0, 12)) {
      list.appendChild(el('li', { text: `[${advisoryLabel(item.kind)}] ${item.message || item.id || ''}` }));
    }
    const modal = openModal({
      title: '接受剩余建议项',
      body: el('div', {},
        el('p', { class: 'status-modal-hint', text: '接受建议项表示你已知情这些质量建议并允许发布为 verified；证据变化后建议集合的 hash 会变化，需要重新接受。' }),
        el('div', { class: 'status-modal-meta', text: `共 ${advisories.length} 个建议项${hash ? ` · hash ${shortHash(hash)}` : ''}` }),
        list,
      ),
      actions: [
        { label: '取消', onClick: () => modal.close() },
        {
          label: '确认接受',
          primary: true,
          onClick: async () => {
            try {
              await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/release/accept-advisories`, { confirmedBy: 'user' });
              modal.close();
              this.toast('已接受剩余建议项', 'success');
              await this.afterStatusAction();
            } catch (error) {
              if (error && error.status === 404) this.toast('接受建议项接口尚未就绪（后端开发中）', 'danger', 5200);
              else this.toast((error && error.message) || '接受建议项失败', 'danger');
            }
          },
        },
      ],
    });
  }

  /* ---------------- 预览 ---------------- */

  latestRevision() {
    if (!this.revisions.length) return null;
    const preferred = this.project && this.project.previewRevision;
    if (preferred) {
      const match = this.revisions.find((item) => item.revision === preferred);
      if (match) return match;
    }
    return this.revisions[this.revisions.length - 1];
  }

  /** 兼容 server 只返回 {revision, buildHash} 的情况：按契约推导预览地址。 */
  revisionUrl(revision) {
    if (!revision) return '';
    if (revision.url) return revision.url;
    if (!this.projectId || !revision.revision) return '';
    return `/p/${encodeURIComponent(this.projectId)}/${encodeURIComponent(revision.revision)}/index.html`;
  }

  applyLatestRevision() {
    const revision = this.latestRevision();
    const url = this.revisionUrl(revision);
    if (!url) return;
    this.setPreview(url, revision);
  }

  setPreview(url, revision, { pinned = false } = {}) {
    if (!url) return;
    const revName = revision && revision.revision ? revision.revision : '';
    this.pinnedUrl = pinned ? url : '';
    this.pinnedRevision = pinned ? revName : '';
    this.pinnedNotice.hidden = !pinned;
    const hash = revision && revision.buildHash ? shortHash(revision.buildHash) : '';
    this.revLabel.textContent = revName ? `${pinned ? '旧版本 ' : '当前 '}${revName}${hash ? ` · ${hash}` : ''}` : '预览';
    if (this.frameUrl === url) return;
    this.frameUrl = url;
    this.frameLoaded = false;
    if (this.visualChip) this.visualChip.hidden = true;
    if (this.visualFeedback) this.visualFeedback.hidden = true;
    this.visualProblems = null;
    this.showOverlay('正在加载原型…', '');
    this.frame.setAttribute('src', url);
    window.clearTimeout(this.previewTimer);
    this.previewTimer = window.setTimeout(() => {
      if (this.frameLoaded || this.frameUrl !== url) return;
      this.showOverlay('预览加载较慢…', '如果长时间空白，请检查 server 的 /p/ 预览路由或点击刷新。');
    }, 8000);
  }

  backToLatest() {
    const revision = this.latestRevision();
    const url = this.revisionUrl(revision);
    if (!url) return;
    this.pinnedUrl = '';
    this.pinnedRevision = '';
    this.pinnedNotice.hidden = true;
    this.setPreview(url, revision);
  }

  reloadPreview() {
    if (!this.frameUrl) {
      this.applyLatestRevision();
      return;
    }
    const url = this.frameUrl;
    this.frameLoaded = false;
    this.frame.setAttribute('src', 'about:blank');
    this.showOverlay('正在刷新原型…', '');
    window.setTimeout(() => {
      if (this.frameUrl === url) this.frame.setAttribute('src', url);
    }, 60);
  }

  async loadUseCases() {
    if (!this.projectId) return;
    try {
      const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/usecases`);
      this.usecases = Array.isArray(data.usecases) ? data.usecases : [];
      this.usecaseStale = Boolean(data.stale);
      this.usecaseValidation = data.validation || null;
      this.updateUseCaseControls();
    } catch {
      this.usecases = [];
      this.updateUseCaseControls();
    }
  }

  updateUseCaseControls() {
    if (!this.usecaseSelect) return;
    clear(this.usecaseSelect);
    for (const usecase of this.usecases) {
      this.usecaseSelect.appendChild(el('option', {
        value: String(usecase.id || ''),
        text: `${usecase.id || ''} · ${usecase.title || '未命名用例'}`,
      }));
    }
    const hasCases = this.usecases.length > 0;
    this.repairUseCaseButton.hidden = !hasCases;
    this.planUseCaseButton.hidden = !hasCases;
    this.generateUseCaseButton.title = hasCases ? '重新生成功能用例' : '根据当前需求和原型生成功能用例';
    this.generateUseCaseButton.textContent = '';
    this.generateUseCaseButton.appendChild(icon(hasCases ? 'plus' : 'file'));
    if (!hasCases) this.generateUseCaseButton.appendChild(document.createTextNode('生成用例'));
    this.usecaseSelect.hidden = !hasCases;
    this.usecaseChip.hidden = !hasCases;
    if (hasCases) {
      const invalid = this.usecaseValidation && this.usecaseValidation.ok === false;
      this.usecaseChip.textContent = invalid ? '用例失效' : this.usecaseStale ? '用例过期' : `用例 ${this.usecases.length}`;
      this.usecaseChip.className = `chip ${invalid ? 'is-bad' : this.usecaseStale ? 'is-warn' : 'is-ok'}`;
      this.usecaseChip.hidden = !invalid && !this.usecaseStale;
    }
    this.guideButton.hidden = !hasCases;
    this.runUseCaseButton.hidden = !hasCases;
    this.usecaseSelect.title = this.usecaseStale
      ? '用例已过期（需求/原型已变化），建议重新生成'
      : this.usecaseValidation && !this.usecaseValidation.ok
        ? '用例校验失败，建议重新生成'
        : '选择功能用例';
    if (this.usecaseStale || (this.usecaseValidation && !this.usecaseValidation.ok)) {
      this.usecaseSelect.classList.add('is-stale');
    } else {
      this.usecaseSelect.classList.remove('is-stale');
    }
  }

  currentUseCase() {
    const id = this.usecaseSelect ? this.usecaseSelect.value : '';
    return this.usecases.find((item) => String(item.id || '') === String(id)) || this.usecases[0] || null;
  }

  sendUseCase(mode) {
    const usecase = this.currentUseCase();
    if (!usecase || !this.frame || !this.frameUrl) {
      this.toast('还没有可用的功能用例', 'warn');
      return;
    }
    const payload = mode === 'run'
      ? { type: 'aisep:usecase-run', usecase }
      : { type: 'aisep:guide-start', mode: 'guide', usecase };
    try {
      this.frame.contentWindow.postMessage(payload, '*');
      this.toast(mode === 'run' ? '已开始验收执行' : '已开始操作指引', 'info');
    } catch {
      this.toast('无法向原型发送用例', 'danger');
    }
  }

  async openPreviewWindow() {
    if (!this.frameUrl) {
      this.toast('还没有可预览的原型', 'warn');
      return;
    }
    const absolute = new URL(this.frameUrl, window.location.href).href;
    // Tauri WebView 默认不会处理 window.open 的外部新窗口，需要走原生命令。
    if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
      try {
        await window.__TAURI_INTERNALS__.invoke('open_external', { url: absolute });
        return;
      } catch (error) {
        // 原生打开失败时回退到浏览器新窗口。
        console.warn('open_external failed', error);
      }
    }
    const anchor = document.createElement('a');
    anchor.href = absolute;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  showOverlay(title, detail) {
    clear(this.overlay);
    this.overlay.appendChild(el('div', { class: 'overlay-card' },
      el('h3', { text: title || '' }),
      detail ? el('p', { text: detail }) : null,
    ));
    this.overlay.hidden = false;
  }

  hideOverlay() {
    this.overlay.hidden = true;
  }

  /* ---------------- 数据标签页 ---------------- */

  async ensureProject() {
    if (!this.projectId) return false;
    return true;
  }

  renderTab(tab) {
    const token = ++this.loadToken;
    clear(this.dataPane);
    const loading = el('div', { class: 'pane-loading text-center' }, el('span', { class: 'spinner' }), ' 正在读取…');
    this.dataPane.appendChild(loading);
    const finish = (node) => {
      if (token !== this.loadToken) return;
      clear(this.dataPane);
      this.dataPane.appendChild(node);
    };
    const fail = (cause) => {
      if (token !== this.loadToken) return;
      clear(this.dataPane);
      this.dataPane.appendChild(el('div', { class: 'pane-inner' },
        el('div', { class: 'pane-error' },
          el('div', { text: (cause && cause.message) || '读取失败' }),
          el('button', { class: 'btn small', type: 'button', style: { marginTop: '8px' }, on: { click: () => this.renderTab(tab) } }, '重试'),
        ),
      ));
    };
    if (!this.projectId) {
      finish(el('div', { class: 'pane-empty', text: '先选择或新建一个项目。' }));
      return;
    }
    const loaders = {
      verification: () => this.loadStatusPage(),
      pipeline: () => this.loadPipeline(),
      specification: async () => {
        const {markdown} = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements`);
        return renderProjectSpecification(markdown);
      },
      requirements: () => this.loadRequirements(),
      ir: () => this.loadIR(),
      quality: () => this.loadQuality(),
      iteration: () => this.loadIteration(),
      trace: () => this.loadTrace(),
      coverage: () => this.loadCoverage(),
      revisions: () => this.loadRevisions(),
      trajectory: () => this.loadTrajectory(),
      source: () => this.loadSource(),
    };
    const loader = loaders[tab];
    if (!loader) {
      finish(el('div', { class: 'pane-empty', text: '未知标签页' }));
      return;
    }
    loader().then(finish).catch(fail);
  }

  paneHead(title, extra, onRefresh) {
    return el('div', { class: 'pane-head' },
      el('h2', { text: title }),
      extra ? el('span', { class: 'pane-sub', text: extra }) : null,
      el('span', { class: 'spacer' }),
      onRefresh ? el('button', { class: 'btn ghost small', type: 'button', title: '刷新', on: { click: onRefresh } }, icon('refresh')) : null,
    );
  }

  renderDslWorkspace(wrap, workspace) {
    if (!workspace) return;
    const card=el('details',{class:'gate-card',open:true,'data-guide':'dsl-workspace'},el('summary',{text:`新架构工作区 · ${workspace.initialized ? `项目版本 ${workspace.revision}` : '尚未初始化'}`}));
    card.appendChild(el('p',{text:workspace.initialized ? `Profile ${workspace.profileConfig?.profile?.id || '未设置'}；模板锁 v${workspace.lockRevision}；审查 ${workspace.reviews.length} 次；采用 ${workspace.trust?.authority || 'unadopted'}。` : '加载本地报价示例，逐步查看候选、审查、fixture 采用、编译与运行结果。'}));
    const latest=workspace.candidates?.at(-1),compilation=workspace.compilations?.find(c=>c.id===workspace.currentCompilationId);
    const actions=[['init-quotation','初始化示例',!workspace.initialized],['load-quotation-candidate','加载候选',workspace.initialized],['review','审查候选',Boolean(latest)],['adopt-fixture','采用 fixture',Boolean(latest?.reviewId)],['compile','编译',Boolean(latest?.adopted)],['run','执行验证',Boolean(compilation?.current&&compilation?.readiness==='ready')]];
    const buttons=el('div',{class:'row-actions'});
    for(const [action,label,enabled] of actions){
      const button=el('button',{class:'btn small ghost',type:'button',disabled:!enabled,'data-dsl-action':action,text:label});
      button.addEventListener('click',async()=>{
        button.disabled=true;button.textContent='执行中…';
        try{
          const body={action,expectedRevision:workspace.revision};
          if(['review','adopt-fixture','compile'].includes(action))body.candidateRevision=latest.candidateRevision;
          if(action==='run')await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/dsl-run`,{expectedRevision:workspace.revision,compilationId:compilation.id});
          else await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/dsl-workspace`,body);
          this.toast('新架构工作区已更新','success');this.renderTab('requirements');
        }catch(error){this.toast(error?.message||'操作失败','danger');button.disabled=false;button.textContent=label;}
      });buttons.appendChild(button);
    }
    card.appendChild(buttons);
    if(latest)card.appendChild(el('p',{text:`候选 ${latest.candidateRevision} · ${latest.state} · ${latest.readiness}`}));
    if(compilation)card.appendChild(el('p',{text:`编译 ${compilation.readiness}${compilation.current?' · 当前':' · 已失效'}；${compilation.commandContractCount} 份命令契约；${compilation.selectedTemplateCount} 个模板包；${compilation.templateGapCount} 个显式缺口。`}));
    for(const run of workspace.runs||[])card.appendChild(el('p',{},el('a',{href:`/api/projects/${encodeURIComponent(this.projectId)}/dsl-run?runId=${encodeURIComponent(run.runId)}`,target:'_blank',rel:'noopener',text:`运行 ${run.runId}`}),document.createTextNode(` · ${run.execution} · 产物 ${run.artifactIntegrity} · ${run.current?'当前':'历史'}（运行回执）`)));
    if(workspace.profileConfig){
      const settings=el('details',{'data-dsl-settings':'profile'},el('summary',{text:'模板配置与版本历史'}));
      const editor=el('textarea',{'data-dsl-profile':'editor','aria-label':'模板配置 JSON',rows:12,value:JSON.stringify(workspace.profileConfig,null,2),style:'width:100%;box-sizing:border-box;font-family:monospace'});
      settings.append(el('p',{text:'提出升级会记录版本差异；应用配置会使当前采用、编译和运行失效，需要重新审查、采用、编译与运行。'}),editor);
      for(const [action,label]of [['propose-upgrade','提出升级'],['update-profile','应用配置']]){
        const button=el('button',{class:'btn small ghost',type:'button','data-dsl-action':action,text:label});
        button.addEventListener('click',async()=>{button.disabled=true;try{await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/dsl-workspace`,{action,expectedRevision:workspace.revision,profileConfig:JSON.parse(editor.value)});this.renderTab('requirements');}catch(error){this.toast(error?.message||'配置无效','danger');button.disabled=false;}});settings.appendChild(button);
      }
      settings.appendChild(el('pre',{text:JSON.stringify({profileRevision:workspace.profileRevision,lockRevision:workspace.lockRevision,scopeRevision:workspace.scopeRevision,upgrades:workspace.upgrades},null,2)}));card.appendChild(settings);
    }
    card.appendChild(el('p',{class:'pane-sub',text:'本地 fixture 采用；正式业务政策仍需真实采用记录。'}));wrap.appendChild(card);
  }

  async loadRequirements() {
    const projectId = this.projectId;
    const loadToken = this.loadToken;
    const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements`);
    let reviewResponse = null;
    try {
      reviewResponse = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/review`);
    } catch {
      reviewResponse = null;
    }
    const wrap = el('div', { class: 'pane-inner' });
    const requirements = Array.isArray(data.requirements) ? data.requirements : [];
    let workspace=null;try{workspace=await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/dsl-workspace`);}catch{}
    let projectionCoverage=null;try{projectionCoverage=await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/domain-coverage`);}catch{/* 旧服务端无只读覆盖接口时，退化到仅用 workspace summary。 */}
    this.renderDslWorkspace(wrap,workspace);
    // The controller owns unsaved candidate, clarification and review drafts.
    // Move its existing mount into the refreshed ledger instead of recreating it.
    // A superseded ledger read must not move the live editor into its stale wrap.
    if (this.projectId === projectId && this.loadToken === loadToken) {
      if (!this.requirementsModelPane || this.requirementsModelPane.projectId !== projectId) {
        const mount = el('div', {'data-generic-requirements': 'mount'});
        const controller = renderRequirementsModelPanel(mount, {projectId, api, toast: (message, tone) => this.toast(message, tone)});
        this.requirementsModelPane = {projectId, mount, controller};
      } else {
        void this.requirementsModelPane.controller.refresh();
      }
      wrap.appendChild(this.requirementsModelPane.mount);
    }
    const interactionMount = el('div', { 'data-requirement-interaction': 'mount' });
    wrap.appendChild(interactionMount);
    try {
      const interactionData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirement-interaction`);
      renderRequirementInteraction(interactionMount, {
        projectId: this.projectId, ...interactionData,
        refresh: () => api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirement-interaction`),
        toast: (message, tone) => this.toast(message, tone),
      });
    } catch (error) {
      interactionMount.appendChild(el('div', { class: 'gate-card', role: 'status', text: `交互式需求探索暂不可用：${error?.message || '读取失败'}` }));
    }
    wrap.appendChild(renderProjectionCoverageCard(buildProjectionCoverageModel(workspace,projectionCoverage)));
    let domainView = null;
    try { domainView = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/domain-candidate`); } catch { /* Older servers have no DSL sidecar. */ }
    if (domainView && domainView.candidate) {
      const candidate = domainView.candidate;
      const candidateRows = value => Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : [];
      const candidateSources = candidateRows(candidate.sources);
      wrap.appendChild(el('details', { class: 'gate-card', open: true, 'data-guide': 'domain-candidate' },
        el('summary', { text: `候选原文与保存时诊断 · ${candidate.readiness}` }),
        el('p', { text: `版本 ${candidate.revision}；已保存${candidate.frozen ? '、已冻结' : ''}。以下为保存时诊断；当前审查、采用、编译与运行状态见上方项目工作区。` }),
        el('p', { text: `${candidateRows(candidate.nodes).length} 个需求、${candidateRows(candidate.rules).length} 条结构化规则；${candidateSources.length} 份来源。` }),
        candidate.templateConsumption ? el('p', { text: `模板消费：${candidateRows(candidate.templateConsumption.selected).length} 包、${candidateRows(candidate.templateConsumption.bindings).length} 个条款投影、${candidateRows(candidate.templateConsumption.gaps).length} 个显式缺口；建议采用状态 proposed。` }) : null,
        ...candidateSources.map(source => el('p', { text: `来源 ${source.id ?? '未提供'}：${source.artifactRef ?? '未提供'} [${source.span?.startByte ?? '?'}, ${source.span?.endByte ?? '?'})` })),
        ...candidateRows(candidate.diagnostics).map(issue => el('p', { text: `${issue.severity} / ${issue.category} · ${issue.code} · ${issue.objectId || '文档'}：${issue.message}` })),
      ));
    }
    const ledger = data.ledger || null;
    const changes = ledger && Array.isArray(ledger.changes) ? ledger.changes : [];
    wrap.appendChild(this.paneHead(
      '需求台账',
      ledger ? `v${ledger.version} · ${requirements.length} 条 · 变更 ${changes.length} 条` : `${requirements.length} 条`,
      () => this.renderTab('requirements'),
    ));

    const gateReview = reviewResponse && reviewResponse.review ? reviewResponse.review : null;
    if (gateReview) {
      const gateTone = gateReview.gate === 'pass' ? 'ok' : gateReview.gate === 'warn' ? 'warn' : 'bad';
      const gateLabel = gateReview.gate === 'pass' ? '通过' : gateReview.gate === 'warn' ? '有警告' : '阻断';
      const runButton = el('button', { class: 'btn small primary', type: 'button' }, '运行 AI 质量评审');
      runButton.addEventListener('click', async () => {
        if (runButton.disabled) return;
        runButton.disabled = true;
        runButton.textContent = 'AI 评审中…';
        try {
          await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/review`, { useAi: true });
          this.toast('AI 质量评审完成', 'success');
          this.renderTab('requirements');
        } catch (error) {
          this.toast((error && error.message) || 'AI 质量评审失败', 'danger');
          runButton.disabled = false;
          runButton.textContent = '运行 AI 质量评审';
        }
      });
      const issuesBox = el('div', { class: 'gate-issues' });
      const issueList = Array.isArray(gateReview.checks) ? gateReview.checks.slice(0, 8) : [];
      for (const issue of issueList) {
        issuesBox.appendChild(el('div', { class: `gate-issue is-${issue.level === 'fail' ? 'bad' : 'warn'}` },
          el('div', { class: 'gate-issue-head' },
            el('span', { class: `chip ${issue.level === 'fail' ? 'is-bad' : 'is-warn'}`, text: issue.level === 'fail' ? '阻断' : '警告' }),
            el('span', { class: 'gate-issue-target', text: issue.reqId || '需求包' }),
            el('span', { class: 'gate-issue-type', text: issue.type || issue.id || '' }),
          ),
          el('div', { class: 'gate-issue-message', text: issue.message || '' }),
          issue.evidence ? el('div', { class: 'gate-issue-evidence', text: `证据：${issue.evidence}` }) : null,
          issue.suggestion ? el('div', { class: 'gate-issue-suggestion', text: `建议：${issue.suggestion}` }) : null,
        ));
      }
      const questionsBox = Array.isArray(gateReview.questions) && gateReview.questions.length
        ? el('details', { class: 'gate-questions' },
            el('summary', { text: `AI 澄清问题（${gateReview.questions.length}）` }),
            ...gateReview.questions.map((question) => el('div', { class: 'gate-question', text: `• ${question}` })),
          )
        : null;
      wrap.appendChild(el('div', { class: 'gate-card' },
        el('div', { class: 'gate-head' },
          el('span', { class: 'gate-title', text: 'AI 质量门禁' }),
          el('span', { class: `chip is-${gateTone}`, text: gateLabel }),
          el('span', { class: 'gate-meta', text: `${gateReview.source || 'deterministic'} · ${gateReview.model || '未调用模型'} · 问题 ${gateReview.summary ? gateReview.summary.issues : 0}${gateReview.stale ? ' · 需求已变化，建议重跑' : ''}` }),
          el('span', { class: 'spacer' }),
          runButton,
        ),
        gateReview.aiError ? el('div', { class: 'gate-ai-error', text: `AI 评审异常：${gateReview.aiError}` }) : null,
        issuesBox,
        questionsBox,
      ));
    }

    const quality = data.quality;
    if (quality) {
      const levelLabel = quality.level === 'good' ? '较好' : quality.level === 'fair' ? '一般' : '不足';
      wrap.appendChild(el('div', { class: 'quality-card' },
        el('div', { class: 'quality-head' },
          el('span', { class: 'quality-score', text: `需求质量（启发式） ${quality.score}%` }),
          el('span', {
            class: `chip is-${quality.level === 'good' ? 'ok' : quality.level === 'fair' ? 'warn' : 'bad'}`,
            text: levelLabel,
          }),
          el('span', { class: 'quality-meta', text: `${quality.counts.foundDimensions}/${quality.counts.totalDimensions} 个维度已覆盖` }),
        ),
        el('div', { class: 'quality-dims' },
          ...quality.dimensions.map((dimension) => el('span', {
            class: `quality-dim ${dimension.found ? 'is-found' : 'is-missing'}`,
            title: dimension.found ? `出现 ${dimension.count} 次` : dimension.hint,
            text: dimension.found ? `✓ ${dimension.label}` : `! ${dimension.label}`,
          })),
        ),
        quality.findings.length ? el('div', { class: 'quality-findings' },
          ...quality.findings.slice(0, 4).map((finding) => el('div', { class: 'quality-finding', text: finding.message })),
        ) : null,
      ));
    }

    const structure = data.structure && typeof data.structure === 'object'
      ? data.structure
      : { roles: [], items: {} };
    const roles = Array.isArray(structure.roles) ? structure.roles.map((role) => ({ ...role })) : [];
    const structureItems = structure.items && typeof structure.items === 'object' ? { ...structure.items } : {};
    const roleList = el('div', { class: 'structure-roles' });
    const renderRole = (role) => {
      const nameInput = el('input', { class: 'inp structure-role-name', value: role.name || '', placeholder: '角色名' });
      const descInput = el('input', { class: 'inp structure-role-desc', value: role.description || '', placeholder: '说明' });
      const permInput = el('input', { class: 'inp structure-role-perm', value: (role.permissions || []).join('、'), placeholder: '权限，逗号分隔' });
      nameInput.addEventListener('input', () => { role.name = nameInput.value; });
      descInput.addEventListener('input', () => { role.description = descInput.value; });
      permInput.addEventListener('input', () => { role.permissions = permInput.value.split(/[,，、;/]+/).map((item) => item.trim()).filter(Boolean); });
      const row = el('div', { class: 'structure-role-row' }, nameInput, descInput, permInput,
        el('button', {
          class: 'btn ghost small',
          type: 'button',
          title: '删除角色',
          on: { click: () => { const index = roles.indexOf(role); if (index >= 0) roles.splice(index, 1); row.remove(); } },
        }, '×'),
      );
      roleList.appendChild(row);
    };
    for (const role of roles) renderRole(role);
    const addRoleButton = el('button', {
      class: 'btn ghost small',
      type: 'button',
      on: { click: () => { const role = { id: `role_${Date.now()}`, name: '', description: '', permissions: [] }; roles.push(role); renderRole(role); } },
    }, '+ 角色');
    const acceptanceList = el('div', { class: 'structure-acceptance' });
    for (const requirement of requirements) {
      const id = String(requirement.id || '');
      const item = structureItems[id] || { criteria: '', status: 'pending', note: '' };
      structureItems[id] = item;
      const criteria = el('textarea', { class: 'inp structure-criteria', rows: '2', placeholder: '这条 REQ 的验收标准（可测试）' });
      criteria.value = item.criteria || '';
      const status = el('select', { class: 'inp structure-status' });
      for (const [value, label] of [['pending', '待验收'], ['accepted', '已通过'], ['question', '有疑问']]) {
        const option = el('option', { value, text: label });
        if ((item.status || 'pending') === value) option.selected = true;
        status.appendChild(option);
      }
      const noteInput = el('input', { class: 'inp structure-note', value: item.note || '', placeholder: '签收备注（可选）' });
      criteria.addEventListener('input', () => { item.criteria = criteria.value; });
      status.addEventListener('change', () => { item.status = status.value; });
      noteInput.addEventListener('input', () => { item.note = noteInput.value; });
      acceptanceList.appendChild(el('div', { class: 'structure-acceptance-row' },
        el('div', { class: 'structure-acceptance-head' },
          el('span', { class: 'req-id', text: id }),
          el('span', { class: 'structure-acceptance-text', text: String(requirement.text || '') }),
        ),
        el('div', { class: 'structure-acceptance-fields' }, criteria, status, noteInput),
      ));
    }
    const saveStructureButton = el('button', { class: 'btn small primary', type: 'button' }, '保存结构化需求');
    saveStructureButton.addEventListener('click', async () => {
      saveStructureButton.disabled = true;
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(this.projectId)}/requirements-structure`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ structure: { roles, items: structureItems } }),
        });
        if (!response.ok) throw new Error(`保存失败（HTTP ${response.status}）`);
        this.toast('结构化需求已保存', 'success');
        this.renderTab('requirements');
      } catch (error) {
        this.toast((error && error.message) || '保存失败', 'danger');
        saveStructureButton.disabled = false;
      }
    });
    wrap.appendChild(el('details', { class: 'structure-card', open: true },
      el('summary', { class: 'structure-title', text: '结构化需求与验收（角色/权限 + 逐条验收）' }),
      el('div', { class: 'structure-section' },
        el('div', { class: 'structure-section-head' }, el('span', { text: '角色与权限' }), addRoleButton),
        roleList,
      ),
      el('div', { class: 'structure-section' },
        el('div', { class: 'structure-section-head' }, el('span', { text: `验收标准与签收（${requirements.length} 条）` }), saveStructureButton),
        acceptanceList,
      ),
    ));

    if (ledger) {
      const summary = el('div', { class: 'ledger-summary' },
        el('div', { class: 'ledger-summary-title', text: `需求台账 v${ledger.version}` }),
        el('div', {
          class: 'ledger-summary-meta',
          text: [
            ledger.updatedAt ? `更新 ${timeText(ledger.updatedAt)}` : '',
            ledger.runId ? `run ${ledger.runId}` : '',
            ledger.revision ? `预览 ${ledger.revision}` : '',
          ].filter(Boolean).join(' · '),
        }),
      );
      wrap.appendChild(summary);

      if (changes.length) {
        const changesBox = el('div', { class: 'ledger-changes' }, el('div', { class: 'req-list-title', text: '变更记录（最近 8 条）' }));
        const recent = changes.slice(-8).reverse();
        for (const change of recent) {
          const metaParts = [
            change.at ? timeText(change.at) : '',
            change.runId ? `run ${shortHash(change.runId)}` : '',
            change.revision ? change.revision : '',
          ].filter(Boolean);
          changesBox.appendChild(el('div', { class: 'ledger-change' },
            el('div', { class: 'ledger-change-head' },
              el('span', { class: 'chip', text: change.kind === 'requirements' ? '需求变更' : change.kind === 'baseline' ? '初始化' : '原型迭代' }),
              el('span', { class: 'ledger-change-summary', text: String(change.summary || '') }),
            ),
            el('div', { class: 'ledger-change-meta', text: metaParts.join(' · ') }),
            change.feedback ? el('div', { class: 'ledger-change-feedback', text: `反馈：${oneLine(change.feedback, 120)}` }) : null,
          ));
        }
        wrap.appendChild(changesBox);
      }
    }

    if (requirements.length) {
      const list = el('div', { class: 'req-list' }, el('div', { class: 'req-list-title', text: '需求条目（点击「引用」插入到聊天输入框）' }));
      for (const requirement of requirements) {
        const status = String(requirement.status || 'active');
        const tone = status === 'active' ? 'ok' : status === 'deferred' ? 'warn' : 'bad';
        const label = status === 'active' ? 'active' : status === 'deferred' ? 'deferred（暂缓）' : status === 'out' ? 'out（不做）' : status;
        const id = String(requirement.id || '');
        const text = String(requirement.text || '');
        const review = structureItems[id] || null;
        const reviewTone = review && review.status === 'accepted' ? 'ok' : review && review.status === 'question' ? 'warn' : '';
        const reviewLabel = review && review.status === 'accepted' ? '已验收' : review && review.status === 'question' ? '有疑问' : '待验收';
        const quote = el('button', {
          class: 'btn ghost small quote-btn',
          type: 'button',
          title: '引用到聊天输入框',
          on: {
            click: () => {
              const quoteText = text
                .replace(/^\s*[-*]\s*/, '')
                .replace(new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`), '');
              document.dispatchEvent(new CustomEvent('aisep:quote', { detail: { text: `> ${id} ${quoteText}\n\n` } }));
            },
          },
        }, '引用');
        list.appendChild(el('div', { class: 'req-row' },
          el('span', { class: 'req-id', text: id }),
          el('span', { class: 'req-text', text }),
          el('span', { class: `chip is-${tone}`, text: label }),
          el('span', { class: `chip ${reviewTone ? `is-${reviewTone}` : ''}`, text: reviewLabel }),
          quote,
        ));
      }
      wrap.appendChild(list);
    }

    const mdText = typeof data.markdown === 'string' ? data.markdown : '';
    if (mdText.trim()) {
      wrap.appendChild(el('details', { class: 'req-md-details' },
        el('summary', { text: '查看 requirements.md' }),
        markdown(mdText),
      ));
    } else {
      wrap.appendChild(el('div', { class: 'pane-empty', text: '模型尚未写入 requirements.md。' }));
    }
    return wrap;
  }

  async loadCoverage() {
    let compile = this.latestCompile;
    const statusPromise = this.fetchStatus();
    if (!compile) {
      const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/compile/latest`);
      compile = (data && (data.compile || data.record)) || null;
      this.latestCompile = compile;
    }
    await statusPromise;
    return this.renderCoverageNode(compile);
  }

  async loadIR() {
    if (!this.projectId) return el('div', { class: 'pane-empty', text: '先选择或新建一个项目。' });
    const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements-ir`);
    return this.renderIRNode(data);
  }

  renderIRNode(data) {
    const wrap = el('div', { class: 'pane-inner ir-pane' });
    wrap.appendChild(this.paneHead('Requirement IR', data && data.saved ? '结构化需求事实源' : '尚无 IR', () => this.renderTab('ir')));
    if (!data || !data.saved || !data.ir) {
      wrap.appendChild(emptyState(
        '还没有 Requirement IR',
        '可通过「需求 IR」保存，或让 agent 调用 write_requirements_ir。',
      ));
      return wrap;
    }
    const validation = data.validation || null;
    const ok = validation ? validation.ok : false;
    wrap.appendChild(el('div', { class: 'ir-status' },
      statusBadge(ok ? 'IR 校验通过' : 'IR 校验失败', ok ? 'ok' : 'bad'),
      el('span', { class: 'pane-sub', text: validation && validation.summary ? `REQ ${validation.summary.requirements} · acceptance ${validation.summary.acceptance} · fail ${validation.summary.failCount} / warn ${validation.summary.warnCount}` : '' }),
    ));
    if (validation && Array.isArray(validation.issues) && validation.issues.length) {
      const issues = el('div', { class: 'ir-issues' });
      for (const item of validation.issues.slice(0, 12)) {
        issues.appendChild(el('div', { class: `pipeline-check ${item.level === 'fail' ? 'is-bad' : 'is-warn'}` },
          el('div', { class: 'pipeline-check-msg', text: item.message || item.id || '' }),
          item.evidence ? el('div', { class: 'pipeline-check-evidence', text: item.evidence }) : null,
          item.suggestion ? el('div', { class: 'pipeline-check-suggestion', text: `建议：${item.suggestion}` }) : null,
        ));
      }
      wrap.appendChild(issues);
    }
    const editor = el('textarea', { class: 'ir-editor', spellcheck: 'false' });
    editor.value = JSON.stringify(data.ir, null, 2);
    const result = el('div', { class: 'ir-result' });
    const save = el('button', { class: 'btn primary small', type: 'button' }, '保存并校验');
    const format = el('button', { class: 'btn small', type: 'button' }, '格式化');
    format.addEventListener('click', () => {
      try { editor.value = JSON.stringify(JSON.parse(editor.value), null, 2); result.textContent = '已格式化'; }
      catch (err) { result.textContent = `JSON 解析失败：${err.message}`; result.className = 'ir-result is-bad'; }
    });
    save.addEventListener('click', async () => {
      save.disabled = true;
      result.textContent = '保存中…';
      result.className = 'ir-result';
      try {
        const parsed = JSON.parse(editor.value);
        await api.putJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements-ir`, { ir: parsed });
        this.toast('Requirement IR 已保存并渲染', 'success');
        this.renderTab('ir');
      } catch (err) {
        result.textContent = (err && err.message) || '保存失败';
        result.className = 'ir-result is-bad';
      } finally {
        save.disabled = false;
      }
    });
    wrap.appendChild(el('div', { class: 'ir-actions' }, format, save, result));
    wrap.appendChild(editor);
    wrap.appendChild(el('p', { class: 'pipeline-note', text: 'IR 是结构化事实源；保存后 requirements.md 与 structure 会重新渲染。' }));
    return wrap;
  }

  async showMigration() {
    try {
      const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/migration`);
      const migration = data && data.migration;
      const items = migration && Array.isArray(migration.requirements) ? migration.requirements : [];
      if (!items.length) {
        this.toast('没有可迁移的需求条目', 'info');
        return;
      }
      const selects = new Map();
      const body = el('div', { class: 'migration-pane' },
        el('div', { class: 'pane-sub', text: '只把旧 REQ 关联到已有对话证据；不会自动编造来源。' }),
      );
      for (const item of items) {
        const select = el('select', { class: 'migrate-select' });
        const optionValues = new Map();
        for (const candidate of item.candidates || []) {
          const value = `event:${candidate.seq}`;
          optionValues.set(value, candidate);
          select.appendChild(el('option', { value }, `${candidate.label} #${candidate.seq} · ${candidate.score} · ${candidate.quote.slice(0, 80)}`));
        }
        select.appendChild(el('option', { value: 'assumed' }, '没有证据：标记为 AI 假设'));
        if (item.suggested && item.suggested.kind !== 'ai-assumed' && item.suggested.ref) {
          select.value = `event:${item.suggested.ref}`;
        } else {
          select.value = 'assumed';
        }
        selects.set(item.id, { select, optionValues });
        body.appendChild(el('div', { class: 'migration-row' },
          el('div', { class: 'migration-row-head' },
            el('b', { text: item.id }),
            el('span', { text: item.title || item.statement || '' }),
          ),
          select,
          item.candidates && item.candidates.length ? el('div', { class: 'migration-quote', text: item.candidates[0].quote.slice(0, 220) }) : null,
        ));
      }
      const apply = el('button', { class: 'btn primary', type: 'button' }, '应用迁移');
      const modal = openModal({
        title: 'legacy IR 迁移',
        body,
        wide: true,
        actions: [{ label: '取消' }, { label: '应用迁移', primary: true, onClick: async () => {
          const mappings = [];
          for (const item of items) {
            const entry = selects.get(item.id);
            if (!entry || !entry.select.value) continue;
            if (entry.select.value === 'assumed') {
              mappings.push({ reqId: item.id, kind: 'ai-assumed' });
              continue;
            }
            const candidate = entry.optionValues.get(entry.select.value);
            if (candidate) {
              mappings.push({
                reqId: item.id,
                kind: candidate.kind,
                ref: String(candidate.seq),
                quote: candidate.quote,
                confidence: candidate.score,
              });
            }
          }
          try {
            await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/migration`, { mappings });
            modal.close();
            this.toast('来源迁移已应用，请重新检查质量页', 'success');
            this.renderTab('quality');
          } catch (err) {
            this.toast((err && err.message) || '迁移失败', 'danger');
          }
        } }],
      });
      void apply;
    } catch (err) {
      this.toast((err && err.message) || '读取迁移建议失败', 'danger');
    }
  }

  async showRemediation() {
    try {
      const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/remediation`);
      const remediation = data && data.remediation;
      const tasks = remediation && Array.isArray(remediation.tasks) ? remediation.tasks : [];
      const body = el('div', { class: 'migration-pane' },
        el('div', { class: 'pane-sub', text: `${remediation?.summary?.blockers || 0} blockers · ${remediation?.summary?.warnings || 0} warnings` }),
      );
      if (!tasks.length) {
        body.appendChild(el('div', { class: 'pipeline-banner is-ok' }, el('b', { text: '没有整改任务。' })));
      }
      for (const task of tasks.slice(0, 30)) {
        body.appendChild(el('div', { class: 'migration-row' },
          el('div', { class: 'migration-row-head' },
            el('span', { class: `chip ${task.level === 'fail' ? 'is-bad' : 'is-warn'}`, text: task.level === 'fail' ? '阻断' : '警告' }),
            el('b', { text: task.source || '' }),
            el('span', { text: task.message || '' }),
          ),
          task.evidence ? el('div', { class: 'migration-quote', text: `证据：${task.evidence}` }) : null,
          task.suggestion ? el('div', { class: 'migration-quote', text: `建议：${task.suggestion}` }) : null,
          el('button', { class: 'btn ghost small', type: 'button', on: { click: () => {
            window.dispatchEvent(new CustomEvent('aisep:insert-composer', { detail: { text: task.prompt || task.message } }));
            modal.close();
            this.toast('已插入输入框', 'success');
          } } }, '插入对话'),
        ));
      }
      const modal = openModal({ title: '整改清单', body, wide: true, actions: [{ label: '关闭', onClick: () => modal.close() }] });
    } catch (err) {
      this.toast((err && err.message) || '读取整改清单失败', 'danger');
    }
  }

  async loadQuality() {
    if (!this.projectId) return el('div', { class: 'pane-empty', text: '先选择或新建一个项目。' });
    const statusPromise = this.fetchStatus();
    const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/quality`);
    const quality = data && data.quality;
    let coverage = null;
    try {
      const coverageData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/coverage`);
      coverage = coverageData && coverageData.coverage;
    } catch {
      coverage = null;
    }
    let acceptanceCoverage = null;
    try {
      const acceptanceData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/acceptance-coverage`);
      acceptanceCoverage = acceptanceData && acceptanceData.acceptanceCoverage;
    } catch {
      acceptanceCoverage = null;
    }
    let templateMatch = null;
    try {
      const templateData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/templates`);
      templateMatch = templateData && templateData.match;
    } catch {
      templateMatch = null;
    }
    let nfrEvidence = null;
    try {
      const nfrData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/nfr-evidence`);
      nfrEvidence = nfrData && nfrData.evidence;
    } catch {
      nfrEvidence = null;
    }
    let reviewChecklist = null;
    try {
      const checklistData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/review-checklist`);
      reviewChecklist = checklistData && checklistData.checklist;
    } catch {
      reviewChecklist = null;
    }
    let gateReview = null;
    try {
      const reviewData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/review`);
      gateReview = reviewData && reviewData.review;
    } catch {
      gateReview = null;
    }
    let consistency = null;
    try {
      const consistencyData = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/consistency`);
      consistency = consistencyData && consistencyData.consistency;
    } catch {
      consistency = null;
    }
    const wrap = el('div', { class: 'pane-inner quality-pane' });
    wrap.appendChild(this.paneHead('需求质量', quality ? `Iteration ${quality.iteration} · ${quality.legacy ? 'legacy IR（未评估）' : `score ${quality.score}`}` : '', () => this.renderTab('quality')));
    await statusPromise;
    const qualityStatusStrip = this.statusMiniStrip();
    if (qualityStatusStrip) wrap.appendChild(qualityStatusStrip);
    if (!quality || !quality.summary) {
      wrap.appendChild(emptyState('还没有 Requirement IR', '先让 agent 提交 IR。', null, { compact: true }));
      return wrap;
    }
    const summary = quality.summary;
    wrap.appendChild(el('div', { class: 'iter-actions' },
      el('button', { class: 'btn small', type: 'button', on: { click: () => void this.showRemediation() } }, '生成整改清单'),
    ));
    if (quality.legacy) {
      wrap.appendChild(el('div', { class: 'pipeline-banner is-warn' },
        el('b', { text: 'Legacy IR：质量分暂不评估。' }),
        el('span', { text: ' 该 IR 没有 provenance / assertion；兼容旧项目，但新需求应迁移。' }),
        el('button', { class: 'btn small', type: 'button', on: { click: () => void this.showMigration() } }, '迁移来源'),
      ));
    }
    wrap.appendChild(el('div', { class: 'pipeline-summary ui-stats' },
      stat(quality.legacy ? '未评估' : quality.score, '质量分', { tone: quality.legacy ? 'warn' : quality.score >= 80 ? 'ok' : quality.score >= 50 ? 'warn' : 'bad' }),
      stat(`${summary.sourcePresent}/${summary.sourceTotal}`, '来源'),
      stat(`${summary.acceptanceExecutable}/${summary.acceptanceTotal}`, '可执行验收'),
      stat(summary.openAssumptions, '未决假设'),
    ));
    if (quality.baseline && quality.baseline.stale) {
      wrap.appendChild(el('div', { class: 'pipeline-banner is-bad' },
        el('b', { text: '需求基线已过期。' }),
        el('span', { text: ` ${quality.baseline.version} 与当前 IR 不一致；重新评审并保存基线后才能 verified。` }),
      ));
    } else if (quality.baseline) {
      wrap.appendChild(el('div', { class: 'pipeline-banner is-ok' },
        el('b', { text: `基线 ${quality.baseline.version}` }),
        el('span', { text: quality.baseline.confirmed ? ' 已整包确认。' : ' 未整包确认。' }),
      ));
    }
    wrap.appendChild(el('div', { class: 'quality-matrix' },
      ...quality.matrix.map((item) => el('div', { class: `quality-matrix-item ${item.present ? 'is-ok' : 'is-warn'}` },
        statusBadge(item.present ? '✓' : '!', item.present ? 'ok' : 'warn'),
        el('span', { text: item.label }),
        el('b', { text: String(item.count) }),
      )),
    ));
    if (Array.isArray(quality.openAssumptions) && quality.openAssumptions.length) {
      const assumptions = el('div', { class: 'quality-gaps' },
        el('div', { class: 'quality-gaps-title', text: `未决假设 (${quality.openAssumptions.length})` }),
      );
      for (const item of quality.openAssumptions.slice(0, 20)) {
        assumptions.appendChild(el('div', { class: 'pipeline-check is-warn' },
          el('div', { class: 'pipeline-check-msg', text: item.statement || item.id }),
          el('div', { class: 'iter-actions' },
            el('button', { class: 'btn small', type: 'button', on: { click: async () => {
              try {
                await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/assumptions`, { id: item.id, decision: 'confirmed', confirmedBy: 'user' });
                this.toast('假设已确认', 'success');
                await this.renderTab('quality');
              } catch (error) {
                this.toast((error && error.message) || '确认失败', 'danger');
              }
            } } }, '确认'),
            el('button', { class: 'btn small ghost', type: 'button', on: { click: async () => {
              try {
                await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/requirements/assumptions`, { id: item.id, decision: 'rejected', confirmedBy: 'user' });
                this.toast('假设已拒绝', 'warn');
                await this.renderTab('quality');
              } catch (error) {
                this.toast((error && error.message) || '拒绝失败', 'danger');
              }
            } } }, '拒绝'),
          ),
        ));
      }
      wrap.appendChild(assumptions);
    }
    if (Array.isArray(quality.gaps) && quality.gaps.length) {
      for (const gap of quality.gaps.slice(0, 30)) {
        gaps.appendChild(el('div', { class: `pipeline-check ${gap.level === 'fail' ? 'is-bad' : 'is-warn'}` },
          el('div', { class: 'pipeline-check-msg', text: gap.message || '' }),
          gap.evidence ? el('div', { class: 'pipeline-check-evidence', text: gap.evidence }) : null,
        ));
      }
      wrap.appendChild(gaps);
    }
    if (consistency) {
      const blockers = Array.isArray(consistency.blockers) ? consistency.blockers : [];
      const warnings = Array.isArray(consistency.warnings) ? consistency.warnings : [];
      const issues = [...blockers, ...warnings];
      wrap.appendChild(el('div', { class: `gate-card ${blockers.length ? 'is-bad' : 'is-ok'}` },
        el('div', { class: 'gate-head' },
          el('span', { class: 'gate-title', text: '证据一致性' }),
          statusBadge(consistency.ok ? '一致' : '不一致', consistency.ok ? 'ok' : 'bad'),
          el('span', { class: 'gate-meta', text: `${blockers.length} blockers · ${warnings.length} warnings · ${consistency.revision || '无 revision'}` }),
        ),
        issues.length
          ? el('div', { class: 'gate-issues' }, ...issues.slice(0, 8).map((item) => el('div', { class: `gate-issue is-${item.level === 'fail' ? 'bad' : 'warn'}` },
            el('div', { class: 'gate-issue-message', text: item.message || item.id }),
            item.evidence ? el('div', { class: 'gate-issue-evidence', text: item.evidence }) : null,
          )))
          : el('div', { class: 'pane-sub', text: 'revision、gate、runtime、NFR evidence、baseline 指向一致。' }),
      ));
    }
    if (gateReview || quality) {
      const gate = gateReview || null;
      const gateTone = gate ? (gate.gate === 'pass' ? 'ok' : gate.gate === 'warn' ? 'warn' : 'bad') : 'muted';
      const gateLabel = gate ? (gate.gate === 'pass' ? '通过' : gate.gate === 'warn' ? '有警告' : '阻断') : '未运行';
      const checks = gate && Array.isArray(gate.checks) ? gate.checks : [];
      const blockers = checks.filter((item) => item.level === 'fail');
      const warnings = checks.filter((item) => item.level === 'warn');
      const gateBox = el('div', { class: 'gate-card quality-gate-card' },
        el('div', { class: 'gate-head' },
          el('span', { class: 'gate-title', text: '质量门禁解释' }),
          el('span', { class: `chip is-${gateTone}`, text: gateLabel }),
          el('span', { class: 'gate-meta', text: gate ? `${blockers.length} blockers · ${warnings.length} warnings` : '运行 AI 质量评审后显示' }),
          el('span', { class: 'spacer' }),
          el('button', { class: 'btn ghost small', type: 'button', on: { click: () => this.renderTab('requirements') } }, '去需求台账'),
        ),
      );
      if (!gate) {
        gateBox.appendChild(el('div', { class: 'pane-sub', text: '还没有门禁结果。' }));
      } else if (!checks.length) {
        gateBox.appendChild(el('div', { class: 'pipeline-banner is-ok' }, el('b', { text: '没有阻断项。' }), el('span', { text: ' 仍不等于业务正确。' })));
      } else {
        const list = el('div', { class: 'gate-issues' });
        for (const issue of [...blockers, ...warnings].slice(0, 10)) {
          list.appendChild(el('div', { class: `gate-issue is-${issue.level === 'fail' ? 'bad' : 'warn'}` },
            el('div', { class: 'gate-issue-head' },
              el('span', { class: `chip ${issue.level === 'fail' ? 'is-bad' : 'is-warn'}`, text: issue.level === 'fail' ? '阻断' : '警告' }),
              el('span', { class: 'gate-issue-target', text: issue.scope || '需求包' }),
              el('span', { class: 'gate-issue-type', text: issue.source || issue.id || '' }),
            ),
            el('div', { class: 'gate-issue-message', text: issue.message || '' }),
            issue.evidence ? el('div', { class: 'gate-issue-evidence', text: `证据：${issue.evidence}` }) : null,
            issue.suggestion ? el('div', { class: 'gate-issue-suggestion', text: `建议：${issue.suggestion}` }) : null,
          ));
        }
        gateBox.appendChild(list);
        if (checks.length > 10) gateBox.appendChild(el('div', { class: 'pane-sub', text: `还有 ${checks.length - 10} 项，去需求台账查看全部。` }));
      }
      wrap.appendChild(gateBox);
    }
    if (nfrEvidence) {
      wrap.appendChild(el('div', { class: 'iter-section-title', text: 'NFR 运行时证据' }));
      wrap.appendChild(el('div', { class: 'coverage-summary' },
        stat(`${nfrEvidence.summary.measured}/${nfrEvidence.evidence.length}`, '已测量', { tone: nfrEvidence.summary.measured ? 'ok' : 'warn' }),
        stat(nfrEvidence.summary.targetMet, '目标达成', { tone: 'ok' }),
        stat(nfrEvidence.summary.targetFailed, '目标未达成', { tone: nfrEvidence.summary.targetFailed ? 'warn' : '' }),
      ));
      wrap.appendChild(el('div', { class: 'nfr-list' },
        ...nfrEvidence.evidence.map((item) => el('div', { class: `nfr-row ${item.status === 'measured' ? 'is-ok' : 'is-warn'}` },
          statusBadge(item.status === 'measured' ? '✓' : '!', item.status === 'measured' ? 'ok' : 'warn'),
          el('span', { text: item.label }),
          el('span', { class: 'nfr-detail', text: item.status === 'measured' ? (item.targetResult ? (item.targetResult.met ? `目标达成 · ${item.targetResult.actual}` : `目标未达成 · ${item.targetResult.actual}`) : '有 runtime 证据') : item.status === 'not-run' ? '无 runtime 报告' : 'IR 未声明' }),
        )),
      ));
      if (nfrEvidence.runtimeOk === false) {
        wrap.appendChild(el('div', { class: 'pipeline-banner is-warn' }, el('b', { text: 'runtime 未通过。' }), el('span', { text: ' NFR 证据只能说明采集到了数据，不代表目标达成。' })));
      }
    }
    if (reviewChecklist) {
      wrap.appendChild(el('div', { class: 'iter-section-title', text: `需求评审清单 · ${reviewChecklist.summary.covered}/${reviewChecklist.summary.total}` }));
      wrap.appendChild(el('div', { class: 'coverage-grid' },
        ...reviewChecklist.items.map((item) => el('div', { class: `coverage-item is-${item.status === 'covered' ? 'covered' : item.status === 'missing' ? 'missing' : 'partial'}` },
          statusBadge(item.status === 'covered' ? '✓' : item.status === 'missing' ? '!' : '~', item.status === 'covered' ? 'ok' : item.status === 'missing' ? 'bad' : 'warn'),
          el('span', { text: item.label }),
        )),
      ));
      if (reviewChecklist.gaps && reviewChecklist.gaps.length) {
        const details = el('details', { class: 'quality-gaps' },
          el('summary', { text: `评审缺口 (${reviewChecklist.gaps.length})` }),
        );
        for (const gap of reviewChecklist.gaps.slice(0, 20)) {
          details.appendChild(el('div', { class: `pipeline-check ${gap.status === 'missing' ? 'is-bad' : 'is-warn'}` },
            el('div', { class: 'pipeline-check-msg', text: `${gap.label}：${gap.evidence || gap.question || ''}` }),
            gap.suggested ? el('div', { class: 'pipeline-check-evidence', text: `建议：${gap.suggested}` }) : null,
          ));
        }
        wrap.appendChild(details);
      }
    }
    if (templateMatch) {
      wrap.appendChild(el('div', { class: 'iter-section-title', text: `模板匹配 · ${templateMatch.template.name}` }));
      wrap.appendChild(el('div', { class: 'pane-sub', text: templateMatch.matchedKeywords.length ? `命中：${templateMatch.matchedKeywords.join('、')}` : '未命中专用模板，使用通用管理页检查表' }));
      wrap.appendChild(el('div', { class: 'coverage-grid' },
        ...templateMatch.coverage.map((item) => el('div', { class: `coverage-item is-${item.present ? 'covered' : 'partial'}` },
          statusBadge(item.present ? '✓' : '~', item.present ? 'ok' : 'warn'),
          el('span', { text: item.label }),
          el('b', { text: String(item.missing.length) }),
        )),
      ));
      if (templateMatch.nfr && templateMatch.nfr.length) {
        wrap.appendChild(el('div', { class: 'nfr-list' },
          ...templateMatch.nfr.map((item) => el('div', { class: `nfr-row ${item.present && item.verified ? 'is-ok' : 'is-warn'}` },
            statusBadge(item.present ? (item.verified ? '✓' : '!') : '!', item.present && item.verified ? 'ok' : 'warn'),
            el('span', { text: item.label }),
            el('span', { class: 'nfr-detail', text: item.present ? (item.verified ? '已声明/可验证' : '缺少 verification') : '未覆盖' }),
          )),
        ));
      }
      if (templateMatch.questions.length) {
        const q = el('details', { class: 'quality-gaps' },
          el('summary', { text: `模板建议问题 (${templateMatch.questions.length})` }),
          ...templateMatch.questions.map((item) => el('div', { class: 'pipeline-check is-warn' }, el('div', { class: 'pipeline-check-msg', text: item }))),
        );
        wrap.appendChild(q);
      }
    }
    if (acceptanceCoverage) {
      const ac = acceptanceCoverage.summary;
      wrap.appendChild(el('div', { class: 'iter-section-title', text: '验收 → UseCase' }));
      wrap.appendChild(el('div', { class: 'coverage-summary' },
        stat(`${ac.mapped}/${ac.acceptanceTotal}`, '已映射', { tone: ac.coverageRate >= 80 ? 'ok' : 'warn' }),
        stat(ac.weak, '弱映射'),
        stat(ac.missing, '缺失'),
      ));
      if (acceptanceCoverage.gaps && acceptanceCoverage.gaps.length) {
        const gaps = el('details', { class: 'quality-gaps' },
          el('summary', { text: `验收映射缺口 (${acceptanceCoverage.gaps.length})` }),
        );
        for (const gap of acceptanceCoverage.gaps.slice(0, 20)) {
          gaps.appendChild(el('div', { class: `pipeline-check ${gap.level === 'fail' ? 'is-bad' : 'is-warn'}` },
            el('div', { class: 'pipeline-check-msg', text: gap.message }),
          ));
        }
        wrap.appendChild(gaps);
      }
      if (!acceptanceCoverage.usecases) {
        wrap.appendChild(el('div', { class: 'pane-sub', text: '还没有 usecases.json；生成用例后再评估映射。' }));
      }
    }
    if (coverage) {
      wrap.appendChild(el('div', { class: 'iter-section-title', text: '澄清覆盖' }));
      wrap.appendChild(el('div', { class: 'coverage-summary' },
        stat(`${coverage.summary.covered}/${coverage.dimensions.length}`, '维度覆盖', { tone: coverage.summary.coreCovered ? 'ok' : 'warn' }),
        stat(coverage.summary.openDecisions, '未决决策'),
        stat(coverage.score, '核心分'),
      ));
      wrap.appendChild(el('div', { class: 'coverage-grid' },
        ...coverage.dimensions.map((item) => el('div', { class: `coverage-item is-${item.status}` },
          statusBadge(item.status === 'covered' ? '✓' : item.status === 'missing' ? '!' : '~', item.status === 'covered' ? 'ok' : item.status === 'missing' ? 'bad' : 'warn'),
          el('span', { text: item.label }),
          el('b', { text: String(item.count) }),
        )),
      ));
      if (coverage.openDecisions && coverage.openDecisions.length) {
        wrap.appendChild(el('div', { class: 'coverage-decisions' },
          el('div', { class: 'iter-section-title', text: '未决决策' }),
          ...coverage.openDecisions.slice(0, 10).map((item) => el('div', { class: 'coverage-decision' }, `${item.kind} · ${item.statement || item.id}`)),
        ));
      }
      if (coverage.questions && coverage.questions.length) {
        const questions = el('details', { class: 'quality-gaps', open: false },
          el('summary', { text: `建议澄清问题 (${coverage.questions.length})` }),
          ...coverage.questions.map((item) => el('div', { class: 'pipeline-check is-warn' },
            el('div', { class: 'pipeline-check-msg', text: `[${item.dimension}] ${item.question}` }),
          )),
        );
        wrap.appendChild(questions);
      }
    }
    const reqList = el('div', { class: 'quality-req-list' });
    for (const item of quality.requirements || []) {
      const baselineVersion = quality.baseline && !quality.baseline.stale ? quality.baseline.version : null;
      reqList.appendChild(el('div', { class: 'quality-req' },
        el('div', { class: 'quality-req-head' },
          el('span', { class: 'trace-req', text: item.id }),
          el('span', { class: 'trace-title', text: item.title || item.statement || '' }),
          statusBadge(item.sourceStatus === 'ok' ? '来源可追溯' : '来源缺失', item.sourceStatus === 'ok' ? 'ok' : 'warn'),
        ),
        el('div', { class: 'quality-req-meta' },
          el('span', { text: `验收 ${item.acceptance.length} · 可执行 ${item.acceptance.filter((a) => a.executable).length}` }),
          item.source ? el('span', { text: `source ${item.source.kind}` }) : null,
          item.confirmed ? statusBadge('本条已确认', 'ok') : null,
          baselineVersion && !item.confirmed ? el('button', { class: 'btn ghost small', type: 'button', on: { click: async () => {
            try {
              await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/confirmations`, {
                type: 'requirement', targetVersion: baselineVersion, reqId: item.id, note: '逐条确认',
              });
              this.toast(`${item.id} 已确认`, 'success');
              this.renderTab('quality');
            } catch (err) {
              this.toast((err && err.message) || '确认失败', 'danger');
            }
          } } }, '逐条确认') : null,
        ),
      ));
    }
    wrap.appendChild(el('div', { class: 'iter-section-title', text: '逐条需求' }));
    wrap.appendChild(reqList);
    return wrap;
  }

  async loadIteration() {
    if (!this.projectId) return el('div', { class: 'pane-empty', text: '先选择或新建一个项目。' });
    const base = `/api/projects/${encodeURIComponent(this.projectId)}`;
    const [statusData, baselineData, confirmationData] = await Promise.all([
      api.getJson(base),
      api.getJson(`${base}/baselines`),
      api.getJson(`${base}/confirmations`),
    ]);
    const project = statusData && statusData.project ? statusData.project : {};
    const iterations = statusData && statusData.iterations ? statusData.iterations : null;
    const currentIteration = iterations && Array.isArray(iterations.items)
      ? iterations.items.find((item) => item.iteration === iterations.current) || null
      : null;
    const baselines = baselineData && baselineData.baselines ? baselineData.baselines.items : [];
    const confirmations = confirmationData && confirmationData.confirmations ? confirmationData.confirmations.items : [];
    const wrap = el('div', { class: 'pane-inner iteration-pane' });
    wrap.appendChild(this.paneHead('迭代与基线', `Iteration ${project.iteration || 1} · ${project.stage || 'P1.1'} ${project.stageName || ''}`, () => this.renderTab('iteration')));
    wrap.appendChild(el('div', { class: 'pipeline-summary ui-stats' },
      stat(project.iteration || 1, '迭代'),
      stat(baselines.length, '基线'),
      stat(confirmations.length, '确认'),
    ));
    if (project.iterationFeedback) {
      wrap.appendChild(el('div', { class: 'iter-feedback-banner' },
        el('b', { text: '本轮输入反馈' }),
        el('span', { text: project.iterationFeedback }),
        project.feedbackAppliedIteration === project.iteration ? statusBadge('已注入下一轮', 'ok') : null,
      ));
    }
    const actions = el('div', { class: 'iter-actions' });
    const saveBtn = el('button', { class: 'btn small primary', type: 'button' }, '保存当前需求基线');
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        const result = await api.postJson(`${base}/baselines`, { note: '工作台保存' });
        this.toast(`已保存 ${result.baseline.version}`, 'success');
        this.renderTab('iteration');
      } catch (err) {
        this.toast((err && err.message) || '保存基线失败', 'danger');
      } finally {
        saveBtn.disabled = false;
      }
    });
    actions.appendChild(saveBtn);
    wrap.appendChild(actions);
    wrap.appendChild(el('div', { class: 'iter-section-title', text: '需求基线' }));
    if (!baselines.length) {
      wrap.appendChild(emptyState('还没有需求基线', '先保存当前 Requirement IR，再确认基线。', null, { compact: true }));
    } else {
      const list = el('div', { class: 'iter-list' });
      for (const baseline of baselines) {
        const confirmed = Boolean(baseline.confirmedAt);
        const row = el('div', { class: 'iter-row' },
          el('div', { class: 'iter-row-main' },
            el('div', { class: 'iter-row-title' }, `${baseline.version}`, el('span', { class: 'iter-row-meta', text: ` · Iteration ${baseline.iteration}` })),
            el('div', { class: 'iter-row-sub', text: `${shortHash(baseline.hash, 12)} · ${baseline.createdAt ? new Date(baseline.createdAt).toLocaleString() : ''}${baseline.delta ? ` · +${baseline.delta.requirements.added.length} ~${baseline.delta.requirements.changed.length} -${baseline.delta.requirements.removed.length}` : ''}` }),
          ),
          el('div', { class: 'iter-row-actions' },
            baseline.previous ? el('button', { class: 'btn ghost small', type: 'button', on: { click: () => void this.showBaselineDiff(baseline.previous, baseline.version) } }, 'diff') : null,
            confirmed
              ? statusBadge('已确认', 'ok')
              : el('button', { class: 'btn small', type: 'button', on: { click: async () => {
                try {
                  await api.postJson(`${base}/confirmations`, { type: 'baseline', targetVersion: baseline.version, note: '工作台确认' });
                  this.toast(`${baseline.version} 已确认`, 'success');
                  this.renderTab('iteration');
                } catch (err) {
                  this.toast((err && err.message) || '确认失败', 'danger');
                }
              } } }, '确认基线'),
          ),
        );
        list.appendChild(row);
      }
      wrap.appendChild(list);
    }
    if (project.previewRevision) {
      wrap.appendChild(el('div', { class: 'iter-actions' },
        el('span', { class: 'pane-sub', text: `当前原型 ${project.previewRevision}` }),
        el('button', { class: 'btn small', type: 'button', on: { click: async () => {
          try {
            await api.postJson(`${base}/confirmations`, { type: 'prototype', targetVersion: project.previewRevision, note: '工作台确认' });
            this.toast('原型已确认', 'success');
            this.renderTab('iteration');
          } catch (err) {
            this.toast((err && err.message) || '确认失败', 'danger');
          }
        } } }, '确认当前原型'),
      ));
    }
    const feedback = el('textarea', { class: 'iter-feedback', rows: '3', placeholder: '本轮反馈或下一轮想改什么…' });
    const nextBtn = el('button', { class: 'btn small', type: 'button' }, '开启下一轮');
    nextBtn.addEventListener('click', async () => {
      const text = feedback.value.trim();
      if (text && !window.confirm('开启下一轮后，本轮进入历史；继续？')) return;
      nextBtn.disabled = true;
      try {
        const result = await api.postJson(`${base}/iterations`, { feedback: text });
        this.toast(`已进入 Iteration ${result.project.iteration}`, 'success');
        this.renderTab('iteration');
      } catch (err) {
        this.toast((err && err.message) || '开启下一轮失败', 'danger');
      } finally {
        nextBtn.disabled = false;
      }
    });
    wrap.appendChild(el('div', { class: 'iter-section-title', text: '反馈 → 下一轮' }));
    wrap.appendChild(feedback, el('div', { class: 'iter-actions' }, nextBtn));
    if (confirmations.length) {
      wrap.appendChild(el('div', { class: 'iter-section-title', text: '确认记录' }));
      const records = el('div', { class: 'iter-list' });
      for (const record of confirmations.slice().reverse()) {
        records.appendChild(el('div', { class: 'iter-row' },
          el('div', {},
            el('div', { class: 'iter-row-title', text: `${record.type === 'baseline' ? '需求基线' : '原型'} · ${record.targetVersion}` }),
            el('div', { class: 'iter-row-sub', text: `${record.confirmedBy || '产品经理'} · ${record.confirmedAt ? new Date(record.confirmedAt).toLocaleString() : ''}` }),
          ),
        ));
      }
      wrap.appendChild(records);
    }
    return wrap;
  }

  async showBaselineDiff(fromVersion, toVersion) {
    const url = `/api/projects/${encodeURIComponent(this.projectId)}/baselines/diff?from=${encodeURIComponent(fromVersion)}&to=${encodeURIComponent(toVersion)}`;
    try {
      const data = await api.getJson(url);
      const delta = data.diff && data.diff.delta ? data.diff.delta : {};
      const section = (title, items, render) => el('div', { class: 'diff-section' },
        el('div', { class: 'diff-title', text: `${title} (${items.length})` }),
        items.length ? el('div', { class: 'diff-items' }, ...items.map(render)) : el('div', { class: 'pane-sub', text: '无' }),
      );
      const body = el('div', { class: 'baseline-diff' },
        el('div', { class: 'pane-sub', text: `${fromVersion} → ${toVersion}` }),
        section('新增需求', delta.requirements ? delta.requirements.items.added : [], (item) => el('div', { class: 'diff-item' }, `${item.id}  ${item.title}`)),
        section('修改需求', delta.requirements ? delta.requirements.items.changed : [], (item) => el('div', { class: 'diff-item' }, `${item.id}  ${item.title}（${item.previousAcceptance} → ${item.acceptance} 条验收）`)),
        section('删除需求', delta.requirements ? delta.requirements.items.removed : [], (item) => el('div', { class: 'diff-item' }, `${item.id}  ${item.title}`)),
        el('div', { class: 'diff-counts', text: `roles ${delta.roles || 0} · entities ${delta.entities || 0} · rules ${delta.rules || 0} · transitions ${delta.transitions || 0}` }),
      );
      openModal({ title: '基线差异', body, wide: true });
    } catch (err) {
      this.toast((err && err.message) || '读取基线差异失败', 'danger');
    }
  }

  async loadTrace() {
    if (!this.projectId) return el('div', { class: 'pane-empty', text: '先选择或新建一个项目。' });
    const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/trace`);
    const trace = data && data.trace;
    const wrap = el('div', { class: 'pane-inner trace-pane' });
    wrap.appendChild(this.paneHead('追溯 Map', trace ? `Iteration ${trace.iteration} · ${trace.baseline || '无基线'}` : '', () => this.renderTab('trace')));
    if (!trace) return wrap;
    const summary = trace.summary || {};
    wrap.appendChild(el('div', { class: 'pipeline-summary ui-stats' },
      stat(summary.covered ?? 0, '已覆盖', { tone: 'ok' }),
      stat(summary.gaps ?? 0, '缺口', { tone: summary.gaps ? 'warn' : '' }),
      stat(summary.prototypeCovered ?? 0, '原型覆盖'),
      stat(summary.runtimeCovered ?? 0, '运行时覆盖'),
    ));
    const rows = Array.isArray(trace.requirements) ? trace.requirements : [];
    if (!rows.length) {
      wrap.appendChild(emptyState('还没有需求追溯数据', '先建立 Requirement IR，再编译原型。', null, { compact: true }));
      return wrap;
    }
    const list = el('div', { class: 'trace-list' });
    for (const row of rows) {
      const covered = row.status === 'covered';
      const gaps = Array.isArray(row.gaps) ? row.gaps : [];
      list.appendChild(el('div', { class: `trace-row ${covered ? 'is-covered' : 'is-gap'}` },
        el('div', { class: 'trace-row-head' },
          el('span', { class: 'trace-req', text: row.id }),
          el('span', { class: 'trace-title', text: row.title || '' }),
          statusBadge(covered ? '覆盖' : '缺口', covered ? 'ok' : 'warn'),
        ),
        el('div', { class: 'trace-row-meta' },
          el('span', { text: `原型节点 ${row.prototype && row.prototype.covered ? row.prototype.nodes.length : 0}` }),
          el('span', { text: `页面 ${row.design && row.design.pages ? row.design.pages.length : 0}` }),
          el('span', { text: `规则 ${row.design && row.design.rules ? row.design.rules.length : 0}` }),
          el('span', { text: `字段 ${row.design && row.design.fields ? row.design.fields.length : 0}` }),
          el('span', { text: `用例 ${Array.isArray(row.usecases) ? row.usecases.length : 0}` }),
          el('span', { text: `门禁 ${row.gate || '未跑'}` }),
          el('span', { text: `运行时 ${row.runtimeOk === null ? '未跑' : row.runtimeOk ? '通过' : '失败'}` }),
        ),
        gaps.length ? el('div', { class: 'trace-gaps', text: `缺口：${gaps.join('、')}` }) : null,
      ));
    }
    wrap.appendChild(list);
    return wrap;
  }

  async loadPipeline() {
    if (!this.projectId) return el('div', { class: 'pane-empty', text: '先选择或新建一个项目。' });
    const [pipeline] = await Promise.all([
      this.loadPipelineData().catch(() => null),
      this.fetchStatus(),
    ]);
    return this.renderPipelineNode(pipeline);
  }

  renderPipelineNode(pipeline, notes = []) {
    const wrap = el('div', { class: 'pane-inner pipeline-pane' });
    wrap.appendChild(this.paneHead('验证流水线', '', () => this.renderTab('pipeline')));
    const pipelineStatusStrip = this.statusMiniStrip();
    if (pipelineStatusStrip) wrap.appendChild(pipelineStatusStrip);
    for (const note of notes) if (note) wrap.appendChild(note);
    if (!pipeline) {
      wrap.appendChild(el('div', { class: 'pane-empty', text: '还没有流水线结果。' }));
      return wrap;
    }
    const overall = pipeline.overall || 'pending';
    const overallLabel = {
      verified: '已验证',
      blocked: '阻塞',
      draft: '草稿',
      pending: '未就绪',
    }[overall] || overall;
    const overallClass = overall === 'verified' ? 'is-ok' : overall === 'blocked' ? 'is-bad' : overall === 'draft' ? 'is-warn' : 'is-muted';
    const verifyButton = el('button', {
      class: 'btn small',
      type: 'button',
      title: '用 headless Chrome 打开当前 revision，跑页面/溢出/错误冒烟并写入报告',
      disabled: !(pipeline.release && pipeline.release.revision),
    }, '运行验证');
    verifyButton.addEventListener('click', async () => {
      if (!this.projectId || verifyButton.disabled) return;
      verifyButton.disabled = true;
      verifyButton.textContent = '验证中…';
      try {
        const result = await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/verify`, {});
        const report = result && result.report;
        this.toast(report && report.ok ? '浏览器行为验收通过' : '浏览器行为验收未通过，请查看 checks', report && report.ok ? 'success' : 'danger', 4000);
      } catch (cause) {
        this.toast((cause && cause.message) || '运行验证失败', 'danger');
      } finally {
        verifyButton.disabled = false;
        verifyButton.textContent = '运行验证';
        this.renderTab('pipeline');
      }
    });
    wrap.appendChild(el('div', { class: 'pipeline-overall' },
      el('span', { class: `chip ${overallClass}`, text: overallLabel }),
      pipeline.release && pipeline.release.revision ? el('span', { class: 'chip mono', text: pipeline.release.revision }) : null,
      el('span', { class: 'spacer' }),
      verifyButton,
      el('button', { class: 'btn ghost small', type: 'button', title: '重新计算验证状态', on: { click: () => this.renderTab('pipeline') } }, '刷新'),
    ));
    const summary = pipeline.summary || {};
    wrap.appendChild(el('div', { class: 'pipeline-summary ui-stats' },
      stat(summary.pass ?? 0, '通过', { tone: 'ok' }),
      stat(summary.warn ?? 0, '警告', { tone: 'warn' }),
      stat(summary.fail ?? 0, '失败', { tone: 'bad' }),
      stat(summary.pending ?? 0, '待运行'),
    ));
    const filters = [['all', '全部'], ['fail', '失败'], ['warn', '警告'], ['pending', '待运行']];
    wrap.appendChild(segmented(
      filters.map(([id, label]) => ({ id, label })),
      this.pipelineFilter,
      (id) => { this.pipelineFilter = id; this.renderTab('pipeline'); },
      { className: 'pipeline-filters' },
    ));
    if (overall === 'blocked') {
      wrap.appendChild(el('div', { class: 'pipeline-banner is-bad' },
        el('b', { text: '该版本不能标为 verified。' }),
        el('span', { text: ' 失败模块不会进入下游；修正后重新计算。' }),
      ));
    } else if (overall === 'draft') {
      wrap.appendChild(el('div', { class: 'pipeline-banner is-warn' },
        el('b', { text: '当前是草稿版本。' }),
        el('span', { text: ' 可以预览，但不具备“已验证”状态。' }),
      ));
    } else if (overall === 'verified') {
      wrap.appendChild(el('div', { class: 'pipeline-banner is-ok' },
        el('b', { text: '所有必过模块通过。' }),
        el('span', { text: ' verified 仅表示通过本流水线检查，不代表业务正确性。' }),
      ));
    }
    if (pipeline.release && Array.isArray(pipeline.release.reasons) && pipeline.release.reasons.length) {
      const release = el('div', { class: 'pipeline-release' },
        el('div', { class: 'pipeline-release-title', text: '发布门' }),
        ...pipeline.release.reasons.slice(0, 5).map((reason) => el('div', { class: 'pipeline-reason', text: `· ${reason}` })),
      );
      wrap.appendChild(release);
    }
    const stages = Array.isArray(pipeline.stages) ? pipeline.stages : [];
    const visibleStages = stages.filter((stage) => {
      if (this.pipelineFilter === 'all') return true;
      if (this.pipelineFilter === 'fail') return stage.status === 'fail' || (Array.isArray(stage.checks) && stage.checks.some((check) => check.level === 'fail'));
      if (this.pipelineFilter === 'warn') return stage.status === 'warn' || (Array.isArray(stage.checks) && stage.checks.some((check) => check.level === 'warn'));
      return stage.status === 'pending' || stage.status === 'stale';
    });
    const list = el('div', { class: 'pipeline-stages' });
    if (!visibleStages.length) list.appendChild(emptyState('没有匹配的 stage', '切换过滤条件，或运行一次验证。', null, { compact: true }));
    for (const stage of visibleStages) {
      const status = stage.status || 'pending';
      const cls = status === 'pass' ? 'is-ok' : status === 'fail' ? 'is-bad' : status === 'pending' ? 'is-muted' : 'is-warn';
      const statusLabel = { pass: '通过', warn: '警告', fail: '失败', pending: '待运行', stale: '过期' }[status] || status;
      const checks = Array.isArray(stage.checks) ? stage.checks : [];
      const visibleChecks = checks.filter((check) => check.level !== 'info');
      const detail = el('details', { class: `pipeline-stage ${status === 'fail' ? 'has-fail' : ''}`, open: status === 'fail' || status === 'stale' });
      detail.appendChild(el('summary', null,
        el('span', { class: `chip ${cls}`, text: statusLabel }),
        el('span', { class: 'pipeline-module', text: stage.module || '' }),
        el('span', { class: 'pipeline-stage-title', text: `${stage.title || stage.key} · ${stage.name || ''}` }),
        el('span', { class: 'pipeline-stage-meta', text: stage.llm === 'none' ? '确定性' : stage.llm === 'assist' ? 'LLM 辅助' : 'LLM' }),
      ));
      if (stage.role) detail.appendChild(el('div', { class: 'pipeline-role', text: stage.role }));
      if (visibleChecks.length) {
        const checksWrap = el('div', { class: 'pipeline-checks' });
        for (const check of visibleChecks.slice(0, 6)) {
          checksWrap.appendChild(el('div', { class: `pipeline-check ${check.level === 'fail' ? 'is-bad' : check.level === 'warn' ? 'is-warn' : ''}` },
            el('div', { class: 'pipeline-check-msg', text: check.message || check.id || '' }),
            check.evidence ? el('div', { class: 'pipeline-check-evidence', text: check.evidence }) : null,
            check.suggestion ? el('div', { class: 'pipeline-check-suggestion', text: `建议：${check.suggestion}` }) : null,
          ));
        }
        detail.appendChild(checksWrap);
      }
      const artifacts = stage.artifacts || {};
      const artifactBits = [];
      if (artifacts.buildHash) artifactBits.push(`build ${shortHash(artifacts.buildHash, 10)}`);
      if (artifacts.gateHash) artifactBits.push(`gate ${shortHash(artifacts.gateHash, 10)}`);
      if (artifacts.requirementsHash) artifactBits.push(`requirements ${shortHash(artifacts.requirementsHash, 10)}`);
      if (artifacts.revision) artifactBits.push(`revision ${artifacts.revision}`);
      if (stage.evidence && stage.evidence.runtime) artifactBits.push('runtime ok');
      if (stage.evidence && stage.evidence.screenshot) artifactBits.push(`screenshot ${stage.evidence.screenshot}`);
      if (stage.evidence && stage.evidence.metrics && Number(stage.evidence.metrics.nodeCount) > 0) {
        artifactBits.push(`nodes ${stage.evidence.metrics.nodeCount}`);
      }
      if (artifactBits.length) detail.appendChild(el('div', { class: 'pipeline-artifacts mono', text: artifactBits.join(' · ') }));
      list.appendChild(detail);
    }
    wrap.appendChild(list);
    wrap.appendChild(el('p', { class: 'pipeline-note', text: '颜色表示该模块的验证状态；失败模块不会进入下游。' }));
    return wrap;
  }

  renderCoverage() {
    const token = ++this.loadToken;
    clear(this.dataPane);
    this.dataPane.appendChild(el('div', { class: 'pane-loading text-center' }, el('span', { class: 'spinner' }), ' 正在读取…'));
    void this.fetchStatus().then(() => {
      if (token !== this.loadToken) return;
      clear(this.dataPane);
      this.dataPane.appendChild(this.renderCoverageNode(this.latestCompile));
    });
  }

  renderCoverageNode(compile) {
    const wrap = el('div', { class: 'pane-inner' });
    wrap.appendChild(this.paneHead('覆盖率', '', () => this.renderTab('coverage')));
    const statusStrip = this.statusMiniStrip();
    if (statusStrip) wrap.appendChild(statusStrip);
    if (!compile) {
      wrap.appendChild(el('div', { class: 'pane-empty', text: '还没有编译结果。' }));
      return wrap;
    }
    const coverage = compile.coverage || {};
    const ok = compile.ok === true;
    wrap.appendChild(el('div', { class: 'pane-head' },
      el('span', { class: `chip is-${ok ? 'ok' : 'bad'}`, text: ok ? '编译通过' : '编译失败' }),
      compile.buildHash ? el('span', { class: 'chip mono', text: shortHash(compile.buildHash, 16) }) : null,
    ));
    const covered = coverage.coveredTotal ?? '—';
    const scope = coverage.scopeTotal ?? '—';
    const missingCount = new Set(Array.isArray(coverage.missing) ? coverage.missing : []).size;
    const grid = el('div', { class: 'cov-grid' },
      el('div', { class: 'cov-card' }, el('div', { class: 'c-num', text: `${covered}/${scope}` }), el('div', { class: 'c-label', text: '已覆盖 / 需求范围' })),
      el('div', { class: `cov-card ${missingCount ? 'is-bad' : 'is-ok'}` }, el('div', { class: 'c-num', text: String(missingCount) }), el('div', { class: 'c-label', text: 'missing 需求' })),
      el('div', { class: 'cov-card' }, el('div', { class: 'c-num', text: countText(coverage.nodes) }), el('div', { class: 'c-label', text: '节点数' })),
      el('div', { class: 'cov-card' }, el('div', { class: 'c-num', text: countText(coverage.nodesWithRefs) }), el('div', { class: 'c-label', text: '带需求引用的节点' })),
    );
    wrap.appendChild(grid);
    wrap.appendChild(el('div', { class: 'kv-row' }, el('span', { class: 'k', text: 'buildHash' }), el('span', { class: 'v', text: compile.buildHash || '—' })));
    if (Array.isArray(coverage.missing) && coverage.missing.length) {
      wrap.appendChild(el('div', { class: 'req-list-title', text: 'missing 列表（界面未引用的需求）' }));
      const chips = el('div', { class: 'chips' });
      for (const missing of coverage.missing) chips.appendChild(el('span', { class: 'chip is-bad', text: String(missing) }));
      wrap.appendChild(chips);
    }
    const diagnostics = Array.isArray(compile.diagnostics) ? compile.diagnostics : [];
    wrap.appendChild(el('div', { class: 'req-list-title', text: `诊断（${diagnostics.length}）` }));
    if (!diagnostics.length) {
      wrap.appendChild(el('div', { class: 'pane-sub', text: '没有诊断。' }));
    } else {
      const list = el('div', { class: 'diag-list' });
      for (const diagnostic of diagnostics) {
        list.appendChild(el('div', { class: `diag-row ${levelClass(diagnostic.level)}` },
          el('span', { class: 'diag-line', text: diagnostic.line ? `L${diagnostic.line}` : '—' }),
          el('span', { class: 'chip', text: diagnostic.code || diagnostic.level || '诊断' }),
          el('span', { class: 'diag-msg', text: diagnostic.msg || diagnostic.message || '' }),
        ));
      }
      wrap.appendChild(list);
    }
    return wrap;
  }

  async loadRevisions() {
    const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/revisions`);
    const revisions = Array.isArray(data.revisions) ? data.revisions : [];
    this.revisions = revisions;
    const wrap = el('div', { class: 'pane-inner' });
    wrap.appendChild(this.paneHead('版本', `${revisions.length} 个不可变版本`, () => this.renderTab('revisions')));
    if (!revisions.length) {
      wrap.appendChild(el('div', { class: 'pane-empty', text: '还没有发布过的版本。' }));
      return wrap;
    }
    const latest = this.latestRevision();
    const list = el('div');
    for (const revision of revisions) {
      const url = this.revisionUrl(revision);
      const isCurrent = this.pinnedRevision
        ? revision.revision === this.pinnedRevision
        : Boolean(latest && revision.revision === latest.revision);
      const row = el('div', { class: `rev-row${isCurrent ? ' is-current' : ''}` },
        el('span', { class: 'rev-id', text: String(revision.revision || '') }),
        el('span', { class: 'rev-meta' },
          el('code', { text: revision.buildHash ? shortHash(revision.buildHash, 18) : '无 buildHash' }),
          isCurrent ? el('span', { class: 'chip is-ok', text: '当前预览' }) : null,
        ),
        el('span', { class: 'rev-time', text: timeText(revision.createdAt) }),
        el('button', { class: 'btn small', type: 'button', disabled: !url }, '预览此版本'),
        url ? el('a', { class: 'btn small ghost', href: url, target: '_blank', rel: 'noopener', text: '打开' }) : null,
      );
      row.querySelector('button').addEventListener('click', () => {
        if (!url) return;
        this.setActiveTab('preview');
        this.setPreview(url, revision, { pinned: true });
      });
      list.appendChild(row);
    }
    wrap.appendChild(list);
    return wrap;
  }

  async loadTrajectory() {
    const projectId = this.projectId;
    const events = [];
    let after = 0;
    for (let page = 0; page < 10; page += 1) {
      const data = await api.getJson(`/api/projects/${encodeURIComponent(projectId)}/trajectory?after=${encodeURIComponent(after)}&limit=500`);
      const batch = Array.isArray(data.events) ? data.events : [];
      events.push(...batch);
      if (batch.length < 500) break;
      const lastSeq = batch[batch.length - 1] && batch[batch.length - 1].seq;
      if (lastSeq === undefined || lastSeq === null) break;
      after = lastSeq;
    }
    const groups = new Map();
    for (const event of events) {
      const runId = event.runId || event.run_id || '';
      if (!groups.has(runId)) groups.set(runId, []);
      groups.get(runId).push(event);
    }
    const wrap = el('div', { class: 'pane-inner' });
    wrap.appendChild(this.paneHead('轨迹', `${events.length} 条事件 · ${groups.size} 次运行`, () => this.renderTab('trajectory')));
    if (!events.length) {
      wrap.appendChild(el('div', { class: 'pane-empty', text: '还没有轨迹事件。' }));
      return wrap;
    }
    wrap.appendChild(this.renderPhaseTimeline(events));
    wrap.appendChild(this.renderTrajectoryStats(summarizeAll([...groups.values()])));
    for (const [runId, runEvents] of groups) {
      wrap.appendChild(this.renderTrajectoryRun(runId, runEvents));
    }
    return wrap;
  }

  renderPhaseTimeline(events) {
    const PHASES = [
      { id: 'clarify', label: '澄清', tools: ['question_asked', 'question_answered', 'ask_user'] },
      { id: 'requirements', label: '需求 IR', tools: ['write_requirements_ir', 'write_requirements', 'freeze_requirements_ir'] },
      { id: 'modules', label: '模块/合同', tools: ['declare_modules', 'declare_change_scope'] },
      { id: 'implement', label: '实现', tools: ['write_file', 'edit_file', 'delete_file', 'publish_preview'] },
      { id: 'checks', label: '硬检查', tools: ['hard-checks', 'run_hard_checks', 'auto_verification'] },
      { id: 'acceptance', label: '验收', tools: ['record_acceptance'] },
      { id: 'delivery', label: '交付', tools: ['deliver-confirm', 'delivery_presented', 'present'] },
    ];
    const phaseOf = (name) => {
      const key = String(name || '');
      if (!key) return null;
      const matched = PHASES.find((phase) => phase.tools.includes(key));
      if (matched) return matched.id;
      if (/^browser_/.test(key)) return 'implement';
      return null;
    };
    const stats = new Map(PHASES.map((phase) => [phase.id, { count: 0, first: null, last: null }]));
    for (const event of events) {
      const payload = event.payload || {};
      let name = '';
      if (event.type === 'tool_call' || event.type === 'tool_result') name = payload.name || '';
      else if (event.type === 'question_asked') name = 'question_asked';
      else if (event.type === 'question_answered') name = 'question_answered';
      else if (event.type === 'delivery_presented') name = 'delivery_presented';
      else if (event.type === 'hard_checks') name = 'hard-checks';
      else if (event.type === 'preview_published') name = 'publish_preview';
      else if (event.type === 'delivery_confirmed') name = 'deliver-confirm';
      const found = phaseOf(name);
      if (!found) continue;
      const phase = stats.get(found);
      phase.count += 1;
      const time = event.time ? Date.parse(event.time) : NaN;
      if (Number.isFinite(time)) {
        if (phase.first === null) phase.first = time;
        phase.last = time;
      }
    }
    const wrap = el('div', { class: 'phase-timeline' });
    wrap.appendChild(el('div', { class: 'phase-timeline-head' },
      el('strong', { text: '阶段时间轴' }),
      el('span', { class: 'hint', text: '按澄清 → 需求 → 模块/合同 → 实现 → 检查 → 验收 → 交付' }),
    ));
    const row = el('div', { class: 'phase-timeline-row' });
    PHASES.forEach((phase, index) => {
      const info = stats.get(phase.id);
      const duration = info.first !== null && info.last !== null && info.last > info.first ? Math.max(1, Math.round((info.last - info.first) / 1000)) : 0;
      const title = info.count ? `${info.count} 个事件 · 约 ${duration}s` : '无事件';
      row.appendChild(el('div', { class: `phase-chip${info.count ? ' has-events' : ''}`, title },
        el('span', { class: 'phase-index', text: String(index + 1) }),
        el('span', { class: 'phase-label', text: phase.label }),
        el('span', { class: 'phase-count', text: String(info.count) }),
      ));
      if (index < PHASES.length - 1) row.appendChild(el('span', { class: 'phase-arrow', text: '→' }));
    });
    wrap.appendChild(row);
    return wrap;
  }

  renderTrajectoryStats(stats) {
    const grid = el('div', { class: 'traj-stats-grid' });
    const add = (label, value, hint) => {
      grid.appendChild(el('div', { class: 'traj-stat', title: hint || '' },
        el('span', { class: 'traj-stat-label', text: label }),
        el('strong', { class: 'traj-stat-value', text: value }),
      ));
    };
    add('运行', String(stats.runs));
    add('模型调用', String(stats.modelCalls));
    add('工具调用', String(stats.tools));
    add('输入 tokens', fmtTokens(stats.usage.prompt));
    add('输出 tokens', fmtTokens(stats.usage.completion));
    add('缓存 tokens', fmtTokens(stats.usage.cached), 'prompt cache 命中的 token（模型返回时统计）');
    add('缓存命中率', stats.cacheHitRate === null ? '—' : fmtPct(stats.cacheHitRate), '命中 /（命中 + 未命中），来自 model_response.usage');
    add('命中 / 未命中', `${fmtTokens(stats.usage.cached)} / ${fmtTokens(stats.usage.miss)}`, 'prompt_cache_hit_tokens / prompt_cache_miss_tokens');
    add('估算费用', stats.modelCalls ? fmtCostUsd(stats.costUsd) : '—', '按 DeepSeek flash 价格中值估算，谷时（北京时间 00:30–08:30）×0.5');
    add('reasoning tokens', fmtTokens(stats.usage.reasoning), 'completion_tokens_details.reasoning_tokens');
    add('谷时调用', stats.modelCalls ? `${stats.offPeakCalls} / ${stats.modelCalls}` : '—', '北京时间 00:30–08:30 内完成的模型调用');
    add('编译', stats.compileTotal ? `${stats.compileOk}/${stats.compileTotal} 通过` : '—');
    add('发布版本', String(stats.revisions));
    add('事件', String(stats.events));
    const card = el('section', { class: 'traj-stats-card' },
      el('div', { class: 'traj-stats-head', text: '统计（全部运行）' }),
      grid,
    );
    // 阶段分布小图：纯内联样式堆叠条 + 图例（无外网/无 SVG 依赖）。
    const phaseEntries = TRAJ_STAGES
      .map(([id, label, color]) => ({ id, label, color, count: (stats.phases && stats.phases.get(id)) || 0 }))
      .filter((phase) => phase.count > 0);
    const totalPhase = phaseEntries.reduce((sum, phase) => sum + phase.count, 0);
    if (totalPhase > 0) {
      const bar = el('div', {
        class: 'traj-phase-bar',
        style: { display: 'flex', height: '10px', marginTop: '10px', borderRadius: '6px', overflow: 'hidden', background: 'rgba(148,163,184,.15)', gap: '1px' },
      });
      for (const phase of phaseEntries) {
        bar.appendChild(el('span', {
          style: { display: 'block', height: '100%', width: `${(phase.count / totalPhase) * 100}%`, background: phase.color },
          title: `${phase.label}：${phase.count} 次工具调用（${(phase.count / totalPhase * 100).toFixed(1)}%）`,
        }));
      }
      const legendRow = el('div', {
        style: { display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: '6px', fontSize: '10px', color: '#94a3b8' },
      });
      for (const phase of phaseEntries) {
        legendRow.appendChild(el('span', { title: TRAJ_STAGE_LABELS.get(phase.id) || phase.id },
          el('i', { style: { display: 'inline-block', width: '7px', height: '7px', borderRadius: '2px', background: phase.color, marginRight: '4px' } }),
          `${phase.label} ${phase.count}`,
        ));
      }
      card.appendChild(el('div', { class: 'traj-stats-sub', style: { marginTop: '10px', fontSize: '10px', color: '#7c8fa8' } },
        `阶段分布（工具调用 ${totalPhase} 次，按 TOOL_PHASE 映射）`));
      card.appendChild(bar);
      card.appendChild(legendRow);
    }
    return card;
  }

  renderTrajectoryRun(runId, runEvents) {
    const stats = summarizeRun(runEvents);
    const statusText = RUN_STATUS[stats.status] || stats.status || '运行';
    const metaParts = [];
    if (stats.model) metaParts.push(stats.model);
    metaParts.push(`模型 ${stats.modelCalls}`);
    metaParts.push(`工具 ${stats.tools}`);
    metaParts.push(`tokens ${fmtTokens(stats.usage.total)}`);
    if (stats.cacheHitRate !== null) metaParts.push(`缓存 ${fmtPct(stats.cacheHitRate)}`);
    if (stats.modelCalls) metaParts.push(`≈${fmtCostUsd(stats.costUsd)}`);
    metaParts.push(`编译 ${stats.compileTotal ? `${stats.compileOk}/${stats.compileTotal}` : '—'}`);
    if (stats.revisions) metaParts.push(`发布 ${stats.revisions}`);
    if (stats.durationMs !== null) metaParts.push(fmtDuration(stats.durationMs));
    const details = el('details', { class: 'traj-run' });
    details.appendChild(el('summary', null,
      el('span', { class: `chip ${statusChipClass(stats.status)}`, text: statusText }),
      el('strong', { class: 'traj-run-name', text: runId ? `运行 ${runId}` : '项目事件' }),
      el('span', { class: 'traj-run-meta', text: metaParts.join(' · ') }),
      el('span', { class: 'traj-run-events', text: `${runEvents.length} 条事件` }),
    ));
    const body = el('div', { class: 'traj-run-body' });
    if (stats.prompt) body.appendChild(el('div', { class: 'traj-run-prompt' }, el('b', { text: '用户输入：' }), stats.prompt));
    if (stats.error) body.appendChild(el('div', { class: 'traj-run-error', text: `错误：${stats.error}` }));
    for (const row of this.trajectoryRows(runId, runEvents)) body.appendChild(row);
    details.appendChild(body);
    return details;
  }

  trajectoryRows(runId, runEvents) {
    const requests = new Map();
    const responses = new Map();
    const toolCalls = new Map();
    const toolResults = new Map();
    for (const event of runEvents) {
      const payload = event.payload || {};
      if (event.type === 'model_request') requests.set(Number(payload.n), event);
      else if (event.type === 'model_response') responses.set(Number(payload.n), event);
      else if (event.type === 'tool_call' || event.type === 'tool_result') {
        const callId = String(payload.callId || payload.call_id || payload.id || '');
        if (event.type === 'tool_call') toolCalls.set(callId, event);
        else toolResults.set(callId, event);
      }
    }
    const consumed = new Set();
    const rows = [];
    for (const event of runEvents) {
      if (consumed.has(event.seq)) continue;
      const payload = event.payload || {};
      if (event.type === 'model_request') {
        const n = Number(payload.n);
        const responseEvent = responses.get(n);
        if (responseEvent && responseEvent.seq !== undefined) consumed.add(responseEvent.seq);
        rows.push(this.modelRow(runId, n, event, responseEvent || null));
      } else if (event.type === 'model_response') {
        rows.push(this.modelRow(runId, Number(payload.n), null, event));
      } else if (event.type === 'tool_call') {
        const callId = String(payload.callId || payload.call_id || payload.id || '');
        const resultEvent = toolResults.get(callId);
        if (resultEvent && resultEvent.seq !== undefined) consumed.add(resultEvent.seq);
        rows.push(this.toolRow(callId, event, resultEvent || null));
      } else if (event.type === 'tool_result') {
        rows.push(this.toolRow('', null, event));
      } else {
        rows.push(this.genericTrajectoryRow(event));
      }
    }
    return rows;
  }

  trajectoryRow({ seq, label, main, actions, body = [], tone = '' }) {
    const details = el('details', { class: `traj-row ${tone}` });
    const summary = el('summary', null,
      el('span', { class: 't-seq', text: seq === undefined || seq === null ? '—' : `#${seq}` }),
      el('span', { class: 't-lbl', text: label }),
      el('span', { class: 't-main', text: main || '', title: main || '' }),
      actions && actions.length ? el('span', { class: 't-actions' }, ...actions) : null,
    );
    summary.addEventListener('click', (clickEvent) => {
      if (clickEvent.target instanceof Element && clickEvent.target.closest('button')) {
        clickEvent.preventDefault();
      }
    });
    details.appendChild(summary);
    if (body.length) details.appendChild(el('div', { class: 'traj-row-body' }, ...body));
    return details;
  }

  trajectorySnapshotButton(kind, n, label) {
    const button = el('button', { class: 'btn ghost small', type: 'button' }, label);
    button.addEventListener('click', (clickEvent) => {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
      this.openSnapshot(kind, n, `${label} #${n}`);
    });
    return button;
  }

  modelRow(runId, n, requestEvent, responseEvent) {
    const requestTime = requestEvent ? eventTime(requestEvent) : null;
    const responseTime = responseEvent ? eventTime(responseEvent) : null;
    const duration = requestTime !== null && responseTime !== null ? Math.max(0, responseTime - requestTime) : null;
    const totals = usageNumbers(responseEvent?.payload?.usage);
    const finishReason = responseEvent?.payload?.finishReason || responseEvent?.payload?.finish_reason || '';
    const toolCalls = Array.isArray(responseEvent?.payload?.toolCalls) ? responseEvent.payload.toolCalls : [];
    const pieces = [`模型调用 #${n === undefined || Number.isNaN(n) ? '—' : n}`];
    if (totals.total) {
      const cacheText = totals.cached ? ` / 缓存 ${fmtTokens(totals.cached)}` : '';
      pieces.push(`tokens ${fmtTokens(totals.total)}（入 ${fmtTokens(totals.prompt)} / 出 ${fmtTokens(totals.completion)}${cacheText}）`);
    }
    if (finishReason) pieces.push(`结束 ${finishReason}`);
    if (toolCalls.length) pieces.push(`工具 ${toolCalls.map((call) => call.name || call.function?.name || 'tool').join('、')}`);
    if (duration !== null) pieces.push(fmtDuration(duration));
    const actions = [];
    if (requestEvent) actions.push(this.trajectorySnapshotButton('requests', n, '请求'));
    if (responseEvent) actions.push(this.trajectorySnapshotButton('responses', n, '响应'));
    const body = [];
    if (requestEvent) body.push(el('pre', { text: prettyJson(requestEvent.payload) }));
    if (responseEvent) body.push(el('pre', { text: prettyJson(responseEvent.payload) }));
    return this.trajectoryRow({
      seq: (requestEvent || responseEvent || {}).seq,
      label: '模型',
      main: pieces.join(' · '),
      actions,
      body,
    });
  }

  toolRow(callId, callEvent, resultEvent) {
    const payload = (callEvent || resultEvent || {}).payload || {};
    const name = payload.name || resultEvent?.payload?.name || 'tool';
    const ok = resultEvent ? resultEvent.payload?.ok !== false : null;
    const args = callEvent?.payload?.args ?? callEvent?.payload?.arguments ?? null;
    const result = resultEvent?.payload?.result ?? null;
    const summary = resultEvent?.payload?.summary || '';
    const callTime = callEvent ? eventTime(callEvent) : null;
    const resultTime = resultEvent ? eventTime(resultEvent) : null;
    const duration = callTime !== null && resultTime !== null ? Math.max(0, resultTime - callTime) : null;
    const pieces = [name];
    if (ok === null) pieces.push('调用中');
    else pieces.push(ok ? '成功' : '失败');
    if (duration !== null) pieces.push(fmtDuration(duration));
    if (args !== null) pieces.push(oneLine(typeof args === 'string' ? args : prettyJson(args), 80));
    else if (summary) pieces.push(oneLine(summary, 80));
    const body = [];
    if (args !== null) body.push(el('pre', { text: prettyJson(args) }));
    if (result !== null || summary) body.push(el('pre', { text: result !== null ? prettyJson(result) : String(summary) }));
    return this.trajectoryRow({
      seq: (callEvent || resultEvent || {}).seq,
      label: '工具',
      main: pieces.join(' · '),
      tone: ok === false ? 'is-bad' : '',
      body,
    });
  }

  genericTrajectoryRow(event) {
    return this.trajectoryRow({
      seq: event.seq,
      label: event.type || 'event',
      main: eventSummary(event),
      body: [el('pre', { text: prettyJson(event.payload || {}) })],
    });
  }

  async loadSource() {
    const data = await api.getJson(`/api/projects/${encodeURIComponent(this.projectId)}/source`);
    const wrap = el('div', { class: 'pane-inner' });
    wrap.appendChild(this.paneHead('源码', data && data.buildHash ? `buildHash ${shortHash(data.buildHash, 16)}` : '', () => this.renderTab('source')));
    const spec = typeof data.spec === 'string' ? data.spec : '';
    const rawData = data.data;
    const dataText = typeof rawData === 'string'
      ? rawData
      : rawData && typeof rawData === 'object' ? prettyJson(rawData) : '';
    const modules = data.modules && typeof data.modules === 'object' ? data.modules : {};
    if (!spec.trim() && !dataText.trim() && !Object.keys(modules).length) {
      wrap.appendChild(el('div', { class: 'pane-empty', text: '还没有写入原型源码（spec.ril / data.json / modules）。' }));
      return wrap;
    }
    const block = (title, content, open = false) => {
      const details = el('details', { class: 'source-block', open });
      const pre = el('pre', { text: content });
      details.append(el('summary', { text: title }), pre);
      return details;
    };
    if (spec.trim()) wrap.appendChild(block('spec.ril', spec, true));
    if (dataText.trim()) wrap.appendChild(block('data.json', dataText, false));
    const moduleNames = Object.keys(modules).sort();
    if (moduleNames.length) {
      const list = el('div', { class: 'req-list-title', text: `modules（${moduleNames.length}）` });
      wrap.appendChild(list);
      for (const name of moduleNames) {
        wrap.appendChild(block(`modules/${name}`, typeof modules[name] === 'string' ? modules[name] : prettyJson(modules[name]), false));
      }
    }
    return wrap;
  }

  openSnapshot(kind, n, title) {
    if (!this.projectId) return;
    const url = `/api/projects/${encodeURIComponent(this.projectId)}/${kind}/${encodeURIComponent(n)}`;
    this.toast('正在读取快照…', 'info', 1200);
    Promise.all([api.getJson(url), api.getText(url)]).then(([json, raw]) => {
      const pretty = el('pre', { text: prettyJson(json) });
      const rawPre = el('pre', { text: raw });
      const prettyBtn = el('button', { class: 'btn small primary', type: 'button' }, '美化 JSON');
      const rawBtn = el('button', { class: 'btn small', type: 'button' }, '原始文本');
      const holder = el('div');
      const show = (which) => {
        clear(holder);
        holder.appendChild(which === 'pretty' ? pretty : rawPre);
        prettyBtn.classList.toggle('primary', which === 'pretty');
        rawBtn.classList.toggle('primary', which === 'raw');
      };
      prettyBtn.addEventListener('click', () => show('pretty'));
      rawBtn.addEventListener('click', () => show('raw'));
      show('pretty');
      openModal({ title: title || `${kind} ${n}`, body: el('div', {}, el('div', { class: 'modal-tabs' }, prettyBtn, rawBtn), holder), wide: true });
    }).catch((cause) => {
      this.toast((cause && cause.message) || '读取快照失败', 'danger');
    });
  }

  handleEvent(event) {
    if (!event) return;
    const type = event.type || event.eventType;
    if (type === 'compile_result') {
      this.setLatestCompile(event.payload || null);
      this.invalidateStatus();
      return;
    }
    if (type === 'preview_published') {
      const payload = event.payload || {};
      if (payload.url && !this.pinnedUrl) {
        this.setPreview(payload.url, { revision: payload.revision, buildHash: payload.buildHash });
      }
      this.invalidateStatus({ refresh: false });
      if (['revisions', 'verification', 'pipeline'].includes(this.activeTab)) this.renderTab(this.activeTab);
      else void this.fetchStatus({ force: true });
      return;
    }
    if (type === 'auto_verification' || type === 'auto_verification_round' || type === 'auto_repair_exhausted') {
      this.invalidateStatus();
      return;
    }
    if (type === 'run_finished') {
      this.invalidateStatus({ refresh: false });
      if (this.activeTab === 'verification' || this.activeTab === 'pipeline') {
        this.renderTab(this.activeTab);
      } else if (['requirements', 'coverage', 'quality', 'revisions', 'source', 'trajectory'].includes(this.activeTab)) {
        this.refreshActive();
      } else {
        void this.fetchStatus({ force: true });
      }
    }
  }

  revisionCount() {
    return this.revisions.length;
  }

  durationSince(iso) {
    if (!iso) return '';
    return fmtDuration(Date.now() - new Date(iso).getTime());
  }
}

export function runStatusLabel(status) {
  return RUN_STATUS[status] || status || '';
}
