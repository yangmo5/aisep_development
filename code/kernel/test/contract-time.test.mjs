import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { generateCandidate } from '../gen/pipeline.mjs';
import { tempFile } from './database.mjs';

const at = '2026-05-01T10:00:00Z';
const badAt = '2026-05-01T10:00:00';
const text = 'Keep one event time.';
const actor = { id: 'u1', roles: ['member'] };

function timedContract() {
  return {
    version: 'rdl-k/1',
    roles: ['member'],
    sources: [{ id: 'request', text }],
    entities: [{ id: 'Event', fields: [{ id: 'at', type: 'time', required: true }] }],
    commands: [{
      id: 'create', sources: ['request'], roles: ['member'],
      input: [{ id: 'at', type: 'time', required: true }], guard: true,
      effects: [{ op: 'insert', entity: 'Event', set: { at: ['input', 'at'] } }],
      modifies: ['Event.at'], ensures: [['eq', ['row', 'at'], ['input', 'at']]],
    }],
    queries: [{
      id: 'list', sources: ['request'], roles: ['member'], entity: 'Event',
      input: [{ id: 'from', type: 'time', required: true }], where: ['gte', ['row', 'at'], ['input', 'from']],
      fields: ['_id', 'at'], order: [{ field: '_id', direction: 'asc' }],
    }],
    invariants: [],
    scenarios: [{
      id: 'main', sources: ['request'],
      steps: [
        { actor, command: 'create', input: { at }, expect: { status: 'ok', id: 1 } },
        { actor, query: 'list', input: { from: at },
          expect: { status: 'ok', rows: [{ _id: 1, at }] } },
      ],
    }],
    gaps: [],
  };
}

function responses(t, ...queue) {
  const calls = [];
  const ask = async (stage, instruction, data, retry = 0) => {
    calls.push({ stage, instruction, data: structuredClone(data), retry });
    assert.ok(queue.length, 'unbudgeted extra call');
    const value = queue.shift();
    return typeof value === 'string' ? value : JSON.stringify(value);
  };
  return { dir: dirname(tempFile(t)), ask, calls };
}

async function diagnoses(t, invalid) {
  const opts = responses(t, invalid, timedContract());
  const result = await generateCandidate({ ...opts, text });
  assert.equal(result.contract.scenarios[0].id, 'main');
  assert.equal(opts.calls.length, 2);
  assert.equal(opts.calls[1].data.previousOutput, JSON.stringify(invalid));
  return opts.calls[1].data.failure;
}

test('new contracts, changes and formal correction receive the same single UTC protocol', async t => {
  const valid = timedContract();
  const bad = timedContract();
  bad.scenarios[0].steps[0].input.at = badAt;
  const first = responses(t, valid);
  const change = responses(t, bad, valid);
  await generateCandidate({ ...first, text });
  await generateCandidate({ ...change, text, previous: { contract: valid } });
  const rules = [...first.calls, ...change.calls].map(({ instruction }) => {
    const lines = instruction.split('\n').filter(line => line.includes('YYYY-MM-DDThh:mm:ssZ'));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /initial.*input.*rows/u);
    assert.match(lines[0], /不能补 Z 或猜测时区/u);
    return lines[0];
  });
  assert.equal(new Set(rules).size, 1);
});

test('formal replay locates invalid time in write input, read input and projected rows', async t => {
  for (const [step, field, tail, value] of [
    [0, 'at', 'input.at', badAt],
    [1, 'from', 'input.from', '2026-05-01T10:00:00+08:00'],
    [1, 'at', 'expect.rows[0].at', '2026-02-30T10:00:00Z'],
  ]) {
    const invalid = timedContract();
    const probe = invalid.scenarios[0].steps[step];
    (tail.startsWith('input') ? probe.input : probe.expect.rows[0])[field] = value;
    const failure = await diagnoses(t, invalid);
    assert.equal(failure.step, step);
    assert.equal(failure.time?.path, `scenarios[0].steps[${step}].${tail}`);
    assert.equal(failure.time.value, value);
    assert.match(failure.time.reason, /UTC.*Z/u);
    assert.match(failure.time.hint, /不能补 Z 或猜测时区/u);
  }
});

test('missing UTC marker in initial data gets a path and actionable repair', async t => {
  const invalid = timedContract();
  invalid.scenarios[0].initial = {
    Event: [
      { _id: 1, _rev: 1, _createdAt: at, _createdBy: 'u1', at },
      { _id: 2, _rev: 1, _createdAt: at, _createdBy: 'u1', at: badAt },
    ],
  };
  invalid.scenarios[0].steps = [{ actor, query: 'list', input: { from: at },
    expect: { status: 'ok', rows: [{ _id: 1, at }, { _id: 2, at: badAt }] } }];
  const failure = await diagnoses(t, invalid);
  assert.equal(failure.path, 'scenarios[0].initial.Event[1].at');
  assert.equal(failure.value, badAt);
  assert.deepEqual(failure.related, [{ path: 'scenarios[0].steps[0].expect.rows[1].at', value: badAt }]);
});

test('valid UTC inputs and projections retain exact spelling', async t => {
  const valid = timedContract();
  const precise = '2026-05-01T10:00:00.000Z';
  valid.scenarios[0].steps[0].input.at = precise;
  valid.scenarios[0].steps[1].expect.rows[0].at = precise;
  const opts = responses(t, valid);
  const result = await generateCandidate({ ...opts, text });
  assert.deepEqual(result.contract, valid);
  assert.equal(result.report.scenarios[0].steps[1].actual.rows[0].at, precise);
  const mismatch = timedContract();
  mismatch.scenarios[0].steps[1].expect.rows[0].at = precise;
  const failure = await diagnoses(t, mismatch);
  assert.equal(failure.time, undefined);
  assert.deepEqual(failure.actual.rows, [{ _id: 1, at }]);
});

test('intentional invalid write and read inputs still reach the real TYPE rejection', async t => {
  const invalid = timedContract();
  invalid.scenarios[0].steps = [
    { actor, command: 'create', input: { at: badAt }, expect: { status: 'invalid', code: 'TYPE', ruleId: 'create' } },
    { actor, query: 'list', input: { from: badAt }, expect: { status: 'invalid', code: 'TYPE', ruleId: 'list' } },
    { actor, query: 'list', input: { from: at }, expect: { status: 'ok', rows: [] } },
  ];
  const opts = responses(t, invalid);
  const result = await generateCandidate({ ...opts, text });
  assert.equal(result.report.passed, true);
  assert.equal(opts.calls.length, 1);
  assert.deepEqual(result.contract, invalid);
  assert.equal(result.report.scenarios[0].steps[0].unchanged, true);

  invalid.scenarios[0].steps[0].expect.ruleId = 'list';
  const failure = await diagnoses(t, invalid);
  assert.equal(failure.time, undefined);
  assert.deepEqual(failure.actual, { status: 'invalid', code: 'TYPE', ruleId: 'create' });
});
