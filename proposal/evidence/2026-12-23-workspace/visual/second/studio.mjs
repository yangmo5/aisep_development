import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { createApp } from '../../../../../code/agent-v1/server/index.mjs';
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs';
import { local, repo, save } from '../cases.mjs';
import { control, input } from '../browser-cases.mjs';
import { expenseSnapshot, installExpenseSnapshot } from './install-snapshot.mjs';

const [run, client] = process.argv.slice(2);
assert.match(run, /^[a-z0-9-]+$/u);
const out = join(import.meta.dirname, 'studio', run);
mkdirSync(join(import.meta.dirname, 'studio'), { recursive:true });
mkdirSync(out);
const dist = client ?? join(repo, 'code/studio-prototype/dist/client');
const mime = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.woff2':'font/woff2', '.svg':'image/svg+xml' };
const assets = new Map(readdirSync(dist, { recursive:true, withFileTypes:true }).filter(item => item.isFile()).map(item => {
  const path = join(item.parentPath, item.name);
  return ['/' + relative(dist, path).replaceAll('\\', '/'), { path, type:mime[extname(path)] ?? 'application/octet-stream' }];
}));
const parent = realpathSync(tmpdir());
const dataRoot = mkdtempSync(join(parent, 'aisep-first-view-studio-'));
const { chromium } = createRequire(join(repo, 'code/package.json'))('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
let modelCalls = 0;
let browser;
const app = createApp({ dataRoot, engine:'v2', loadEnv:false, localWorkspaceConfig:false, newTrialBackend:'kernel',
  modelClient:{ async chat() { modelCalls++; throw new Error('Unexpected model call in snapshot verification'); } } });
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (path.startsWith('/api/')) {
    Promise.resolve(app.handle(req, res)).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    return;
  }
  const asset = assets.get(path === '/' ? '/index.html' : path);
  if (!asset) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type':asset.type });
  res.end(readFileSync(asset.path));
});
const cases = [];
const results = { source:local(expenseSnapshot), cases };
let origin;

async function install() {
  const response = await fetch(`${origin}/api/projects`, { method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({ title:'部门报销本 · 视觉候选', titleSource:'user' }) });
  assert.equal(response.status, 200);
  const { project } = await response.json();
  assert.equal(project.trialBackend, 'kernel');
  const installed = installExpenseSnapshot(app.store.projectDir(project.id));
  const endpoint = `${origin}/api/projects/${project.id}/requirement-space`;
  const workbench = await fetch(endpoint + '/workbench');
  assert.equal(workbench.status, 200);
  const { kernel } = await workbench.json();
  assert.equal(kernel.current.number, 1);
  assert.deepEqual(kernel.actors.map(actor => actor.id), ['colleague-1', 'colleague-2', 'manager-1', 'manager-2']);
  return { ...installed, project, endpoint };
}

async function exercise(viewport) {
  const entry = await install();
  const context = await browser.newContext({ viewport, locale:'zh-CN', timezoneId:'Asia/Shanghai', reducedMotion:'reduce',
    serviceWorkers:'block', acceptDownloads:false });
  const errors = [], events = [], frames = [], external = [];
  const audit = { viewport, contract:entry.contract, html:entry.html, frames, events, errors, external, screens:[] };
  await context.route('**/*', route => {
    const destination = new URL(route.request().url());
    if (destination.origin === origin) return route.continue();
    external.push(destination.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', line => { if (/content security policy/iu.test(line.text())) errors.push(line.text().replace(/'sha256-[^']+'/gu, "'sha256-…'")); });
  page.on('response', response => {
    if (new URL(response.url()).pathname === new URL(entry.endpoint + '/kernel-frame').pathname) frames.push(response.status());
  });
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const after = (method, id) => page.waitForResponse(response => {
    if (response.url() !== entry.endpoint + '/kernel' || response.request().method() !== 'POST') return false;
    const data = response.request().postDataJSON();
    return data.method === method && data.id === id;
  });
  async function command(id, click, readId, actor) {
    const written = after('command', id);
    const readback = after('query', readId);
    await click();
    const [write, read] = await Promise.all([written, readback]);
    assert.equal(write.status(), 200);
    assert.equal(read.status(), 200);
    const result = await write.json();
    const value = await read.json();
    assert.equal(result.status, 'ok');
    assert.equal(value.status, 'ok');
    assert.equal(write.request().postDataJSON().actor, actor);
    assert.equal(read.request().postDataJSON().actor, actor);
    events.push({ actor, id, result, readId, rows:value.rows });
    return value.rows;
  }
  const shot = async name => {
    const frameWidth = await frame.locator('body').evaluate(async () => {
      await document.fonts.ready;
      return { viewport:innerWidth, document:document.documentElement.scrollWidth };
    });
    assert.ok(frameWidth.document <= frameWidth.viewport);
    const image = `${viewport.width}-${name}.png`;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path:join(out, image), animations:'disabled' });
    audit.screens.push({ image, frameWidth });
  };
  const row = key => frame.locator(`[data-aisep-entity="claim"][data-aisep-id="${key}"]:visible`);
  const status = key => row(key).locator('[data-aisep-field="status"]');
  try {
    await page.goto(`${origin}/?project=${entry.project.id}`);
    const button = control(frame, 'submitClaim').first();
    await button.waitFor();
    await shot('entry');
    for (const [key, reason, amount] of [[1,'实验材料',200], [2,'统计培训',300]]) {
      await input(frame, 'reason').fill(reason);
      await input(frame, 'amount').fill(String(amount));
      const rows = await command('submitClaim', () => button.click(), 'myClaims', 'colleague-1');
      assert.equal(rows.find(item => item._id === key)?.status, key === 1 ? 'approved' : 'pending');
      await status(key).filter({ hasText:key === 1 ? '已通过' : '待审批' }).waitFor();
    }
    await shot('results');
    const menu = page.getByRole('button', { name:/^切换试用身份 ·/u });
    const people = page.getByRole('group', { name:'切换试用身份' });
    const switchTo = async (index, actor, id) => {
      await menu.click();
      const reading = after('query', id);
      await people.getByRole('button').nth(index).click();
      const read = await reading;
      assert.equal(read.request().postDataJSON().actor, actor);
      return (await read.json()).rows;
    };
    assert.deepEqual(await switchTo(1, 'colleague-2', 'myClaims'), []);
    await row(2).waitFor({ state:'hidden' });
    await shot('other');
    const pending = await switchTo(2, 'manager-1', 'pendingApprovals');
    assert.deepEqual(pending.map(item => [item._id,item.status]), [[2,'pending']]);
    const approve = control(row(2), 'approveClaim').first();
    await approve.waitFor();
    await shot('approval');
    assert.deepEqual(await command('approveClaim', () => approve.click(), 'pendingApprovals', 'manager-1'), []);
    await row(2).waitFor({ state:'hidden' });
    await switchTo(0, 'colleague-1', 'myClaims');
    await page.reload();
    await status(2).filter({ hasText:'已通过' }).waitFor();
    await shot('reloaded');
    using opened = openKernel(entry.item.contract, { filename:entry.filename });
    const data = opened.query('myClaims', { id:'colleague-1', roles:['colleague'] }).rows;
    assert.deepEqual(data.map(record => [record.amount, record.status]), [[200,'approved'],[300,'approved']]);
    assert.deepEqual([...errors, ...external], []);
    audit.finalRows = data;
    audit.result = 'completed';
  } catch (error) {
    audit.result = 'failed';
    audit.error = error.message.replaceAll(dataRoot, '<scratch>');
    await page.screenshot({ path:join(out, `${viewport.width}-failed.png`), timeout:3000 }).catch(() => {});
  } finally {
    await context.close();
  }
  return audit;
}

try {
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath, headless:true });
  results.browser = browser.version();
  for (const viewport of [{width:1440,height:900},{width:1280,height:800}]) cases.push(await exercise(viewport));
} catch (error) {
  results.error = error.message.replaceAll(dataRoot, '<scratch>');
} finally {
  await browser?.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await app.close();
  assert.match(relative(parent, realpathSync(dataRoot)), /^aisep-first-view-studio-[a-z0-9]+$/iu);
  rmSync(dataRoot, { recursive:true });
  results.modelCalls = modelCalls;
  results.result = !results.error && !modelCalls && cases.length === 2 && cases.every(item => item.result === 'completed') ? 'completed' : 'failed';
  save(join(out, 'result.json'), results);
}
console.log(JSON.stringify({ result:results.result, error:results.error, calls:modelCalls,
  cases:cases.map(({ viewport, result, error, screens }) => ({ viewport, result, error, screens:screens.length })) }));
if (results.result !== 'completed') process.exitCode = 1;
