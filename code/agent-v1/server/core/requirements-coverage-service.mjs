// server/core/requirements-coverage-service.mjs
// 澄清覆盖矩阵：把“问过几个问题”变成可检查的需求维度覆盖状态。
// 只读派生；供需求质量 UI、strict 基线、门禁使用。

const CORE_DIMENSIONS = ['scope', 'roles', 'entities', 'states', 'rules', 'requirements', 'acceptance'];
const NFR_KEYS = [
  { key: 'performance', label: '性能', terms: ['性能', 'performance', '响应', '延迟'] },
  { key: 'security', label: '安全', terms: ['安全', 'security', '隐私', '权限'] },
  { key: 'compatibility', label: '兼容性', terms: ['兼容', 'compatibility', '浏览器', 'chrome'] },
  { key: 'availability', label: '可用性', terms: ['可用', 'availability', '稳定性', '恢复'] },
];

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function dimension(key, label, status, count, question, detail = '') {
  return { key, label, status, count, question, detail };
}

function nfrPresent(nfr, terms) {
  return asArray(nfr).some((item) => {
    const value = `${text(item && item.dimension)} ${text(item && item.statement)}`.toLowerCase();
    return terms.some((term) => value.includes(term));
  });
}

export class RequirementsCoverageService {
  constructor({ store, requirementsService }) {
    if (!store) throw new Error('RequirementsCoverageService 需要 store');
    if (!requirementsService) throw new Error('RequirementsCoverageService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const ir = this.requirementsService.readIR(pid);
    const pendingQuestionId = project.clarification && project.clarification.pendingQuestionId;
    const questions = [];
    const dimensions = [];
    const add = (item) => {
      dimensions.push(item);
      if (item.status !== 'covered' && item.question) {
        questions.push({ id: item.key, dimension: item.label, question: item.question });
      }
    };

    if (!ir) {
      for (const [key, label, question] of [
        ['scope', '范围/不做', '这个系统要做什么、明确不做什么？'],
        ['roles', '角色/权限', '谁使用这个系统？每个角色能做什么、不能做什么？'],
        ['entities', '实体/字段', '核心业务对象是什么？关键字段有哪些？'],
        ['states', '状态/转场', '业务对象有哪些状态？如何流转？'],
        ['rules', '业务规则', '有哪些校验、审批、限制或例外？'],
        ['requirements', '需求条目', '把用户要求整理成哪些可验收的需求？'],
        ['acceptance', '验收', '每条需求怎样才算完成？'],
        ['nfr', '非功能/NFR', '性能、安全、兼容性、可用性有什么要求？'],
      ]) {
        add(dimension(key, label, 'missing', 0, question));
      }
      return {
        schema: 'aisep-requirements-coverage/1',
        projectId: pid,
        ok: false,
        dimensions,
        questions: questions.slice(0, 8),
        openDecisions: pendingQuestionId ? [{ kind: 'open-question', id: pendingQuestionId, statement: '仍有未回答的澄清问题' }] : [],
        summary: { covered: 0, partial: 0, missing: dimensions.length, open: 0, requiredMissing: CORE_DIMENSIONS.slice(), coreCovered: false, openDecisions: 0 },
        score: 0,
      };
    }

    const scope = asArray(ir.project && ir.project.scope).filter(Boolean);
    add(dimension('scope', '范围/不做', scope.length ? 'covered' : 'missing', scope.length, '这个系统要做什么、明确不做什么？'));
    const roles = asArray(ir.roles);
    const rolesMissing = roles.filter((role) => !asArray(role.permissions).length).length;
    add(dimension('roles', '角色/权限', roles.length === 0 ? 'missing' : rolesMissing ? 'partial' : 'covered', roles.length, '每个角色分别能做什么、不能做什么？', rolesMissing ? `${rolesMissing} 个角色没有权限清单` : ''));
    const entities = asArray(ir.entities);
    const entitiesMissing = entities.filter((entity) => !asArray(entity.fields).length).length;
    add(dimension('entities', '实体/字段', entities.length === 0 ? 'missing' : entitiesMissing ? 'partial' : 'covered', entities.length, '核心业务对象有哪些关键字段、必填和类型？', entitiesMissing ? `${entitiesMissing} 个实体没有字段` : ''));
    const states = asArray(ir.states);
    const transitions = asArray(ir.transitions);
    add(dimension('states', '状态/转场', states.length && transitions.length ? 'covered' : states.length ? 'partial' : 'missing', transitions.length, '业务对象有哪些状态？谁能触发什么转场？'));
    const rules = asArray(ir.rules);
    add(dimension('rules', '业务规则', rules.length ? 'covered' : 'missing', rules.length, '有哪些校验、审批、限制或例外？'));
    const requirements = asArray(ir.requirements).filter((item) => item.status === 'active');
    add(dimension('requirements', '需求条目', requirements.length ? 'covered' : 'missing', requirements.length, '把用户要求整理成哪些可验收的需求？'));
    const noAcceptance = requirements.filter((item) => !asArray(item.acceptance).length).length;
    add(dimension('acceptance', '验收', requirements.length && !noAcceptance ? 'covered' : requirements.length ? 'partial' : 'missing', requirements.length - noAcceptance, '每条需求怎样才算完成？', noAcceptance ? `${noAcceptance} 条需求没有验收` : ''));
    const nfr = asArray(ir.nfr);
    const nfrMissing = NFR_KEYS.filter((item) => !nfrPresent(nfr, item.terms));
    add(dimension('nfr', '非功能/NFR', nfrMissing.length === 0 ? 'covered' : nfr.length ? 'partial' : 'missing', NFR_KEYS.length - nfrMissing.length, '性能、安全、兼容性、可用性有什么要求？', nfrMissing.map((item) => item.label).join('、') + (nfrMissing.length ? ' 未覆盖' : '')));

    const assumptions = asArray(ir.assumptions);
    const confirmedAssumptionIds = new Set(assumptions.filter((item) => ['confirmed', 'accepted', 'approved'].includes(text(item.status))).map((item) => item.id));
    const assumedSources = requirements
      .filter((item) => item.source && item.source.kind === 'ai-assumed' && !confirmedAssumptionIds.has(item.source.ref))
      .map((item) => ({ kind: 'ai-assumed', id: item.id, statement: item.title || item.statement || '' }));
    const openDecisions = [
      ...assumptions
        .filter((item) => ['open', 'pending', 'declared'].includes(text(item.status)))
        .map((item) => ({ kind: 'assumption', id: item.id, statement: item.statement || '' })),
      ...assumedSources,
      ...(pendingQuestionId ? [{ kind: 'open-question', id: String(pendingQuestionId), statement: '仍有未回答的澄清问题' }] : []),
    ];

    const summary = {
      covered: dimensions.filter((item) => item.status === 'covered').length,
      partial: dimensions.filter((item) => item.status === 'partial').length,
      missing: dimensions.filter((item) => item.status === 'missing').length,
      open: pendingQuestionId ? 1 : 0,
      requiredMissing: dimensions.filter((item) => CORE_DIMENSIONS.includes(item.key) && item.status !== 'covered').map((item) => item.key),
      coreCovered: dimensions.filter((item) => CORE_DIMENSIONS.includes(item.key)).every((item) => item.status === 'covered'),
      openDecisions: openDecisions.length,
    };
    const coreCount = CORE_DIMENSIONS.length;
    const coreCovered = dimensions.filter((item) => CORE_DIMENSIONS.includes(item.key) && item.status === 'covered').length;
    const score = Math.round((coreCovered / coreCount) * 100);

    return {
      schema: 'aisep-requirements-coverage/1',
      projectId: pid,
      iteration: project.iteration || 1,
      ok: summary.coreCovered && summary.openDecisions === 0,
      qualityMode: project.qualityMode || 'legacy',
      dimensions,
      questions: questions.slice(0, 8),
      openDecisions,
      summary,
      score,
      generatedAt: new Date().toISOString(),
    };
  }
}

export const REQUIREMENT_CORE_DIMENSIONS = CORE_DIMENSIONS;
