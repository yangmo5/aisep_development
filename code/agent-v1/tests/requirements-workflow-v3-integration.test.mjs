import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {startServer} from '../server/index.mjs';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {readSourceBundle} from '../server/requirements/space/hci/conversation-sources.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {readPrototypeComparison} from '../server/requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {verifyRequirementsRelease} from '../server/requirements/space/requirements-release.mjs';
import {readDevelopmentInput} from '../server/engine2/requirements-package-adapter.mjs';
import {createTempDir, removeTempDir, httpJson, waitFor, createFakeModel, toolCall} from './helpers.mjs';
import {libraryConversationDraft} from './fixtures/space/library-conversation-draft.mjs';
import {withLibraryTrajectoryExpectations} from './helpers/library-trajectory-expectations.mjs';

const original = '  做一个图书借阅系统。  ';
const answers = [
  {questionId: 'scope', text: '  从借阅到归还，预约不在一期。  '},
  {questionId: 'access', text: '读者可以登记借阅和归还。'},
  {questionId: 'rules', text: '每本书最多同时借 3 本，超过上限怎么处理还没定。'},
];
const questions = [
  {id: 'scope', question: 'Which borrowing workflow is in scope?', reason: 'The request leaves the first version scope unspecified.',
    kind: 'user-fact', required: true, options: [
      {id: 'core', label: 'Core lending', text: 'Cover borrowing through return.'},
      {id: 'reservations', label: 'Include reservations', text: 'Cover borrowing, return and reservations.'},
    ]},
  {id: 'access', question: 'Who records borrowing and return?', reason: 'The request does not identify the actor.',
    kind: 'user-fact', required: true, options: [
      {id: 'reader', label: 'Readers', text: 'Readers record borrowing and return.'},
      {id: 'librarian', label: 'Librarians', text: 'Librarians record borrowing and return.'},
    ]},
  {id: 'rules', question: 'Which borrowing limits apply?', reason: 'The request does not specify the borrowing policy.',
    kind: 'user-fact', required: true, options: [
      {id: 'bounded', label: 'Bounded lending', text: 'Limit simultaneous borrowing to three copies per title.'},
      {id: 'unbounded', label: 'No quantity limit', text: 'Allow borrowing any available quantity.'},
    ]},
];
const selection = {provider: 'test', model: 'script', reasoningEffort: 'off'};
const holeId = 'hole.borrowLimit';
const feedback = 'Reject borrowing above the three-copy limit.';
const rejectedFeedback = 'Allow a librarian to approve loans above the three-copy limit.';
const missingApproval = {code: 'MISSING_APPROVAL', message: 'The borrowing action omits the requested librarian approval.',
  objectIds: ['action.book.borrow'], sourceQuote: rejectedFeedback};
const optionId = 'alt.borrow-limit.limit-enforce';
const clauseId = ({sourceId, start, end}) => `clause.${sourceId}.${start}.${end}`;
const native = withLibraryTrajectoryExpectations(libraryConversationDraft({withIntake: true}));
const behaviorUnit = 'unit.loans';
const propertyUnit = 'unit.loanScenarios';

function declarations(evidence) {
  const {actions, scenarios, invariants, ...metadata} = structuredClone(native);
  const clauseIds = evidence.clauses.map(clauseId);
  assert.equal(clauseIds.length, 4);
  return {schema: 'aisep-requirements-modeling-declarations/1', draft: {...metadata, actions: [], queries: [], scenarios: [], invariants: []},
    units: [{id: behaviorUnit, actionIds: actions.map(item => item.id), queryIds: [], clauseIds, dependsOn: []}],
    propertyUnits: [{id: propertyUnit, scenarioIds: scenarios.map(item => item.id), invariantIds: [], clauseIds}]};
}

function behavior(declared) {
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
  return {schema: 'aisep-requirements-modeling-unit/1', unitId: behaviorUnit, declarationsHash: canonicalHash(declared), nodes,
    actions: native.actions.map((item, index) => ({...item, guard: index === 0 ? 'canBorrow' : 'canReturn',
      effects: item.effects.map((effect, field) => ({...effect, expr: (index === 0
        ? ['stockAfterBorrow', 'borrowedAfterBorrow'] : ['stockAfterReturn', 'borrowedAfterReturn'])[field]}))})),
    queries: [], scenarios: [], invariants: []};
}

function deterministicModel({onAudit, rejectDraft = false} = {}) {
  const program = {
    intake: ['delegate', 'emit_clarification'],
    draft: ['extract_obligations', 'design_domain_schema', 'model_behavior_units', 'synthesize_properties',
      'run_formal_verifier', ...(rejectDraft ? ['report_blocked'] : [])],
    feedback: ['extract_obligations', 'extract_obligations'],
  };
  const extracted = [], audited = [];
  let calls = 0, declared, failure;
  const toolCalls = (...assignments) => ({content: '', toolCalls: assignments.map(([name, args], index) => ({
    id: `call_${calls}_${index}`, name, arguments: JSON.stringify(args)}))});
  const reply = value => ({content: JSON.stringify(value), toolCalls: []});
  function respond(messages, tools) {
    if (tools.length) {
      const board = JSON.parse(messages[1].content);
      const {agent} = board.orchestration;
      const results = messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
      assert.ok(results.every(result => result.ok), JSON.stringify(results));
      const extract = {clauseIds: board.clauseDirectory.map(item => item.clauseId)};
      if (agent.parentId !== null) {
        assert.equal(agent.role, 'extractor');
        return toolCalls(['extract_obligations', extract], ['complete_delegation', {result: 'Source extraction completed.'}]);
      }
      const name = program[board.request.intent].shift();
      assert.ok(tools.some(tool => tool.function.name === name), `Unexpected ${board.request.intent} coordinator tool: ${name}`);
      const args = {
        report_blocked: {reasonCode: 'TEST_REJECTED', summary: 'The draft needs a repair.'},
        delegate: {role: 'extractor', goal: 'Inspect the exact initial request and identify required clarification.'},
        extract_obligations: extract,
        emit_clarification: {gapIds: questions.map(question => question.id)},
        model_behavior_units: {units: [{unitId: behaviorUnit}]},
        synthesize_properties: {unitId: propertyUnit},
      };
      return toolCalls([name, args[name] ?? {}]);
    }
    const content = messages.at(-1).content;
    if (content.startsWith('Current scoped requirement facts and user feedback')) {
      return reply({route: 'decision', holeId, value: optionId,
        rationale: 'The user requests enforcement of the borrowing limit.', confidence: 'high'});
    }
    const packet = JSON.parse(content);
    if (packet.verification) {
      audited.push(packet);
      onAudit?.();
      if (rejectDraft) return reply({ok: false, findings: [{...missingApproval, sourceQuote: answers[2].text.trim()}], suggestions: []});
      if (packet.evidence.sources.some(source => source.kind === 'feedback' && source.text === rejectedFeedback)) {
        return reply({ok: false, findings: [missingApproval], suggestions: []});
      }
      return reply({ok: true, findings: [], suggestions: []});
    }
    if (packet.plan) return reply({schema: 'aisep-requirements-modeling-unit/1', unitId: propertyUnit,
      declarationsHash: canonicalHash(declared), nodes: [], actions: [], queries: [], scenarios: native.scenarios, invariants: []});
    if (packet.unitId) return reply(behavior(packet.declarations));
    if (Array.isArray(packet.obligations)) {
      declared = declarations(packet.evidence);
      return reply(declared);
    }
    extracted.push(packet.evidence);
    const sparse = packet.evidence.sources.length === 1 && packet.evidence.sources[0].text === original;
    return reply({obligations: sparse ? [] : packet.evidence.clauses.map((item, index) => ({id: `obligation.loan.${index}`,
      clauseIds: [clauseId(item)], kind: 'behavior', actors: ['Readers'], summary: 'Respect the loan operations and referenced policy.',
      constraint: 'Use the stated scope and lending limit.',
      sourceQuote: packet.evidence.sources.find(source => source.id === item.sourceId).text.slice(item.start, item.end)})),
      gaps: sparse ? questions : [], knowledgeQuestions: [], decisions: [],
      clauseStatuses: packet.evidence.clauses.map(item => ({clauseId: clauseId(item), status: sparse ? 'ambiguous' : 'covered'}))});
  }
  const modelClient = {defaultSelection: selection, async chat(messages, tools = []) {
    calls++;
    try {
      return {...respond(messages, tools), provider: selection.provider, model: selection.model,
        usage: {prompt_tokens: 20, completion_tokens: 20, total_tokens: 40}};
    } catch (error) {
      failure ??= error;
      throw error;
    }
  }};
  return {modelClient, extracted, audited, calls: () => calls,
    explain: result => failure?.stack ?? JSON.stringify(result), remaining: () => structuredClone(program)};
}

async function serverFixture(t, modelOptions) {
  const dataRoot = createTempDir('requirements-workflow-v3-http-');
  const model = deterministicModel(modelOptions);
  const options = {dataRoot, env: {}, loadEnv: false, enableTitleGeneration: false,
    canonicalNarrative: true, modelClient: model.modelClient,
    requirementsWorkflow: {mode: 'workflow-v3', limits: {maxCalls: 40}}};
  let app = await startServer(options);
  t.after(async () => {try {await app.close();} finally {removeTempDir(dataRoot);}});
  const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Library workflow V3'}});
  assert.equal(created.status, 200, created.text);
  const projectId = created.json.project.id;
  const base = `/api/projects/${projectId}/requirement-space`;
  const http = (endpoint, body) => httpJson(app.baseUrl, endpoint, body === undefined ? {} : {method: 'POST', body});
  const get = async endpoint => {
    const response = await http(endpoint);
    assert.equal(response.status, 200, response.text);
    return response.json;
  };
  const post = body => http(base + '/conversation', body);
  return {projectId, projectDir: app.store.projectDir(projectId), base, get, http, post, model,
    readRun: runId => app.store.readRun(projectId,runId),
    async restart(buildModel) {
      await app.close();
      if (buildModel) Object.assign(options,{engine:'v2',modelClient:buildModel});
      app = await startServer(options);
    }};
}

function assertTrace(run) {
  const {events} = run;
  assert.deepEqual(events.map(event => event.seq), events.map((_, index) => index + 1));
  assert.equal(events[0].type, 'agent.started');
  assert.equal(events[0].parentId, null);
  assert.equal(events.at(-1).type, 'agent.finished');
  assert.equal(events.at(-1).agentId, events[0].agentId);
  assert.equal(events.at(-1).status, 'completed');
  for (const delegation of events.filter(event => event.type === 'agent.delegated')) {
    const started = events.find(event => event.type === 'agent.started' && event.agentId === delegation.childId);
    const finished = events.find(event => event.type === 'agent.finished' && event.agentId === delegation.childId);
    assert.equal(started.parentId, delegation.agentId);
    assert.equal(finished.parentId, delegation.agentId);
    assert.equal(finished.status, 'completed');
    assert.ok(delegation.seq < started.seq && started.seq < finished.seq);
  }
}

async function assertProjection(f, identity, sourceBundleHash) {
  const calls = f.model.calls();
  const workbench = await f.get(f.base + '/workbench');
  const dsl = await f.get(f.base + '/dsl');
  const knowledge = await f.get(f.base + '/knowledge');
  assert.equal(workbench.understanding.basis.projectId, f.projectId);
  assert.deepEqual(workbench.understanding.basis.working, {revision: identity.revision, hash: identity.hash});
  assert.equal(workbench.understanding.basis.sourceBundleHash, sourceBundleHash);
  assert.equal(workbench.prototype.workingHash, identity.hash);
  assert.equal(workbench.space.workingHash, identity.hash);
  assert.deepEqual(dsl.working, identity);
  assert.equal(knowledge.baseline.revision, identity.revision);
  assert.equal(knowledge.baseline.hash, identity.hash);
  assert.deepEqual(knowledge.relationOptions.queries, []);
  assert.equal(f.model.calls(), calls);
}

function independentReleaseContract(space) {
  const borrow = 'action.book.borrow', returnBook = 'action.book.return';
  const sourceRefs = ['source.user.1', 'source.user.intakeAnswers'];
  const acceptanceId = 'acceptance.library.borrow-return';
  const limitId = 'acceptance.library.limit';
  const acceptance = [
    {id: acceptanceId, text: 'Readers can borrow three books and return one, updating available and borrowed counts.',
      sourceRefs, scenarioIds: []},
    {id: limitId, text: 'Borrowing above the total three-copy limit is denied without changing book counts or the flag.',
      sourceRefs: ['source.user.intakeAnswers'], scenarioIds: []},
  ];
  const firstBorrow = 'release-step.library.borrow', excessBorrow = 'release-step.library.excess', giveBack = 'release-step.library.return';
  const mapping = (slot, objectId, path, acceptanceIds, observationIds) => ({slot, targetKind: 'command', objectId, path, acceptanceIds, observationIds});
  const allowedBehavior = [mapping('writes', borrow, '/effects/0', [acceptanceId], [firstBorrow]),
    mapping('writes', returnBook, '/effects/0', [acceptanceId], [giveBack])];
  const policyMapping = [mapping('exceptions', borrow, '/guard', [limitId], [excessBorrow])];
  const semanticPlans = space.sourceLedger.obligations.map(obligation => {
    const clause = space.sourceLedger.clauses.find(item => item.id === obligation.clauseId);
    const source = space.sources.find(item => item.id === clause.sourceIds[0]);
    const start = source.text.indexOf(clause.text);
    assert.ok(start >= 0);
    const span = {sourceId: source.id, start, end: start + clause.text.length, text: clause.text};
    const policy = obligation.kind === 'policy';
    const mappings = policy ? policyMapping : allowedBehavior;
    return {schema: 'aisep-rdl-semantic-plan/1', id: `plan.${obligation.id}`, obligationIds: [obligation.id], sourceSpans: [span],
      actorIds: ['role.reader'], operationId: policy ? borrow : null,
      slots: Object.fromEntries(['allows', 'writes', 'preserves', 'observes', 'exceptions'].map(slot =>
        [slot, mappings.some(item => item.slot === slot) ? [{text: clause.text, sourceSpans: [span], interpretationIds: []}] : []])), mappings};
  });
  const state = (stock, borrowed) => ({'field.book.stock': stock, 'field.book.borrowed': borrowed, 'field.book.overLimit': false});
  const scenario = {schema: 'aisep-rdl-scenario/2', id: 'scenario.release.library.borrow-limit-and-return',
    name: 'Borrow up to the limit, reject an excessive loan, then return one copy',
    sourceRefs, acceptanceIds: [acceptanceId, limitId], initialWorld: state(5, 0), steps: [
      {id: firstBorrow, kind: 'command', actionId: borrow, actorRoles: ['role.reader'], input: {'borrow.quantity': 3},
        expect: {status: 'allowed', state: state(2, 3), reasonCodes: []}},
      {id: excessBorrow, kind: 'command', actionId: borrow, actorRoles: ['role.reader'], input: {'borrow.quantity': 2},
        expect: {status: 'denied', state: state(2, 3), reasonCodes: ['GUARD_DENIED']}},
      {id: giveBack, kind: 'command', actionId: returnBook, actorRoles: ['role.reader'], input: {'return.quantity': 1},
        expect: {status: 'allowed', state: state(3, 2), reasonCodes: []}},
    ]};
  const commandForm = (id, actionId, inputFieldId) => ({schema: 'aisep-rdl-presentation-binding/1', id,
    kind: 'command-form', controlId: `control.${id}`, targetObjectId: actionId, actionId, queryId: null,
    inputFields: [{controlId: `control.${inputFieldId}`, inputFieldId, control: 'number'}],
    resultFields: [], columnFieldIds: [], messageEntries: []});
  const handoff = {
    capabilityIds: ['capability.book.borrow', 'capability.book.return'],
    capabilityBindings: {'capability.book.borrow': [borrow], 'capability.book.return': [returnBook]},
    sourceInputText: [original, ...answers.map(answer => answer.text)].join('\n'),
    specification: {semanticPlans, scenarios: [scenario], presentationBindings: [
      commandForm('bind.library.borrow', borrow, 'borrow.quantity'), commandForm('bind.library.return', returnBook, 'return.quantity')],
    qualityMeasurements: [], provenance: {schema: 'aisep-rdl-provenance/1', obligations: null, interpretations: [], sourceRelations: []}},
  };
  return {acceptance, handoff};
}
test('V3 HTTP intake, trial, scoped adoption and independent release preserve source and version identity through restart and Studio publication', async t => {
  const f = await serverFixture(t);
  const submitted = {requestId: 'v3.initial', intent: 'requirements', text: original, useTemplateDefaults: false};
  const initial = await f.post(submitted);
  assert.equal(initial.status, 200, f.model.explain(initial.json));
  const intake = initial.json.turn;
  assert.equal(intake.status, 'intake-clarification', f.model.explain(intake.result));
  assert.deepEqual(intake.result.intake.questions.map(question => question.id), questions.map(question => question.id));
  assert.equal(intake.workflowAnalysis.approvalGranted, false);
  assert.equal(readSpaceRecord(f.projectDir), null);
  assert.equal(intake.orchestrationAvailable, true);
  const intakeUrl = `${f.base}/conversation/${intake.requestId}/orchestration`;
  const intakeTrace = await f.get(intakeUrl);
  assert.equal(intakeTrace.schema, 'aisep-conversation-orchestration/1');
  assert.equal(intakeTrace.projectId, f.projectId);
  assert.equal(intakeTrace.requestId, intake.requestId);
  assert.equal(intakeTrace.runs.length, 1);
  const [intakeRun] = intakeTrace.runs;
  assert.equal(intakeRun.stage, 'intake');
  assert.equal(intakeRun.inputWorking, null);
  assert.equal(intakeRun.outputWorking, null);
  assertTrace(intakeRun);
  assert.ok(intakeRun.events.some(event => event.type === 'agent.delegated' && event.childRole === 'extractor'));

  const submission = {requestId: 'v3.confirm', intent: 'confirm-intake', intakeRequestId: intake.requestId,
    intakeHash: intake.result.intake.hash, answers};
  const beforeConfirm = f.model.calls();
  const stale = await f.post({...submission, requestId: 'v3.stale-intake', intakeHash: '0'.repeat(64)});
  assert.equal(stale.status, 409, stale.text);
  assert.equal(f.model.calls(), beforeConfirm);
  assert.equal(readSpaceRecord(f.projectDir), null);
  const generated = await f.post(submission);
  assert.equal(generated.status, 200, f.model.explain(generated.json));
  const turn = generated.json.turn;
  assert.equal(turn.status, 'prototype', f.model.explain(turn.result));
  assert.deepEqual(turn.answers, answers);
  assert.equal(turn.intakeRequestId, intake.requestId);
  assert.equal(turn.workflowReview.ok, true);
  assert.equal(turn.workflowReview.validation.ok, true);
  assert.equal(turn.workflowReview.approvalGranted, false);
  assert.equal(turn.orchestrationAvailable, true);
  const space = readSpaceRecord(f.projectDir).space;
  const identity = workingIdentity(space);
  assert.equal(space.holes.find(hole => hole.id === holeId).resolution?.value ?? null, null);
  const bundle = readSourceBundle(f.projectDir, turn.result.sourceBundle.hash,
    {expectedProjectId: f.projectId, expectedRequestId: turn.requestId});
  assert.deepEqual(bundle.userMessages, [{id: 'source.user.1', text: original},
    {id: 'source.user.intakeAnswers', text: answers.map(answer => answer.text).join('\n')}]);
  assert.deepEqual(space.sourceLedger.clauses.map(clause => clause.text), [
    '做一个图书借阅系统。', '从借阅到归还，预约不在一期。', '读者可以登记借阅和归还。',
    '每本书最多同时借 3 本，超过上限怎么处理还没定。',
  ]);
  for (const source of bundle.userMessages) {
    assert.equal(space.sources.find(item => item.id === source.id).text, source.text);
  }
  assert.deepEqual(f.model.extracted[1].sources.map(({id, text}) => ({id, text})), bundle.userMessages);
  await assertProjection(f, identity, bundle.hash);
  const generatedUrl = `${f.base}/conversation/${turn.requestId}/orchestration`;
  const generatedTrace = await f.get(generatedUrl);
  const draftRun = generatedTrace.runs.find(run => run.stage === 'draft');
  assert.equal(draftRun.status, 'verified');
  assert.equal(draftRun.inputWorking, null);
  assert.deepEqual(draftRun.outputWorking, identity);
  assertTrace(draftRun);
  const gates = draftRun.events.filter(e => e.type === 'tool.finished').slice(-3);
  assert.deepEqual(gates.map(e => [e.tool, e.ok]), [['run_formal_verifier', true],
    ['audit_semantic_grounding', true], ['submit_verified_candidate', true]]);
  assert.equal(f.model.audited.length, 1);
  const beforeReplay = f.model.calls();
  assert.deepEqual((await f.post(submission)).json, generated.json);
  assert.equal(f.model.calls(), beforeReplay);
  await f.restart();
  assert.deepEqual((await f.post(submission)).json, generated.json);
  assert.deepEqual(await f.get(intakeUrl), intakeTrace);
  assert.deepEqual(await f.get(generatedUrl), generatedTrace);
  assert.equal(f.model.calls(), beforeReplay);
  const trialUrl = f.base + '/trials';
  const trial = await f.get(trialUrl);
  assert.deepEqual(trial.working, identity);
  assert.ok(trial.provisional.some(item => item.id === holeId));
  const beforeTrial = f.model.calls();
  const command = {kind: 'command', requestId: 'v3.trial.borrow', actionId: 'action.book.borrow', roleId: 'role.reader',
    input: {'borrow.quantity': 1}, version: trial.version, expectedRevision: trial.revision};
  const trialResult = await f.http(trialUrl, command);
  assert.equal(trialResult.status, 200, trialResult.text);
  const trialAfter = trialResult.json;
  assert.equal(trialAfter.last.status, 'allowed');
  assert.notEqual(trialAfter.worldHash, trial.worldHash);
  assert.equal(trialAfter.last.before, trial.worldHash);
  assert.equal(trialAfter.last.after, trialAfter.worldHash);
  const facts = Object.fromEntries(trialAfter.facts.map(({id, value}) => [id, value]));
  assert.deepEqual(facts, {'field.book.stock': 4, 'field.book.borrowed': 1, 'field.book.overLimit': false});
  assert.equal(trialAfter.revision, trial.revision + 1);
  assert.deepEqual(trialAfter.working, identity);
  const staleTrial = await f.http(trialUrl, {...command, requestId: 'v3.trial.stale'});
  assert.equal(staleTrial.status, 409, staleTrial.text);
  assert.equal(staleTrial.json.error, 'TRIAL_STALE');
  assert.deepEqual(await f.get(trialUrl), trialAfter);
  assert.deepEqual(workingIdentity(readSpaceRecord(f.projectDir).space), identity);
  assert.equal(f.model.calls(), beforeTrial);

  const submittedFeedback = {requestId: 'v3.feedback', intent: 'feedback', text: feedback,
    reference: {projectId: f.projectId, objectKind: 'hole', objectId: holeId,
      workingRevision: identity.revision, workingHash: identity.hash}};
  const rejectedRequest = {...submittedFeedback, requestId: 'v3.rejected-feedback', text: rejectedFeedback};
  const rejection = await f.post(rejectedRequest);
  assert.equal(rejection.status, 200, f.model.explain(rejection.json));
  const rejectedTurn = rejection.json.turn;
  assert.equal(rejectedTurn.status, 'blocked', f.model.explain(rejectedTurn.result));
  assert.equal(rejectedTurn.result.code, 'WORKFLOW_REVIEW_REJECTED');
  assert.deepEqual(rejectedTurn.result.diagnostics, [missingApproval]);
  assert.equal(rejectedTurn.orchestrationAvailable, true);
  assert.deepEqual(workingIdentity(readSpaceRecord(f.projectDir).space), identity);
  assert.equal(readPrototypeComparison(f.projectDir, rejectedRequest.requestId), null);
  const rejectedUrl = `${f.base}/conversation/${rejectedRequest.requestId}/orchestration`;
  const rejectedTrace = await f.get(rejectedUrl);
  assert.deepEqual(rejectedTrace.runs.map(run => run.stage), ['feedback', 'review']);
  const [, rejectedReview] = rejectedTrace.runs;
  assert.equal(rejectedReview.status, 'failed');
  assert.deepEqual(rejectedReview.inputWorking, identity);
  assert.equal(rejectedReview.outputWorking, null);
  assert.equal(rejectedReview.events.at(-1).type, 'agent.finished');
  assert.equal(rejectedReview.events.at(-1).status, 'failed');
  assert.equal(rejectedReview.events.at(-1).errorCode, 'WORKFLOW_REVIEW_REJECTED');

  const proposed = await f.post(submittedFeedback);
  assert.equal(proposed.status, 200, f.model.explain(proposed.json));
  const candidate = proposed.json.turn;
  assert.equal(candidate.status, 'candidate', f.model.explain(candidate.result));
  assert.equal(candidate.workflowReview.approvalGranted, false);
  assert.equal(candidate.orchestrationAvailable, true);
  const comparison = readPrototypeComparison(f.projectDir, candidate.requestId);
  assert.deepEqual(workingIdentity(comparison.old), identity);
  assert.notEqual(workingIdentity(comparison.new).hash, identity.hash);
  assert.equal(comparison.new.holes.find(hole => hole.id === holeId).resolution.value, optionId);
  assert.deepEqual(workingIdentity(readSpaceRecord(f.projectDir).space), identity);
  await assertProjection(f, identity, bundle.hash);
  assert.deepEqual(f.model.audited.map(packet => packet.evidence.sources
    .filter(source => source.kind === 'feedback').map(source => source.text)), [[], [rejectedFeedback], [feedback]]);
  const feedbackUrl = `${f.base}/conversation/${candidate.requestId}/orchestration`;
  const feedbackTrace = await f.get(feedbackUrl);
  assert.deepEqual(feedbackTrace.runs.map(run => run.stage), ['feedback', 'review']);
  for (const run of feedbackTrace.runs) {
    assertTrace(run);
    assert.deepEqual(run.inputWorking, identity);
    assert.equal(run.outputWorking, null);
  }
  const beforeAdopt = f.model.calls();
  const deniedAdoption = await f.post({requestId: 'v3.rejected-adopt', intent: 'adopt',
    candidateId: rejectedRequest.requestId, text: 'Apply these changes.'});
  assert.equal(deniedAdoption.status, 200, deniedAdoption.text);
  assert.equal(deniedAdoption.json.turn.status, 'blocked', deniedAdoption.text);
  assert.equal(deniedAdoption.json.turn.result.code, 'CONVERSATION_ADOPTION_AMBIGUOUS');
  assert.deepEqual(workingIdentity(readSpaceRecord(f.projectDir).space), identity);
  assert.equal(f.model.calls(), beforeAdopt);
  const adoption = await f.post({requestId: 'v3.adopt', intent: 'adopt', candidateId: candidate.requestId, text: 'Apply these changes.'});
  assert.equal(adoption.status, 200, adoption.text);
  assert.equal(adoption.json.turn.status, 'adopted', adoption.text);
  const adopted = readSpaceRecord(f.projectDir).space;
  const adoptedIdentity = workingIdentity(adopted);
  assert.notEqual(adoptedIdentity.hash, identity.hash);
  assert.ok(adoptedIdentity.revision > identity.revision);
  assert.equal(adopted.holes.find(hole => hole.id === holeId).status, 'resolved');
  assert.equal(adopted.holes.find(hole => hole.id === holeId).resolution.value, optionId);
  const staleFeedback = await f.post({...submittedFeedback, requestId: 'v3.stale-feedback'});
  assert.equal(staleFeedback.status, 200, staleFeedback.text);
  assert.equal(staleFeedback.json.turn.status, 'clarification');
  assert.equal(staleFeedback.json.turn.result.clarification.code, 'FEEDBACK_REFERENCE_STALE');
  assert.deepEqual(workingIdentity(readSpaceRecord(f.projectDir).space), adoptedIdentity);
  assert.equal(f.model.calls(), beforeAdopt);
  assert.deepEqual(f.model.remaining(), {intake: [], draft: [], feedback: []});
  await f.restart();
  assert.deepEqual(await f.get(feedbackUrl), feedbackTrace);
  assert.deepEqual(await f.get(rejectedUrl), rejectedTrace);
  await assertProjection(f, adoptedIdentity, bundle.hash);

  // Author independent acceptance after the user's policy adoption, then confirm the same reviewed working version.
  const releases = f.base + '/releases';
  const lifecycle = `/api/projects/${f.projectId}/lifecycle`;
  const beforeRelease = f.model.calls();
  const {acceptance, handoff} = independentReleaseContract(adopted);
  const pinnedAdopted = {workingRevision: adoptedIdentity.revision, workingHash: adoptedIdentity.hash};
  const savedAcceptance = await f.http(releases, {action: 'set-acceptance', ...pinnedAdopted, acceptance, reviewedAcceptance: true});
  assert.equal(savedAcceptance.status, 200, savedAcceptance.text);
  assert.equal(savedAcceptance.json.ok, true, savedAcceptance.text);
  const releaseWorking = savedAcceptance.json.working;
  const expected = {workingRevision: releaseWorking.revision, workingHash: releaseWorking.hash};
  assert.deepEqual(workingIdentity(readSpaceRecord(f.projectDir).space), releaseWorking);
  assert.notEqual(releaseWorking.hash, adoptedIdentity.hash);
  const summary = await f.http(releases, {action: 'review-summary', ...expected, ...handoff});
  assert.equal(summary.status, 200, summary.text);
  assert.equal(summary.json.ok, true, summary.text);
  assert.deepEqual(summary.json.working, releaseWorking);
  assert.equal(summary.json.sources.length, 4);
  const deniedCapture = await f.http(releases, {action: 'capture-review', ...expected, ...handoff});
  assert.equal(deniedCapture.status, 200, deniedCapture.text);
  assert.equal(deniedCapture.json.ok, false, deniedCapture.text);
  assert.ok(deniedCapture.json.blockers.some(item => item.code === 'RELEASE_SOURCE_REVIEW_REQUIRED'), deniedCapture.text);
  const {basisHash, rows} = summary.json.expectations;
  const reviewedStep = rows.find(row => row.stepId === 'release-step.library.excess');
  assert.equal(reviewedStep.basis.origin, 'model_draft');
  assert.equal(reviewedStep.reviewable, true);
  assert.deepEqual(reviewedStep.basis.actorRoles, ['role.reader']);
  assert.equal(reviewedStep.basis.expected.state['field.book.stock'], 2);
  const expectationReview = {basisHash, stepIds: [reviewedStep.stepId]};
  const changed = structuredClone(handoff);
  changed.specification.scenarios[0].steps[1].expect.state['field.book.stock'] = 1;
  const staleReview = await f.http(releases, {action:'capture-review', ...expected, ...changed, expectationReview});
  assert.equal(staleReview.status, 409, staleReview.text);
  assert.equal(staleReview.json.error, 'REQUIREMENTS_EXPECTATION_REVIEW_STALE');
  const captured = await f.http(releases, {action: 'capture-review', ...expected, ...handoff,
    expectationReview,
    sourceReviewBasisHash: summary.json.basisHash,
    reviewed: summary.json.sources.map(item => ({obligationId: item.id, disposition: 'confirmed'}))});
  assert.equal(captured.status, 200, captured.text);
  assert.equal(captured.json.ok, true, captured.text);
  const excess = captured.json.expectations.rows.find(row => row.stepId === reviewedStep.stepId);
  assert.equal(excess.basis.origin, 'user_confirmed');
  assert.equal(excess.prototype.status, 'passed');
  assert.equal(excess.prototype.observation.status, 'denied');
  assert.deepEqual(excess.prototype.observation.changedFields, []);
  assert.equal(captured.json.expectations.rows[0].prototype.status, 'missing');
  const confirmation = {action: 'confirm', requestId: 'v3.release', ...expected,
    contractHash: captured.json.hash, capabilityIds: handoff.capabilityIds, confirmed: true};
  const released = await f.http(releases, confirmation);
  assert.equal(released.status, 200, released.text);
  assert.equal(released.json.ok, true, released.text);
  const baselineId = released.json.confirmation.id;
  const releaseHash = released.json.hash;
  const frozenReview = await f.get(`${releases}/${baselineId}/expectations`);
  assert.equal(frozenReview.releaseHash, releaseHash);
  assert.equal(frozenReview.contractHash, captured.json.hash);
  assert.equal(frozenReview.review.rows[1].prototype.status, 'passed');
  const downloaded = await f.get(`${releases}/${baselineId}`);
  assert.equal(verifyRequirementsRelease(downloaded, {expectedHash: releaseHash, expectedBaselineId: baselineId}).valid, true);
  assert.equal(downloaded.confirmation.workingHash, releaseWorking.hash);
  const beforeHandoff = await f.get(lifecycle);
  assert.equal(beforeHandoff.requirements.confirmedRelease.baselineId, baselineId);
  assert.equal(beforeHandoff.requirements.adoptedRelease, null);
  assert.equal(beforeHandoff.permittedActions.start, false);
  const adoptedRelease = await f.http(`${releases}/${baselineId}/adopt`, {...expected, confirmed: true, releaseHash});
  assert.equal(adoptedRelease.status, 200, adoptedRelease.text);
  const development = readDevelopmentInput(f.projectDir).input;
  assert.equal(development.packageIdentity.baselineId, baselineId);
  assert.equal(development.packageIdentity.releaseHash, releaseHash);
  assert.equal(development.packageIdentity.verifiedPins.workingHash, releaseWorking.hash);
  assert.equal(development.claims.businessAcceptance, false);
  const planSource = {inputHash: development.inputHash, specHash: development.packageIdentity.specHash,
    verifiedPinsHash: development.packageIdentity.verifiedPinsHash, releaseHash, baselineId};
  const assertBuildReady = view => {
    assert.equal(view.interactionPhase, 'development');
    assert.equal(view.requirements.current, true);
    assert.equal(view.requirements.adoptedRelease.baselineId, baselineId);
    assert.equal(view.requirements.adoptedRelease.releaseHash, releaseHash);
    assert.equal(view.requirements.adoptedRelease.workingRevision, releaseWorking.revision);
    assert.equal(view.requirements.adoptedRelease.workingHash, releaseWorking.hash);
    assert.equal(view.requirements.adoptedRelease.current, true);
    assert.equal(view.development.current, true);
    assert.equal(view.development.inputHash, development.inputHash);
    assert.equal(view.permittedActions.start, true);
    assert.equal(view.permittedActions.deliver, false);
    assert.equal(view.development.taskGraph.schema, 'aisep-development-task-graph/1');
    assert.equal(view.development.taskGraph.current, true);
    assert.deepEqual(view.development.taskGraph.source, planSource);
    const plan = view.development.taskPlan;
    assert.equal(plan.schema, 'aisep-development-task-graph/2');
    assert.equal(plan.current, true);
    assert.deepEqual(plan.source, planSource);
    assert.equal(plan.executionScheduled, false);
    const actions = plan.nodes.filter(node => node.kind === 'action');
    assert.equal(actions.length, 2);
    assert.ok(actions.every(node => node.status === 'pending'));
    assert.equal(view.execution.activeRun, null);
    assert.equal(view.execution.latestRun, null);
  };
  const afterHandoff = await f.get(lifecycle);
  assertBuildReady(afterHandoff);
  await f.restart();
  const restarted = await f.get(lifecycle);
  assertBuildReady(restarted);
  assert.deepEqual(restarted.development.requirementEvidence, afterHandoff.development.requirementEvidence);
  const denied = restarted.development.requirementEvidence.find(item => item.stepId === reviewedStep.stepId);
  assert.equal(denied.prototype.status, 'passed');
  assert.equal(denied.external.status, 'missing');
  assert.equal(denied.binding.releaseHash, releaseHash);
  assert.equal(restarted.development.taskPlan.planHash, afterHandoff.development.taskPlan.planHash);
  assert.deepEqual(readDevelopmentInput(f.projectDir).input, development);
  assert.deepEqual(await f.get(`${releases}/${baselineId}`), downloaded);
  assert.deepEqual(await f.get(intakeUrl), intakeTrace);
  assert.deepEqual(await f.get(generatedUrl), generatedTrace);
  assert.deepEqual(await f.get(feedbackUrl), feedbackTrace);
  const {turns} = await f.get(f.base + '/conversation');
  for (const [requestId, status] of [[intake.requestId, 'intake-clarification'], [turn.requestId, 'prototype'], [candidate.requestId, 'candidate']]) {
    const saved = turns.find(item => item.requestId === requestId);
    assert.equal(saved.status, status);
    assert.equal(saved.orchestrationAvailable, true);
  }
  assert.equal(turns.find(item => item.requestId === adoption.json.turn.requestId).status, 'adopted');
  assert.equal(f.model.calls(), beforeRelease);

  // Continue the same project through the real v2 tool loop. Only the model's
  // proposed implementation and the human review actions are scripted.
  const service = `import fs from 'node:fs';
const file = key => process.argv[process.argv.indexOf(key) + 1];
const {id,world,input,actorRoles} = JSON.parse(fs.readFileSync(file('--input'),'utf8'));
const borrow = id === 'action.book.borrow';
if (!borrow && id !== 'action.book.return') throw Error('unknown command');
const n = input[borrow ? 'borrow.quantity' : 'return.quantity'];
const stock = world['field.book.stock'], borrowed = world['field.book.borrowed'];
const allowed = actorRoles.includes('role.reader') && Number.isInteger(n) && n > 0 &&
  (borrow ? n <= stock && borrowed + n <= 3 : n <= borrowed);
const delta = borrow ? n : -n;
const state = allowed ? {...world, 'field.book.stock':stock-delta, 'field.book.borrowed':borrowed+delta} : world;
fs.writeFileSync(file('--output'), JSON.stringify({status:allowed?'allowed':'denied',state,
  reasonCodes:allowed?[]:[actorRoles.includes('role.reader')?'GUARD_DENIED':'ROLE_DENIED']}));`;
  const servicePath = 'rdl/generated/business-service.mjs';
  const contract = {schema:'aisep-rdl-generated-contract/1',packageIdentity:development.packageIdentity,
    bindings:development.contractBindings.map(binding => ({...binding,bindingId:binding.id})), unimplemented:[],
    files:[{path:servicePath,sha256:createHash('sha256').update(service).digest('hex'),bytes:Buffer.byteLength(service)}]};
  const model = createFakeModel({script:[toolCall('write_plan',{fromDevelopmentInput:true}),
    toolCall('write_files',{files:[{path:servicePath,content:service},
      {path:'rdl/generated/generated-contract.json',content:JSON.stringify(contract)},
      {path:'index.html',content:'<!doctype html><html lang="en"><title>Library loans</title><body><h1>Library loans</h1></body></html>'}]}),
    toolCall('publish_preview'), {content:'Ready for review.'}]});
  await f.restart(model);
  const started = await f.http(`/api/projects/${f.projectId}/messages`,{text:'Build the adopted library.',expectedDevelopmentInputHash:development.inputHash});
  assert.equal(started.status,202,started.text);
  const runId = started.json.runId;
  await waitFor(() => f.readRun(runId).status !== 'running',{timeout:90000});
  const built = await f.get(lifecycle);
  const published = built.development.publication.published;
  assert.ok(published, JSON.stringify({latest:built.development.publication.latest,run:f.readRun(runId)}));
  assert.equal(published.runId,runId);
  assert.equal(published.planHash,restarted.development.taskPlan.planHash);
  assert.equal(published.source.releaseHash,releaseHash);
  assert.equal(published.buildHash,built.preview.buildHash);
  const result = built.development.requirementEvidence.find(item=>item.stepId === reviewedStep.stepId);
  assert.equal(result.binding.runId,runId);
  assert.equal(result.generated.status,'passed');
  assert.equal(result.generated.observation.status,'denied');
  assert.deepEqual(result.generated.observation.changedFields,[]);
  assert.equal(result.external.status,'missing');
  assert.equal(built.delivery.confirmed,false);
  const page = await f.http(built.preview.url);
  assert.equal(page.status,200);
  assert.match(page.text,/Library loans/);
  await f.restart();
  const restoredBuild = await f.get(lifecycle);
  assert.deepEqual(restoredBuild.development.publication.published,published);
  assert.equal(restoredBuild.permittedActions.deliver,true,JSON.stringify(restoredBuild.delivery.blockers));
  const confirmationResult = await f.http(`/api/projects/${f.projectId}/deliver-confirm`,{confirmedBy:'integration-test'});
  assert.equal(confirmationResult.status,200,confirmationResult.text);
  const delivered = await f.get(lifecycle);
  assert.equal(delivered.delivery.confirmed,true);
  assert.equal(delivered.interactionPhase,'delivered');
  assert.equal(delivered.development.requirementEvidence.find(item=>item.stepId === reviewedStep.stepId).external.status,'missing');
});


test('V3 draft revalidates and independently reaudits a changed native receipt once before installation', async t => {
  for (const driftCount of [1, 2]) {
    await t.test(driftCount === 1 ? 'stable after recovery' : 'receipt changes again', async attempt => {
      const readFileSync = fs.readFileSync;
      const implementationFile = fileURLToPath(new URL('../server/requirements/identity.mjs', import.meta.url));
      let implementationEpoch = 0;
      // Model a live implementation change while the independent audit is in flight without editing shared files.
      attempt.mock.method(fs, 'readFileSync', (file, ...options) => {
        const content = readFileSync(file, ...options);
        return file === implementationFile && options.length === 0 && implementationEpoch > 0
          ? Buffer.concat([content, Buffer.from(`\n// Implementation epoch ${implementationEpoch}\n`)]) : content;
      });
      const f = await serverFixture(attempt, {onAudit() {
        if (implementationEpoch < driftCount) implementationEpoch++;
      }});
      const initial = await f.post({requestId: 'v3.receipt-intake', intent: 'requirements', text: original, useTemplateDefaults: false});
      assert.equal(initial.status, 200, f.model.explain(initial.json));
      const intake = initial.json.turn;
      assert.equal(intake.status, 'intake-clarification', f.model.explain(intake.result));
      const requestId = 'v3.receipt-draft';
      const generated = await f.post({requestId, intent: 'confirm-intake', intakeRequestId: intake.requestId,
        intakeHash: intake.result.intake.hash, answers});
      assert.equal(generated.status, 200, f.model.explain(generated.json));
      const {turn} = generated.json;
      const {runs} = await f.get(`${f.base}/conversation/${requestId}/orchestration`);
      const gateTools = ['run_formal_verifier', 'audit_semantic_grounding', 'submit_verified_candidate'];
      const draft = runs.find(run => run.stage === 'draft');
      const gateResults = draft.events.filter(event => event.type === 'tool.finished' && gateTools.includes(event.tool));
      assert.deepEqual(gateResults.map(({tool, ok}) => [tool, ok]), [
        ...gateTools.map((tool, index) => [tool, index < 2]),
        ...gateTools.map((tool, index) => [tool, index < 2 || driftCount === 1]),
      ]);
      const mismatch = 'WORKFLOW_PRESENTATION_VALIDATION_RECEIPT_MISMATCH';
      assert.equal(gateResults[2].errorCode, mismatch);
      assert.equal(f.model.audited.length, 2, 'Each changed native receipt needs a fresh model audit.');
      assert.equal(f.model.audited[0].verification.specificationHash, f.model.audited[1].verification.specificationHash);
      if (driftCount === 1) {
        assert.equal(turn.status, 'prototype', f.model.explain(turn.result));
        assert.equal(turn.workflowReview.ok, true);
        assert.equal(readSpaceRecord(f.projectDir).space.revision, 2);
      } else {
        assert.equal(gateResults.at(-1).errorCode, mismatch);
        assert.equal(turn.status, 'blocked', f.model.explain(turn.result));
        assert.ok(turn.result.blockers.some(blocker => blocker.code === mismatch), JSON.stringify(turn.result));
        assert.equal(readSpaceRecord(f.projectDir), null);
      }
    });
  }
});

test('V3 single verifier request stops at a failed independent audit and does not install a draft', async t => {
  const f = await serverFixture(t, {rejectDraft: true});
  const {json: {turn: intake}} = await f.post({requestId: 'v3.reject-intake', intent: 'requirements', text: original, useTemplateDefaults: false});
  const requestId = 'v3.reject-draft';
  const {json: {turn}} = await f.post({requestId, intent: 'confirm-intake', intakeRequestId: intake.requestId,
    intakeHash: intake.result.intake.hash, answers});
  const {runs} = await f.get(`${f.base}/conversation/${requestId}/orchestration`);
  const events = runs.find(run => run.stage === 'draft').events.filter(e => e.type === 'tool.finished');
  assert.equal(f.model.audited.length, 1);
  assert.ok(events.some(e => e.tool === 'audit_semantic_grounding'));
  assert.equal(events.some(e => e.tool === 'submit_verified_candidate'), false);
  assert.equal(events.at(-1).tool, 'report_blocked');
  assert.equal(turn.status, 'blocked');
  assert.equal(readSpaceRecord(f.projectDir), null);
});
