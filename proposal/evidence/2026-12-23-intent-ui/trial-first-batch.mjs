import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStudioTrial } from './trial-browser.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const studioRoot = join(root, 'studio');
const trialRoot = join(root, 'trials');
const origin = 'http://127.0.0.1:4385';
const allowedCases = new Set(['frame', 'advice', 'points']);

async function readReceipt(caseId) {
  const receipt = JSON.parse(await readFile(join(studioRoot, caseId, 'receipt.json'), 'utf8'));
  if (!allowedCases.has(receipt.caseId) || receipt.caseId !== caseId) throw new Error(`Unauthorized case receipt: ${caseId}`);
  if (!/^p_\d{8}_[a-f0-9]{6}$/u.test(receipt.projectId)) throw new Error(`Invalid project id: ${caseId}`);
  if (typeof receipt.title !== 'string' || !receipt.title.trim()) throw new Error(`Missing project title: ${caseId}`);
  return receipt;
}

function projectData(receipt) {
  return { id: receipt.projectId, title: receipt.title };
}

async function writeAcceptance(caseId, runId, markdown) {
  const directory = join(trialRoot, caseId, runId);
  await writeFile(join(directory, 'acceptance.md'), `${markdown.trim()}\n`, { flag: 'wx' });
}

async function visiblePageText(frame) {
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
    body: typeof row.body === 'string' ? row.body : undefined,
    text: typeof row.text === 'string' ? row.text : undefined,
  }));
}

function actorControl(page) {
  return page.locator('[data-testid="kernel-actor"]');
}

async function switchActor(page, ready, actorId) {
  const selector = actorControl(page);
  await selector.waitFor({ state: 'visible' });
  await selector.selectOption(actorId);
  await ready();
  assert.equal(await selector.inputValue(), actorId);
}

function frameInput(frame, name) {
  return frame.locator(`input[name="${name}"]`);
}

async function runFrame(receipt) {
  const runId = `live-${Date.now()}`;
  const report = await runStudioTrial({ approvedProject: projectData(receipt), caseId: 'frame', runId }, async ({ page, frame, ready, command, readsSince, capture, begin, record, mark }) => {
    begin('initial');
    await ready();
    const width = frameInput(frame, 'widthCm');
    const height = frameInput(frame, 'heightCm');
    const count = frameInput(frame, 'frameCount');
    const calculate = frame.getByRole('button', { name: '计算总用料', exact: true });
    assert.equal(await actorControl(page).inputValue(), 'maker-1');
    record({ observation: 'initial', actor: 'maker-1', text: await visiblePageText(frame) });
    await capture('00-initial');

    begin('invalid');
    await width.fill('23');
    await height.fill('41');
    await count.fill('');
    const invalid = await command(() => calculate);
    const invalidText = await visiblePageText(frame);
    assert.match(invalidText, /(?:必填|至少|不足|无法|错误|需要)/u);
    record({ observation: 'invalid-missing-count', actor: 'maker-1', command: invalid, text: invalidText });
    await capture('01-invalid-missing-count');

    begin('first-success');
    await count.fill('3');
    const first = await command(() => calculate, { keyboard: true });
    const firstReads = await readsSince(first.responseOrder, { summarizeRows });
    const firstText = await visiblePageText(frame);
    assert.match(firstText, /3\.84/);
    record({
      observation: 'first-success', actor: 'maker-1', input: { widthCm: 23, heightCm: 41, frameCount: 3 },
      expectedMeters: 3.84, command: first, reads: firstReads, text: firstText,
    });
    await capture('02-first-3-84m');

    begin('second-success');
    await width.fill('100');
    await height.fill('25');
    await count.fill('2');
    const second = await command(() => calculate);
    const secondReads = await readsSince(second.responseOrder, { summarizeRows });
    const secondText = await visiblePageText(frame);
    assert.match(secondText, /5(?:\.00)?/);
    record({
      observation: 'second-success', actor: 'maker-1', input: { widthCm: 100, heightCm: 25, frameCount: 2 },
      expectedMeters: 5, command: second, reads: secondReads, text: secondText,
    });
    await capture('03-second-5m');

    begin('other-identity');
    await switchActor(page, ready, 'maker-2');
    const otherText = await visiblePageText(frame);
    record({ observation: 'other-identity-before-result', actor: 'maker-2', text: otherText });
    assert.match(otherText, /还没有计算结果/);
    assert.doesNotMatch(otherText, /5(?:\.00)?/);
    await capture('04-maker-2-isolated');

    begin('reload-other-identity');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    const reloadOtherText = await visiblePageText(frame);
    record({ observation: 'reload-other-identity', actor: 'maker-2', text: reloadOtherText });
    assert.match(reloadOtherText, /还没有计算结果/);
    await capture('05-reload-maker-2');

    begin('back-to-first-identity');
    await switchActor(page, ready, 'maker-1');
    const backText = await visiblePageText(frame);
    record({ observation: 'back-to-first-identity', actor: 'maker-1', text: backText });
    assert.match(backText, /5(?:\.00)?/);
    await capture('06-maker-1-after-reload');

    return 'passed';
  });
  await writeAcceptance('frame', runId, `
# frame 实际右栏验收

- 来源项目：
  - 项目编号：${receipt.projectId}
  - 项目标题：${receipt.title}
  - 服务：${origin}
  - 运行目录：${runId}
- 结果：${report.outcome}
- 浏览器：隔离 Chrome，1440×900，中文界面
- 业务手算：23×41 厘米、3 框为 2×(23+41)×3÷100 = 3.84 米。100×25 厘米、2 框为 5 米。
- 已覆盖：空框数失败、键盘 Enter 成功计算、第二笔结果、maker-1 与 maker-2 对照、刷新后回读、可见截图和页面查询回读。
- 证据：${report.captures.join(', ')}
- 请求记录：${JSON.stringify(report.requests)}
- 失败或阻断：${JSON.stringify(report.stop ?? null)}
`);
  return report;
}

async function runAdvice(receipt) {
  const runId = `live-${Date.now()}`;
  const marker = Date.now().toString(36);
  const firstText = `试用-${marker}-甲：茶水区希望补一把折叠椅。`;
  const secondText = `试用-${marker}-乙：会后请把材料收回储物柜。`;
  const report = await runStudioTrial({ approvedProject: projectData(receipt), caseId: 'advice', runId }, async ({ page, frame, ready, command, readsSince, capture, begin, record, mark }) => {
    begin('initial');
    await ready();
    const body = frame.locator('textarea[name="body"]');
    const submit = frame.getByRole('button', { name: '提交意见', exact: true });
    assert.equal(await actorControl(page).inputValue(), 'member-1');
    record({ observation: 'initial-member-1', actor: 'member-1', text: await visiblePageText(frame) });
    await capture('00-member-1-initial');

    begin('invalid');
    await body.fill('');
    const invalid = await command(() => submit);
    const invalidText = await visiblePageText(frame);
    assert.match(invalidText, /(?:必填|请输入|不能为空|无法|错误|需要)/u);
    record({ observation: 'invalid-empty-opinion', actor: 'member-1', command: invalid, text: invalidText });
    await capture('01-invalid-empty');

    begin('member-1-submit');
    await body.fill(firstText);
    const first = await command(() => submit);
    const firstReads = await readsSince(first.responseOrder, { requireRead: false, summarizeRows });
    const firstTextView = await visiblePageText(frame);
    assert.match(firstTextView, /(?:已送达|提交成功|成功|收到)/u);
    record({ observation: 'member-1-submit', actor: 'member-1', body: firstText, command: first, reads: firstReads, text: firstTextView });
    await capture('02-member-1-submitted');

    begin('member-2-before');
    await switchActor(page, ready, 'member-2');
    const member2Before = await visiblePageText(frame);
    record({ observation: 'member-2-before-submit', actor: 'member-2', text: member2Before });
    assert.doesNotMatch(member2Before, new RegExp(firstText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    await capture('03-member-2-before');

    begin('member-2-submit');
    await body.fill(secondText);
    const second = await command(() => submit);
    const secondReads = await readsSince(second.responseOrder, { requireRead: false, summarizeRows });
    const secondTextView = await visiblePageText(frame);
    assert.match(secondTextView, /(?:已送达|提交成功|成功|收到)/u);
    record({ observation: 'member-2-submit', actor: 'member-2', body: secondText, command: second, reads: secondReads, text: secondTextView });
    await capture('04-member-2-submitted');

    begin('host-read');
    const hostMark = mark();
    await switchActor(page, ready, 'host-1');
    const hostReads = await readsSince(hostMark, { requireRead: true, summarizeRows });
    const hostText = await visiblePageText(frame);
    const hostRecords = await visibleRecords(frame);
    assert.match(hostText, new RegExp(firstText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.match(hostText, new RegExp(secondText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.doesNotMatch(hostText, /组员甲|组员乙|提交人|作者|member-1|member-2/u);
    record({ observation: 'host-read-anonymous-fields', actor: 'host-1', reads: hostReads, records: hostRecords, text: hostText });
    await capture('05-host-1-anonymous-read');

    begin('host-reload');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    const hostReloadText = await visiblePageText(frame);
    const hostReloadRecords = await visibleRecords(frame);
    assert.match(hostReloadText, new RegExp(firstText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.match(hostReloadText, new RegExp(secondText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.doesNotMatch(hostReloadText, /组员甲|组员乙|提交人|作者|member-1|member-2/u);
    record({ observation: 'host-reload-anonymous-read', actor: 'host-1', records: hostReloadRecords, text: hostReloadText });
    await capture('06-host-1-after-reload');

    begin('host-2-read');
    await switchActor(page, ready, 'host-2');
    const host2Text = await visiblePageText(frame);
    const host2Records = await visibleRecords(frame);
    assert.match(host2Text, new RegExp(firstText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.match(host2Text, new RegExp(secondText.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.doesNotMatch(host2Text, /组员甲|组员乙|提交人|作者|member-1|member-2/u);
    record({ observation: 'host-2-anonymous-read', actor: 'host-2', records: host2Records, text: host2Text });
    await capture('07-host-2-anonymous-read');

    return 'passed';
  });
  await writeAcceptance('advice', runId, `
# advice 实际右栏验收

- 来源项目：
  - 项目编号：${receipt.projectId}
  - 项目标题：${receipt.title}
  - 服务：${origin}
  - 运行目录：${runId}
- 结果：${report.outcome}
- 浏览器：隔离 Chrome，1440×900，中文界面
- 合成正文：${firstText} / ${secondText}
- 已覆盖：空正文失败、两名组员分别提交、主持人匿名读取实际可见字段、主持人刷新回读、第二主持人对照、可见截图和页面查询回读。
- 证据：${report.captures.join(', ')}
- 请求记录：${JSON.stringify(report.requests)}
- 失败或阻断：${JSON.stringify(report.stop ?? null)}
`);
  return report;
}

async function recordPointsWait(receipt) {
  const runId = `wait-${Date.now()}`;
  const directory = join(trialRoot, 'points', runId);
  await mkdir(directory, { recursive: true });
  const browser = await import('./trial-browser.mjs');
  const { chromium } = await import('../../../code/node_modules/playwright/index.mjs');
  const chromiumBrowser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await chromiumBrowser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  await context.route('**/*', async route => {
    const request = route.request();
    if (request.method() !== 'GET' || !request.url().startsWith(origin)) return route.abort('blockedbyclient');
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  let status = 'unknown';
  let pageText = '';
  try {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const project = page.getByRole('navigation', { name: /最近项目|Recent projects/u }).getByRole('button', { name: receipt.title, exact: true });
    await project.click();
    await page.waitForTimeout(600);
    pageText = await page.locator('main.k-stage').innerText();
    status = pageText.includes('提交回答后生成原型') ? 'clarification-waiting' : pageText.includes('试用原型') ? 'prototype-ready' : 'unknown';
    await page.screenshot({ path: join(directory, '00-points-waiting.png') });
  } finally {
    await context.close();
    await chromiumBrowser.close();
  }
  const report = {
    source: '4385-browser-readonly', caseId: 'points', projectId: receipt.projectId, title: receipt.title,
    receiptStatus: receipt.status, observedStatus: status, service: origin, screenshots: ['00-points-waiting.png'],
    writes: 0, modelCalls: 0, pageText: pageText.slice(0, 2000),
  };
  await writeFile(join(directory, 'browser.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  await writeFile(join(directory, 'acceptance.md'), `# points 等待状态\n\n- 项目：${receipt.projectId} · ${receipt.title}\n- 4385 页面状态：${status}\n- 本轮没有提交问题卡答案，也没有进入 prototype 试用。\n- 截图：00-points-waiting.png\n`, { flag: 'wx' });
  return { runId, report };
}

const frame = await readReceipt('frame');
const advice = await readReceipt('advice');
if (frame.status !== 'prototype' || advice.status !== 'prototype') throw new Error('frame/advice receipts are not prototype');
const frameReport = await runFrame(frame);
const adviceReport = await runAdvice(advice);
console.log(JSON.stringify({
  service: origin,
  frame: { outcome: frameReport.outcome, captures: frameReport.captures },
  advice: { outcome: adviceReport.outcome, captures: adviceReport.captures },
  points: { preservedFailure: true },
}, null, 2));

