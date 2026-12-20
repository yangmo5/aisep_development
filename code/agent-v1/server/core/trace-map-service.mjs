// server/core/trace-map-service.mjs
// 派生追溯 Map：REQ ↔ RIL 节点 ↔ UseCase ↔ Gate ↔ Runtime。
// 只读、可重建；不引入第二份需求/设计事实源。

import path from 'node:path';

import { readJsonFile } from '../store.mjs';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeId(value) {
  return String(value || '').trim();
}

export class TraceMapService {
  constructor({ store, requirementsService, baselineService = null }) {
    if (!store) throw new Error('TraceMapService 需要 store');
    if (!requirementsService) throw new Error('TraceMapService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
    this.baselineService = baselineService;
  }

  loadJson(pid, name) {
    return readJsonFile(path.join(this.store.projectDir(pid), name), null);
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const view = this.requirementsService.readView(pid);
    const ir = view.ir;
    const compile = this.store.findLatestCompile(pid);
    const compileRecord = compile && compile.record ? compile.record : null;
    const nodeIndex = compileRecord && compileRecord.nodeIndex ? compileRecord.nodeIndex : {};
    const usecaseDoc = this.loadJson(pid, 'usecases.json');
    const usecases = asArray(usecaseDoc && usecaseDoc.usecases);
    const review = this.loadJson(pid, 'requirements-review.json');
    const runtime = this.loadJson(pid, 'runtime-verification.json');
    const revision = project.previewRevision || (project.revisions && project.revisions[0] && project.revisions[0].revision) || null;
    const baseline = this.baselineService && project.currentBaseline
      ? this.baselineService.readBaseline(pid, project.currentBaseline)
      : null;

    const irRequirements = ir && Array.isArray(ir.requirements) && ir.requirements.length
      ? ir.requirements.map((item) => ({
          id: item.id,
          title: item.title || '',
          text: item.statement || item.title || '',
          acceptance: asArray(item.acceptance).length,
          actors: asArray(item.actors),
          entity: item.entity || null,
          rules: asArray(item.rules),
          transitions: asArray(item.transitions),
        }))
      : view.requirements.map((item) => ({
          id: item.id,
          title: item.text || '',
          text: item.text || '',
          acceptance: view.structure && view.structure.items && view.structure.items[item.id]
            ? (view.structure.items[item.id].criteria ? 1 : 0)
            : 0,
          actors: [],
        }));

    const ruleMap = new Map((ir && Array.isArray(ir.rules) ? ir.rules : []).map((rule) => [rule.id, rule]));
    const transitionMap = new Map((ir && Array.isArray(ir.transitions) ? ir.transitions : []).map((transition) => [transition.id, transition]));
    const entityMap = new Map((ir && Array.isArray(ir.entities) ? ir.entities : []).map((entity) => [entity.id, entity]));
    const gateByReq = new Map();
    if (review && Array.isArray(review.requirements)) {
      for (const item of review.requirements) {
        if (item && item.id) gateByReq.set(item.id, item.gate || 'pending');
      }
    }
    const runtimeByUseCase = new Map();
    const runtimeUseCases = asArray(runtime && runtime.usecases);
    for (const item of runtimeUseCases) {
      if (item && (item.usecaseId || item.id)) runtimeByUseCase.set(item.usecaseId || item.id, item);
    }

    const rows = irRequirements.map((req) => {
      const nodes = Object.values(nodeIndex)
        .filter((node) => node && Array.isArray(node.refs) && node.refs.includes(req.id))
        .map((node) => ({ id: node.id, type: node.type, page: node.page || null, path: node.path || null }));
      const relatedUseCases = usecases
        .filter((item) => item && Array.isArray(item.reqRefs) && item.reqRefs.includes(req.id))
        .map((item) => ({
          id: item.id,
          title: item.title || '',
          steps: asArray(item.steps).length,
          runtime: runtimeByUseCase.get(item.id) || null,
        }));
      const gate = gateByReq.get(req.id) || null;
      const runtimeOk = relatedUseCases.length > 0
        ? relatedUseCases.every((item) => item.runtime && item.runtime.ok === true)
        : null;
      const gaps = [];
      if (!nodes.length) gaps.push('prototype');
      if (!relatedUseCases.length) gaps.push('usecase');
      if (gate === 'fail') gaps.push('gate');
      if (relatedUseCases.length && relatedUseCases.some((item) => !item.runtime)) gaps.push('runtime');
      if (relatedUseCases.length && relatedUseCases.some((item) => item.runtime && item.runtime.ok === false)) gaps.push('runtime-failed');
      return {
        id: req.id,
        title: req.title || req.text,
        acceptance: req.acceptance,
        actors: req.actors,
        design: {
          entity: req.entity ? (entityMap.get(req.entity) ? { id: req.entity, name: entityMap.get(req.entity).name || '' } : { id: req.entity, name: '' }) : null,
          fields: req.entity && entityMap.get(req.entity) ? (entityMap.get(req.entity).fields || []).map((field) => ({ id: field.id, name: field.name || '' })) : [],
          rules: (req.rules || []).map((id) => (ruleMap.get(id) ? { id, statement: ruleMap.get(id).statement || '' } : { id, statement: '' })),
          transitions: (req.transitions || []).map((id) => (transitionMap.get(id) ? { id, from: transitionMap.get(id).from, to: transitionMap.get(id).to, action: transitionMap.get(id).action || '' } : { id })),
          pages: [...new Set(nodes.map((node) => node.page).filter(Boolean))],
        },
        prototype: { covered: nodes.length > 0, nodes },
        usecases: relatedUseCases,
        gate,
        runtimeOk,
        gaps,
        status: gaps.length ? 'gap' : 'covered',
      };
    });

    const summary = {
      requirements: rows.length,
      covered: rows.filter((row) => row.status === 'covered').length,
      gaps: rows.filter((row) => row.status === 'gap').length,
      prototypeCovered: rows.filter((row) => row.prototype.covered).length,
      usecaseCovered: rows.filter((row) => row.usecases.length > 0).length,
      gateCovered: rows.filter((row) => row.gate && row.gate !== 'fail').length,
      runtimeCovered: rows.filter((row) => row.runtimeOk === true).length,
    };

    return {
      schema: 'aisep-trace-map/1',
      projectId: pid,
      iteration: project.iteration || 1,
      stage: project.stage || 'P1.1',
      stageName: project.stageName || 'Requirements intake',
      baseline: project.currentBaseline || null,
      baselineConfirmed: Boolean(baseline && baseline.confirmedAt),
      revision,
      buildHash: compileRecord ? compileRecord.buildHash || null : null,
      gateStatus: review ? review.gate || null : null,
      runtimeOk: runtime ? runtime.ok === true : null,
      requirements: rows,
      summary,
      generatedAt: new Date().toISOString(),
    };
  }
}
