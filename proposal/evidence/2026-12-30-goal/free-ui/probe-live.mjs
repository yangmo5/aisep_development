// Isolated Studio replay. Only synthetic project data is written beneath this directory.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui');
const phase = process.argv[2] === 'after' ? 'after' : 'before';
const dataRoot = join(evidence, `live-${phase}`);
mkdirSync(dataRoot, { recursive: true });
const studio = join(root, 'code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
const { configureTrialBackend } = await import(pathToFileURL(join(root, 'code/server/core/trial-backend-storage.mjs')));

const text = phase === 'after'
  ? '做一个我个人用的折叠标记计算工具。输入 1 到 9 的整数刻度，点击保存时计算三倍结果并存储，刷新后能看到本人历史。输入 0 时拒绝并保留输入。首屏用可拖动滑尺设置刻度并显示当前值，保存后的结果和历史来自实际保存记录。'
  : '做一个我个人用的纸带拼接试算工具。输入两段纸带长度（各为 1 到 99 的整数）和重叠长度（0 到 20 的整数），重叠不能超过任一段。净长度等于两段长度之和减去重叠长度。点击计算后保存结果，刷新后能看到自己的历史，非法输入拒绝并保留输入。首屏用可拖动滑尺设定重叠，显示滑尺当前数值，保存后的净长度和历史必须来自实际保存结果。';
const report = { phase, text, startedAt: new Date().toISOString(), simulated: false };
let app, browser;
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', write: false, minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  app = createApp({ dataRoot, engine: 'v2', newTrialBackend: 'kernel', titleModelClient: null });
  const project = app.store.createProject({ title: '隔离纸带试算' });
  configureTrialBackend(app.store.projectDir(project.id), 'kernel');
  await app.listen();
  report.port = Number(new URL(app.baseUrl).port);
  report.project = project.id;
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
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  await page.getByRole('textbox', { name: '对话', exact: true }).fill(text);
  const waiting = page.waitForResponse(response => response.request().method() === 'POST' &&
    response.url().endsWith('/requirement-space/conversation'), { timeout: 360000 });
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const response = await waiting;
  report.httpStatus = response.status();
  const body = await response.json().catch(() => ({}));
  report.turnStatus = body.turn?.status ?? null;
  report.errorCode = body.error?.code ?? body.code ?? null;
  const workbench = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`).then(r => r.json());
  report.hasCurrent = Boolean(workbench.kernel?.current);
  report.hasPresentation = Boolean(workbench.kernel?.current?.presentation);
  report.hasPreview = Boolean(workbench.kernel?.preview);
  await page.screenshot({ path: join(evidence, `${phase}-studio.png`), animations: 'disabled' });
  report.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(report));
} catch (error) {
  report.errorCode = error?.code || error?.name || 'UNKNOWN';
  report.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(report));
  process.exitCode = 1;
} finally {
  writeFileSync(join(evidence, `${phase}-probe.json`), JSON.stringify(report, null, 2));
  await browser?.close();
  await app?.close();
}
