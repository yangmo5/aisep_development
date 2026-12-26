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
assert.equal(readFileSync(uiFile, 'utf8'), html);
const supervisor = { id:'sup1', roles:['supervisor'] };
const counter = { id:'c1', roles:['counter'] };
const other = { id:'c2', roles:['counter'] };
const reviewer = { id:'r1', roles:['reviewer'] };
const peer = { id:'r2', roles:['reviewer'] };
const actors = { supervisor, counter, other, reviewer, peer };
using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-stock-chrome-'));
const filename = join(scratch.path, 'trial.sqlite');
const app = createKernelHttp({ contract, uiFile, filename, actors });
const log = { modelCalls:0, sandbox:'isolated loopback and new SQLite',
  htmlSha256:createHash('sha256').update(html).digest('hex'), actions:[], checks:[], pageErrors:[], external:[] };
let browser;
const frame = page => page.frameLocator('iframe');
const records = (p, entity) => frame(p).locator('[data-aisep-entity="' + entity + '"][data-aisep-id]');
const row = (p, entity, id) => records(p, entity).and(frame(p).locator('[data-aisep-id="' + id + '"]'));
const region = (scope, command) => scope.locator('[data-aisep-command="' + command + '"]');
const input = (scope, name) => scope.locator('[data-aisep-input="' + name + '"]');
const rowIds = async (page, entity) => (await records(page, entity).evaluateAll(rows => rows
  .filter(item => item.getClientRects().length)
  .map(item => Number(item.dataset.aisepId))));

function digest() {
  const store = openStorage(contract, filename);
  try { return store.stateDigest(); } finally { store.close(); }
}
async function check(name, action) {
  try { log.checks.push({ name, passed:true, value:await action() }); }
  catch (error) { log.checks.push({ name, passed:false, error:error.message }); }
}
async function open(actor) {
  const context = await browser.newContext({ viewport:{ width:1280, height:800 }, acceptDownloads:false, serviceWorkers:'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === app.url()) return route.continue();
    log.external.push(url.origin);
    return route.abort();
  });
  await context.addCookies([{ name:'aisep_session', value:app.sessionCookie(actor).split('=')[1],
    url:app.url(), httpOnly:true, sameSite:'Strict' }]);
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on('pageerror', error => log.pageErrors.push({ actor:actor.id, message:error.message }));
  await page.goto(app.url());
  await frame(page).getByRole('heading', { name:'货格盘点', exact:true }).waitFor();
  return page;
}
async function command(page, name, details, button) {
  const url = app.url() + '/api/cmd/' + name;
  const before = digest();
  let response, data, posts;
  if (button) {
    const requests = [];
    const track = r => { if (r.method() === 'POST') requests.push(r); };
    page.on('request', track);
    try {
      const pending = page.waitForResponse(r => r.url() === url && r.request().method() === 'POST');
      [response] = await Promise.all([pending, button.click()]);
      data = response.request().postDataJSON();
      posts = requests.length;
    } finally { page.off('request', track); }
  } else {
    response = await page.request.post(url, { data:details.input });
    data = details.input;
  }
  const body = await response.json();
  const event = { command:name, ...details, method:button ? 'click' : 'HTTP',
    input:data, status:response.status(), body, unchanged:digest() === before, ...(posts !== undefined && {posts}) };
  log.actions.push(event);
  return event;
}
async function query(page, name, args = {}) {
  const response = await page.request.get(app.url() + '/api/q/' + name + '?' + new URLSearchParams(args));
  assert.equal(response.status(), 200);
  return (await response.json()).rows;
}
function accepted(event, id) {
  assert.equal(event.status, 200);
  assert.equal(event.body.id, id);
  assert.equal(event.unchanged, false);
}
function refused(event, status, code) {
  assert.equal(event.status, status);
  assert.equal(event.body.code, code);
  assert.equal(event.unchanged, true);
}
async function pick(page, id, queryName) {
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/q/' + queryName);
  await row(page, 'batch', id).click();
  const reply = await response;
  return { input:Object.fromEntries(new URL(reply.url()).searchParams), rows:(await reply.json()).rows };
}

try {
  await app.listen();
  browser = await chromium.launch({ headless:true, executablePath });
  log.chrome = browser.version();
  const sup = await open(supervisor);
  await check('empty workspace opens the first action and writes three batches from real controls', async () => {
    const create = region(frame(sup), 'createBatch');
    assert.equal((await rowIds(sup, 'batch')).length, 0);
    for (const [i, assignments] of [['c1','r1'], ['c1','r2'], ['c2','r2']].entries()) {
      const [counterId, reviewerId] = assignments;
      await input(create, 'counterId').fill(counterId);
      await input(create, 'reviewerId').fill(reviewerId);
      const commit = await command(sup, 'createBatch', {}, create.getByRole('button'));
      accepted(commit, i + 1);
      assert.deepEqual(commit.input, { counterId, reviewerId });
      assert.equal(commit.posts, 1);
      await row(sup, 'batch', i + 1).waitFor();
    }
    return rowIds(sup, 'batch');
  });
  await check('adding a slot from the first active batch writes its numeric parent key', async () => {
    const add = region(frame(sup), 'addSlot');
    await input(add, 'cellCode').fill('S-01');
    const commit = await command(sup, 'addSlot', {}, add.getByRole('button'));
    assert.equal(commit.posts, 1);
    if (commit.status !== 200) {
      refused(commit, 400, 'TYPE');
      await frame(sup).getByText('输入有误，请检查填写内容。', { exact:true }).first().waitFor();
      commit.draftAfter = await input(add, 'cellCode').inputValue();
      assert.equal(commit.draftAfter, 'S-01');
    }
    assert.deepEqual(commit.input, { batchId:1, cellCode:'S-01' });
    accepted(commit, 1);
  });

  // Preserve actual failures above. Prepare exact duplicate labels via the same
  // local service so the rest of the roles can still be exercised independently.
  for (const [i, batchId, cellCode] of [[1,1,'S-01'], [2,2,'S-01'], [3,3,'S-01'], [4,2,'S-02']]) {
    const rows = await query(sup, 'supervisorSlots', { batchId });
    if (!rows.some(record => record._id === i)) {
      const event = await command(sup, 'addSlot', { label:'test data setup', input:{ batchId, cellCode } });
      assert.equal(event.status, 200);
      assert.equal(event.body.id, batchId);
      assert.equal(event.unchanged, false);
    }
  }
  await sup.reload();
  await row(sup, 'slot', 1).waitFor();
  await check('a supervisor can add to the second selected batch', async () => {
    const response = await pick(sup, 2, 'supervisorSlots');
    await row(sup, 'slot', 2).waitFor();
    assert.equal(response.input.batchId, '2');
    assert.deepEqual(await rowIds(sup, 'slot'), [2,4]);
    const add = region(frame(sup), 'addSlot').getByRole('button');
    const caps = await (await sup.request.get(app.url() + '/api/caps')).json();
    log.secondBatchAdd = { response, visible:await add.isVisible(), capIds:caps.commands.find(c => c.id === 'addSlot')?.ids };
    assert.ok(log.secondBatchAdd.visible && await add.isEnabled(), 'Authorized batch 2 has no usable add button');
  });

  const page = await open(counter);
  const unrelated = await open(other);
  await check('same-code slots are isolated by selected batch and accessible by stable key', async () => {
    await row(page, 'slot', 1).waitFor();
    const before = await rowIds(page, 'slot');
    assert.deepEqual(before, [1]);
    assert.deepEqual(await rowIds(page, 'batch'), [1,2]);
    const picked = await pick(page, 2, 'counterSlots');
    await row(page, 'slot', 2).waitFor();
    assert.deepEqual(picked.input, { batchId:'2' });
    assert.deepEqual(picked.rows.map(item => [item._id, item.batchId, item.cellCode]), [[2,2,'S-01'], [4,2,'S-02']]);
    assert.deepEqual(await rowIds(page, 'slot'), [2,4]);
    assert.ok(await region(row(page, 'slot', 2), 'markCounted').getByRole('button').isEnabled());
    return { before, picked };
  });
  await check('a real count click sends the selected stable child key and displays the saved result', async () => {
    const mark = region(row(page, 'slot', 2), 'markCounted');
    await input(mark, 'remark').fill('二号批的界面草稿');
    const commit = await command(page, 'markCounted', {}, mark.getByRole('button'));
    assert.equal(commit.posts, 1);
    if (commit.status !== 200) {
      refused(commit, 400, 'TYPE');
      await frame(page).getByText('输入有误，请检查填写内容。', { exact:true }).first().waitFor();
      commit.draftAfter = await input(mark, 'remark').inputValue();
      assert.equal(commit.draftAfter, '二号批的界面草稿');
    }
    assert.deepEqual(commit.input, { slotId:2, remark:'二号批的界面草稿' });
    accepted(commit, 2);
    await row(page, 'slot', 2).getByText('已盘点', { exact:true }).waitFor();
  });
  await check('the other counter cannot see or mark an unassigned slot', async () => {
    await row(unrelated, 'slot', 3).waitFor();
    assert.deepEqual(await rowIds(unrelated, 'batch'), [3]);
    assert.deepEqual(await rowIds(unrelated, 'slot'), [3]);
    assert.deepEqual(await query(unrelated, 'counterSlots', { batchId:1 }), []);
    refused(await command(unrelated, 'markCounted', { input:{ slotId:1 } }), 403, 'TARGET');
  });
  await check('the request cannot enforce the selected parent for an otherwise authorized slot', async () => {
    await pick(page, 1, 'counterSlots');
    await row(page, 'slot', 1).waitFor();
    assert.deepEqual(await rowIds(page, 'slot'), [1]);
    refused(await command(page, 'markCounted', { label:'batch 1 and slot 4 from batch 2',
      input:{ batchId:1, slotId:4, remark:'跨批对照' } }), 400, 'TYPE');
    accepted(await command(page, 'markCounted', { label:'same actor and slot, omitted parent',
      input:{ slotId:4, remark:'第二批仅指定复核人可见' } }), 4);
    const saved = await query(page, 'counterSlots', { batchId:2 });
    assert.equal(saved.find(item => item._id === 4).status, 'counted');
    return { gapConfirmed:true, commandInputs:contract.commands.find(item => item.id === 'markCounted').input.map(f => f.id) };
  });
  await check('Chrome reload reads a valid server save and a repeat is denied without writes', async () => {
    accepted(await command(page, 'markCounted', { label:'numeric request for separate refresh observation',
      input:{ slotId:1, remark:'第一批仅指定复核人可见' } }), 1);
    refused(await command(page, 'markCounted', { input:{ slotId:1, remark:'复盘时不得覆盖' } }), 403, 'GUARD');
    await page.reload();
    const saved = row(page, 'slot', 1);
    await saved.getByText('已盘点', { exact:true }).waitFor();
    assert.equal(await region(saved, 'markCounted').getByRole('button').count(), 0);
    assert.equal(await frame(page).getByText('第一批仅指定复核人可见', { exact:true }).count(), 0);
  });

  const designated = await open(reviewer);
  const alternate = await open(peer);
  await check('same-role reviewers see the same counted status and only the assignee receives the remark', async () => {
    const note = '第一批仅指定复核人可见';
    await row(alternate, 'slot', 1).getByText('已盘点', { exact:true }).waitFor();
    await frame(designated).getByText(note, { exact:true }).waitFor();
    assert.equal(await frame(alternate).getByText(note, { exact:true }).count(), 0);
    assert.equal(await region(frame(alternate), 'markCounted').getByRole('button').count(), 0);
    const available = (await query(alternate, 'reviewerRemarks')).filter(r => r._id === 1);
    assert.deepEqual(available, []);
    refused(await command(alternate, 'markCounted', { input:{ slotId:3 } }), 403, 'ROLE');
  });
  await check('the designated reviewer can open batch 2 with its saved remark', async () => {
    const note = '第二批仅指定复核人可见';
    const {rows} = await pick(alternate, 2, 'reviewerRemarks');
    log.secondReviewer = { response:rows.filter(r => r._id === 4) };
    assert.deepEqual(log.secondReviewer.response.map(r => r.remark), [note]);
    await frame(alternate).getByText(note, { exact:true }).waitFor();
    assert.ok((await rowIds(alternate, 'slot')).includes(4));
  });
} catch (error) { log.harnessError = error.message; }
finally {
  await browser?.close();
  await app.close();
  writeFileSync(new URL('chrome-2.json', import.meta.url), JSON.stringify(log, null, 2) + '\n', { flag:'wx' });
}
const passed = log.checks.filter(item => item.passed).length;
console.log(JSON.stringify({ chrome:log.chrome, passed, total:log.checks.length, failed:log.checks.filter(item => !item.passed).map(item => item.name),
  harness:log.harnessError, pageErrors:log.pageErrors.length, external:log.external.length }));
if (passed !== log.checks.length || log.harnessError || log.pageErrors.length || log.external.length) process.exitCode = 1;
