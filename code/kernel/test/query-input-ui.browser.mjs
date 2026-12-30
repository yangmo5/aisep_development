import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { renderPresentationHtml } from '../render/index.mjs';
import { createKernelHttp } from '../http.mjs';
import { exportApplication } from '../export/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { pathToFileURL } from 'node:url';
import { example, alice, bob } from './example.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-query-input-'));
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const contract = example();
  contract.queries.push(
    { id: 'byQuantity', roles: ['member'], sources: ['request'], entity: 'item',
      input: [{ id: 'qty', type: 'integer', required: true, min: 0, max: 10 }],
      where: ['eq', ['row', 'qty'], ['input', 'qty']], fields: ['_id', 'qty'] },
    { id: 'criteria', roles: ['member'], sources: ['request'], entity: 'item',
      input: [{ id: 'item', type: 'ref(item)', required: true }, { id: 'at', type: 'time', required: true },
        { id: 'active', type: 'boolean', required: true }, { id: 'state', type: 'enum', required: true, values: ['open', 'closed'] },
        { id: 'limit', type: 'integer', required: true, min: 0, max: 10 }],
      where: true, fields: ['_id', 'qty'] },
    { id: 'restricted', roles: ['viewer'], sources: ['request'], entity: 'item',
      input: [{ id: 'secret', type: 'text', required: true }], where: true, fields: ['_id', 'qty'] },
    { id: 'optional', roles: ['member'], sources: ['request'], entity: 'item',
      input: [{ id: 'active', type: 'boolean', required: false }], where: true, fields: ['_id', 'qty'] },
    { id: 'concealed', roles: ['member'], sources: ['request'], entity: 'item',
      input: [{ id: 'key', type: 'text', required: true }], where: true, fields: ['_id', 'qty'] },
    { id: 'byCopy', roles: ['member'], sources: ['request'], entity: 'item',
      input: [{ id: 'qty', type: 'integer', required: true }], where: ['eq', ['row', 'qty'], ['input', 'qty']], fields: ['_id', 'qty'] },
  );
  const labels = { inputs: { 'byQuantity.qty': '数量', 'criteria.item': '关联记录', 'criteria.at': '时间',
    'criteria.active': '启用', 'criteria.state': '状态', 'criteria.limit': '上限', 'restricted.secret': '受限条件',
    'optional.active': '可选状态', 'concealed.key': '隐藏条件', 'byCopy.qty': '数量副本' } };
  const presentation = { version: 'aisep-p/1', views: [{ id: 'home', title: '记录', root: { id: 'root', type: 'stack', children: [
    { id: 'ownCard', type: 'card', title: '个人记录', children: [{ id: 'ownTable', type: 'table', query: 'own', columns: [{ field: 'qty', label: '数量' }] }] },
    { id: 'quantityCard', type: 'card', title: '按数量查询', children: [{ id: 'quantityTable', type: 'table', query: 'byQuantity', columns: [{ field: 'qty', label: '数量' }] }] },
    { id: 'copyCard', type: 'card', title: '副本查询', children: [{ id: 'copyTable', type: 'table', query: 'byCopy', columns: [{ field: 'qty', label: '数量' }] }] },
    { id: 'criteriaCard', type: 'card', title: '按条件查询', children: [{ id: 'criteriaTable', type: 'table', query: 'criteria', columns: [{ field: 'qty', label: '数量' }] }] },
    { id: 'restrictedCard', type: 'card', title: '受限查询', children: [{ id: 'restrictedTable', type: 'table', query: 'restricted', columns: [{ field: 'qty', label: '数量' }] }] },
    { id: 'optionalCard', type: 'card', title: '可选条件', children: [{ id: 'optionalTable', type: 'table', query: 'optional', columns: [{ field: 'qty', label: '数量' }] }] },
    { id: 'hiddenCard', type: 'card', title: '隐藏查询', visibleTo: ['viewer'], children: [{ id: 'hiddenTable', type: 'table', query: 'concealed', columns: [{ field: 'qty', label: '数量' }] }] },
  ] } }] };
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('create', alice, { qty: 3 }).status, 'ok');
  assert.equal(kernel.command('create', bob, { qty: 5 }).status, 'ok');
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, labels }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { alice, bob, viewer: { id: 'v', roles: ['viewer'] } } });
  await app.listen();
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const context = await browser.newContext({ timezoneId: 'Asia/Shanghai', viewport: { width: 900, height: 900 } });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(alice).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  await frame.locator('[data-dsl-target="ownTable"]').waitFor();
  return { app, context, page, frame, contract, presentation, labels };
}

test('authorized parameterized queries accept, rerun and clear input while unparameterized queries stay automatic', async t => {
  const { page, frame } = await setup(t);
  const requests = [];
  page.on('request', request => { if (request.url().includes('/api/q/byQuantity')) requests.push(request.url()); });
  const form = frame.locator('form[data-aisep-query="byQuantity"]');
  await form.waitFor();
  assert.equal(await frame.locator('form[data-aisep-query="restricted"]').count(), 0);
  assert.equal(await frame.locator('form[data-aisep-query="concealed"]').count(), 0);
  assert.equal(await frame.locator('form[data-aisep-query="own"]').count(), 0);
  assert.equal(await frame.locator('[data-dsl-target="ownTable"] [data-aisep-id="1"]').count(), 1);
  await frame.locator('[data-dsl-target="ownTable"] .dsl-table-search').fill('keep');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  assert.equal(await frame.locator('[data-dsl-target="ownTable"] .dsl-table-search').inputValue(), 'keep');
  assert.equal(requests.length, 0, 'a required value is checked before issuing a query');
  await form.getByLabel('数量').fill('3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  const table = frame.locator('[data-dsl-target="quantityTable"]');
  await table.locator('[data-aisep-id="1"]').waitFor();
  assert.equal(await table.locator('[data-aisep-id="2"]').count(), 0);
  await form.getByLabel('数量').fill('5');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await table.locator('[data-aisep-id="2"]').waitFor();
  assert.equal(await table.locator('[data-aisep-id="1"]').count(), 0);
  await form.getByRole('button', { name: '清空', exact: true }).click();
  assert.equal(await form.getByLabel('数量').inputValue(), '');
  assert.equal(await table.locator('[data-aisep-id]').count(), 0);
});

test('optional boolean query preserves an unfiltered initial read and lets the user distinguish false from no filter', async t => {
  const { page, frame } = await setup(t);
  const form = frame.locator('form[data-aisep-query="optional"]');
  const table = frame.locator('[data-dsl-target="optionalTable"]');
  await table.locator('[data-aisep-id="1"]').waitFor();
  assert.equal(await form.getByLabel('可选状态').inputValue(), '');
  await form.getByLabel('可选状态').selectOption('false');
  const response = page.waitForResponse(resp => resp.url().includes('/api/q/optional?active=false'));
  await form.getByRole('button', { name: '查询', exact: true }).click();
  assert.equal((await response).status(), 200);
  await form.getByRole('button', { name: '清空', exact: true }).click();
  assert.equal(await form.getByLabel('可选状态').inputValue(), '');
  assert.equal(await table.locator('[data-aisep-id]').count(), 0);
});

test('a failed query retains its input and can be retried', async t => {
  const { context, frame } = await setup(t);
  let first = true;
  await context.route('**/api/q/byQuantity?*', async route => {
    if (first) { first = false; await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"TEMP"}}' }); }
    else await route.continue();
  });
  const form = frame.locator('form[data-aisep-query="byQuantity"]');
  await form.getByLabel('数量').fill('3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await frame.getByText('无法读取记录，请重试。').waitFor();
  assert.equal(await form.getByLabel('数量').inputValue(), '3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await frame.locator('[data-dsl-target="quantityTable"] [data-aisep-id="1"]').waitFor();
});

test('clear invalidates a request still in flight', async t => {
  const { context, frame } = await setup(t);
  let release, observed;
  const firstSeen = new Promise(resolve => { observed = resolve; });
  await context.route('**/api/q/byQuantity?*', async route => {
    observed();
    await new Promise(resolve => { release = resolve; });
    await route.continue();
  });
  const form = frame.locator('form[data-aisep-query="byQuantity"]');
  await form.getByLabel('数量').fill('3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await firstSeen;
  await form.getByRole('button', { name: '清空', exact: true }).click();
  release();
  await frame.locator('body').evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
  assert.equal(await form.getByLabel('数量').inputValue(), '');
  assert.equal(await frame.locator('[data-dsl-target="quantityTable"] [data-aisep-id]').count(), 0);
});

test('clearing one query does not cancel an unrelated query in flight', async t => {
  const { context, frame } = await setup(t);
  let release, observed;
  const firstSeen = new Promise(resolve => { observed = resolve; });
  await context.route('**/api/q/byCopy?*', async route => {
    observed();
    await new Promise(resolve => { release = resolve; });
    await route.continue();
  });
  const copy = frame.locator('form[data-aisep-query="byCopy"]');
  await copy.getByLabel('数量副本').fill('5');
  await copy.getByRole('button', { name: '查询', exact: true }).click();
  await firstSeen;
  await frame.locator('form[data-aisep-query="byQuantity"]').getByRole('button', { name: '清空', exact: true }).click();
  release();
  await frame.locator('[data-dsl-target="copyTable"] [data-aisep-id="2"]').waitFor();
});

test('a focus refresh cannot replace a newer submitted query', async t => {
  const { context, page, frame } = await setup(t);
  const form = frame.locator('form[data-aisep-query="byQuantity"]');
  const table = frame.locator('[data-dsl-target="quantityTable"]');
  await form.getByLabel('数量').fill('3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await table.locator('[data-aisep-id="1"]').waitFor();
  let release, observed;
  const oldRead = new Promise(resolve => { observed = resolve; });
  await context.route('**/api/q/byQuantity?*', async route => {
    if (new URL(route.request().url()).searchParams.get('qty') === '3') {
      observed();
      await new Promise(resolve => { release = resolve; });
    }
    await route.continue();
  });
  const runtime = page.frames().find(item => item !== page.mainFrame());
  await runtime.evaluate(() => window.dispatchEvent(new Event('focus')));
  await oldRead;
  await form.getByLabel('数量').fill('5');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await table.locator('[data-aisep-id="2"]').waitFor();
  release();
  await runtime.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
  assert.equal(await table.locator('[data-aisep-id="1"]').count(), 0);
  assert.equal(await table.locator('[data-aisep-id="2"]').count(), 1);
});

test('a new identity session starts without the preceding identity query draft or results', async t => {
  const { app, context, page, frame } = await setup(t);
  const form = frame.locator('form[data-aisep-query="byQuantity"]');
  await form.getByLabel('数量').fill('3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await frame.locator('[data-dsl-target="quantityTable"] [data-aisep-id="1"]').waitFor();
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(bob).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  await page.reload();
  await frame.locator('[data-dsl-target="ownTable"] [data-aisep-id="2"]').waitFor();
  assert.equal(await form.getByLabel('数量').inputValue(), '');
  assert.equal(await frame.locator('[data-dsl-target="quantityTable"] [data-aisep-id]').count(), 0);
});

test('a newly exported native application can query with parameters', { timeout: 45000 }, async t => {
  const { contract, presentation, labels } = await setup(t);
  const dir = mkdtempSync(join(tmpdir(), 'aisep-query-export-'));
  const bundle = join(dir, 'app');
  exportApplication({ number: 1, contract, presentation, html: renderPresentationHtml({ contract, presentation, labels }), extern: {} }, bundle);
  const load = name => import(pathToFileURL(join(bundle, 'app', `${name}.mjs`)));
  const { initialize, filename } = await load('local');
  const { addAccount } = await load('accounts');
  initialize(filename);
  const password = 'synthetic-only-test-password';
  await addAccount(filename, 'member', password, alice);
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('create', alice, { qty: 3 }).status, 'ok');
  kernel.close();
  const { start } = await load('server');
  const app = await start({ port: 0 });
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const page = await browser.newPage();
  assert.equal((await page.request.post(`${app.url}/api/login`, { data: { login: 'member', password } })).status(), 200);
  await page.goto(app.url);
  const form = page.locator('form[data-aisep-query="byQuantity"]');
  await form.getByLabel('数量').fill('3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await page.locator('[data-dsl-target="quantityTable"] [data-aisep-id="1"]').waitFor();
  assert.match(readFileSync(join(bundle, 'ui', 'index.html'), 'utf8'), /data-aisep-query/u);
});

test('query controls reuse reference, enum, boolean, range and local time conversion', async t => {
  const { page, frame } = await setup(t);
  const form = frame.locator('form[data-aisep-query="criteria"]');
  await form.waitFor();
  const ref = form.getByLabel('关联记录');
  assert.equal(await ref.evaluate(el => el.tagName), 'SELECT');
  await ref.selectOption('1');
  await form.getByLabel('时间').fill('2026-12-31T09:30');
  await form.getByLabel('启用').check();
  await form.getByLabel('状态').selectOption('closed');
  await form.getByLabel('上限').fill('11');
  const requests = [];
  page.on('request', request => { if (request.url().includes('/api/q/criteria')) requests.push(request.url()); });
  await form.getByRole('button', { name: '查询', exact: true }).click();
  assert.equal(requests.length, 0, 'out of range is rejected before the request');
  await form.getByLabel('上限').fill('4');
  const response = page.waitForResponse(resp => resp.url().includes('/api/q/criteria'));
  await form.getByRole('button', { name: '查询', exact: true }).click();
  const url = new URL((await response).url());
  assert.equal(url.searchParams.get('item'), '1');
  assert.equal(url.searchParams.get('at'), '2026-12-31T01:30:00.000Z');
  assert.equal(url.searchParams.get('active'), 'true');
  assert.equal(url.searchParams.get('state'), 'closed');
  assert.equal(url.searchParams.get('limit'), '4');
  await frame.locator('[data-dsl-target="criteriaTable"] [data-aisep-id="1"]').waitFor();
});

test('older query responses cannot replace a newer query or restore results after clear', async t => {
  const { context, frame } = await setup(t);
  let release, observed;
  const firstSeen = new Promise(resolve => { observed = resolve; });
  await context.route('**/api/q/byQuantity?*', async route => {
    if (new URL(route.request().url()).searchParams.get('qty') === '3') {
      observed();
      await new Promise(resolve => { release = resolve; });
    }
    await route.continue();
  });
  const form = frame.locator('form[data-aisep-query="byQuantity"]');
  await form.getByLabel('数量').fill('3');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  await firstSeen;
  await form.getByLabel('数量').fill('5');
  await form.getByRole('button', { name: '查询', exact: true }).click();
  const table = frame.locator('[data-dsl-target="quantityTable"]');
  await table.locator('[data-aisep-id="2"]').waitFor();
  release();
  await frame.locator('body').evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
  assert.equal(await table.locator('[data-aisep-id="1"]').count(), 0);
  assert.equal(await table.locator('[data-aisep-id="2"]').count(), 1);
  await form.getByRole('button', { name: '清空', exact: true }).click();
  assert.equal(await table.locator('[data-aisep-id]').count(), 0);
});
