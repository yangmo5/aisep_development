import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runDelivery, runPlan } from '../gen/coordinator.mjs';
import { exportApplication } from '../export/index.mjs';
import { fileHash, inspectRelease } from '../export/release-record.mjs';
import { tempFile } from './database.mjs';
import { actors, entryContract, trace } from './coord-fixture.mjs';

const page = '<!doctype html><html><body><h1>Entry register</h1></body></html>';
const spec = (number, options) => ({ number, contract: entryContract(options), html: page });
const database = app => join(app, 'data', 'app.sqlite');
const json = file => JSON.parse(readFileSync(file, 'utf8'));

function local(app, script, args = [], input) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: app, encoding: 'utf8', windowsHide: true, timeout: 30000, input,
  });
  assert.ifError(result.error);
  return result;
}

function cli(app, ...args) {
  const result = local(app, 'app/cli.mjs', args);
  if (result.status === 0) return JSON.parse(result.stdout);
  const diagnostic = JSON.parse(result.stderr.trim().split('\n').at(-1));
  throw Object.assign(new Error(diagnostic.code), diagnostic);
}

function install(app) {
  for (const actor of Object.values(actors)) {
    const result = local(app, 'app/cli.mjs', ['add', actor.id, 'member'], 'synthetic-local-account\n');
    assert.equal(result.status, 0, result.stderr);
  }
}

async function withKernel(app, contract, work) {
  const { openKernel } = await import(pathToFileURL(join(app, 'runtime', 'runtime.mjs')));
  using kernel = openKernel(contract, { filename: database(app) });
  return work(kernel);
}

function ownsNew(kernel) {
  const first = kernel.command('create', actors.a, { alias: 'shared display' });
  assert.equal(first.status, 'ok');
  assert.equal(kernel.command('remove', actors.b, { id: first.id }).code, 'GUARD');
  assert.ok(kernel.query('list', actors.b).rows.some(row => row._id === first.id));
  assert.equal(kernel.command('remove', actors.a, { id: first.id }).status, 'ok');
  return first.id;
}

function delivery(root, name, current, installation, recorder = trace()) {
  const directory = join(root, name);
  let calls = 0, built;
  const receipt = runDelivery({ current, directory, orchestration: recorder.api, installation,
    build(...args) {
      assert.deepEqual(args, []);
      calls++;
      return built = exportApplication(current, directory);
    } });
  assert.equal(calls, 1);
  assert.equal(receipt, built);
  return { directory, receipt, recorder };
}

test('the synchronous Studio call preserves its export receipt and records an unknown installation', t => {
  const root = dirname(tempFile(t)), current = spec(1);
  const result = delivery(root, 'download', current);
  const { directory, receipt, recorder } = result;
  assert.equal(receipt.start, 'node app/server.mjs');
  assert.equal(receipt.acceptance, 'node tests/acceptance.mjs');
  assert.equal(json(join(directory, 'release-manifest.json')).releaseHash, receipt.releaseHash);
  assert.equal(recorder.decisions[0].reason, 'DELIVERY_TARGET_UNKNOWN');
  assert.equal(recorder.decisions[0].method, 'contract');
  assert.equal(recorder.task('install').length, 0);
  assert.equal(recorder.task('preview').length, 0);
  assert.ok(!existsSync(database(directory)) && !existsSync(join(directory, 'rehearsals')));
  assert.deepEqual(recorder.task('deliver')[0].dependsOn,
    [recorder.task('checkPackage')[0].actual, recorder.task('package')[0].actual]);

  const second = trace(), bad = join(root, 'wrong-build');
  // A valid manifest for different content must still fail against the approved version.
  assert.throws(() => runDelivery({ current, directory: bad, orchestration: second.api,
    build: () => exportApplication({ ...current, html: page.replace('register', 'other') }, bad) }),
  { code: 'DELIVERY_PACKAGE_MISMATCH' });
  assert.equal(second.task('checkPackage')[0].status, 'failed');
  assert.equal(second.task('deliver')[0].status, 'blocked');
  assert.equal(second.events.some(event => event.event === 'start' && event.task === 'deliver'), false);

  const extra = join(root, 'extra-file');
  assert.throws(() => runDelivery({ current, directory: extra, build() {
    const result = exportApplication(current, extra);
    writeFileSync(join(extra, 'unexpected.json'), '{}');
    return result;
  } }), { code: 'DELIVERY_PACKAGE_MISMATCH' });
  const third = trace();
  assert.throws(() => runDelivery({ current, directory: join(root, 'occupied-export'), orchestration: third.api,
    installation: { kind: 'empty', directory }, build: () => { throw new Error('Unexpected build'); } }),
  { code: 'DELIVERY_INSTALLATION_OCCUPIED' });
  assert.equal(third.task('package')[0].status, 'blocked');
  assert.equal(third.task('install')[0].status, 'failed');
  assert.equal(third.task('deliver')[0].status, 'blocked');
  const absent = join(root, 'unavailable-parent', 'claimed-target');
  assert.throws(() => delivery(root, 'unverified-install', current, { kind: 'empty', directory: absent }),
    { code: 'DELIVERY_INSTALLATION_UNAVAILABLE' });
  t.diagnostic(JSON.stringify({ unknown: recorder.decisions[0], nodes: [...recorder.nodes.values()],
    differentRelease: second.events.filter(e => ['failed', 'blocked'].includes(e.event)) }));
});

test('additional synchronous package checks gate only their downstream delivery', t => {
  const root = dirname(tempFile(t)), directory = join(root, 'extra-checks'), current = spec(1), recorder = trace();
  const calls = [];
  assert.throws(() => runDelivery({ current, directory, orchestration: recorder.api,
    build: () => exportApplication(current, directory), checks: [
      { id: 'blocking', run() { calls.push('blocking'); return false; } },
      { id: 'independent', run(manifest, target) {
        calls.push('independent');
        return json(join(target, 'release-manifest.json')).releaseHash === manifest.releaseHash;
      } },
    ] }), { code: 'PLAN_OUTPUT' });
  assert.deepEqual(calls, ['blocking', 'independent']);
  assert.equal(recorder.task('check.blocking')[0].status, 'failed');
  assert.equal(recorder.task('check.independent')[0].status, 'completed');
  assert.equal(recorder.task('deliver')[0].status, 'blocked');
});

test('an installed baseline must match the pinned release and adjacent version before a real isolated rehearsal', async t => {
  const root = dirname(tempFile(t)), before = spec(1, { legacy: true }), after = spec(2);
  const isolated = join(root, 'isolated-empty-target');
  const prior = delivery(root, 'v1', before, { kind: 'empty', directory: isolated });
  assert.equal(prior.recorder.decisions[0].method, 'explore');
  assert.equal(prior.recorder.task('install')[0].status, 'completed');
  assert.equal(existsSync(isolated), false);
  install(prior.directory);
  await withKernel(prior.directory, before.contract, kernel => {
    assert.equal(kernel.command('create', actors.a, { alias: 'unambiguous' }).status, 'ok');
  });
  const sourceHash = fileHash(readFileSync(database(prior.directory)));
  const basis = { kind: 'installed', directory: prior.directory, releaseHash: prior.receipt.releaseHash };
  const failed = trace();
  assert.throws(() => delivery(root, 'no-initializer', after, basis, failed),
    { code: 'TYPE', blocked: [{ entity: 'entry', field: 'ownerKey', reason: 'MISSING_INITIALIZER', affected: 1 }] });
  assert.equal(failed.task('checkPackage')[0].status, 'completed');
  assert.equal(failed.task('preview')[0].status, 'failed');
  assert.equal(failed.task('preview')[0].artifact, undefined);
  assert.equal(failed.task('deliver')[0].status, 'blocked');
  assert.ok(!existsSync(join(root, 'no-initializer', 'checks', 'migration-preview.json')));

  for (const [name, candidate, installation, code] of [
    ['wrong-base', after, { ...basis, releaseHash: '0'.repeat(64) }, 'DELIVERY_SOURCE_RELEASE'],
    ['non-adjacent', spec(3), basis, 'DELIVERY_SOURCE_RELEASE'],
  ]) {
    const mismatch = trace();
    assert.throws(() => delivery(root, name, candidate, installation, mismatch), { code });
    assert.equal(mismatch.task('preview')[0].status, 'blocked');
    assert.equal(mismatch.task('deliver')[0].status, 'blocked');
  }
  const result = delivery(root, 'v2', after, { ...basis, mapping: { entry: { set: { ownerKey: ['row', '_createdBy'] } } } });
  const rehearsal = json(join(result.directory, 'checks', 'migration-preview.json'));
  assert.equal(result.recorder.decisions[0].method, 'migration');
  assert.equal(result.recorder.task('preview')[0].executor, 'tool');
  assert.equal(result.recorder.task('preview')[0].artifact, 'checks/migration-preview.json');
  assert.match(rehearsal.reviewDigest, /^[a-f0-9]{64}$/u);
  assert.equal(rehearsal.sourceReleaseHash, prior.receipt.releaseHash);
  assert.equal(rehearsal.releaseHash, result.receipt.releaseHash);
  assert.deepEqual([rehearsal.from, rehearsal.to, rehearsal.stats.rows.entry, rehearsal.stats.accounts], [1, 2, 1, 3]);
  assert.equal(rehearsal.impact[0].addedFields[0].source, 'mapping');
  assert.ok(!existsSync(database(result.directory)) && !existsSync(join(result.directory, 'rehearsals')));
  assert.equal(fileHash(readFileSync(database(prior.directory))), sourceHash);
  t.diagnostic(JSON.stringify({ method: result.recorder.decisions[0], rehearsal, nodes: [...result.recorder.nodes.values()] }));
});

test('same project adds a reconciliation artifact only after a real migration failure, then upgrades the isolated copy',
  { timeout: 30000 }, async t => {
    const root = dirname(tempFile(t)), before = spec(1, { legacy: true }), after = spec(2);
    const previous = delivery(root, 'v1', before, { kind: 'empty', directory: join(root, 'empty-v1') });
    const fresh = delivery(root, 'v2-fresh', after, { kind: 'empty', directory: join(root, 'empty-v2') });
    const target = delivery(root, 'v2-upgrade', after);
    install(previous.directory);
    install(fresh.directory);
    const noException = delivery(root, 'v2-no-exception', after, { kind: 'installed', directory: previous.directory,
      releaseHash: previous.receipt.releaseHash });
    const noExceptionEvidence = json(join(noException.directory, 'checks', 'migration-preview.json'));
    assert.equal(noExceptionEvidence.stats.rows.entry, 0);
    assert.equal(noException.recorder.task('reconcile').length, 0);
    const oldIds = await withKernel(previous.directory, before.contract, kernel => [1, 2].map(index => {
      const result = kernel.command('create', actors.imported, { alias: 'shared display' }, { idempotencyKey: `seed-${index}` });
      assert.equal(result.status, 'ok');
      return result.id;
    }));
    const initialBytes = readFileSync(database(previous.directory));
    const expected = new Map([[oldIds[0], actors.a.id], [oldIds[1], actors.b.id]]);
    const artifact = join(root, 'reconciliation.json'), collision = join(root, 'occupied.json');
    let upgrades = 0, freshChecks = 0, packageReads = 0, observedFailure;
    const blocked = Promise.withResolvers(), allowFresh = Promise.withResolvers();
    t.after(() => allowFresh.resolve());
    const recorder = trace((node, info) => {
      if (node.id === 'activate' && info.status === 'blocked') blocked.resolve();
    });
    recorder.api.decide({ route: 'graph', method: 'migration', reason: 'DELIVERY_MIGRATION_REQUIRED' });

    const migrate = { id: 'preview', stage: 'preview', executor: 'tool', reads: ['legacy/rows', 'release/source'], writes: ['rehearsal/proof'],
      run: ({ release, reconcile }) => {
        try { return cli(release.value.directory, 'preview', previous.directory, ...(reconcile ? [reconcile.value.mapping] : [])); }
        catch (error) { observedFailure = error.blocked; throw error; }
      } };
    const activate = { id: 'activate', stage: 'deliver', executor: 'tool', dependsOn: ['release'],
      reads: ['legacy/rows', 'rehearsal/proof'], writes: ['upgrade/data'],
      run: ({ preview, release }) => {
        upgrades++;
        return cli(release.value.directory, 'upgrade', previous.directory, preview.value.proof);
      } };
    const first = runPlan({ orchestration: recorder.api, tasks: [migrate, activate,
      { id: 'release', stage: 'checkPackage', writes: ['release/source'], run: () => {
        packageReads++;
        const { integrity, manifest } = inspectRelease(target.directory);
        assert.equal(integrity, 'verified');
        assert.equal(manifest.releaseHash, target.receipt.releaseHash);
        return target.receipt;
      } },
      { id: 'new-access', stage: 'verify', writes: ['fresh-install/data'],
        run: async () => {
          freshChecks++;
          await allowFresh.promise;
          return withKernel(fresh.directory, after.contract, ownsNew);
        } },
    ] });
    await blocked.promise;
    assert.ok(recorder.events.some(event => event.task === 'preview' && event.event === 'failed' && event.code === 'TYPE'));
    assert.deepEqual(observedFailure, [{ entity: 'entry', field: 'ownerKey', reason: 'MISSING_INITIALIZER', affected: 2 }]);
    assert.equal(recorder.task('reconcile').length, 0);
    assert.equal(upgrades, 0);
    assert.ok(!existsSync(database(target.directory)));
    assert.deepEqual(readdirSync(join(target.directory, 'rehearsals')), []);
    assert.ok(initialBytes.equals(readFileSync(database(previous.directory))));

    const reconcile = { id: 'reconcile', stage: 'preserve', capability: 'local-report',
      reads: ['legacy/rows', 'release/source'], writes: ['migration/reconciliation'] };
    const reporting = (destination, mapping) => [{ id: 'local-report', stages: ['preserve'], executor: 'kernel',
      reads: ['legacy/rows', 'release/source'], writes: ['migration/reconciliation'], artifact: 'reconciliation.json',
      validateInput: ({ release }) => release.value.releaseHash === target.receipt.releaseHash,
      run: () => {
        using old = new DatabaseSync(database(previous.directory), { readOnly: true });
        const duplicate = old.prepare('SELECT alias FROM entry GROUP BY alias HAVING count(*) > 1').all();
        const rows = duplicate.flatMap(({ alias }) => old.prepare('SELECT _id FROM entry WHERE alias=? ORDER BY _id').all(alias));
        const report = { affected: rows.map(row => row._id), reason: 'AMBIGUOUS_DISPLAY_ALIAS' };
        writeFileSync(destination, JSON.stringify(report), { flag: 'wx' });
        if (!mapping) return { report };
        const mapFile = join(root, 'resolved-mapping.json');
        // The fixture provides an explicit disposition by stable row ID, as synthetic user input.
        // Alias equality contributes no owner assignment.
        const ownership = [...mapping].reduceRight((other, [id, handle]) => ['if', ['eq', ['row', '_id'], id], handle, other], 'unclaimed');
        writeFileSync(mapFile, JSON.stringify({ entry: { set: { ownerKey: ownership } } }), { flag: 'wx' });
        return { report, mapping: mapFile };
      }, validateOutput: value => typeof value.mapping === 'string' && value.report.affected.length === expected.size,
    }];
    const retry = { ...migrate, reads: [...migrate.reads, 'migration/reconciliation'] };
    recorder.api.decide({ route: 'graph', method: 'migration', reason: 'MISSING_INITIALIZER', targets: ['reconciliation.json'], preserve: ['release', 'new-access'] });
    writeFileSync(collision, 'occupied');
    const refused = await runPlan({ orchestration: recorder.api, capabilities: reporting(collision), tasks: [reconcile, retry, activate] });
    assert.equal(refused.reconcile.reason.code, 'EEXIST');
    assert.equal(recorder.task('reconcile')[0].artifact, undefined);
    assert.equal(refused.preview.status, 'blocked');
    assert.equal(refused.activate.status, 'blocked');
    assert.equal(upgrades, 0);
    assert.equal(freshChecks, 1);
    assert.equal(recorder.task('new-access')[0].status, undefined);
    assert.equal(readFileSync(collision, 'utf8'), 'occupied');
    assert.ok(!existsSync(database(target.directory)) && initialBytes.equals(readFileSync(database(previous.directory))));
    allowFresh.resolve();
    assert.equal((await first)['new-access'].status, 'fulfilled');

    const final = await runPlan({ orchestration: recorder.api, capabilities: reporting(artifact, expected), tasks: [reconcile, retry, activate] });
    assert.deepEqual(json(artifact), { affected: oldIds, reason: 'AMBIGUOUS_DISPLAY_ALIAS' });
    assert.equal(final.preview.value.stats.rows.entry, 2);
    assert.equal(final.activate.value.version, 2);
    assert.deepEqual(final.activate.value.stats, final.preview.value.stats);
    assert.equal(upgrades, 1);
    assert.equal(freshChecks, 1);
    assert.equal(packageReads, 1);
    assert.ok(initialBytes.equals(readFileSync(database(previous.directory))));
    assert.ok(initialBytes.equals(readFileSync(join(target.directory, final.activate.value.backup))));
    await withKernel(target.directory, after.contract, kernel => {
      assert.deepEqual(kernel.query('list', actors.a).rows.map(row => [row._id, row.ownerKey, row._createdBy]),
        oldIds.map(id => [id, expected.get(id), actors.imported.id]));
      assert.equal(kernel.command('remove', actors.a, { id: oldIds[1] }).code, 'GUARD');
      assert.equal(kernel.command('remove', actors.imported, { id: oldIds[0] }).code, 'GUARD');
      assert.equal(kernel.command('remove', actors.b, { id: oldIds[1] }).status, 'ok');
      assert.ok(ownsNew(kernel) > oldIds.at(-1));
    });
    const [latestPreview] = recorder.task('preview').slice(-1);
    assert.deepEqual(latestPreview.dependsOn.sort(), [recorder.task('release')[0].actual, recorder.task('reconcile').at(-1).actual].sort());
    assert.ok(recorder.task('activate').slice(0, -1).every(node => node.status === 'superseded'));
    t.diagnostic(JSON.stringify({ noException: { rows: noExceptionEvidence.stats.rows.entry, reconciliationTasks: 0 },
      firstFailure: observedFailure, report: json(artifact),
      rehearsal: { from: final.preview.value.from, to: final.preview.value.to, stats: final.preview.value.stats },
      counts: { isolatedUpgrades: upgrades, independentChecks: freshChecks, packageReads }, originalAndBackupMatch: true,
      decisions: recorder.decisions, nodes: [...recorder.nodes.values()], events: recorder.events }));
  });
