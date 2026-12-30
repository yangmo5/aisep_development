import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { prepareCommandCheckpoints, approveCommandCheckpoints, reviewCommandCheckpoints, reviewCommandCheckpointBatch,
  recheckCommandCheckpoints, recoverCommandCheckpoints, verifyCommandCheckpointBinding, verifyPersistedCommandCheckpoints } from '../gen/preservation-command-checkpoints.mjs';

// Reduced, synthetic-only contracts from the 2026-12-30 isolated live run.
// The user's source and independently generated plan are retained verbatim.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/time-preservation-live-20261230.json', import.meta.url), 'utf8'));
const change = '每次预约固定30分钟，同一台设备的两次预约之间至少间隔10分钟；已有预约保持不变，其他设备不受影响。';
const data = () => structuredClone(fixture);

test('checkpoints replay old rows and require independently cited decisions for each changed command', () => {
  const { before, after, verification } = data();
  const scenario = before.scenarios[0];
  const prepared = prepareCommandCheckpoints({ before, after, scenario, sources: before.sources, now: verification.now });
  assert.deepEqual(prepared.probes.map(probe => probe.id), ['checkpoint2', 'checkpoint4']);
  const first = prepared.probes[0];
  assert.equal(first.input.start, '2025-03-10T09:00:00Z');
  assert.equal(first.input.end, '2025-03-10T11:00:00Z');
  assert.equal(first.initial.Booking, undefined);
  const historicalRead = prepared.checkpoints.find(item => item.step === 5);
  assert.equal(historicalRead.initial.Booking[0].start, '2025-03-10T09:00:00Z');
  assert.equal(historicalRead.initial.Booking[0].end, '2025-03-10T11:00:00Z');
  assert.deepEqual(historicalRead.initial, historicalRead.after);
  const answers = prepared.probes.map(({ id }) => ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' }));
  const approved = approveCommandCheckpoints(prepared, { answers, sources: verification.sources, originals: [change] });
  assert.equal(approved.checkpoints.length, scenario.steps.length);
  assert.equal(approved.checkpoints.filter(item => item.evidence).length, 2);
  assert.throws(() => approveCommandCheckpoints(prepared, { answers: answers.slice(0, 1), sources: verification.sources, originals: [change] }),
    error => error.diagnostic?.reason === 'CHECKPOINT_EVIDENCE_INCOMPLETE');
  for (const bad of [
    { ...answers[0], outcome: 'allow' },
    { ...answers[0], source: 's2', quote: '同一设备' },
    { ...answers[0], quote: '不存在的引用' },
  ]) {
    assert.throws(() => approveCommandCheckpoints(prepared, { answers: [bad, answers[1]], sources: verification.sources, originals: [change] }),
      error => error.diagnostic?.reason === 'CHECKPOINT_EVIDENCE_UNGROUNDED');
  }
});

test('checkpoints reject changed unrelated reads, changed effects and new restrictions on old rows', () => {
  const { before, after, verification } = data();
  const scenario = before.scenarios[0];
  for (const broken of [
    candidate => { candidate.queries.find(q => q.id === 'listDeviceBookings').where = false; },
    candidate => { candidate.commands.find(c => c.id === 'registerDevice').effects[0].set.location = 'changed'; },
    candidate => { candidate.invariants.push({ id: 'rejectLongHistory', sources: [candidate.sources[0].id],
      check: ['not', ['exists', 'Booking', ['gt', ['row', 'end'], ['time.add', ['row', 'start'], 1800000]]]] }); },
  ]) {
    const candidate = structuredClone(after);
    broken(candidate);
    assert.throws(() => prepareCommandCheckpoints({ before, after: candidate, scenario, sources: before.sources, now: verification.now }),
      error => error.code === 'BUSINESS_REGRESSION');
  }
});

test('one independent review sees source and old synthetic state, not the candidate or its outcomes', async () => {
  const { before, after, verification } = data();
  const prepared = prepareCommandCheckpoints({ before, after, scenario: before.scenarios[0], sources: before.sources, now: verification.now });
  const calls = [];
  const options = { sources: verification.sources, originals: [change], async ask(stage, prompt, input, retry, opts) {
    calls.push({ stage, prompt, input, retry, opts });
    return JSON.stringify({ answers: input.probes.map(({ id }) => ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' })) });
  } };
  const result = await reviewCommandCheckpoints(prepared, options);
  assert.equal(result.checkpoints.filter(item => item.evidence).length, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].stage, 'expectation');
  assert.deepEqual(Object.keys(calls[0].input).sort(), ['probes', 'sources']);
  assert.ok(calls[0].input.probes.every(probe => !('expected' in probe) && !('actual' in probe) && !('contract' in probe)));
  assert.ok(calls[0].prompt.includes('已存在的历史记录'));
  await assert.rejects(reviewCommandCheckpoints(prepared, { ...options, ask: async () => '{"answers":[],"answers":[]}' }),
    error => error.diagnostic?.reason === 'CHECKPOINT_REVIEW_INVALID');
  await assert.rejects(reviewCommandCheckpoints(prepared, { ...options, ask: async () => JSON.stringify({ answers: prepared.probes.map(({ id }) =>
    ({ id, outcome: 'unresolved', source: 's8', quote: '每次预约固定30分钟' })) }) }),
    error => error.diagnostic?.reason === 'CHECKPOINT_EVIDENCE_UNGROUNDED');
});

test('a later version must preserve each approved status, full effect and historical snapshot', () => {
  const { before, after, verification } = data();
  const prepared = prepareCommandCheckpoints({ before, after, scenario: before.scenarios[0], sources: before.sources, now: verification.now });
  const answers = prepared.probes.map(({ id }) => ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' }));
  const receipt = approveCommandCheckpoints(prepared, { answers, sources: verification.sources, originals: [change] });
  assert.equal(recheckCommandCheckpoints(receipt, { contract: after, sources: verification.sources, now: verification.now }).held,
    before.scenarios[0].steps.length);
  for (const breakVersion of [
    candidate => { candidate.queries.find(q => q.id === 'listDeviceBookings').where = false; },
    candidate => { candidate.commands.find(c => c.id === 'registerDevice').effects[0].set.location = 'changed'; },
    candidate => { candidate.commands.find(c => c.id === 'createBooking').guard = true; },
  ]) {
    const changed = structuredClone(after);
    breakVersion(changed);
    assert.throws(() => recheckCommandCheckpoints(receipt, { contract: changed, sources: verification.sources, now: verification.now }),
      error => error.code === 'BUSINESS_REGRESSION');
  }
  const forged = structuredClone(receipt);
  forged.checkpoints[1].evidence.quote = '不在原话里的内容';
  assert.throws(() => recheckCommandCheckpoints(forged, { contract: after, sources: verification.sources, now: verification.now }),
    error => error.diagnostic?.reason === 'CHECKPOINT_RECEIPT_INVALID');
});

test('one independent call can check several historical scenes without mixing their local step ids', async () => {
  const { before, after, verification } = data();
  const prepared = prepareCommandCheckpoints({ before, after, scenario: before.scenarios[0], sources: before.sources, now: verification.now });
  let calls = 0;
  const config = { sources: verification.sources, originals: [change], async ask(_stage, _prompt, input) {
    calls++;
    assert.deepEqual(input.probes.map(item => item.id), ['scene1_checkpoint2', 'scene1_checkpoint4', 'scene2_checkpoint2', 'scene2_checkpoint4']);
    return JSON.stringify({ answers: input.probes.map(({ id }) => ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' })).reverse() });
  } };
  const receipts = await reviewCommandCheckpointBatch([prepared, prepared], config);
  assert.equal(calls, 1);
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every(receipt => receipt.checkpoints.filter(item => item.evidence).length === 2));
  await assert.rejects(reviewCommandCheckpointBatch([prepared], { ...config, ask: async () => JSON.stringify({ answers: [
    { id: 'scene2_checkpoint2', outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' },
  ] }) }), error => error.diagnostic?.reason === 'CHECKPOINT_EVIDENCE_UNGROUNDED');
});

test('all seven real synthetic history scenes are replayed, reviewed in one call, and remain recheckable', async () => {
  const { before, after, verification, priorVerification } = data();
  const history = [
    ...before.scenarios.map(scenario => ({ scenario, sources: before.sources })),
    ...priorVerification.scenarios.filter(scenario => priorVerification.passedIds.includes(scenario.id))
      .map(scenario => ({ scenario, sources: priorVerification.sources })),
  ];
  assert.equal(history.length, 7);
  const prepared = history.map(({ scenario, sources }) =>
    prepareCommandCheckpoints({ before, after, scenario, sources, now: verification.now }));
  assert.equal(prepared.reduce((sum, item) => sum + item.probes.length, 0), 10);
  let calls = 0;
  const receipts = await reviewCommandCheckpointBatch(prepared, { sources: verification.sources, originals: [change],
    async ask(_stage, _prompt, input) {
      calls++;
      return JSON.stringify({ answers: input.probes.map(({ id }) => ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' })) });
    } });
  assert.equal(calls, 1);
  for (const receipt of receipts) {
    assert.equal(recheckCommandCheckpoints(receipt, { contract: after, sources: verification.sources, now: verification.now }).held,
      receipt.scenario.steps.length);
  }
});

test('recovery binds all histories and current verification before a checkpoint may replace a single old scene', async () => {
  const { before, after, verification, priorVerification } = data();
  const previous = { contract: before, verification: priorVerification };
  const originalCandidate = { contract: after, verification };
  let calls = 0;
  const options = { previous, candidate: originalCandidate, originals: [change],
    async ask(_stage, _prompt, input) {
      calls++;
      return JSON.stringify({ answers: input.probes.map(({ id }) => ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' })) });
    } };
  const candidate = await recoverCommandCheckpoints(options);
  assert.equal(calls, 1);
  assert.equal(candidate.verification.preservationCommandCheckpoints.length, 7);
  const check = { previous, candidate, scenario: before.scenarios[0], sources: before.sources, originals: [change] };
  assert.deepEqual(verifyCommandCheckpointBinding(check), { held: 7, changed: 2 });
  assert.equal(originalCandidate.verification.preservationCommandCheckpoints, undefined);
  const forged = structuredClone(candidate);
  forged.verification.preservationCommandCheckpoints[0].receipt.checkpoints[4].initial.Booking[0].end = '2025-03-10T09:30:00Z';
  assert.throws(() => verifyCommandCheckpointBinding({ ...check, candidate: forged }),
    error => error.diagnostic?.reason === 'CHECKPOINT_BINDING_CHANGED');
  assert.throws(() => verifyCommandCheckpointBinding({ ...check, originals: [] }),
    error => error.diagnostic?.reason === 'CHECKPOINT_BINDING_MISSING');
  assert.equal(verifyPersistedCommandCheckpoints(candidate, { now: verification.now }).held, 7);
  assert.throws(() => verifyPersistedCommandCheckpoints(forged, { now: verification.now }),
    error => error.diagnostic?.reason === 'CHECKPOINT_BINDING_CHANGED');
  const invalidPlan = structuredClone(originalCandidate);
  invalidPlan.verification.scenarios[0].steps[0].expect.status = 'denied';
  await assert.rejects(recoverCommandCheckpoints({ ...options, candidate: invalidPlan }),
    error => error.diagnostic?.reason === 'CHECKPOINT_VERIFICATION_CHANGED');
});
