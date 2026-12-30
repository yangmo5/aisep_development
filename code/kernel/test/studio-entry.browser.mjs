import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { trialPeople } from '../../studio-prototype/src/trial-people.mjs';

const archive = new URL('../../../proposal/evidence/2026-12-23-intent-ui/studio/lab/requests/', import.meta.url);
const opening = new URL('9402c7f8-1aa6-43b9-9931-bd6db33e5e04/', archive);
const answer = new URL('dc724071-1afe-46ef-8255-6f29aa9f531b/', archive);
const textFile = (base, file) => readFileSync(new URL(file, base), 'utf8');
const jsonFile = (base, file) => JSON.parse(textFile(base, file));
const original = textFile(answer, 'generation/ui/index.html');
const fixture = textFile(import.meta.url, 'fixtures/studio-entry-lab.html');
const contract = jsonFile(answer, 'snapshot/contract.json');
const authored = { contract, labels: jsonFile(answer, 'snapshot/labels.json'), design: jsonFile(answer, 'snapshot/design.json') };
const draft = textFile(opening, 'generation/product-draft.md');
const review = textFile(opening, 'model/9c4a1b15-f88d-4175-9b6d-3a2bf64d7c0f/raw/02.txt');
const recordedAnswers = jsonFile(answer, 'intent.json').body.answers;
const expectations = { actors: { clerk: { roles: ['registrar'] }, reader: { roles: ['member'] } },
  scenarios: [{ id: 'firstRegistration', sources: ['s1', 's2'], steps: [
    { actor: 'clerk', command: 'registerInstrument', input: { name: 'Fixture microscope' }, expect: { id: 1 } },
    { actor: 'reader', query: 'listInstruments', expect: { rows: [{ _id: 1, name: 'Fixture microscope' }] } },
    { actor: 'reader', command: 'registerInstrument', input: { name: 'Forbidden instrument' }, expect: { reject: 'ROLE' } },
    { actor: 'reader', query: 'listInstruments', expect: { rows: [{ _id: 1, name: 'Fixture microscope' }] } },
  ] }] };

// Keep the normal HTTP entry point and its default parallel Studio path. Swap only
// the model client supplied to the real meter, before any model config is loaded.
const meter = new URL('../gen/usage.mjs', import.meta.url).href;
const trial = new URL('../../server/core/kernel-trial.mjs', import.meta.url).href;
const server = new URL('../../server/index.mjs', import.meta.url).href;
const clientKey = Symbol.for('aisep.test.studioEntryClient');
const modelShim = 'data:text/javascript,' + encodeURIComponent(`
  import { createMeter as realMeter } from ${JSON.stringify(meter)};
  export function createMeter(dir, client = globalThis[Symbol.for('aisep.test.studioEntryClient')]) {
    if (!client) throw new Error('Missing offline Studio entry responder');
    return realMeter(dir, client);
  }
`);
// This archived lab case specifically checks the legacy HTML entry and its
// one correction. Current cold starts default to native presentation, so keep
// that representation choice explicit while exercising the same HTTP service,
// recorded answers, contract, disabled draft and browser inspector.
const htmlTrialShim = 'data:text/javascript,' + encodeURIComponent(`
  import { createKernelTrial as realTrial } from ${JSON.stringify(trial)};
  export function createKernelTrial(directory, options) {
    return realTrial(directory, { ...options, nativePresentation:false });
  }
`);
let substituted = false;
const hook = registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context);
  if (context.parentURL === server && resolved.url === trial) return { url:htmlTrialShim, shortCircuit:true };
  if (context.parentURL !== trial || resolved.url !== meter) return resolved;
  substituted = true;
  return { url: modelShim, shortCircuit: true };
} });
const { startServer } = await import('../../server/index.mjs').finally(() => hook.deregister());
assert.ok(substituted, 'do not start Studio without the offline model seam');

const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const studioDir = new URL('../../studio-prototype/', import.meta.url);
const { build } = createRequire(new URL('package.json', studioDir))('esbuild');
const { outputFiles } = await build({ absWorkingDir:fileURLToPath(studioDir),
  entryPoints:['src/main.jsx'], bundle:true, platform:'browser', write:false, outdir:'assets', loader:{'.woff2':'dataurl'} });
const studioAssets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), {
  contentType:file.path.endsWith('.css') ? 'text/css' : 'application/javascript', body:Buffer.from(file.contents),
}]));
studioAssets.set('/', { contentType:'text/html; charset=utf-8', body:textFile(studioDir,'index.html')
  .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
  .replace('/src/main.jsx', '/assets/main.js') });

async function studio(t, drawings) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'studio-entry-'));
  const calls = [], surprises = [];
  let app;
  const launch = t.mock.method(chromium, 'launch');
  const net = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (address, options) => {
    assert.equal(new URL(address).origin, app.baseUrl, 'only the isolated Studio may receive HTTP requests');
    return net(address, options);
  });
  globalThis[clientKey] = { async chat(turns) {
    const data = JSON.parse(turns.at(-1).content);
    let kind, reply;
    if (data.contract && data.direction) { kind = 'ui'; reply = drawings.shift(); }
    else if (Array.isArray(data.queries) && Array.isArray(data.sources)) { kind = 'expectation'; reply = expectations; }
    else if (data.previous) { kind = 'feedback'; reply = { feedback: 'appearance' }; }
    else if (data.answer) { kind = 'contract'; reply = authored; }
    else if (data.draft) { kind = 'productReview'; reply = review; }
    else if (Object.keys(data).length === 1 && data.text === contract.sources[0].text) { kind = 'productDraft'; reply = draft; }
    calls.push({ kind, data });
    if (reply === undefined) {
      surprises.push(kind ?? Object.keys(data).join(','));
      throw new Error('Unexpected Studio entry replay request');
    }
    if (reply instanceof Error) throw reply;
    return { content: typeof reply === 'string' ? reply : JSON.stringify(reply), usage: { total_tokens: 12 } };
  } };
  t.after(async () => {
    try {
      await app?.close();
      assert.deepEqual(surprises, []);
    } finally {
      delete globalThis[clientKey];
      rmSync(dataRoot, { recursive: true, force: true });
    }
  });
  const open = async () => {
    app = await startServer({ dataRoot, loadEnv: false, localWorkspaceConfig: false, newTrialBackend: 'kernel', engine: 'v2' });
  };
  const api = (path, body) => fetch(app.baseUrl + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  await open();
  const project = (await (await api('/api/projects', { title: '离线入口测试夹具' })).json()).project;
  assert.equal(project.trialBackend, 'kernel');
  const path = `/api/projects/${project.id}/requirement-space`;
  const kernelDir = join(app.store.projectDir(project.id), 'kernel');
  const workbench = async () => (await (await api(`${path}/workbench`)).json()).kernel;
  const submit = body => api(`${path}/conversation`, body);
  const start = await submit({ requestId: 'ask', text: contract.sources[0].text });
  assert.equal(start.status, 200);
  const { turn: { result: { intake, productDraft } } } = await start.json();
  assert.ok(productDraft, 'exercise the production product-review path over HTTP');
  assert.equal(launch.mock.callCount(), 0);
  assert.deepEqual(calls.map(call => call.kind), ['productDraft', 'productReview']);
  const confirm = { requestId: 'confirm', intent: 'confirm-intake', intakeRequestId: 'ask',
    intakeHash: intake.hash, answers: recordedAnswers };
  return { calls, launch, project, path, kernelDir, api, workbench, submit, confirm, origin: () => app.baseUrl,
    async restart() { await app.close(); await open(); } };
}

const uiContract = Object.fromEntries(Object.entries(contract).filter(([key]) => key !== 'scenarios'));
function correction(calls) {
  const ui = calls.filter(call => call.kind === 'ui').map(call => call.data);
  assert.equal(ui.length, 2, 'Studio should send exactly one UI correction');
  assert.deepEqual(ui[0].contract, uiContract);
  assert.deepEqual(ui[1].contract, uiContract);
  assert.equal(ui[1].previousOutput, original);
  assert.equal(ui[1].failure.code, 'UI_ENTRY_DISABLED');
  assert.equal(ui[1].failure.command, 'registerInstrument');
  assert.equal(ui[1].failure.actor, 'registrar-1');
}

test('Studio HTTP corrects the archived lab entry once and installs the unchanged contract', async t => {
  const s = await studio(t, [original, fixture, original]);
  const start = performance.now();
  const response = await s.submit(s.confirm);
  t.diagnostic(`first drawing plus revision through HTTP: ${Math.round(performance.now() - start)} ms`);
  assert.equal(response.status, 200);
  const { turn } = await response.json();
  assert.equal(turn.status, 'prototype');
  assert.equal(turn.result.stageSummary.uiAttempts, 2);
  assert.equal(turn.result.trialWork.retries, 1);
  assert.equal(s.launch.mock.callCount(), 3, 'two entry inspections and the accepted page provenance check');
  assert.deepEqual(s.calls.slice(2).map(call => call.kind).sort(), ['contract', 'expectation', 'ui', 'ui']);
  correction(s.calls);
  const attempt = readdirSync(s.kernelDir).map(name => join(s.kernelDir, name))
    .find(dir => existsSync(join(dir, 'ui-before-alignment', 'ui-failure-1.json')));
  assert.ok(attempt, 'the HTTP request must reach parallel generation and the real browser inspector');
  assert.equal(readFileSync(join(attempt, 'ui', 'index.html'), 'utf8'), fixture.trim());
  const view = await s.workbench();
  assert.deepEqual(view.current.contract, contract);
  assert.equal(view.current.number, 1);
  assert.equal(view.current.verification.aligned, true);

  // Reads, duplicate requests and a real click using the existing Studio bridge start no generation or browser probe.
  const frame = `${s.path}/kernel-frame?session=${view.session}`;
  assert.match(await (await s.api(frame)).text(), /实验室入口回放测试夹具/u);
  assert.deepEqual(await (await s.api(`${s.path}/conversation?progress=confirm`)).json(), { running: false });
  assert.equal((await (await s.submit(s.confirm)).json()).turn.requestId, 'confirm');
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(6000);
    await page.context().route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== s.origin()) return route.abort();
      if (studioAssets.has(url.pathname)) return route.fulfill(studioAssets.get(url.pathname));
      if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 });
      return route.continue();
    });
    await page.goto(`${s.origin()}/?project=${s.project.id}&lang=zh-CN`);
    const person = trialPeople(view,true).find(item => item.id === 'registrar-1');
    assert.ok(person);
    await page.locator('.k-people > button').click();
    await page.locator('.k-people .dropdown button').filter({hasText:person.name}).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'registrar-1');
    await page.getByTestId('kernel-frame-loading').waitFor({state:'detached'});
    const iframe = page.frameLocator('iframe[data-kernel-frame]');
    assert.equal(await iframe.getByRole('listitem').count(), 0);
    await iframe.getByRole('textbox', { name: '仪器名称' }).fill('HTTP replay microscope');
    function receipt(method, id) {
      return page.waitForResponse(res => {
        if (!res.url().endsWith('/kernel') || res.request().method() !== 'POST') return false;
        const data = res.request().postDataJSON();
        return data.method === method && data.id === id;
      }).then(res => res.json());
    }
    const written = receipt('command', 'registerInstrument');
    const read = receipt('query', 'listInstruments');
    await iframe.getByRole('button', { name: '登记仪器' }).click();
    assert.deepEqual(await written, { status: 'ok', id: 1 });
    assert.deepEqual(await read, { status: 'ok', rows: [{ _id: 1, name: 'HTTP replay microscope' }] });
    await iframe.locator('li[data-aisep-entity="instrument"]').getByText('HTTP replay microscope', { exact: true }).waitFor();
    await page.reload();
    await iframe.locator('li[data-aisep-entity="instrument"]').getByText('HTTP replay microscope', { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
  assert.equal(s.calls.length, 6);
  assert.equal(s.launch.mock.callCount(), 4);

  // The very same disabled draft remains outside the first-entry gate for an installed project.
  const old = await s.submit({ requestId: 'restyle', text: '调整排版。' });
  const oldResult = await old.json();
  assert.equal(old.status, 200, JSON.stringify(oldResult));
  assert.equal(oldResult.turn.result.stageSummary.uiAttempts, 1);
  assert.deepEqual(s.calls.slice(6).map(call => call.kind), ['feedback', 'ui']);
  assert.equal(s.launch.mock.callCount(), 6, 'one revision inspection and one accepted page provenance check');
  const preserved = await s.workbench();
  assert.equal(preserved.current.number, 1);
  assert.deepEqual(preserved.current.contract, contract);
});

for (const [failure, second, publicError] of [
  ['invalid revision', original, 'UI_INVALID'],
  ['transport error during revision', Object.assign(new Error('Simulated timeout'), { code: 'timeout' }), 'VIEW_INTERRUPTED'],
]) test(`Studio first entry resumes after ${failure} and an isolated restart`, async t => {
  const s = await studio(t, [original, second, original, fixture]);
  const start = performance.now();
  const failed = await s.submit(s.confirm);
  t.diagnostic(`failed first drawing through HTTP: ${Math.round(performance.now() - start)} ms`);
  const receipt = await failed.json();
  assert.equal(failed.status, 409, JSON.stringify(receipt));
  assert.equal(receipt.error, publicError, JSON.stringify({ receipt, kinds: s.calls.map(call => call.kind) }));
  correction(s.calls);
  const before = await s.workbench();
  assert.equal(before.current, undefined);
  assert.equal(before.canResumeView, true);
  assert.equal(before.viewError.code, publicError);
  assert.equal(existsSync(join(s.kernelDir, 'working.sqlite')), false);
  assert.equal((await s.api(`${s.path}/kernel-frame?session=${before.session}`)).status, 409);
  assert.deepEqual(await (await s.api(`${s.path}/conversation?progress=confirm`)).json(), { running: false });
  await s.restart();
  const pending = await s.workbench();
  assert.notEqual(pending.session, before.session);
  assert.deepEqual(pending.resumeInput, before.resumeInput);
  assert.deepEqual(pending.viewError, before.viewError);
  const callsBefore = s.calls.length;
  const launchesBefore = second instanceof Error ? 1 : 2;
  assert.equal(s.launch.mock.callCount(), launchesBefore);
  const retry = { ...pending.resumeInput, resumeView: true, requestId: 'resume' };
  assert.equal((await s.submit({ ...retry, text: 'Changed input' })).status, 409);
  assert.equal(s.calls.length, callsBefore);
  const resumedAt = performance.now();
  const resumed = await s.submit(retry);
  t.diagnostic(`explicit resume through HTTP: ${Math.round(performance.now() - resumedAt)} ms`);
  assert.equal(resumed.status, 200);
  const { turn } = await resumed.json();
  assert.equal(turn.result.resumedView, true);
  assert.equal(turn.result.stageSummary.uiAttempts, 2);
  assert.deepEqual(turn.result.viewFailures.map(item => item.error.code), [publicError]);
  assert.deepEqual(s.calls.slice(callsBefore).map(call => call.kind), ['ui', 'ui']);
  correction(s.calls.slice(callsBefore));
  assert.equal(s.launch.mock.callCount(), launchesBefore + 3);
  const after = await s.workbench();
  assert.equal(after.canResumeView, undefined);
  assert.equal(after.current.number, 1);
  assert.deepEqual(after.current.contract, contract);
  assert.equal((await (await s.submit(retry)).json()).turn.requestId, 'resume');
  assert.equal(s.calls.length, callsBefore + 2);
});
