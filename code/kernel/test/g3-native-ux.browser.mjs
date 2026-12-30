import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { renderPresentationHtml } from '../render/index.mjs';
import { deriveFallbackPresentation, validatePresentation } from '../dsl/presentation.mjs';
import { createKernelHttp } from '../http.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice } from './example.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const viewer = { id: 'viewer-1', roles: ['viewer'] };
const frame = page => page.frameLocator('iframe');

function fixture() {
  const contract = example();
  contract.queries.push({ ...structuredClone(contract.queries[0]), id: 'shared', roles: ['member', 'viewer'], where: true });
  const presentation = {
    version: 'aisep-p/1', navigation: 'single', theme: { accent: 'emerald' },
    overrides: [{ target: 'sharedTable::col.qty', style: { color: '#123456' } }],
    views: [{ id: 'work', title: 'Work', roles: ['member', 'viewer'], root: {
      id: 'root', type: 'stack', children: [
        { id: 'privateCard', type: 'card', title: 'Private', children: [{ id: 'privateTable', type: 'table', query: 'own', columns: [{ field: 'qty', label: 'Quantity' }] }] },
        { id: 'sharedCard', type: 'card', title: 'Shared', children: [
          { id: 'sharedTable', type: 'table', query: 'shared', columns: [{ field: '_id', label: '#' }, { field: 'qty', label: 'Quantity', kind: 'number' }, { field: 'active', label: 'Active' }],
            rowActions: [{ id: 'changeButton', type: 'button', command: 'change', label: 'Change' }] },
        ] },
        { id: 'createCard', type: 'card', title: 'Create', children: [{ id: 'createForm', type: 'form', command: 'create', submitLabel: 'Create', fields: [{ name: 'qty', label: 'Quantity to add', widget: 'number', required: true }] }] },
        { id: 'count', type: 'metric', label: 'Count', query: 'shared', aggregate: 'count' },
      ],
    } }],
  };
  return { contract, presentation };
}

async function setup(t, { seed = true, adapt = () => {}, afterSeed = () => {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-g3-ux-'));
  const filename = join(dir, 'data.sqlite');
  const uiFile = join(dir, 'index.html');
  const { contract, presentation } = fixture();
  adapt(contract, presentation);
  const kernel = openKernel(contract, { filename });
  if (seed) assert.equal(kernel.command('create', alice, { qty: 3 }).status, 'ok');
  afterSeed(kernel);
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { alice, viewer } });
  await app.listen();
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function open(actor, viewport = { width: 700, height: 800 }, failQuery = false) {
    const context = await browser.newContext({ viewport });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    if (failQuery) await context.route('**/api/q/shared?*', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"ERROR"}' }));
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(app.url());
    await frame(page).getByRole('heading', { name: 'Work' }).waitFor();
    return page;
  }
  return { open };
}

test('inaccessible content leaves no empty card, while authorized empty and create paths remain', async t => {
  const { open } = await setup(t, { seed: false });
  const page = await open(viewer);
  await frame(page).getByText('No records yet', { exact: true }).waitFor();
  assert.equal(await frame(page).getByRole('heading', { name: 'Private', exact: true }).count(), 0);
  assert.equal(await frame(page).getByRole('heading', { name: 'Create', exact: true }).count(), 0);
  assert.equal(await frame(page).getByRole('heading', { name: 'Shared', exact: true }).count(), 1);
  const member = await open(alice);
  assert.equal(await frame(member).getByRole('button', { name: 'Create', exact: true }).count(), 1);
});

test('query failure is distinguishable from an empty result and does not display a fabricated zero', async t => {
  const { open } = await setup(t);
  const page = await open(viewer, undefined, true);
  await frame(page).getByText(/Could not load records/).waitFor();
  const metric = frame(page).locator('[data-dsl-target="count"]');
  assert.match(await metric.innerText(), /—/u);
  assert.doesNotMatch(await metric.innerText(), /\b0\b/u);
});

test('record details are keyboard accessible, preserve bindings and keep rejected input', async t => {
  const { open } = await setup(t);
  const page = await open(alice);
  const f = frame(page);
  const row = f.locator('[data-aisep-entity="item"][data-aisep-id="1"]').last();
  await row.waitFor();
  const qty = row.locator('[data-aisep-field="qty"]');
  assert.equal(await qty.innerText(), '3');
  assert.equal(await qty.evaluate(el => getComputedStyle(el).color), 'rgb(18, 52, 86)');
  await row.getByRole('button', { name: 'Details' }).press('Enter');
  assert.match(await f.locator('.dsl-detail-list').innerText(), /Quantity/u);
  const detail = f.locator('.dsl-detail-body[data-aisep-entity="item"][data-aisep-id="1"] [data-aisep-field="qty"]');
  assert.equal(await detail.getAttribute('data-dsl-target'), 'sharedTable::col.qty');
  assert.equal(await detail.evaluate(el => getComputedStyle(el).color), 'rgb(18, 52, 86)');
  await f.getByRole('button', { name: 'Close details' }).click();
  await row.getByRole('button', { name: 'Change' }).click();
  const input = f.locator('[data-aisep-input="delta"]');
  await input.fill('6');
  const rejected = page.waitForResponse(response => response.url().includes('/api/cmd/change'));
  await f.locator('form[data-aisep-command="change"] button[type="submit"]').click();
  assert.equal((await rejected).status(), 403);
  await f.getByRole('status').filter({ hasText: /blocked/i }).waitFor();
  assert.equal(await input.inputValue(), '6');
  assert.equal(await qty.innerText(), '3');
});

test('a stale rejected action keeps its draft even when the refreshed capability becomes unavailable', async t => {
  const { open } = await setup(t, { adapt(contract) {
    const change = contract.commands.find(c => c.id === 'change');
    change.guard = ['and', change.guard, ['eq', ['row', 'qty'], 3]];
  } });
  const first = await open(alice), second = await open(alice);
  const begin = async page => {
    const f = frame(page);
    const row = f.locator('[data-aisep-entity="item"][data-aisep-id="1"]').last();
    await row.getByRole('button', { name: 'Change' }).click();
    await f.locator('[data-aisep-input="delta"]').fill('1');
  };
  await begin(first);
  await begin(second);
  const committed = second.waitForResponse(r => r.url().includes('/api/cmd/change'));
  await frame(second).locator('form[data-aisep-command="change"] button[type="submit"]').click();
  assert.equal((await committed).status(), 200);
  await frame(second).getByRole('status').getByText(/submitted/i).waitFor();
  const rejected = first.waitForResponse(r => r.url().includes('/api/cmd/change'));
  await frame(first).locator('form[data-aisep-command="change"] button[type="submit"]').click();
  assert.equal((await rejected).status(), 403);
  await frame(first).getByText(/action is no longer available/i).waitFor();
  assert.equal(await frame(first).locator('[data-aisep-input="delta"]').inputValue(), '1');
  assert.equal(await frame(first).locator('form[data-aisep-command="change"] button[type="submit"]').isDisabled(), true);
  await frame(first).getByRole('button', { name: 'Dismiss' }).click();
  assert.equal(await frame(first).locator('[data-aisep-input="delta"]').inputValue(), '1');
  assert.equal(await frame(first).locator('form[data-aisep-command="change"] button[type="submit"]').isDisabled(), true);
});

test('fixed button arguments survive the additional form and reach the command once', async t => {
  const { open } = await setup(t, { adapt(contract, presentation) {
    const command = structuredClone(contract.commands.find(c => c.id === 'change'));
    command.id = 'adjust';
    command.input.push({ id: 'note', type: 'text', required: true });
    command.guard = ['and', command.guard, ['gt', ['len', ['input', 'note']], 0]];
    contract.commands.push(command);
    const table = presentation.views[0].root.children.find(c => c.id === 'sharedCard').children[0];
    table.rowActions.push({ id: 'adjustButton', type: 'button', command: 'adjust', label: 'Adjust', args: { delta: 2 } });
  } });
  const page = await open(alice);
  const f = frame(page);
  const row = f.locator('[data-aisep-entity="item"][data-aisep-id="1"]').last();
  await row.getByRole('button', { name: 'Adjust' }).click();
  assert.equal(await f.locator('[data-aisep-input="delta"]').count(), 0);
  await f.locator('[data-aisep-input="note"]').fill('checked');
  const sent = page.waitForResponse(r => r.url().includes('/api/cmd/adjust'));
  await f.locator('form[data-aisep-command="adjust"] button[type="submit"]').click();
  const response = await sent;
  assert.equal(response.status(), 200);
  assert.deepEqual(response.request().postDataJSON(), { id: 1, delta: 2, note: 'checked' });
  await row.locator('[data-aisep-field="qty"]').getByText('5', { exact: true }).waitFor();
});

test('a parameterized query is not presented as an empty list or zero', async t => {
  const { open } = await setup(t, { adapt(contract, presentation) {
    contract.queries.find(q => q.id === 'shared').input = [{ id: 'minimum', type: 'integer', required: true }];
    presentation.views[0].root.children = presentation.views[0].root.children.filter(c => ['sharedCard', 'count'].includes(c.id));
  } });
  const page = await open(viewer);
  await frame(page).getByText(/needs query input/i).waitFor();
  assert.match(await frame(page).locator('[data-dsl-target="count"]').innerText(), /—/u);
  assert.equal(await frame(page).getByText('No records yet').count(), 0);
});

test('empty numerical values are not invented as sums, averages or progress', async t => {
  const { open } = await setup(t, { seed: false, adapt(contract, presentation) {
    presentation.views[0].root.children = [
      { id: 'sum', type: 'metric', query: 'shared', aggregate: 'sum', field: 'qty', label: 'Sum' },
      { id: 'average', type: 'metric', query: 'shared', aggregate: 'avg', field: 'qty', label: 'Average' },
      { id: 'progress', type: 'progress', query: 'shared', field: 'qty', label: 'Progress' },
    ];
  } });
  const page = await open(viewer);
  for (const id of ['sum', 'average', 'progress']) assert.match(await frame(page).locator(`[data-dsl-target="${id}"]`).innerText(), /—/u);
});

test('a failed query with its own create action keeps that action reachable', async t => {
  const { open } = await setup(t, { adapt(contract, presentation) {
    presentation.views[0].root.children = [{ id: 'sharedCard', type: 'card', title: 'Shared', headerActions: [{
      id: 'createModal', type: 'modal', title: 'Add', triggerLabel: 'Add',
      content: { id: 'createForm', type: 'form', command: 'create' },
    }], children: [{ id: 'sharedTable', type: 'table', query: 'shared', columns: [{ field: 'qty', label: 'Quantity' }] }] }];
  } });
  const page = await open(alice, undefined, true);
  await frame(page).getByText(/Could not load records/).waitFor();
  await frame(page).getByRole('button', { name: 'Add' }).click();
  assert.equal(await frame(page).locator('form[data-aisep-command="create"]').count(), 1);
});

test('equivalent adjacent counts stay expandable without losing independently chosen presentation', async t => {
  const workflow = { id: 'flow', type: 'workflow', query: 'shared', entity: 'item', field: 'active', states: [{ id: true, label: 'Active' }, { id: false, label: 'Inactive' }] };
  const { open } = await setup(t, { adapt(contract, presentation) {
    presentation.views[0].root.children = [{ id: 'metrics', type: 'grid', children: [
      { id: 'm1', type: 'metric', query: 'shared', aggregate: 'count', filter: { field: 'active', value: true }, label: 'Active' },
      { id: 'm2', type: 'metric', query: 'shared', aggregate: 'count', filter: { field: 'active', value: false }, label: 'Inactive' },
    ] }, workflow];
  } });
  const page = await open(viewer);
  const details = frame(page).locator('.dsl-summary-disclosure');
  assert.equal(await details.count(), 1);
  assert.equal(await details.evaluate(el => el.open), false);
  await details.locator('summary').press('Enter');
  assert.equal(await details.evaluate(el => el.open), true);
  assert.equal(await details.locator('.dsl-metric').count(), 2);
  assert.equal(await frame(page).locator('[data-dsl-target="flow"]').count(), 1);
});

test('different metric and workflow bindings remain separately visible', async t => {
  const { open } = await setup(t, { adapt(contract, presentation) {
    presentation.views[0].root.children = [{ id: 'metrics', type: 'grid', children: [
      { id: 'm1', type: 'metric', query: 'shared', aggregate: 'count', label: 'Total' },
      { id: 'm2', type: 'metric', query: 'shared', aggregate: 'sum', field: 'qty', label: 'Quantity sum' },
    ] }, { id: 'flow', type: 'workflow', query: 'shared', entity: 'item', field: 'active', states: [{ id: true, label: 'Active' }, { id: false, label: 'Inactive' }] }];
  } });
  const page = await open(viewer);
  await frame(page).getByText('Quantity sum').waitFor();
  assert.equal(await frame(page).locator('.dsl-summary-disclosure').count(), 0);
  assert.equal(await frame(page).locator('[data-dsl-target="flow"]').count(), 1);
});

test('a parked form remains reachable when the only same-entity table is not authorized', async t => {
  const { open } = await setup(t, { adapt(contract, presentation) {
    contract.queries.find(q => q.id === 'shared').roles = ['viewer'];
    presentation.views[0].root.children = [
      { id: 'parked', type: 'form', command: 'change', submitLabel: 'Change', fields: [{ name: 'id', label: 'Record', widget: 'number', required: true }, { name: 'delta', label: 'Delta', widget: 'number', required: true }] },
      { id: 'unavailableTable', type: 'table', query: 'shared', columns: [{ field: '_id' }, { field: 'qty' }] },
    ];
  } });
  const page = await open(alice);
  const f = frame(page);
  await f.getByLabel('Record').fill('1');
  await f.getByLabel('Delta').fill('2');
  const sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/change'));
  await f.getByRole('button', { name: 'Change' }).click();
  assert.equal((await sent).status(), 200);
});

test('fallback exposes permitted row actions in a non-primary query for another role', async t => {
  const { open } = await setup(t, { adapt(contract, presentation) {
    contract.commands.find(c => c.id === 'change').roles = ['viewer'];
    const derived = deriveFallbackPresentation(contract, { commands: { change: 'Change' } });
    derived.views[0].title = 'Work';
    for (const key of Object.keys(presentation)) delete presentation[key];
    Object.assign(presentation, derived);
  } });
  const page = await open(viewer);
  const f = frame(page);
  const row = f.locator('[data-dsl-target="tbl_shared"] [data-aisep-id="1"]');
  await row.getByRole('button', { name: 'Change' }).click();
  await f.locator('[data-aisep-input="delta"]').fill('2');
  const sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/change'));
  await f.locator('form[data-aisep-command="change"] button[type="submit"]').click();
  assert.equal((await sent).status(), 200);
  await row.locator('[data-aisep-field="qty"]').getByText('5', { exact: true }).waitFor();
});

test('fallback simple text feed preserves selectable record identity and posting', async t => {
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url), 'utf8'));
  const labels = { entities: { message: 'Board' }, commands: { post: 'Post' }, queries: { feed: 'Messages' }, fields: { 'message.body': 'Message' } };
  const presentation = deriveFallbackPresentation(contract, labels);
  assert.equal(validatePresentation(contract, presentation).ok, true);
  const root = presentation.views[0].root;
  assert.equal(root.children.filter(node => node.type === 'grid').length, 0);
  const dir = mkdtempSync(join(tmpdir(), 'aisep-g3-board-test-'));
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const one = { id: 'guest-1', roles: ['guest'] }, two = { id: 'guest-2', roles: ['guest'] };
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('post', one, { body: 'Original message' }).status, 'ok');
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, labels, lang: 'en' }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { one, two } });
  await app.listen();
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const page = await browser.newPage({ viewport: { width: 700, height: 800 } });
  await page.context().addCookies([{ name: 'aisep_session', value: app.sessionCookie(two).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  await page.goto(app.url());
  const f = frame(page);
  const record = f.locator('[data-aisep-entity="message"][data-aisep-id="1"]');
  await record.getByText('Original message').waitFor();
  await f.getByLabel('Message').fill('Another message');
  const result = page.waitForResponse(r => r.url().endsWith('/api/cmd/post'));
  await f.getByRole('button', { name: 'Post' }).click();
  assert.equal((await result).status(), 200);
  await f.getByText('Another message').waitFor();
});

test('a fallback feed does not drop additional projected fields', () => {
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url), 'utf8'));
  contract.queries[0].fields.push('_createdBy', '_createdAt');
  const presentation = deriveFallbackPresentation(contract);
  assert.equal(validatePresentation(contract, presentation).ok, true);
  const card = presentation.views[0].root.children.find(node => node.id === 'card_feed');
  const table = card.children.find(node => node.type === 'table');
  assert.deepEqual(table.columns.map(column => column.field), ['_id', 'body', '_createdBy', '_createdAt']);
});

test('a freely placed text repeat keeps its own bounds and field override', async t => {
  const { open } = await setup(t, { adapt(contract, presentation) {
    presentation.overrides = [{ target: 'standaloneText', style: { color: '#123456' } }];
    presentation.views[0].root.children = [{ id: 'standaloneFeed', type: 'repeat', query: 'shared',
      item: { id: 'standaloneText', type: 'text', field: 'qty' } }];
  } });
  const page = await open(viewer);
  const repeat = frame(page).locator('[data-dsl-target="standaloneFeed"]');
  await repeat.getByText('3', { exact: true }).waitFor();
  const geometry = await repeat.evaluate(node => ({
    marginLeft: getComputedStyle(node).marginLeft,
    left: node.getBoundingClientRect().left,
    right: node.getBoundingClientRect().right,
    width: innerWidth,
  }));
  assert.equal(geometry.marginLeft, '0px');
  assert.ok(geometry.left >= 0 && geometry.right <= geometry.width);
  assert.equal(await repeat.locator('[data-dsl-target="standaloneText"]').evaluate(node => getComputedStyle(node).color), 'rgb(18, 52, 86)');
});
