import {canonicalHash} from '../../../../identity-core.mjs';
import {isSafeSpaceId, validateSpace} from '../../../schema.mjs';
import {compileDraft, resolveDraftProposedOptions} from '../../../drafting/draft-compiler.mjs';
import {splitInputClauses, validateDraft, validateDraftSourceMetadata,
  validateDraftTrajectoryStateValue} from '../../../drafting/draft-schema.mjs';
import {checkCanonicalNarrative} from '../../../drafting/draft-language.mjs';
import {assembleDraftInput} from '../../../drafting/draft-source-assembly.mjs';
import {trustedSourceMap} from '../../../hci/conversation-sources.mjs';
import {assembleModelingFlatDraft} from '../../modeling-flat-draft.mjs';
import {jsonClone, plainWorkflowObject as plain, workflowError} from '../contracts.mjs';
import {inputSignatureMismatch, projectSplitModelingDeclarations, projectSplitModelingUnit,
  propertyDeclarationDiagnostics, scenarioInputTypes, scenarioScalarType} from './contracts-v2.mjs';

const array = value => Array.isArray(value) ? value : [];
const issue = (code, path, message, diagnostics) => workflowError(code, message, diagnostics ?? [{code, path, message}]);

function draftSourceValidationOptions(draftInput) {
  return draftInput?.sourceBundle ? {trustedSources: trustedSourceMap(draftInput.sourceBundle)} : {};
}

function assembleSplitDraftSources(authoredDraft, draftInput) {
  const draft = {...authoredDraft};
  const {inputText} = draftInput;
  if (typeof inputText !== 'string' || !inputText.trim()
    || Object.hasOwn(draft, 'inputText') && draft.inputText !== inputText) {
    throw issue('WORKFLOW_V2_SOURCE_INVALID', '/inputText', 'Explicit input text must match the complete server transcript.');
  }
  if (Object.hasOwn(draft, 'clauses')) {
    const spans = splitInputClauses(inputText);
    if (!Array.isArray(draft.clauses) || draft.clauses.length !== spans.length
      || draft.clauses.some((clause, index) => clause?.text !== spans[index].text)) {
      throw issue('WORKFLOW_V2_SOURCE_INVALID', '/clauses', 'Explicit clauses must copy the server transcript clause text and order.');
    }
    draft.clauseKinds = draft.clauses.map(({kind, targetStage, interpretation, objectRefs}) => ({kind, targetStage, interpretation, objectRefs}));
  }
  delete draft.inputText;
  delete draft.sources;
  delete draft.clauses;
  return assembleDraftInput(draft, {...draftInput, requireProposedAssignment: true});
}

function proposedOverlayDefaultDiagnostics(draft) {
  if (!Array.isArray(draft.holes) || !Array.isArray(draft.entities)) return [];
  const choices = resolveDraftProposedOptions(draft.holes);
  if (!choices) return [];
  const initialized = new Set(draft.entities.flatMap(entity => Array.isArray(entity?.fields)
    ? entity.fields.map(field => field?.id) : []));
  const fields = [];
  for (const [holeIndex, {optionIndex, option}] of choices.entries()) {
    const entities = option.overlay?.entities;
    if (!Array.isArray(entities)) continue;
    for (const [entityIndex, entity] of entities.entries()) {
      if (!Array.isArray(entity?.fields)) continue;
      for (const [fieldIndex, field] of entity.fields.entries()) {
        if (!plain(field) || !isSafeSpaceId(field.id)) continue;
        if (field.default !== undefined && Object.hasOwn(field, 'default')) initialized.add(field.id);
        const path = `/draft/holes/${holeIndex}/options/${optionIndex}/overlay/entities/${entityIndex}/fields/${fieldIndex}/default`;
        fields.push({id: field.id, path});
      }
    }
  }
  // Base fields get native type defaults. New top-level fragment fields only get explicit defaults from selected fragments.
  return fields.filter(({id}) => !initialized.has(id)).map(({id, path}) => ({
    code: 'DRAFT_PROPOSED_OVERLAY_DEFAULT_MISSING', objectId: id, path, severity: 'error',
    message: `Selected overlay introduces persistent field ${id} without a starting value for the default world. Declare a source-compatible initial value or revise the representation.`,
  }));
}

export function protectedScenarioPaths(baseline) {
  const scenarios = (baseline?.scenarios ?? []).map((scenario, index) => [scenario, `/scenarios/${index}`]);
  if (baseline?.trajectory) scenarios.push([baseline.trajectory, '/trajectory']);
  return scenarios;
}

export function projectProtectedScenarioShapes(baseline) {
  return protectedScenarioPaths(baseline).map(([scenario, path]) => {
    const stateFields = new Map();
    // Each accepted baseline field has a single native type and each nonempty list has the same columns.
    for (const state of [scenario.initial, ...scenario.steps.map(step => step.expect?.state)]) {
      for (const [id, value] of Object.entries(state ?? {})) {
        if (!Array.isArray(value)) stateFields.set(id, {type: scenarioScalarType(value)});
        else if (value.length) stateFields.set(id, {type: 'list', columns: scenarioInputTypes(value[0])});
        else if (!stateFields.has(id)) stateFields.set(id, {type: 'list'});
      }
    }
    return {path, ...(scenario.id === undefined ? {} : {scenarioId: scenario.id}),
      stateFields: Object.fromEntries(stateFields), steps: scenario.steps.map(({actionId, input}) => ({actionId,
        inputTypes: scenarioInputTypes(input ?? {})}))};
  });
}

function assertProtectedScenarios(declarations, baseline) {
  const scenarios = protectedScenarioPaths(baseline);
  if (!scenarios.length) return;

  const fields = new Map(declarations.draft.entities.flatMap(entity => entity.fields.map(field => [field.id, field])));
  const baseActionIds = new Set(declarations.units.flatMap(unit => unit.actionIds));
  const actionIds = new Set(baseActionIds);
  const holes = array(declarations.draft.holes);
  const selected = resolveDraftProposedOptions(holes);
  const options = selected ? selected.map(({option}) => option)
    : holes.filter(hole => hole?.kind === 'fragment').flatMap(hole => array(hole.options));
  const selectedFields = new Map();
  const selectedActionInputs = new Map();
  for (const option of options) {
    for (const action of array(option?.overlay?.actions)) {
      if (!plain(action)) continue;
      actionIds.add(action.id);
      if (selected) {
        const previous = selectedActionInputs.get(action.id) ?? [];
        const inputs = array(action.inputFields).filter(input => typeof input === 'string' || plain(input));
        selectedActionInputs.set(action.id, [...previous, ...inputs]);
      }
    }
    if (selected) {
      for (const entity of array(option.overlay?.entities)) {
        for (const field of array(entity?.fields)) {
          // The full native draft gate reports malformed overlay declarations.
          if (plain(field) && array(field.element?.fields).every(plain)) selectedFields.set(field.id, field);
        }
      }
    }
  }

  const diagnostics = [];
  const add = (code, objectId, path, message) => diagnostics.push({code, objectId, path, message, severity: 'error'});
  for (const [scenario, path] of scenarios) {
    const owner = scenario.id ?? path;
    const missing = (id, kind, referencePath) => add('MODELING_EXPECTATION_PRESERVATION_REQUIRED', id, referencePath,
      `Keep ${kind} ${id} referenced by protected scenario ${owner}.`);
    const checkState = (state, statePath, label) => {
      for (const [id, value] of Object.entries(state ?? {})) {
        const fieldPath = `${statePath}/${id}`;
        const field = fields.get(id);
        if (!field) {
          missing(id, 'field', fieldPath);
          continue;
        }
        const checkField = (declaration, valueLabel) => validateDraftTrajectoryStateValue(declaration, value,
          {path: fieldPath, label: valueLabel, add, objectId: id});
        const before = diagnostics.length;
        checkField(field, label);
        const overlayField = selectedFields.get(id);
        if (diagnostics.length === before && overlayField) checkField(overlayField, `${label} under the selected overlay`);
      }
    };
    checkState(scenario.initial, `${path}/initial`, `Protected scenario ${owner} initial value`);
    for (const [index, step] of scenario.steps.entries()) {
      const stepPath = `${path}/steps/${index}`;
      const {actionId} = step;
      const baseAction = baseActionIds.has(actionId);
      const overlayInputs = selectedActionInputs.get(actionId);
      if (!actionIds.has(actionId)) missing(actionId, 'action', `${stepPath}/actionId`);
      if (overlayInputs) {
        const inputTypes = scenarioInputTypes(step.input ?? {});
        // The Schema phase knows explicit types. An input ID reference is typed later from the authored Domain units.
        const signature = overlayInputs.map(input => typeof input === 'string' ? {id: input, type: inputTypes[input]} : input);
        const mismatch = inputSignatureMismatch(signature, inputTypes, {partial: baseAction});
        if (mismatch !== undefined) add('MODELING_EXPECTATION_PRESERVATION_REQUIRED', actionId, `${stepPath}/input/${mismatch}`,
          `Keep the selected overlay input ${mismatch} of ${actionId} compatible with protected scenario ${owner}.`);
      }
      checkState(step.expect?.state, `${stepPath}/expect/state`, `Protected scenario ${owner} expected state value`);
    }
  }
  if (diagnostics.length) throw issue('WORKFLOW_V2_RESULT_INVALID', '/draft',
    'The shared declarations are incompatible with protected scenarios.', diagnostics);
}

/** Check server-assembled metadata and protected scenario references before behavior dispatch. */
export function preflightSplitDraftSources(declarations, draftInput, {requireDefaultWorld = false, scenarioBaseline} = {}) {
  if (draftInput) {
    const draft = assembleSplitDraftSources(declarations.draft, draftInput);
    const plannedActionIds = new Set(declarations.units.flatMap(unit => unit.actionIds));
    const {valid, diagnostics} = validateDraftSourceMetadata(draft, {
      ...draftSourceValidationOptions(draftInput), plannedActionIds, checkBaseDeclarations: true,
    });
    if (!valid) throw issue('WORKFLOW_V2_RESULT_INVALID', '/draft', 'The shared draft failed native metadata validation.',
      diagnostics.map(item => ({...item, path: `/draft${item.path}`})));
    const hasCanonicalClauses = Array.isArray(declarations.draft?.clauseKinds)
      || Array.isArray(declarations.draft?.clauses) && declarations.draft.clauses.some(clause =>
        Object.hasOwn(clause ?? {}, 'interpretation') || Object.hasOwn(clause ?? {}, 'objectRefs'));
    if (draftInput.canonicalNarrative === true && hasCanonicalClauses) {
      const plannedIds = [
        ...array(declarations.units).flatMap(unit => ['actionIds', 'queryIds', 'scenarioIds', 'invariantIds'].flatMap(key => array(unit?.[key]))),
        ...array(declarations.propertyUnits).flatMap(unit => ['invariantIds', 'scenarioIds'].flatMap(key => array(unit?.[key]))),
      ];
      const unitIds = new Set([...array(declarations.units), ...array(declarations.propertyUnits)]
        .map(unit => unit?.id).filter(id => typeof id === 'string'));
      const usesObjectRefs = array(draft.clauses).some(clause => Array.isArray(clause?.objectRefs));
      const narrative = checkCanonicalNarrative(draft, {additionalObjectIds: plannedIds, deferUnknownObjectRefs: true})
        .filter(item => usesObjectRefs || item.code !== 'DRAFT_CLAUSE_OBJECT_REF_REQUIRED');
      const compact = !Object.hasOwn(declarations.draft ?? {}, 'inputText');
      const unitRefDiagnostics = [];
      for (const [index, clause] of array(draft.clauses).entries()) {
        const badRefs = array(clause?.objectRefs).filter(id => unitIds.has(id) || /^(?:property\.)?unit\./u.test(id));
        if (badRefs.length) {
          unitRefDiagnostics.push({
            code: 'DRAFT_CLAUSE_OBJECT_REF_REQUIRED',
            path: `/clauses/${index}/objectRefs`,
            message: `Link source clause index ${index} (zero-based) to declared DSL object IDs (entities, fields, roles, actions, queries, qualities, invariants, or scenarios), not unit IDs (${badRefs.join(', ')}). ${compact ? `Correct clauseKinds[${index}].objectRefs and return clauseKinds in repairSections.` : `Correct clauses[${index}].objectRefs.`}`,
          });
        }
      }
      const dedupedNarrative = narrative.filter(item => !unitRefDiagnostics.some(u => u.path === item.path && u.code === item.code));
      const canonicalErrors = [...dedupedNarrative, ...unitRefDiagnostics];
      if (canonicalErrors.length) {
        const mapped = canonicalErrors.map(item => {
          const nativePath = item.path ?? '';
          const hintPath = /^\/clauses\/\d+\/(?:kind|targetStage|interpretation|objectRefs)(?:\/|$)/u.test(nativePath);
          const path = compact && hintPath ? nativePath.replace(/^\/clauses/u, '/draft/clauseKinds') : `/draft${nativePath}`;
          return {...item, path};
        });
        throw issue('WORKFLOW_V2_RESULT_INVALID', '/draft', 'The shared draft failed canonical narrative preflight.', mapped);
      }
    }
    if (declarations.propertyUnits?.length) {
      const propertyDiagnostics = propertyDeclarationDiagnostics({entities: draft.entities, roles: draft.roles ?? []});
      if (propertyDiagnostics.length) throw issue('WORKFLOW_V2_RESULT_INVALID', '/draft',
        'The shared declarations exceed the isolated Property contract.',
        propertyDiagnostics.map(item => ({...item, path: `/draft${item.path}`})));
    }
    if (requireDefaultWorld) {
      const missingDefaults = proposedOverlayDefaultDiagnostics(draft);
      if (missingDefaults.length) throw issue('WORKFLOW_V2_RESULT_INVALID', '/draft',
        'The proposed overlay leaves persistent fields uninitialized in the native default world.', missingDefaults);
    }
  }
  assertProtectedScenarios(declarations, scenarioBaseline);
}

/** Join disjoint role plans in declaration order and apply native source and compilation gates. */
export function assembleSplitWorkflowDraft({declarations, domainUnits, propertyUnits, sourceIds, draftInput} = {}) {
  const native = projectSplitModelingDeclarations(declarations, {sourceIds});
  const declarationsHash = canonicalHash(declarations);
  function project(units, plans, kind) {
    if (!Array.isArray(units) || units.length !== plans.length) throw issue('WORKFLOW_V2_RESULT_INVALID', `/${kind}Units`,
      `Expected precisely one ${kind} result for every assigned unit.`);
    const assigned = new Set(plans.map(item => item.id));
    return units.map(unit => {
      if (!assigned.delete(unit?.unitId)) throw issue('WORKFLOW_V2_RESULT_INVALID', `/${kind}Units`,
        `Every ${kind} result must name a distinct assigned unit.`);
      return projectSplitModelingUnit(unit, kind, {unitId: unit.unitId, declarationsHash, nativeDeclarations: native});
    });
  }
  const joined = assembleModelingFlatDraft({declarations: native, sourceIds, units: [
    ...project(domainUnits, declarations.units, 'domain'), ...project(propertyUnits, declarations.propertyUnits, 'property'),
  ]});
  const draft = draftInput ? assembleSplitDraftSources(joined.draft, draftInput) : joined.draft;
  const validationOptions = draftSourceValidationOptions(draftInput);
  const validated = validateDraft(draft, validationOptions);
  if (!validated.valid) throw issue('WORKFLOW_V2_DRAFT_INVALID', '', 'The assembled split draft failed native draft validation.', validated.diagnostics);
  const compiled = compileDraft(draft, validationOptions);
  if (!compiled.space || compiled.diagnostics.length > 0) throw issue('WORKFLOW_V2_DRAFT_INVALID', '',
    'The assembled split draft failed native compilation.', compiled.diagnostics);
  return {...joined, draft};
}

const scopeError = (path, message) => issue('WORKFLOW_SCOPE_OUTSIDE', path, message);
const same = (left, right) => left === undefined || right === undefined ? left === right : canonicalHash(left) === canonicalHash(right);

/** Apply existing compiled members at a server-frozen workset fence. The caller governs verification and publication. */
export function applyScopedDomainPatch({beforeSpace, scope, domainUpdates = {}, propertyUpdates = {}} = {}) {
  if (!Array.isArray(scope?.workset?.writable)) throw scopeError('/scope/workset/writable', 'An explicit writable workset is required.');
  const candidate = jsonClone(beforeSpace, 'WORKFLOW_V2_PATCH_INVALID');
  const before = validateSpace(candidate);
  if (!before.valid) throw issue('WORKFLOW_V2_PATCH_INVALID', '', 'A valid installed native Space is required.', before.diagnostics);
  const patch = jsonClone({domainUpdates, propertyUpdates}, 'WORKFLOW_V2_PATCH_INVALID');
  const declared = new Map();
  for (const entry of scope.workset.writable) {
    const kind = entry?.objectKind ?? entry?.kind;
    const id = entry?.objectId ?? entry?.id;
    if (!isSafeSpaceId(id) || typeof kind !== 'string') throw scopeError('/scope/workset/writable', 'A writable entry requires an exact object kind and identity.');
    const ids = declared.get(kind) ?? new Set();
    ids.add(id);
    declared.set(kind, ids);
  }
  const model = candidate.base.model;
  function replace(section, collection, kind, items, protectedKeys = []) {
    const path = `/${section}`;
    if (!Array.isArray(items) || items.length > 64 || !items.every(item => plain(item) && isSafeSpaceId(item.id))
      || new Set(items.map(item => item.id)).size !== items.length) {
      throw issue('WORKFLOW_V2_PATCH_INVALID', path, 'Patch replacements must be a bounded list of distinct native objects.');
    }
    for (const item of items) {
      const position = collection?.findIndex(original => original.id === item.id) ?? -1;
      if (!declared.get(kind)?.has(item.id) || position < 0) throw scopeError(path, `Object ${item.id} is outside the writable ${kind} workset.`);
      const prior = collection[position];
      if (!protectedKeys.every(key => same(prior[key], item[key]))) throw scopeError(path, `Patch ${item.id} must preserve source authority.`);
      const previousInputs = new Map((prior.inputFields ?? []).map(field => [field.id, field]));
      if (Array.isArray(item.inputFields) && item.inputFields.some(field => !plain(field)
        || !same(previousInputs.get(field.id)?.sourceRefs, field.sourceRefs))) {
        throw scopeError(path, `Patch ${item.id} must preserve input source authority.`);
      }
      collection[position] = item;
    }
  }
  const domainSections = {actions: [model.actions, 'action', ['sourceRefs']], queries: [model.queries, 'query', ['sourceRefs']]};
  const propertySections = {invariants: [candidate.constraints, 'space-constraint', ['authority', 'basis', 'invariantSourceIds']],
    modelConstraints: [model.constraints, 'constraint', ['sourceRefs']], scenarios: [candidate.trajectories, 'scenario', ['sourceRefs']]};
  for (const [updates, sections] of [[patch.domainUpdates, domainSections], [patch.propertyUpdates, propertySections]]) {
    if (!plain(updates)) throw issue('WORKFLOW_V2_PATCH_INVALID', '', 'Use a closed grouped patch of native member replacements.');
    for (const [section, items] of Object.entries(updates)) {
      if (!Object.hasOwn(sections, section)) throw scopeError(`/${section}`, 'The specialist does not own this native collection.');
      const [collection, kind, protectedKeys] = sections[section];
      replace(section, collection, kind, items, protectedKeys);
    }
  }
  const checked = validateSpace(candidate);
  if (!checked.valid) throw issue('WORKFLOW_V2_PATCH_INVALID', '', 'The scoped result failed native Space validation.', checked.diagnostics);
  return candidate;
}
