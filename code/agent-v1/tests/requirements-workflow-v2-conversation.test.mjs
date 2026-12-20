import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {createRequirementsWorkflow} from '../server/requirements/space/agents/workflow/coordinator.mjs';
import {createKnowledgeRetriever} from '../server/requirements/space/agents/workflow/knowledge.mjs';
import {createWorkflowStore} from '../server/requirements/space/agents/workflow/store.mjs';
import {workflowProposedCandidate} from '../server/requirements/space/agents/workflow/validation.mjs';
import {postRequirementsConversation} from '../server/requirements/space/hci/conversation.mjs';
import {buildConversationSourceBundle} from '../server/requirements/space/hci/conversation-sources.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {readPrototypeComparison} from '../server/requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {libraryConversationDraft} from './fixtures/space/library-conversation-draft.mjs';
import {withLibraryTrajectoryExpectations} from './helpers/library-trajectory-expectations.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

const selection = {provider: 'test', model: 'script', reasoningEffort: 'off'};
const projectId = 'project.library';
const holeId = 'hole.borrowLimit';
const optionId = 'alt.borrow-limit.limit-record';
const original = 'Build a library loan system.';
const answer = 'Readers may record book loans and returns, with up to three copies per title on loan at once and the handling of excess loans still undecided.';
const feedback = 'Allow borrowing above the limit and flag it for follow-up.';
const fullRequest = 'Readers may borrow and return books, with up to three copies per title on loan at once and the handling of excess loans still undecided.';
const guide = {id: 'knowledge.library.example', version: 'example/1', text: 'Library examples use loan and return as separate operations.'};
const question = {id: 'gap.loanScope', question: 'What should the first library loan prototype cover?',
  reason: 'The short request does not specify the loan operations or rule.', kind: 'user-fact', required: true,
  options: [{id: 'loans', label: 'Book loans and returns', text: answer},
    {id: 'returns', label: 'Returns only', text: 'Readers may only record returns.'}]};

const clauseId = ({sourceId, start, end}) => `clause.${sourceId}.${start}.${end}`;
const reply = value => ({content: JSON.stringify(value), toolCalls: []});
const modelStages = ['design_domain_schema', 'model_behavior_units', 'synthesize_properties', 'run_formal_verifier',
  'audit_semantic_grounding', 'submit_verified_candidate'];

function libraryModel() {
  const native = withLibraryTrajectoryExpectations(libraryConversationDraft());
  // Both loan-limit options must preserve this already authored borrow-and-return example.
  const [scenario] = native.scenarios;
  const nodes = [
    {id: 'stock', op: 'field', fieldId: 'field.book.stock'},
    {id: 'borrowed', op: 'field', fieldId: 'field.book.borrowed'},
    {id: 'borrow', op: 'input', inputFieldId: 'borrow.quantity'},
    {id: 'return', op: 'input', inputFieldId: 'return.quantity'},
    {id: 'zero', op: 'literal', type: 'integer', unit: 'item', value: 0},
    {id: 'positive', op: 'compare', operator: 'gt', left: 'borrow', right: 'zero'},
    {id: 'enough', op: 'compare', operator: 'lte', left: 'borrow', right: 'stock'},
    {id: 'canBorrow', op: 'and', args: ['positive', 'enough']},
    {id: 'canReturn', op: 'compare', operator: 'lte', left: 'return', right: 'borrowed'},
    {id: 'stockAfterBorrow', op: 'sub', left: 'stock', right: 'borrow'},
    {id: 'borrowedAfterBorrow', op: 'add', left: 'borrowed', right: 'borrow'},
    {id: 'stockAfterReturn', op: 'add', left: 'stock', right: 'return'},
    {id: 'borrowedAfterReturn', op: 'sub', left: 'borrowed', right: 'return'},
  ];
  const unit = 'unit.loans', property = 'unit.loanScenario';
  return {
    declaration(evidence) {
      const {actions, invariants, scenarios, ...metadata} = structuredClone(native);
      const clauses = evidence.clauses.map(clauseId);
      metadata.clauseKinds = evidence.clauses.map(item => item.sourceId === 'source.user.1' && evidence.sources.length > 1
        ? {kind: 'goal', targetStage: 'interaction', interpretation: original, objectRefs: ['goal.main']}
        : {kind: 'behavior', targetStage: 'behavior', interpretation: evidence.sources.find(source => source.id === item.sourceId).text.slice(item.start, item.end),
          objectRefs: ['action.book.borrow', 'action.book.return', holeId]});
      return {schema: 'aisep-requirements-modeling-declarations/1', draft: {...metadata, actions: [], queries: [], scenarios: [], invariants: []},
        units: [{id: unit, actionIds: actions.map(item => item.id), queryIds: [], clauseIds: clauses, dependsOn: []}],
        propertyUnits: [{id: property, scenarioIds: [scenario.id], invariantIds: [], clauseIds: clauses}]};
    },
    behavior(declarations) {
      return {schema: 'aisep-requirements-modeling-unit/1', unitId: unit, declarationsHash: canonicalHash(declarations),
        nodes, actions: native.actions.map((item, index) => ({...item, guard: index === 0 ? 'canBorrow' : 'canReturn',
          effects: item.effects.map((effect, field) => ({...effect, expr: (index === 0
            ? ['stockAfterBorrow', 'borrowedAfterBorrow'] : ['stockAfterReturn', 'borrowedAfterReturn'])[field]}))})),
        queries: [], scenarios: [], invariants: []};
    },
    properties(declarations) {
      return {schema: 'aisep-requirements-modeling-unit/1', unitId: property, declarationsHash: canonicalHash(declarations),
        nodes: [], actions: [], queries: [], scenarios: [scenario], invariants: []};
    },
  };
}

function scriptedWorkflow(t, stages, {knowledge = [],mode='coordinator-v2'} = {}) {
  const projectDir = createTempDir('requirements-v2-conversation-');
  t.after(() => removeTempDir(projectDir));
  const program = [...stages], toolsCalled = [], extracted = [], audited = [], advised = [], modeled = [];
  let scriptError;
  const model = libraryModel();
  let declarations;
  const script = async (messages, tools) => {
    if (tools.length) {
      const board = JSON.parse(messages[1].content);
      const results = messages.filter(item => item.role === 'tool').map(item => JSON.parse(item.content));
      assert.ok(results.every(item => item.ok), JSON.stringify(results));
      const name = program.shift();
      assert.ok(tools.some(tool => tool.function.name === name), `Unexpected ${board.request.intent} coordinator turn: ${name}`);
      const args = {
        extract_obligations: {clauseIds: board.clauseDirectory.map(item => item.clauseId)},
        emit_clarification: {gapIds: [question.id]},
        search_knowledge: {questions: ['Which loan reference is available?']},
        model_behavior_units: {units: [{unitId: 'unit.loans'}]},
        synthesize_properties: {unitId: 'unit.loanScenario'},
      };
      toolsCalled.push(name);
      return {content: '', toolCalls: [{id: `call_${toolsCalled.length}`, name, arguments: JSON.stringify(args[name] ?? {})}]};
    }
    const content = messages.at(-1).content;
    if (content.startsWith('Current scoped requirement facts and user feedback')) {
      return reply({route: 'decision', holeId, value: optionId,
        rationale: 'The user requests this option for handling excess loans.', confidence: 'high'});
    }
    const packet = JSON.parse(content);
    if (packet.verification) {
      audited.push(packet);
      return reply({ok: true, findings: [], suggestions: []});
    }
    if (packet.records) {
      advised.push(packet.records);
      const record = packet.records.find(item => item.version === guide.version && item.text === guide.text);
      return reply({selections: [{id: record.id, rationale: 'The examples cover both operations in the user request.'}]});
    }
    if (packet.plan) return reply(model.properties(declarations));
    if (packet.unitId) return reply(model.behavior(packet.declarations));
    if (Array.isArray(packet.obligations)) {
      modeled.push(packet);
      declarations = model.declaration(packet.evidence);
      return reply(declarations);
    }
    extracted.push(packet.evidence);
    const sparse = packet.evidence.sources.length === 1 && packet.evidence.sources[0].text === original;
    return reply({obligations: sparse ? [] : packet.evidence.clauses.map((item, index) => ({id: `obligation.loan.${index}`,
      clauseIds: [clauseId(item)], kind: 'behavior', actors: ['Readers'], summary: 'Respect the loan operations and referenced policy.',
      constraint: 'Use the stated scope and lending limit.',
      sourceQuote: packet.evidence.sources.find(source => source.id === item.sourceId).text.slice(item.start, item.end)})),
    gaps: sparse ? [question] : [], knowledgeQuestions: program[0] === 'search_knowledge' ? ['Which loan reference is available?'] : [], decisions: [],
    clauseStatuses: packet.evidence.clauses.map(item => ({clauseId: clauseId(item), status: sparse ? 'ambiguous' : 'covered'}))});
  };
  const modelClient = {defaultSelection: selection, async chat(messages, tools) {
    try { return await script(messages, tools); }
    catch (error) { scriptError ??= error; throw error; }
  }};
  const knowledgeRetriever = createKnowledgeRetriever({templateIndex: {search: () => []}});
  const workflow = requestId => createRequirementsWorkflow({mode, projectDir, projectId, requestId,
    modelClient, selection, limits: {maxCalls: 40}, knowledgeEntries: knowledge, knowledgeRetriever});
  return {projectDir, workflow, toolsCalled, extracted, audited, advised, modeled,
    remainingStages: () => [...program],
    explain: result => scriptError?.message ?? JSON.stringify(result),
    post: (body, context = {}) => {
      const requirementsWorkflow = workflow(body.requestId);
      return postRequirementsConversation(projectDir, body, {projectId, canonicalNarrative: true, requirementsWorkflow,
        modelClient: requirementsWorkflow.modelClient, selection, ...context});
    }};
}

test('V2 conversation installs an answered intake and stores a scoped feedback comparison without adoption', async t => {
  const stages = ['extract_obligations', 'emit_clarification', 'extract_obligations', ...modelStages, 'extract_obligations'];
  const f = scriptedWorkflow(t, stages);
  const first = await f.post({requestId: 'conversation.first', intent: 'requirements', text: original});
  assert.equal(first.status, 'intake-clarification', f.explain(first.result));
  assert.deepEqual(first.result.intake.questions.map(item => item.id), [question.id]);
  assert.equal(first.workflowAnalysis.approvalGranted, false);
  assert.equal(readSpaceRecord(f.projectDir), null);

  const confirmed = await f.post({requestId: 'conversation.answer', intent: 'confirm-intake', intakeRequestId: first.requestId,
    intakeHash: first.result.intake.hash, answers: [{questionId: question.id, text: answer}]});
  assert.equal(confirmed.status, 'prototype', f.explain(confirmed.result));
  assert.equal(confirmed.workflowReview.approvalGranted, false);
  assert.equal(f.extracted.length, 2);
  assert.deepEqual(f.extracted[1].sources.map(source => source.text), [original, answer]);
  assert.ok(f.extracted[1].interactionContext.some(item => item.entries.some(entry => entry.questionId === question.id)));
  const installed = readSpaceRecord(f.projectDir).space;
  const identity = workingIdentity(installed);
  assert.equal(installed.title, 'Library Loans');
  assert.equal(installed.holes.find(item => item.id === holeId).resolution?.value ?? null, null);

  const candidate = await f.post({requestId: 'conversation.feedback', intent: 'feedback', text: feedback,
    reference: {projectId, objectKind: 'hole', objectId: holeId, workingRevision: identity.revision, workingHash: identity.hash}});
  assert.equal(candidate.status, 'candidate', f.explain(candidate.result));
  assert.equal(candidate.workflowReview.approvalGranted, false);
  const comparison = readPrototypeComparison(f.projectDir, candidate.requestId);
  assert.ok(comparison, 'The conversation persisted a readable candidate comparison.');
  assert.deepEqual(workingIdentity(comparison.old), identity);
  assert.notEqual(workingIdentity(comparison.new).hash, identity.hash);
  assert.equal(comparison.new.holes.find(item => item.id === holeId).resolution.value, optionId);
  assert.deepEqual(workingIdentity(readSpaceRecord(f.projectDir).space), identity);
  assert.equal(f.audited.length, 2);
  assert.ok(f.audited[1].evidence.sources.some(source => source.kind === 'feedback' && source.text === feedback));
  const {model, queryModule} = workflowProposedCandidate(comparison.new).specification;
  assert.deepEqual(f.audited[1].executableSpec, {actions: model.actions, queries: queryModule?.queries ?? []});
  assert.deepEqual(f.toolsCalled, stages);
  assert.deepEqual(f.remainingStages(), []);
});

test('V2 draft reuses persisted extraction and selected Knowledge for an exact frozen source bundle', async t => {
  const stages = ['extract_obligations', 'search_knowledge', ...modelStages];
  const f = scriptedWorkflow(t, stages, {knowledge: [guide]});
  const requestId = 'conversation.reuse';
  const prepared = await f.workflow(requestId).prepareIntake({text: fullRequest});
  assert.deepEqual(prepared.questions, []);
  assert.deepEqual(prepared.receipt.knowledge.records.map(item => item.id), [guide.id]);
  const sourceBundle = buildConversationSourceBundle({projectId, requestId,
    userMessages: [{id: 'source.user.1', text: fullRequest}]});

  const result = await f.workflow(requestId).draft({text: fullRequest, sourceBundle, canonicalNarrative: true});
  assert.equal(result.ok, true, f.explain(result.blockers));
  assert.equal(f.extracted.length, 1);
  assert.equal(f.advised.length, 1);
  assert.deepEqual(f.modeled[0].obligations, prepared.receipt.analysis.obligations);
  assert.deepEqual(f.modeled[0].knowledge, prepared.receipt.knowledge);
  assert.deepEqual(f.toolsCalled, stages);
  assert.deepEqual(f.remainingStages(), []);
});

test('V2 draft extracts the current evidence when the frozen source text changes after preparation', async t => {
  const stages = ['extract_obligations', 'extract_obligations', ...modelStages];
  const f = scriptedWorkflow(t, stages);
  const requestId = 'conversation.updated';
  const prepared = await f.workflow(requestId).prepareIntake({text: fullRequest});
  assert.deepEqual(prepared.questions, []);
  const revised = fullRequest.replace('Readers', 'Library readers');
  const sourceBundle = buildConversationSourceBundle({projectId, requestId,
    userMessages: [{id: 'source.user.1', text: revised}]});

  const result = await f.workflow(requestId).draft({text: revised, sourceBundle, canonicalNarrative: true});
  assert.equal(result.ok, true, f.explain(result.blockers));
  assert.deepEqual(f.extracted.map(evidence => evidence.sources[0].text), [fullRequest, revised]);
  assert.equal(f.modeled[0].obligations[0].sourceQuote, revised);
  assert.deepEqual(f.toolsCalled, stages);
});


test('V2 no-gap conversation reuses the extraction and Knowledge selected before native source freeze', async t => {
  const stages = ['extract_obligations', 'search_knowledge', ...modelStages];
  const f = scriptedWorkflow(t, stages);
  const result = await f.post({requestId: 'conversation.knowledge', intent: 'requirements', text: fullRequest},
    {knowledgeEntries: [guide]});
  assert.equal(result.status, 'prototype', f.explain(result.result));
  const [prepared] = createWorkflowStore(f.projectDir).readCompletedOperations('coordinator-v2.prepare.intake');
  assert.deepEqual(prepared.output.knowledge.records.map(item => item.id), [guide.id]);
  assert.equal(f.extracted.length, 1);
  assert.equal(f.advised.length, 1);
  assert.deepEqual(f.modeled[0].obligations, prepared.output.extraction.obligations);
  assert.deepEqual(f.modeled[0].knowledge, prepared.output.knowledge);
  assert.deepEqual(f.toolsCalled, stages);
  assert.deepEqual(f.remainingStages(), []);
});

test('V2 draft extracts again when frozen Knowledge authority differs from preparation', async t => {
  const changes = [
    {name: 'body', entry: {text: 'A different Knowledge body.'}},
    {name: 'version', entry: {version: 'example/2'}},
    {name: 'source identity', entry: {hash: '1'.repeat(64)}},
    {name: 'provenance', entry: {applicability: {source: 'another-reference'}}},
    {name: 'project access', projectKnowledgeIds: ['project.other']},
  ];
  for (const {name, entry, projectKnowledgeIds} of changes) {
    await t.test(name, async t => {
      const stages = ['extract_obligations', 'search_knowledge', 'extract_obligations', ...modelStages];
      const f = scriptedWorkflow(t, stages, {knowledge: [guide]});
      const requestId = 'conversation.knowledgeChanged';
      await f.workflow(requestId).prepareIntake({text: fullRequest, knowledgeEntries: [guide]});
      const sourceBundle = buildConversationSourceBundle({projectId, requestId,
        userMessages: [{id: 'source.user.1', text: fullRequest}], knowledge: [{...guide, ...entry}]});
      const result = await f.workflow(requestId).draft({text: fullRequest, sourceBundle, canonicalNarrative: true, projectKnowledgeIds});
      assert.equal(result.ok, true, f.explain(result.blockers));
      assert.deepEqual(f.modeled[0].knowledge.records, []);
      assert.deepEqual(f.toolsCalled, stages);
    });
  }
});

function preparationScript(t, routing, extraction, mode='coordinator-v2') {
  const projectDir = createTempDir('workflow-v2-preparation');
  t.after(() => removeTempDir(projectDir));
  const turns = [];
  const modelClient = {defaultSelection: selection, async chat(messages, tools) {
    const packet = JSON.parse(tools.length ? messages[1].content : messages.at(-1).content);
    if (tools.length) {
      turns.push(packet);
      const [name, args] = routing(packet, turns.length);
      return {content:'',toolCalls:[{name,arguments:typeof args === 'string' ? args : JSON.stringify(args)}]};
    }
    return reply({obligations:[],gaps:[],knowledgeQuestions:[],decisions:[],
      clauseStatuses:packet.evidence.clauses.map(item => ({clauseId:item.clauseId,status:'covered'})), ...extraction(packet)});
  }};
  const workflow = createRequirementsWorkflow({mode, projectDir, projectId, modelClient, selection,
    limits:{maxCalls:10}, knowledgeRetriever:createKnowledgeRetriever({templateIndex:{search:()=>[]}})});
  return {workflow, turns};
}

test('an unchanged failed tool call stops preparation on the second identical failure', async t => {
  const {workflow, turns} = preparationScript(t, (_board, index) => ['emit_clarification', index === 1 ? '{ "gapIds": [] }' : '{"gapIds":[]}'], () => ({}));
  await assert.rejects(workflow.prepareIntake({text:original}), {code:'WORKFLOW_COORDINATOR_INCOMPLETE'});
  assert.equal(turns.length, 2);
});

test('required card-ready gaps suggest their exact IDs only after complete extraction', async t => {
  const {workflow, turns} = preparationScript(t, (board, index) => index === 1
    ? ['extract_obligations', {clauseIds:board.clauseDirectory.map(item=>item.clauseId)}]
    : ['emit_clarification', {gapIds:[question.id]}], () => ({gaps:[question]}));
  const result = await workflow.prepareIntake({text:original});
  assert.deepEqual(result.questions.map(item=>item.id), [question.id]);
  assert.equal(turns[0].suggestedToolCall, undefined);
  assert.deepEqual(turns[1].suggestedToolCall, {name:'emit_clarification',arguments:{gapIds:[question.id]}});
});

test('the same error after successful extraction does not stop preparation', async t => {
  const {workflow, turns} = preparationScript(t, (board, index) => index === 2
    ? ['extract_obligations', {clauseIds:board.clauseDirectory.map(item=>item.clauseId)}]
    : ['emit_clarification', {gapIds:index === 4 ? [question.id] : ['gap.unknown']}], () => ({gaps:[question]}));
  const result = await workflow.prepareIntake({text:original});
  assert.deepEqual(result.questions.map(item=>item.id), [question.id]);
  assert.equal(turns.length, 4);
});

test('an unrelated successful Knowledge search does not complete preparation with open knowledge questions', async t => {
  const expected = 'Which loan reference is available?';
  const {workflow, turns} = preparationScript(t, (board, index) => index === 1
    ? ['extract_obligations', {clauseIds:board.clauseDirectory.map(item=>item.clauseId)}]
    : ['search_knowledge', {questions:[index === 2 ? 'Which warehouse reference is available?' : expected]}],
  () => ({knowledgeQuestions:[expected], gaps:[{...question,required:false}]}));
  const result = await workflow.prepareIntake({text:original});
  assert.deepEqual(result.questions, []);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].suggestedToolCall, undefined);
  for (const board of turns.slice(1)) {
    assert.deepEqual(board.suggestedToolCall, {name:'search_knowledge',arguments:{questions:[expected]}});
  }
});

test('preparation suggests bounded batches of exact pending Knowledge questions before closing optional gaps', async t => {
  const questions = Array.from({length: 5}, (_, index) => `Which domain reference applies to item ${index + 1} ${'with supporting detail '.repeat(150)}?`);
  assert.ok(questions.join('').length > 16000);
  const {workflow, turns} = preparationScript(t, (board, index) => {
    if (index === 1) return ['extract_obligations', {clauseIds:board.clauseDirectory.map(item=>item.clauseId)}];
    const expected = index === 2 ? questions.slice(0, 4) : questions.slice(4);
    assert.deepEqual(board.suggestedToolCall, {name:'search_knowledge',arguments:{questions:expected}});
    return [board.suggestedToolCall.name, board.suggestedToolCall.arguments];
  }, () => ({knowledgeQuestions:questions, gaps:[{...question,required:false}]}));
  const result = await workflow.prepareIntake({text:original});
  assert.deepEqual(result.questions, []);
  assert.deepEqual(result.receipt.analysis.knowledgeQuestions, questions);
  assert.equal(result.receipt.trace.terminal, 'prepared');
  assert.equal(turns.length, 3);
});

test('intake closes an ambiguous assigned clause with adjacent context before searching Knowledge', async t => {
  const text = 'Record all inspections; retain the same basis for later approvals.';
  const knowledgeQuestion = 'Which inspection record reference is available?';
  let target;
  const {workflow, turns} = preparationScript(t, (board, step) => {
    if (step === 1) {
      const clauseIds = board.clauseDirectory.map(item => item.clauseId);
      assert.equal(clauseIds.length, 2);
      target = clauseIds[1];
      return ['extract_obligations', {clauseIds}];
    }
    const expected = step === 2 ? {name:'extract_obligations', arguments:{clauseIds:[target]}}
      : {name:'search_knowledge', arguments:{questions:[knowledgeQuestion]}};
    assert.deepEqual(board.suggestedToolCall, expected);
    return [expected.name, expected.arguments];
  }, packet => {
    if (!packet.adjacentClauseContext) return {knowledgeQuestions:[knowledgeQuestion],
      clauseStatuses:packet.evidence.clauses.map(({clauseId}) => ({clauseId, status:clauseId === target ? 'ambiguous' : 'covered'}))};
    assert.deepEqual(packet.evidence.clauses.map(item => item.clauseId), [target]);
    assert.equal(packet.adjacentClauseContext[0].before.text, 'Record all inspections;');
    return {};
  });
  const result = await workflow.prepareIntake({text});
  assert.equal(result.receipt.trace.terminal, 'prepared');
  assert.equal(result.receipt.analysis.clauseStatuses.find(item => item.clauseId === target).status, 'covered');
  assert.equal(turns.length, 3);
});

test('feedback diagnoses an unresolved clause after one contextual attempt with the new answer evidence', async t => {
  const answerText = 'Keep the current record; preserve that reference for review.';
  const requestId = 'conversation.feedback.context';
  const sourceBundle = buildConversationSourceBundle({projectId, requestId, userMessages:[
    {id:'source.user.1', text:original}, {id:'source.user.answer', text:answerText},
  ]});
  let target, extractions = 0;
  const {workflow, turns} = preparationScript(t, (board, step) => {
    if (step === 1) {
      const clauseIds = board.clauseDirectory.map(item => item.clauseId);
      target = board.clauseDirectory.find(item => item.sourceId === 'source.user.answer' && item.start > 0).clauseId;
      return ['extract_obligations', {clauseIds}];
    }
    assert.deepEqual(board.suggestedToolCall, {name:'extract_obligations', arguments:{clauseIds:[target]}});
    return ['extract_obligations', {clauseIds:[target]}];
  }, packet => {
    extractions++;
    assert.ok(packet.evidence.sources.some(source => source.id === 'source.user.answer' && source.text === answerText));
    if (extractions === 2) assert.equal(packet.adjacentClauseContext[0].before.text, 'Keep the current record;');
    return {clauseStatuses:packet.evidence.clauses.map(({clauseId}) => ({clauseId, status:clauseId === target ? 'ambiguous' : 'covered'}))};
  });
  await assert.rejects(workflow.prepareFeedback({text:answerText, sourceBundle, requestId}), error => {
    assert.equal(error.code, 'WORKFLOW_COORDINATOR_INCOMPLETE');
    assert.equal(error.diagnostics[0].clauseId, target);
    assert.equal(error.diagnostics[0].status, 'ambiguous');
    return true;
  });
  assert.equal(turns.length, 2);
  assert.equal(extractions, 2);
});

test('a required gap takes priority over closure and repair preserves its exact question and options', async t => {
  const {options, ...gap} = question;
  let target, extractions = 0;
  const {workflow, turns} = preparationScript(t, (board, step) => {
    if (step === 1) {
      target = board.clauseDirectory[0].clauseId;
      return ['extract_obligations', {clauseIds:[target]}];
    }
    const expected = step === 2 ? {name:'extract_obligations', arguments:{clauseIds:[target], gapIds:[gap.id]}}
      : {name:'emit_clarification', arguments:{gapIds:[gap.id]}};
    assert.deepEqual(board.suggestedToolCall, expected);
    return [expected.name, expected.arguments];
  }, packet => {
    if (++extractions === 1) return {gaps:[gap], clauseStatuses:[{clauseId:target, status:'ambiguous'}]};
    assert.deepEqual(packet.gapsToRepair, [gap]);
    assert.equal(packet.adjacentClauseContext, undefined);
    return {gaps:[question], clauseStatuses:[]};
  });
  const result = await workflow.prepareIntake({text:original});
  assert.deepEqual(result.questions, [{id:gap.id, text:gap.question, required:true, options}]);
  assert.equal(result.receipt.analysis.clauseStatuses[0].status, 'ambiguous');
  assert.equal(turns.length, 3);
  assert.equal(extractions, 2);
});

for (const recovered of [true, false]) {
  test(`missing dispositions ${recovered ? 'are repaired exactly once' : 'fail with a diagnostic after one repair'}`, async t => {
    const text = 'Record the inspection; keep the reference.';
    const decision = {text:'Retain the inspection log.', rationale:'The source requests an inspection record.',
      sourceQuote:'Record the inspection'};
    let target, sibling, extractions = 0;
    const {workflow, turns} = preparationScript(t, (board, step) => {
      if (step === 1) {
        [sibling, target] = board.clauseDirectory.map(item => item.clauseId);
        assert.ok(sibling && target);
        return ['extract_obligations', {clauseIds:[sibling, target]}];
      }
      assert.equal(board.clauseDirectory[0].extractionStatus, 'covered');
      const retry = board.suggestedToolCall;
      assert.equal(retry?.name, 'extract_obligations');
      assert.deepEqual(retry.arguments.clauseIds, [target]);
      assert.match(retry.arguments.focusQuestion, /clauseStatuses/);
      return [retry.name, retry.arguments];
    }, packet => {
      if (++extractions === 1) return {decisions:[decision], clauseStatuses:[{clauseId:sibling, status:'covered'}]};
      assert.deepEqual(packet.evidence.clauses.map(item => item.clauseId), [target]);
      assert.match(packet.focusQuestion, /clauseStatuses/);
      return recovered ? {} : {clauseStatuses:[]};
    });
    if (recovered) {
      const result = await workflow.prepareIntake({text});
      assert.deepEqual(result.receipt.analysis.decisions, [decision]);
      assert.deepEqual(result.receipt.analysis.clauseStatuses, [sibling, target].map(clauseId => ({clauseId, status:'covered'})));
    } else {
      await assert.rejects(workflow.prepareIntake({text}), error => {
        assert.equal(error.code, 'WORKFLOW_COORDINATOR_INCOMPLETE');
        assert.equal(error.diagnostics[0].clauseId, target);
        assert.match(error.diagnostics[0].message, /clauseStatuses/);
        return true;
      });
    }
    assert.equal(turns.length, 2);
    assert.equal(extractions, 2);
  });
}

test('draft stops on repeated empty dispositions instead of replaying a cached extraction to its call limit', async t => {
  let target, extractions = 0;
  const {workflow, turns} = preparationScript(t, board => {
    target = board.clauseDirectory[0].clauseId;
    return ['extract_obligations', {clauseIds:[target]}];
  }, packet => {
    if (++extractions === 2) assert.match(packet.focusQuestion, /clauseStatuses/);
    return {clauseStatuses:[]};
  });
  const result = await workflow.draft({text:original});
  assert.equal(result.ok, false);
  assert.equal(result.blockers[0].code, 'WORKFLOW_COORDINATOR_INCOMPLETE');
  assert.equal(result.blockers[0].diagnostics[0].clauseId, target);
  assert.equal(result.blockers[0].diagnostics[0].status, 'unparsed');
  assert.match(result.blockers[0].diagnostics[0].message, /clauseStatuses/);
  assert.equal(turns.length, 2);
  assert.equal(extractions, 2);
});

test('disposition repairs bind to one previous assignment and preserve independently accepted siblings', async t => {
  const text = 'Record the inspection; retain the reference; log the result; retain the approval.';
  let ids, extractions = 0;
  const {workflow, turns} = preparationScript(t, (board, step) => {
    if (step === 1) ids = board.clauseDirectory.map(item => item.clauseId);
    assert.equal(ids.length, 4);
    if (step <= 2) return ['extract_obligations', {clauseIds:ids.slice((step - 1) * 2, step * 2)}];
    if (step === 3) return ['extract_obligations', {clauseIds:[ids[1], ids[3]]}];
    const expected = step === 4 ? ids[1] : ids[3];
    const {name, arguments:args} = board.suggestedToolCall;
    assert.equal(name, 'extract_obligations');
    assert.deepEqual(args.clauseIds, [expected]);
    return [name, args];
  }, packet => {
    const [first, second] = packet.evidence.clauses.map(item => item.clauseId);
    extractions++;
    if (extractions <= 2) {
      assert.deepEqual([first, second], ids.slice((extractions - 1) * 2, extractions * 2));
      return {clauseStatuses:[{clauseId:first, status:'irrelevant'}]};
    }
    assert.equal(second, undefined);
    assert.equal(first, extractions === 3 ? ids[1] : ids[3]);
    return {};
  });
  const result = await workflow.prepareIntake({text});
  const dispositions = new Map(result.receipt.analysis.clauseStatuses.map(item => [item.clauseId, item.status]));
  assert.deepEqual(ids.map(id => dispositions.get(id)), ['irrelevant', 'covered', 'irrelevant', 'covered']);
  assert.equal(turns.length, 5);
  assert.equal(extractions, 4);
});

for (const repaired of [true, false]) {
  test(`required choice quote recovery ${repaired ? 'suggests an exact correction' : 'blocks after one unsuccessful correction'}`, async t => {
    const text = 'Record the requested loan; retain the borrower reference.';
    const {options, ...gap} = question;
    const invalidDecision = {text:'Retain borrowing references.', rationale:'The user requires a record.', sourceQuote:'Outside the supplied source.'};
    let assigned, extractions = 0;
    const {workflow, turns} = preparationScript(t, (board, step) => {
      if (step === 1) {
        assigned = board.clauseDirectory.map(({clauseId}) => clauseId);
        return ['extract_obligations', {clauseIds:assigned}];
      }
      const next = board.suggestedToolCall;
      assert.ok(next);
      if (step === 2 || step === 3) {
        assert.equal(next.name, 'extract_obligations');
        assert.deepEqual(next.arguments.clauseIds, assigned);
        assert.deepEqual(next.arguments.gapIds, [gap.id]);
        if (step === 2) assert.equal(next.arguments.focusQuestion, undefined);
        if (step === 3) assert.match(next.arguments.focusQuestion, /sourceQuote/);
      } else {
        assert.equal(step, 4);
        assert.equal(next.name, repaired ? 'emit_clarification' : 'report_blocked');
      }
      return [next.name, next.arguments];
    }, packet => {
      if (++extractions === 1) {
        return {gaps:[gap], clauseStatuses:packet.evidence.clauses.map(({clauseId}) => ({clauseId, status:'ambiguous'}))};
      }
      assert.deepEqual(packet.gapsToRepair, [gap]);
      assert.deepEqual(packet.evidence.clauses.map(({clauseId}) => clauseId), assigned);
      if (extractions === 3) assert.match(packet.focusQuestion, /sourceQuote/);
      return {gaps:[{...gap, options}], decisions:extractions === 2 || !repaired ? [invalidDecision] : [], clauseStatuses:[]};
    });
    if (repaired) {
      const result = await workflow.prepareIntake({text});
      assert.deepEqual(result.questions, [{id:gap.id, text:gap.question, required:true, options}]);
      assert.deepEqual(result.receipt.analysis.decisions, []);
    } else {
      await assert.rejects(workflow.prepareIntake({text}), {code:'WORKFLOW_COORDINATOR_INCOMPLETE', message:/quote correction/i});
    }
    assert.equal(turns.length, 4);
    assert.equal(extractions, 3);
  });
}

test('v3 pauses directly on a validated required choice, retaining the entire submission for later analysis',async t=>{
  const text=original+'\nKeep the complete history of returned loans.\nShow the member name.';
  const {workflow,turns}=preparationScript(t,(board,index)=>index===1
    ? ['extract_obligations',{clauseIds:[board.clauseDirectory[0].clauseId]}]
    : ['emit_clarification',{gapIds:[question.id]}],packet=>{
      assert.equal(packet.evidence.sources[0].text,text);
      return {gaps:[question,{...question,id:'gap.other',question:'Should history be printable?',required:false}]};
    },'workflow-v3');
  const result=await workflow.prepareIntake({text});
  assert.deepEqual(result.questions.map(q=>q.id),[question.id]);
  assert.ok(turns[0].clauseDirectory.length>1);
  assert.equal(turns.length,1);
  assert.equal(result.receipt.approvalGranted,false);
});

test('v3 compares distant optional and required clauses together first without inventing a choice',async t=>{
  const text='Archive of the signed return receipt is optional.\nShow all loans.\nEach library must keep an archive of the signed return receipt.';
  let selected;
  const {workflow,turns}=preparationScript(t,(board,index)=>index===1
    ? ['extract_obligations',{clauseIds:[board.clauseDirectory[0].clauseId]}]
    : ['emit_clarification',{gapIds:[question.id]}],packet=>{
      selected=packet.evidence.clauses.map(c=>text.slice(c.start,c.end));
      return {gaps:[question]};
    },'workflow-v3');
  const result=await workflow.prepareIntake({text});
  assert.deepEqual(selected,[text.split('\n')[0],text.split('\n')[2]]);
  assert.deepEqual(result.questions.map(q=>q.id),[question.id]);assert.equal(turns.length,0);
});

test('workflow-v3 records a requested attachment as an independent check source despite unrelated extraction text',async t=>{
  const f=scriptedWorkflow(t,['extract_obligations'],{mode:'workflow-v3'});
  const rule='学生提交的留言要老师审核通过，其他同学才能看到。';
  const prepared=await f.workflow('material.approval').prepareIntake({text:'请按附件做班级留言。',materials:[{id:'source.policy',name:'说明',text:rule}]});
  assert.deepEqual(prepared.receipt.businessBasis.map(c=>c.kind),['hiddenBefore','visibleAfter']);
  assert.ok(prepared.receipt.businessBasis.every(c=>c.sourceId==='source.policy'&&c.origin==='imported'&&rule.slice(c.start,c.end)===rule));
  assert.equal(prepared.receipt.approvalGranted,false);
});
