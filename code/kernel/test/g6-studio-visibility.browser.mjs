import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial } from '../gen/change.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { trialPeople } from '../../studio-prototype/src/trial-people.mjs';

const studio = resolve(import.meta.dirname, '../../studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
const scratch = tmpdir();
const evidence = mkdtempSync(join(tmpdir(), 'aisep-g6-studio-evidence-'));

test('Studio frame carries the selected trial identity roles without expanding command authorization', { timeout: 60000 }, async t => {
  await mkdir(scratch, { recursive: true });
  await mkdir(evidence, { recursive: true });
  const dir = await mkdtemp(join(scratch, 'studio-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); await rm(dir, { recursive: true, force: true }); });
  let calls = 0;
  const modelClient = { async chat() { calls++; throw new Error('Unexpected model call'); } };
  app = createApp({ dataRoot: join(dir, 'data'), engine: 'v2', loadEnv: false,
    newTrialBackend: 'kernel', orchestration: true, modelClient });
  const project = app.store.createProject('Synthetic visibility');
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const root = join(projectDir, 'kernel'), filename = join(root, 'working.sqlite');
  await mkdir(root, { recursive: true });
  const contract = {
    version: 'rdl-k/1', roles: ['operator', 'observer', 'viewer'],
    sources: [{ id: 'request', text: 'Two roles can write and all roles can read.' }],
    entities: [{ id: 'entry', fields: [{ id: 'value', type: 'integer', required: true }] }],
    commands: [{ id: 'start', roles: ['operator', 'observer'], sources: ['request'], input: [], guard: true,
      effects: [{ op: 'insert', entity: 'entry', set: { value: 7 } }], modifies: ['entry.value'], ensures: [] }],
    queries: [{ id: 'list', roles: ['operator', 'observer', 'viewer'], sources: ['request'], entity: 'entry',
      input: [], where: true, fields: ['_id', 'value'] }],
    invariants: [], scenarios: [], gaps: [],
  };
  const presentation = { version: 'aisep-p/1', views: [{ id: 'home', title: 'Workspace', root: {
    id: 'root', type: 'stack', children: [
      { id: 'restrictedParent', type: 'stack', visibleTo: ['observer'], children: [
        { id: 'restricted', type: 'button', command: 'start', label: 'Observer entry' },
        { id: 'modal', type: 'modal', title: 'Observer create', triggerLabel: 'Observer create',
          content: { id: 'modalForm', type: 'form', command: 'start', submitLabel: 'Create' } },
      ] },
      { id: 'shared', type: 'button', command: 'start', label: 'Shared entry', visibleTo: ['operator', 'observer'] },
      { id: 'table', type: 'table', query: 'list', columns: [{ field: 'value', label: 'Value' }] },
    ],
  } }] };
  openKernel(contract, { filename }).close();
  startTrial(filename, { contract, extern: {}, presentation, html: renderPresentationHtml({ contract, presentation, lang: 'en' }) });
  await app.listen();
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, platform: 'browser',
    outdir: 'assets', write: false, minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: (await readFile(join(studio, 'index.html'), 'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== app.baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const writes = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel')) {
      const body = request.postDataJSON();
      if (body?.method === 'command') writes.push({ actor: body.actor, id: body.id });
    }
  });
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  const identity = page.getByTestId('kernel-actor');
  const kernel = (await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`)).json()).kernel;
  const selectPerson = async id => {
    if (await identity.inputValue() === id) return;
    const person = trialPeople(kernel, true).find(item => item.id === id);
    assert.ok(person);
    await page.locator('.k-people > button').click();
    await page.locator('.k-people .dropdown button').filter({ hasText: person.name }).click();
    await page.waitForFunction(expected => document.querySelector('[data-testid="kernel-actor"]')?.value === expected, id);
  };
  await selectPerson('operator-1');
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  await page.getByTestId('kernel-frame-loading').waitFor({ state: 'detached' });
  await frame.getByRole('button', { name: 'Shared entry', exact: true }).waitFor();
  const frameWindow = page.frames().find(item => item !== page.mainFrame());
  assert.deepEqual((await frameWindow.evaluate(() => window.aisep.caps())).roles, ['operator']);
  const commandUrl = `${app.baseUrl}/api/projects/${project.id}/requirement-space/kernel`;
  const forbidden = await (await page.request.post(commandUrl, {
    data: { method: 'command', session: kernel.session, actor: 'viewer-1', roles: ['operator'], id: 'start', input: {} },
  })).json();
  assert.equal(forbidden.code, 'ROLE');
  const forged = await (await page.request.post(`${app.baseUrl}/api/projects/${project.id}/requirement-space/kernel`, {
    data: { method: 'caps', session: kernel.session, actor: 'operator-1', roles: ['observer'] },
  })).json();
  assert.deepEqual(forged.roles, ['operator']);
  assert.equal(await frame.getByRole('button', { name: 'Observer entry', exact: true }).count(), 0);
  assert.equal(await frame.getByRole('button', { name: 'Observer create', exact: true }).count(), 0);
  await page.screenshot({ path: join(evidence, 'studio-operator.png') });
  await frame.getByRole('button', { name: 'Shared entry', exact: true }).click();
  await frame.getByText('7', { exact: true }).first().waitFor();
  await selectPerson('observer-1');
  await page.getByTestId('kernel-frame-loading').waitFor({ state: 'detached' });
  await frame.getByRole('button', { name: 'Observer entry', exact: true }).waitFor();
  await frame.getByRole('button', { name: 'Observer create', exact: true }).waitFor();
  assert.deepEqual((await page.frames().find(item => item !== page.mainFrame()).evaluate(() => window.aisep.caps())).roles, ['observer']);
  await frame.getByText('7', { exact: true }).first().waitFor();
  await page.screenshot({ path: join(evidence, 'studio-observer.png') });
  await selectPerson('viewer-1');
  // Keep the real early rejection as a separate readiness assertion. The
  // identity switch removes the old iframe synchronously and covers the new
  // one until its first authorized reads and reveal delay have completed.
  await page.getByTestId('kernel-frame-loading').waitFor({ state: 'visible' });
  const loadingFrame = page.frames().find(item => item !== page.mainFrame());
  await loadingFrame.locator('body').waitFor();
  const early = await loadingFrame.evaluate(async () => {
    try { await window.aisep.command('start'); return 'unexpected-success'; }
    catch (error) { return error.code; }
  });
  assert.equal(early, 'UI_NOT_READY');
  await page.getByTestId('kernel-frame-loading').waitFor({ state: 'detached' });
  await frame.getByRole('button', { name: 'Observer entry', exact: true }).waitFor({ state: 'hidden' });
  await frame.getByText('7', { exact: true }).first().waitFor();
  assert.equal(await frame.getByRole('button', { name: 'Observer entry', exact: true }).count(), 0);
  assert.equal(await frame.getByRole('button', { name: 'Shared entry', exact: true }).count(), 0);
  // A real read interaction marks the ready frame as user-interacted. The
  // following command then reaches the server authorization check instead of
  // being rejected by the UI interaction guard.
  await frame.getByText('7', { exact: true }).first().click();
  const denied = await page.frames().find(item => item !== page.mainFrame()).evaluate(async () => {
    try { await window.aisep.command('start'); return 'unexpected-success'; } catch (error) { return error.code; }
  });
  assert.equal(denied, 'ROLE');
  assert.deepEqual(writes, [{ actor: 'operator-1', id: 'start' }, { actor: 'viewer-1', id: 'start' }]);
  assert.equal(calls, 0);
});
