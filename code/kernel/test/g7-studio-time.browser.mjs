import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { backup, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { previewChange, version } from '../gen/change.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { trialPeople } from '../../studio-prototype/src/trial-people.mjs';
import { archiveAvailable, archivedFixture } from './g7-time-fixture.mjs';

const studio = resolve(import.meta.dirname, '../../studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
const scratch = tmpdir();
const evidence = mkdtempSync(join(tmpdir(), 'aisep-g7-studio-evidence-'));
const archiveDb = resolve(import.meta.dirname, '../../../proposal/evidence/2026-12-30-goal/routing-effort/isolated-data/studio/projects/p_20261229_8509e5/kernel/working.sqlite');
const modelPresentation = resolve(import.meta.dirname, '../../../proposal/evidence/2026-12-30-goal/time-input/live-local-patch/presentation.json');

test('Studio right pane uses the real local patch on an isolated archived database', {
  skip: !archiveAvailable || !existsSync(archiveDb) || !existsSync(modelPresentation), timeout: 90000,
}, async t => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'studio-'));
  let app, browser, modelCalls = 0;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  const modelClient = { async chat() { modelCalls++; throw new Error('Unexpected model call'); } };
  app = createApp({ dataRoot: join(dir, 'data'), engine: 'v2', loadEnv: false,
    newTrialBackend: 'kernel', orchestration: true, modelClient });
  const project = app.store.createProject({ title: '隔离格式回放', titleSource: 'user' });
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const root = join(projectDir, 'kernel'), filename = join(root, 'working.sqlite');
  mkdirSync(root, { recursive: true });
  const source = new DatabaseSync(archiveDb, { readOnly: true });
  try { await backup(source, filename); } finally { source.close(); }
  const base = version(filename);
  const presentation = JSON.parse(readFileSync(modelPresentation, 'utf8'));
  const actors = Object.fromEntries(archivedFixture().actors.map(actor => [actor.id, actor]));
  const candidate = { ...base, presentation, html: renderPresentationHtml({ contract: base.contract, presentation, labels: base.labels || {} }) };
  const draft = previewChange({ filename, candidate, actors, presentationOnly: true });
  // Test-only adoption on a copied database, never a product user approval.
  draft.adopt('g7-simulated-format-adoption');
  await app.listen();
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, platform: 'browser',
    outdir: 'assets', write: false, minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const observations = [];
  for (const [index, viewport] of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }].entries()) {
    const context = await browser.newContext({ locale: 'zh-CN', viewport, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== app.baseUrl) return route.abort();
      if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
      if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(`${app.baseUrl}/?project=${project.id}`);
    const kernel = (await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`)).json()).kernel;
    const person = trialPeople(kernel, true).find(item => item.id === 'user-1');
    assert.ok(person);
    if (await page.getByTestId('kernel-actor').inputValue() !== person.id) {
      await page.locator('.k-people > button').click();
      await page.locator('.k-people .dropdown button').filter({ hasText: person.name }).click();
      await page.waitForFunction(id => document.querySelector('[data-testid="kernel-actor"]')?.value === id, person.id);
    }
    const frame = page.frameLocator('iframe[data-kernel-frame]');
    await frame.getByRole('button', { name: '预约', exact: true }).click();
    const child = page.frames().find(item => item !== page.mainFrame());
    const date = `2027-03-${17 + index}`;
    const before = (await child.evaluate(() => window.aisep.query('qBookings', {}))).rows;
    const submit = async ({ device, start, end }) => {
      const modal = frame.locator('.dsl-sheet');
      await frame.getByRole('button', { name: '提交预约', exact: true }).click();
      await modal.locator('[data-aisep-input="equipment"]').selectOption(String(device));
      await modal.locator('[data-aisep-input="date"]').fill(date);
      await modal.locator('[data-aisep-input="startMin"]').fill(start);
      await modal.locator('[data-aisep-input="endMin"]').fill(end);
      const sent = page.waitForResponse(response => response.request().method() === 'POST'
        && response.url().endsWith('/requirement-space/kernel') && response.request().postDataJSON()?.method === 'command');
      await modal.locator('button[type="submit"]').click();
      const response = await sent;
      const value = await response.json();
      if (value.status === 'ok') await modal.waitFor({ state: 'hidden' });
      return { modal, value, request: response.request().postDataJSON() };
    };
    assert.equal((await submit({ device: 1, start: '09:00', end: '09:30' })).value.status, 'ok');
    const firstRows = (await child.evaluate(() => window.aisep.query('qBookings', {}))).rows;
    let outcome = await submit({ device: 1, start: '09:39', end: '10:00' });
    assert.equal(outcome.value.code, 'GUARD');
    assert.equal(outcome.request.input.startMin, 579);
    await outcome.modal.getByRole('status').filter({ hasText: '拒绝' }).waitFor();
    assert.equal(await outcome.modal.locator('[data-aisep-input="startMin"]').inputValue(), '09:39');
    assert.deepEqual((await child.evaluate(() => window.aisep.query('qBookings', {}))).rows, firstRows);
    await page.waitForTimeout(100);
    await page.screenshot({ path: join(evidence, `studio-rejected-${viewport.width}.png`) });
    await outcome.modal.locator('[data-aisep-input="startMin"]').fill('09:40');
    let sent = page.waitForResponse(response => response.request().method() === 'POST'
      && response.url().endsWith('/requirement-space/kernel') && response.request().postDataJSON()?.method === 'command');
    await outcome.modal.locator('button[type="submit"]').click();
    let response = await sent;
    assert.equal((await response.json()).status, 'ok');
    assert.equal(response.request().postDataJSON().input.startMin, 580);
    await outcome.modal.waitFor({ state: 'hidden' });
    outcome = await submit({ device: 2, start: '09:39', end: '10:00' });
    assert.equal(outcome.value.status, 'ok');
    const final = (await child.evaluate(() => window.aisep.query('qBookings', {}))).rows;
    assert.equal(final.length, before.length + 3);
    observations.push({ viewport, frame: await page.locator('iframe[data-kernel-frame]').boundingBox(),
      originalRows: before.length, finalRows: final.length, rejectedNoWrite: true });
    await context.close();
  }
  assert.equal(modelCalls, 0);
  writeFileSync(join(evidence, 'studio-observations.json'), JSON.stringify(observations, null, 2) + '\n');
});
