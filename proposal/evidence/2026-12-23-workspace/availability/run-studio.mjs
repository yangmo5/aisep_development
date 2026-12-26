import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { studioKernel } from '../../../../code/studio-prototype/local/kernel-service.mjs';
import { trialPeople } from '../../../../code/studio-prototype/src/trial-people.mjs';

const output = resolve(process.argv[2]);
mkdirSync(output);
const root = resolve(import.meta.dirname, '../../../../code/studio-prototype');
const require = createRequire(join(root, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
const { outputFiles } = await build({ absWorkingDir: root, entryPoints: ['src/main.jsx'], outdir: 'assets',
  bundle: true, write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' } });
const assets = new Map(outputFiles.map(file => [`/assets/${basename(file.path)}`, {
  type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: file.contents,
}]));
assets.set('/', { type: 'text/html; charset=utf-8', body: readFileSync(join(root, 'index.html'), 'utf8')
  .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });

using data = mkdtempDisposableSync(join(tmpdir(), 'aisep-av-studio-'));
const receipt = { modelCalls: 0, errors: [], commands: [], results: [], viewport: { width: 1440, height: 900 } };
const kernel = studioKernel({ dataRoot: data.path, modelClient: { chat() {
  receipt.modelCalls++;
  throw new Error('Unexpected model request during trial');
} } });
const server = createServer((req, res) => kernel.handler(req, res, () => {
  const asset = assets.get(new URL(req.url, 'http://localhost').pathname);
  res.writeHead(asset ? 200 : 204, asset && { 'content-type': asset.type });
  res.end(asset?.body);
}));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  const http = async (path, body) => {
    const response = await fetch(`${origin}${path}`, body && { method: 'POST',
      headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    return result;
  };
  const frame = page => page.frameLocator('iframe[data-kernel-frame]');
  const row = (page, entity, id) => frame(page).locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`);
  const appButton = (page, name) => frame(page).getByRole('button', { name, exact: true });
  const project = async (title, source) => {
    const { project: { id } } = await http('/api/projects', { title });
    const dir = join(data.path, 'projects', id, 'kernel');
    mkdirSync(dir);
    for (const file of ['working.sqlite', 'conversation.json']) copyFileSync(join(source, 'kernel', file), join(dir, file));
    const { kernel } = await http(`/api/projects/${id}/requirement-space/workbench`);
    assert.equal(kernel.current.number, 1);
    receipt.results.push({ title, revision: kernel.current.number, hash: kernel.working.hash });
    return { url: `${origin}/?project=${id}`, kernel };
  };
  const selectIdentity = async (page, kernel, id) => {
    const { name } = trialPeople(kernel, true).find(person => person.id === id);
    await page.locator('.k-people > button').click();
    await page.locator('.k-people .dropdown button').filter({ hasText: name }).click();
    await page.waitForFunction(id => document.querySelector('[data-testid="kernel-actor"]').value === id, id);
  };
  const click = async (page, button, actor, id, input, keyboard = false) => {
    const response = page.waitForResponse(r => r.url().endsWith('/requirement-space/kernel') &&
      r.request().method() === 'POST' && r.request().postDataJSON()?.method === 'command');
    await (keyboard ? button.press('Enter') : button.click());
    const reply = await response;
    const posted = reply.request().postDataJSON();
    const body = await reply.json();
    receipt.commands.push({ id, actor: posted.actor, input: posted.input, status: reply.status(), body });
    assert.deepEqual([posted.actor, posted.id, posted.input], [actor, id, input]);
    assert.equal(reply.status(), 200);
    assert.equal(body.status, 'ok');
  };
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: receipt.viewport, locale: 'zh-CN', serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const requests = [];
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().startsWith(origin)) requests.push(new URL(r.url()).pathname.split('/').at(-1));
  });
  page.on('pageerror', error => receipt.errors.push(error.message));

  const poll = await project('可点击目标 · 社团选时', resolve(process.argv[3]));
  await page.goto(poll.url);
  await frame(page).locator('#saved[data-poll="1"]').waitFor();
  await selectIdentity(page, poll.kernel, 'member-1');
  const first = row(page, 'Entry', 1).getByRole('checkbox');
  const second = row(page, 'Entry', 2).getByRole('checkbox');
  assert.equal(await first.isChecked(), true);
  assert.equal(await second.isChecked(), false);
  await first.uncheck();
  await second.check();
  await click(page, appButton(page, '保存整组选项'), 'member-1', 'saveChoices', { pollId: 1, selected: '[2]' }, true);
  await row(page, 'Entry', 2).getByText(/2 人.*领先/u).waitFor();
  await page.screenshot({ path: join(output, 'poll-studio.png') });
  await selectIdentity(page, poll.kernel, 'member-2');
  await second.waitFor();
  assert.equal(await second.isChecked(), true);
  await selectIdentity(page, poll.kernel, 'member-1');
  await frame(page).getByLabel('活动', { exact: true }).selectOption('2');
  await frame(page).locator('#saved[data-poll="2"]').waitFor();
  assert.equal(await row(page, 'Entry', 4).getByRole('checkbox').isChecked(), true);
  receipt.results.at(-1).restoredAtOtherParent = [4];

  const stock = await project('可点击目标 · 样品盘点', resolve(process.argv[4]));
  await page.goto(stock.url);
  await frame(page).locator('#bins[data-batch="1"]').waitFor();
  await selectIdentity(page, stock.kernel, 'worker-1');
  const action = row(page, 'Bin', 2);
  await action.getByLabel('备注').fill('同批新一笔');
  await click(page, action.getByRole('button'), 'worker-1', 'countBin', { batchId: 1, binId: 2, note: '同批新一笔' });
  await action.getByText('已盘点', { exact: true }).waitFor();
  await selectIdentity(page, stock.kernel, 'reviewer-1');
  await action.getByText('同批新一笔', { exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'stock-designated-studio.png') });
  await selectIdentity(page, stock.kernel, 'reviewer-2');
  await action.getByText('已盘点', { exact: true }).waitFor();
  assert.equal(await action.getByText('同批新一笔', { exact: true }).count(), 0);
  await page.screenshot({ path: join(output, 'stock-other-studio.png') });
  receipt.results.at(-1).sameRoleReads = { 'reviewer-1': '同批新一笔', 'reviewer-2': null };
  assert.equal(receipt.modelCalls, 0);
  assert.ok(requests.length && requests.every(end => end === 'kernel'));
  assert.deepEqual(receipt.errors, []);
  receipt.passed = true;
} catch (error) {
  receipt.failure = error.stack;
  process.exitCode = 1;
} finally {
  await browser?.close();
  await kernel.close();
  await new Promise(done => server.close(done));
  writeFileSync(join(output, 'studio.json'), JSON.stringify(receipt, null, 2) + '\n');
}
console.log(JSON.stringify(receipt));
