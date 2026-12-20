import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

import {startServer} from '../server/index.mjs';
import {registerFullcaseRequirements} from '../server/cases/phone-inspection/fullcase-requirements/conversation.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {createSpaceRecord, readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {createTempDir, httpJson, removeTempDir} from './helpers.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/space/galaxy-fullcase-source.json', import.meta.url), 'utf8'));
const text = 'Require photo evidence for mechanical inspection, with the minimum photo count still undecided.';
const gap = {id: 'gap.photo-count', question: 'How many evidence photographs does mechanical inspection require?',
  kind: 'user-fact', required: true, reason: 'The submitted request leaves the minimum count undecided.', options: [
    {id: 'one', label: 'One photo', text: 'Require at least one evidence photograph.'},
    {id: 'three', label: 'Three photos', text: 'Require at least three evidence photographs.'},
  ]};
const call = (name, args) => ({name, arguments: JSON.stringify(args)});

test('the existing Galaxy full-case entry routes scoped feedback through the new orchestration', async t => {
  let modelCalls = 0;
  const modelClient = {async chat(messages, tools) {
    modelCalls++;
    const packet = JSON.parse(messages[1].content);
    if (!tools.length) {
      const [clause] = packet.evidence.clauses;
      assert.equal(packet.evidence.sources.find(source => source.id === clause.sourceId).text, text);
      return {content: JSON.stringify({obligations: [], gaps: [gap], knowledgeQuestions: [], decisions: [],
        clauseStatuses: [{clauseId: clause.clauseId, status: 'ambiguous'}]}), toolCalls: []};
    }
    const {agent} = packet.orchestration;
    if (agent.parentId !== null) {
      const clause = packet.clauseDirectory.find(item => item.sourceId.startsWith('source.feedback.'));
      return {content: '', toolCalls: [call('extract_obligations', {clauseIds: [clause.clauseId]}),
        call('complete_delegation', {result: 'Photo count remains a business decision.'})]};
    }
    return {content: '', toolCalls: [packet.verificationState.openGaps.length
      ? call('emit_clarification', {gapIds: [gap.id]})
      : call('delegate', {role: 'extractor', goal: 'Check the exact feedback about mechanical inspection photos.'})]};
  }};
  const dataRoot = createTempDir('galaxy-orchestration-');
  const app = await startServer({dataRoot, modelClient, loadEnv: false, requirementsWorkflow: {mode: 'workflow-v3', limits: {maxCalls: 8}}});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const {json: {project}} = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: fixture.draft.title}});
  const directory = app.store.projectDir(project.id);
  const {space} = createSpaceRecord(directory, fixture.space);
  registerFullcaseRequirements(directory, {...fixture, space});
  const working = workingIdentity(space);
  const endpoint = `/api/projects/${project.id}/requirement-space/conversation`;
  const input = {requestId: 'galaxy.mechanical.photos', intent: 'feedback', text, reference: {projectId: project.id,
    objectKind: 'action', objectId: 'action.inspection.assess-mechanical', workingHash: working.hash, workingRevision: working.revision}};
  const result = await httpJson(app.baseUrl, endpoint, {method: 'POST', body: input});
  assert.equal(result.status, 200, JSON.stringify(result.json));
  const {turn} = result.json;
  assert.equal(turn.status, 'blocked');
  assert.equal(turn.orchestrationAvailable, true);
  assert.equal(turn.result.clarification.questions[0].id, gap.id);
  assert.equal(turn.workflowAnalysis.approvalGranted, false);
  assert.deepEqual(workingIdentity(readSpaceRecord(directory).space), working);
  const replay = await httpJson(app.baseUrl, `${endpoint}/${input.requestId}/orchestration`);
  assert.equal(replay.status, 200);
  const [run] = replay.json.runs;
  assert.equal(run.stage, 'feedback');
  assert.equal(run.status, 'clarification');
  assert.deepEqual({revision: run.inputWorking.revision, hash: run.inputWorking.hash}, {revision: working.revision, hash: working.hash});
  assert.equal(run.outputWorking, null);
  assert.ok(run.events.some(event => event.type === 'agent.delegated'));
  const count = modelCalls;
  assert.deepEqual((await httpJson(app.baseUrl, endpoint, {method: 'POST', body: input})).json, result.json);
  assert.equal(modelCalls, count);
});

test('failed Galaxy feedback can be replayed from history without becoming a native turn', async t => {
  let modelCalls = 0;
  const modelClient = {async chat() { modelCalls++; throw new Error('test provider failure'); }};
  const dataRoot = createTempDir('galaxy-orchestration-failure-');
  const options = {dataRoot, env: {}, modelClient, loadEnv: false, requirementsWorkflow: {mode: 'workflow-v3'}};
  let app = await startServer(options);
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const {json: {project}} = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: fixture.draft.title}});
  const directory = app.store.projectDir(project.id);
  const {space} = createSpaceRecord(directory, fixture.space);
  registerFullcaseRequirements(directory, {...fixture, space});
  const working = workingIdentity(space);
  const endpoint = `/api/projects/${project.id}/requirement-space/conversation`;
  const input = {requestId: 'galaxy.failed-feedback', intent: 'feedback', text, reference: {projectId: project.id,
    objectKind: 'action', objectId: 'action.inspection.assess-mechanical', workingHash: working.hash, workingRevision: working.revision}};
  const post = (body) => httpJson(app.baseUrl, endpoint, {method: 'POST', body});
  const failure = await post(input);
  assert.equal(failure.status, 422, failure.text);
  assert.equal(failure.json.error, 'WORKFLOW_MODEL_REQUEST_FAILED');
  assert.equal(failure.json.orchestrationAvailable, true);
  const replayPath = `${endpoint}/${input.requestId}/orchestration`;
  const replay = await httpJson(app.baseUrl, replayPath);
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.json.runs[0].status, 'failed');
  await app.close();
  app = await startServer(options);
  const conversation = await httpJson(app.baseUrl, endpoint);
  assert.equal(conversation.status, 200, conversation.text);
  const failedTurn = conversation.json.turns.find(turn => turn.requestId === input.requestId);
  assert.ok(failedTurn, 'History must give the failed feedback its own visible trace.');
  assert.equal(failedTurn.intent, 'feedback');
  assert.equal(failedTurn.status, 'blocked');
  assert.equal(failedTurn.text, text);
  assert.equal(failedTurn.orchestrationAvailable, true);
  assert.equal(failedTurn.result.code, failure.json.error);
  assert.deepEqual((await httpJson(app.baseUrl, replayPath)).json, replay.json);
  const retry = await post(input);
  assert.equal(retry.status, 422, retry.text);
  assert.equal(retry.json.error, 'WORKFLOW_PREVIOUS_FAILURE');
  assert.equal(modelCalls, 1);
  assert.deepEqual(workingIdentity(readSpaceRecord(directory).space), working);
  const note = await post({requestId: input.requestId, intent: 'note', text: 'A separate project note.'});
  assert.equal(note.status, 200, note.text);
  assert.equal(note.json.turn.status, 'noted');
  assert.equal(note.json.turn.orchestrationAvailable, undefined);
  const history = await httpJson(app.baseUrl, endpoint);
  assert.deepEqual(history.json.turns.filter(turn => turn.requestId === input.requestId), [note.json.turn]);
  assert.equal((await httpJson(app.baseUrl, replayPath)).status, 404);
});

test('Galaxy proposal failure preserves the prepared replay through an exact retry that opens clarification', async t => {
  let preparations = 0;
  let proposals = 0;
  const feedback = 'Require photo evidence for mechanical inspection.';
  const question = {id: gap.id, text: gap.question, required: gap.required, options: gap.options};
  const modelClient = {async chat(messages, tools) {
    const packet = JSON.parse(messages[1].content);
    if (tools.length) {
      preparations++;
      const clauseIds = packet.clauseDirectory.filter(clause => clause.extractionStatus === 'unparsed')
        .slice(0, 8).map(clause => clause.clauseId);
      return {content: '', toolCalls: [call('extract_obligations', {clauseIds})]};
    }
    if (packet.context?.objects && Array.isArray(packet.clauses)) {
      proposals++;
      if (proposals === 1) throw new Error('Simulated proposal outage.');
      return {content: JSON.stringify({questions: [question]}), toolCalls: []};
    }
    const obligations = packet.evidence.clauses.map((clause, index) => {
      const source = packet.evidence.sources.find(item => item.id === clause.sourceId);
      const sourceQuote = source.text.slice(clause.start, clause.end);
      return {id: 'obligation.inspection.' + index, clauseIds: [clause.clauseId], kind: 'behavior',
        actors: ['Inspector'], summary: 'Respect the stated inspection constraint.', constraint: 'Use the stated inspection policy.', sourceQuote};
    });
    const clauseStatuses = packet.evidence.clauses.map(clause => ({clauseId: clause.clauseId, status: 'covered'}));
    return {content: JSON.stringify({obligations, gaps: [], knowledgeQuestions: [], decisions: [], clauseStatuses}), toolCalls: []};
  }};
  const dataRoot = createTempDir('galaxy-orchestration-proposal-failure-');
  const app = await startServer({dataRoot, loadEnv: false, enableTitleGeneration: false, modelClient,
    requirementsWorkflow: {mode: 'workflow-v3', limits: {maxCalls: 12}}});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const {json: {project}} = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: fixture.draft.title}});
  const directory = app.store.projectDir(project.id);
  const {space} = createSpaceRecord(directory, fixture.space);
  registerFullcaseRequirements(directory, {...fixture, space});
  const working = workingIdentity(space);
  const endpoint = '/api/projects/' + project.id + '/requirement-space/conversation';
  const requestId = 'galaxy.failed-proposal';
  const input = {requestId, intent: 'feedback', text: feedback, reference: {projectId: project.id,
    objectKind: 'action', objectId: 'action.inspection.assess-mechanical', workingHash: working.hash, workingRevision: working.revision}};
  const post = () => httpJson(app.baseUrl, endpoint, {method: 'POST', body: input});
  const failure = await post();
  assert.equal(failure.status, 422, failure.text);
  assert.equal(failure.json.error, 'WORKFLOW_MODEL_REQUEST_FAILED');
  const replayPath = endpoint + '/' + requestId + '/orchestration';
  const replay = await httpJson(app.baseUrl, replayPath);
  assert.equal(replay.status, 200, replay.text);
  assert.deepEqual(replay.json.runs.map(run => [run.stage, run.status, run.outputWorking]), [['feedback', 'prepared', null]]);
  const rejected = await httpJson(app.baseUrl, endpoint);
  const failedTurn = rejected.json.turns.find(turn => turn.requestId === requestId);
  assert.equal(failure.json.orchestrationAvailable, true);
  assert.equal(failedTurn?.result.code, 'WORKFLOW_MODEL_REQUEST_FAILED');
  assert.equal(failedTurn?.orchestrationAvailable, true);
  assert.equal(failedTurn?.text, feedback);
  const preparationCalls = preparations;
  const retry = await post();
  assert.equal(retry.status, 200, retry.text);
  assert.equal(retry.json.turn.result.clarification.schema, 'aisep-recurring-feedback-clarification/2');
  assert.deepEqual(retry.json.turn.result.clarification.questions, [question]);
  assert.equal(retry.json.turn.orchestrationAvailable, true);
  assert.equal(preparations, preparationCalls);
  assert.equal(proposals, 2);
  assert.deepEqual((await httpJson(app.baseUrl, replayPath)).json, replay.json);
  const history = await httpJson(app.baseUrl, endpoint);
  assert.deepEqual(history.json.turns.filter(turn => turn.requestId === requestId), [retry.json.turn]);
  assert.deepEqual((await post()).json, retry.json);
  assert.equal(proposals, 2);
  assert.deepEqual(workingIdentity(readSpaceRecord(directory).space), working);
});
