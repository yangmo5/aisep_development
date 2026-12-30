// Repeated zero-only clicks in the isolated real-model sample. No model calls.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const root = process.cwd(), evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui');
const studio = join(root, 'code/studio-prototype'), require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild'), { chromium } = require('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
const result = { modelCalls: 0, attempts: [], startedAt: new Date().toISOString() };
let app, browser;
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets', write: false,
    minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  app = createApp({ dataRoot: join(evidence, 'live-after'), engine: 'v2', loadEnv: false, newTrialBackend: 'kernel',
    modelClient: null, titleModelClient: null });
  await app.listen(); result.port = Number(new URL(app.baseUrl).port);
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
      window.__probeClicks = [];
      window.addEventListener('message', event => { if (event.data?.type === 'probe-click') window.__probeClicks.push(event.data); });
      window.addEventListener('click', event => window.__probeClicks.push({ type: 'host-click', tag: event.target.tagName,
        cls: String(event.target.className), testid: event.target.dataset?.testid || '' }), true);
    } else window.addEventListener('click', event => {
      if (event.target.id === 'saveBtn') window.parent.postMessage({ type: 'probe-click', trusted: event.isTrusted }, '*');
    }, true);
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  let events = [], commands = [];
  page.on('frameattached', () => events.push('attached'));
  page.on('framedetached', () => events.push('detached'));
  page.on('framenavigated', frame => { if (frame.parentFrame()) events.push('navigated'); });
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel')) {
      const body = request.postDataJSON(); if (body?.method === 'command') commands.push(body.input);
    }
  });
  for (let i = 0; i < 4; i++) {
    events = []; commands = [];
    await page.goto(`${app.baseUrl}/?project=p_20261229_ac3730`);
    const frame = page.frameLocator('iframe[data-kernel-frame]'), slider = frame.locator('#scale'), save = frame.locator('#saveBtn');
    await frame.getByRole('heading', { name: '折叠标记计算工具' }).waitFor();
    await slider.evaluate(el => { el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await save.click(); await page.waitForTimeout(1000);
    const first = { commands: commands.length, banner: await frame.locator('#banner').textContent(),
      clicks: await page.evaluate(() => window.__probeClicks), events: [...events] };
    if (!commands.length) { await save.click(); await page.waitForTimeout(1000); }
    result.attempts.push({ first, afterRetry: { commands: commands.length, banner: await frame.locator('#banner').textContent(),
      clicks: await page.evaluate(() => window.__probeClicks), events: [...events] } });
  }
  result.finishedAt = new Date().toISOString(); console.log(JSON.stringify(result));
} catch (error) {
  result.error = { name: error.name, message: error.message }; result.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(result)); process.exitCode = 1;
} finally {
  writeFileSync(join(evidence, 'live-startup-race.json'), JSON.stringify(result, null, 2));
  await browser?.close(); await app?.close();
}
