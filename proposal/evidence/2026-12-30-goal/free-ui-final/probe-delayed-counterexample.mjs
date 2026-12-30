// Replay the already accepted delayed-command page in an isolated real Studio.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { startTrial } from '../../../../code/kernel/gen/change.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { example } from '../../../../code/kernel/test/example.mjs';

const root = process.cwd();
const evidence = resolve('proposal/evidence/2026-12-30-goal/free-ui-final');
const dataRoot = join(evidence, 'delayed-studio-guarded'); mkdirSync(dataRoot, { recursive: true });
const studio = join(root, 'code/studio-prototype');
const { build, } = createRequire(join(studio, 'package.json'))('esbuild');
const { chromium } = createRequire(join(studio, 'package.json'))('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
const { configureTrialBackend } = await import(pathToFileURL(join(root, 'code/server/core/trial-backend-storage.mjs')));
const report = { synthetic: true, modelCalls: 0, originalProjectWrites: 0, noUserGesture: true, startedAt: new Date().toISOString() };
let app, browser;
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets', write: false,
    minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  app = createApp({ dataRoot, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel', modelClient: null, titleModelClient: null });
  const project = app.store.createProject({ title: '隔离自动命令反例' }); report.project = project.id;
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const kernelDir = join(projectDir, 'kernel'); mkdirSync(kernelDir, { recursive: true });
  const filename = join(kernelDir, 'working.sqlite'), contract = example();
  openKernel(contract, { filename }).close();
  const html = readFileSync(resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui/delayed-command-gap/ui/index.html'), 'utf8');
  startTrial(filename, { contract, html });
  const count = () => { using db = new DatabaseSync(filename, { readOnly: true }); return db.prepare('SELECT COUNT(*) AS n FROM item').get().n; };
  report.before = count();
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
  const page = await context.newPage();
  report.commandRequests = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel') &&
        request.postDataJSON()?.method === 'command') report.commandRequests++;
  });
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  await page.waitForTimeout(12000);
  report.after = count();
  report.blockedWithoutInteraction = report.after === report.before && report.commandRequests === 0;
  if (!report.blockedWithoutInteraction) process.exitCode = 1;
  await page.screenshot({ path: join(evidence, 'delayed-studio-guarded.png'), animations: 'disabled' });
  report.finishedAt = new Date().toISOString();
} catch (error) {
  report.error = { code: error.code, name: error.name, message: error.message };
  report.finishedAt = new Date().toISOString(); process.exitCode = 1;
} finally {
  writeFileSync(join(evidence, 'delayed-studio-guarded-result.json'), JSON.stringify(report, null, 2));
  await browser?.close(); await app?.close();
}
console.log(JSON.stringify(report));
