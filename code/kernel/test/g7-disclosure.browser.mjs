import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createKernelHttp } from '../http.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { example, alice } from './example.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const scratch = tmpdir();

test('native disclosure keeps the browser state when a redraw precedes toggle delivery', { timeout: 30000 }, async t => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'disclosure-'));
  const contract = example();
  contract.queries.push({ ...structuredClone(contract.queries[0]), id: 'shared', where: true });
  const presentation = { version: 'aisep-p/1', navigation: 'top-tabs', views: [
    { id: 'work', title: 'Work', root: { id: 'root', type: 'stack', children: [
      { id: 'metrics', type: 'grid', children: [
        { id: 'active', type: 'metric', query: 'shared', aggregate: 'count', filter: { field: 'active', value: true } },
        { id: 'inactive', type: 'metric', query: 'shared', aggregate: 'count', filter: { field: 'active', value: false } },
      ] },
      { id: 'flow', type: 'workflow', query: 'shared', entity: 'item', field: 'active', states: [{ id: true, label: 'Active' }, { id: false, label: 'Inactive' }] },
    ] } },
    { id: 'other', title: 'Other', root: { id: 'otherRoot', type: 'text', text: 'Other' } },
  ] };
  const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
  const kernel = openKernel(contract, { filename });
  assert.equal(kernel.command('create', alice, { qty: 3 }).status, 'ok');
  kernel.close();
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  const app = createKernelHttp({ contract, filename, uiFile, actors: { alice } });
  await app.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(async () => { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(alice).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  await page.goto(app.url());
  const frame = page.frameLocator('iframe'), disclosure = frame.locator('.dsl-summary-disclosure');
  await disclosure.waitFor();
  const child = page.frames().find(item => item !== page.mainFrame());
  const toggleAndRedraw = () => child.evaluate(() => {
    document.querySelector('.dsl-summary-disclosure summary').click();
    document.querySelector('[data-dsl-target="app::nav.work"]').click();
  });
  await toggleAndRedraw();
  assert.equal(await disclosure.evaluate(node => node.open), true);
  await page.waitForTimeout(30);
  assert.equal(await disclosure.evaluate(node => node.open), true);
  await toggleAndRedraw();
  assert.equal(await disclosure.evaluate(node => node.open), false);
  await page.waitForTimeout(30);
  assert.equal(await disclosure.evaluate(node => node.open), false);
  await disclosure.locator('summary').press('Enter');
  await page.waitForTimeout(100);
  assert.equal(await disclosure.evaluate(node => node.open), true);
  assert.equal(await disclosure.locator('.dsl-metric').count(), 2);
});
