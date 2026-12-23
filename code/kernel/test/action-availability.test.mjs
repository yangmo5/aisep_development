import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { actionAvailabilityGuidance, observeTargetAvailability } from '../gen/action-availability.mjs';
import { generateCandidate, materialize } from '../gen/pipeline.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { archivedPair, archivedPoll, pollFixture, readFixture, warehouseFixture } from './action-availability-fixtures.mjs';
import { tempFile } from './database.mjs';

const { now } = JSON.parse(readFixture('result.json', archivedPoll));

function generation(t, ...outputs) {
  const dir = dirname(tempFile(t));
  const calls = [];
  const [first] = outputs;
  const { text } = (first.contract ?? first).sources[0];
  const run = () => generateCandidate({ dir, now, text, async ask(stage, _instruction, data, retry = 0) {
    calls.push({ stage, retry, failure: data.failure });
    assert.ok(calls.length <= outputs.length, `unexpected ${stage} attempt ${retry}`);
    return JSON.stringify(outputs[calls.length - 1]);
  } });
  return { dir, calls, run };
}

test('availability guidance is plain English and applies to both authoring and composition', () => {
  const guidance = actionAvailabilityGuidance();
  assert.equal(typeof guidance, 'string');
  for (const required of ['authorization', 'authenticated actor IDs', 'intersect capability IDs', 'same row and parent',
    'one command', 'after reload']) assert.ok(guidance.includes(required), required);
  assert.doesNotMatch(guidance, /\p{Script=Han}|poll|vote|warehouse|stock|sample|reviewer/iu);
});

test('the unchanged archived replays hide B’s missing targets and the observation distinguishes D', () => {
  const { before, fixed } = archivedPair();
  const samples = [before, fixed].map(contract => {
    const report = replay(contract, undefined, { now });
    assert.ok(report.passed);
    assert.equal(report.scenarios.flatMap(s => s.steps).length, 31);
    return observeTargetAvailability(contract, { now });
  });
  const [b, d] = samples;
  assert.deepEqual(samples.map(sample => [sample.observed.length, sample.observed.filter(row => !row.listed).length, sample.unmeasured]),
    [[12, 10, []], [12, 0, []]]);
  const key = ({ scenario, step, command, id }) => ({ scenario, step, command, id });
  assert.deepEqual(b.observed.map(key), d.observed.map(key));
  assert.ok(d.observed.some(row => row.command === 'removeSlot' && row.availability === 'needs-input'));
});

test('production detects the archived B target gap and accepts D in its single contract correction', async t => {
  const { before, fixed } = archivedPair();
  const { calls, dir, run } = generation(t, before, fixed);
  const result = await run();
  assert.deepEqual(calls.map(({ stage, retry }) => [stage, retry]), [['contract', 0], ['contract', 1]]);
  const { failure } = calls[1];
  assert.equal(failure.code, 'TARGET_CAPABILITY_MISSING');
  assert.deepEqual(failure.targets.map(({ scenario, step, command, id, read, queries }) =>
    ({ scenario, step, command, id, read, queries })), [
    { scenario: 'firstRunFromEmpty', step: 7, command: 'removeSlot', id: 2,
      read: { step: 6, query: 'viewSlots' }, queries: [{ query: 'viewSlots', missing: ['pollId'] }] },
    { scenario: 'sameNameMembersSortedSummary', step: 2, command: 'joinSlot', id: 2,
      read: { step: 1, query: 'viewSlots' }, queries: [{ query: 'viewSlots', missing: ['pollId'] }] },
    { scenario: 'sameNameMembersSortedSummary', step: 9, command: 'leaveSlot', id: 2,
      read: { step: 7, query: 'viewSlots' }, queries: [{ query: 'viewSlots', missing: ['pollId'] }] },
  ]);
  assert.deepEqual(result.contract, fixed);
  assert.deepEqual(result.contract.scenarios, before.scenarios);
  assert.ok(result.report.passed);
  const archived = JSON.parse(readFileSync(join(dir, 'contract-failure-1.json'), 'utf8'));
  assert.deepEqual(archived.failure, failure);
  assert.deepEqual(JSON.parse(archived.previousOutput), before);
  const direct = generation(t, fixed);
  assert.deepEqual((await direct.run()).contract, fixed);
  assert.equal(direct.calls.length, 1);
});

test('the production correction is bounded and cannot discard or rewrite the original evidence', async t => {
  const { before, fixed } = archivedPair();
  const trimmed = structuredClone(fixed);
  trimmed.scenarios.pop();
  const weakened = structuredClone(fixed);
  weakened.scenarios[0].steps.splice(5, 1);
  for (const [second, code] of [[before, 'TARGET_CAPABILITY_MISSING'],
    [trimmed, 'TARGET_AVAILABILITY_SCENARIOS_CHANGED'], [weakened, 'TARGET_AVAILABILITY_SCENARIOS_CHANGED']]) {
    const { calls, dir, run } = generation(t, before, second);
    await assert.rejects(run(), error => error.code === 'CONTRACT_INVALID' && error.attempts === 2 && error.failure.code === code);
    assert.deepEqual(calls.map(call => call.retry), [0, 1]);
    assert.equal(existsSync(join(dir, 'contract.json')), false);
    assert.equal(JSON.parse(readFileSync(join(dir, 'contract-failure-2.json'), 'utf8')).failure.code, code);
  }
});

function singleWitness() {
  const { before } = archivedPair();
  before.scenarios = before.scenarios.slice(0, 1);
  before.scenarios[0].steps = before.scenarios[0].steps.slice(0, 7);
  const { steps } = before.scenarios[0];
  const read = steps[5];
  const write = steps[6];
  const command = before.commands.find(op => op.id === write.command);
  const query = before.queries.find(op => op.id === read.query);
  return { before, steps, read, write, command, query };
}

test('production leaves bare, other-identity, stale and denied targets to their original replay', async t => {
  const edits = [
    ({ steps }) => steps.splice(5, 1),
    ({ read }) => { read.actor.id = 'otherOrganizer'; },
    ({ steps }) => steps.splice(6, 0, { ...steps[0], expect: { status: 'ok', id: 2 } }),
    ({ write, command }) => { command.guard = false; write.expect = { status: 'denied', code: 'GUARD', ruleId: command.id }; },
  ];
  for (const edit of edits) {
    const sample = singleWitness();
    edit(sample);
    const { calls, run } = generation(t, sample.before);
    assert.ok((await run()).report.passed);
    assert.equal(calls.length, 1);
  }
});

test('a read or write implemented only by an extern does not establish a missing UI control', async t => {
  const read = singleWitness();
  read.query.impl = { extern: 'selectRows' };
  const selectRows = 'export default function ({ queries }) { return queries.viewSlots.map(row => row._id); }';
  const write = singleWitness();
  delete write.command.effects;
  write.command.impl = { extern: 'deleteRow' };
  const deleteRow = "export default function ({ input }) { return { op: 'delete', entity: 'Slot', id: input.slotId }; }";
  for (const response of [{ contract: read.before, extern: { selectRows } }, { contract: write.before, extern: { deleteRow } }]) {
    const { calls, run } = generation(t, response);
    assert.ok((await run()).report.passed);
    assert.equal(calls.length, 1);
  }
});

test('a usable default or an alternative authorized read can supply the target before submission', async t => {
  const commandDefault = singleWitness();
  commandDefault.command.input.find(field => field.id === 'pollId').default = 1;
  const queryDefault = singleWitness();
  queryDefault.query.input[0].default = 1;
  const lookup = singleWitness();
  lookup.before.queries.push({ ...lookup.query, id: 'lookupLabel', fields: ['label'],
    input: [{ id: 'slotId', type: 'ref(Slot)', required: true }], where: ['eq', ['row', '_id'], ['input', 'slotId']] });
  for (const { before, command } of [commandDefault, queryDefault, lookup]) {
    const { calls, run } = generation(t, before);
    assert.ok((await run()).report.passed);
    assert.equal(calls.length, 1);
    assert.ok(observeTargetAvailability(before, { now }).observed.some(row => row.command === command.id && row.listed));
  }
});

test('an unexpected prefix cannot count a later target as verified', () => {
  const { fixed } = archivedPair();
  const [scenario] = fixed.scenarios;
  scenario.steps[0].expect.id += 100;
  const result = observeTargetAvailability(fixed, { scenarios: [scenario], now });
  assert.deepEqual(result.observed, []);
  assert.deepEqual(result.unmeasured.map(item => [item.scenario, item.step]), [[scenario.id, 1]]);
});

test('variable-length set replacement and cross-role stock checks preserve their rejection and readback assertions', t => {
  for (const fixture of [pollFixture(), warehouseFixture()]) {
    const { contract, expectation } = fixture;
    const externDir = materialize(dirname(tempFile(t)), contract, fixture.extern ?? {});
    const [scenario] = expectation.scenarios;
    const sources = contract.sources.map(({ text }, index) => ({ text, id: scenario.sources[index] }));
    const spec = testContract(contract, { sources, scenarios: expectation.scenarios });
    const report = replay(spec, undefined, { externDir });
    assert.ok(report.passed, JSON.stringify(report.scenarios.flatMap(s => s.steps.filter(step => !step.passed))));
    const rejections = report.scenarios[0].steps.filter(step => step.expected.status === 'denied');
    assert.ok(rejections.length > 1);
    assert.ok(rejections.every(step => step.unchanged === true));
    const targets = observeTargetAvailability(spec, { externDir });
    assert.deepEqual(targets.unmeasured, []);
    assert.ok(targets.observed.length > 1);
    assert.deepEqual(targets.observed.filter(row => !row.listed), []);
  }
});
