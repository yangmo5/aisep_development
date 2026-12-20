// server/core/pipeline.mjs：把已有产物组装成可验证流水线的 manifest。
// 这里不调用模型、不写文件；只做确定性判定，便于单测和复用。

import {
  PIPELINE_SCHEMA,
  STAGE_KEYS,
  MODULE_BY_KEY,
  countChecks,
  makeCheck,
  stageFor,
  stableHash,
} from './contracts.mjs';
import { mergeModuleChecks, validateModules } from './module-validators.mjs';
import { checkDestructivePrototype } from './destructive-prototype-guard.mjs';

const MANDATORY_STAGES = new Set(['intake', 'requirements', 'gate', 'prototype', 'compile', 'verification']);

function hash(value) {
  return stableHash(value);
}

function issueCheck(prefix, issue, index) {
  const level = issue && issue.level === 'fail' ? 'fail' : issue && issue.level === 'warn' ? 'warn' : 'info';
  return makeCheck({
    id: `${prefix}-${index + 1}`,
    level,
    message: (issue && issue.message) || '',
    evidence: (issue && issue.evidence) || '',
    suggestion: (issue && issue.suggestion) || '',
  });
}

function requirementsStage({ markdown, requirements, structure, quality }) {
  const checks = [];
  const list = Array.isArray(requirements) ? requirements : [];
  if (list.length === 0) {
    checks.push(makeCheck({
      id: 'requirements-empty',
      level: 'fail',
      message: '还没有可验证的需求条目。',
      suggestion: '先把用户目标整理为至少一条带验收标准的 REQ。',
    }));
  }
  const ids = list.map((item) => String((item && item.id) || '').trim()).filter(Boolean);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicates.length) {
    checks.push(makeCheck({
      id: 'requirements-duplicate-id',
      level: 'fail',
      message: `REQ ID 重复：${[...new Set(duplicates)].join('、')}`,
      evidence: duplicates.join('、'),
    }));
  }
  const items = (structure && structure.items) || {};
  const missingAcceptance = list
    .filter((item) => !items[item.id] || !String(items[item.id].criteria || '').trim())
    .map((item) => item.id);
  if (missingAcceptance.length) {
    checks.push(makeCheck({
      id: 'requirements-acceptance',
      level: 'warn',
      message: `${missingAcceptance.length} 条 REQ 缺少可定位的验收标准：${missingAcceptance.slice(0, 8).join('、')}`,
      evidence: missingAcceptance.join('、'),
      suggestion: '为每条 REQ 补验收标准；M4 Gate 会把缺失验收视为阻塞项。',
    }));
  }
  const qualityInfo = quality || null;
  if (qualityInfo && Number(qualityInfo.score) < 80) {
    checks.push(makeCheck({
      id: 'requirements-quality',
      level: 'warn',
      message: `需求质量分偏低：${qualityInfo.score}/100（${qualityInfo.level || 'unknown'}）`,
      evidence: (qualityInfo.findings || []).map((finding) => finding.message).join('；'),
    }));
  }
  return stageFor('requirements', {
    checks,
    artifacts: {
      requirementsHash: hash({ markdown: markdown || '', requirements: list }),
      requirementsCount: list.length,
      acceptanceCount: list.filter((item) => items[item.id] && items[item.id].criteria).length,
    },
    evidence: {
      requirements: list.length,
      withAcceptance: list.filter((item) => items[item.id] && items[item.id].criteria).length,
      qualityScore: qualityInfo ? qualityInfo.score : null,
    },
  });
}

function gateStage({ review, reviewStale }) {
  if (!review) {
    return stageFor('gate', {
      status: 'pending',
      checks: [makeCheck({
        id: 'gate-not-run',
        level: 'warn',
        message: '尚未运行需求门禁。',
        suggestion: '运行确定性 + AI 需求评审后，才能进入原型生成/发布。',
      })],
      evidence: { gate: null, stale: false },
    });
  }
  if (reviewStale) {
    return stageFor('gate', {
      status: 'stale',
      checks: [makeCheck({
        id: 'gate-stale',
        level: 'warn',
        message: '需求或结构已变更，门禁结果已过期。',
        evidence: review.inputsHash ? `inputsHash ${String(review.inputsHash).slice(0, 12)}…` : '',
        suggestion: '基于当前 requirements.md 重新运行门禁。',
      })],
      artifacts: { gateHash: review.inputsHash || hash(review) },
      evidence: { gate: review.gate || null, stale: true },
    });
  }
  const checks = [];
  const summary = review.summary || {};
  if (review.gate === 'fail') {
    checks.push(makeCheck({
      id: 'gate-fail',
      level: 'fail',
      message: `需求门禁失败：${summary.failCount ?? '?'} 条 fail / ${summary.warnCount ?? '?'} 条 warn。`,
      evidence: (review.questions || []).slice(0, 3).join('；'),
      suggestion: '按门禁 issue 修正需求后重新运行，不要把该版本标为 verified。',
    }));
  } else if (review.gate === 'warn') {
    checks.push(makeCheck({
      id: 'gate-warn',
      level: 'warn',
      message: `需求门禁有警告：${summary.warnCount ?? '?'} 条 warn。`,
      evidence: (review.questions || []).slice(0, 2).join('；'),
    }));
  } else if (review.gate === 'pass') {
    checks.push(makeCheck({
      id: 'gate-pass',
      level: 'info',
      message: '需求门禁通过。',
    }));
  } else {
    checks.push(makeCheck({
      id: 'gate-unknown',
      level: 'warn',
      message: '门禁结果缺少明确状态。',
      evidence: JSON.stringify(review.summary || {}).slice(0, 300),
    }));
  }
  return stageFor('gate', {
    checks,
    artifacts: { gateHash: review.inputsHash || hash(review), gate: review.gate || null },
    evidence: {
      gate: review.gate || null,
      model: review.model || null,
      generatedAt: review.generatedAt || null,
      stale: false,
    },
  });
}

function compileStage({ compile, requirements, ir, anchors }) {
  if (!compile) {
    return stageFor('compile', {
      status: 'pending',
      checks: [makeCheck({
        id: 'compile-not-run',
        level: 'warn',
        message: '还没有编译结果。',
        suggestion: '运行 RIL 编译并检查诊断、覆盖率。',
      })],
      evidence: { buildHash: null },
    });
  }
  const checks = [];
  const diagnostics = Array.isArray(compile.diagnostics) ? compile.diagnostics : [];
  const errors = diagnostics.filter((item) => item && item.level === 'error');
  const warnings = diagnostics.filter((item) => item && item.level !== 'error');
  if (errors.length) {
    checks.push(makeCheck({
      id: 'compile-errors',
      level: 'fail',
      message: `编译失败：${errors.length} 个 error。`,
      evidence: errors.slice(0, 3).map((item) => item.code || item.msg || '').join('；'),
    }));
  }
  const copyWarnings = Array.isArray(compile.copyWarnings) ? compile.copyWarnings : [];
  if (copyWarnings.length) {
    checks.push(makeCheck({
      id: 'prototype-meta-copy',
      level: 'fail',
      message: `原型包含 ${copyWarnings.length} 条无关说明/元信息文案，必须精简后才能发布。`,
      evidence: copyWarnings.slice(0, 3).map((item) => `${item.nodeId || item.field || '文案'}:${item.reason || 'meta'}`).join('；'),
      suggestion: '删除原型说明/示例数据/实现限制/REQ 编号等文字，移到 requirements.md 或聊天回复。',
    }));
  }
  if (warnings.length) {
    checks.push(makeCheck({
      id: 'compile-warnings',
      level: 'warn',
      message: `编译有 ${warnings.length} 个 warning。`,
      evidence: warnings.slice(0, 3).map((item) => item.code || item.msg || '').join('；'),
    }));
  }
  const coverage = compile.coverage || null;
  if (!coverage) {
    checks.push(makeCheck({
      id: 'coverage-missing',
      level: 'warn',
      message: '编译结果没有覆盖率信息。',
    }));
  } else {
    const missing = Array.isArray(coverage.missing) ? coverage.missing : [];
    if (missing.length) {
      checks.push(makeCheck({
        id: 'coverage-incomplete',
        level: 'fail',
        message: `需求覆盖不完整：${missing.length} 条 active REQ 未在 UI 引用。`,
        evidence: missing.slice(0, 8).join('、'),
      }));
    }
    if (!Number(coverage.scopeTotal)) {
      checks.push(makeCheck({
        id: 'coverage-empty',
        level: 'warn',
        message: '覆盖率范围为 0，无法证明需求被实现。',
      }));
    }
  }
  const destructiveChecks = checkDestructivePrototype({ ir, anchors });
  if (destructiveChecks.length) checks.push(...destructiveChecks);
  if (!checks.length) {
    checks.push(makeCheck({ id: 'compile-pass', level: 'info', message: '编译通过，覆盖率完整。' }));
  }
  return stageFor('compile', {
    checks,
    artifacts: {
      buildHash: compile.buildHash || null,
      coverage: coverage || null,
    },
    evidence: {
      buildHash: compile.buildHash || null,
      diagnostics: diagnostics.length,
      covered: coverage ? coverage.coveredTotal : null,
      scope: coverage ? coverage.scopeTotal : null,
    },
  });
}

function verificationStage({ runtime, usecases }) {
  const checks = [];
  const runtimeReport = runtime || null;
  if (!runtimeReport) {
    return stageFor('verification', {
      status: 'pending',
      checks: [makeCheck({
        id: 'runtime-not-run',
        level: 'warn',
        message: '尚未运行浏览器行为验收。',
        suggestion: '运行页面 smoke / 功能用例 / 视觉检查后，再把该版本标为 verified。',
      })],
      evidence: { runtime: null, usecases: null },
    });
  }
  if (runtimeReport.ok === false) {
    checks.push(makeCheck({
      id: 'runtime-fail',
      level: 'fail',
      message: '浏览器行为验收失败。',
      evidence: Array.isArray(runtimeReport.checks)
        ? runtimeReport.checks.filter((item) => item.level === 'fail').slice(0, 3).map((item) => item.message).join('；')
        : '',
    }));
  } else {
    for (const item of (Array.isArray(runtimeReport.checks) ? runtimeReport.checks : [])) {
      if (item.level === 'fail' || item.level === 'warn') {
        checks.push(makeCheck({
          id: item.id || 'runtime-check',
          level: item.level,
          message: item.message || '',
          evidence: item.evidence || '',
          suggestion: item.suggestion || '',
        }));
      }
    }
  }
  const caseSet = usecases || null;
  if (caseSet && caseSet.ok === false) {
    checks.push(makeCheck({
      id: 'usecases-invalid',
      level: 'fail',
      message: '功能用例与当前需求/原型不一致。',
      evidence: (caseSet.errors || []).slice(0, 3).join('；'),
    }));
  }
  if (!checks.length) {
    checks.push(makeCheck({ id: 'runtime-pass', level: 'info', message: '浏览器行为验收通过。' }));
  }
  return stageFor('verification', {
    // 运行时报告 ok=true 时即使有 warning 也允许阶段通过；warnings 仍展示给用户。
    status: runtimeReport.ok === false ? 'fail' : 'pass',
    checks,
    artifacts: {
      runtimeHash: hash(runtimeReport),
      usecasesHash: caseSet ? hash(caseSet) : null,
    },
    evidence: {
      runtime: runtimeReport.ok === true,
      revision: runtimeReport.revision || null,
      screenshot: runtimeReport.screenshot || null,
      metrics: runtimeReport.metrics || null,
      cases: caseSet ? caseSet.count ?? null : null,
    },
  });
}

function releaseStage({ project, stages, revision, releaseState }) {
  const unmet = stages.filter((stage) => MANDATORY_STAGES.has(stage.key) && stage.status !== 'pass');
  if (!revision) {
    return stageFor('release', {
      status: 'pending',
      checks: [makeCheck({
        id: 'release-no-revision',
        level: 'warn',
        message: '尚未发布不可变 revision。',
      })],
      evidence: { revision: null, unmet: unmet.map((stage) => stage.key) },
    });
  }
  const recorded = releaseState && releaseState.revision === revision ? releaseState : null;
  if (unmet.length) {
    return stageFor('release', {
      status: 'warn',
      checks: [makeCheck({
        id: 'release-draft',
        level: 'warn',
        message: `当前 revision 只能作为草稿：${unmet.map((stage) => `${stage.module || stage.key} ${stage.title}`).join('、')} 未通过。`,
        evidence: unmet.map((stage) => `${stage.key}=${stage.status}`).join('；'),
        suggestion: '完成未通过模块后重新生成 manifest；不要把 draft 标记为 verified。',
      })],
      artifacts: { revision, url: `/p/${project.id}/${revision}/index.html`, releaseHash: recorded ? hash(recorded) : null },
      evidence: { revision, verified: false, unmet: unmet.map((stage) => stage.key), recorded: recorded ? recorded.status : null },
    });
  }
  if (recorded && !recorded.verified) {
    return stageFor('release', {
      status: 'warn',
      checks: [makeCheck({
        id: 'release-recorded-draft',
        level: 'warn',
        message: '发布记录仍为 draft。',
        evidence: (recorded.reasons || []).slice(0, 4).join('；'),
        suggestion: '重新运行门禁与行为验收后再次发布。',
      })],
      artifacts: { revision, url: `/p/${project.id}/${revision}/index.html`, releaseHash: hash(recorded) },
      evidence: { revision, verified: false, recorded: recorded.status, reasons: recorded.reasons || [] },
    });
  }
  if (!recorded) {
    return stageFor('release', {
      status: 'warn',
      checks: [makeCheck({
        id: 'release-no-record',
        level: 'warn',
        message: '缺少发布记录，不能标记 verified。',
        evidence: 'release.json 不存在',
        suggestion: '通过 ReleaseService 发布一次，记录 verified/draft 状态。',
      })],
      artifacts: { revision, url: `/p/${project.id}/${revision}/index.html` },
      evidence: { revision, verified: false, unmet: [], recorded: null },
    });
  }
  return stageFor('release', {
    status: 'pass',
    checks: [makeCheck({
      id: 'release-verified',
      level: 'info',
      message: '所有必过门禁通过，且发布记录为 verified。',
      evidence: `release.json · ${recorded.status}`,
    })],
    artifacts: { revision, url: `/p/${project.id}/${revision}/index.html`, releaseHash: hash(recorded) },
    evidence: { revision, verified: true, unmet: [], recorded: recorded.status },
  });
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * S75：gate 阶段由 ProjectStatus 派生。
 * 规则（S75 §3.2）：无 gate → pending；有 gate 相关 blockers → fail；只有 gate 相关 advisories → warn；否则 pass。
 */
function gateStageFromStatus(status, baseStage) {
  const gateStage = status && status.stages && status.stages.gate && typeof status.stages.gate === 'object'
    ? status.stages.gate
    : {};
  const blockers = list(status && status.blockers).filter((item) => item && item.scope === 'gate');
  const advisories = list(status && status.advisories).filter((item) => item && item.scope === 'gate');
  const checks = [];
  for (const blocker of blockers.slice(0, 10)) {
    checks.push(makeCheck({
      id: `status-${blocker.id || 'gate-blocker'}`,
      level: 'fail',
      message: blocker.message || '门禁阻断项',
      evidence: blocker.evidence || '',
      suggestion: blocker.fixHint || '',
    }));
  }
  for (const advisory of advisories.slice(0, 10)) {
    checks.push(makeCheck({
      id: `status-${advisory.id || 'gate-advisory'}`,
      level: 'warn',
      message: advisory.message || '门禁建议项',
      evidence: advisory.evidence || '',
      suggestion: advisory.fixHint || '',
    }));
  }
  const hasGate = Boolean(gateStage.status && gateStage.status !== 'pending');
  let stageStatus;
  if (!hasGate) {
    stageStatus = 'pending';
    checks.length = 0;
    checks.push(makeCheck({
      id: 'gate-not-run',
      level: 'warn',
      message: '尚未运行需求门禁。',
      suggestion: '运行确定性 + AI 需求评审后，才能进入原型生成/发布。',
    }));
  } else if (blockers.length) {
    stageStatus = 'fail';
  } else if (advisories.length) {
    stageStatus = 'warn';
  } else {
    stageStatus = 'pass';
  }
  if (!checks.length) {
    checks.push(makeCheck({ id: 'gate-pass', level: 'info', message: '需求门禁通过，且没有待处理的建议项。' }));
  }
  const moduleChecks = list(baseStage && baseStage.checks)
    .filter((check) => check && typeof check.id === 'string' && check.id.startsWith('m4-') && check.level !== 'fail');
  return stageFor('gate', {
    status: stageStatus,
    checks: [...checks, ...moduleChecks],
    artifacts: {
      ...(baseStage && baseStage.artifacts ? baseStage.artifacts : {}),
      fromStatus: true,
      blockers: blockers.length,
      advisories: advisories.length,
    },
    evidence: {
      gate: gateStage.status || null,
      stale: Boolean(gateStage.stale),
      blockers: blockers.length,
      advisories: advisories.length,
    },
  });
}

/** S75：release 阶段由 status.release 派生（verified → pass；draft → warn；无 revision → pending）。 */
function releaseStageFromStatus(status, baseStage, project) {
  const release = status && status.release && typeof status.release === 'object' ? status.release : {};
  const blockers = list(status && status.blockers);
  const advisories = list(status && status.advisories);
  const revision = (status && status.revision) || (project && project.previewRevision) || null;
  const checks = [];
  let stageStatus;
  if (!revision) {
    stageStatus = 'pending';
    checks.push(makeCheck({ id: 'release-no-revision', level: 'warn', message: '尚未发布不可变 revision。' }));
  } else if (release.verified === true) {
    stageStatus = 'pass';
    checks.push(makeCheck({
      id: 'release-verified',
      level: 'info',
      message: `发布状态 verified：无阻断项，建议项已确认（${revision}）。`,
    }));
  } else {
    stageStatus = 'warn';
    for (const [index, reason] of list(release.reasons).slice(0, 8).entries()) {
      checks.push(makeCheck({
        id: `release-reason-${index + 1}`,
        level: blockers.length ? 'fail' : 'warn',
        message: String(reason),
      }));
    }
    if (advisories.length && release.advisoriesAccepted === false) {
      checks.push(makeCheck({
        id: 'release-advisories-pending',
        level: 'warn',
        message: `还有 ${advisories.length} 条建议项待用户确认。`,
        suggestion: '用户知情接受建议项后才能 verified。',
      }));
    }
    if (!checks.length) checks.push(makeCheck({ id: 'release-draft', level: 'warn', message: '发布状态仍为 draft。' }));
  }
  const moduleChecks = list(baseStage && baseStage.checks)
    .filter((check) => check && typeof check.id === 'string' && check.id.startsWith('m8-') && check.level !== 'fail');
  return stageFor('release', {
    status: stageStatus,
    checks: [...checks, ...moduleChecks],
    artifacts: {
      revision,
      url: revision && project && project.id ? `/p/${project.id}/${revision}/index.html` : null,
      advisoriesHash: release.advisoriesHash || null,
      acceptedAdvisoriesHash: release.acceptedAdvisoriesHash || null,
      fromStatus: true,
    },
    evidence: {
      revision,
      verified: release.verified === true,
      status: release.verified === true ? 'verified' : 'draft',
      blockers: blockers.length,
      advisories: advisories.length,
      advisoriesAccepted: release.advisoriesAccepted !== false,
    },
  });
}

/**
 * 组装 pipeline manifest。
 * @param {object} input
 * @param {object} input.project 项目元数据（id/title/previewRevision）
 * @param {object} [input.status] ProjectStatusService.build(pid) 结果（S75 闭环状态；传入时 gate/release/overall 由它派生）
 * @param {string} input.markdown requirements.md
 * @param {Array} input.requirements parse 后的 REQ
 * @param {object} input.structure requirements-structure
 * @param {object|null} input.quality 质量启发式
 * @param {object|null} input.review 已保存的需求门禁 review
 * @param {boolean} input.reviewStale
 * @param {object|null} input.compile 最新编译结果
 * @param {Array} input.revisions revision 列表
 * @param {object|null} input.runtime 运行时验收报告（Phase 3 接入）
 * @param {object|null} input.usecases 用例校验结果
 * @param {boolean} input.pendingQuestion 是否存在待答问题
 * @param {string} input.now
 */
export function buildPipelineManifest(input = {}) {
  const project = input.project || {};
  const requestedStatus = input.status && typeof input.status === 'object' ? input.status : null;
  const requirements = Array.isArray(input.requirements) ? input.requirements : [];
  const structure = input.structure || { items: {} };
  const quality = input.quality || null;
  const review = input.review || null;
  const reviewStale = Boolean(input.reviewStale);
  const compile = input.compile || null;
  const revisions = Array.isArray(input.revisions) ? input.revisions : [];
  const revision = requestedStatus
    ? (requestedStatus.revision || project.previewRevision || null)
    : (project.previewRevision || null);
  const now = input.now || new Date().toISOString();

  const stages = [];
  stages.push(stageFor('intake', {
    checks: [makeCheck({ id: 'intake-ok', level: 'info', message: '请求已进入项目会话，项目和并发锁已校验。' })],
    artifacts: { projectId: project.id || null },
    evidence: { projectId: project.id || null },
  }));
  stages.push(stageFor('clarify', {
    status: input.pendingQuestion ? 'warn' : 'pass',
    checks: input.pendingQuestion
      ? [makeCheck({ id: 'clarify-pending', level: 'warn', message: '有未回答的澄清问题。' })]
      : [makeCheck({ id: 'clarify-ok', level: 'info', message: '没有待答澄清问题。' })],
    artifacts: { question: input.pendingQuestion || null },
    evidence: { pending: Boolean(input.pendingQuestion) },
  }));
  stages.push(requirementsStage({ markdown: input.markdown || '', requirements, structure, quality }));
  stages.push(gateStage({ review, reviewStale }));
  stages.push(stageFor('prototype', {
    status: input.hasPrototype ? 'pass' : 'pending',
    checks: input.hasPrototype
      ? [makeCheck({ id: 'prototype-files', level: 'info', message: '已生成 RIL spec / module 文件。' })]
      : [makeCheck({ id: 'prototype-missing', level: 'warn', message: '还没有原型文件。' })],
    artifacts: { hasPrototype: Boolean(input.hasPrototype) },
    evidence: { hasPrototype: Boolean(input.hasPrototype) },
  }));
  stages.push(compileStage({ compile, requirements, ir: input.ir, anchors: input.anchors }));
  stages.push(verificationStage({ runtime: input.runtime, usecases: input.usecases }));
  const release = releaseStage({ project, stages, revision, releaseState: input.releaseState || null });
  stages.push(release);
  stages.push(stageFor('feedback', {
    status: Array.isArray(input.feedback) && input.feedback.length ? 'pass' : 'pending',
    checks: [],
    evidence: { feedback: Array.isArray(input.feedback) ? input.feedback.length : 0 },
  }));

  // 每个最小模块的边界验证结果合并到对应 stage。
  const moduleChecks = validateModules({
    project,
    ir: input.ir || null,
    requirements,
    review,
    reviewStale,
    compile,
    runtime: input.runtime || null,
    release: input.releaseState || null,
    workingInputs: input.workingInputs || null,
    feedback: Array.isArray(input.feedback) ? input.feedback : [],
  });
  for (let index = 0; index < stages.length; index += 1) {
    stages[index] = mergeModuleChecks(stages[index], moduleChecks[stages[index].key] || []);
  }

  // 按固定顺序输出，避免调用方/JSON 顺序漂移
  const ordered = STAGE_KEYS.map((key) => stages.find((stage) => stage.key === key)).filter(Boolean);
  // S75：传入 status 时，gate / release 阶段与 overall 由唯一状态源派生（旧调用无 status 时保持原逻辑）。
  if (requestedStatus) {
    const gateIndex = ordered.findIndex((stage) => stage.key === 'gate');
    if (gateIndex >= 0) ordered[gateIndex] = gateStageFromStatus(requestedStatus, ordered[gateIndex]);
    const releaseIndex = ordered.findIndex((stage) => stage.key === 'release');
    if (releaseIndex >= 0) ordered[releaseIndex] = releaseStageFromStatus(requestedStatus, ordered[releaseIndex], project);
  }
  const statusBlockers = requestedStatus ? list(requestedStatus.blockers) : [];
  const failed = ordered.filter((stage) => stage.status === 'fail');
  const mandatoryReady = requestedStatus
    ? statusBlockers.length === 0 && Boolean(revision)
    : ordered
      .filter((stage) => MANDATORY_STAGES.has(stage.key))
      .every((stage) => stage.status === 'pass');
  const overall = requestedStatus
    ? (failed.length > 0
        ? 'blocked'
        : requestedStatus.release && requestedStatus.release.verified === true && revision
          ? 'verified'
          : revision
            ? 'draft'
            : 'pending')
    : failed.length > 0
      ? 'blocked'
      : mandatoryReady && revision
        ? 'verified'
        : revision
          ? 'draft'
          : 'pending';
  const summary = {
    ...countChecks(ordered),
    mandatoryReady,
    blocked: overall === 'blocked',
    verified: overall === 'verified',
    revision,
    revisions: revisions.length,
    ...(requestedStatus ? {
      blockers: statusBlockers.length,
      advisories: list(requestedStatus.advisories).length,
      advisoriesAccepted: Boolean(requestedStatus.release && requestedStatus.release.advisoriesAccepted !== false),
    } : {}),
  };
  const statusReleaseReasons = requestedStatus ? list(requestedStatus.release && requestedStatus.release.reasons) : [];
  const manifest = {
    schema: PIPELINE_SCHEMA,
    contractVersion: 1,
    projectId: project.id || null,
    generatedAt: now,
    inputHash: hash({
      projectId: project.id || null,
      markdown: input.markdown || '',
      structure,
      reviewHash: review ? review.inputsHash || review.generatedAt || null : null,
      compileHash: compile ? compile.buildHash || null : null,
      revision,
      ...(requestedStatus ? {
        statusHash: hash({
          revision: requestedStatus.revision || null,
          release: requestedStatus.release || null,
          blockers: list(requestedStatus.blockers).map((item) => item && item.id),
          advisories: list(requestedStatus.advisories).map((item) => item && item.id),
        }),
      } : {}),
    }),
    overall,
    release: requestedStatus
      ? {
          status: overall,
          verified: overall === 'verified',
          revision,
          reasons: statusReleaseReasons.slice(0, 20),
          blockers: statusBlockers,
          advisories: list(requestedStatus.advisories),
          advisoriesHash: requestedStatus.release ? requestedStatus.release.advisoriesHash || null : null,
          acceptedAdvisoriesHash: requestedStatus.release ? requestedStatus.release.acceptedAdvisoriesHash || null : null,
          advisoriesAccepted: Boolean(requestedStatus.release && requestedStatus.release.advisoriesAccepted !== false),
        }
      : {
          status: overall,
          verified: overall === 'verified',
          revision,
          reasons: failed.length
            ? failed.map((stage) => `${stage.module || stage.key} ${stage.title} 失败`)
            : release.checks.filter((check) => check.level !== 'info').map((check) => check.message),
        },
    summary,
    stages: ordered,
    artifacts: {
      requirements: {
        hash: hash({ markdown: input.markdown || '', requirements, structure }),
        count: requirements.length,
      },
      gate: review ? {
        hash: review.inputsHash || hash(review),
        status: review.gate || null,
        stale: reviewStale,
      } : null,
      build: compile ? {
        hash: compile.buildHash || null,
        ok: compile.ok !== false,
        coverage: compile.coverage || null,
      } : null,
      release: { revision },
    },
  };
  return manifest;
}

export function pipelineModule(key) {
  return MODULE_BY_KEY[key] || null;
}
