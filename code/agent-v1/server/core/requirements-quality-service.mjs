// server/core/requirements-quality-service.mjs
// 需求质量读模型：来源可追溯、覆盖矩阵、可执行 acceptance、未决假设、基线 stale。
// 只读派生；不修改 IR，不替代 GateService。

import { stableHash } from './project-baseline-service.mjs';

const SOURCE_KINDS = new Set(['user-stated', 'question-answer', 'ai-assumed', 'template', 'derived', 'unspecified']);
const EXECUTABLE_KINDS = new Set([
  'exists', 'text', 'text_equals', 'state_equals', 'count_equals', 'count_delta',
  'visible', 'disabled', 'enabled', 'url', 'custom',
]);

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function sourceOf(node) {
  const source = node && node.source && typeof node.source === 'object' ? node.source : null;
  if (!source) return null;
  return {
    kind: text(source.kind) || 'unspecified',
    ref: source.ref === undefined || source.ref === null ? null : String(source.ref),
    quote: text(source.quote),
    confidence: Number.isFinite(Number(source.confidence)) ? Number(source.confidence) : null,
  };
}

function acceptanceExecutable(acceptance) {
  const assertion = acceptance && acceptance.assertion && typeof acceptance.assertion === 'object'
    ? acceptance.assertion
    : null;
  if (!assertion) return { executable: false, reason: 'no-assertion' };
  const kind = text(assertion.kind);
  if (!kind || !EXECUTABLE_KINDS.has(kind)) return { executable: false, reason: 'unknown-assertion-kind' };
  if (kind !== 'custom' && !text(assertion.target) && !text(assertion.selector)) {
    return { executable: false, reason: 'missing-target' };
  }
  return { executable: true, reason: null, assertion };
}

function dimensionPresent(nfr, keys) {
  return asArray(nfr).some((item) => {
    const dimension = `${text(item && item.dimension)} ${text(item && item.statement)}`.toLowerCase();
    return keys.some((key) => dimension.includes(key));
  });
}

export class RequirementsQualityService {
  constructor({ store, requirementsService, events = null, baselineService = null }) {
    if (!store) throw new Error('RequirementsQualityService 需要 store');
    if (!requirementsService) throw new Error('RequirementsQualityService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
    this.events = events;
    this.baselineService = baselineService;
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const view = this.requirementsService.readView(pid);
    const ir = view.ir;
    if (!ir) {
      return {
        schema: 'aisep-requirements-quality/1',
        projectId: pid,
        ok: false,
        message: '没有 Requirement IR',
        requirements: [],
        summary: null,
        gaps: [{ id: 'no-ir', level: 'fail', message: '没有 Requirement IR' }],
      };
    }

    const eventList = this.events ? this.events.read(pid, { limit: 5000 }) : [];
    const seqSet = new Set(eventList.filter((event) => typeof event.seq === 'number').map((event) => String(event.seq)));
    const answerIds = new Set();
    const questionIds = new Set();
    for (const event of eventList) {
      if (!event.payload) continue;
      if (event.type === 'question_answered') {
        answerIds.add(String(event.payload.answerId || ''));
        questionIds.add(String(event.payload.questionId || ''));
      }
      if (event.type === 'question_asked') questionIds.add(String(event.payload.questionId || ''));
    }

    let baselineRecord = null;
    if (this.baselineService && project.currentBaseline) {
      baselineRecord = this.baselineService.readBaseline(pid, project.currentBaseline);
    }

    const requirements = [];
    const gaps = [];
    let sourceTotal = 0;
    let sourcePresent = 0;
    let acceptanceTotal = 0;
    let executableAcceptanceCount = 0;
    let sourceMissing = 0;
    let assumptionOpen = 0;

    const strict = (project.qualityMode || 'legacy') !== 'legacy';
    const confirmedAssumptionIds = new Set(asArray(ir.assumptions).filter((item) => ['confirmed', 'accepted', 'approved'].includes(text(item.status))).map((item) => item.id));
    const sourceStatus = (source, label) => {
      if (!source) {
        sourceMissing += 1;
        gaps.push({ id: `${label}-source`, level: strict ? 'fail' : 'warn', message: `${label} 没有 source 来源` });
        return 'missing';
      }
      if (!SOURCE_KINDS.has(source.kind)) {
        gaps.push({ id: `${label}-source-kind`, level: 'fail', message: `${label} 的 source.kind 非法：${source.kind}` });
        return 'invalid';
      }
      if (source.kind === 'unspecified') {
        sourceMissing += 1;
        gaps.push({ id: `${label}-source-unspecified`, level: 'warn', message: `${label} 的 source 未指定来源` });
        return 'missing';
      }
      if (source.kind === 'ai-assumed' && confirmedAssumptionIds.has(source.ref)) {
        return 'ok';
      }
      if (source.kind === 'ai-assumed') {
        assumptionOpen += 1;
        gaps.push({ id: `${label}-assumption`, level: 'warn', message: `${label} 是 AI 假设，需要确认`, evidence: source.quote || '' });
        return 'assumed';
      }
      if (source.kind === 'user-stated' || source.kind === 'question-answer') {
        const ref = source.ref;
        if (!ref) {
          gaps.push({ id: `${label}-source-ref`, level: 'warn', message: `${label} 缺少来源 ref` });
          return 'missing-ref';
        }
        const valid = seqSet.has(ref) || answerIds.has(ref) || questionIds.has(ref);
        if (!valid) {
          gaps.push({ id: `${label}-source-ref-missing`, level: strict ? 'fail' : 'warn', message: `${label} 的来源 ref 不存在：${ref}` });
          return 'unresolved';
        }
      }
      return 'ok';
    };

    for (const requirement of asArray(ir.requirements)) {
      if (requirement.status !== 'active') continue;
      sourceTotal += 1;
      const reqSource = sourceOf(requirement);
      const reqSourceStatus = sourceStatus(reqSource, requirement.id);
      if (reqSourceStatus === 'ok') sourcePresent += 1;
      const acceptanceRows = [];
      for (const acceptance of asArray(requirement.acceptance)) {
        acceptanceTotal += 1;
        const executable = acceptanceExecutable(acceptance);
        if (executable.executable) executableAcceptanceCount += 1;
        else {
          gaps.push({
            id: `${acceptance.id || requirement.id}-executable`,
            level: 'warn',
            message: `${requirement.id} 的验收 ${acceptance.id || ''} 没有可执行 assertion`,
            evidence: acceptance.then || acceptance.statement || '',
          });
        }
        acceptanceRows.push({
          id: acceptance.id,
          then: acceptance.then || acceptance.statement || '',
          executable: executable.executable,
          reason: executable.reason,
          assertion: executable.assertion || null,
        });
      }
      if (acceptanceRows.length < 2) {
        gaps.push({ id: `${requirement.id}-acceptance-depth`, level: 'warn', message: `${requirement.id} 只有 ${acceptanceRows.length} 条验收，建议至少 2 条（正常/异常）` });
      }
      requirements.push({
        id: requirement.id,
        title: requirement.title || '',
        statement: requirement.statement || '',
        source: reqSource,
        sourceStatus: reqSourceStatus,
        confirmed: baselineRecord && baselineRecord.requirementConfirmations
          ? baselineRecord.requirementConfirmations[requirement.id] || null
          : null,
        acceptance: acceptanceRows,
        executable: acceptanceRows.length > 0 && acceptanceRows.every((item) => item.executable),
        gaps: [],
      });
    }

    const nfr = asArray(ir.nfr);
    const nfrChecks = [
      { key: 'performance', label: '性能', present: dimensionPresent(nfr, ['性能', 'performance', '响应', '延迟']) },
      { key: 'security', label: '安全', present: dimensionPresent(nfr, ['安全', 'security', '隐私', '权限']) },
      { key: 'compatibility', label: '兼容性', present: dimensionPresent(nfr, ['兼容', 'compatibility', '浏览器', 'chrome']) },
      { key: 'availability', label: '可用性', present: dimensionPresent(nfr, ['可用', 'availability', '稳定性', '恢复']) },
    ];
    for (const item of nfrChecks) {
      if (!item.present) gaps.push({ id: `nfr-${item.key}`, level: 'warn', message: `缺少 ${item.label} 维度` });
    }
    if (!nfr.every((item) => text(item && item.verification))) {
      gaps.push({ id: 'nfr-verification', level: 'warn', message: '存在 NFR 没有 verification' });
    }

    const pendingQuestionId = project.clarification && project.clarification.pendingQuestionId;
    if (pendingQuestionId) gaps.push({ id: 'clarification-open', level: 'warn', message: `仍有未回答的澄清问题：${pendingQuestionId}`, evidence: pendingQuestionId });

    const assumptions = asArray(ir.assumptions);
    const openAssumptions = assumptions
      .filter((item) => ['open', 'pending', 'declared'].includes(text(item.status)))
      .map((item) => ({ id: item.id, statement: item.statement, status: item.status }));

    let baselineStatus = null;
    if (baselineRecord) {
      const baseline = baselineRecord;
      if (baseline) {
        const currentHash = stableHash(ir);
        baselineStatus = {
          version: baseline.version,
          hash: baseline.hash,
          currentHash,
          stale: baseline.hash !== currentHash,
          confirmed: Boolean(baseline.confirmedAt),
        };
        if (baselineStatus.stale) gaps.push({ id: 'baseline-stale', level: 'fail', message: `需求已变更，基线 ${baseline.version} 已过期` });
      }
    }

    const matrix = [
      { key: 'roles', label: '角色/权限', present: asArray(ir.roles).length > 0, count: asArray(ir.roles).length },
      { key: 'entities', label: '实体/字段', present: asArray(ir.entities).length > 0, count: asArray(ir.entities).length },
      { key: 'states', label: '状态/转场', present: asArray(ir.states).length > 0 && asArray(ir.transitions).length > 0, count: asArray(ir.transitions).length },
      { key: 'rules', label: '业务规则', present: asArray(ir.rules).length > 0, count: asArray(ir.rules).length },
      { key: 'requirements', label: '需求条目', present: requirements.length > 0, count: requirements.length },
      { key: 'source', label: '来源可追溯', present: sourceMissing === 0 && sourcePresent === sourceTotal, count: sourcePresent },
      { key: 'acceptance', label: '可执行验收', present: executableAcceptanceCount === acceptanceTotal && acceptanceTotal > 0, count: executableAcceptanceCount },
      { key: 'nfr', label: '非功能/NFR', present: nfrChecks.every((item) => item.present), count: nfr.length },
      { key: 'clarification', label: '澄清已关闭', present: !pendingQuestionId, count: pendingQuestionId ? 1 : 0 },
      { key: 'assumptions', label: '假设已显式化', present: openAssumptions.length === 0, count: openAssumptions.length },
    ];
    for (const item of matrix) {
      if (!item.present) gaps.push({ id: `matrix-${item.key}`, level: 'warn', message: `覆盖矩阵缺口：${item.label}` });
    }

    const hasAnySource = requirements.some((item) => Boolean(item.source));
    const hasAnyAssertion = requirements.some((item) => item.acceptance.some((acceptance) => Boolean(acceptance.assertion)));
    const legacy = project.qualityMode !== 'strict' && !hasAnySource && !hasAnyAssertion;
    if (legacy) {
      gaps.push({ id: 'legacy-ir', level: 'warn', message: '这是没有 provenance / assertion 的 legacy IR；质量分暂不评估，建议迁移' });
    }
    const failCount = gaps.filter((item) => item.level === 'fail').length;
    const warnCount = gaps.filter((item) => item.level === 'warn').length;
    const score = legacy ? null : Math.max(0, Math.round(100
      - (sourceTotal ? (sourceTotal - sourcePresent) * 8 : 0)
      - (acceptanceTotal ? (acceptanceTotal - executableAcceptanceCount) * 6 : 0)
      - nfrChecks.filter((item) => !item.present).length * 4
      - (baselineStatus && baselineStatus.stale ? 15 : 0)));

    return {
      schema: 'aisep-requirements-quality/1',
      projectId: pid,
      iteration: project.iteration || 1,
      ok: failCount === 0,
      legacy,
      score,
      summary: {
        requirements: requirements.length,
        sourceTotal,
        sourcePresent,
        sourceMissing,
        acceptanceTotal,
        acceptanceExecutable: executableAcceptanceCount,
        openAssumptions: openAssumptions.length,
        nfrDimensions: nfrChecks.filter((item) => item.present).length,
        failCount,
        warnCount,
        legacy,
      },
      matrix,
      nfrChecks,
      requirements,
      openAssumptions,
      baseline: baselineStatus,
      gaps,
    };
  }
}

export const REQUIREMENT_SOURCE_KINDS = [...SOURCE_KINDS];
