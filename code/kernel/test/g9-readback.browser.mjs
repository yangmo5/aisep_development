import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createKernelHttp } from '../http.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { exportApplication } from '../export/index.mjs';
import { archivedFixture } from './g7-time-fixture.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const scratch = tmpdir();
const evidence = mkdtempSync(join(tmpdir(), 'aisep-g9-readback-evidence-'));
const editor = { id: 'person-a', roles: ['editor'] };
const viewer = { id: 'person-b', roles: ['viewer'] };
const archivedPresentation = fileURLToPath(new URL('../../../proposal/evidence/2026-12-30-goal/time-input/live-local-patch/presentation.json', import.meta.url));
const contract = {
  version: 'rdl-k/1', roles: ['editor', 'viewer'], sources: [{ id: 'request', text: 'Save and inspect entries.' }],
  entities: [{ id: 'entry', fields: [{ id: 'text', type: 'text', required: true }] }],
  commands: [{ id: 'save', roles: ['editor'], sources: ['request'], input: [{ id: 'text', type: 'text', required: true }],
    guard: ['ne', ['input', 'text'], 'blocked'], effects: [{ op: 'insert', entity: 'entry', set: { text: ['input', 'text'] } }],
    modifies: ['entry.text'], ensures: [] },
  { id: 'edit', roles: ['editor'], sources: ['request'], target: { entity: 'entry', by: 'id' },
    input: [{ id: 'id', type: 'ref(entry)', required: true }, { id: 'text', type: 'text', required: true }], guard: true,
    effects: [{ op: 'update', entity: 'entry', set: { text: ['input', 'text'] } }], modifies: ['entry.text'], ensures: [] }],
  queries: [{ id: 'list', roles: ['editor', 'viewer'], sources: ['request'], entity: 'entry', input: [], where: true, fields: ['_id', 'text'] }],
  invariants: [], scenarios: [], gaps: [],
};
const presentation = { version: 'aisep-p/1', navigation: 'single', views: [{ id: 'view', title: '记录工作区', root: {
  id: 'root', type: 'stack', children: [
    { id: 'form', type: 'form', command: 'save', submitLabel: '保存', fields: [{ name: 'text', label: '内容', widget: 'textarea', required: true }] },
    { id: 'otherForm', type: 'form', command: 'save', submitLabel: '保存另一项', fields: [{ name: 'text', label: '另一份草稿', widget: 'textarea', required: true }] },
    { id: 'quick', type: 'button', command: 'save', label: '快速保存', args: { text: '快捷记录' } },
    { id: 'table', type: 'table', query: 'list', columns: [{ field: 'text', label: '内容' }], rowActions: [{ id: 'editAction', type: 'button', command: 'edit', label: '修改' }] },
  ],
} }] };

async function setup(t, { width = 1440, seed = false, contractSpec = contract, presentationSpec = presentation } = {}) {
  mkdirSync(scratch, { recursive: true });
  mkdirSync(evidence, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'case-'));
  const uiFile = join(dir, 'index.html');
  writeFileSync(uiFile, renderPresentationHtml({ contract: contractSpec, presentation: presentationSpec, lang: 'zh-CN' }));
  const app = createKernelHttp({ contract: contractSpec, filename: join(dir, 'trial.sqlite'), uiFile, actors: { editor, viewer } });
  await app.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const context = await browser.newContext({ viewport: { width, height: width === 1440 ? 900 : 800 } });
  t.after(async () => { await context.close(); await browser.close(); await app.close(); });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(editor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  if (seed) {
    const res = await context.request.post(new URL('/api/cmd/save', app.url()).href, { data: { text: '既有记录' } });
    assert.equal((await res.json()).status, 'ok');
  }
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const writes = [];
  page.on('request', req => { if (req.method() === 'POST' && req.url().includes('/api/cmd/')) writes.push(req); });
  await page.goto(app.url());
  const f = page.frameLocator('iframe');
  await f.getByRole('button', { name: '保存', exact: true }).waitFor();
  const readRows = async () => (await (await context.request.get(new URL('/api/q/list', app.url()).href)).json()).rows;
  return { app, context, page, f, writes, readRows };
}

async function submit(f, page, value) {
  await f.getByRole('textbox', { name: '内容', exact: true }).fill(value);
  const response = page.waitForResponse(r => r.url().includes('/api/cmd/save')).catch(() => null);
  await f.getByRole('button', { name: '保存', exact: true }).click();
  return response;
}

async function notice(f) {
  const status = f.locator('.dsl-toast, .dsl-inline-error').first();
  await status.waitFor();
  return (await status.innerText()).replace(/\s+/gu, ' ');
}

async function failReadAfterWrite(page, pattern) {
  let armed = false, failures = 0;
  await page.route('**/api/cmd/save', async route => {
    const response = await route.fetch();
    armed = true;
    await route.fulfill({ response });
  }, { times: 1 });
  await page.route(pattern, route => {
    if (!armed) return route.continue();
    armed = false;
    failures++;
    return route.fulfill({ status: 503, json: { error: { code: 'INTERNAL_ERROR' } } });
  });
  return () => failures;
}

test('successful write with query failure offers only read recovery, preserving other drafts', { timeout: 30000 }, async t => {
  const { page, f, writes, readRows } = await setup(t);
  await f.getByRole('textbox', { name: '另一份草稿' }).fill('未提交的另一份草稿');
  const failures = await failReadAfterWrite(page, '**/api/q/list*');
  assert.equal((await (await submit(f, page, '已保存一次')).json()).status, 'ok');
  const text = await notice(f);
  if (process.env.G9_EVIDENCE) { await page.waitForTimeout(200); await page.screenshot({ path: join(evidence, `query-failure-${process.env.G9_EVIDENCE}.png`), animations: 'disabled' }); }
  assert.equal(failures(), 1, 'the readback must actually fail after the write');
  assert.match(text, /已提交.*读取.*重复/u);
  assert.equal((await readRows()).filter(row => row.text === '已保存一次').length, 1);
  assert.equal(await f.getByRole('textbox', { name: '内容', exact: true }).inputValue(), '', 'a committed draft must not remain ready to submit again');
  assert.equal(await f.getByRole('textbox', { name: '另一份草稿' }).inputValue(), '未提交的另一份草稿');
  await f.getByRole('button', { name: '关闭提示' }).click();
  await f.getByText('无法读取记录，请重试。').waitFor();
  await f.getByRole('button', { name: '重新读取', exact: true }).click();
  await f.getByText('已保存一次', { exact: true }).waitFor();
  assert.equal(writes.length, 1, 'recovery must not issue another command');
  assert.equal(await f.getByRole('textbox', { name: '另一份草稿' }).inputValue(), '未提交的另一份草稿');
});

test('successful write with caps failure is not reported as a failed command', { timeout: 30000 }, async t => {
  const { page, f, writes, readRows } = await setup(t, { width: 1280 });
  const failures = await failReadAfterWrite(page, '**/api/caps');
  assert.equal((await (await submit(f, page, '权限读取中断')).json()).status, 'ok');
  const text = await notice(f);
  if (process.env.G9_EVIDENCE) { await page.waitForTimeout(200); await page.screenshot({ path: join(evidence, `caps-failure-${process.env.G9_EVIDENCE}.png`), animations: 'disabled' }); }
  assert.equal(failures(), 1, 'the capability read must actually fail after the write');
  assert.match(text, /已提交.*读取.*重复/u);
  assert.equal((await readRows()).filter(row => row.text === '权限读取中断').length, 1);
  await f.getByRole('button', { name: '关闭提示' }).click();
  await f.getByText('无法读取当前权限和数据。').waitFor();
  await f.getByRole('button', { name: '重新读取', exact: true }).click();
  await f.getByText('权限读取中断', { exact: true }).waitFor();
  assert.equal(writes.length, 1);
});

test('actual guard and role denial preserve input and do not write', { timeout: 30000 }, async t => {
  const { page, f, writes, readRows, context, app } = await setup(t);
  const result = await (await submit(f, page, 'blocked')).json();
  assert.equal(result.code, 'GUARD');
  assert.match(await notice(f), /已被拒绝/u);
  assert.equal(await f.getByRole('textbox', { name: '内容', exact: true }).inputValue(), 'blocked');
  assert.equal((await readRows()).length, 0);
  await page.route('**/api/cmd/save', route => route.fulfill({ status: 403, json: { status: 'denied', code: 'ROLE' } }), { times: 1 });
  await f.getByRole('textbox', { name: '内容', exact: true }).fill('角色拒绝保留');
  const response = page.waitForResponse(r => r.url().includes('/api/cmd/save'));
  await f.getByRole('button', { name: '保存', exact: true }).click();
  assert.equal((await (await response).json()).code, 'ROLE');
  await f.getByText('当前身份无权执行此操作。').waitFor();
  assert.equal(await f.getByRole('textbox', { name: '内容', exact: true }).inputValue(), '角色拒绝保留');
  assert.equal((await readRows()).length, 0);
  assert.equal(writes.length, 2);
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(viewer).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const denied = await context.request.post(new URL('/api/cmd/save', app.url()).href, { data: { text: 'viewer' } });
  assert.equal((await denied.json()).code, 'ROLE');
});

test('a later edit survives a successful in-flight submission', { timeout: 30000 }, async t => {
  const { page, f, writes, readRows } = await setup(t);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/cmd/save', async route => { await gate; await route.continue(); }, { times: 1 });
  await f.getByRole('textbox', { name: '内容', exact: true }).fill('最初提交');
  const requested = page.waitForRequest(request => request.url().includes('/api/cmd/save'));
  await f.getByRole('button', { name: '保存', exact: true }).click();
  await requested;
  await f.getByRole('textbox', { name: '内容', exact: true }).fill('提交期间的新草稿');
  release();
  await f.getByText('最初提交', { exact: true }).waitFor();
  assert.equal(await f.getByRole('textbox', { name: '内容', exact: true }).inputValue(), '提交期间的新草稿');
  assert.deepEqual((await readRows()).map(row => row.text), ['最初提交']);
  assert.equal(writes.length, 1);
});

test('a later edit is not blamed for a rejected older submission', { timeout: 30000 }, async t => {
  const contractSpec = structuredClone(contract);
  contractSpec.commands.find(command => command.id === 'save').guard = ['gt', ['len', ['trim', ['input', 'text']]], 0];
  const { page, f } = await setup(t, { contractSpec });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/cmd/save', async route => { await gate; await route.continue(); }, { times: 1 });
  const field = f.getByRole('textbox', { name: '内容', exact: true });
  await field.fill('   ');
  const requested = page.waitForRequest(request => request.url().includes('/api/cmd/save'));
  await f.getByRole('button', { name: '保存', exact: true }).click();
  await requested;
  await field.fill('已经更正');
  release();
  await f.getByText(/操作已被拒绝/u).waitFor();
  assert.equal(await field.inputValue(), '已经更正');
  assert.notEqual(await field.getAttribute('aria-invalid'), 'true');
  assert.equal(await f.getByText(/请填写「内容」/u).count(), 0);
});

test('unknown outcome of a direct action blocks only that action until read and acknowledgement', { timeout: 30000 }, async t => {
  const { page, f, writes, readRows } = await setup(t);
  await page.route('**/api/cmd/save', async route => {
    assert.equal((await (await route.fetch()).json()).status, 'ok');
    await route.abort('failed');
  }, { times: 1 });
  await f.getByRole('button', { name: '快速保存', exact: true }).click();
  await f.getByText(/快速保存.*提交结果未确认/u).waitFor();
  assert.equal(await f.getByRole('button', { name: '快速保存', exact: true }).isDisabled(), true);
  assert.equal(await f.getByRole('button', { name: '保存', exact: true }).isDisabled(), false);
  assert.deepEqual((await readRows()).map(row => row.text), ['快捷记录']);
  await f.getByRole('button', { name: '关闭提示' }).click();
  await f.getByRole('button', { name: '重新读取', exact: true }).click();
  await f.getByText('快捷记录', { exact: true }).waitFor();
  await f.getByRole('button', { name: '我已核对，继续操作', exact: true }).click();
  assert.equal(await f.getByRole('button', { name: '快速保存', exact: true }).isDisabled(), false);
  assert.equal(writes.length, 1);
});

test('isolated exported app also separates committed writes and lost responses from reads', { timeout: 45000 }, async t => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'export-')), bundle = join(dir, 'bundle');
  const html = renderPresentationHtml({ contract, presentation, lang: 'zh-CN' });
  exportApplication({ number: 1, contract, html, presentation, extern: {} }, bundle);
  const load = name => import(pathToFileURL(join(bundle, 'app', `${name}.mjs`)));
  const { initialize, filename } = await load('local');
  const { addAccount } = await load('accounts');
  initialize(filename);
  const password = 'synthetic-only-test-password';
  await addAccount(filename, 'one', password, editor);
  await addAccount(filename, 'two', password, viewer);
  const { start } = await load('server');
  const app = await start({ port: 0 });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
  t.after(async () => { await context.close(); await browser.close(); await app.close(); });
  assert.equal((await context.request.post(`${app.url}/api/login`, { data: { login: 'one', password } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const writes = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/api/cmd/save')) writes.push(request); });
  await page.goto(app.url);
  await page.getByRole('button', { name: '保存', exact: true }).waitFor();
  const failures = await failReadAfterWrite(page, '**/api/q/list*');
  assert.equal((await (await submit(page, page, '导出程序保存')).json()).status, 'ok');
  assert.match(await notice(page), /已提交.*读取.*重复/u);
  assert.equal(failures(), 1);
  await page.getByRole('button', { name: '重新读取', exact: true }).click();
  await page.getByText('导出程序保存', { exact: true }).waitFor();
  await page.route('**/api/cmd/save', async route => { await route.fetch(); await route.abort('failed'); }, { times: 1 });
  await page.getByRole('textbox', { name: '内容', exact: true }).fill('导出程序未知');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText(/提交结果未确认/u).first().waitFor();
  assert.match(await notice(page), /结果.*未确认.*重复/u);
  assert.equal(await page.getByRole('button', { name: '保存', exact: true }).isDisabled(), true);
  assert.deepEqual((await (await context.request.get(`${app.url}/api/q/list`)).json()).rows.map(row => row.text), ['导出程序保存', '导出程序未知']);
  await page.getByRole('button', { name: '重新读取', exact: true }).click();
  await page.getByText('导出程序未知', { exact: true }).waitFor();
  assert.equal(writes.length, 2);
  const viewerContext = await browser.newContext();
  assert.equal((await viewerContext.request.post(`${app.url}/api/login`, { data: { login: 'two', password } })).status(), 200);
  assert.equal((await (await viewerContext.request.post(`${app.url}/api/cmd/save`, { data: { text: 'forbidden' } })).json()).code, 'ROLE');
  await viewerContext.close();
});

for (const when of ['before', 'after']) {
  test(`lost command response ${when} server execution remains unknown and never resends`, { timeout: 30000 }, async t => {
    const { page, f, writes, readRows } = await setup(t, { width: when === 'before' ? 1440 : 1280 });
    await page.route('**/api/cmd/save', async route => {
      if (when === 'after') assert.equal((await (await route.fetch()).json()).status, 'ok');
      await route.abort('failed');
    }, { times: 1 });
    await f.getByRole('textbox', { name: '内容', exact: true }).fill(`结果未知-${when}`);
    await f.getByRole('button', { name: '保存', exact: true }).click();
    const text = await notice(f);
    assert.match(text, /结果.*未确认.*重复/u);
    assert.equal(await f.getByRole('textbox', { name: '内容', exact: true }).inputValue(), `结果未知-${when}`);
    assert.equal(await f.getByRole('button', { name: '保存', exact: true }).isDisabled(), true);
    assert.equal((await readRows()).length, when === 'after' ? 1 : 0);
    await f.getByRole('button', { name: '关闭提示' }).click();
    await f.getByRole('button', { name: '重新读取', exact: true }).click();
    await f.getByText(/请对照记录确认/u).waitFor();
    assert.equal(writes.length, 1, 'checking an unknown result must be read-only');
    assert.equal(await f.getByRole('textbox', { name: '内容', exact: true }).inputValue(), `结果未知-${when}`);
    await f.getByRole('button', { name: '我已核对，继续编辑', exact: true }).click();
    assert.equal(await f.getByRole('button', { name: '保存', exact: true }).isDisabled(), false);
    assert.equal(writes.length, 1, 'acknowledging the check must not write');
  });
}

for (const mode of ['query-denied', 'caps-removed']) {
  test(`previous detail disappears when ${mode} invalidates its query`, { timeout: 30000 }, async t => {
    const { page, f, context } = await setup(t, { seed: true });
    await f.getByText('既有记录', { exact: true }).click();
    await f.locator('.dsl-detail-body').getByText('既有记录', { exact: true }).waitFor();
    if (mode === 'query-denied') {
      await page.route('**/api/q/list*', route => route.fulfill({ status: 403, json: { status: 'denied', code: 'ROLE' } }), { times: 1 });
    } else {
      await page.route('**/api/caps', async route => {
        const response = await route.fetch(), body = await response.json();
        body.queries = body.queries.filter(query => query.id !== 'list');
        await route.fulfill({ response, json: body });
      }, { times: 1 });
    }
    const other = await context.newPage();
    await other.goto('about:blank');
    const refreshed = page.waitForResponse(r => r.url().includes(mode === 'query-denied' ? '/api/q/list' : '/api/caps'));
    await page.bringToFront();
    await refreshed;
    await f.locator('.dsl-detail-body').waitFor({ state: 'detached' });
    assert.equal(await f.getByText('既有记录', { exact: true }).count(), 0);
  });
}

test('a row edit drawer hides stale record data on revoked query and restores its draft when access returns', { timeout: 30000 }, async t => {
  const { page, f, context } = await setup(t, { seed: true });
  await f.getByRole('button', { name: '修改', exact: true }).click();
  const drawer = f.locator('.dsl-sheet');
  const input = drawer.locator('[data-aisep-input="text"]');
  await input.fill('保留的修改草稿');
  await page.route('**/api/caps', async route => {
    const response = await route.fetch(), body = await response.json();
    body.queries = body.queries.filter(query => query.id !== 'list');
    await route.fulfill({ response, json: body });
  }, { times: 1 });
  const other = await context.newPage();
  await other.goto('about:blank');
  let refreshed = page.waitForResponse(item => item.url().includes('/api/caps'));
  await page.bringToFront();
  await refreshed;
  await drawer.waitFor({ state: 'detached' });
  assert.equal(await f.getByText('既有记录', { exact: true }).count(), 0);
  await other.bringToFront();
  refreshed = page.waitForResponse(item => item.url().includes('/api/q/list'));
  await page.bringToFront();
  await refreshed;
  await f.getByRole('button', { name: '修改', exact: true }).click();
  assert.equal(await input.inputValue(), '保留的修改草稿');
});

test('conflict explanations require an authorized visible witness across a different domain', { timeout: 60000 }, async t => {
  for (const mode of ['visible', 'hidden-field', 'no-query-permission', 'or-branch']) {
    const witness = ['not', ['exists', 'allocation', ['and',
      ['eq', ['row', 'category'], ['input', 'category']], ['gt', ['row', 'amount'], ['input', 'amount']]]]];
    const contractSpec = {
      version: 'rdl-k/1', roles: ['editor', 'viewer'], sources: [{ id: 'source', text: 'Manage independent allocations.' }],
      entities: [{ id: 'allocation', fields: [{ id: 'category', type: 'text', required: true }, { id: 'amount', type: 'integer', required: true }] }],
      commands: [{ id: 'save', roles: ['editor'], sources: ['source'], input: [{ id: 'category', type: 'text', required: true }, { id: 'amount', type: 'integer', required: true }],
        guard: mode === 'or-branch' ? ['or', ['eq', ['input', 'category'], 'allowed'], witness] : witness,
        effects: [{ op: 'insert', entity: 'allocation', set: { category: ['input', 'category'], amount: ['input', 'amount'] } }],
        modifies: ['allocation.category', 'allocation.amount'], ensures: [] }],
      queries: [{ id: 'list', roles: mode === 'no-query-permission' ? ['viewer'] : ['editor', 'viewer'], sources: ['source'],
        entity: 'allocation', input: [], where: true, fields: ['_id', 'category', 'amount'] }],
      invariants: [], scenarios: [], gaps: [],
    };
    const columns = [{ field: '_id', label: '#' }, { field: 'category', label: '类别' }];
    if (mode !== 'hidden-field') columns.push({ field: 'amount', label: '数量' });
    const presentationSpec = { version: 'aisep-p/1', views: [{ id: 'main', title: 'Allocation', root: { id: 'root', type: 'stack', children: [
      { id: 'form', type: 'form', command: 'save', submitLabel: '保存', fields: [
        { name: 'category', label: '类别', required: true }, { name: 'amount', label: '数量', widget: 'number', required: true },
      ] },
      { id: 'table', type: 'table', query: 'list', columns },
    ] } }] };
    const { app, context, page, f } = await setup(t, { contractSpec, presentationSpec });
    const seeded = await context.request.post(new URL('/api/cmd/save', app.url()).href, { data: { category: 'paper', amount: 8 } });
    assert.equal((await seeded.json()).status, 'ok');
    await page.reload();
    await f.getByRole('textbox', { name: '类别' }).fill('paper');
    await f.getByRole('spinbutton', { name: '数量' }).fill('7');
    const response = page.waitForResponse(item => item.url().includes('/api/cmd/save'));
    await f.getByRole('button', { name: '保存', exact: true }).click();
    assert.equal((await (await response).json()).code, 'GUARD');
    const message = await notice(f);
    if (mode === 'visible') assert.match(message, /与可见记录 #1 冲突/u);
    else assert.doesNotMatch(message, /与可见记录/u, `${mode} must not reveal or infer a witness`);
    assert.equal(await f.getByRole('textbox', { name: '类别' }).inputValue(), 'paper');
  }
});

test('real archived guard explains only failed visible input comparisons', { timeout: 60000 }, async t => {
  assert.equal(existsSync(archivedPresentation), true, 'the actual G7 model presentation must be present');
  const { contract: archived, labels, actors } = archivedFixture();
  const presentation = JSON.parse(readFileSync(archivedPresentation, 'utf8'));
  const admin = actors.find(actor => actor.roles.includes('admin'));
  const user = actors.find(actor => actor.roles.includes('user'));
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'archived-guard-'));
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const kernel = openKernel(archived, { filename });
  for (const name of ['设备 A', '设备 B']) assert.equal(kernel.command('cCreateEquipment', admin, { name }).status, 'ok');
  assert.equal(kernel.command('cCreateBooking', user, { equipment: 1, date: '2026-12-31', startMin: 540, endMin: 570 }).status, 'ok');
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract: archived, presentation, labels }));
  const app = createKernelHttp({ contract: archived, filename, uiFile, actors: { admin, user } });
  await app.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  t.after(async () => { await browser.close(); await app.close(); });
  for (const width of [1440, 1280]) {
    const date = width === 1440 ? '2026-12-31' : '2027-01-01';
    if (width === 1280) {
      const seedKernel = openKernel(archived, { filename });
      assert.equal(seedKernel.command('cCreateBooking', user, { equipment: 1, date, startMin: 540, endMin: 570 }).status, 'ok');
      seedKernel.close();
    }
    const context = await browser.newContext({ viewport: { width, height: width === 1440 ? 900 : 800 }, locale: 'zh-CN' });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(user).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(app.url());
    const frame = page.frameLocator('iframe');
    const child = page.frames().find(item => item !== page.mainFrame());
    await frame.getByRole('button', { name: '预约', exact: true }).click();
    await frame.getByRole('button', { name: '提交预约', exact: true }).click();
    const modal = frame.locator('.dsl-sheet');
    await modal.locator('[data-aisep-input="equipment"]').selectOption('1');
    await modal.locator('[data-aisep-input="date"]').fill(date);
    await modal.locator('[data-aisep-input="startMin"]').fill('09:39');
    await modal.locator('[data-aisep-input="endMin"]').fill('09:30');
    let response = page.waitForResponse(item => item.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    assert.equal((await (await response).json()).code, 'GUARD');
    await modal.getByText(/结束时间.*09:30.*>.*开始时间.*09:39/u).waitFor();
    await child.waitForFunction(() => document.querySelector('.dsl-sheet button[type="submit"]')?.disabled === false);
    assert.equal(await modal.locator('[data-aisep-input="startMin"]').inputValue(), '09:39');
    if (process.env.G9_EVIDENCE) await page.screenshot({ path: join(evidence, `guard-visible-${width}-${process.env.G9_EVIDENCE}.png`), animations: 'disabled' });
    await modal.locator('[data-aisep-input="startMin"]').fill('09:39');
    await modal.locator('[data-aisep-input="endMin"]').fill('10:00');
    response = page.waitForResponse(item => item.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    assert.equal((await (await response).json()).code, 'GUARD');
    await modal.getByText(/与可见记录 #\d+ 冲突/u).waitFor();
    await child.waitForFunction(() => document.querySelector('.dsl-sheet button[type="submit"]')?.disabled === false);
    const message = await modal.locator('.dsl-inline-error').innerText();
    assert.match(message, /拒绝/u);
    assert.doesNotMatch(message, /可见输入条件/u);
    assert.match(message, /与可见记录 #\d+ 冲突/u, 'the authorized table supplies a concrete positive witness');
    assert.equal(await modal.locator('[data-aisep-input="startMin"]').inputValue(), '09:39');
    if (process.env.G9_EVIDENCE) await page.screenshot({ path: join(evidence, `guard-conflict-${width}-${process.env.G9_EVIDENCE}.png`), animations: 'disabled' });
    await modal.getByRole('button', { name: '取消', exact: true }).click();
    await frame.getByRole('searchbox', { name: '筛选表格' }).fill('不存在的记录');
    await frame.getByRole('button', { name: '提交预约', exact: true }).click();
    assert.equal(await modal.locator('[data-aisep-input="startMin"]').inputValue(), '09:39', 'closing the panel to inspect records keeps the draft');
    await modal.locator('[data-aisep-input="equipment"]').selectOption('1');
    await modal.locator('[data-aisep-input="date"]').fill(date);
    await modal.locator('[data-aisep-input="startMin"]').fill('09:39');
    await modal.locator('[data-aisep-input="endMin"]').fill('10:00');
    response = page.waitForResponse(item => item.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    assert.equal((await (await response).json()).code, 'GUARD');
    await child.waitForFunction(() => document.querySelector('.dsl-sheet button[type="submit"]')?.disabled === false);
    assert.doesNotMatch(await modal.locator('.dsl-inline-error').innerText(), /与可见记录/u, 'a filtered-out row is not described as visible');
    await modal.getByRole('button', { name: '取消', exact: true }).click();
    await frame.getByRole('searchbox', { name: '筛选表格' }).fill('');
    await frame.getByRole('button', { name: '提交预约', exact: true }).click();
    await modal.locator('[data-aisep-input="equipment"]').selectOption('1');
    await modal.locator('[data-aisep-input="date"]').fill(date);
    await modal.locator('[data-aisep-input="startMin"]').fill('09:40');
    await modal.locator('[data-aisep-input="endMin"]').fill('10:00');
    response = page.waitForResponse(item => item.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    assert.equal((await (await response).json()).status, 'ok');
    await context.close();
  }
});
