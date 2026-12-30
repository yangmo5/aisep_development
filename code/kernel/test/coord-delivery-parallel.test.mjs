import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runDelivery } from '../gen/coordinator.mjs';
import { exportApplication } from '../export/index.mjs';
import { fileHash, inspectRelease } from '../export/release-record.mjs';
import { entryContract, trace } from './coord-fixture.mjs';
import { beginKernelRun, readKernelRuns } from '../../server/core/kernel-orchestration.mjs';

const current = { number: 1, contract: entryContract(), html: '<!doctype html><html><body>test</body></html>' };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'aisep-local-delivery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'release'), recorder = trace();
  return { root, directory, recorder, build: () => exportApplication(current, directory) };
}

test('native delivery overlaps two independent injected checks only after the real package exists', { timeout: 5000 }, async t => {
  const { directory, recorder, build } = fixture(t);
  const release = Promise.withResolvers(), bothStarted = Promise.withResolvers();
  t.after(() => release.resolve());
  const started = [];
  const check = id => ({ id, boundary: { mode: 'read-only', reads: ['release/files'], writes: [], evidence: 'local test check' },
    run: async (_manifest, target) => {
      assert.equal(existsSync(join(target, 'release-manifest.json')), true);
      started.push(id);
      if (started.length === 2) bothStarted.resolve(true);
      await release.promise;
      return true;
    } });
  let pending;
  try {
    pending = runDelivery({ current, directory, orchestration: recorder.api, build, maxConcurrency: 2,
      checks: [check('left'), check('right')] });
  } catch (error) { release.resolve(); throw error; }
  const overlap = await Promise.race([bothStarted.promise, new Promise(resolve => setTimeout(() => resolve(false), 150))]);
  release.resolve();
  const receipt = await pending;
  assert.equal(overlap, true);
  assert.equal(inspectRelease(directory).integrity, 'verified');
  const [left, right] = receipt.executionEvidence.checks;
  assert.equal(left.status, 'passed');
  assert.equal(right.status, 'passed');
  assert.ok(Date.parse(left.startedAt) <= Date.parse(right.endedAt));
  assert.ok(Date.parse(right.startedAt) <= Date.parse(left.endedAt));
  assert.equal(left.boundary.assurance, 'injected-declaration');
  assert.equal(recorder.task('deliver')[0].status, 'completed');
});

test('native delivery serializes conflicting or unverified injected checks', async t => {
  for (const declared of [true, false]) {
    const { directory, recorder, build } = fixture(t);
    let active = 0, maximum = 0;
    const check = id => ({ id,
      ...(declared && { boundary: { mode: 'isolated-write', reads: ['release/files'], writes: ['scratch/same'],
        evidence: 'local test check' } }),
      run: async () => { active++; maximum = Math.max(maximum, active);
        await new Promise(resolve => setTimeout(resolve, 20)); active--; return true; },
    });
    const receipt = await runDelivery({ current, directory, orchestration: recorder.api, build, maxConcurrency: 2,
      checks: [check('first'), check('second')] });
    assert.equal(maximum, 1);
    assert.ok(receipt.executionEvidence.checks[1].waitReasons.some(item => item.code ===
      (declared ? 'TASK_SCOPE_CONFLICT' : 'TASK_BOUNDARY_UNVERIFIED')));
    assert.equal(recorder.task('deliver')[0].status, 'completed');
  }
});

test('native delivery rejects a failed injected check and blocks delivery', async t => {
  const { directory, recorder, build } = fixture(t);
  await assert.rejects(runDelivery({ current, directory, orchestration: recorder.api, build, maxConcurrency: 2,
    checks: [{ id: 'failure', run: async () => false }] }), { code: 'PLAN_OUTPUT' });
  assert.equal(recorder.task('check.failure')[0].status, 'failed');
  assert.equal(recorder.task('deliver')[0].status, 'blocked');
});

test('native delivery refuses a package changed by a check after the first inventory', async t => {
  for (const maxConcurrency of [1, 2]) {
    const { directory, recorder, build } = fixture(t);
    const invoke = () => runDelivery({ current, directory, orchestration: recorder.api, build, maxConcurrency,
      checks: [{ id: 'mutate', run: (_manifest, target) => {
        writeFileSync(join(target, 'ui', 'index.html'), '<html>unexpected</html>');
        return true;
      } }] });
    if (maxConcurrency === 1) assert.throws(invoke, { code: 'DELIVERY_PACKAGE_MISMATCH' });
    else await assert.rejects(invoke(), { code: 'DELIVERY_PACKAGE_MISMATCH' });
    assert.equal(recorder.task('deliver')[0].status, 'blocked');
  }
});

test('a failed check does not prevent another check from running after a scope conflict', async t => {
  const { directory, recorder, build } = fixture(t);
  const calls = [];
  const boundary = { mode: 'isolated-write', reads: ['release/files'], writes: ['scratch/shared'], evidence: 'local test check' };
  await assert.rejects(runDelivery({ current, directory, orchestration: recorder.api, build, maxConcurrency: 2,
    checks: [
      { id: 'fails', boundary, run: async () => { calls.push('fails'); return false; } },
      { id: 'still-runs', boundary, run: async () => { calls.push('still-runs'); return true; } },
    ] }), { code: 'PLAN_OUTPUT' });
  assert.deepEqual(calls, ['fails', 'still-runs']);
  assert.equal(recorder.task('check.fails')[0].status, 'failed');
  assert.equal(recorder.task('check.still-runs')[0].status, 'completed');
  assert.equal(recorder.task('deliver')[0].status, 'blocked');
});

test('native delivery forbids checks that declare writes to the released package', async t => {
  const { directory, recorder, build } = fixture(t);
  let checkRan = false, buildRan = false;
  assert.throws(() => runDelivery({ current, directory, orchestration: recorder.api, maxConcurrency: 2,
    build: () => { buildRan = true; return build(); },
    checks: [{ id: 'bad', boundary: { mode: 'isolated-write', reads: [], writes: ['release'], evidence: 'local test' },
      run: async () => { checkRan = true; return true; } }],
  }), { code: 'DELIVERY_CHECK_SCOPE' });
  assert.equal(buildRan, false);
  assert.equal(checkRan, false);
  assert.equal(existsSync(directory), false);
});

test('the actual native delivery recorder retains overlapping checks and dependencies', { timeout: 5000 }, async t => {
  const { root, directory, build } = fixture(t);
  const run = beginKernelRun(root, { requestId: 'isolated-delivery', kind: 'delivery', mode: 'local',
    baseRevision: 1, baseHash: 'a'.repeat(64) });
  const release = Promise.withResolvers(), both = Promise.withResolvers();
  t.after(() => release.resolve());
  let started = 0;
  const check = id => ({ id, boundary: { mode: 'read-only', reads: ['release/files'], writes: [], evidence: 'local test check' },
    run: async () => { if (++started === 2) both.resolve(); await release.promise; return true; } });
  const pending = runDelivery({ current, directory, orchestration: run.api, build, maxConcurrency: 2,
    checks: [check('first'), check('second')] });
  await both.promise;
  release.resolve();
  await pending;
  run.finish('completed');
  const saved = readKernelRuns(root).find(item => item.id);
  const checks = saved.nodes.filter(node => node.stage === 'checkPackage' && node.startedAt && node.finishedAt);
  assert.ok(checks.length >= 4);
  assert.ok(saved.events.filter(event => event.type === 'node-start').length >= 7);
});

test('installed native delivery includes an isolated rehearsal and an additional check', async t => {
  const { root } = fixture(t);
  const before = { ...current, contract: entryContract({ legacy: true }) };
  const original = join(root, 'old'), prior = exportApplication(before, original);
  // Initialize an isolated baseline, never a user's installed data.
  const { spawnSync } = await import('node:child_process');
  const add = spawnSync(process.execPath, ['app/cli.mjs', 'add', 'local-test', 'member'], {
    cwd: original, input: 'synthetic-local-account\n', encoding: 'utf8', windowsHide: true,
  });
  assert.equal(add.status, 0, add.stderr);
  const next = { ...current, number: 2 }, target = join(root, 'next');
  const receipt = await runDelivery({ current: next, directory: target, maxConcurrency: 2,
    installation: { kind: 'installed', directory: original, releaseHash: prior.releaseHash,
      mapping: { entry: { set: { ownerKey: ['row', '_createdBy'] } } } },
    build: () => exportApplication(next, target),
    checks: [{ id: 'read', boundary: { mode: 'read-only', reads: ['release/files'], writes: [], evidence: 'local test' },
      run: async () => true }],
  });
  assert.equal(receipt.executionEvidence.tasks.find(item => item.taskId === 'preview').status, 'completed');
  assert.equal(receipt.executionEvidence.tasks.find(item => item.taskId === 'checkFinal').status, 'completed');
  assert.equal(existsSync(join(target, 'checks', 'migration-preview.json')), true);
});

test('installed delivery rejects a source database changed after rehearsal', async t => {
  const { root } = fixture(t);
  const { DatabaseSync } = await import('node:sqlite');
  const { spawnSync } = await import('node:child_process');
  const before = { ...current, contract: entryContract({ legacy: true }) };
  const original = join(root, 'old'), prior = exportApplication(before, original);
  const add = spawnSync(process.execPath, ['app/cli.mjs', 'add', 'local-test', 'member'], {
    cwd: original, input: 'synthetic-local-account\n', encoding: 'utf8', windowsHide: true,
  });
  assert.equal(add.status, 0, add.stderr);
  const next = { ...current, number: 2 }, target = join(root, 'next');
  const wait = Date.now();
  await assert.rejects(runDelivery({ current: next, directory: target, maxConcurrency: 2,
    installation: { kind: 'installed', directory: original, releaseHash: prior.releaseHash,
      mapping: { entry: { set: { ownerKey: ['row', '_createdBy'] } } } },
    build: () => exportApplication(next, target),
    checks: [{ id: 'late-source-change', run: async () => {
      await new Promise(resolve => setTimeout(resolve, 1200));
      const db = new DatabaseSync(join(original, 'data', 'app.sqlite'));
      try { db.exec('CREATE TABLE synthetic_change (id INTEGER)'); } finally { db.close(); }
      return true;
    } }],
  }), { code: 'DELIVERY_SOURCE_CHANGED' });
  assert.ok(Date.now() - wait >= 1200);
});

test('installed delivery detects committed WAL writes even when the main database file is unchanged', async t => {
  const { root } = fixture(t);
  const { DatabaseSync } = await import('node:sqlite');
  const { spawnSync } = await import('node:child_process');
  const before = { ...current, contract: entryContract({ legacy: true }) };
  const original = join(root, 'old'), prior = exportApplication(before, original);
  const add = spawnSync(process.execPath, ['app/cli.mjs', 'add', 'local-test', 'member'], {
    cwd: original, input: 'synthetic-local-account\n', encoding: 'utf8', windowsHide: true,
  });
  assert.equal(add.status, 0, add.stderr);
  const dbFile = join(original, 'data', 'app.sqlite');
  const db = new DatabaseSync(dbFile);
  const next = { ...current, number: 2 }, target = join(root, 'next');
  try {
    await assert.rejects(runDelivery({ current: next, directory: target, maxConcurrency: 2,
      installation: { kind: 'installed', directory: original, releaseHash: prior.releaseHash,
        mapping: { entry: { set: { ownerKey: ['row', '_createdBy'] } } } },
      build: () => exportApplication(next, target),
      checks: [{ id: 'late-wal-write', run: async () => {
        await new Promise(resolve => setTimeout(resolve, 1200));
        db.exec('PRAGMA journal_mode=WAL');
        const beforeWrite = fileHash(readFileSync(dbFile));
        db.exec('CREATE TABLE synthetic_wal_change (id INTEGER)');
        assert.equal(fileHash(readFileSync(dbFile)), beforeWrite);
        assert.equal(existsSync(`${dbFile}-wal`), true);
        return true;
      } }],
    }), { code: 'DELIVERY_SOURCE_CHANGED' });
  } finally { db.close(); }
});

test('installed delivery rejects a rehearsal receipt altered before the final inventory', async t => {
  const { root } = fixture(t);
  const { spawnSync } = await import('node:child_process');
  const before = { ...current, contract: entryContract({ legacy: true }) };
  const original = join(root, 'old'), prior = exportApplication(before, original);
  const add = spawnSync(process.execPath, ['app/cli.mjs', 'add', 'local-test', 'member'], {
    cwd: original, input: 'synthetic-local-account\n', encoding: 'utf8', windowsHide: true,
  });
  assert.equal(add.status, 0, add.stderr);
  const next = { ...current, number: 2 }, target = join(root, 'next');
  await assert.rejects(runDelivery({ current: next, directory: target, maxConcurrency: 2,
    installation: { kind: 'installed', directory: original, releaseHash: prior.releaseHash,
      mapping: { entry: { set: { ownerKey: ['row', '_createdBy'] } } } },
    build: () => exportApplication(next, target),
    checks: [{ id: 'late-receipt-change', run: async (_manifest, output) => {
      await new Promise(resolve => setTimeout(resolve, 1200));
      appendFileSync(join(output, 'checks', 'migration-preview.json'), ' ');
      return true;
    } }],
  }), { code: 'DELIVERY_REHEARSAL_EVIDENCE' });
});
