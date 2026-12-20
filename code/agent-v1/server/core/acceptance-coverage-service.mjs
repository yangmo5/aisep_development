// server/core/acceptance-coverage-service.mjs
// acceptance → UseCase/step assert 覆盖：证明每条可执行验收有没有被用例步骤接住。
import path from 'node:path';

import { readJsonFile } from '../store.mjs';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function norm(value) {
  return text(value).toLowerCase().replace(/\s+/g, '');
}

function targetKey(value) {
  return norm(value)
    .replace(/^data-?guide=?/, '')
    .replace(/^.*[.\/]/, '')
    .replace(/^#/, '');
}

function assertMatches(acceptance, step, usecase) {
  const assertion = acceptance && acceptance.assertion && typeof acceptance.assertion === 'object' ? acceptance.assertion : null;
  if (!assertion) return { status: 'no-assertion', exact: false };
  // 文本断言的「字面期望」可能写在 assertion.expected，也可能只写在 acceptance.then / statement 里
  //（例如 expected=「显示空状态提示文案」而 then=「显示空状态提示「暂无借用记录」」）。
  // 只用 expected 比对会把这类验收永久判成 heuristic，闭环就再也到不了 verified。
  const expectedCorpus = [assertion.expected, acceptance.then, acceptance.statement]
    .map(norm)
    .filter(Boolean)
    .join('|');
  const textContains = (value) => {
    const contains = norm(value);
    // 至少 2 个字符，避免单字/空串造成假命中；要求字面文本出现在验收期望语料里。
    return contains.length >= 2 && expectedCorpus.includes(contains);
  };
  const isStructuralSmoke = usecase.kind === 'structural-smoke' || (usecase.planner === true && usecase.kind !== 'planner-business');
  const isHeuristicBusiness = usecase.kind === 'planner-business' || usecase.confidence === 'heuristic';
  if (Array.isArray(usecase.acceptanceRefs) && usecase.acceptanceRefs.includes(acceptance.id)) {
    if (isStructuralSmoke) return { status: 'weak', exact: false, reason: 'planner-structural-smoke' };
    if (isHeuristicBusiness) {
      const assertionTargets = [assertion.target, assertion.selector].map(targetKey).filter(Boolean);
      const linked = (usecase.steps || []).some((step) => {
        if (!step || !step.assert) return false;
        const stepTargets = [step.assert.target, step.targetNodeId].map(targetKey).filter(Boolean);
        return assertionTargets.some((target) => stepTargets.some((other) => target === other || target.includes(other) || other.includes(target)));
      });
      if (linked) {
        const textLinked = (usecase.steps || []).some((item) => {
          if (!item || !item.assert) return false;
          const stepTargets = [item.assert.target, item.targetNodeId].map(targetKey).filter(Boolean);
          const targetLinked = assertionTargets.some((target) => stepTargets.some((other) => target === other || target.includes(other) || other.includes(target)));
          return targetLinked && textContains(item.assert.contains || item.assert.value || '');
        });
        if (textLinked) return { status: 'mapped', exact: true, reason: 'planner-text-linked' };
      }
      return { status: 'heuristic', exact: false, reason: 'planner-assertion-linked' };
    }
    return { status: 'mapped', exact: true, reason: 'acceptanceRefs' };
  }
  const stepAssert = step && step.assert && typeof step.assert === 'object' ? step.assert : null;
  if (!stepAssert) return { status: 'weak', exact: false, reason: 'step-without-assert' };
  const assertionTargets = [assertion.target, assertion.selector].map(targetKey).filter(Boolean);
  const stepTargets = [step.targetNodeId, stepAssert.target].map(targetKey).filter(Boolean);
  const targetHit = assertionTargets.some((target) => stepTargets.some((other) => target === other || target.includes(other) || other.includes(target)));
  const assertionExpected = [assertion.expected, acceptance.then, acceptance.statement].map(norm).filter(Boolean);
  const stepExpected = [stepAssert.value, stepAssert.contains].map(norm).filter((value) => value.length >= 2);
  const expectedHit = assertionExpected.some((value) => stepExpected.some((other) => value === other || value.includes(other) || other.includes(value)));
  if (targetHit || expectedHit) return { status: 'mapped', exact: true, reason: targetHit ? 'target' : 'expected' };
  return { status: 'weak', exact: false, reason: 'assert-not-linked' };
}

export class AcceptanceCoverageService {
  constructor({ store, requirementsService }) {
    if (!store) throw new Error('AcceptanceCoverageService 需要 store');
    if (!requirementsService) throw new Error('AcceptanceCoverageService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const ir = this.requirementsService.readIR(pid);
    const usecaseDoc = readJsonFile(path.join(this.store.projectDir(pid), 'usecases.json'), null);
    const usecases = asArray(usecaseDoc && usecaseDoc.usecases);
    const rows = [];
    const gaps = [];
    let total = 0;
    let mapped = 0;
    let heuristic = 0;
    let weak = 0;
    let missing = 0;

    for (const requirement of asArray(ir && ir.requirements)) {
      if (requirement.status !== 'active') continue;
      const acceptanceRows = [];
      for (const acceptance of asArray(requirement.acceptance)) {
        total += 1;
        const relatedUsecases = usecases.filter((usecase) => asArray(usecase.reqRefs).includes(requirement.id));
        let best = null;
        const rank = { mapped: 3, heuristic: 2, weak: 1 };
        for (const usecase of relatedUsecases) {
          for (const step of asArray(usecase.steps)) {
            const match = assertMatches(acceptance, step, usecase);
            if (!best || (rank[match.status] || 0) > (rank[best.match.status] || 0)) {
              best = { usecaseId: usecase.id, step: step.n, match };
            }
            if (match.status === 'mapped') break;
          }
          if (best && best.match.status === 'mapped') break;
        }
        let status = 'missing';
        if (!acceptance.assertion) status = 'no-assertion';
        else if (best && best.match.exact) status = 'mapped';
        else if (best && best.match.status === 'heuristic') status = 'heuristic';
        else if (best) status = 'weak';
        if (status === 'mapped') mapped += 1;
        else if (status === 'heuristic') heuristic += 1;
        else if (status === 'weak') weak += 1;
        else missing += 1;
        if (status !== 'mapped') {
          gaps.push({
            id: `${requirement.id}/${acceptance.id}`,
            level: status === 'missing' || status === 'no-assertion' ? 'fail' : 'warn',
            reqId: requirement.id,
            acceptanceId: acceptance.id,
            status,
            message: `${requirement.id}/${acceptance.id} 验收${status === 'heuristic' ? '只有启发式映射' : status === 'weak' ? '只有弱映射' : status === 'no-assertion' ? '没有 assertion' : '没有对应用例步骤'}`,
            assertion: acceptance.assertion || null,
          });
        }
        acceptanceRows.push({
          id: acceptance.id,
          when: acceptance.when || '',
          then: acceptance.then || acceptance.statement || '',
          assertion: acceptance.assertion || null,
          status,
          usecase: best ? { id: best.usecaseId, step: best.step, reason: best.match.reason } : null,
          relatedUsecases: relatedUsecases.map((item) => item.id),
        });
      }
      rows.push({
        id: requirement.id,
        title: requirement.title || '',
        acceptance: acceptanceRows,
        mapped: acceptanceRows.filter((item) => item.status === 'mapped').length,
        heuristic: acceptanceRows.filter((item) => item.status === 'heuristic').length,
        total: acceptanceRows.length,
      });
    }

    return {
      schema: 'aisep-acceptance-coverage/1',
      projectId: pid,
      iteration: project.iteration || 1,
      usecases: usecases.length,
      requirements: rows,
      gaps,
      summary: {
        acceptanceTotal: total,
        mapped,
        heuristic,
        weak,
        missing,
        coverageRate: total ? Math.round((mapped / total) * 100) : 0,
      },
      generatedAt: new Date().toISOString(),
    };
  }
}
