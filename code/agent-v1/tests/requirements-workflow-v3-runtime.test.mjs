import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {startServer} from '../server/index.mjs';
import {createTempDir, httpJson, removeTempDir} from './helpers.mjs';
import {createRequirementsWorkflowV2} from '../server/requirements/space/agents/workflow/v2/coordinator-v2.mjs';
import {createWorkflowStore} from '../server/requirements/space/agents/workflow/store.mjs';

const selection = {provider: 'test', model: 'script', reasoningEffort: 'off'};
const text = 'Readers may record book loans and returns.';
const noteText = 'Routes and remarks for the loan scope.\nUse the existing obligation ledger.  ';
const calls = (...items) => ({content: '', toolCalls: items.map(([name, args]) => ({name, arguments: JSON.stringify(args)}))});

function setup(t, chat, orchestrationLimits) {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v3-orchestration-'));
  t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
  const stages = [];
  const workflow = createRequirementsWorkflowV2({projectDir, requestId: 'orchestration.test', orchestration: true, orchestrationLimits,
    modelClient: {defaultSelection: selection, chat}, limits: {maxCalls: 12},
    onOrchestrationRun: stage => stages.push(stage)});
  return {workflow, stages, store: createWorkflowStore(projectDir)};
}

test('nested delegation runs a native specialist with exact source and passes only the restored note', async t => {
  let rootTurn = 0, childTurn = 0;
  const f = setup(t, async (messages, tools) => {
    const state = JSON.parse(messages[1].content);
    if (!tools.length) {
      const span = state.evidence.clauses[0];
      const source = state.evidence.sources.find(item => item.id === span.sourceId);
      assert.equal(source.text, text);
      const clauseId = `clause.${span.sourceId}.${span.start}.${span.end}`;
      return {content: JSON.stringify({obligations: [{id: 'obligation.loan', clauseIds: [clauseId], kind: 'behavior',
        actors: ['Readers'], summary: 'Record book loans and returns.', constraint: 'Record loan and return activity.',
        sourceQuote: source.text.slice(span.start, span.end)}], gaps: [], knowledgeQuestions: [], decisions: [],
      clauseStatuses: [{clauseId, status: 'covered'}]}), toolCalls: []};
    }
    const {agent, notes, archived} = state.orchestration;
    const names = tools.map(tool => tool.function.name);
    if (agent.parentId === null) {
      assert.ok(names.includes('delegate'));
      assert.ok(!names.includes('complete_delegation'));
      switch (++rootTurn) {
        case 1: return calls(['record_note', {text: noteText}], ['record_note', {text: 'Private root routing note.'}]);
        case 2: return calls(['compact_context', {ids: [notes[0].id], summary: 'Loan scope notes.'}]);
        case 3:
          assert.equal(archived[0].chars, noteText.length);
          assert.ok(!notes.some(note => note.text === noteText));
          assert.ok(messages.every(message => !message.content.includes('Routes and remarks for the loan scope.')));
          return calls(['restore_context', {ids: [archived[0].id]}]);
        case 4:
          assert.equal(notes[0].text, noteText);
          return calls(['delegate', {role: 'coordinator', goal: 'Route source extraction.', noteIds: [notes[0].id]}]);
        default: throw new Error('Intake should finish after extraction closes every clause.');
      }
    }
    assert.ok(!names.includes('emit_clarification') && !names.includes('report_blocked'));
    assert.deepEqual(notes[0], {id: 'note-1', role: 'coordinator', text: noteText, textChars: noteText.length, chars: noteText.length});
    if (agent.role === 'coordinator' && ++childTurn === 1) {
      assert.equal(notes.length, 1);
      return calls(['delegate', {role: 'extractor', goal: 'Extract source clauses.', noteIds: [notes[0].id]}]);
    }
    if (agent.role === 'extractor') {
      assert.equal(notes.length, 1);
      assert.ok(!names.includes('delegate') && !names.includes('design_domain_schema'));
      return calls(['report_blocked', {reasonCode: 'UNAUTHORIZED_DELEGATE', summary: 'Child must not stop the stage.'}],
        ['design_domain_schema', {}], ['extract_obligations', {clauseIds: state.clauseDirectory.map(item => item.clauseId)}],
        ['complete_delegation', {result: 'Loan obligations extracted.'}]);
    }
    assert.equal(notes[1].text, 'Loan obligations extracted.');
    return calls(['complete_delegation', {result: 'Native extraction complete.'}]);
  });
  const prepared = await f.workflow.prepareIntake({text});
  assert.equal(prepared.receipt.analysis.obligations[0].sourceQuote, text);
  const trace = f.store.readContent(prepared.receipt.trace.hash);
  assert.equal(trace.orchestration.schema, 'aisep-workflow-orchestration/1');
  assert.deepEqual(f.stages.map(({stage, status}) => [stage, status]), [['intake', 'prepared']]);
  assert.deepEqual(f.stages[0].trace, trace.orchestration);
  const {events} = trace.orchestration;
  assert.deepEqual(events.map(event => event.seq), events.map((_, index) => index + 1));
  const compacted = events.find(event => event.type === 'context.compacted');
  const restored = events.find(event => event.type === 'context.restored');
  assert.ok(compacted.summaryId && compacted.afterChars < compacted.beforeChars);
  assert.deepEqual(restored.ids, compacted.ids);
  const delegates = events.filter(event => event.type === 'agent.delegated' && event.dispatch !== 'stage');
  assert.deepEqual(delegates.map(event => event.noteIds), [['note-1'], ['note-1']]);
  assert.equal(delegates[1].agentId, delegates[0].childId);
  assert.deepEqual(events.filter(event => event.errorCode === 'WORKFLOW_TOOL_UNKNOWN').map(event => event.tool),
    ['report_blocked', 'design_domain_schema']);
  const modelEvents = events.filter(event => event.type === 'model.finished');
  assert.deepEqual(modelEvents.map(event => event.call), f.store.readCalls().map(call => call.id));
  const specialist = modelEvents.find(event => event.kind === 'specialist');
  assert.equal(specialist.role, 'extractor');
  assert.equal(specialist.parentId, delegates[1].childId);
  assert.equal(f.workflow.snapshot().calls, 8);
  const turns = trace.turnHashes.map(hash => f.store.readContent(hash));
  assert.deepEqual(turns.map(turn => turn.sequence), turns.map((_, index) => index + 1));
});

test('a provider failure keeps the finalized intake trace available before the native error propagates', async t => {
  const f = setup(t, async () => { throw new Error('provider unavailable'); });
  await assert.rejects(f.workflow.prepareIntake({text}), {code: 'WORKFLOW_MODEL_REQUEST_FAILED'});
  assert.deepEqual(f.stages.map(({stage, status}) => [stage, status]), [['intake', 'failed']]);
  const [{trace, nativeTraceHash}] = f.stages;
  assert.deepEqual(f.store.readContent(nativeTraceHash).orchestration, trace);
  assert.deepEqual(trace.events.map(event => [event.type, event.status]), [
    ['agent.started', undefined], ['agent.delegated', undefined], ['agent.started', undefined],
    ['model.started', 'running'], ['model.finished', 'failed'], ['agent.finished', 'failed'], ['agent.finished', 'failed'],
  ]);
  assert.equal(trace.events.at(-1).errorCode, 'WORKFLOW_MODEL_REQUEST_FAILED');
  await assert.rejects(f.workflow.prepareIntake({text}), {code: 'WORKFLOW_PREVIOUS_FAILURE'});
  assert.equal(f.stages.length, 1);
});

test('the configured depth bounds orchestration tool authority', async t => {
  const f = setup(t, async (messages, tools) => {
    const {orchestration} = JSON.parse(messages[1].content);
    assert.deepEqual(orchestration.delegateRoles, []);
    assert.ok(!tools.some(tool => tool.function.name === 'delegate'));
    return calls(['delegate', {role: 'coordinator', goal: 'Try to exceed the configured depth.'}],
      ['report_blocked', {reasonCode: 'TEST_BLOCKED', summary: 'Stop after checking the delegation limit.'}]);
  }, {maxDepth: 0});
  await assert.rejects(f.workflow.prepareIntake({text}), {code: 'WORKFLOW_COORDINATOR_INCOMPLETE'});
  const [{trace, status}] = f.stages;
  assert.equal(status, 'blocked');
  assert.deepEqual(trace.events.filter(event => event.type === 'agent.started').map(event => [event.role, event.depth]),
    [['aisep.coordinator', 0], ['coordinator', 1]]);
  assert.equal(trace.events.find(event => event.type === 'tool.finished' && event.tool === 'delegate').errorCode, 'WORKFLOW_TOOL_UNKNOWN');
  assert.throws(() => setup(t, () => {}, {maxDepth: 13}), {code: 'WORKFLOW_LIMITS_INVALID'});
});

test('the HTTP requirements workflow obeys the server delegation depth limit', async t => {
  const dataRoot = createTempDir('requirements-workflow-v3-depth-');
  let intakeTools;
  const modelClient = {defaultSelection: selection, async chat(messages, tools) {
    if (JSON.parse(messages[1].content).orchestration) intakeTools = tools.map(tool => tool.function.name);
    return calls(['report_blocked', {reasonCode: 'TEST_BLOCKED', summary: 'Stop after checking the delegation limit.'}]);
  }};
  const app = await startServer({dataRoot, env: {}, loadEnv: false, enableTitleGeneration: false, modelClient,
    requirementsWorkflow: {mode: 'workflow-v3', orchestrationLimits: {maxDepth: 0}}});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Depth limit fixture'}});
  const {id} = created.json.project;
  await httpJson(app.baseUrl, `/api/projects/${id}/requirement-space/conversation`, {
    method: 'POST', body: {requestId: 'v3.depth', intent: 'requirements', text, useTemplateDefaults: false},
  });
  assert.ok(intakeTools?.includes('extract_obligations'), 'The coordinator can still run the extractor directly.');
  assert.ok(!intakeTools.includes('delegate'), 'A zero depth limit disables delegation in the intake tool menu.');
});
