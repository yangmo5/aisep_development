import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createKernelHttp } from '../http.mjs';
import { renderPresentationHtml } from '../render/index.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const actor = { id: 'editor-1', roles: ['editor'] };
const contract = {
  version: 'rdl-k/1', roles: ['editor'], sources: [{ id: 'source', text: 'Save and read entries.' }],
  entities: [{ id: 'entry', fields: [{ id: 'text', type: 'text', required: true }] }],
  commands: [{ id: 'save', roles: ['editor'], sources: ['source'], input: [{ id: 'text', type: 'text', required: true }],
    guard: true, effects: [{ op: 'insert', entity: 'entry', set: { text: ['input', 'text'] } }],
    modifies: ['entry.text'], ensures: [] }],
  queries: [{ id: 'list', roles: ['editor'], sources: ['source'], entity: 'entry', input: [], where: true, fields: ['_id', 'text'] }],
  invariants: [], scenarios: [], gaps: [],
};
const presentation = { version: 'aisep-p/1', views: [{ id: 'main', title: 'Entries', root: {
  id: 'root', type: 'stack', children: [
    { id: 'form', type: 'form', command: 'save', submitLabel: 'Save', fields: [{ name: 'text', label: 'Text', required: true }] },
    { id: 'table', type: 'table', query: 'list', columns: [{ field: 'text', label: 'Text' }] },
  ],
} }] };

for (const changed of [false, true]) {
  test(`focus read ${changed ? 'with a new row' : 'without changes'} does not swallow a mouse activation`, { timeout: 30000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'g10-focus-'));
    const html = join(dir, 'index.html');
    writeFileSync(html, renderPresentationHtml({ contract, presentation, lang: 'en' }));
    const app = createKernelHttp({ contract, filename: join(dir, 'trial.sqlite'), uiFile: html, actors: { editor: actor } });
    await app.listen();
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    t.after(async () => { await context.close(); await browser.close(); await app.close(); });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
      url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(app.url());
    const frame = page.frameLocator('iframe');
    const input = frame.getByRole('textbox', { name: 'Text' });
    const button = frame.getByRole('button', { name: 'Save', exact: true });
    await button.waitFor();
    await input.fill('draft');
    await page.waitForTimeout(250);
    if (changed) {
      const result = await context.request.post(new URL('/api/cmd/save', app.url()).href, { data: { text: 'from another page' } });
      assert.equal((await result.json()).status, 'ok');
    }
    const other = await context.newPage();
    await other.goto('about:blank');
    await other.bringToFront();
    let release, started;
    const gate = new Promise(resolve => { release = resolve; });
    const queryStarted = new Promise(resolve => { started = resolve; });
    await page.route('**/api/q/list*', async route => {
      const response = await route.fetch();
      started();
      await gate;
      await route.fulfill({ response });
    }, { times: 1 });
    const queryDone = page.waitForResponse(response => response.url().includes('/api/q/list'));
    await page.bringToFront();
    await queryStarted;
    const child = page.frames().find(frame => frame !== page.mainFrame());
    await child.evaluate(() => {
      window.__g10Events = [];
      window.__g10Button = document.querySelector('button[type="submit"]');
      for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'submit', 'invalid']) {
        document.addEventListener(type, event => window.__g10Events.push({ type, tag: event.target.tagName }), true);
      }
    });
    const rect = await button.boundingBox();
    assert.ok(rect);
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    const commands = [];
    page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/api/cmd/save')) commands.push(request); });
    release();
    await queryDone;
    await page.waitForTimeout(200);
    const beforeUp = await child.evaluate(() => ({ sameButton: window.__g10Button === document.querySelector('button[type="submit"]'),
      value: document.querySelector('[data-aisep-input="text"]')?.value,
      valid: document.querySelector('form')?.checkValidity(), disabled: document.querySelector('button[type="submit"]')?.disabled }));
    await page.mouse.up();
    await page.waitForTimeout(500);
    const trace = await child.evaluate(() => ({ events: window.__g10Events,
      sameButton: window.__g10Button === document.querySelector('button[type="submit"]') }));
    assert.equal(commands.length, 1, `a focus refresh must not replace the pressed button before click: ${JSON.stringify({ beforeUp, ...trace })}`);
    const rows = (await (await context.request.get(new URL('/api/q/list', app.url()).href)).json()).rows;
    assert.equal(rows.filter(row => row.text === 'draft').length, 1);
    if (changed) assert.equal(rows.filter(row => row.text === 'from another page').length, 1);
    await other.close();
  });
}

test('capability removal hides old data during a pressed pointer and preserves the draft for recovery', { timeout: 30000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'g10-focus-permission-'));
  const html = join(dir, 'index.html');
  writeFileSync(html, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  const app = createKernelHttp({ contract, filename: join(dir, 'trial.sqlite'), uiFile: html, actors: { editor: actor } });
  await app.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(async () => { await context.close(); await browser.close(); await app.close(); });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  assert.equal((await (await context.request.post(new URL('/api/cmd/save', app.url()).href, { data: { text: 'private row' } })).json()).status, 'ok');
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  await frame.getByText('private row', { exact: true }).waitFor();
  await frame.getByRole('textbox', { name: 'Text' }).fill('kept draft');
  const other = await context.newPage();
  await other.goto('about:blank');
  await other.bringToFront();
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const capsStarted = new Promise(resolve => { started = resolve; });
  await page.route('**/api/caps', async route => {
    const response = await route.fetch(), body = await response.json();
    body.commands = []; body.queries = [];
    started();
    await gate;
    await route.fulfill({ response, json: body });
  }, { times: 1 });
  const capsDone = page.waitForResponse(response => response.url().endsWith('/api/caps'));
  await page.bringToFront();
  await capsStarted;
  const button = frame.getByRole('button', { name: 'Save', exact: true });
  const rect = await button.boundingBox();
  assert.ok(rect);
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  const commands = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/api/cmd/save')) commands.push(request); });
  release();
  await capsDone;
  await frame.getByText('private row', { exact: true }).waitFor({ state: 'detached' });
  assert.equal(await frame.getByText('private row', { exact: true }).count(), 0);
  await page.mouse.up();
  await page.waitForTimeout(200);
  assert.equal(commands.length, 0);
  await other.bringToFront();
  const restored = page.waitForResponse(response => response.url().endsWith('/api/caps'));
  await page.bringToFront();
  await restored;
  assert.equal(await frame.getByRole('textbox', { name: 'Text' }).inputValue(), 'kept draft');
  await other.close();
});
