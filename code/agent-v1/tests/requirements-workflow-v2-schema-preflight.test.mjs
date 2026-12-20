import assert from 'node:assert/strict';
import {test} from 'node:test';
import {preflightSplitDraftSources, projectProtectedScenarioShapes} from '../server/requirements/space/agents/workflow/v2/dsl-assembly.mjs';
import {DRAFT_SCHEMA, validateDraftSourceMetadata} from '../server/requirements/space/drafting/draft-schema.mjs';
import {assembleDraftSources, buildConversationSourceBundle} from '../server/requirements/space/hci/conversation-sources.mjs';

const inputText = 'An inspector saves an appearance inspection and a reviewer records the final decision.';
const draftInput = {inputText, canonicalNarrative: true};

function declarations(roles) {
  return {draft: {schema: DRAFT_SCHEMA, title: 'Appearance inspection', roles, actions: [], holes: [],
    entities: [{id: 'entity.device', fields: [{id: 'field.device.id', type: 'text'}]}]}, units: []};
}

function preflightDiagnostics(roles) {
  let diagnostics;
  assert.throws(() => preflightSplitDraftSources(declarations(roles), draftInput), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    diagnostics = error.diagnostics;
    return true;
  });
  return diagnostics;
}

test('preflight rejects the two unbound user types declared by Smoke 17', () => {
  const roles = [
    {id: 'role.inspector', name: 'Inspector', userType: 'internal'},
    {id: 'role.reviewer', name: 'Reviewer', userType: 'internal'},
  ];
  assert.deepEqual(preflightDiagnostics(roles), roles.map(({id}, index) => ({
    code: 'DRAFT_ROLE_USER_TYPE_MISMATCH',
    objectId: id,
    path: `/draft/roles/${index}/userType`,
    severity: 'error',
    message: 'A role declaring userType must bind odooGroups so its user type can be validated',
  })));

  const nativeRoles = roles.map(({id, name}) => ({id, name}));
  assert.doesNotThrow(() => preflightSplitDraftSources(declarations(nativeRoles), draftInput));
});

test('preflight validates pinned group references, uniqueness and user-type implication', () => {
  const bound = {id: 'role.inspector', odooGroups: ['stock.group_stock_user'], userType: 'internal'};
  assert.doesNotThrow(() => preflightSplitDraftSources(declarations([
    bound, {id: 'role.reviewer', odooGroups: ['base.group_portal'], userType: 'portal'},
  ]), draftInput));
  assert.deepEqual(preflightDiagnostics([
    bound,
    {...bound, id: 'role.duplicate'},
    {id: 'role.unknown', odooGroups: ['stock.group_not_in_manifest']},
    {id: 'role.mismatch', odooGroups: ['base.group_portal']},
  ]).map(({code, path}) => ({code, path})), [
    {code: 'DRAFT_ODOO_REF_UNKNOWN', path: '/draft/roles/2/odooGroups/0'},
    {code: 'DRAFT_ROLE_GROUP_DUPLICATE', path: '/draft/roles/1/odooGroups'},
    {code: 'DRAFT_ROLE_USER_TYPE_MISMATCH', path: '/draft/roles/3'},
  ]);

  const draft = {...declarations([bound]).draft, sources: [{id: 'source.user.1', kind: 'user_stated', text: inputText}]};
  assert.equal(validateDraftSourceMetadata(draft, {odooManifest: null}).valid, true);
  const unpinned = validateDraftSourceMetadata(draft, {odooManifest: null, checkRoleBindings: true});
  assert.deepEqual(unpinned.diagnostics.map(({code}) => code), [
    'DRAFT_ODOO_MANIFEST_UNAVAILABLE', 'DRAFT_ODOO_MANIFEST_UNAVAILABLE', 'DRAFT_ROLE_USER_TYPE_MISMATCH',
  ]);
});


test('split Schema preflight rejects a field-count overflow at the native entity declaration', () => {
  const plan = declarations([]);
  const [entity] = plan.draft.entities;
  entity.fields = Array.from({length: 19}, (_, index) => ({id: `field.device.detail${index}`, type: 'text'}));
  assert.throws(() => preflightSplitDraftSources(plan, draftInput), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics, [{code: 'DRAFT_SCHEMA_INVALID', objectId: 'entity.device',
      path: '/draft/entities/0/fields', message: 'Entity fields requires 1..12 entries', severity: 'error'}]);
    return true;
  });

  const {fields} = entity;
  entity.fields = fields.slice(0, 12);
  plan.draft.entities.push({id: 'entity.appearanceBasis', fields: fields.slice(12)});
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput));
});

test('split Schema reports malformed field source references without throwing a TypeError', () => {
  const plan = declarations([]);
  const [field] = plan.draft.entities[0].fields;
  field.sourceIds = null;
  const classic = {...plan.draft, sources: [{id: 'source.user.1', kind: 'user_stated', text: inputText}]};
  assert.equal(validateDraftSourceMetadata(classic).valid, true);

  assert.throws(() => preflightSplitDraftSources(plan, draftInput), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics, [{code: 'DRAFT_SCHEMA_INVALID', objectId: field.id,
      path: '/draft/entities/0/fields/0/sourceIds', message: 'Field sourceIds must be an array', severity: 'error'}]);
    return true;
  });
  field.sourceIds = ['source.user.1'];
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput));
});

test('split Schema checks the Property record-column boundary before dispatch', () => {
  const plan = declarations([]);
  plan.propertyUnits = [{id: 'property.inspection'}];
  const fields = Array.from({length: 17}, (_, index) => ({id: `column.detail${index}`, type: 'text'}));
  plan.draft.entities[0].fields.push({id: 'field.device.details', type: 'list', element: {fields}, default: []});

  assert.throws(() => preflightSplitDraftSources(plan, draftInput), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({objectId, path}) => ({objectId, path})), [{objectId: 'field.device.details',
      path: '/draft/entities/0/fields/1/element/fields'}]);
    return true;
  });
  assert.doesNotThrow(() => preflightSplitDraftSources({...plan, propertyUnits: []}, draftInput));
  fields.pop();
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput));
});


test('split Schema reports Property-only default, provenance and record-rule violations', () => {
  const scope = {kind: 'allOf', clauses: Array.from({length: 9}, () => ({kind: 'own', fieldId: 'field.device.id'}))};
  const plan = declarations([{id: 'role.inspector', recordRules: [{entityId: 'entity.device', operations: ['read'], scope}]}]);
  plan.propertyUnits = [{id: 'property.inspection'}];
  const [entity] = plan.draft.entities;
  entity.fields[0].sourceIds = ['source.user.1', 'source.user.1'];
  const column = {id: 'column.count', type: 'integer'};
  entity.fields.push(
    {id: 'field.device.numbers', type: 'list', element: {fields: [column]}, default: [{[column.id]: 'wrong'}]},
    {id: 'field.device.events', type: 'list', element: {fields: [column]}, default: Array.from({length: 129}, () => ({[column.id]: 1}))},
  );
  assert.throws(() => preflightSplitDraftSources(plan, draftInput), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({path}) => path), [
      '/draft/entities/0/fields/0/sourceIds',
      '/draft/entities/0/fields/1/default/0/column.count',
      '/draft/entities/0/fields/2/default',
      '/draft/roles/0/recordRules/0/scope/clauses',
    ]);
    return true;
  });
  entity.fields[0].sourceIds.pop();
  entity.fields[1].default[0][column.id] = 1;
  entity.fields[2].default.pop();
  scope.clauses.pop();
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput));
});

test('split Schema rejects missing actions and fields referenced by protected scenarios before rebuilding units', () => {
  const plan = declarations([]);
  plan.units.push({actionIds: ['action.save']});
  plan.propertyUnits = [{scenarioIds: ['scenario.inspection']}];
  const scenario = {id: 'scenario.inspection', name: 'Saved appearance inspection',
    initial: {'field.device.priorRevision': 'up-01'}, steps: [
      {id: 'step.link', actionId: 'action.linkUpstream', input: {}},
      {id: 'step.save', actionId: 'action.save', input: {},
        expect: {status: 'allowed', state: {'field.device.decision': 'pending'}}},
    ]};
  const options = {scenarioBaseline: {scenarios: [scenario], trajectory: null}};

  assert.throws(() => preflightSplitDraftSources(plan, draftInput, options), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({objectId, path}) => ({objectId, path})), [
      {objectId: 'field.device.priorRevision', path: '/scenarios/0/initial/field.device.priorRevision'},
      {objectId: 'action.linkUpstream', path: '/scenarios/0/steps/0/actionId'},
      {objectId: 'field.device.decision', path: '/scenarios/0/steps/1/expect/state/field.device.decision'},
    ]);
    return true;
  });

  plan.units[0].actionIds.push('action.linkUpstream');
  plan.draft.entities[0].fields.push(
    {id: 'field.device.priorRevision', type: 'text'}, {id: 'field.device.decision', type: 'text'});
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));
});

function protectedRecordScenario() {
  const plan = declarations([]);
  const fieldId = 'field.device.evidence';
  const [entity] = plan.draft.entities;
  const records = {id: fieldId, type: 'list', element: {fields: [{id: 'key', type: 'text'}, {id: 'reviewed', type: 'bool'}]}, default: []};
  entity.fields.push(records);
  plan.units.push({actionIds: ['action.save']});
  const scenario = {id: 'scenario.saved.evidence', name: 'Save evidence', initial: {[fieldId]: [{key: 'image-1', reviewed: false}]},
    steps: [{id: 'step.save', actionId: 'action.save', input: {}, expect: {status: 'allowed', state: {
      'field.device.id': 'device-1', [fieldId]: [{key: 'image-1', reviewed: true}],
    }}}]};
  const options = {scenarioBaseline: {scenarios: [scenario], trajectory: null}};
  return {plan, options, fieldId, records, scenario};
}

test('split Schema preflight rejects record-shape and type changes incompatible with protected values', () => {
  const {plan, options, fieldId, records} = protectedRecordScenario();
  const before = structuredClone(options);
  records.element.fields.push({id: 'revision', type: 'text'});
  plan.draft.entities[0].fields[0].type = 'bool';

  assert.throws(() => preflightSplitDraftSources(plan, draftInput, options), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({code, objectId, path}) => [code, objectId, path]), [
      ['DRAFT_RECORD_FIELDS_MISMATCH', fieldId, '/scenarios/0/initial/' + fieldId + '/0'],
      ['DRAFT_TYPE_MISMATCH', 'field.device.id', '/scenarios/0/steps/0/expect/state/field.device.id'],
      ['DRAFT_RECORD_FIELDS_MISMATCH', fieldId, '/scenarios/0/steps/0/expect/state/' + fieldId + '/0'],
    ]);
    return true;
  });
  assert.deepEqual(options, before);
});

test('protected scenario replay accepts separate storage and extensions compatible with empty collections', () => {
  const {plan, options, fieldId, records, scenario} = protectedRecordScenario();
  plan.draft.entities[0].fields.push({id: 'field.device.versions', type: 'list', default: [],
    element: {fields: [{id: 'revision', type: 'text'}]}});
  const original = structuredClone(options);
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));
  assert.deepEqual(options, original);

  scenario.initial[fieldId] = [];
  scenario.steps[0].expect.state[fieldId] = [];
  records.element.fields.push({id: 'revision', type: 'text'});
  const withEmptyCollections = structuredClone(options);
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));
  assert.deepEqual(options, withEmptyCollections);
});

test('protected legacy trajectory references may name a fragment overlay action without a draft transcript', () => {
  const plan = declarations([]);
  const options = {scenarioBaseline: {scenarios: [], trajectory: {id: 'trajectory.inspection',
    steps: [{id: 'step.close', actionId: 'action.fragment.close', input: {}}]}}};

  assert.throws(() => preflightSplitDraftSources(plan, undefined, options), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({objectId, path}) => ({objectId, path})), [
      {objectId: 'action.fragment.close', path: '/trajectory/steps/0/actionId'},
    ]);
    return true;
  });

  plan.draft.holes.push({kind: 'fragment', options: [{overlay: {actions: [{id: 'action.fragment.close'}]}}]});
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, undefined, options));
});

function selectedScenarioOverlay(plan, overlay) {
  const selected = {id: 'option.selected', label: 'Selected representation', consequence: 'Store selected values.', overlay};
  const alternate = {id: 'option.alternate', label: 'Alternate representation', consequence: 'Use the existing fields.', overlay: {}};
  const hole = {id: 'hole.evidence.record', kind: 'fragment', title: 'Evidence representation', question: 'How is evidence stored?',
    options: [selected, alternate], defaultOptionId: selected.id,
    defaultOptionBasis: {kind: 'model_assumption', sourceRefs: ['source.user.1'], rationale: 'Select the evidence representation.'}};
  plan.draft.holes.push(hole);
  return hole;
}

test('Schema preflight checks only the proposed overlay for protected explicit state', () => {
  const {plan, options, fieldId, records, scenario} = protectedRecordScenario();
  const override = structuredClone(records);
  override.element.fields.push({id: 'revision', type: 'text'});
  const hole = selectedScenarioOverlay(plan, {entities: [{id: 'entity.device', fields: [override]}]});
  const before = structuredClone(options);
  assert.throws(() => preflightSplitDraftSources(plan, draftInput, options), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({code, objectId, path}) => [code, objectId, path]), [
      ['DRAFT_RECORD_FIELDS_MISMATCH', fieldId, `/scenarios/0/initial/${fieldId}/0`],
      ['DRAFT_RECORD_FIELDS_MISMATCH', fieldId, `/scenarios/0/steps/0/expect/state/${fieldId}/0`],
    ]);
    return true;
  });
  assert.deepEqual(options, before);
  const basis = hole.defaultOptionBasis;
  delete hole.defaultOptionBasis;
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));
  hole.defaultOptionBasis = basis;
  hole.defaultOptionId = 'option.alternate';
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));
  hole.defaultOptionId = 'option.selected';
  scenario.initial[fieldId] = [];
  scenario.steps[0].expect.state[fieldId] = [];
  assert.deepEqual(projectProtectedScenarioShapes(options.scenarioBaseline)[0].stateFields,
    {[fieldId]: {type: 'list'}, 'field.device.id': {type: 'text'}});
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));
});

test('Schema preflight blocks selected overlay additions to protected inputs and permits compatible overlay-only actions', () => {
  const {plan, options, scenario} = protectedRecordScenario();
  const addition = {id: 'input.save.reference', type: 'text'};
  const overlay = {actions: [{id: 'action.save', inputFields: [addition]}]};
  const hole = selectedScenarioOverlay(plan, overlay);
  const checkInput = actionId => error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({objectId, path}) => [objectId, path]),
      [[actionId, '/scenarios/0/steps/0/input/input.save.reference']]);
    return true;
  };
  assert.throws(() => preflightSplitDraftSources(plan, draftInput, options), checkInput('action.save'));
  hole.defaultOptionId = 'option.alternate';
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));

  hole.defaultOptionId = 'option.selected';
  const [step] = scenario.steps;
  step.actionId = 'action.fragment.save';
  overlay.actions = [{id: step.actionId, entityId: 'entity.device', inputFields: [addition],
    effects: [{fieldId: 'field.device.id', value: {input: addition.id}}]}];
  assert.throws(() => preflightSplitDraftSources(plan, draftInput, options), checkInput(step.actionId));
  step.input[addition.id] = 'record-1';
  assert.doesNotThrow(() => preflightSplitDraftSources(plan, draftInput, options));
  hole.defaultOptionId = 'option.alternate';
  assert.throws(() => preflightSplitDraftSources(plan, draftInput, options), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.deepEqual(error.diagnostics.map(({objectId, path}) => [objectId, path]),
      [[step.actionId, '/scenarios/0/steps/0/actionId']]);
    return true;
  });
});

test('split Schema preflight aligns single user source ceiling at 20,000 characters while rejecting 20,001', () => {
  const makeLongText = len => {
    const line = 'Users sign in and submit valid topics and replies with persisted rules and role checks.\n';
    const chunk = line.repeat(4);
    return chunk.repeat(Math.ceil(len / chunk.length)).slice(0, len);
  };
  // Use 30 numbered lines (~303 chars each = 9,068 chars, matching real multi-section specs under 64 clauses)
  const makeBoundedClauses = len => {
    const lines = Array.from({length: 30}, (_, i) => `Requirement ${i + 1}: Users sign in and manage forum topics cleanly and securely.`);
    for (let i = 0; lines.join('\n').length < len; i++) lines[i % lines.length] += ' Rule detail.';
    return lines.join('\n').slice(0, len);
  };
  const longText = makeBoundedClauses(9068);
  const longBundle = buildConversationSourceBundle({
    projectId: 'p.long.source',
    requestId: 'req-long-9068',
    userMessages: [{id: 'source.user.1', text: longText}],
  });
  const assembled = assembleDraftSources({bundle: longBundle, inputText: longText});
  assert.equal(assembled.length, 1);
  assert.equal(assembled[0].text.length, 9068);
  assert.doesNotThrow(() => preflightSplitDraftSources(declarations([]), {
    inputText: longText,
    sourceBundle: longBundle,
    canonicalNarrative: true,
  }));

  const oversizedText = makeLongText(20001);
  const oversizedBundle = buildConversationSourceBundle({
    projectId: 'p.long.source',
    requestId: 'req-long-20001',
    userMessages: [{id: 'source.user.1', text: oversizedText}],
  });
  assert.throws(() => assembleDraftSources({bundle: oversizedBundle, inputText: oversizedText}), {
    code: 'SOURCE_BUNDLE_TEXT_TOO_LONG',
  });
});

test('split Schema preflight rejects unit.* objectRefs and narrative meaning errors before unit dispatch', () => {
  const clauseText = 'An administrator approves each saved case.';
  const validPlan = () => ({
    draft: {
      schema: DRAFT_SCHEMA,
      title: 'Case Approval',
      roles: [{id: 'role.admin', name: 'Administrator'}],
      entities: [{id: 'entity.case', name: 'Case', fields: [{id: 'field.case.status', name: 'Status', type: 'text', default: 'open'}]}],
      actions: [],
      holes: [],
      clauseKinds: [{
        kind: 'behavior',
        targetStage: 'behavior',
        interpretation: 'An administrator approves each saved case.',
        objectRefs: ['action.case.approve', 'input.action.case.approve.caseId'],
      }],
    },
    units: [{id: 'unit.case', actionIds: ['action.case.approve'], queryIds: [], clauseIds: []}],
    propertyUnits: [],
  });

  // Valid declaration referencing planned action ID + deferred input.* ID passes.
  assert.doesNotThrow(() => preflightSplitDraftSources(validPlan(), {inputText: clauseText, canonicalNarrative: true}));

  // Referencing unit.* inside clauseKinds[0].objectRefs must fail immediately at Schema preflight.
  const withUnitRef = validPlan();
  withUnitRef.draft.clauseKinds[0].objectRefs = ['unit.case'];
  assert.throws(() => preflightSplitDraftSources(withUnitRef, {inputText: clauseText, canonicalNarrative: true}), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.ok(error.diagnostics.some(d => d.code === 'DRAFT_CLAUSE_OBJECT_REF_REQUIRED' && d.path === '/draft/clauseKinds/0/objectRefs'));
    return true;
  });

  // Dropping the administrator actor cue in interpretation must also fail immediately at Schema preflight.
  const badNarrative = validPlan();
  badNarrative.draft.clauseKinds[0].interpretation = 'Table header for approvals.';
  assert.throws(() => preflightSplitDraftSources(badNarrative, {inputText: clauseText, canonicalNarrative: true}), error => {
    assert.equal(error.code, 'WORKFLOW_V2_RESULT_INVALID');
    assert.ok(error.diagnostics.some(d => d.code === 'DRAFT_CLAUSE_MEANING_INCOMPLETE' && d.path === '/draft/clauseKinds/0/interpretation'));
    return true;
  });
});
