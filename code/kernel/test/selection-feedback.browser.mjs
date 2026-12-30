import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { prototypeHtml } from '../client/page.mjs';

const client = readFileSync(new URL('../client/aisep-client.js', import.meta.url), 'utf8');

test('selection mode highlights the current record without moving layout or running inner actions', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
  catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') return t.skip('Playwright not on NODE_PATH.');
    throw error;
  }

  const executablePath = process.env.CHROME_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ channel: 'chrome', headless: true, executablePath });
  t.after(() => browser.close());

  const source = prototypeHtml(`<!doctype html><html lang="zh-CN"><head><style>
    :root { --accent: #b55a1f; }
    .record { width: 280px; margin: 12px; padding: 16px; border: 1px solid #d7c9b5; border-radius: 12px; background: #fffdf8; }
    .record button { margin-top: 12px; }
    .dark-record { --accent: #3ddc97; color: #f4f6f8; background: #161b22; border-color: #26303b; }
  </style></head><body>
    <button id="before" type="button">Before</button>
    <article id="light" class="record" data-aisep-entity="Food" data-aisep-id="1">
      <strong>同名食品</strong><button id="light-action" type="button">认领</button>
    </article>
    <article id="preserve" class="record" tabindex="-1" data-aisep-entity="Food" data-aisep-id="2">
      <strong>另一份</strong><button id="preserve-action" type="button">认领</button>
    </article>
    <section id="dark" class="record dark-record" data-aisep-entity="Game" data-aisep-id="3">
      <strong>当前比分</strong><button id="dark-action" type="button">左方 +1</button>
    </section>
    <div id="mount"><article id="late" class="record">稍后绑定的记录</article></div>
    <button id="after" type="button">After</button>
    <button id="hidden" type="button" style="display: flex" hidden>Hidden</button>
    <script>
      window.businessWrites = 0;
      for (const id of ['light-action', 'preserve-action', 'dark-action']) {
        document.getElementById(id).addEventListener('click', () => window.businessWrites += 1);
      }
    </script>
  </body></html>`, `<script>${client}</script>`);

  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const host = '<iframe id="frame" title="offline generated page" sandbox="allow-scripts" width="640" height="640" src="/frame"></iframe>';
  await page.route('http://selection.test/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: new URL(route.request().url()).pathname === '/frame' ? source : host,
  }));
  await page.addInitScript(() => {
    if (window.parent !== window) return;
    window.pickMessages = [];
    window.addEventListener('message', event => {
      if (event.data?.type === 'aisep:picked') window.pickMessages.push(event.data);
    });
  });
  await page.goto('http://selection.test/');

  const frame = page.frameLocator('#frame');
  await frame.locator('#light').waitFor();
  assert.equal(await frame.locator('#hidden').isVisible(), false);
  const ring = frame.locator('[data-aisep-pick-highlight]');
  const originalText = await frame.locator('body').innerText();
  const beforeBox = await frame.locator('#light').evaluate(element => {
    const box = element.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  });

  await page.evaluate(() => document.querySelector('#frame').contentWindow.postMessage({ type: 'aisep:pick', active: true }, '*'));
  await frame.locator('#light[tabindex="0"]').waitFor();
  assert.equal(await frame.locator('#preserve').evaluate(element => element.tabIndex), -1);

  await frame.locator('#light-action').hover();
  await frame.locator('#light[data-aisep-pick-highlight]').waitFor();
  const lightAppearance = await frame.locator('#light').evaluate(element => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      outline: style.outlineColor,
      shadow: style.boxShadow,
    };
  });
  assert.deepEqual(lightAppearance.box, beforeBox);
  assert.equal(lightAppearance.outline, 'rgb(181, 90, 31)');
  assert.notEqual(lightAppearance.shadow, 'none');
  assert.equal(await frame.locator('body').innerText(), originalText);

  await page.mouse.move(830, 10, { steps: 24 });
  await ring.waitFor({ state: 'detached' });

  await frame.locator('#before').focus();
  await page.keyboard.press('Tab');
  assert.equal(await frame.locator('#light').evaluate(element => document.activeElement === element), true);
  assert.equal(await frame.locator('#light').getAttribute('data-aisep-pick-highlight'), '');
  await page.keyboard.press('Tab');
  assert.equal(await frame.locator('#light-action').evaluate(element => document.activeElement === element), true);
  assert.equal(await frame.locator('#light').getAttribute('data-aisep-pick-highlight'), '');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.pickMessages.length === 1);
  const picked = await page.evaluate(() => window.pickMessages[0]);
  assert.equal(picked.type, 'aisep:picked');
  assert.equal(picked.entity, 'Food');
  assert.equal(picked.id, 1);
  assert.ok(picked.uiElement && typeof picked.uiElement === 'object');
  assert.match(picked.uiElement.pickToken, /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$/iu);
  assert.equal(await frame.locator('#light').getAttribute('data-aisep-pick-highlight'), null);
  assert.equal(await frame.locator('body').evaluate(() => window.businessWrites), 0);
  assert.equal(await frame.locator('#light').evaluate(element => element.hasAttribute('tabindex')), false);
  assert.equal(await frame.locator('#preserve').evaluate(element => element.getAttribute('tabindex')), '-1');

  await frame.locator('#light-action').click();
  assert.equal(await frame.locator('body').evaluate(() => window.businessWrites), 1);

  await page.evaluate(() => document.querySelector('#frame').contentWindow.postMessage({ type: 'aisep:pick', active: true }, '*'));
  await frame.locator('#dark-action').hover();
  await frame.locator('#dark[data-aisep-pick-highlight]').waitFor();
  assert.equal(await frame.locator('#dark').evaluate(element => getComputedStyle(element).outlineColor), 'rgb(61, 220, 151)');

  await frame.locator('#mount').evaluate(mount => {
    mount.insertAdjacentHTML('beforeend', '<article id="dynamic" class="record" data-aisep-entity="Food" data-aisep-id="4"><strong>后来出现</strong></article>');
  });
  await frame.locator('#dynamic[tabindex="0"]').waitFor();
  await frame.locator('#late').evaluate(element => {
    element.dataset.aisepEntity = 'Food';
    element.dataset.aisepId = '5';
  });
  await frame.locator('#late[tabindex="0"]').waitFor({ timeout: 2000 });
  await frame.locator('#dynamic').hover();
  await frame.locator('#dynamic[data-aisep-pick-highlight]').waitFor();

  await frame.locator('#dark').focus();
  assert.deepEqual(await ring.evaluateAll(rows => rows.map(row => row.id)), ['dark']);
  await frame.locator('#late').focus();
  assert.deepEqual(await ring.evaluateAll(rows => rows.map(row => row.id)), ['late']);
  await frame.locator('#late').evaluate(element => element.removeAttribute('data-aisep-id'));
  await ring.waitFor({ state: 'detached' });
  assert.equal(await frame.locator('#late').getAttribute('tabindex'), null);

  await frame.locator('#dynamic').evaluate(element => { element.tabIndex = -1; });
  await frame.locator('#dark').focus();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.pickMessages.length === 2);
  assert.deepEqual(await page.evaluate(() => window.pickMessages[1]), { type: 'aisep:picked' });
  assert.equal(await ring.count(), 0);
  assert.equal(await frame.locator('#dynamic').getAttribute('tabindex'), '-1');
  assert.equal(await frame.locator('#dark').getAttribute('tabindex'), null);
  assert.equal(await frame.locator('body').evaluate(() => window.businessWrites), 1);

  await page.keyboard.press('Tab');
  assert.equal(await frame.locator('#dark-action').evaluate(element => element.matches(':focus-visible')), true);
  assert.equal(await frame.locator('#dark-action').evaluate(element => getComputedStyle(element).outlineStyle), 'solid');
});
