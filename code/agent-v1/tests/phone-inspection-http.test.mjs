import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {request} from 'node:http';
import test from 'node:test';
import {createPhoneInspectionHttpServer} from '../server/cases/phone-inspection/http.mjs';
import {createPhoneInspectionService} from '../server/cases/phone-inspection/application-service.mjs';

const reviewer = {id: 'operator.synthetic-http', label: 'Synthetic operator', role: 'human'};
const failure = (code, message, extra = {}) => Object.assign(new Error(message), {code, ...extra});

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aisep-phone-http-'));
  const uiDir = path.join(directory, 'ui');
  const sharedUiDir = path.join(directory, 'shared');
  await mkdir(uiDir); await mkdir(sharedUiDir);
  await writeFile(path.join(uiDir, 'index.html'), '<!doctype html><title>Galaxy inspection</title>');
  await writeFile(path.join(uiDir, 'app.js'), 'export const connected = true;');
  await writeFile(path.join(sharedUiDir, 'design-tokens.css'), ':root{--se-accent:blue}');
  await writeFile(path.join(directory, 'private.json'), '{"secret":"private"}');
  let projection = null;
  const calls = [];
  const service = {
    capabilities: {checkIds: ['ecoatm.mechanical'], modelAvailable: true},
    async listInspections() { return projection ? [projection] : []; },
    async createInspection(input) {
      calls.push(['create', input]);
      projection = {inspectionId: 'GAL-HTTP-001', deviceId: input.deviceId, revision: 0, reviewStatus: 'missing'};
      return projection;
    },
    async getInspection({inspectionId}) {
      if (inspectionId !== projection?.inspectionId) throw failure('INSPECTION_NOT_FOUND', 'The inspection does not exist.');
      return projection;
    },
    async addImage(input) {
      calls.push(['image', input]);
      if (input.expectedRevision !== projection.revision) throw failure('STALE_REVIEW_REVISION', 'Reload the inspection.', {projection});
      projection = {...projection, revision: projection.revision + 1, reviewStatus: 'pending'};
      return projection;
    },
    async review(input, context) {
      calls.push(['review', input, context]);
      projection = {...projection, revision: projection.revision + 1, reviewStatus: 'confirmed'};
      return projection;
    },
    async exportReport(input) {
      calls.push(['report', input]);
      if (projection.reviewStatus !== 'confirmed') throw failure('FINAL_REPORT_BLOCKED', 'Human review is required.', {projection});
      return {projection, filename: 'revision-2.json'};
    },
    async readImage(input) { calls.push(['readImage', input]); return {bytes: Buffer.from([137, 80, 78, 71]), type: 'image/png', name: 'original.png'}; },
    async readReport(input) { calls.push(['readReport', input]); return {bytes: Buffer.from('{"reviewed":true}'), type: 'application/json', name: 'revision-2.json'}; },
  };
  const app = createPhoneInspectionHttpServer({service, reviewer, uiDir, sharedUiDir});
  await app.listen();
  t.after(async () => { await app.close(); await rm(directory, {recursive: true, force: true}); });
  const call = (route, options) => fetch(app.baseUrl + route, options);
  async function bootstrap() {
    const response = await call('/api/phone-inspection/session');
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const session = await response.json();
    return {cookie, session, response};
  }
  const mutate = (route, session, body, headers = {}) => call(route, {method: 'POST', headers: {
    'Content-Type': 'application/json', Cookie: session.cookie, 'X-CSRF-Token': session.session.csrfToken,
    Origin: app.baseUrl, ...headers,
  }, body: JSON.stringify(body)});
  return {app, call, bootstrap, mutate, calls, directory, service};
}

test('HTTP bootstrap creates a cookie-bound local operator session and exposes only public capabilities', async t => {
  const f = await fixture(t);
  const {session, response, cookie} = await f.bootstrap();
  assert.match(response.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(response.headers.get('set-cookie'), /SameSite=Strict/i);
  assert.match(session.csrfToken, /^[A-Za-z0-9_-]{32,}$/);
  assert.deepEqual(session.reviewer, {id: reviewer.id, label: reviewer.label});
  assert.deepEqual(session.capabilities, {checkIds: ['ecoatm.mechanical'], modelAvailable: true});
  const repeated = await f.call('/api/phone-inspection/session', {headers: {Cookie: cookie}});
  assert.equal((await repeated.json()).csrfToken, session.csrfToken);
});

test('inspection data requires a valid session, and mutations require its CSRF token', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  const anonymous = await f.call('/api/phone-inspection');
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error.code, 'SESSION_REQUIRED');
  const forged = await f.call('/api/phone-inspection', {headers: {Cookie: 'galaxy_inspection_session=forged'}});
  assert.equal(forged.status, 401);
  const missingToken = await f.mutate('/api/phone-inspection', session, {deviceId: 'GAL-DEVICE-001'}, {'X-CSRF-Token': ''});
  assert.equal(missingToken.status, 403);
  const wrongToken = await f.mutate('/api/phone-inspection', session, {deviceId: 'GAL-DEVICE-001'}, {'X-CSRF-Token': 'forged'});
  assert.equal(wrongToken.status, 403);
  assert.deepEqual(f.calls, []);
});

test('cross-site bootstrap and mutations are rejected before service calls', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  const bootstrap = await f.call('/api/phone-inspection/session', {headers: {Origin: 'https://unrelated.example'}});
  assert.equal(bootstrap.status, 403);
  const crossOrigin = await f.mutate('/api/phone-inspection', session, {deviceId: 'GAL-DEVICE-001'}, {Origin: 'https://unrelated.example'});
  assert.equal(crossOrigin.status, 403);
  const crossSite = await f.mutate('/api/phone-inspection', session, {deviceId: 'GAL-DEVICE-001'}, {'Sec-Fetch-Site': 'cross-site'});
  assert.equal(crossSite.status, 403);
  assert.deepEqual(f.calls, []);
});

test('an unrelated Host cannot bootstrap a session or read the application through DNS rebinding', async t => {
  const f = await fixture(t);
  for (const route of ['/api/phone-inspection/session', '/phone-inspection', '/ui/phone-inspection/app.js']) {
    const result = await new Promise((resolve, reject) => {
      const req = request(f.app.baseUrl + route, {headers: {Host: 'unrelated.example'}}, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, cookie: res.headers['set-cookie'], body: Buffer.concat(chunks).toString('utf8')}));
      });
      req.on('error', reject); req.end();
    });
    assert.equal(result.status, 403, route);
    assert.equal(result.cookie, undefined);
    assert.equal(JSON.parse(result.body).error.code, 'HOST_REJECTED');
  }
  assert.deepEqual(f.calls, []);
});

test('real HTTP flow forwards upload and review actions with server-owned reviewer context then exports', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  const created = await f.mutate('/api/phone-inspection', session, {deviceId: 'GAL-DEVICE-001'});
  assert.equal(created.status, 201);
  const initial = await created.json();
  const id = initial.inspectionId;
  const list = await f.call('/api/phone-inspection', {headers: {Cookie: session.cookie}});
  assert.deepEqual((await list.json()).inspections, [initial]);
  const image = {expectedRevision: 0, name: 'phone.png', type: 'image/png', dataUrl: 'data:image/png;base64,iVBORw==', note: 'Original operator note.', annotations: [{x: .5, y: .5, r: .1}], evidenceMode: 'replace'};
  assert.equal((await f.mutate(`/api/phone-inspection/${id}/images`, session, image)).status, 200);
  const review = {expectedRevision: 1, checkId: 'ecoatm.mechanical', expectedJudgmentId: 'judgment.1', decision: 'confirm', reason: 'The evidence was reviewed.'};
  assert.equal((await f.mutate(`/api/phone-inspection/${id}/reviews`, session, review)).status, 200);
  const report = await f.mutate(`/api/phone-inspection/${id}/report`, session, {expectedRevision: 2});
  assert.equal(report.status, 200);
  assert.equal((await report.json()).filename, 'revision-2.json');
  assert.deepEqual(f.calls[1], ['image', {inspectionId: id, ...image}]);
  assert.deepEqual(f.calls[2], ['review', {inspectionId: id, ...review}, {reviewer}]);
  assert.deepEqual(f.calls[3], ['report', {inspectionId: id, expectedRevision: 2}]);
});

test('unknown mutation fields and request-body reviewer identity are refused', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  await f.mutate('/api/phone-inspection', session, {deviceId: 'GAL-DEVICE-001'});
  for (const [route, body] of [
    ['/api/phone-inspection', {deviceId: 'GAL-DEVICE-002', trusted: true}],
    ['/api/phone-inspection/GAL-HTTP-001/reviews', {reviewer: {id: 'forged', role: 'human'}}],
    ['/api/phone-inspection/GAL-HTTP-001/images', {path: 'C:/private.png'}],
    ['/api/phone-inspection/GAL-HTTP-001/report', {expectedRevision: 0, confirmed: true}],
  ]) {
    const response = await f.mutate(route, session, body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'INPUT_INVALID');
  }
  assert.equal(f.calls.length, 1);
});

test('stale and blocked report errors retain their latest projection and never appear successful', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  await f.mutate('/api/phone-inspection', session, {deviceId: 'GAL-DEVICE-001'});
  const blocked = await f.mutate('/api/phone-inspection/GAL-HTTP-001/report', session, {expectedRevision: 0});
  assert.equal(blocked.status, 409);
  const blockedBody = await blocked.json();
  assert.equal(blockedBody.error.code, 'FINAL_REPORT_BLOCKED');
  assert.equal(blockedBody.projection.revision, 0);
  const stale = await f.mutate('/api/phone-inspection/GAL-HTTP-001/images', session,
    {expectedRevision: 99, name: 'phone.png', type: 'image/png', dataUrl: 'data:image/png;base64,iVBORw==', evidenceMode: 'replace'});
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, 'STALE_REVIEW_REVISION');
  const missing = await f.call('/api/phone-inspection/missing', {headers: {Cookie: session.cookie}});
  assert.equal(missing.status, 404);
});

test('image and report downloads remain session scoped and use safe binary response headers', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  const image = await f.call('/api/phone-inspection/GAL-HTTP-001/images/image.1', {headers: {Cookie: session.cookie}});
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from([137, 80, 78, 71]));
  const report = await f.call('/api/phone-inspection/GAL-HTTP-001/reports/revision-2.json', {headers: {Cookie: session.cookie}});
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-disposition'), /attachment; filename="revision-2.json"/);
  assert.deepEqual(await report.json(), {reviewed: true});
  assert.deepEqual(f.calls, [['readImage', {inspectionId: 'GAL-HTTP-001', imageId: 'image.1'}], ['readReport', {inspectionId: 'GAL-HTTP-001', filename: 'revision-2.json'}]]);
});

test('static hosting serves the case and shared styles without revealing arbitrary files', async t => {
  const f = await fixture(t);
  assert.match(await (await f.call('/phone-inspection')).text(), /Galaxy inspection/);
  assert.match(await (await f.call('/')).text(), /Galaxy inspection/);
  assert.match(await (await f.call('/ui/phone-inspection/app.js')).text(), /connected/);
  assert.match(await (await f.call('/ui/shared/design-tokens.css')).text(), /se-accent/);
  for (const route of ['/private.json', '/ui/phone-inspection/private.json', '/ui/phone-inspection/%2e%2e%2fprivate.json', '/ui/shared/%2e%2e%5cprivate.json']) {
    const response = await f.call(route);
    assert.equal(response.status, 404, route);
    assert.doesNotMatch(await response.text(), /"secret"/);
  }
});

test('oversized and malformed JSON requests are rejected without entering the service', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  const headers = {'Content-Type': 'application/json', Cookie: session.cookie, 'X-CSRF-Token': session.session.csrfToken};
  const malformed = await f.call('/api/phone-inspection', {method: 'POST', headers, body: '{'});
  assert.equal(malformed.status, 400);
  const oversized = await f.call('/api/phone-inspection', {method: 'POST', headers, body: JSON.stringify({deviceId: 'x'.repeat(12 * 1024 * 1024)})});
  assert.equal(oversized.status, 413);
  assert.deepEqual(f.calls, []);
});

test('an oversized streamed body receives a structured 413 response while the input is drained', async t => {
  const f = await fixture(t), session = await f.bootstrap();
  const result = await new Promise((resolve, reject) => {
    const req = request(f.app.baseUrl + '/api/phone-inspection', {method: 'POST', headers: {
      'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked',
      Cookie: session.cookie, 'X-CSRF-Token': session.session.csrfToken,
    }}, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({status: res.statusCode, body: Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error', reject);
    req.write('{"deviceId":"');
    req.write('x'.repeat(8 * 1024 * 1024));
    req.end('x'.repeat(5 * 1024 * 1024) + '"}');
  });
  assert.equal(result.status, 413);
  assert.equal(JSON.parse(result.body).error.code, 'BODY_TOO_LARGE');
  assert.deepEqual(f.calls, []);
});

test('only a configured human reviewer and a loopback listen address are accepted', async t => {
  assert.throws(() => createPhoneInspectionHttpServer({service: {}, reviewer: {id: 'model', role: 'model'}}), /human reviewer/i);
  const f = await fixture(t);
  const other = createPhoneInspectionHttpServer({service: f.service, reviewer});
  await assert.rejects(other.listen({host: '0.0.0.0'}), /loopback/i);
  await other.close();
});

test('the real persisted case service registers and reopens an authenticated inspection through HTTP without model execution', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'aisep-phone-real-http-'));
  const service = await createPhoneInspectionService({dataRoot});
  const app = createPhoneInspectionHttpServer({service, reviewer});
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataRoot, {recursive: true, force: true}); });
  const bootstrap = await fetch(app.baseUrl + '/api/phone-inspection/session');
  const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
  const session = await bootstrap.json();
  const created = await fetch(app.baseUrl + '/api/phone-inspection', {method: 'POST', headers: {
    'Content-Type': 'application/json', Cookie: cookie, Origin: app.baseUrl, 'X-CSRF-Token': session.csrfToken,
  }, body: JSON.stringify({deviceId: 'GAL-HTTP-PERSISTED-001'})});
  assert.equal(created.status, 201);
  const current = await created.json();
  assert.equal(current.deviceId, 'GAL-HTTP-PERSISTED-001');
  assert.equal(current.revision, 0);
  assert.equal(current.report.ok, false);
  assert.deepEqual(current.report.missingCheckIds, ['ecoatm.mechanical']);
  const list = await fetch(app.baseUrl + '/api/phone-inspection', {headers: {Cookie: cookie}});
  assert.equal((await list.json()).inspections[0].inspectionId, current.inspectionId);
  const read = await fetch(app.baseUrl + '/api/phone-inspection/' + current.inspectionId, {headers: {Cookie: cookie}});
  assert.deepEqual(await read.json(), current);
  const reopened = await createPhoneInspectionService({dataRoot});
  assert.deepEqual(await reopened.getInspection({inspectionId: current.inspectionId}), current);
});
