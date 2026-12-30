import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { deriveFallbackPresentation, validatePresentation } from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { createKernelHttp } from '../http.mjs';
import { openKernel } from '../runtime/runtime.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const actor = { id: 'operator-1', roles: ['operator'] };
const fields = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];

function contractForConsole() {
  const rule = { roles: ['operator'], sources: ['request'] };
  return {
    version: 'rdl-k/1', roles: ['operator'], sources: [{ id: 'request', text: 'A multi-value live control.' }],
    entities: [{ id: 'session', fields: fields.map(id => ({ id, type: 'integer', required: true })) }],
    commands: [
      { ...rule, id: 'start', input: fields.map(id => ({ id, type: 'integer', required: true })), guard: true,
        effects: [{ op: 'insert', entity: 'session', set: Object.fromEntries(fields.map(id => [id, ['input', id]])) }],
        modifies: fields.map(id => `session.${id}`), ensures: [] },
      { ...rule, id: 'advance', target: { entity: 'session', by: 'id' },
        input: [{ id: 'id', type: 'ref(session)', required: true }], guard: true,
        effects: [{ op: 'update', entity: 'session', set: { beta: ['add', ['row', 'beta'], 1] } }],
        modifies: ['session.beta'], ensures: [] },
    ],
    queries: [{ ...rule, id: 'sessions', entity: 'session', input: [], where: true,
      fields: ['_id', ...fields], order: [{ field: '_id', direction: 'asc' }] }],
    invariants: [], scenarios: [], gaps: [],
  };
}

test('fallback console shows each distinct latest value once and reads it back after a real action and refresh', async t => {
  const contract = contractForConsole();
  const labels = { entities: { session: 'Live control' }, commands: { start: 'Start', advance: 'Advance' },
    fields: Object.fromEntries(fields.map(id => [`session.${id}`, id.toUpperCase()])) };
  const presentation = deriveFallbackPresentation(contract, labels, {}, { createPlacement: 'inline-console' });
  assert.equal(validatePresentation(contract, presentation).ok, true);
  const dir = mkdtempSync(join(tmpdir(), 'aisep-g3-console-'));
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('start', actor, { alpha: 2, beta: 5, gamma: 7, delta: 9, epsilon: 11 }).status, 'ok');
  assert.equal(kernel.command('start', actor, { alpha: 13, beta: 17, gamma: 19, delta: 23, epsilon: 29 }).status, 'ok');
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, labels, lang: 'en' }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { operator: actor } });
  await app.listen();
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(app.url());
  const f = page.frameLocator('iframe');
  const hero = f.locator('[data-dsl-target="card_console_hero_session"]');
  await hero.locator('[data-dsl-target="disp_session_alpha"]').getByText('13', { exact: true }).waitFor();
  const readValues = async expected => {
    for (const [index, field] of fields.entries()) {
      const id = index < 2 ? `disp_session_${field}` : `m_session_${field}`;
      const node = hero.locator(`[data-dsl-target="${id}"]`);
      assert.equal(await node.count(), 1, `${field} has one live readout`);
      assert.equal(await node.isVisible(), true, `${field} is visible`);
      assert.equal(await node.getByText(String(expected[index]), { exact: true }).count(), 1, `${field} reads its own latest value`);
    }
    assert.equal(await hero.locator('.dsl-text-display, .dsl-metric').count(), fields.length, 'each value is displayed only once');
  };
  await readValues([13, 17, 19, 23, 29]);
  const response = page.waitForResponse(r => r.url().endsWith('/api/cmd/advance'));
  await f.getByRole('button', { name: 'Advance' }).click();
  const command = await response;
  assert.equal(command.status(), 200);
  assert.deepEqual(command.request().postDataJSON(), { id: 2 });
  await hero.locator('[data-dsl-target="disp_session_beta"]').getByText('18', { exact: true }).waitFor();
  await readValues([13, 18, 19, 23, 29]);
  await page.reload();
  await hero.locator('[data-dsl-target="disp_session_beta"]').getByText('18', { exact: true }).waitFor();
  await readValues([13, 18, 19, 23, 29]);
  if (process.env.G3_CONSOLE_CAPTURE_DIR) {
    await page.screenshot({ path: join(process.env.G3_CONSOLE_CAPTURE_DIR, 'after-console-1280.png') });
    writeFileSync(join(process.env.G3_CONSOLE_CAPTURE_DIR, 'after-console-observations.json'), JSON.stringify({
      chrome: browser.version(), viewport: { width: 1280, height: 800 }, firstRecord: [2, 5, 7, 9, 11],
      latestBefore: [13, 17, 19, 23, 29], command: { id: 'advance', target: 2, status: command.status() },
      latestAfterAndReload: [13, 18, 19, 23, 29],
    }, null, 2) + '\n');
  }
});

test('a role without the console query keeps its create action without orphan readout labels', async t => {
  const contract = contractForConsole();
  contract.roles.push('author');
  contract.commands.find(command => command.id === 'start').roles = ['author'];
  const author = { id: 'author-1', roles: ['author'] };
  const labels = { entities: { session: 'Live control' }, commands: { start: 'Start' },
    fields: Object.fromEntries(fields.map(id => [`session.${id}`, id.toUpperCase()])) };
  const presentation = deriveFallbackPresentation(contract, labels, {}, { createPlacement: 'inline-console' });
  assert.equal(validatePresentation(contract, presentation).ok, true);
  const dir = mkdtempSync(join(tmpdir(), 'aisep-g3-console-roles-'));
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  openKernel(contract, { filename }).close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, labels, lang: 'en' }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { author, operator: actor } });
  await app.listen();
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const context = await browser.newContext({ viewport: { width: 700, height: 800 } });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(author).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  await page.goto(app.url());
  const f = page.frameLocator('iframe');
  await f.getByRole('button', { name: 'Start', exact: true }).waitFor();
  assert.equal(await f.getByText('ALPHA', { exact: true }).count(), 0);
  assert.equal(await f.getByText('BETA', { exact: true }).count(), 0);
  await f.getByRole('button', { name: 'Start', exact: true }).click();
  assert.equal(await f.locator('form[data-aisep-command="start"]').count(), 1);
  const reader = await browser.newContext({ viewport: { width: 700, height: 800 } });
  await reader.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const readerPage = await reader.newPage();
  await readerPage.goto(app.url());
  const hero = readerPage.frameLocator('iframe').locator('[data-dsl-target="card_console_hero_session"]');
  await hero.locator('[data-dsl-target="disp_session_alpha"]').getByText('—', { exact: true }).waitFor();
  for (const [index, field] of fields.entries()) {
    const id = index < 2 ? `disp_session_${field}` : `m_session_${field}`;
    assert.equal(await hero.locator(`[data-dsl-target="${id}"]`).getByText('—', { exact: true }).count(), 1);
  }
  for (const [index, field] of fields.entries()) await f.locator(`[data-aisep-input="${field}"]`).fill(String(index + 1));
  const sent = page.waitForResponse(response => response.url().endsWith('/api/cmd/start'));
  await f.locator('form[data-aisep-command="start"] button[type="submit"]').click();
  assert.equal((await sent).status(), 200);
  await readerPage.reload();
  await hero.locator('[data-dsl-target="disp_session_alpha"]').getByText('1', { exact: true }).waitFor();
  for (const [index, field] of fields.entries()) {
    const id = index < 2 ? `disp_session_${field}` : `m_session_${field}`;
    assert.equal(await hero.locator(`[data-dsl-target="${id}"]`).getByText(String(index + 1), { exact: true }).count(), 1);
  }
});
