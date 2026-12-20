import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {buildConversationSourceBundle, conversationDraftText} from '../server/requirements/space/hci/conversation-sources.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateSpace} from '../server/requirements/space/schema.mjs';
import {DRAFT_EXAMPLE, KEYED_DRAFT_EXAMPLE} from '../server/requirements/space/drafting/draft-prompt.mjs';
import {initialValidationPolicy, legacyValidationPolicy} from '../server/requirements/space/agents/workflow/validation-policy.mjs';
import {COORDINATOR_TOOLS,createCoordinatorToolDispatcher} from '../server/requirements/space/agents/workflow/v2/coordinator-tools.mjs';
import {assembleSplitWorkflowDraft} from '../server/requirements/space/agents/workflow/v2/dsl-assembly.mjs';

function fixture() {
  const beforeSpace=compileDraft(structuredClone(DRAFT_EXAMPLE),{now:'2026-12-06T00:00:00.000Z'}).space;
  const validationPolicy=legacyValidationPolicy();
  const stateBoard={snapshot:()=>({}),applyVerification(){},applyAudit(){}};
  const dispatcher=createCoordinatorToolDispatcher({stateBoard,beforeSpace,evidence:{sources:[],clauses:[],interactionContext:[]},validationPolicy,
    specialists:{async runSingle(){return {ok:true,findings:[],suggestions:[]};}},
    verifier:verifyFormalCandidate});
  return {dispatcher,beforeSpace};
}

test('schema dispatch retains the exact native-rejected plan and full ledger until metadata passes preflight', async () => {
  const sourceBundle = buildConversationSourceBundle({projectId: 'project.test', requestId: 'draft.test',
    userMessages: [{id: 'source.user.1', text: 'A clerk records one completed review.'}]});
  const inputText = conversationDraftText(sourceBundle);
  const evidence = buildWorkflowEvidence({text: inputText, sourceBundle});
  const stateBoard = createStateBoard({evidence});
  const {declarations: native} = modelingPromptExamples();
  const obligationIds = ['obligation.record', 'obligation.completed'];
  const clauseIds = stateBoard.clauseDirectory.map(({clauseId}) => clauseId);
  const obligations = obligationIds.map(id => ({id, kind: 'behavior', actors: [], clauseIds,
    summary: 'Record a completed review', constraint: 'A clerk records one completed review.', sourceQuote: evidence.sources[0].text}));
  const encoding = 'Persist reviewed as "completed". Map input "done" to "completed".';
  const corrected = {...native,
    draft: {...native.draft, notes: [encoding], scope: {description: 'Reviews'}},
    units: [
      {id: 'unit.review', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds},
      {id: 'unit.correction', actionIds: ['action.review.correct'], queryIds: [], dependsOn: ['unit.review'], clauseIds},
    ],
    propertyUnits: [{id: 'property.review', invariantIds: [], scenarioIds: ['scenario.review'], clauseIds}],
  };
  const partial = {...corrected, draft: {...corrected.draft, scope: {description: 's'.repeat(501)}}};
  const longNotes = Array.from({length: 8}, (_, index) => `${index + 1}. ${encoding}`.padEnd(501, 'n'));
  const original = {...partial, draft: {...partial.draft, notes: longNotes}};
  const responses = [original, partial, corrected];
  const schemaPackets = [], schemaControls = [];
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, validationPolicy: legacyValidationPolicy(),
    nativeOptions: {inputText, sourceBundle, canonicalNarrative: true},
    initialArtifacts: {extraction: {obligations, gaps: [], knowledgeQuestions: [], decisions: [],
      clauseStatuses: clauseIds.map(clauseId => ({clauseId, status: 'covered'}))}},
    specialists: {async runSingle(role, packet, control) {
      assert.equal(role, 'domain.schema');
      schemaPackets.push(packet);
      schemaControls.push(control.schemaRepair);
      return validateV2SpecialistResult(role, responses.shift(), packet);
    }}});
  const injected = await dispatcher.dispatch('design_domain_schema', {declarationProposal: original});
  assert.equal(injected.error?.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
  const rejected = await dispatcher.dispatch('design_domain_schema', {
    repairDiagnostics: [{code: 'DRAFT_SCHEMA_INVALID', message: 'Caller diagnostic without a server failure.'}],
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.deepEqual(rejected.recoveryHint, {nextTool: 'design_domain_schema', code: rejected.error.code});
  assert.deepEqual(rejected.error.diagnostics.map(({path}) => path).sort(), [
    ...longNotes.map((_, index) => `/draft/notes/${index}`), '/draft/scope/description',
  ]);
  assert.equal(dispatcher.artifacts.declarations, null);
  assert.deepEqual(dispatcher.artifacts.domainUnits, []);
  assert.deepEqual(dispatcher.artifacts.propertyUnits, []);
  assert.equal(stateBoard.snapshot().modelingPlan.declarationsHash, null);
  assert.deepEqual(stateBoard.snapshot().modelingPlan.domainUnits, []);

  const stillRejected = await dispatcher.dispatch('design_domain_schema', {obligationIds: [obligationIds[0]],
    repairDiagnostics: [{code: 'DRAFT_SCHEMA_INVALID', message: 'This does not replace the native diagnostics.'}]});
  assert.equal(stillRejected.ok, false);
  assert.deepEqual(stillRejected.error.diagnostics.map(({path}) => path), ['/draft/scope/description']);
  assert.equal(dispatcher.artifacts.declarations, null);
  assert.equal(stateBoard.snapshot().modelingPlan.declarationsHash, null);
  assert.equal(Object.hasOwn(schemaPackets[0], 'declarationProposal'), false);
  assert.deepEqual(schemaPackets[1].declarationProposal, original);
  assert.deepEqual(schemaPackets[1].repairDiagnostics, rejected.error.diagnostics);
  const [, prompt] = buildV2SpecialistPrompt('domain.schema', schemaPackets[1]);
  const serialized = JSON.parse(prompt.content);
  assert.deepEqual(serialized.declarationProposal, original);
  assert.deepEqual(serialized.repairDiagnostics, rejected.error.diagnostics);
  assert.deepEqual(serialized.obligations, obligations);

  const accepted = await dispatcher.dispatch('design_domain_schema');
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.deepEqual(schemaPackets[2].declarationProposal, partial);
  assert.deepEqual(schemaPackets[2].repairDiagnostics, stillRejected.error.diagnostics);
  assert.deepEqual(schemaControls.map(Boolean), [false, true, true]);
  for (const packet of schemaPackets) {
    assert.deepEqual(packet.obligations, obligations);
    assert.deepEqual(packet.evidence, evidence);
  }
  assert.equal(accepted.declarationsHash, canonicalHash(corrected));
  assert.deepEqual(dispatcher.artifacts.declarations, corrected);
  assert.deepEqual(dispatcher.artifacts.evidence, evidence);
  assert.equal(stateBoard.snapshot().verificationState.formalVerifier, 'not_run');
  assert.equal(dispatcher.artifacts.audit, null);
  assert.equal(dispatcher.artifacts.terminal, null);
});

test('schema repair discards proposals after extraction or the accepted candidate changes', async () => {
  const inputText = 'A clerk records one completed review.';
  const evidence = buildWorkflowEvidence({text: inputText});
  const stateBoard = createStateBoard({evidence});
  const clauseIds = stateBoard.clauseDirectory.map(({clauseId}) => clauseId);
  const {declarations: native} = modelingPromptExamples();
  const valid = {...native, units: [{id: 'unit.review', actionIds: ['action.review.complete'], queryIds: [],
    dependsOn: [], clauseIds}], propertyUnits: []};
  const invalid = {...valid, draft: {...valid.draft, notes: ['n'.repeat(501)]}};
  const olderRepair = {...valid, draft: {...valid.draft, title: 'An older review plan'}};
  let releaseRepair;
  const delayed = new Promise(resolve => { releaseRepair = resolve; });
  const responses = [invalid, invalid, delayed, valid, valid];
  const schemaPackets = [];
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, validationPolicy: legacyValidationPolicy(),
    nativeOptions: {inputText, canonicalNarrative: true},
    specialists: {async runSingle(role, packet) {
      if (role === 'extractor') return validateV2SpecialistResult(role, {
        obligations: [{id: 'obligation.review', kind: 'behavior', actors: [], clauseIds, summary: 'Record a review',
          constraint: inputText, sourceQuote: inputText}], gaps: [], knowledgeQuestions: [], decisions: [],
        clauseStatuses: clauseIds.map(clauseId => ({clauseId, status: 'covered'})),
      }, packet);
      assert.equal(role, 'domain.schema');
      schemaPackets.push(packet);
      return validateV2SpecialistResult(role, await responses.shift(), packet);
    }}});
  assert.equal((await dispatcher.dispatch('design_domain_schema')).error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  const extracted = await dispatcher.dispatch('extract_obligations', {clauseIds});
  assert.equal(extracted.ok, true, JSON.stringify(extracted));
  assert.equal((await dispatcher.dispatch('design_domain_schema')).error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.equal(Object.hasOwn(schemaPackets[1], 'declarationProposal'), false);
  assert.deepEqual(schemaPackets[1].repairDiagnostics, []);
  assert.deepEqual(schemaPackets[1].obligations, extracted.obligations);

  const pendingRepair = dispatcher.dispatch('design_domain_schema');
  assert.deepEqual(schemaPackets[2].declarationProposal, invalid);
  const accepted = await dispatcher.dispatch('design_domain_schema');
  releaseRepair(olderRepair);
  const stale = await pendingRepair;
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal(stale.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.deepEqual(dispatcher.artifacts.declarations, valid);

  assert.equal((await dispatcher.dispatch('design_domain_schema')).ok, true);
  assert.equal(Object.hasOwn(schemaPackets[4], 'declarationProposal'), false);
  assert.deepEqual(schemaPackets[4].repairDiagnostics, []);
});

test('schema dispatch separates native transcript order from imported evidence clauses', async () => {
  const clauses = ['A clerk records one completed 📋 review;', 'The clerk can read the record.'];
  const material = {id: 'source.imported.log', text: 'The source log records evidence only.'};
  const bundle = buildConversationSourceBundle({projectId: 'project.test', requestId: 'draft.test',
    userMessages: [{id: 'source.user.1', text: `${clauses[0]}  ${clauses[1]}`}], userMaterials: [material]});
  const inputText = conversationDraftText(bundle);
  const evidence = buildWorkflowEvidence({sourceBundle: bundle});
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native, units: [{id: 'unit.review', actionIds: ['action.review.complete'], queryIds: [],
    dependsOn: [], clauseIds: []}], propertyUnits: []};
  const sent = [];
  const specialists = createV2Specialists({selection: {provider: 'test', model: 'test', reasoningEffort: 'low'}, modelClient: {async chat(messages) {
    sent.push(messages);
    return {content: JSON.stringify(declarations), toolCalls: [], finishReason: 'stop'};
  }}});
  const dispatcher = createCoordinatorToolDispatcher({stateBoard: createStateBoard({evidence}), evidence, specialists,
    nativeOptions: {inputText, sourceBundle: bundle}, validationPolicy: legacyValidationPolicy()});
  const result = await dispatcher.dispatch('design_domain_schema');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(sent.length, 1);
  const [system, user] = sent[0];
  const packet = JSON.parse(user.content);
  assert.match(system.content, /transcriptClauses.*draft\.clauseKinds/u);
  assert.deepEqual(packet.transcriptClauses, clauses);
  assert.deepEqual(packet.evidence.sources, evidence.sources);
  assert.deepEqual(packet.evidence.clauses.map(({text}) => text), [...clauses, material.text]);
  assert.deepEqual(dispatcher.artifacts.evidence, evidence);
});

test('schema dispatch projects stored JSON diagnostics before retrying with the same authority', async t => {
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const {createV2Specialists} = await import('../server/requirements/space/agents/workflow/v2/specialists.mjs');
  const project = mkdtempSync(join(tmpdir(), 'aisep-v2-schema-repair-'));
  t.after(() => rmSync(project, {recursive: true, force: true}));
  const store = createWorkflowStore(project);
  const evidence = buildWorkflowEvidence({text: 'A clerk records one completed review.'});
  const stateBoard = createStateBoard({evidence});
  const obligations = [{id: 'obligation.record', kind: 'behavior', actors: [],
    clauseIds: stateBoard.clauseDirectory.map(({clauseId}) => clauseId), summary: 'Record a completed review',
    constraint: evidence.sources[0].text, sourceQuote: evidence.sources[0].text}];
  const {declarations: native} = modelingPromptExamples();
  const declarations = {...native, units: [{id: 'unit.review', actionIds: ['action.review.complete'], queryIds: [],
    dependsOn: [], clauseIds: []}], propertyUnits: []};
  const selection = {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high'};
  const registry = {providers: [{id: selection.provider, configured: true,
    models: [{id: selection.model, reasoning: {efforts: ['off', 'high']}}]}]};
  const sent = [];
  const malformed = '{"draft":{"summary":"Completed review evidence"} "units":[]}';
  const responses = [{content: '{"draft":', finishReason: 'length'}, {content: malformed, finishReason: 'stop'},
    {content: JSON.stringify(declarations), finishReason: 'stop'}];
  const specialists = createV2Specialists({selection, store, limits: {maxCalls: 3}, modelClient: {registry,
    async chat(messages, tools, options) {
      sent.push({packet: JSON.parse(messages[1].content), effort: options.reasoningEffort});
      assert.ok(responses.length, 'Unexpected specialist call');
      return {toolCalls: [], ...responses.shift()};
    },
  }});
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, store, specialists,
    validationPolicy: legacyValidationPolicy(), initialArtifacts: {extraction: {obligations, gaps: [], knowledgeQuestions: []}}});

  const rejected = await dispatcher.dispatch('design_domain_schema');
  assert.equal(rejected.error?.code, 'WORKFLOW_JSON_INVALID');
  const [diagnostic] = rejected.error.diagnostics;
  assert.equal(diagnostic.context.excerpt, malformed);
  assert.equal(diagnostic.context.absolutePosition, malformed.indexOf('"units"'));
  assert.deepEqual(store.readCalls()[1].error.diagnostics, rejected.error.diagnostics);
  assert.equal(dispatcher.artifacts.declarations, null);
  assert.deepEqual(sent.map(({effort}) => effort), ['high', 'off']);
  assert.deepEqual(sent[0].packet, sent[1].packet);

  const repaired = await dispatcher.dispatch('design_domain_schema', {repairDiagnostics: [
    {code: 'WORKFLOW_JSON_INVALID', message: 'Coordinator supplied a replacement diagnosis.'},
  ]});
  assert.equal(repaired.ok, true, JSON.stringify(repaired));
  assert.equal(repaired.declarationsHash, canonicalHash(declarations));
  assert.deepEqual(sent.map(({effort}) => effort), ['high', 'off', 'high']);
  const repairDiagnostics = [{code: diagnostic.code, path: diagnostic.path,
    message: `${diagnostic.message} JSON parser position ${diagnostic.context.absolutePosition} (UTF-16 offset).`}];
  assert.deepEqual(sent[2].packet, {...sent[0].packet, repairDiagnostics});
  assert.deepEqual(dispatcher.artifacts.evidence, evidence);
  assert.deepEqual(sent[2].packet.obligations, obligations);
  assert.deepEqual(store.readCalls().map(call => call.error?.code ?? null),
    ['WORKFLOW_RESPONSE_TRUNCATED', 'WORKFLOW_JSON_INVALID', null]);
  const [operation] = store.readCompletedOperations('specialist.domain.schema');
  assert.deepEqual(operation.input.packet, {...sent[2].packet, evidence});
  assert.equal(operation.requestId, 'v2.cache.' + canonicalHash(operation.input));
  assert.deepEqual(operation.output, declarations);
});

function overlayDefaultFixture({validationPolicy = initialValidationPolicy(), beforeSpace, scope} = {}) {
  const text = 'A clerk records one completed review.';
  const evidence = buildWorkflowEvidence({text});
  const {declarations: native} = modelingPromptExamples();
  const [entity] = native.draft.entities;
  const [baseField] = entity.fields;
  delete baseField.default;
  const introduced = {id: 'field.review.reference', type: 'text'};
  const option = (id, fields) => ({id, label: `Review ${id}`, consequence: `Store review values for ${id}.`,
    overlay: {entities: [{id: entity.id, fields}]}});
  const selected = option('option.selected', [{...baseField}, introduced]);
  const alternate = option('option.alternate', [{...introduced, default: 'alternate-reference'},
    {id: 'field.review.alternate', type: 'text'}]);
  const declarations = {...native, draft: {...native.draft, holes: [{id: 'hole.review.reference', kind: 'fragment',
    title: 'Review reference', question: 'How is a review reference stored?', defaultOptionId: selected.id,
    defaultOptionBasis: {kind: 'model_assumption', sourceRefs: ['source.user.1'], rationale: 'Select the first review representation.'},
    options: [selected, alternate]}]},
  units: [{id: 'unit.review', actionIds: ['action.review.complete'], queryIds: [], dependsOn: [], clauseIds: []}], propertyUnits: []};
  const packets = [];
  const dispatcher = createCoordinatorToolDispatcher({evidence, beforeSpace, scope, validationPolicy,
    nativeOptions: {inputText: text, canonicalNarrative: true},
    specialists: {async runSingle(role, packet) {
      assert.equal(role, 'domain.schema');
      packets.push(packet);
      return validateV2SpecialistResult(role, declarations, packet);
    }}});
  return {dispatcher, declarations, introduced, packets};
}

test('V2 initial schema rejects absent defaults for selected new persistent fields before dispatching behavior', async () => {
  const {dispatcher, declarations, introduced, packets} = overlayDefaultFixture();
  const rejected = await dispatcher.dispatch('design_domain_schema');
  assert.equal(rejected.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.deepEqual(rejected.error.diagnostics.map(({code, path, objectId}) => ({code, path, objectId})), [{
    code: 'DRAFT_PROPOSED_OVERLAY_DEFAULT_MISSING', objectId: introduced.id,
    path: '/draft/holes/0/options/0/overlay/entities/0/fields/1/default',
  }]);
  assert.equal(dispatcher.artifacts.declarations, null);
  const unplanned = await dispatcher.dispatch('model_behavior_units', {units: [{unitId: 'unit.review'}]});
  assert.equal(unplanned.error.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.equal(packets.length, 1);

  introduced.default = '';
  const repaired = await dispatcher.dispatch('design_domain_schema');
  assert.equal(repaired.ok, true, JSON.stringify(repaired));
  assert.deepEqual(packets[1].repairDiagnostics, rejected.error.diagnostics);
  assert.deepEqual(dispatcher.artifacts.declarations, declarations);
});

function addActionOverlays(declarations, alternate) {
  const [hole] = declarations.draft.holes;
  const [selected, alternative] = hole.options;
  selected.overlay.actions = [{id: 'action.review.complete', allowedRoles: ['role.clerk']}];
  alternative.overlay.actions = [{id: 'action.review.complete', ...alternate}];
  selected.overlay.entities[0].fields[1].default = '';
}

test('schema rejects action redeclarations and native expression mismatches in an unselected overlay', async () => {
  const {dispatcher, declarations, packets} = overlayDefaultFixture();
  const typedText = {literal: {type: 'text', value: 'row'}};
  declarations.draft.entities[0].fields.push({id: 'field.review.rows', type: 'list',
    element: {fields: [{id: 'row.note', type: 'text'}]}});
  addActionOverlays(declarations, {name: 'Renamed', entityId: 'entity.review', sourceRefs: ['source.user.1'],
    guard: typedText, effects: [{fieldId: 'field.review.rows', expr: {add: [{field: 'field.review.rows'}, typedText]}}]});
  const rejected = await dispatcher.dispatch('design_domain_schema');
  assert.equal(rejected.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  const path = '/draft/holes/0/options/1/overlay/actions/0';
  assert.deepEqual(rejected.error.diagnostics.map(({code, path}) => [code, path]), [
    ['DRAFT_SCHEMA_INVALID', `${path}/name`], ['DRAFT_SCHEMA_INVALID', `${path}/entityId`],
    ['DRAFT_SCHEMA_INVALID', `${path}/sourceRefs`], ['DRAFT_TYPE_MISMATCH', `${path}/guard`],
    ['DRAFT_TYPE_MISMATCH', `${path}/effects/0/expr/add`],
  ]);
  assert.equal(dispatcher.artifacts.declarations, null);
  const alternative = declarations.draft.holes[0].options[1].overlay.actions[0];
  delete alternative.name;
  delete alternative.entityId;
  delete alternative.sourceRefs;
  alternative.guard = {nonBlank: {input: 'input.review.native'}};
  alternative.effects[0].expr = {appendRecord: {'row.note': {input: 'input.review.note'}}};
  alternative.inputFields = ['input.review.native', {id: 'input.review.note', type: 'text'}];
  const repaired = await dispatcher.dispatch('design_domain_schema');
  assert.equal(repaired.ok, true, JSON.stringify(repaired));
  assert.deepEqual(packets[1].repairDiagnostics, rejected.error.diagnostics);
});

test('schema keeps native overlay input typing once the option declares the input type', async () => {
  const {dispatcher, declarations} = overlayDefaultFixture();
  addActionOverlays(declarations, {inputFields: [{id: 'input.review.note', type: 'text'}],
    effects: [{fieldId: 'field.review.done', expr: {input: 'input.review.note'}}]});
  const rejected = await dispatcher.dispatch('design_domain_schema');
  assert.equal(rejected.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.deepEqual(rejected.error.diagnostics.map(({code, path}) => [code, path]), [
    ['DRAFT_TYPE_MISMATCH', '/draft/holes/0/options/1/overlay/actions/0/effects/0/expr'],
  ]);
});

test('schema types a selected overlay-only action and permits its own declaration keys', async () => {
  const {dispatcher, declarations} = overlayDefaultFixture();
  addActionOverlays(declarations, {guard: {field: 'field.review.done'}});
  const action = {id: 'action.review.alternative', name: 'Alternative review', entityId: 'entity.review',
    sourceRefs: ['source.user.1'], inputFields: [],
    effects: [{fieldId: 'field.review.done', expr: {literal: {type: 'text', value: 'yes'}}}]};
  declarations.draft.holes[0].options[0].overlay.actions = [action];
  const rejected = await dispatcher.dispatch('design_domain_schema');
  assert.equal(rejected.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.deepEqual(rejected.error.diagnostics.map(({code, path}) => [code, path]), [
    ['DRAFT_TYPE_MISMATCH', '/draft/holes/0/options/0/overlay/actions/0/effects/0/expr'],
  ]);
  action.effects[0].expr = {literal: {type: 'bool', value: true}};
  const accepted = await dispatcher.dispatch('design_domain_schema');
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
});

test('native assembly checks a schema overlay against the actual action input signature', async () => {
  const {dispatcher, declarations} = overlayDefaultFixture();
  addActionOverlays(declarations, {guard: {nonBlank: {input: 'input.review.native'}}});
  declarations.propertyUnits = [{id: 'property.review', invariantIds: [], scenarioIds: ['scenario.review'], clauseIds: []}];
  const accepted = await dispatcher.dispatch('design_domain_schema');
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  const {unit} = modelingPromptExamples();
  unit.declarationsHash = accepted.declarationsHash;
  const propertyUnit = {...unit, unitId: 'property.review', actions: [], nodes: []};
  const steps = propertyUnit.scenarios[0].steps;
  for (const step of steps) step.input['input.review.native'] = true;
  unit.scenarios = [];
  unit.actions[0].inputFields = [{id: 'input.review.native', type: 'bool'}];
  const assemblyInput = {declarations, domainUnits: [unit], propertyUnits: [propertyUnit],
    sourceIds: ['source.user.1'], draftInput: {inputText: 'A clerk records one completed review.', canonicalNarrative: true}};
  assert.throws(() => assembleSplitWorkflowDraft(assemblyInput), error => {
    assert.equal(error.code, 'WORKFLOW_V2_DRAFT_INVALID');
    assert.deepEqual(error.diagnostics.map(({code, path}) => [code, path]), [
      ['DRAFT_TYPE_MISMATCH', '/holes/0/options/1/overlay/actions/0/guard/nonBlank'],
    ]);
    return true;
  });
  unit.actions[0].inputFields[0].type = 'text';
  for (const step of steps) step.input['input.review.native'] = 'note';
  assert.doesNotThrow(() => assembleSplitWorkflowDraft(assemblyInput));
});

test('V2 scoped and compatibility schema routes keep their existing metadata checks', async () => {
  const beforeSpace = compileDraft(structuredClone(DRAFT_EXAMPLE)).space;
  for (const options of [{validationPolicy: legacyValidationPolicy()}, {beforeSpace, scope: {workset: {}}}]) {
    const {dispatcher, declarations} = overlayDefaultFixture(options);
    const result = await dispatcher.dispatch('design_domain_schema');
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(dispatcher.artifacts.declarations, declarations);
  }
});

test('schema rejects an owned query without a shared list and relays the ownership diagnostic', async () => {
  const evidence = buildWorkflowEvidence({text: 'Record and read completed reviews.'});
  const stateBoard = createStateBoard({evidence});
  const {declarations: native, collectionDeclarations} = modelingPromptExamples();
  const unit = {id: 'unit.review', actionIds: ['action.review.complete'], queryIds: ['query.review.saved'], dependsOn: [], clauseIds: []};
  const scalarOnly = {...native, units: [unit], propertyUnits: []};
  const withList = {
    ...scalarOnly,
    draft: {...scalarOnly.draft, entities: [...scalarOnly.draft.entities, ...collectionDeclarations.draft.entities]},
  };
  const schemaPackets = [];
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, validationPolicy: legacyValidationPolicy(),
    specialists: {async runSingle(role, packet) {
      assert.equal(role, 'domain.schema');
      schemaPackets.push(packet);
      return validateV2SpecialistResult(role, schemaPackets.length === 1 ? scalarOnly : withList, packet);
    }}});

  const rejected = await dispatcher.dispatch('design_domain_schema');
  assert.equal(rejected.error?.code, 'WORKFLOW_MODELING_FLAT_INVALID');
  assert.equal(rejected.error.diagnostics.length, 1);
  assert.equal(rejected.error.diagnostics[0].path, '/units/0/queryIds/0');
  assert.match(rejected.error.diagnostics[0].message, /query\.review\.saved.*draft\.entities.*list.*element\.fields/i);
  assert.equal(dispatcher.artifacts.declarations, null);
  assert.equal(stateBoard.snapshot().modelingPlan.declarationsHash, null);

  const repaired = await dispatcher.dispatch('design_domain_schema');
  assert.equal(repaired.ok, true, JSON.stringify(repaired));
  assert.deepEqual(schemaPackets[1].repairDiagnostics, rejected.error.diagnostics);
  assert.deepEqual(dispatcher.artifacts.declarations, withList);
  assert.deepEqual(validateV2SpecialistResult('domain.schema', {...scalarOnly,
    units: [{...unit, queryIds: []}]}, schemaPackets[0]).draft, scalarOnly.draft);
});

test('candidate submission requires current Formal Verifier and independent audit receipts',async()=>{
  const {dispatcher}=fixture();
  assert.equal((await dispatcher.dispatch('submit_verified_candidate',{})).error.code,'WORKFLOW_GUARDRAIL_BLOCKED');
  assert.equal((await dispatcher.dispatch('run_formal_verifier',{})).ok,true);
  assert.equal((await dispatcher.dispatch('submit_verified_candidate',{})).error.code,'WORKFLOW_GUARDRAIL_BLOCKED');
  await dispatcher.dispatch('audit_semantic_grounding',{});
  const result=await dispatcher.dispatch('submit_verified_candidate',{});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.terminal.kind,'candidate');
  assert.equal(result.terminal.approvalGranted,false);
});

test('reverification replaces changed native evidence and requires a new semantic audit', async () => {
  const {beforeSpace} = fixture();
  const oldPin = '1'.repeat(64);
  let servingOldEvidence = true;
  const dispatcher = createCoordinatorToolDispatcher({beforeSpace, validationPolicy: legacyValidationPolicy(),
    evidence: {sources: [], clauses: [], interactionContext: []},
    specialists: {async runSingle() {return {ok: true, findings: [], suggestions: []};}},
    verifier(input) {
      const result = verifyFormalCandidate(input);
      if (servingOldEvidence) {
        // Represent the same specification verified against an earlier implementation manifest.
        const identity = result.validation.checks.find(check => check.name === 'specification').evidence.nativeIdentity;
        identity.implementationHash = oldPin;
        identity.specHash = '2'.repeat(64);
        if (Object.hasOwn(result.receipt, 'nativeChecksHash')) {
          result.receipt.nativeChecksHash = canonicalHash(result.validation.checks);
          result.receiptHash = canonicalHash(result.receipt);
        }
      }
      return result;
    }});
  assert.equal((await dispatcher.dispatch('run_formal_verifier')).ok, true);
  const oldAudit = await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal(oldAudit.ok, true);
  servingOldEvidence = false;
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_PRESENTATION_VALIDATION_RECEIPT_MISMATCH');
  assert.equal((await dispatcher.dispatch('run_formal_verifier')).ok, true);
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  const currentAudit = await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal(currentAudit.ok, true);
  assert.notEqual(currentAudit.verificationReceiptHash, oldAudit.verificationReceiptHash);
  const submission = await dispatcher.dispatch('submit_verified_candidate');
  assert.equal(submission.ok, true, JSON.stringify(submission));
  assert.equal(submission.terminal.approvalGranted, false);
});

test('semantic audit receives the exact verified actions and queries beside the compact ownership view', async () => {
  const space = compileDraft(structuredClone(KEYED_DRAFT_EXAMPLE), {now: '2026-12-06T00:00:00.000Z'}).space;
  const evidence = buildWorkflowEvidence({text: 'Record and read repair cases.'});
  let audited;
  const dispatcher = createCoordinatorToolDispatcher({beforeSpace: space, evidence, validationPolicy: legacyValidationPolicy(),
    specialists: {async runSingle(role, packet) {
      assert.equal(role, 'semantic.auditor');
      audited = validateV2SpecialistPacket(role, packet);
      return {ok: true, findings: [], suggestions: []};
    }}});
  assert.equal((await dispatcher.dispatch('run_formal_verifier')).ok, true);
  const {model, queryModule} = dispatcher.artifacts.verification.validation.specification;
  assert.ok(queryModule.queries.length > 0);
  const result = await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(audited.executableSpec, {actions: model.actions, queries: queryModule.queries});
  assert.ok(audited.compactSpecView.actions.every(action => !Object.hasOwn(action, 'guard')));

  const {executableSpec, ...summaryOnly} = audited;
  assert.throws(() => validateV2SpecialistPacket('semantic.auditor', summaryOnly), {code: 'WORKFLOW_V2_PACKET_INVALID'});
  const queryId = executableSpec.queries[0].id;
  const audit = {ok: false, findings: [{code: 'QUERY_REVIEW', message: 'Review the exact query definition.',
    objectIds: [queryId], sourceQuote: evidence.sources[0].text}], suggestions: []};
  assert.deepEqual(validateV2SpecialistResult('semantic.auditor', audit, {...audited, compactSpecView: {}}), audit);
});

test('changing a candidate after verification invalidates submission even with an earlier audit',async()=>{
  const {dispatcher}=fixture();
  await dispatcher.dispatch('run_formal_verifier',{});
  await dispatcher.dispatch('audit_semantic_grounding',{});
  dispatcher.artifacts.space.base.model.actions[0].name='Changed after verification';
  const result=await dispatcher.dispatch('submit_verified_candidate',{});
  assert.equal(result.error.code,'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('Coordinator cannot replace the server-owned verification policy',async()=>{
  const {dispatcher}=fixture();
  const result=await dispatcher.dispatch('run_formal_verifier',{validationPolicy:{requiredChecks:[],requireTrajectoryExpectations:false}});
  assert.equal(result.error.code,'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('a batch cannot schedule a consumer alongside its unaccepted dependency',async()=>{
  const {dispatcher}=fixture();
  dispatcher.artifacts.declarations={units:[{id:'unit.a',actionIds:['action.a'],queryIds:[],dependsOn:[],clauseIds:[]},
    {id:'unit.b',actionIds:['action.b'],queryIds:[],dependsOn:['unit.a'],clauseIds:[]}],propertyUnits:[]};
  const result=await dispatcher.dispatch('model_behavior_units',{units:[{unitId:'unit.a'},{unitId:'unit.b'}]});
  assert.equal(result.error.code,'WORKFLOW_DAG_ORDER_INVALID');
});

test('property repair cannot weaken an accepted scenario baseline',async()=>{
  const {dispatcher}=fixture();
  dispatcher.artifacts.declarations={draft:{entities:[],roles:[]},units:[],propertyUnits:[{id:'property.test',scenarioIds:['scenario.test'],invariantIds:[],clauseIds:[]}]};
  const baseline={schema:'aisep-requirements-modeling-unit/1',unitId:'property.test',declarationsHash:canonicalHash(dispatcher.artifacts.declarations),
    nodes:[],actions:[],queries:[],invariants:[],scenarios:[{id:'scenario.test',name:'Keep denial',steps:[{id:'step.test',actionId:'action.test',input:{},expect:{status:'denied',worldUnchanged:true}}]}]};
  dispatcher.artifacts.propertyUnits=[structuredClone(baseline)];
  dispatcher.artifacts.scenarioBaseline={scenarios:structuredClone(baseline.scenarios),trajectory:null};
  dispatcher.specialists.runSingle=async()=>({...baseline,scenarios:[{...baseline.scenarios[0],steps:[{...baseline.scenarios[0].steps[0],expect:{status:'allowed'}}]}]});
  const result=await dispatcher.dispatch('synthesize_properties',{unitId:'property.test'});
  assert.equal(result.error.code,'MODELING_EXPECTATION_PRESERVATION_REQUIRED');
  assert.deepEqual(dispatcher.artifacts.propertyUnits,[baseline]);
});

import {buildWorkflowEvidence} from '../server/requirements/space/agents/workflow/packets.mjs';
import {buildClauseDirectory, flatExpressionNodes} from '../server/requirements/space/agents/workflow/v2/context-slices.mjs';
import {modelingPromptExamples} from '../server/requirements/space/agents/workflow/modeling-prompts.mjs';
import {assembleModelingFlatDraft} from '../server/requirements/space/agents/modeling-flat-draft.mjs';
import {createStateBoard} from '../server/requirements/space/agents/workflow/v2/state-board.mjs';
import {verifyFormalCandidate} from '../server/requirements/space/agents/workflow/v2/verifier.mjs';
import {validateV2SpecialistPacket, validateV2SpecialistResult} from '../server/requirements/space/agents/workflow/v2/contracts-v2.mjs';
import {buildV2SpecialistPrompt, createV2Specialists} from '../server/requirements/space/agents/workflow/v2/specialists.mjs';

function ledgerFixture() {
  const beforeSpace = compileDraft(structuredClone(DRAFT_EXAMPLE), {now:'2026-12-06T00:00:00.000Z'}).space;
  const evidence = buildWorkflowEvidence({text:'Register a case.\nRequire a supervisor before closure.'});
  const ids = buildClauseDirectory(evidence).map(item => item.clauseId);
  const stateBoard = createStateBoard({evidence});
  let auditObligationIds = [];
  const dispatcher = createCoordinatorToolDispatcher({beforeSpace, evidence, stateBoard, validationPolicy: legacyValidationPolicy(),
    specialists: {async runSingle(role, packet) {
      validateV2SpecialistPacket(role, packet);
      if (role === 'semantic.auditor') {
        auditObligationIds = packet.obligations.map(item => item.id);
        return {ok: true, findings: [], suggestions: []};
      }
      const directory = buildClauseDirectory(packet.evidence);
      const id = directory[0].clauseId;
      const clause = directory[0], source = packet.evidence.sources.find(item => item.id === clause.sourceId);
      return {obligations: [{id: id === ids[0] ? 'obligation.register' : 'obligation.closure', kind: 'behavior', actors: [],
        summary: 'Register a case', constraint: 'Register a case', sourceQuote: source.text.slice(clause.start, clause.end), clauseIds: [id]}],
        gaps: id === ids[0] ? [] : [{id: 'gap.supervisor', question: 'Which supervisor approves?', reason: 'The approval role is unknown.', kind: 'user-fact', required: true,
          options: [{id: 'shift', label: 'Shift supervisor', text: 'The shift supervisor approves.'},
            {id: 'site', label: 'Site supervisor', text: 'The site supervisor approves.'}]}],
        knowledgeQuestions: [], decisions: [], clauseStatuses: directory.map(item => ({clauseId: item.clauseId, status: 'covered'}))};
    }}});
  return {dispatcher, ids, auditIds: () => auditObligationIds};
}

test('successive extraction prompts carry only effective native decisions alongside exact clause evidence', async t => {
  for (const [origin, basis] of [['user-stated', 'user_answer'], ['ai-decided', 'delegated']]) {
    await t.test(basis, async () => {
      const now = '2026-12-06T00:00:00.000Z';
      const beforeSpace = compileDraft(structuredClone(DRAFT_EXAMPLE), {now}).space;
      const [hole] = beforeSpace.holes;
      const decisionId = 'decision.limit.confirmed';
      const value = hole.provisionalAlternativeId;
      beforeSpace.decisions.push({id: decisionId, op: 'confirm', holeId: hole.id, value, origin,
        authority: {source: 'user', role: hole.decisionRole, scopeId: beforeSpace.scope.id},
        basisSourceIds: [...hole.basis], note: '', atRevision: beforeSpace.revision, recordedAt: now});
      hole.status = 'resolved';
      hole.resolution = {decisionId, value, recordedAt: now};
      const validation = validateSpace(beforeSpace);
      assert.equal(validation.valid, true, JSON.stringify(validation.diagnostics));
      const beforeHash = canonicalHash(beforeSpace);
      const evidence = buildWorkflowEvidence({text: 'Record who returns each book.\nKeep the existing borrowing limit.'});
      const sourceBundleHash = canonicalHash(evidence);
      const stateBoard = createStateBoard({workingSpace: beforeSpace, evidence, sourceBundleHash});
      const clauses = stateBoard.clauseDirectory;
      const packets = [];
      const proposal = {text: 'The shift supervisor records the return.', rationale: 'This role is a possible default.',
        sourceQuote: 'Record who returns each book.'};
      const specialists = createV2Specialists({selection: {provider: 'test', model: 'model', reasoningEffort: 'low'},
        modelClient: {async chat(messages, tools) {
          assert.deepEqual(tools, []);
          const packet = JSON.parse(messages[1].content);
          packets.push(packet);
          const clauseStatuses = packet.evidence.clauses.map(({clauseId}) => ({clauseId, status: 'covered'}));
          return {content: JSON.stringify({obligations: [], gaps: [], knowledgeQuestions: [],
            decisions: packets.length === 1 ? [proposal] : [], clauseStatuses}), toolCalls: [], finishReason: 'stop'};
        }}});
      const dispatcher = createCoordinatorToolDispatcher({beforeSpace, evidence, stateBoard, specialists,
        validationPolicy: legacyValidationPolicy()});
      const focusQuestions = ['Who records the return?', 'Which borrowing limit applies?'];
      for (const [index, clause] of clauses.entries()) {
        const result = await dispatcher.dispatch('extract_obligations', {clauseIds: [clause.clauseId], focusQuestion: focusQuestions[index]});
        assert.equal(result.ok, true, JSON.stringify(result));
      }
      assert.equal(packets.length, 2);
      assert.deepEqual(packets.map(packet => packet.focusQuestion), focusQuestions);
      for (const [index, packet] of packets.entries()) {
        const {sourceId, start, end} = evidence.clauses[index];
        const source = evidence.sources.find(item => item.id === sourceId);
        assert.deepEqual(packet.evidence.clauses, [{...evidence.clauses[index], clauseId: clauses[index].clauseId,
          text: source.text.slice(start, end)}]);
        assert.deepEqual(packet.evidence.sources, evidence.sources);
        assert.ok(packet.compactSpecView?.actions.some(item => item.id === 'action.book.borrow'));
        assert.doesNotMatch(JSON.stringify(packet.compactSpecView), /"(?:guard|effects|nodes)"/);
      }
      assert.ok(stateBoard.resolvedDecisions.some(item => item.basis === 'model_assumption' && item.decision === proposal.text));
      assert.equal(packets[1].resolvedDecisions.length, 1, 'The first extraction proposal must stay out of the second resolved decisions array.');
      for (const packet of packets) {
        assert.deepEqual(packet.resolvedDecisions, [{id: decisionId, holeId: hole.id, decision: value, basis, sourceBundleHash, valid: true}]);
      }
      assert.equal(canonicalHash(beforeSpace), beforeHash);
      assert.equal(canonicalHash(evidence), sourceBundleHash);
    });
  }
});

test('successive extraction reserves only cumulatively accepted obligation IDs', async () => {
  const {dispatcher, ids} = ledgerFixture();
  const runSingle = dispatcher.specialists.runSingle;
  const received = [];
  dispatcher.specialists.runSingle = async (role, packet) => {
    received.push(packet.existingObligationIds);
    const result = await runSingle(role, packet);
    result.obligations[0].id = received.length === 3 && packet.existingObligationIds?.includes('O1') ? 'O2' : 'O1';
    if (received.length === 2) result.obligations[0].summary = 'Rewrite the accepted record';
    return result;
  };
  assert.equal((await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[0]]})).ok, true);
  const collision = await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[0]]});
  assert.equal(collision.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.deepEqual(dispatcher.artifacts.extraction.obligations.map(item => item.id), ['O1']);
  const revised = await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]], focusQuestion: 'Which role allows closure?'});
  assert.equal(revised.ok, true, JSON.stringify(revised));
  assert.deepEqual(revised.obligations.map(item => item.id), ['O1', 'O2']);
  assert.deepEqual(received, [[], ['O1'], ['O1']]);
});

test('clarification accepts one to four exact gap IDs before the native question gate', async () => {
  const {dispatcher} = ledgerFixture();
  const clarification = COORDINATOR_TOOLS.find(tool => tool.function.name === 'emit_clarification').function;
  assert.deepEqual([clarification.parameters.properties.gapIds.minItems, clarification.parameters.properties.gapIds.maxItems], [1, 4]);
  assert.match(clarification.description, /exact existing gap IDs.*2–3 options/);
  for (const gapIds of [[], Array.from({length: 5}, (_, index) => `gap.${index}`)]) {
    const result = await dispatcher.dispatch('emit_clarification', {gapIds});
    assert.equal(result.error?.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
  }
});

test('re-extraction may add choices to the same unresolved gap without rewriting its question or required flag', async () => {
  const {dispatcher, ids} = ledgerFixture();
  const runSingle = dispatcher.specialists.runSingle;
  const gap = {id: 'gap.supervisor', question: 'Which supervisor approves?', reason: 'The approval role is unknown.',
    kind: 'user-fact', required: true};
  let attempt = 0;
  dispatcher.specialists.runSingle = async (role, packet) => {
    const result = await runSingle(role, packet);
    attempt++;
    if (attempt === 1) result.gaps = [structuredClone(gap)];
    else {
      result.gaps[0].required = false;
      if (attempt === 2) result.gaps[0].question = 'Which inspector approves?';
    }
    return result;
  };
  assert.equal((await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]]})).ok, true);
  assert.equal((await dispatcher.dispatch('emit_clarification', {gapIds: [gap.id]})).ok, false);
  const rewritten = await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]], focusQuestion: 'Add choices to the approval gap.'});
  assert.equal(rewritten.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.deepEqual(dispatcher.artifacts.extraction.gaps, [gap]);
  const enriched = await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]], focusQuestion: gap.question});
  assert.equal(enriched.ok, true, JSON.stringify(enriched));
  assert.deepEqual(enriched.gaps.map(({options, ...record}) => record), [gap]);
  assert.equal(enriched.gaps[0].options.length, 2);
  const clarified = await dispatcher.dispatch('emit_clarification', {gapIds: [gap.id]});
  assert.equal(clarified.ok, true, JSON.stringify(clarified));
  assert.equal(clarified.terminal.questions[0].required, true);
});

test('Coordinator tool instructions expose planned clause defaults and exact failed assignments', () => {
  const description = name => COORDINATOR_TOOLS.find(tool => tool.function.name === name).function.description;
  const domain = COORDINATOR_TOOLS.find(tool => tool.function.name === 'model_behavior_units');
  const property = COORDINATOR_TOOLS.find(tool => tool.function.name === 'synthesize_properties');
  assert.equal(Object.hasOwn(domain.function.parameters.properties.units.items.properties, 'reasoningEffort'), false);
  assert.equal(Object.hasOwn(property.function.parameters.properties, 'reasoningEffort'), false);
  for (const name of ['model_behavior_units', 'synthesize_properties']) {
    assert.match(description(name), /omit clauseIds to use the assigned plan/i);
    assert.match(description(name), /provided list.*only.*plan/i);
  }
  assert.match(description('extract_obligations'), /WORKFLOW_PREVIOUS_FAILURE.*exact failed assignment/i);
});

test('re-extraction may replace native-invalid legacy choices while preserving the exact unresolved gap', async () => {
  const {dispatcher, ids} = ledgerFixture();
  const runSingle = dispatcher.specialists.runSingle;
  const initial = await runSingle('extractor', {evidence: dispatcher.artifacts.evidence});
  const gap = initial.gaps[0] ?? {id: 'gap.supervisor', question: 'Which supervisor approves?', reason: 'The approval role is unknown.', kind: 'user-fact', required: true};
  gap.options = [{id: 'one', label: 'Shift supervisor', text: 'The shift supervisor approves.'},
    {id: 'two', label: 'Same answer', text: ' THE SHIFT SUPERVISOR APPROVES. '}];
  dispatcher.artifacts.extraction = {obligations: [], gaps: [gap], knowledgeQuestions: [], decisions: [], clauseStatuses: []};
  assert.equal((await dispatcher.dispatch('emit_clarification', {gapIds: [gap.id]})).ok, false);
  const enriched = await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]], focusQuestion: gap.question});
  assert.equal(enriched.ok, true, JSON.stringify(enriched));
  const clarification = await dispatcher.dispatch('emit_clarification', {gapIds: [gap.id]});
  assert.equal(clarification.ok, true, JSON.stringify(clarification));
  assert.deepEqual(clarification.terminal.questions[0].options.map(item => item.id), ['shift', 'site']);
});

test('clarification rejects mixed required and optional gaps without losing the required question', async () => {
  const {dispatcher, ids} = ledgerFixture();
  assert.equal((await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]]})).ok, true);
  const [required] = dispatcher.artifacts.extraction.gaps;
  const optional = {id: 'gap.reminder', question: 'Should a supervisor receive a reminder?',
    reason: 'The notification preference is optional.', kind: 'user-fact', required: false,
    options: [{id: 'send', label: 'Send a reminder', text: 'Send a reminder.'},
      {id: 'omit', label: 'Omit the reminder', text: 'Omit the reminder.'}]};
  dispatcher.artifacts.extraction.gaps.push(optional);
  const mixed = await dispatcher.dispatch('emit_clarification', {gapIds: [required.id, optional.id]});
  assert.equal(mixed.error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED', JSON.stringify(mixed));
  assert.equal(dispatcher.artifacts.terminal, null);
  assert.deepEqual(dispatcher.artifacts.extraction.gaps, [required, optional]);
  const clarification = await dispatcher.dispatch('emit_clarification', {gapIds: [required.id]});
  assert.equal(clarification.ok, true, JSON.stringify(clarification));
  assert.deepEqual(clarification.terminal.questions.map(({id, required}) => ({id, required})),
    [{id: required.id, required: true}]);
});

test('nonempty evidence requires complete extraction before a candidate can be submitted', async () => {
  const {dispatcher, ids} = ledgerFixture();
  await dispatcher.dispatch('run_formal_verifier');
  await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  assert.equal((await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[0]]})).ok, true);
  await dispatcher.dispatch('run_formal_verifier');
  await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('unrelated extraction retains earlier required gaps and cumulative audit obligations', async () => {
  const {dispatcher, ids, auditIds} = ledgerFixture();
  assert.equal((await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]]})).ok, true);
  assert.equal((await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[0]]})).ok, true);
  await dispatcher.dispatch('run_formal_verifier');
  assert.equal((await dispatcher.dispatch('audit_semantic_grounding')).ok, true);
  assert.deepEqual(auditIds().sort(), ['obligation.closure', 'obligation.register']);
  assert.equal(dispatcher.artifacts.extractionSlices[0].gapIds[0], 'gap.supervisor');
  assert.equal(dispatcher.completeExtraction(), true);
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  const clarification = await dispatcher.dispatch('emit_clarification', {gapIds: ['gap.supervisor']});
  assert.equal(clarification.ok, true);
});

test('native verification receipt must have an authentic digest and originating policy', async () => {
  const beforeSpace = compileDraft(structuredClone(DRAFT_EXAMPLE)).space;
  const dispatcher = createCoordinatorToolDispatcher({beforeSpace, evidence:{sources:[], clauses:[], interactionContext:[]}, validationPolicy:legacyValidationPolicy(),
    specialists: {async runSingle(){return {ok:true,findings:[],suggestions:[]};}}, verifier(options) {
      const result = verifyFormalCandidate(options);
      result.receipt.validationPolicyHash = '0'.repeat(64);
      return result;
    }});
  assert.equal((await dispatcher.dispatch('run_formal_verifier')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});


test('property input uses one effective scalar signature for each installed or proposed action', async () => {
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const draft = assembleModelingFlatDraft({declarations: collectionDeclarations, units: [collectionUnit]}).draft;
  const beforeSpace = compileDraft(draft).space;
  const {dispatcher} = fixture();
  dispatcher.artifacts.space = beforeSpace;
  const plan = {id:'property.case', invariantIds: [], scenarioIds: ['scenario.test'], clauseIds: []};
  dispatcher.artifacts.declarations = {draft: {entities: draft.entities, roles: draft.roles}, units: [], propertyUnits: [plan]};
  const proposed = {...collectionUnit.actions[0], allowedRoles: []};
  dispatcher.artifacts.domainUnits = [{actions: [proposed], queries: []}];
  dispatcher.specialists.runSingle = async (role, packet) => {
    const validated = validateV2SpecialistPacket(role, packet);
    assert.equal(validated.actionSignatures.length, beforeSpace.base.model.actions.length);
    assert.deepEqual(validated.actionSignatures.find(item => item.id === proposed.id).allowedRoles, []);
    for (const signature of validated.actionSignatures) {
      assert.ok(signature.inputFields.every(field => ['integer', 'bool', 'text'].includes(field.type)));
    }
    return {unitId: plan.id, scenarios: [], invariants: [], nodes: [], actions: [], queries: []};
  };
  const result = await dispatcher.dispatch('synthesize_properties', {unitId: plan.id});
  assert.equal(result.ok, true, JSON.stringify(result));
});

test('replanning preserves protected scenario ownership without requiring scenario bodies in declarations', async () => {
  const {dispatcher} = fixture();
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const [scenario] = collectionUnit.scenarios;
  const [{id, actionIds, queryIds}] = collectionDeclarations.units;
  const declarations = {...collectionDeclarations, units: [{id, actionIds, queryIds, dependsOn: [], clauseIds: []}],
    propertyUnits: [{id: 'property.case', invariantIds: [], scenarioIds: [scenario.id], clauseIds: []}]};
  dispatcher.artifacts.scenarioBaseline = {scenarios: [scenario], trajectory: null};
  dispatcher.specialists.runSingle = async () => declarations;
  const result = await dispatcher.dispatch('design_domain_schema');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(dispatcher.artifacts.declarations.draft.scenarios, []);
  const before = structuredClone(dispatcher.artifacts);
  const requiredAction = scenario.steps[0].actionId;
  const broken = {...declarations, units: declarations.units.map(plan => ({...plan,
    actionIds: plan.actionIds.filter(actionId => actionId !== requiredAction)}))};
  dispatcher.specialists.runSingle = async () => broken;
  assert.equal((await dispatcher.dispatch('design_domain_schema')).error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.deepEqual(dispatcher.artifacts, before);
  dispatcher.specialists.runSingle = async (_role, packet, control) => {
    assert.deepEqual(packet.declarationProposal, broken);
    assert.ok(packet.repairDiagnostics.some(item => item.objectId === requiredAction));
    assert.equal(control.schemaRepair, true);
    return declarations;
  };
  assert.equal((await dispatcher.dispatch('design_domain_schema')).ok, true);
  assert.deepEqual(dispatcher.artifacts, before);
  const missingScenario = {...declarations, propertyUnits: []};
  dispatcher.specialists.runSingle = async () => missingScenario;
  const rejected = await dispatcher.dispatch('design_domain_schema');
  assert.equal(rejected.error?.code, 'MODELING_EXPECTATION_PRESERVATION_REQUIRED');
  assert.deepEqual(rejected.error.diagnostics.map(({objectId, path}) => [objectId, path]), [[scenario.id, '/scenarios/0/id']]);
  assert.deepEqual(dispatcher.artifacts, before);
  dispatcher.specialists.runSingle = async (_role, packet) => {
    assert.deepEqual(packet.declarationProposal, missingScenario);
    assert.equal(packet.protectedScenarios[0].scenarioId, scenario.id);
    assert.deepEqual(packet.repairDiagnostics, rejected.error.diagnostics);
    return declarations;
  };
  assert.equal((await dispatcher.dispatch('design_domain_schema')).ok, true);
});

test('repeating identical declarations retains accepted units and matching board status', async () => {
  const evidence = buildWorkflowEvidence({text: 'Register a case.'});
  const [clause] = buildClauseDirectory(evidence);
  const stateBoard = createStateBoard({evidence});
  let declarations = {draft: {entities: [], roles: []},
    units: [{id: 'unit.register', actionIds: ['action.register'], queryIds: [], dependsOn: [], clauseIds: [clause.clauseId]}],
    propertyUnits: [{id: 'unit.scenarios', invariantIds: [], scenarioIds: ['scenario.register'], clauseIds: [clause.clauseId]}]};
  const domain = {unitId: 'unit.register', actions: [{id: 'action.register'}], queries: []};
  const property = {unitId: 'unit.scenarios', scenarios: [{id: 'scenario.register', steps: []}], invariants: []};
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, validationPolicy: legacyValidationPolicy(),
    specialists: {async runSingle() {return structuredClone(declarations);}}});
  assert.equal((await dispatcher.dispatch('design_domain_schema')).ok, true);
  dispatcher.artifacts.domainUnits = [domain];
  dispatcher.artifacts.propertyUnits = [property];
  stateBoard.applyUnit(domain);
  stateBoard.applyProperties(property);
  assert.equal((await dispatcher.dispatch('design_domain_schema')).ok, true);
  assert.deepEqual(dispatcher.artifacts.domainUnits, [domain]);
  assert.deepEqual(dispatcher.artifacts.propertyUnits, [property]);
  assert.deepEqual(stateBoard.snapshot().modelingPlan.domainUnits.map(item => item.status), ['accepted']);
  assert.deepEqual(stateBoard.snapshot().modelingPlan.propertyUnits.map(item => item.status), ['accepted']);
  const obsoleteSpace = compileDraft(structuredClone(DRAFT_EXAMPLE)).space;
  const obsoleteActionId = obsoleteSpace.base.model.actions[0].id;
  dispatcher.artifacts.space = obsoleteSpace;
  stateBoard.applyVerification({ok: true}, {space: obsoleteSpace});
  declarations = {...declarations, units: [{...declarations.units[0], actionIds: ['action.save']}]};
  const replaced = await dispatcher.dispatch('design_domain_schema');
  assert.equal(replaced.ok, true);
  assert.deepEqual(dispatcher.artifacts.domainUnits, []);
  assert.deepEqual(dispatcher.artifacts.propertyUnits, []);
  assert.deepEqual(stateBoard.snapshot().modelingPlan.domainUnits.map(item => item.status), ['pending']);
  assert.deepEqual(stateBoard.snapshot().modelingPlan.propertyUnits.map(item => item.status), ['pending']);
  assert.deepEqual(replaced.compactSpecView.actions, stateBoard.snapshot().compactSpecView.actions);
  assert.ok(!replaced.compactSpecView.actions.some(item => item.id === obsoleteActionId));
  assert.equal((await dispatcher.dispatch('read_spec_details', {objectIds: [obsoleteActionId]})).error?.code, 'WORKFLOW_CONTEXT_INVALID');
});


test('an audit in flight cannot be accepted after a new extraction generation', async () => {
  const {dispatcher, ids} = ledgerFixture();
  await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[0]]});
  await dispatcher.dispatch('run_formal_verifier');
  const original = dispatcher.specialists.runSingle;
  let finishAudit, entered;
  const started = new Promise(resolve => {entered = resolve;});
  dispatcher.specialists.runSingle = async (role, packet) => {
    if (role !== 'semantic.auditor') return original(role, packet);
    return new Promise(resolve => {finishAudit = resolve; entered();});
  };
  const pending = dispatcher.dispatch('audit_semantic_grounding');
  await started;
  await dispatcher.dispatch('extract_obligations', {clauseIds: [ids[1]]});
  await dispatcher.dispatch('run_formal_verifier');
  finishAudit({ok:true, findings:[], suggestions:[]});
  assert.equal((await pending).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});

async function ownedAuditFixture({reviseFindings = findings => findings, transform, transitiveReadback = false,
  extraSource = '', makeObligations} = {}) {
  const {collectionDeclarations: legacy, collectionUnit} = modelingPromptExamples();
  const evidence = buildWorkflowEvidence({text: legacy.draft.sources[0].text + extraSource});
  const clauseIds = buildClauseDirectory(evidence).map(item => item.clauseId);
  const [legacyPlan] = legacy.units;
  const [registerId, updateId] = legacyPlan.actionIds;
  const declarations = {...legacy, units: [
    {id: 'unit.register', actionIds: [registerId], queryIds: transitiveReadback ? [] : legacyPlan.queryIds, dependsOn: [], clauseIds},
    {id: 'unit.update', actionIds: [updateId], queryIds: [], dependsOn: ['unit.register'], clauseIds},
    ...(transitiveReadback ? [{id: 'unit.readback', actionIds: [], queryIds: legacyPlan.queryIds,
      dependsOn: ['unit.update'], clauseIds}] : []),
  ], propertyUnits: [{id: 'property.case', invariantIds: legacyPlan.invariantIds, scenarioIds: legacyPlan.scenarioIds, clauseIds}]};
  const declarationsHash = canonicalHash(declarations);
  const actionNodes = object => flatExpressionNodes({kind: 'action', object, unit: collectionUnit});
  const register = {...collectionUnit, unitId: 'unit.register', declarationsHash, actions: [collectionUnit.actions[0]],
    nodes: actionNodes(collectionUnit.actions[0]),
    ...(transitiveReadback ? {queries: []} : {}), invariants: [], scenarios: []};
  const readback = {...collectionUnit, unitId: 'unit.readback', declarationsHash,
    actions: [], nodes: [], invariants: [], scenarios: []};
  const update = {...collectionUnit, unitId: 'unit.update', declarationsHash, actions: [collectionUnit.actions[1]],
    nodes: actionNodes(collectionUnit.actions[1]),
    queries: [], invariants: [], scenarios: []};
  const properties = {...collectionUnit, unitId: 'property.case', declarationsHash, actions: [], queries: [],
    nodes: collectionUnit.nodes.filter(node => ['rows', 'one', 'empty'].includes(node.id) || node.id.startsWith('identity.'))};
  const sourceQuote = evidence.sources[0].text;
  const ownership = {code: 'CHECK_ROLE', message: 'Align the action and the property with the source.',
    objectIds: [register.actions[0].inputFields[0].id, properties.scenarios[0].steps[0].id, updateId], sourceQuote};
  const query = {code: 'CHECK_READBACK', message: 'Align the query with the source.', objectIds: [collectionUnit.queries[0].id], sourceQuote};
  const shared = {code: 'CHECK_SHARED_TYPE', message: 'Review the shared field type.',
    objectIds: [legacy.draft.entities[0].fields[0].id], sourceQuote};
  const repeated = Array.from({length: 9}, (_, index) => ({...query, code: 'REVIEW_' + index}));
  let findings = reviseFindings([ownership, query, shared, ...repeated], {register, properties});
  const outputs = new Map([register, update, readback, properties].map(unit => [unit.unitId, unit]));
  const packets = [];
  const stateBoard = createStateBoard({evidence});
  const initialArtifacts = makeObligations ? {extraction: {obligations: makeObligations(clauseIds), gaps: [],
    knowledgeQuestions: [], decisions: [], clauseStatuses: []}} : null;
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, initialArtifacts, validationPolicy: legacyValidationPolicy(),
    specialists: {async runParallelBatch(tasks, control) {
      return Promise.all(tasks.map(({role, packet}) => this.runSingle(role, packet, control)));
    }, async runSingle(role, packet, control) {
      packets.push({role, packet, control});
      if (role === 'domain.schema') return transform?.(role, packet, declarations) ?? declarations;
      if (role === 'semantic.auditor') return {ok: findings.length === 0, findings, suggestions: []};
      if (role === 'extractor') return {obligations: [], gaps: [], knowledgeQuestions: [], decisions: [],
        clauseStatuses: clauseIds.map(clauseId => ({clauseId, status: 'irrelevant'}))};
      validateV2SpecialistPacket(role, packet);
      const output = outputs.get(packet.unitId);
      const revised = transform?.(role, packet, output);
      if (revised !== undefined) return revised;
      if (!packet.repairDiagnostics || role === 'property.unit') return output;
      return {...output, actions: [{...output.actions[0], name: 'Register a repair case'}]};
    }}});
  const dispatch = async (name, args) => {
    const result = await dispatcher.dispatch(name, args);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  };
  await dispatch('design_domain_schema');
  await dispatch('model_behavior_units', {units: [{unitId: register.unitId}]});
  await dispatch('model_behavior_units', {units: [{unitId: update.unitId}]});
  if (transitiveReadback) await dispatch('model_behavior_units', {units: [{unitId: readback.unitId}]});
  await dispatch('synthesize_properties', {unitId: properties.unitId});
  await dispatch('run_formal_verifier');
  return {dispatcher, dispatch, stateBoard, packets, findings, register, update, properties, declarations,
    clauseIds, ownership, query, updateId, approveAudit: () => {findings = [];}};
}

test('draft audit findings authorize exact owned unit repairs and expire when the candidate or ledger changes', async () => {
  const {dispatcher, dispatch, stateBoard, packets, findings, register, update, properties,
    clauseIds, ownership, query, updateId} = await ownedAuditFixture();
  const baselineHash = canonicalHash(dispatcher.artifacts.scenarioBaseline);
  async function audit() {
    const receipt = await dispatcher.dispatch('audit_semantic_grounding');
    assert.deepEqual(receipt.findings, findings);
    assert.deepEqual(dispatcher.artifacts.audit.findings, findings);
    assert.equal(stateBoard.snapshot().verificationState.semanticAudit, 'failed');
    assert.deepEqual(stateBoard.snapshot().auditRepairHints, receipt.auditRepairHints);
    return new Map(receipt.auditRepairHints.map(hint => [hint.unitId, hint]));
  }
  const initial = await audit();
  const named = (hints, id) => {
    const {unitId, repairDiagnostics, auditRepairId} = hints.get(id);
    return {unitId, repairDiagnostics, auditRepairId};
  };
  assert.deepEqual([...initial.keys()], [register.unitId, update.unitId, properties.unitId]);
  assert.equal(named(initial, register.unitId).repairDiagnostics.length, 8);
  assert.deepEqual(named(initial, register.unitId).repairDiagnostics.slice(0, 2).map(item => item.objectId),
    [ownership.objectIds[0], query.objectIds[0]]);
  assert.deepEqual(named(initial, update.unitId).repairDiagnostics.map(item => item.objectId), [updateId]);
  assert.deepEqual(named(initial, properties.unitId).repairDiagnostics.map(item => item.objectId), [ownership.objectIds[1]]);
  const tampered = named(initial, register.unitId);
  const tamperedDiagnostics = tampered.repairDiagnostics.map(item => ({...item, message: 'Tampered.'}));
  assert.equal((await dispatcher.dispatch('model_behavior_units', {units: [{...tampered,
    repairDiagnostics: tamperedDiagnostics}]})).error.code, 'WORKFLOW_CONTEXT_INVALID');
  const updateHash = canonicalHash(update);
  await dispatch('model_behavior_units', {units: [named(initial, register.unitId)]});
  assert.equal(stateBoard.snapshot().auditRepairHints, undefined);
  assert.equal(canonicalHash(dispatcher.artifacts.domainUnits.find(unit => unit.unitId === update.unitId)), updateHash);
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), baselineHash);
  assert.equal((await dispatcher.dispatch('synthesize_properties', named(initial, properties.unitId))).error.code, 'WORKFLOW_CONTEXT_INVALID');
  await dispatch('run_formal_verifier');
  const renewed = await audit();
  assert.deepEqual(named(renewed, properties.unitId).repairDiagnostics, named(initial, properties.unitId).repairDiagnostics);
  assert.notEqual(named(renewed, properties.unitId).auditRepairId, named(initial, properties.unitId).auditRepairId);
  assert.equal((await dispatcher.dispatch('synthesize_properties', named(initial, properties.unitId))).error.code, 'WORKFLOW_CONTEXT_INVALID');
  await dispatch('synthesize_properties', named(renewed, properties.unitId));
  assert.equal(stateBoard.snapshot().auditRepairHints, undefined);
  const propertyPacket = packets.at(-1).packet;
  assert.deepEqual(propertyPacket.repairDiagnostics, named(renewed, properties.unitId).repairDiagnostics);
  assert.ok(propertyPacket.actionSignatures.every(signature => !('guard' in signature) && !('effects' in signature)));
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), baselineHash);
  await dispatch('run_formal_verifier');
  const reExtract = await audit();
  await dispatch('extract_obligations', {clauseIds: clauseIds.slice(0, 1)});
  assert.equal(stateBoard.snapshot().auditRepairHints, undefined);
  assert.equal((await dispatcher.dispatch('model_behavior_units', {units: [named(reExtract, update.unitId)]})).error.code,
    'WORKFLOW_CONTEXT_INVALID');
});

test('ordinary Domain repeats preserve the accepted unit and its current verification and audit', async () => {
  const {dispatcher, dispatch, stateBoard, packets, clauseIds, register} = await ownedAuditFixture({
    extraSource: '\n\nA supervisor retains the completed record.',
    makeObligations: ids => ids.map((clauseId, index) => ({id: 'obligation.repeat.' + index, kind: 'behavior',
      actors: [], clauseIds: [clauseId], summary: 'Retain the record.', constraint: 'Retain completed records.', sourceQuote: 'record'})),
  });
  assert.ok(clauseIds.length > 1);
  const initialPacket = packets.find(({packet}) => packet.unitId === register.unitId).packet;
  assert.equal(initialPacket.evidence.clauses.length, clauseIds.length);
  assert.equal(initialPacket.obligations.length, clauseIds.length);
  assert.equal(initialPacket.unitProposal, undefined);
  const audit = await dispatcher.dispatch('audit_semantic_grounding');
  const ownerHint = audit.auditRepairHints.find(hint => hint.unitId === register.unitId);
  assert.deepEqual(audit.recoveryHint, {nextTool: 'repair_semantic_audit', unitId: register.unitId,
    code: ownerHint.repairDiagnostics[0].code});
  const {domainUnits, verification, scenarioBaseline} = dispatcher.artifacts;
  const rejectedAudit = dispatcher.artifacts.audit;
  const board = stateBoard.snapshot();
  const before = packets.length;
  const repeated = {unitId: register.unitId};
  for (const assignment of [repeated, {...repeated, clauseIds: [clauseIds[0]]},
    {...repeated, clauseIds: [clauseIds.at(-1)]}, {...repeated, obligationIds: ['obligation.repeat.0']},
    {...repeated, clauseIds: [clauseIds.at(-1)], obligationIds: ['obligation.repeat.0']},
    {...repeated, repairDiagnostics: ownerHint.repairDiagnostics}]) {
    const result = await dispatcher.dispatch('model_behavior_units', {units: [assignment]});
    assert.equal(result.error?.code, 'WORKFLOW_CONTEXT_INVALID');
    assert.equal(packets.length, before);
    assert.equal(dispatcher.artifacts.domainUnits, domainUnits);
    assert.equal(dispatcher.artifacts.verification, verification);
    assert.equal(dispatcher.artifacts.audit, rejectedAudit);
    assert.equal(dispatcher.artifacts.scenarioBaseline, scenarioBaseline);
    assert.deepEqual(stateBoard.snapshot(), board);
  }
  await dispatch('model_behavior_units', {units: [{...repeated, auditRepairId: ownerHint.auditRepairId,
    repairDiagnostics: ownerHint.repairDiagnostics}]});
  const repairPacket = packets.at(-1).packet;
  const previousUnit = domainUnits.find(unit => unit.unitId === register.unitId);
  assert.deepEqual(repairPacket.repairDiagnostics, ownerHint.repairDiagnostics);
  assert.deepEqual(repairPacket.unitProposal, previousUnit);
  assert.notEqual(repairPacket.unitProposal, previousUnit);
  assert.notEqual(canonicalHash(dispatcher.artifacts.domainUnits.find(unit => unit.unitId === register.unitId)), canonicalHash(register));
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), canonicalHash(scenarioBaseline));
});

test('a mixed ordinary Domain batch is rejected before dispatching either the accepted or pending unit', async () => {
  const {dispatcher} = fixture();
  dispatcher.artifacts.declarations = {draft: {entities: [], roles: []}, propertyUnits: [], units: [
    {id: 'unit.a', actionIds: ['action.a'], queryIds: [], dependsOn: [], clauseIds: []},
    {id: 'unit.b', actionIds: ['action.b'], queryIds: [], dependsOn: [], clauseIds: []},
    {id: 'unit.c', actionIds: ['action.c'], queryIds: [], dependsOn: [], clauseIds: []},
  ]};
  let calls = 0;
  const output = unitId => ({unitId, actions: [], queries: [], invariants: [], scenarios: []});
  dispatcher.specialists.runSingle = async (_role, packet) => {calls++; return output(packet.unitId);};
  dispatcher.specialists.runParallelBatch = async tasks => {calls++; return tasks.map(({packet}) => output(packet.unitId));};
  const assign = (...unitIds) => dispatcher.dispatch('model_behavior_units', {units: unitIds.map(unitId => ({unitId}))});
  assert.equal((await assign('unit.a')).ok, true);
  const accepted = dispatcher.artifacts.domainUnits;
  const blocked = await assign('unit.a', 'unit.b');
  assert.equal(blocked.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.equal(calls, 1);
  assert.equal(dispatcher.artifacts.domainUnits, accepted);
  const pending = [{unitId: 'unit.b', clauseIds: [], obligationIds: []}, {unitId: 'unit.c'}];
  assert.deepEqual((await dispatcher.dispatch('model_behavior_units', {units: pending})).acceptedUnitIds, ['unit.b', 'unit.c']);
});

test('an ordinary Domain result cannot overwrite a unit accepted while it was in flight', async () => {
  const {dispatcher} = fixture();
  dispatcher.artifacts.declarations = {draft: {entities: [], roles: []}, propertyUnits: [], units: [
    {id: 'unit.a', actionIds: ['action.a'], queryIds: [], dependsOn: [], clauseIds: []},
  ]};
  const result = name => ({unitId: 'unit.a', actions: [{id: 'action.a', name}], queries: [], invariants: [], scenarios: []});
  let release;
  let entered;
  const started = new Promise(resolve => {entered = resolve;});
  const pendingResult = new Promise(resolve => {release = resolve;});
  dispatcher.specialists.runSingle = async () => {
    entered();
    return pendingResult;
  };
  const assign = () => dispatcher.dispatch('model_behavior_units', {units: [{unitId: 'unit.a'}]});
  const pending = assign();
  await started;
  const winner = result('First accepted action');
  dispatcher.specialists.runSingle = async () => winner;
  try {
    assert.equal((await assign()).ok, true);
  } finally {
    release(result('Late action'));
  }
  assert.equal((await pending).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.deepEqual(dispatcher.artifacts.domainUnits, [winner]);
});

test('ordinary Schema preserves a unit-only rejected audit and its exact repair route', async () => {
  let rejected;
  const {dispatcher, dispatch, packets, register, findings, stateBoard} = await ownedAuditFixture({
    reviseFindings: ([, query]) => [{...query, repairScope: 'unit'}],
    transform(role, packet, output) {
      if (role !== 'domain.schema' || !rejected) return;
      const [registerPlan, ...otherPlans] = output.units;
      const id = 'unit.unrelated-replan';
      return {...output, units: [{...registerPlan, id}, ...otherPlans.map(plan => ({...plan, dependsOn: [id]}))]};
    },
  });
  rejected = await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.findings, findings);
  const before = structuredClone(dispatcher.artifacts), calls = packets.length;
  const board = stateBoard.snapshot();
  for (const args of [{}, {repairDiagnostics: [{code: 'ASK_SCHEMA', message: 'Replace the unit plan.'}]}]) {
    const result = await dispatcher.dispatch('design_domain_schema', args);
    assert.equal(result.error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
    assert.deepEqual(dispatcher.artifacts, before);
    assert.deepEqual(stateBoard.snapshot().auditRepairHints, board.auditRepairHints);
    assert.equal(packets.length, calls);
  }
  assert.deepEqual((await dispatch('repair_semantic_audit')).acceptedUnitIds, [register.unitId]);
  assert.deepEqual(packets.slice(calls).map(({role}) => role), ['domain.unit']);
});

test('a single semantic repair stages owner updates in dependency order and requires two fresh passing receipts', async () => {
  const {dispatcher, dispatch, packets, register, update, properties, stateBoard, approveAudit, clauseIds} = await ownedAuditFixture({
    reviseFindings: ([ownership, query]) => [ownership, query],
    transform(role, packet, output) {
      if (!packet.repairDiagnostics?.length || role !== 'domain.unit') return;
      const [action] = output.actions;
      return {...output, actions: [{...action, inputFields: action.inputFields.map(field => ({...field, name: 'Source case key'}))}]};
    },
  });
  await dispatch('extract_obligations', {clauseIds});
  await dispatch('run_formal_verifier');
  const baseline = canonicalHash(dispatcher.artifacts.scenarioBaseline);
  assert.equal((await dispatcher.dispatch('repair_semantic_audit')).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  const rejected = await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal(rejected.ok, false);
  const priorVerification = dispatcher.artifacts.verification;
  const before = packets.length;
  assert.equal((await dispatcher.dispatch('repair_semantic_audit', {unitId: register.unitId})).error?.code,
    'WORKFLOW_TOOL_ARGUMENTS_INVALID');
  assert.equal(packets.length, before);
  const repaired = await dispatch('repair_semantic_audit');
  assert.deepEqual(repaired.acceptedUnitIds, [register.unitId, update.unitId, properties.unitId]);
  const assigned = packets.slice(before).map(({packet}) => packet);
  assert.deepEqual(assigned.map(packet => [packet.unitId, packet.repairDiagnostics]),
    rejected.auditRepairHints.map(hint => [hint.unitId, hint.repairDiagnostics]));
  assert.equal(assigned[1].acceptedDependencies[0].actions[0].inputFields[0].name, 'Source case key');
  assert.equal(assigned[2].actionSignatures.find(action => action.id === register.actions[0].id).inputFields[0].name, 'Source case key');
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), baseline);
  assert.equal(stateBoard.snapshot().auditRepairHints, undefined);
  assert.equal(dispatcher.artifacts.verification, null);
  assert.equal(dispatcher.artifacts.audit, null);
  assert.equal((await dispatcher.dispatch('repair_semantic_audit')).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  await dispatch('run_formal_verifier');
  assert.notEqual(dispatcher.artifacts.verification.receiptHash, priorVerification.receiptHash);
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  approveAudit();
  await dispatch('audit_semantic_grounding');
  assert.equal((await dispatch('submit_verified_candidate')).terminal.kind, 'candidate');
});

test('a failed or superseded semantic repair cannot partially install proposed units', async () => {
  let blocked = true;
  let release, entered;
  const inFlight = new Promise(resolve => {entered = resolve;});
  const {dispatcher, dispatch, update, clauseIds} = await ownedAuditFixture({
    reviseFindings: ([ownership, query]) => [ownership, query],
    transform(role, packet, output) {
      if (role === 'domain.unit' && packet.repairDiagnostics && packet.unitId === 'unit.update') {
        if (blocked) throw Object.assign(new Error('The assigned repair failed.'), {code: 'WORKFLOW_PROVIDER_ERROR'});
        entered();
        return new Promise(resolve => {release = () => resolve(output);});
      }
    },
  });
  await dispatcher.dispatch('audit_semantic_grounding');
  const units = canonicalHash(dispatcher.artifacts.domainUnits);
  const rejected = dispatcher.artifacts.audit;
  assert.equal((await dispatcher.dispatch('repair_semantic_audit')).error?.code, 'WORKFLOW_PROVIDER_ERROR');
  assert.equal(canonicalHash(dispatcher.artifacts.domainUnits), units);
  assert.equal(dispatcher.artifacts.audit, rejected);
  assert.equal(dispatcher.artifacts.domainUnits.find(unit => unit.unitId === update.unitId), update);
  blocked = false;
  const pending = dispatcher.dispatch('repair_semantic_audit');
  await inFlight;
  await dispatch('extract_obligations', {clauseIds});
  release();
  assert.equal((await pending).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  assert.equal(canonicalHash(dispatcher.artifacts.domainUnits), units);
  assert.equal(dispatcher.artifacts.audit, null);
});

test('ordinary domain batches cannot send an accepted producer with its transitive consumer', async () => {
  const {dispatcher, packets} = await ownedAuditFixture({transitiveReadback: true});
  const before = packets.length;
  const result = await dispatcher.dispatch('model_behavior_units', {units: [
    {unitId: 'unit.register'}, {unitId: 'unit.readback'},
  ]});
  assert.equal(result.error?.code, 'WORKFLOW_DAG_ORDER_INVALID');
  assert.equal(packets.length, before);
});

test('semantic repair passes staged producer changes through a transitive dependency without reauthoring its intermediary', async () => {
  const {dispatcher, dispatch, packets, update} = await ownedAuditFixture({transitiveReadback: true,
    reviseFindings: ([ownership, query]) => [{...ownership, objectIds: ownership.objectIds.slice(0, 1)}, query],
    transform(role, packet, output) {
      if (!packet.repairDiagnostics?.length || role !== 'domain.unit') return;
      if (packet.unitId === 'unit.readback') return output;
      const [action] = output.actions;
      return {...output, actions: [{...action, allowedRoles: []}]};
    },
  });
  assert.equal((await dispatcher.dispatch('audit_semantic_grounding')).ok, false);
  const before = packets.length;
  const repaired = await dispatch('repair_semantic_audit');
  assert.deepEqual(repaired.acceptedUnitIds, ['unit.register', 'unit.readback']);
  const sent = packets.slice(before);
  assert.deepEqual(sent.map(({packet}) => packet.unitId), repaired.acceptedUnitIds);
  const consumer = sent[1].packet;
  assert.deepEqual(consumer.acceptedDependencies.map(({unitId}) => unitId), [update.unitId]);
  const producer = consumer.compactSpecView.actions.find(({id}) => id === 'action.case.register');
  assert.deepEqual(producer.allowedRoles, []);
  assert.equal(dispatcher.artifacts.domainUnits.find(({unitId}) => unitId === update.unitId), update);
});

test('semantic repair checks the full budget before creating a durable specialist operation', async t => {
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createWorkflowStore} = await import('../server/requirements/space/agents/workflow/store.mjs');
  const project = mkdtempSync(join(tmpdir(), 'aisep-v2-semantic-reserve-'));
  t.after(() => rmSync(project, {recursive: true, force: true}));
  const store = createWorkflowStore(project);
  const fixture = await ownedAuditFixture({reviseFindings: ([ownership, query]) => [ownership, query]});
  const initialArtifacts = fixture.dispatcher.artifacts;
  const outputs = new Map([...initialArtifacts.domainUnits, ...initialArtifacts.propertyUnits].map(unit => [unit.unitId, unit]));
  const sent = [];
  async function begin(requestId, maxCalls) {
    const specialists = createV2Specialists({store, requestId, selection: {provider: 'test', model: 'model', reasoningEffort: 'low'},
      limits: {maxCalls}, modelClient: {async chat(messages) {
        const packet = JSON.parse(messages[1].content);
        sent.push(packet.unitId ?? 'audit');
        const prior = outputs.get(packet.unitId);
        const output = prior ? {...prior, actions: prior.actions.map(action => ({...action, name: 'Repair action'}))}
          : {ok: false, findings: fixture.findings, suggestions: []};
        return {content: JSON.stringify(output), toolCalls: [], finishReason: 'stop'};
      }}});
    const dispatcher = createCoordinatorToolDispatcher({evidence: initialArtifacts.evidence, initialArtifacts, specialists,
      validationPolicy: legacyValidationPolicy()});
    assert.equal((await dispatcher.dispatch('audit_semantic_grounding')).ok, false);
    return dispatcher;
  }
  const underBudget = await begin('under-budget', 4);
  const rejected = underBudget.artifacts.audit;
  await assert.rejects(underBudget.dispatch('repair_semantic_audit'), {code: 'WORKFLOW_CALL_BUDGET_EXCEEDED'});
  assert.deepEqual(sent, ['audit']);
  assert.equal(underBudget.artifacts.audit, rejected);
  assert.deepEqual(underBudget.artifacts.domainUnits, initialArtifacts.domainUnits);

  const sufficient = await begin('sufficient-budget', 5);
  const repaired = await sufficient.dispatch('repair_semantic_audit');
  assert.equal(repaired.ok, true, JSON.stringify(repaired));
  assert.deepEqual(sent, ['audit', 'unit.register', 'unit.update', 'property.case']);
  assert.equal(sufficient.specialists.snapshot().remainingCalls, 2);

  const replay = await begin('completed-assignments', 4);
  assert.deepEqual(await replay.dispatch('repair_semantic_audit'), repaired);
  assert.deepEqual(sent, ['audit', 'unit.register', 'unit.update', 'property.case']);
  assert.equal(replay.specialists.snapshot().calls, 0);
});

function addSeparateReadbackOwner(declarations) {
  const [register, ...rest] = declarations.units;
  return {...declarations, units: [{...register, queryIds: []}, ...rest,
    {id: 'unit.audit-readback', actionIds: [], queryIds: register.queryIds, dependsOn: [register.id], clauseIds: register.clauseIds}]};
}

test('an explicit declaration gap sends the full audit and exact accepted proposal to Schema', async () => {
  const {dispatcher, dispatch, packets, findings, declarations, stateBoard} = await ownedAuditFixture({
    reviseFindings: ([ownership, query]) => [ownership, {...query, repairScope: 'schema'}],
    transform(role, packet, output) {
      if (role === 'domain.schema' && packet.repairDiagnostics?.length) {
        const replacement = addSeparateReadbackOwner(output);
        return {...replacement, draft: {...replacement.draft, notes: ['The case readback uses the stored key.']}};
      }
    },
  });
  await dispatcher.dispatch('audit_semantic_grounding');
  const before = packets.length;
  const baseline = canonicalHash(dispatcher.artifacts.scenarioBaseline);
  const result = await dispatch('repair_semantic_audit');
  assert.equal(result.declarationsHash, canonicalHash(dispatcher.artifacts.declarations));
  assert.notEqual(result.declarationsHash, canonicalHash(declarations));
  assert.deepEqual(dispatcher.artifacts.declarations.draft.notes, ['The case readback uses the stored key.']);
  assert.deepEqual(packets.slice(before).map(({role}) => role), ['domain.schema']);
  assert.deepEqual(packets[before].packet.declarationProposal, declarations);
  assert.deepEqual(packets[before].packet.repairDiagnostics.map(({code, message, check}) => [code, message, check]),
    findings.map(({code, message}) => [code, message, 'semantic-audit']));
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), baseline);
  assert.equal(stateBoard.snapshot().auditRepairHints, undefined);
  assert.deepEqual(dispatcher.artifacts.domainUnits, []);
  assert.deepEqual(dispatcher.artifacts.propertyUnits, []);
  assert.equal((await dispatcher.dispatch('audit_semantic_grounding')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('Schema receives immutable scenario shapes before the first audit repair and after a native rejection', async () => {
  let incompatible;
  const {dispatcher, dispatch, packets, declarations} = await ownedAuditFixture({
    reviseFindings: ([ownership]) => [{...ownership, repairScope: 'schema'}],
    transform(role, packet, output) {
      if (role !== 'domain.schema' || !packet.declarationProposal) return;
      if (!incompatible) {
        incompatible = structuredClone(output);
        incompatible.draft.entities[0].fields[0].element.fields.push({id: 'evidenceKind', type: 'text'});
        return incompatible;
      }
      const fixed = structuredClone(output);
      fixed.draft.entities[0].fields.push({id: 'field.case.evidenceKind', type: 'text', default: ''});
      return fixed;
    },
  });
  assert.equal(packets[0].packet.protectedScenarios, undefined);
  await dispatcher.dispatch('audit_semantic_grounding');
  const immutable = structuredClone(dispatcher.artifacts);
  const first = await dispatcher.dispatch('repair_semantic_audit');
  assert.equal(first.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.ok(first.error.diagnostics.every(({code}) => code === 'DRAFT_RECORD_FIELDS_MISMATCH'));
  assert.deepEqual(dispatcher.artifacts, immutable);

  const packet = packets.at(-1).packet;
  assert.deepEqual(packet.declarationProposal, declarations);
  const context = packet.protectedScenarios;
  assert.deepEqual(context?.map(({scenarioId}) => scenarioId), ['scenario.case.saved', 'scenario.case.duplicate']);
  assert.deepEqual(context[0], {scenarioId: 'scenario.case.saved', path: '/scenarios/0', steps: [
    {actionId: 'action.case.register', inputTypes: {'register.caseNumber': 'text', 'register.note': 'text'}},
    {actionId: 'action.case.register', inputTypes: {'register.caseNumber': 'text', 'register.note': 'text'}},
    {actionId: 'action.case.close', inputTypes: {'close.caseNumber': 'text'}},
  ], stateFields: {'field.case.rows': {type: 'list', columns: {caseNumber: 'text', note: 'text', done: 'bool'}}}});
  assert.equal(JSON.stringify(context).includes('C-17'), false);
  const [instructions, prompt] = buildV2SpecialistPrompt('domain.schema', packet);
  assert.match(instructions.content, /List columns, when supplied, are exact/u);
  assert.deepEqual(JSON.parse(prompt.content).protectedScenarios, context);
  assert.throws(() => validateV2SpecialistPacket('domain.schema', {...packet, protectedScenarios: [
    {...context[0], initial: {'field.case.rows': [{caseNumber: 'C-17'}]}}, ...context.slice(1),
  ]}), {code: 'WORKFLOW_V2_PACKET_INVALID'});

  await dispatch('repair_semantic_audit');
  const retry = packets.at(-1).packet;
  assert.deepEqual(retry.protectedScenarios, context);
  assert.deepEqual(retry.declarationProposal, incompatible);
  assert.ok(retry.repairDiagnostics.some(({code}) => code === 'DRAFT_RECORD_FIELDS_MISMATCH'));
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline, immutable.scenarioBaseline);
});

test('a rebuilt Domain unit cannot lock in a signature that invalidates protected inputs', async () => {
  let replacement;
  const {dispatcher, dispatch, stateBoard, register, update, properties} = await ownedAuditFixture({
    reviseFindings: ([ownership]) => [{...ownership, repairScope: 'schema'}],
    transform(role, packet, output) {
      if (role === 'domain.schema' && packet.declarationProposal) {
        replacement = structuredClone(output);
        replacement.draft.entities[0].fields.push({id: 'field.separate', type: 'text', default: ''});
        return replacement;
      }
      if (!replacement || !output?.unitId) return;
      const rebuilt = {...structuredClone(output), declarationsHash: canonicalHash(replacement)};
      if (packet.unitId === 'unit.register' && !packet.repairDiagnostics?.some(item => item.code === 'WORKFLOW_V2_RESULT_INVALID')) {
        rebuilt.actions[0].inputFields.push({id: 'input.case.digest', name: 'Photo digest', type: 'text'});
      }
      return rebuilt;
    },
  });
  const baseline = structuredClone(dispatcher.artifacts.scenarioBaseline);
  const [scenario] = baseline.scenarios;
  const [step] = scenario.steps;
  const actionId = register.actions[0].id;
  assert.equal(step.actionId, actionId);
  await dispatcher.dispatch('audit_semantic_grounding');
  await dispatch('repair_semantic_audit');
  const rejected = await dispatcher.dispatch('model_behavior_units', {units: [{unitId: register.unitId}]});
  assert.equal(rejected.error?.code, 'WORKFLOW_V2_RESULT_INVALID', JSON.stringify(rejected));
  assert.equal(rejected.repairHint?.unitId, register.unitId);
  assert.deepEqual(rejected.error.diagnostics.map(({objectId, path}) => [objectId, path]),
    [[actionId, '/scenarios/0/steps/0/input/input.case.digest']]);
  assert.deepEqual(dispatcher.artifacts.domainUnits, []);
  assert.deepEqual(dispatcher.artifacts.propertyUnits, []);
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline, baseline);
  assert.equal(stateBoard.snapshot().modelingPlan.domainUnits.find(({unitId}) => unitId === register.unitId).status, 'pending');

  const {repairDiagnostics} = rejected.repairHint;
  const wrongOwner = await dispatcher.dispatch('model_behavior_units', {units: [{unitId: update.unitId, repairDiagnostics}]});
  assert.equal(wrongOwner.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  await dispatch('model_behavior_units', {units: [{unitId: register.unitId, repairDiagnostics}]});
  await dispatch('model_behavior_units', {units: [{unitId: update.unitId}]});
  await dispatch('synthesize_properties', {unitId: properties.unitId});
  const verified = await dispatch('run_formal_verifier');
  assert.equal(verified.ok, true);
  assert.deepEqual(dispatcher.artifacts.draft.scenarios, baseline.scenarios);
  assert.deepEqual(dispatcher.artifacts.scenarioBaseline, baseline);
});

test('an unchanged audit Schema receives one different packet bound to the complete audit', async () => {
  let attempts = 0;
  const reviseFindings = ([ownership, query]) => [ownership, {...query, repairScope: 'schema'}];
  const {dispatcher, dispatch, packets, findings, declarations} = await ownedAuditFixture({reviseFindings,
    transform(role, packet, output) {
      if (role !== 'domain.schema' || !packet.declarationProposal || ++attempts === 1) return;
      return addSeparateReadbackOwner(output);
    },
  });
  await dispatcher.dispatch('audit_semantic_grounding');
  const before = packets.length;
  const baseline = canonicalHash(dispatcher.artifacts.scenarioBaseline);
  const result = await dispatch('repair_semantic_audit');
  assert.equal(attempts, 2);
  assert.notEqual(result.declarationsHash, canonicalHash(declarations));
  const [firstAssignment, retryAssignment] = packets.slice(before);
  assert.equal(firstAssignment.control.schemaRepair, true);
  assert.equal(retryAssignment.control.schemaRepair, true);
  const {packet: first} = firstAssignment, {packet: retry} = retryAssignment;
  const {repairDiagnostics, ...rest} = retry;
  assert.deepEqual(rest, Object.fromEntries(Object.entries(first).filter(([key]) => key !== 'repairDiagnostics')));
  assert.deepEqual(repairDiagnostics.slice(1), first.repairDiagnostics);
  assert.equal(repairDiagnostics[0].code, 'WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE');
  assert.deepEqual(first.repairDiagnostics.map(({code, message}) => [code, message]), findings.map(({code, message}) => [code, message]));
  assert.deepEqual(first.declarationProposal, declarations);
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), baseline);
  assert.equal(dispatcher.artifacts.verification, null);
  assert.equal(dispatcher.artifacts.audit, null);
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('revised Schema carries prior audit guidance only to exact owners or a unique source clause owner', async t => {
  for (const supersededBy of [null, 'extraction', 'declarations']) {
    await t.test(supersededBy ?? 'current replacement', async () => {
      let acceptedReplacement;
      const {dispatcher, dispatch, packets, register, update, properties, clauseIds} = await ownedAuditFixture({
        extraSource: '\nPreserve the complete case note.',
        makeObligations: ([firstClause, secondClause]) => [
          {id: 'obligation.ambiguous', kind: 'behavior', actors: [], clauseIds: [firstClause],
            summary: 'Retain each case note', constraint: 'Retain each case note.', sourceQuote: 'retain each case note'},
          {id: 'obligation.unique', kind: 'behavior', actors: [], clauseIds: [secondClause],
            summary: 'Preserve the complete case note', constraint: 'Preserve the complete case note.', sourceQuote: 'Preserve the complete case note.'},
        ],
        reviseFindings: ([ownership, query, shared], {register, properties}) => [
          {...ownership, objectIds: [...ownership.objectIds, properties.scenarios[0].id]},
          {...query, objectIds: [...query.objectIds, register.actions[0].id], repairScope: 'schema', obligationId: 'obligation.unique'},
          {...shared, obligationId: 'obligation.unique'},
          {...shared, code: 'CHECK_AMBIGUOUS_OWNER', obligationId: 'obligation.ambiguous'},
        ],
        transform(role, packet, output) {
          if (role === 'domain.schema' && packet.declarationProposal) {
            const [registerPlan, updatePlan] = output.units;
            const [firstClause, secondClause] = registerPlan.clauseIds;
            acceptedReplacement = {...output, units: [{...registerPlan, clauseIds: [firstClause]}, {...updatePlan, clauseIds: [secondClause]}],
              propertyUnits: output.propertyUnits.map(plan => ({...plan, clauseIds: [firstClause]}))};
            return acceptedReplacement;
          }
          if (role === 'domain.schema' && acceptedReplacement) return output;
          if (acceptedReplacement && output?.unitId) return {...output, declarationsHash: canonicalHash(dispatcher.artifacts.declarations)};
        },
      });
      const audit = await dispatcher.dispatch('audit_semantic_grounding');
      assert.equal(audit.ok, false);
      await dispatch('repair_semantic_audit');
      assert.equal(dispatcher.artifacts.audit, null);
      if (supersededBy === 'extraction') await dispatch('extract_obligations', {clauseIds});
      if (supersededBy === 'declarations') await dispatch('design_domain_schema');
      const before = packets.length;
      await dispatch('model_behavior_units', {units: [{unitId: register.unitId}]});
      await dispatch('model_behavior_units', {units: [{unitId: update.unitId}]});
      await dispatch('synthesize_properties', {unitId: properties.unitId});
      const authored = packets.slice(before).map(({packet}) => packet.repairDiagnostics);
      if (supersededBy) {
        assert.deepEqual(authored, [undefined, undefined, undefined]);
        return;
      }
      assert.deepEqual(authored.map(diagnostics => diagnostics?.map(({code, objectId}) => [code, objectId])), [
        [['CHECK_ROLE', register.actions[0].inputFields[0].id], ['CHECK_READBACK', register.queries[0].id]],
        [['CHECK_ROLE', update.actions[0].id], ['CHECK_SHARED_TYPE', undefined]],
        [['CHECK_ROLE', properties.scenarios[0].steps[0].id]],
      ]);
      for (const {check, message} of authored.flat()) {
        assert.equal(check, 'previous-semantic-audit');
        assert.match(message, /previous candidate audit finding/i);
      }
      assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
    });
  }
});

test('Schema rebuild follows an old action input and scenario step to their surviving parent owners', async () => {
  let replacement;
  const newRegisterId = 'unit.rebuilt-register', newPropertyId = 'property.rebuilt-case';
  const {dispatcher, dispatch, packets, register, update, properties, findings} = await ownedAuditFixture({
    reviseFindings: ([input], {register, properties}) => [
      {...input, repairScope: 'schema', objectIds: [register.actions[0].inputFields[0].id]},
      {...input, code: 'CHECK_STEP', message: 'Correct the saved-case scenario step.', objectIds: [properties.scenarios[0].steps[0].id]},
    ],
    transform(role, packet, output) {
      if (role === 'domain.schema' && packet.declarationProposal) {
        const [registerPlan, updatePlan] = output.units;
        replacement = {...output, units: [{...registerPlan, id: newRegisterId}, {...updatePlan, dependsOn: [newRegisterId]}],
          propertyUnits: output.propertyUnits.map(plan => ({...plan, id: newPropertyId}))};
        return replacement;
      }
      if (!replacement) return;
      const unit = packet.unitId === newRegisterId ? register : packet.unitId === newPropertyId ? properties : output;
      if (unit?.unitId) return {...unit, unitId: packet.unitId, declarationsHash: canonicalHash(replacement)};
    },
  });
  assert.equal((await dispatcher.dispatch('audit_semantic_grounding')).ok, false);
  await dispatch('repair_semantic_audit');
  assert.equal(dispatcher.artifacts.audit, null);
  const before = packets.length;
  await dispatch('model_behavior_units', {units: [{unitId: newRegisterId}]});
  await dispatch('model_behavior_units', {units: [{unitId: update.unitId}]});
  await dispatch('synthesize_properties', {unitId: newPropertyId});
  const [registerPacket, updatePacket, propertyPacket] = packets.slice(before).map(({packet}) => packet);
  for (const [packet, finding] of [[registerPacket, findings[0]], [propertyPacket, findings[1]]]) {
    const [diagnostic] = packet.repairDiagnostics ?? [];
    assert.equal(diagnostic?.code, finding.code);
    assert.equal(diagnostic.objectId, finding.objectIds[0]);
    assert.equal(diagnostic.check, 'previous-semantic-audit');
    assert.equal(packet.repairDiagnostics.length, 1);
  }
  assert.equal(updatePacket.repairDiagnostics, undefined);
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('audit Schema requires a declaration change beyond notes before replacing the candidate', async t => {
  for (const structuralCorrection of [true, false]) {
    await t.test(structuralCorrection ? 'second attempt changes the readback plan' : 'both attempts change only notes', async () => {
      let attempts = 0, before;
      const {dispatcher, packets, declarations} = await ownedAuditFixture({
        reviseFindings: ([, query]) => [{...query, repairScope: 'schema'}],
        transform(role, packet, output) {
          if (role !== 'domain.schema' || !packet.declarationProposal) return;
          attempts++;
          if (attempts === 2) {
            assert.deepEqual(dispatcher.artifacts, before);
            assert.deepEqual(packet.declarationProposal, declarations);
            assert.equal(packet.repairDiagnostics[0].code, 'WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE');
          }
          const next = attempts === 2 && structuralCorrection ? addSeparateReadbackOwner(output) : output;
          return {...next, draft: {...next.draft, notes: [attempts === 1 ? 'Rephrase the case readback.' : 'Use the stored case key.']}};
        },
      });
      assert.equal((await dispatcher.dispatch('audit_semantic_grounding')).ok, false);
      before = structuredClone(dispatcher.artifacts);
      const callCount = packets.length;
      const result = await dispatcher.dispatch('repair_semantic_audit');
      assert.equal(attempts, 2);
      assert.equal(packets.length, callCount + 2);
      if (structuralCorrection) {
        assert.equal(result.ok, true, JSON.stringify(result));
        assert.equal(result.declarationsHash, canonicalHash(dispatcher.artifacts.declarations));
        assert.deepEqual(dispatcher.artifacts.declarations.draft.notes, ['Use the stored case key.']);
        assert.equal(dispatcher.artifacts.audit, null);
        return;
      }
      assert.equal(result.error?.code, 'WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE');
      assert.deepEqual(dispatcher.artifacts, before);
      assert.equal((await dispatcher.dispatch('design_domain_schema')).error?.code, 'WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE');
      assert.equal(packets.length, callCount + 2);
    });
  }
});

test('ordinary Schema cannot bypass a current audit or replay an exhausted unchanged Schema recovery', async () => {
  const {dispatcher, packets, declarations, findings} = await ownedAuditFixture({
    reviseFindings: ([ownership, query]) => [ownership, {...query, repairScope: 'schema'}],
  });
  await dispatcher.dispatch('audit_semantic_grounding');
  const before = packets.length;
  const rejected = dispatcher.artifacts.audit;
  assert.equal((await dispatcher.dispatch('design_domain_schema', {repairDiagnostics: [{code: 'FAKE', message: 'Alter the audit.'}]})).error?.code,
    'WORKFLOW_TOOL_ARGUMENTS_INVALID');
  for (const name of ['design_domain_schema', 'repair_semantic_audit', 'design_domain_schema']) {
    assert.equal((await dispatcher.dispatch(name)).error?.code, 'WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE');
    assert.equal(dispatcher.artifacts.audit, rejected);
    assert.deepEqual(dispatcher.artifacts.declarations, declarations);
  }
  await dispatcher.dispatch('audit_semantic_grounding');
  assert.equal((await dispatcher.dispatch('repair_semantic_audit')).error?.code, 'WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE');
  const sent = packets.slice(before).filter(({role}) => role === 'domain.schema');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].packet.declarationProposal, declarations);
  assert.deepEqual(sent[0].packet.repairDiagnostics.map(({code}) => code), findings.map(({code}) => code));
});

test('the correction cannot spend reserved calls or commit after the audit binding changes', async t => {
  const fixture = await ownedAuditFixture({reviseFindings: ([ownership, query]) => [ownership, {...query, repairScope: 'schema'}]});
  const initialArtifacts = fixture.dispatcher.artifacts;
  const schemaHash = canonicalHash(fixture.declarations);
  for (const supersede of [false, true]) {
    await t.test(supersede ? 'superseded correction' : 'reserved calls', {timeout: 3000}, async () => {
      let attempts = 0;
      let enterCorrection, releaseCorrection;
      const entered = new Promise(resolve => {enterCorrection = resolve;});
      const release = new Promise(resolve => {releaseCorrection = resolve;});
      const specialists = createV2Specialists({selection: {provider: 'test', model: 'model', reasoningEffort: 'low'},
        limits: {maxCalls: supersede ? 6 : 4}, modelClient: {async chat(messages) {
          const packet = JSON.parse(messages[1].content);
          let output;
          if (packet.verification) output = {ok: false, findings: fixture.findings, suggestions: []};
          else if (!packet.declarationProposal) output = {obligations: [], gaps: [], knowledgeQuestions: [], decisions: [],
            clauseStatuses: fixture.clauseIds.map(clauseId => ({clauseId, status: 'irrelevant'}))};
          else if (++attempts === 1) output = fixture.declarations;
          else {
            enterCorrection();
            await release;
            output = addSeparateReadbackOwner(fixture.declarations);
          }
          return {content: JSON.stringify(output), toolCalls: [], finishReason: 'stop'};
        }}});
      const dispatcher = createCoordinatorToolDispatcher({evidence: initialArtifacts.evidence, initialArtifacts, specialists,
        validationPolicy: legacyValidationPolicy()});
      assert.equal((await dispatcher.dispatch('audit_semantic_grounding')).ok, false);
      const pending = dispatcher.dispatch('repair_semantic_audit');
      if (supersede) {
        try {
          await entered;
          assert.equal((await dispatcher.dispatch('extract_obligations', {clauseIds: fixture.clauseIds})).ok, true);
        } finally {
          releaseCorrection();
        }
        assert.equal((await pending).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
        assert.equal(attempts, 2);
      } else {
        await assert.rejects(pending, {code: 'WORKFLOW_CALL_BUDGET_EXCEEDED'});
        assert.equal(specialists.snapshot().remainingCalls, 2);
        assert.equal(attempts, 1);
      }
      assert.equal(canonicalHash(dispatcher.artifacts.declarations), schemaHash);
    });
  }
});

test('a ninth clause is rejected before Extractor dispatch', async () => {
  const {dispatcher} = ledgerFixture();
  dispatcher.specialists.runSingle = () => assert.fail('Oversized extraction reached specialist');
  const clauseIds = Array.from({length: 9}, (_, index) => `clause.${index}`);
  const result = await dispatcher.dispatch('extract_obligations', {clauseIds});
  assert.equal(result.error?.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
});

test('unit failure gives a bounded single-unit repair hint and routes diagnostics to the assigned specialist', async () => {
  const {dispatcher} = fixture();
  dispatcher.artifacts.declarations = {draft:{entities:[],roles:[]}, units:[
    {id:'unit.a',actionIds:['action.a'],queryIds:[],dependsOn:[],clauseIds:[]},
    {id:'unit.b',actionIds:['action.b'],queryIds:[],dependsOn:[],clauseIds:[]},
  ],propertyUnits:[{id:'property.a',invariantIds:['invariant.a'],scenarioIds:[],clauseIds:[]}]};
  const diagnostics = [{code:'EXPR_UNKNOWN',path:'/nodes/0',message:'Reference missing.',rawOutput:'Do not retain.'}];
  const badUnit = {code:'WORKFLOW_MODELING_FLAT_INVALID',diagnostics};
  dispatcher.specialists.runParallelBatch = async () => {throw Object.assign(new Error('Invalid node.'), badUnit, {unitId:'unit.b'});};
  dispatcher.specialists.runSingle = async (_role, packet) => {
    if (!packet.repairDiagnostics) throw Object.assign(new Error('Invalid node.'), badUnit);
    return {unitId:packet.unitId,actions:[],queries:[],invariants:[],scenarios:[]};
  };
  const expected = diagnostics.map(({code,message,path}) => ({code,message,path}));
  const domain = await dispatcher.dispatch('model_behavior_units', {units:[{unitId:'unit.a'},{unitId:'unit.b'}]});
  assert.deepEqual(domain.repairHint, {tool:'model_behavior_units',unitId:'unit.b',repairDiagnostics:expected});
  assert.deepEqual(domain.recoveryHint, {nextTool: 'model_behavior_units', unitId: 'unit.b', code: 'EXPR_UNKNOWN'});
  const rejected = await dispatcher.dispatch('model_behavior_units', {units:[{unitId:'unit.a'},{unitId:'unit.b',repairDiagnostics:expected}]});
  assert.equal(rejected.error?.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
  const wrongUnit = await dispatcher.dispatch('model_behavior_units', {units:[{unitId:'unit.a',repairDiagnostics:expected}]});
  assert.equal(wrongUnit.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  const fixed = await dispatcher.dispatch('model_behavior_units', {units:[{unitId:'unit.b',repairDiagnostics:expected}]});
  assert.deepEqual(fixed.acceptedUnitIds, ['unit.b']);
  const property = await dispatcher.dispatch('synthesize_properties', {unitId:'property.a'});
  assert.deepEqual(property.repairHint, {tool:'synthesize_properties',unitId:'property.a',repairDiagnostics:expected});
  assert.deepEqual(property.recoveryHint, {nextTool: 'synthesize_properties', unitId: 'property.a', code: 'EXPR_UNKNOWN'});
  const fixedProperty = await dispatcher.dispatch('synthesize_properties', {unitId:'property.a',repairDiagnostics:expected});
  assert.deepEqual(fixedProperty.acceptedUnitIds, ['property.a']);
});

async function verifierRouteFixture(verifier = verifyFormalCandidate, {violateInvariant = false, omitRoles = false, repairRegister} = {}) {
  const {collectionDeclarations: legacy, collectionUnit} = modelingPromptExamples();
  const evidence = buildWorkflowEvidence({text: legacy.draft.inputText});
  const clauseIds = buildClauseDirectory(evidence).map(item => item.clauseId);
  const [plan] = legacy.units;
  const [registerAction, closeAction] = collectionUnit.actions;
  const declarations = {...legacy, units: [
    {id: 'unit.register', actionIds: [registerAction.id], queryIds: [], dependsOn: [], clauseIds},
    {id: 'unit.close', actionIds: [closeAction.id], queryIds: plan.queryIds, dependsOn: [], clauseIds},
  ], propertyUnits: [{id: 'unit.properties', invariantIds: violateInvariant ? plan.invariantIds : [], scenarioIds: plan.scenarioIds, clauseIds}]};
  if (omitRoles) {
    delete declarations.draft.roles;
    delete registerAction.allowedRoles;
    delete closeAction.allowedRoles;
    for (const query of collectionUnit.queries) delete query.allowedRoles;
  }
  if (violateInvariant) {
    declarations.draft.notes = ['Use one text case number for each saved row.'];
    declarations.draft.clauses[0].interpretation = 'Count a saved row exactly once by its case number.';
    declarations.draft.clauses[0].objectRefs = [plan.invariantIds[0], registerAction.id];
  }
  const common = {schema: collectionUnit.schema, declarationsHash: canonicalHash(declarations),
    nodes: [], actions: [], queries: [], invariants: [], scenarios: []};
  const register = {...common, unitId: 'unit.register', actions: [registerAction],
    nodes: collectionUnit.nodes.filter(node => node.id.startsWith('register.') || ['rows', 'empty', 'no'].includes(node.id))};
  const broken = structuredClone(register);
  broken.actions[0].guard = 'register.nonempty';
  broken.nodes = broken.nodes.filter(node => !['rows', 'register.exists', 'register.absent', 'register.guard'].includes(node.id));
  const close = {...common, unitId: 'unit.close', actions: [closeAction], queries: collectionUnit.queries,
    nodes: collectionUnit.nodes.filter(node => node.id.startsWith('close.') || ['rows', 'no', 'yes'].includes(node.id))};
  const properties = {...common, unitId: 'unit.properties', scenarios: collectionUnit.scenarios,
    ...(violateInvariant ? {invariants: collectionUnit.invariants, nodes: collectionUnit.nodes.filter(node =>
      node.id.startsWith('identity.') || ['rows', 'one', 'empty'].includes(node.id))} : {})};
  const brokenProperties = violateInvariant === 'initial' ? {
    ...properties,
    invariants: properties.invariants.map(invariant => ({...invariant, condition: 'identity.nonempty-set'})),
    nodes: [...properties.nodes.filter(node => ['rows', 'one'].includes(node.id)),
      {id: 'identity.initial-count', op: 'count', from: 'rows'},
      {id: 'identity.nonempty-set', op: 'compare', operator: 'gte', left: 'identity.initial-count', right: 'one'}],
  } : {...properties, nodes: properties.nodes.map(node => node.id === 'one' ? {...node, value: 0} : node)};
  const initialOutput = violateInvariant ? brokenProperties : broken;
  const outputs = new Map([register, close, properties].map(unit => [unit.unitId, unit]));
  const packets = [];
  const stateBoard = createStateBoard({evidence});
  const dispatcher = createCoordinatorToolDispatcher({stateBoard, evidence, verifier, validationPolicy: legacyValidationPolicy(),
    specialists: {async runSingle(role, packet) {
      packets.push({role, packet});
      if (role === 'domain.schema') return declarations;
      if (role === 'extractor') return {obligations: [], gaps: [], decisions: [], knowledgeQuestions: [],
        clauseStatuses: clauseIds.map(clauseId => ({clauseId, status: 'irrelevant'}))};
      const output = packet.unitId === initialOutput.unitId && !packet.repairContext ? initialOutput : outputs.get(packet.unitId);
      const repair = packet.repairContext && packet.unitId === register.unitId ? repairRegister?.(output) : undefined;
      return validateV2SpecialistResult(role, repair ?? output, packet);
    }}});
  const dispatch = async (name, args) => {
    const result = await dispatcher.dispatch(name, args);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  };
  await dispatch('design_domain_schema');
  for (const unit of [register, close]) await dispatch('model_behavior_units', {units: [{unitId: unit.unitId}]});
  await dispatch('synthesize_properties', {unitId: properties.unitId});
  const failed = await dispatcher.dispatch('run_formal_verifier');
  assert.equal(failed.ok, false);
  const counterexample = failed.counterexamples.find(item => item.touchedActionIds.includes(registerAction.id));
  assert.ok(counterexample);
  const firstRoute = failed.verifierRepairRoutes[0];
  assert.equal(failed.recoveryHint.nextTool, firstRoute.tool ?? 'model_behavior_units');
  assert.equal(failed.recoveryHint.unitId, firstRoute.unitId);
  assert.equal(failed.recoveryHint.counterexampleId, firstRoute.repairCounterexampleId);
  assert.ok(failed.recoveryHint.code);
  return {dispatcher, dispatch, stateBoard, failed, packets, counterexample, register, close, properties, clauseIds};
}

test('an incompatible Domain verifier repair preserves the installed unit and permits the exact corrective retry', async () => {
  let attempts = 0;
  const {dispatcher, dispatch, stateBoard, counterexample, register} = await verifierRouteFixture(verifyFormalCandidate, {
    repairRegister(output) {
      if (++attempts !== 1) return output;
      const bad = structuredClone(output);
      bad.actions[0].inputFields.push({id: 'input.case.digest', name: 'Photo digest', type: 'text'});
      return bad;
    },
  });
  const prior = {units: canonicalHash(dispatcher.artifacts.domainUnits), property: canonicalHash(dispatcher.artifacts.propertyUnits),
    scenarios: canonicalHash(dispatcher.artifacts.scenarioBaseline), verification: dispatcher.artifacts.verification.receiptHash};
  const args = {units: [{unitId: register.unitId, repairCounterexampleId: counterexample.id}]};
  const rejected = await dispatcher.dispatch('model_behavior_units', args);
  assert.equal(rejected.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.equal(rejected.repairHint?.unitId, register.unitId);
  assert.equal(canonicalHash(dispatcher.artifacts.domainUnits), prior.units);
  assert.equal(canonicalHash(dispatcher.artifacts.propertyUnits), prior.property);
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), prior.scenarios);
  assert.equal(dispatcher.artifacts.verification.receiptHash, prior.verification);
  assert.equal(stateBoard.snapshot().modelingPlan.domainUnits.find(({unitId}) => unitId === register.unitId).status, 'accepted');

  await dispatch('model_behavior_units', args);
  assert.equal(attempts, 2);
  assert.equal((await dispatch('run_formal_verifier')).ok, true);
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), prior.scenarios);
});

test('Property dispatch accepts an optional omitted native roles declaration', async () => {
  const {packets} = await verifierRouteFixture(verifyFormalCandidate, {omitRoles: true});
  const packet = packets.find(item => item.role === 'property.unit').packet;
  assert.deepEqual(packet.roles, []);
});

test('failed native verification publishes a directly usable verifier repair route for the accepted owner', async () => {
  const {dispatcher, dispatch, stateBoard, failed, packets, counterexample, register, close, properties} = await verifierRouteFixture();
  const route = {unitId: register.unitId, repairCounterexampleId: counterexample.id};
  assert.deepEqual(failed.verifierRepairRoutes, [route]);
  assert.deepEqual(stateBoard.snapshot().verifierRepairRoutes, [route]);
  const trace = await dispatch('read_verifier_trace', {counterexampleId: counterexample.id});
  assert.deepEqual(trace.verifierRepairRoutes, [route]);
  const baselineHash = canonicalHash(dispatcher.artifacts.scenarioBaseline);
  for (const invalid of [
    {...route, unitId: close.unitId},
    {...route, repairCounterexampleId: 'trace.invented'},
    {...route, repairDiagnostics: [{code: 'DRAFT_TRAJECTORY_EXPECTATION_FAILED', message: 'Invented'}]},
  ]) {
    const before = packets.length;
    const result = await dispatcher.dispatch('model_behavior_units', {units: [invalid]});
    assert.equal(result.error?.code, 'WORKFLOW_CONTEXT_INVALID');
    assert.equal(packets.length, before);
  }
  assert.equal((await dispatcher.dispatch('synthesize_properties', {...route, unitId: properties.unitId})).error?.code,
    'WORKFLOW_CONTEXT_INVALID');
  await dispatch('model_behavior_units', {units: [route]});
  assert.deepEqual(packets.at(-1).packet.repairContext.counterexample, trace.counterexample);
  assert.equal(packets.at(-1).packet.repairDiagnostics, undefined);
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), baselineHash);
  assert.equal(stateBoard.snapshot().verifierRepairRoutes, undefined);
  assert.equal((await dispatcher.dispatch('model_behavior_units', {units: [route]})).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  await dispatch('run_formal_verifier');
  assert.equal((await dispatcher.dispatch('submit_verified_candidate')).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('native invariant failures route to their property owner with declaration context and fixed scenarios', async () => {
  const {dispatcher, dispatch, stateBoard, failed, packets, properties, register} =
    await verifierRouteFixture(verifyFormalCandidate, {violateInvariant: true});
  const [invariant] = properties.invariants;
  const originalPacket = packets.find(item => item.role === 'property.unit').packet;
  assert.deepEqual(originalPacket.declarationContext, {
    notes: ['Use one text case number for each saved row.'],
    clauseInterpretations: [{interpretation: 'Count a saved row exactly once by its case number.', objectRefs: [invariant.id]}],
  });
  const [route] = failed.verifierRepairRoutes;
  assert.deepEqual(route, {tool: 'synthesize_properties', unitId: properties.unitId,
    repairCounterexampleId: failed.counterexamples[0].id});
  assert.deepEqual(failed.counterexamples[0].violatedConstraintIds, [invariant.id]);
  assert.deepEqual(stateBoard.snapshot().verifierRepairRoutes[0], route);
  const trace = await dispatch('read_verifier_trace', {counterexampleId: route.repairCounterexampleId});
  assert.equal(trace.counterexample.kind, 'invariant');
  assert.equal(trace.counterexample.actual.status, 'denied');
  assert.deepEqual(trace.counterexample.actual.after, trace.counterexample.actual.before);
  assert.equal(trace.invariants[0].id, invariant.id);
  const {tool, ...assignment} = route;
  const beforePackets = packets.length;
  for (const invalid of [{...assignment, unitId: register.unitId}, {...assignment, repairCounterexampleId: 'trace.invented'},
    {...assignment, clauseIds: []}]) {
    assert.equal((await dispatcher.dispatch(tool, invalid)).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  }
  assert.equal(packets.length, beforePackets);
  const beforeDomain = canonicalHash(dispatcher.artifacts.domainUnits);
  const beforeProperties = canonicalHash(dispatcher.artifacts.propertyUnits);
  const beforeScenarios = canonicalHash(dispatcher.artifacts.propertyUnits[0].scenarios);
  const original = dispatcher.specialists.runSingle;
  dispatcher.specialists.runSingle = async (role, packet) => {
    const output = structuredClone(await original(role, packet));
    output.scenarios[0].steps[0].expect.status = 'denied';
    return output;
  };
  assert.equal((await dispatcher.dispatch(tool, assignment)).error?.code, 'MODELING_EXPECTATION_PRESERVATION_REQUIRED');
  assert.equal(canonicalHash(dispatcher.artifacts.propertyUnits), beforeProperties);
  dispatcher.specialists.runSingle = original;
  await dispatch(tool, assignment);
  const packet = packets.at(-1).packet;
  assert.deepEqual(packet.repairContext.counterexample, trace.counterexample);
  assert.deepEqual(packet.repairContext.invariants, [invariant]);
  assert.ok(packet.repairContext.nodes.some(node => node.id === 'one' && node.value === 0));
  assert.deepEqual(Object.keys(packet.repairContext).sort(), ['counterexample', 'evidence', 'invariants', 'nodes']);
  assert.equal(canonicalHash(dispatcher.artifacts.domainUnits), beforeDomain);
  assert.equal(canonicalHash(dispatcher.artifacts.propertyUnits[0].scenarios), beforeScenarios);
  assert.equal((await dispatcher.dispatch(tool, assignment)).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.equal((await dispatch('run_formal_verifier')).ok, true);
});

test('a native initial-state invariant failure routes only to the owning Property unit', async () => {
  const {dispatcher, dispatch, failed, counterexample, packets, properties, register} =
    await verifierRouteFixture(verifyFormalCandidate, {violateInvariant: 'initial'});
  const [invariant] = properties.invariants;
  assert.deepEqual(failed.verifierRepairRoutes, [{tool: 'synthesize_properties', unitId: properties.unitId,
    repairCounterexampleId: counterexample.id}]);
  assert.equal(counterexample.kind, 'invariant');
  assert.deepEqual(counterexample.culpritUnitIds, [properties.unitId]);
  assert.deepEqual(counterexample.violatedConstraintIds, [invariant.id]);

  const assignment = {unitId: properties.unitId, repairCounterexampleId: counterexample.id};
  const attemptedDomainRepair = await dispatcher.dispatch('model_behavior_units', {
    units: [{...assignment, unitId: register.unitId}],
  });
  assert.equal(attemptedDomainRepair.error?.code, 'WORKFLOW_CONTEXT_INVALID');
  const beforeDomain = canonicalHash(dispatcher.artifacts.domainUnits);
  const beforeScenarios = canonicalHash(dispatcher.artifacts.scenarioBaseline);
  await dispatch('synthesize_properties', assignment);
  const {repairContext} = packets.at(-1).packet;
  assert.deepEqual(repairContext.counterexample.actual.reasonCodes, ['INITIAL_STATE_INVALID']);
  assert.equal(repairContext.counterexample.actual.status, 'blocked');
  assert.deepEqual(repairContext.counterexample.actual.before, repairContext.counterexample.actual.after);
  assert.ok(repairContext.counterexample.steps[0].diagnostics.some(item =>
    item.code === 'INITIAL_CONSTRAINT_VIOLATION' && item.objectId === invariant.id));
  assert.equal(repairContext.invariants[0].condition, 'identity.nonempty-set');
  assert.equal(canonicalHash(dispatcher.artifacts.domainUnits), beforeDomain);
  assert.equal(canonicalHash(dispatcher.artifacts.scenarioBaseline), beforeScenarios);
  assert.equal((await dispatch('run_formal_verifier')).ok, true);
});

test('an in-flight verifier repair cannot install its output after the current receipt is invalidated', async () => {
  const {dispatcher, dispatch, counterexample, register, clauseIds} = await verifierRouteFixture();
  const before = canonicalHash(dispatcher.artifacts.domainUnits.find(unit => unit.unitId === register.unitId));
  let entered, resume;
  const started = new Promise(resolve => { entered = resolve; });
  const response = new Promise(resolve => { resume = resolve; });
  const original = dispatcher.specialists.runSingle;
  dispatcher.specialists.runSingle = async (role, packet) => {
    if (!packet.repairContext) return original(role, packet);
    entered();
    await response;
    return original(role, packet);
  };
  const pending = dispatcher.dispatch('model_behavior_units', {units: [{unitId: register.unitId,
    repairCounterexampleId: counterexample.id}]});
  await started;
  await dispatch('extract_obligations', {clauseIds});
  resume();
  assert.equal((await pending).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.equal(canonicalHash(dispatcher.artifacts.domainUnits.find(unit => unit.unitId === register.unitId)), before);
});

test('an in-flight verifier cannot restore a receipt and route invalidated by its repair', {timeout: 5000}, async () => {
  let entered, resume;
  const started = new Promise(resolve => { entered = resolve; });
  const response = new Promise(resolve => { resume = resolve; });
  let pause = false;
  const {dispatcher, dispatch, stateBoard, failed, packets} = await verifierRouteFixture(async input => {
    const result = verifyFormalCandidate(input);
    if (pause) {
      entered();
      await response;
    }
    return result;
  });
  const [route] = failed.verifierRepairRoutes;
  const before = canonicalHash(dispatcher.artifacts.domainUnits);
  pause = true;
  const pending = dispatcher.dispatch('run_formal_verifier');
  await started;
  try {
    await dispatch('model_behavior_units', {units: [route]});
    assert.notEqual(canonicalHash(dispatcher.artifacts.domainUnits), before);
    assert.equal(dispatcher.artifacts.verification, null);
    assert.equal(stateBoard.snapshot().verifierRepairRoutes, undefined);
  } finally {
    resume();
  }
  assert.equal((await pending).error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  assert.equal(dispatcher.artifacts.verification, null);
  assert.equal(stateBoard.snapshot().verifierRepairRoutes, undefined);
  const packetCount = packets.length;
  assert.equal((await dispatcher.dispatch('model_behavior_units', {units: [route]})).error?.code, 'WORKFLOW_CONTEXT_INVALID');
  assert.equal(packets.length, packetCount);
  assert.equal((await dispatch('run_formal_verifier')).ok, true);
});

test('concurrent unit results retain independent writes and reject results authored against replaced declarations', async () => {
  const {dispatcher} = fixture();
  const {declarations: example} = modelingPromptExamples();
  const unitIds = ['unit.a', 'unit.b', 'unit.c'];
  const declarations = {...example, units: unitIds.map(id => ({id, actionIds: [], queryIds: [], dependsOn: [], clauseIds: []})),
    propertyUnits: [{id: 'property.a', invariantIds: [], scenarioIds: [], clauseIds: []}]};
  dispatcher.artifacts.declarations = declarations;
  const replacement = {...declarations, draft: {...declarations.draft, notes: ['The updated plan uses a different rule.']}};
  const gates = new Map([...unitIds, 'property.a'].map(id => [id, {entered: Promise.withResolvers(), finish: Promise.withResolvers()}]));
  dispatcher.specialists.runSingle = async (role, packet) => {
    if (role === 'domain.schema') return replacement;
    const gate = gates.get(packet.unitId);
    gate.entered.resolve();
    await gate.finish.promise;
    return {unitId: packet.unitId, actions: [], queries: [], invariants: [], scenarios: []};
  };
  const model = unitId => dispatcher.dispatch('model_behavior_units', {units: [{unitId}]});
  const start = id => gates.get(id).entered.promise;
  const finish = id => gates.get(id).finish.resolve();
  const parallel = [model('unit.a'), model('unit.b')];
  await Promise.all([start('unit.a'), start('unit.b')]);
  finish('unit.b');
  finish('unit.a');
  assert.ok((await Promise.all(parallel)).every(result => result.ok));
  assert.deepEqual(dispatcher.artifacts.domainUnits.map(({unitId}) => unitId).sort(), unitIds.slice(0, 2));

  const staleResponses = [model('unit.c'), dispatcher.dispatch('synthesize_properties', {unitId: 'property.a'})];
  await Promise.all([start('unit.c'), start('property.a')]);
  try {
    const schema = await dispatcher.dispatch('design_domain_schema');
    assert.equal(schema.ok, true, JSON.stringify(schema));
    assert.equal(schema.declarationsHash, canonicalHash(replacement));
  } finally {
    finish('unit.c');
    finish('property.a');
  }
  for (const result of await Promise.all(staleResponses)) assert.equal(result.error?.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
  assert.deepEqual(dispatcher.artifacts.domainUnits, []);
  assert.deepEqual(dispatcher.artifacts.propertyUnits, []);
});

test('a failed verifier-routed domain repair can be completed via its server repairHint or combined route', async () => {
  for (const includeRoute of [false, true]) {
    let attempts = 0;
    const {dispatcher, dispatch, packets, counterexample, register} = await verifierRouteFixture(verifyFormalCandidate, {
      repairRegister(output) {
        if (++attempts > 1) return output;
        const bad = structuredClone(output);
        bad.actions[0].guard = 'unbound.node';
        return bad;
      },
    });
    const route = {unitId: register.unitId, repairCounterexampleId: counterexample.id};
    const rejected = await dispatcher.dispatch('model_behavior_units', {units: [route]});
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error?.code, 'WORKFLOW_MODELING_FLAT_INVALID');
    assert.equal(rejected.repairHint?.tool, 'model_behavior_units');
    assert.equal(rejected.repairHint?.unitId, register.unitId);

    const forged = await dispatcher.dispatch('model_behavior_units', {units: [{...route, repairDiagnostics: [{code: 'FORGED', message: 'No'}]}]});
    assert.equal(forged.error?.code, 'WORKFLOW_CONTEXT_INVALID');

    const followUp = {
      unitId: register.unitId,
      repairDiagnostics: rejected.repairHint.repairDiagnostics,
      ...(includeRoute ? {repairCounterexampleId: counterexample.id} : {}),
    };
    const repaired = await dispatch('model_behavior_units', {units: [followUp]});
    assert.deepEqual(repaired.acceptedUnitIds, [register.unitId]);
    assert.equal(packets.at(-1).packet.repairContext?.counterexample?.id, counterexample.id);
    assert.deepEqual(packets.at(-1).packet.repairDiagnostics, rejected.repairHint.repairDiagnostics);
    assert.equal((await dispatch('run_formal_verifier')).ok, true);
  }
});

test('one round asks four of five independent gaps and retains the unasked obligation',async()=>{
 const {dispatcher,ids}=ledgerFixture();const run=dispatcher.specialists.runSingle;
 dispatcher.specialists.runSingle=async(...args)=>{const out=await run(...args);out.gaps=Array.from({length:5},(_,i)=>({...out.gaps[0],id:'rule.'+i,question:`Which supervisor approves step ${i}?`}));return out;};
 const response=await dispatcher.dispatch('extract_obligations',{clauseIds:[ids[1]]});assert.equal(response.ok,true);
 const gaps=dispatcher.artifacts.extraction.gaps;const {name,arguments:args}=dispatcher.requiredGapRoute(gaps.map(g=>({...g,cardReady:true})));
 assert.equal(args.gapIds.length,4);const choice=await dispatcher.dispatch(name,args);assert.equal(choice.ok,true);
 assert.equal(choice.terminal.questions.length,4);assert.equal(dispatcher.artifacts.extraction.gaps.length,5);
});

test('scoped feedback retains the current change and previous user answers even when extracting only an old clause',async()=>{
 const {beforeSpace}=fixture();
 const old={id:'source.user.1',kind:'user_stated',text:'Requests over 10 require approval.'};
 const answer={id:'source.user.intakeAnswers',kind:'user_stated',text:'Exactly 10 requires approval.'};
 const change={id:'source.feedback.123',kind:'feedback',text:'Use three tiers instead. The limits are undecided.'};
 beforeSpace.sources.push(answer);
 const evidence=buildWorkflowEvidence({sourceMessages:[old,change]});
 let packet;
 const dispatcher=createCoordinatorToolDispatcher({stateBoard:createStateBoard({evidence}),beforeSpace,evidence,validationPolicy:legacyValidationPolicy(),
  specialists:{async runSingle(role,input){packet=input;return {obligations:[],gaps:[],knowledgeQuestions:[],decisions:[],clauseStatuses:input.evidence.clauses.map(({clauseId})=>({clauseId,status:'irrelevant'}))};}}});
 await dispatcher.dispatch('extract_obligations',{clauseIds:[buildClauseDirectory(evidence)[0].clauseId]});
 assert.equal(packet.evidence.sources.length,1);assert.equal(packet.evidence.sources[0].id,old.id);
 assert.deepEqual(packet.changeContext,{current:[change.text],priorAnswers:[answer.text]});
});
