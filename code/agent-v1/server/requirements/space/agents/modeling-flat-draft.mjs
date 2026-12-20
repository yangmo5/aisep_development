import {canonicalHash, canonicalize} from '../../identity-core.mjs';
import {isSafeSpaceId} from '../schema.mjs';
import {assignDraftSourceIds, compileExpression, fieldValueType, validateDraftTrajectoryStateValue} from '../drafting/draft-schema.mjs';
import {jsonClone, parseStrictWorkflowJson} from './workflow/contracts.mjs';
import {FLAT_EXPRESSION_SYNTAX} from './staged-repair-flat-patch.mjs';

export const MODELING_DECLARATIONS_SCHEMA = 'aisep-requirements-modeling-declarations/1';
export const MODELING_UNIT_SCHEMA = 'aisep-requirements-modeling-unit/1';
export const MODELING_FLAT_LIMITS = Object.freeze({units: 16, nodes: 512, depth: 32,
  expressionNodes: 512, expandedNodes: 4096, contentChars: 262144});
export const MODELING_DECLARATION_MAXIMUMS = Object.freeze({actions: 24, queries: 8, scenarios: 5, invariants: 8});
const sections = ['actions', 'queries', 'scenarios', 'invariants'];
const ownership = {actions: 'actionIds', queries: 'queryIds', scenarios: 'scenarioIds', invariants: 'invariantIds'};
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, required, optional = []) => plain(value) && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const nativeBoundedText = (value, max) => typeof value === 'string' && value.length > 0 && [...value].length <= max;
const nativeDraftKeys = ['schema', 'title', 'sources', 'entities', 'actions', 'holes', 'summary', 'domain', 'scope',
  'roles', 'policyFacts', 'capabilities', 'invariants', 'knowledge', 'notes', 'inputText', 'clauses', 'queries',
  'scenarios', 'trajectory', 'qualities', 'presentation', 'dslVersion', 'generation', 'configConditions',
  'clauseKinds', 'sliceBindings', 'presentationTranslations'];
const operandKeys = Object.freeze({field: ['fieldId'], input: ['inputFieldId'], actorId: [], literal: ['type', 'value'],
  add: ['left', 'right'], sub: ['left', 'right'], mul: ['left', 'right'], compare: ['operator', 'left', 'right'],
  and: ['args'], or: ['args'], not: ['arg'], nonBlank: ['arg'], textLength: ['arg'], if: ['condition', 'then', 'else'], var: ['name'],
  get: ['record', 'fieldId'], update: ['record', 'fields'], some: ['from', 'as', 'where'],
  every: ['from', 'as', 'where'], filter: ['from', 'as', 'where'], map: ['from', 'as', 'value'],
  only: ['from'], count: ['from'], appendRecord: ['fields'], hasKey: ['from', 'key'],
  readByKey: ['from', 'key', 'fieldId'], updateByKey: ['from', 'key', 'fields']});

function reject(path, message, details = []) {
  const code = 'WORKFLOW_MODELING_FLAT_INVALID';
  throw Object.assign(new Error(message), {code, diagnostics: [{code, path, message}, ...details]});
}

function decode(content) {
  let value;
  if (typeof content === 'string') {
    if (content.length > MODELING_FLAT_LIMITS.contentChars) reject('', 'The modeling response exceeds its character budget.');
    value = parseStrictWorkflowJson(content);
  } else value = jsonClone(content, 'WORKFLOW_MODELING_FLAT_INVALID', MODELING_FLAT_LIMITS.contentChars);
  let encoded;
  try {encoded = canonicalize(value);} catch {reject('', 'Modeling content must contain only canonicalizable JSON values.');}
  if (!plain(value) || encoded.length > MODELING_FLAT_LIMITS.contentChars) reject('', 'Modeling content must be a bounded JSON object.');
  const inspect = (current, path) => {
    if (Array.isArray(current)) return current.forEach((item, index) => inspect(item, `${path}/${index}`));
    if (!plain(current)) return;
    for (const [key, item] of Object.entries(current)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) reject(path, 'Unsafe object properties are not allowed.');
      inspect(item, `${path}/${key}`);
    }
  };
  inspect(value, '');
  return structuredClone(value);
}

function ids(values, path, max) {
  if (!Array.isArray(values) || values.length > max || values.some(id => !isSafeSpaceId(id)) || new Set(values).size !== values.length) {
    reject(path, 'Declaration references must be a bounded array of distinct safe IDs.');
  }
  return values;
}

function sourceSet(declarations, supplied) {
  let explicit = null;
  if (Object.hasOwn(declarations.draft, 'sources')) {
    if (!Array.isArray(declarations.draft.sources)) reject('/draft/sources', 'Explicit native sources must be an array.');
    declarations.draft.sources.forEach((source, index) => {
      if (!closed(source, ['kind', 'text'], ['id'])) reject(`/draft/sources/${index}`, 'A source must be a native source object with kind and text.');
    });
    const values = assignDraftSourceIds(declarations.draft.sources).map(source => source.id);
    explicit = new Set(ids(values, '/draft/sources', 256));
  }
  if (supplied === undefined) return explicit;
  const allowed = new Set(ids(supplied, '/sourceIds', 256));
  if (explicit && [...explicit].some(id => !allowed.has(id))) reject('/draft/sources', 'Explicit source IDs must belong to the frozen source bundle.');
  return allowed;
}

function checkSourceRefs(value, allowed, path = '') {
  if (!allowed || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) return value.forEach((item, index) => checkSourceRefs(item, allowed, `${path}/${index}`));
  for (const [key, item] of Object.entries(value)) {
    const at = `${path}/${key}`;
    // Source-like business column names in records, expressions and fixtures
    // remain data. Only the native schema's provenance-bearing paths count.
    const sourceIdPath = /^\/draft\/(?:holes\/\d+\/options\/\d+\/overlay\/)?policyFacts\/\d+\/sourceId$/.test(at);
    const sourceIdsPath = /^\/draft\/entities\/\d+\/fields\/\d+\/sourceIds$/.test(at)
      || /^\/(?:draft\/)?(?:qualities|configConditions|invariants|holes)\/\d+\/sourceIds$/.test(at);
    const sourceRefsPath = /^\/draft\/holes\/\d+\/defaultOptionBasis\/sourceRefs$/.test(at)
      || /^\/draft\/holes\/\d+\/options\/\d+\/overlay\/actions\/\d+\/sourceRefs$/.test(at);
    if (sourceIdPath && !allowed.has(item)) reject(at, 'A source reference must name an existing frozen source ID.');
    if (sourceIdsPath || sourceRefsPath) {
      ids(item, at, 256);
      if (item.some(id => !allowed.has(id))) reject(at, 'A source reference must name an existing frozen source ID.');
    }
    checkSourceRefs(item, allowed, at);
  }
}

function claim(table, id, path) {
  if (!isSafeSpaceId(id) || table.has(id)) reject(path, 'Native declaration IDs must be safe and unique in their namespace.');
  table.add(id);
}

function sharedIndex(draft) {
  const claimed = new Set(), fields = new Map(), entities = new Set(), roles = new Set();
  for (const section of ['entities', 'roles', 'capabilities', 'configConditions']) {
    if (draft[section] === undefined) continue;
    if (!Array.isArray(draft[section])) reject(`/draft/${section}`, 'Shared declarations must be arrays.');
    draft[section].forEach((item, index) => {
      const path = `/draft/${section}/${index}`;
      if (!plain(item)) reject(path, 'A declaration must be a JSON object.');
      claim(claimed, item.id, `${path}/id`);
      if (section === 'roles') roles.add(item.id);
      if (section !== 'entities') return;
      entities.add(item.id);
      if (!Array.isArray(item.fields)) reject(`${path}/fields`, 'An entity requires its declared fields.');
      item.fields.forEach((field, fieldIndex) => {
        const fieldPath = `${path}/fields/${fieldIndex}`;
        if (!closed(field, ['id', 'type'], ['name', 'unit', 'default', 'minimum', 'sourceIds', 'element'])) {
          reject(fieldPath, 'An entity field must use native field declaration keys.');
        }
        if (field.type === 'list') {
          const elementPath = `${fieldPath}/element`;
          if (!closed(field.element, ['fields'])) reject(elementPath, 'A list field must declare an element object containing fields.');
          if (!Array.isArray(field.element.fields)) reject(`${elementPath}/fields`, 'List element fields must be an array.');
          field.element.fields.forEach((column, columnIndex) => {
            if (!closed(column, ['id', 'type'], ['name', 'unit'])) {
              reject(`${elementPath}/fields/${columnIndex}`, 'A list element column must use native field declaration keys.');
            }
          });
        }
        claim(claimed, field.id, `${fieldPath}/id`);
        fields.set(field.id, {...field, entityId: item.id, valueType: fieldValueType(field.type, field.unit, field.element?.fields)});
      });
    });
  }
  return {claimed, fields, entities, roles};
}

/** Initial generation owns a new declaration plan; it does not require a valid repair base. */
export function parseModelingDeclarations(content, {sourceIds} = {}) {
  const declarations = decode(content);
  if (!closed(declarations, ['schema', 'draft', 'units']) || declarations.schema !== MODELING_DECLARATIONS_SCHEMA) {
    reject('', 'A declaration response requires exactly schema, draft and units.');
  }
  const draft = declarations.draft;
  if (!plain(draft)) reject('/draft', 'The shared skeleton must be a native draft object.');
  if (draft.schema !== 'aisep-rdl-space-draft/1') reject('/draft/schema', 'The shared skeleton requires schema aisep-rdl-space-draft/1.');
  for (const key of Object.keys(draft)) if (!nativeDraftKeys.includes(key)) reject(`/draft/${key}`, 'The shared skeleton contains an unsupported native drafting key.');
  for (const key of ['title', 'entities', 'holes']) if (!Object.hasOwn(draft,key)) reject(`/draft/${key}`, 'The shared skeleton requires title, entities and holes.');
  const behaviorDiagnostics=sections.filter(section=>!Array.isArray(draft[section])||draft[section].length)
    .map(section=>({code:'WORKFLOW_MODELING_FLAT_INVALID',path:`/draft/${section}`,
      message:'Behavior sections in the shared skeleton must be empty arrays.'}));
  if(behaviorDiagnostics.length)throw Object.assign(new Error('The shared skeleton has invalid behavior sections.'),
    {code:'WORKFLOW_MODELING_FLAT_INVALID',diagnostics:behaviorDiagnostics});
  if (!Array.isArray(declarations.units) || !declarations.units.length || declarations.units.length > MODELING_FLAT_LIMITS.units) {
    reject('/units', 'An initial modeling plan requires one to sixteen nonempty behavior units.');
  }
  const index = sharedIndex(draft), unitIds = new Set();
  const maximum = MODELING_DECLARATION_MAXIMUMS;
  const totals = Object.fromEntries(sections.map(section => [section, 0])), planDiagnostics = [];
  declarations.units.forEach((unit, position) => {
    const path = `/units/${position}`;
    const inspect = check => {try {return check();} catch (error) {
      if (error.code !== 'WORKFLOW_MODELING_FLAT_INVALID') throw error;
      planDiagnostics.push(...error.diagnostics); return undefined;
    }};
    if (!plain(unit)) {
      inspect(() => reject(path, 'A unit plan requires id and all four ownership arrays without extra keys.')); return;
    }
    for (const key of Object.keys(unit)) if (!['id', ...Object.values(ownership)].includes(key))
      inspect(() => reject(`${path}/${key.replaceAll('~','~0').replaceAll('/','~1')}`,
        'A unit plan permits only id and its four ownership arrays; remove this foreign field.'));
    inspect(() => {claim(unitIds, unit.id, `${path}/id`);
      if (unit.id.length > 64) reject(`${path}/id`, 'Unit IDs must contain at most 64 characters so telemetry role names remain bounded.');});
    let owned = 0;
    for (const section of sections) {
      const key = ownership[section], values = inspect(() => ids(unit[key], `${path}/${key}`, maximum[section]));
      if (!values) continue;
      owned += values.length; totals[section] += values.length;
      if (totals[section] > maximum[section]) inspect(() => reject(`${path}/${key}`,
        `The complete plan declares ${totals[section]} ${section}. The native limit is ${maximum[section]}.`));
      values.forEach((id, at) => inspect(() => claim(index.claimed, id, `${path}/${key}/${at}`)));
    }
    if (!owned && Object.values(ownership).every(key => Array.isArray(unit[key]) && unit[key].length === 0))
      inspect(() => reject(path, 'Every unit must own at least one action, query, scenario or invariant.'));
  });
  if (planDiagnostics.length) {
    // Bounded plans can produce at most their bounded ownership entries;
    // retain every independent path rather than stopping at the first sibling.
    throw Object.assign(new Error('The modeling ownership plans are invalid.'),
      {code: 'WORKFLOW_MODELING_FLAT_INVALID', diagnostics: planDiagnostics});
  }
  if (!totals.actions) reject('/units', 'A native draft requires at least one planned action.');
  checkSourceRefs(draft, sourceSet(declarations, sourceIds), '/draft');
  return declarations;
}

function inspectNode(node, path) {
  const op = node?.op;
  if (!plain(node) || !Object.hasOwn(operandKeys, op)
    || !closed(node, ['id', 'op', ...operandKeys[op]], op === 'literal' ? ['unit'] : [])) {
    reject(path, 'A node requires a registered operator and its exact shallow operand keys.');
  }
  if (!isSafeSpaceId(node.id)) reject(`${path}/id`, 'An expression node requires a safe ID.');
  for (const key of ['fieldId', 'inputFieldId', 'name', 'as']) {
    if (Object.hasOwn(node, key) && !isSafeSpaceId(node[key])) reject(`${path}/${key}`, 'A declaration or binding reference must be a safe ID.');
  }
  if (op === 'literal') {
    const valid = node.type === 'integer' ? Number.isSafeInteger(node.value) && !Object.is(node.value, -0)
      : node.type === 'bool' ? typeof node.value === 'boolean'
        : node.type === 'text' && typeof node.value === 'string' && Array.from(node.value).length <= 2000;
    if (!valid || Object.hasOwn(node, 'unit') && (node.type !== 'integer' || typeof node.unit !== 'string' || !node.unit.length)) {
      reject(path, 'A literal requires a matching safe integer, Boolean or bounded text; only integers may have a unit.');
    }
  }
  if (op === 'compare' && !['eq', 'ne', 'lt', 'lte', 'gt', 'gte'].includes(node.operator)) reject(path, 'A comparison requires a supported native operator.');
  const refs = [];
  const ref = (id, at) => {
    if (!isSafeSpaceId(id)) reject(at, 'Expression operands must be string node references, never nested expressions.');
    refs.push({id, path: at});
  };
  for (const key of ['left', 'right', 'arg', 'condition', 'then', 'else', 'record', 'from', 'where', 'value']) {
    if (Object.hasOwn(node, key) && !(op === 'literal' && key === 'value')) ref(node[key], `${path}/${key}`);
  }
  if (op === 'and' || op === 'or') {
    if (!Array.isArray(node.args) || node.args.length < 1 || node.args.length > 16) reject(`${path}/args`, 'Boolean groups require one to sixteen references.');
    node.args.forEach((id, index) => ref(id, `${path}/args/${index}`));
  }
  for (const key of ['fields', 'key']) {
    if (!Object.hasOwn(node, key)) continue;
    if (!plain(node[key]) || !Object.keys(node[key]).length || Object.keys(node[key]).length > 16) reject(`${path}/${key}`, 'A field reference map requires one to sixteen entries.');
    for (const [fieldId, id] of Object.entries(node[key])) {
      if (!isSafeSpaceId(fieldId)) reject(`${path}/${key}`, 'A field map requires safe element field IDs.');
      ref(id, `${path}/${key}/${fieldId}`);
    }
  }
  return refs;
}

function typeSignature(type) {
  if (!type) return null;
  if (type.kind === 'record') return `record(${type.fields.map(field => `${field.id}:${typeSignature(field.valueType)}:${field.nullable ? 'n' : 'r'}`).sort().join(',')})`;
  if (type.kind === 'list') return `list(${typeSignature(type.elementType)})`;
  return `${type.kind}${type.kind === 'integer' ? `:${type.unit}` : ''}`;
}

function inspectUnit(unit, declarations, sourceIds) {
  if (!closed(unit, ['schema', 'unitId', 'declarationsHash', 'nodes', ...sections]) || unit.schema !== MODELING_UNIT_SCHEMA) {
    reject('', 'A behavior unit requires exactly its schema, unitId, declarationsHash, nodes and four behavior arrays.');
  }
  const plan = declarations.units.find(candidate => candidate.id === unit.unitId);
  if (!plan || unit.declarationsHash !== canonicalHash(declarations)) reject('/declarationsHash', 'The unit must name its exact immutable declaration plan.');
  for (const section of sections) {
    if (!Array.isArray(unit[section])) reject(`/${section}`, 'Every behavior section must be an array.');
    unit[section].forEach((item, position) => {
      if (!plain(item)) reject(`/${section}/${position}`, 'A behavior declaration must be a JSON object.');
    });
    const actual = ids(unit[section].map(item => item?.id), `/${section}`, 32), expected = plan[ownership[section]];
    if (actual.length !== expected.length || actual.some(id => !expected.includes(id))) reject(`/${section}`, 'A unit must emit each declaration it owns exactly once and no unplanned declaration.');
  }
  checkSourceRefs(unit, sourceSet(declarations, sourceIds));
  if (!Array.isArray(unit.nodes) || unit.nodes.length > MODELING_FLAT_LIMITS.nodes) reject('/nodes', 'A unit allows at most 512 shallow expression nodes.');
  const table = new Map(), edges = new Map(), paths = new Map();
  unit.nodes.forEach((node, position) => {
    const path = `/nodes/${position}`, refs = inspectNode(node, path);
    if (table.has(node.id)) reject(path, 'Expression node IDs must be unique within a unit.');
    table.set(node.id, node); edges.set(node.id, refs); paths.set(node.id, path);
  });
  const roots = [];
  const root = (id, path, nullable = false) => {
    if (nullable && id === null) return;
    if (!isSafeSpaceId(id)) reject(path, 'An expression root must be a string node reference.');
    roots.push({id, path});
  };
  unit.actions.forEach((action, position) => {
    const path = `/actions/${position}`;
    if (!closed(action, ['id', 'entityId', 'inputFields', 'effects'], ['name', 'allowedRoles', 'guard', 'notices'])) reject(path, 'Actions must use native action keys with flat expression roots.');
    if (Object.hasOwn(action, 'guard')) root(action.guard, `${path}/guard`, true);
    if (!Array.isArray(action.effects) || !action.effects.length || action.effects.length > 12) reject(`${path}/effects`, 'An action needs one to twelve effects.');
    const targets = new Set();
    action.effects.forEach((effect, at) => {
      const effectPath = `${path}/effects/${at}`;
      if (!closed(effect, ['fieldId', 'expr'])) reject(effectPath, 'Effects require exactly fieldId and expr.');
      if (targets.has(effect.fieldId)) reject(`${effectPath}/fieldId`,
        `An action allows only one effect per target field. ${effect.fieldId} is already a target in this action.`);
      claim(targets, effect.fieldId, `${effectPath}/fieldId`);
      root(effect.expr, `${effectPath}/expr`);
    });
    if (Object.hasOwn(action, 'notices')) {
      if (!Array.isArray(action.notices) || action.notices.length > 8) reject(`${path}/notices`, 'An action allows up to eight native notices.');
      action.notices.forEach((notice, at) => {
        if (!closed(notice, ['status', 'condition', 'message'])) reject(`${path}/notices/${at}`, 'A notice requires status, condition and message.');
        root(notice.condition, `${path}/notices/${at}/condition`, true);
      });
    }
  });
  unit.invariants.forEach((invariant, position) => {
    const path = `/invariants/${position}`;
    if (!closed(invariant, ['id', 'condition'], ['text', 'kind', 'axisId', 'configConditionId', 'violationPolicy', 'sourceIds'])) reject(path, 'Invariants must use native invariant keys with a flat condition root.');
    root(invariant.condition, `${path}/condition`);
  });
  unit.queries.forEach((query, position) => {
    if (!closed(query, ['id', 'sourceFieldId'], ['name', 'allowedRoles', 'orderByFieldId', 'businessKey', 'filters'])) reject(`/queries/${position}`, 'Queries must use native query keys and bounded equality filters.');
  });
  const index = sharedIndex(declarations.draft);
  unit.scenarios.forEach((scenario, position) => {
    const path = `/scenarios/${position}`;
    if (!Array.isArray(scenario.steps)) reject(`${path}/steps`, 'A scenario must provide a native step array.');
    if (!closed(scenario, ['id', 'name', 'steps'], ['initial'])) reject(path, 'A scenario must use native scenario keys.');
    if (!nativeBoundedText(scenario.name, 80))
      reject(`${path}/name`, 'A scenario name must contain one to eighty native characters.');
    if (Object.hasOwn(scenario, 'initial') && !plain(scenario.initial)) reject(`${path}/initial`, 'Scenario initial state must be a field-value object.');
    scenario.steps.forEach((step, stepIndex) => {
      const stepPath = `${path}/steps/${stepIndex}`;
      if (!plain(step)) reject(stepPath, 'A scenario step must be a native step object.');
      if (!plain(step.input)) reject(`${stepPath}/input`, 'Scenario step input must be a field-value object.');
      if (!closed(step, ['id', 'actionId', 'input'], ['label', 'actorId', 'actorRoles', 'expect'])) reject(stepPath, 'A scenario step must use native step keys.');
      if (!isSafeSpaceId(step.id)) reject(`${stepPath}/id`, 'A scenario step requires a safe ID.');
      if (!isSafeSpaceId(step.actionId)) reject(`${stepPath}/actionId`, 'A scenario action reference requires a safe ID.');
      if (Object.hasOwn(step, 'label') && !nativeBoundedText(step.label, 80))
        reject(`${stepPath}/label`, 'A scenario step label must contain 1 to 80 native characters.');
      if (Object.hasOwn(step, 'actorId') && !nativeBoundedText(step.actorId, 4000))
        reject(`${stepPath}/actorId`, 'A scenario step actorId must contain 1 to 4000 native characters.');
      if (Object.hasOwn(step, 'actorRoles')) {
        const rolePath = `${stepPath}/actorRoles`;
        ids(step.actorRoles, rolePath, 8).forEach((roleId, roleIndex) => {
          if (!index.roles.has(roleId)) reject(`${rolePath}/${roleIndex}`, 'A scenario actor role must be declared in the draft.');
        });
      }
    });
  });
  for (const {id, path} of [...roots, ...edges.values()].flat()) if (!table.has(id)) reject(path, 'A reference names an undeclared expression node.');
  const measured = new Map(), active = new Set();
  function measure(id) {
    if (active.has(id)) reject(paths.get(id), 'Expression reference cycles are forbidden.');
    if (measured.has(id)) return measured.get(id);
    active.add(id);
    let count = 1, depth = 0;
    for (const child of edges.get(id)) {
      const size = measure(child.id); count += size.count; depth = Math.max(depth, size.depth + 1);
      if (count > MODELING_FLAT_LIMITS.expressionNodes || depth > MODELING_FLAT_LIMITS.depth) reject(paths.get(id), 'Expanded expressions exceed the native node or depth budget.');
    }
    active.delete(id); const size = {count, depth}; measured.set(id, size); return size;
  }
  table.forEach((_, id) => measure(id));
  let expandedNodeCount = 0;
  const used = new Set();
  function visit(id) {if (!used.has(id)) {used.add(id); edges.get(id).forEach(child => visit(child.id));}}
  roots.forEach(({id, path}) => {
    expandedNodeCount += measured.get(id).count;
    if (expandedNodeCount > MODELING_FLAT_LIMITS.expandedNodes) reject(path, 'Aggregate expression expansion exceeds 4096 nodes.');
    visit(id);
  });
  table.forEach((_, id) => {if (!used.has(id)) reject(paths.get(id), 'Unused expression nodes are forbidden.');});
  function expand(id) {
    const node = table.get(id), op = node.op;
    const values = map => Object.fromEntries(Object.entries(map).map(([fieldId, ref]) => [fieldId, expand(ref)]));
    if (op === 'field') return {field: node.fieldId};
    if (op === 'input') return {input: node.inputFieldId};
    if (op === 'actorId') return {actorId: true};
    if (op === 'literal') return {literal: {type: node.type, ...(Object.hasOwn(node, 'unit') ? {unit: node.unit} : {}), value: node.value}};
    if (['add', 'sub', 'mul'].includes(op)) return {[op]: [expand(node.left), expand(node.right)]};
    if (op === 'compare') return {compare: [node.operator, expand(node.left), expand(node.right)]};
    if (op === 'and' || op === 'or') return {[op]: node.args.map(expand)};
    if (op === 'not' || op === 'nonBlank' || op === 'textLength') return {[op]: expand(node.arg)};
    if (op === 'if') return {if: [expand(node.condition), expand(node.then), expand(node.else)]};
    if (op === 'var') return {var: node.name};
    if (op === 'get') return {get: {record: expand(node.record), fieldId: node.fieldId}};
    if (op === 'update') return {update: {record: expand(node.record), fields: values(node.fields)}};
    if (['some', 'every', 'filter', 'map'].includes(op)) return {[op]: {from: expand(node.from), as: node.as, [op === 'map' ? 'value' : 'where']: expand(node[op === 'map' ? 'value' : 'where'])}};
    if (op === 'only' || op === 'count') return {[op]: expand(node.from)};
    if (op === 'appendRecord') return {appendRecord: values(node.fields)};
    return {[op]: {from: expand(node.from), key: values(node.key), ...(op === 'readByKey' ? {fieldId: node.fieldId} : {}), ...(op === 'updateByKey' ? {fields: values(node.fields)} : {})}};
  }
  const lowered = structuredClone(unit);
  lowered.actions.forEach(action => {
    if (Object.hasOwn(action, 'guard') && action.guard !== null) action.guard = expand(action.guard);
    action.effects.forEach(effect => {effect.expr = expand(effect.expr);});
    action.notices?.forEach(notice => {if (notice.condition !== null) notice.condition = expand(notice.condition);});
  });
  lowered.invariants.forEach(invariant => {invariant.condition = expand(invariant.condition);});
  const inputIds = new Set();
  const compile = (expression, inputs, path, objectId, expectedType, target) => {
    const compiled = compileExpression(expression, {fields: index.fields, inputs, path, objectId,
      ...(target?.valueType?.kind === 'list' ? {appendRecordTarget: {fieldId: target.id, elementType: target.valueType.elementType}} : {})});
    if (!compiled.ast || compiled.diagnostics.length || typeSignature(compiled.type) !== typeSignature(expectedType)) {
      reject(path, 'The lowered expression violates native reference, scope or type rules.', compiled.diagnostics);
    }
  };
  lowered.actions.forEach((action, position) => {
    const path = `/actions/${position}`, inputs = new Map();
    if (!index.entities.has(action.entityId)) reject(path, 'An action must name a shared declared entity.');
    if (!Array.isArray(action.inputFields) || action.inputFields.length > 16) reject(`${path}/inputFields`, 'Actions need a bounded native input-field array.');
    action.inputFields.forEach((field, at) => {
      const fieldPath = `${path}/inputFields/${at}`;
      if (!closed(field, ['id', 'type'], ['name', 'unit', 'minimum'])) reject(fieldPath, 'An input field requires id and scalar type with only native name, unit and minimum options.');
      claim(inputIds, field.id, `${fieldPath}/id`);
      if (index.claimed.has(field.id)) reject(`${fieldPath}/id`, 'Input IDs cannot duplicate shared declaration IDs.');
      if (!['integer', 'bool', 'text'].includes(field.type)) reject(`${fieldPath}/type`, 'Action inputs require a native integer, bool or text type.');
      if (Object.hasOwn(field, 'name') && (typeof field.name !== 'string' || !field.name.length || Array.from(field.name).length > 80))
        reject(`${fieldPath}/name`, 'An input name must contain one to eighty characters.');
      if (Object.hasOwn(field, 'unit') && (field.type !== 'integer' || typeof field.unit !== 'string' || !field.unit.length || Array.from(field.unit).length > 40))
        reject(`${fieldPath}/unit`, 'Only integer inputs may declare a unit containing one to forty characters.');
      if (Object.hasOwn(field, 'minimum') && (field.type !== 'integer' || !Number.isSafeInteger(field.minimum) || Object.is(field.minimum, -0)))
        reject(`${fieldPath}/minimum`, 'Only integer inputs may declare a safe integer minimum.');
      inputs.set(field.id, {...field, valueType: fieldValueType(field.type, field.unit)});
    });
    if (action.allowedRoles !== undefined && ids(action.allowedRoles, `${path}/allowedRoles`, 16).some(id => !index.roles.has(id))) reject(path, 'An action role must be declared in the shared skeleton.');
    if (action.guard !== undefined && action.guard !== null) compile(action.guard, inputs, `${path}/guard`, action.id, {kind: 'bool'});
    action.effects.forEach((effect, at) => {
      const target = index.fields.get(effect.fieldId);
      if (!target) reject(`${path}/effects/${at}/fieldId`, 'An effect target must be a shared field.');
      compile(effect.expr, inputs, `${path}/effects/${at}/expr`, action.id, target.valueType, target);
    });
    action.notices?.forEach((notice, at) => {if (notice.condition !== null) compile(notice.condition, inputs, `${path}/notices/${at}/condition`, action.id, {kind: 'bool'});});
  });
  lowered.invariants.forEach((invariant, at) => compile(invariant.condition, new Map(), `/invariants/${at}/condition`, invariant.id, {kind: 'bool'}));
  lowered.queries.forEach((query, at) => {
    const source = index.fields.get(query.sourceFieldId);
    if (source?.type !== 'list') reject(`/queries/${at}/sourceFieldId`, 'A query source must be a shared list field.');
    if (query.filters !== undefined) {
      const path = `/queries/${at}/filters`;
      if (!Array.isArray(query.filters) || query.filters.length < 1 || query.filters.length > 8) {
        reject(path, 'A query allows one to eight equality filters.');
      }
      query.filters.forEach((filter, filterIndex) => {
        const filterPath = `${path}/${filterIndex}`;
        if (!closed(filter, ['fieldId'], ['inputFieldId', 'equals'])
          || Object.hasOwn(filter, 'inputFieldId') === Object.hasOwn(filter, 'equals')) {
          reject(filterPath, 'A query filter requires a fieldId and exactly one inputFieldId or equals value.');
        }
        const column = source.element.fields.find(field => field.id === filter.fieldId);
        if (!['text', 'integer', 'bool'].includes(column?.type)) {
          reject(`${filterPath}/fieldId`, 'A query filter must reference a scalar element field.');
        }
        if (Object.hasOwn(filter, 'equals')) {
          validateDraftTrajectoryStateValue(column, filter.equals, {path: `${filterPath}/equals`, label: 'Query filter value',
            objectId: query.id, add: (_code, _objectId, path, message) => reject(path, message)});
        } else if (!isSafeSpaceId(filter.inputFieldId)) {
          reject(`${filterPath}/inputFieldId`, 'A query filter input requires a safe ID.');
        }
      });
    }
    if (query.allowedRoles !== undefined && ids(query.allowedRoles, `/queries/${at}/allowedRoles`, 16).some(id => !index.roles.has(id))) reject(`/queries/${at}`, 'A query role must be shared.');
  });
  return {lowered, nodeCount: table.size, expandedNodeCount};
}

/** Unit validation is local; cross-unit trajectories and source authority remain native gates. */
export function parseModelingUnit(content, {declarations, sourceIds} = {}) {
  const frozen = parseModelingDeclarations(declarations, {sourceIds}), unit = decode(content);
  inspectUnit(unit, frozen, sourceIds);
  return unit;
}

/** Deterministic assembly grants neither source authority nor adoption/release approval. */
export function assembleModelingFlatDraft({declarations, units, sourceIds} = {}) {
  const frozen = parseModelingDeclarations(declarations, {sourceIds});
  if (!Array.isArray(units) || units.length !== frozen.units.length) reject('/units', 'Assembly requires exactly one result for every planned unit.');
  const completed = new Map();
  for (const value of units) {
    const unit = decode(value);
    if (completed.has(unit.unitId)) reject('/units', 'A unit result cannot be supplied twice.');
    completed.set(unit.unitId, inspectUnit(unit, frozen, sourceIds));
  }
  const draft = structuredClone(frozen.draft);
  let nodeCount = 0, expandedNodeCount = 0;
  const globalIds = sharedIndex(draft).claimed;
  for (const plan of frozen.units) {
    const result = completed.get(plan.id);
    if (!result) reject('/units', 'A planned behavior unit is missing.');
    nodeCount += result.nodeCount; expandedNodeCount += result.expandedNodeCount;
    if (expandedNodeCount > MODELING_FLAT_LIMITS.expandedNodes) reject('/units', 'The complete model exceeds the aggregate 4096-node expansion budget.');
    for (const section of sections) {
      for (const item of result.lowered[section]) {
        claim(globalIds, item.id, `/${section}`);
        if (section === 'actions') item.inputFields.forEach(field => claim(globalIds, field.id, '/actions/inputFields'));
        if (section === 'scenarios') item.steps?.forEach(step => claim(globalIds, step.id, '/scenarios/steps'));
        draft[section].push(item);
      }
    }
  }
  // The scaffold needs explicit ownership arrays, but native scenarios is
  // optional and forbids an empty array (trajectory-only drafts are supported).
  if (!draft.scenarios.length) delete draft.scenarios;
  return {draft, nodeCount, expandedNodeCount};
}

export const MODELING_FLAT_SYNTAX = `Initial Modeling uses two closed JSON envelopes, never a repair patch.
Declarations: {"schema":"${MODELING_DECLARATIONS_SCHEMA}","draft":{"schema":"aisep-rdl-space-draft/1",<native shared draft metadata>,"actions":[],"queries":[],"scenarios":[],"invariants":[]},"units":[{"id":"unit.example","actionIds":["action.example"],"queryIds":[],"scenarioIds":["scenario.example"],"invariantIds":[]}]}.
Use one to sixteen nonempty units with disjoint ownership IDs. Prefer one substantive operation or a tightly coupled pair per unit; put producers before consumers and separate scenario-only consumers as needed. Do not force sixteen units. Unit IDs contain at most 64 characters. Declare shared roles, entities and all persistent fields once in draft. Keep exact native source metadata; when the native request says sources are server-assembled, omit inputText/sources/clauses and retain clauseKinds instead. Never synthesize sources. Keep all source obligations and native limits. The skeleton has empty actions, queries, scenarios and invariants. Use native clauses/objectRefs and other metadata to preserve traceability to the planned IDs. Keep holes and their native overlays only where required; they remain subject to native validation.
Unit: {"schema":"${MODELING_UNIT_SCHEMA}","unitId":"<planned unit ID>","declarationsHash":"<exact supplied declaration hash>","nodes":[],"actions":[],"queries":[],"scenarios":[],"invariants":[]}.
Emit every owned action/query/scenario/invariant exactly once in its array, no other IDs and no extra envelope keys. Actions use native metadata/inputFields/allowedRoles; guard is a node ID or null, effects are {fieldId,expr:<node ID>}, notices are native {status,condition:<node ID or null>,message}. Invariants use native metadata with condition:<node ID>. Queries use native id/sourceFieldId/name/allowedRoles/orderByFieldId/businessKey plus optional typed equality filters. Each filter is {fieldId,inputFieldId} or {fieldId,equals}; all filters must match. Scenarios use exact native id/name/initial/steps; their action references may name any globally planned action. Optional step.actorRoles is a list of up to 8 distinct declared role IDs. Omit it to derive the action role or use [] for an actor with no roles. Units cannot change shared fields, roles, sources, obligations, metadata or another unit. Expression IDs are local to their unit. Every node must be reachable from a guard/effect/notice/invariant root. Maximum 512 nodes per unit, 32 reference levels, 512 expanded nodes per expression and 4096 expanded nodes for the whole model. Program assembly is followed by complete native validation and independent review; these envelopes grant no approval.
${FLAT_EXPRESSION_SYNTAX}`;
