import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { materialize } from '../gen/pipeline.mjs';
import { createKernelHttp } from '../http.mjs';
import { openStorage } from '../runtime/storage.mjs';
import { manager, memberA, memberB, organizer, reviewerA, reviewerB, workerA, workerB } from './action-availability-fixtures.mjs';
import { replayTrial, sha } from './action-availability-replay.mjs';
import { tempFile } from './database.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const evidence = process.env.AISEP_AVAILABILITY_EVIDENCE;
const actors = { organizer, memberA, memberB, manager, workerA, workerB, reviewerA, reviewerB };
const frame = page => page.frameLocator('iframe');
const row = (page, entity, id) => frame(page).locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`);
const pollView = (page, id) => frame(page).locator(`#saved[data-poll="${id}"]`).waitFor();
const warehouseView = (page, id) => frame(page).locator(`#bins[data-batch="${id}"]`).waitFor();
const button = (page, name) => frame(page).getByRole('button', { name, exact: true });
const field = (page, name) => frame(page).getByLabel(name, { exact: true });

async function useBrowser(t, name, label, viewport, run, options) {
  const dir = evidence ? mkdtempSync(join(evidence, `${label}-`)) : dirname(tempFile(t));
  const log = { mode: 'fixed product responses and real browser actions', viewport, entries: [] };
  let app, browser;
  try {
    const { working, filename, turn, calls } = await replayTrial(dir, name, options);
    const { contract, extern = {}, html } = working;
    const uiFile = join(dir, 'index.html');
    writeFileSync(uiFile, html);
    const externDir = materialize(join(dir, 'served'), contract, extern);
    log.workVersion = working.number;
    log.contractSha256 = sha(JSON.stringify(contract));
    log.guideInPrompts = calls.filter(call => ['ui', 'contract'].includes(call.stage));
    log.independent = turn.result.verification;
    if (evidence) writeFileSync(join(dir, 'work-version.json'), JSON.stringify(working, null, 2) + '\n');
    app = createKernelHttp({ contract, filename, externDir, uiFile, actors });
    await app.listen();
    browser = await chromium.launch({ headless: true, executablePath });
    log.chrome = browser.version();
    const errors = [];
    const posts = [];
    const open = async actor => {
      const page = await browser.newPage({ viewport });
      page.setDefaultTimeout(8000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (request.method() === 'POST') posts.push(request.url());
      });
      await page.context().addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1],
        url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
      await page.goto(app.url());
      return page;
    };
    function state() {
      const store = openStorage(contract, filename);
      try { return store.stateDigest(); } finally { store.close(); }
    }
    const collect = async (response, details) => {
      const body = await response.json();
      log.entries.push({ ...details, status: response.status(), body });
      return body;
    };
    async function click(page, control, id, input, expected, keyboard = false) {
      const before = expected === 200 ? undefined : state();
      const count = posts.length;
      const pending = page.waitForResponse(r => r.url() === `${app.url()}/api/cmd/${id}` && r.request().method() === 'POST');
      await (keyboard ? control.press('Enter') : control.click());
      const response = await pending;
      assert.deepEqual(response.request().postDataJSON(), input);
      const reply = await collect(response, { operation: id, path: keyboard ? 'keyboard' : 'click', input });
      assert.equal(response.status(), expected);
      assert.equal(posts.length - count, 1, 'one user action sends one command');
      if (before !== undefined) {
        assert.equal(state(), before);
        log.entries.at(-1).databaseUnchanged = true;
      }
      return reply;
    }
    async function direct(page, id, input, expected, code) {
      const before = expected === 200 ? undefined : state();
      const response = await page.request.post(`${app.url()}/api/cmd/${id}`, { data: input });
      const reply = await collect(response, { operation: id, path: 'direct HTTP', input });
      assert.equal(response.status(), expected);
      if (before !== undefined) {
        assert.equal(reply.code, code);
        assert.equal(state(), before);
        log.entries.at(-1).databaseUnchanged = true;
      }
      return reply;
    }
    async function read(page, query, input) {
      const response = await page.request.get(`${app.url()}/api/q/${query}?${new URLSearchParams(input)}`);
      const result = await collect(response, { operation: query, path: 'direct HTTP', input });
      assert.equal(response.status(), 200);
      return result.rows;
    }
    async function capability(page, id) {
      const result = await (await page.request.get(`${app.url()}/api/caps`)).json();
      const cap = result.commands.find(item => item.id === id);
      log.entries.push({ operation: id, path: 'caps', cap });
      return cap;
    }
    async function screenshot(page, file) {
      if (evidence) await page.screenshot({ path: join(dir, file) });
    }
    await run({ open, click, direct, read, capability, screenshot, log });
    assert.deepEqual(errors, []);
    log.passed = true;
  } catch (error) {
    log.failed = error.stack;
    throw error;
  } finally {
    await browser?.close();
    await app?.close();
    if (evidence) writeFileSync(join(dir, 'chrome.json'), JSON.stringify(log, null, 2) + '\n');
  }
}

async function setupPoll(context, { temporary = false } = {}) {
  const page = await context.open(organizer);
  for (const title of ['周五讨论', '周六讨论']) {
    await field(page, '活动名称').fill(title);
    await context.click(page, button(page, '创建活动'), 'createPoll', { title }, 200);
    await frame(page).getByRole('option', { name: title, exact: true }).waitFor({ state: 'attached' });
    await pollView(page, 1);
  }
  for (const pollId of [1, 2]) {
    await field(page, '活动').selectOption(String(pollId));
    await pollView(page, pollId);
    for (const [index, label] of ['09:00', '11:00'].entries()) {
      await field(page, '候选时间').fill(label);
      await context.click(page, button(page, '添加空档'), 'addOption', { pollId, label }, 200);
      await row(page, 'Entry', (pollId - 1) * 2 + index + 1).waitFor();
    }
  }
  await field(page, '活动').selectOption('1');
  await pollView(page, 1);
  if (temporary) {
    await field(page, '候选时间').fill('临时候选');
    await context.click(page, button(page, '添加空档'), 'addOption', { pollId: 1, label: '临时候选' }, 200);
    await row(page, 'Entry', 5).waitFor();
  }
  return page;
}

async function selected(page) {
  return frame(page).locator('#saved [data-aisep-id] input:checked').evaluateAll(nodes => nodes.map(node =>
    Number(node.closest('[data-aisep-id]').dataset.aisepId)).sort((a, b) => a - b));
}

test('the product corrects the missing lookup before the fixed page offers a real target', { timeout: 90000 }, async t => {
  await useBrowser(t, 'poll', 'chrome-recovered', { width: 1440, height: 900 }, async context => {
    assert.deepEqual(context.log.guideInPrompts.map(({ stage, correction }) => [stage, correction?.code]),
      [['contract', undefined], ['contract', 'TARGET_CAPABILITY_MISSING'], ['ui', undefined]]);
    const page = await setupPoll(context);
    await row(page, 'Entry', 2).waitFor();
    assert.deepEqual((await context.capability(page, 'removeOption')).ids, [1, 2, 3, 4]);
    assert.equal(await button(page, '移除空档').count(), 2);
    assert.equal(await row(page, 'Entry', 3).count(), 0);
    await context.screenshot(page, 'recovered-action.png');
    await context.click(page, row(page, 'Entry', 2).getByRole('button'), 'removeOption', { pollId: 1, entryId: 2 }, 200);
    await row(page, 'Entry', 2).waitFor({ state: 'detached' });
  }, { repairMissingLookup: true });
});

test('real clicks save and replace private sets, reread counts and isolate parents', { timeout: 90000 }, async t => {
  await useBrowser(t, 'poll', 'chrome-poll', { width: 1440, height: 900 }, async context => {
    const lead = await setupPoll(context, { temporary: true });
    assert.deepEqual((await context.capability(lead, 'removeOption')).ids, [1, 2, 3, 4, 5]);
    assert.equal(await button(lead, '移除空档').count(), 3);
    assert.equal(await row(lead, 'Entry', 3).count(), 0);

    assert.equal(memberA.attrs.displayName, memberB.attrs.displayName);
    const a = await context.open(memberA);
    await pollView(a, 1);
    await row(a, 'Entry', 5).getByRole('checkbox').check();
    await context.click(lead, row(lead, 'Entry', 5).getByRole('button'), 'removeOption', { pollId: 1, entryId: 5 }, 200, true);
    await row(lead, 'Entry', 5).waitFor({ state: 'detached' });
    const rejected = await context.click(a, button(a, '保存整组选项'), 'saveChoices', { pollId: 1, selected: '[5]' }, 403);
    assert.equal(rejected.code, 'ENSURES');
    assert.deepEqual(await selected(a), [5]);
    assert.deepEqual(await context.read(a, 'readMyChoices', { pollId: 1 }), []);
    await a.reload();
    await pollView(a, 1);

    await row(a, 'Entry', 1).getByRole('checkbox').check();
    await row(a, 'Entry', 2).getByRole('checkbox').check();
    await context.click(a, button(a, '保存整组选项'), 'saveChoices', { pollId: 1, selected: '[1,2]' }, 200, true);
    await row(a, 'Entry', 1).getByText(/1 人.*并列领先/u).waitFor();
    const stale = await context.click(lead, row(lead, 'Entry', 1).getByRole('button'), 'removeOption', { pollId: 1, entryId: 1 }, 403);
    assert.equal(stale.code, 'GUARD');
    const b = await context.open(memberB);
    await pollView(b, 1);
    assert.deepEqual(await selected(b), []);
    await row(b, 'Entry', 2).getByRole('checkbox').check();
    await context.click(b, button(b, '保存整组选项'), 'saveChoices', { pollId: 1, selected: '[2]' }, 200);
    await row(b, 'Entry', 2).getByText(/2 人.*领先/u).waitFor();

    await field(a, '活动').selectOption('2');
    await pollView(a, 2);
    assert.deepEqual(await selected(a), []);
    await row(a, 'Entry', 4).getByRole('checkbox').check();
    await context.click(a, button(a, '保存整组选项'), 'saveChoices', { pollId: 2, selected: '[4]' }, 200);
    await row(a, 'Entry', 4).getByText(/1 人.*领先/u).waitFor();
    await field(a, '活动').selectOption('1');
    await pollView(a, 1);
    assert.deepEqual(await selected(a), [1, 2]);
    await row(a, 'Entry', 2).getByRole('checkbox').uncheck();
    await context.click(a, button(a, '保存整组选项'), 'saveChoices', { pollId: 1, selected: '[1]' }, 200);
    await row(a, 'Entry', 2).getByText(/1 人.*并列领先/u).waitFor();
    await context.screenshot(a, 'poll-tie-a.png');
    await context.direct(a, 'saveChoices', { pollId: 1, selected: '[1,4]' }, 403, 'ENSURES');
    await context.direct(a, 'saveChoices', { pollId: 1, selected: '[1,1]' }, 403, 'ENSURES');
    await context.direct(lead, 'removeOption', { pollId: 1, entryId: 4 }, 403, 'GUARD');
    assert.deepEqual(await context.read(b, 'readTotals', { pollId: 1, _id: 6 }), []);

    await Promise.all([a.reload(), b.reload()]);
    await Promise.all([pollView(a, 1), pollView(b, 1)]);
    const old = { member1: await selected(a), member2: await selected(b), sameDisplayName: memberA.attrs.displayName };
    assert.deepEqual(old, { member1: [1], member2: [2], sameDisplayName: '林宁' });
    context.log.entries.push({ restored: old, poll: 1 });
    await field(a, '活动').selectOption('2');
    await pollView(a, 2);
    assert.deepEqual(await selected(a), [4]);
    await context.screenshot(a, 'poll-restored-other-parent.png');
  });
});

async function setupWarehouse(context) {
  const page = await context.open(manager);
  const batches = [[1, '甲批', workerA, reviewerA], [2, '乙批', workerA, reviewerB], [3, '丙批', workerB, reviewerB]];
  for (const [id, title, worker, reviewer] of batches) {
    await field(page, '批次名称').fill(title);
    await field(page, '盘点员账户').fill(worker.id);
    await field(page, '复核人账户').fill(reviewer.id);
    await context.click(page, button(page, '创建批次'), 'createBatch', { title, worker: worker.id, reviewer: reviewer.id }, 200);
    await frame(page).getByRole('option', { name: title, exact: true }).waitFor({ state: 'attached' });
    if (id === 1) await warehouseView(page, 1);
  }
  for (const [i, batchId, label] of [[1, 1, 'A-01'], [2, 1, 'A-02'], [3, 2, 'A-01'], [4, 3, 'A-01']]) {
    await field(page, '批次').selectOption(String(batchId));
    await warehouseView(page, batchId);
    await field(page, '货格编号').fill(label);
    await context.click(page, button(page, '添加货格'), 'addBin', { batchId, label }, 200);
    await row(page, 'Bin', i).waitFor();
  }
}

test('parent assignments and designated same-role readers carry through real clicks and public queries', { timeout: 90000 }, async t => {
  await useBrowser(t, 'stock', 'chrome-stock', { width: 1280, height: 800 }, async context => {
    await setupWarehouse(context);
    const a = await context.open(workerA);
    const stale = await context.open(workerA);
    const b = await context.open(workerB);
    await Promise.all([warehouseView(a, 1), warehouseView(stale, 1), warehouseView(b, 3)]);
    assert.deepEqual((await context.capability(a, 'countBin')).ids, [1, 2, 3]);
    assert.deepEqual((await context.capability(b, 'countBin')).ids, [4]);
    assert.equal(await button(a, '标为已盘点').count(), 2);
    const first = row(a, 'Bin', 1);
    await first.getByLabel('备注').fill('封口朝上');
    await context.click(a, first.getByRole('button'), 'countBin', { binId: 1, batchId: 1, note: '封口朝上' }, 200);
    await first.getByText('已盘点', { exact: true }).waitFor();
    assert.equal(await first.getByRole('button').count(), 0);
    const old = row(stale, 'Bin', 1);
    await old.getByLabel('备注').fill('应保留的重试输入');
    const denied = await context.click(stale, old.getByRole('button'), 'countBin', { binId: 1, batchId: 1, note: '应保留的重试输入' }, 403);
    assert.equal(denied.code, 'GUARD');
    assert.equal(await old.getByLabel('备注').inputValue(), '应保留的重试输入');
    await context.direct(a, 'countBin', { batchId: 1, binId: 3 }, 403, 'GUARD');
    await context.direct(a, 'countBin', { batchId: 3, binId: 4 }, 403, 'TARGET');
    await context.direct(b, 'countBin', { batchId: 1, binId: 1 }, 403, 'TARGET');
    assert.deepEqual(await context.read(a, 'resolveBin', { binId: 4 }), []);
    assert.deepEqual(await context.read(a, 'viewBins', { batchId: 3 }), []);

    const reader = await context.open(reviewerA);
    const peer = await context.open(reviewerB);
    await Promise.all([warehouseView(reader, 1), warehouseView(peer, 1)]);
    assert.deepEqual(await context.read(reader, 'readMyNotes', { batchId: 1, _id: 1 }), [{ _id: 1, note: '封口朝上' }]);
    assert.deepEqual(await context.read(peer, 'readMyNotes', { batchId: 1, _id: 1 }), []);
    await row(reader, 'Bin', 1).getByText('封口朝上', { exact: true }).waitFor();
    await row(peer, 'Bin', 1).getByText('已盘点', { exact: true }).waitFor();
    assert.equal(await row(peer, 'Bin', 1).getByText('封口朝上', { exact: true }).count(), 0);
    await context.screenshot(reader, 'stock-designated-reader.png');
    await context.screenshot(peer, 'stock-other-reviewer.png');

    await field(a, '批次').selectOption('2');
    await warehouseView(a, 2);
    assert.equal(await row(a, 'Bin', 1).count(), 0);
    const other = row(a, 'Bin', 3);
    await other.getByLabel('备注').fill('标贴完好');
    await context.click(a, other.getByRole('button'), 'countBin', { binId: 3, batchId: 2, note: '标贴完好' }, 200, true);
    await other.getByText('已盘点', { exact: true }).waitFor();
    await a.reload();
    await warehouseView(a, 1);
    await row(a, 'Bin', 1).getByText('已盘点', { exact: true }).waitFor();
    await field(peer, '批次').selectOption('2');
    await warehouseView(peer, 2);
    await row(peer, 'Bin', 3).getByText('标贴完好', { exact: true }).waitFor();
  });
});
