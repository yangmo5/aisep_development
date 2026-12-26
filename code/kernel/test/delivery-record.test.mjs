import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { exportApplication } from '../export/index.mjs';
import { inspectRelease, readReleaseChecks } from '../export/release-record.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

function cli(directory, args, { status = 0, input } = {}) {
  const result = spawnSync(process.execPath, ['app/cli.mjs', ...args], {
    cwd:directory, encoding:'utf8', input, timeout:15_000, windowsHide:true,
    env:{ ...process.env, NODE_PATH:'', NODE_OPTIONS:'--disable-warning=ExperimentalWarning' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr);
  return status ? result.stderr : result.stdout;
}

test('exported commands record isolated migration attempts without copying the operation payload', t => {
  const folder = dirname(tempFile(t));
  const before = example();
  const after = structuredClone(before);
  after.entities[0].fields.push({ id:'extra', type:'text', default:'pending' });
  const html = '<html><body>Local application</body></html>';
  const old = exportApplication({ number:4, contract:before, html }, join(folder, 'first'));
  const next = exportApplication({ number:5, contract:after, html }, join(folder, 'second'));
  const other = exportApplication({ number:5, contract:after, html:html.replace('Local', 'Another') }, join(folder, 'other'));
  const nextFile = join(next.directory, 'data', 'app.sqlite');
  const original = join(old.directory, 'data', 'app.sqlite');
  const login = 'formal-test-account';
  const password = randomBytes(20).toString('hex');
  cli(old.directory, ['add', login, 'member'], { input:password + '\n' });
  const append = () => {
    using kernel = openKernel(before, { filename:original });
    assert.equal(kernel.command('create', {id:login, roles:['member']}, {qty:2}).status, 'ok');
  };
  append();
  const manifest = inspectRelease(next.directory).manifest;
  const checks = () => readReleaseChecks(next.directory, manifest);
  assert.deepEqual(checks(), {});

  const untouched = readFileSync(original);
  const first = JSON.parse(cli(next.directory, ['preview', old.directory]));
  assert.deepEqual(Object.keys(first).sort(), ['from','impact','proof','stats','to']);
  assert.equal(existsSync(nextFile), false);
  assert.deepEqual(readFileSync(original), untouched);
  const { at, ...preview } = checks().migrationPreview ?? {};
  assert.deepEqual(preview, { passed:true, from:4, to:5,
    stats:{ rows:1, accounts:1, sequences:1, invariants:1, integrity:'ok', foreignKeyErrors:0 } });
  assert.ok(Number.isFinite(Date.parse(at)));
  assert.equal(checks().migrationUpgrade, undefined);

  append();
  const updated = readFileSync(original);
  const stale = JSON.parse(cli(next.directory, ['upgrade', old.directory, first.proof], { status:1 }));
  assert.deepEqual(stale, {op:'upgrade', code:'STALE', ok:false});
  const { at:failureAt, ...blocked } = checks().migrationUpgrade ?? {};
  assert.deepEqual(blocked, { passed:false, code:'STALE', to:5 });
  assert.ok(Date.parse(failureAt) >= Date.parse(at));
  assert.equal(existsSync(nextFile), false);
  assert.deepEqual(readFileSync(original), updated);

  const review = JSON.parse(cli(next.directory, ['preview', old.directory]));
  const cutover = JSON.parse(cli(next.directory, ['upgrade', old.directory, review.proof]));
  assert.deepEqual(Object.keys(cutover).sort(), ['backup','stats','version']);
  assert.equal(cutover.version, 5);
  assert.deepEqual(readFileSync(original), updated);
  assert.deepEqual(readFileSync(join(next.directory, cutover.backup)), updated);
  const published = readFileSync(nextFile);
  const switched = checks().migrationUpgrade;
  assert.equal(switched.passed, true);
  assert.equal(switched.from, 4);
  assert.deepEqual(switched.stats, { ...preview.stats, rows:2 });
  assert.equal(checks().startup, undefined);
  assert.equal(checks().acceptance, undefined);

  cli(next.directory, ['upgrade', old.directory, review.proof], { status:1 });
  assert.equal(checks().migrationUpgrade.code, 'DESTINATION');
  assert.deepEqual(checks().migrationUpgrade.lastPassed, switched);
  assert.deepEqual(readFileSync(nextFile), published);
  assert.equal(readReleaseChecks(old.directory, inspectRelease(old.directory).manifest).migrationUpgrade, undefined);
  const evidenceDir = join(next.directory, 'checks');
  const files = readdirSync(evidenceDir);
  assert.equal(files.length, 5);
  for (const name of files) {
    const raw = readFileSync(join(evidenceDir, name), 'utf8');
    const evidence = JSON.parse(raw);
    assert.equal(evidence.releaseHash, next.releaseHash);
    assert.equal(evidence.pageHash, next.pageHash);
    for (const value of [login, password, original, first.proof, review.proof, cutover.backup]) assert.ok(!raw.includes(value));
    for (const key of ['proof','impact','backup','blocked']) assert.ok(!Object.hasOwn(evidence,key));
  }
  // A copied check cannot certify a different bundle, even with the same version and rules.
  for (const name of files) {
    const path = join(evidenceDir, name);
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    raw.releaseHash = other.releaseHash;
    writeFileSync(path, JSON.stringify(raw));
  }
  assert.deepEqual(checks(), {});
});

test('same-millisecond migration checks maintain deterministic monotonic order', t => {
  const folder = dirname(tempFile(t));
  const before = example();
  const after = structuredClone(before);
  after.entities[0].fields.push({ id:'extra', type:'text', default:'pending' });
  const html = '<html><body>Local application</body></html>';
  const next = exportApplication({ number:5, contract:after, html }, join(folder, 'mono'));
  const manifest = inspectRelease(next.directory).manifest;
  const stats = { rows:1, accounts:1, sequences:1, invariants:1, integrity:'ok', foreignKeyErrors:0 };
  // Record pass then failure rapidly within the same ms using recordReleaseCheck directly.
  return import('../export/release-record.mjs').then(({ recordReleaseCheck }) => {
    recordReleaseCheck(next.directory, manifest, 'migrationUpgrade', { passed:true, from:4, to:5, stats });
    recordReleaseCheck(next.directory, manifest, 'migrationUpgrade', { passed:false, to:5, code:'STALE' });
    const latest = readReleaseChecks(next.directory, manifest).migrationUpgrade;
    assert.equal(latest.passed, false);
    assert.equal(latest.code, 'STALE');
    assert.equal(latest.lastPassed.passed, true);
    assert.equal(latest.lastPassed.from, 4);
  });
});
