import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runDelivery } from '../gen/coordinator.mjs';
import { exportApplication } from '../export/index.mjs';
import { fileHash } from '../export/release-record.mjs';
import { entryContract, trace } from './coord-fixture.mjs';

const alice = { id: 'a', roles: ['member'] }, bob = { id: 'b', roles: ['member'] };
const row = { _id: 1, _createdBy: 'a', alias: 'example', ownerKey: 'a' };
// Fixed by the test from the separately stated ownership requirement, not
// derived from the candidate guard or its authored scenarios.
const expectation = { aligned: true, sources: [{ id: 'independent_request', text: 'Only the creator may remove an entry.' }],
  passedIds: ['ownership'], scenarios: [{ id: 'ownership', sources: ['independent_request'], steps: [
    { actor: alice, command: 'create', input: { alias: 'example' }, expect: { status: 'ok', id: 1 } },
    { actor: bob, command: 'remove', input: { id: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'remove' } },
    { actor: alice, query: 'list', expect: { status: 'ok', rows: [row] } },
    { actor: alice, command: 'remove', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
    { actor: alice, query: 'list', expect: { status: 'ok', rows: [] } },
  ] }] };

function fixture(t, { relaxed = false, verification = expectation } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aisep-native-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'release'), recorder = trace();
  const current = { number: 1, contract: entryContract({ relaxed }), verification,
    html: '<!doctype html><html><body>isolated local test</body></html>' };
  return { root, directory, recorder, current,
    options: { current, directory, orchestration: recorder.api,
      build: () => exportApplication(current, directory), nativeAcceptance: { scenarioIds: ['ownership'] } } };
}

test('native delivery runs the fixed local HTTP acceptance before delivery and preserves its provenance', { timeout: 15000 }, async t => {
  const { options, directory, recorder } = fixture(t);
  let finalized = 0;
  options.finalizeDelivery = receipt => {
    assert.ok(existsSync(join(directory, 'checks', 'native-acceptance.json')));
    finalized++;
    return { ...receipt, finalizeMarker: 'synthetic' };
  };
  const receipt = await runDelivery(options);
  assert.equal(finalized, 1);
  assert.equal(receipt.finalizeMarker, 'synthetic');
  const check = receipt.executionEvidence.nativeAcceptance;
  assert.equal(check.passed, true);
  assert.equal(check.executor, 'kernel-native');
  assert.equal(check.transport, 'local-http');
  assert.equal(check.expectationIndependence, 'unknown');
  assert.deepEqual(check.scenarioIds, ['ownership']);
  assert.equal(check.report.independentScenarios, 1);
  assert.equal(check.report.independentSteps, 5);
  assert.match(check.expectationsHash, /^[a-f0-9]{64}$/u);
  const saved = readFileSync(join(directory, 'checks', 'native-acceptance.json'));
  assert.equal(fileHash(saved), check.evidenceHash);
  assert.deepEqual(JSON.parse(saved).scenarioIds, ['ownership']);
  assert.equal(recorder.task('acceptance.native')[0].status, 'completed');
  assert.equal(recorder.task('deliver')[0].status, 'completed');
  assert.ok(receipt.executionEvidence.tasks.find(item => item.taskId === 'deliver').dependencies.includes('checkFinal'));
  assert.equal(existsSync(join(directory, 'data', 'app.sqlite')), false);
});

test('native delivery rejects a candidate that violates the separately fixed ownership expectation', { timeout: 15000 }, async t => {
  const { options, recorder } = fixture(t, { relaxed: true });
  await assert.rejects(runDelivery(options), error => {
    assert.equal(error.code, 'DELIVERY_NATIVE_ACCEPTANCE_FAILED');
    assert.equal(error.acceptance.failure.scenario, 'ownership');
    assert.equal(error.acceptance.failure.step, 2);
    assert.equal(error.acceptance.failure.group, 'expectation');
    return true;
  });
  assert.equal(recorder.task('acceptance.native')[0].status, 'failed');
  assert.equal(recorder.task('deliver')[0].status, 'blocked');
});

test('a failed handoff preparation blocks the check and delivery', async t => {
  const { options, recorder } = fixture(t);
  options.nativeAcceptance.beforeCheck = () => { throw Object.assign(new Error('handoff failed'), { code: 'HANDOFF_FAILED' }); };
  await assert.rejects(runDelivery(options), { code: 'HANDOFF_FAILED' });
  assert.equal(recorder.task('handoff')[0].status, 'failed');
  assert.equal(recorder.task('acceptance.native')[0].status, 'blocked');
  assert.equal(recorder.task('deliver')[0].status, 'blocked');
});

test('a later handoff failure retains an already observed acceptance result without delivering', { timeout: 15000 }, async t => {
  const { options, recorder } = fixture(t);
  let finalized = false;
  options.finalizeDelivery = receipt => { finalized = true; return receipt; };
  options.nativeAcceptance.beforeDeliver = () => { throw Object.assign(new Error('stale'), { code: 'STALE_BASE' }); };
  await assert.rejects(runDelivery(options), error => {
    assert.equal(error.code, 'STALE_BASE');
    assert.equal(error.nativeAcceptance.passed, true);
    assert.match(error.nativeAcceptance.releaseHash, /^[a-f0-9]{64}$/u);
    return true;
  });
  assert.equal(recorder.task('acceptance.native')[0].status, 'completed');
  assert.equal(recorder.task('deliver')[0].status, 'blocked');
  assert.equal(finalized, false);
});

test('native acceptance refuses missing scenarios and does not run an unsupported extern', async t => {
  const missing = fixture(t, { verification: undefined });
  delete missing.current.verification;
  assert.throws(() => runDelivery(missing.options), { code: 'DELIVERY_NATIVE_EXPECTATIONS_MISSING' });
  assert.equal(existsSync(missing.directory), false);
  const external = fixture(t);
  external.current.extern = { extension: 'throw new Error("must not execute")' };
  assert.throws(() => runDelivery(external.options), { code: 'DELIVERY_NATIVE_EXTERN_UNAVAILABLE' });
  assert.equal(existsSync(external.directory), false);
});

test('the authored scenario copied as its own purported independent expectation is refused', t => {
  const { options, current, directory } = fixture(t);
  current.contract.scenarios = [{ ...structuredClone(expectation.scenarios[0]), sources: ['request'] }];
  assert.throws(() => runDelivery(options), { code: 'DELIVERY_NATIVE_EXPECTATION_DUPLICATED' });
  assert.equal(existsSync(directory), false);
});

test('same-source mode cannot disguise a different expectation as an authored copy', t => {
  const { options, directory } = fixture(t);
  options.nativeAcceptance = { scenarioIds: [], sameSourceOnly: true };
  assert.throws(() => runDelivery(options), { code: 'DELIVERY_NATIVE_EXPECTATIONS_MISSING' });
  assert.equal(existsSync(directory), false);
});

test('an unselected authored duplicate cannot be counted as an independent expectation', async t => {
  const { options, current, directory } = fixture(t);
  const authored = { id: 'authored', sources: ['request'], steps: structuredClone(expectation.scenarios[0].steps.slice(0, 1)) };
  current.contract.scenarios = [authored];
  current.verification = structuredClone(expectation);
  current.verification.scenarios.push({ ...authored, id: 'copied', sources: ['independent_request'] });
  current.verification.passedIds.push('copied');
  await assert.rejects(async () => await runDelivery(options), { code: 'DELIVERY_NATIVE_EXPECTATION_DUPLICATED' });
  assert.equal(existsSync(directory), false);
});

test('native evidence identifies all executed expectations when the requested subset is smaller', { timeout: 15000 }, async t => {
  const { options, current } = fixture(t);
  current.verification = structuredClone(expectation);
  current.verification.scenarios.push({ id: 'additional', sources: ['independent_request'],
    steps: structuredClone(expectation.scenarios[0].steps.slice(0, 1)) });
  current.verification.passedIds.push('additional');
  const check = (await runDelivery(options)).executionEvidence.nativeAcceptance;
  assert.deepEqual(check.scenarioIds, ['ownership']);
  assert.deepEqual(check.executedScenarioIds, ['ownership', 'additional']);
  assert.equal(check.report.independentScenarios, 2);
  assert.equal(check.report.independentSteps, 6);
});

test('altering the native acceptance receipt before final inventory blocks delivery', { timeout: 15000 }, async t => {
  const { options, recorder } = fixture(t);
  options.checks = [{ id: 'tamper', run: (_manifest, directory) => {
    appendFileSync(join(directory, 'checks', 'native-acceptance.json'), ' ');
    return true;
  } }];
  await assert.rejects(runDelivery(options), { code: 'DELIVERY_NATIVE_ACCEPTANCE_EVIDENCE' });
  assert.equal(recorder.task('deliver')[0].status, 'blocked');
});

test('a verified installed source requires both an isolated migration rehearsal and native acceptance', { timeout: 20000 }, async t => {
  const { root, options, current, recorder } = fixture(t);
  const source = join(root, 'source');
  const prior = exportApplication({ ...current, number: 1 }, source);
  const add = spawnSync(process.execPath, ['app/cli.mjs', 'add', 'sample', 'member'], {
    cwd: source, input: 'synthetic-local-account\n', encoding: 'utf8', windowsHide: true,
  });
  assert.equal(add.status, 0, add.stderr);
  const db = join(source, 'data', 'app.sqlite'), before = fileHash(readFileSync(db));
  current.number = 2;
  options.installation = { kind: 'installed', directory: source, releaseHash: prior.releaseHash };
  const receipt = await runDelivery(options);
  assert.equal(receipt.executionEvidence.nativeAcceptance.passed, true);
  assert.equal(recorder.task('preserve')[0].status, 'completed');
  assert.equal(recorder.task('preview')[0].status, 'completed');
  assert.equal(recorder.task('acceptance.native')[0].status, 'completed');
  assert.equal(recorder.task('deliver')[0].status, 'completed');
  assert.equal(fileHash(readFileSync(db)), before);
  assert.equal(existsSync(join(receipt.directory, 'checks', 'migration-preview.json')), true);
  assert.equal(existsSync(join(receipt.directory, 'checks', 'native-acceptance.json')), true);
});

test('a later specification number alone does not claim an installed source or migration rehearsal', t => {
  const { options, current, recorder } = fixture(t);
  current.number = 2;
  delete options.nativeAcceptance;
  const receipt = runDelivery(options);
  assert.equal(receipt.number, 2);
  assert.equal(recorder.decisions[0].reason, 'DELIVERY_TARGET_UNKNOWN');
  assert.equal(recorder.task('preserve').length, 0);
  assert.equal(recorder.task('preview').length, 0);
});
