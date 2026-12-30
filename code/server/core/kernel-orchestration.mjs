import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readJsonFile, writeJsonAtomic } from '../store.mjs';
import { safeDeliveryReason, sanitizeDeliveryEvidence } from './kernel-delivery-evidence.mjs';

const directory = projectDir => resolve(projectDir, 'kernel', 'orchestration');
const now = () => new Date().toISOString();
const active = new Map();
const running = status => status === 'running' || status === 'pending';
const finalStatuses = new Set(['completed', 'failed', 'blocked', 'waiting', 'reused', 'superseded']);
const executors = new Set(['model', 'kernel', 'tool']);
const routes = new Set(['direct', 'delegate', 'graph', 'clarify']);
const lanes = new Set(['lane-0-qa', 'lane-1-presentation', 'lane-2-clarify', 'lane-3-local-rule', 'lane-4-structural']);
const agents = new Set(['coordinator', 'product-analyst', 'contract-author', 'expectation-verifier',
  'preservation-guard', 'ui-builder', 'visual-critic', 'delivery-orchestrator', 'coding-harness']);
const ledgerKinds = new Set(['route', 'analysis', 'clarify', 'plan', 'draft', 'verify', 'counterexample', 'peer-fix',
  'preserve', 'ui', 'escalation', 'answer', 'workflow-wave']);
const ledgerStatuses = new Set(['pending', 'running', 'completed', 'failed', 'blocked', 'waiting', 'reused', 'superseded', 'escalated', 'clarifying', 'healed']);
const workflowShapes = new Set(['direct', 'single-hop', 'clarify-gate', 'plan-gate', 'dynamic-dag']);
const strategies = new Set(['grill-me', 'plan', 'boost']);
const edgeTypes = new Set(['artifact', 'gate', 'ambiguity', 'replan', 'dependency']);
const safeArtifactPath = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/u;
const methods = new Set(['explore', 'contract', 'migration']);
const stages = new Set([
  'received', 'intake', 'feedback', 'draft', 'productDraft', 'productReview', 'advice', 'clarify', 'question', 'triage',
  'contract', 'semanticMap', 'expectation', 'ui', 'verify', 'render', 'inspectView', 'resumeView',
  'preview', 'install', 'preserve', 'assemble', 'package', 'checkPackage', 'deliver', 'coordinate',
  'reviseView', 'reviseChecks', 'reviseRules', 'module-b-plan', 'module-c-task', 'acceptance-gate',
]);
const authoringStages = new Set(['intake', 'productDraft', 'contract']);
const artifacts = new Set([
  'contract.json', 'ui/index.html', 'tests/expectations.json', 'replay.json', 'ui-check.json', 'preservation.json',
  'comparison.json', 'ui-before-alignment/ui/index.html', 'release-manifest.json', 'version.json', 'checks/migration-preview.json',
  'compiled-workflow.json', 'quality-contracts.json', 'checks/native-acceptance.json',
]);
const codes = new Set([
  'MODEL_ERROR', 'MODEL_NOT_CONFIGURED', 'CONCURRENT_CALL', 'CALL_LIMIT', 'TOKEN_LIMIT', 'USAGE_UNKNOWN',
  'PRIVATE_OUTPUT', 'OUTPUT_WRITE_FAILED', 'OUTPUT_TRUNCATED', 'MODEL_RESPONSE_EMPTY', 'CONTRACT_INVALID',
  'EXPECTATION_MISMATCH', 'EXPECTATION_INVALID', 'UI_INVALID', 'UI_RECORD_PROJECTION', 'UI_RECORD_BINDING',
  'BUSINESS_REGRESSION', 'VIEW_INTERRUPTED', 'UNVERIFIED_CHANGE', 'NO_BUSINESS_CHANGE', 'QUESTION_UNANSWERED',
  'STALE_BASE', 'STALE_VIEW', 'STALE_REFERENCE', 'GAPS', 'RUN_INTERRUPTED', 'RUN_FAILED', 'NODE_REFERENCE_UNKNOWN',
  'PLAN_TASKS', 'PLAN_TASK', 'PLAN_FIELD', 'PLAN_CAPABILITY', 'PLAN_CAPABILITY_SCOPE', 'PLAN_CAPABILITY_UNAVAILABLE',
  'PLAN_DUPLICATE', 'PLAN_CYCLE', 'PLAN_STALE_INPUT', 'PLAN_UNKNOWN_DEPENDENCY', 'PLAN_WRITE_CONFLICT',
  'PLAN_RECORDER', 'PLAN_ACTUAL_ID', 'PLAN_DEPENDENCY_FAILED', 'PLAN_TASK_FAILED', 'PLAN_INPUT', 'PLAN_OUTPUT', 'PLAN_BUSY',
  'PLAN_SUPERSEDED', 'VERIFY_FAILED', 'CONTRACT_REALIGNED', 'CONTRACT_GAPS', 'RULE_EDIT_INVALID', 'TURN_INVALID',
  'TURN_PLAN_INVALID', 'PRODUCT_DRAFT_INVALID', 'PRODUCT_REVIEW_INVALID', 'UI_EDIT_BASE_REQUIRED',
  'DELIVERY_INPUT', 'DELIVERY_DESTINATION', 'DELIVERY_PACKAGE_MISMATCH', 'DELIVERY_INSTALLATION_INPUT',
  'DELIVERY_INSTALLATION_OCCUPIED', 'DELIVERY_SOURCE_RELEASE', 'DELIVERY_SOURCE_DATABASE',
  'DELIVERY_REHEARSAL_FAILED', 'DELIVERY_REHEARSAL_EVIDENCE', 'ACCEPTANCE_FAILED', 'QUALITY_CONTRACT_FAILED',
  'DELIVERY_NATIVE_ACCEPTANCE_FAILED', 'DELIVERY_NATIVE_ACCEPTANCE_EVIDENCE', 'DELIVERY_NATIVE_EXPECTATIONS_MISSING',
  'DELIVERY_NATIVE_EXPECTATION_DUPLICATED', 'DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED', 'DELIVERY_NATIVE_EXPECTATIONS_UNRESOLVED', 'DELIVERY_NATIVE_EXTERN_UNAVAILABLE',
  'DELIVERY_NATIVE_EXECUTOR_UNAVAILABLE', 'TASK_ARTIFACT_MISSING',
  'TASK_EXECUTOR_UNAVAILABLE', 'TASK_VERIFIER_UNAVAILABLE', 'TASK_DEPENDENCY_FAILED', 'TASK_GATE_FAILED',
  'HARNESS_NOT_AVAILABLE',
  'TASK_DEPENDENCY_EVIDENCE_CHANGED', 'TASK_ARTIFACT_EMPTY', 'TASK_ARTIFACT_UNCHANGED', 'TASK_EVIDENCE_CHANGED',
  'TASK_ARTIFACT_STALE', 'TASK_ACCEPTANCE_STALE', 'TASK_ACCEPTANCE_MISSING', 'TASK_ACCEPTANCE_FAILED',
  'TASK_VERIFIER_FAILED', 'TASK_EVIDENCE_SNAPSHOT_FAILED', 'TASK_EXECUTION_FAILED', 'TASK_ARTIFACT_CHANGED',
  'TASK_ARTIFACT_OUTSIDE_BOUNDARY', 'TASK_NOT_DISPATCHABLE', 'ACCEPTANCE_CHECKER_UNTRUSTED', 'HANDOFF_FAILED',
]);
const reasons = new Set([
  'DIRECT_RESULT', 'LOCAL_CHANGE', 'INDEPENDENT_CHECK', 'OPEN_DECISION', 'DELIVERY_CONFIRMED',
  'CONTRACT_GAPS', 'VERIFY_THEN_VIEW', 'VERIFY_AND_VIEW', 'VIEW_DELEGATED', 'STYLE_REPLAN', 'CONTRACT_REALIGNED', 'VIEW_REPLAN',
  'PARALLEL_CHECK', 'AFTER_CHECK', 'VIEW_REVISED', 'STYLE_FALLBACK',
  'DELIVERY_TARGET_UNKNOWN', 'DELIVERY_CHECK_NEW_INSTALL', 'DELIVERY_MIGRATION_REQUIRED',
]);
const scopes = new Set([
  'answer', 'style', 'view', 'contract', 'rules', 'verification', 'data', 'release', 'clarification', 'gaps', 'bindings',
  '当前工作版', '问题卡', '契约缺项', '样式声明', '业务规则', '试用数据', '页面结构与操作绑定', '原型外观', '业务契约', '原型',
  'entities', 'commands', 'queries', 'invariants', 'scenarios',
]);
const ruleReference = /^(entities|commands|queries|invariants|scenarios)\.([a-zA-Z][a-zA-Z0-9_]{0,63})$/u;
const decisionFields = ['route', 'method', 'reason', 'source', 'targets', 'preserve'];
const safeCode = (code, fallback) => codes.has(code) ? code : fallback;
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;
const sha256 = /^[a-f0-9]{64}$/u;
const revisionNumber = value => Number.isSafeInteger(value) && value >= 1;
const secretPrefix = /^(?:sk|api[-_]?key|secret|bearer)(?:[-_.]|$)/iu;
const pathLike = /[A-Za-z]:[\\/]/u;
const identifier = value => typeof value === 'string' && safeId.test(value) && !secretPrefix.test(value);
const publicModel = value => typeof value === 'string' && value.split('/').every(identifier) && value.length <= 128;

function sanitizeSummary(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, 240);
  if (!trimmed || secretPrefix.test(trimmed) || pathLike.test(trimmed)) return '';
  return trimmed;
}

function sanitizeMismatch(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const cleanVal = value => typeof value === 'string' ? sanitizeSummary(value).slice(0, 80)
    : Number.isSafeInteger(value) || typeof value === 'boolean' ? value : undefined;
  const out = {
    ...(cleanVal(raw.expected) !== undefined && { expected: cleanVal(raw.expected) }),
    ...(cleanVal(raw.actual) !== undefined && { actual: cleanVal(raw.actual) }),
    ...(typeof raw.ruleRef === 'string' && /^[A-Za-z0-9_.-]{1,128}$/u.test(raw.ruleRef) && { ruleRef: raw.ruleRef }),
  };
  return Object.keys(out).length ? out : undefined;
}

function sanitizeArtifactList(values) {
  if (!Array.isArray(values)) return undefined;
  const cleaned = [...new Set(values.filter(item => {
    if (typeof item !== 'string') return false;
    const trimmed = item.trim();
    if (!trimmed || trimmed.includes('..') || secretPrefix.test(trimmed) || pathLike.test(trimmed)) return false;
    return artifacts.has(trimmed) || safeArtifactPath.test(trimmed);
  }).map(item => item.trim()))].slice(0, 16);
  return cleaned.length ? cleaned : undefined;
}

function sanitizeStrategyDecision(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const shape = workflowShapes.has(raw.shape) ? raw.shape : undefined;
  const activeStrategies = Array.isArray(raw.activeStrategies)
    ? [...new Set(raw.activeStrategies.filter(item => typeof item === 'string' && strategies.has(item)))]
    : [];
  const reasons = Array.isArray(raw.reasons)
    ? [...new Set(raw.reasons.map(sanitizeSummary).filter(Boolean))].slice(0, 8)
    : [];
  if (!shape && !activeStrategies.length && !reasons.length) return undefined;
  return {
    ...(shape && { shape }),
    ...(['model', 'heuristic', 'kernel'].includes(raw.source) && { source: raw.source }),
    ...(['direct', 'clarify', 'plan', 'rule', 'structure'].includes(raw.semanticRoute) && { semanticRoute: raw.semanticRoute }),
    ...(workflowShapes.has(raw.previousShape) && { previousShape: raw.previousShape }),
    activeStrategies,
    reasons,
  };
}

function sanitizeLedgerEvent(event, fallbackSeq) {
  if (!event || typeof event !== 'object') return null;
  const seq = Number.isSafeInteger(event.seq) && event.seq >= 1 ? event.seq : fallbackSeq;
  const lane = lanes.has(event.lane) ? event.lane : undefined;
  const agent = agents.has(event.agent) ? event.agent : 'coordinator';
  const rawKind = event.kind === 'peer-repair' ? 'peer-fix' : event.kind;
  const kind = ledgerKinds.has(rawKind) ? rawKind : 'route';
  const status = ledgerStatuses.has(event.status) ? event.status : 'completed';
  const refs = Array.isArray(event.refs)
    ? event.refs.filter(r => (Number.isSafeInteger(r) && r >= 1) || (typeof r === 'string' && /^#?\d+$|^[A-Za-z0-9_.-]{1,128}$/u.test(r))).slice(0, 16)
    : [];
  const startedAt = typeof event.startedAt === 'string' ? event.startedAt : undefined;
  const finishedAt = typeof event.finishedAt === 'string' ? event.finishedAt : undefined;
  const durationMs = Number.isSafeInteger(event.durationMs) && event.durationMs >= 0 ? event.durationMs : undefined;
  const tokens = event.tokens === null || (Number.isSafeInteger(event.tokens) && event.tokens >= 0) ? event.tokens : undefined;
  const summary = sanitizeSummary(event.summary);
  const escalatedFrom = lanes.has(event.escalatedFrom) ? event.escalatedFrom : undefined;
  const mismatch = sanitizeMismatch(event.mismatch);
  const strategyDecision = sanitizeStrategyDecision(event.strategyDecision);
  const edgeType = edgeTypes.has(event.edgeType) ? event.edgeType : undefined;
  const replanInserted = typeof event.replanInserted === 'boolean' ? event.replanInserted : undefined;
  const reusedArtifacts = sanitizeArtifactList(event.reusedArtifacts);
  const nodeId = typeof event.nodeId === 'string' && safeId.test(event.nodeId) && !secretPrefix.test(event.nodeId) ? event.nodeId : undefined;
  const stepOrder = Number.isSafeInteger(event.stepOrder) && event.stepOrder >= 1 ? event.stepOrder : seq;
  return {
    seq, stepOrder, ...(lane && { lane }), agent, kind, status, refs,
    ...(startedAt && { startedAt }), ...(finishedAt && { finishedAt }),
    ...(durationMs !== undefined && { durationMs }), ...(tokens !== undefined && { tokens }),
    ...(summary && { summary }), ...(escalatedFrom && { escalatedFrom }),
    ...(mismatch && { mismatch }),
    ...(strategyDecision && { strategyDecision }),
    ...(edgeType && { edgeType }),
    ...(replanInserted !== undefined && { replanInserted }),
    ...(reusedArtifacts && { reusedArtifacts }),
    ...(nodeId && { nodeId }),
    ...(event.synthesized === true && { synthesized: true }),
  };
}

function inferLaneFromRun(run) {
  if (lanes.has(run.lane)) return run.lane;
  if (run.route === 'clarify') return 'lane-2-clarify';
  if (run.route === 'direct' && run.reason === 'DIRECT_RESULT') return 'lane-0-qa';
  if (run.reason === 'LOCAL_CHANGE' || run.reason === 'VIEW_DELEGATED' || run.reason === 'STYLE_REPLAN') return 'lane-1-presentation';
  if (run.nodes.some(n => n.stage === 'question')) return 'lane-0-qa';
  if (run.nodes.some(n => n.stage === 'clarify')) return 'lane-2-clarify';
  if (run.nodes.some(n => ['contract', 'productDraft', 'intake', 'draft'].includes(n.stage))) return 'lane-4-structural';
  if (run.nodes.some(n => ['ui', 'render', 'reviseView'].includes(n.stage))) return 'lane-1-presentation';
  return undefined;
}

function stageToLedger(stage) {
  if (['productDraft', 'productReview', 'intake', 'advice'].includes(stage)) return { agent: 'product-analyst', kind: 'analysis' };
  if (stage === 'clarify') return { agent: 'product-analyst', kind: 'clarify' };
  if (stage === 'question') return { agent: 'coordinator', kind: 'answer' };
  if (['contract', 'draft', 'feedback', 'semanticMap'].includes(stage)) return { agent: 'contract-author', kind: 'draft' };
  if (stage === 'reviseRules') return { agent: 'contract-author', kind: 'peer-fix' };
  if (['expectation', 'verify', 'reviseChecks'].includes(stage)) return { agent: 'expectation-verifier', kind: 'verify' };
  if (stage === 'preserve') return { agent: 'preservation-guard', kind: 'preserve' };
  if (['ui', 'render', 'reviseView', 'resumeView'].includes(stage)) return { agent: 'ui-builder', kind: 'ui' };
  if (stage === 'inspectView') return { agent: 'visual-critic', kind: 'verify' };
  return { agent: 'coordinator', kind: 'route' };
}

function synthesizeLedger(run) {
  const lane = inferLaneFromRun(run);
  return run.nodes.map((node, index) => {
    const { agent, kind } = stageToLedger(node.stage);
    const seq = index + 1;
    const startMs = node.startedAt ? Date.parse(node.startedAt) : NaN;
    const endMs = node.finishedAt ? Date.parse(node.finishedAt) : NaN;
    const durationMs = Number.isSafeInteger(node.ms) ? node.ms
      : (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs ? endMs - startMs : undefined);
    return {
      seq,
      stepOrder: seq,
      ...(lane && { lane }),
      agent,
      kind,
      status: ledgerStatuses.has(node.status) ? node.status : 'completed',
      refs: [],
      nodeId: node.id,
      ...(node.startedAt && { startedAt: node.startedAt }),
      ...(node.finishedAt && { finishedAt: node.finishedAt }),
      ...(durationMs !== undefined && { durationMs }),
      ...(node.tokens !== undefined && { tokens: node.tokens }),
      ...(node.artifact && { summary: node.artifact }),
      synthesized: true,
    };
  });
}

function stepLabel(agent, kind) {
  if (kind === 'analysis') return '意图与边界分析';
  if (kind === 'clarify') return '澄清闸门（待确认）';
  if (kind === 'plan') return '方案确认闸门';
  if (kind === 'route') return '协调者策略路由';
  if (kind === 'answer') return '直达答复';
  if (kind === 'escalation') return '动态升档改图';
  if (kind === 'draft') return '契约建模';
  if (kind === 'peer-fix') return '定向修复（自愈）';
  if (kind === 'counterexample') return '反例抓捕';
  if (kind === 'preserve') return '历史回归守卫';
  if (kind === 'ui') return '界面构建 / 修订';
  if (kind === 'verify' && agent === 'visual-critic') return '视觉与可达核验';
  if (kind === 'verify') return '独立核验';
  return '执行步骤';
}

function artifactForReusedEntry(entry) {
  if (entry.agent === 'contract-author' || entry.kind === 'draft') return 'contract.json';
  if (entry.agent === 'expectation-verifier') return 'tests/expectations.json';
  if (entry.agent === 'preservation-guard' || entry.kind === 'preserve') return 'preservation.json';
  if (entry.agent === 'ui-builder' || entry.kind === 'ui') return 'ui/index.html';
  if (entry.agent === 'visual-critic') return 'ui-check.json';
  return undefined;
}

function parseRefSeq(ref) {
  if (Number.isSafeInteger(ref) && ref >= 1) return ref;
  if (typeof ref === 'string') {
    const match = /^#?(\d+)$/u.exec(ref.trim());
    if (match) return Number(match[1]);
  }
  return undefined;
}

function inferShapeFromFacts(run, executed, lane) {
  if (executed.some(e => e.kind === 'plan') || run.reason === 'PLAN_GATE') return 'plan-gate';
  const hasBuild = executed.some(e => ['draft', 'peer-fix', 'counterexample', 'preserve'].includes(e.kind));
  const hasUi = executed.some(e => e.kind === 'ui' || e.agent === 'visual-critic');
  const hasVerify = executed.some(e => e.kind === 'verify' && e.agent !== 'visual-critic');
  if (lane === 'lane-2-clarify' || run.route === 'clarify' || (executed.some(e => e.kind === 'clarify') && !hasBuild && !hasUi)) {
    return 'clarify-gate';
  }
  if (lane === 'lane-0-qa' || (run.route === 'direct' && run.reason === 'DIRECT_RESULT') ||
      (executed.length > 0 && executed.every(e => ['answer', 'analysis', 'route'].includes(e.kind)) && !hasBuild && !hasUi && !hasVerify)) {
    return 'direct';
  }
  if (lane === 'lane-1-presentation' || run.reason === 'VIEW_DELEGATED' || run.reason === 'STYLE_REPLAN' ||
      (!hasBuild && !hasVerify && hasUi)) {
    return 'single-hop';
  }
  if (executed.length === 1 && executed[0].kind === 'ui') return 'single-hop';
  if (executed.length === 0 && (run.reason === 'LOCAL_CHANGE' || lane === 'lane-1-presentation')) return 'single-hop';
  return 'dynamic-dag';
}

export function deriveCompiledWorkflow(run) {
  const ledger = Array.isArray(run?.ledger) ? run.ledger : [];
  const lane = run?.lane ?? inferLaneFromRun({ ...run, nodes: Array.isArray(run?.nodes) ? run.nodes : [] })
    ?? (run?.kind === 'delivery' ? 'lane-4-structural' : null);
  const escalatedEntry = ledger.find(entry => entry.escalatedFrom) ?? ledger.find(entry => entry.kind === 'escalation');
  const escalatedFrom = escalatedEntry?.escalatedFrom ?? null;
  const counterexamples = ledger.filter(entry => entry.kind === 'counterexample').length;

  // Separate real executed/waiting steps from legacy "reused phase" placeholders.
  const hasNonReused = ledger.some(entry => entry.status !== 'reused');
  const executed = hasNonReused ? ledger.filter(entry => entry.status !== 'reused') : ledger;
  const reusedEntries = hasNonReused ? ledger.filter(entry => entry.status === 'reused') : [];

  const recordedStrategy = sanitizeStrategyDecision(run?.strategyDecision)
    ?? [...ledger].reverse().map(entry => sanitizeStrategyDecision(entry.strategyDecision)).find(Boolean);

  const shape = recordedStrategy?.shape ?? inferShapeFromFacts(run ?? {}, executed, lane);
  const activeStrategies = recordedStrategy?.activeStrategies
    ? [...recordedStrategy.activeStrategies]
    : (Array.isArray(run?.activeStrategies) ? [...new Set(run.activeStrategies.filter(s => strategies.has(s)))] : []);

  let strategyReasons = recordedStrategy?.reasons?.length
    ? [...recordedStrategy.reasons]
    : (Array.isArray(run?.strategyReasons) ? run.strategyReasons.map(sanitizeSummary).filter(Boolean) : []);
  if (!strategyReasons.length) {
    if (counterexamples > 0) {
      strategyReasons = [`运行中捕获 ${counterexamples} 处反例并触发核验/修复闭环`];
    } else if (escalatedFrom) {
      strategyReasons = [`检测到跨边界改动，从 ${escalatedFrom} 自动升档`];
    } else if (run?.kind === 'delivery') {
      strategyReasons = ['正式交付复用已确认契约，执行打包与独立验收'];
    } else if (shape === 'direct') {
      strategyReasons = ['只读问答，复用既有契约与原型直接答复'];
    } else if (shape === 'single-hop') {
      strategyReasons = ['局部界面修订，复用既有契约与核验结果'];
    } else if (shape === 'clarify-gate') {
      strategyReasons = ['存在待确认的业务选择，暂停等待用户回答'];
    } else if (shape === 'plan-gate') {
      strategyReasons = ['涉及高影响结构变更，先输出方案等待用户确认'];
    }
  }

  const reusedSet = new Set(sanitizeArtifactList(run?.reusedArtifacts) ?? []);
  for (const entry of ledger) {
    for (const item of entry.reusedArtifacts ?? []) reusedSet.add(item);
  }
  for (const entry of reusedEntries) {
    const inferred = artifactForReusedEntry(entry);
    if (inferred) reusedSet.add(inferred);
  }
  if (!reusedSet.size && Number.isSafeInteger(run?.baseRevision) && run.baseRevision >= 1) {
    if (shape === 'direct') {
      reusedSet.add('contract.json');
      reusedSet.add('ui/index.html');
    } else if (shape === 'single-hop') {
      reusedSet.add('contract.json');
      reusedSet.add('tests/expectations.json');
    } else if (run?.kind === 'delivery') {
      reusedSet.add('contract.json');
    }
  }
  const reusedArtifacts = [...reusedSet];

  const validNodes = new Set((Array.isArray(run?.nodes) ? run.nodes : []).map(n => n.id));
  const includedSeqs = new Set();
  const idBySeq = new Map();
  const steps = [];
  const replans = [];

  for (const [index, entry] of executed.entries()) {
    const stepId = `step-${entry.seq}`;
    const replanInserted = entry.replanInserted === true || entry.kind === 'peer-fix' || entry.kind === 'escalation';
    const explicitDeps = [...new Set(
      (entry.refs ?? [])
        .map(parseRefSeq)
        .filter(seq => seq !== undefined && includedSeqs.has(seq))
        .map(seq => idBySeq.get(seq)),
    )];
    const dependsOn = explicitDeps.length
      ? explicitDeps
      : (index > 0 ? [steps[index - 1].id] : []);
    const edgeType = edgeTypes.has(entry.edgeType)
      ? entry.edgeType
      : replanInserted ? 'replan'
        : entry.kind === 'clarify' ? 'ambiguity'
          : entry.kind === 'plan' ? 'gate'
            : ['draft', 'verify', 'preserve', 'ui', 'counterexample'].includes(entry.kind) ? 'artifact'
              : 'dependency';
    const nodeId = entry.nodeId && validNodes.has(entry.nodeId) ? entry.nodeId : undefined;
    const step = {
      id: stepId,
      seq: entry.seq,
      stepOrder: Number.isSafeInteger(entry.stepOrder) && entry.stepOrder >= 1 ? entry.stepOrder : index + 1,
      agent: entry.agent,
      kind: entry.kind,
      status: entry.status,
      label: stepLabel(entry.agent, entry.kind),
      summary: entry.summary || stepLabel(entry.agent, entry.kind),
      durationMs: Number.isSafeInteger(entry.durationMs) && entry.durationMs >= 0 ? entry.durationMs : null,
      tokens: Number.isSafeInteger(entry.tokens) && entry.tokens >= 0 ? entry.tokens : null,
      dependsOn,
      edgeType,
      replanInserted,
      ...(entry.mismatch && { mismatch: entry.mismatch }),
      refs: Array.isArray(entry.refs) ? entry.refs : [],
      ...(nodeId && { nodeId }),
    };
    steps.push(step);
    includedSeqs.add(entry.seq);
    idBySeq.set(entry.seq, stepId);
    if (replanInserted) {
      replans.push({
        seq: step.seq,
        kind: step.kind,
        summary: step.summary,
        insertedNodes: [step.id],
      });
    }
  }

  return {
    compiledWorkflow: {
      shape,
      activeStrategies,
      strategyReasons,
      reusedArtifacts,
      replans,
      steps,
    },
    coordinatorSummary: {
      shape,
      lane,
      escalatedFrom,
      activeStrategies,
      strategyReasons,
      reusedArtifacts,
      replanCount: replans.length,
      counterexamples,
      totalSteps: steps.length,
    },
  };
}

function hydrateRun(run) {
  const rawLedger = Array.isArray(run.ledger) && run.ledger.length ? run.ledger
    : Array.isArray(run.blackboard) && run.blackboard.length ? run.blackboard : null;
  if (rawLedger) {
    run.ledger = rawLedger.map((event, idx) => sanitizeLedgerEvent(event, idx + 1)).filter(Boolean);
  } else if (run.nodes.length) {
    run.ledger = synthesizeLedger(run);
  } else {
    run.ledger = [];
  }
  run.blackboard = run.ledger;
  const derivedLane = inferLaneFromRun(run);
  if (derivedLane) run.lane = derivedLane;
  const { compiledWorkflow, coordinatorSummary } = deriveCompiledWorkflow(run);
  run.compiledWorkflow = compiledWorkflow;
  run.coordinatorSummary = coordinatorSummary;
  delete run.sdlcPhases;
  return run;
}

function verifiedRules(values) {
  return new Set((Array.isArray(values) ? values : []).filter(value =>
    typeof value === 'string' && identifier(ruleReference.exec(value)?.[2])));
}

function publicScopes(values, rules) {
  return [...new Set(values.filter(value => typeof value === 'string').map(value => {
    if (scopes.has(value) || artifacts.has(value) || rules.has(value)) return value;
    return ruleReference.exec(value)?.[1];
  }).filter(Boolean))];
}

function publicDecisionScopes({ targets, preserve }, rules) {
  return {
    ...(Array.isArray(targets) && { targets: publicScopes(targets, rules) }),
    ...(Array.isArray(preserve) && { preserve: publicScopes(preserve, rules) }),
  };
}

function processRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

export function readKernelRuns(projectDir) {
  const dir = directory(projectDir);
  let files;
  try { files = readdirSync(dir, { withFileTypes: true }); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    files = [];
  }
  const runs = new Map();
  for (const file of files) {
    if (!file.isFile() || !/^[0-9a-f-]{36}\.json$/u.test(file.name)) continue;
    const record = readJsonFile(join(dir, file.name));
    if (!record?.run || record.run.id + '.json' !== file.name || typeof record.run.startedAt !== 'string' ||
        !Array.isArray(record.run.nodes) || !Array.isArray(record.run.events)) continue;
    const { run, pid } = record;
    const rules = verifiedRules(record.verifiedRuleRefs);
    Object.assign(run, publicDecisionScopes(run, rules));
    for (const event of run.events) {
      if (event?.type === 'decision') Object.assign(event, publicDecisionScopes(event, rules));
    }
    if (running(run.status) && !active.has(run.id) && !processRunning(pid)) {
      // A process exit supplies no finish time. Keep the recorded events and
      // distinguish an interrupted attempt without inventing a final event.
      run.status = 'failed';
      run.nodes = run.nodes.map(node => running(node.status)
        ? { ...node, status: run.kind === 'delivery' ? 'unknown' : 'failed', code: 'RUN_INTERRUPTED' }
        : node);
      if (Array.isArray(run.ledger)) {
        run.ledger = run.ledger.map(entry => running(entry.status)
          ? { ...entry, status: entry.status === 'pending' ? 'blocked' : 'failed' }
          : entry);
      }
    }
    hydrateRun(run);
    runs.set(run.id, run);
  }
  for (const entry of active.values()) {
    if (entry.dir === dir) {
      const cloned = hydrateRun(structuredClone(entry.run));
      runs.set(cloned.id, cloned);
    }
  }
  return [...runs.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

export function beginKernelRun(projectDir, { requestId, kind, mode, baseRevision, baseHash, previewRequestId, lane, strategyDecision, reusedArtifacts }) {
  const dir = directory(projectDir), id = randomUUID(), startedAt = now();
  const safeStrategy = sanitizeStrategyDecision(strategyDecision);
  const safeReused = sanitizeArtifactList(reusedArtifacts);
  const run = { id, requestId: identifier(requestId) ? requestId : id, kind, startedAt, status: 'running', mode,
    ...(lanes.has(lane) && { lane }),
    ...(safeStrategy && { strategyDecision: safeStrategy }),
    ...(safeReused && { reusedArtifacts: safeReused }),
    ...(revisionNumber(baseRevision) && { baseRevision }),
    ...(typeof baseHash === 'string' && sha256.test(baseHash) && { baseHash }),
    ...(identifier(previewRequestId) && { previewRequestId }),
    nodes: [], ledger: [], events: [{ at: startedAt, type: 'run-start' }] };
  const nodes = new Map();
  const publishedRules = new Set();
  const file = join(dir, id + '.json');
  let warned = false, nextNode = 0, contractNode;
  active.set(id, { dir, run });
  function save() {
    try { writeJsonAtomic(file, { pid: process.pid, run, verifiedRuleRefs: [...publishedRules] }); }
    catch {
      if (!warned) process.emitWarning('Could not persist a Kernel collaboration run.', { code: 'KERNEL_RUN_WRITE' });
      warned = true;
    }
  }
  function record(type, info, at = now()) {
    run.events.push({ at, type, ...info });
    save();
  }
  function decide({ route, reason, method, source, targets, preserve, verifiedRuleRefs } = {}) {
    if (!running(run.status)) return;
    // The pipeline supplies these from its checked contract. A qualification
    // alone does not verify a rule ID from the model's proposed targets.
    const rules = verifiedRules(verifiedRuleRefs);
    const decision = {
      ...(routes.has(route) && { route }),
      ...(methods.has(method) && { method }),
      ...(reasons.has(reason) && { reason }),
      source: kind === 'turn' && source === 'model' ? 'model' : 'kernel',
      ...publicDecisionScopes({ targets, preserve }, rules),
    };
    const message = [decision.route, decision.method, decision.reason].filter(Boolean).join(' / ');
    if (!message) return;
    for (const reference of [...(decision.targets ?? []), ...(decision.preserve ?? [])]) {
      if (rules.has(reference)) publishedRules.add(reference);
    }
    for (const key of decisionFields) {
      if (Object.hasOwn(decision, key)) run[key] = decision[key];
      else delete run[key];
    }
    record('decision', { ...decision, message });
  }
  function start({ id: taskId, stage, label, executor, dependsOn = [], parentId, artifact, model, effort, retry, status } = {}) {
    const id = `${run.id}.${++nextNode}`;
    if (!running(run.status)) return id;
    const at = now(), began = status === undefined || status === 'running';
    // B supplies later dependencies. These two root tasks consume the checked
    // initial contract that A published before dispatching the graph.
    const usesInitial = contractNode && !dependsOn.length && (taskId === 'verify' || taskId === 'render');
    const requested = new Set(usesInitial ? [contractNode] : dependsOn);
    const dependencies = [...requested].filter(dependency => nodes.has(dependency));
    const unknownEdge = dependencies.length !== requested.size || (parentId !== undefined && !nodes.has(parentId));
    const cleanLabel = sanitizeSummary(label);
    const node = { id, stage: stages.has(stage) ? stage : 'coordinate',
      ...(kind === 'delivery' && identifier(taskId) && { taskId }),
      ...(cleanLabel && { label: cleanLabel }),
      executor: executors.has(executor) ? executor : 'kernel',
      dependsOn: dependencies,
      ...(nodes.has(parentId) && { parentId }), status: began ? 'running' : 'pending',
      ...(began && { startedAt: at }),
      ...(began && artifacts.has(artifact) && { artifact }),
      ...(executor === 'model' && publicModel(model) && { model }),
      ...(executor === 'model' && ['off', 'low', 'high', 'max'].includes(effort) && { effort }),
      ...(began && kind === 'turn' && executor === 'model' && Number.isSafeInteger(retry) && retry >= 0 && { retry }) };
    nodes.set(id, node);
    run.nodes.push(node);
    record(began ? 'node-start' : 'node-pending', { nodeId: id,
      ...(unknownEdge && { code:'NODE_REFERENCE_UNKNOWN' }) }, at);
    return id;
  }
  function end(id, { status, code, artifact, tokens, ms, reason } = {}) {
    const node = nodes.get(id);
    if (!running(run.status) || !node || node.status === 'superseded' || !finalStatuses.has(status)) return;
    const at = now(), diagnosis = safeCode(code, status === 'failed' ? 'RUN_FAILED' : undefined);
    if (status === 'superseded') {
      node.status = 'superseded';
      node.supersededAt = at;
      record('node-superseded', { nodeId:id, status, ...(diagnosis && { code:diagnosis }) }, at);
      return;
    }
    if (!running(node.status)) return;
    const deliveryReason = kind === 'delivery' ? safeDeliveryReason(reason) : undefined;
    if (deliveryReason?.dependencies) {
      const observed = new Set(run.nodes.map(item => item.taskId).filter(Boolean));
      deliveryReason.dependencies = deliveryReason.dependencies.filter(item => observed.has(item));
      if (!deliveryReason.dependencies.length) delete deliveryReason.dependencies;
    }
    if (deliveryReason?.taskId && !run.nodes.some(item => item.taskId === deliveryReason.taskId)) delete deliveryReason.taskId;
    Object.assign(node, { status, finishedAt: at,
      ...(diagnosis && { code: diagnosis }),
      ...(deliveryReason && { reason: deliveryReason }),
      ...(artifacts.has(artifact) && { artifact }),
      ...(node.executor === 'model' && (tokens === null || Number.isSafeInteger(tokens) && tokens >= 0) && { tokens }),
      ...(node.executor === 'model' && Number.isSafeInteger(ms) && ms >= 0 && { ms }) });
    record('node-end', { nodeId: id, status, ...(diagnosis && { code: diagnosis }) }, at);
  }
  function acceptContract(callId) {
    const call = nodes.get(callId);
    if (contractNode || !running(run.status) || call?.executor !== 'model' || call.status !== 'completed' ||
        !authoringStages.has(call.stage) || call.parentId) return;
    contractNode = start({ stage:'contract', executor:'kernel', dependsOn:[callId] });
    end(contractNode, { status:'completed', artifact:'contract.json' });
  }
  function finish(status, code, { resultRevision, resultHash } = {}) {
    if (!running(run.status)) return;
    const at = now(), diagnosis = safeCode(code, status === 'failed' ? 'RUN_FAILED' : undefined);
    for (const node of run.nodes) {
      if (!running(node.status)) continue;
      if (kind === 'delivery') {
        // No completion event was observed; do not invent its time or outcome.
        node.status = 'unknown';
        node.code = 'RUN_INTERRUPTED';
        continue;
      }
      node.status = node.status === 'pending' ? 'blocked' : 'failed';
      node.code = diagnosis ?? 'RUN_INTERRUPTED';
      node.finishedAt = at;
      run.events.push({ at, type: 'node-end', nodeId: node.id, status:node.status, code: node.code });
    }
    for (const entry of run.ledger) {
      if (!running(entry.status)) continue;
      entry.status = entry.status === 'pending' ? 'blocked' : 'failed';
      entry.finishedAt = at;
    }
    const outcome = {
      ...(revisionNumber(resultRevision) && { resultRevision }),
      ...(typeof resultHash === 'string' && sha256.test(resultHash) && { resultHash }),
    };
    Object.assign(run, { status, finishedAt: at, ...outcome });
    record('run-end', { status, ...(diagnosis && { code:diagnosis }), ...outcome }, at);
    active.delete(id);
  }
  function setLane(nextLane) {
    if (!running(run.status) || !lanes.has(nextLane)) return;
    run.lane = nextLane;
    save();
  }
  function setStrategy(decision, reused) {
    if (!running(run.status)) return;
    const safeStrategy = sanitizeStrategyDecision(decision);
    const safeReused = sanitizeArtifactList(reused);
    if (safeStrategy) run.strategyDecision = safeStrategy;
    if (safeReused) run.reusedArtifacts = safeReused;
    if (safeStrategy || safeReused) save();
  }
  function ledger(event) {
    if (!running(run.status)) return;
    const maxSeq = run.ledger.reduce((max, item) => Math.max(max, item.seq || 0), 0);
    const nextSeq = maxSeq + 1;
    const hasExplicitSeq = Number.isSafeInteger(event?.seq) && event.seq >= 1;
    const entry = sanitizeLedgerEvent(hasExplicitSeq ? event : { ...event, seq: nextSeq }, nextSeq);
    if (!entry) return;
    if (entry.lane) run.lane = entry.lane;
    if (entry.strategyDecision) run.strategyDecision = entry.strategyDecision;
    const existingIndex = hasExplicitSeq ? run.ledger.findIndex(item => item.seq === entry.seq) : -1;
    if (existingIndex >= 0) {
      const existing = run.ledger[existingIndex];
      if (existing.agent === entry.agent && existing.kind === entry.kind) {
        run.ledger[existingIndex] = entry;
      } else {
        // Never let two distinct agents/kinds clobber each other's seq slot.
        run.ledger.push({ ...entry, seq: nextSeq, stepOrder: nextSeq });
      }
    } else {
      run.ledger.push(entry);
    }
    save();
    return hasExplicitSeq ? entry.seq : nextSeq;
  }
  function setLedger(events) {
    if (!running(run.status) || !Array.isArray(events)) return;
    for (const event of events) ledger(event);
  }
  function deliveryEvent(event) {
    if (kind !== 'delivery' || !running(run.status) || !event ||
        !['task/dispatch', 'task/wait', 'task/end', 'task/blocked', 'acceptance/start', 'acceptance/end',
          'acceptance/invalidated'].includes(event.type)) return;
    const reason = safeDeliveryReason(event.reason);
    if (reason?.dependencies) {
      const observed = new Set(run.nodes.map(item => item.taskId).filter(Boolean));
      reason.dependencies = reason.dependencies.filter(item => observed.has(item));
      if (!reason.dependencies.length) delete reason.dependencies;
    }
    if (reason?.taskId && !run.nodes.some(item => item.taskId === reason.taskId)) delete reason.taskId;
    const code = typeof event.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(event.code) ? event.code : undefined;
    record(event.type, { ...(identifier(event.taskId) && { taskId: event.taskId }),
      ...(reason && { reason }), ...(code && { code }), ...(typeof event.passed === 'boolean' && { passed: event.passed }),
      ...(['completed', 'failed', 'blocked'].includes(event.status) && { status: event.status }) });
  }
  function setDeliveryEvidence(evidence) {
    if (kind !== 'delivery' || !running(run.status)) return;
    const clean = sanitizeDeliveryEvidence(evidence);
    if (clean) { run.deliveryEvidence = clean; save(); }
  }
  save();
  return { api: { start, end, decide, acceptContract, setLane, setStrategy, ledger, setLedger, deliveryEvent, setDeliveryEvidence,
    blackboard: ledger, setBlackboard: setLedger }, finish };
}
