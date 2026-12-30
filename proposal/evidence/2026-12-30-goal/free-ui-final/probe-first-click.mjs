// Replays a real P3 generated working version in a separate data directory.
// The first click is a real Chrome pointer click immediately after it becomes enabled.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui-final');
const source = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui/live-after');
const dataRoot = join(evidence, 'first-click-copy');
const project = 'p_20261229_ac3730';
const destination = join(dataRoot, 'projects', project);
mkdirSync(join(dataRoot, 'projects'), { recursive: true });
if (!existsSync(destination)) cpSync(join(source, 'projects', project), destination, { recursive: true, errorOnExist: true });
const label = process.argv[2] || 'before';
const report = { phase: label, project, modelCalls: 0, realGeneratedPage: true, userApproval: false, attempts: [] };
const studio = join(root, 'code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild'), { chromium } = require('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
let app, browser, page;
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets', write: false,
    minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  if (label === 'promote-experiment') {
    const css = assets.get('/assets/main.css');
    css.body = Buffer.concat([css.body, Buffer.from('\n.k-frame-host iframe[data-kernel-frame]{transform:translateZ(0)}')]);
  }
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  app = createApp({ dataRoot, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel',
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
  await context.addInitScript(() => {
    if (window.parent === window) {
      window.__clicks = [];
      window.addEventListener('message', e => { if (e.data?.type === 'probe-event' || e.data?.type === 'aisep:form-ready')
        window.__clicks.push({ ...e.data, hostTime: performance.now() }); });
      for (const type of ['pointerdown', 'pointerup', 'click']) window.addEventListener(type, e => {
        window.__clicks.push({ type, target: e.target.tagName, trusted: e.isTrusted, x: e.clientX, y: e.clientY, hostTime: performance.now() });
      }, true);
    } else for (const type of ['pointerdown', 'pointerup', 'click']) window.addEventListener(type, e => {
      if (e.target.id === 'saveBtn') window.parent.postMessage({ type: 'probe-event', event: type, trusted: e.isTrusted, childTime: performance.now() }, '*');
    }, true);
  });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  if (label === 'delayed-read') {
    await page.route('**/requirement-space/kernel', async route => {
      if (route.request().postDataJSON()?.method !== 'query') return route.continue();
      const response = await route.fetch();
      await new Promise(resolve => setTimeout(resolve, 1200));
      return route.fulfill({ response });
    });
  }
  let commands = [], reads = [];
  page.on('request', request => {
    if (request.method() !== 'POST' || !request.url().endsWith('/requirement-space/kernel')) return;
    const body = request.postDataJSON();
    if (body?.method === 'command') commands.push({ id: body.id, input: body.input, actor: body.actor });
    if (body?.method === 'query') reads.push({ id: body.id, actor: body.actor });
  });
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 800 });
    for (let i = 0; i < Number(process.argv[3] || 6); i++) {
      commands = []; reads = [];
      await page.goto(`${app.baseUrl}/?project=${project}`);
      const frame = page.frameLocator('iframe[data-kernel-frame]');
      const save = frame.locator('#saveBtn');
      await save.waitFor({ state: 'visible' });
      if (label === 'delayed-read') {
        await page.getByTestId('kernel-frame-loading').waitFor({ state: 'visible' });
        assert.equal(await page.locator('.k-frame-host').getAttribute('aria-busy'), 'true');
        assert.equal(await page.locator('iframe[data-kernel-frame]').getAttribute('aria-hidden'), 'true');
      }
      await page.waitForFunction(() => document.querySelector('.k-frame-host')?.getAttribute('aria-busy') === 'false');
      await save.waitFor({ state: 'attached' });
      if (label === 'wait-experiment') await page.waitForTimeout(500);
      // Playwright's own click waits for enabled, stable and hit-testable; no arbitrary sleep/retry.
      await save.click();
      await page.waitForTimeout(600);
      const item = { width, attempt: i + 1, commands: [...commands], reads: [...reads],
        banner: await frame.locator('#banner').textContent(), clicks: await page.evaluate(() => window.__clicks),
        frameBusy: await page.locator('.k-frame-host').getAttribute('aria-busy') };
      report.attempts.push(item);
      if (!item.commands.length) await page.screenshot({ path: join(evidence, `${label}-first-click-${width}-${i + 1}.png`) });
    }
  }
  report.firstClickSuccess = report.attempts.filter(item => item.commands.length === 1 && /1 到 9|输入格式/u.test(item.banner)).length;
  report.firstClickTotal = report.attempts.length;
  assert.equal(report.modelCalls, 0);
  if (report.firstClickSuccess !== report.firstClickTotal) process.exitCode = 1;
} catch (error) {
  report.error = { name: error.name, message: error.message, stack: error.stack };
  await page?.screenshot({ path: join(evidence, `${label}-error.png`) }).catch(() => {});
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(evidence, `${label}-first-click.json`), JSON.stringify(report, null, 2));
  await browser?.close(); await app?.close();
}
console.log(JSON.stringify({ phase: label, passed: report.firstClickSuccess, total: report.firstClickTotal, error: report.error?.message, port: report.port }));
