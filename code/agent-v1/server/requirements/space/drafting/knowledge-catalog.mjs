// space/drafting/knowledge-catalog.mjs — LLM 草稿可声明的工程知识模块目录。
//
// 只有 `module.marker.readback`（LLM-CONTRACT §2/§3）：声明“某字段必须持久化并可回看”
// 时，编译器自动补 fact.persist / fact.promised-later-observation 能力并生成具体模块实例；
// 实例的 rules 产生 readback（behavior）与 restart（system）义务，交由既有 closure 求值。
export const KNOWLEDGE_MODULES = Object.freeze({
  'module.marker.readback': Object.freeze({
    id: 'module.marker.readback',
    moduleId: 'knowledge.persisted-fact.readback',
    title: "Persistent fact readback",
    version: 'llm-draft/1',
    requires: Object.freeze([
      Object.freeze({kind: 'capability', capabilityKind: 'fact.persist', factBinding: 'F'}),
      Object.freeze({kind: 'capability', capabilityKind: 'fact.promised-later-observation', factBinding: 'F', audienceBinding: 'A'}),
    ]),
    rule: Object.freeze({
      id: 'rule.persisted-fact.readback',
      title: "Persistent facts require a read path and readback verification",
      produces: Object.freeze([
        Object.freeze({
          kind: 'observation',
          idSuffix: 'readback',
          targetPrefix: 'observe.fact.',
          targetSuffix: '.history',
          discharge: 'stable-read-path-plus-persist-and-readback-trace',
          targetStageId: 'stage.behavior',
        }),
        Object.freeze({
          kind: 'validation',
          idSuffix: 'restart',
          targetId: 'observe.system.persistence',
          discharge: 'executed-isolated-process-persist-restart-readback',
          targetStageId: 'stage.system-validation',
        }),
      ]),
    }),
    defaultAudience: 'audience.generated',
  }),
  // P0-2（P0-CONTRACT §3.2）：允许超出容量接受承诺时，需要未履约表示与履约政策决策。
  'module.resource.commitment': Object.freeze({
    id: 'module.resource.commitment',
    moduleId: 'knowledge.resource.commitment',
    title: "Resource commitments and physical conservation",
    version: 'llm-draft/1',
    requires: Object.freeze([
      Object.freeze({kind: 'capability', capabilityKind: 'commitment.accept', targetBinding: 'C'}),
      Object.freeze({kind: 'capability', capabilityKind: 'resource.consume', targetBinding: 'R'}),
    ]),
    rule: Object.freeze({
      id: 'rule.resource.commitment',
      title: "Accepting commitments beyond capacity requires an outstanding-commitment representation and a fulfillment-policy decision at the behavior stage",
      produces: Object.freeze([
        Object.freeze({kind: 'decision', idSuffix: 'commitment-decision', discharge: 'explicit-fulfillment-policy-confirmation', targetStageId: 'stage.behavior'}),
        Object.freeze({kind: 'structure', idSuffix: 'outstanding-representation', discharge: 'committed-outstanding-representation-in-all-valid-candidates', targetStageId: 'stage.behavior'}),
      ]),
    }),
  }),
});

/** `hole.borrowLimit` → `borrow-limit`；资源模块用洞 slug 生成义务 ID。 */
export function knowledgeHoleSlug(holeId) {
  return knowledgeFactSlug(holeId).replace(/^hole-/, '');
}

const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

/** `field.book.overdue` → `book-overdue`；确定性、安全 ID 字符集。 */
export function knowledgeFactSlug(factField) {
  let value = String(factField ?? '');
  if (value.startsWith('field.')) value = value.slice('field.'.length);
  value = value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return value || 'fact';
}

/** 自动补出的能力 ID（保证与草稿已有能力不冲突由调用方按 id 去重）。 */
export function knowledgeCapabilityIds(factSlug) {
  return {
    persist: `capability.fact.persist.${factSlug}`,
    laterObservation: `capability.fact.later-observation.${factSlug}`,
  };
}

export function knowledgeObligationIds(factSlug) {
  return {
    readback: `obligation.fact.${factSlug}.readback`,
    restart: `obligation.fact.${factSlug}.restart`,
  };
}

export function knowledgeObserverIds(factSlug) {
  return {
    history: `observe.fact.${factSlug}.history`,
    persistence: 'observe.system.persistence',
  };
}

/**
 * 生成具体的知识模块实例与自动能力（LLM-CONTRACT §3）。
 * 多个 knowledge 条目聚合到同一个固定 ID 的实例中（绑定名 F/A 或 F1/A1…），
 * 保持“每字段 readback/restart 义务”仍然一一对应。
 * @param {{knowledge?: array}} draft
 * @param {{sources?: array, fields?: Map}} context
 */
export function buildKnowledgeInstances(draft, context = {}) {
  const warnings = [];
  const instances = [];
  const capabilities = [];
  const knowledge = Array.isArray(draft?.knowledge) ? draft.knowledge : [];
  if (!knowledge.length) return {instances, capabilities, warnings};
  const sourceIds = (Array.isArray(context.sources) ? context.sources : []).map(source => source.id);
  const fields = context.fields instanceof Map ? context.fields : new Map();
  const capabilityIndex = context.capabilities instanceof Map ? context.capabilities : new Map();
  const markerEntries = [];
  const resourceEntries = [];
  for (const entry of knowledge) {
    const module = KNOWLEDGE_MODULES[entry.module];
    if (!module) {
      warnings.push({code: 'DRAFT_UNKNOWN_KNOWLEDGE_MODULE', message: `Knowledge module ${String(entry.module)} is not registered; the draft knowledge declaration was ignored`, path: '/knowledge'});
      continue;
    }
    if (entry.module === 'module.marker.readback') {
      if (!fields.has(entry.factField)) {
        warnings.push({code: 'DRAFT_KNOWLEDGE_FIELD_UNKNOWN', message: `The field in the knowledge declaration ${String(entry.factField)} does not exist; the declaration was ignored`, path: '/knowledge'});
        continue;
      }
      markerEntries.push({module, factField: entry.factField, audience: entry.audience ?? module.defaultAudience, factSlug: knowledgeFactSlug(entry.factField)});
      const ids = knowledgeCapabilityIds(knowledgeFactSlug(entry.factField));
      capabilities.push({id: ids.persist, kind: 'fact.persist', fact: entry.factField, basis: [...sourceIds]});
      capabilities.push({id: ids.laterObservation, kind: 'fact.promised-later-observation', fact: entry.factField, audience: entry.audience ?? module.defaultAudience, basis: [...sourceIds]});
      continue;
    }
    // module.resource.commitment
    const commitmentCapability = capabilityIndex.get(entry.commitmentCapabilityId);
    const resourceCapability = capabilityIndex.get(entry.resourceCapabilityId);
    if (!commitmentCapability || !resourceCapability) {
      warnings.push({code: 'DRAFT_KNOWLEDGE_CAPABILITY_UNKNOWN', message: `The capabilities in the resource-commitment knowledge declaration ${String(entry.commitmentCapabilityId)} / ${String(entry.resourceCapabilityId)} does not exist; the declaration was ignored`, path: '/knowledge'});
      continue;
    }
    resourceEntries.push({
      module,
      holeId: entry.holeId,
      holeSlug: knowledgeHoleSlug(entry.holeId),
      commitmentTargetId: commitmentCapability.targetId ?? entry.commitmentCapabilityId,
      resourceTargetId: resourceCapability.targetId ?? entry.resourceCapabilityId,
    });
  }
  if (!markerEntries.length && !resourceEntries.length) return {instances, capabilities, warnings};

  if (markerEntries.length) {
    if (markerEntries.length > 1) warnings.push({code: 'DRAFT_KNOWLEDGE_AGGREGATED', message: `The draft declares ${markerEntries.length} persistent facts, aggregated into one knowledge-module instance (bindings F1/A1...)`, path: '/knowledge'});
    const single = markerEntries.length === 1;
    const bindings = {};
    const requires = [];
    const produces = [];
    for (const [index, entry] of markerEntries.entries()) {
      const suffix = single ? '' : String(index + 1);
      const factBinding = `F${suffix}`;
      const audienceBinding = `A${suffix}`;
      const ids = knowledgeObligationIds(entry.factSlug);
      const observerIds = knowledgeObserverIds(entry.factSlug);
      bindings[factBinding] = entry.factField;
      bindings[audienceBinding] = entry.audience;
      requires.push({kind: 'capability', capabilityKind: 'fact.persist', factBinding});
      requires.push({kind: 'capability', capabilityKind: 'fact.promised-later-observation', factBinding, audienceBinding});
      produces.push({
        kind: 'observation',
        id: ids.readback,
        targetId: observerIds.history,
        discharge: 'stable-read-path-plus-persist-and-readback-trace',
        targetStageId: 'stage.behavior',
      });
      produces.push({
        kind: 'validation',
        id: ids.restart,
        targetId: 'observe.system.persistence',
        discharge: 'executed-isolated-process-persist-restart-readback',
        targetStageId: 'stage.system-validation',
      });
    }
    const module = markerEntries[0].module;
    instances.push({
      id: module.id,
      moduleId: module.moduleId,
      title: module.title,
      version: module.version,
      sourceRefs: [...sourceIds],
      bindings,
      requires,
      rules: [{
        id: module.rule.id,
        title: module.rule.title,
        produces,
      }],
    });
  }

  // P0-2：每个 module.resource.commitment 声明生成一个具体实例与两条义务。
  const usedInstanceIds = new Set(['module.marker.readback', ...markerEntries.map(() => 'module.marker.readback')]);
  const usedObligationIds = new Set(instances.flatMap(instance => instance.rules.flatMap(rule => rule.produces.map(produce => produce.id))));
  resourceEntries.forEach((entry, index) => {
    const module = entry.module;
    let instanceId = resourceEntries.length === 1 ? 'module.resource.commitment' : `module.resource.commitment.${entry.holeSlug}`;
    while (usedInstanceIds.has(instanceId)) instanceId = `${instanceId}-${index + 2}`;
    usedInstanceIds.add(instanceId);
    const produces = [];
    for (const template of module.rule.produces) {
      let obligationId = `obligation.${entry.holeSlug}.${template.idSuffix}`;
      while (usedObligationIds.has(obligationId)) obligationId = `${obligationId}-${index + 2}`;
      usedObligationIds.add(obligationId);
      produces.push({
        kind: template.kind,
        id: obligationId,
        targetId: entry.holeId,
        discharge: template.discharge,
        targetStageId: template.targetStageId,
      });
    }
    instances.push({
      id: instanceId,
      moduleId: module.moduleId,
      title: module.title,
      version: module.version,
      sourceRefs: [...sourceIds],
      bindings: {C: entry.commitmentTargetId, R: entry.resourceTargetId},
      requires: [
        {kind: 'capability', capabilityKind: 'commitment.accept', targetBinding: 'C'},
        {kind: 'capability', capabilityKind: 'resource.consume', targetBinding: 'R'},
      ],
      rules: [{id: module.rule.id, title: module.rule.title, produces}],
    });
  });
  return {instances, capabilities, warnings};
}

/**
 * 每个持久事实生成的观察者（§3 observers 第 4 条）：
 * - `observe.fact.<factSlug>.history`（trajectory：每步后字段值 + 最终值）
 * - `observe.system.persistence`（system-validation：仅 persistence-readback，只生成一次）
 * @param {{knowledge?: array}} draft
 * @param {{trajectoryId: string, steps: array, fieldIds: array}} context
 */
export function buildKnowledgeObservers(draft, {trajectoryId, steps = [], fieldIds = [], canonicalNarrative = false} = {}) {
  const knowledge = Array.isArray(draft?.knowledge) ? draft.knowledge : [];
  if (!knowledge.length) return [];
  const observers = [];
  const registered = new Set();
  const stepSlug = id => {
    let value = String(id);
    if (value.startsWith('step.')) value = value.slice('step.'.length);
    return value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'step';
  };
  const seen = new Set();
  for (const entry of knowledge) {
    if (!KNOWLEDGE_MODULES[entry.module] || !entry.factField) continue;
    const factSlug = knowledgeFactSlug(entry.factField);
    if (seen.has(factSlug)) continue;
    seen.add(factSlug);
    const observerIds = knowledgeObserverIds(factSlug);
    const observes = steps.map(step => ({stepId: step.id, source: 'field', fieldId: entry.factField, as: `${stepSlug(step.id)}.fact`}));
    const last = steps[steps.length - 1];
    if (last) observes.push({stepId: last.id, source: 'field', fieldId: entry.factField, as: 'final.fact'});
    observers.push({
      id: observerIds.history,
      kind: 'trajectory',
      title: canonicalNarrative ? `Persistent fact history: ${entry.factField}` : `Persistent fact history: ${entry.factField}`,
      includeIn: ['stage.behavior'],
      projection: {kind: 'trajectory', trajectoryId, queryIds: [], observes},
    });
    if (!registered.has(observerIds.persistence)) {
      registered.add(observerIds.persistence);
      observers.push({
        id: observerIds.persistence,
        kind: 'system-validation',
        title: canonicalNarrative ? 'Persistence readback verification' : "Persistence readback verification",
        includeIn: ['stage.system-validation'],
        projection: {kind: 'system-validation', trajectoryId, checks: ['persistence-readback']},
      });
    }
  }
  // 保留稳定顺序：history 观察者按 knowledge 声明序，persistence 在其后。
  observers.sort((left, right) => compareUnits(left.id, right.id));
  void fieldIds;
  return observers;
}
