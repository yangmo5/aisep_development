import {validChineseCopy} from '../../../hci/question-round.mjs';
import {canonicalHash} from '../../../../identity-core.mjs';
import {isSafeSpaceId} from '../../../schema.mjs';
import {draftNarrativeEntries, isCanonicalEnglish, MAX_CLAUSE_INTERPRETATION_LENGTH} from '../../../drafting/draft-language.mjs';
import {validateRecurringQuestions} from '../../../hci/recurring-clarification.mjs';
import {CONFIG_AXIS_IDS, INVARIANT_KINDS, INVARIANT_VIOLATION_POLICIES} from '../../../drafting/draft-config.mjs';
import {assignDraftSourceIds, DRAFT_ROLE_EXTENSION_KEYS} from '../../../drafting/draft-schema.mjs';
import {resolveDraftProposedOptions} from '../../../drafting/draft-compiler.mjs';
import {MODELING_DECLARATIONS_SCHEMA, MODELING_UNIT_SCHEMA, MODELING_FLAT_LIMITS, MODELING_DECLARATION_MAXIMUMS,
  parseModelingDeclarations, parseModelingUnit} from '../../modeling-flat-draft.mjs';
import {jsonClone, parseStrictWorkflowJson, plainWorkflowObject as plain, validateWorkflowRoleResult,
  workflowError, workflowRoleQuoteMatches} from '../contracts.mjs';
import {validateWorkflowKnowledgeContext} from '../packets.mjs';
import {hasSuccessfulActionExpectation} from '../trajectory-expectations.mjs';
import {buildClauseDirectory, MAX_ADJACENT_CLAUSE_CHARS, MAX_EXTRACTION_CLAUSES} from './context-slices.mjs';

const packetCode = 'WORKFLOW_V2_PACKET_INVALID';
const resultCode = 'WORKFLOW_V2_RESULT_INVALID';
const MAX_CUMULATIVE_OBLIGATIONS = 10000;
export const MAX_PROPERTY_RECORD_COLUMNS = 16;
const splitObligationKinds = new Set(['behavior', 'invariant', 'permission', 'quality', 'unknown', 'policy', 'observation',
  'exception', 'scope', 'goal', 'example', 'interaction_request', 'decision', 'structure', 'validation', 'required-capability']);
const roles = {
  extractor: [[], ['focusQuestion', 'compactSpecView', 'resolvedDecisions', 'existingObligationIds', 'gapsToRepair', 'deferredQuestions', 'changeContext', 'supportingSources', 'adjacentClauseContext']],
  'domain.schema': [['obligations'], ['compactSpecView', 'knowledge', 'repairDiagnostics', 'transcriptClauses', 'declarationProposal', 'protectedScenarios']],
  'domain.unit': [['declarations', 'unitId'], ['declarationsHash', 'obligations', 'acceptedDependencies', 'compactSpecView', 'repairDiagnostics', 'repairContext', 'unitProposal', 'protectedActionInputs']],
  'property.unit': [['unitId', 'declarationsHash', 'plan', 'actionSignatures', 'entities', 'roles', 'obligations'], ['repairDiagnostics', 'scenarioBaseline', 'declarationContext', 'repairContext', 'requireSuccessfulActionExpectation', 'nativeDefaultOverrides', 'unitProposal']],
  'semantic.auditor': [['obligations', 'compactSpecView', 'executableSpec', 'verification'], ['properties']],
  knowledge: [['questions', 'records'], ['obligations']],
};
const sections = ['actions', 'queries', 'invariants', 'scenarios'];
const ownership = {actions: 'actionIds', queries: 'queryIds', invariants: 'invariantIds', scenarios: 'scenarioIds'};
const closed = (value, required, optional = []) => plain(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const array = (value, limit = 128) => Array.isArray(value) && value.length <= limit;
const unique = values => new Set(values).size === values.length;
const ids = (values, limit) => array(values, limit) && values.every(isSafeSpaceId) && unique(values);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const text = (value, max = 4000) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !value.includes('\0');
const diagnosticCode = value => text(value, 100) && /^[A-Z][A-Z0-9_]*$/.test(value);
const check = (condition, code, path, message) => {
  if (!condition) throw workflowError(code, message, [{code, path, message}]);
};
const withNative = fn => {
  try {return fn();} catch (error) {
    if (error.code !== 'WORKFLOW_MODELING_FLAT_INVALID') throw error;
    throw workflowError(error.code, error.message, error.diagnostics);
  }
};

function validateEvidence(evidence) {
  check(closed(evidence, ['sources'], ['clauses', 'interactionContext']) && array(evidence.clauses ?? [], 10000),
    packetCode, '/evidence', 'Provide frozen sources and optional clause spans and interaction context.');
  const sources = new Map((Array.isArray(evidence.sources) ? evidence.sources : []).map(source => [source?.id, source?.text]));
  const clauses = (evidence.clauses ?? []).map((clause, index) => {
    const path = `/evidence/clauses/${index}`;
    check(closed(clause, ['sourceId', 'start', 'end'], ['clauseId', 'text', 'charLen', 'tag', 'status'])
      && (clause.clauseId === undefined || isSafeSpaceId(clause.clauseId)), packetCode, path,
    'A clause requires a native source span with optional directory metadata.');
    const {sourceId, start, end} = clause;
    const body = sources.get(sourceId);
    check((clause.text === undefined || typeof body === 'string' && clause.text === body.slice(start, end))
      && (clause.charLen === undefined || clause.charLen === end - start), packetCode, path, 'Clause metadata must preserve exact UTF-16 evidence.');
    return {sourceId, start, end};
  });
  const native = {sources: evidence.sources, clauses, interactionContext: evidence.interactionContext ?? []};
  const directory = buildClauseDirectory(native);
  const clauseIds = directory.map((entry, index) => evidence.clauses[index].clauseId ?? entry.clauseId);
  check(unique(clauseIds), packetCode, '/evidence/clauses', 'Clause IDs must be distinct.');
  return new Map(directory.map(({sourceId, start, end}, index) => [clauseIds[index], sources.get(sourceId).slice(start, end)]));
}

const englishFrom = evidence => {
  const sources = evidence.sources.map(source => source.text);
  return value => text(value) && isCanonicalEnglish(value, sources);
};

function isObligation(item, english) {
  return closed(item, ['id', 'clauseIds', 'kind', 'actors', 'summary', 'constraint', 'sourceQuote'])
    && isSafeSpaceId(item.id) && ids(item.clauseIds) && item.clauseIds.length > 0
    && splitObligationKinds.has(item.kind) && array(item.actors, 32) && unique(item.actors) && item.actors.every(english)
    && english(item.summary) && english(item.constraint) && text(item.sourceQuote, 20000);
}

function isGap(gap, english, optional) {
  return closed(gap, ['id', 'question', 'reason', 'kind', 'required'], optional) && isSafeSpaceId(gap.id)
    && english(gap.question) && english(gap.reason) && ['user-fact', 'design-choice'].includes(gap.kind)
    && typeof gap.required === 'boolean';
}

function checkPlan(plan, kind, path, code) {
  const domain = kind === 'domain';
  const owned = domain ? ['actionIds', 'queryIds'] : ['invariantIds', 'scenarioIds'];
  check(closed(plan, ['id', 'clauseIds', ...owned, ...(domain ? ['dependsOn'] : [])]) && isSafeSpaceId(plan.id)
    && owned.every(key => ids(plan[key], 24)) && ids(plan.clauseIds)
    && (!domain || ids(plan.dependsOn, MODELING_FLAT_LIMITS.units)), code, path,
  'A unit plan must declare its exact owned IDs, clause IDs and domain dependencies.');
  check(owned.some(key => plan[key].length > 0), code, path, domain
    ? 'A domain unit must own at least one action or query. Populate actionIds or queryIds, or remove the unit if it only carries metadata.'
    : 'A property unit must own at least one invariant or scenario. Populate invariantIds or scenarioIds, or remove the unit if it only carries metadata.');
}

const nativePlan = plan => ({id: plan.id, actionIds: plan.actionIds ?? [], queryIds: plan.queryIds ?? [],
  invariantIds: plan.invariantIds ?? [], scenarioIds: plan.scenarioIds ?? []});

/** Project both role plans onto the existing flat draft codec and enforce the full V2 DAG. */
export function projectSplitModelingDeclarations(content, {sourceIds} = {}) {
  const value = jsonClone(content, resultCode, MODELING_FLAT_LIMITS.contentChars);
  check(plain(value), resultCode, '', 'Return a split declaration JSON object.');
  for (const key of Object.keys(value)) {
    const path = '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
    check(['schema', 'draft', 'units', 'propertyUnits'].includes(key), resultCode, path, key === 'clauseKinds'
      ? 'Put clauseKinds at draft.clauseKinds, in original clause order.'
      : 'Remove the extra top-level key. The split declaration envelope permits only schema, draft, units and propertyUnits.');
  }
  check(value.schema === MODELING_DECLARATIONS_SCHEMA, resultCode, '/schema', 'Use the native modeling declarations schema.');
  check(plain(value.draft), resultCode, '/draft', 'Include the shared draft as an object.');
  check(!Object.hasOwn(value.draft, 'trajectory'), resultCode, '/draft/trajectory',
    'Omit draft.trajectory. Assign scenarios to property unit plans.');
  check(Array.isArray(value.units) && value.units.length > 0, resultCode, '/units', 'Include a nonempty array of domain unit plans.');
  check(Array.isArray(value.propertyUnits), resultCode, '/propertyUnits',
    'Include propertyUnits as an array, which may be empty when no property plans are needed.');
  check(value.units.length + value.propertyUnits.length <= MODELING_FLAT_LIMITS.units, resultCode, '',
    `Split declarations support at most ${MODELING_FLAT_LIMITS.units} combined domain and property unit plans.`);
  value.units.forEach((plan, index) => checkPlan(plan, 'domain', `/units/${index}`, resultCode));
  value.propertyUnits.forEach((plan, index) => checkPlan(plan, 'property', `/propertyUnits/${index}`, resultCode));
  const plans = new Map(value.units.map(plan => [plan.id, plan]));
  const complete = new Set(), active = new Set();
  function visit(plan) {
    if (complete.has(plan.id)) return;
    check(!active.has(plan.id), 'WORKFLOW_DAG_INVALID', '/units', 'Domain unit dependencies must be acyclic.');
    active.add(plan.id);
    for (const id of plan.dependsOn) {
      check(plans.has(id), 'WORKFLOW_DAG_INVALID', '/units', 'A dependency must name a planned domain unit.');
      visit(plans.get(id));
    }
    active.delete(plan.id);
    complete.add(plan.id);
  }
  value.units.forEach(visit);
  let native;
  try {
    native = parseModelingDeclarations({schema: value.schema, draft: value.draft,
      units: [...value.units, ...value.propertyUnits].map(nativePlan)}, {sourceIds});
  } catch (error) {
    if (error.code === 'WORKFLOW_MODELING_FLAT_INVALID') {
      error.diagnostics = error.diagnostics.map(diagnostic => {
        const path = diagnostic.path.replace(/^\/units\/(\d+)(?=\/|$)/, (prefix, index) => {
          const propertyIndex = Number(index) - value.units.length;
          return propertyIndex < 0 ? prefix : '/propertyUnits/' + propertyIndex;
        });
        return {...diagnostic, path};
      });
    }
    throw error;
  }
  const hasSharedList = native.draft.entities.some(entity => entity.fields.some(field => field.type === 'list'));
  if (!hasSharedList) {
    const diagnostics = value.units.flatMap((plan, unitIndex) => plan.queryIds.map((id, queryIndex) => ({
      code: 'WORKFLOW_MODELING_FLAT_INVALID', path: `/units/${unitIndex}/queryIds/${queryIndex}`,
      message: `Query ${id} requires a shared list(record) field in draft.entities. Declare an entity field with type "list" and element.fields containing the typed row columns.`,
    })));
    if (diagnostics.length) throw workflowError('WORKFLOW_MODELING_FLAT_INVALID', diagnostics[0].message, diagnostics);
  }
  return native;
}

/** Preserve full-plan identity before rebinding to the private native projection. */
export function projectSplitModelingUnit(value, kind, {unitId, declarationsHash, nativeDeclarations}) {
  const forbidden = kind === 'domain' ? ['invariants', 'scenarios'] : ['actions', 'queries'];
  check(closed(value, ['schema', 'unitId', 'declarationsHash', 'nodes', ...sections])
    && value.schema === MODELING_UNIT_SCHEMA && value.unitId === unitId && value.declarationsHash === declarationsHash,
  resultCode, '', 'The unit must return the exact flat schema, assigned unit ID and full split declaration hash.');
  for (const section of forbidden) check(Array.isArray(value[section]) && value[section].length === 0,
    resultCode, `/${section}`, `The ${kind} unit cannot emit ${section}.`);
  return {...value, declarationsHash: canonicalHash(nativeDeclarations)};
}

function checkActionSignatures(signatures, path) {
  check(array(signatures, 24) && unique(signatures.map(item => item?.id)), packetCode, path,
    'Use distinct read-only action signatures.');
  for (const [index, item] of signatures.entries()) {
    check(closed(item, ['id', 'entityId', 'inputFields', 'allowedRoles'], ['name']) && isSafeSpaceId(item.id) && isSafeSpaceId(item.entityId)
      && (item.name === undefined || text(item.name, 80)) && ids(item.allowedRoles, 16) && array(item.inputFields, 16)
      && unique(item.inputFields.map(field => field?.id)) && item.inputFields.every(field => closed(field, ['id', 'type'], ['name', 'unit', 'minimum'])
        && isSafeSpaceId(field.id) && ['integer', 'bool', 'text'].includes(field.type)
        && (field.name === undefined || text(field.name, 80))
        && (field.unit === undefined || field.type === 'integer' && text(field.unit, 40))
        && (field.minimum === undefined || field.type === 'integer' && Number.isSafeInteger(field.minimum))),
    packetCode, `${path}/${index}`, 'An action signature contains only its ID, owner, scalar inputs, allowed roles and optional name.');
  }
}

function scalar(type, value) {
  return type === 'integer' ? Number.isSafeInteger(value) : typeof value === (type === 'bool' ? 'boolean' : 'string');
}

export function scenarioScalarType(value) {
  if (typeof value === 'string') return 'text';
  if (typeof value === 'boolean') return 'bool';
  return Number.isSafeInteger(value) ? 'integer' : null;
}

export function scenarioInputTypes(input) {
  return Object.fromEntries(Object.entries(input).map(([id, value]) => [id, scenarioScalarType(value)]));
}

export function inputSignatureMismatch(inputs, inputTypes, {partial = false} = {}) {
  const incompatible = inputs.find(({id, type}) => !Object.hasOwn(inputTypes, id) || inputTypes[id] !== type);
  return incompatible?.id ?? (partial ? undefined : Object.keys(inputTypes).find(id => !inputs.some(field => field.id === id)));
}

const scalarTypeMap = (value, max = 16) => plain(value) && Object.keys(value).length <= max
  && Object.entries(value).every(([id, type]) => isSafeSpaceId(id) && ['text', 'bool', 'integer'].includes(type));

function checkSchemaProtectedScenarios(scenarios) {
  check(array(scenarios, 6) && scenarios.length > 0 && unique(scenarios.map(item => item?.path)) && scenarios.every(item =>
    closed(item, ['path', 'steps', 'stateFields'], ['scenarioId']) && typeof item.path === 'string'
    && /^(?:\/scenarios\/[0-4]|\/trajectory)$/u.test(item.path)
    && (item.path === '/trajectory' && item.scenarioId === undefined || isSafeSpaceId(item.scenarioId))
    && array(item.steps, 8) && item.steps.every(step => closed(step, ['actionId', 'inputTypes'])
      && isSafeSpaceId(step.actionId) && scalarTypeMap(step.inputTypes))
    && plain(item.stateFields) && Object.entries(item.stateFields).length <= 144
    && Object.entries(item.stateFields).every(([id, shape]) => isSafeSpaceId(id)
      && (closed(shape, ['type']) && ['text', 'bool', 'integer'].includes(shape.type)
        || closed(shape, ['type'], ['columns']) && shape.type === 'list'
          && (shape.columns === undefined || scalarTypeMap(shape.columns, MAX_PROPERTY_RECORD_COLUMNS))))),
  packetCode, '/protectedScenarios', 'Provide only compact immutable scenario IDs, state shapes and input signatures.');
}

export function assertProtectedDomainActionInputs(unit, protectedActionInputs = []) {
  if (!protectedActionInputs.length) return;
  const signatures = new Map(unit.actions.map(action => [action.id, action.inputFields]));
  for (const {actionId, path, inputTypes} of protectedActionInputs) {
    const inputs = signatures.get(actionId);
    const inputId = inputs && inputSignatureMismatch(inputs, inputTypes);
    if (inputs && inputId === undefined) continue;
    const inputPath = inputId === undefined ? path : `${path}/${inputId.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    const message = `Keep the input IDs and types of ${actionId} compatible with the protected scenario step.`;
    const error = workflowError(resultCode, message, [{code: resultCode, objectId: actionId, path: inputPath, message}]);
    error.unitId = unit.unitId;
    throw error;
  }
}

function checkPropertyField(field, path, add) {
  const id = field?.id;
  if (!closed(field, ['id', 'type'], ['name', 'unit', 'default', 'minimum', 'sourceIds', 'element']) || !isSafeSpaceId(id)) {
    add(path, id, 'Use closed native field declarations with safe IDs.');
    return;
  }
  if (field.name !== undefined && !text(field.name, 80) || field.unit !== undefined && !text(field.unit, 40)
    || field.minimum !== undefined && !Number.isSafeInteger(field.minimum)) {
    add(path, id, 'Use a native field name, unit and integer minimum.');
  }
  if (field.sourceIds !== undefined && !ids(field.sourceIds, 32)) {
    add(`${path}/sourceIds`, id, 'A field accepts at most 32 distinct safe source IDs.');
  }
  if (['integer', 'bool', 'text'].includes(field.type)) {
    if (Object.hasOwn(field, 'element')) add(`${path}/element`, id, 'Only list fields declare element.');
    if (field.default !== undefined && !scalar(field.type, field.default)) add(`${path}/default`, id, 'The default must match the field type.');
    return;
  }
  if (field.type !== 'list' || !closed(field.element, ['fields'])) {
    add(path, id, 'Use a scalar field or a list with declared record columns.');
    return;
  }
  if (!array(field.element.fields, MAX_PROPERTY_RECORD_COLUMNS)) {
    add(`${path}/element/fields`, id, `A list accepts at most ${MAX_PROPERTY_RECORD_COLUMNS} record columns.`);
    return;
  }
  const columns = new Map();
  for (const [index, column] of field.element.fields.entries()) {
    if (!closed(column, ['id', 'type'], ['name', 'unit']) || !isSafeSpaceId(column.id)
      || !['integer', 'bool', 'text'].includes(column.type) || column.name !== undefined && !text(column.name, 80)
      || column.unit !== undefined && !text(column.unit, 40)) {
      add(`${path}/element/fields/${index}`, id, 'A list record column must use a closed native scalar field declaration.');
      continue;
    }
    columns.set(column.id, column.type);
  }
  if (field.default === undefined) return;
  if (!array(field.default, 128)) {
    add(`${path}/default`, id, 'A list default accepts at most 128 records.');
    return;
  }
  for (const [index, row] of field.default.entries()) {
    const rowPath = `${path}/default/${index}`;
    if (!plain(row)) {
      add(rowPath, id, 'A list default record must be an object.');
      continue;
    }
    for (const [columnId, value] of Object.entries(row)) {
      if (!columns.has(columnId) || !scalar(columns.get(columnId), value)) {
        const key = columnId.replaceAll('~', '~0').replaceAll('/', '~1');
        add(`${rowPath}/${key}`, id, 'The list default value must match a declared column type.');
      }
    }
  }
}

function checkPropertyRole(role, path, add) {
  const id = role?.id;
  if (!closed(role, ['id'], ['name', ...DRAFT_ROLE_EXTENSION_KEYS]) || !isSafeSpaceId(id)
    || !['name', 'privilege', 'userType'].every(key => role[key] === undefined || text(role[key], 80))
    || role.odooGroups !== undefined && !(array(role.odooGroups, 4) && role.odooGroups.every(item => text(item, 128)))) {
    add(path, id, 'Use a closed native role declaration with bounded role bindings.');
    return;
  }
  if (role.recordRules === undefined) return;
  if (!array(role.recordRules, 8)) {
    add(`${path}/recordRules`, id, 'A role accepts at most 8 record rules.');
    return;
  }
  const rowField = value => value === undefined || closed(value, ['containerFieldId', 'elementFieldId'])
    && isSafeSpaceId(value.containerFieldId) && isSafeSpaceId(value.elementFieldId);
  const scopedField = clause => closed(clause, ['kind', 'fieldId'], ['rowField']) && isSafeSpaceId(clause.fieldId)
    && ['own', 'partner', 'company'].includes(clause.kind) && rowField(clause.rowField);
  for (const [index, rule] of role.recordRules.entries()) {
    const rulePath = `${path}/recordRules/${index}`;
    if (!closed(rule, ['entityId', 'operations', 'scope']) || !isSafeSpaceId(rule.entityId)
      || !array(rule.operations, 4) || !rule.operations.every(operation => ['read', 'create', 'update', 'delete'].includes(operation))) {
      add(rulePath, id, 'Use a closed record rule with a safe entity ID and native operations.');
      continue;
    }
    const {scope} = rule;
    if (scopedField(scope) || closed(scope, ['kind']) && scope.kind === 'all') continue;
    if (closed(scope, ['kind', 'clauses']) && scope.kind === 'allOf') {
      if (!array(scope.clauses, 8) || !scope.clauses.every(scopedField)) {
        add(`${rulePath}/scope/clauses`, id, 'An allOf scope accepts at most 8 native scoped-field clauses.');
      }
    } else add(`${rulePath}/scope`, id, 'Use a closed native record rule scope.');
  }
}

/** Use the same declaration boundary at Schema acceptance and Property dispatch. */
export function propertyDeclarationDiagnostics({entities, roles}) {
  const diagnostics = [];
  const add = (path, objectId, message) => diagnostics.push({code: resultCode, path, objectId, message, severity: 'error'});
  if (!array(entities, 12)) add('/entities', '', 'Use at most 12 native entity declarations.');
  else for (const [index, entity] of entities.entries()) {
    const path = `/entities/${index}`;
    if (!closed(entity, ['id', 'fields'], ['name', 'odooModel']) || !isSafeSpaceId(entity.id)
      || !['name', 'odooModel'].every(key => entity[key] === undefined || text(entity[key], 80))) {
      add(path, entity?.id, 'Use a closed native entity declaration with a safe ID.');
      continue;
    }
    if (!array(entity.fields, 12)) add(`${path}/fields`, entity.id, 'An entity accepts at most 12 fields.');
    else entity.fields.forEach((field, index) => checkPropertyField(field, `${path}/fields/${index}`, add));
  }
  if (!array(roles, 8)) add('/roles', '', 'Use at most 8 native role declarations.');
  else roles.forEach((role, index) => checkPropertyRole(role, `/roles/${index}`, add));
  return diagnostics;
}

function checkPropertyDeclarationContext(value) {
  const context = value.declarationContext;
  const owned = [...value.plan.invariantIds, ...value.plan.scenarioIds];
  const nativeMetadataText = (value, max) => typeof value === 'string' && text(value, 2 * max) && [...value].length <= max;
  check(closed(context, [], ['notes', 'clauseInterpretations'])
    && (context.notes === undefined || array(context.notes, 8) && context.notes.every(note => nativeMetadataText(note, 500)))
    && (context.clauseInterpretations === undefined || array(context.clauseInterpretations, 64)
      && context.clauseInterpretations.every(item => closed(item, ['interpretation', 'objectRefs'])
        && nativeMetadataText(item.interpretation, MAX_CLAUSE_INTERPRETATION_LENGTH) && ids(item.objectRefs, 16)
        && item.objectRefs.length > 0 && item.objectRefs.every(id => owned.includes(id)))),
  packetCode, '/declarationContext', 'Schema metadata may contain bounded shared notes and interpretations that name only owned Property IDs.');
}

function checkPropertyRepairContext(value) {
  const context = value.repairContext;
  const path = '/repairContext';
  check(closed(context, ['counterexample', 'invariants', 'nodes', 'evidence']), packetCode, path,
    'A Property repair supplies only native trace evidence, owned invariants and their flat expression nodes.');
  const trace = context.counterexample;
  check(closed(trace, ['id', 'kind', 'culpritUnitIds', 'touchedActionIds', 'violatedObjectId', 'violatedConstraintIds',
    'steps', 'expected', 'actual', 'diagnostics'], ['trajectoryId', 'initialState'])
    && isSafeSpaceId(trace.id) && ['trajectory', 'invariant', 'permission', 'closure', 'schema'].includes(trace.kind) && ids(trace.culpritUnitIds, MODELING_FLAT_LIMITS.units)
    && trace.culpritUnitIds.includes(value.unitId) && ids(trace.touchedActionIds, MODELING_DECLARATION_MAXIMUMS.actions)
    && ids(trace.violatedConstraintIds, MODELING_DECLARATION_MAXIMUMS.invariants)
    && (trace.violatedObjectId === null || isSafeSpaceId(trace.violatedObjectId))
    && (trace.trajectoryId === undefined || isSafeSpaceId(trace.trajectoryId))
    && array(trace.steps, 64) && trace.steps.every(step => closed(step, ['id', 'status'],
      ['actionId', 'queryId', 'actorId', 'actorRoles', 'input', 'reasonCodes', 'diagnostics', 'violatedConstraintIds'])
      && isSafeSpaceId(step.id) && typeof step.status === 'string')
    && (trace.expected === null || closed(trace.expected, ['status'], ['state', 'includesRow', 'worldUnchanged', 'notices', 'distinctNoticesFrom']))
    && (trace.actual === null || closed(trace.actual, ['status'], ['before', 'after', 'rows', 'reasonCodes', 'assertions', 'matchedRow', 'unchanged', 'matchedNotices', 'violatedConstraintIds']))
    && array(trace.diagnostics), packetCode, `${path}/counterexample`, 'Use an exact native trace for the assigned Property repair.');
  const targetIds = trace.violatedConstraintIds.filter(id => value.plan.invariantIds.includes(id));
  check(targetIds.length > 0 && array(context.invariants, MODELING_DECLARATION_MAXIMUMS.invariants)
    && context.invariants.length === targetIds.length && unique(context.invariants.map(item => item?.id))
    && context.invariants.every(item => closed(item, ['id', 'condition'], ['text', 'kind', 'axisId', 'configConditionId', 'violationPolicy', 'sourceIds'])
      && targetIds.includes(item.id) && isSafeSpaceId(item.condition)
      && (item.text === undefined || typeof item.text === 'string' && [...item.text].length <= 300)
      && (item.kind === undefined || INVARIANT_KINDS.includes(item.kind))
      && (item.axisId === undefined || CONFIG_AXIS_IDS.includes(item.axisId))
      && (item.configConditionId === undefined || isSafeSpaceId(item.configConditionId))
      && (item.violationPolicy === undefined || INVARIANT_VIOLATION_POLICIES.includes(item.violationPolicy))
      && (item.sourceIds === undefined || ids(item.sourceIds, 256))) && array(context.nodes, MODELING_FLAT_LIMITS.nodes),
  packetCode, path, 'Include exactly the violated invariants owned by the assigned Property plan.');
  validateEvidence(context.evidence);
  // The native codec checks closed flat records, types, graph reachability, source references and budgets.
  // The private declaration projection uses signatures only, since no Domain bodies belong in this packet.
  const actionPlanId = value.unitId === 'repair.signatures' ? 'repair.signature.plan' : 'repair.signatures';
  const declarations = {schema: MODELING_DECLARATIONS_SCHEMA,
    draft: {schema: 'aisep-rdl-space-draft/1', title: 'Property repair', entities: value.entities, roles: value.roles,
      holes: [], actions: [], queries: [], invariants: [], scenarios: []},
    units: [{id: actionPlanId, actionIds: value.actionSignatures.map(item => item.id), queryIds: [], invariantIds: [], scenarioIds: []},
      {id: value.unitId, actionIds: [], queryIds: [], invariantIds: targetIds, scenarioIds: []}]};
  try {
    parseModelingUnit({schema: MODELING_UNIT_SCHEMA, unitId: value.unitId, declarationsHash: canonicalHash(declarations),
      nodes: context.nodes, invariants: context.invariants, actions: [], queries: [], scenarios: []},
    {declarations, sourceIds: [...new Set(value.evidence.sources.map(source => source.id))]});
  } catch (error) {
    if (error.code !== 'WORKFLOW_MODELING_FLAT_INVALID') throw error;
    check(false, packetCode, path, `Invalid isolated Property repair context: ${error.message}`);
  }
}

const draftTypeDefaults = {integer: 0, bool: false, list: [], text: ''};
const draftFieldDefault = field => field.default ?? draftTypeDefaults[field.type];

export function projectNativeDefaultOverrides(draft) {
  const baseFields = new Map(draft.entities.flatMap(entity => entity.fields.map(field => [field.id, field])));
  const selected = resolveDraftProposedOptions(draft.holes ?? []) ?? [];
  const overrides = new Map();
  for (const {option} of selected) for (const entity of option.overlay?.entities ?? []) for (const field of entity.fields ?? []) {
    if (baseFields.has(field.id) && field.default !== undefined) overrides.set(field.id, field.default);
  }
  return Object.fromEntries([...overrides].filter(([id, value]) => canonicalHash(value) !== canonicalHash(draftFieldDefault(baseFields.get(id)))));
}

export function hasSuccessfulDefaultActionExpectation(scenario, entities, overrides = {}) {
  if (!hasSuccessfulActionExpectation(scenario)) return false;
  // The compiler fills omitted base values before merging the selected fragment defaults in native replay.
  const values = new Map(entities.flatMap(entity => entity.fields.map(field => [field.id, draftFieldDefault(field)])));
  const initial = scenario.initial ?? {};
  for (const [id, baseValue] of values) {
    const startingValue = Object.hasOwn(initial, id) ? initial[id] : baseValue;
    const selectedDefault = Object.hasOwn(overrides, id) ? overrides[id] : baseValue;
    if (canonicalHash(startingValue) !== canonicalHash(selectedDefault)) return false;
  }
  return true;
}

function checkPropertyPacket(value) {
  checkPlan(value.plan, 'property', '/plan', packetCode);
  check(value.unitId === value.plan.id && hash(value.declarationsHash), packetCode, '/plan', 'Property synthesis requires exactly its assigned plan.');
  check(propertyDeclarationDiagnostics(value).length === 0, packetCode, '/entities',
    'Isolated context accepts closed entity and role declarations without action bodies.');
  checkActionSignatures(value.actionSignatures, '/actionSignatures');
  check(value.actionSignatures.length > 0, packetCode, '/actionSignatures', 'Property synthesis requires at least one action signature.');
  if (value.requireSuccessfulActionExpectation !== undefined) check(value.requireSuccessfulActionExpectation === true && value.plan.scenarioIds.length > 0,
    packetCode, '/requireSuccessfulActionExpectation', 'Provide a true success-path requirement only for a unit assigned to author scenarios.');
  if (value.nativeDefaultOverrides !== undefined) {
    const fieldIds = new Set(value.entities.flatMap(entity => entity.fields.map(field => field.id)));
    check(value.requireSuccessfulActionExpectation === true && plain(value.nativeDefaultOverrides)
      && Object.keys(value.nativeDefaultOverrides).every(id => fieldIds.has(id)), packetCode, '/nativeDefaultOverrides',
    'Use only server-projected default overrides for declared persistent fields.');
  }
  if (value.declarationContext !== undefined) checkPropertyDeclarationContext(value);
  if (value.repairContext !== undefined) checkPropertyRepairContext(value);
  if (value.scenarioBaseline !== undefined) {
    const roleIds = new Set(value.roles.map(role => role.id));
    check(array(value.scenarioBaseline, 5) && value.scenarioBaseline.every(item =>
      closed(item, ['id', 'name', 'steps'], ['initial']) && value.plan.scenarioIds.includes(item.id) && text(item.name, 80)
      && array(item.steps, 8) && item.steps.every(step => closed(step, ['id', 'actionId', 'input'], ['label', 'actorId', 'actorRoles', 'expect'])
        && (!Object.hasOwn(step, 'actorRoles') || ids(step.actorRoles, 8) && step.actorRoles.every(id => roleIds.has(id)))
        && (step.expect === undefined || closed(step.expect, ['status'], ['state', 'worldUnchanged', 'notices', 'distinctNoticesFrom'])))),
    packetCode, '/scenarioBaseline', 'Include only protected scenarios owned by this property unit, with declared actor roles.');
  }
}
function checkOptionalFields(value, english) {
  if (Object.hasOwn(value, 'obligations')) check(array(value.obligations, MAX_CUMULATIVE_OBLIGATIONS) && unique(value.obligations.map(item => item?.id))
    && value.obligations.every(item => isObligation(item, english)), packetCode, '/obligations', 'Use closed typed obligation records.');
  if (Object.hasOwn(value, 'compactSpecView')) check(plain(value.compactSpecView), packetCode, '/compactSpecView', 'Use the compact specification object.');
  if (Object.hasOwn(value, 'repairDiagnostics')) {
    const nativeMetadataRepair = Object.hasOwn(value, 'declarationProposal');
    check(array(value.repairDiagnostics, nativeMetadataRepair ? Infinity : 128) && value.repairDiagnostics.every(item =>
      closed(item, ['code', 'message'], ['path', 'objectId', 'severity', 'check']) && diagnosticCode(item.code)
      && text(item.message, nativeMetadataRepair ? Infinity : 4000)
      && ['path', 'objectId', 'severity', 'check'].every(key => item[key] === undefined || typeof item[key] === 'string')),
    packetCode, '/repairDiagnostics', 'Repair diagnostics must be flat native messages without executable bodies.');
  }
}

function checkAdjacentClauseContext(context, evidence, clauses) {
  check(array(context, MAX_EXTRACTION_CLAUSES) && unique(context.map(item => item?.clauseId)),
    packetCode, '/adjacentClauseContext', 'Bound adjacent context to distinct assigned clauses.');
  const assigned = new Map([...clauses.keys()].map((clauseId, index) => [clauseId, evidence.clauses[index]]));
  const sources = new Map(evidence.sources.map(({id, text}) => [id, text]));
  for (const [index, item] of context.entries()) {
    const path = `/adjacentClauseContext/${index}`;
    const clause = assigned.get(item?.clauseId);
    check(clause && closed(item, ['clauseId'], ['before', 'after']) && (item.before || item.after),
      packetCode, path, 'Link each adjacent excerpt to one assigned clause.');
    for (const side of ['before', 'after']) {
      if (!Object.hasOwn(item, side)) continue;
      const excerpt = item[side];
      const body = sources.get(clause.sourceId);
      check(closed(excerpt, ['start', 'end', 'text']) && Number.isSafeInteger(excerpt.start) && Number.isSafeInteger(excerpt.end)
        && excerpt.start >= 0 && excerpt.start < excerpt.end && excerpt.end <= body.length
        && excerpt.end - excerpt.start <= MAX_ADJACENT_CLAUSE_CHARS
        && (side === 'before' ? excerpt.end <= clause.start : excerpt.start >= clause.end)
        && excerpt.text === body.slice(excerpt.start, excerpt.end)
        && !evidence.clauses.some(span => span.sourceId === clause.sourceId && excerpt.start < span.end && excerpt.end > span.start),
      packetCode, `${path}/${side}`, 'Supply a bounded verbatim excerpt outside the assigned spans on its indicated side.');
    }
  }
}

export function validateV2SpecialistPacket(role, packet) {
  check(Object.hasOwn(roles, role), 'WORKFLOW_ROLE_INVALID', '', 'Unknown V2 specialist role.');
  const value = jsonClone(packet, packetCode);
  const [required, optional] = roles[role];
  check(closed(value, ['evidence', ...required], optional), packetCode, '', `Use exactly the ${role} packet fields.`);
  const clauses = validateEvidence(value.evidence);
  const english = englishFrom(value.evidence);
  checkOptionalFields(value, english);
  if (role === 'extractor') {
    if(value.changeContext!==undefined){
      const ctx=value.changeContext;
      check(ctx && Object.keys(ctx).length===2 && ['current','priorAnswers'].every(key=>array(ctx[key],1000)&&ctx[key].every(s=>text(s,2_000_000)))
        && ctx.current.length>0,packetCode,'/changeContext','Supply current feedback and previously submitted answers as text only.');
    }
    check(value.deferredQuestions===undefined || array(value.deferredQuestions,128)&&value.deferredQuestions.every(item=>text(item,1000)),packetCode,'/deferredQuestions','Only unanswered question text is allowed.');
    if (value.adjacentClauseContext !== undefined) checkAdjacentClauseContext(value.adjacentClauseContext, value.evidence, clauses);
    if (value.supportingSources !== undefined) {
      const selectedIds = new Set(value.evidence.sources.map(source => source.id));
      check(array(value.supportingSources, 1000) && value.supportingSources.length > 0
        && value.supportingSources.every(source => source?.kind === 'user_stated' && !selectedIds.has(source.id)),
      packetCode, '/supportingSources', 'Supply distinct, unassigned user message fragments for context.');
      validateEvidence({sources: value.supportingSources});
    }
    check(value.focusQuestion === undefined || text(value.focusQuestion), packetCode, '/focusQuestion', 'A focus question must be nonempty text.');
    check(value.resolvedDecisions === undefined || array(value.resolvedDecisions), packetCode, '/resolvedDecisions', 'Resolved decisions require a bounded array.');
    check(value.existingObligationIds === undefined || ids(value.existingObligationIds, MAX_CUMULATIVE_OBLIGATIONS),
      packetCode, '/existingObligationIds', 'Existing obligation IDs require a bounded array of distinct safe identifiers.');
    check(value.gapsToRepair === undefined || array(value.gapsToRepair, 32)
      && unique(value.gapsToRepair.map(gap => gap?.id)) && value.gapsToRepair.every(gap => isGap(gap, english)),
    packetCode, '/gapsToRepair', 'Provide at most 32 distinct existing gap records without options.');
  } else if (role === 'domain.schema') {
    check(value.transcriptClauses === undefined || array(value.transcriptClauses, 10000)
      && value.transcriptClauses.every(clause => text(clause, 2_000_000)),
    packetCode, '/transcriptClauses', 'Provide verbatim transcript clauses in native draft order.');
    if (value.knowledge !== undefined) validateWorkflowKnowledgeContext(value.knowledge);
    if (value.protectedScenarios !== undefined) checkSchemaProtectedScenarios(value.protectedScenarios);
    if (Object.hasOwn(value, 'declarationProposal')) {
      check(value.repairDiagnostics?.length, packetCode, '/repairDiagnostics', 'Supply repair diagnostics for the previous declaration proposal.');
      withNative(() => projectSplitModelingDeclarations(value.declarationProposal));
    }
  } else if (role === 'domain.unit') {
    withNative(() => projectSplitModelingDeclarations(value.declarations));
    const declarationsHash = canonicalHash(value.declarations);
    check(value.declarationsHash === undefined || value.declarationsHash === declarationsHash, packetCode, '/declarationsHash',
      'The assignment must retain the full split declaration hash.');
    value.declarationsHash = declarationsHash;
    const own = value.declarations.units.find(plan => plan.id === value.unitId);
    check(own, packetCode, '/unitId', 'The unit ID must select an assigned domain unit.');
    if (value.protectedActionInputs !== undefined) {
      const inputs = value.protectedActionInputs;
      check(array(inputs, 48) && unique(inputs.map(step => step?.path)) && inputs.every(step =>
        closed(step, ['actionId', 'path', 'inputTypes']) && own.actionIds.includes(step.actionId)
        && typeof step.path === 'string' && /^(?:\/scenarios\/[0-4]|\/trajectory)\/steps\/[0-7]\/input$/u.test(step.path)
        && scalarTypeMap(step.inputTypes)),
      packetCode, '/protectedActionInputs', 'Provide only protected step inputs for actions owned by this unit.');
    }
    const accepted = value.acceptedDependencies ?? [];
    check(array(accepted, MODELING_FLAT_LIMITS.units) && unique(accepted.map(unit => unit?.unitId))
      && accepted.length === own.dependsOn.length && accepted.every(unit => own.dependsOn.includes(unit?.unitId)),
    packetCode, '/acceptedDependencies', 'Provide exactly the completed, explicitly declared domain dependencies.');
    accepted.forEach((dependency, index) => {
      const path = `/acceptedDependencies/${index}`;
      check(closed(dependency, ['unitId', 'actions'], ['claimedIds'])
        && (dependency.claimedIds === undefined || ids(dependency.claimedIds)), packetCode, path,
      'A dependency summary may carry only its unit ID, action signatures and claimed IDs.');
      checkActionSignatures(dependency.actions, `${path}/actions`);
      const planned = value.declarations.units.find(item => item.id === dependency.unitId);
      check(dependency.actions.length === planned.actionIds.length && dependency.actions.every(item => planned.actionIds.includes(item.id)),
        packetCode, `${path}/actions`, 'Dependency signatures must match the planned action IDs of the accepted producer.');
    });
    if (value.repairContext !== undefined) {
      check(closed(value.repairContext,
      ['counterexample', 'units', 'actions', 'queries', 'invariants', 'scenarios', 'obligations', 'evidence'])
      && plain(value.repairContext.counterexample) && array(value.repairContext.units, MODELING_FLAT_LIMITS.units)
      && ['actions', 'queries', 'invariants', 'scenarios', 'obligations'].every(key => array(value.repairContext[key])),
      packetCode, '/repairContext', 'Repairs require a server-sliced counterexample and its exact related objects.');
      validateEvidence(value.repairContext.evidence);
    }
  } else if (role === 'property.unit') checkPropertyPacket(value);
  else if (role === 'semantic.auditor') {
    check(closed(value.executableSpec, ['actions', 'queries']) && ['actions', 'queries'].every(key => {
      const definitions = value.executableSpec[key];
      return Array.isArray(definitions) && definitions.every(item => plain(item) && isSafeSpaceId(item.id))
        && unique(definitions.map(item => item.id));
    }), packetCode, '/executableSpec', 'Semantic audit requires exact native action and query definitions.');
    check(plain(value.verification) && (value.properties === undefined || plain(value.properties) || array(value.properties)),
      packetCode, '/verification', 'Semantic audit requires a native verification receipt and optional formal properties.');
  } else {
    check(array(value.questions, 16) && unique(value.questions) && value.questions.every(english),
      packetCode, '/questions', 'Knowledge questions must be distinct canonical English strings.');
    validateWorkflowKnowledgeContext({records: value.records, provenance: []});
  }
  if (Object.hasOwn(value, 'unitProposal')) checkUnitProposal(value, role);
  return value;
}

function checkQuotes(value, packet) {
  for (const quote of workflowRoleQuoteMatches(value, packet)) {
    check(quote.matches.length > 0, resultCode, quote.path, 'Copy an exact nonempty case-sensitive source substring.');
  }
}

function checkExtraction(value, packet, english) {
  check(closed(value, ['obligations', 'gaps', 'knowledgeQuestions', 'decisions', 'clauseStatuses'])
    && array(value.obligations) && array(value.gaps, 32) && array(value.knowledgeQuestions, 16)
    && array(value.decisions, 64) && array(value.clauseStatuses, 10000), resultCode, '', 'Use the closed Extractor envelope.');
  const clauses = validateEvidence(packet.evidence);
  check(unique(value.obligations.map(item => item?.id)), resultCode, '/obligations', 'Obligation IDs must be distinct.');
  value.obligations.forEach((item, index) => {
    const path = `/obligations/${index}`;
    check(isObligation(item, english), resultCode, path, 'Every obligation requires safe IDs, English narrative and a sourceQuote.');
    check(item.clauseIds.every(id => clauses.has(id)) && item.clauseIds.some(id => clauses.get(id).includes(item.sourceQuote)),
      resultCode, `${path}/sourceQuote`, 'An obligation quote must occur inside one of its supplied clause spans.');
  });
  check(unique(value.gaps.map(item => item?.id)) && value.gaps.every(gap => isGap(gap, english, ['options','zhCN','suggestion']) && (gap.suggestion===undefined||gap.options?.length&&english(gap.suggestion)&&gap.suggestion.length<=220&&!/[\r\n\0]/u.test(gap.suggestion)) && (gap.zhCN===undefined||validChineseCopy(gap.zhCN,gap.options))),
  resultCode, '/gaps', 'A gap requires a distinct ID, canonical English question and reason, required flag and optional native answer options.');
  for (const target of packet.gapsToRepair ?? []) {
    const repaired = value.gaps.find(gap => gap.id === target.id);
    check(repaired && ['question', 'reason', 'kind', 'required'].every(key => repaired[key] === target[key])
      && repaired.options !== undefined, resultCode, '/gaps',
    'A targeted choice repair must preserve every exact existing gap field and supply native-valid answer choices.');
  }
  const original = packet.evidence.sources.map(source => source.text).join('\n');
  for (const [index, {id, question, required, options}] of value.gaps.entries()) {
    try {
      validateRecurringQuestions([{id, text: question, required, ...(options === undefined ? {} : {options})}], original);
    } catch (error) {
      if (error.code !== 'FEEDBACK_CLARIFICATION_INVALID') throw error;
      throw workflowError(resultCode, error.message, [{code: resultCode, path: `/gaps/${index}`, message: error.message}]);
    }
  }
  check(unique(value.knowledgeQuestions) && value.knowledgeQuestions.every(english),
    resultCode, '/knowledgeQuestions', 'Knowledge questions must be distinct and canonical English.');
  check(value.decisions.every(item => closed(item, ['text', 'rationale', 'sourceQuote'])
    && english(item.text) && english(item.rationale) && text(item.sourceQuote, 20000)), resultCode, '/decisions',
  'A decision proposal requires canonical English text and rationale with a sourceQuote.');
  if (packet.adjacentClauseContext !== undefined || packet.gapsToRepair?.length) {
    for (const [index, {sourceQuote}] of value.decisions.entries()) {
      check([...clauses.values()].some(clause => clause.includes(sourceQuote)), resultCode, `/decisions/${index}/sourceQuote`,
        'A targeted extraction decision quote must occur inside an assigned clause span.');
    }
  }
  // Accept independently valid records in sparse answers. The coordinator owns coverage and missing-status repair.
  check(unique(value.clauseStatuses.map(item => item?.clauseId)) && value.clauseStatuses.every(item => closed(item, ['clauseId', 'status'])
    && clauses.has(item.clauseId) && ['covered', 'irrelevant', 'ambiguous', 'uncovered'].includes(item.status)),
  resultCode, '/clauseStatuses', 'Clause statuses must name distinct supplied clauses and use the closed status vocabulary.');
  checkQuotes(value, packet);
}

function checkAudit(value, packet, english) {
  check(closed(value, ['ok', 'findings', 'suggestions']) && array(value.findings, 64) && array(value.suggestions, 64)
    && value.ok === (value.findings.length === 0), resultCode, '', 'Audit success must match the absence of findings.');
  const obligationIds = new Set(packet.obligations.map(item => item.id)), objectIds = new Set();
  function indexObjects(item) {
    if (!item || typeof item !== 'object') return;
    if (isSafeSpaceId(item.id)) objectIds.add(item.id);
    Object.values(item).forEach(indexObjects);
  }
  indexObjects(packet.compactSpecView);
  if (Array.isArray(packet.compactSpecView?.roles)) {
    for (const roleId of packet.compactSpecView.roles) {
      if (isSafeSpaceId(roleId)) objectIds.add(roleId);
    }
  }
  indexObjects(packet.executableSpec);
  indexObjects(packet.properties);
  value.findings.forEach((finding, index) => {
    const path = `/findings/${index}`;
    check(closed(finding, ['code', 'message', 'objectIds', 'sourceQuote'], ['obligationId', 'repairScope'])
      && diagnosticCode(finding.code) && english(finding.message) && ids(finding.objectIds) && finding.objectIds.every(id => objectIds.has(id))
      && (finding.obligationId === undefined || obligationIds.has(finding.obligationId)) && text(finding.sourceQuote, 20000),
    resultCode, path, 'An audit finding requires English text, grounded object IDs and a sourceQuote.');
    check(finding.repairScope === undefined || finding.repairScope === 'schema' || finding.repairScope === 'unit',
      resultCode, `${path}/repairScope`, 'Audit repairScope must be schema or unit when supplied.');
  });
  check(value.suggestions.every(english), resultCode, '/suggestions', 'Audit suggestions require canonical English text.');
  checkQuotes(value, packet);
}

function checkSharedSources(draft, evidence) {
  const sources = new Map(evidence.sources.map(source => [source.id, source]));
  if (Object.hasOwn(draft, 'sources')) {
    for (const source of assignDraftSourceIds(draft.sources)) {
      const admitted = sources.get(source.id);
      check(admitted && admitted.kind === source.kind && admitted.text === source.text, resultCode, '/draft/sources',
        'The model may only echo exact supplied source IDs, kinds and texts.');
    }
  }
  if (Object.hasOwn(draft, 'inputText')) check(evidence.sources.some(source => source.text === draft.inputText)
    || draft.inputText === evidence.sources.map(source => source.text).join('\n'), resultCode, '/draft/inputText',
  'Explicit draft input text must match frozen source evidence.');
}

function parseNativeUnit(value, role, packet) {
  const domain = role === 'domain.unit';
  const declarationsHash = domain ? canonicalHash(packet.declarations) : packet.declarationsHash;
  const nativeDeclarations = domain ? projectSplitModelingDeclarations(packet.declarations) : {
    schema: MODELING_DECLARATIONS_SCHEMA,
    draft: {schema: 'aisep-rdl-space-draft/1', title: 'Property synthesis', entities: packet.entities, roles: packet.roles,
      actions: [], queries: [], invariants: [], scenarios: [], holes: []},
    units: [nativePlan({id: 'domain.signatures', actionIds: packet.actionSignatures.map(item => item.id)}), nativePlan(packet.plan)],
  };
  const projected = projectSplitModelingUnit(value, domain ? 'domain' : 'property', {
    unitId: packet.unitId, declarationsHash, nativeDeclarations,
  });
  // Domain declarations may reference the complete frozen source bundle. The property packet only grants its served evidence.
  parseModelingUnit(projected, {declarations: nativeDeclarations, ...(domain ? {} : {sourceIds: packet.evidence.sources.map(item => item.id)})});
}

function checkUnitProposal(packet, role) {
  check(packet.repairDiagnostics?.length > 0, packetCode, '/repairDiagnostics',
    'Supply repair diagnostics for the previous accepted unit.');
  // Validate identity, ownership and the native flat body. Its old scenario inputs may use a superseded signature.
  try {
    parseNativeUnit(packet.unitProposal, role, packet);
  } catch (error) {
    if (error.code !== resultCode && error.code !== 'WORKFLOW_MODELING_FLAT_INVALID') throw error;
    throw workflowError(packetCode, error.message, error.diagnostics.map(diagnostic => ({...diagnostic,
      code: packetCode, path: '/unitProposal' + diagnostic.path})));
  }
}

function checkUnit(value, role, packet) {
  parseNativeUnit(value, role, packet);
  if (role === 'domain.unit') assertProtectedDomainActionInputs(value, packet.protectedActionInputs);
  if (role === 'property.unit') {
    const scenarios = new Map(value.scenarios.map(scenario => [scenario.id, canonicalHash(scenario)]));
    for (const previous of packet.scenarioBaseline ?? []) check(scenarios.get(previous.id) === canonicalHash(previous),
      'MODELING_EXPECTATION_PRESERVATION_REQUIRED', '/scenarios', 'Every assigned baseline scenario must retain its complete protected inputs and expectations.');
    const signatures = new Map(packet.actionSignatures.map(item => [item.id, item]));
    const persistentFieldIds = new Set(packet.entities.flatMap(entity => entity.fields.map(field => field.id)));
    for (const [index, scenario] of value.scenarios.entries()) for (const [stepIndex, step] of scenario.steps.entries()) {
      const inputs = signatures.get(step.actionId)?.inputFields;
      check(inputs && inputSignatureMismatch(inputs, scenarioInputTypes(step.input)) === undefined,
        resultCode, `/scenarios/${index}/steps/${stepIndex}/input`, 'Scenario inputs must match IDs and types of the supplied action signature.');
      if (step.expect?.state === undefined) continue;
      const statePath = `/scenarios/${index}/steps/${stepIndex}/expect/state`;
      check(plain(step.expect.state), resultCode, statePath, 'Expected state must map persistent field IDs to explicit values.');
      for (const fieldId of Object.keys(step.expect.state)) {
        const fieldPath = fieldId.replaceAll('~', '~0').replaceAll('/', '~1');
        check(persistentFieldIds.has(fieldId), resultCode, `${statePath}/${fieldPath}`,
          `Expected state references undeclared persistent field ${fieldId}`);
      }
    }
    if (packet.requireSuccessfulActionExpectation) check(value.scenarios.some(scenario =>
      !(packet.scenarioBaseline ?? []).some(previous => previous.id === scenario.id)
      && hasSuccessfulDefaultActionExpectation(scenario, packet.entities, packet.nativeDefaultOverrides)), resultCode,
    '/scenarios', 'Provide an assigned scenario from native defaults with all steps expected allowed and explicit persistent state after an action. Omit fixture initial values for the witness, or use only the exact native defaults. Use authorized setup or a source-permitted persistent action before external data is required. Keep separate seeded scenarios needed for other obligations.');
  }
}

export function validateV2SpecialistResult(role, result, rawPacket) {
  const packet = validateV2SpecialistPacket(role, rawPacket);
  const value = typeof result === 'string' ? parseStrictWorkflowJson(result) : jsonClone(result, resultCode);
  const english = englishFrom(packet.evidence);
  if (role === 'extractor') checkExtraction(value, packet, english);
  else if (role === 'semantic.auditor') checkAudit(value, packet, english);
  else if (role === 'knowledge') return validateWorkflowRoleResult(role, value, packet);
  else if (role === 'domain.schema') {
    withNative(() => projectSplitModelingDeclarations(value));
    checkSharedSources(value.draft, packet.evidence);
    const clauses = validateEvidence(packet.evidence);
    check([...value.units, ...value.propertyUnits].every(plan => plan.clauseIds.every(id => clauses.has(id))),
      resultCode, '/units', 'Each unit must link only to supplied clause IDs.');
    for (const entry of draftNarrativeEntries(value.draft)) check(english(entry.text), resultCode, `/draft${entry.path}`,
      'Generated draft narrative must be canonical English.');
  } else {
    withNative(() => checkUnit(value, role, packet));
    for (const entry of draftNarrativeEntries(value)) check(english(entry.text), resultCode, entry.path,
      'Generated unit narrative must be canonical English.');
  }
  return value;
}
