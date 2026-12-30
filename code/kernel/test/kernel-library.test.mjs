import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, statSync,
  symlinkSync, unlinkSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { createApp } from '../../server/index.mjs';
import { exportApplication } from '../export/index.mjs';
import { fileHash, inspectRelease, manifestFile, readReleaseChecks } from '../export/release-record.mjs';
import { changedLines, searchPractices, ruleLocation } from '../../studio-prototype/src/kernel-library.mjs';
import { adoptAppearance, answer, exportCurrent, ids, journal, postJson, previewChain, seedLibrary, startPackage } from './kernel-library-fixture.mjs';

const evidenceDir = process.env.AISEP_LIBRARY_EVIDENCE;
function writeEvidence(file, data) {
  if (!evidenceDir) return;
  mkdirSync(resolve(evidenceDir), { recursive: true });
  writeFileSync(resolve(evidenceDir, file), JSON.stringify(data, null, 2) + '\n');
}

async function studio(directory) {
  let calls = 0;
  const app = createApp({ dataRoot: directory, engine: 'v2', newTrialBackend: 'kernel', loadEnv: false,
    modelClient: { chat: async () => { calls++; throw Error('Unexpected model call'); } } });
  await app.listen({ port: 0 });
  const create = async title => (await (await postJson(app.baseUrl + '/api/projects', { title })).json()).project;
  const endpoint = project => `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const request = (project, params, options) => fetch(`${endpoint(project)}/kernel?${new URLSearchParams(params)}`, options);
  async function read(project, params) {
    const response = await request(project, params);
    assert.equal(response.status, 200, JSON.stringify(params));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }
  return { app, create, endpoint, request, read, calls: () => calls, [Symbol.asyncDispose]: () => app.close() };
}

test('library reads published editions and exact project history with no trial records or model calls', async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'kl-catalog-'));
  await using app = await studio(temp.path);
  const project = await app.create('用品登记');
  const empty = await app.read(project, { view:'knowledge' });
  assert.deepEqual(empty.rounds, []);
  assert.ok(!existsSync(join(app.app.store.projectDir(project.id), 'kernel')));
  const fixture = seedLibrary(app.app.store.projectDir(project.id));
  const { catalog, rounds } = await app.read(project, { view:'knowledge' });
  assert.deepEqual(catalog.editions, ['2.3.0','2.2.0','2.1.0','2.0.0','1.1.0','1.0.0']);
  assert.equal(catalog.current, '2.3.0');
  for (const id of ['identity-profile', 'author-display', 'search-filter', 'entry-feedback', 'historical-state', 'import-preview']) {
    assert.ok(catalog.entries.some(r => r.id === id && r.version === '2.3.0'), `Missing 2.3.0 practice ${id}`);
  }
  assert.ok(catalog.entries.some(r => r.id === 'money-boundaries' && r.version === '2.2.0'), 'Historical 2.2.0 pins must remain readable');
  assert.ok(searchPractices(catalog, '金额 精度', 'current').some(r => r.id === 'money-boundaries'));
  assert.ok(searchPractices(catalog, 'exclusive maximum', 'all').length < catalog.entries.length);
  assert.ok(searchPractices(catalog, 'WCAG 3.3.1', 'all').some(r => r.id === 'form-errors' && r.version === '1.0.0'));
  assert.equal(searchPractices(catalog, 'dynamic', '1.0.0').some(r => r.category === 'ui'), false);
  assert.equal(searchPractices(catalog, '', 'ui').length, 4);
  assert.ok(catalog.entries.filter(r => r.category === 'ui').every(r => r.version === undefined && r.revision));
  assert.equal(rounds[0].trace.find(a => a.id === 'money-boundaries').status, 'excluded');
  assert.equal(rounds[0].trace.find(a => a.id === 'scoped-visibility').status, 'provided');
  assert.equal(rounds[0].trace.find(a => a.id === 'first-data').status, 'unrecorded');
  assert.equal(rounds[1].trace.length, 0);
  assert.equal(rounds[1].cardRequestId, ids.question);
  assert.equal(rounds[1].questions[0].answer, answer);
  assert.equal(rounds[1].questions[0].optionId, undefined);
  assert.equal(rounds[1].questions[0].recommendation.kind, 'ai');
  assert.equal(rounds[1].questions[1].optionId, 'own');
  const different = rounds[1].questions[2];
  assert.equal(different.optionId, 'clear');
  assert.equal(different.recommendation.optionId, 'keep');
  assert.equal(different.recommendation.practice.version, '1.0.0');
  assert.equal(different.recommendation.practice.hash, catalog.entries.find(e => e.id === 'form-errors' && e.version === '1.0.0').hash);
  assert.equal(rounds[1].rules.find(r => r.id === 'bound').sources[0].origin.questionId, 'limit');
  assert.ok(rounds[0].rules.some(r => r.id === 'own' && r.requestId === ids.adopted));
  assert.doesNotMatch(JSON.stringify(rounds), /private-trial-/u);
  assert.equal(app.calls(), 0);
  assert.ok(!existsSync(join(fixture.directory, 'exports')));
});

test('source reading pins history and previews and rejects foreign, linked and traversal resources', async t => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'kl-sources-'));
  await using app = await studio(temp.path);
  const p = await app.create('自己的项目');
  const other = await app.create('另一项目');
  const directory = app.app.store.projectDir(p.id);
  const fixture = seedLibrary(directory);
  assert.deepEqual((await app.read(other, { view:'sources' })).files, []);
  const stored = readFileSync(fixture.database);
  const originalJournal = readFileSync(fixture.journal);
  const initial = await app.read(p, { view:'sources' });
  assert.equal(initial.revision.requestId, ids.adopted);
  assert.equal(initial.pageCheck.pageHash, initial.revision.pageHash);
  assert.equal(initial.businessCheck.total, 1);
  assert.equal(initial.files.find(f => f.path === 'runtime/runtime.mjs').available, 'expected');
  assert.equal(initial.files.find(f => f.path === 'ui/index.html').origin, 'generated');
  assert.equal(initial.files.find(f => f.path === 'tests/expectations.json').origin, 'derived');
  const html = await app.read(p, { view:'sources', file:'ui/index.html' });
  assert.ok(html.locations.some(({ kind, id }) => kind === 'commands' && id === 'create'));
  assert.ok(!html.locations.some(({ id }) => id === 'change'));
  assert.equal(html.hash, fileHash(html.text));
  const json = await app.read(p, { view:'sources', file:'contract.json' });
  const start = ruleLocation({ path:'/invariants/0/check/0' }, json.locations);
  assert.match(json.text.split('\n')[start.line].trim(), /^"id": "bound"/u);
  assert.equal(json.hash, fileHash(json.text));
  const packagePlan = await app.read(p, { view:'sources', file:'tests/expectations.json' });
  assert.doesNotMatch(packagePlan.text, /private-trial/u);
  assert.deepEqual(readFileSync(fixture.database), stored);
  assert.deepEqual(readFileSync(fixture.journal), originalJournal);
  assert.ok(!existsSync(join(directory, 'exports')));

  const recipes = previewChain(fixture);
  const active = await app.read(p, { view:'sources', requestId:ids.lastPreview });
  assert.equal(active.revision.state, 'preview');
  assert.equal(active.revision.number, 2);
  assert.equal(active.previous.requestId, ids.firstPreview);
  assert.equal((await app.read(p, { view:'sources' })).revision.requestId, ids.adopted);
  const comparison = await app.read(p, { view:'sources', requestId:ids.lastPreview, file:'ui/index.html', compare:'1' });
  assert.match(comparison.before, /一次预览/u);
  assert.match(comparison.text, /两次预览/u);
  assert.deepEqual(changedLines(comparison.before, comparison.text), { before:{ start:2, end:4 }, after:{ start:2, end:4 } });
  assert.equal((await app.read(p, { view:'sources', requestId:ids.lastPreview })).pageCheck, undefined);
  assert.equal((await app.request(other, { view:'sources', requestId:ids.lastPreview })).status, 404);
  journal(fixture, { candidate: recipes.at(-1) });
  assert.equal((await app.request(p, { view:'sources', requestId:ids.lastPreview })).status, 404);

  const blocked = ['../project.json', '..\\project.json', 'C:/Users/public/project.json', '/proc/version',
    'kernel/working.sqlite', 'data/app.sqlite', '.env', 'conversation.json', 'runtime/../contract.json', 'UI/index.html'];
  for (const file of blocked) assert.equal((await app.request(p, { view:'sources', file })).status, 404, file);
  assert.equal((await app.request(p, { view:'sources', file:'contract.json', path:'outside' })).status, 400);
  assert.equal((await app.request(p, { view:'sources', file:'contract.json' }, { headers:{ origin:'http://outside.invalid' } })).status, 403);
  const legacy = app.app.store.createProject({ title:'普通项目' });
  assert.equal((await app.request(legacy, { view:'sources' })).status, 404);

  adoptAppearance(fixture);
  const next = await app.read(p, { view:'sources' });
  assert.equal(next.revision.number, 1);
  assert.equal(next.revision.requestId, ids.appearance);
  assert.equal(next.revision.hash, initial.revision.hash);
  assert.notEqual(next.revision.pageHash, initial.revision.pageHash);
  assert.equal(next.files.find(f => f.path === 'ui/index.html').change, 'modified');
  assert.equal(next.files.find(f => f.path === 'contract.json').change, 'unchanged');
  assert.equal(next.pageCheck, undefined);
  assert.equal(next.businessCheck.requestId, ids.adopted);
  assert.equal((await app.read(p, { view:'sources', requestId:ids.adopted })).pageCheck.pageHash, initial.revision.pageHash);
  assert.equal(app.calls(), 0);
  t.diagnostic('Current, history, two previews, discard, scope and source allowlist verified.');
});

function runPackage(directory, args, input) {
  return spawnSync(process.execPath, args, { cwd: directory, input, encoding:'utf8',
    env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' }, timeout:45000, windowsHide: true });
}

test('two confirmed isolated packages from one business version bind checks to their own files and start independently', { timeout: 90000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'kl-delivery-'));
  await using app = await studio(temp.path);
  const project = await app.create('独立交付验证');
  const fixture = seedLibrary(app.app.store.projectDir(project.id));
  const endpoint = app.endpoint(project);
  const before = await app.read(project, { view:'sources' });
  assert.deepEqual(before.releases, []);
  const first = await exportCurrent(endpoint, postJson);
  assert.equal(first.releaseHash, before.manifest.releaseHash);
  adoptAppearance(fixture);
  const after = await app.read(project, { view:'sources' });
  const second = await exportCurrent(endpoint, postJson);
  assert.equal(second.releaseHash, after.manifest.releaseHash);
  assert.equal(first.number, second.number);
  assert.equal(first.hash, second.hash);
  assert.equal(first.externHash, second.externHash);
  for (const key of ['pageHash', 'uiHash', 'releaseHash']) assert.notEqual(first[key], second[key]);
  const listed = await app.read(project, { view:'sources' });
  assert.deepEqual(listed.releases.map(r => r.matches).sort(), [false, true]);
  // Track A export now runs kernel-native acceptance automatically, recording acceptance.passed=true on each package
  assert.ok(listed.releases.every(r => r.integrity === 'verified' && (!Object.keys(r.checks).length || r.checks.acceptance?.passed === true)));

  const password = randomBytes(20).toString('hex');
  const receipts = [];
  for (const [i, release] of [first, second].entries()) {
    const path = release.directory;
    assert.ok(!existsSync(join(path, 'data')));
    const manifest = JSON.parse(readFileSync(join(path, manifestFile)));
    assert.equal(manifest.releaseHash, release.releaseHash);
    assert.equal(manifest.files.find(file => file.path === 'ui/index.html').hash, release.pageHash);
    for (const file of manifest.files) {
      const bytes = readFileSync(join(path, ...file.path.split('/')));
      assert.equal(file.hash, fileHash(bytes));
      assert.doesNotMatch(bytes.toString(), /private-trial-(actor|selection|condition|filter)/u);
    }
    assert.ok(!readdirSync(path, { recursive: true }).some(name => /sqlite|conversation\.json|\.env|usage\.jsonl/u.test(name)));
    const acceptance = runPackage(path, ['tests/acceptance.mjs']);
    assert.equal(acceptance.status, 0, acceptance.stderr);
    const report = JSON.parse(acceptance.stdout);
    assert.equal(report.independentTransport, 'HTTP');
    assert.equal(report.independentSteps, 2);
    assert.ok(!existsSync(join(path, 'data')));
    assert.equal(runPackage(path, ['app/cli.mjs','add','only-formal','member'], `${password}\n`).status, 0);
    await using local = await startPackage(path);
    assert.equal((await fetch(local.address + '/api/q/own')).status, 401);
    assert.equal((await postJson(local.address + '/api/login', { login:'private-trial-actor', password })).status, 401);
    const login = await postJson(local.address + '/api/login', { login:'only-formal', password });
    assert.equal(login.status, 200);
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0], 'content-type':'application/json' };
    assert.match(await (await fetch(local.address, { headers })).text(), i ? /我的用品/u : /用品登记/u);
    const query = () => fetch(local.address + '/api/q/own', { headers }).then(res => res.json());
    assert.deepEqual((await query()).rows, []);
    assert.equal((await fetch(local.address + '/api/cmd/create', { method:'POST', headers, body:JSON.stringify({ qty: i + 2 }) })).status, 200);
    assert.deepEqual((await query()).rows.map(r => r.qty), [i + 2]);
    const checks = readReleaseChecks(path, inspectRelease(path).manifest);
    assert.equal(checks.acceptance.passed, true);
    assert.equal(checks.startup.passed, true);
    receipts.push({ id:basename(path), version:release.number, contractHash:release.hash, pageHash:release.pageHash,
      uiHash:release.uiHash, releaseHash:release.releaseHash, checks, startPort: new URL(local.address).port,
      results: { started:true, deniedAnonymous:true, trialAccountRejected:true, initialRows:0, savedQuantity:i+2 } });
  }
  const checked = await app.read(project, { view:'sources' });
  assert.equal(checked.releases.filter(r => r.checks.startup?.passed && r.checks.acceptance?.passed).length, 2);
  assert.equal((await app.read(project, { view:'sources', requestId:ids.adopted })).releases.find(r => r.matches).id, basename(first.directory));

  const firstRecord = readFileSync(join(first.directory, 'checks', 'acceptance.json'));
  const secondRecord = join(second.directory, 'checks', 'acceptance.json');
  const correct = readFileSync(secondRecord);
  writeFileSync(secondRecord, firstRecord);
  assert.equal((await app.read(project, { view:'sources' })).releases.find(r => r.id === basename(second.directory)).checks.acceptance, undefined);
  writeFileSync(secondRecord, correct);
  const extraFile = join(second.directory, 'ui', 'index.html');
  writeFileSync(extraFile, '\n<!-- edited after release -->', { flag:'a' });
  const changed = (await app.read(project, { view:'sources' })).releases.find(r => r.id === basename(second.directory));
  assert.equal(changed.integrity, 'changed');
  assert.equal(changed.matches, false);
  assert.deepEqual(changed.checks, {});
  assert.equal(app.calls(), 0);
  writeEvidence('independent-packages.json', { modelCalls:app.calls(), receipts,
    counterexamples: { borrowedAcceptance:'ignored', sourceEditedAfterExport:changed.integrity } });
});

test('a real failing package records failure, while a verified package outside this project stays outside the inventory', async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'kl-failure-'));
  await using app = await studio(temp.path);
  const project = await app.create('导出失败反例');
  const fixture = seedLibrary(app.app.store.projectDir(project.id));
  const outside = join(temp.path, 'outside-package');
  exportApplication(fixture.first, outside);
  assert.deepEqual((await app.read(project, { view:'sources' })).releases, []);
  const path = join(fixture.directory, 'exports', `V1-${randomUUID()}`);
  mkdirSync(join(fixture.directory, 'exports'));
  symlinkSync(outside, join(fixture.directory, 'exports', `V1-${randomUUID()}`), process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual((await app.read(project, { view:'sources' })).releases, []);
  const verification = structuredClone(fixture.first.verification);
  verification.scenarios[0].steps[0].expect.rows = [{ _id: -1 }];
  exportApplication({ ...fixture.first, verification }, path);
  const acceptance = runPackage(path, ['tests/acceptance.mjs']);
  assert.equal(acceptance.status, 1);
  const release = (await app.read(project, { view:'sources' })).releases[0];
  assert.equal(release.integrity, 'verified');
  assert.equal(release.checks.acceptance.passed, false);
  assert.equal(release.checks.acceptance.code, 'ERR_ASSERTION');
  assert.equal(release.checks.startup, undefined);
  assert.ok(statSync(join(path, 'checks', 'acceptance.json')).isFile());
  unlinkSync(join(path, manifestFile));
  const incomplete = (await app.read(project, { view:'sources' })).releases[0];
  assert.equal(incomplete.integrity, 'incomplete');
  assert.deepEqual(incomplete.checks, {});
  assert.equal(app.calls(), 0);
});
