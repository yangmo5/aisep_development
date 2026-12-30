// Real native renderer, local Kernel and Chrome; all identities/data below are synthetic.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = 'E:/AISEP_New/tmp/goal-20261230/board-round3';
const evidence = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board-round3';
const suffix = process.argv[2] || 'repeat';
if (!/^[a-z0-9-]+$/u.test(suffix)) throw Error('Use a simple unique evidence suffix.');
const snapshot = `${root}/snapshot-01/code`;
const fromSnapshot = relative => import(pathToFileURL(`${snapshot}/${relative}`));
const { renderPresentationHtml } = await fromSnapshot('kernel/render/index.mjs');
const { createKernelHttp } = await fromSnapshot('kernel/http.mjs');
const { chromium } = createRequire(`${snapshot}/package.json`)('playwright');
const people = {
  operator: { id: 'operator-a', roles: ['operator'] },
  observer: { id: 'observer-b', roles: ['observer'] },
  viewer: { id: 'viewer-c', roles: ['viewer'] },
};
const contract = {
  version: 'rdl-k/1', roles: ['operator', 'observer', 'viewer'], sources: [{ id: 'request', text: 'Two authorized operators and one read-only viewer.' }],
  entities: [{ id: 'entry', fields: [{ id: 'value', type: 'integer', required: true }] }],
  commands: [{ id: 'start', roles: ['operator', 'observer'], sources: ['request'], input: [], guard: true,
    effects: [{ op: 'insert', entity: 'entry', set: { value: 7 } }], modifies: ['entry.value'], ensures: [] }],
  queries: [{ id: 'list', roles: ['operator', 'observer', 'viewer'], sources: ['request'], entity: 'entry', input: [], where: true, fields: ['_id', 'value'] }],
  invariants: [], scenarios: [], gaps: [],
};
const presentation = { version: 'aisep-p/1', navigation: 'single', views: [{ id: 'home', title: 'Workspace', root: {
  id: 'root', type: 'stack', children: [
    { id: 'restricted', type: 'button', command: 'start', label: 'Observer entry', visibleTo: ['observer'] },
    { id: 'ancestor', type: 'card', title: 'Observer area', visibleTo: ['observer'], children: [
      { id: 'nested', type: 'button', command: 'start', label: 'Nested entry' },
    ] },
    { id: 'shared', type: 'button', command: 'start', label: 'Shared entry', visibleTo: ['operator', 'observer'] },
    { id: 'table', type: 'table', query: 'list', columns: [{ field: 'value', label: 'Value' }] },
  ],
} }] };
const directory = `${root}/visibleto-repro-${suffix}`;
if (fs.existsSync(directory)) throw Error('VisibleTo reproduction directory already exists.');
fs.mkdirSync(directory, { recursive: true });
const uiFile = path.join(directory, 'index.html');
fs.writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
const app = createKernelHttp({ contract, filename: path.join(directory, 'data.sqlite'), uiFile, actors: people });
await app.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
const contexts = [];
const observations = {};
try {
  for (const [name, actor] of Object.entries(people)) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    contexts.push(context);
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    await page.goto(app.url());
    const frame = page.frameLocator('iframe');
    await frame.getByRole('heading', { name: 'Workspace', exact: true }).waitFor();
    await frame.locator('[data-dsl-target="table"]').waitFor();
    const runtime = page.frames().find(f => f !== page.mainFrame());
    observations[name] = {
      caps: await runtime.evaluate(() => window.aisep.caps()),
      restricted: await frame.getByRole('button', { name: 'Observer entry', exact: true }).count(),
      ancestor: await frame.getByRole('button', { name: 'Nested entry', exact: true }).count(),
      shared: await frame.getByRole('button', { name: 'Shared entry', exact: true }).count(),
    };
    await page.screenshot({ path: `${evidence}/visibleto-${suffix}-${name}.png` });
    if (name === 'operator') {
      const response = page.waitForResponse(r => r.url().includes('/api/cmd/start'));
      await frame.getByRole('button', { name: 'Shared entry', exact: true }).click();
      observations.operator.sharedAction = await (await response).json();
    }
    if (name === 'observer') observations.observer.readback = await runtime.evaluate(() => window.aisep.query('list'));
    if (name === 'viewer') {
      const response = await page.request.post(`${app.url()}/api/cmd/start`, { data: {} });
      observations.viewer.denial = await response.json();
    }
  }
} finally {
  await Promise.all(contexts.map(c => c.close()));
  await browser.close();
  await app.close();
}
const report = {
  at: new Date().toISOString(), mode: 'synthetic local Kernel and actual Chrome', observations,
  operatorAndObserverCapsIdentical: JSON.stringify(observations.operator.caps) === JSON.stringify(observations.observer.caps),
  expected: { operator: { restricted: 0, ancestor: 0, shared: 1 }, observer: { restricted: 1, ancestor: 1, shared: 1 }, viewer: { restricted: 0, ancestor: 0, shared: 0 } },
};
fs.writeFileSync(`${evidence}/visibleto-observed-${suffix}.json`, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({
  operatorAndObserverCapsIdentical: report.operatorAndObserverCapsIdentical,
  operator: observations.operator, observer: observations.observer, viewer: observations.viewer,
}));
const matches = Object.entries(report.expected).every(([role, expected]) =>
  Object.entries(expected).every(([key, value]) => observations[role][key] === value));
if (!matches || observations.operator.sharedAction.status !== 'ok' ||
    observations.observer.readback.rows?.[0]?.value !== 7 || observations.viewer.denial.code !== 'ROLE') {
  console.error('VisibleTo or authorization contrast failed; see the recorded observations.');
  process.exitCode = 1;
}
