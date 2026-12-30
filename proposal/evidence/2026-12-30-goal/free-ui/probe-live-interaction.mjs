// Reopen the isolated real-model sample without invoking a model.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui');
const dataRoot = join(evidence, 'live-after'), project = 'p_20261229_ac3730';
const run = join(dataRoot, 'projects', project, 'kernel', 'd1980006-d60f-4cf2-8888-64f8bc033eeb');
const studio = join(root, 'code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild'), { chromium } = require('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
const { createKernelHttp } = await import(pathToFileURL(join(root, 'code/kernel/http.mjs')));
const contract = JSON.parse(readFileSync(join(run, 'contract.json'), 'utf8'));
const result = { modelCalls: 0, project, startedAt: new Date().toISOString() };
const writes = [];
let app, browser, standalone, page;
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets', write: false,
    minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  app = createApp({ dataRoot, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel', modelClient: null, titleModelClient: null });
  await app.listen(); result.studioPort = Number(new URL(app.baseUrl).port);
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== app.baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    return route.continue();
  });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  result.pageErrors = [];
  page.on('pageerror', error => result.pageErrors.push(error.message));
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel')) {
      const body = request.postDataJSON(); if (body?.method === 'command') writes.push({ id: body.id, input: body.input });
    }
  });
  await page.goto(`${app.baseUrl}/?project=${project}`);
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  await frame.getByRole('heading', { name: '折叠标记计算工具' }).waitFor();
  const scale = frame.locator('#scale'), save = frame.locator('#saveBtn');
  await save.waitFor({ state: 'visible' });
  result.initialRecords = await frame.locator('[data-aisep-entity="foldRecord"]').count();
  await scale.evaluate(el => { el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await save.click();
  await page.waitForTimeout(1200);
  result.zero = { ...(await frame.locator('#banner').evaluate(el => ({ text: el.textContent, hidden: el.hidden,
    display: getComputedStyle(el).display }))), commandCount: writes.length };
  assert.equal(await scale.inputValue(), '0');
  assert.equal(await frame.locator('[data-aisep-entity="foldRecord"]').count(), result.initialRecords);
  result.rejectedZeroAndPreserved = /1 到 9|输入格式/u.test(result.zero.text) && !result.zero.hidden;
  await scale.evaluate(el => { el.value = '4'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await save.click();
  await frame.locator('[data-aisep-entity="foldRecord"] [data-aisep-field="triple"]').getByText('12', { exact: true }).last().waitFor();
  assert.equal(await frame.locator('[data-aisep-entity="foldRecord"]').count(), result.initialRecords + 1);
  result.savedAndRead = true;
  await page.reload();
  await frame.locator('[data-aisep-entity="foldRecord"] [data-aisep-field="triple"]').getByText('12', { exact: true }).last().waitFor();
  result.refreshRead = true;
  const workbench = (await (await fetch(`${app.baseUrl}/api/projects/${project}/requirement-space/workbench`)).json()).kernel;
  const actor = workbench.actors[0];
  result.noNativePresentation = !workbench.current.presentation;
  result.writes = writes;
  await page.screenshot({ path: join(evidence, 'after-interaction-studio.png'), animations: 'disabled' });
  // This is the existing isolated Kernel HTTP host, not a Studio export or approval.
  standalone = createKernelHttp({ contract, filename: join(dataRoot, 'projects', project, 'kernel', 'working.sqlite'),
    uiFile: join(run, 'ui/index.html'), actors: { current: actor } });
  await standalone.listen(); result.standalonePort = Number(new URL(standalone.url()).port);
  const other = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await other.addCookies([{ name: 'aisep_session', value: standalone.sessionCookie(actor).split('=')[1],
    url: standalone.url(), httpOnly: true, sameSite: 'Strict' }]);
  const independent = await other.newPage(); independent.setDefaultTimeout(15000);
  await independent.goto(standalone.url());
  const view = independent.frameLocator('iframe');
  await view.locator('[data-aisep-entity="foldRecord"] [data-aisep-field="triple"]').getByText('12', { exact: true }).last().waitFor();
  result.kernelHttpReadSameRecord = true;
  await independent.screenshot({ path: join(evidence, 'after-kernel-http.png'), animations: 'disabled' });
  result.finishedAt = new Date().toISOString(); console.log(JSON.stringify(result));
} catch (error) {
  result.error = { name: error.name, message: error.message, stack: error.stack }; result.finishedAt = new Date().toISOString();
  result.writes = writes;
  await page?.screenshot({ path: join(evidence, 'after-interaction-failure.png'), animations: 'disabled' }).catch(() => {});
  console.log(JSON.stringify(result)); process.exitCode = 1;
} finally {
  writeFileSync(join(evidence, 'after-interaction.json'), JSON.stringify(result, null, 2));
  await browser?.close(); await standalone?.close(); await app?.close();
}
