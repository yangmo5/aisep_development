// presentation-bindings.mjs — T09 verifiable presentation bindings
// (`aisep-rdl-presentation-binding/1`).
//
// DESIGN §8.1/§8.2: the prototype is an interaction projection of the same DSL.
// A presentation binding maps a UI control to a semantic object/query/command so
// that "move the oversold column" is a presentation change (it only changes the
// `presentationHash`) while "allow submitting when out of stock" is a semantic
// change (guard/effect/visibility/rule). This module is the pure contract and the
// testable boundary between the two:
//
//   * the binding records the control ID, target object ID, input / query / result
//     fields, message entries and the column order (DESIGN §8.1, T09);
//   * `validatePresentationBindings` resolves every reference against the composed
//     specification (target action/query exists, action input fields exist, query
//     projection/result fields exist, notice entries exist) and checks control kind
//     vs value type (`bool -> switch`, `integer -> number`, `text -> text`,
//     `enum -> select`, `entityRef -> reference`, `list -> list`);
//   * `classifySpecificationChange` computes the presentation/semantic partition
//     from T01's identity projections: only `presentationHash` differing is a
//     presentation-only change; any of `modelSemanticHash` / `queryModuleHash` /
//     `scenariosHash` / `qualityMeasurementsHash` / `provenanceHash` differing is a
//     semantic change;
//   * `verifyPresentationOnlyChange` reports an explicit diagnostic when a
//     "display adjustment" also changes a guard or an effect (DESIGN §8.2:
//     展示调整不允许修改 guard/effect).
//
// Reference keys deliberately reuse the T07 dependency-index key names
// (`targetObjectId`, `actionId`, `queryId`, `inputFieldId`, `fieldId`,
// `columnFieldIds`, `messageEntryId`) so the existing explicit dependency graph
// creates `binds` edges without a second reference vocabulary.
//
// Nothing here executes a command/query, writes to the store, approves anything or
// renders HTML. `valid` only means every structural reference resolves.
import {diagnostic, inspectJSON, validateStructure, ID_PATTERN} from '../dsl/schema.mjs';
import {
  canonicalHash, computeModelSemanticHash, computePresentationHash,
  computeProvenanceHash, computeQueryModuleHash, stripDisplay,
} from './identity.mjs';
import {collectRequirementObjects} from './model.mjs';

export const PRESENTATION_BINDING_SCHEMA = 'aisep-rdl-presentation-binding/1';
export const PRESENTATION_BINDINGS_SCHEMA = 'aisep-rdl-presentation-bindings/1';
export const PRESENTATION_CHANGE_SCHEMA = 'aisep-rdl-presentation-change/1';
export const PRESENTATION_BINDING_KINDS = Object.freeze(['command-form', 'query-list', 'message-entry']);
// The control kinds a projection may adapt a semantic value to.
export const PRESENTATION_CONTROL_TYPES = Object.freeze(['switch', 'number', 'text', 'select', 'reference', 'list']);
export const CONTROL_TYPE_BY_VALUE_KIND = Object.freeze({
  bool: 'switch', integer: 'number', text: 'text', enum: 'select', entityRef: 'reference', list: 'list',
});
export const PRESENTATION_NOTICE_STATUSES = Object.freeze(['allowed', 'denied', 'blocked']);
export const MAX_PRESENTATION_BINDINGS = 128;
export const MAX_PRESENTATION_CONTROLS = 64;
export const MAX_MESSAGE_ENTRIES = 8;
export const PRESENTATION_CHANGE_CATEGORIES = Object.freeze(['presentation_only', 'semantic_change', 'no_change']);
export const PRESENTATION_DIAGNOSTIC_CODES = Object.freeze([
  'PRESENTATION_SPECIFICATION_REQUIRED', 'PRESENTATION_BINDINGS_INVALID',
  'PRESENTATION_BINDING_SCHEMA_UNSUPPORTED',
  'PRESENTATION_BINDING_DUPLICATE_ID', 'PRESENTATION_BINDING_ID_COLLIDES_WITH_MODEL',
  'PRESENTATION_BINDING_DUPLICATE_CONTROL', 'PRESENTATION_KIND_UNSUPPORTED',
  'PRESENTATION_TARGET_UNKNOWN', 'PRESENTATION_TARGET_MISMATCH',
  'PRESENTATION_INPUT_FIELD_UNKNOWN', 'PRESENTATION_RESULT_FIELD_UNKNOWN',
  'PRESENTATION_QUERY_RESULT_INVALID', 'PRESENTATION_PROJECTION_FIELD_MISSING',
  'PRESENTATION_TYPE_MISMATCH', 'PRESENTATION_TYPE_UNSUPPORTED',
  'PRESENTATION_COLUMN_ORDER_INVALID', 'PRESENTATION_MESSAGE_ENTRY_INVALID',
  'PRESENTATION_KIND_FIELD_INVALID', 'PRESENTATION_CHANGE_ANALYSIS_INVALID',
  'PRESENTATION_SEMANTIC_CHANGE_FORBIDDEN', 'PRESENTATION_GUARD_CHANGE_FORBIDDEN',
  'PRESENTATION_EFFECT_CHANGE_FORBIDDEN',
]);

const string = {type: 'string', minLength: 1, pattern: '\\S'};
const id = {type: 'string', pattern: ID_PATTERN};
const nullableId = {type: ['string', 'null'], pattern: ID_PATTERN};
const controlType = {enum: [...PRESENTATION_CONTROL_TYPES]};
const noticeStatus = {enum: [...PRESENTATION_NOTICE_STATUSES]};
const closed = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter(key => !optional.includes(key)),
  additionalProperties: false,
});

const inputControlSchema = closed({controlId: id, inputFieldId: id, control: controlType});
const resultControlSchema = closed({controlId: id, fieldId: id, control: controlType});
const messageEntrySchema = closed({
  controlId: id,
  status: noticeStatus,
  noticeIndex: {type: 'integer', minimum: 0},
  messageEntryId: id,
});

/**
 * Closed `aisep-rdl-presentation-binding/1` entry. Every "not applicable" field is
 * present with `null` (queryId/actionId) or an empty array (controls/columns); a
 * missing field is a schema error rather than a silent default.
 */
export const presentationBindingSchema = closed({
  schema: {enum: [PRESENTATION_BINDING_SCHEMA]},
  id,
  kind: {enum: [...PRESENTATION_BINDING_KINDS]},
  controlId: id,
  label: string,
  targetObjectId: id,
  queryId: nullableId,
  actionId: nullableId,
  inputFields: {type: 'array', items: inputControlSchema, maxItems: MAX_PRESENTATION_CONTROLS},
  resultFields: {type: 'array', items: resultControlSchema, maxItems: MAX_PRESENTATION_CONTROLS},
  columnFieldIds: {type: 'array', items: id, uniqueItems: true, maxItems: MAX_PRESENTATION_CONTROLS},
  messageEntries: {type: 'array', items: messageEntrySchema, maxItems: MAX_MESSAGE_ENTRIES},
}, ['label']);

export const presentationBindingsSchema = {
  type: 'array', items: presentationBindingSchema, maxItems: MAX_PRESENTATION_BINDINGS,
};

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => structuredClone(value);
const array = value => (Array.isArray(value) ? value : []);
const issue = (code, objectId, path, message, severity = 'error', details = {}) => ({
  ...diagnostic(code, objectId, path, message),
  severity,
  ...details,
});
const errorDiagnostics = diagnostics => diagnostics.filter(item => item.severity !== 'info' && item.severity !== 'warning');
function dedupe(diagnostics) {
  const seen = new Set();
  const out = [];
  for (const item of diagnostics) {
    if (!plain(item)) continue;
    const key = JSON.stringify([item.code, item.objectId ?? '', item.path ?? '', item.message ?? '', item.severity ?? '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
const equalJSON = (left, right) => {
  try {
    return canonicalHash(left ?? null) === canonicalHash(right ?? null);
  } catch {
    return false;
  }
};

/** The control type a semantic value type adapts to, or null when it is not bindable. */
export function presentationControlForValueType(valueType) {
  if (!plain(valueType) || typeof valueType.kind !== 'string') return null;
  return CONTROL_TYPE_BY_VALUE_KIND[valueType.kind] ?? null;
}

function actionInputFields(action) {
  const map = new Map();
  for (const field of array(action?.inputFields)) {
    if (plain(field) && typeof field.id === 'string') map.set(field.id, field);
  }
  return map;
}
function queryInputFields(query) {
  return actionInputFields(query);
}
function queryResultElementFields(query) {
  const resultType = query?.resultType;
  if (!plain(resultType) || resultType.kind !== 'list') return null;
  const element = resultType.elementType;
  if (!plain(element) || element.kind !== 'record' || !Array.isArray(element.fields)) return null;
  return element.fields.filter(field => plain(field) && typeof field.id === 'string');
}
function projectionFieldIds(query) {
  const projection = query?.projection;
  if (!plain(projection)) return null;
  if (projection.op === 'variable') return null; // the whole row is the projection
  if (projection.op === 'record' && plain(projection.fields)) return new Set(Object.keys(projection.fields));
  return null;
}

function specificationTargets(specification) {
  const actions = new Map();
  const queries = new Map();
  const modelObjects = new Set();
  const model = specification?.model;
  if (plain(model)) {
    for (const action of array(model.actions)) {
      if (plain(action) && typeof action.id === 'string') actions.set(action.id, action);
    }
    try {
      if (typeof model.id === 'string') modelObjects.add(model.id);
      for (const object of collectRequirementObjects(model)) {
        if (object && typeof object.id === 'string') modelObjects.add(object.id);
      }
    } catch {
      // A structurally invalid model is reported by the model validator; identity
      // collision checks then rely on the IDs that could be collected.
    }
  }
  const queryModule = specification?.queryModule;
  if (plain(queryModule)) {
    if (typeof queryModule.id === 'string') modelObjects.add(queryModule.id);
    for (const query of array(queryModule.queries)) {
      if (plain(query) && typeof query.id === 'string') queries.set(query.id, query);
    }
  }
  return {actions, queries, modelObjects};
}

function checkControlType(diagnostics, {objectId, path, control, valueType, label}) {
  const expected = presentationControlForValueType(valueType);
  if (expected === null) {
    diagnostics.push(issue('PRESENTATION_TYPE_UNSUPPORTED', objectId, path, `${label} has value type ${String(valueType?.kind)} that cannot be adapted to a presentation control`));
    return;
  }
  if (control !== expected) {
    diagnostics.push(issue('PRESENTATION_TYPE_MISMATCH', objectId, path, `${label} control ${control} does not adapt value type ${String(valueType?.kind)}; expected ${expected}`));
  }
}

function checkMessageEntries(diagnostics, binding, action, index) {
  const notices = array(action?.notices);
  const path = `/presentationBindings/${index}/messageEntries`;
  for (const [entryIndex, entry] of binding.messageEntries.entries()) {
    const entryPath = `${path}/${entryIndex}`;
    const notice = notices[entry.noticeIndex];
    if (!plain(notice)) {
      diagnostics.push(issue('PRESENTATION_MESSAGE_ENTRY_INVALID', binding.id, `${entryPath}/noticeIndex`, `Message entry ${entry.messageEntryId} points at notice ${entry.noticeIndex} but the target action declares ${notices.length} notice entries`));
      continue;
    }
    if (notice.status !== entry.status) {
      diagnostics.push(issue('PRESENTATION_MESSAGE_ENTRY_INVALID', binding.id, `${entryPath}/status`, `Message entry ${entry.messageEntryId} declares status ${entry.status} but notice ${entry.noticeIndex} is ${String(notice.status)}`));
    }
  }
}

function validateBindingTarget(diagnostics, binding, index, targets) {
  const path = `/presentationBindings/${index}`;
  if (binding.kind === 'command-form' || binding.kind === 'message-entry') {
    const action = targets.actions.get(binding.targetObjectId);
    if (!action) {
      diagnostics.push(issue('PRESENTATION_TARGET_UNKNOWN', binding.id, `${path}/targetObjectId`, `Presentation binding ${binding.id} targets unknown command ${String(binding.targetObjectId)}`));
      return;
    }
    if (binding.actionId !== binding.targetObjectId) {
      diagnostics.push(issue('PRESENTATION_TARGET_MISMATCH', binding.id, `${path}/actionId`, `actionId ${String(binding.actionId)} must equal the command target ${binding.targetObjectId}`));
    }
    if (binding.queryId !== null) {
      diagnostics.push(issue('PRESENTATION_TARGET_MISMATCH', binding.id, `${path}/queryId`, 'A command binding has no query target; queryId must be null'));
    }
    const inputs = actionInputFields(action);
    for (const [controlIndex, control] of binding.inputFields.entries()) {
      const controlPath = `${path}/inputFields/${controlIndex}`;
      const field = inputs.get(control.inputFieldId);
      if (!field) {
        diagnostics.push(issue('PRESENTATION_INPUT_FIELD_UNKNOWN', binding.id, `${controlPath}/inputFieldId`, `Input control ${control.controlId} references input field ${control.inputFieldId} which is not declared by command ${action.id}`));
        continue;
      }
      checkControlType(diagnostics, {objectId: binding.id, path: `${controlPath}/control`, control: control.control, valueType: field.valueType, label: `Input ${control.inputFieldId}`});
    }
    if (binding.kind === 'command-form') {
      if (binding.resultFields.length || binding.columnFieldIds.length) {
        diagnostics.push(issue('PRESENTATION_KIND_FIELD_INVALID', binding.id, path, 'A command-form binding renders inputs/button/messages; result fields or column order belong to a query-list binding'));
      }
      checkMessageEntries(diagnostics, binding, action, index);
    } else {
      if (binding.inputFields.length || binding.resultFields.length || binding.columnFieldIds.length) {
        diagnostics.push(issue('PRESENTATION_KIND_FIELD_INVALID', binding.id, path, 'A message-entry binding binds execution messages only; it declares no inputs, result fields or column order'));
      }
      if (!binding.messageEntries.length) {
        diagnostics.push(issue('PRESENTATION_MESSAGE_ENTRY_INVALID', binding.id, `${path}/messageEntries`, 'A message-entry binding must declare at least one message entry'));
      }
      checkMessageEntries(diagnostics, binding, action, index);
    }
    return;
  }
  // query-list
  const query = targets.queries.get(binding.targetObjectId);
  if (!query) {
    diagnostics.push(issue('PRESENTATION_TARGET_UNKNOWN', binding.id, `${path}/targetObjectId`, `Presentation binding ${binding.id} targets unknown query ${String(binding.targetObjectId)}`));
    return;
  }
  if (binding.queryId !== binding.targetObjectId) {
    diagnostics.push(issue('PRESENTATION_TARGET_MISMATCH', binding.id, `${path}/queryId`, `queryId ${String(binding.queryId)} must equal the query target ${binding.targetObjectId}`));
  }
  if (binding.actionId !== null) {
    diagnostics.push(issue('PRESENTATION_TARGET_MISMATCH', binding.id, `${path}/actionId`, 'A query-list binding has no command target; actionId must be null'));
  }
  if (binding.messageEntries.length) {
    diagnostics.push(issue('PRESENTATION_KIND_FIELD_INVALID', binding.id, `${path}/messageEntries`, 'A query-list binding renders rows/columns; execution messages belong to a command-form or message-entry binding'));
  }
  const inputs = queryInputFields(query);
  for (const [controlIndex, control] of binding.inputFields.entries()) {
    const controlPath = `${path}/inputFields/${controlIndex}`;
    const field = inputs.get(control.inputFieldId);
    if (!field) {
      diagnostics.push(issue('PRESENTATION_INPUT_FIELD_UNKNOWN', binding.id, `${controlPath}/inputFieldId`, `Query input control ${control.controlId} references input field ${control.inputFieldId} which is not declared by query ${query.id}`));
      continue;
    }
    checkControlType(diagnostics, {objectId: binding.id, path: `${controlPath}/control`, control: control.control, valueType: field.valueType, label: `Query input ${control.inputFieldId}`});
  }
  const resultFields = queryResultElementFields(query);
  if (!resultFields) {
    diagnostics.push(issue('PRESENTATION_QUERY_RESULT_INVALID', binding.id, `${path}/targetObjectId`, `Query ${query.id} must declare a list-of-record resultType before its rows/columns can be bound`));
    return;
  }
  const resultById = new Map(resultFields.map(field => [field.id, field]));
  const projected = projectionFieldIds(query);
  for (const [controlIndex, control] of binding.resultFields.entries()) {
    const controlPath = `${path}/resultFields/${controlIndex}`;
    const field = resultById.get(control.fieldId);
    if (!field) {
      diagnostics.push(issue('PRESENTATION_RESULT_FIELD_UNKNOWN', binding.id, `${controlPath}/fieldId`, `Result control ${control.controlId} references field ${control.fieldId} which is not part of query ${query.id} result projection`));
      continue;
    }
    if (projected !== null && !projected.has(control.fieldId)) {
      diagnostics.push(issue('PRESENTATION_PROJECTION_FIELD_MISSING', binding.id, `${controlPath}/fieldId`, `Field ${control.fieldId} is not present in query ${query.id} explicit record projection`));
    }
    checkControlType(diagnostics, {objectId: binding.id, path: `${controlPath}/control`, control: control.control, valueType: field.valueType, label: `Result ${control.fieldId}`});
  }
  const declaredColumns = binding.resultFields.map(control => control.fieldId);
  const sortedDeclared = [...declaredColumns].sort();
  const sortedOrder = [...binding.columnFieldIds].sort();
  if (sortedDeclared.length !== sortedOrder.length || sortedDeclared.some((fieldId, index) => fieldId !== sortedOrder[index])) {
    diagnostics.push(issue('PRESENTATION_COLUMN_ORDER_INVALID', binding.id, `${path}/columnFieldIds`, 'columnFieldIds must be a permutation of the bound result fields; a display reorder changes only the sequence, never the field set'));
  }
}

/**
 * Validate `aisep-rdl-presentation-binding/1` entries against a composed
 * specification. Returns the closed normalized bindings (with a byte-derived
 * `bindingHash`) plus diagnostics. `specification` is required because every binding
 * reference must resolve to a declared semantic object.
 */
export function validatePresentationBindings(input, {specification = null, pathPrefix = ''} = {}) {
  const bindingsInput = input === undefined || input === null ? [] : input;
  if (!Array.isArray(bindingsInput)) {
    return {valid: false, diagnostics: [issue('PRESENTATION_BINDINGS_INVALID', '', pathPrefix || '/presentationBindings', 'presentationBindings must be an array of binding objects')], bindings: []};
  }
  const json = inspectJSON(bindingsInput);
  if (json.length) {
    return {valid: false, diagnostics: json.map(item => ({...item, path: `${pathPrefix}${item.path ?? ''}`})), bindings: []};
  }
  const diagnostics = [];
  if (!plain(specification)) {
    diagnostics.push(issue('PRESENTATION_SPECIFICATION_REQUIRED', '', pathPrefix || '/presentationBindings', 'A composed specification is required to resolve binding targets; a binding cannot be validated against free text'));
  }
  const targets = plain(specification) ? specificationTargets(specification) : {actions: new Map(), queries: new Map(), modelObjects: new Set()};
  const seenIds = new Set();
  const seenControls = new Set();
  const normalized = [];
  for (const [index, binding] of bindingsInput.entries()) {
    const path = `${pathPrefix}/presentationBindings/${index}`;
    const objectId = plain(binding) && typeof binding.id === 'string' ? binding.id : '';
    if (plain(binding) && typeof binding.schema === 'string' && binding.schema !== PRESENTATION_BINDING_SCHEMA) {
      diagnostics.push(issue('PRESENTATION_BINDING_SCHEMA_UNSUPPORTED', objectId, `${path}/schema`, `Unsupported presentation binding schema ${binding.schema}; expected ${PRESENTATION_BINDING_SCHEMA}`));
      continue;
    }
    const structure = validateStructure(binding, presentationBindingSchema, path, objectId);
    if (structure.length) {
      diagnostics.push(...structure);
      continue;
    }
    if (seenIds.has(binding.id)) diagnostics.push(issue('PRESENTATION_BINDING_DUPLICATE_ID', binding.id, `${path}/id`, `Presentation binding identity ${binding.id} is not unique`));
    seenIds.add(binding.id);
    if (targets.modelObjects.has(binding.id)) {
      diagnostics.push(issue('PRESENTATION_BINDING_ID_COLLIDES_WITH_MODEL', binding.id, `${path}/id`, `Binding id ${binding.id} collides with a semantic object identity; use a distinct stable binding id`));
    }
    const controlIds = [binding.controlId, ...binding.inputFields.map(control => control.controlId), ...binding.resultFields.map(control => control.controlId), ...binding.messageEntries.map(entry => entry.controlId)];
    for (const controlId of controlIds) {
      if (seenControls.has(controlId)) diagnostics.push(issue('PRESENTATION_BINDING_DUPLICATE_CONTROL', controlId, `${path}/controlId`, `Control identity ${controlId} is not unique across presentation bindings`));
      seenControls.add(controlId);
    }
    validateBindingTarget(diagnostics, binding, index, targets);
    normalized.push({
      ...clone(binding),
      // Byte-derived hash of the declared binding; display-only changes to the
      // semantic modules never enter it.
      bindingHash: canonicalHash(binding),
    });
  }
  const errors = dedupe(errorDiagnostics(diagnostics));
  return {valid: errors.length === 0, diagnostics: dedupe(diagnostics), bindings: normalized};
}

/** Closed shape check for one message-entry binding (reusable by service/T13). */
export function checkMessageEntryShape(entry) {
  if (!plain(entry)) return false;
  return validateStructure(entry, messageEntrySchema, '/messageEntries', typeof entry.controlId === 'string' ? entry.controlId : '').length === 0;
}

/** Convenience map of binding ID -> binding for consumers (service/UI/T13). */
export function presentationBindingIndex(bindings) {  const byId = new Map();
  const byControl = new Map();
  for (const binding of array(bindings)) {
    if (!plain(binding)) continue;
    if (typeof binding.id === 'string') byId.set(binding.id, binding);
    if (typeof binding.controlId === 'string') byControl.set(binding.controlId, binding);
    for (const control of [...array(binding.inputFields), ...array(binding.resultFields), ...array(binding.messageEntries)]) {
      if (plain(control) && typeof control.controlId === 'string') byControl.set(control.controlId, binding);
    }
  }
  return {byId, byControl};
}

// ---------------------------------------------------------------------------
// Presentation / semantic partition.
// ---------------------------------------------------------------------------
function specificationPartitions(specification) {
  return {
    modelSemanticHash: computeModelSemanticHash(specification?.model),
    queryModuleHash: computeQueryModuleHash(specification?.queryModule ?? null),
    presentationHash: computePresentationHash(specification),
    provenanceHash: computeProvenanceHash(specification),
    scenariosHash: canonicalHash(stripDisplay(specification?.scenarios ?? [])),
    qualityMeasurementsHash: canonicalHash(stripDisplay(specification?.qualityMeasurements ?? [])),
  };
}
const PARTITION_KEYS = Object.freeze([
  'modelSemanticHash', 'queryModuleHash', 'presentationHash', 'provenanceHash',
  'scenariosHash', 'qualityMeasurementsHash',
]);

function actionIndex(specification) {
  const map = new Map();
  const actions = array(specification?.model?.actions);
  actions.forEach((action, index) => {
    if (plain(action) && typeof action.id === 'string') map.set(action.id, {action, index, path: `/model/actions/${index}`});
  });
  return map;
}

/**
 * Exact guard/effect differences between two specifications. These are the slots a
 * presentation adjustment must never touch (DESIGN §8.2). Other semantic changes are
 * still caught by the identity partition above.
 */
export function guardEffectDifferences(before, after) {
  const changes = [];
  const beforeActions = actionIndex(before);
  const afterActions = actionIndex(after);
  const ids = [...new Set([...beforeActions.keys(), ...afterActions.keys()])].sort();
  for (const actionId of ids) {
    const previous = beforeActions.get(actionId);
    const next = afterActions.get(actionId);
    if (!previous || !next) {
      changes.push({
        objectId: actionId, slot: 'action', kind: previous ? 'removed' : 'added',
        path: (next ?? previous).path,
        message: `Command ${actionId} was ${previous ? 'removed' : 'added'}; a presentation adjustment cannot add or remove a command`,
      });
      continue;
    }
    if (!equalJSON(previous.action.guard ?? null, next.action.guard ?? null)) {
      changes.push({objectId: actionId, slot: 'guard', kind: 'modified', path: `${next.path}/guard`, message: `Command ${actionId} guard changed; presentation adjustments cannot modify guards`});
    }
    if (!equalJSON(previous.action.effects ?? null, next.action.effects ?? null)) {
      changes.push({objectId: actionId, slot: 'effects', kind: 'modified', path: `${next.path}/effects`, message: `Command ${actionId} effects changed; presentation adjustments cannot modify effects`});
    }
  }
  return changes;
}

/**
 * Classify a candidate specification diff by T01's identity partitions
 * (DESIGN §8.2: presentation fields change `presentationHash`; state, policy, rules
 * and observations change the semantic hashes).
 */
export function classifySpecificationChange({before, after} = {}) {
  if (!plain(before) || !plain(after)) {
    return {
      schema: PRESENTATION_CHANGE_SCHEMA,
      category: 'invalid',
      partitions: {before: null, after: null, differing: []},
      guardEffectChanges: [],
      requiresReview: true,
      diagnostics: [issue('PRESENTATION_CHANGE_ANALYSIS_INVALID', '', '/', 'Change classification requires two composed specification objects')],
    };
  }
  let beforePartitions;
  let afterPartitions;
  try {
    beforePartitions = specificationPartitions(before);
    afterPartitions = specificationPartitions(after);
  } catch (error) {
    return {
      schema: PRESENTATION_CHANGE_SCHEMA,
      category: 'invalid',
      partitions: {before: null, after: null, differing: []},
      guardEffectChanges: [],
      requiresReview: true,
      diagnostics: [issue('PRESENTATION_CHANGE_ANALYSIS_INVALID', '', '/', `Change classification failed: ${String(error?.message ?? error)}`)],
    };
  }
  const differing = PARTITION_KEYS.filter(key => beforePartitions[key] !== afterPartitions[key]);
  const category = differing.length === 0
    ? 'no_change'
    : (differing.length === 1 && differing[0] === 'presentationHash' ? 'presentation_only' : 'semantic_change');
  return {
    schema: PRESENTATION_CHANGE_SCHEMA,
    category,
    partitions: {before: beforePartitions, after: afterPartitions, differing},
    guardEffectChanges: guardEffectDifferences(before, after),
    // A presentation-only change still has to be confirmed as part of the whole
    // specification identity; here `requiresReview` only marks business impact.
    requiresReview: category === 'semantic_change',
    diagnostics: [],
  };
}

/**
 * Assert that `after` is a presentation-only adjustment of `before`. Guard/effect
 * differences and every semantic partition change are explicit diagnostics, never
 * silently trusted from a model-declared "presentation_only" flag.
 */
export function verifyPresentationOnlyChange({before, after} = {}) {
  const change = classifySpecificationChange({before, after});
  const diagnostics = [...change.diagnostics];
  if (change.category === 'semantic_change') {
    diagnostics.push(issue('PRESENTATION_SEMANTIC_CHANGE_FORBIDDEN', '', '/', `A presentation adjustment changed semantic identity partitions: ${change.partitions.differing.join(', ')}; route the business change through the candidate transaction and re-run independent scenarios`));
  }
  for (const difference of change.guardEffectChanges) {
    const code = difference.slot === 'guard'
      ? 'PRESENTATION_GUARD_CHANGE_FORBIDDEN'
      : difference.slot === 'effects' ? 'PRESENTATION_EFFECT_CHANGE_FORBIDDEN' : 'PRESENTATION_SEMANTIC_CHANGE_FORBIDDEN';
    diagnostics.push(issue(code, difference.objectId, difference.path, difference.message));
  }
  const errors = dedupe(errorDiagnostics(diagnostics));
  return {
    valid: change.category !== 'invalid' && errors.length === 0,
    schema: PRESENTATION_CHANGE_SCHEMA,
    category: change.category,
    diagnostics: dedupe(diagnostics),
    guardEffectChanges: change.guardEffectChanges,
    partitions: change.partitions,
    change,
  };
}

/**
 * Pure application of a presentation binding edit. Returns a cloned candidate
 * specification with only `presentationBindings` replaced; the input is never
 * mutated and no semantic module is touched. The caller still owns the revision
 * store / candidate transaction.
 */
export function applyPresentationBindings(specification, bindings) {
  const checked = validatePresentationBindings(bindings, {specification});
  if (!checked.valid) {
    return {valid: false, candidate: null, bindings: checked.bindings, diagnostics: checked.diagnostics, change: null};
  }
  const candidate = clone(specification);
  candidate.presentationBindings = clone(bindings);
  const change = classifySpecificationChange({before: specification, after: candidate});
  return {valid: true, candidate, bindings: checked.bindings, diagnostics: checked.diagnostics, change};
}
