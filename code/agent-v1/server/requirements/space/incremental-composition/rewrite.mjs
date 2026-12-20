import {list, indexed, modelCollections, rewriteValueType, union} from './bindings.mjs';

// Rewrite only AST references. Record member names, lexical names and literal payloads are local data.
const children = {
  all: ['args'], any: ['args'], compare: ['left', 'right'], arithmetic: ['left', 'right'], concat: ['left', 'right'],
  in: ['arg', 'options'], if: ['condition', 'then', 'else'], required: ['arg'], not: ['arg'], nonBlank: ['arg'], textLength: ['arg'], isDate: ['arg'], calendarDay: ['arg'], text: ['parts'],
  textMatch: ['text', 'pattern'], list: ['items'], get: ['record'], map: ['collection', 'value'],
  filter: ['collection', 'predicate'], every: ['collection', 'predicate'], some: ['collection', 'predicate'],
  count: ['collection'], sum: ['collection'], only: ['collection'],
};

export function rewriteSlice(slice, {id, object, bound, stage, scopeId}) {
  const holes = indexed(slice.holes);
  const sharedFields = bound('field');
  const sourceObligationRef = value => {
    if (value === slice.scope.id) return scopeId;
    if (holes.has(value)) return id('hole', value);
    if (slice.trajectories.some(item => item.id === value)) return id('trajectory', value);
    return object(value);
  };
  const refs = (kind, values) => values.map(value => id(kind, value));
  const set = (entry, key, fn) => { if (Object.hasOwn(entry, key)) entry[key] = fn(entry[key]); };
  const rename = (entry, kind, key = 'id') => set(entry, key, value => id(kind, value));
  const renameList = (entry, key, kind) => set(entry, key, values => refs(kind, values));
  const basis = entry => renameList(entry, 'basis', 'source');
  const sources = entry => renameList(entry, 'sourceRefs', 'source');
  const stageRef = (entry, key = 'targetStageId') => set(entry, key, stage);
  const keys = (record, keyFn, valueFn = value => value) => Object.fromEntries(
    Object.entries(record).map(([key, value]) => [keyFn(key), valueFn(value)]));
  const identity = value => value;
  const declarationType = entry => rewriteValueType(entry.valueType, id);
  const expression = (node, input = identity) => {
    if (!node) return node;
    rewriteValueType(node.valueType, id);
    rewriteValueType(node.elementType, id);
    switch (node.op) {
      case 'field': node.id = input(node.id) ?? object(node.id); break;
      case 'hasRole': rename(node, 'role', 'roleId'); break;
      case 'slot': rename(node, 'slot', 'name'); break;
      case 'record': node.fields = keys(node.fields, identity, child => expression(child, input)); break;
      default:
        for (const key of children[node.op] ?? []) {
          node[key] = Array.isArray(node[key]) ? node[key].map(child => expression(child, input)) : expression(node[key], input);
        }
    }
    return node;
  };
  const field = idValue => id('field', idValue);
  const actionInput = idValue => id('action-input', idValue);
  const queryInput = idValue => id('query-input', idValue);
  const expressionField = (node, input = () => undefined) => expression(node, input);
  const combinedActionInputs = new Map();
  const combinedQueryInputs = new Map();
  for (const model of [slice.base.model, ...slice.fragments.map(fragment => fragment.model)]) {
    for (const [collection, table] of [['actions', combinedActionInputs], ['queries', combinedQueryInputs]]) {
      for (const declaration of list(model[collection])) {
        const previous = table.get(declaration.id) ?? [];
        table.set(declaration.id, union(previous, list(declaration.inputFields).map(item => item.id)));
      }
    }
  }
  const localInput = (table, owner, map, value) => list(table.get(owner)).includes(value) ? map(value) : undefined;
  const actionExpr = (node, owner) => expressionField(node, value => localInput(combinedActionInputs, owner, actionInput, value));
  const queryExpr = (node, owner) => expressionField(node, value => localInput(combinedQueryInputs, owner, queryInput, value));
  const assignmentValue = (holeId, value) => holes.get(holeId)?.kind === 'fragment' ? id('alternative', value) : value;
  const conditional = entry => {
    const original = entry.holeId;
    rename(entry, 'hole', 'holeId');
    entry.equals = assignmentValue(original, entry.equals);
    return entry;
  };
  const mergePolicyNames = entry => { rename(entry, 'source', 'sourceId'); basis(entry); };
  const capability = entry => {
    rename(entry, 'capability'); basis(entry);
    rename(entry, 'entity', 'targetId'); rename(entry, 'field', 'fact'); rename(entry, 'role', 'audience');
  };
  const obligation = entry => {
    rename(entry, 'obligation'); basis(entry);
    entry.targetId = id('obligation-target', entry.targetId);
    stageRef(entry); stageRef(entry, 'deferredToStageId');
    // Candidate ids belong to the old universe. Dynamic applicability is recalculated by closure.
    set(entry, 'conditional', value => value && typeof value === 'object' && 'holeId' in value ? conditional(value) : value);
  };
  function step(item, kind = 'step') {
    const inputKey = item.actionId ? actionInput : item.queryId ? queryInput : identity;
    rename(item, kind); rename(item, 'action', 'actionId'); rename(item, 'query', 'queryId'); rename(item, 'entity', 'entityId');
    renameList(item, 'actorRoles', 'role');
    set(item, 'input', record => keys(record, inputKey));
    set(item, 'inputFrom', record => keys(record, inputKey, value => {
      if (typeof value === 'string') return field(value);
      if (value && typeof value === 'object' && !Array.isArray(value) && !Object.hasOwn(value, 'value')) rename(value, 'field', 'field');
      return value;
    }));
    if (item.expect) set(item.expect, 'state', record => keys(record, field));
  }
  function model(modelPart) {
    for (const [collection, kind] of Object.entries(modelCollections)) {
      for (const entry of list(modelPart[collection])) {
        const originalId = entry.id;
        rename(entry, kind); sources(entry);
        switch (kind) {
          case 'entity':
            set(entry, 'fields', fields => fields.filter(item => !sharedFields.has(item.id)));
            for (const item of list(entry.fields)) { rename(item, 'field'); sources(item); declarationType(item); }
            break;
          case 'action':
            rename(entry, 'entity', 'entityId'); renameList(entry, 'allowedRoles', 'role');
            for (const item of list(entry.inputFields)) { rename(item, 'action-input'); sources(item); declarationType(item); }
            set(entry, 'guard', node => actionExpr(node, originalId));
            for (const effect of list(entry.effects)) { rename(effect, 'field', 'fieldId'); effect.value = actionExpr(effect.value, originalId); }
            for (const notice of list(entry.notices)) {
              notice.condition = actionExpr(notice.condition, originalId);
              notice.message = actionExpr(notice.message, originalId);
            }
            break;
          case 'query':
            renameList(entry, 'allowedRoles', 'role');
            for (const item of list(entry.inputFields)) { rename(item, 'query-input'); sources(item); declarationType(item); }
            if (entry.window) {
              for (const key of ['offsetInputId', 'limitInputId']) rename(entry.window, 'query-input', key);
            }
            rewriteValueType(entry.resultType, id);
            for (const key of ['source', 'visibility', 'predicate', 'projection']) set(entry, key, node => queryExpr(node, originalId));
            if (entry.businessKey) rename(entry.businessKey, 'business-key-scope', 'scope');
            break;
          case 'model-constraint': rename(entry, 'entity', 'entityId'); set(entry, 'condition', expressionField); break;
          case 'question': if (entry.answer) rename(entry.answer, 'source', 'sourceId'); break;
          case 'acceptance': renameList(entry, 'scenarioIds', 'scenario'); break;
          case 'scenario':
            rename(entry, 'entity', 'entityId'); renameList(entry, 'acceptanceIds', 'acceptance');
            set(entry, 'initialState', record => keys(record, field));
            entry.steps.forEach(item => step(item, 'scenario-step'));
            break;
        }
      }
    }
    return modelPart;
  }
  function rewritePart(part) {
    model(part.model);
    part.defaults = keys(part.defaults, field);
    part.slots = keys(part.slots, key => id('slot', key), expressionField);
    part.capabilities.forEach(capability);
    part.policyFacts.forEach(mergePolicyNames);
  }
  const output = structuredClone(slice);
  output.sources.forEach(entry => { rename(entry, 'source'); renameList(entry, 'clauseIds', 'clause'); });
  const ledger = output.sourceLedger;
  if (ledger) {
    for (const clause of ledger.clauses) {
      rename(clause, 'clause'); renameList(clause, 'sourceIds', 'source'); renameList(clause, 'obligationIds', 'source-obligation');
    }
    for (const entry of ledger.obligations) {
      rename(entry, 'source-obligation'); rename(entry, 'clause', 'clauseId'); stageRef(entry); basis(entry);
      set(entry, 'objectRefs', values => values.map(sourceObligationRef));
    }
  }
  for (const key of ['sourceIds', 'environmentSourceIds']) renameList(output.scope, key, 'source');
  renameList(output.scope, 'deliveryCapabilityIds', 'capability');
  for (const entry of output.universe.productions) { rename(entry, 'production'); rename(entry, 'fragment', 'fragmentId'); }
  for (const fragment of output.fragments) {
    rename(fragment, 'fragment'); rename(fragment, 'production', 'productionId');
    fragment.introducedObjectIds = fragment.introducedObjectIds.map(object);
    rewritePart(fragment);
  }
  rewritePart(output.base);
  for (const module of output.base.knowledgeModuleInstances) {
    const originalBindings = {...module.bindings};
    rename(module, 'knowledge-instance'); sources(module);
    // The existing capability contract determines what each module binding denotes.
    for (const requirement of module.requires) {
      for (const [key, kind] of [['factBinding', 'field'], ['audienceBinding', 'role'], ['targetBinding', 'entity']]) {
        if (requirement[key]) {
          const name = requirement[key];
          module.bindings[name] = id(kind, originalBindings[name]);
        }
      }
    }
    for (const rule of module.rules) {
      rename(rule, 'knowledge-rule'); set(rule, 'conditionalOn', conditional); rule.produces.forEach(obligation);
    }
  }
  for (const hole of output.holes) {
    rename(hole, 'hole'); basis(hole); renameList(hole, 'affects', 'observer'); set(hole, 'activeWhen', conditional);
    stageRef(hole); stageRef(hole, 'deferredToStageId');
    rename(hole, 'alternative', 'provisionalAlternativeId');
    for (const alternative of list(hole.alternatives)) { rename(alternative, 'alternative'); rename(alternative, 'fragment', 'fragmentId'); }
    for (const value of list(hole.domain)) rename(value, 'fragment', 'fragmentId');
    for (const facts of Object.values(hole.facts ?? {})) { facts.capabilities.forEach(capability); facts.policyFacts.forEach(mergePolicyNames); }
  }
  if (output.proposedAssignment) {
    const {values, basis: proposedBasis} = output.proposedAssignment;
    output.proposedAssignment = {
      values: Object.fromEntries(Object.entries(values).map(([key, value]) => [id('hole', key), assignmentValue(key, value)])),
      basis: keys(proposedBasis, key => id('hole', key), entry => { sources(entry); return entry; }),
    };
  }
  for (const entry of output.constraints) { rename(entry, 'space-constraint'); basis(entry); set(entry, 'predicate', expressionField); renameList(entry, 'requiresCapabilityIds', 'capability'); }
  output.seeds.obligations.forEach(obligation);
  for (const trajectory of output.trajectories) {
    rename(trajectory, 'trajectory'); sources(trajectory);
    trajectory.initial.values = keys(trajectory.initial.values, field); trajectory.steps.forEach(item => step(item));
  }
  for (const observer of output.observers) {
    rename(observer, 'observer'); observer.includeIn = observer.includeIn.map(stage); set(observer, 'conditional', conditional);
    const projection = observer.projection;
    renameList(projection, 'actions', 'action'); renameList(projection, 'queries', 'query');
    set(projection, 'fields', values => values.map(object));
    rename(projection, 'trajectory', 'trajectoryId'); renameList(projection, 'queryIds', 'query');
    for (const observation of list(projection.observes)) { rename(observation, 'step', 'stepId'); rename(observation, 'field', 'fieldId'); }
  }
  for (const contract of output.stageContracts) {
    contract.id = stage(contract.id); contract.requiredStageIds = contract.requiredStageIds.map(stage); contract.scopeId = scopeId;
    renameList(contract, 'observerIds', 'observer'); renameList(contract, 'mandatoryObligationIds', 'obligation'); renameList(contract, 'deferrableObligationIds', 'obligation');
  }
  const checklist = output.finalDeliveryChecklist;
  checklist.scopeId = scopeId; checklist.requiredStageIds = checklist.requiredStageIds.map(stage);
  renameList(checklist, 'unconditionalObligationIds', 'obligation'); renameList(checklist, 'conditionalObligationIds', 'obligation');
  set(output.presentation, 'queryLabels', labels => keys(labels, key => id('query', key)));
  output.presentation.historyColumns = output.presentation.historyColumns.map(value => id('field', value));
  return output;
}
