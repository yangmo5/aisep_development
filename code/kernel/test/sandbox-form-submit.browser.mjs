import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const clientScript = readFileSync(new URL('../client/aisep-client.js', import.meta.url), 'utf8');

function startFixtureServer(t) {
  const frameHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><script>${clientScript}</script></head>
<body>
  <form id="postForm" data-aisep-command="postMessage">
    <input type="text" name="body" placeholder="输入正文">
    <button type="submit" id="postBtn">发布留言</button>
  </form>
  <form id="soloForm">
    <input type="text" name="solo" placeholder="单输入框回车">
  </form>
  <button type="button" id="openEdit">修订正文</button>
  <div id="editSlot"></div>
  <div id="status" role="status"></div>
  <div id="events"></div>
  <script>
    window.__submits = { post: 0, solo: 0, edit: 0, unhandled: 0 };
    window.addEventListener('unhandledrejection', () => { window.__submits.unhandled++; });
    const status = document.getElementById('status');
    const postForm = document.getElementById('postForm');
    const postInput = postForm.querySelector('input[name="body"]');
    postForm.addEventListener('submit', async ev => {
      ev.preventDefault();
      window.__submits.post++;
      try {
        const res = await aisep.command('postMessage', { body: postInput.value });
        status.textContent = '已提交 #' + res.id;
        postInput.value = '';
      } catch (err) {
        status.textContent = '拒绝:' + (err.code || err.message);
      }
      document.getElementById('events').textContent = JSON.stringify(window.__submits);
    });
    document.getElementById('soloForm').addEventListener('submit', ev => {
      ev.preventDefault();
      window.__submits.solo++;
      status.textContent = '单框已提交';
      document.getElementById('events').textContent = JSON.stringify(window.__submits);
    });
    document.getElementById('openEdit').addEventListener('click', () => {
      const slot = document.getElementById('editSlot');
      const form = document.createElement('form');
      form.id = 'editForm';
      const input = document.createElement('input');
      input.type = 'text'; input.name = 'newBody'; input.value = '旧正文';
      const btn = document.createElement('button');
      btn.type = 'submit'; btn.textContent = '提交修订审核';
      form.append(input, btn);
      form.onsubmit = async ev => {
        ev.preventDefault();
        window.__submits.edit++;
        try {
          const res = await aisep.command('requestEdit', { messageId: 1, newBody: input.value });
          status.textContent = '修订已提交 #' + res.id;
        } catch (err) {
          status.textContent = '修订拒绝:' + (err.code || err.message);
        }
        document.getElementById('events').textContent = JSON.stringify(window.__submits);
      };
      slot.replaceChildren(form);
    });
    document.body.dataset.ready = 'true';
  </script>
</body></html>`;

  const hostHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"></head>
<body>
  <iframe id="sandbox" sandbox="allow-scripts" src="/frame"></iframe>
  <div id="log"></div>
  <script>
    window.__calls = [];
    const frame = document.getElementById('sandbox');
    window.addEventListener('message', ev => {
      const { type, seq, method, id, input } = ev.data || {};
      if (type !== 'aisep:request' || ev.source !== frame.contentWindow) return;
      window.__calls.push({ method, id, input });
      if (id === 'postMessage' && !String(input?.body || '').trim()) {
        frame.contentWindow.postMessage({ type: 'aisep:response', seq, code: 'GUARD' }, '*');
      } else {
        frame.contentWindow.postMessage({ type: 'aisep:response', seq, value: { status: 'ok', id: window.__calls.length } }, '*');
      }
      document.getElementById('log').textContent = String(window.__calls.length);
    });
  </script>
</body></html>`;

  const plainHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><script>${clientScript}</script></head>
<body>
  <form id="plainForm">
    <input type="text" name="body" value="普通页面">
    <button type="submit" id="plainBtn">提交</button>
  </form>
  <div id="count">0</div>
  <script>
    window.__plainSubmits = 0;
    document.getElementById('plainForm').addEventListener('submit', ev => {
      ev.preventDefault();
      window.__plainSubmits++;
      document.getElementById('count').textContent = String(window.__plainSubmits);
    });
    document.body.dataset.ready = 'true';
  </script>
</body></html>`;

  const server = createServer((req, res) => {
    if (req.url === '/frame') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "sandbox allow-scripts; form-action 'none'",
      });
      res.end(frameHtml);
      return;
    }
    if (req.url === '/plain') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(plainHtml);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(hostHtml);
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      t.after(() => server.close());
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

test('sandbox="allow-scripts" forms fire submit exactly once on click and Enter, and non-sandboxed pages never double-fire', { timeout: 60000 }, async t => {
  const require = createRequire(import.meta.url);
  let chromium;
  try { chromium = require('playwright').chromium; } catch { return t.skip('Playwright is not on NODE_PATH.'); }
  const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  try { const { access } = await import('node:fs/promises'); await access(executablePath); } catch { return t.skip('Local desktop Chrome is unavailable.'); }

  const baseUrl = await startFixtureServer(t);
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());

  // 1. Sandboxed iframe WITHOUT allow-forms
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(baseUrl);
  assert.equal(await page.locator('iframe#sandbox').getAttribute('sandbox'), 'allow-scripts');

  const frame = page.frameLocator('iframe#sandbox');
  await frame.locator('body[data-ready="true"]').waitFor();
  // Click submit button with empty text -> GUARD rejection caught cleanly
  await frame.getByRole('button', { name: '发布留言' }).click();
  await frame.getByRole('status').filter({ hasText: '拒绝:GUARD' }).waitFor();
  assert.deepEqual(JSON.parse(await frame.locator('#events').textContent()), { post: 1, solo: 0, edit: 0, unhandled: 0 });

  // Fill and click submit button -> fires exactly once
  await frame.locator('#postForm input[name="body"]').fill('第一条测试');
  await frame.getByRole('button', { name: '发布留言' }).click();
  await frame.getByRole('status').filter({ hasText: '已提交 #2' }).waitFor();
  assert.deepEqual(JSON.parse(await frame.locator('#events').textContent()), { post: 2, solo: 0, edit: 0, unhandled: 0 });

  // Press Enter inside single-line input with submit button -> fires exactly once
  await frame.locator('#postForm input[name="body"]').fill('回车提交测试');
  await frame.locator('#postForm input[name="body"]').press('Enter');
  await frame.getByRole('status').filter({ hasText: '已提交 #3' }).waitFor();
  assert.deepEqual(JSON.parse(await frame.locator('#events').textContent()), { post: 3, solo: 0, edit: 0, unhandled: 0 });

  // Press Enter inside single-input form without submit button -> fires exactly once
  await frame.locator('#soloForm input[name="solo"]').fill('无按钮回车');
  await frame.locator('#soloForm input[name="solo"]').press('Enter');
  await frame.getByRole('status').filter({ hasText: '单框已提交' }).waitFor();
  assert.deepEqual(JSON.parse(await frame.locator('#events').textContent()), { post: 3, solo: 1, edit: 0, unhandled: 0 });

  // Dynamically mounted inline edit form -> click 提交修订审核 fires exactly once
  await frame.getByRole('button', { name: '修订正文' }).click();
  await frame.locator('#editForm input[name="newBody"]').fill('修订后的新正文');
  await frame.getByRole('button', { name: '提交修订审核' }).click();
  await frame.getByRole('status').filter({ hasText: '修订已提交 #4' }).waitFor();
  assert.deepEqual(JSON.parse(await frame.locator('#events').textContent()), { post: 3, solo: 1, edit: 1, unhandled: 0 });

  const calls = await page.evaluate(() => window.__calls);
  assert.equal(calls.length, 4);
  assert.equal(calls[0].id, 'postMessage');
  assert.equal(calls[1].input.body, '第一条测试');
  assert.equal(calls[2].input.body, '回车提交测试');
  assert.equal(calls[3].id, 'requestEdit');
  assert.equal(calls[3].input.newBody, '修订后的新正文');
  assert.deepEqual(errors, []);
  await page.close();

  // 2. Non-sandboxed page -> native submit fires, shim MUST NOT double-fire
  const plain = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const plainErrors = [];
  plain.on('pageerror', err => plainErrors.push(err.message));
  await plain.goto(`${baseUrl}/plain`);
  await plain.locator('body[data-ready="true"]').waitFor();
  await plain.getByRole('button', { name: '提交' }).click();
  await plain.waitForTimeout(150);
  assert.equal(await plain.evaluate(() => window.__plainSubmits), 1);
  await plain.locator('#plainForm input[name="body"]').press('Enter');
  await plain.waitForTimeout(150);
  assert.equal(await plain.evaluate(() => window.__plainSubmits), 2);
  assert.deepEqual(plainErrors, []);
  await plain.close();
});
