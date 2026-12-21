import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { unionReads } from './checks.mjs';
import { createKernelHttp } from '../http.mjs';

export async function desktop({ dir, level, contract, uiFile, externDir, binding, trial }) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  const { actors, entity } = binding;
  const { by, switchFrom, text, do: operation } = level.browser;
  const { id, input } = binding.actions[operation];
  let app, page;
  try {
    const filename = join(dir, 'desktop.sqlite');
    if (trial) copyFileSync(trial, filename);
    app = createKernelHttp({ contract, externDir, uiFile, actors, filename });
    await app.listen();
    const url = app.url();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === url) return route.continue();
      errors.push('external request');
      return route.abort();
    });
    const frame = page.frameLocator('iframe');
    async function openAs(actor) {
      await page.context().addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
        url, httpOnly: true, sameSite: 'Strict' }]);
      const [read] = await Promise.all([
        page.waitForResponse(r => r.url().startsWith(`${url}/api/`) && r.request().method() === 'GET'),
        page.goto(`${url}/`),
      ]);
      assert.equal(read.status(), 200);
      await frame.locator('body').waitFor();
    }
    await openAs(actors[switchFrom]);
    await openAs(actors[by]);
    const box = frame.getByRole('textbox');
    await box.first().waitFor();
    await ((await box.count()) === 1 ? box : frame.locator(`[name="${input}"]`)).fill(text);
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === `${url}/api/cmd/${id}` && r.request().method() === 'POST'),
      frame.getByRole('button', { name: binding.button, exact: true }).click(),
    ]);
    assert.equal(response.request().postDataJSON()[input], text);
    const result = await response.json();
    assert.equal(result.status, 'ok');
    const row = frame.locator(`[data-aisep-entity="${entity}"][data-aisep-id="${result.id}"]`);
    await row.filter({ hasText: text }).waitFor();
    assert.equal(await row.count(), 1);
    const reads = await Promise.all(binding.queries.map(async q => {
      const response = await page.request.get(`${url}/api/q/${q.id}?_id=${result.id}`);
      return response.json();
    }));
    assert.deepEqual(unionReads(binding.queries, reads), { status: 'ok', rows: [{ id: result.id, text }] });
    assert.deepEqual(errors, []);
    await page.screenshot({ path: join(dir, 'desktop.png') });
    return { passed: true, switchFrom, by, entity, id: result.id, screenshot: 'desktop.png' };
  } catch (error) {
    await page?.screenshot({ path: join(dir, 'desktop-failed.png'), timeout: 3000 }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    await app?.close();
  }
}
