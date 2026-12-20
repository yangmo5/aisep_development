// Offline diagnostic only. This module is deliberately not imported by a
// planner, packet builder, model caller, coordinator, compiler or runtime.
import {canonicalHash} from '../../identity-core.mjs';
import {assignDraftSourceIds, compileExpression, splitInputClauses, validateDraft} from '../drafting/draft-schema.mjs';

export const LOCAL_REPAIR_DEPENDENCY_DIAGNOSTIC_SCHEMA = 'aisep-requirements-offline-dependency-diagnostic/1';
export const LOCAL_REPAIR_DEPENDENCY_WITNESS_SCHEMA = 'aisep-requirements-dependency-witness/1';
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const list = value => Array.isArray(value) ? value : [];
const sorted = values => [...new Set(values)].sort();
const escape = value => String(value).replaceAll('~', '~0').replaceAll('/', '~1');
const projectionSections = ['entities', 'actions', 'queries', 'roles'];
const declarationKind = section => ({entities: 'entity', queries: 'query', capabilities: 'capability', qualities: 'quality'}[section] ?? section.slice(0, -1));
const compiledOps = new Set(['field', 'actorId', 'variable', 'get', 'record', 'some', 'every', 'filter', 'map', 'only', 'count',
  'concat', 'list', 'literal', 'arithmetic', 'compare', 'all', 'any', 'not', 'if']);
const AUTHORITY = 'Unaccepted offline diagnostic of a proposed draft. Original source remains the business authority. '
  + 'Annotations, source links, declarations, options, defaults and this graph confer no new authority or edit permission. '
  + 'Selection is not approval, a dispatch packet, a semantic partition proof of natural-language requirements, or permission to bypass any gate.';
const LIMITATIONS = [
  'No model calls, dispatch integration, ownership validation, staged-boundary checks, handoffs or native full-draft assembly are implemented.',
  'Omission proves absence of paths only in this supported native declaration graph; full original draft source and proposed clauses remain exact.',
  'Global invariant evaluation can affect all transitions; this graph does not prove runtime independence or safe omission from invariant-changing work.',
  'All shared declarations are retained and seeded conservatively; unrelated shared constraints can therefore overinclude.',
  'Entity identities and plain role authorization are one-way declaration dependencies; explicit record rules can expand entity scope.',
  'New overlay state/actions/roles/capabilities/policy facts, external entity/role bindings, knowledge, configuration, quality and presentation contracts block omission.',
];

function immutable(value) {
  const snapshot = structuredClone(value);
  const freeze = item => {
    if (item && typeof item === 'object') {Object.values(item).forEach(freeze); Object.freeze(item);}
    return item;
  };
  return freeze(snapshot);
}
function valueType(field) {
  if (!plain(field)) return {kind: 'unknown'};
  if (field.type === 'list') return {kind: 'list', elementType: {kind: 'record', fields: list(field.element?.fields).filter(plain)
    .map(column => ({id: column.id, valueType: valueType(column)}))}};
  return {kind: field.type, ...(field.type === 'integer' ? {unit: field.unit ?? '1'} : {})};
}

// Entries preserve namespace and exact declaration location. Columns are local
// names and may repeat; reservedIds deliberately overreserves their spellings.
function inventoryOf(draft) {
  const entries = [];
  const add = (id, kind, path, scopeId = '', implicit = false) => {
    if (typeof id === 'string' && id.length) entries.push({id, kind, path, scopeId, implicit});
  };
  const field = (item, path, kind, scopeId) => {
    add(item?.id, kind, path, scopeId);
    list(item?.element?.fields).forEach((column, index) => add(column?.id, 'record-column', `${path}/element/fields/${index}`, item?.id));
  };
  const model = (item, base) => {
    for (const section of ['entities', 'actions', 'queries', 'roles', 'capabilities', 'invariants', 'qualities', 'configConditions']) {
      list(item?.[section]).forEach((declaration, index) => {
        const path = `${base}/${section}/${index}`;
        add(declaration?.id, declarationKind(section), path);
        if (section === 'entities') list(declaration?.fields).forEach((entry, fieldIndex) => field(entry, `${path}/fields/${fieldIndex}`, 'state-field', declaration?.id));
        if (section === 'actions') list(declaration?.inputFields).forEach((entry, inputIndex) => {
          if (plain(entry)) field(entry, `${path}/inputFields/${inputIndex}`, 'input-field', declaration?.id);
        });
        if (section === 'queries') add(declaration?.businessKey?.scope, 'business-key-scope', `${path}/businessKey/scope`, declaration?.id);
      });
    }
    list(item?.policyFacts).forEach((fact, index) => add(fact?.name, 'policy-fact', `${base}/policyFacts/${index}`));
  };
  model(draft, '');
  assignDraftSourceIds(draft.sources).forEach((source, index) => add(source.id, 'source', `/sources/${index}`, '',
    !plain(list(draft.sources)[index]) || !Object.hasOwn(draft.sources[index], 'id')));
  list(draft.holes).forEach((hole, index) => {
    const path = `/holes/${index}`; add(hole?.id, 'hole', path);
    list(hole?.options).forEach((option, optionIndex) => {
      const optionPath = `${path}/options/${optionIndex}`;
      add(option?.id, 'option', optionPath, hole?.id); model(option?.overlay, `${optionPath}/overlay`);
    });
  });
  const trajectory = (item, path, fallbackId) => {
    if (!plain(item)) return;
    add(item.id ?? fallbackId, 'trajectory', path, '', !Object.hasOwn(item, 'id'));
    list(item.steps).forEach((step, index) => add(step?.id, 'trajectory-step', `${path}/steps/${index}`, item.id ?? fallbackId));
  };
  trajectory(draft.trajectory, '/trajectory', 'trajectory.main');
  list(draft.scenarios).forEach((scenario, index) => trajectory(scenario, `/scenarios/${index}`, `scenario.${index + 1}`));
  for (const section of ['menus', 'actions', 'views', 'reports']) list(draft.presentation?.odoo?.[section])
    .forEach((item, index) => add(item?.id, `presentation-${section}`, `/presentation/odoo/${section}/${index}`));
  return {completeForSupportedSchema: true,
    namespaceDescription: 'Native declaration IDs and business-key scopes, including scoped record columns and implicit source/trajectory IDs. Expression-local as/var bindings are excluded from global reservation.',
    reservedIds: sorted(entries.map(entry => entry.id)), entries};
}

/**
 * Inspect only; never dispatch. The supported subset is native field/action/
 * query expressions, base invariants, capability field references and patches
 * to existing actions in every hole option. Unknown or unscoped semantics
 * return blocked + the exact full draft, with no omission claims.
 *
 * ownedObjectIds are diagnostic seeds, not authorization. Selecting an entity
 * exposes its identity and complete reserved field inventory, not every field
 * body. A future append-only authority contract must be validated separately.
 */
export function analyzeLocalRepairDependencies(args = {}) {
  if (!plain(args) || Reflect.ownKeys(args).some(key => !['draft', 'ownedObjectIds'].includes(key))
      || !plain(args.draft) || !Array.isArray(args.ownedObjectIds) || args.ownedObjectIds.some(id => typeof id !== 'string')) {
    throw new TypeError('Expected only {draft: plain JSON object, ownedObjectIds: array}.');
  }
  // Canonicalization rejects non-JSON values rather than dropping them through
  // JSON serialization. No source data is truncated or normalized.
  const draftHash = canonicalHash(args.draft), draft = structuredClone(args.draft);
  const ownedObjectIds = args.ownedObjectIds, diagnostics = [], nodes = new Map(), edges = [], roots = [];
  const fields = new Map(), entities = new Map(), actions = new Map(), queries = new Map(), roles = new Map(), allInputs = new Map();
  const block = (code, path, message) => diagnostics.push({code, path, message, resolution: 'require-full-draft-no-omission'});
  let native;
  try {native = validateDraft(draft, {inputText: draft.inputText ?? null});}
  catch (error) {native = {valid: false, diagnostics: [{code: 'NATIVE_VALIDATION_FAILED', path: '', message: String(error.message)}]};}
  for (const diagnostic of native.diagnostics) block('DEPENDENCY_NATIVE_INVALID', diagnostic.path, `${diagnostic.code}: ${diagnostic.message}`);
  const inventory = inventoryOf(draft);
  if (!native.valid) inventory.completeForSupportedSchema = false;
  const node = (id, kind, path) => {
    if (typeof id !== 'string') return;
    if (!nodes.has(id)) nodes.set(id, {id, kind, path});
  };
  const edge = (fromId, toId, kind, path, traversal = 'both', evidence = {}) => {
    if (!nodes.has(fromId) || !nodes.has(toId)) {block('DEPENDENCY_REFERENCE_UNKNOWN', path, `Cannot resolve ${fromId} -> ${toId}.`); return;}
    edges.push({id: `edge.${edges.length + 1}`, fromId, toId, kind, traversal, path, evidence});
  };
  const seed = (id, reason, path) => {if (nodes.has(id)) roots.push({id, reason, path});};
  for (const [index, entity] of list(draft.entities).entries()) {
    if (!plain(entity)) continue;
    const path = `/entities/${index}`; entities.set(entity.id, entity); node(entity.id, 'entity-identity', path);
    list(entity.fields).forEach((field, fieldIndex) => {
      if (!plain(field)) return;
      const fieldPath = `${path}/fields/${fieldIndex}`;
      fields.set(field.id, {...field, entityId: entity.id, valueType: valueType(field)});
      node(field.id, 'state-field', fieldPath);
      edge(field.id, entity.id, 'field-entity-identity', fieldPath, 'forward');
    });
  }
  for (const [section, table] of [['actions', actions], ['queries', queries], ['roles', roles]]) {
    list(draft[section]).forEach((declaration, index) => {
      if (!plain(declaration)) return;
      table.set(declaration.id, declaration); node(declaration.id, declarationKind(section), `/${section}/${index}`);
      if (section === 'actions') list(declaration.inputFields).forEach((field, fieldIndex) => {
        if (plain(field)) allInputs.set(field.id, {...field, valueType: valueType(field), actionId: declaration.id,
          declarationPath: `/${section}/${index}/inputFields/${fieldIndex}`});
      });
    });
  }
  for (const section of ['invariants', 'holes', 'capabilities']) list(draft[section]).forEach((declaration, index) => {
    if (typeof declaration?.id !== 'string') return;
    node(declaration.id, declarationKind(section), `/${section}/${index}`);
    seed(declaration.id, 'complete-shared-declaration-retained', `/${section}/${index}`);
  });
  if (!ownedObjectIds.length || ownedObjectIds.some(id => typeof id !== 'string') || new Set(ownedObjectIds).size !== ownedObjectIds.length) {
    block('DEPENDENCY_SELECTION_INVALID', '/ownedObjectIds', 'Diagnostic selection must contain unique existing IDs and cannot be empty.');
  }
  for (const id of ownedObjectIds) {
    if (!nodes.has(id)) block('DEPENDENCY_SELECTION_UNKNOWN', '/ownedObjectIds', `Selected ID ${String(id)} is not supported as a dependency node.`);
    else seed(id, 'diagnostic-owned-selection', nodes.get(id).path);
  }

  const expression = (ownerId, value, path, kind, inputs, targetId = null) => {
    const target = fields.get(targetId);
    const appendRecordTarget = target?.type === 'list' ? {fieldId: targetId, elementType: target.valueType.elementType} : null;
    const compiled = compileExpression(value, {fields, inputs, path, objectId: ownerId, appendRecordTarget});
    if (!compiled.ast || compiled.diagnostics.length) {
      block('DEPENDENCY_EXPRESSION_UNSUPPORTED', path, 'Expression did not compile exactly in the supported native schema.'); return;
    }
    const visit = (item, astPath) => {
      if (!item || typeof item !== 'object') return;
      if (plain(item) && typeof item.op === 'string') {
        if (!compiledOps.has(item.op)) block('DEPENDENCY_COMPILED_OPERATOR_UNKNOWN', path, `Unregistered compiled operator ${item.op}.`);
        if (item.op === 'field' && fields.has(item.id)) edge(ownerId, item.id, kind, path, 'both',
          {compiler: 'draft-schema.compileExpression', expressionHash: canonicalHash(value), astPath});
      }
      for (const [key, child] of Object.entries(item)) visit(child, `${astPath}/${escape(key)}`);
    };
    visit(compiled.ast, '');
  };
  const inputsFor = action => new Map(list(action.inputFields).filter(plain).map(field => [field.id, allInputs.get(field.id)]));
  const authorization = (ownerId, declaration, path) => {
    for (const [index, roleId] of list(declaration.allowedRoles).entries()) edge(ownerId, roleId, 'authorization-role-declaration', `${path}/allowedRoles/${index}`, 'forward');
  };
  const actionBody = (ownerId, action, path, inputs, overlay = false) => {
    if (Object.hasOwn(action, 'guard') && action.guard !== null) expression(ownerId, action.guard, `${path}/guard`, overlay ? 'hole-overlay-read' : 'action-read', inputs);
    for (const [index, notice] of list(action.notices).entries()) if (plain(notice) && notice.condition !== null) expression(ownerId, notice.condition, `${path}/notices/${index}/condition`, 'action-notice-read', inputs);
    for (const [index, effect] of list(action.effects).entries()) {
      if (!plain(effect)) continue;
      const effectPath = `${path}/effects/${index}`;
      edge(ownerId, effect.fieldId, overlay ? 'hole-overlay-write' : 'action-write', `${effectPath}/fieldId`);
      expression(ownerId, effect.expr, `${effectPath}/expr`, overlay ? 'hole-overlay-read' : 'action-read', inputs, effect.fieldId);
    }
    authorization(ownerId, action, path);
  };
  // On an invalid native schema a complete fallback is mandatory. Do not try
  // to compile malformed records or pretend a partial graph is checked.
  if (native.valid) {
    for (const [index, entity] of draft.entities.entries()) if (Object.hasOwn(entity, 'odooModel')) {
      block('DEPENDENCY_EXTERNAL_ENTITY_BINDING_UNSUPPORTED', `/entities/${index}/odooModel`, 'External model bindings require full-draft context.');
    }
    for (const [index, action] of draft.actions.entries()) {
      const path = `/actions/${index}`;
      edge(action.id, action.entityId, 'action-entity-identity', `${path}/entityId`, 'forward');
      actionBody(action.id, action, path, inputsFor(action));
    }
    for (const [index, query] of list(draft.queries).entries()) {
      const path = `/queries/${index}`;
      edge(query.id, query.sourceFieldId, 'query-source-read', `${path}/sourceFieldId`);
      authorization(query.id, query, path);
    }
    for (const [index, invariant] of list(draft.invariants).entries()) expression(invariant.id, invariant.condition,
      `/invariants/${index}/condition`, 'invariant-read', new Map());
    for (const [index, capability] of list(draft.capabilities).entries()) {
      const path = `/capabilities/${index}`;
      if (capability.fact) edge(capability.id, capability.fact, 'capability-fact', `${path}/fact`);
      if (capability.targetId) edge(capability.id, capability.targetId, fields.has(capability.targetId) ? 'capability-target-field' : 'capability-entity-identity',
        `${path}/targetId`, fields.has(capability.targetId) ? 'both' : 'forward');
    }
    for (const [holeIndex, hole] of draft.holes.entries()) for (const [optionIndex, option] of hole.options.entries()) {
      const path = `/holes/${holeIndex}/options/${optionIndex}/overlay`, overlay = option.overlay;
      for (const section of ['entities', 'roles', 'capabilities', 'policyFacts']) if (list(overlay[section]).length) {
        block('DEPENDENCY_OVERLAY_DECLARATION_UNSUPPORTED', `${path}/${section}`, 'This prototype supports existing-action overlay patches only.');
      }
      for (const [actionIndex, patch] of list(overlay.actions).entries()) {
        const actionPath = `${path}/actions/${actionIndex}`, base = actions.get(patch.id);
        if (!base) {block('DEPENDENCY_NEW_OVERLAY_ACTION_UNSUPPORTED', actionPath, 'New overlay actions require full-draft context.'); continue;}
        edge(hole.id, patch.id, 'hole-overlay-action', `${actionPath}/id`);
        const inputs = inputsFor(base);
        for (const [inputIndex, input] of list(patch.inputFields).entries()) {
          const inputId = typeof input === 'string' ? input : input.id, existing = allInputs.get(inputId);
          // Native overlays reuse the canonical base input metadata even when
          // a typed overlay repeats its ID. Its declaring action must remain.
          if (existing) edge(hole.id, existing.actionId, 'hole-overlay-input-declaration', `${actionPath}/inputFields/${inputIndex}`, 'both',
            {inputId, declarationPath: existing.declarationPath});
          const field = existing ?? {...input, valueType: valueType(input)};
          if (field) inputs.set(field.id, field);
        }
        actionBody(hole.id, patch, actionPath, inputs, true);
      }
    }
    for (const [roleIndex, role] of list(draft.roles).entries()) {
      const path = `/roles/${roleIndex}`;
      // An unrestricted action/query can run with this role even when no
      // allowedRoles edge names it. Keep every explicit record rule globally.
      if (list(role.recordRules).length) seed(role.id, 'complete-role-record-rules-retained', path);
      for (const key of ['odooGroups', 'userType', 'privilege']) if (Object.hasOwn(role, key)) {
        block('DEPENDENCY_EXTERNAL_ROLE_BINDING_UNSUPPORTED', `${path}/${key}`, 'External role hierarchy or privilege semantics require full-draft context.');
      }
      for (const [ruleIndex, rule] of list(role.recordRules).entries()) {
        const rulePath = `${path}/recordRules/${ruleIndex}`;
        edge(role.id, rule.entityId, 'role-rule-entity-identity', `${rulePath}/entityId`, 'forward');
        const scopes = rule.scope.kind === 'allOf' ? rule.scope.clauses.map((scope, index) => [scope, `${rulePath}/scope/clauses/${index}`]) : [[rule.scope, `${rulePath}/scope`]];
        for (const [scope, scopePath] of scopes) {
          if (scope.fieldId) edge(role.id, scope.fieldId, 'role-rule-read', `${scopePath}/fieldId`, 'forward');
          if (scope.rowField) edge(role.id, scope.rowField.containerFieldId, 'role-rule-row-field', `${scopePath}/rowField/containerFieldId`, 'forward');
        }
        // Record rules are conditions on the entity's records, not membership
        // metadata. Retain every field/function of their explicit target entity.
        for (const [id, field] of fields) if (field.entityId === rule.entityId) edge(role.id, id, 'role-rule-entity-scope', `${rulePath}/entityId`, 'forward');
        for (const [id, action] of actions) if (action.entityId === rule.entityId) edge(role.id, id, 'role-rule-entity-scope', `${rulePath}/entityId`, 'forward');
        for (const [id, query] of queries) if (fields.get(query.sourceFieldId)?.entityId === rule.entityId) edge(role.id, id, 'role-rule-entity-scope', `${rulePath}/entityId`, 'forward');
      }
      // Editing a role's complete declaration can affect every consumer. Merely
      // including the role for an action does not activate this special root.
      if (ownedObjectIds.includes(role.id)) for (const [section, table] of [['actions', actions], ['queries', queries]]) {
        for (const [id, declaration] of table) if (list(declaration.allowedRoles).includes(role.id)) edge(role.id, id,
          'owned-role-authorization-surface', nodes.get(id).path + '/allowedRoles', 'forward', {selection: role.id, section});
      }
    }
    for (const section of ['knowledge', 'configConditions', 'qualities']) if (list(draft[section]).length) {
      block('DEPENDENCY_SHARED_CONTRACT_UNSUPPORTED', `/${section}`, 'This shared semantic contract is outside the diagnostic subset.');
    }
    for (const section of ['presentation', 'generation']) if (Object.hasOwn(draft, section)) {
      block('DEPENDENCY_EXTERNAL_CONTRACT_UNSUPPORTED', `/${section}`, 'External generation/presentation semantics require full-draft context.');
    }
  }

  const included = new Set(), inclusionWitnesses = [], adjacency = new Map([...nodes.keys()].map(id => [id, []]));
  for (const current of edges) {
    adjacency.get(current.fromId).push({id: current.toId, edgeId: current.id});
    if (current.traversal === 'both') adjacency.get(current.toId).push({id: current.fromId, edgeId: current.id});
  }
  const queue = [];
  for (const root of roots) if (!included.has(root.id)) {included.add(root.id); queue.push(root.id); inclusionWitnesses.push({id: root.id, kind: 'root'});}
  for (let index = 0; index < queue.length; index += 1) {
    const fromId = queue[index];
    for (const next of adjacency.get(fromId)) if (!included.has(next.id)) {
      included.add(next.id); queue.push(next.id); inclusionWitnesses.push({id: next.id, kind: 'edge', fromId, edgeId: next.edgeId});
    }
  }
  const blocked = diagnostics.length > 0, selected = id => blocked || included.has(id), omissions = [];
  const omit = (id, kind, path, declaration) => {if (!selected(id)) omissions.push({id, kind, path,
    declarationHash: canonicalHash(declaration), reason: 'no-path-in-supported-dependency-graph'});};
  const projectedEntities = [];
  list(draft.entities).forEach((entity, index) => {
    if (!plain(entity)) return;
    const path = `/entities/${index}`, {fields: originalFields, ...identity} = entity;
    omit(entity.id, 'entity', path, entity);
    list(originalFields).forEach((field, fieldIndex) => {if (plain(field)) omit(field.id, 'field', `${path}/fields/${fieldIndex}`, field);});
    if (selected(entity.id)) projectedEntities.push({entityId: typeof entity.id === 'string' ? entity.id : null, identity,
      existingFieldIds: list(originalFields).filter(field => typeof field?.id === 'string').map(field => field.id), fields: list(originalFields).filter(field => selected(field?.id)),
      fieldCoverage: list(originalFields).every(field => selected(field?.id)) ? 'complete' : 'partial'});
  });
  const projection = {kind: 'offline-partial-declarations', isNativeDraft: false, entities: projectedEntities};
  for (const section of ['actions', 'queries', 'roles']) {
    projection[section] = list(draft[section]).filter(declaration => selected(declaration?.id));
    list(draft[section]).forEach((declaration, index) => {if (plain(declaration)) omit(declaration.id, declarationKind(section), `/${section}/${index}`, declaration);});
  }
  projection.retained = Object.fromEntries(Object.entries(draft).filter(([key]) => !projectionSections.includes(key)));
  const supportedGraphHasNoTraversableCut = !blocked && edges.every(current => (!included.has(current.fromId) || included.has(current.toId))
    && (current.traversal !== 'both' || !included.has(current.toId) || included.has(current.fromId)));
  const result = {
    schema: LOCAL_REPAIR_DEPENDENCY_DIAGNOSTIC_SCHEMA, kind: 'offline-dependency-diagnostic', dispatchable: false,
    status: blocked ? 'blocked' : 'analyzed', authority: AUTHORITY, draftHash, ownedObjectIds: sorted(ownedObjectIds),
    inventory, diagnostics, limitations: LIMITATIONS,
    sourceRetention: {mode: 'exact-complete-draft-source-and-proposed-clauses', independentSourceEnvelopeVerified: false,
      sourcesHash: canonicalHash(draft.sources ?? null), clausesHash: canonicalHash(draft.clauses ?? null),
      inputTextHash: canonicalHash(draft.inputText ?? null), clauseRanges: splitInputClauses(draft.inputText ?? '').map((clause, index) => ({index, ...clause}))},
    graph: {schema: LOCAL_REPAIR_DEPENDENCY_WITNESS_SCHEMA, complete: !blocked, nodes: [...nodes.values()], edges, roots,
      closureNodeIds: sorted(included), inclusionWitnesses}, projection,
    omissionManifest: {authorizesEdits: false, isNativeDraft: false, sourceOrClauseOmitted: false,
      entitySelectionMeaning: 'Entity identity and reserved existing fields only; append authority must be validated separately.',
      proofScope: 'Supported native declaration graph only; no natural-language semantic independence claim.',
      supportedGraphHasNoTraversableCut, omissions,
      omittedEntityIds: sorted(omissions.filter(item => item.kind === 'entity').map(item => item.id)),
      omittedFieldIds: sorted(omissions.filter(item => item.kind === 'field').map(item => item.id)),
      omittedActionIds: sorted(omissions.filter(item => item.kind === 'action').map(item => item.id)),
      omittedQueryIds: sorted(omissions.filter(item => item.kind === 'query').map(item => item.id)),
      omittedRoleIds: sorted(omissions.filter(item => item.kind === 'role').map(item => item.id)),
      retainedTopLevelSections: Object.keys(projection.retained), omittedTopLevelSections: [], fallback: blocked ? 'full-draft-required' : 'none'},
    ...(blocked ? {fullDraftRequired: draft} : {}),
  };
  return immutable(result);
}
