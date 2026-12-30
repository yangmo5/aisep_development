import assert from 'node:assert/strict';
import { basename, join, resolve } from 'node:path';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial } from '../gen/change.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { deriveFallbackPresentation } from '../dsl/presentation.mjs';
import { createKernelHttp } from '../http.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example } from './example.mjs';

const studio = resolve(import.meta.dirname, '../../studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');

test('Chrome renders a differently organized console with all live results and a reachable action', { timeout: 30000 }, async t => {
  const fields = ['alpha', 'beta', 'gamma'];
  const rule = { roles: ['operator'], sources: ['request'] };
  const contract = {
    version: 'rdl-k/1', roles: ['operator'], sources: [{ id: 'request', text: 'A control with three independent results.' }],
    entities: [{ id: 'session', fields: fields.map(id => ({ id, type: 'integer', required: true })) }],
    commands: [{ ...rule, id: 'start', input: [], guard: true,
      effects: [{ op: 'insert', entity: 'session', set: { alpha: 13, beta: 17, gamma: 19 } }],
      modifies: fields.map(id => `session.${id}`), ensures: [] }],
    queries: [{ ...rule, id: 'sessions', entity: 'session', input: [], where: true, fields: ['_id', ...fields] }],
    invariants: [], scenarios: [], gaps: [],
  };
  const hints = { createPlacement: 'inline-console' };
  const candidate = deriveFallbackPresentation(contract, {}, {}, hints);
  const hero = candidate.views[0].root.children.find(node => node.id === 'card_console_hero_session');
  hero.children = [{ id: 'alternate_results', type: 'stack', dir: 'v', children: hero.children }];
  const actions = candidate.views[0].root.children.find(node => node.id === 'card_console_actions_session').children[0];
  actions.children = [{ id: 'alternate_trigger', type: 'modal', title: 'Start', triggerLabel: 'Open action',
    content: { id: 'alternate_start', type: 'button', label: 'Start', command: 'start' } }];
  const generated = await generateNativePresentation({ contract, guidancePack: { slices: { uiHints: hints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(generated.mode, 'native');

  const dir = await mkdtemp(join(tmpdir(), 'aisep-p2-console-'));
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const actor = { id: 'operator-1', roles: ['operator'] };
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('start', actor, {}).status, 'ok');
  kernel.close();
  await writeFile(uiFile, generated.html);
  const app = createKernelHttp({ contract, filename, uiFile, actors: { operator: actor } });
  await app.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(async () => { await context.close(); await browser.close(); await app.close(); await rm(dir, { recursive: true, force: true }); });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  const writes = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/api/cmd/')) writes.push(request.url()); });
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  const panel = frame.locator('[data-dsl-target="card_console_hero_session"]');
  for (const [index, value] of [13, 17, 19].entries()) {
    const field = fields[index], id = index < 2 ? `disp_session_${field}` : `m_session_${field}`;
    await panel.locator(`[data-dsl-target="${id}"]`).getByText(String(value), { exact: true }).waitFor();
  }
  await frame.getByRole('button', { name: 'Open action', exact: true }).click();
  await frame.getByRole('button', { name: 'Start', exact: true }).waitFor();
  assert.deepEqual(writes, []);
});

test('Chrome shows an unresolved picked style in the existing preview and adopts it only after review', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'aisep-p2-browser-'));
  let calls = 0;
  const modelClient = { async chat(turns) {
    calls++;
    const prompt = turns[0].content;
    const data = JSON.parse(turns.at(-1).content);
    if (prompt.includes('判断本轮需求应怎样继续')) return { content: JSON.stringify({ route: 'direct', plan: false, boost: false, reason: '样式' }), usage: { total_tokens: 1 } };
    const target = data.selectedTarget?.target;
    if (!target) throw new Error('No selected target in synthetic input');
    if (data.currentPresentation) return { content: JSON.stringify({ styleOverrides: [{ target, style: { color: 'blue' } }] }), usage: { total_tokens: 1 } };
    return { content: JSON.stringify({ turn: { view: { nativePatch: { styleOverrides: [{ target, style: { color: 'blue' } }] } } } }), usage: { total_tokens: 1 } };
  } };
  const app = createApp({ dataRoot: join(dir, 'data'), engine: 'v2', loadEnv: false,
    newTrialBackend: 'kernel', orchestration: true, modelClient });
  const project = app.store.createProject('范围审阅');
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const root = join(projectDir, 'kernel'), filename = join(root, 'working.sqlite');
  await mkdir(root, { recursive: true });
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract, {});
  openKernel(contract, { filename }).close();
  startTrial(filename, { contract, extern: {}, presentation, html: renderPresentationHtml({ contract, presentation }),
    verification: { aligned: true, sources: contract.sources, scenarios: contract.scenarios, passedIds: ['created'], disagreements: [] } });
  await app.listen();
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, platform: 'browser',
    outdir: 'assets', write: false, minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: (await readFile(join(studio, 'index.html'), 'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  t.after(async () => { await context.close(); await browser.close(); await app.close(); await rm(dir, { recursive: true, force: true }); });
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
      if (body?.method === 'command') writes.push(body.id);
    }
  });
  await page.addInitScript(() => {
    window.__p2Picks = [];
    window.addEventListener('message', event => { if (event.data?.type === 'aisep:picked') window.__p2Picks.push(event.data); });
  });
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const title = frame.locator('[data-dsl-target="card_own::title"]');
  await title.waitFor();
  await page.getByTestId('kernel-select').click();
  await title.click();
  await page.waitForFunction(() => window.__p2Picks.length > 0);
  assert.equal((await page.evaluate(() => window.__p2Picks.at(-1))).uiElement.dslTarget, 'card_own::title');
  assert.deepEqual(writes, []);
  await page.getByRole('textbox', { name: '对话', exact: true }).fill('把这个标题改成蓝色');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByText(/以下候选变化的范围尚未核实/).waitFor();
  await page.getByText(/card_own::title/).last().waitFor();
  await page.getByTestId('kernel-adopt').waitFor();
  let kernel = (await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`)).json()).kernel;
  assert.equal(kernel.preview.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.equal(kernel.current.presentation.overrides.length, 0);
  assert.equal(kernel.preview.presentation.overrides[0].target, 'card_own::title');
  assert.deepEqual(writes, []);
  await page.reload();
  await page.getByText(/以下候选变化的范围尚未核实/).waitFor();
  await page.getByTestId('kernel-adopt').click();
  await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' });
  kernel = (await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`)).json()).kernel;
  assert.equal(kernel.current.presentation.overrides[0].target, 'card_own::title');
  assert.equal(kernel.current.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  await page.reload();
  await page.getByText(/本轮变化的范围当时尚未核实/).waitFor();
  kernel = (await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`)).json()).kernel;
  assert.equal(kernel.current.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.deepEqual(writes, []);
  assert.ok(calls > 0);
});
