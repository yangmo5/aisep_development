import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createKernelTrial } from '../../../code/agent-v1/server/core/kernel-trial.mjs';
import { createKernelHttp } from '../../../code/kernel/http.mjs';
import { tempFile } from '../../../code/kernel/test/database.mjs';

const root = fileURLToPath(new URL('./studio/lab-r2/', import.meta.url));
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const { requests } = json(join(root, 'receipt.json'));
const request = kind => join(root, 'requests', requests.find(item => item.kind === kind).requestId);
const archived = name => join(request('answer'), 'generation', name);

function archivedReplies(directory) {
  const modelRoot = join(directory, 'model');
  const [modelId] = readdirSync(modelRoot);
  const model = join(modelRoot, modelId);
  return read(join(model, 'usage.jsonl')).trim().split(/\r?\n/u).map(JSON.parse)
    .filter(item => item.event === 'call')
    .map(item => ({ ...item, content: read(join(model, item.output)) }));
}

test('lab-r2 checks the provisional in Chrome and redraws for the archived design change', { timeout: 45000 }, async t => {
  const { text, requestId } = json(join(request('opening'), 'turn.json'));
  const { body } = json(join(request('answer'), 'intent.json'));
  const replies = [...archivedReplies(request('opening')), ...archivedReplies(request('answer'))];
  const drawn = [];
  const dir = dirname(tempFile(t));
  const trial = createKernelTrial(dir, { designReview: true, modelClient: { model: 'deepseek-flash', async chat(turns) {
    const data = JSON.parse(turns.at(-1).content);
    const stage = data.draft !== undefined ? 'productReview' : data.sources ? 'expectation' :
      data.contract ? 'ui' : data.brief ? 'contract' : 'productDraft';
    const index = replies.findIndex(reply => reply.stage === stage);
    assert.notEqual(index, -1, stage);
    const [reply] = replies.splice(index, 1);
    if (stage === 'ui') drawn.push({ call: reply.call, design: data.design });
    return { content: reply.content, finishReason: reply.finish, usage: { total_tokens: reply.tokens } };
  } } });

  try {
    const turn = await trial.submit({ text, requestId });
    assert.equal(turn.status, 'clarification');
    const { hash, questions } = turn.result.intake;
    assert.deepEqual(questions.map(q => q.id), body.answers.map(answer => answer.questionId));
    await assert.rejects(trial.submit({ ...body, intakeHash: hash }), { code: 'UI_INVALID', attempts: 2 });
    assert.equal(replies.length, 0);
    assert.deepEqual(drawn.map(item => item.call), [6, 8, 9, 10]);

    const { design: firstDesign } = drawn[0];
    const { design: lastDesign } = drawn[2];
    const [first, ...rest] = firstDesign.flow;
    const [last] = lastDesign.flow;
    assert.notEqual(first.step, last.step);
    assert.deepEqual(lastDesign, { ...firstDesign, flow: [{ ...first, step: last.step }, ...rest] });

    const kernel = join(dir, 'kernel');
    const generation = readdirSync(kernel, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => join(kernel, entry.name)).find(path => existsSync(join(path, 'comparison.json')));
    assert.ok(generation);
    const replayed = name => join(generation, name);
    const beforeContract = json(replayed('contract-before-alignment.json'));
    const afterContract = json(replayed('contract.json'));
    assert.deepEqual(beforeContract, json(archived('contract-before-alignment.json')));
    assert.deepEqual(afterContract, json(archived('contract.json')));
    assert.deepEqual(afterContract, { ...beforeContract, scenarios: afterContract.scenarios });
    assert.equal(json(replayed('replay.json')).passed, true);

    for (const name of ['expectation-input.json', 'expectations.json', 'observations-1.json', 'observations-2.json']) {
      assert.deepEqual(json(replayed(name)), json(archived(name)), name);
    }
    for (const name of ['comparison-1.json', 'comparison.json']) {
      const { aligned, passedIds, disagreements } = json(replayed(name));
      const original = json(archived(name));
      assert.deepEqual({ aligned, passedIds, disagreements },
        { aligned: original.aligned, passedIds: original.passedIds, disagreements: original.disagreements });
      assert.equal(passedIds.length, 8);
      assert.equal(disagreements[0].expected.code, 'TARGET');
      assert.equal(disagreements[0].actual.code, 'GUARD');
    }

    assert.equal(read(replayed('ui-before-alignment/ui/index.html')), read(archived('ui-before-alignment/ui/index.html')));
    assert.deepEqual(json(replayed('ui-before-alignment/ui-check.json')).queries, ['list_instruments', 'list_reservations']);
    for (const attempt of [1, 2]) assert.equal(json(replayed(`ui-failure-${attempt}.json`)).failure.code, 'OUTPUT_TRUNCATED');
    assert.equal(existsSync(replayed('ui/index.html')), false);
    assert.equal(trial.view().kernel.current, undefined);
  } finally { trial.close(); }
});

test('lab-r2 provisional exposes creation, maintenance and booking to the corresponding roles in Chrome', { timeout: 45000 }, async t => {
  const require = createRequire(new URL('../../../code/package.json', import.meta.url));
  const { chromium } = require('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ?
    'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const actors = { admin: { id: 'admin', roles: ['equipment_admin'] }, member: { id: 'member', roles: ['member'] } };
  const server = createKernelHttp({ contract: json(archived('contract-before-alignment.json')),
    filename: tempFile(t), uiFile: archived('ui-before-alignment/ui/index.html'), actors, now: '2026-01-01T00:00:00.000Z' });
  let browser;
  try {
    await server.listen();
    const url = server.url();
    browser = await chromium.launch({ headless: true, executablePath });
    const open = async actor => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC' });
      page.setDefaultTimeout(5000);
      await page.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
      await page.context().addCookies([{ name: 'aisep_session', value: server.sessionCookie(actor).split('=')[1],
        url, httpOnly: true, sameSite: 'Strict' }]);
      await page.goto(url);
      return page;
    };
    const submit = async (page, id, button) => {
      const [response] = await Promise.all([
        page.waitForResponse(reply => reply.url() === `${url}/api/cmd/${id}` && reply.request().method() === 'POST'),
        button.click(),
      ]);
      assert.deepEqual(await response.json(), { status: 'ok', id: 1 });
    };

    const admin = await open(actors.admin);
    const instruments = admin.frameLocator('iframe');
    await instruments.locator('[data-aisep-command="create_instrument"] [data-aisep-input="name"]').fill('Demo instrument');
    await submit(admin, 'create_instrument', instruments.getByRole('button', { name: '建立仪器', exact: true }));
    const instrument = instruments.locator('[data-aisep-entity="instrument"][data-aisep-id="1"]');
    await instrument.getByRole('button', { name: '编辑', exact: true }).click();
    await instrument.locator('[data-aisep-input="name"]').fill('Updated instrument');
    await submit(admin, 'update_instrument', instrument.getByRole('button', { name: '保存', exact: true }));
    await instrument.getByText('Updated instrument', { exact: true }).waitFor();

    const member = await open(actors.member);
    const schedule = member.frameLocator('iframe');
    const form = schedule.locator('[data-aisep-command="book_instrument"]');
    await form.locator('[data-aisep-input="instrumentId"]').selectOption({ label: 'Updated instrument' });
    await form.locator('[data-aisep-input="start"]').fill('2026-01-02T09:00');
    await form.locator('[data-aisep-input="end"]').fill('2026-01-02T10:00');
    await submit(member, 'book_instrument', form.getByRole('button', { name: '提交预约', exact: true }));
    await schedule.locator('[data-aisep-entity="reservation"][data-aisep-id="1"] [data-aisep-field="start"]')
      .getByText('1/2 09:00', { exact: true }).waitFor();
  } finally {
    await browser?.close();
    await server.close();
  }
});
