import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { renderPresentationHtml } from '../render/index.mjs';
import { createKernelHttp } from '../http.mjs';
import { exportApplication } from '../export/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { startTrial } from '../gen/change.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { validateUi } from '../ui-check.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const scratch = tmpdir();
const evidence = mkdtempSync(join(tmpdir(), 'aisep-g6-visibility-evidence-'));
const people = {
  operator: { id: 'operator-a', roles: ['operator'] },
  observer: { id: 'observer-b', roles: ['observer'] },
  hybrid: { id: 'hybrid-c', roles: ['operator', 'observer'] },
  viewer: { id: 'viewer-d', roles: ['viewer'] },
};
const contract = {
  version: 'rdl-k/1', roles: ['operator', 'observer', 'viewer'],
  sources: [{ id: 'request', text: 'Two roles can write and all roles can read.' }],
  entities: [{ id: 'entry', fields: [{ id: 'value', type: 'integer', required: true }] }],
  commands: [
    { id: 'start', roles: ['operator', 'observer'], sources: ['request'], input: [], guard: true,
      effects: [{ op: 'insert', entity: 'entry', set: { value: 7 } }], modifies: ['entry.value'], ensures: [] },
    { id: 'update', roles: ['operator', 'observer'], sources: ['request'],
      input: [{ id: 'id', type: 'ref(entry)', required: true }], target: { entity: 'entry', by: 'id' }, guard: true,
      effects: [{ op: 'update', entity: 'entry', set: { value: 8 } }], modifies: ['entry.value'], ensures: [] },
  ],
  queries: [{ id: 'list', roles: ['operator', 'observer', 'viewer'], sources: ['request'], entity: 'entry',
    input: [], where: true, fields: ['_id', 'value'] }],
  invariants: [], scenarios: [], gaps: [],
};
const presentation = { version: 'aisep-p/1', navigation: 'top-tabs', views: [
  { id: 'home', title: 'Workspace', root: { id: 'root', type: 'stack', children: [
    { id: 'restricted', type: 'button', command: 'start', label: 'Observer entry', visibleTo: ['observer'] },
    { id: 'malformed', type: 'button', command: 'start', label: 'Malformed restriction', visibleTo: 'observer' },
    { id: 'contentModal', type: 'modal', title: 'Restricted content', triggerLabel: 'Restricted content', content: {
      id: 'contentParent', type: 'stack', children: [
        { id: 'contentAction', type: 'button', command: 'start', label: 'Private content action', visibleTo: ['observer'] },
      ],
    } },
    { id: 'ancestor', type: 'card', title: 'Observer area', visibleTo: ['observer'], children: [
      { id: 'nested', type: 'button', command: 'start', label: 'Nested entry' },
    ] },
    { id: 'restrictedParent', type: 'stack', visibleTo: ['observer'], children: [
      { id: 'restrictedModal', type: 'modal', title: 'Observer create', triggerLabel: 'Observer create',
        content: { id: 'createForm', type: 'form', command: 'start', submitLabel: 'Create' } },
      { id: 'restrictedEditCard', type: 'card', title: 'Observer edit', children: [
        { id: 'editForm', type: 'form', command: 'update', submitLabel: 'Update' },
      ] },
    ] },
    { id: 'multiParent', type: 'stack', visibleTo: ['operator'], children: [
      { id: 'multiChild', type: 'button', command: 'start', label: 'Both roles entry', visibleTo: ['observer'] },
    ] },
    { id: 'shared', type: 'button', command: 'start', label: 'Shared entry', visibleTo: ['operator', 'observer'] },
    { id: 'open', type: 'button', command: 'start', label: 'Unrestricted entry', visibleTo: [] },
    { id: 'table', type: 'table', query: 'list', columns: [{ field: 'value', label: 'Value' }], rowActions: [
      { id: 'restrictedRow', type: 'button', command: 'update', label: 'Observer row', visibleTo: ['observer'] },
    ] },
    { id: 'tabs', type: 'tabs', items: [
      { id: 'generalTab', label: 'General tab', content: { id: 'generalText', type: 'text', text: 'General content' } },
      { id: 'observerTab', label: 'Observer tab', content: { id: 'tabParent', type: 'stack', visibleTo: ['observer'], children: [
        { id: 'tabText', type: 'text', text: 'Observer tab content' },
      ] } },
    ] },
    { id: 'steps', type: 'stepper', steps: [
      { id: 'generalStep', label: 'General step', content: { id: 'stepText', type: 'text', text: 'General step content' } },
      { id: 'observerStep', label: 'Observer step', content: { id: 'stepParent', type: 'stack', visibleTo: ['observer'], children: [
        { id: 'stepPrivate', type: 'text', text: 'Observer step content' },
      ] } },
    ] },
  ] } },
  { id: 'privateView', title: 'Observer view', roles: ['observer'], root: {
    id: 'privateRoot', type: 'text', text: 'Observer view content',
  } },
] };
const html = renderPresentationHtml({ contract, presentation, lang: 'en' });

function temp() {
  mkdirSync(scratch, { recursive: true });
  return mkdtempSync(join(scratch, 'case-'));
}
async function browserFor() {
  return chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
}
async function observe(surface) {
  return Object.fromEntries(await Promise.all([
    'Observer entry', 'Nested entry', 'Observer create', 'Observer edit', 'Observer row', 'Both roles entry', 'Shared entry', 'Observer view',
  ].map(async name => [name, await surface.getByRole('button', { name, exact: true }).count()])));
}

test('prototype uses session roles for node, ancestor, hoisted and view visibility without changing authorization', { timeout: 45000 }, async t => {
  const dir = temp(), uiFile = join(dir, 'index.html');
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(uiFile, html);
  app = createKernelHttp({ contract, filename: join(dir, 'data.sqlite'), uiFile, actors: people });
  await app.listen();
  browser = await browserFor();
  const results = {};
  for (const [name, actor] of Object.entries(people)) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
      url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(app.url());
    const frame = page.frameLocator('iframe');
    await frame.getByRole('heading', { name: 'Workspace', exact: true }).waitFor();
    const runtime = page.frames().find(f => f !== page.mainFrame());
    const caps = await runtime.evaluate(() => window.aisep.caps());
    const spoofed = await (await page.request.get(`${app.url()}/api/caps?actorId=observer-b&roles=observer`)).json();
    assert.deepEqual(Object.keys(caps).sort(), ['commands', 'queries', 'roles']);
    assert.deepEqual(caps.roles, actor.roles);
    assert.deepEqual(spoofed.roles, actor.roles);
    if (name === 'operator') {
      const sent = page.waitForResponse(r => r.url().includes('/api/cmd/start'));
      await frame.getByRole('button', { name: 'Shared entry', exact: true }).click();
      assert.equal((await (await sent).json()).status, 'ok');
      await frame.getByText('7', { exact: true }).first().waitFor();
    }
    // Compare capabilities against the same database state after the shared write.
    results[name] = { caps: await runtime.evaluate(() => window.aisep.caps()), visible: await observe(frame) };
    assert.equal(await frame.getByRole('tab', { name: 'Observer tab', exact: true }).count(), ['observer', 'hybrid'].includes(name) ? 1 : 0);
    assert.equal(await frame.getByRole('button', { name: /Observer step/u }).count(), ['observer', 'hybrid'].includes(name) ? 1 : 0);
    assert.equal(await frame.getByRole('button', { name: 'Malformed restriction', exact: true }).count(), 0);
    assert.equal(await frame.getByRole('button', { name: 'Restricted content', exact: true }).count(), ['observer', 'hybrid'].includes(name) ? 1 : 0);
    if (name === 'operator' || name === 'observer') {
      mkdirSync(evidence, { recursive: true });
      await page.screenshot({ path: join(evidence, `prototype-${name}.png`) });
    }
    if (name === 'observer') assert.equal((await runtime.evaluate(() => window.aisep.query('list'))).rows[0].value, 7);
    if (name === 'viewer') {
      const denied = await page.request.post(`${app.url()}/api/cmd/start`, { data: {} });
      assert.equal((await denied.json()).code, 'ROLE');
    }
    await context.close();
  }
  assert.deepEqual(results.operator.caps.commands, results.observer.caps.commands);
  assert.deepEqual(results.operator.caps.queries, results.observer.caps.queries);
  assert.deepEqual(results.operator.visible, { 'Observer entry':0, 'Nested entry':0, 'Observer create':0,
    'Observer edit':0, 'Observer row':0, 'Both roles entry':0, 'Shared entry':1, 'Observer view':0 });
  assert.deepEqual(results.observer.visible, { 'Observer entry':1, 'Nested entry':1, 'Observer create':1,
    'Observer edit':1, 'Observer row':1, 'Both roles entry':0, 'Shared entry':1, 'Observer view':1 });
  assert.equal(results.hybrid.visible['Both roles entry'], 1);
  assert.equal(results.viewer.visible['Shared entry'], 0);
  assert.equal(results.viewer.visible['Observer view'], 0);
  writeFileSync(join(evidence, 'prototype-observations.json'), JSON.stringify({ synthetic: true, results }, null, 2) + '\n');
});

test('a fallback cannot restore a view restricted to a different role', { timeout: 30000 }, async t => {
  const dir = temp(), uiFile = join(dir, 'index.html');
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation: { ...presentation, views: [presentation.views[1]] }, lang: 'en' }));
  app = createKernelHttp({ contract, filename: join(dir, 'data.sqlite'), uiFile, actors: people });
  await app.listen();
  browser = await browserFor();
  const context = await browser.newContext();
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(people.operator).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  await frame.getByText('No visible views.', { exact: true }).waitFor();
  assert.equal(await frame.getByText('Observer view content', { exact: true }).count(), 0);
});

test('a session without a roles array keeps the previous empty-capability behavior', { timeout: 30000 }, async t => {
  const dir = temp(), uiFile = join(dir, 'index.html'), actor = { id: 'without-role' };
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(uiFile, html);
  app = createKernelHttp({ contract, filename: join(dir, 'data.sqlite'), uiFile, actors: { actor } });
  await app.listen();
  browser = await browserFor();
  const context = await browser.newContext();
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const caps = await (await context.request.get(`${app.url()}/api/caps`)).json();
  assert.deepEqual(caps, { commands: [], queries: [], roles: [] });
});

test('a legacy host with no current roles keeps unrestricted actions but fails closed for restricted views and descendants', { timeout: 30000 }, async t => {
  const dir = temp(), uiFile = join(dir, 'index.html');
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(uiFile, html);
  app = createKernelHttp({ contract, filename: join(dir, 'data.sqlite'), uiFile, actors: people });
  await app.listen();
  browser = await browserFor();
  const context = await browser.newContext();
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(people.observer).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  await page.route('**/api/caps', async route => {
    const response = await route.fetch(), body = await response.json();
    delete body.roles;
    await route.fulfill({ response, json: body });
  });
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Unrestricted entry', exact: true }).waitFor();
  assert.equal(await frame.getByRole('button', { name: 'Observer entry', exact: true }).count(), 0);
  assert.equal(await frame.getByRole('button', { name: 'Nested entry', exact: true }).count(), 0);
  assert.equal(await frame.getByRole('button', { name: 'Observer create', exact: true }).count(), 0);
  assert.equal(await frame.getByRole('button', { name: 'Observer view', exact: true }).count(), 0);
  assert.equal(await frame.getByRole('button', { name: 'Shared entry', exact: true }).count(), 0);
});

test('a changed trusted role closes the previous restricted overlay on the next read refresh', { timeout: 30000 }, async t => {
  const dir = temp(), uiFile = join(dir, 'index.html');
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(uiFile, html);
  app = createKernelHttp({ contract, filename: join(dir, 'data.sqlite'), uiFile, actors: people });
  await app.listen();
  browser = await browserFor();
  const context = await browser.newContext();
  const useActor = actor => context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
    url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  await useActor(people.observer);
  const page = await context.newPage();
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Observer create', exact: true }).click();
  await frame.getByRole('button', { name: 'Create', exact: true }).waitFor();
  const other = await context.newPage();
  await other.goto('about:blank');
  await other.bringToFront();
  await useActor(people.operator);
  const caps = page.waitForResponse(response => response.url().includes('/api/caps'));
  await page.bringToFront();
  assert.deepEqual((await (await caps).json()).roles, ['operator']);
  await frame.getByRole('button', { name: 'Observer create', exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await frame.getByRole('button', { name: 'Create', exact: true }).count(), 0);
  await frame.getByRole('button', { name: 'Shared entry', exact: true }).waitFor();
});

test('Studio caps uses the selected server-side trial identity rather than supplied role metadata', async t => {
  const dir = temp(), project = join(dir, 'project'), filename = join(project, 'kernel', 'working.sqlite');
  let trial;
  t.after(() => { trial?.close(); rmSync(dir, { recursive: true, force: true }); });
  mkdirSync(join(project, 'kernel'), { recursive: true });
  openKernel(contract, { filename }).close();
  startTrial(filename, { contract, html, presentation, extern: {} });
  trial = createKernelTrial(project, { modelClient: null });
  const { session } = trial.view().kernel;
  const operator = trial.action({ method: 'caps', session, actor: 'operator-1', roles: ['observer'] });
  const observer = trial.action({ method: 'caps', session, actor: 'observer-1', roles: ['operator'] });
  assert.deepEqual(operator.roles, ['operator']);
  assert.deepEqual(observer.roles, ['observer']);
  assert.deepEqual(Object.keys(operator).sort(), ['commands', 'queries', 'roles']);
  assert.deepEqual(operator.commands, observer.commands);
  assert.deepEqual(operator.queries, observer.queries);
  assert.throws(() => trial.action({ method: 'caps', session, actor: 'not-an-identity' }), { code: 'ROLE' });
});

test('the isolated UI validator can still inspect a native role-limited query', { timeout: 30000 }, async () => {
  const limited = { version: 'aisep-p/1', views: [{ id: 'only', title: 'Workspace', roles: ['operator'], root: {
    id: 'root', type: 'stack', children: [
      { id: 'create', type: 'form', command: 'start', visibleTo: ['operator'], submitLabel: 'Create' },
      { id: 'list', type: 'table', query: 'list', visibleTo: ['operator'], columns: [{ field: 'value', label: 'Value' }] },
    ],
  } }] };
  const observed = await validateUi(contract, renderPresentationHtml({ contract, presentation: limited, lang: 'en' }), { checkCreate: true });
  assert.ok(observed.queries.includes('list'));
  assert.ok(observed.records > 0);
  assert.deepEqual(observed.entries.find(entry => entry.command === 'start' && entry.actor === 'operator-1'),
    { command: 'start', actor: 'operator-1', status: 'observed', reason: 'no-first-result' });
});

test('exported application returns only the signed-in account roles and honors the same native visibility', { timeout: 45000 }, async t => {
  const dir = temp(), bundle = join(dir, 'bundle');
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });
  exportApplication({ number: 1, contract, html, presentation, extern: {} }, bundle);
  const load = name => import(pathToFileURL(join(bundle, 'app', `${name}.mjs`)));
  const { initialize, filename } = await load('local');
  const { addAccount } = await load('accounts');
  initialize(filename);
  const password = 'synthetic-only-test-password';
  await addAccount(filename, 'one', password, people.operator);
  await addAccount(filename, 'two', password, people.observer);
  await addAccount(filename, 'three', password, people.viewer);
  await addAccount(filename, 'four', password, { id: 'without-role' });
  const { start } = await load('server');
  app = await start({ port: 0 });
  browser = await browserFor();
  for (const [login, actor] of [['one', people.operator], ['two', people.observer], ['three', people.viewer]]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const sign = await page.request.post(`${app.url}/api/login`, { data: { login, password } });
    assert.equal(sign.status(), 200);
    const caps = await (await page.request.get(`${app.url}/api/caps?roles=operator,observer`)).json();
    assert.deepEqual(Object.keys(caps).sort(), ['commands', 'queries', 'roles']);
    assert.deepEqual(caps.roles, actor.roles);
    await page.goto(app.url);
    await page.getByRole('heading', { name: 'Workspace', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Observer entry', exact: true }).count(), login === 'two' ? 1 : 0);
    assert.equal(await page.getByRole('button', { name: 'Observer create', exact: true }).count(), login === 'two' ? 1 : 0);
    assert.equal(await page.getByRole('button', { name: 'Shared entry', exact: true }).count(), login === 'three' ? 0 : 1);
    if (login === 'one') {
      await page.getByRole('button', { name: 'Shared entry', exact: true }).click();
      await page.getByText('7', { exact: true }).first().waitFor();
    } else {
      await page.getByText('7', { exact: true }).first().waitFor();
      if (login === 'three') {
        const denied = await page.request.post(`${app.url}/api/cmd/start?roles=operator`, { data: {} });
        assert.equal((await denied.json()).code, 'ROLE');
      }
    }
    if (login !== 'three') await page.screenshot({ path: join(evidence, `export-${login}.png`) });
    await context.close();
  }
  const noRole = await browser.newContext();
  const sign = await noRole.request.post(`${app.url}/api/login`, { data: { login: 'four', password } });
  assert.equal(sign.status(), 200);
  assert.deepEqual(await (await noRole.request.get(`${app.url}/api/caps`)).json(), { commands: [], queries: [], roles: [] });
  await noRole.close();
});
