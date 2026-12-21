import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { actors, started } from './http-fixture.mjs';

test('desktop Chrome runs the L2 flow at both sizes and ignores forged identity', { timeout: 90000 }, async t => {
  const require = createRequire(import.meta.url);
  let chromium;
  try { chromium = require('playwright').chromium; } catch { return t.skip('Playwright is not on NODE_PATH.'); }
  const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  try { const { access } = await import('node:fs/promises'); await access(executablePath); } catch { return t.skip('Local desktop Chrome is unavailable.'); }
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    const app = await started(t);
    const errors = [];
    const open = async actor => {
      const page = await browser.newPage({ viewport: { width, height } });
      page.setDefaultTimeout(8000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', req => { if (!req.url().startsWith(`${app.url()}/`)) errors.push(req.url()); });
      await page.context().addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
        url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
      await page.goto(`${app.url()}/`);
      await ready(page);
      return page;
    };
    const frame = page => page.frameLocator('iframe');
    const ready = page => frame(page).locator('#feed[data-ready="true"]').waitFor();
    const row = (page, id) => frame(page).locator(`[data-aisep-entity="message"][data-aisep-id="${id}"]`);
    const publish = async (page, body) => {
      await frame(page).getByLabel('正文').fill(body);
      await frame(page).getByRole('button', { name: '发布', exact: true }).click();
      await frame(page).getByText(body, { exact: true }).waitFor();
      assert.match(await frame(page).getByRole('status').innerText(), /等待老师审核/);
    };
    const approve = async (page, id) => {
      await row(page, id).getByRole('button', { name: '通过' }).press('Enter');
      await row(page, id).getByText('已公开').waitFor();
      assert.match(await frame(page).getByRole('status').innerText(), /已通过/);
    };
    const teacher = await open(actors.t);
    await publish(teacher, '周五班会');
    await approve(teacher, 1);
    const a = await open(actors.a);
    await publish(a, '图书馆见');
    await publish(a, '操场见');
    assert.match(await row(a, 2).innerText(), /待老师审核/);
    const b = await open(actors.b);
    assert.match(await row(b, 1).innerText(), /周五班会/);
    assert.equal(await row(b, 2).count() + await row(b, 3).count(), 0);
    assert.equal(await frame(b).getByRole('button', { name: '通过' }).count(), 0);
    await b.goto(`${app.url()}/?actorId=t`);
    await ready(b);
    const guest = b.frames().find(f => f.url().endsWith('/ui/index.html'));
    const before = await guest.evaluate(async () => {
      const rows = (await aisep.query('feed', { _id: 2 })).rows;
      const denied = async input => aisep.command('approve', input).then(() => 'unexpected', e => e.code);
      return [rows, await denied({ id: 2 }), await denied({ id: 2, actor: { id: 't', roles: ['teacher'] } })];
    });
    assert.deepEqual(before, [[], 'ROLE', 'TYPE']);
    assert.deepEqual(await b.evaluate(async () => (await aisep.query('feed', { _id: 2 })).rows), []);
    await publish(b, '乙的待审');
    await a.reload();
    await ready(a);
    assert.equal(await row(a, 4).count(), 0);
    await teacher.reload();
    await ready(teacher);
    assert.match(await row(teacher, 3).innerText(), /操场见/);
    await approve(teacher, 2);
    await b.reload();
    await ready(b);
    assert.match(await row(b, 1).innerText(), /周五班会/);
    assert.match(await row(b, 2).innerText(), /图书馆见/);
    assert.equal(await row(b, 3).count(), 0);
    assert.match(await row(b, 4).innerText(), /乙的待审/);
    const after = await b.frames().find(f => f.url().endsWith('/ui/index.html')).evaluate(async () =>
      Promise.all([2, 3].map(async _id => (await aisep.query('feed', { _id })).rows)));
    assert.deepEqual(after, [[{ _id: 2, body: '图书馆见', status: 'published' }], []]);
    assert.equal(await b.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await frame(b).locator('body').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.ok((await b.locator('iframe').boundingBox()).width >= width - 64);
    if (process.env.KERNEL_SCREENSHOTS) await b.screenshot({ path: join(process.env.KERNEL_SCREENSHOTS, `L2-${width}.png`) });
    const uiFrame = b.frames().find(f => f.url().endsWith('/ui/index.html'));
    await uiFrame.evaluate(() => {
      window.changes = 0;
      window.stopListening = aisep.onChange(() => window.changes++);
    });
    await row(b, 4).getByRole('button', { name: '删除' }).click();
    await row(b, 4).waitFor({ state: 'detached' });
    assert.equal(await uiFrame.evaluate(() => window.changes), 1);
    const session = await b.context().cookies();
    await b.context().clearCookies();
    const draft = frame(b).getByLabel('正文');
    const send = frame(b).getByRole('button', { name: '发布', exact: true });
    await draft.fill('重新发布');
    await send.press('Enter');
    await frame(b).getByText(/操作未完成/).waitFor();
    assert.equal(await draft.inputValue(), '重新发布');
    assert.equal(await uiFrame.evaluate(() => window.changes), 1);
    await uiFrame.evaluate(() => window.stopListening());
    await b.context().addCookies(session);
    await send.press('Enter');
    await row(b, 5).waitFor();
    assert.equal(await draft.inputValue(), '');
    assert.equal(await uiFrame.evaluate(() => window.changes), 1);
    assert.deepEqual(errors, []);
    await Promise.all([a.close(), b.close(), teacher.close()]);
  }
});
