import assert from 'node:assert/strict';
import {frozen} from './frozen-temporal.mjs';
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {createTempDir, removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {spaceDir} from '../agent-v1/server/requirements/space/space-store.mjs';

const g = frozen('G'), h = frozen('H');
test('desktop trials preserve rejected inputs across reload and expose only committed rows', async t => {
  const {createRequire} = await import('node:module');
  const {existsSync} = await import('node:fs');
  const require = createRequire(import.meta.url);
  try { require.resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH.'); }
  if (process.platform === 'win32' && !existsSync(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe')) {
    return t.skip('Set CHROME_PATH to a local desktop Chrome.');
  }
  const {chromium} = require('playwright');
  const {startServer} = await import('../agent-v1/server/index.mjs');
  const dataRoot = createTempDir('temporal-desktop-');
  let calls = 0;
  const app = await startServer({dataRoot, port: 0, host: '127.0.0.1', engine: 'v2', env: {}, loadEnv: false,
    enableTitleGeneration: false, requirementsWorkflow: {mode: 'workflow-v3'}, narrativeGate: 'advisory',
    modelClient: {async chat() { calls++; throw new Error('Offline replay'); }}});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined)});
  t.after(() => browser.close());
  for (const [space, width, height] of [[g, 1440, 900], [h, 1280, 800]]) {
    assert.ok(space, 'Install the frozen workspaces before replaying the browser test');
    const {id} = app.store.createProject({title: space.title});
    const dir = spaceDir(app.store.projectDir(id));
    mkdirSync(dir, {recursive: true});
    writeFileSync(path.join(dir, 'space.json'), JSON.stringify(space));
    const page = await browser.newPage({viewport: {width, height}, timezoneId: 'Asia/Shanghai'});
    const api = `${app.baseUrl}/api/projects/${id}/requirement-space/trials`;
    const errors = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const req = route.request();
      if (new URL(req.url()).origin !== app.baseUrl || (req.method() === 'POST' && req.url() !== api)) {
        errors.push(`${req.method()} ${new URL(req.url()).pathname}`);
        return route.abort();
      }
      return route.continue();
    });
    const panel = page.locator('.studio-bp[aria-busy=false]').first();
    const form = panel.locator('form.studio-bp-form');
    const controls = form.locator('input,select');
    const read = async () => (await fetch(api)).json();
    async function open() {
      if (!await form.isVisible()) await panel.getByRole('button', {name: space.base.model.actions[0].name, exact: true}).last().click();
      await form.waitFor();
    }
    async function enter(values, reason) {
      await open();
      const before = await read();
      for (const [i, value] of values.entries()) {
        if (typeof value === 'boolean') await controls.nth(i).selectOption(String(value));
        else await controls.nth(i).fill(value);
      }
      const response = page.waitForResponse(r => r.url() === api && r.request().postDataJSON()?.kind === 'command');
      if (reason) await form.locator('[type=submit]').press('Enter');
      else await form.locator('[type=submit]').click();
      const result = await (await response).json();
      await panel.waitFor();
      assert.equal(result.last.status, reason ? 'denied' : 'allowed');
      if (!reason) return;
      assert.ok(result.last.reasonCodes.includes(reason));
      assert.equal(result.worldHash, before.worldHash);
      await panel.getByText(result.last.notices[0], {exact: true}).first().waitFor();
      const current = () => controls.evaluateAll(nodes => nodes.map(n => n.value));
      assert.deepEqual(await current(), values.map(String));
      await page.reload();
      await panel.waitFor();
      await open();
      assert.deepEqual(await current(), values.map(String));
      assert.equal((await read()).worldHash, before.worldHash);
    }
    await page.goto(`${app.baseUrl}/?lang=zh-CN&project=${id}`);
    await panel.waitFor();
    if (space === g) {
      await enter(['10:00', '11:00']);
      await enter(['10:30', '11:30'], 'GUARD_DENIED');
      await enter(['16:00', '15:00'], 'INVALID_TIME_RANGE');
      await enter(['16:30', '16:30'], 'INVALID_TIME_RANGE');
      await enter(['780', '840']);
    } else {
      await enter(['甲', '2026-12-15', true]);
      await enter(['乙', '2026-12-15', false]);
      await enter(['乙', '2026-12-16', true]);
      await enter(['乙', '2026/12/16', false]);
      await enter(['乙', '2026/02/29', true], 'INVALID_DATE');
    }
    await page.reload();
    const records = panel.locator('table.studio-bp-table tbody tr');
    await records.first().waitFor();
    assert.equal(await records.count(), space === g ? 2 : 3);
    if (space === g) assert.match(await records.last().innerText(), /13:00.*14:00/s);
    else assert.match(await records.last().innerText(), /乙.*2026-12-16.*否/s);
    assert.deepEqual(errors, []);
    assert.equal(app.store.listRuns(id).length, 0);
    await page.close();
  }
  assert.equal(calls, 0);
});
