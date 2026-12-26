import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKernelHttp } from '../../../../../code/kernel/http.mjs';
import { openStorage } from '../../../../../code/kernel/runtime/storage.mjs';

const { chromium } = createRequire(new URL('../../../../../code/kernel/ui-check.mjs', import.meta.url))('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const uiFile = fileURLToPath(new URL('candidate.html', import.meta.url));
const { contract, html } = JSON.parse(readFileSync(new URL('work-version.json', import.meta.url), 'utf8'));
const supervisor = { id:'sup1', roles:['supervisor'] };
const counter = { id:'c1', roles:['counter'] };
const stranger = { id:'c2', roles:['counter'] };
const actors = { supervisor, counter, stranger };
using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-stock-save-'));
const filename = join(scratch.path, 'trial.sqlite');
const app = createKernelHttp({ contract, uiFile, filename, actors });
const frame = page => page.frameLocator('iframe');
const row = (page, entity, id) => frame(page).locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`);
const field = (scope, name) => scope.locator(`[data-aisep-input="${name}"]`);
const region = (page, command) => frame(page).locator(`[data-aisep-command="${command}"]`);
const digest = () => {
  const store = openStorage(contract, filename);
  try { return store.stateDigest(); } finally { store.close(); }
};
const log = { modelCalls:0, chrome:null, checks:[], actions:[], external:[], pageErrors:[] };
let browser;
async function open(actor) {
  const context = await browser.newContext({ viewport:{ width:1280, height:800 }, serviceWorkers:'block' });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === app.url()) return route.continue();
    log.external.push(route.request().url());
    return route.abort();
  });
  await context.addCookies([{ name:'aisep_session', value:app.sessionCookie(actor).split('=')[1],
    url:app.url(), httpOnly:true, sameSite:'Strict' }]);
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on('pageerror', error => log.pageErrors.push(error.message));
  await page.goto(app.url());
  await frame(page).getByRole('heading', { name:'货格盘点', exact:true }).waitFor();
  return page;
}
async function click(page, command, scope, expectedInput) {
  const endpoint = app.url() + '/api/cmd/' + command;
  const pending = page.waitForResponse(response => response.url() === endpoint && response.request().method() === 'POST');
  const requests = [];
  const track = request => { if (request.method() === 'POST') requests.push(request); };
  page.on('request', track);
  let response;
  try { [response] = await Promise.all([pending, scope.getByRole('button').click()]); }
  finally { page.off('request', track); }
  const body = await response.json();
  const event = { command, input:response.request().postDataJSON(), body, status:response.status(), posts:requests.length };
  log.actions.push(event);
  assert.deepEqual(event.input, expectedInput);
  assert.equal(event.posts, 1);
  return event;
}
async function direct(page, command, input) {
  const before = digest();
  const response = await page.request.post(app.url() + '/api/cmd/' + command, { data:input });
  const body = await response.json();
  const event = { command, input, body, status:response.status(), unchanged:digest() === before };
  log.actions.push(event);
  return event;
}
async function check(name, fn) {
  try { log.checks.push({ name, passed:true, value:await fn() }); }
  catch (error) { log.checks.push({ name, passed:false, error:error.message }); }
}

try {
  await app.listen();
  browser = await chromium.launch({ headless:true, executablePath });
  log.chrome = browser.version();
  const sup = await open(supervisor);
  await check('the initial supervisor controls create a batch and one child', async () => {
    const create = region(sup, 'createBatch');
    await field(create, 'counterId').fill('c1');
    await field(create, 'reviewerId').fill('r1');
    const first = await click(sup, 'createBatch', create, { counterId:'c1', reviewerId:'r1' });
    assert.equal(first.status, 200);
    await row(sup, 'batch', 1).waitFor();
    const add = region(sup, 'addSlot');
    await field(add, 'cellCode').fill('S-01');
    const second = await click(sup, 'addSlot', add, { batchId:1, cellCode:'S-01' });
    assert.equal(second.status, 200);
    await row(sup, 'slot', 1).waitFor();
  });
  const page = await open(counter);
  await check('a real click saves the child, refreshes the visible row and removes the finished button', async () => {
    const target = row(page, 'slot', 1);
    await target.waitFor();
    const mark = region(page, 'markCounted');
    await field(mark, 'remark').fill('真实点击保存');
    const event = await click(page, 'markCounted', mark, { slotId:1, remark:'真实点击保存' });
    assert.equal(event.status, 200);
    await target.getByText('已盘点', { exact:true }).waitFor();
    assert.equal(await target.getByRole('button').count(), 0);
    await page.reload();
    await row(page, 'slot', 1).getByText('已盘点', { exact:true }).waitFor();
    assert.equal(await row(page, 'slot', 1).getByRole('button').count(), 0);
    return { status:event.status, refreshed:true };
  });
  await check('the completed child is rejected without a write', async () => {
    const event = await direct(page, 'markCounted', { slotId:1, remark:'重复提交' });
    assert.equal(event.status, 403);
    assert.equal(event.body.code, 'GUARD');
    assert.equal(event.unchanged, true);
  });
  const strangerPage = await open(stranger);
  await check('an unassigned actor is rejected without a write', async () => {
    const event = await direct(strangerPage, 'markCounted', { slotId:1, remark:'越权' });
    assert.equal(event.status, 403);
    assert.equal(event.body.code, 'TARGET');
    assert.equal(event.unchanged, true);
  });
} catch (error) {
  log.harnessError = error.message;
} finally {
  await browser?.close();
  await app.close();
  log.htmlSha256 = createHash('sha256').update(html).digest('hex');
  writeFileSync(new URL('chrome-save-reject.json', import.meta.url), JSON.stringify(log, null, 2) + '\n', { flag:'wx' });
}
const passed = log.checks.filter(item => item.passed).length;
console.log(JSON.stringify({ chrome:log.chrome, passed, total:log.checks.length, failures:log.checks.filter(item => !item.passed),
  harness:log.harnessError, pageErrors:log.pageErrors.length, external:log.external.length }));
if (passed !== log.checks.length || log.harnessError || log.pageErrors.length || log.external.length) process.exitCode = 1;
