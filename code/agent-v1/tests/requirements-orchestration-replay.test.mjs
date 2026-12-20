import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startServer} from '../server/index.mjs';
import {createWorkflowStore} from '../server/requirements/space/agents/workflow/store.mjs';
import {recordConversationOrchestration} from '../server/requirements/space/hci/conversation-orchestration.mjs';
import {createTempDir, httpJson, removeTempDir} from './helpers.mjs';

test('orchestration replay binds failed and successful attempts to their conversation and project', async t => {
  const dataRoot = createTempDir('orchestration-replay-');
  const app = await startServer({dataRoot, modelClient: null, loadEnv: false});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const {json: {project}} = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Scoped replay'}});
  const {json: {project: other}} = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Another project'}});
  const conversation = `/api/projects/${project.id}/requirement-space/conversation`;
  const requestId = 'original.replay';
  const {status} = await httpJson(app.baseUrl, conversation, {method: 'POST', body: {requestId, intent: 'note', text: 'Keep the two attempts.'}});
  assert.equal(status, 200);
  const traceRoute = id => `/api/projects/${id}/requirement-space/conversation/${requestId}/orchestration`;
  assert.equal((await httpJson(app.baseUrl, traceRoute(project.id))).status, 404);

  const directory = app.store.projectDir(project.id);
  const nativeStore = createWorkflowStore(directory);
  const time = '2026-12-09T07:02:00.000Z';
  for (const [attempt, status] of ['failed', 'verified'].entries()) {
    const trace = {schema: 'aisep-workflow-orchestration/1', events: [
      {seq: 1, time, type: 'agent.started', agentId: 'root', parentId: null, role: 'Coordinator'},
      {seq: 2, time, type: 'agent.finished', agentId: 'root', parentId: null, role: 'Coordinator', status},
    ]};
    const nativeTraceHash = nativeStore.putContent({intent: 'draft', orchestration: trace});
    recordConversationOrchestration(directory, project.id, requestId, {
      requestId, stage: 'draft', attempt, status, inputWorking: null, sourceBundleHash: null, nativeTraceHash, trace,
    });
  }
  const replay = await httpJson(app.baseUrl, traceRoute(project.id));
  assert.equal(replay.status, 200);
  assert.equal(replay.json.schema, 'aisep-conversation-orchestration/1');
  assert.equal(replay.json.projectId, project.id);
  assert.equal(replay.json.requestId, requestId);
  assert.ok(replay.json.runs.every(run => nativeStore.readContent(run.nativeTraceHash).orchestration.events.length === 2));
  assert.deepEqual(replay.json.runs.map(({attempt, status, outputWorking, events}) => [attempt, status, outputWorking, events.at(-1).status]), [
    [0, 'failed', null, 'failed'], [1, 'verified', null, 'verified'],
  ]);
  assert.equal((await httpJson(app.baseUrl, conversation)).json.turns[0].orchestrationAvailable, true);
  assert.equal((await httpJson(app.baseUrl, traceRoute(other.id))).status, 404);
});


test('orchestration replay hydrates persisted note contents without modifying raw events', async t => {
  const dataRoot = createTempDir('orchestration-replay-notes-');
  const app = await startServer({dataRoot, modelClient: null, loadEnv: false});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const {json: {project}} = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Note hydration'}});
  const conversation = `/api/projects/${project.id}/requirement-space/conversation`;
  const requestId = 'hydrate.replay';
  await httpJson(app.baseUrl, conversation, {method: 'POST', body: {requestId, intent: 'note', text: 'Inspect note hydration.'}});

  const directory = app.store.projectDir(project.id);
  const nativeStore = createWorkflowStore(directory);
  const originalText = 'Detailed structural plan with 43 components and 8 targets.';
  const noteHash = nativeStore.putContent({schema: 'aisep-workflow-orchestration-note/1', id: 'note-1', role: 'native', text: originalText});
  const time = '2026-12-10T01:00:00.000Z';
  const trace = {schema: 'aisep-workflow-orchestration/1', events: [
    {seq: 1, time, type: 'agent.started', agentId: 'root', parentId: null, role: 'coordinator'},
    {seq: 2, time, type: 'context.note_added', agentId: 'root', parentId: null, role: 'coordinator', noteId: 'note-1', noteHash, chars: originalText.length},
    {seq: 3, time, type: 'context.compacted', agentId: 'root', parentId: null, role: 'coordinator', ids: ['note-1'], summaryId: 'note-2', summary: 'Compact plan summary.', trigger: 'model', beforeChars: originalText.length, afterChars: 21},
    {seq: 4, time, type: 'agent.finished', agentId: 'root', parentId: null, role: 'coordinator', status: 'completed'},
  ]};
  const nativeTraceHash = nativeStore.putContent({intent: 'draft', orchestration: trace});
  recordConversationOrchestration(directory, project.id, requestId, {
    requestId, stage: 'draft', attempt: 0, status: 'verified', inputWorking: null, sourceBundleHash: null, nativeTraceHash, trace,
  });

  const replay = await httpJson(app.baseUrl, `/api/projects/${project.id}/requirement-space/conversation/${requestId}/orchestration`);
  assert.equal(replay.status, 200);
  const [run] = replay.json.runs;
  assert.deepEqual(run.events, trace.events);
  assert.deepEqual(run.noteContents[noteHash], {id: 'note-1', role: 'native', text: originalText});
});
