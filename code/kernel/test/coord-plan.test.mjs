import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runPlan } from '../gen/coordinator.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { digest } from '../runtime/storage.mjs';
import { actors, entryContract, trace } from './coord-fixture.mjs';
import { tempFile } from './database.mjs';

const task = (id, properties = {}) => ({ id, stage: 'verify', run: () => id, ...properties });

test('invalid plans fail before any task or recorder node starts', async () => {
  const recorder = trace();
  const fixtures = [
    ['PLAN_DUPLICATE', [task('a'), task('a')]],
    ['PLAN_UNKNOWN_DEPENDENCY', [task('a', { dependsOn: ['missing'] })]],
    ['PLAN_CYCLE', [task('a', { dependsOn: ['b'] }), task('b', { dependsOn: ['a'] })]],
    ['PLAN_CYCLE', [task('a', { reads: ['x'], writes: ['y'] }), task('b', { reads: ['y'], writes: ['x'] })]],
    ['PLAN_WRITE_CONFLICT', [task('a', { writes: ['x'] }), task('b', { writes: ['x/y'] })]],
    ['PLAN_FIELD', [task('a', { writes: ['../outside'] })]],
    ['PLAN_TASK', [task('a', { executor: 'phantom' })]],
  ];
  for (const [code, tasks] of fixtures) await assert.rejects(runPlan({ tasks, orchestration: recorder.api }), { code });
  assert.deepEqual(recorder.events, []);
  const accepted = await runPlan({ tasks: [task('b', { dependsOn: ['a'], writes: ['x/y'] }), task('a', { writes: ['x'] })] });
  assert.equal(accepted.b.status, 'fulfilled');
});

test('registry chooses a capability using scope and the actual inputs, and isolates failure', async () => {
  const recorder = trace();
  const capabilities = [
    { id: 'fallback', executor: 'model', stages: ['verify'], reads: ['basis'], run: () => 'fallback' },
    { id: 'local', executor: 'kernel', stages: ['verify'], reads: ['basis'],
      validateInput: ({ seed }) => Number.isInteger(seed?.value),
      validateOutput: value => Number.isInteger(value), run: ({ seed }) => seed.value * 2 },
    { id: 'invalid', executor: 'tool', stages: ['inspectView'],
      validateOutput: () => false, run: () => 'partial' },
  ];
  const failedOutputs = () => assert.fail('blocked capability was started');
  const results = await runPlan({ capabilities, orchestration: recorder.api, tasks: [
    task('result', { run: undefined, reads: ['basis/input'] }),
    task('seed', { stage: 'contract', writes: ['basis/input'], run: () => 7 }),
    task('fallback', { run: undefined }),
    task('missing', { stage: 'render', run: undefined }),
    task('input', { run: undefined, capability: 'local' }),
    task('invalid', { stage: 'inspectView', run: undefined, capability: 'invalid' }),
    task('blocked', { dependsOn: ['missing', 'input', 'invalid'], run: failedOutputs }),
  ] });
  assert.equal(results.result.value, 14);
  assert.equal(results.fallback.value, 'fallback');
  assert.equal(results.missing.reason.code, 'PLAN_CAPABILITY_UNAVAILABLE');
  assert.equal(results.input.reason.code, 'PLAN_INPUT');
  assert.equal(results.invalid.reason.code, 'PLAN_OUTPUT');
  assert.equal(results.blocked.status, 'blocked');
  assert.equal(recorder.task('result')[0].executor, 'kernel');
  assert.equal(recorder.task('fallback')[0].executor, 'model');
  assert.deepEqual(recorder.task('result')[0].dependsOn, [recorder.task('seed')[0].actual]);
  assert.ok(recorder.events.some(event => event.task === 'blocked' && event.event === 'pending'));
  await assert.rejects(runPlan({ capabilities, tasks: [task('bad', { run: undefined, writes: ['outside'] })] }),
    { code: 'PLAN_CAPABILITY_SCOPE' });
});

test('a real counterexample supersedes only dependent work while an independent check proceeds', { timeout: 5000 }, async t => {
  const independentGate = Promise.withResolvers(), observedRefusal = Promise.withResolvers();
  t.after(() => independentGate.resolve());
  const recorder = trace((node, info) => {
    if (node.id === 'deliver' && info.status === 'blocked') observedRefusal.resolve();
  });
  const directory = dirname(tempFile(t)), delivered = join(directory, 'current.html');
  const attempts = { contract: 0, verify: 0, render: 0, independent: 0, deliver: 0 };
  const counterexamples = [];
  const dependent = revision => [
    task('verify', { reads: ['working/contract'], run: ({ contract }) => {
      attempts.verify++;
      using kernel = openKernel(contract.value);
      const { id } = kernel.command('create', actors.a, { alias: 'example' });
      const other = kernel.command('remove', actors.b, { id });
      if (other.status !== 'denied') {
        counterexamples.push({ expected: 'denied', observed: other.status });
        throw Object.assign(new Error('Unexpected operation result'), { code: 'COUNTEREXAMPLE' });
      }
      assert.equal(kernel.query('list', actors.a).rows.length, 1);
      assert.equal(kernel.command('remove', actors.a, { id }).status, 'ok');
      return digest(contract.value);
    }, writes: ['verification/access'] }),
    task('render', { stage: 'render', reads: ['working/contract'], writes: ['view/page'], artifact: `view-${revision}.html`,
      run: ({ contract }) => {
        attempts.render++;
        const file = join(directory, `view-${revision}.html`), basis = digest(contract.value);
        writeFileSync(file, `<html><body data-contract="${basis}"></body></html>`, { flag: 'wx' });
        return { basis, file };
      } }),
    task('deliver', { stage: 'deliver', reads: ['view/page', 'verification/access'], artifact: 'current.html',
      run: ({ verify, render }) => {
        attempts.deliver++;
        assert.equal(verify.value, render.value.basis);
        copyFileSync(render.value.file, delivered);
        return verify.value;
      } }),
  ];
  const revision = relaxed => task('contract', { stage: 'contract', writes: ['working/contract'],
    run: () => { attempts.contract++; return entryContract({ relaxed }); } });
  const initial = runPlan({ tasks: [revision(true), ...dependent(1),
    task('independent', { reads: ['unchanged/contract'], run: async () => {
      attempts.independent++;
      await independentGate.promise;
      using kernel = openKernel(entryContract({ legacy: true }));
      return kernel.command('create', actors.a, { alias: 'independent' }).status;
    } })], orchestration: recorder.api });
  await observedRefusal.promise;
  assert.equal(attempts.independent, 1);
  assert.equal(recorder.task('independent')[0].status, undefined);
  assert.equal(attempts.deliver, 0);
  assert.equal(existsSync(delivered), false);
  assert.deepEqual(counterexamples, [{ expected: 'denied', observed: 'ok' }]);
  recorder.api.decide({ route: 'graph', method: 'contract', reason: 'COUNTEREXAMPLE', preserve: ['unchanged'] });
  const repaired = await runPlan({ tasks: [revision(false), ...dependent(2)], orchestration: recorder.api });
  assert.equal(repaired.deliver.status, 'fulfilled');
  assert.ok(readFileSync(delivered, 'utf8').includes(repaired.verify.value));
  assert.ok(!readFileSync(delivered, 'utf8').includes(digest(entryContract({ relaxed: true }))));
  assert.deepEqual(attempts, { contract: 2, verify: 2, render: 2, independent: 1, deliver: 1 });
  assert.ok(recorder.task('render').length === 2 && recorder.task('render')[0].status === 'superseded');
  assert.ok(recorder.events.some(event => event.task === 'verify' && event.code === 'COUNTEREXAMPLE'));
  assert.deepEqual(recorder.task('deliver')[1].dependsOn.sort(),
    [recorder.task('verify')[1].actual, recorder.task('render')[1].actual].sort());
  independentGate.resolve();
  const original = await initial;
  assert.equal(original.render.reason.code, 'PLAN_SUPERSEDED');
  assert.equal(original.independent.value, 'ok');
  t.diagnostic(JSON.stringify({ attempts, counterexamples, deliveredBasis: repaired.deliver.value, decisions: recorder.decisions,
    nodes: [...recorder.nodes.values()], events: recorder.events }));
});

test('a late writer is drained and its obsolete result cannot enter the new plan', { timeout: 5000 }, async t => {
  const release = Promise.withResolvers(), started = Promise.withResolvers();
  t.after(() => release.resolve());
  const recorder = trace();
  let value, aborted;
  const first = runPlan({ orchestration: recorder.api, tasks: [
    task('write', { writes: ['view/page'], run: async (_inputs, { id, signal }) => {
      assert.equal(id, recorder.task('write')[0].actual);
      started.resolve();
      await release.promise;
      aborted = signal.aborted;
      value = 'obsolete';
      return value;
    } }),
    task('read', { reads: ['view/page'], run: () => assert.fail('obsolete reader dispatched') }),
  ] });
  await started.promise;
  await assert.rejects(runPlan({ orchestration: recorder.api, tasks: [task('write'), task('consumer', { dependsOn: ['read'] })] }),
    { code: 'PLAN_STALE_INPUT' });
  const next = runPlan({ orchestration: recorder.api, tasks: [
    task('write', { writes: ['view/page'], run: () => { value = 'current'; return value; } }),
    task('read', { reads: ['view/page'], run: ({ write }) => write.value }),
  ] });
  const parallel = await runPlan({ orchestration: recorder.api, tasks: [task('other', { run: () => 'unchanged' })] });
  assert.equal(parallel.other.value, 'unchanged');
  assert.equal(recorder.task('write').length, 1);
  release.resolve();
  assert.equal((await first).write.reason.code, 'PLAN_SUPERSEDED');
  assert.equal((await next).read.value, 'current');
  assert.equal(value, 'current');
  assert.equal(aborted, true);
  assert.deepEqual(recorder.task('write')[1].dependsOn, [recorder.task('write')[0].actual]);
  assert.deepEqual(recorder.task('read')[1].dependsOn, [recorder.task('write')[1].actual]);
});

test('explicit invalidation discards an old branch even if the replacement uses new identifiers', async () => {
  const recorder = trace();
  await runPlan({ orchestration: recorder.api, tasks: [task('a'), task('b', { dependsOn: ['a'] }), task('independent')] });
  const result = await runPlan({ orchestration: recorder.api, invalidate: ['a'], tasks: [
    task('c', { dependsOn: ['independent'], run: ({ independent }) => independent.value }),
  ] });
  assert.equal(result.c.value, 'independent');
  assert.equal(recorder.task('a')[0].status, 'superseded');
  assert.equal(recorder.task('b')[0].status, 'superseded');
  assert.deepEqual(recorder.task('c')[0].dependsOn, [recorder.task('independent')[0].actual]);
});
