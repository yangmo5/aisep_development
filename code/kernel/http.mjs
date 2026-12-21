import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { json as readJson } from 'node:stream/consumers';
import { isDeepStrictEqual } from 'node:util';
import { Script } from 'node:vm';
import { openKernel } from './runtime/runtime.mjs';

const asset = name => readFileSync(new URL(`./client/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const hostPolicy = "default-src 'none'; frame-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const hash = source => `'sha256-${createHash('sha256').update(source).digest('base64')}'`;
const jsonType = 'application/json; charset=utf-8';
const htmlType = 'text/html; charset=utf-8';
const jsType = 'text/javascript; charset=utf-8';

// Static authoring checks for inline pages. The browser also verifies the actual
// record under test, and the server authorizes every operation independently.
function checkRecords(html) {
  const elements = new Map();
  const mark = (name, attribute) => {
    if (!elements.has(name)) elements.set(name, new Set());
    elements.get(name).add(attribute.toLowerCase());
  };
  for (const [, name, key] of html.matchAll(/([\w$]+)\.dataset\.aisep(Entity|Id)\s*=/gu)) mark(name, key);
  for (const [, name, key] of html.matchAll(/([\w$]+)\.setAttribute\(\s*['"]data-aisep-(entity|id)['"]\s*,/gu)) mark(name, key);
  for (const tag of html.matchAll(/<[a-z][^<>]*\sdata-aisep-(?:entity|id)\s*=[^<>]*>/giu)) {
    for (const [, key] of tag[0].matchAll(/\sdata-aisep-(entity|id)\s*=/giu)) mark(tag.index, key);
  }
  if (!elements.size || [...elements.values()].some(keys => keys.size !== 2)) {
    throw new TypeError('Expected both data-aisep-entity and data-aisep-id on the same record element');
  }
}

// Match only the API value itself. A member access or invocation must still pass the call checks.
function checksPresence(before, after) {
  const end = /^(?:$|[);,}:]|&&|\|\||\?(?![.?])|[!=]==?)/u;
  if (/(?:\btypeof|!|(?<![\w$.])Boolean)\s*\($/u.test(before) && after.startsWith(')')) {
    return end.test(after.slice(1).trimStart());
  }
  if (/^[!=]==?\s*(?:null|undefined)\b/u.test(after)) return true;
  if (!end.test(after)) return false;
  if (/(?:\btypeof|!|\b(?:null|undefined)\s*[!=]==?)$/u.test(before)) return true;
  // The left operand of && and the test of a conditional only use truthiness.
  if (/^(?:&&|\?(?![.?]))/u.test(after)) return true;
  return /^(?:\)|\|\|)/u.test(after) && /\b(?:if|while)\s*\(\s*(?:[^(){};]*(?:&&|\|\|)\s*)?$/u.test(before);
}

export function validateUi(contract, html) {
  if (typeof html !== 'string' || /<link\b|<[a-z][^>]*\s(?:src|on\w+)\s*=/iu.test(html)) {
    throw new TypeError('Expected self-contained HTML');
  }
  const used = new Set();
  for (const [, attrs, source] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/giu)) {
    if (/\bsrc\s*=/iu.test(attrs)) throw new TypeError('Expected inline script');
    if (/\[\s*['"`]aisep['"`]\s*\]/u.test(source)) throw new TypeError('Expected a direct UI operation');
    // Skip strings and comments so a sample or a commented call cannot satisfy the check.
    const tokens = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\baisep\b/gu;
    for (const match of source.matchAll(tokens)) {
      if (match[0] !== 'aisep') {
        if (match[0].startsWith('`') && /\$\{[^}]*\baisep\b/u.test(match[0])) throw new TypeError('Use a direct UI operation outside a template');
        continue;
      }
      const before = source.slice(0, match.index).trimEnd().replace(/(?<![\w$])window\s*\.$/u, '').trimEnd();
      if (before.endsWith('.')) throw new TypeError('Expected a direct UI operation');
      const tail = source.slice(match.index + match[0].length).trimStart();
      if (checksPresence(before, tail)) continue;
      if (/^\.\s*(caps|onChange)\s*\(/u.test(tail)) continue;
      const call = tail.match(/^\.\s*(query|command)\s*\(\s*(['"])([A-Za-z][A-Za-z0-9_]*)\2\s*[,)]/u);
      if (!call || !contract[call[1] === 'query' ? 'queries' : 'commands'].some(op => op.id === call[3])) {
        throw new TypeError('Unknown or dynamic UI operation');
      }
      used.add(call[1]);
    }
    new Script(source); // Syntax only. Never evaluate generated code in this process.
  }
  if (!/<head\b[^>]*>/iu.test(html)) throw new TypeError('Expected a head for the client');
  if ((contract.queries.length && !used.has('query')) || (contract.commands.length && !used.has('command'))) {
    throw new TypeError('Missing literal UI operation');
  }
  if (contract.queries.length) checkRecords(html);
}

function pages(contract, uiFile) {
  const client = asset('aisep-client.js');
  const source = readFileSync(uiFile, 'utf8').replaceAll('\r\n', '\n');
  validateUi(contract, source);
  const ui = source.replace(/<head\b[^>]*>/iu, tag => `${tag}<script>${client}</script>`);
  const hashes = re => [...ui.matchAll(re)].map(match => hash(match[1])).join(' ');
  const scripts = hashes(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/giu);
  const styles = hashes(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/giu);
  const framePolicy = `default-src 'none'; script-src ${scripts}; style-src ${styles || "'none'"}; sandbox allow-scripts; frame-ancestors 'self'; form-action 'none'; base-uri 'none'`;
  return new Map([
    ['/', [asset('host.html'), htmlType, hostPolicy]],
    ['/ui/index.html', [ui, htmlType, framePolicy]],
    ['/client/aisep-client.js', [client, jsType]],
    ['/client/host.js', [asset('host.js'), jsType]],
    ['/client/host.css', [asset('host.css'), 'text/css; charset=utf-8']],
  ]);
}

function send(response, status, value, type = jsonType, policy = "default-src 'none'") {
  response.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': policy, 'Referrer-Policy': 'no-referrer',
  });
  response.end(type === jsonType ? JSON.stringify(value) : value);
}
function fail(response, status, code) { send(response, status, { error: { code } }); }
function queryArgs(q, params) {
  const input = Object.create(null);
  let id;
  for (const [key, value] of params) {
    const field = q?.input?.find(f => f.id === key);
    if (key === '_id' || (key === 'id' && !field)) {
      id = id === undefined && /^\d+$/u.test(value) ? Number(value) : NaN;
    } else if (key !== 'actorId' || field) {
      if (field?.type === 'boolean' && ['true', 'false'].includes(value)) input[key] = value === 'true';
      else if (field && (field.type === 'integer' || field.type.startsWith('ref(')) && /^-?\d+$/u.test(value)) input[key] = Number(value);
      else input[key] = value;
    }
  }
  return { input, id };
}

// Only the trusted host receives sessionCookie. No HTTP route issues an identity.
export function createKernelHttp({ contract, filename, uiFile, actors = {}, now, externDir }) {
  const files = pages(contract, uiFile);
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
    if (req.method === 'GET' && pathname === '/api/caps') return send(res, 200, kernel.caps(actor));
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
