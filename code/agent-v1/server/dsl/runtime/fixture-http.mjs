import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {validateConvertRequest} from '../commands.mjs';
import {fixtureUiHtml} from '../ui/quotation-ui.mjs';

const COOKIE_NAME = 'aisep_fixture';
const MAX_BODY = 1024 * 1024;
function boundaryResult(code, message) {
  return {status: 'blocked', diagnostics: [{code, severity: 'error', category: 'invalid', objectId: 'quote.convert', path: '', sourceRefs: [], relatedIds: [], message}]};
}
function send(response, status, result, extraHeaders = {}) {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders});
  response.end(JSON.stringify(result));
}
function cookieValue(header) {
  for (const part of (header ?? '').split(';')) {
    const equal = part.indexOf('=');
    if (equal >= 0 && part.slice(0, equal).trim() === COOKIE_NAME) return part.slice(equal + 1).trim();
  }
  return null;
}
async function readJson(request) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) throw new Error('RESOURCE_LIMIT');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** No mint, import, reset, acceptance-update or generic-write HTTP route exists. */
export async function startFixtureServer({runtime, runId, uiHtml = fixtureUiHtml, port = 0, host = '127.0.0.1'}) {
  if (typeof runId !== 'string' || !runId || typeof uiHtml !== 'string') throw new TypeError('Trusted runId and uiHtml are required.');
  const sessions = new Map();
  const runPrefix = Buffer.from(runId).toString('base64url') + '.';
  let origin;
  const server = http.createServer(async (request, response) => {
    try {
      const path = new URL(request.url, origin).pathname;
      if (path === '/') {
        if (request.method !== 'GET' && request.method !== 'HEAD') return send(response, 405, boundaryResult('INPUT_INVALID', 'Method not allowed.'), {Allow: 'GET, HEAD'});
        const config = JSON.stringify({runId, quoteIds: runtime.initialQuoteIds()}).replace(/</g, '\\u003c');
        const page = uiHtml.replaceAll('__AISEP_FIXTURE_BOOT__', config);
        response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"});
        return response.end(request.method === 'HEAD' ? '' : page);
      }
      const quoteMatch = /^\/api\/quotes\/([^/]+)$/.exec(path);
      const orderMatch = /^\/api\/orders\/([^/]+)$/.exec(path);
      const commandRoute = path === '/api/commands';
      if (!commandRoute && !quoteMatch && !orderMatch) return send(response, 404, boundaryResult('INPUT_INVALID', 'Route not found.'));
      const allowedMethod = commandRoute ? 'POST' : 'GET';
      if (request.method !== allowedMethod) return send(response, 405, boundaryResult('INPUT_INVALID', 'Method not allowed.'), {Allow: allowedMethod});
      const token = cookieValue(request.headers.cookie);
      if (token && !token.startsWith(runPrefix)) return send(response, 403, boundaryResult('INPUT_INVALID', 'The session belongs to another run.'));
      const session = token && sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) return send(response, 401, boundaryResult('INPUT_INVALID', 'A current trusted fixture session is required.'));
      if (session.runId !== runId) return send(response, 403, boundaryResult('INPUT_INVALID', 'The session belongs to another run.'));
      if (!commandRoute) {
        let recordId;
        try { recordId = decodeURIComponent((quoteMatch ?? orderMatch)[1]); }
        catch { return send(response, 404, boundaryResult('INPUT_INVALID', 'Object not found.')); }
        const record = quoteMatch ? runtime.queryQuote(recordId, session.actor) : runtime.queryOrder(recordId, session.actor);
        return record ? send(response, 200, record, {'X-Aisep-Revision': String(runtime.revision())}) : send(response, 404, boundaryResult('INPUT_INVALID', 'Object not found.'));
      }
      if (request.headers.origin !== origin || request.headers['x-aisep-run-id'] !== runId) return send(response, 403, boundaryResult('INPUT_INVALID', 'Origin and run identity must match.'));
      let body;
      try { body = await readJson(request); }
      catch (error) { return send(response, 400, boundaryResult(error.message === 'RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'INPUT_INVALID', 'Invalid command JSON.')); }
      const diagnostics = validateConvertRequest(body);
      if (diagnostics.length) return send(response, 400, {status: 'blocked', diagnostics});
      const result = await runtime.execute(body, session.actor);
      const status = result.status === 'succeeded' ? 200 : result.status === 'denied' ? 409 : result.status === 'failed' ? 500 : result.diagnostics.some(d => d.code === 'REVISION_CONFLICT') ? 409 : 422;
      return send(response, status, result);
    } catch { if (!response.headersSent) send(response, 500, {status: 'failed', errorCode: 'HTTP_FAILED'}); else response.end(); }
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, host, resolve);});
  const address = server.address();
  origin = `http://${host.includes(':') ? '[' + host + ']' : host}:${address.port}`;
  return {
    server, url: origin,
    close: () => new Promise((resolve, reject) => { sessions.clear(); server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }),
    mintSession(actor, {ttlMs = 3600000} = {}) {
      const trustedActor = runtime.resolveActor(actor);
      if (!trustedActor) throw new TypeError('Unknown fixture actor.');
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 0 || ttlMs > 86400000) throw new TypeError('Invalid fixture session lifetime.');
      const token = runPrefix + randomBytes(32).toString('base64url');
      sessions.set(token, {runId, actor: trustedActor, expiresAt: Date.now() + ttlMs});
      return {cookie: `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict`, name: COOKIE_NAME, value: token, runId, actorId: trustedActor.id};
    },
  };
}
