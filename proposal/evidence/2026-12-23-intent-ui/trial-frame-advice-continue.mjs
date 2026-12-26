import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStudioTrial } from './trial-browser.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const studioRoot = join(root, 'studio');
const trialRoot = join(root, 'trials');
const origin = 'http://127.0.0.1:4385';

async function readReceipt(caseId) {
  const receipt = JSON.parse(await readFile(join(studioRoot, caseId, 'receipt.json'), 'utf8'));
  if (receipt.caseId !== caseId || !/^p_\d{8}_[a-f0-9]{6}$/u.test(receipt.projectId)) throw new Error(`Invalid authorized receipt: ${caseId}`);
  return receipt;
}

function projectData(receipt) {
  return { id: receipt.projectId, title: receipt.title };
}

async function writeAcceptance(caseId, runId, content) {
  const directory = join(trialRoot, caseId, runId);
  await writeFile(join(directory, 'acceptance.md'), `${content.trim()}\n`, { flag: 'wx' });
}

async function pageText(frame) {
  return frame.locator('body').innerText();
}

async function visibleRecords(frame) {
  return frame.locator('[data-aisep-entity][data-aisep-id]').evaluateAll(elements => elements
    .filter(element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
    .map(element => ({
      entity: element.dataset.aisepEntity,
      id: element.dataset.aisepId,
      text: element.innerText,
      fields: [...element.querySelectorAll('[data-aisep-field]')].map(field => ({
        name: field.dataset.aisepField,
        text: field.innerText,
      })),
    })));
}

function summarizeRows(rows) {
  return rows.map(row => ({
    id: Number.isSafeInteger(row._id) ? row._id : undefined,
    fields: Object.keys(row).sort(),
    values: Object.fromEntries(Object.entries(row).filter(([key]) => !['_createdAt', '_rev'].includes(key))),
  }));
}

const actorLabels = {
  'maker-1': /画框师傅甲/u,
  'maker-2': /画框师傅乙/u,
  'member-1': /组员甲/u,
  'member-2': /组员乙/u,
  'host-1': /主持人甲/u,
  'host-2': /主持人乙/u,
};

async function visibleActor(page) {
  const button = page.getByRole('button', { name: /切换试用身份 ·/u });
  await button.waitFor({ state: 'visible' });
  return button;
}

async function switchActor(page, ready, actorId) {
  const trigger = await visibleActor(page);
  await trigger.click();
  const group = page.getByRole('group', { name: '切换试用身份' });
  await group.waitFor({ state: 'visible' });
  const options = group.getByRole('button');
  const count = await options.count();
  for (let index = 0; index < count; index += 1) {
    const option = options.nth(index);
    if (actorLabels[actorId] && actorLabels[actorId].test(await option.innerText())) {
      await option.click();
      await ready();
      const active = await visibleActor(page);
      assert.match(await active.getAttribute('aria-label'), actorLabels[actorId]);
      return;
    }
  }
  throw new Error(`Visible trial identity option not found: ${actorId}`);
}

async function runFrame(receipt) {
  const runId = `live-${Date.now()}`;
  const report = await runStudioTrial({ approvedProject: projectData(receipt), caseId: 'frame', runId }, async ({ page, frame, ready, command, readsSince, capture, begin, record }) => {
    let checks = [];
    const check = (name, passed, actual) => {
      checks.push({ name, passed, actual });
      record({ observation: name, passed, actual });
    };
    begin('initial');
    await ready();
    const width = frame.locator('input[name="widthCm"]');
    const height = frame.locator('input[name="heightCm"]');
    const count = frame.locator('input[name="frameCount"]');
    const calculate = frame.getByRole('button', { name: '计算总用料', exact: true });
    check('initial-controls', await width.isEnabled() && await height.isEnabled() && await count.isEnabled() && await calculate.isEnabled(), await pageText(frame));
    await capture('00-initial');

    begin('invalid');
    await width.fill('23');
    await height.fill('41');
    await count.fill('');
    await calculate.focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    const invalidText = await pageText(frame);
    const invalidVisibleFeedback = /(?:必填|至少|不足|无法|错误|需要)/u.test(invalidText);
    check('invalid-missing-count', invalidVisibleFeedback, { text: invalidText, commandSubmitted: false, expected: '拒绝且不产生结果' });
    await capture('01-invalid-missing-count');

    begin('first-success');
    await count.fill('3');
    let first;
    try {
      first = await command(() => calculate, { keyboard: true });
      const reads = await readsSince(first.responseOrder, { summarizeRows });
      const text = await pageText(frame);
      check('first-success', /3\.84/u.test(text), { input: { widthCm: 23, heightCm: 41, frameCount: 3 }, expectedMeters: 3.84, command: first, reads, text });
    } catch (error) {
      check('first-success', false, { reason: error.message });
    }
    await capture('02-first-3-84m');

    begin('second-success');
    await width.fill('100');
    await height.fill('25');
    await count.fill('2');
    let second;
    try {
      second = await command(() => calculate);
      const reads = await readsSince(second.responseOrder, { summarizeRows });
      const text = await pageText(frame);
      check('second-success', /5(?:\.00)?/u.test(text), { input: { widthCm: 100, heightCm: 25, frameCount: 2 }, expectedMeters: 5, command: second, reads, text });
    } catch (error) {
      check('second-success', false, { reason: error.message });
    }
    await capture('03-second-5m');

    begin('other-identity');
    await switchActor(page, ready, 'maker-2');
    const otherText = await pageText(frame);
    check('other-identity-isolated', /还没有计算结果/u.test(otherText) && !/5(?:\.00)?/u.test(otherText), { actor: 'maker-2', text: otherText });
    await capture('04-maker-2-isolated');

    begin('reload-other-identity');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    const reloadOtherText = await pageText(frame);
    check('reload-maker-2', /还没有计算结果/u.test(reloadOtherText) && !/5(?:\.00)?/u.test(reloadOtherText), { actor: 'maker-2', text: reloadOtherText });
    await capture('05-reload-maker-2');

    begin('back-to-first-identity');
    await switchActor(page, ready, 'maker-1');
    const backText = await pageText(frame);
    check('maker-1-after-reload', /5(?:\.00)?/u.test(backText), { actor: 'maker-1', text: backText });
    await capture('06-maker-1-after-reload');

    return checks.every(item => item.passed) ? 'passed' : 'failed';
  });
  await writeAcceptance('frame', runId, `
# frame 实际右栏验收

- 来源项目：${receipt.projectId} · ${receipt.title}
- 服务：${origin}
- 运行目录：${runId}
- 结果：${report.outcome}
- 浏览器：隔离 Chrome，1440×900，中文界面
- 业务手算：23×41 厘米、3 框为 3.84 米。100×25 厘米、2 框为 5 米。
- 真实覆盖：${report.steps.map(step => `${step.observation}=${step.passed}`).join('，')}
- 截图：${report.captures.join(', ')}
- 请求记录：${JSON.stringify(report.requests)}
- 失败或阻断：${JSON.stringify(report.stop ?? null)}
`);
  return report;
}

async function runAdviceContinuation(receipt) {
  const runId = `live-${Date.now()}`;
  const marker = Date.now().toString(36);
  const secondText = `试用-${marker}-乙：会后请把材料收回储物柜。`;
  const report = await runStudioTrial({ approvedProject: projectData(receipt), caseId: 'advice', runId }, async ({ page, frame, ready, command, readsSince, capture, begin, record, mark }) => {
    const checks = [];
    const check = (name, passed, actual) => {
      checks.push({ name, passed, actual });
      record({ observation: name, passed, actual });
    };
    begin('member-2-before');
    await ready();
    await switchActor(page, ready, 'member-2');
    const member2Before = await pageText(frame);
    check('member-2-does-not-see-member-1-text', !/试用-mxz0se72-甲/u.test(member2Before), { actor: 'member-2', text: member2Before });
    await capture('00-member-2-before');

    begin('member-2-submit');
    const body = frame.locator('textarea[name="body"]');
    const submit = frame.getByRole('button', { name: '提交意见', exact: true });
    await body.fill(secondText);
    let second;
    try {
      second = await command(() => submit);
      const reads = await readsSince(second.responseOrder, { requireRead: false, summarizeRows });
      const text = await pageText(frame);
      check('member-2-submit', /(?:已送达|提交成功|成功|收到)/u.test(text), { actor: 'member-2', body: secondText, command: second, reads, text });
    } catch (error) {
      check('member-2-submit', false, { reason: error.message });
    }
    await capture('01-member-2-submitted');

    begin('host-1-read');
    const hostOrder = mark();
    await switchActor(page, ready, 'host-1');
    const hostReads = await readsSince(hostOrder, { requireRead: true, summarizeRows });
    const hostText = await pageText(frame);
    const hostRecords = await visibleRecords(frame);
    const hasFirst = /试用-mxz0se72-甲/u.test(hostText);
    const hasSecond = new RegExp(secondText.replace(/[.*+?^${}()|[\[\]\\]/gu, '\\$&'), 'u').test(hostText);
    const noAuthorText = !/(?:组员甲|组员乙|提交人|作者|member-1|member-2)/u.test(hostText);
    check('host-1-anonymous-read', hasFirst && hasSecond && noAuthorText, { actor: 'host-1', hasFirst, hasSecond, noAuthorText, reads: hostReads, records: hostRecords, text: hostText });
    await capture('02-host-1-anonymous-read');

    begin('host-reload');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    const hostReloadText = await pageText(frame);
    const hostReloadRecords = await visibleRecords(frame);
    const reloadFirst = /试用-mxz0se72-甲/u.test(hostReloadText);
    const reloadSecond = new RegExp(secondText.replace(/[.*+?^${}()|[\[\]\\]/gu, '\\$&'), 'u').test(hostReloadText);
    const reloadNoAuthor = !/(?:组员甲|组员乙|提交人|作者|member-1|member-2)/u.test(hostReloadText);
    check('host-reload-anonymous-read', reloadFirst && reloadSecond && reloadNoAuthor, { actor: 'host-1', hasFirst: reloadFirst, hasSecond: reloadSecond, noAuthorText: reloadNoAuthor, records: hostReloadRecords, text: hostReloadText });
    await capture('03-host-1-after-reload');

    begin('host-2-read');
    await switchActor(page, ready, 'host-2');
    const host2Text = await pageText(frame);
    const host2Records = await visibleRecords(frame);
    const host2First = /试用-mxz0se72-甲/u.test(host2Text);
    const host2Second = new RegExp(secondText.replace(/[.*+?^${}()|[\[\]\\]/gu, '\\$&'), 'u').test(host2Text);
    const host2NoAuthor = !/(?:组员甲|组员乙|提交人|作者|member-1|member-2)/u.test(host2Text);
    check('host-2-anonymous-read', host2First && host2Second && host2NoAuthor, { actor: 'host-2', hasFirst: host2First, hasSecond: host2Second, noAuthorText: host2NoAuthor, records: host2Records, text: host2Text });
    await capture('04-host-2-anonymous-read');

    return checks.every(item => item.passed) ? 'passed' : 'failed';
  });
  await writeAcceptance('advice', runId, `
# advice 实际右栏验收

- 来源项目：${receipt.projectId} · ${receipt.title}
- 服务：${origin}
- 运行目录：${runId}
- 结果：${report.outcome}
- 浏览器：隔离 Chrome，1440×900，中文界面
- 甲的已存现场：上一轮已真实提交并留有记录，正文前缀为“试用-mxz0se72-甲”。本轮不重复提交甲。
- 乙本轮正文：${secondText}
- 真实覆盖：${report.steps.map(step => `${step.observation}=${step.passed}`).join('，')}
- 截图：${report.captures.join(', ')}
- 请求记录：${JSON.stringify(report.requests)}
- 失败或阻断：${JSON.stringify(report.stop ?? null)}
`);
  return report;
}

const frame = await readReceipt('frame');
const advice = await readReceipt('advice');
if (frame.status !== 'prototype' || advice.status !== 'prototype') throw new Error('Authorized frame/advice projects are not prototype');
const frameReport = await runFrame(frame);
const adviceReport = await runAdviceContinuation(advice);
console.log(JSON.stringify({
  service: origin,
  frame: { outcome: frameReport.outcome, runId: frameReport.runId, captures: frameReport.captures },
  advice: { outcome: adviceReport.outcome, runId: adviceReport.runId, captures: adviceReport.captures },
  points: { preservedFailure: true },
}, null, 2));
