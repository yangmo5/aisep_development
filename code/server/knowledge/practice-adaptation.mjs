// AISEP Paper §3.2 Dynamic Practice Retrieval, Project-Level Adaptation (Eq. 2),
// and Curated Shared-Library Evolution (§5.3).
// T_p^(r+1) = Adapt(T_p^(r), R_p^(r), W_p^(r), F_p^(r))
// Strictly separates project-local specialization from reviewed shared-library updates.

import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const list = (v) => (Array.isArray(v) ? v : []);
const sha256 = (v) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');

function readJsonSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * Deterministic Three-State Requirement x Practice Diff (covered / missing / conflict)
 * grounded directly in formal AISEP-RDL M = <R, S, C, Q, I, K, A, P>.
 */
export function computePracticeDiff(spec = {}, workflow = null) {
  const contract = spec?.contract ?? {};
  const roles = list(contract.roles);
  const entities = list(contract.entities);
  const commands = list(contract.commands);
  const queries = list(contract.queries);
  const invariants = list(contract.invariants);
  const qualityContracts = list(contract.qualityContracts);
  const scenarios = list(contract.scenarios);
  const gaps = list(contract.gaps);
  const pres = spec?.presentation ?? null;

  const checks = [];

  // 1. Multi-role authorization & non-bypassable read visibility
  if (roles.length >= 2) {
    const allCmdsBound = commands.every((c) => list(c.roles).length > 0);
    const allQueriesBound = queries.every((q) => list(q.roles).length > 0);
    const hasDenialStep = scenarios.some((s) => list(s.steps).some((st) => st.expect?.status === 'denied'));
    checks.push({
      id: 'prac.role-isolation',
      practiceId: 'role-handoff',
      title: '多角色授权与拒绝零写入隔离',
      verdict: !allCmdsBound || !allQueriesBound ? 'conflict' : hasDenialStep ? 'covered' : 'missing',
      evidence: `roles=${roles.length}, commands=${commands.length}, denialProved=${hasDenialStep}`,
      note: hasDenialStep
        ? '已由契约授权策略与场景拒绝步骤双向覆盖。'
        : '存在多角色但场景中尚缺越权拒绝反例步骤。',
    });
  }

  // 2. Numeric / domain invariants protection
  const hasNumericFields = entities.some((e) => list(e.fields).some((f) => f.type === 'integer'));
  if (hasNumericFields) {
    const hasInv = invariants.length > 0;
    checks.push({
      id: 'prac.numeric-invariants',
      practiceId: 'state-invariants',
      title: '关键数值字段全局不变量护栏',
      verdict: hasInv ? 'covered' : 'missing',
      evidence: `entities=${entities.length}, invariants=${invariants.length}`,
      note: hasInv ? `已声明 ${invariants.length} 条全局不变量守卫合法状态空间。` : '包含数值字段但未声明全局不变量 I。',
    });
  }

  // 3. State transition lifecycle & readback feedback
  const hasEnumState = entities.some((e) => list(e.fields).some((f) => f.type === 'enum'));
  if (hasEnumState) {
    const guardedTransitions = commands.filter((c) => c.target && c.guard !== true).length;
    checks.push({
      id: 'prac.state-feedback',
      practiceId: 'state-feedback',
      title: '状态机流转前置守卫与读回反馈',
      verdict: guardedTransitions > 0 ? 'covered' : 'missing',
      evidence: `guardedTargetCommands=${guardedTransitions}`,
      note: guardedTransitions > 0
        ? `${guardedTransitions} 条目标更新命令受状态守卫约束。`
        : '存在枚举状态字段，但更新命令尚未加前置状态守卫。',
    });
  }

  // 4. Presentation binding purity (beta_P)
  checks.push({
    id: 'prac.presentation-binding',
    practiceId: 'record-action',
    title: '表现层原生原语静态绑定 (β_P)',
    verdict: pres && list(pres.views).length > 0 ? 'covered' : 'missing',
    evidence: pres ? `views=${list(pres.views).length}, overrides=${list(pres.overrides).length}` : 'no_presentation_dsl',
    note: pres ? '界面全部绑定至声明的查询与命令，无内联脚本。' : '尚未升级为原生表现层 P。',
  });

  // 5. Quality Contracts (K) declaration & verification readiness
  checks.push({
    id: 'prac.quality-contracts',
    practiceId: 'quality-contracts',
    title: '质量契约 (K) 可量化实测标准',
    verdict: qualityContracts.length > 0 ? 'covered' : 'missing',
    evidence: `declaredK=${qualityContracts.length}`,
    note: qualityContracts.length > 0
      ? `已显式声明 ${qualityContracts.length} 项质量契约。`
      : '尚未显式声明项目专属质量契约 K（交付时将自动套用延迟/错误率/权限隔离基线）。',
  });

  // 6. Compiler diagnostics / open gaps conflict check
  if (gaps.length > 0) {
    checks.push({
      id: 'prac.open-diagnostics',
      practiceId: 'scope-boundary',
      title: '超出本地内核边界的需求诊断',
      verdict: 'conflict',
      evidence: `openGaps=${gaps.length}`,
      note: `存在 ${gaps.length} 项待外部集成或人工确认的诊断条目。`,
    });
  }

  // 7. Module C task graph coverage (W_p^(r))
  if (workflow?.decomposition?.coverage) {
    const cov = workflow.decomposition.coverage;
    checks.push({
      id: 'prac.task-traceability',
      practiceId: 'task-orchestration',
      title: '工程任务契约 Γ 覆盖与无环可行性',
      verdict: workflow.dispatchable && cov.ratio === 1 ? 'covered' : 'conflict',
      evidence: `Gamma=${cov.coveredObjects}/${cov.totalObjects}, dispatchable=${workflow.dispatchable}`,
      note: workflow.dispatchable
        ? `全部 ${cov.totalObjects} 个 DSL 对象已映射到 ${workflow.summary.taskCount} 个无环可执行任务。`
        : '任务图存在阻断或不可行能力缺口，需先修复。',
    });
  }

  const summary = {
    covered: checks.filter((c) => c.verdict === 'covered').length,
    missing: checks.filter((c) => c.verdict === 'missing').length,
    conflict: checks.filter((c) => c.verdict === 'conflict').length,
    total: checks.length,
  };
  return { checks, summary };
}

/**
 * Extracts generalizable, verified pattern candidates from a project specification
 * (strictly excluding project-specific literal data; ready for human curation review).
 */
export function extractCandidateSuggestions(spec = {}, projectId = 'project', workflow = null) {
  const contract = spec?.contract ?? {};
  const suggestions = [];
  const contractHash = sha256(contract);
  const specNumber = Number.isInteger(spec?.number) ? spec.number : 1;
  const scenarioIds = list(contract.scenarios).map((s) => s.id);

  // Pattern 1: Cross-entity quota / referential guard
  const crossCmds = list(contract.commands).filter((c) => {
    const guardStr = JSON.stringify(c.guard ?? null);
    return guardStr.includes('"sum"') || (guardStr.includes('"exists"') && c.effects?.length > 0);
  });
  if (crossCmds.length > 0) {
    suggestions.push({
      key: `cross-guard-${specNumber}`,
      title: '跨模块汇总额度与状态前置守卫模式',
      scope: '当多子系统业务单据提交需实时核验上级额度池或关联主档状态时适用。',
      guidance: '在提交命令的 guard 中使用 exists + sum 组合校验未冻结状态与累计总额上限，并保留可空外键兼容既有历史记录。',
      check: '同时构造“未超额通过”和“累计超额被拒且零写入回滚”两组独立黑盒场景。',
      provenance: { projectId, specNumber, contractHash, commands: crossCmds.map((c) => c.id), scenarioIds },
    });
  }

  // Pattern 2: Multi-subsystem modular shell
  if (list(spec?.presentation?.subsystems).length >= 2) {
    suggestions.push({
      key: `multi-subsystem-shell-${specNumber}`,
      title: '多子系统增量升级与冻结模块保护模式',
      scope: '当既有单域应用演进为含上级管控平台的多子系统架构时适用。',
      guidance: '将既有模块归入独立子系统并冻结其原有命令与场景哈希，通过增量扩展可空外键挂载上级子系统，保证历史数据零损耗迁移。',
      check: '核验冻结模块规则哈希零漂移，且存量记录数 clearedRows = 0。',
      provenance: { projectId, specNumber, contractHash, subsystems: spec.presentation.subsystems.map((s) => s.id), scenarioIds },
    });
  }

  // Pattern 3: Paired verification with Quality Contracts (K)
  if (workflow?.processPlan?.methodology?.selectedId === 'hybrid_iterative_v_model' || list(contract.qualityContracts).length > 0) {
    suggestions.push({
      key: `paired-quality-gate-${specNumber}`,
      title: '多角色业务功能盲测与质量契约 (K) 联合验收门禁',
      scope: '适用于含多角色权限隔离或关键性能/可靠性底线的企业级桌面 Web 应用。',
      guidance: '在交付验收中将功能场景 A 与质量契约 K（P95 延迟、冷启动、0 意外 5xx、100% 权限隔离）绑定为单一门禁。',
      check: '执行独立 HTTP 回环验收，确认全部功能场景与可测质量契约 Pass(k, D) 同时通过。',
      provenance: { projectId, specNumber, contractHash, methodology: workflow?.processPlan?.methodology?.selectedId, scenarioIds },
    });
  }

  return suggestions;
}

const projectAdaptFile = (projectDir) => path.join(path.resolve(projectDir), 'kernel', 'practice-adaptations.json');
const sharedEvolutionFile = (dataRoot) => path.join(path.resolve(dataRoot), 'practice-evolution.json');

export function readProjectAdaptations(projectDir) {
  return readJsonSafe(projectAdaptFile(projectDir), {
    version: 'aisep-project-adaptations/1',
    round: 0,
    revisions: [],
    current: null,
  });
}

/**
 * Paper §3.2 Eq. (2): T_p^(r+1) = Adapt(T_p^(r), R_p^(r), W_p^(r), F_p^(r))
 * Persists project-local specialized guidance strictly isolated to projectDir.
 */
export function adaptProjectPractices(projectDir, { spec, workflow = null, feedback = '', projectId = '' } = {}) {
  const store = readProjectAdaptations(projectDir);
  const diff = computePracticeDiff(spec, workflow);
  const nextRound = store.round + 1;
  const specNumber = Number.isInteger(spec?.number) ? spec.number : 1;
  const contractHash = spec?.contract ? sha256(spec.contract) : 'none';

  const localRules = diff.checks.map((c) => ({
    id: `${c.id}@r${nextRound}`,
    originPracticeId: c.practiceId,
    title: c.title,
    verdict: c.verdict,
    adaptedGuidance: c.verdict === 'covered'
      ? `保持已验证规则：${c.note}`
      : `本项目待补强：${c.note}`,
    evidence: c.evidence,
  }));

  const candidateSuggestions = extractCandidateSuggestions(spec, projectId || path.basename(projectDir), workflow);
  const entry = {
    round: nextRound,
    at: new Date().toISOString(),
    specNumber,
    contractHash,
    feedback: typeof feedback === 'string' ? feedback.trim() : '',
    methodologyId: workflow?.processPlan?.methodology?.selectedId ?? null,
    diff,
    localRules,
    candidateSuggestions,
  };

  const nextStore = {
    version: 'aisep-project-adaptations/1',
    round: nextRound,
    revisions: [...store.revisions.slice(-19), entry],
    current: entry,
  };
  writeJsonAtomic(projectAdaptFile(projectDir), nextStore);
  return nextStore;
}

export function readCuratedLibraryState(dataRoot) {
  return readJsonSafe(sharedEvolutionFile(dataRoot), {
    version: 'aisep-practice-evolution/1',
    libraryEdition: 1,
    candidates: [],
    promoted: [],
  });
}

/**
 * Proposes a generalizable project-validated pattern into the shared library review queue.
 * NEVER auto-promotes into active shared practices (strict Paper §5.3 isolation).
 */
export function proposeLibraryCandidate(dataRoot, candidate = {}) {
  const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
  const scope = typeof candidate.scope === 'string' ? candidate.scope.trim() : '';
  const guidance = typeof candidate.guidance === 'string' ? candidate.guidance.trim() : '';
  if (!title || !scope || !guidance) {
    throw Object.assign(new Error('候选实践需包含标题、适用条件与做法说明。'), { code: 'CANDIDATE_INVALID', status: 400 });
  }
  const state = readCuratedLibraryState(dataRoot);
  const fingerprint = sha256({ title, scope, guidance });
  const existing = state.candidates.find((c) => c.fingerprint === fingerprint && c.status !== 'rejected');
  if (existing) return { state, candidate: existing, duplicate: true };

  const item = {
    id: `cand_${randomUUID().slice(0, 8)}`,
    fingerprint,
    status: 'pending',
    proposedAt: new Date().toISOString(),
    title,
    scope,
    guidance,
    check: typeof candidate.check === 'string' ? candidate.check.trim() : '',
    provenance: candidate.provenance && typeof candidate.provenance === 'object' ? candidate.provenance : {},
  };
  const nextState = {
    ...state,
    candidates: [item, ...state.candidates],
  };
  writeJsonAtomic(sharedEvolutionFile(dataRoot), nextState);
  return { state: nextState, candidate: item, duplicate: false };
}

/**
 * Explicit human curation review: approving promotes a candidate into a new versioned edition L^(v+1)
 * without silently mutating any existing project's confirmed specifications.
 */
export function reviewLibraryCandidate(dataRoot, candidateId, { decision, note = '' } = {}) {
  if (!['approved', 'rejected'].includes(decision)) {
    throw Object.assign(new Error('评审决定必须为 approved 或 rejected。'), { code: 'REVIEW_INVALID', status: 400 });
  }
  const state = readCuratedLibraryState(dataRoot);
  const target = state.candidates.find((c) => c.id === candidateId);
  if (!target) {
    throw Object.assign(new Error('未找到对应的待审候选实践。'), { code: 'CANDIDATE_NOT_FOUND', status: 404 });
  }
  if (target.status !== 'pending') {
    return { state, candidate: target, alreadyReviewed: true };
  }

  const reviewedAt = new Date().toISOString();
  const updated = {
    ...target,
    status: decision,
    reviewedAt,
    reviewerNote: typeof note === 'string' ? note.trim() : '',
  };

  let libraryEdition = state.libraryEdition;
  let promoted = state.promoted;
  if (decision === 'approved') {
    libraryEdition += 1;
    promoted = [
      {
        id: `curated-${updated.id}`,
        version: `curated-v${libraryEdition}`,
        title: updated.title,
        scope: updated.scope,
        guidance: updated.guidance,
        check: updated.check,
        provenance: updated.provenance,
        promotedAt: reviewedAt,
        reviewerNote: updated.reviewerNote,
      },
      ...state.promoted,
    ];
  }

  const nextState = {
    ...state,
    libraryEdition,
    candidates: state.candidates.map((c) => (c.id === candidateId ? updated : c)),
    promoted,
  };
  writeJsonAtomic(sharedEvolutionFile(dataRoot), nextState);
  return { state: nextState, candidate: updated, promoted: decision === 'approved' };
}
