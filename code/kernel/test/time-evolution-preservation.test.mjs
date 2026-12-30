import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { openKernel } from '../runtime/runtime.mjs';
import { previewChange, rollbackToVersion, startTrial, version } from '../gen/change.mjs';
import { tempFile } from './database.mjs';
import { prepareCommandCheckpoints, approveCommandCheckpoints, reviewCommandCheckpoints, reviewCommandCheckpointBatch,
  recheckCommandCheckpoints, recoverCommandCheckpoints, verifyCommandCheckpointBinding, verifyPersistedCommandCheckpoints, recheckPersistedCommandCheckpoints,
  commandCheckpointHistory } from '../gen/preservation-command-checkpoints.mjs';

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
  // The fake reviewer below is specific to this fixture. Check its citation
  // applies to every individual input, including the other-device control.
  for (const probe of prepared.flatMap(item => item.probes)) {
    assert.equal(probe.command, 'createBooking');
    assert.ok([60 * 60_000, 120 * 60_000].includes(Date.parse(probe.input.end) - Date.parse(probe.input.start)));
  }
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
  const previous = { number: 1, request: null, contract: before, verification: priorVerification };
  const originalCandidate = { contract: after, verification };
  const versions = new Map([[1, structuredClone(previous)]]);
  const trustedVersion = number => versions.get(number);
  const trustedOriginals = number => number >= 2 ? [change] : [];
  let calls = 0;
  const options = { previous, candidate: originalCandidate, originals: [change], trustedVersion, trustedOriginals,
    async ask(_stage, _prompt, input) {
      calls++;
      assert.ok(input.sources.length > 0);
      assert.ok(input.sources.every(source => source.text === change && source.kind !== 'question'));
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
  const adopted = { ...candidate, number: 2, request: 'adopted-test' };
  versions.set(2, structuredClone(adopted));
  assert.equal(verifyPersistedCommandCheckpoints(adopted, { now: verification.now, trustedVersion, trustedOriginals }).held, 7);
  assert.equal(recheckPersistedCommandCheckpoints(adopted, candidate, { now: verification.now, trustedVersion, trustedOriginals }).held, 48);
  // Old snapshots include system creation timestamps. Replaying them years
  // later must use the clock at which the adopted receipt was established.
  assert.equal(verifyPersistedCommandCheckpoints(adopted, { now: '2029-01-01T00:00:00.000Z', trustedVersion, trustedOriginals }).held, 7);
  assert.equal(recheckPersistedCommandCheckpoints(adopted, candidate, { now: '2029-01-01T00:00:00.000Z', trustedVersion, trustedOriginals }).held, 48);
  const changedClock = structuredClone(adopted);
  changedClock.verification.now = '2028-01-01T00:00:00.000Z';
  assert.throws(() => verifyPersistedCommandCheckpoints(changedClock, { now: verification.now,
    trustedVersion: number => number === 2 ? changedClock : previous, trustedOriginals }),
    error => error.diagnostic?.reason === 'CHECKPOINT_BINDING_CHANGED');
  assert.throws(() => verifyPersistedCommandCheckpoints(adopted, { trustedVersion }),
    error => error.diagnostic?.reason === 'CHECKPOINT_SOURCE_ANCHOR_REQUIRED');
  assert.throws(() => verifyPersistedCommandCheckpoints(adopted, { trustedVersion, trustedOriginals: () => [] }),
    error => error.diagnostic?.reason === 'CHECKPOINT_SOURCE_ANCHOR_MISMATCH');
  const externalCandidate = { ...originalCandidate, extern: { externalRule: 'placeholder' } };
  await assert.rejects(recoverCommandCheckpoints({ ...options, candidate: externalCandidate }),
    error => error.diagnostic?.reason === 'CHECKPOINT_EXTERN_UNSUPPORTED');
  const altered = structuredClone(candidate);
  altered.contract.queries.find(query => query.id === 'listDeviceBookings').where = false;
  assert.throws(() => recheckPersistedCommandCheckpoints(adopted, altered, { now: verification.now, trustedVersion, trustedOriginals }),
    error => error.code === 'BUSINESS_REGRESSION');
  // A later explicit policy may allow a previously rejected operation. The
  // current prototype deliberately blocks it until an independently reviewed,
  // version-bound replacement exists; this is a known functional limitation.
  const laterChange = '以后每次预约改为60分钟，间隔仍为10分钟，已有预约保持不变。';
  const laterCandidate = structuredClone(candidate);
  laterCandidate.contract.commands.find(command => command.id === 'createBooking').guard[2][2][2] = 3_600_000;
  laterCandidate.verification.sources.push({ id: 's9', text: laterChange });
  assert.throws(() => recheckPersistedCommandCheckpoints(adopted, laterCandidate, { trustedVersion, trustedOriginals }),
    error => error.diagnostic?.reason === 'CHECKPOINT_RECHECK_CHANGED');
  assert.throws(() => verifyPersistedCommandCheckpoints({ ...forged, number: 2, request: 'adopted-test' }, { now: verification.now, trustedVersion, trustedOriginals }),
    error => error.diagnostic?.reason === 'CHECKPOINT_VERSION_ANCHOR_MISMATCH');
  assert.throws(() => verifyPersistedCommandCheckpoints(adopted, { now: verification.now }),
    error => error.diagnostic?.reason === 'CHECKPOINT_VERSION_ANCHOR_REQUIRED');
  assert.throws(() => verifyPersistedCommandCheckpoints(adopted, { now: verification.now,
    trustedVersion: number => number === 2 ? adopted : undefined, trustedOriginals }),
    error => error.diagnostic?.reason === 'CHECKPOINT_VERSION_ANCHOR_MISMATCH');
  const originLost = structuredClone(adopted);
  originLost.verification.preservationCommandCheckpoints = [];
  const later = { ...structuredClone(adopted), number: 3, request: 'later' };
  assert.throws(() => verifyPersistedCommandCheckpoints(later, { now: verification.now,
    trustedVersion: number => number === 3 ? later : number === 2 ? originLost : previous, trustedOriginals }),
    error => error.diagnostic?.reason === 'CHECKPOINT_ORIGIN_MISSING');
  await assert.rejects(recoverCommandCheckpoints({ ...options, previous: { ...previous, contract: after } }),
    error => error.diagnostic?.reason === 'CHECKPOINT_VERSION_ANCHOR_MISMATCH');
  const invalidPlan = structuredClone(originalCandidate);
  invalidPlan.verification.scenarios[0].steps[0].expect.status = 'denied';
  await assert.rejects(recoverCommandCheckpoints({ ...options, candidate: invalidPlan }),
    error => error.diagnostic?.reason === 'CHECKPOINT_VERIFICATION_CHANGED');
  for (const now of [undefined, 'tomorrow', '2026-02-30T00:00:00.000Z']) {
    const withoutClock = structuredClone(originalCandidate);
    withoutClock.verification.now = now;
    await assert.rejects(recoverCommandCheckpoints({ ...options, candidate: withoutClock }),
      error => error.diagnostic?.reason === 'CHECKPOINT_CLOCK_INVALID');
  }
});

test('history deduplicates only identical scenarios with identical source records', () => {
  const { before } = data();
  const scenario = structuredClone(before.scenarios[0]);
  const previous = { contract: before, verification: { sources: before.sources, scenarios: [scenario], passedIds: [scenario.id],
    preservationHistory: [{ sources: before.sources, scenario }] } };
  assert.equal(commandCheckpointHistory(previous).length, before.scenarios.length);
  previous.verification.preservationHistory[0].sources = [{ id: 'different', text: 'different evidence' }];
  assert.equal(commandCheckpointHistory(previous).length, before.scenarios.length + 1);
});

test('a later correction exposes only the changed checkpoints on their original full snapshots', async () => {
  const { before, after, verification, priorVerification } = data();
  const previous = { number: 1, request: null, contract: before, verification: priorVerification };
  const first = await recoverCommandCheckpoints({ previous, candidate: { contract: after, verification }, originals: [change],
    trustedVersion: number => number === 1 ? previous : undefined, trustedOriginals: () => [],
    ask: async (_stage, _prompt, input) => JSON.stringify({ answers: input.probes.map(({ id }) =>
      ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' })) }) });
  // A synthetic later decision, never a user answer or an adopted receipt.
  const later = structuredClone(after);
  later.commands.find(command => command.id === 'createBooking').guard[2][2][2] = 3_600_000;
  let compared = 0, changed = 0;
  for (const { receipt, sources } of first.verification.preservationCommandCheckpoints) {
    const params = { before, scenario: receipt.scenario, sources, now: verification.now };
    const baseline = prepareCommandCheckpoints({ ...params, after: before });
    const next = prepareCommandCheckpoints({ ...params, after: later });
    for (let index = 0; index < receipt.checkpoints.length; index++) {
      const saved = receipt.checkpoints[index], current = next.checkpoints[index];
      assert.deepEqual(current.initial, saved.initial);
      compared++;
      if (isDeepStrictEqual(saved.expected, current.expected) && isDeepStrictEqual(saved.after, current.after)) continue;
      changed++;
      assert.equal(saved.expected.status, 'denied');
      assert.equal(current.expected.status, 'ok');
      assert.deepEqual(current.expected, baseline.checkpoints[index].expected);
      assert.deepEqual(current.after, baseline.checkpoints[index].after);
      const input = receipt.scenario.steps[index].input;
      assert.equal(Date.parse(input.end) - Date.parse(input.start), 60 * 60_000);
    }
  }
  assert.equal(compared, 48);
  assert.equal(changed, 7);
});

test('a version resolver reads a simulated adopted SQLite chain and refuses a rolled-back origin', async t => {
  const { before, after, verification, priorVerification } = data();
  const filename = tempFile(t);
  openKernel(before, { filename }).close();
  const html = '<html><body>synthetic</body></html>';
  startTrial(filename, { contract: before, html, verification: priorVerification });
  const trustedVersion = number => {
    try { return version(filename, number); } catch { return undefined; }
  };
  // The real integration must resolve this from the trusted conversation;
  // this isolated test deliberately supplies a simulated journal.
  const journal = new Map([[2, [change]]]);
  const trustedOriginals = number => journal.get(number) ?? [];
  const previous = trustedVersion(1);
  const candidate = await recoverCommandCheckpoints({ previous, candidate: { contract: after, html, verification },
    originals: [change], trustedVersion, trustedOriginals, ask: async (_stage, _prompt, input) => JSON.stringify({ answers:
      input.probes.map(({ id }) => ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' })) }) });
  const actors = { 'member-1': { id: 'member-1', roles: ['member'] } };
  const draft = previewChange({ filename, candidate, actors });
  const adopted = draft.adopt('simulated-checkpoint-adoption');
  assert.equal(adopted.number, 2);
  assert.equal(verifyPersistedCommandCheckpoints(adopted, { now: verification.now, trustedVersion, trustedOriginals }).held, 7);
  rollbackToVersion(filename, { versionNumber: 1 });
  assert.throws(() => verifyPersistedCommandCheckpoints(adopted, { now: verification.now, trustedVersion, trustedOriginals }),
    error => error.diagnostic?.reason === 'CHECKPOINT_VERSION_ANCHOR_MISMATCH');
});
