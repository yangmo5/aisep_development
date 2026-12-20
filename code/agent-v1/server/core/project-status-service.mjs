// server/core/project-status-service.mjs
// S75 闭环重构：项目验收状态的唯一状态源。
//
// 设计契约：docs/minimal-agent-v1/S75-CLOSED-LOOP-REFACTOR.md §2
// - schema `aisep-project-status/1`；
// - blockers（必须修复或必须用户确认）与 advisories（质量建议，用户知情接受即可）分级；
// - verified = 无 blockers + 无文案警告 + （无 advisories 或用户已接受当前 advisories 集合）。
//
// 本服务只做确定性读写与分类：不调用模型、不写项目证据文件（除 release-acceptance.json 由
// ReleaseService 写入、这里读取校验外）。pipeline / release / agent tools / UI 消费同一结构。

import crypto from 'node:crypto';
import path from 'node:path';

import { readJsonFile } from '../store.mjs';

export const PROJECT_STATUS_SCHEMA = 'aisep-project-status/1';
export const RELEASE_ACCEPTANCE_SCHEMA = 'aisep-release-acceptance/1';
export const RELEASE_ACCEPTANCE_FILE = 'release-acceptance.json';

/** blocker.scope 的合法取值（S75 §2.1）。 */
export const BLOCKER_SCOPES = Object.freeze([
  'gate',
  'runtime',
  'acceptance',
  'nfr',
  'consistency',
  'baseline',
  'copy',
  'compile',
]);

/** advisory.kind 的合法取值（S75 §2.1）。 */
export const ADVISORY_KINDS = Object.freeze([
  'acceptance-depth',
  'matrix',
  'assumption',
  'open-decision',
  'baseline',
  'heuristic',
  'ai-review',
  'runtime-warn',
]);

/** 澄清覆盖的核心维度；缺失/不完整属于 blockers（S75 §2.2）。 */
const CORE_COVERAGE_DIMENSIONS = new Set([
  'scope',
  'roles',
  'entities',
  'states',
  'rules',
  'requirements',
  'acceptance',
]);

const OPEN_ASSUMPTION_STATUSES = new Set(['open', 'pending', 'declared']);

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function firstText(...values) {
  for (const value of values) {
    const current = text(value);
    if (current) return current;
  }
  return '';
}

function extractRefs(...values) {
  const refs = new Set();
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const sources = Array.isArray(value) ? value : [value];
    for (const source of sources) {
      const raw = typeof source === 'string' ? source : source && typeof source === 'object'
        ? `${source.id || ''} ${source.reqId || ''} ${source.acceptanceId || ''} ${source.message || ''} ${source.evidence || ''}`
        : '';
      for (const match of raw.matchAll(/\b(?:REQ|AC|UC|NFR)-\d{1,4}\b/g)) refs.add(match[0]);
    }
  }
  return [...refs].slice(0, 20);
}

function refsForCheck(check) {
  const refs = new Set(extractRefs(check && check.id, check && check.message, check && check.evidence));
  if (check && check.reqId) refs.add(String(check.reqId));
  if (check && check.acceptanceId) refs.add(String(check.acceptanceId));
  return [...refs].slice(0, 20);
}

function countByLevel(checks, level) {
  return asArray(checks).filter((check) => check && check.level === level).length;
}

/** 稳定的 advisories hash：排序后的 id + message 列表（S75 §2.3）。 */
export function computeAdvisoriesHash(advisories = []) {
  const list = asArray(advisories)
    .map((advisory) => ({
      id: String((advisory && advisory.id) || ''),
      message: String((advisory && advisory.message) || ''),
    }))
    .sort((left, right) => left.id.localeCompare(right.id) || left.message.localeCompare(right.message));
  return crypto.createHash('sha256').update(JSON.stringify(list), 'utf8').digest('hex');
}

export function makeBlocker({
  id,
  scope = 'gate',
  message = '',
  evidence = '',
  fixHint = '',
  refs = [],
} = {}) {
  return {
    id: String(id || 'blocker'),
    scope: BLOCKER_SCOPES.includes(scope) ? scope : 'gate',
    message: String(message || '').slice(0, 1000),
    evidence: String(evidence || '').slice(0, 1000),
    fixHint: String(fixHint || '').slice(0, 1000),
    refs: asArray(refs).map((ref) => String(ref)).filter(Boolean).slice(0, 20),
  };
}

export function makeAdvisory({
  id,
  scope = 'gate',
  kind = 'matrix',
  message = '',
  evidence = '',
  fixHint = '',
  refs = [],
} = {}) {
  return {
    id: String(id || 'advisory'),
    scope: BLOCKER_SCOPES.includes(scope) ? scope : 'gate',
    kind: ADVISORY_KINDS.includes(kind) ? kind : 'matrix',
    message: String(message || '').slice(0, 1000),
    evidence: String(evidence || '').slice(0, 1000),
    fixHint: String(fixHint || '').slice(0, 1000),
    refs: asArray(refs).map((ref) => String(ref)).filter(Boolean).slice(0, 20),
  };
}

function gateAdvisoryKind(check) {
  const source = text(check && check.source);
  const id = text(check && check.id);
  if (source === 'ai') return 'ai-review';
  if (source === 'quality' || id.startsWith('quality-')) {
    if (id.includes('acceptance-depth')) return 'acceptance-depth';
    if (id.includes('-assumption')) return 'assumption';
    return 'matrix';
  }
  if (source === 'coverage' || id.startsWith('coverage-')) {
    if (id.includes('coverage-decision')) return 'open-decision';
    return 'matrix';
  }
  if (source === 'acceptance-coverage') return 'acceptance-depth';
  return 'matrix';
}

function consistencyAdvisoryKind(check) {
  const id = text(check && check.id);
  if (id.startsWith('baseline')) return 'baseline';
  if (id.startsWith('runtime') || id.startsWith('nfr')) return 'runtime-warn';
  return 'matrix';
}

/**
 * 纯判定：给定 blockers / advisories / copyWarnings / 已接受 hash，返回 verified 结论。
 * 不读写文件，方便单测与 release-service 复用。
 *
 * 兼容两种调用：
 * - evaluateVerified(status)（完整 ProjectStatus 结构）
 * - evaluateVerified({ blockers, advisories, copyWarnings, advisoriesHash, acceptedAdvisoriesHash })
 */
export function evaluateVerified(input = {}) {
  const status = input && typeof input === 'object' ? input : {};
  const blockers = asArray(status.blockers);
  const advisories = asArray(status.advisories);
  const release = status.release && typeof status.release === 'object' ? status.release : null;
  const stages = status.stages && typeof status.stages === 'object' ? status.stages : null;
  const copyWarnings = asArray(
    status.copyWarnings !== undefined && status.copyWarnings !== null
      ? status.copyWarnings
      : stages && stages.copy
        ? stages.copy.warnings
        : [],
  );
  const advisoriesHash = text(status.advisoriesHash)
    || (release && text(release.advisoriesHash))
    || computeAdvisoriesHash(advisories);
  const acceptedAdvisoriesHash = text(
    status.acceptedAdvisoriesHash !== undefined && status.acceptedAdvisoriesHash !== null
      ? status.acceptedAdvisoriesHash
      : release
        ? release.acceptedAdvisoriesHash
        : null,
  ) || null;
  const advisoriesAccepted = advisories.length === 0
    || (acceptedAdvisoriesHash !== null && acceptedAdvisoriesHash === advisoriesHash);
  const verified = blockers.length === 0 && copyWarnings.length === 0 && advisoriesAccepted;

  const reasons = [];
  for (const blocker of blockers) {
    if (typeof blocker === 'string') reasons.push(blocker);
    else if (blocker && blocker.message) reasons.push(String(blocker.message));
  }
  if (!verified) {
    if (copyWarnings.length) reasons.push(`原型包含 ${copyWarnings.length} 条无关说明/元信息文案，需先精简`);
    if (!advisoriesAccepted) {
      const kinds = new Map();
      for (const advisory of advisories) {
        const kind = text(advisory && advisory.kind) || 'advisory';
        kinds.set(kind, (kinds.get(kind) || 0) + 1);
      }
      const detail = [...kinds.entries()].map(([kind, count]) => `${kind} ${count}`).join('、');
      reasons.push(`有 ${advisories.length} 条建议项待用户确认${detail ? `（${detail}）` : ''}；用户知情接受后才能 verified`);
    }
  }
  return {
    verified,
    status: verified ? 'verified' : 'draft',
    reasons: reasons.slice(0, 50),
    advisoriesHash,
    acceptedAdvisoriesHash,
    advisoriesAccepted,
  };
}

/**
 * 纯分类：把已有证据分类成 blockers / advisories / pendingAssumptions（S75 §2.2）。
 * 不读写文件；build() 负责收集证据后调用本函数。
 *
 * @param {object} input
 * @param {object} input.project 项目元数据
 * @param {string|null} input.revision 当前 previewRevision
 * @param {object|null} input.reviewState requirementsService.reviewState(pid)
 * @param {object|null} input.compile 最近编译记录 { ok, diagnostics, copyWarnings }
 * @param {Array|null} input.copyWarnings 覆盖编译记录里的 copyWarnings
 * @param {object|null} input.runtime runtime-verification.json
 * @param {object|null} input.nfr nfr-evidence.json
 * @param {object|null} input.baseline baselineService.stale(pid)
 * @param {object|null} input.consistency verificationConsistencyService.build(pid)
 * @param {object|null} input.acceptance acceptanceCoverageService.build(pid)
 * @param {object|null} input.coverage requirementsCoverageService.build(pid)（可选）
 * @param {object|null} input.ir requirement-ir.json
 */
export function classify(input = {}) {
  const project = input.project || {};
  const qualityMode = project.qualityMode === 'strict' ? 'strict' : 'light';
  const revision = input.revision !== undefined ? (input.revision || null) : (project.previewRevision || null);
  const reviewState = input.reviewState && typeof input.reviewState === 'object' ? input.reviewState : null;
  const review = reviewState && reviewState.review && typeof reviewState.review === 'object' ? reviewState.review : null;
  const reviewStale = Boolean(reviewState && reviewState.stale);
  const reviewChecks = asArray(review && review.checks);
  const failChecks = reviewChecks.filter((check) => check && check.level === 'fail');
  const warnChecks = reviewChecks.filter((check) => check && check.level === 'warn');
  const compile = input.compile && typeof input.compile === 'object' ? input.compile : null;
  const copyWarnings = input.copyWarnings !== undefined && input.copyWarnings !== null
    ? asArray(input.copyWarnings)
    : asArray(compile && compile.copyWarnings);
  const runtime = input.runtime && typeof input.runtime === 'object' ? input.runtime : null;
  const nfr = input.nfr && typeof input.nfr === 'object' ? input.nfr : null;
  const baseline = input.baseline && typeof input.baseline === 'object' ? input.baseline : null;
  const consistency = input.consistency && typeof input.consistency === 'object' ? input.consistency : null;
  const acceptance = input.acceptance && typeof input.acceptance === 'object' ? input.acceptance : null;
  const coverage = input.coverage && typeof input.coverage === 'object' ? input.coverage : null;
  const ir = input.ir && typeof input.ir === 'object' ? input.ir : null;

  const blockers = [];
  const advisories = [];
  const pendingAssumptions = [];
  const blockerIds = new Set();
  const advisoryKeys = new Set();
  const pendingIds = new Set();

  const pushBlocker = (item) => {
    const blocker = makeBlocker(item);
    if (!blocker.id || blockerIds.has(blocker.id)) return;
    blockerIds.add(blocker.id);
    blockers.push(blocker);
  };
  const pushAdvisory = (item, dedupeKey = null) => {
    const advisory = makeAdvisory(item);
    const key = dedupeKey || `id:${advisory.id}`;
    if (!advisory.id || advisoryKeys.has(key)) return;
    advisoryKeys.add(key);
    advisories.push(advisory);
  };
  const pushPending = (item) => {
    const id = text(item && item.id);
    if (!id || pendingIds.has(id)) return;
    pendingIds.add(id);
    pendingAssumptions.push({
      id,
      statement: text(item && item.statement),
      status: text(item && item.status) || 'open',
    });
  };

  // ---------- 1. gate（需求门禁） ----------
  if (!review) {
    pushBlocker({
      id: 'gate-not-run',
      scope: 'gate',
      message: '需求门禁尚未运行，无法证明需求可验收',
      evidence: 'requirements-review.json 不存在',
      fixHint: '运行需求门禁（run_gate 确定性模式）；修复 fail 项后重新运行',
    });
  } else if (reviewStale) {
    pushBlocker({
      id: 'gate-stale',
      scope: 'gate',
      message: '需求或结构已变更，需求门禁结果已过期',
      evidence: review.inputsHash ? `inputsHash=${String(review.inputsHash).slice(0, 12)}…` : '',
      fixHint: '基于当前 requirements.md / IR 重新运行门禁',
      refs: extractRefs(review.inputsHash),
    });
  }

  if (review && !reviewStale) {
    for (const check of failChecks) {
      // acceptance/coverage 的 fail 由对应覆盖服务统一产出，避免重复 blocker。
      if (check.source === 'acceptance-coverage' && acceptance) continue;
      if (check.source === 'coverage' && coverage) continue;
      pushBlocker({
        id: `gate-${check.id || 'fail'}`,
        scope: 'gate',
        message: firstText(check.message, '需求门禁存在必须修复的问题'),
        evidence: check.evidence || '',
        fixHint: firstText(check.suggestion, '按门禁 issue 修正需求/验收后重新运行门禁'),
        refs: refsForCheck(check),
      });
    }
    for (const check of warnChecks) {
      if (check.source === 'acceptance-coverage') {
        if (acceptance) continue;
        // 没有 acceptance coverage 服务时，启发式/弱映射按契约归入 blockers（诚实：不算精确验收）。
        pushBlocker({
          id: `gate-${check.id || 'acceptance-warn'}`,
          scope: 'acceptance',
          message: firstText(check.message, '验收只有弱/启发式映射，不能算精确验收'),
          evidence: check.evidence || '',
          fixHint: firstText(check.suggestion, '改进 UseCase 断言/锚点或重新 plan；启发式映射不能算精确验收'),
          refs: refsForCheck(check),
        });
        continue;
      }
      if (check.source === 'coverage' && coverage) continue;
      const kind = gateAdvisoryKind(check);
      const refs = refsForCheck(check);
      pushAdvisory({
        id: `gate-${check.id || 'warn'}`,
        scope: check.source === 'acceptance-coverage' ? 'acceptance' : 'gate',
        kind,
        message: firstText(check.message, '需求/验收质量建议'),
        evidence: check.evidence || '',
        fixHint: firstText(check.suggestion, '按建议提升需求质量；该建议项需要用户知情接受'),
        refs,
      }, kind === 'assumption' && refs.length ? `assumption:${refs.join(',')}` : null);
    }
  }

  // ---------- 2. IR 假设 / 验收深度（不依赖门禁，保证状态可解释） ----------
  const openAssumptionIds = new Set();
  for (const assumption of asArray(ir && ir.assumptions)) {
    if (!assumption || !assumption.id) continue;
    const status = text(assumption.status) || 'open';
    if (!OPEN_ASSUMPTION_STATUSES.has(status)) continue;
    openAssumptionIds.add(String(assumption.id));
    const relatedRefs = asArray(ir && ir.requirements)
      .filter((requirement) => requirement
        && requirement.source
        && requirement.source.kind === 'ai-assumed'
        && String(requirement.source.ref || '') === String(assumption.id))
      .map((requirement) => requirement.id);
    pushPending({ id: assumption.id, statement: assumption.statement || assumption.title || '', status });
    pushAdvisory({
      id: `assumption-${assumption.id}`,
      scope: 'gate',
      kind: 'assumption',
      message: `AI 假设待用户确认：${firstText(assumption.statement, assumption.title, assumption.id)}`,
      fixHint: '由用户在闭环状态页确认或拒绝该假设；AI 不能代用户接受',
      refs: relatedRefs,
    }, `assumption:${assumption.id}`);
  }
  const gateHasAcceptanceDepth = warnChecks.some((check) => text(check && check.id).includes('acceptance-depth'));
  if (!gateHasAcceptanceDepth && ir) {
    for (const requirement of asArray(ir.requirements)) {
      if (!requirement || requirement.status !== 'active') continue;
      const acceptanceCount = asArray(requirement.acceptance).length;
      if (acceptanceCount >= 2) continue;
      pushAdvisory({
        id: `acceptance-depth-${requirement.id}`,
        scope: 'acceptance',
        kind: 'acceptance-depth',
        message: `${requirement.id} 只有 ${acceptanceCount} 条验收，建议至少 2 条（正常/异常）`,
        fixHint: `为 ${requirement.id} 补充正常路径与异常路径的验收标准`,
        refs: [requirement.id],
      }, `acceptance-depth:${requirement.id}`);
    }
  }
  // REQ source=ai-assumed：即使 IR 的 assumptions 数组没有对应条目，也要提示用户确认。
  for (const requirement of asArray(ir && ir.requirements)) {
    if (!requirement || requirement.status === 'inactive') continue;
    const source = requirement.source && typeof requirement.source === 'object' ? requirement.source : null;
    if (!source || source.kind !== 'ai-assumed') continue;
    if (source.ref && openAssumptionIds.has(String(source.ref))) continue; // 已由 assumption advisory 覆盖
    pushAdvisory({
      id: `assumption-source-${requirement.id}`,
      scope: 'gate',
      kind: 'assumption',
      message: `${requirement.id} 的需求来源是 AI 假设，需要用户确认`,
      evidence: source.quote || '',
      fixHint: '让用户在需求面板确认该假设，或改写为有用户来源的需求；AI 不能代用户接受',
      refs: [requirement.id],
    }, `assumption:${requirement.id}`);
  }

  // ---------- 3. 澄清覆盖（可选注入；gate 未运行时也能发现核心覆盖缺口） ----------
  if (coverage) {
    for (const dimension of asArray(coverage.dimensions)) {
      if (!dimension || dimension.status === 'covered') continue;
      const core = CORE_COVERAGE_DIMENSIONS.has(dimension.key);
      const message = `澄清覆盖缺口：${dimension.label || dimension.key} ${dimension.status === 'missing' ? '未覆盖' : '不完整'}${dimension.detail ? `（${dimension.detail}）` : ''}`;
      if (core) {
        pushBlocker({
          id: `coverage-${dimension.key}`,
          scope: 'gate',
          message,
          evidence: dimension.detail || '',
          fixHint: dimension.question || '补齐澄清覆盖后重新运行门禁',
        });
      } else {
        pushAdvisory({
          id: `coverage-${dimension.key}`,
          scope: 'gate',
          kind: 'matrix',
          message: `覆盖矩阵缺口：${dimension.label || dimension.key}`,
          evidence: dimension.detail || '',
          fixHint: dimension.question || '补充该维度以完善需求质量',
        });
      }
    }
    for (const decision of asArray(coverage.openDecisions)) {
      if (!decision) continue;
      const decisionId = text(decision.id);
      if (!decisionId) continue;
      // assumption 的 id 与 IR 假设一致；先读 IR 时 pending 已去重。
      pushPending({
        id: decisionId,
        statement: decision.statement || decisionId,
        status: `${decision.kind || 'decision'}:open`,
      });
      if (decision.kind === 'assumption' && openAssumptionIds.has(decisionId)) continue;
      const message = `未决需求决策：${firstText(decision.statement, decision.id)}`;
      pushAdvisory({
        id: `open-decision-${decision.kind || 'decision'}-${decisionId}`,
        scope: 'gate',
        kind: 'open-decision',
        message,
        fixHint: '向用户确认该决策后再写入需求基线',
        refs: extractRefs(decisionId),
      }, decision.kind === 'ai-assumed' ? `assumption:${decisionId}` : null);
    }
  }

  // ---------- 4. 原型文案 / 编译 ----------
  if (copyWarnings.length) {
    pushBlocker({
      id: 'copy-warnings',
      scope: 'copy',
      message: `原型包含 ${copyWarnings.length} 条无关说明/元信息文案，发布前必须精简`,
      evidence: copyWarnings.slice(0, 3)
        .map((warning) => `${(warning && (warning.nodeId || warning.field)) || '文案'}:${(warning && warning.reason) || 'meta'}`)
        .join('；'),
      fixHint: '删除「原型说明 / 示例数据 / 实现限制 / REQ 编号」等文案后重新 compile_prototype',
    });
  }
  if (compile && compile.ok === false) {
    pushBlocker({
      id: 'compile-failed',
      scope: 'compile',
      message: '最近一次编译失败，不能证明原型可运行',
      evidence: asArray(compile.diagnostics)
        .filter((item) => item && item.level === 'error')
        .slice(0, 3)
        .map((item) => item.code || item.msg || '')
        .join('；'),
      fixHint: '修复编译诊断错误后重新 compile_prototype',
    });
  }

  // ---------- 5. 验收覆盖（acceptance → UseCase 映射） ----------
  // 缺失/无断言是 blocker（验收根本无法执行）；启发式/弱映射是 advisory（可执行但不够精确，
  // 用户知情接受后可 verified）——否则没有专用业务 planner 的新领域永远到不了 verified，
  // 又会退回 S75 之前「verified 结构性不可达」的死路。
  if (acceptance) {
    for (const gap of asArray(acceptance.gaps)) {
      if (!gap) continue;
      const acceptanceId = text(gap.acceptanceId);
      const status = text(gap.status);
      const refs = [gap.reqId, acceptanceId].map((item) => text(item)).filter(Boolean);
      if (status === 'missing' || status === 'no-assertion') {
        pushBlocker({
          id: `acceptance-${acceptanceId || gap.id}`,
          scope: 'acceptance',
          refs,
          message: firstText(gap.message, `${gap.id || '验收'} 没有对应用例步骤`),
          fixHint: '运行确定性 planner / 生成用例，让 UseCase 步骤的 assert 接住该验收（target + expected）',
        });
      } else if (status === 'heuristic' || status === 'weak') {
        pushAdvisory({
          id: `acceptance-${status}-${gap.id}`,
          scope: 'acceptance',
          kind: 'heuristic',
          refs,
          message: firstText(gap.message, `${gap.id || '验收'} 只有${status === 'weak' ? '弱' : '启发式'}映射，不是精确验收`),
          evidence: '映射来自确定性 planner/启发式，可执行但不证明业务行为完全正确',
          fixHint: '可改进 UseCase 断言/锚点或生成更精确用例；用户知情接受该映射后也可继续 release',
        });
      }
    }
  }

  // ---------- 6. runtime（浏览器行为验收） ----------
  const runtimeStale = Boolean(runtime && runtime.revision && revision && String(runtime.revision) !== String(revision));
  if (!runtime) {
    pushBlocker({
      id: 'runtime-not-run',
      scope: 'runtime',
      message: '尚未运行浏览器行为验收',
      evidence: 'runtime-verification.json 不存在',
      fixHint: '对当前 previewRevision 运行 headless 验收（run_verification）',
    });
  } else {
    if (runtimeStale) {
      pushBlocker({
        id: 'runtime-stale',
        scope: 'runtime',
        message: '运行时验收报告与当前 previewRevision 不一致（证据过期）',
        evidence: `runtime=${runtime.revision || 'unknown'} preview=${revision || 'unknown'}`,
        fixHint: `重新对 ${revision || '当前 revision'} 运行浏览器验收`,
      });
    }
    if (runtime.ok !== true) {
      const failedUseCases = asArray(runtime.usecases).filter((item) => item && item.ok !== true);
      const failedChecks = asArray(runtime.checks).filter((check) => check && check.level === 'fail');
      const evidence = [
        ...failedChecks.slice(0, 3).map((check) => check.message).filter(Boolean),
        ...failedUseCases.slice(0, 3).map((item) => `${item.usecaseId || 'usecase'}: ${Number(item.failed) || 0} step failed`),
      ].join('；');
      pushBlocker({
        id: 'runtime-fail',
        scope: 'runtime',
        message: failedUseCases.length
          ? `浏览器验收失败：${failedUseCases.length} 个用例未通过`
          : `浏览器验收失败：${failedChecks.length} 项检查未通过`,
        evidence,
        fixHint: '按失败用例修复原型或 UseCase，重新 publish 后运行验收',
        refs: failedUseCases.map((item) => item.usecaseId).filter(Boolean),
      });
    }
    for (const check of asArray(runtime.checks)) {
      if (!check || check.level !== 'warn') continue;
      pushAdvisory({
        id: `runtime-${check.id || 'warn'}`,
        scope: 'runtime',
        kind: 'runtime-warn',
        message: firstText(check.message, '运行时检查警告'),
        evidence: check.evidence || '',
        fixHint: firstText(check.suggestion, '按运行时警告优化页面'),
        refs: extractRefs(check.evidence),
      });
    }
  }

  // ---------- 7. NFR evidence ----------
  if (nfr && nfr.summary) {
    const failedTargets = asArray(nfr.evidence).filter((item) => item && item.targetResult && item.targetResult.met === false);
    const unknownTargets = asArray(nfr.evidence).filter((item) => item && item.targetResult && item.targetResult.met === null);
    const targetFailed = Number(nfr.summary.targetFailed) || 0;
    const targetUnknown = Number(nfr.summary.targetUnknown) || 0;
    if (targetFailed > 0) {
      pushBlocker({
        id: 'nfr-target',
        scope: 'nfr',
        message: `NFR target 未达成：${targetFailed} 个维度`,
        evidence: failedTargets.slice(0, 3)
          .map((item) => `${item.label || item.key}=${item.targetResult.actual}（target ${item.targetResult.target}）`)
          .join('；'),
        fixHint: '按 NFR target 优化原型性能/安全/兼容/可用性后重新验收',
      });
    }
    if (targetUnknown > 0) {
      pushBlocker({
        id: 'nfr-target-unknown',
        scope: 'nfr',
        message: `NFR target 未测量：${targetUnknown} 个维度，不能当作通过`,
        evidence: unknownTargets.slice(0, 3)
          .map((item) => `${item.label || item.key}=${(item.targetResult && item.targetResult.actual) || 'unknown'}`)
          .join('；'),
        fixHint: '确保 runtime 报告包含可测量数据（首屏/操作耗时、外部请求、浏览器版本等）后重新验收',
      });
    }
    if (!consistency && nfr.revision && revision && String(nfr.revision) !== String(revision)) {
      pushBlocker({
        id: 'nfr-stale',
        scope: 'nfr',
        message: 'NFR evidence 与当前 previewRevision 不一致（证据过期）',
        evidence: `nfr=${nfr.revision} preview=${revision}`,
        fixHint: '重新运行浏览器验收以刷新 NFR evidence',
      });
    }
  }

  // ---------- 8. consistency（版本一致性，最后处理以便去重） ----------
  if (consistency) {
    const hasBlocker = (prefix) => blockers.some((blocker) => blocker.id.startsWith(prefix));
    const skipBlockers = new Set();
    if (hasBlocker('gate-')) skipBlockers.add('gate-current');
    if (hasBlocker('runtime-')) {
      skipBlockers.add('runtime-present');
      skipBlockers.add('runtime-revision');
    }
    if (acceptance) {
      skipBlockers.add('acceptance-mapping');
      skipBlockers.add('acceptance-heuristic');
    }
    if (nfr && nfr.summary) {
      skipBlockers.add('nfr-target');
      skipBlockers.add('nfr-target-unknown');
    }
    for (const check of asArray(consistency.blockers)) {
      if (!check || skipBlockers.has(text(check.id))) continue;
      pushBlocker({
        id: `consistency-${check.id || 'blocker'}`,
        scope: 'consistency',
        message: firstText(check.message, '证据版本不一致'),
        evidence: check.evidence || '',
        fixHint: '按版本一致性检查重跑对应证据（gate / verify / NFR），使其指向当前 previewRevision',
        refs: extractRefs(check.evidence),
      });
    }
    const skipWarnings = new Set();
    if (hasBlocker('gate-')) skipWarnings.add('gate-current');
    if (hasBlocker('runtime-')) skipWarnings.add('runtime-present');
    if (acceptance) {
      skipWarnings.add('acceptance-mapping');
      skipWarnings.add('acceptance-heuristic');
    }
    for (const check of asArray(consistency.warnings)) {
      if (!check || skipWarnings.has(text(check.id))) continue;
      const kind = consistencyAdvisoryKind(check);
      pushAdvisory({
        id: `consistency-${check.id || 'warn'}`,
        scope: 'consistency',
        kind,
        message: firstText(check.message, '证据一致性警告'),
        evidence: check.evidence || '',
        fixHint: check.id === 'baseline-confirmed'
          ? '在基线面板整包确认当前需求基线；基线确认属于用户决策'
          : '按一致性建议补齐证据',
        refs: extractRefs(check.evidence),
      }, kind === 'baseline' && !text(check.id).includes('confirmed') ? `baseline:${text(check.id)}` : null);
    }
  }

  // ---------- 9. baseline（无 consistency 服务时兜底） ----------
  if (baseline) {
    if (!consistency && baseline.stale === true) {
      pushBlocker({
        id: 'baseline-stale',
        scope: 'baseline',
        message: `需求基线 ${baseline.version || ''} 已过期`,
        evidence: `baseline=${baseline.hash || ''} current=${baseline.currentHash || ''}`,
        fixHint: '刷新需求基线并重新生成门禁/验收证据',
      });
    }
    if (!consistency && qualityMode === 'strict' && !baseline.confirmed) {
      pushAdvisory({
        id: 'baseline-confirmed',
        scope: 'baseline',
        kind: 'baseline',
        message: '需求基线尚未整包确认',
        fixHint: '在基线面板确认当前需求基线；基线确认属于用户决策',
      }, 'baseline:confirmed');
    }
  }

  return { blockers, advisories, pendingAssumptions };
}

function acceptanceStage(acceptance) {
  if (!acceptance) {
    return {
      present: false,
      mapped: 0,
      heuristic: 0,
      weak: 0,
      missing: 0,
      total: 0,
      coverageRate: null,
      gaps: [],
    };
  }
  const summary = acceptance.summary || {};
  return {
    present: true,
    mapped: Number(summary.mapped) || 0,
    heuristic: Number(summary.heuristic) || 0,
    weak: Number(summary.weak) || 0,
    missing: Number(summary.missing) || 0,
    total: Number(summary.acceptanceTotal) || 0,
    coverageRate: Number.isFinite(Number(summary.coverageRate)) ? Number(summary.coverageRate) : null,
    gaps: asArray(acceptance.gaps).map((gap) => ({
      id: gap && gap.id,
      reqId: gap && gap.reqId,
      acceptanceId: gap && gap.acceptanceId,
      status: gap && gap.status,
      level: gap && gap.level,
      message: gap && gap.message,
    })),
  };
}

function nfrStage(nfr) {
  if (!nfr) {
    return { present: false, targetMet: 0, targetFailed: 0, targetUnknown: 0, items: [] };
  }
  const summary = nfr.summary || {};
  return {
    present: true,
    targetMet: Number(summary.targetMet) || 0,
    targetFailed: Number(summary.targetFailed) || 0,
    targetUnknown: Number(summary.targetUnknown) || 0,
    items: asArray(nfr.evidence).map((item) => ({
      key: item && item.key,
      label: item && item.label,
      declared: Boolean(item && item.declared),
      measured: Boolean(item && item.measured),
      status: (item && item.status) || 'unknown',
      targetResult: (item && item.targetResult) || null,
    })),
  };
}

function buildStages(context) {
  const {
    revision,
    reviewState,
    compile,
    copyWarnings,
    runtime,
    nfr,
    baseline,
    consistency,
    acceptance,
  } = context;
  const review = reviewState && reviewState.review && typeof reviewState.review === 'object' ? reviewState.review : null;
  const reviewStale = Boolean(reviewState && reviewState.stale);
  const reviewChecks = asArray(review && review.checks);
  const gateStatus = !review
    ? 'pending'
    : reviewStale
      ? 'stale'
      : ['pass', 'warn', 'fail'].includes(review.gate) ? review.gate : 'pending';
  const runtimeStale = Boolean(runtime && runtime.revision && revision && String(runtime.revision) !== String(revision));
  const failedCases = [];
  for (const usecase of asArray(runtime && runtime.usecases)) {
    if (!usecase || usecase.ok === true) continue;
    failedCases.push({
      usecaseId: usecase.usecaseId || '',
      title: usecase.title || '',
      failed: Number(usecase.failed) || 0,
      error: usecase.error || null,
      timeout: Boolean(usecase.timeout),
      steps: asArray(usecase.results)
        .filter((step) => step && step.ok === false)
        .slice(0, 10)
        .map((step) => ({
          step: step.n,
          action: step.action || '',
          targetNodeId: step.targetNodeId || '',
          expected: step.expected || '',
          note: step.note || '',
        })),
    });
  }
  return {
    gate: {
      status: gateStatus,
      stale: reviewStale,
      counts: {
        fail: review ? countByLevel(reviewChecks, 'fail') : 0,
        warn: review ? countByLevel(reviewChecks, 'warn') : 0,
      },
    },
    runtime: {
      present: Boolean(runtime),
      ok: runtime ? runtime.ok === true : null,
      revision: runtime ? runtime.revision || null : null,
      stale: runtimeStale,
      failedCases,
      checks: asArray(runtime && runtime.checks)
        .filter((check) => check && (check.level === 'fail' || check.level === 'warn'))
        .map((check) => ({
          id: check.id || '',
          level: check.level,
          message: check.message || '',
          evidence: check.evidence || '',
          suggestion: check.suggestion || '',
        })),
    },
    acceptance: acceptanceStage(acceptance),
    nfr: nfrStage(nfr),
    consistency: {
      ok: consistency ? consistency.ok !== false : null,
      blockers: asArray(consistency && consistency.blockers),
      warnings: asArray(consistency && consistency.warnings),
    },
    baseline: {
      present: Boolean(baseline),
      stale: Boolean(baseline && baseline.stale),
      confirmed: Boolean(baseline && baseline.confirmed),
      version: baseline ? baseline.version || null : null,
    },
    copy: { warnings: asArray(copyWarnings) },
  };
}

function buildNextActions(context) {
  const {
    revision,
    blockers,
    advisories,
    pendingAssumptions,
    reviewState,
    runtime,
    runtimeStale,
    compile,
    copyWarnings,
    verified,
    advisoriesAccepted,
  } = context;
  const actions = [];
  const seen = new Set();
  const add = (id, label, kind, reason) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    actions.push({ id, label, kind, reason: String(reason || '') });
  };
  const hasBlocker = (scope) => blockers.some((blocker) => blocker && blocker.scope === scope);
  const review = reviewState && reviewState.review ? reviewState.review : null;

  if (!revision) add('publish', '编译并发布原型 revision', 'agent', '当前还没有可验收的 previewRevision');
  if (!review) add('run-gate', '运行需求门禁', 'agent', '门禁尚未运行，无法证明需求可验收');
  else if (reviewState.stale) add('run-gate', '重新运行需求门禁', 'agent', '需求或结构已变更，门禁结果已过期');
  else if (hasBlocker('gate')) add('fix-gate', '修复门禁阻断项后重跑门禁', 'agent', '门禁存在 fail 级问题');
  if (hasBlocker('copy')) add('fix-copy', '删除原型说明性文案并重新编译', 'agent', `原型还有 ${copyWarnings.length} 条无关文案`);
  if (hasBlocker('compile') || (compile && compile.ok === false)) add('fix-compile', '修复编译错误后重新编译', 'agent', '最近一次编译失败');
  if (hasBlocker('acceptance')) add('fix-acceptance', '补齐 UseCase 精确验收映射', 'agent', '存在缺失/启发式/弱验收映射');
  if (hasBlocker('runtime')) {
    if (!runtime) add('run-verification', '运行浏览器验收', 'agent', '尚未运行行为验收');
    else if (runtimeStale) add('run-verification', '重新运行浏览器验收', 'agent', '运行时报告与当前 revision 不一致');
    else add('fix-runtime', '修复失败用例后重新发布并验收', 'agent', '浏览器验收失败');
  }
  if (hasBlocker('nfr')) add('fix-nfr', '达成或测量 NFR target 后重新验收', 'agent', 'NFR target 未达成/未测量');
  if (hasBlocker('consistency')) add('fix-consistency', '重跑过期证据使版本一致', 'agent', '存在证据版本不一致');
  if (hasBlocker('baseline')) add('refresh-baseline', '刷新需求基线', 'agent', '需求基线已过期');
  if (pendingAssumptions.length) add('confirm-assumptions', '确认或拒绝 AI 假设/未决决策', 'user', `有 ${pendingAssumptions.length} 条假设/决策待用户确认`);
  if (advisories.length && !advisoriesAccepted) add('accept-advisories', '知情接受剩余建议项', 'user', `有 ${advisories.length} 条建议项需用户确认后才能 verified`);
  if (verified) add('feedback', '进入反馈迭代或交付验收', 'user', '当前状态为 verified');
  return actions;
}

// ---------- release-acceptance.json（release-service 写入，本服务读取校验） ----------

export function releaseAcceptancePath(store, pid) {
  return path.join(store.projectDir(pid), RELEASE_ACCEPTANCE_FILE);
}

export function readReleaseAcceptance(store, pid) {
  try {
    return readJsonFile(releaseAcceptancePath(store, pid), null);
  } catch {
    return null;
  }
}

/**
 * ProjectStatusService：唯一状态源。
 * 构造函数只强制 store；其余依赖缺失时安全降级（对应阶段给出 pending/无证据，不抛错）。
 */
export class ProjectStatusService {
  constructor({
    store,
    requirementsService = null,
    gateService = null,
    baselineService = null,
    consistencyService = null,
    acceptanceCoverageService = null,
    nfrEvidenceService = null,
    coverageService = null,
    requirementsCoverageService = null, // 兼容另一种注入命名
    runtimeReportReader = null,
    copyWarningsProvider = null,
    now = () => new Date().toISOString(),
  } = {}) {
    if (!store) throw new Error('ProjectStatusService 需要 store');
    this.store = store;
    this.requirementsService = requirementsService;
    this.gateService = gateService;
    this.baselineService = baselineService;
    this.consistencyService = consistencyService;
    this.acceptanceCoverageService = acceptanceCoverageService;
    this.nfrEvidenceService = nfrEvidenceService;
    this.coverageService = coverageService || requirementsCoverageService;
    this.runtimeReportReader = runtimeReportReader;
    this.copyWarningsProvider = copyWarningsProvider;
    this.now = now;
  }

  #safe(read, fallback = null) {
    try {
      return read();
    } catch {
      return fallback;
    }
  }

  #readReviewState(pid) {
    if (this.requirementsService && typeof this.requirementsService.reviewState === 'function') {
      return this.#safe(() => this.requirementsService.reviewState(pid), null);
    }
    const review = this.#safe(() => readJsonFile(path.join(this.store.projectDir(pid), 'requirements-review.json'), null), null);
    if (!review) return null;
    return { review, stale: false, inputsHash: review.inputsHash || null };
  }

  #readIR(pid) {
    if (this.requirementsService && typeof this.requirementsService.readIR === 'function') {
      return this.#safe(() => this.requirementsService.readIR(pid), null);
    }
    return this.#safe(() => readJsonFile(path.join(this.store.projectDir(pid), 'requirements-ir.json'), null), null);
  }

  #readRuntime(pid) {
    if (typeof this.runtimeReportReader === 'function') {
      const report = this.#safe(() => this.runtimeReportReader(pid), null);
      // 只接受同步读取；异步 reader 视为未就绪，避免 status 变成 Promise。
      if (report && typeof report.then === 'function') return null;
      return report || null;
    }
    return this.#safe(() => readJsonFile(path.join(this.store.projectDir(pid), 'runtime-verification.json'), null), null);
  }

  #readNfr(pid) {
    if (this.nfrEvidenceService && typeof this.nfrEvidenceService.read === 'function') {
      return this.#safe(() => this.nfrEvidenceService.read(pid), null);
    }
    return this.#safe(() => readJsonFile(path.join(this.store.projectDir(pid), 'nfr-evidence.json'), null), null);
  }

  /** 读取 release-acceptance.json，并按 revision + advisoriesHash 校验是否仍然有效。 */
  readAcceptanceState(pid, { revision = null, advisoriesHash = null } = {}) {
    const record = readReleaseAcceptance(this.store, pid);
    const valid = Boolean(
      record
      && revision
      && String(record.revision || '') === String(revision)
      && record.advisoriesHash,
    );
    return {
      record,
      valid,
      acceptedAdvisoriesHash: valid ? String(record.advisoriesHash) : null,
      matches: Boolean(valid && advisoriesHash && String(record.advisoriesHash) === String(advisoriesHash)),
    };
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const revision = project.previewRevision || null;
    const latestCompile = this.#safe(() => this.store.findLatestCompile(pid), null);
    const compileRecord = latestCompile && latestCompile.record ? latestCompile.record : null;
    const compile = compileRecord
      ? {
          ok: compileRecord.ok === true,
          buildHash: compileRecord.buildHash || null,
          diagnostics: asArray(compileRecord.diagnostics),
          copyWarnings: asArray(compileRecord.copyWarnings),
        }
      : null;
    const revisionMeta = revision ? this.#safe(() => this.store.readRevisionMeta(pid, revision), null) : null;
    const buildHash = (revisionMeta && revisionMeta.buildHash)
      || (compileRecord ? compileRecord.buildHash || null : null);
    const reviewState = this.#readReviewState(pid);
    const runtime = this.#readRuntime(pid);
    const nfr = this.#readNfr(pid);
    const baseline = this.#safe(
      () => (this.baselineService && typeof this.baselineService.stale === 'function'
        ? this.baselineService.stale(pid)
        : null),
      null,
    );
    const consistency = this.#safe(
      () => (this.consistencyService && typeof this.consistencyService.build === 'function'
        ? this.consistencyService.build(pid)
        : null),
      null,
    );
    const acceptance = this.#safe(
      () => (this.acceptanceCoverageService && typeof this.acceptanceCoverageService.build === 'function'
        ? this.acceptanceCoverageService.build(pid)
        : null),
      null,
    );
    const coverage = this.#safe(
      () => (this.coverageService && typeof this.coverageService.build === 'function'
        ? this.coverageService.build(pid)
        : null),
      null,
    );
    const ir = this.#readIR(pid);
    let copyWarnings = compile ? asArray(compile.copyWarnings) : [];
    if (typeof this.copyWarningsProvider === 'function') {
      const provided = this.#safe(() => this.copyWarningsProvider(pid, compileRecord), null);
      if (Array.isArray(provided)) copyWarnings = provided;
    }

    const classified = classify({
      project,
      revision,
      reviewState,
      compile,
      copyWarnings,
      runtime,
      nfr,
      baseline,
      consistency,
      acceptance,
      coverage,
      ir,
    });
    const advisoriesHash = computeAdvisoriesHash(classified.advisories);
    const acceptanceState = this.readAcceptanceState(pid, { revision, advisoriesHash });
    const verdict = evaluateVerified({
      blockers: classified.blockers,
      advisories: classified.advisories,
      copyWarnings,
      advisoriesHash,
      acceptedAdvisoriesHash: acceptanceState.acceptedAdvisoriesHash,
    });
    const runtimeStale = Boolean(runtime && runtime.revision && revision && String(runtime.revision) !== String(revision));
    const stages = buildStages({
      revision,
      reviewState,
      compile,
      copyWarnings,
      runtime,
      nfr,
      baseline,
      consistency,
      acceptance,
    });
    const nextActions = buildNextActions({
      revision,
      blockers: classified.blockers,
      advisories: classified.advisories,
      pendingAssumptions: classified.pendingAssumptions,
      reviewState,
      runtime,
      runtimeStale,
      compile,
      copyWarnings,
      verified: verdict.verified,
      advisoriesAccepted: verdict.advisoriesAccepted,
    });
    return {
      schema: PROJECT_STATUS_SCHEMA,
      projectId: pid,
      generatedAt: this.now(),
      qualityMode: project.qualityMode === 'strict' ? 'strict' : 'light',
      revision,
      buildHash: buildHash || null,
      release: {
        status: verdict.status,
        verified: verdict.verified,
        reasons: verdict.reasons,
        advisoriesHash: verdict.advisoriesHash,
        acceptedAdvisoriesHash: verdict.acceptedAdvisoriesHash,
        advisoriesAccepted: verdict.advisoriesAccepted,
      },
      blockers: classified.blockers,
      advisories: classified.advisories,
      stages,
      pendingAssumptions: classified.pendingAssumptions,
      nextActions,
    };
  }
}
