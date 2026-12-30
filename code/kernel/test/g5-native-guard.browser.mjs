import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { renderPresentationHtml } from '../render/index.mjs';
import { createKernelHttp } from '../http.mjs';

const scratch = tmpdir();
const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const member = { id: 'member-a', roles: ['member'] };
const viewer = { id: 'viewer-b', roles: ['viewer'] };
const trimmedNotEmpty = ['gt', ['len', ['trim', ['input', 'text']]], 0];

async function setup(t, guard) {
  const rule = { roles: ['member'], sources: ['request'] };
  const contract = {
    version: 'rdl-k/1', roles: ['member', 'viewer'], sources: [{ id: 'request', text: 'Save and read a text record.' }],
    entities: [{ id: 'entry', fields: [{ id: 'text', type: 'text', required: true }] }],
    commands: [{ ...rule, id: 'save', input: [{ id: 'text', type: 'text', required: true }], guard,
      effects: [{ op: 'insert', entity: 'entry', set: { text: ['input', 'text'] } }], modifies: ['entry.text'], ensures: [] }],
    queries: [{ ...rule, id: 'list', roles: ['member', 'viewer'], entity: 'entry', input: [], where: true, fields: ['_id', 'text'] }],
    invariants: [], scenarios: [], gaps: [],
  };
  const presentation = { version: 'aisep-p/1', navigation: 'single', views: [{ id: 'home', title: 'Workspace', root: {
    id: 'root', type: 'stack', children: [
      { id: 'saveForm', type: 'form', command: 'save', submitLabel: 'Save',
        fields: [{ name: 'text', label: 'Entry text', widget: 'textarea', required: true }] },
      { id: 'listTable', type: 'table', query: 'list', columns: [{ field: 'text', label: 'Entry text' }] },
    ],
  } }] };
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'native-guard-'));
  const filename = join(dir, 'trial.sqlite'), uiFile = join(dir, 'index.html');
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { member, viewer } });
  await app.listen();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(async () => { await context.close(); await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  async function useActor(actor) {
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  }
  await useActor(member);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(app.url());
  const f = page.frameLocator('iframe');
  await f.getByRole('button', { name: 'Save', exact: true }).waitFor();
  return { page, f, useActor };
}

test('specific trim guard locates blank input, preserves it, and saves valid surrounding whitespace', { timeout: 30000 }, async t => {
  const { page, f } = await setup(t, trimmedNotEmpty);
  const field = f.locator('textarea[name="text"]');
  const submit = f.getByRole('button', { name: 'Save', exact: true });
  await submit.click();
  assert.equal(await field.evaluate(el => el.validity.valueMissing), true);
  for (const value of ['   ', '\u00a0\u0085\u3000']) {
    await field.fill(value);
    const rejected = page.waitForResponse(r => r.url().includes('/api/cmd/save'));
    await submit.click();
    assert.equal((await (await rejected).json()).code, 'GUARD');
    await f.locator('.dsl-field').getByText(/enter.*Entry text|Entry text.*blank/iu).waitFor();
    assert.equal(await field.getAttribute('aria-invalid'), 'true');
    assert.equal(await field.inputValue(), value);
    assert.equal(await f.locator('[data-aisep-entity="entry"][data-aisep-id]').count(), 0);
  }
  await field.fill('  valid text  ');
  const accepted = page.waitForResponse(r => r.url().includes('/api/cmd/save'));
  await submit.click();
  assert.equal((await (await accepted).json()).status, 'ok');
  const rows = await (await page.frames().find(frame => frame !== page.mainFrame())).evaluate(() => window.aisep.query('list'));
  assert.equal(rows.rows[0].text, '  valid text  ');
});

test('other guards, including a disjunction, do not claim whitespace is the cause', { timeout: 30000 }, async t => {
  for (const guard of [
    ['eq', ['input', 'text'], 'allowed'],
    ['or', trimmedNotEmpty, ['eq', ['input', 'text'], 'special']],
  ]) {
    const { page, f } = await setup(t, guard);
    const field = f.locator('textarea[name="text"]');
    await field.fill('   ');
    const rejected = page.waitForResponse(r => r.url().includes('/api/cmd/save'));
    await f.getByRole('button', { name: 'Save', exact: true }).click();
    assert.equal((await (await rejected).json()).code, 'GUARD');
    await f.getByText(/denied by business rule/iu).waitFor();
    assert.equal(await field.inputValue(), '   ');
    assert.notEqual(await field.getAttribute('aria-invalid'), 'true');
  }
});

test('a hidden form field does not receive a misleading visible-field diagnosis', { timeout: 30000 }, async t => {
  const { page, f } = await setup(t, trimmedNotEmpty);
  const field = f.locator('textarea[name="text"]');
  await field.fill('   ');
  await field.evaluate(el => { el.closest('.dsl-field').style.display = 'none'; });
  const rejected = page.waitForResponse(r => r.url().includes('/api/cmd/save'));
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await (await rejected).json()).code, 'GUARD');
  await f.getByText(/denied by business rule/iu).waitFor();
  assert.notEqual(await field.getAttribute('aria-invalid'), 'true');
  assert.equal(await field.inputValue(), '   ');
});

test('a role denial is not presented as blank input', { timeout: 30000 }, async t => {
  const { page, f, useActor } = await setup(t, trimmedNotEmpty);
  const field = f.locator('textarea[name="text"]');
  await field.fill('   ');
  await useActor(viewer);
  const denied = await page.request.post(new URL('/api/cmd/save', page.url()).href, { data: { text: 'valid' } });
  assert.equal((await denied.json()).code, 'ROLE');
  await useActor(member);
  // Simulate a stale capability/authorization change for the UI error path;
  // the real viewer denial above independently verifies the permission boundary.
  await page.route('**/api/cmd/save', route => route.fulfill({ status: 403, json: { status: 'denied', code: 'ROLE', ruleId: 'save' } }));
  const rejected = page.waitForResponse(r => r.url().includes('/api/cmd/save'));
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await (await rejected).json()).code, 'ROLE');
  await f.getByText(/not permitted/iu).waitFor();
  assert.equal(await field.inputValue(), '   ');
  assert.notEqual(await field.getAttribute('aria-invalid'), 'true');
});

test('legacy length-only rules still accept whitespace', { timeout: 30000 }, async t => {
  const { page, f } = await setup(t, ['gt', ['len', ['input', 'text']], 0]);
  await f.locator('textarea[name="text"]').fill('   ');
  const accepted = page.waitForResponse(r => r.url().includes('/api/cmd/save'));
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await (await accepted).json()).status, 'ok');
  const rows = await (await page.frames().find(frame => frame !== page.mainFrame())).evaluate(() => window.aisep.query('list'));
  assert.equal(rows.rows[0].text, '   ');
});
