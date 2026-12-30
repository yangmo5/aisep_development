import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { json as readJson } from 'node:stream/consumers';
import { isDeepStrictEqual } from 'node:util';
import { prototypeHtml, policies } from './client/page.mjs';
import { send, queryArgs } from './client/protocol.mjs';
export { send, queryArgs } from './client/protocol.mjs';
export { validateUi } from './ui-check.mjs';
import { openKernel } from './runtime/runtime.mjs';

const asset = name => readFileSync(new URL(`./client/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const hostPolicy = "default-src 'none'; frame-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const htmlType = 'text/html; charset=utf-8';
const jsType = 'text/javascript; charset=utf-8';

export function prototypePage(html, client = asset('aisep-client.js'), extension = '') {
  const source = html.replaceAll('\r\n', '\n');
  const ui = prototypeHtml(source, `<script>${client}</script>${extension}`);
  const { scripts, styles } = policies(ui);
  const framePolicy = `default-src 'none'; script-src ${scripts}; style-src ${styles || "'none'"}; sandbox allow-scripts; frame-ancestors 'self'; form-action 'none'; base-uri 'none'`;
  return [ui, htmlType, framePolicy];
}

function pages(uiFile) {
  const client = asset('aisep-client.js');
  return new Map([
    ['/', [asset('host.html'), htmlType, hostPolicy]],
    ['/ui/index.html', prototypePage(readFileSync(uiFile, 'utf8'), client)],
    ['/client/aisep-client.js', [client, jsType]],
    ['/client/host.js', [asset('host.js'), jsType]],
    ['/client/host.css', [asset('host.css'), 'text/css; charset=utf-8']],
  ]);
}

function fail(response, status, code) { send(response, status, { error: { code } }); }

// Only the trusted host receives sessionCookie. No HTTP route issues an identity.
export function createKernelHttp({ contract, filename, uiFile, actors = {}, now, externDir }) {
  const files = pages(uiFile);
  const kernel = openKernel(contract, { filename, now, externDir });
  const sessions = new Map();
  const identities = new Map();
  for (const actor of Object.values(structuredClone(actors))) {
    const token = randomBytes(24).toString('base64url');
    identities.set(actor.id, token);
    sessions.set(token, actor);
  }
  function sessionCookie(actor) {
    const token = identities.get(actor?.id);
    if (!token || !isDeepStrictEqual(actor, sessions.get(token))) throw new Error('Unknown actor');
    return `aisep_session=${token}`;
  }
  async function route(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    const file = files.get(pathname);
    if (file && req.method === 'GET') return send(res, 200, ...file);
    if (!pathname.startsWith('/api/')) return fail(res, 404, 'NOT_FOUND');
    const token = /(?:^|;\s*)aisep_session=([\w-]+)(?:;|$)/u.exec(req.headers.cookie ?? '')?.[1];
    const actor = sessions.get(token);
    if (!actor) return fail(res, 401, 'SESSION_REQUIRED');
    if (req.method === 'GET' && pathname === '/api/caps') return send(res, 200, { ...kernel.caps(actor), roles: Array.isArray(actor.roles) ? [...actor.roles] : [] });
    const match = /^\/api\/(q|cmd)\/([A-Za-z][A-Za-z0-9_]*)$/u.exec(pathname);
    if (!match) return fail(res, 404, 'NOT_FOUND');
    const [, kind, id] = match;
    let result;
    if (kind === 'q' && req.method === 'GET') {
      const args = queryArgs(contract.queries.find(q => q.id === id), searchParams);
      result = kernel.query(id, actor, args.input, { id: args.id });
    } else if (kind === 'cmd' && req.method === 'POST') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(res, 415, 'JSON_REQUIRED');
      let input;
      try { input = await readJson(req); }
      catch { return fail(res, 400, 'INVALID_JSON'); }
      result = kernel.command(id, actor, input, { idempotencyKey: req.headers['idempotency-key'] });
    } else return fail(res, 405, 'METHOD');
    const statuses = { ok: 200, denied: 403, invalid: 400, error: 500 };
    send(res, statuses[result.status], result);
  }
  const server = createServer((req, res) => route(req, res).catch(() => fail(res, 500, 'INTERNAL_ERROR')));
  return {
    sessionCookie,
    listen(port = 0) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
      });
    },
    url() { return `http://127.0.0.1:${server.address().port}`; },
    async close() {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      sessions.clear();
      kernel.close();
    },
  };
}
