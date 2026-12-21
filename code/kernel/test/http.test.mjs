import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { actors, contract, started, uiUrl } from './http-fixture.mjs';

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

test('the prototype alone gets the reference CSS before its own styles, with CSP hashes for every style', async t => {
  const reference = readFileSync(new URL('../../docs/ui/reference/aisep-base.css', import.meta.url));
  const base = reference.toString().replaceAll('\r\n', '\n');
  const app = await started(t);
  const doc = await request(app, actors.a, '/ui/index.html');
  const head = doc.body.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)[1];
  const styles = [...head.matchAll(/<style>([\s\S]*?)<\/style>/gi)].map(m => m[1]);
  assert.equal(styles.length, 3);
  assert.match(styles[1], /\[hidden\].*display:\s*none/);
  assert.ok(styles[0] === base);
  assert.ok(readFileSync(new URL('../client/aisep-base.css', import.meta.url)).equals(reference));
  assert.ok(readFileSync(uiUrl, 'utf8').replaceAll('\r\n', '\n').includes(`<style>${styles[2]}</style>`));
  const policy = doc.response.headers.get('content-security-policy');
  const hashes = styles.map(css => `'sha256-${createHash('sha256').update(css).digest('base64')}'`);
  assert.equal(policy.match(/style-src ([^;]+)/)[1], hashes.join(' '));
  assert.doesNotMatch(doc.body, /<link\b/i);
  assert.ok(!(await request(app, actors.a, '/')).body.includes(base));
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
