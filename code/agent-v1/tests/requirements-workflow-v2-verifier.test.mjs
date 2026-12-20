import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {checkCanonicalNarrative, droppedQuantities} from '../server/requirements/space/drafting/draft-language.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {performSpaceAction} from '../server/requirements/space/service.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';
import {assembleModelingFlatDraft} from '../server/requirements/space/agents/modeling-flat-draft.mjs';
import {modelingPromptExamples} from '../server/requirements/space/agents/workflow/modeling-prompts.mjs';
import {initialValidationPolicy, legacyValidationPolicy} from '../server/requirements/space/agents/workflow/validation-policy.mjs';
import {validateWorkflowSpecification, workflowProposedCandidate} from '../server/requirements/space/agents/workflow/validation.mjs';
import {candidateSpecification, runTrajectory} from '../server/requirements/space/projectors.mjs';
import {executeQuery} from '../server/requirements/query-executor.mjs';
import {verifyFormalCandidate, sliceCounterexample} from '../server/requirements/space/agents/workflow/v2/verifier.mjs';
import {validateV2SpecialistPacket, validateV2SpecialistResult} from '../server/requirements/space/agents/workflow/v2/contracts-v2.mjs';

function compile(draft) {
  const compiled = compileDraft(draft);
  assert.deepEqual(compiled.diagnostics, []);
  return compiled.space;
}

function fixture({broken = false} = {}) {
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const {draft} = assembleModelingFlatDraft({declarations: collectionDeclarations, units: [collectionUnit]});
  const [register] = draft.actions;
  const {nodes, unitId, ...unit} = collectionUnit;
  const declarations = {
    ...collectionDeclarations,
    units: [{id: unitId, actionIds: collectionDeclarations.units[0].actionIds,
      queryIds: collectionDeclarations.units[0].queryIds, dependsOn: [], clauseIds: []}],
    propertyUnits: [{id: 'unit.case.properties', scenarioIds: collectionDeclarations.units[0].scenarioIds,
      invariantIds: [], clauseIds: []}],
  };
  const declarationsHash = canonicalHash(declarations);
  const domainUnits = [{...unit, unitId, declarationsHash,
    nodes: nodes.filter(node => !node.id.startsWith('identity.') && node.id !== 'one'), scenarios: [], invariants: []}];
  const propertyUnits = [{...unit, unitId: 'unit.case.properties', declarationsHash,
    nodes: [], actions: [], queries: [], invariants: []}];
  // Isolate the finite duplicate assertion so the invariant cannot independently reject the duplicate.
  draft.invariants = [];
  if (broken) {
    register.guard = register.guard.and[0];
    domainUnits[0].actions[0].guard = 'register.nonempty';
    domainUnits[0].nodes = domainUnits[0].nodes.filter(node =>
      !['register.exists', 'register.absent', 'register.guard'].includes(node.id));
  }
  return {space: compile(draft), draft, declarations, domainUnits, propertyUnits, validationPolicy: initialValidationPolicy()};
}

const transferClause = "Build an ERP warehouse transfer module where a warehouse clerk can register warehouse stock balances and submit a transfer request between two warehouses. If the requested quantity exceeds the source warehouse's available stock for that SKU, reject the submission with an insufficient-stock error;";
const transferInterpretation = "A warehouse clerk registers stock balances by warehouse and SKU, then submits a transfer request between two warehouses. The submission is allowed only when the requested quantity does not exceed the source warehouse's available stock for that SKU; when it does exceed, the submission is rejected with an \"insufficient-stock\" error.";

function setNarrative(draft, source, interpretation) {
  draft.inputText = source;
  draft.sources = [{...draft.sources[0], text: source}];
  draft.clauses = [{...draft.clauses[0], text: source, interpretation, objectRefs: [draft.actions[0].id]}];
}

test('quoted source terms preserve the stock rejection boundary on native narrative verification', () => {
  const {draft} = fixture();
  const interpretations = [
    `A warehouse clerk may register warehouse stock balances and submit a transfer request between two warehouses. On submission the requested quantity is compared with the source warehouse's available stock for that SKU; when the requested quantity "exceeds" the available stock for that SKU, the submission is rejected with an "insufficient-stock" error.`,
    `A warehouse clerk can register warehouse stock balances and submit a transfer request between two warehouses. If the "requested quantity" "exceeds" the "source warehouse's available stock" for that SKU, reject the submission with an "insufficient-stock error"; the rejected submission stores no transfer request.`,
  ];
  setNarrative(draft, transferClause, interpretations[1]);
  assert.deepEqual(checkCanonicalNarrative(draft), []);
  draft.clauses[0].interpretation = interpretations[0];
  assert.deepEqual(checkCanonicalNarrative(draft), []);
  draft.clauses[0].interpretation = interpretations[1].replace("source warehouse's", "destination warehouse's");
  assert.ok(checkCanonicalNarrative(draft).some(({code, path, message}) => code === 'DRAFT_CLAUSE_MEANING_INCOMPLETE'
    && path === '/clauses/0/interpretation' && message.includes('conditional rejection boundary')));
});

test('equivalent English rejection boundaries retain permission at the inclusive limit', () => {
  const {draft} = fixture();
  setNarrative(draft, transferClause, transferInterpretation);
  assert.deepEqual(checkCanonicalNarrative(draft), []);
  draft.clauses[0].interpretation = "A warehouse clerk can register stock and submit a transfer. If the requested quantity exceeds the source warehouse's available stock for that SKU, reject the submission with an insufficient-stock error.";
  assert.deepEqual(checkCanonicalNarrative(draft), []);
  setNarrative(draft, "If the requested quantity exceeds the source warehouse's available stock, reject the submission",
    'Submission is allowed only when requested quantity does not exceed available stock.');
  assert.deepEqual(checkCanonicalNarrative(draft), []);
  setNarrative(draft, 'A clerk can submit an order. Orders cannot be submitted when the requested quantity exceeds 100 units.',
    'A clerk can submit an order only if the requested quantity does not exceed 100 units.');
  assert.deepEqual(checkCanonicalNarrative(draft), []);
});

test('a changed English rejection boundary or a new prohibition still fails narrative checking', () => {
  const {draft} = fixture();
  setNarrative(draft, transferClause, transferInterpretation);
  for (const interpretation of [
    transferInterpretation.replace("source warehouse's", "destination warehouse's"),
    transferInterpretation.replace('does not exceed', 'is below'),
    transferInterpretation.replace('does not exceed', 'exceeds'),
    transferInterpretation.replace('requested quantity', 'approved quantity'),
    'A warehouse clerk registers stock balances by warehouse and SKU and submits a transfer only when the request is complete.',
    `${transferInterpretation} The warehouse clerk does not register stock balances.`,
    `${transferInterpretation} The warehouse clerk can transfer stock only when the destination does not exceed capacity.`,
  ]) {
    draft.clauses[0].interpretation = interpretation;
    assert.ok(checkCanonicalNarrative(draft).some(({code, path}) =>
      code === 'DRAFT_CLAUSE_MEANING_INCOMPLETE' && path === '/clauses/0/interpretation'), interpretation);
  }
  setNarrative(draft, 'A warehouse clerk can register stock.', 'A warehouse clerk cannot register stock.');
  assert.ok(checkCanonicalNarrative(draft).some(({code}) => code === 'DRAFT_CLAUSE_MEANING_INCOMPLETE'));
});

test('the formal receipt binds the same narrative diagnostics as installation', t => {
  const input = fixture();
  const legacy = verifyFormalCandidate(input);
  assert.equal(legacy.ok, true);
  assert.equal(legacy.checks.some(({name}) => name === 'draft-narrative'), false);
  assert.equal(verifyFormalCandidate({...input, draft: null}).ok, true);

  setNarrative(input.draft, 'Clerks can save cases.', 'Clerks cannot save cases.');
  input.space = compile(input.draft);
  const project = createTempDir('formal-narrative-gate-');
  t.after(() => removeTempDir(project));
  const install = (options = {}) => performSpaceAction(project, {action: 'install-draft', draft: input.draft},
    {trustedUser: true, ...options});
  const diagnostics = checkCanonicalNarrative(input.draft);
  assert.throws(install, error => {
    assert.equal(error.code, 'DRAFT_SCHEMA_INVALID');
    assert.deepEqual(error.diagnostics, diagnostics);
    return true;
  });
  const rejected = verifyFormalCandidate(input);
  assert.equal(rejected.validation.ok, true);
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.diagnostics.filter(({check}) => check === 'draft-narrative'),
    diagnostics.map(item => ({...item, check: 'draft-narrative'})));
  assert.ok(rejected.counterexamples.some(({kind, diagnostics}) => kind === 'schema' && diagnostics.some(({path}) => path === '/clauses/0/interpretation')));
  assert.equal(rejected.receipt.draftHash, canonicalHash(input.draft));
  assert.equal(rejected.receipt.nativeChecksHash, canonicalHash(rejected.validation.checks));
  assert.equal(rejected.receipt.diagnosticsHash, canonicalHash(rejected.diagnostics));
  assert.equal(rejected.receiptHash, canonicalHash(rejected.receipt));
  assert.deepEqual(rejected.receipt.checks.find(({name}) => name === 'draft-narrative'), {name: 'draft-narrative', status: 'failed'});

  input.draft.clauses[0].interpretation = 'Clerks can save cases.';
  assert.equal(verifyFormalCandidate(input).ok, true);
  delete input.draft.clauses[0].objectRefs;
  const missingMetadata = verifyFormalCandidate({...input, canonicalNarrative: true});
  assert.equal(missingMetadata.ok, false);
  assert.ok(missingMetadata.diagnostics.some(({code, check}) => code === 'DRAFT_CLAUSE_OBJECT_REF_REQUIRED' && check === 'draft-narrative'));
  assert.throws(() => install({canonicalNarrative: true}), error => {
    assert.deepEqual(missingMetadata.checks.find(({name}) => name === 'draft-narrative').diagnostics, error.diagnostics);
    return true;
  });
  input.draft.clauses[0].objectRefs = [input.draft.actions[0].id];
  assert.ok(install().view);
});

test('advisory narrative gate installs and verifies while structural checks stay hard', t => {
  const input = fixture();
  setNarrative(input.draft, 'Clerks can save cases.', 'Clerks cannot save cases.');
  input.space = compile(input.draft);
  const narrative = checkCanonicalNarrative(input.draft);
  assert.ok(narrative.length > 0, 'The fixture must trigger the narrative gate');

  const project = createTempDir('advisory-narrative-gate-');
  t.after(() => removeTempDir(project));
  // Strict remains the install default: the same draft is still rejected.
  assert.throws(() => performSpaceAction(project, {action: 'install-draft', draft: input.draft}, {trustedUser: true}),
    error => error.code === 'DRAFT_SCHEMA_INVALID' && JSON.stringify(error.diagnostics) === JSON.stringify(narrative));

  const install = options => performSpaceAction(project, {action: 'install-draft', draft: input.draft},
    {trustedUser: true, canonicalNarrative: true, narrativeGate: 'advisory', ...options});
  const installed = install();
  assert.equal(installed.result.installed, true);
  assert.ok(installed.view);
  assert.deepEqual(installed.result.narrativeWarnings, narrative);

  const advisory = verifyFormalCandidate({...input, canonicalNarrative: true, narrativeGate: 'advisory'});
  assert.equal(advisory.ok, true, JSON.stringify(advisory.diagnostics));
  assert.equal(advisory.checks.find(({name}) => name === 'draft-narrative').status, 'passed');
  assert.deepEqual(advisory.narrativeWarnings, narrative);
  // Strict verification of the identical candidate still fails on the same diagnostics.
  const strict = verifyFormalCandidate({...input, canonicalNarrative: true});
  assert.equal(strict.ok, false);
  assert.equal(strict.checks.find(({name}) => name === 'draft-narrative').status, 'failed');
  assert.equal(strict.narrativeWarnings, undefined);

  // A structurally broken candidate is blocked in both modes.
  const broken = structuredClone(input.draft);
  broken.actions[0].guard = {and: []};
  const brokenProject = createTempDir('advisory-narrative-gate-broken-');
  t.after(() => removeTempDir(brokenProject));
  assert.throws(() => performSpaceAction(brokenProject, {action: 'install-draft', draft: broken},
    {trustedUser: true, canonicalNarrative: true, narrativeGate: 'advisory'}), error => {
    assert.equal(error.code, 'DRAFT_SCHEMA_INVALID');
    assert.ok(error.diagnostics.some(({code}) => code === 'DRAFT_EXPRESSION_INVALID'));
    return true;
  });
  assert.equal(verifyFormalCandidate({...input, space: null, canonicalNarrative: true, narrativeGate: 'advisory'}).ok, false);
});

test('compiled unit queries apply typed input and fixed filters before returning records', () => {
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const query = collectionUnit.queries[0];
  const unit = {...collectionUnit, queries: [{...query, filters: [
    {fieldId: 'caseNumber', inputFieldId: 'input.query.caseNumber'},
    {fieldId: 'done', equals: false},
  ]}]};
  const {draft} = assembleModelingFlatDraft({declarations: collectionDeclarations, units: [unit]});
  const space = compile(draft);
  const validation = validateWorkflowSpecification({space, ...initialValidationPolicy()});
  assert.equal(validation.ok, true, JSON.stringify(validation.diagnostics));
  const candidate = workflowProposedCandidate(space);
  const {specification, specIdentity} = candidateSpecification(candidate);
  const {finalState} = runTrajectory(space, candidate, 'scenario.case.saved');
  const execute = (input, actorRoles = ['role.clerk']) => executeQuery(query.id, {
    specification, specIdentity, world: finalState, input, actorRoles,
  });
  assert.deepEqual(specification.queryModule.queries[0].inputFields.map(({id, valueType}) => [id, valueType]),
    [['input.query.caseNumber', {kind: 'text'}]]);
  const matching = execute({'input.query.caseNumber': 'C-18'});
  assert.equal(matching.status, 'allowed');
  assert.deepEqual(matching.rows.map(({caseNumber}) => caseNumber), ['C-18']);
  assert.deepEqual(execute({'input.query.caseNumber': 'C-17'}).rows, []);
  assert.equal(execute({}).status, 'blocked');
  assert.notEqual(execute({'input.query.caseNumber': 'C-18'}, []).status, 'allowed');

  for (const filter of [{fieldId: 'unknown', equals: false}, {fieldId: 'done', equals: 'false'},
    {fieldId: 'done', equals: false, inputFieldId: 'input.query.done'}]) {
    const invalid = {...draft, queries: [{...query, filters: [filter]}]};
    assert.ok(compileDraft(invalid).diagnostics.some(item => item.path.startsWith('/queries/0/filters')));
  }
});

function roleScenarioFixture() {
  const {collectionDeclarations: declarations, collectionUnit: unit} = modelingPromptExamples();
  declarations.draft.roles.push({id: 'role.observer', name: 'Observer'});
  declarations.units[0].scenarioIds.push('scenario.case.roles');
  unit.declarationsHash = canonicalHash(declarations);
  const {actionId, input} = unit.scenarios[0].steps[0];
  const scenario = {id: 'scenario.case.roles', name: 'Only the clerk can register cases', steps: [
    {id: 'step.roles.observer', actionId, input, actorRoles: ['role.observer'],
      expect: {status: 'denied', worldUnchanged: true}},
    {id: 'step.roles.empty', actionId, input, actorRoles: [], expect: {status: 'denied', worldUnchanged: true}},
    {...unit.scenarios[0].steps[0], id: 'step.roles.clerk', actorRoles: ['role.clerk']},
  ]};
  unit.scenarios.push(scenario);
  return {declarations, unit, scenario};
}

test('authored actor roles are replayed explicitly and omission still derives the allowed role', () => {
  const {declarations, unit, scenario} = roleScenarioFixture();
  const {draft} = assembleModelingFlatDraft({declarations, units: [unit]});
  const space = compile(draft);
  const candidate = workflowProposedCandidate(space);
  const authored = space.trajectories.find(({id}) => id === scenario.id);
  assert.deepEqual(authored.steps.map(step => step.actorRoles), [['role.observer'], [], ['role.clerk']]);
  assert.ok(authored.steps.every(step => !Object.hasOwn(step, 'actorRolesByAction')));
  const replay = runTrajectory(space, candidate, scenario.id);
  assert.deepEqual(replay.steps.map(({actorRoles, status, reasonCodes}) => ({actorRoles, status, reasonCodes})), [
    {actorRoles: ['role.observer'], status: 'denied', reasonCodes: ['ROLE_DENIED']},
    {actorRoles: [], status: 'denied', reasonCodes: ['ROLE_DENIED']},
    {actorRoles: ['role.clerk'], status: 'allowed', reasonCodes: []},
  ]);
  for (const step of replay.steps.slice(0, 2)) assert.deepEqual(step.before, step.after);
  assert.equal(space.trajectories[0].steps[0].actorRolesByAction, 'auto');
  assert.deepEqual(runTrajectory(space, candidate, space.trajectories[0].id).steps[0].actorRoles, ['role.clerk']);
  assert.equal(verifyFormalCandidate({space, validationPolicy: initialValidationPolicy()}).ok, true);

  const {scenarios, ...legacyDraft} = draft;
  const legacySpace = compile({...legacyDraft, trajectory: scenarios.find(({id}) => id === scenario.id)});
  const legacyReplay = runTrajectory(legacySpace, workflowProposedCandidate(legacySpace), scenario.id);
  assert.deepEqual(legacyReplay.steps[0].reasonCodes, ['ROLE_DENIED']);

  for (const actorRoles of ['auto', ['role.unknown'], ['role.clerk', 'role.clerk'], [false]]) {
    const invalid = structuredClone(draft);
    invalid.scenarios.at(-1).steps[0].actorRoles = actorRoles;
    const {space: rejected, diagnostics} = compileDraft(invalid);
    assert.equal(rejected, null);
    assert.ok(diagnostics.some(issue => issue.path.startsWith('/scenarios/2/steps/0/actorRoles')),
      JSON.stringify(diagnostics));
  }
});

test('Property accepts declared actor roles and preserves the roles of protected scenarios', () => {
  const {declarations, unit, scenario} = roleScenarioFixture();
  const plan = {id: 'property.case.roles', invariantIds: [], scenarioIds: [scenario.id], clauseIds: []};
  const [source] = declarations.draft.sources;
  const packet = {evidence: {sources: [source], clauses: [], interactionContext: []}, unitId: plan.id,
    declarationsHash: canonicalHash(declarations), plan,
    actionSignatures: unit.actions.map(({id, entityId, allowedRoles, inputFields}) => ({id, entityId, allowedRoles, inputFields})),
    entities: declarations.draft.entities, roles: declarations.draft.roles, obligations: [], scenarioBaseline: [scenario]};
  const result = {schema: unit.schema, unitId: plan.id, declarationsHash: packet.declarationsHash,
    nodes: [], actions: [], queries: [], invariants: [], scenarios: [scenario]};
  assert.deepEqual(validateV2SpecialistPacket('property.unit', packet).scenarioBaseline, [scenario]);
  assert.deepEqual(validateV2SpecialistResult('property.unit', result, packet), result);

  const changedRoles = structuredClone(result);
  changedRoles.scenarios[0].steps[0].actorRoles = ['role.clerk'];
  assert.throws(() => validateV2SpecialistResult('property.unit', changedRoles, packet),
    {code: 'MODELING_EXPECTATION_PRESERVATION_REQUIRED'});

  const {scenarioBaseline, ...newScenarioPacket} = packet;
  changedRoles.scenarios[0].steps[0].actorRoles = ['role.unknown'];
  assert.throws(() => validateV2SpecialistResult('property.unit', changedRoles, newScenarioPacket), error =>
    error.code === 'WORKFLOW_MODELING_FLAT_INVALID'
    && error.diagnostics.some(issue => issue.path.startsWith('/scenarios/0/steps/0/actorRoles')));
});

test('a missing duplicate guard produces the native failing trajectory prefix and one culprit behavior unit', () => {
  const input = fixture({broken: true});
  const result = verifyFormalCandidate(input);
  assert.equal(result.ok, false);
  assert.deepEqual(result.validation, validateWorkflowSpecification({space: input.space, ...input.validationPolicy}));
  assert.equal(result.spaceHash, canonicalHash(input.space));
  assert.ok(result.diagnostics.some(item => item.code === 'DRAFT_TRAJECTORY_EXPECTATION_FAILED'));
  assert.equal(result.receiptHash, canonicalHash(result.receipt));
  assert.equal(result.receipt.validationPolicyHash, canonicalHash(input.validationPolicy));
  const trace = result.counterexamples.find(item => item.violatedObjectId === 'step.duplicate.identity');
  assert.ok(trace, JSON.stringify(result.counterexamples));
  assert.equal(trace.kind, 'trajectory');
  assert.deepEqual(trace.culpritUnitIds, ['unit.case']);
  assert.deepEqual(trace.touchedActionIds, ['action.case.register']);
  assert.deepEqual(trace.steps.map(item => item.id), ['step.duplicate.first', 'step.duplicate.second', 'step.duplicate.identity']);
  assert.deepEqual(trace.expected, {status: 'denied', worldUnchanged: true});
  assert.equal(trace.actual.status, 'allowed');
  assert.equal(trace.actual.unchanged, false);
  assert.deepEqual(trace.initialState['field.case.rows'], []);
  assert.deepEqual(trace.actual.before['field.case.rows'].map(row => row.caseNumber), ['C-17', 'C-18']);
  assert.deepEqual(trace.actual.after['field.case.rows'].map(row => row.caseNumber), ['C-17', 'C-18', 'C-17']);
  const {id: traceId, ...traceBody} = trace;
  assert.equal(traceId, `trace.${canonicalHash(traceBody).slice(0, 24)}`);
  assert.equal(result.receipt.counterexamplesHash, canonicalHash(result.counterexamples));
  assert.equal(verifyFormalCandidate(input).receiptHash, result.receiptHash);
});

test('a seeded catalog cannot replace an authorized preparation trajectory from native defaults', () => {
  const input = fixture();
  const {draft} = input;
  const catalogId = 'field.case.catalog';
  const intakeId = 'action.case.receiveEligibility';
  const catalogRole = 'role.catalog';
  const [register] = draft.actions;
  const [{steps: [saveCase]}] = draft.scenarios;
  const caseNumber = saveCase.input['register.caseNumber'];
  const eligibleCase = {caseNumber};
  const catalogSource = 'Authorized catalog operators record eligible case numbers. Clerks can save only eligible cases.';
  draft.inputText += ` ${catalogSource}`;
  draft.sources[0].text = draft.inputText;
  draft.clauses[0].text = draft.inputText;
  draft.roles.push({id: catalogRole, name: 'Catalog operator'});
  draft.entities[0].fields.push({id: catalogId, name: 'Eligible case catalog', type: 'list', default: [],
    element: {fields: [{id: 'caseNumber', type: 'text'}]}});
  register.guard.and.push({hasKey: {from: {field: catalogId}, key: {caseNumber: {input: 'register.caseNumber'}}}});
  draft.actions.push({id: intakeId, name: 'Receive eligible case number', entityId: register.entityId, allowedRoles: [catalogRole],
    inputFields: [{id: 'receive.caseNumber', type: 'text'}],
    effects: [{fieldId: catalogId, expr: {appendRecord: {caseNumber: {input: 'receive.caseNumber'}}}}]});
  const seeded = {id: 'scenario.case.saved', name: 'Save a case from a seeded catalog',
    initial: {[catalogId]: [eligibleCase]}, steps: [saveCase]};
  const denied = {id: 'scenario.case.duplicate', name: 'Reject a case with no catalog entry',
    steps: [{...saveCase, id: 'step.case.ineligible', expect: {status: 'denied', worldUnchanged: true}}]};
  draft.scenarios = [seeded, denied];
  input.space = compile(draft);
  assert.deepEqual(input.space.base.defaults[catalogId], []);

  const result = verifyFormalCandidate(input);
  assert.equal(result.ok, false);
  const trace = result.counterexamples.find(item =>
    item.diagnostics.some(diagnostic => diagnostic.code === 'WORKFLOW_TRAJECTORY_SUCCESS_REQUIRED'));
  assert.ok(trace);
  assert.deepEqual(trace.culpritUnitIds, []);
  assert.deepEqual(trace.touchedActionIds, []);
  assert.deepEqual(trace.actual, {
    nativeDefaultStateHash: canonicalHash(input.space.base.defaults),
    positiveTrajectories: [{trajectoryId: seeded.id,
      initialStateHash: canonicalHash({...input.space.base.defaults, ...seeded.initial}),
      seededFieldIds: [catalogId], expectationStatus: 'passed'}],
  });
  assert.equal(result.receipt.counterexamplesHash, canonicalHash(result.counterexamples));
  assert.equal(verifyFormalCandidate(input).receiptHash, result.receiptHash);
  assert.deepEqual(sliceCounterexample({...input, counterexample: trace}).units, []);
  const missingCatalog = runTrajectory(input.space, workflowProposedCandidate(input.space), denied.id);
  assert.deepEqual(missingCatalog.steps[0].reasonCodes, ['GUARD_DENIED']);
  assert.deepEqual(missingCatalog.finalState, input.space.base.defaults);

  const prepared = {id: 'scenario.case.prepared', name: 'Receive eligibility and save a case', steps: [
    {id: 'step.case.receive', actionId: intakeId, input: {'receive.caseNumber': caseNumber},
      expect: {status: 'allowed', state: {[catalogId]: [eligibleCase]}}},
    {...saveCase, id: 'step.case.preparedSave'},
  ]};
  draft.scenarios.push(prepared);
  input.space = compile(draft);
  const approved = verifyFormalCandidate(input);
  assert.equal(approved.ok, true, JSON.stringify(approved.diagnostics));
  const replay = runTrajectory(input.space, workflowProposedCandidate(input.space), prepared.id);
  assert.deepEqual(replay.steps.map(step => step.status), ['allowed', 'allowed']);
  assert.deepEqual(replay.steps[0].actorRoles, [catalogRole]);
  assert.deepEqual(replay.steps[0].before[catalogId], []);
  assert.deepEqual(replay.steps[1].before[catalogId], [eligibleCase]);
  assert.deepEqual(replay.finalState['field.case.rows'], saveCase.expect.state['field.case.rows']);
});

test('an authored positive step from native defaults retains the exact failing guard trace and its action owner', () => {
  const input = fixture();
  // Change the compiled candidate so the compiler cannot reject the test fixture before replay.
  const register = input.space.base.model.actions.find(item => item.id === 'action.case.register');
  register.guard = {op: 'compare', operator: 'eq', left: {op: 'field', id: 'register.caseNumber'},
    right: {op: 'literal', valueType: {kind: 'text'}, value: 'ELIGIBLE'}};

  const result = verifyFormalCandidate(input);
  assert.equal(result.ok, false);
  const trace = result.counterexamples.find(item => item.violatedObjectId === 'step.case.first');
  assert.ok(trace, JSON.stringify(result.counterexamples));
  assert.deepEqual(trace.initialState, input.space.base.defaults);
  assert.deepEqual(trace.culpritUnitIds, ['unit.case']);
  assert.deepEqual(trace.touchedActionIds, ['action.case.register']);
  assert.equal(trace.expected.status, 'allowed');
  assert.equal(trace.actual.status, 'denied');
  assert.deepEqual(trace.actual.reasonCodes, ['GUARD_DENIED']);
});

test('a failed query expectation retains the exact observed rows in the receipt-bound trace', () => {
  const input = fixture();
  input.space.trajectories[0].steps.push({id: 'step.case.query', label: 'Read saved cases', kind: 'query', queryId: 'query.case.history',
    actorRoles: ['role.clerk'], input: {}, expect: {status: 'allowed', includesRow: {caseNumber: 'missing'}}});
  const result = verifyFormalCandidate(input);
  assert.equal(result.ok, false);
  const trace = result.counterexamples.find(item => item.violatedObjectId === 'step.case.query');
  assert.ok(trace, JSON.stringify(result.counterexamples));
  assert.ok(trace.actual, JSON.stringify(result.diagnostics));
  assert.deepEqual(trace.actual.rows, [
    {caseNumber: 'C-17', note: 'First case', done: true},
    {caseNumber: 'C-18', note: 'Second case', done: false},
  ]);
  assert.deepEqual(trace.actual.after, trace.actual.before);
  assert.equal(trace.actual.matchedRow, false);
  assert.deepEqual(trace.touchedActionIds, []);
  assert.equal(result.receipt.counterexamplesHash, canonicalHash(result.counterexamples));
});

test('the slice keeps only the failing step, matching behavior AST and linked obligation clauses', () => {
  const input = fixture({broken: true});
  const {counterexamples} = verifyFormalCandidate(input);
  const counterexample = counterexamples.find(item => item.violatedObjectId === 'step.duplicate.identity');
  const evidence = {sources: [
    {id: 'source.unique', kind: 'user_stated', text: 'Case numbers 🧾 must be unique.'},
    {id: 'source.close', kind: 'user_stated', text: 'Close one case.'},
  ], clauses: [
    {sourceId: 'source.unique', start: 0, end: 'Case numbers 🧾 must be unique.'.length},
    {sourceId: 'source.close', start: 0, end: 'Close one case.'.length},
  ], interactionContext: []};
  const obligationLedger = [
    {obligationId: 'obligation.unique', linkedIds: ['action.case.register'],
      clauseIds: [`clause.source.unique.0.${evidence.sources[0].text.length}`]},
    {obligationId: 'obligation.close', linkedIds: ['action.case.close'],
      clauseIds: [`clause.source.close.0.${evidence.sources[1].text.length}`]},
  ];
  // Both behaviors belong to the same unit; object links must narrow its source plan.
  input.declarations.units[0].clauseIds = obligationLedger.flatMap(item => item.clauseIds);
  const result = sliceCounterexample({...input, counterexample, obligationLedger, evidence});
  assert.deepEqual(result.counterexample, counterexample);
  assert.deepEqual(result.units.map(item => item.unitId), ['unit.case']);
  assert.deepEqual(result.units[0].actions.map(item => item.id), ['action.case.register']);
  assert.deepEqual(result.units[0].nodes.map(item => item.id),
    ['empty', 'no', 'register.number', 'register.note', 'register.nonempty', 'register.row']);
  assert.deepEqual(result.actions.map(item => item.id), ['action.case.register']);
  assert.deepEqual(result.scenarios.flatMap(item => item.steps.map(step => step.id)), ['step.duplicate.identity']);
  assert.deepEqual(result.obligations.map(item => item.obligationId), ['obligation.unique']);
  assert.deepEqual(result.evidence.sources, [evidence.sources[0]]);
  assert.deepEqual(result.evidence.clauses, [evidence.clauses[0]]);
  assert.doesNotMatch(JSON.stringify(result), /Close one case|close\.guard|action\.case\.close/);
});

test('extra checker adapters add blockers while preserving the native validation and its hash binding', () => {
  const input = fixture();
  const base = verifyFormalCandidate(input);
  assert.equal(base.ok, true);
  assert.ok(base.specificationHash);
  assert.equal(base.specificationHash, base.validation.identity.specificationHash);
  const extraCheckers = [context => {
    assert.equal(context.spaceHash, base.spaceHash);
    assert.equal(context.specificationHash, base.specificationHash);
    context.space.title = 'Attempted mutation of verifier input';
    const diagnostic = {code: 'TEST_ADAPTER_COUNTEREXAMPLE', message: 'The adapter supplied a bounded witness.'};
    return {name: 'test-adapter', status: 'failed', diagnostics: [diagnostic], counterexamples: [
      {kind: 'invariant', violatedObjectId: 'invariant.adapter', touchedActionIds: ['action.case.register'],
        steps: [{id: 'step.adapter', actionId: 'action.case.register'}], expected: true, actual: false, diagnostics: [diagnostic]},
    ]};
  }];
  const result = verifyFormalCandidate({...input, extraCheckers});
  assert.equal(result.ok, false);
  assert.equal(result.validation.ok, true);
  assert.equal(result.spaceHash, canonicalHash(input.space));
  assert.deepEqual(result.counterexamples[0].culpritUnitIds, ['unit.case']);
  assert.equal(result.counterexamples[0].kind, 'invariant');
  assert.notEqual(result.receiptHash, base.receiptHash);
  assert.equal(verifyFormalCandidate({...fixture({broken: true}), extraCheckers: [() => ({name: 'test-adapter', status: 'passed'})]}).ok, false);
  const legacy = verifyFormalCandidate({...input, validationPolicy: legacyValidationPolicy()});
  assert.equal(legacy.ok, true);
  assert.notEqual(legacy.receiptHash, base.receiptHash);
  assert.throws(() => verifyFormalCandidate({...input, validationPolicy: undefined}), {code: 'WORKFLOW_VALIDATION_POLICY_REQUIRED'});
});

test('canonical shared-field admission applies the native composition role gate', () => {
  const input = fixture();
  const beforeSpace = input.space;
  input.draft.queries.push({...input.draft.queries[0], id: 'query.case.public', allowedRoles: []});
  input.space = compile(input.draft);
  assert.equal(verifyFormalCandidate(input).ok, true);
  const result = verifyFormalCandidate({...input, beforeSpace, admissionContext: {
    previousQueryIds: ['query.case.history'], previousConstraintIds: [], sharedFields: ['field.case.rows'],
  }});
  assert.equal(result.ok, false);
  assert.equal(result.receipt.beforeSpaceHash, canonicalHash(beforeSpace));
  assert.equal(result.counterexamples[0].kind, 'permission');
  assert.equal(result.counterexamples[0].violatedObjectId, 'query.case.public');
  assert.ok(result.diagnostics.some(item => item.code === 'SLICE_QUERY_PERMISSION_CONFLICT'));
});

test('malformed Space collections produce a schema trace and do not create a usable receipt', () => {
  const input = fixture();
  input.space.trajectories = [null];
  const result = verifyFormalCandidate(input);
  assert.equal(result.ok, false);
  assert.equal(result.specificationHash, null);
  assert.equal(result.receipt.ok, false);
  assert.ok(result.counterexamples.some(item => item.kind === 'schema' && item.diagnostics.length));
});

test('scope-only candidates reproduce the writable native patch before issuing a receipt', () => {
  const input = fixture();
  const beforeSpace = input.space;
  const scope = {workset: {writable: [{objectKind: 'action', objectId: 'action.case.register'}]}};
  const space = structuredClone(beforeSpace);
  space.base.model.actions[0].name = 'Save case';
  const accepted = verifyFormalCandidate({...input, space, beforeSpace, scope});
  assert.equal(accepted.ok, true, JSON.stringify(accepted.diagnostics));
  assert.ok(accepted.receipt.scopeDiffHash);
  space.base.model.actions[1].name = 'Mark case done';
  const rejected = verifyFormalCandidate({...input, space, beforeSpace, scope});
  assert.equal(rejected.ok, false);
  assert.ok(rejected.diagnostics.some(item => item.code === 'WORKFLOW_SCOPE_OUTSIDE'));
});

test('raw Extractor obligations resolve through the planned ownership clauses', () => {
  const input = fixture({broken: true});
  const evidence = {sources: [
    {id: 'source.unique', kind: 'user_stated', text: 'Unique key.'},
    {id: 'source.close', kind: 'user_stated', text: 'Close case.'},
  ], clauses: [{sourceId: 'source.unique', start: 0, end: 11}, {sourceId: 'source.close', start: 0, end: 11}],
  interactionContext: []};
  input.declarations.units[0].clauseIds = ['clause.source.unique.0.11'];
  const counterexample = verifyFormalCandidate(input).counterexamples.find(item => item.kind === 'trajectory');
  const obligations = [{id: 'obligation.unique', clauseIds: ['clause.source.unique.0.11'], sourceQuote: 'Unique key.'},
    {id: 'obligation.close', clauseIds: ['clause.source.close.0.11'], sourceQuote: 'Close case.'}];
  const result = sliceCounterexample({...input, evidence, counterexample, obligationLedger: obligations});
  assert.deepEqual(result.obligations.map(item => item.id), ['obligation.unique']);
  assert.deepEqual(result.evidence.sources, [evidence.sources[0]]);
  input.declarations.units[0].clauseIds.push('clause.source.close.0.11');
  obligations[1].objectIds = ['action.case.close'];
  const fallback = sliceCounterexample({...input, evidence, counterexample, obligationLedger: obligations});
  assert.deepEqual(fallback.obligations.map(item => item.id), ['obligation.unique']);
  assert.deepEqual(fallback.evidence.sources, [evidence.sources[0]]);
  obligations.push({id: 'obligation.unlinkedClose', clauseIds: ['clause.source.close.0.11'], sourceQuote: 'Close case.'});
  const mixed = sliceCounterexample({...input, evidence, counterexample, obligationLedger: obligations});
  assert.deepEqual(mixed.obligations.map(item => item.id), ['obligation.unique']);
  assert.deepEqual(mixed.evidence.sources, [evidence.sources[0]]);
  obligations[0].clauseIds.push('clause.source.close.0.11');
  obligations[0].sourceQuote = {sourceId: 'source.close', start: 0, end: 11};
  const quotedFallback = sliceCounterexample({...input, evidence, counterexample, obligationLedger: obligations});
  assert.deepEqual(quotedFallback.evidence.sources, [evidence.sources[0]]);
  obligations[0].objectIds = ['action.case.register'];
  const directQuote = sliceCounterexample({...input, evidence, counterexample, obligationLedger: obligations});
  assert.deepEqual(directQuote.evidence.sources, evidence.sources);
  assert.deepEqual(directQuote.obligations[0].sourceQuote, {sourceId: 'source.close', start: 0, end: 11});
});

test('droppedQuantities ignores alphanumeric IDs and Markdown headings while keeping real quantities', () => {
  assert.deepEqual(
    droppedQuantities(
      '## 1. V1 Functional Requirements\n| F-01 | Sign in | Users sign in. |\n| A-04 | Moderator toggle REQ-12 UTF-8 |',
      'Signed-in users follow the specification.',
    ),
    [],
  );
  assert.deepEqual(droppedQuantities('Keep P95 latency under 500ms.', 'Latency target P95 under 500ms.'), []);
  assert.ok(droppedQuantities('Keep P95 latency under 500ms.', 'Keep latency low.').includes('quantity 95'));
  assert.ok(droppedQuantities('Keep P95 latency under 500ms.', 'Keep latency low.').includes('quantity 500'));
  assert.ok(droppedQuantities('Temperature stays -5 or above.', 'Temperature stays positive.').includes('quantity -5'));
  assert.ok(droppedQuantities('Submit one record at a time.', 'Submit entries.').includes('quantity 1'));
  assert.ok(droppedQuantities('| F-04 | Start a topic | Title 1-100 chars, body 1-2,000 chars. |', 'Title 1-100 chars.').includes('quantity 2000'));
  assert.equal(droppedQuantities('| F-04 | Start a topic | Title 1-100 chars, body 1-2,000 chars. |', 'Title 1 to 100 characters and body 1 to 2000 characters.').length, 0);
});

test('canonical quality validation scopes by clause.objectRefs and checks combined clause coverage', () => {
  const {draft} = fixture();
  const cTopic = '| F-04 | Start a topic | The title must contain 1-100 characters and the body 1-2,000 characters. |';
  const cReply = '| F-06 | Post a reply | A reply must contain 1-1,000 characters. |';
  const sourceText = `${cTopic}\n${cReply}`;
  draft.inputText = sourceText;
  draft.sources = [{id: 'source.user.1', kind: 'user', text: sourceText}];
  draft.qualities = [
    {
      id: 'quality.topic.title.length',
      text: 'Topic title contains 1 to 100 characters.',
      condition: 'Topic title trimmed length is between 1 and 100 characters.',
      target: {metric: 'topic_title_length', operator: 'lte', value: 100, unit: 'characters'},
      verification: {method: 'test', procedure: 'Submit titles with 1 and 100 characters and reject 101 characters.'},
      validationStage: 'stage.system-validation',
      sourceIds: ['source.user.1'],
    },
    {
      id: 'quality.topic.body.length',
      text: 'Topic body contains 1 to 2,000 characters.',
      condition: 'Topic body trimmed length is between 1 and 2000 characters.',
      target: {metric: 'topic_body_length', operator: 'lte', value: 2000, unit: 'characters'},
      verification: {method: 'test', procedure: 'Submit bodies with 1 and 2000 characters and reject 2001 characters.'},
      validationStage: 'stage.system-validation',
      sourceIds: ['source.user.1'],
    },
    {
      id: 'quality.reply.body.length',
      text: 'Reply body contains 1 to 1,000 characters.',
      condition: 'Reply body trimmed length is between 1 and 1000 characters.',
      target: {metric: 'reply_body_length', operator: 'lte', value: 1000, unit: 'characters'},
      verification: {method: 'test', procedure: 'Submit replies with 1 and 1000 characters and reject 1001 characters.'},
      validationStage: 'stage.system-validation',
      sourceIds: ['source.user.1'],
    },
  ];
  draft.clauses = [
    {
      id: 'clause.topic.limits',
      kind: 'quality',
      text: cTopic,
      interpretation: 'Signed-in users start a topic with a title of 1 to 100 characters and body of 1 to 2000 characters.',
      sourceIds: ['source.user.1'],
      objectRefs: ['quality.topic.title.length', 'quality.topic.body.length'],
    },
    {
      id: 'clause.reply.limits',
      kind: 'quality',
      text: cReply,
      interpretation: 'Signed-in users post a reply of 1 to 1000 characters.',
      sourceIds: ['source.user.1'],
      objectRefs: ['quality.reply.body.length'],
    },
  ];
  const valid = validateDraft(draft, {inputText: sourceText});
  assert.equal(valid.diagnostics.some(d => d.code.startsWith('DRAFT_QUALITY_')), false, JSON.stringify(valid.diagnostics));

  // Dropping 2000 from the bound quality group must still fail with DRAFT_QUALITY_CONDITION_UNGROUNDED.
  draft.qualities[1].condition = 'Topic body is required.';
  draft.qualities[1].text = 'Topic body is required.';
  draft.qualities[1].target.value = 1;
  const ungrounded = validateDraft(draft, {inputText: sourceText});
  assert.ok(ungrounded.diagnostics.some(d => d.code === 'DRAFT_QUALITY_CONDITION_UNGROUNDED'));
});

test('checkCanonicalNarrative tolerates trailing sentence punctuation inside quoted source titles', () => {
  const {draft} = fixture();
  setNarrative(draft, 'Alice starts a topic titled “Friday Activity Discussion.”',
    'Alice starts a topic titled "Friday Activity Discussion".');
  assert.deepEqual(checkCanonicalNarrative(draft), []);

  setNarrative(draft, 'Alice starts a topic titled “Friday Activity Discussion.”',
    'Alice starts a topic titled "Saturday Discussion".');
  assert.ok(checkCanonicalNarrative(draft).some(({code, message}) =>
    code === 'DRAFT_CLAUSE_MEANING_INCOMPLETE' && message.includes('verbatim literal')));
});
