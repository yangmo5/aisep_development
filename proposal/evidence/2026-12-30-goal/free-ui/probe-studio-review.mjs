// Read the existing export review in an isolated Studio; never confirm delivery.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui');
const projects = JSON.parse(readFileSync(join(evidence, 'synthetic-studio-result.json'), 'utf8')).projects;
const studio = join(root, 'code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild'), { chromium } = require('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
const report = { synthetic: true, modelCalls: 0, requests: [], cases: {}, startedAt: new Date().toISOString() };
let app, browser, page;
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets', write: false,
    minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  app = createApp({ dataRoot: join(evidence, 'synthetic-studio'), engine: 'v2', loadEnv: false, newTrialBackend: 'kernel',
    modelClient: { async chat() { report.modelCalls++; throw new Error('Unexpected model call'); } }, titleModelClient: null });
  await app.listen(); report.port = Number(new URL(app.baseUrl).port);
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
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel')) {
      const body = request.postDataJSON();
      if (['export', 'command'].includes(body?.method)) report.requests.push({ method: body.method,
        ...(body.method === 'export' && { reviewOnly: body.reviewOnly === true, confirmed: body.confirmed === true }) });
    }
  });
  for (const mode of ['free', 'native']) {
    const id = projects[mode].id, item = report.cases[mode] = { projectId: id };
    await page.goto(`${app.baseUrl}/?project=${id}`);
    const frame = page.frameLocator('iframe[data-kernel-frame]');
    await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
    const current = (await (await fetch(`${app.baseUrl}/api/projects/${id}/requirement-space/workbench`)).json()).kernel.current;
    const pending = page.waitForResponse(response => {
      const request = response.request();
      if (request.method() !== 'POST' || !request.url().endsWith('/requirement-space/kernel')) return false;
      const body = request.postDataJSON(); return body?.method === 'export' && body.reviewOnly === true;
    });
    await page.getByRole('button', { name: '生成应用', exact: true }).click();
    const response = await pending;
    item.reviewStatus = response.status();
    const result = await response.json();
    assert.equal(item.reviewStatus, 200);
    assert.equal(result.deliveryReview.version, current.number);
    await page.getByTestId('kernel-export-review').waitFor();
    await page.getByRole('button', { name: '返回原型' }).click();
    await page.getByTestId('kernel-export-review').waitFor({ state: 'hidden' });
    await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
    item.version = current.number;
    item.returnedToAdoptedPage = true;
  }
  assert.equal(report.modelCalls, 0);
  assert.ok(report.requests.every(item => item.method === 'export' && item.reviewOnly && !item.confirmed));
  report.finishedAt = new Date().toISOString(); console.log(JSON.stringify(report));
} catch (error) {
  report.error = { name: error.name, message: error.message, stack: error.stack };
  report.finishedAt = new Date().toISOString();
  await page?.screenshot({ path: join(evidence, 'studio-review-failure.png'), animations: 'disabled' }).catch(() => {});
  console.log(JSON.stringify(report)); process.exitCode = 1;
} finally {
  writeFileSync(join(evidence, 'studio-review-result.json'), JSON.stringify(report, null, 2));
  await browser?.close(); await app?.close();
}
