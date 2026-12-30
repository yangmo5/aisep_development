import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial } from '../gen/change.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice, bob } from './example.mjs';

const studio = resolve(import.meta.dirname, '../../studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');

test('Studio clears query conditions and references when switching between people with the same role', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'aisep-query-studio-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); await rm(dir, { recursive: true, force: true }); });
  let calls = 0;
  app = createApp({ dataRoot: join(dir, 'data'), engine: 'v2', loadEnv: false, newTrialBackend: 'kernel', orchestration: true,
    modelClient: { async chat() { calls++; throw new Error('Unexpected model call'); } } });
  const project = app.store.createProject('Query conditions');
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const root = join(projectDir, 'kernel'), filename = join(root, 'working.sqlite');
  await mkdir(root, { recursive: true });
  const contract = example();
  contract.queries.push({ id: 'byQuantity', roles: ['member'], sources: ['request'], entity: 'item',
    input: [{ id: 'qty', type: 'integer', required: true }], where: ['eq', ['row', 'qty'], ['input', 'qty']], fields: ['_id', 'qty'] });
  const presentation = { version: 'aisep-p/1', views: [{ id: 'home', title: 'Records', root: { id: 'root', type: 'stack', children: [
    { id: 'table', type: 'table', query: 'byQuantity', columns: [{ field: 'qty', label: 'Quantity' }] },
  ] } }] };
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('create', alice, { qty: 3 }).status, 'ok');
  assert.equal(kernel.command('create', bob, { qty: 5 }).status, 'ok');
  kernel.close();
  startTrial(filename, { contract, extern: {}, presentation, html: renderPresentationHtml({ contract, presentation,
    labels: { inputs: { 'byQuantity.qty': 'Quantity' } }, lang: 'en' }) });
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
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel') && request.postDataJSON()?.method === 'command') writes.push(request.postDataJSON().id);
  });
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  await page.getByTestId('kernel-frame-loading').waitFor({ state: 'detached' });
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const form = frame.locator('form[data-aisep-query="byQuantity"]');
  const input = form.locator('[name="qty"]');
  await input.fill('3');
  await form.getByRole('button', { name: /^(Search|查询)$/u }).click();
  const row = frame.locator('[data-dsl-target="table"] [data-aisep-id="1"]');
  await row.waitFor();
  await page.getByTestId('kernel-select').click();
  await row.getByRole('button', { name: /^(Details|详情)$/u }).click();
  await page.getByTestId('record-reference').waitFor();
  await form.getByRole('button', { name: /^(Clear|清空)$/u }).click();
  assert.equal(await input.inputValue(), '');
  await input.fill('3');
  await form.getByRole('button', { name: /^(Search|查询)$/u }).click();
  await row.waitFor();
  await page.locator('.k-people > button').click();
  await page.locator('.k-people .dropdown button').nth(1).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'member-2');
  await page.getByTestId('kernel-frame-loading').waitFor({ state: 'detached' });
  await form.waitFor();
  assert.equal(await input.inputValue(), '');
  assert.equal(await frame.locator('[data-dsl-target="table"] [data-aisep-id]').count(), 0);
  assert.equal(await page.getByTestId('record-reference').count(), 0);
  assert.deepEqual(writes, []);
  assert.equal(calls, 0);
});
