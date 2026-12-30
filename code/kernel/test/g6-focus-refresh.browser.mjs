import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createKernelHttp } from '../http.mjs';
import { renderPresentationHtml } from '../render/index.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const scratch = tmpdir();
const evidence = mkdtempSync(join(tmpdir(), 'aisep-g6-focus-evidence-'));

test('returning to a same-window tab refreshes only reads while preserving a draft and caret', { timeout: 45000 }, async t => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'focus-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  const actors = { first: { id: 'a', roles: ['editor'] }, second: { id: 'b', roles: ['editor'] } };
  const contract = {
    version: 'rdl-k/1', roles: ['editor'], sources: [{ id: 'source', text: 'Store independent text entries.' }],
    entities: [{ id: 'entry', fields: [{ id: 'text', type: 'text', required: true }] }],
    commands: [{ id: 'add', roles: ['editor'], sources: ['source'], input: [{ id: 'text', type: 'text', required: true }], guard: true,
      effects: [{ op: 'insert', entity: 'entry', set: { text: ['input', 'text'] } }], modifies: ['entry.text'], ensures: [] }],
    queries: [{ id: 'list', roles: ['editor'], sources: ['source'], entity: 'entry', input: [], where: true, fields: ['_id', 'text'] }],
    invariants: [], scenarios: [], gaps: [],
  };
  const presentation = { version: 'aisep-p/1', views: [{ id: 'view', title: 'Workspace', root: { id: 'root', type: 'stack', children: [
    { id: 'form', type: 'form', command: 'add', submitLabel: 'Add', fields: [{ name: 'text', label: 'Text', widget: 'textarea', required: true }] },
    { id: 'table', type: 'table', query: 'list', columns: [{ field: 'text', label: 'Text' }] },
  ] } }] };
  const uiFile = join(dir, 'index.html');
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  app = createKernelHttp({ contract, filename: join(dir, 'data.sqlite'), uiFile, actors });
  await app.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const separate = process.env.G6_SEPARATE_CONTEXTS === '1';
  const context = await browser.newContext();
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actors.first).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const writerContext = separate ? await browser.newContext() : context;
  if (separate) await writerContext.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actors.second).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const reader = await context.newPage(), writer = await writerContext.newPage();
  reader.setDefaultTimeout(7000);
  writer.setDefaultTimeout(7000);
  const requests = [];
  reader.on('request', request => { if (request.url().includes('/api/')) requests.push({ method: request.method(), url: request.url() }); });
  await reader.goto(app.url());
  await writer.goto(app.url());
  const readerFrame = reader.frameLocator('iframe'), writerFrame = writer.frameLocator('iframe');
  const inner = reader.frames().find(frame => frame !== reader.mainFrame());
  await inner.evaluate(() => {
    window.__focusEvents = [];
    for (const event of ['focus', 'blur']) window.addEventListener(event, () => window.__focusEvents.push(event));
    document.addEventListener('visibilitychange', () => window.__focusEvents.push(document.visibilityState));
  });
  await reader.evaluate(() => {
    window.__focusEvents = [];
    for (const event of ['focus', 'blur']) window.addEventListener(event, () => window.__focusEvents.push(event));
    document.addEventListener('visibilitychange', () => window.__focusEvents.push(document.visibilityState));
  });
  const draft = readerFrame.getByRole('textbox', { name: 'Text' });
  await reader.bringToFront();
  await draft.fill('  local draft  ');
  await draft.focus();
  await draft.evaluate(el => el.setSelectionRange(4, 7));
  await writer.bringToFront();
  await writerFrame.getByRole('textbox', { name: 'Text' }).fill('remote value');
  await writerFrame.getByRole('button', { name: 'Add', exact: true }).click();
  await writerFrame.getByText('remote value', { exact: true }).waitFor();
  const before = requests.length;
  await reader.waitForTimeout(300);
  assert.equal(requests.length, before, 'background page must not poll');
  assert.equal(await readerFrame.getByText('remote value', { exact: true }).count(), 0);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await reader.route('**/api/q/list*', async route => { await gate; await route.continue(); }, { times: 1 });
  const requested = reader.waitForRequest(request => request.url().includes('/api/q/list'));
  const readback = reader.waitForResponse(response => response.url().includes('/api/q/list'));
  await reader.bringToFront();
  if (separate) {
    await reader.waitForTimeout(300);
    const path = join(evidence, 'focus-cross-context-events.json');
    const state = () => ({ events: window.__focusEvents, visible: document.visibilityState, focused: document.hasFocus() });
    writeFileSync(path, JSON.stringify({ parent: await reader.evaluate(state), frame: await inner.evaluate(state), requests }, null, 2) + '\n');
  }
  await requested;
  await draft.fill('  latest local draft  ');
  await draft.evaluate(el => el.setSelectionRange(4, 10));
  release();
  await readback;
  await reader.waitForTimeout(200);
  const state = () => ({ events: window.__focusEvents, visible: document.visibilityState, focused: document.hasFocus() });
  writeFileSync(join(evidence, 'focus-events.json'), JSON.stringify({ parent: await reader.evaluate(state), frame: await inner.evaluate(state), requests }, null, 2) + '\n');
  await readerFrame.getByText('remote value', { exact: true }).waitFor();
  assert.equal(await draft.inputValue(), '  latest local draft  ');
  assert.deepEqual(await draft.evaluate(el => [el.selectionStart, el.selectionEnd, el === el.ownerDocument.activeElement]), [4, 10, true]);
  assert.deepEqual(requests.filter(request => request.method !== 'GET'), []);
  // A stale page may lose an action while its role and draft remain the same.
  // The draft stays visible but cannot be submitted after the refreshed caps deny it.
  await reader.route('**/api/caps', async route => {
    const response = await route.fetch(), body = await response.json();
    body.commands = [];
    await route.fulfill({ response, json: body });
  }, { times: 1 });
  await writer.bringToFront();
  const updated = reader.waitForResponse(response => response.url().includes('/api/q/list'));
  await reader.bringToFront();
  await updated;
  await readerFrame.getByRole('button', { name: 'Add', exact: true }).waitFor({ state: 'visible' });
  assert.equal(await readerFrame.getByRole('button', { name: 'Add', exact: true }).isDisabled(), true);
  assert.equal(await draft.inputValue(), '  latest local draft  ');
  assert.deepEqual(requests.filter(request => request.method !== 'GET'), []);
});
