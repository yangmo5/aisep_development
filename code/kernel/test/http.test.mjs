import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createKernelHttp } from '../http.mjs';

const fixtureUrl = new URL('./fixtures/board/L2.json', import.meta.url);
const uiUrl = new URL('./fixtures/board/ui/index.html', import.meta.url);
const contract = JSON.parse(readFileSync(fixtureUrl, 'utf8'));
const actors = {
  a: { id: 'a', roles: ['student'] },
  b: { id: 'b', roles: ['student'] },
  t: { id: 't', roles: ['teacher'] },
};
async function started(t, spec = contract) {
  const dir = mkdtempSync(join(tmpdir(), 'rdl-k-http-'));
  const app = createKernelHttp({ contract: spec, filename: join(dir, 'board.sqlite'), uiFile: fileURLToPath(uiUrl), actors });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await app.listen(0);
  return app;
}
async function request(app, actor, path, init = {}) {
  const headers = new Headers(init.headers);
  if (actor) headers.set('Cookie', app.sessionCookie(actor));
  const response = await fetch(`${app.url()}${path}`, { ...init, headers });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { response, body };
}

for (const [id, actor] of Object.entries(actors)) {
  test(`HTTP session binds ${id} to the trusted host identity`, async t => {
    const app = await started(t);
    const caps = await request(app, actor, '/api/caps?actorId=t');
    assert.equal(caps.response.status, 200);
    assert.ok(caps.body.queries.some(q => q.id === 'feed'));
    const created = await request(app, actor, '/api/cmd/post?actorId=t', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: `${id}-visible-only-to-owner` }),
    });
    assert.equal(created.response.status, 200);
    assert.equal(created.body.status, 'ok');
    const other = await request(app, id === 'a' ? actors.b : actors.a, '/api/q/feed');
    assert.deepEqual(other.body.rows, []);
  });
}

test('HTTP exposes caps, list and detail through the declared endpoints and rejects missing sessions', async t => {
  const app = await started(t);
  const noSession = await request(app, null, '/api/caps');
  assert.equal(noSession.response.status, 401);
  assert.equal(noSession.body.error.code, 'SESSION_REQUIRED');
  const posted = await request(app, actors.a, '/api/cmd/post', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: '图书馆见' }),
  });
  assert.deepEqual(posted.body, { status: 'ok', id: 1 });
  const hidden = await request(app, actors.b, '/api/q/feed?id=1');
  assert.deepEqual(hidden.body, { status: 'ok', rows: [] });
  const teacherCaps = await request(app, actors.t, '/api/caps');
  assert.deepEqual(teacherCaps.body.commands.find(x => x.id === 'approve').ids, [1]);
  const approved = await request(app, actors.t, '/api/cmd/approve', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 1 }),
  });
  assert.deepEqual(approved.body, { status: 'ok', id: 1 });
  const visible = await request(app, actors.b, '/api/q/feed?id=1');
  assert.deepEqual(visible.body.rows, [{ _id: 1, body: '图书馆见', status: 'published' }]);
  const bad = await request(app, actors.b, '/api/cmd/approve', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not-json',
  });
  assert.equal(bad.response.status, 400);
  assert.equal(bad.body.error.code, 'INVALID_JSON');
});

test('host serves a CSP page with a sandboxed UI and the UI references only contract operations', async t => {
  const app = await started(t);
  const host = await request(app, actors.a, '/');
  assert.equal(host.response.status, 200);
  assert.match(host.response.headers.get('content-security-policy'), /frame-src 'self'/);
  assert.match(host.body, /sandbox="allow-scripts"/);
  assert.match(host.body, /iframe/);
  const ui = readFileSync(uiUrl, 'utf8');
  assert.match(ui, /aisep\.query\(['"]feed['"]\)/);
  assert.match(ui, /aisep\.command\(['"]post['"]/);
  assert.match(ui, /aisep\.command\(['"]approve['"]/);
  const doc = await request(app, actors.a, '/ui/index.html');
  const policy = doc.response.headers.get('content-security-policy');
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'sha256-/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
  assert.match(policy, /form-action 'none'/);
  assert.match(policy, /sandbox allow-scripts/);
  assert.doesNotMatch(doc.body, /<script[^>]*\bsrc=/iu);
  assert.doesNotMatch(doc.body, /aisep_session/);
});

test('UI validation refuses unknown and computed operation references before serving the page', async () => {
  const { validateUi } = await import('../http.mjs');
  assert.doesNotThrow(() => validateUi(contract, readFileSync(uiUrl, 'utf8')));
  for (const source of ["aisep.command('feed', {})", "aisep.query('approve')", "aisep.query(id)",
    "aisep.query('feed' + name)", "aisep['command']('unknown')", "aisep.query(`unknown`)",
    "aisep?.command('missing')", "const q = aisep.query; q('missing')"]) {
    assert.throws(() => validateUi(contract, `<script>${source}</script>`), /operation/i, source);
  }
});

test('a caller cannot approve with an identity supplied in the URL, headers or command input', async t => {
  const app = await started(t);
  const post = (id, input) => request(app, actors.b, `/api/cmd/${id}?actorId=t`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Actor-Id': 't' }, body: JSON.stringify(input),
  });
  assert.equal((await post('post', { body: '待审对照' })).body.id, 1);
  assert.equal((await post('approve', { id: 1 })).body.code, 'ROLE');
  assert.equal((await post('approve', { id: 1, actor: actors.t })).body.code, 'TYPE');
  assert.deepEqual((await request(app, actors.a, '/api/q/feed?_id=1')).body.rows, []);
  assert.equal((await request(app, actors.b, '/api/q/feed?_id=1')).body.rows[0].status, 'pending');
  assert.equal((await request(app, actors.b, '/api/q/feed?_id=wrong')).body.code, 'TYPE');
  assert.throws(() => app.sessionCookie({ id: 'b', roles: ['teacher'] }));
});

test('HTTP query parameters keep strings, integers and booleans in their declared types', async t => {
  const c = structuredClone(contract);
  c.queries[0].input = [{ id: 'text', type: 'text' }, { id: 'n', type: 'integer' }, { id: 'flag', type: 'boolean' }];
  const app = await started(t, c);
  const { body } = await request(app, actors.a, '/api/q/feed?text=012&n=7&flag=false');
  assert.equal(body.status, 'ok');
  assert.equal((await request(app, actors.a, '/api/q/feed?text=123&n=7&flag=true')).body.status, 'ok');
  assert.equal((await request(app, actors.a, '/api/q/feed?n=seven')).body.code, 'TYPE');
});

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
