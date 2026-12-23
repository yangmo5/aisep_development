import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { generateUi } from '../gen/pipeline.mjs';
import { applyViewEdits } from '../gen/view-revision.mjs';
import { createKernelHttp } from '../http.mjs';
import { openStorage } from '../runtime/storage.mjs';
import { validateUi } from '../ui-check.mjs';
import { tempFile } from './database.mjs';

const archive = new URL('../../../proposal/evidence/2026-12-23-workspace/availability/stock-low-limit-01/', import.meta.url);
const evidence = new URL('../../identity/', archive);
const original = readFileSync(new URL('candidate.html', archive), 'utf8');
const working = JSON.parse(readFileSync(new URL('work-version.json', archive), 'utf8'));
const edits = readFileSync(new URL('page-edits.json', evidence), 'utf8');
const corrected = applyViewEdits(original, edits).trim();
const sha = text => createHash('sha256').update(text).digest('hex');
const writeEvidence = (file, data) => {
  if (process.env.AISEP_IDENTITY_EVIDENCE === '1') writeFileSync(new URL(file, evidence), JSON.stringify(data, null, 2) + '\n');
};

test('the normal UI validator finds the missing action after switching the original generated page', async () => {
  assert.equal(original, working.html);
  await assert.rejects(validateUi(working.contract, original), error => {
    assert.equal(error.code, 'UI_TARGET_SWITCH');
    assert.equal(error.diagnostic.command, 'addSlot');
    assert.equal(error.diagnostic.previousParent, 1);
    assert.equal(error.diagnostic.parent, 2);
    assert.deepEqual(error.diagnostic.capabilityIds, [1, 2]);
    return true;
  });
});

test('the product UI correction lane keeps the contract and installs the narrow archived-page edits', async t => {
  const dir = dirname(tempFile(t));
  const calls = [];
  const { scenarios, ...viewContract } = working.contract;
  const result = await generateUi({
    contract: working.contract, labels: working.labels, design: working.design, dir,
    previous: working, request: '修正父项切换、目标绑定及保存后的读回，保留已有界面和规则。', uiRequested: true,
    async ask(stage, prompt, data, retry) {
      assert.equal(stage, 'ui');
      assert.equal(data.previousHtml, original);
      assert.ok(prompt.includes('aisep.recordFromDom(rows, token)'));
      assert.ok(prompt.includes('aisep.actionRows(cmd, rows, {field, id})'));
      assert.deepEqual(data.contract, viewContract);
      calls.push({ stage, retry, ...(retry && { failure: data.failure }) });
      if (!retry) return original;
      assert.equal(data.failure.code, 'UI_TARGET_SWITCH');
      assert.equal(data.previousOutput, original);
      return edits;
    },
  });
  assert.equal(result.attempts, 2);
  assert.equal(result.html, corrected);
  const check = JSON.parse(readFileSync(join(dir, 'ui-check.json'), 'utf8'));
  assert.deepEqual(check.targets.map(({ command, previousParent, parent, input, readback }) =>
    ({ command, previousParent, parent, input, readback })),
  [{ command: 'addSlot', previousParent: 1, parent: 2, input: { batchId: 2 }, readback: true }]);
  writeEvidence('product-ui-replay.json', { modelCalls: 0, correction: 'local fixed UI edits',
    contractSha256: sha(JSON.stringify(working.contract)), originalSha256: sha(original), correctedSha256: sha(result.html), calls, targets: check.targets });
});

const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const frame = page => page.frameLocator('iframe');
const row = (page, entity, id) => frame(page).locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`);
const area = (page, command) => frame(page).locator(`[data-aisep-command="${command}"]`);
const field = (scope, name) => scope.locator(`[data-aisep-input="${name}"]`);
const input = (actor, role) => ({ id: actor, roles: [role] });
const actors = {
  lead: input('sup1', 'supervisor'), assigned: input('c1', 'counter'), other: input('c2', 'counter'),
  reviewerA: input('r1', 'reviewer'), reviewerB: input('r2', 'reviewer'),
};

test('corrected archive completes real second-parent writes, refresh and same-role isolation', { timeout: 40000 }, async t => {
  const filename = tempFile(t);
  const uiFile = join(dirname(filename), 'index.html');
  writeFileSync(uiFile, corrected);
  const { contract } = working;
  const app = createKernelHttp({ contract, uiFile, filename, actors });
  const log = { mode: 'archived UI with fixed local edits, real isolated Chrome and kernel HTTP', modelCalls: 0,
    chrome: null, checks: [], actions: [], reads: [], pageErrors: [], external: [] };
  const posts = [];
  let browser;
  let activePage;
  const endpoint = (response, path, method) => new URL(response.url()).pathname === path && response.request().method() === method;
  const digest = () => {
    const storage = openStorage(contract, filename);
    try { return storage.stateDigest(); } finally { storage.close(); }
  };
  async function open(actor) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === app.url()) return route.continue();
      log.external.push(route.request().url());
      return route.abort();
    });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
      url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    page.on('request', request => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
    page.on('pageerror', error => log.pageErrors.push(error.message));
    activePage = page;
    await page.goto(app.url());
    await frame(page).getByRole('heading', { name: '货格盘点', exact: true }).waitFor();
    return page;
  }
  async function readFromPage(page, name, parent, interact) {
    const pending = page.waitForResponse(response => endpoint(response, `/api/q/${name}`, 'GET') &&
      (parent === undefined || new URL(response.url()).searchParams.get('batchId') === String(parent)));
    const [response] = await Promise.all([pending, interact()]);
    assert.equal(response.status(), 200);
    const { rows } = await response.json();
    log.reads.push({ query: name, parent, rows });
    return rows;
  }
  const pick = (page, parent, query, filtered = true) => readFromPage(page, query, filtered ? parent : undefined,
    () => row(page, 'batch', parent).click());
  async function commit(page, name, button, expectedInput, activation = 'click') {
    const count = posts.length;
    const [response] = await Promise.all([page.waitForResponse(response => endpoint(response, `/api/cmd/${name}`, 'POST')),
      activation === 'Enter' ? button.press('Enter') : button.click()]);
    const entry = { command: name, activation, input: response.request().postDataJSON(), status: response.status(),
      body: await response.json(), posts: posts.length - count };
    log.actions.push(entry);
    assert.equal(entry.posts, 1);
    assert.deepEqual(entry.input, expectedInput);
    assert.equal(entry.status, 200);
    return entry.body;
  }
  const visibleStatus = (page, id, status) => row(page, 'slot', id).first().getByText(status, { exact: true }).waitFor();
  try {
    await app.listen();
    browser = await chromium.launch({ headless: true, executablePath });
    log.chrome = browser.version();
    const lead = await open(actors.lead);
    for (const [i, [counterId, reviewerId]] of [['c1', 'r1'], ['c1', 'r2'], ['c2', 'r2']].entries()) {
      const form = area(lead, 'createBatch');
      await field(form, 'counterId').fill(counterId);
      await field(form, 'reviewerId').fill(reviewerId);
      assert.equal(await field(form, 'counterId').inputValue(), counterId);
      assert.equal(await field(form, 'reviewerId').inputValue(), reviewerId);
      assert.equal((await commit(lead, 'createBatch', form.getByRole('button'), { counterId, reviewerId }, 'Enter')).id, i + 1);
      await row(lead, 'batch', i + 1).waitFor();
    }
    for (const batchId of [1, 2, 3]) {
      if (batchId > 1) await pick(lead, batchId, 'supervisorSlots');
      const add = area(lead, 'addSlot');
      await field(add, 'cellCode').fill('S-01');
      const rows = await readFromPage(lead, 'supervisorSlots', batchId, () =>
        commit(lead, 'addSlot', add.getByRole('button'), { batchId, cellCode: 'S-01' }));
      assert.deepEqual(rows.map(({ _id, batchId }) => [_id, batchId]), [[batchId, batchId]]);
      await visibleStatus(lead, batchId, '未盘点');
    }
    await pick(lead, 2, 'supervisorSlots');
    await visibleStatus(lead, 2, '未盘点');
    assert.equal(await area(lead, 'addSlot').getByRole('button').isEnabled(), true);
    log.checks.push('first, second and third authorized parents each add the same label under their own numeric key');

    const worker = await open(actors.assigned);
    await visibleStatus(worker, 1, '未盘点');
    const selected = await pick(worker, 2, 'counterSlots');
    assert.deepEqual(selected.map(({ _id, batchId }) => [_id, batchId]), [[2, 2]]);
    await visibleStatus(worker, 2, '未盘点');
    assert.equal(await row(worker, 'slot', 1).count(), 0);
    const mark = area(worker, 'markCounted');
    const remark = '二号批的界面草稿';
    await field(mark, 'remark').fill(remark);
    const before = digest();
    const count = posts.length;
    // A deliberate wrong binding for a child this same identity can operate on under parent 1.
    await field(mark, 'slotId').evaluate(control => { control.value = '1'; });
    await mark.getByRole('button').click();
    await frame(worker).getByText('目标不可见或不存在，请刷新后重试。', { exact: true }).waitFor();
    assert.equal(posts.length, count);
    assert.equal(digest(), before);
    assert.equal(await field(mark, 'remark').inputValue(), remark);
    await pick(worker, 1, 'counterSlots');
    await visibleStatus(worker, 1, '未盘点');
    assert.equal(await area(worker, 'markCounted').getByRole('button').isEnabled(), true);
    assert.equal(await field(area(worker, 'markCounted'), 'remark').inputValue(), '');
    await pick(worker, 2, 'counterSlots');
    await visibleStatus(worker, 2, '未盘点');
    assert.equal(await field(mark, 'remark').inputValue(), remark);
    log.checks.push('tampered different-parent binding sends zero writes and the real first-parent target stays available');

    const reread = await readFromPage(worker, 'counterSlots', 2, () =>
      commit(worker, 'markCounted', mark.getByRole('button'), { slotId: 2, remark }));
    assert.deepEqual(reread.map(({ _id, status }) => [_id, status]), [[2, 'counted']]);
    await visibleStatus(worker, 2, '已盘点');
    assert.equal(await mark.getByRole('button').count(), 0);
    await worker.reload();
    await visibleStatus(worker, 1, '未盘点');
    await pick(worker, 2, 'counterSlots');
    await visibleStatus(worker, 2, '已盘点');
    assert.equal(await frame(worker).getByText(remark, { exact: true }).count(), 0);
    log.checks.push('same selected child is saved once and gets the server status immediately and after reload');

    const delayed = Promise.withResolvers();
    const firstParent = url => url.pathname === '/api/q/counterSlots' && url.searchParams.get('batchId') === '1';
    await worker.route(firstParent, async route => {
      const response = await route.fetch();
      await delayed.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    try {
      await Promise.all([worker.waitForRequest(request => firstParent(new URL(request.url()))), row(worker, 'batch', 1).click()]);
      await pick(worker, 2, 'counterSlots');
      await visibleStatus(worker, 2, '已盘点');
      await frame(worker).locator('body').evaluate(() => {
        window.addEventListener('message', function receive(event) {
          if (event.source !== window.parent || event.data?.type !== 'aisep:response' ||
              !event.data?.value?.rows?.some(row => row.batchId === 1)) return;
          window.removeEventListener('message', receive);
          requestAnimationFrame(() => requestAnimationFrame(() => { document.body.dataset.testOldParent = 'settled'; }));
        });
      });
      delayed.resolve();
      await frame(worker).locator('body[data-test-old-parent="settled"]').waitFor();
      await visibleStatus(worker, 2, '已盘点');
      assert.equal(await row(worker, 'slot', 1).count(), 0);
    } finally { delayed.resolve(); }
    log.checks.push('a late real response for parent 1 does not replace the selected parent 2');

    const other = await open(actors.other);
    await visibleStatus(other, 3, '未盘点');
    assert.equal(await row(other, 'batch', 2).count(), 0);
    assert.equal(await row(other, 'slot', 2).count(), 0);
    const unchanged = digest();
    const denied = await other.request.post(`${app.url()}/api/cmd/markCounted`, { data: { slotId: 2 } });
    assert.equal(denied.status(), 403);
    assert.equal((await denied.json()).code, 'TARGET');
    assert.equal(digest(), unchanged);
    log.checks.push('another counter sees its own same-label child and cannot write the saved child');

    const a = await open(actors.reviewerA);
    const b = await open(actors.reviewerB);
    assert.deepEqual((await pick(a, 2, 'reviewerRemarks', false)).filter(row => row._id === 2), []);
    await visibleStatus(a, 2, '已盘点');
    assert.equal(await frame(a).getByText(remark, { exact: true }).count(), 0);
    assert.deepEqual((await pick(b, 2, 'reviewerRemarks', false)).filter(row => row.remark).map(row => row.remark), [remark]);
    await frame(b).getByText(remark, { exact: true }).waitFor();
    await pick(b, 1, 'reviewerRemarks', false);
    await visibleStatus(b, 1, '未盘点');
    assert.equal(await frame(b).getByText(remark, { exact: true }).count(), 0);
    log.checks.push('both reviewers see status under the same parent and only the designated reviewer sees the note there');
    assert.deepEqual(log.pageErrors, []);
    assert.deepEqual(log.external, []);
    log.passed = true;
  } catch (error) {
    log.failure = error.message;
    log.attemptedPosts = posts;
    if (activePage) log.feedback = await frame(activePage).locator('#live').textContent({ timeout: 500 }).catch(() => undefined);
    throw error;
  } finally {
    await browser?.close();
    await app.close();
    writeEvidence('corrected-chrome.json', log);
  }
});
