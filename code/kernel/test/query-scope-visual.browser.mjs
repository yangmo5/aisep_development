import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { renderPresentationHtml } from '../render/index.mjs';
import { createKernelHttp } from '../http.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice, bob } from './example.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const frame = page => page.frameLocator('iframe');

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-scope-visual-'));
  const file = join(dir, 'data.sqlite');
  const uiFile = join(dir, 'index.html');
  const contract = example();
  contract.entities[0].fields.push({ id: 'otherScore', type: 'integer', required: true, default: 0 });
  contract.commands.find(command => command.id === 'create').modifies.push('item.otherScore');
  contract.commands.push({
    id: 'removeOwn', roles: ['member'], sources: ['request'],
    input: [{ id: 'id', type: 'integer', required: true }], target: { entity: 'item', by: 'id' },
    guard: ['eq', ['row', '_createdBy'], ['actor.id']],
    effects: [{ op: 'delete', entity: 'item' }], modifies: ['item.qty', 'item.active', 'item.otherScore'], ensures: [],
  });
  contract.queries.push({ id: 'shared', roles: ['member'], sources: ['request'], entity: 'item', input: [], where: true,
    fields: ['_id', 'qty', 'otherScore', 'active', '_createdBy', '_createdAt'] });
  const presentation = { version: 'aisep-p/1', navigation: 'single', views: [{ id: 'work', title: 'Workspace', roles: ['member'], root: {
    id: 'root', type: 'stack', children: [
      { id: 'count', type: 'metric', query: 'shared', aggregate: 'count', label: 'My matches' },
      { id: 'card', type: 'card', title: 'My matches', children: [{ id: 'table', type: 'table', query: 'shared',
        emptyText: 'No my matches', columns: [
          { field: '_id', label: '#' }, { field: 'qty', label: 'Left', kind: 'number' },
          { field: 'otherScore', label: 'Right', kind: 'number' }, { field: 'active', label: 'Active', kind: 'badge' },
          { field: '_createdBy', label: 'Creator' }, { field: '_createdAt', label: 'Created' },
        ], rowActions: [{ id: 'remove', type: 'button', command: 'removeOwn', label: 'Remove my match' }],
      }] },
    ],
  } }] };
  const kernel = openKernel(contract, { filename: file });
  assert.equal(kernel.command('create', alice, { qty: 3 }).status, 'ok');
  assert.equal(kernel.command('create', bob, { qty: 5 }).status, 'ok');
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  const app = createKernelHttp({ contract, filename: file, uiFile, actors: { alice, bob } });
  await app.listen();
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function open(actor, viewport) {
    const context = await browser.newContext({ viewport });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(app.url());
    await frame(page).locator('[data-aisep-entity="item"][data-aisep-id="2"]').first().waitFor();
    return page;
  }
  return { open };
}

test('a shared result labels its scope and marks only ownership supported by a current capability', async t => {
  const { open } = await setup(t);
  const page = await open(bob, { width: 900, height: 800 });
  const f = frame(page);
  assert.equal(await f.getByRole('heading', { name: 'Visible matches', exact: true }).count(), 1);
  assert.match(await f.locator('[data-dsl-target="count"]').innerText(), /Visible matches/u);
  const first = f.locator('tr[data-aisep-id="1"]');
  const second = f.locator('tr[data-aisep-id="2"]');
  assert.equal(await first.getByText('Yours', { exact: true }).count(), 0);
  assert.equal(await second.getByText('Yours', { exact: true }).count(), 1);
  assert.equal(await first.getByRole('button', { name: 'Remove my match' }).count(), 0);
  assert.equal(await second.getByRole('button', { name: 'Remove my match' }).count(), 1);
});

test('narrow workspace keeps both numeric values visible together and other columns accessible', async t => {
  const { open } = await setup(t);
  const page = await open(bob, { width: 480, height: 800 });
  const f = frame(page);
  const table = f.locator('.dsl-table-wrap');
  const left = f.getByRole('columnheader', { name: 'Left', exact: true });
  const right = f.getByRole('columnheader', { name: 'Right', exact: true });
  assert.equal(await left.isVisible(), true);
  assert.equal(await right.isVisible(), true);
  const box = await table.boundingBox(), leftBox = await left.boundingBox(), rightBox = await right.boundingBox();
  const actionBox = await f.getByRole('columnheader', { name: 'Actions', exact: true }).boundingBox();
  assert.ok(leftBox.x >= box.x && rightBox.x + rightBox.width <= box.x + box.width, 'both values fit in the initial viewport');
  assert.ok(rightBox.x + rightBox.width <= actionBox.x, 'the sticky action column does not cover the paired value');
  assert.equal(await f.getByRole('columnheader', { name: 'Created', exact: true }).isVisible(), true);
});
