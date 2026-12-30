import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { backup, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createKernelHttp } from '../http.mjs';
import { exportApplication } from '../export/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice } from './example.mjs';
import { archiveAvailable, archivedFixture, syntheticClockPatch } from './g7-time-fixture.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const scratch = tmpdir();
const evidence = mkdtempSync(join(tmpdir(), 'aisep-g7-time-evidence-'));
const archivedDb = fileURLToPath(new URL('../../../proposal/evidence/2026-12-30-goal/routing-effort/isolated-data/studio/projects/p_20261229_8509e5/kernel/working.sqlite', import.meta.url));
const livePresentation = fileURLToPath(new URL('../../../proposal/evidence/2026-12-30-goal/time-input/live-local-patch/presentation.json', import.meta.url));
const viewportSizes = [{ width: 1440, height: 900 }, { width: 1280, height: 800 }];

async function setup(t, clock) {
  mkdirSync(scratch, { recursive: true });
  mkdirSync(evidence, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'browser-'));
  const { contract, presentation, labels, actors } = archivedFixture();
  const chosen = clock ? syntheticClockPatch(presentation) : presentation;
  const admin = actors.find(a => a.roles.includes('admin'));
  const user = actors.find(a => a.roles.includes('user'));
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const kernel = openKernel(contract, { filename });
  for (const name of ['设备 A', '设备 B']) assert.equal(kernel.command('cCreateEquipment', admin, { name }).status, 'ok');
  assert.equal(kernel.command('cCreateBooking', user, { equipment: 1, date: '2026-12-31', startMin: 540, endMin: 570 }).status, 'ok');
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation: chosen, labels }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { admin, user } });
  await app.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function open(viewport) {
    const context = await browser.newContext({ viewport, locale: 'zh-CN' });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(user).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(app.url());
    const frame = page.frameLocator('iframe');
    await frame.getByRole('button', { name: '预约', exact: true }).click();
    return { context, page, frame };
  }
  return { open };
}

test('archived page keeps numeric input and shows a rejection within the modal', { skip: !archiveAvailable, timeout: 45000 }, async t => {
  const { open } = await setup(t, false);
  for (const viewport of viewportSizes) {
    const { context, page, frame } = await open(viewport);
    await frame.getByRole('button', { name: '提交预约', exact: true }).click();
    const modal = frame.locator('.dsl-sheet');
    assert.equal(await modal.locator('[data-aisep-input="startMin"]').getAttribute('type'), 'number');
    assert.equal(await modal.locator('[data-aisep-input="date"]').getAttribute('type'), 'text');
    await modal.locator('[data-aisep-input="date"]').fill('2026-12-31');
    await modal.locator('[data-aisep-input="startMin"]').fill('579');
    await modal.locator('[data-aisep-input="endMin"]').fill('600');
    const sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    assert.equal((await (await sent).json()).code, 'GUARD');
    await modal.getByRole('status').filter({ hasText: '拒绝' }).waitFor();
    assert.equal(await modal.locator('[data-aisep-input="startMin"]').inputValue(), '579');
    await page.waitForTimeout(100);
    await page.screenshot({ path: join(evidence, `legacy-${viewport.width}.png`) });
    await context.close();
  }
});

test('archived date text has no calendar validation in the business contract', { skip: !archiveAvailable, timeout: 30000 }, async t => {
  const { open } = await setup(t, false);
  const { context, page, frame } = await open({ width: 1280, height: 800 });
  await frame.getByRole('button', { name: '提交预约', exact: true }).click();
  const modal = frame.locator('.dsl-sheet');
  await modal.locator('[data-aisep-input="date"]').fill('2026-02-30');
  await modal.locator('[data-aisep-input="startMin"]').fill('600');
  await modal.locator('[data-aisep-input="endMin"]').fill('610');
  const sent = page.waitForResponse(response => response.url().endsWith('/api/cmd/cCreateBooking'));
  await modal.locator('button[type="submit"]').click();
  const response = await sent;
  const result = await response.json();
  assert.equal(result.status, 'ok');
  const child = page.frames().find(item => item !== page.mainFrame());
  const rows = (await child.evaluate(() => window.aisep.query('qBookings', {}))).rows;
  assert.ok(rows.some(row => row.date === '2026-02-30'));
  writeFileSync(join(evidence, 'date-counterexample.json'), JSON.stringify({ value: '2026-02-30',
    result: result.status, persistedOnIsolatedCopy: true,
    note: 'Original date field is required text and guard only checks nonempty; no calendar-validity claim.' }, null, 2) + '\n');
  await context.close();
});

test('explicit clock controls keep integer writes and matching list/detail displays', { skip: !archiveAvailable, timeout: 60000 }, async t => {
  for (const viewport of viewportSizes) {
    const { open } = await setup(t, true);
    const { context, page, frame } = await open(viewport);
    const initial = frame.locator('tr[data-aisep-entity="booking"][data-aisep-id="1"]');
    assert.equal(await initial.locator('[data-aisep-field="startMin"]').innerText(), '09:00');
    assert.equal(await initial.locator('[data-aisep-field="endMin"]').innerText(), '09:30');
    await frame.getByRole('button', { name: '提交预约', exact: true }).click();
    const modal = frame.locator('.dsl-sheet');
    const start = modal.locator('[data-aisep-input="startMin"]');
    const end = modal.locator('[data-aisep-input="endMin"]');
    assert.equal(await start.getAttribute('type'), 'time');
    assert.equal(await end.getAttribute('type'), 'time');
    await modal.locator('[data-aisep-input="date"]').fill('2026-12-31');
    await start.fill('09:39');
    await end.fill('10:00');
    const child = page.frames().find(f => f !== page.mainFrame());
    const before = await child.evaluate(() => window.aisep.query('qBookings', {}));
    let sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    let response = await sent;
    assert.equal(response.request().postDataJSON().startMin, 579);
    assert.equal(response.request().postDataJSON().endMin, 600);
    assert.equal((await response.json()).code, 'GUARD');
    await modal.getByRole('status').filter({ hasText: '拒绝' }).waitFor();
    assert.deepEqual((await child.evaluate(() => window.aisep.query('qBookings', {}))).rows, before.rows);
    assert.equal(await start.inputValue(), '09:39');
    assert.equal(await end.inputValue(), '10:00');
    const errorBox = await modal.getByRole('status').filter({ hasText: '拒绝' }).boundingBox();
    const sheetBox = await modal.boundingBox();
    assert.ok(errorBox.y >= sheetBox.y && errorBox.y + errorBox.height <= sheetBox.y + sheetBox.height);
    await page.waitForTimeout(100);
    await page.screenshot({ path: join(evidence, `clock-rejected-${viewport.width}.png`) });
    await start.fill('09:40');
    sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    response = await sent;
    assert.equal(response.request().postDataJSON().startMin, 580);
    assert.equal((await response.json()).status, 'ok');
    const added = frame.locator('tr[data-aisep-entity="booking"]').filter({ has: frame.locator('[data-aisep-field="startMin"]', { hasText: '09:40' }) });
    await added.waitFor();
    await added.getByRole('button', { name: '详情' }).click();
    assert.equal(await frame.locator('.dsl-detail-body [data-aisep-field="startMin"]').innerText(), '09:40');
    assert.equal(await frame.locator('.dsl-detail-body [data-aisep-field="endMin"]').innerText(), '10:00');
    await page.waitForTimeout(100);
    await page.screenshot({ path: join(evidence, `clock-detail-${viewport.width}.png`) });
    await frame.getByRole('button', { name: '关闭详情' }).click();
    await frame.getByRole('button', { name: '提交预约', exact: true }).click();
    await modal.locator('[data-aisep-input="equipment"]').selectOption('2');
    await modal.locator('[data-aisep-input="date"]').fill('2026-12-31');
    await start.fill('09:39');
    await end.fill('10:00');
    sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/cCreateBooking'));
    await modal.locator('button[type="submit"]').click();
    response = await sent;
    assert.equal(response.request().postDataJSON().equipment, 2);
    assert.equal((await response.json()).status, 'ok');
    const after = (await child.evaluate(() => window.aisep.query('qBookings', {}))).rows;
    assert.equal(after.length, 3);
    assert.deepEqual(after.map(row => [row.equipment, row.startMin, row.endMin]), [[1, 540, 570], [1, 580, 600], [2, 579, 600]]);
    await context.close();
  }
});

test('unmarked integers and marked values outside a day remain available as numbers', { timeout: 45000 }, async t => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'numbers-'));
  const contract = example();
  contract.entities[0].fields.find(field => field.id === 'qty').max = 2000;
  contract.invariants = [];
  const presentation = { version: 'aisep-p/1', navigation: 'single', views: [{ id: 'work', title: 'Work', root: {
    id: 'root', type: 'stack', children: [
      { id: 'normal', type: 'form', command: 'create', submitLabel: 'Create', fields: [
        { name: 'qty', label: 'Quantity', widget: 'number', required: true },
      ] },
      { id: 'marked', type: 'form', command: 'create', submitLabel: 'Clock', fields: [
        { name: 'qty', label: 'Moment', widget: 'minute-of-day', required: true },
      ] },
      { id: 'table', type: 'table', query: 'own', columns: [{ field: 'qty', label: 'Quantity', kind: 'minute-of-day' }] },
      { id: 'numericTable', type: 'table', query: 'own', columns: [{ field: 'qty', label: 'Quantity', kind: 'number' }] },
    ],
  } }] };
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const kernel = openKernel(contract, { filename });
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  kernel.close();
  const app = createKernelHttp({ contract, filename, uiFile, actors: { alice } });
  await app.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(alice).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  const normal = frame.locator('[data-dsl-target="normal"]');
  const marked = frame.locator('[data-dsl-target="marked"]');
  await normal.waitFor();
  assert.equal(await normal.locator('input').getAttribute('type'), 'number');
  await normal.locator('input').fill('1500');
  let sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/create'));
  await normal.locator('button[type="submit"]').click();
  assert.equal((await (await sent).json()).status, 'ok');
  await frame.locator('[data-dsl-target="table"] tr[data-aisep-id="1"] [data-aisep-field="qty"]').getByText('1500', { exact: true }).waitFor();
  await marked.getByRole('button', { name: 'Minutes', exact: true }).click();
  await marked.locator('input').fill('1500');
  assert.equal(await marked.getByRole('button', { name: 'Choose time' }).isDisabled(), true);
  await marked.locator('input').fill('1439');
  await marked.getByRole('button', { name: 'Choose time' }).click();
  assert.equal(await marked.locator('input').inputValue(), '23:59');
  await marked.getByRole('button', { name: 'Set Moment to 24:00' }).click();
  sent = page.waitForResponse(r => r.url().endsWith('/api/cmd/create'));
  await marked.locator('button[type="submit"]').click();
  const response = await sent;
  assert.equal(response.request().postDataJSON().qty, 1440);
  assert.equal((await response.json()).status, 'ok');
  await frame.locator('[data-dsl-target="table"] tr[data-aisep-id="2"] [data-aisep-field="qty"]').getByText('24:00', { exact: true }).waitFor();
  assert.equal(await frame.locator('[data-dsl-target="numericTable"] tr[data-aisep-id="2"] [data-aisep-field="qty"]').innerText(), '1440');
});

test('real model P patch on a consistent archived project database copy', {
  skip: !archiveAvailable || !existsSync(archivedDb) || !existsSync(livePresentation), timeout: 60000,
}, async t => {
  const { contract, labels, actors } = archivedFixture();
  const presentation = JSON.parse(readFileSync(livePresentation, 'utf8'));
  const user = actors.find(actor => actor.roles.includes('user'));
  const admin = actors.find(actor => actor.roles.includes('admin'));
  const observations = [];
  for (const viewport of viewportSizes) {
    const dir = mkdtempSync(join(scratch, 'archive-copy-'));
    const filename = join(dir, 'working.sqlite'), uiFile = join(dir, 'index.html');
    const source = new DatabaseSync(archivedDb, { readOnly: true });
    try { await backup(source, filename); } finally { source.close(); }
    const kernel = openKernel(contract, { filename });
    const original = kernel.query('qBookings', user, {}).rows;
    const date = '2027-02-17';
    assert.equal(original.some(row => row.date === date), false);
    const devices = kernel.query('qEquipments', admin, {}).rows;
    assert.ok(devices.length >= 2);
    const first = kernel.command('cCreateBooking', user, { equipment: devices[0]._id, date, startMin: 540, endMin: 570 });
    assert.equal(first.status, 'ok');
    kernel.close();
    writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, labels }));
    const app = createKernelHttp({ contract, filename, uiFile, actors: { user, admin } });
    await app.listen();
    const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
    try {
      const context = await browser.newContext({ viewport, locale: 'zh-CN' });
      await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(user).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      await page.goto(app.url());
      const frame = page.frameLocator('iframe');
      await frame.getByRole('button', { name: '预约', exact: true }).click();
      const child = page.frames().find(f => f !== page.mainFrame());
      const initialRows = (await child.evaluate(() => window.aisep.query('qBookings', {}))).rows;
      assert.deepEqual(initialRows.filter(row => row.date !== date), original);
      const firstRow = frame.locator(`tr[data-aisep-entity="booking"][data-aisep-id="${first.id}"]`);
      assert.equal(await firstRow.locator('[data-aisep-field="startMin"]').innerText(), '09:00');
      await frame.getByRole('button', { name: '提交预约', exact: true }).click();
      const modal = frame.locator('.dsl-sheet');
      await modal.locator('[data-aisep-input="equipment"]').selectOption(String(devices[0]._id));
      await modal.locator('[data-aisep-input="date"]').fill(date);
      await modal.locator('[data-aisep-input="startMin"]').fill('09:39');
      await modal.locator('[data-aisep-input="endMin"]').fill('10:00');
      let sent = page.waitForResponse(response => response.url().endsWith('/api/cmd/cCreateBooking'));
      await modal.locator('button[type="submit"]').click();
      let response = await sent;
      assert.equal(response.request().postDataJSON().startMin, 579);
      assert.equal((await response.json()).code, 'GUARD');
      await modal.getByRole('status').filter({ hasText: '拒绝' }).waitFor();
      assert.deepEqual((await child.evaluate(() => window.aisep.query('qBookings', {}))).rows, initialRows);
      assert.equal(await modal.locator('[data-aisep-input="startMin"]').inputValue(), '09:39');
      await page.waitForTimeout(100);
      await page.screenshot({ path: join(evidence, `live-copy-rejected-${viewport.width}.png`) });
      await modal.locator('[data-aisep-input="startMin"]').fill('09:40');
      sent = page.waitForResponse(item => item.url().endsWith('/api/cmd/cCreateBooking'));
      await modal.locator('button[type="submit"]').click();
      response = await sent;
      const accepted = await response.json();
      assert.equal(accepted.status, 'ok');
      assert.equal(response.request().postDataJSON().startMin, 580);
      const acceptedRow = frame.locator(`tr[data-aisep-entity="booking"][data-aisep-id="${accepted.id}"]`);
      await acceptedRow.getByRole('button', { name: '详情' }).click();
      assert.equal(await frame.locator('.dsl-detail-body [data-aisep-field="startMin"]').innerText(), '09:40');
      await page.waitForTimeout(100);
      await page.screenshot({ path: join(evidence, `live-copy-detail-${viewport.width}.png`) });
      await frame.getByRole('button', { name: '关闭详情' }).click();
      await frame.getByRole('button', { name: '提交预约', exact: true }).click();
      await modal.locator('[data-aisep-input="equipment"]').selectOption(String(devices[1]._id));
      await modal.locator('[data-aisep-input="date"]').fill(date);
      await modal.locator('[data-aisep-input="startMin"]').fill('09:39');
      await modal.locator('[data-aisep-input="endMin"]').fill('10:00');
      sent = page.waitForResponse(item => item.url().endsWith('/api/cmd/cCreateBooking'));
      await modal.locator('button[type="submit"]').click();
      response = await sent;
      assert.equal((await response.json()).status, 'ok');
      const finalRows = (await child.evaluate(() => window.aisep.query('qBookings', {}))).rows;
      assert.equal(finalRows.length, original.length + 3);
      assert.deepEqual(finalRows.filter(row => row.date !== date), original);
      observations.push({ viewport, originalRows: original.length, rejectedNoWrite: true,
        acceptedFirstDevice: 580, acceptedSecondDevice: 579, finalRows: finalRows.length });
      await context.close();
    } finally {
      await browser.close();
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
  writeFileSync(join(evidence, 'live-copy-observations.json'), JSON.stringify(observations, null, 2) + '\n');
});

test('isolated exported application keeps the time binding and rejected draft', {
  skip: !archiveAvailable || !existsSync(livePresentation), timeout: 45000,
}, async t => {
  const dir = mkdtempSync(join(scratch, 'export-')), bundle = join(dir, 'bundle');
  const { contract, labels, actors } = archivedFixture();
  const presentation = JSON.parse(readFileSync(livePresentation, 'utf8'));
  const html = renderPresentationHtml({ contract, presentation, labels });
  exportApplication({ number: 1, contract, html, presentation, extern: {} }, bundle);
  const load = name => import(pathToFileURL(join(bundle, 'app', `${name}.mjs`)));
  const { initialize, filename } = await load('local');
  const { addAccount } = await load('accounts');
  initialize(filename);
  const user = actors.find(actor => actor.roles.includes('user'));
  const admin = actors.find(actor => actor.roles.includes('admin'));
  const password = 'synthetic-only-test-password';
  await addAccount(filename, 'test-user', password, user);
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('cCreateEquipment', admin, { name: 'Synthetic equipment' }).status, 'ok');
  assert.equal(kernel.command('cCreateBooking', user, { equipment: 1, date: '2027-02-17', startMin: 540, endMin: 570 }).status, 'ok');
  kernel.close();
  const { start } = await load('server');
  const app = await start({ port: 0 });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
  const page = await context.newPage();
  assert.equal((await page.request.post(`${app.url}/api/login`, { data: { login: 'test-user', password } })).status(), 200);
  await page.goto(app.url);
  await page.getByRole('button', { name: '预约', exact: true }).click();
  const first = page.locator('tr[data-aisep-entity="booking"][data-aisep-id="1"]');
  assert.equal(await first.locator('[data-aisep-field="startMin"]').innerText(), '09:00');
  await page.getByRole('button', { name: '提交预约', exact: true }).click();
  const modal = page.locator('.dsl-sheet');
  await modal.locator('[data-aisep-input="date"]').fill('2027-02-17');
  await modal.locator('[data-aisep-input="startMin"]').fill('09:39');
  await modal.locator('[data-aisep-input="endMin"]').fill('10:00');
  let sent = page.waitForResponse(response => response.url().endsWith('/api/cmd/cCreateBooking'));
  await modal.locator('button[type="submit"]').click();
  let response = await sent;
  assert.equal(response.request().postDataJSON().startMin, 579);
  assert.equal((await response.json()).code, 'GUARD');
  await modal.getByRole('status').filter({ hasText: '拒绝' }).waitFor();
  assert.equal(await modal.locator('[data-aisep-input="startMin"]').inputValue(), '09:39');
  await modal.locator('[data-aisep-input="startMin"]').fill('09:40');
  sent = page.waitForResponse(item => item.url().endsWith('/api/cmd/cCreateBooking'));
  await modal.locator('button[type="submit"]').click();
  response = await sent;
  assert.equal((await response.json()).status, 'ok');
  await page.reload();
  await page.getByRole('button', { name: '预约', exact: true }).click();
  await page.locator('tr[data-aisep-id="2"] [data-aisep-field="startMin"]').getByText('09:40', { exact: true }).waitFor();
  await context.close();
});
