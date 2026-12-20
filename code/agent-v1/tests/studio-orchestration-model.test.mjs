import assert from 'node:assert/strict';
import test from 'node:test';

import * as model from '../ui/space/orchestration-model.js';
import {sizeTopology} from '../ui/space/orchestration-dialog.js';
const {defaultOrchestrationStage, orchestrationStageStats, buildAgentTree, buildReplayState, extractContextSeries, layoutAgentTree, normalizeTimeline, orderEvents} = model;

const origin = Date.UTC(2026, 11, 9, 0, 0, 0);
const time = ms => new Date(origin + ms).toISOString();
const event = (seq, ms, type, agentId, details = {}) => ({seq, time: time(ms), type, agentId, ...details});
const start = (seq, ms, agentId, parentId, details = {}) => event(seq, ms, 'agent.started', agentId,
  {parentId, role: parentId ? 'domain.unit' : 'coordinator', ...details});
const finish = (seq, ms, agentId, status = 'completed') => event(seq, ms, 'agent.finished', agentId, {status});

test('empty replay exposes no invented timestamp, hierarchy, context or work', () => {
  const replay = buildReplayState([]);
  assert.deepEqual(replay.tree.ordered, []);
  assert.deepEqual(layoutAgentTree(replay.tree), {positions: new Map(), columns: 0, rows: 0});
  assert.equal(replay.currentEvent, null);
  assert.equal(replay.timeline.position(origin), null);
  assert.equal(replay.timeline.duration, null);
  assert.equal(replay.parallelPeak, null);
  assert.equal(replay.modelCalls, 0);
  assert.equal(replay.modelDuration, null);
  assert.deepEqual(replay.context, []);
});

test('hierarchical replay counts measured Agents and reads the latest dispatch and context from the requirements stage', () => {
  const events = [
    start(1, 0, 'agent-0', null, {role: 'aisep.coordinator', label: 'AISEP Coordinator'}),
    event(2, 0, 'agent.delegated', 'agent-0', {role: 'aisep.coordinator', childId: 'agent-1', childRole: 'coordinator', dispatch: 'stage'}),
    start(3, 0, 'agent-1', 'agent-0', {role: 'coordinator', label: 'Requirements Coordinator', dispatchTier: 'tier1-minimal'}),
    event(4, 40, 'model.started', 'agent-1', {call: 'first', contextChars: 4_000, softLimitChars: 16_000}),
    event(5, 100, 'model.finished', 'agent-1', {call: 'first', status: 'ok'}),
    event(6, 200, 'orchestration.tier_evaluated', 'agent-1', {dispatchTier: 'tier3-multi-domain-tree'}),
    start(7, 210, 'inventory', 'agent-1', {role: 'coordinator', label: 'Inventory'}),
    start(8, 220, 'posting', 'inventory', {role: 'domain.unit', label: 'Transfer posting'}),
    event(9, 230, 'model.started', 'posting', {call: 'second', dispatchTier: 'tier1-minimal'}),
    event(10, 300, 'model.finished', 'posting', {call: 'second', status: 'ok'}),
    finish(11, 320, 'posting'), finish(12, 330, 'inventory'),
    finish(13, 400, 'agent-1'), finish(14, 400, 'agent-0'),
  ];
  const replay = buildReplayState(events);
  assert.equal(replay.root.id, 'agent-0');
  assert.equal(replay.levels, 4);
  assert.equal(replay.parallelPeak, 1);
  assert.equal(replay.modelCalls, 2);
  assert.deepEqual(replay.context.map(sample => sample.contextChars), [4_000]);
  assert.equal(replay.dispatchTier, 'tier3-multi-domain-tree');
  assert.equal(buildReplayState(events, 5).dispatchTier, 'tier1-minimal');
  assert.equal(buildReplayState(events, 2).dispatchTier, null);
  const {positions} = layoutAgentTree(model.projectTopology(replay.tree));
  assert.deepEqual([...positions].map(([id, position]) => [id, position.row]),
    [['posting', 3], ['inventory', 2], ['agent-1', 1], ['agent-0', 0]]);
});

test('single-agent replay uses recorded milliseconds and leaves a legacy context percentage unknown', () => {
  const events = [start(1, 0, 'root', null), event(2, 200, 'model.started', 'root', {call: 'call-1'}),
    event(3, 900, 'model.finished', 'root', {call: 'call-1', status: 'ok'}),
    event(4, 1000, 'context.compacted', 'root', {ids: ['note-1'], beforeChars: 30, afterChars: 10}),
    finish(5, 1200, 'root')];
  const replay = buildReplayState(events);
  assert.equal(replay.levels, 1);
  assert.equal(replay.dispatchTier, null);
  assert.equal(replay.parallelPeak, 1);
  assert.equal(replay.modelCalls, 1);
  assert.equal(replay.modelDuration, 700);
  assert.equal(replay.timeline.duration, 1200);
  assert.equal(replay.timeline.position(origin + 900), 75);
  assert.deepEqual(replay.tree.roots[0].interval, {start: origin, end: origin + 1200, open: false});
  assert.deepEqual(replay.context, []);
  assert.equal(replay.tree.roots[0].markers[0].code, 'C');
});

test('parallel peak updates from timestamped work across nested branches', () => {
  const events = [start(1, 0, 'root', null), start(2, 100, 'lead', 'root', {role: 'coordinator', label: 'Fulfillment lead'}),
    event(3, 110, 'model.started', 'lead', {call: 'm1'}), event(4, 180, 'model.finished', 'lead', {call: 'm1'}),
    start(5, 200, 'allocation', 'lead'), event(6, 210, 'model.started', 'allocation', {call: 'm2'}),
    start(7, 250, 'routing', 'lead'), event(8, 260, 'model.started', 'routing', {call: 'm3'}),
    start(9, 400, 'quality', 'root'), event(10, 410, 'model.started', 'quality', {call: 'm4'}),
    event(11, 800, 'model.finished', 'allocation', {call: 'm2'}), finish(12, 810, 'allocation'),
    event(13, 900, 'model.finished', 'routing', {call: 'm3'}), finish(14, 910, 'routing'),
    finish(15, 1600, 'lead'), event(16, 1740, 'model.finished', 'quality', {call: 'm4'}), finish(17, 1750, 'quality'),
    finish(18, 2100, 'root')];
  const replay = buildReplayState(events);
  assert.equal(replay.levels, 3);
  assert.equal(replay.parallelPeak, 3);
  assert.equal(buildReplayState(events, 3).parallelPeak, null, 'A newly started call has no measured elapsed time.');
  assert.equal(buildReplayState(events, 4).parallelPeak, 1);
  assert.equal(buildReplayState(events, 10).parallelPeak, 2, 'No elapsed overlap from the call starting at the cursor.');
  assert.equal(buildReplayState(events, 11).parallelPeak, 3);
  assert.deepEqual(replay.tree.ordered.map(({id, depth}) => [id, depth]),
    [['root', 0], ['lead', 1], ['allocation', 2], ['routing', 2], ['quality', 1]]);
  assert.equal(replay.tree.agents.get('lead').label, 'Fulfillment lead');
  const {columns, rows, positions} = layoutAgentTree(replay.tree);
  assert.deepEqual([columns, rows], [3, 3]);
  assert.deepEqual(positions.get('lead'), {column: 0.5, row: 1});
  assert.deepEqual(positions.get('quality'), {column: 2, row: 1});
});

test('waiting delegates and adjacent execution intervals cannot inflate a serial trace peak', () => {
  const events = [start(1, 0, 'root', null), start(2, 30, 'lead', 'root'),
    event(3, 40, 'model.started', 'lead', {call: 'lead-call'}), event(4, 80, 'model.finished', 'lead', {call: 'lead-call'}),
    event(5, 100, 'tool.started', 'lead', {tool: 'delegate', toolCallId: 'wait'}),
    start(6, 110, 'sibling', 'root'), event(7, 120, 'model.started', 'sibling', {call: 'sibling-call'}),
    start(8, 199, 'nested', 'lead'), event(9, 200, 'model.started', 'nested', {call: 'nested-call'}),
    event(10, 200, 'model.finished', 'sibling', {call: 'sibling-call'}), finish(11, 200, 'sibling'),
    event(12, 290, 'model.finished', 'nested', {call: 'nested-call'}), finish(13, 300, 'nested'),
    event(14, 330, 'tool.finished', 'lead', {tool: 'delegate', toolCallId: 'wait'}), finish(15, 350, 'lead'), finish(16, 400, 'root')];
  assert.equal(buildReplayState(events).parallelPeak, 1);
});

test('specialist calls do not also count the enclosing native tool or the same Agent twice', () => {
  const tool = {tool: 'model_behavior_units', toolCallId: 'native'};
  const events = [start(1, 0, 'root', null), event(2, 100, 'tool.started', 'root', tool),
    start(3, 150, 'specialist', 'root', {kind: 'specialist'}),
    event(4, 180, 'model.started', 'specialist', {...tool, call: 'm1'}),
    event(5, 190, 'model.started', 'specialist', {...tool, call: 'm2'}),
    start(6, 195, 'other', 'root'), event(7, 200, 'tool.started', 'other', {tool: 'read_source_clauses', toolCallId: 'inspect'}),
    event(8, 240, 'model.finished', 'specialist', {call: 'm2'}),
    event(9, 260, 'tool.finished', 'other', {tool: 'read_source_clauses', toolCallId: 'inspect'}), finish(10, 270, 'other'),
    event(11, 300, 'model.finished', 'specialist', {call: 'm1'}), finish(12, 310, 'specialist'),
    event(13, 330, 'tool.finished', 'root', tool), finish(14, 400, 'root')];
  assert.equal(buildReplayState(events, 5).parallelPeak, 1);
  assert.equal(buildReplayState(events).parallelPeak, 2);
  assert.equal(buildReplayState(events.slice(0, 2).concat(events.slice(-2))).parallelPeak, 1);
});

test('legacy lifetimes and zero-duration calls leave measured parallelism unavailable', () => {
  const events = [start(1, 0, 'root', null), start(2, 100, 'child', 'root'),
    event(3, 150, 'model.started', 'child', {call: 'instant'}), event(4, 150, 'model.finished', 'child', {call: 'instant'}),
    finish(5, 300, 'child'), finish(6, 400, 'root')];
  assert.equal(buildReplayState(events).parallelPeak, null);
});

test('replay follows recorded sequence and keeps one real-timestamp scale while scrubbing', () => {
  const unordered = [finish(9, 400, 'root'), start(2, 0, 'root', null), event(4, 100, 'model.started', 'root', {call: 'm1'}),
    {seq: 7, type: 'diagnostic', agentId: 'root'}, event(6, 200, 'model.finished', 'root', {call: 'm1', status: 'failed'})];
  const events = orderEvents(unordered);
  assert.deepEqual(events.map(({seq}) => seq), [2, 4, 6, 7, 9]);
  assert.equal(unordered[0].seq, 9);
  const replay = buildReplayState(events, 4);
  assert.equal(replay.currentEvent.seq, 7);
  assert.equal(replay.timeline.cursor, origin + 200);
  assert.equal(replay.timeline.position(replay.timeline.cursor), 50);
  assert.equal(replay.timeline.position(null), null);
  assert.equal(replay.tree.roots[0].interval.open, true);
  assert.equal(replay.modelDuration, 100);
  assert.equal(normalizeTimeline([events[0]]).position(origin), 0);
});

test('compaction, handoff and restoration retain anchored note state and root-only context telemetry', () => {
  const anchors = {conclusions: ['Preserve <inspection> evidence'], retainedIds: ['record-1'], openIssues: ['Review exception']};
  const events = [start(1, 0, 'root', null, {goal: 'Coordinate inspection'}),
    event(2, 100, 'context.note_added', 'root', {noteId: 'note-1', chars: 80, utilizationPct: 83, contextChars: 830, softLimitChars: 1000}),
    event(3, 160, 'context.compacted', 'root', {ids: ['note-1'], summaryId: 'note-2', summary: 'Keep the evidence.', anchors,
      beforeChars: 80, afterChars: 18, contextChars: 430, softLimitChars: 1000, trigger: 'budget'}),
    event(4, 200, 'agent.delegated', 'root', {childId: 'quality', childRole: 'coordinator', childLabel: 'Quality lead', goal: 'Review evidence', noteIds: ['note-2']}),
    start(5, 200, 'quality', 'root', {role: 'coordinator'}),
    event(6, 225, 'model.started', 'quality', {call: 'call-1', utilizationPct: 99}),
    event(7, 250, 'context.restored', 'root', {ids: ['note-1'], beforeChars: 18, afterChars: 98, utilizationPct: 72}),
    event(8, 300, 'tool.finished', 'root', {tool: 'submit_verified_candidate', toolCallId: 'submit-1', ok: true}),
    finish(9, 350, 'quality'), finish(10, 400, 'root')];
  let replay = buildReplayState(events, 5);
  assert.equal(replay.tree.agents.get('root').notes.get('note-1').archived, true);
  assert.equal(replay.tree.agents.get('root').goal, 'Coordinate inspection');
  const child = replay.tree.agents.get('quality');
  assert.equal(child.label, 'Quality lead');
  assert.deepEqual(child.delegation.noteIds, ['note-2']);
  assert.deepEqual(child.notes.get('note-2').anchors, anchors);
  assert.equal(child.notes.get('note-2').text, 'Keep the evidence.');
  assert.deepEqual(replay.context.map(sample => sample.utilizationPct), [83, 43]);
  replay = buildReplayState(events);
  assert.equal(replay.tree.agents.get('root').notes.get('note-1').archived, false);
  assert.deepEqual(replay.tree.agents.get('root').markers.map(mark => mark.code), ['C', 'R', 'V']);
  assert.deepEqual(extractContextSeries(events, 'root').map(sample => [sample.time - origin, sample.utilizationPct]),
    [[100, 83], [160, 43], [250, 72]]);
});

test('matching model and tool call intervals stay scoped to their Agent and call kind', () => {
  const events = [start(1, 0, 'root', null), start(2, 100, 'specialist', 'root'),
    event(3, 120, 'tool.started', 'root', {tool: 'delegate', toolCallId: 'same'}),
    event(4, 150, 'tool.started', 'specialist', {tool: 'inspect', toolCallId: 'same'}),
    event(5, 175, 'model.started', 'specialist', {call: 'model-1', toolCallId: 'same'}),
    event(6, 200, 'model.finished', 'specialist', {call: 'model-1', status: 'ok'}),
    event(7, 220, 'tool.finished', 'specialist', {tool: 'inspect', toolCallId: 'same', ok: true}),
    finish(8, 240, 'specialist'), event(9, 260, 'tool.finished', 'root', {tool: 'delegate', toolCallId: 'same', ok: false}),
    event(10, 280, 'tool.started', 'root', {tool: 'record_note', toolCallId: 'same'}),
    event(11, 300, 'tool.finished', 'root', {tool: 'record_note', toolCallId: 'same', ok: true}),
    finish(12, 400, 'root')];
  const replay = buildReplayState(events);
  const calls = id => replay.tree.agents.get(id).calls.map(call => [call.kind, call.finish.ok, call.end - call.start]);
  assert.deepEqual(calls('root'), [['tool', false, 140], ['tool', true, 20]]);
  assert.deepEqual(calls('specialist'), [['tool', true, 70], ['model', undefined, 25]]);
});

test('tree preserves every event-backed Agent when the trace starts with a missing parent', () => {
  const tree = buildAgentTree([start(1, 0, 'child', 'missing'), start(2, 10, 'subchild', 'child')]);
  assert.deepEqual(tree.roots.map(agent => agent.id), ['child']);
  assert.deepEqual(tree.ordered.map(({id, depth}) => [id, depth]), [['child', 0], ['subchild', 1]]);
});

test('only confirmed budget summaries appear in active context; every preview stays in the events', () => {
  const anchors = {retainedIds: ['note-1']};
  const events = [start(1, 0, 'root', null), event(2, 100, 'context.note_added', 'root', {noteId: 'note-1', chars: 80}),
    event(3, 160, 'context.compacted', 'root', {ids: ['note-1'], summary: 'Legacy preview', anchors, trigger: 'budget'}),
    event(4, 200, 'context.compacted', 'root', {summary: 'Retained evidence', anchors, trigger: 'budget', summaryRetained: true}),
    event(5, 280, 'context.compacted', 'root', {summary: 'Evidence preview', anchors, trigger: 'budget', summaryRetained: false})];
  const legacy = buildReplayState(events, 3);
  assert.equal(legacy.root.budgetSummary, undefined);
  assert.equal(legacy.currentEvent.summary, 'Legacy preview');
  const replay = buildReplayState(events);
  assert.deepEqual(replay.root.budgetSummary, {text: 'Retained evidence', anchors});
  assert.deepEqual([...replay.root.notes.keys()], ['note-1']);
  assert.equal(replay.root.notes.get('note-1').archived, true);
  assert.equal(replay.currentEvent.summary, 'Evidence preview');
});

test('compaction watermarks use uncapped full context and coalesce the adjacent summary note sample', () => {
  const anchors = {retainedIds: ['note-1']};
  const compacted = event(5, 300, 'context.compacted', 'root', {ids: ['note-1'], summaryId: 'note-2', summary: 'Summary', anchors,
    beforeChars: 40, afterChars: 10, beforeContextChars: 3600, contextChars: 3040, softLimitChars: 2000, utilizationPct: 100});
  const events = [start(1, 0, 'root', null), event(2, 100, 'model.started', 'root', {call: 'm1', utilizationPct: 85}),
    event(3, 200, 'context.note_added', 'root', {noteId: 'note-1', chars: 40}),
    event(4, 299, 'context.note_added', 'root', {noteId: 'note-2', chars: 10, noteHash: 'summary-hash',
      contextChars: 3040, softLimitChars: 2000, utilizationPct: 100}), compacted,
    event(6, 330, 'context.restored', 'root', {ids: ['note-1'], utilizationPct: 88})];
  assert.deepEqual(buildReplayState(events, 4).context.map(sample => sample.utilizationPct), [85, 152]);
  const replay = buildReplayState(events, 5);
  assert.deepEqual(replay.context.map(sample => [sample.time - origin, sample.utilizationPct]), [[100, 85], [300, 180], [300, 152]]);
  assert.equal(replay.currentEvent, compacted);
  assert.equal(replay.root.notes.get('note-2').hash, 'summary-hash');
  assert.equal(buildReplayState(events).context.at(-1).utilizationPct, 88);
});

test('default role labels leave the localized role fallback available', () => {
  const tree = buildAgentTree([start(1, 0, 'root', null, {label: 'coordinator'}),
    event(2, 100, 'agent.delegated', 'root', {childId: 'extract', childRole: 'extractor', childLabel: 'extractor'}),
    start(3, 100, 'extract', 'root', {role: 'extractor'}),
    event(4, 200, 'agent.delegated', 'root', {childId: 'evidence', childRole: 'extractor', childLabel: 'Evidence lead'}),
    start(5, 200, 'evidence', 'root', {role: 'extractor', label: 'extractor'})]);
  assert.equal(tree.agents.get('root').label, undefined);
  assert.equal(tree.agents.get('extract').label, undefined);
  assert.equal(tree.agents.get('extract').role, 'extractor');
  assert.equal(tree.agents.get('evidence').label, 'Evidence lead');
});

test('grouped topology combines only consecutive nonoverlapping retries of the same labeled specialist', () => {
  const details = label => ({kind: 'specialist', label});
  const events = [start(1, 0, 'root', null),
    start(2, 10, 'x1', 'root', details('unit.transfer')), finish(3, 20, 'x1', 'failed'),
    start(4, 20, 'x2', 'root', details('unit.transfer')), finish(5, 30, 'x2'),
    start(6, 30, 'x3', 'root', details('unit.transfer')), finish(7, 40, 'x3'),
    start(8, 40, 'x4', 'root', details('unit.transfer')), finish(9, 50, 'x4', 'failed'),
    start(10, 50, 'parent', 'root', {kind: 'coordinator', label: 'Inventory'}),
    start(11, 51, 'x5', 'parent', details('unit.transfer')), finish(12, 53, 'x5', 'failed'),
    start(13, 54, 'x6', 'parent', details('unit.transfer')), start(14, 55, 'x7', 'parent', details('unit.transfer')),
    finish(15, 56, 'x6', 'failed'), finish(16, 57, 'x7', 'failed'),
    start(17, 60, 'y1', 'root', {kind: 'specialist'}), finish(18, 65, 'y1', 'failed'),
    start(19, 66, 'y2', 'root', {kind: 'specialist'}), finish(20, 70, 'y2'),
    start(21, 71, 'x8', 'root', details('unit.transfer')), finish(22, 72, 'x8')];
  const tree = buildReplayState(events).tree;
  const grouped = model.projectTopology(tree);
  assert.deepEqual(grouped.ordered.map(node => node.id), ['root', 'x1', 'x3', 'x4', 'parent', 'x5', 'x7', 'y1', 'y2', 'x8']);
  assert.deepEqual(grouped.ordered[1].attempts.map(agent => agent.id), ['x1', 'x2']);
  assert.equal(grouped.ordered[1].finished.status, 'completed');
  assert.equal(grouped.visibleByAgent.get('x2'), 'x1');
  assert.equal(grouped.visibleByAgent.get('x6'), 'x5');
  assert.deepEqual(model.projectTopology(tree, {mode: 'raw'}).ordered.map(node => node.id), tree.ordered.map(agent => agent.id));
  assert.equal(tree.agents.get('x1').finished.status, 'failed');
});

test('collapsed branches preserve the visible owner and count every hidden Agent', () => {
  const events = [start(1, 0, 'root', null), start(2, 10, 'branch', 'root', {kind: 'coordinator', label: 'Transfer'}),
    start(3, 20, 'retry1', 'branch', {kind: 'specialist', label: 'unit.transfer'}), finish(4, 30, 'retry1', 'failed'),
    start(5, 40, 'retry2', 'branch', {kind: 'specialist', label: 'unit.transfer'}), finish(6, 50, 'retry2'),
    start(7, 60, 'other', 'root', {kind: 'coordinator', label: 'Receiving'})];
  const tree = buildReplayState(events).tree;
  const expanded = model.projectTopology(tree);
  const folded = model.projectTopology(tree, {collapsed: new Set(['branch'])});
  assert.deepEqual(folded.ordered.map(node => node.id), ['root', 'branch', 'other']);
  assert.equal(folded.ordered[1].hiddenCount, 2);
  assert.equal(folded.visibleByAgent.get('retry2'), 'branch');
  assert.equal(expanded.visibleByAgent.get('retry2'), 'retry1');
  assert.equal(tree.ordered.length, 5);
  assert.deepEqual([layoutAgentTree(folded).rows, layoutAgentTree(expanded).rows], [2, 3]);
});

test('context axis includes recorded thresholds and uncapped values without inventing a legacy hard limit', () => {
  const samples = extractContextSeries([
    event(1, 100, 'model.started', 'root', {contextChars: 10000, softLimitChars: 16000, hardLimitChars: 28000}),
    event(2, 200, 'model.started', 'root', {contextChars: 36000, softLimitChars: 16000}),
  ], 'root');
  const axis = model.contextPressureAxis(samples);
  assert.equal(axis.ceiling, 225);
  assert.deepEqual(axis.references, [{kind: 'elevated', percent: 65}, {kind: 'soft', percent: 100}, {kind: 'hard', percent: 175}]);
  assert.equal(axis.position(175), 175 / 225);
  assert.equal(axis.position(225), 1);
  const hardAboveSamples = model.contextPressureAxis(samples.slice(0, 1));
  assert.equal(hardAboveSamples.ceiling, 175);
  const legacy = model.contextPressureAxis(samples.slice(1));
  assert.deepEqual(legacy.references.map(({kind}) => kind), ['elevated', 'soft']);
});

test('dense topology fit keeps compact readable cards for wide graphs instead of shrinking to regular micro-text', () => {
  const fourteen = sizeTopology({columns: 14, rows: 3}, 902, 420, true);
  assert.equal(fourteen.compact, true);
  assert.equal(fourteen.overflowed, false);
  assert.ok(fourteen.fitScale >= 64 / 216);

  const nineteen = sizeTopology({columns: 19, rows: 3}, 902, 420, true);
  assert.equal(nineteen.compact, true);
  assert.equal(nineteen.overflowed, true);
  assert.ok(nineteen.fitScale >= 64 / 216);
  assert.ok(nineteen.card.width * nineteen.fitScale >= 60);

  const fourLevels = sizeTopology({columns: 10, rows: 4}, 902, 380, true);
  assert.equal(fourLevels.compact, true);
  assert.equal(fourLevels.overflowed, true);
  assert.ok(fourLevels.height * fourLevels.fitScale > 380);
  assert.ok(fourLevels.width * fourLevels.fitScale <= 902.001);

  const nearTextFloor = sizeTopology({columns: 5, rows: 3}, 835, 380, true);
  assert.equal(nearTextFloor.compact, true);
});


test('replay state hydrates before-and-after compaction diffs and locates compaction/restoration steps', () => {
  const hash1 = 'a'.repeat(64);
  const originalText = 'Full transfer and procurement plan containing 43 components and 8 targets.';
  const summaryText = 'Concise plan summary retaining transfer and procurement boundaries.';
  const anchors = {conclusions: ['Transfers >= 100 require supervisor approval'], retainedIds: ['unit.transfer', 'note-1'], openIssues: []};
  const events = [
    start(1, 0, 'root', null),
    event(2, 10, 'context.note_added', 'root', {noteId: 'note-1', noteHash: hash1, chars: originalText.length}),
    event(3, 20, 'context.compacted', 'root', {ids: ['note-1'], summaryId: 'note-2', summary: summaryText, anchors, trigger: 'model', beforeChars: originalText.length, afterChars: summaryText.length}),
    event(4, 30, 'context.restored', 'root', {ids: ['note-1'], beforeChars: summaryText.length, afterChars: originalText.length + summaryText.length}),
    finish(5, 40, 'root'),
  ];
  const noteContents = {[hash1]: {id: 'note-1', role: 'native', text: originalText}};
  const steps = model.findContextEventSteps(events);
  assert.deepEqual(steps.compactions.map(item => item.stepIndex), [3]);
  assert.deepEqual(steps.restorations.map(item => item.stepIndex), [4]);

  const replay = buildReplayState(events, events.length, {noteContents});
  const root = replay.tree.agents.get('root');
  assert.equal(root.compactions.length, 1);
  assert.equal(root.compactions[0].beforeNotes[0].text, originalText);
  assert.equal(root.compactions[0].summary, summaryText);
  assert.deepEqual(root.compactions[0].anchors, anchors);
  assert.equal(root.restorations.length, 1);
  assert.equal(root.restorations[0].restoredNotes[0].text, originalText);
});

test('the orchestration picker selects the latest Draft and counts real stage activity', () => {
  const intake = {stage: 'intake', events: Array.from({length: 3}, (_, agentId) => ({type: 'agent.started', agentId}))};
  const draft = {stage: 'draft', events: [
    ...Array.from({length: 16}, (_, agentId) => ({type: 'agent.started', agentId})),
    {type: 'context.compacted'}, {type: 'context.compacted'},
  ]};
  const review = {stage: 'review', events: Array.from({length: 20}, () => ({type: 'model.started'}))};
  assert.equal(defaultOrchestrationStage([intake, draft, review, draft]), 3);
  assert.equal(defaultOrchestrationStage([intake, review]), 1);
  assert.deepEqual(orchestrationStageStats(draft.events), {agents: 16, compactions: 2});
});
