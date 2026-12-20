import http from 'node:http';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {readFile, realpath, stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const agentRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const apiRoot = '/api/phone-inspection';
const cookieName = 'galaxy_inspection_session';
const bodyLimit = 12 * 1024 * 1024;
const sessionLifetime = 8 * 60 * 60 * 1000;
const mimeTypes = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'};
const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const opaque = () => randomBytes(32).toString('base64url');
const validPart = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(value) && value !== '..';
const contained = (root, file) => file.startsWith(root + path.sep);

function sendJson(res, status, value) {
  const bytes = Buffer.from(JSON.stringify(value) + '\n');
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  res.end(bytes);
}

async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) throw fail(400, 'INPUT_INVALID', 'Use an application/json request body.');
  if (Number(req.headers['content-length']) > bodyLimit) { req.resume(); throw fail(413, 'BODY_TOO_LARGE', 'The request body exceeds 12 MiB.'); }
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > bodyLimit) { req.resume(); throw fail(413, 'BODY_TOO_LARGE', 'The request body exceeds 12 MiB.'); }
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw fail(400, 'INPUT_INVALID', 'The request body must contain valid JSON.'); }
  if (!plain(value)) throw fail(400, 'INPUT_INVALID', 'The request body must be a JSON object.');
  return value;
}

function fields(body, allowed) {
  if (Object.keys(body).some(key => !allowed.includes(key))) throw fail(400, 'INPUT_INVALID', 'The request contains an unsupported field.');
  return body;
}

function statusFor(error) {
  const code = String(error.code ?? 'INTERNAL_ERROR');
  if (/STALE|BUSY|CONFLICT|FINAL_REPORT_BLOCKED|SESSION_EXISTS|JUDGMENT_INVALIDATED|REVIEW_ALREADY_SETTLED/.test(code)) return 409;
  if (/NOT_FOUND|MISSING/.test(code)) return 404;
  if (Number.isInteger(error.status) && error.status >= 400 && error.status < 600) return error.status;
  if (/INVALID|REQUIRED|UNSUPPORTED|REJECTED|TOO_LARGE|UNREVIEWED/.test(code)) return 400;
  return 500;
}

/** A local operator session supplies reviewer identity; request bodies never do. */
export function createPhoneInspectionHttpServer({service, reviewer, uiDir = path.join(agentRoot, 'ui/phone-inspection'), sharedUiDir = path.join(agentRoot, 'ui/shared')} = {}) {
  if (!reviewer || reviewer.role !== 'human' || typeof reviewer.id !== 'string' || !reviewer.id.trim()) throw new Error('A server-configured human reviewer is required.');
  if (!service || typeof service !== 'object') throw new Error('A phone inspection application service is required.');
  const identity = Object.freeze({id: reviewer.id, ...(typeof reviewer.label === 'string' ? {label: reviewer.label} : {}), role: 'human'});
  const uiRoot = path.resolve(uiDir), sharedRoot = path.resolve(sharedUiDir);
  const sessions = new Map();
  let baseUrl = '';

  function checkOrigin(req) {
    if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin !== undefined && req.headers.origin !== baseUrl)) {
      throw fail(403, 'ORIGIN_REJECTED', 'This request must originate from the inspection application.');
    }
  }

  function findSession(req) {
    const cookies = String(req.headers.cookie ?? '').split(';').map(value => value.trim());
    const values = cookies.filter(value => value.startsWith(cookieName + '='));
    if (values.length !== 1) return null;
    const id = values[0].slice(cookieName.length + 1);
    const session = sessions.get(id);
    if (!session || session.expiresAt <= Date.now()) { sessions.delete(id); return null; }
    return session;
  }

  function authorize(req) {
    const session = findSession(req);
    if (!session) throw fail(401, 'SESSION_REQUIRED', 'Open an inspection application session first.');
    if (!['GET', 'HEAD'].includes(req.method)) {
      const supplied = Buffer.from(String(req.headers['x-csrf-token'] ?? ''));
      const expected = Buffer.from(session.csrfToken);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw fail(403, 'CSRF_REJECTED', 'A valid session CSRF token is required.');
    }
    return session;
  }

  async function serveFile(res, root, relative) {
    const extension = path.extname(relative).toLowerCase();
    if (!mimeTypes[extension] || (root === sharedRoot && extension === '.html')) throw fail(404, 'NOT_FOUND', 'The asset does not exist.');
    const resolved = path.resolve(root, relative);
    if (!contained(root, resolved)) throw fail(404, 'NOT_FOUND', 'The asset does not exist.');
    let target;
    try {
      const actualRoot = await realpath(root);
      target = await realpath(resolved);
      if (!contained(actualRoot, target) || !(await stat(target)).isFile()) throw new Error('outside');
    } catch { throw fail(404, 'NOT_FOUND', 'The asset does not exist.'); }
    const bytes = await readFile(target);
    res.writeHead(200, {'Content-Type': mimeTypes[extension], 'Content-Length': bytes.length,
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin'});
    res.end(bytes);
  }

  function sendBinary(res, value, {download = false} = {}) {
    if (!value || !(value.bytes instanceof Uint8Array) || typeof value.type !== 'string') throw fail(500, 'ASSET_INVALID', 'The saved asset could not be read.');
    const name = /^[A-Za-z0-9._-]{1,180}$/.test(value.name ?? '') ? value.name : download ? 'inspection-report.json' : 'inspection-image';
    const headers = {'Content-Type': value.type, 'Content-Length': value.bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};
    if (download) headers['Content-Disposition'] = `attachment; filename="${name}"`;
    res.writeHead(200, headers); res.end(value.bytes);
  }

  async function route(req, res) {
    if (!baseUrl || req.headers.host !== new URL(baseUrl).host) throw fail(403, 'HOST_REJECTED', 'Use the inspection server\'s exact local address.');
    const rawPath = String(req.url ?? '').split('?')[0];
    if (/\\|%(?:2e|2f|5c|00)/i.test(rawPath)) throw fail(404, 'NOT_FOUND', 'The route does not exist.');
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, baseUrl).pathname); }
    catch { throw fail(404, 'NOT_FOUND', 'The route does not exist.'); }
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET') throw fail(405, 'METHOD_NOT_ALLOWED', 'This route only supports GET.');
      if (['/', '/phone-inspection', '/phone-inspection/'].includes(pathname)) return serveFile(res, uiRoot, 'index.html');
      for (const [prefix, root] of [['/ui/phone-inspection/', uiRoot], ['/ui/shared/', sharedRoot]]) {
        if (pathname.startsWith(prefix)) return serveFile(res, root, pathname.slice(prefix.length));
      }
      throw fail(404, 'NOT_FOUND', 'The route does not exist.');
    }
    checkOrigin(req);
    if (pathname === apiRoot + '/session') {
      if (req.method !== 'GET') throw fail(405, 'METHOD_NOT_ALLOWED', 'The session route only supports GET.');
      let session = findSession(req);
      if (!session) {
        for (const [id, value] of sessions) if (value.expiresAt <= Date.now()) sessions.delete(id);
        if (sessions.size >= 64) throw fail(503, 'SESSION_LIMIT', 'Too many local browser sessions are open.');
        const id = opaque();
        session = {csrfToken: opaque(), expiresAt: Date.now() + sessionLifetime};
        sessions.set(id, session);
        res.setHeader('Set-Cookie', `${cookieName}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionLifetime / 1000}`);
      }
      const capabilities = service.capabilities ?? {};
      return sendJson(res, 200, {csrfToken: session.csrfToken, reviewer: {id: identity.id, label: identity.label ?? identity.id},
        capabilities: {checkIds: ['ecoatm.mechanical'], modelAvailable: capabilities.modelAvailable === true}});
    }
    authorize(req);
    if (pathname !== apiRoot && !pathname.startsWith(apiRoot + '/')) throw fail(404, 'NOT_FOUND', 'The route does not exist.');
    const parts = pathname.slice(apiRoot.length).split('/').filter(Boolean);
    if (!parts.length) {
      if (req.method === 'GET') return sendJson(res, 200, {inspections: await service.listInspections()});
      if (req.method === 'POST') {
        const body = fields(await readBody(req), ['deviceId']);
        return sendJson(res, 201, await service.createInspection(body));
      }
      throw fail(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST for inspections.');
    }
    const inspectionId = parts[0];
    if (!parts.every(validPart)) throw fail(404, 'NOT_FOUND', 'The route does not exist.');
    if (parts.length === 1 && req.method === 'GET') return sendJson(res, 200, await service.getInspection({inspectionId}));
    if (parts.length === 3 && req.method === 'GET') {
      if (parts[1] === 'images') return sendBinary(res, await service.readImage({inspectionId, imageId: parts[2]}));
      if (parts[1] === 'reports') return sendBinary(res, await service.readReport({inspectionId, filename: parts[2]}), {download: true});
    }
    if (parts.length === 2 && ['images', 'reviews', 'report'].includes(parts[1])) {
      if (req.method !== 'POST') throw fail(405, 'METHOD_NOT_ALLOWED', 'This operation requires POST.');
      const allowed = {
        images: ['expectedRevision', 'name', 'type', 'dataUrl', 'note', 'annotations', 'evidenceMode'],
        reviews: ['expectedRevision', 'checkId', 'expectedJudgmentId', 'decision', 'reason', 'amendedJudgment'],
        report: ['expectedRevision'],
      };
      const body = fields(await readBody(req), allowed[parts[1]]);
      const input = {inspectionId, ...body};
      const value = parts[1] === 'images' ? await service.addImage(input)
        : parts[1] === 'reviews' ? await service.review(input, {reviewer: identity}) : await service.exportReport(input);
      return sendJson(res, 200, value);
    }
    throw fail(404, 'NOT_FOUND', 'The route does not exist.');
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch(error => {
      if (res.headersSent) { res.end(); return; }
      const status = statusFor(error);
      sendJson(res, status, {error: {code: status === 500 ? 'INTERNAL_ERROR' : error.code ?? 'REQUEST_FAILED',
        message: status === 500 ? 'The inspection request could not be completed.' : error.message},
      ...(error.projection === undefined ? {} : {projection: error.projection})});
    });
  });
  server.requestTimeout = 180000;
  server.headersTimeout = 30000;
  const app = {
    server,
    async listen({port = 0, host = '127.0.0.1'} = {}) {
      if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('The inspection server requires a loopback listen address.');
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('The listen port must be an integer from 0 to 65535.');
      if (server.listening) return server.address().port;
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => { server.removeListener('error', reject); resolve(); });
      });
      const address = server.address();
      baseUrl = `http://${host === '::1' ? '[::1]' : host}:${address.port}`;
      return address.port;
    },
    async close() {
      sessions.clear();
      if (!server.listening) return;
      await new Promise((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeIdleConnections(); });
      baseUrl = '';
    },
    get baseUrl() { return baseUrl; },
  };
  return app;
}
