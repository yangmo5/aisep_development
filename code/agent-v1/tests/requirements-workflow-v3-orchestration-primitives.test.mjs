import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {workflowError} from '../server/requirements/space/agents/workflow/contracts.mjs';
import {createWorkflowStore} from '../server/requirements/space/agents/workflow/store.mjs';
import * as orchestration from '../server/requirements/space/agents/workflow/v2/orchestration.mjs';

function setup(t, limits = {}, nativeTools = [], isGlobalFailure, options = {}) {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v3-orchestration-primitives-'));
  t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
  const store = createWorkflowStore(projectDir);
  const runtime = orchestration.createWorkflowOrchestration({
    store, goal: 'Plan warehouse transfers.', limits: orchestration.resolveOrchestrationLimits(limits), nativeTools, isGlobalFailure, ...options,
  });
  return {store, runtime, agent: runtime.root};
}

const delegate = (label, role = 'coordinator') => ({role, label, goal: 'Resolve stock transfer prerequisites.'});

test('the deterministic platform root routes requirements without taking stage tool authority or depth budget', async t => {
  const terminal = ['submit_verified_candidate', 'emit_clarification', 'report_blocked'];
  const nativeTools = [...terminal, 'extract_obligations'].map(name => ({function: {name}}));
  const {runtime, agent} = setup(t, {maxDepth: 1}, nativeTools, undefined, {stage: 'requirements', dispatchTier: 'tier1-minimal'});
  const platform = runtime.platformRoot;
  assert.deepEqual([platform?.id, agent.id, agent.parentId, agent.depth, agent.label],
    ['agent-0', 'agent-1', 'agent-0', 1, 'Requirements Coordinator']);
  assert.equal(runtime.stageRoot, agent);
  assert.equal(runtime.relativeDepth(agent), 0);
  assert.deepEqual(runtime.tools(platform), []);
  assert.ok(terminal.every(name => runtime.tools(agent).some(tool => tool.function.name === name)));
  assert.ok(!runtime.tools(agent).some(tool => tool.function.name === 'complete_delegation'));
  const projected = runtime.projection(agent).agent;
  assert.deepEqual({depth: projected.depth, parentId: projected.parentId}, {depth: 0, parentId: null});
  runtime.event(agent, 'agent.started');
  runtime.setDispatchTier('tier2-parallel-specialists');
  runtime.setDispatchTier('tier2-parallel-specialists');
  const delegated = await runtime.apply(agent, 'delegate', delegate('Inventory'), async child => {
    assert.equal(child.depth, 2);
    assert.equal(runtime.relativeDepth(child), 1);
    const names = runtime.tools(child).map(tool => tool.function.name);
    assert.ok(![...terminal, 'delegate'].some(name => names.includes(name)));
    assert.ok(names.includes('complete_delegation'));
    await runtime.apply(child, 'complete_delegation', {result: 'Inventory modeling finished.'});
  });
  assert.equal(delegated.ok, true);
  runtime.event(agent, 'agent.finished', {status: 'completed'});
  assert.deepEqual(runtime.trace().events.map(({agentId, type}) => [agentId, type]), [
    ['agent-0', 'agent.started'], ['agent-0', 'agent.delegated'], ['agent-1', 'agent.started'],
    ['agent-1', 'orchestration.tier_evaluated'], ['agent-1', 'agent.delegated'], ['agent-2', 'agent.started'],
    ['agent-2', 'agent.finished'], ['agent-1', 'context.note_added'], ['agent-1', 'agent.finished'], ['agent-0', 'agent.finished'],
  ]);
  const [, route, start, change] = runtime.trace().events;
  assert.equal(route.dispatch, 'stage');
  assert.equal(route.childId, agent.id);
  assert.equal(start.dispatchTier, 'tier1-minimal');
  assert.equal(change.dispatchTier, 'tier2-parallel-specialists');
});

test('only the declared active requirements stage has a runtime', async t => {
  assert.equal(orchestration.AISEP_STAGES?.requirements.active, true);
  for (const stage of ['planning', 'execution', 'unknown', 'constructor']) {
    assert.throws(() => setup(t, {}, [], undefined, {stage}), {code: 'WORKFLOW_STAGE_UNAVAILABLE'});
  }
});

test('orchestration limits accept the adaptive ranges and retain partial legacy configuration', () => {
  const {resolveOrchestrationLimits: resolve} = orchestration;
  assert.deepEqual(resolve({maxDepth: 0, maxChildTurns: 3}), {
    maxDepth: 0, maxChildTurns: 3, maxParallel: 5, softContextChars: 64_000, hardContextChars: 96_000,
  });
  assert.deepEqual(resolve(), {
    maxDepth: 8, maxChildTurns: 16, maxParallel: 5, softContextChars: 64_000, hardContextChars: 96_000,
  });
  const upper = {maxDepth: 12, maxChildTurns: 32, maxParallel: 10, softContextChars: 400_000, hardContextChars: 600_000};
  assert.deepEqual(resolve(upper), upper);
  for (const invalid of [{maxDepth: 13}, {maxChildTurns: 33}, {maxParallel: 0}, {maxParallel: 11},
    {softContextChars: 999}, {softContextChars: 400_001}, {hardContextChars: 1_999}, {hardContextChars: 600_001},
    {softContextChars: 9_000, hardContextChars: 8_000}]) {
    assert.throws(() => resolve(invalid), {code: 'WORKFLOW_LIMITS_INVALID'});
  }
});

test('a delegation label is visible without changing the child role or its tool capabilities', async t => {
  const nativeTools = ['model_behavior_units', 'design_domain_schema', 'submit_verified_candidate', 'emit_clarification',
    'report_blocked'].map(name => ({function: {name}}));
  const {runtime, agent} = setup(t, {}, nativeTools);
  const privateNote = await runtime.apply(agent, 'record_note', {text: 'Private root routing.'});
  const handoff = await runtime.apply(agent, 'record_note', {text: 'Use exact stock clause IDs.'});
  const result = await runtime.apply(agent, 'delegate', {
    ...delegate('Inventory movement rules', 'domain.unit'), noteIds: [handoff.noteId],
  }, async child => {
    const {agent: projectedAgent, notes} = runtime.projection(child);
    assert.equal(projectedAgent.label, 'Inventory movement rules');
    assert.equal(projectedAgent.role, 'domain.unit');
    assert.deepEqual(notes.map(note => note.id), [handoff.noteId]);
    assert.ok(!notes.some(note => note.id === privateNote.noteId));
    assert.deepEqual(runtime.tools(child).map(tool => tool.function.name), ['model_behavior_units',
      'record_note', 'compact_context', 'restore_context', 'complete_delegation']);
    await runtime.apply(child, 'complete_delegation', {result: 'Stock preconditions mapped.'});
  });
  assert.equal(result.result, 'Stock preconditions mapped.');
  const {events} = runtime.trace();
  const delegation = events.find(event => event.type === 'agent.delegated');
  assert.equal(delegation.childRole, 'domain.unit');
  assert.equal(delegation.childLabel, 'Inventory movement rules');
  assert.equal(events.find(event => event.agentId === result.childId).label, delegation.childLabel);
  assert.equal((await runtime.apply(agent, 'delegate', delegate('x'.repeat(81)), async () => {
    assert.fail('An overlong label started a child.');
  })).ok, false);
});

test('parallel slots allow two siblings to overlap and queue later children', {timeout: 1_500}, async t => {
  const {runtime} = setup(t, {maxParallel: 2});
  const firstTwoStarted = Promise.withResolvers();
  const release = Promise.withResolvers();
  const started = [];
  const launch = index => runtime.withParallelSlot(async () => {
    started.push(index);
    if (started.length === 2) firstTwoStarted.resolve();
    if (index < 2) await release.promise;
    return index;
  });
  const runs = [launch(0), launch(1), launch(2)];
  await firstTwoStarted.promise;
  assert.deepEqual(started, [0, 1]);
  release.resolve();
  assert.deepEqual(await Promise.all(runs), [0, 1, 2]);
  assert.deepEqual(started, [0, 1, 2]);
});

test('delegation accepts normalized handoff IDs and reports the invalid field', async t => {
  const {runtime, agent} = setup(t);
  const handoff = await runtime.apply(agent, 'record_note', {text: 'Check the accepted transfer states.'});
  const goal = 'Check each committed transfer with its assigned stock records. '.repeat(25);
  const result = await runtime.apply(agent, 'delegate', {...delegate('  Inventory  '), goal,
    noteIds: [` ${handoff.noteId} `, handoff.noteId]}, async child => {
    const view = runtime.projection(child);
    assert.equal(view.agent.label, 'Inventory');
    assert.equal(view.agent.goal, goal.trim());
    assert.deepEqual(view.notes.map(note => note.id), [handoff.noteId]);
    await runtime.apply(child, 'complete_delegation', {result: 'Inventory checked.'});
  });
  assert.ok(result.ok);

  for (const [field, overrides] of [
    ['goal', {goal: 'a'.repeat(2_001)}], ['label', {label: 'a'.repeat(81)}], ['role', {role: 'unsupported'}],
    ['noteIds', {noteIds: ['note-999']}], ['extra', {extra: true}],
  ]) {
    const rejected = await runtime.apply(agent, 'delegate', {...delegate('Inventory'), ...overrides},
      () => assert.fail('An invalid call must not create a delegate.'));
    assert.equal(rejected.error.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
    assert.match(rejected.error.message, new RegExp(field));
  }
});

test('a delegate yields and reacquires its inherited slot across nested work at maxParallel one', {timeout: 1_500}, async t => {
  const {runtime} = setup(t, {maxParallel: 1});
  const events = [];
  const failure = new Error('Nested execution failed.');
  const contenderStarted = Promise.withResolvers();
  const releaseContender = Promise.withResolvers();
  const delegated = runtime.withParallelSlot(async () => {
    events.push('parent');
    await assert.rejects(runtime.withoutParallelSlot(() => runtime.withParallelSlot(() => {
      events.push('child');
      throw failure;
    })), error => error === failure);
    events.push('parent resumed');
  });
  const contender = runtime.withParallelSlot(async () => {
    events.push('contender');
    contenderStarted.resolve();
    await releaseContender.promise;
  });
  await contenderStarted.promise;
  assert.ok(!events.includes('parent resumed'));
  releaseContender.resolve();
  await Promise.all([delegated, contender]);
  assert.deepEqual(events, ['parent', 'contender', 'child', 'parent resumed']);
});

test('typed local child failures leave successful siblings intact and system failures keep their identity', async t => {
  const fence = workflowError('WORKFLOW_COORDINATOR_INCOMPLETE', 'The stage became stale.');
  const {runtime, agent} = setup(t, {}, [], error => error === fence);
  const localFailure = workflowError('WORKFLOW_TOOL_CALLS_INVALID', 'Child tool calls were malformed.');
  const foreignFailure = Object.assign(new Error('An external fence failed.'), {code: 'WORKFLOW_CALL_BUDGET_EXCEEDED'});
  const deadline = workflowError('WORKFLOW_DEADLINE_EXCEEDED', 'The shared deadline elapsed.');
  const successful = label => runtime.apply(agent, 'delegate', delegate(label), child =>
    runtime.apply(child, 'complete_delegation', {result: `${label} completed.`}));
  const reject = (label, failure) => runtime.apply(agent, 'delegate', delegate(label), async () => {throw failure;});
  const results = await Promise.allSettled([successful('Stock'), reject('Approval', localFailure), successful('Audit'),
    reject('Foreign fence', foreignFailure), reject('Deadline', deadline), reject('Typed fence', fence)]);
  assert.deepEqual(results[1], {status: 'fulfilled', value: {ok: false,
    error: {code: localFailure.code, message: localFailure.message}}});
  assert.equal(results[3].reason, foreignFailure);
  assert.equal(results[4].reason, deadline);
  assert.equal(results[5].reason, fence);
  assert.deepEqual(runtime.projection(agent).notes.map(note => note.text), ['Stock completed.', 'Audit completed.']);
});

test('the full context record classifies pressure and measures model.started', t => {
  const {runtime, agent} = setup(t, {softContextChars: 2_000, hardContextChars: 4_000});
  const measured = orchestration.estimateContextChars([{role: 'system', content: '固定'}, {role: 'user', content: 'Goal'},
    {role: 'assistant', content: '', reasoning_content: 'Previous thought'}]);
  assert.equal(measured, 140);
  assert.deepEqual(runtime.context(agent, 1_000), {totalChars: 1_000, activeNoteChars: 0,
    softLimitChars: 2_000, hardLimitChars: 4_000, utilizationPct: 50, pressureLevel: 'normal', recommendedAction: 'none'});
  assert.equal(runtime.context(agent, 1_300).pressureLevel, 'elevated');
  assert.equal(runtime.context(agent, 3_999).recommendedAction, 'compact_at_phase_boundary');
  assert.deepEqual(runtime.context(agent, 4_000), {totalChars: 4_000, activeNoteChars: 0,
    softLimitChars: 2_000, hardLimitChars: 4_000, utilizationPct: 100, pressureLevel: 'critical', recommendedAction: 'compact_now'});
  const observe = runtime.observeModel(agent);
  observe({phase: 'started', call: 1, role: 'coordinator', status: 'running', inputHash: 'input'});
  const [started] = runtime.trace().events;
  assert.equal(started.contextChars, 4_000);
  assert.equal(started.softLimitChars, 2_000);
  assert.equal(started.hardLimitChars, 4_000);
  assert.equal(started.utilizationPct, 100);
});

test('anchored compaction retains the summary and restores the exact working note', async t => {
  const {store, runtime, agent} = setup(t);
  runtime.context(agent, 8_000);
  const text = 'Use the closed transfer approvals.\nStock notes.  '.repeat(20);
  const {noteId} = await runtime.apply(agent, 'record_note', {text});
  const anchors = {conclusions: ['Approval precedes dispatch.'], retainedIds: ['clause.transfer.approved'], openIssues: ['Who approves exceptions?']};
  const summary = 'Dispatch follows transfer approval.';
  const {summaryId} = await runtime.apply(agent, 'compact_context', {ids: [noteId], summary, anchors});
  assert.deepEqual(runtime.projection(agent).notes, [{id: summaryId, role: 'summary', text: summary,
    textChars: summary.length, chars: summary.length + JSON.stringify(anchors).length, anchors}]);
  const {events} = runtime.trace();
  const original = events.find(event => event.noteId === noteId);
  const summaryAdded = events.find(event => event.noteId === summaryId);
  const compacted = events.find(event => event.type === 'context.compacted');
  assert.deepEqual(store.readContent(summaryAdded.noteHash).anchors, anchors);
  assert.deepEqual(compacted.anchors, anchors);
  assert.equal(compacted.beforeContextChars, original.contextChars);
  assert.ok(original.contextChars > 8_000 && compacted.contextChars < original.contextChars);
  assert.ok(compacted.afterChars < compacted.beforeChars);
  const restored = await runtime.apply(agent, 'restore_context', {ids: [noteId]});
  assert.equal(restored.ok, true);
  assert.equal(runtime.projection(agent).notes.find(note => note.id === noteId).text, text);
  assert.equal(store.readContent(original.noteHash).text, text);
  assert.ok(events.at(-1).contextChars > compacted.contextChars);
});

test('a critical request folds the oldest eligible note and keeps restored notes visible once', async t => {
  const {runtime, agent} = setup(t, {softContextChars: 2_000, hardContextChars: 5_000});
  const record = async text => (await runtime.apply(agent, 'record_note', {text})).noteId;
  const restored = await record('Original transfer policy with exact spacing.  '.repeat(16));
  const oldest = await record('Inventory inspection holds dispatch.\n'.repeat(35));
  const newest = await record('Dispatch requires approval. '.repeat(14));
  await runtime.apply(agent, 'compact_context', {ids: [restored], summary: 'Transfer policy.'});
  await runtime.apply(agent, 'restore_context', {ids: [restored]});
  const projectionChars = () => JSON.stringify([{role: 'system', content: JSON.stringify(runtime.projection(agent))}]).length;
  const initialProjectionChars = projectionChars();
  assert.equal(runtime.autoCompactIfNeeded(agent, 5_100), true);
  const projected = runtime.projection(agent);
  const folded = runtime.trace().events.at(-1);
  assert.deepEqual(folded.ids, [oldest]);
  assert.deepEqual(folded.anchors.retainedIds, [oldest]);
  assert.equal(folded.beforeContextChars, 5_100);
  assert.equal(folded.trigger, 'budget');
  assert.ok(folded.beforeChars > folded.afterChars);
  assert.equal(folded.contextChars, 5_100 + projectionChars() - initialProjectionChars);
  assert.ok(folded.contextChars < 5_100);
  assert.ok(projected.notes.some(note => note.id === restored));
  assert.ok(projected.notes.some(note => note.id === newest));
  assert.ok(projected.notes.some(note => note.id === folded.summaryId && note.text.includes('Inventory inspection')));
  assert.deepEqual(projected.compactableNoteIds, projected.notes.map(note => note.id));
  assert.ok(!projected.compactableNoteIds.includes(oldest));
  const eventCount = runtime.trace().events.length;
  const rejected = await runtime.apply(agent, 'compact_context', {ids: [oldest, newest, 'note-999'], summary: 'Dispatch policy.'});
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
  assert.match(rejected.error.message, new RegExp(oldest));
  assert.match(rejected.error.message, /note-999/);
  assert.deepEqual(rejected.compactableNoteIds, projected.compactableNoteIds);
  assert.deepEqual(runtime.projection(agent), projected);
  assert.equal(runtime.trace().events.length, eventCount);
  runtime.observeModel(agent)({phase: 'started', call: 1, role: 'coordinator', status: 'running', inputHash: 'input'});
  assert.equal(runtime.autoCompactIfNeeded(agent, 5_100), true);
  assert.equal(runtime.trace().events.at(-1).ids[0], restored);
});

test('compaction reports exact text and combined budgets and accepts their inclusive maxima', async t => {
  const {runtime, agent} = setup(t);
  const {noteId} = await runtime.apply(agent, 'record_note', {text: 'An extended explanation of the stock transfer policy. '.repeat(12)});
  const summary = 'Stock rule.';
  const anchors = {retainedIds: ['clause.warehouse.inventory-transfer.approval-required']};
  const anchored = await runtime.apply(agent, 'compact_context', {ids: [noteId], summary, anchors});
  assert.equal(anchored.ok, true);
  const extra = ' Hold.';
  const {noteId: extraId} = await runtime.apply(agent, 'record_note', {text: extra});
  const ids = [anchored.summaryId, extraId];
  const selectedText = summary + extra;
  const selectedTextChars = selectedText.length;
  const selectedTotalChars = selectedTextChars + JSON.stringify(anchors).length;
  const before = runtime.projection(agent);
  const eventCount = runtime.trace().events.length;
  assert.deepEqual(before.compactableNoteIds, ids);

  for (const proposed of [selectedText, selectedText + ' Review.']) {
    const textRejection = await runtime.apply(agent, 'compact_context', {ids, summary: proposed});
    assert.equal(textRejection.ok, false);
    assert.equal(textRejection.error.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
    assert.equal(textRejection.error.message,
      `The summary (${proposed.length} characters) must be shorter than the selected text (${selectedTextChars} characters). `
      + `Use at most ${selectedTextChars - 1} characters.`);
  }

  const shorterSummary = 'Stock.';
  const equalBudgetId = anchors.retainedIds[0] + 'x'.repeat(selectedTextChars - shorterSummary.length);
  for (const [suffix, extraChars] of [['', 0], ['"', 2]]) {
    const largerAnchors = {retainedIds: [equalBudgetId + suffix]};
    const proposedChars = selectedTotalChars + extraChars;
    assert.equal(shorterSummary.length + JSON.stringify(largerAnchors).length, proposedChars);
    const anchoredRejection = await runtime.apply(agent, 'compact_context', {ids, summary: shorterSummary, anchors: largerAnchors});
    assert.equal(anchoredRejection.ok, false);
    assert.equal(anchoredRejection.error.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
    assert.equal(anchoredRejection.error.message,
      `The summary and serialized anchors (${proposedChars} characters) must be shorter than the selected notes (${selectedTotalChars} characters). `
      + `Use at most ${selectedTotalChars - 1} characters combined.`);
  }
  assert.deepEqual(runtime.projection(agent), before);
  assert.equal(runtime.trace().events.length, eventCount);

  const replacement = await runtime.apply(agent, 'compact_context', {ids, summary: selectedText.slice(0, -1), anchors});
  assert.equal(replacement.ok, true);
  const compacted = runtime.trace().events.at(-1);
  assert.equal(compacted.type, 'context.compacted');
  assert.equal(compacted.trigger, 'model');
  assert.deepEqual(compacted.ids, ids);
  assert.deepEqual(compacted.anchors, anchors);
  assert.equal(compacted.beforeChars, selectedTotalChars);
  assert.equal(compacted.afterChars, selectedTotalChars - 1);
});

test('high active-note utilization triggers compaction below the full request hard limit', async t => {
  const {runtime, agent} = setup(t, {softContextChars: 8_000, hardContextChars: 20_000});
  const {noteId} = await runtime.apply(agent, 'record_note', {text: 'N'.repeat(3_800)});
  assert.equal(runtime.autoCompactIfNeeded(agent, 7_000), true);
  const event = runtime.trace().events.at(-1);
  assert.equal(event.trigger, 'budget');
  assert.deepEqual(event.ids, [noteId]);
  assert.ok(event.contextChars < 7_000);
});

test('budget compaction at the note count limit keeps the original IDs recoverable', async t => {
  const {runtime, agent} = setup(t);
  const text = 'Check the inbound transfer manifest before delivery. '.repeat(27);
  const original = await runtime.apply(agent, 'record_note', {text});
  for (let index = 1; index < 64; index++) {
    const recorded = await runtime.apply(agent, 'record_note', {text: `Entry ${index}.`});
    assert.equal(recorded.ok, true);
  }
  assert.equal((await runtime.apply(agent, 'record_note', {text: 'One more.'})).ok, false);
  assert.equal(runtime.autoCompactIfNeeded(agent, 96_000), true);
  const {notes, archived, budgetSummary} = runtime.projection(agent);
  assert.equal(notes.length + archived.length, 64);
  assert.ok(archived.some(note => note.id === original.noteId));
  assert.ok(budgetSummary.anchors.retainedIds.includes(original.noteId));
  assert.equal(runtime.trace().events.at(-1).summaryRetained, true);
  assert.equal((await runtime.apply(agent, 'restore_context', {ids: [original.noteId]})).ok, true);
  assert.equal(runtime.projection(agent).notes.find(note => note.id === original.noteId).text, text);
});

test('a budget preview that would expand the request is marked as trace-only', async t => {
  const {runtime, agent} = setup(t);
  for (let index = 0; index < 64; index++) {
    const recorded = await runtime.apply(agent, 'record_note', {text: `Entry ${index}.`});
    assert.equal(recorded.ok, true);
  }
  await runtime.apply(agent, 'delegate', delegate('Intake return'), child =>
    runtime.apply(child, 'complete_delegation', {result: 'Finished.'}));
  const folded = runtime.trace().events.at(-1);
  assert.equal(folded.type, 'context.compacted');
  assert.equal(folded.summaryRetained, false);
  assert.equal(runtime.projection(agent).budgetSummary, undefined);
  assert.ok(folded.summary);
});

test('a full parent keeps successful delegate notes and stages queued handoffs before making room', {timeout: 1_500}, async t => {
  const {store, runtime, agent} = setup(t, {maxParallel: 1});
  const text = 'Original stock transfer instructions. Keep the exact evidence.  '.repeat(5);
  const original = await runtime.apply(agent, 'record_note', {text});
  for (let index = 0; index < 63; index++) {
    const result = await runtime.apply(agent, 'record_note', {text: `Working routing note ${index}.`});
    assert.equal(result.ok, true);
  }
  const labels = ['Dispatch', 'Stock', 'Approval'];
  const results = await runtime.withoutParallelSlot(() => Promise.all(labels.map(label => runtime.withParallelSlot(() =>
    runtime.apply(agent, 'delegate', {...delegate(label), noteIds: [original.noteId]}, async child => {
      assert.equal(runtime.projection(child).notes[0].text, text);
      await runtime.apply(child, 'complete_delegation', {result: `${label} reviewed.`});
    })))));
  const projection = runtime.projection(agent);
  assert.equal(projection.notes.length, 64);
  for (const [index, result] of results.entries()) {
    assert.equal(result.ok, true);
    assert.match(result.noteId, /^note-\d+$/);
    assert.equal(projection.notes.find(note => note.id === result.noteId).text, `${labels[index]} reviewed.`);
    const saved = runtime.trace().events.find(event => event.noteId === result.noteId);
    assert.equal(store.readContent(saved.noteHash).text, `${labels[index]} reviewed.`);
  }
  const folded = runtime.trace().events.find(event => event.type === 'context.compacted' && event.trigger === 'budget');
  assert.ok(folded.ids.includes(original.noteId));
  assert.ok(folded.anchors.retainedIds.includes(original.noteId));
  assert.match(folded.summary, /^Original stock transfer instructions\./);
  const expendable = projection.notes.slice(0, 2).map(note => note.id);
  assert.equal((await runtime.apply(agent, 'compact_context', {ids: expendable, summary: 'Routing.'})).ok, true);
  assert.equal((await runtime.apply(agent, 'restore_context', {ids: [original.noteId]})).ok, true);
  assert.equal(runtime.projection(agent).notes.find(note => note.id === original.noteId).text, text);
});

test('successful sibling results make room under a tight active character limit', {timeout: 1_500}, async t => {
  const {runtime, agent} = setup(t, {maxParallel: 2, softContextChars: 8_000, hardContextChars: 20_000});
  const {noteId} = await runtime.apply(agent, 'record_note', {text: 'Raw stock transfer evidence.\n'.repeat(122)});
  const bothStarted = Promise.withResolvers();
  let started = 0;
  const results = await runtime.withoutParallelSlot(() => Promise.all(['A', 'B'].map(label => runtime.withParallelSlot(() =>
    runtime.apply(agent, 'delegate', delegate(label), async child => {
      if (++started === 2) bothStarted.resolve();
      await bothStarted.promise;
      await runtime.apply(child, 'complete_delegation', {result: label.repeat(350)});
    })))));
  let projection = runtime.projection(agent);
  assert.ok(projection.archived.some(note => note.id === noteId));
  assert.ok(projection.activeNoteChars <= projection.maxActiveNoteChars);
  runtime.autoCompactIfNeeded(agent, 21_000);
  projection = runtime.projection(agent);
  for (const result of results) {
    assert.match(result.noteId, /^note-\d+$/);
    assert.equal(projection.notes.find(note => note.id === result.noteId).text, result.result);
  }
});

test('a fatal nested delegate releases its own slot and the ancestor slot', {timeout: 1_500}, async t => {
  const {runtime, agent} = setup(t, {maxParallel: 1});
  const error = workflowError('WORKFLOW_DEADLINE_EXCEEDED', 'The shared deadline elapsed.');
  const run = runtime.withParallelSlot(() => runtime.apply(agent, 'delegate', delegate('Parent'), child =>
    runtime.withoutParallelSlot(() => runtime.withParallelSlot(() => runtime.apply(child, 'delegate', delegate('Child'),
      async () => {throw error;})))));
  await assert.rejects(run, failure => failure === error);
  assert.equal(await runtime.withParallelSlot(() => 'slot released'), 'slot released');
});

test('Studio context settings preserve defaults and reject malformed or reversed limits', () => {
  const read = orchestration.orchestrationContextLimitsFromEnv;
  assert.equal(read({}).softContextChars, 64_000);
  assert.equal(read({}).hardContextChars, 96_000);
  const configured = read({AISEP_ORCHESTRATION_SOFT_CONTEXT_CHARS: '24000', AISEP_ORCHESTRATION_HARD_CONTEXT_CHARS: '36000'});
  assert.deepEqual([configured.softContextChars, configured.hardContextChars], [24_000, 36_000]);
  for (const value of ['', '1e4', '999', '100000']) {
    assert.throws(() => read({AISEP_ORCHESTRATION_SOFT_CONTEXT_CHARS: value}), {code: 'WORKFLOW_LIMITS_INVALID'});
  }
});

test('structural specialists share one coordinator per business domain across waves', t => {
  const {runtime, agent} = setup(t, {}, [], undefined, {stage: 'requirements'});
  runtime.event(agent, 'agent.started', {dispatchTier: 'tier3-multi-domain-tree'});
  for (const [index, role] of ['domain.schema', 'domain.unit', 'property.unit', 'domain.unit', 'domain.schema', 'domain.unit', 'property.unit'].entries()) {
    const parent = runtime.domainCoordinator(index < 4 ? 'Inventory' : 'Procurement');
    const observe = runtime.observeModel(parent);
    observe({phase: 'started', role, call: index, status: 'pending'});
    observe({phase: 'finished', role, call: index, status: 'ok'});
  }
  runtime.finishDomainCoordinators({status: 'completed'});
  const events = runtime.trace().events;
  const domains = events.filter(event => event.type === 'agent.started' && event.depth === 2);
  assert.deepEqual(domains.map(event => event.label), ['Inventory', 'Procurement']);
  assert.deepEqual(domains.map(domain => events.filter(event => event.type === 'model.finished' && event.parentId === domain.agentId && event.depth === 3).length), [4, 3]);
});
