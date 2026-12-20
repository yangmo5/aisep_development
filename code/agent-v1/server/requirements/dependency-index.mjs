// dependency-index.mjs — T07 explicit requirement dependency graph (`aisep-rdl-dependency-index/1`).
//
// The graph replaces the old "does the whole JSON text contain the changed ID"
// closure (SEMANTIC-AUDIT §5/§10.3). It is built by structural traversal only:
//
//   * expressions are walked as ASTs; `{op:'field',id}` and `{op:'hasRole',roleId}`
//     create `reads` edges, effects create `writes` edges, declared value types
//     create `typeUses` edges;
//   * composed scenario command/query steps create `calls` edges;
//   * every `sourceRefs` / source span / ledger basis creates `sourceBasis` edges;
//   * query projection expressions create `projects` edges to the fields they read;
//   * presentation bindings, acceptance/scenario links, plan/obligation mappings and
//     provenance object references create `binds` edges.
//
// Direction is fixed: `consumer -> dependency` (an action that reads a field points at
// the field). `reverseDependencyClosure` therefore finds the affected consumers.
//
// Deliberate exclusions:
//   * free text (`text`, `name`, `note`, request wording) is never scanned for IDs;
//     ordinary prose that happens to contain an ID is not a semantic reference;
//   * lexical bindings (`{op:'map'|'filter',as}` + `{op:'variable',name}`) and local
//     record keys (`{op:'get',fieldId}` / query `orderBy.fieldId`) are type-local and
//     never become global dependencies.
//
// Every edge carries the consumer ID, the dependency ID, the consumer path, the exact
// reference path, the field/slot (when applicable) and a stable human-readable reason.
// The module never claims natural-language entailment; it only reports structural
// dependencies, which still require independent scenario replay and human review.
import {canonicalHash, stripDisplay, semanticModelProjection} from './identity.mjs';
import {hashBytes} from '../dsl/hash.mjs';

export const DEPENDENCY_INDEX_SCHEMA = 'aisep-rdl-dependency-index/1';
export const DEPENDENCY_NODE_SCHEMA = 'aisep-rdl-dependency-node/1';
export const DEPENDENCY_EDGE_SCHEMA = 'aisep-rdl-dependency-edge/1';
export const EDGE_KINDS = Object.freeze(['reads', 'writes', 'typeUses', 'calls', 'sourceBasis', 'projects', 'binds']);
export const NODE_KINDS = Object.freeze([
  'model', 'source', 'goal', 'term', 'role', 'entity', 'field', 'action', 'input-field',
  'constraint', 'quality', 'question', 'acceptance', 'model-scenario', 'model-scenario-step',
  'query-module', 'query', 'query-input-field', 'semantic-plan', 'scenario', 'scenario-step',
  'presentation-binding', 'quality-measurement', 'obligation-ledger', 'obligation',
  'interpretation', 'source-relation',
]);
export const MAX_DEPENDENCY_NODES = 20000;
export const MAX_DEPENDENCY_EDGES = 60000;

const MODEL_COLLECTIONS = Object.freeze([
  ['goals', 'goal'], ['terms', 'term'], ['roles', 'role'], ['entities', 'entity'],
  ['actions', 'action'], ['constraints', 'constraint'], ['qualities', 'quality'],
  ['questions', 'question'], ['acceptance', 'acceptance'], ['scenarios', 'model-scenario'],
]);
const EXPRESSION_CHILD_KEYS = Object.freeze(['arg', 'left', 'right', 'condition', 'then', 'else', 'collection', 'record', 'predicate', 'value', 'text', 'pattern']);
const EXPRESSION_CHILD_ARRAYS = Object.freeze(['args', 'options', 'items', 'parts']);
// Keys whose string value is a stable object reference (never free text).
const BINDING_STRING_KEYS = Object.freeze(new Set([
  'objectId', 'targetObjectId', 'targetId', 'controlObjectId', 'commandId', 'actionId',
  'queryId', 'entityId', 'fieldId', 'inputFieldId', 'resultFieldId', 'messageEntryId',
  'operationId',
]));
const BINDING_ARRAY_KEYS = Object.freeze(new Set([
  'columnFieldIds', 'fieldIds', 'inputIds', 'actionIds', 'queryIds', 'objectIds',
  'resultFieldIds', 'targetObjectIds', 'commandIds',
]));
const LOCAL_BINDING_NODES = Object.freeze(new Set(['variable']));

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const escape = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const contentHash = value => hashBytes(JSON.stringify(value));
const semanticHash = value => canonicalHash(stripDisplay(value));
const fail = (code, message, diagnostics = []) => {
  const error = new TypeError(`${code}: ${message}`);
  error.code = code;
  error.diagnostics = diagnostics;
  return error;
};

function requireSpecification(specification) {
  if (!plain(specification)) throw fail('DEPENDENCY_SPECIFICATION_INVALID', 'buildRequirementDependencyIndex requires a composed specification object');
  if (!plain(specification.model)) throw fail('DEPENDENCY_SPECIFICATION_INVALID', 'A composed specification requires a plain model object');
  return specification;
}

// ---------------------------------------------------------------------------
// AST traversal
// ---------------------------------------------------------------------------
function walkExpression(expression, visitors, path) {
  if (!plain(expression) || typeof expression.op !== 'string') return;
  // Literal payloads are raw JSON values, not expressions.
  if (expression.op === 'literal') return;
  if (expression.op === 'field' && typeof expression.id === 'string' && visitors.field) visitors.field(expression.id, path);
  if (expression.op === 'hasRole' && typeof expression.roleId === 'string' && visitors.role) visitors.role(expression.roleId, path);
  for (const key of EXPRESSION_CHILD_KEYS) {
    if (!Object.hasOwn(expression, key)) continue;
    const child = expression[key];
    if (Array.isArray(child)) child.forEach((item, index) => walkExpression(item, visitors, `${path}/${escape(key)}/${index}`));
    else walkExpression(child, visitors, `${path}/${escape(key)}`);
  }
  for (const key of EXPRESSION_CHILD_ARRAYS) {
    if (!Array.isArray(expression[key])) continue;
    expression[key].forEach((item, index) => walkExpression(item, visitors, `${path}/${escape(key)}/${index}`));
  }
  if (expression.op === 'record' && plain(expression.fields)) {
    for (const [key, value] of Object.entries(expression.fields)) walkExpression(value, visitors, `${path}/fields/${escape(key)}`);
  }
}

function walkValueType(valueType, visitors, path) {
  if (!plain(valueType)) return;
  if (valueType.kind === 'enum') {
    if (typeof valueType.enumId === 'string' && visitors.term) visitors.term(valueType.enumId, `${path}/enumId`);
    return;
  }
  if (valueType.kind === 'entityRef') {
    if (typeof valueType.entityId === 'string' && visitors.entity) visitors.entity(valueType.entityId, `${path}/entityId`);
    return;
  }
  if (valueType.kind === 'list') {
    walkValueType(valueType.elementType, visitors, `${path}/elementType`);
    return;
  }
  if (valueType.kind === 'record' && Array.isArray(valueType.fields)) {
    valueType.fields.forEach((field, index) => {
      if (plain(field)) walkValueType(field.valueType, visitors, `${path}/fields/${index}/valueType`);
    });
  }
}

// ---------------------------------------------------------------------------
// Node collection
// ---------------------------------------------------------------------------
function collectNodes(specification) {
  const nodes = [];
  const index = new Map();
  const duplicates = [];
  const add = (object, kind, module, path, {id = object?.id, semantic = object} = {}) => {
    if (!plain(object) || typeof id !== 'string' || !id) return null;
    const node = {
      schema: DEPENDENCY_NODE_SCHEMA,
      id,
      kind,
      module,
      path,
      contentHash: contentHash(object),
      semanticHash: id === specification?.model?.id && module === 'model' ? canonicalHash(semanticModelProjection(object)) : semanticHash(semantic),
    };
    const existing = index.get(id);
    if (existing) {
      duplicates.push({id, first: existing.path, duplicate: path});
      return null;
    }
    index.set(id, node);
    nodes.push(node);
    return node;
  };
  const addList = (list, kind, module, basePath) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry, index) => addRange(entry, kind, module, `${basePath}/${index}`));
  };
  const addRange = (entry, kind, module, path) => {
    const node = add(entry, kind, module, path);
    if (!node) return;
    if (kind === 'entity') addList(entry.fields, 'field', module, `${path}/fields`);
    if (kind === 'action') addList(entry.inputFields, 'input-field', module, `${path}/inputFields`);
    if (kind === 'model-scenario') addList(entry.steps, 'model-scenario-step', module, `${path}/steps`);
    return node;
  };

  const model = specification.model;
  add(model, 'model', 'model', '/model', {semantic: null});
  addList(model.sources, 'source', 'model', '/model/sources');
  for (const [collection, kind] of MODEL_COLLECTIONS) addList(model[collection], kind, 'model', `/model/${collection}`);

  const queryModule = specification.queryModule;
  if (plain(queryModule)) {
    add(queryModule, 'query-module', 'queryModule', '/queryModule');
    if (Array.isArray(queryModule.queries)) {
      queryModule.queries.forEach((query, index) => {
        const queryNode = add(query, 'query', 'queryModule', `/queryModule/queries/${index}`);
        if (queryNode) addList(query.inputFields, 'query-input-field', 'queryModule', `/queryModule/queries/${index}/inputFields`);
      });
    }
  }
  addList(specification.semanticPlans, 'semantic-plan', 'semanticPlans', '/semanticPlans');
  if (Array.isArray(specification.scenarios)) {
    specification.scenarios.forEach((scenario, index) => {
      const node = add(scenario, 'scenario', 'scenarios', `/scenarios/${index}`);
      if (node) addList(scenario.steps, 'scenario-step', 'scenarios', `/scenarios/${index}/steps`);
    });
  }
  addList(specification.presentationBindings, 'presentation-binding', 'presentationBindings', '/presentationBindings');
  addList(specification.qualityMeasurements, 'quality-measurement', 'qualityMeasurements', '/qualityMeasurements');

  const provenance = specification.provenance;
  if (plain(provenance)) {
    const ledger = provenance.obligations;
    if (plain(ledger)) {
      add(ledger, 'obligation-ledger', 'provenance', '/provenance/obligations');
      for (const key of ['items', 'obligations']) {
        if (!Array.isArray(ledger[key])) continue;
        ledger[key].forEach((entry, index) => add(entry, 'obligation', 'provenance', `/provenance/obligations/${key}/${index}`));
      }
    }
    addList(provenance.interpretations, 'interpretation', 'provenance', '/provenance/interpretations');
    addList(provenance.sourceRelations, 'source-relation', 'provenance', '/provenance/sourceRelations');
  }
  if (duplicates.length) {
    const diagnostics = duplicates.slice(0, 32).map(item => ({
      code: 'DEPENDENCY_DUPLICATE_ID', objectId: item.id, path: item.duplicate,
      message: `Dependency identity ${item.id} is not unique (first declared at ${item.first})`,
    }));
    throw fail('DEPENDENCY_DUPLICATE_ID', 'Referenceable identities must be unique before a dependency index can be built', diagnostics);
  }
  if (nodes.length > MAX_DEPENDENCY_NODES) throw fail('DEPENDENCY_INDEX_TOO_LARGE', `Dependency index exceeds ${MAX_DEPENDENCY_NODES} nodes`);
  return {nodes, index};
}

// ---------------------------------------------------------------------------
// Edge collection
// ---------------------------------------------------------------------------
function collectEdges(specification, nodeIndex) {
  const edges = [];
  const edgeKeys = new Set();
  const add = (kind, consumerId, dependencyId, {path = '', slot = null, fieldId = null, reason = ''} = {}) => {
    if (!EDGE_KINDS.includes(kind)) return;
    if (typeof consumerId !== 'string' || typeof dependencyId !== 'string') return;
    if (consumerId === dependencyId) return;
    const consumer = nodeIndex.get(consumerId);
    const dependency = nodeIndex.get(dependencyId);
    if (!consumer || !dependency) return;
    const routePath = path || consumer.path;
    const key = `${kind}\u0000${consumerId}\u0000${dependencyId}\u0000${routePath}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      schema: DEPENDENCY_EDGE_SCHEMA,
      kind,
      from: consumerId,
      to: dependencyId,
      objectId: dependencyId,
      fromPath: consumer.path,
      toPath: dependency.path,
      path: routePath,
      slot,
      fieldId,
      reason: reason || `${consumerId} ${kind} ${dependencyId}`,
    });
    if (edges.length > MAX_DEPENDENCY_EDGES) throw fail('DEPENDENCY_INDEX_TOO_LARGE', `Dependency index exceeds ${MAX_DEPENDENCY_EDGES} edges`);
  };

  // Generic expression/type visitors for one consumer object.
  const walk = (consumerId, expression, path) => walkExpression(expression, {
    field: (fieldId, site) => add('reads', consumerId, fieldId, {
      path: site, slot: 'expression', fieldId,
      reason: `${consumerId} reads field ${fieldId} in its expression`,
    }),
    role: (roleId, site) => add('reads', consumerId, roleId, {
      path: site, slot: 'role', reason: `${consumerId} reads role ${roleId} in its expression`,
    }),
  }, path);
  const useType = (consumerId, valueType, path) => walkValueType(valueType, {
    term: (termId, site) => add('typeUses', consumerId, termId, {path: site, slot: 'enumId', reason: `${consumerId} declares enum type ${termId}`}),
    entity: (entityId, site) => add('typeUses', consumerId, entityId, {path: site, slot: 'entityRef', reason: `${consumerId} declares entity reference type ${entityId}`}),
  }, path);
  const sourceRefs = (consumerId, object, path) => {
    if (Array.isArray(object?.sourceRefs)) {
      object.sourceRefs.forEach((sourceId, index) => {
        if (typeof sourceId !== 'string') return;
        add('sourceBasis', consumerId, sourceId, {
          path: `${path}/sourceRefs/${index}`, slot: 'sourceRefs',
          reason: `${consumerId} cites source ${sourceId}`,
        });
      });
    }
  };

  const model = specification.model;
  const worldModel = model.schema === 'aisep-requirements-model/2';
  const constraints = nodeIndexOf(model.constraints);
  const globalConstraints = worldModel ? constraints : [];

  // Model sources only provide provenance identity.
  for (const collection of ['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios']) {
    if (!Array.isArray(model[collection])) continue;
    const kind = MODEL_COLLECTIONS.find(([name]) => name === collection)?.[1];
    model[collection].forEach((entry, index) => {
      if (!plain(entry) || typeof entry.id !== 'string') return;
      const path = `/model/${collection}/${index}`;
      sourceRefs(entry.id, entry, path);
      if (kind === 'goal' || kind === 'term' || kind === 'role' || kind === 'quality') return;
      if (kind === 'question') {
        if (typeof entry.answer?.sourceId === 'string') add('sourceBasis', entry.id, entry.answer.sourceId, {path: `${path}/answer/sourceId`, slot: 'answer', reason: `${entry.id} cites the preserved user answer source`});
        return;
      }
      if (kind === 'acceptance') {
        if (Array.isArray(entry.scenarioIds)) entry.scenarioIds.forEach((scenarioId, scenarioIndex) => {
          if (typeof scenarioId === 'string') add('binds', entry.id, scenarioId, {path: `${path}/scenarioIds/${scenarioIndex}`, slot: 'scenarioIds', reason: `${entry.id} binds scenario ${scenarioId}`});
        });
        return;
      }
      if (kind === 'entity') {
        (entry.fields ?? []).forEach((field, fieldIndex) => {
          if (!plain(field) || typeof field.id !== 'string') return;
          const fieldPath = `${path}/fields/${fieldIndex}`;
          sourceRefs(field.id, field, fieldPath);
          useType(field.id, field.valueType, `${fieldPath}/valueType`);
        });
        return;
      }
      if (kind === 'action') {
        if (typeof entry.entityId === 'string') add('typeUses', entry.id, entry.entityId, {path: `${path}/entityId`, slot: 'entityId', reason: `${entry.id} operates on entity ${entry.entityId}`});
        (entry.allowedRoles ?? []).forEach((roleId, roleIndex) => {
          if (typeof roleId === 'string') add('reads', entry.id, roleId, {path: `${path}/allowedRoles/${roleIndex}`, slot: 'allowedRoles', reason: `${entry.id} policy reads role ${roleId}`});
        });
        (entry.inputFields ?? []).forEach((field, fieldIndex) => {
          if (!plain(field) || typeof field.id !== 'string') return;
          const fieldPath = `${path}/inputFields/${fieldIndex}`;
          sourceRefs(field.id, field, fieldPath);
          useType(field.id, field.valueType, `${fieldPath}/valueType`);
        });
        if (plain(entry.guard)) walk(entry.id, entry.guard, `${path}/guard`);
        (entry.notices ?? []).forEach((notice, noticeIndex) => {
          if (!plain(notice)) return;
          if (plain(notice.condition)) walk(entry.id, notice.condition, `${path}/notices/${noticeIndex}/condition`);
          if (plain(notice.message)) walk(entry.id, notice.message, `${path}/notices/${noticeIndex}/message`);
        });
        (entry.effects ?? []).forEach((effect, effectIndex) => {
          if (!plain(effect)) return;
          if (typeof effect.fieldId === 'string') {
            add('writes', entry.id, effect.fieldId, {
              path: `${path}/effects/${effectIndex}/fieldId`, slot: 'effects', fieldId: effect.fieldId,
              reason: `${entry.id} writes field ${effect.fieldId}`,
            });
          }
          if (plain(effect.value)) walk(entry.id, effect.value, `${path}/effects/${effectIndex}/value`);
        });
        // model/2 world invariants are checked by every command transition.
        for (const constraint of globalConstraints) {
          add('reads', entry.id, constraint, {path: `${path}/effects`, slot: 'invariants', reason: `${entry.id} must satisfy the model/2 world invariant ${constraint}`});
        }
        return;
      }
      if (kind === 'constraint') {
        if (typeof entry.entityId === 'string') add('typeUses', entry.id, entry.entityId, {path: `${path}/entityId`, slot: 'entityId', reason: `${entry.id} constrains entity ${entry.entityId}`});
        if (plain(entry.condition)) walk(entry.id, entry.condition, `${path}/condition`);
        return;
      }
      if (kind === 'model-scenario') {
        if (typeof entry.entityId === 'string') add('typeUses', entry.id, entry.entityId, {path: `${path}/entityId`, slot: 'entityId', reason: `${entry.id} operates on entity ${entry.entityId}`});
        (entry.acceptanceIds ?? []).forEach((acceptanceId, acceptanceIndex) => {
          if (typeof acceptanceId === 'string') add('binds', entry.id, acceptanceId, {path: `${path}/acceptanceIds/${acceptanceIndex}`, slot: 'acceptanceIds', reason: `${entry.id} binds acceptance ${acceptanceId}`});
        });
        for (const fieldId of Object.keys(plain(entry.initialState) ? entry.initialState : {})) {
          add('writes', entry.id, fieldId, {path: `${path}/initialState/${escape(fieldId)}`, slot: 'initialWorld', fieldId, reason: `${entry.id} seeds explicit world field ${fieldId}`});
        }
        (entry.steps ?? []).forEach((step, stepIndex) => {
          if (!plain(step) || typeof step.id !== 'string') return;
          const stepPath = `${path}/steps/${stepIndex}`;
          add('binds', entry.id, step.id, {path: stepPath, slot: 'steps', reason: `${entry.id} contains scenario step ${step.id}`});
          if (typeof step.actionId === 'string') add('calls', step.id, step.actionId, {path: `${stepPath}/actionId`, slot: 'actionId', reason: `${step.id} calls action ${step.actionId}`});
          (step.actorRoles ?? []).forEach((roleId, roleIndex) => {
            if (typeof roleId === 'string') add('reads', step.id, roleId, {path: `${stepPath}/actorRoles/${roleIndex}`, slot: 'actorRoles', reason: `${step.id} executes with role ${roleId}`});
          });
          for (const fieldId of Object.keys(plain(step.input) ? step.input : {})) {
            add('reads', step.id, fieldId, {path: `${stepPath}/input/${escape(fieldId)}`, slot: 'input', fieldId, reason: `${step.id} supplies declared input field ${fieldId}`});
          }
          for (const fieldId of Object.keys(plain(step.expect?.state) ? step.expect.state : {})) {
            add('reads', step.id, fieldId, {path: `${stepPath}/expect/state/${escape(fieldId)}`, slot: 'expect', fieldId, reason: `${step.id} asserts explicit world field ${fieldId}`});
          }
        });
        return;
      }
    });
  }

  // Query module.
  const queryModule = specification.queryModule;
  if (plain(queryModule)) {
    if (typeof queryModule.id === 'string') sourceRefs(queryModule.id, queryModule, '/queryModule');
    if (typeof queryModule.imports?.modelId === 'string' && typeof queryModule.id === 'string') {
      add('typeUses', queryModule.id, queryModule.imports.modelId, {path: '/queryModule/imports/modelId', slot: 'imports', reason: `${queryModule.id} imports the model language declaration`});
    }
    (queryModule.queries ?? []).forEach((query, index) => {
      if (!plain(query) || typeof query.id !== 'string') return;
      const path = `/queryModule/queries/${index}`;
      sourceRefs(query.id, query, path);
      (query.allowedRoles ?? []).forEach((roleId, roleIndex) => {
        if (typeof roleId === 'string') add('reads', query.id, roleId, {path: `${path}/allowedRoles/${roleIndex}`, slot: 'allowedRoles', reason: `${query.id} policy reads role ${roleId}`});
      });
      (query.inputFields ?? []).forEach((field, fieldIndex) => {
        if (!plain(field) || typeof field.id !== 'string') return;
        const fieldPath = `${path}/inputFields/${fieldIndex}`;
        sourceRefs(field.id, field, fieldPath);
        useType(field.id, field.valueType, `${fieldPath}/valueType`);
      });
      if (plain(query.source)) walk(query.id, query.source, `${path}/source`);
      for (const fieldName of ['visibility', 'predicate']) if (plain(query[fieldName])) walk(query.id, query[fieldName], `${path}/${fieldName}`);
      if (plain(query.projection)) {
        walkExpression(query.projection, {
          field: (fieldId, site) => add('projects', query.id, fieldId, {
            path: site, slot: 'projection', fieldId,
            reason: `${query.id} projects field ${fieldId}`,
          }),
          role: (roleId, site) => add('reads', query.id, roleId, {path: site, slot: 'projection-role', reason: `${query.id} projection reads role ${roleId}`}),
        }, `${path}/projection`);
      }
      for (const [key, inputId] of Object.entries(plain(query.window) ? query.window : {})) {
        if (typeof inputId === 'string') add('reads', query.id, inputId, {path: `${path}/window/${key}`, slot: 'window', reason: `${query.id} window reads input field ${inputId}`});
      }
      useType(query.id, query.resultType, `${path}/resultType`);
      for (const constraint of globalConstraints) {
        add('reads', query.id, constraint, {path: `${path}/predicate`, slot: 'invariants', reason: `${query.id} must satisfy the model/2 world invariant ${constraint}`});
      }
    });
  }

  // Semantic plans.
  (specification.semanticPlans ?? []).forEach((plan, index) => {
    if (!plain(plan) || typeof plan.id !== 'string') return;
    const path = `/semanticPlans/${index}`;
    (plan.sourceSpans ?? []).forEach((span, spanIndex) => {
      if (typeof span?.sourceId === 'string') add('sourceBasis', plan.id, span.sourceId, {path: `${path}/sourceSpans/${spanIndex}/sourceId`, slot: 'sourceSpans', reason: `${plan.id} quotes source ${span.sourceId}`});
    });
    (plan.obligationIds ?? []).forEach((obligationId, obligationIndex) => {
      if (typeof obligationId === 'string') add('binds', plan.id, obligationId, {path: `${path}/obligationIds/${obligationIndex}`, slot: 'obligationIds', reason: `${plan.id} binds obligation ${obligationId}`});
    });
    (plan.actorIds ?? []).forEach((roleId, roleIndex) => {
      if (typeof roleId === 'string') add('reads', plan.id, roleId, {path: `${path}/actorIds/${roleIndex}`, slot: 'actorIds', reason: `${plan.id} names actor role ${roleId}`});
    });
    if (typeof plan.operationId === 'string') add('calls', plan.id, plan.operationId, {path: `${path}/operationId`, slot: 'operationId', reason: `${plan.id} operates through ${plan.operationId}`});
    for (const slotName of ['allows', 'writes', 'preserves', 'observes', 'exceptions']) {
      (plan.slots?.[slotName] ?? []).forEach((item, itemIndex) => {
        (item?.interpretationIds ?? []).forEach((interpretationId, interpretationIndex) => {
          if (typeof interpretationId === 'string') add('binds', plan.id, interpretationId, {path: `${path}/slots/${slotName}/${itemIndex}/interpretationIds/${interpretationIndex}`, slot: slotName, reason: `${plan.id} binds interpretation ${interpretationId}`});
        });
      });
    }
    (plan.mappings ?? []).forEach((mapping, mappingIndex) => {
      if (typeof mapping?.objectId === 'string') add('binds', plan.id, mapping.objectId, {
        path: `${path}/mappings/${mappingIndex}/objectId`, slot: mapping.slot ?? 'mapping',
        reason: `${plan.id} maps ${String(mapping.slot)} evidence to ${String(mapping.targetKind)} ${mapping.objectId} at ${String(mapping.path)}`,
      });
      (mapping?.acceptanceIds ?? []).forEach((acceptanceId, acceptanceIndex) => {
        if (typeof acceptanceId === 'string') add('binds', plan.id, acceptanceId, {path: `${path}/mappings/${mappingIndex}/acceptanceIds/${acceptanceIndex}`, slot: 'mapping-acceptance', reason: `${plan.id} maps acceptance observation ${acceptanceId}`});
      });
      (mapping?.observationIds ?? []).forEach((observationId, observationIndex) => {
        if (typeof observationId === 'string') add('binds', plan.id, observationId, {path: `${path}/mappings/${mappingIndex}/observationIds/${observationIndex}`, slot: 'mapping-observation', reason: `${plan.id} maps scenario/query observation ${observationId}`});
      });
    });
  });

  // Composed command/query scenarios.
  (specification.scenarios ?? []).forEach((scenario, index) => {
    if (!plain(scenario) || typeof scenario.id !== 'string') return;
    const path = `/scenarios/${index}`;
    sourceRefs(scenario.id, scenario, path);
    (scenario.acceptanceIds ?? []).forEach((acceptanceId, acceptanceIndex) => {
      if (typeof acceptanceId === 'string') add('binds', scenario.id, acceptanceId, {path: `${path}/acceptanceIds/${acceptanceIndex}`, slot: 'acceptanceIds', reason: `${scenario.id} binds acceptance ${acceptanceId}`});
    });
    for (const fieldId of Object.keys(plain(scenario.initialWorld) ? scenario.initialWorld : {})) {
      add('writes', scenario.id, fieldId, {path: `${path}/initialWorld/${escape(fieldId)}`, slot: 'initialWorld', fieldId, reason: `${scenario.id} seeds explicit world field ${fieldId}`});
    }
    (scenario.steps ?? []).forEach((step, stepIndex) => {
      if (!plain(step) || typeof step.id !== 'string') return;
      const stepPath = `${path}/steps/${stepIndex}`;
      add('binds', scenario.id, step.id, {path: stepPath, slot: 'steps', reason: `${scenario.id} contains scenario step ${step.id}`});
      if (step.kind === 'command' && typeof step.actionId === 'string') add('calls', step.id, step.actionId, {path: `${stepPath}/actionId`, slot: 'actionId', reason: `${step.id} calls action ${step.actionId}`});
      if (step.kind === 'query' && typeof step.queryId === 'string') add('calls', step.id, step.queryId, {path: `${stepPath}/queryId`, slot: 'queryId', reason: `${step.id} calls query ${step.queryId}`});
      (step.actorRoles ?? []).forEach((roleId, roleIndex) => {
        if (typeof roleId === 'string') add('reads', step.id, roleId, {path: `${stepPath}/actorRoles/${roleIndex}`, slot: 'actorRoles', reason: `${step.id} executes with role ${roleId}`});
      });
      for (const fieldId of Object.keys(plain(step.input) ? step.input : {})) {
        add('reads', step.id, fieldId, {path: `${stepPath}/input/${escape(fieldId)}`, slot: 'input', fieldId, reason: `${step.id} supplies declared input field ${fieldId}`});
      }
      for (const fieldId of Object.keys(plain(step.expect?.state) ? step.expect.state : {})) {
        add('reads', step.id, fieldId, {path: `${stepPath}/expect/state/${escape(fieldId)}`, slot: 'expect', fieldId, reason: `${step.id} asserts explicit world field ${fieldId}`});
      }
    });
  });

  // Presentation bindings / quality measurements: known structural reference keys only.
  const scanBindingReferences = (value, consumerId, path) => {
    if (Array.isArray(value)) {
      value.forEach((item, itemIndex) => {
        // Raw string arrays only become dependencies through the closed key sets below.
        scanBindingReferences(item, consumerId, `${path}/${itemIndex}`);
      });
      return;
    }
    if (!plain(value)) return;
    for (const [key, item] of Object.entries(value)) {
      const itemPath = `${path}/${escape(key)}`;
      if (key === 'sourceRefs' && Array.isArray(item)) {
        item.forEach((sourceId, sourceIndex) => {
          if (typeof sourceId === 'string') add('sourceBasis', consumerId, sourceId, {path: `${itemPath}/${sourceIndex}`, slot: 'sourceRefs', reason: `${consumerId} cites source ${sourceId}`});
        });
        continue;
      }
      if (BINDING_STRING_KEYS.has(key) && typeof item === 'string') {
        add('binds', consumerId, item, {path: itemPath, slot: key, reason: `${consumerId} binds ${key} ${item}`});
        continue;
      }
      if (BINDING_ARRAY_KEYS.has(key) && Array.isArray(item)) {
        item.forEach((objectId, objectIndex) => {
          if (typeof objectId === 'string') add('binds', consumerId, objectId, {path: `${itemPath}/${objectIndex}`, slot: key, reason: `${consumerId} binds ${key} ${objectId}`});
        });
        continue;
      }
      if (item !== null && typeof item === 'object') scanBindingReferences(item, consumerId, itemPath);
    }
  };
  (specification.presentationBindings ?? []).forEach((binding, index) => {
    if (plain(binding) && typeof binding.id === 'string') scanBindingReferences(binding, binding.id, `/presentationBindings/${index}`);
  });
  (specification.qualityMeasurements ?? []).forEach((measurement, index) => {
    if (plain(measurement) && typeof measurement.id === 'string') scanBindingReferences(measurement, measurement.id, `/qualityMeasurements/${index}`);
  });

  // Provenance ledger: obligations, interpretations and source relations.
  const scanProvenance = (entry, consumerId, path) => {
    if (Array.isArray(entry)) {
      entry.forEach((item, index) => scanProvenance(item, consumerId, `${path}/${index}`));
      return;
    }
    if (!plain(entry)) return;
    for (const [key, value] of Object.entries(entry)) {
      const itemPath = `${path}/${escape(key)}`;
      if (key === 'sourceId' && typeof value === 'string') {
        add('sourceBasis', consumerId, value, {path: itemPath, slot: 'sourceId', reason: `${consumerId} cites source ${value}`});
        continue;
      }
      if (['sourceIds', 'sourceRefs'].includes(key) && Array.isArray(value)) {
        value.forEach((sourceId, index) => {
          if (typeof sourceId === 'string') add('sourceBasis', consumerId, sourceId, {path: `${itemPath}/${index}`, slot: key, reason: `${consumerId} cites source ${sourceId}`});
        });
        continue;
      }
      if (key === 'supersedes' && typeof value === 'string') {
        add('sourceBasis', consumerId, value, {path: itemPath, slot: 'supersedes', reason: `${consumerId} supersedes source ${value}`});
        continue;
      }
      if (key === 'conflictsWith' && Array.isArray(value)) {
        value.forEach((sourceId, index) => {
          if (typeof sourceId === 'string') add('sourceBasis', consumerId, sourceId, {path: `${itemPath}/${index}`, slot: 'conflictsWith', reason: `${consumerId} conflicts with source ${sourceId}`});
        });
        continue;
      }
      if (key === 'objectId' && typeof value === 'string') {
        add('binds', consumerId, value, {path: itemPath, slot: 'objectId', reason: `${consumerId} binds object ${value}`});
        continue;
      }
      if (['objectIds', 'questionIds', 'interpretationIds', 'obligationIds', 'acceptanceIds', 'observationIds', 'semanticPlanIds'].includes(key) && Array.isArray(value)) {
        value.forEach((objectId, index) => {
          if (typeof objectId === 'string') add('binds', consumerId, objectId, {path: `${itemPath}/${index}`, slot: key, reason: `${consumerId} binds ${key} ${objectId}`});
        });
        continue;
      }
      if (key === 'objectRefs' && Array.isArray(value)) {
        value.forEach((ref, index) => {
          if (typeof ref === 'string') add('binds', consumerId, ref, {path: `${itemPath}/${index}`, slot: 'objectRefs', reason: `${consumerId} binds object ${ref}`});
          else if (plain(ref) && typeof ref.id === 'string') add('binds', consumerId, ref.id, {path: `${itemPath}/${index}/id`, slot: 'objectRefs', reason: `${consumerId} binds object ${ref.id}`});
        });
        continue;
      }
      if (key === 'mappings' && Array.isArray(value)) {
        value.forEach((mapping, index) => {
          if (plain(mapping) && typeof mapping.objectId === 'string') add('binds', consumerId, mapping.objectId, {path: `${itemPath}/${index}/objectId`, slot: 'mappings', reason: `${consumerId} maps ${String(mapping.slot)} to ${mapping.objectId}`});
        });
        continue;
      }
      if (value !== null && typeof value === 'object') scanProvenance(value, consumerId, itemPath);
    }
  };
  const ledger = plain(specification.provenance?.obligations) ? specification.provenance.obligations : null;
  if (ledger) {
    for (const key of ['items', 'obligations']) {
      if (!Array.isArray(ledger[key])) continue;
      ledger[key].forEach((item, index) => {
        if (!plain(item) || typeof item.id !== 'string') return;
        const path = `/provenance/obligations/${key}/${index}`;
        if (typeof item.sourceSpan?.sourceId === 'string') {
          add('sourceBasis', item.id, item.sourceSpan.sourceId, {path: `${path}/sourceSpan/sourceId`, slot: 'sourceSpan', reason: `${item.id} is based on source ${item.sourceSpan.sourceId}`});
        }
        (item.ruleEvidence ?? []).forEach((evidence, evidenceIndex) => {
          if (typeof evidence?.objectId === 'string') add('binds', item.id, evidence.objectId, {path: `${path}/ruleEvidence/${evidenceIndex}/objectId`, slot: 'ruleEvidence', reason: `${item.id} keeps rule evidence on ${evidence.objectId}`});
          (evidence?.basis ?? []).forEach((basis, basisIndex) => {
            if (typeof basis?.sourceId === 'string') add('sourceBasis', item.id, basis.sourceId, {path: `${path}/ruleEvidence/${evidenceIndex}/basis/${basisIndex}/sourceId`, slot: 'ruleEvidence', reason: `${item.id} rule evidence quotes source ${basis.sourceId}`});
          });
          if (typeof evidence?.path === 'string' && evidence.path.startsWith('/') && typeof evidence.objectId === 'string') {
            add('binds', item.id, evidence.objectId, {path: `${path}/ruleEvidence/${evidenceIndex}/path`, slot: 'ruleEvidencePath', reason: `${item.id} rule evidence targets ${evidence.objectId}${evidence.path}`});
          }
        });
        scanProvenance(item, item.id, path);
      });
    }
  }
  (specification.provenance?.interpretations ?? []).forEach((entry, index) => {
    if (plain(entry) && typeof entry.id === 'string') scanProvenance(entry, entry.id, `/provenance/interpretations/${index}`);
  });
  (specification.provenance?.sourceRelations ?? []).forEach((entry, index) => {
    if (plain(entry) && typeof entry.id === 'string') scanProvenance(entry, entry.id, `/provenance/sourceRelations/${index}`);
  });

  const order = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
  edges.sort((left, right) => order(left.kind, right.kind) || order(left.from, right.from) || order(left.to, right.to) || order(left.path, right.path));
  return edges;
}

function nodeIndexOf(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(entry => plain(entry) && typeof entry.id === 'string').map(entry => entry.id);
}

// ---------------------------------------------------------------------------
// Build + closures
// ---------------------------------------------------------------------------
/**
 * Build the explicit dependency graph of a composed specification.
 * @returns {{schema:string,nodes:object[],edges:object[],indexHash:string}}
 */
export function buildRequirementDependencyIndex(specification) {
  const spec = requireSpecification(specification);
  const {nodes, index} = collectNodes(spec);
  const edges = collectEdges(spec, index);
  const sortedNodes = [...nodes].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const indexHash = canonicalHash({schema: DEPENDENCY_INDEX_SCHEMA, nodes: sortedNodes, edges});
  return {schema: DEPENDENCY_INDEX_SCHEMA, nodes: sortedNodes, edges, indexHash};
}

function edgeMaps(index) {
  const forward = new Map();
  const reverse = new Map();
  for (const edge of index.edges) {
    if (!forward.has(edge.from)) forward.set(edge.from, []);
    forward.get(edge.from).push(edge);
    if (!reverse.has(edge.to)) reverse.set(edge.to, []);
    reverse.get(edge.to).push(edge);
  }
  return {forward, reverse};
}

function closure({index, seeds, adjacency, direction, label}) {
  const {forward, reverse} = edgeMaps(index);
  const edges = direction === 'reverse' ? reverse : forward;
  const next = edge => (direction === 'reverse' ? edge.from : edge.to);
  const reasons = new Map();
  const queue = [];
  for (const id of seeds) {
    if (typeof id !== 'string') continue;
    if (!reasons.has(id)) {
      reasons.set(id, {objectId: id, depth: 0, seeds: [id], via: []});
      queue.push(id);
    }
  }
  const reachable = new Set(reasons.keys());
  while (queue.length) {
    const current = queue.shift();
    const currentRecord = reasons.get(current);
    for (const edge of edges.get(current) ?? []) {
      const target = next(edge);
      if (reasons.has(target)) continue;
      reasons.set(target, {
        objectId: target, depth: currentRecord.depth + 1, seeds: [...currentRecord.seeds],
        via: [{kind: edge.kind, from: edge.from, to: edge.to, path: edge.path, slot: edge.slot, reason: edge.reason}, ...currentRecord.via],
      });
      reachable.add(target);
      queue.push(target);
    }
  }
  const affected = [...reachable].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return {
    affected,
    reasons: affected.map(id => {
      const record = reasons.get(id);
      return {...record, direct: record.depth === 0};
    }).filter(Boolean),
    label,
  };
}

/** Consumers affected by the given changed/removed dependency IDs (reverse closure). */
export function reverseDependencyClosure(index, changedIds) {
  if (!plain(index) || !Array.isArray(index.nodes) || !Array.isArray(index.edges)) throw fail('DEPENDENCY_INDEX_INVALID', 'reverseDependencyClosure requires a built dependency index');
  if (!Array.isArray(changedIds)) throw fail('DEPENDENCY_INDEX_INVALID', 'reverseDependencyClosure requires an array of changed IDs');
  return closure({index, seeds: changedIds, direction: 'reverse', label: 'affected-consumers'});
}

/** Dependencies reachable from the given consumers (forward closure). */
export function forwardDependencyClosure(index, consumerIds) {
  if (!plain(index) || !Array.isArray(index.nodes) || !Array.isArray(index.edges)) throw fail('DEPENDENCY_INDEX_INVALID', 'forwardDependencyClosure requires a built dependency index');
  if (!Array.isArray(consumerIds)) throw fail('DEPENDENCY_INDEX_INVALID', 'forwardDependencyClosure requires an array of consumer IDs');
  return closure({index, seeds: consumerIds, direction: 'forward', label: 'reachable-dependencies'});
}

/** Convenience lookup: dependency node by stable ID. */
export function dependencyNode(index, objectId) {
  if (!plain(index) || !Array.isArray(index.nodes)) return null;
  return index.nodes.find(node => node.id === objectId) ?? null;
}

/** True when the index contains exactly the fixed edge kinds and closed node/edge shapes. */
export function checkDependencyIndex(index) {
  const diagnostics = [];
  if (!plain(index) || index.schema !== DEPENDENCY_INDEX_SCHEMA) {
    diagnostics.push({code: 'DEPENDENCY_INDEX_SCHEMA_UNSUPPORTED', message: `Expected ${DEPENDENCY_INDEX_SCHEMA}`});
    return {valid: false, diagnostics};
  }
  const ids = new Set();
  for (const node of index.nodes ?? []) {
    if (!plain(node) || typeof node.id !== 'string') diagnostics.push({code: 'DEPENDENCY_NODE_INVALID', message: 'Every node requires a stable ID'});
    else if (ids.has(node.id)) diagnostics.push({code: 'DEPENDENCY_DUPLICATE_ID', objectId: node.id, message: 'Node IDs must be unique'});
    ids.add(node?.id);
  }
  for (const edge of index.edges ?? []) {
    if (!plain(edge) || !EDGE_KINDS.includes(edge.kind)) diagnostics.push({code: 'DEPENDENCY_EDGE_INVALID', message: 'Every edge requires one of the fixed edge kinds'});
    else if (!['from', 'to', 'path', 'reason'].every(key => typeof edge[key] === 'string')) diagnostics.push({code: 'DEPENDENCY_EDGE_INVALID', message: 'Every edge requires consumer ID, dependency ID, path and reason'});
    else if (!ids.has(edge.from) || !ids.has(edge.to)) diagnostics.push({code: 'DEPENDENCY_EDGE_DANGLING', message: 'Every edge must resolve to indexed nodes'});
  }
  return {valid: diagnostics.length === 0, diagnostics};
}
