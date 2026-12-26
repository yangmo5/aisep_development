import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { runStudioTrial } from './trial-browser.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const studioRoot = join(root, 'studio');
const trialRoot = join(root, 'trials');
const origin = 'http://127.0.0.1:4385';
const previousAdviceBody = '试用-mxz0se72-甲：茶水区希望补一把折叠椅。';

async function readReceipt(caseId) {
  const receipt = JSON.parse(await readFile(join(studioRoot, caseId, 'receipt.json'), 'utf8'));
  if (receipt.caseId !== caseId || !/^p_\d{8}_[a-f0-9]{6}$/u.test(receipt.projectId)) {
    throw new Error(`Invalid authorized receipt: ${caseId}`);
  }
  if (receipt.status !== 'prototype') throw new Error(`Authorized project is not prototype: ${caseId}`);
  return receipt;
}

function projectData(receipt) {
  return { id: receipt.projectId, title: receipt.title };
}

async function writeAcceptance(caseId, runId, content) {
  await writeFile(join(trialRoot, caseId, runId, 'acceptance.md'), `${content.trim()}\n`, { flag: 'wx' });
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

function normalizeIdentityText(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').replace(/当前/gu, '').trim();
}

async function identityTrigger(page) {
  const trigger = page.getByRole('button', { name: /切换试用身份/u });
  await trigger.waitFor({ state: 'visible' });
  return trigger;
}

async function inspectIdentityMenu(page) {
  const trigger = await identityTrigger(page);
  const active = await trigger.getAttribute('aria-label');
  await trigger.click();
  const group = page.getByRole('group', { name: /切换试用身份/u });
  await group.waitFor({ state: 'visible' });
  const options = group.getByRole('button');
  const entries = [];
  for (let index = 0; index < await options.count(); index += 1) {
    const option = options.nth(index);
    entries.push({
      text: normalizeIdentityText(await option.innerText()),
      ariaLabel: await option.getAttribute('aria-label'),
      pressed: await option.getAttribute('aria-pressed') === 'true',
    });
  }
  await page.keyboard.press('Escape');
  return { active, options: entries };
}

async function chooseIdentityByRole(page, ready, roleText) {
  const trigger = await identityTrigger(page);
  const before = await trigger.getAttribute('aria-label');
  await trigger.click();
  const group = page.getByRole('group', { name: /切换试用身份/u });
  await group.waitFor({ state: 'visible' });
  const options = group.getByRole('button');
  let chosen;
  for (let index = 0; index < await options.count(); index += 1) {
    const option = options.nth(index);
    const text = normalizeIdentityText(await option.innerText());
    const pressed = await option.getAttribute('aria-pressed') === 'true';
    if (!pressed && text.includes(roleText)) {
      chosen = { option, text, ariaLabel: await option.getAttribute('aria-label') };
      break;
    }
  }
  if (!chosen) {
    await page.keyboard.press('Escape');
    throw new Error(`visible-identity-role-not-found:${roleText}`);
  }
  await chosen.option.focus();
  await chosen.option.press('Enter');
  await ready();
  const after = await identityTrigger(page);
  const afterLabel = await after.getAttribute('aria-label');
  const expectedTokens = chosen.text.split(' ').filter(Boolean).filter(token => token !== '当前');
  const active = expectedTokens.every(token => String(afterLabel).includes(token));
  if (!active) throw new Error(`identity-switch-not-confirmed:${chosen.text}:${afterLabel}`);
  return { before, chosen: chosen.text, chosenAriaLabel: chosen.ariaLabel, after: afterLabel };
}

function requestsBetween(report, startOrder, endOrder) {
  return report.requests.filter(request => request.startOrder > startOrder && request.startOrder <= endOrder);
}

function stepLines(report) {
  return report.steps.map(step => `- ${step.step} / ${step.observation} / ${step.passed ? '通过' : '失败'}\n  ${JSON.stringify(step.actual)}`).join('\n');
}

async function runFrame(receipt) {
  const runId = `live-${Date.now()}`;
  const report = await runStudioTrial({ approvedProject: projectData(receipt), caseId: 'frame', runId }, async ({
    page, frame, ready, command, readsSince, capture, begin, record, mark,
  }) => {
    const checks = [];
    const check = (name, passed, actual) => {
      checks.push({ name, passed, actual });
      record({ observation: name, passed, actual });
    };

    begin('initial-menu-and-state');
    await ready();
    const menu = await inspectIdentityMenu(page);
    const initialText = await pageText(frame);
    check('visible-identities', menu.options.length >= 1, { menu, initialText });
    await capture('00-initial');

    begin('reload-current-and-read');
    const reloadOrder = mark();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    const reloadReads = await readsSince(reloadOrder, {
      operation: 'latestResult',
      requireRead: true,
      summarizeRows,
    });
    const reloadText = await pageText(frame);
    const reloadHasSecond = /5\.00/u.test(reloadText) && /内框宽 100 厘米/u.test(reloadText);
    check('reload-current-record', reloadHasSecond, {
      expectedRecord: { widthCm: 100, heightCm: 25, frameCount: 2, totalCm: 500, totalMeters: '5.00' },
      reads: reloadReads,
      text: reloadText,
    });
    await capture('01-reload-current-5m');

    begin('invalid-empty-count-no-write');
    const width = frame.locator('input[name="widthCm"]');
    const height = frame.locator('input[name="heightCm"]');
    const count = frame.locator('input[name="frameCount"]');
    const calculate = frame.getByRole('button', { name: '计算总用料', exact: true });
    await width.fill('23');
    await height.fill('41');
    await count.fill('');
    await calculate.focus();
    const invalidStart = mark();
    await page.keyboard.press('Enter');
    await pause(700);
    const invalidEnd = mark();
    const invalidText = await pageText(frame);
    const invalidFeedback = /请填写框数/u.test(invalidText);
    check('invalid-empty-count-ui', invalidFeedback, {
      expected: '请填写框数',
      text: invalidText,
      actionStartOrder: invalidStart,
      actionEndOrder: invalidEnd,
      requestCheckDeferredToReport: true,
    });
    await capture('02-invalid-empty-count');

    begin('reload-after-invalid-and-read');
    const afterInvalidReloadOrder = mark();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    const afterInvalidReads = await readsSince(afterInvalidReloadOrder, {
      operation: 'latestResult',
      requireRead: true,
      summarizeRows,
    });
    const afterInvalidText = await pageText(frame);
    const afterInvalidStillSecond = /5\.00/u.test(afterInvalidText) && /内框宽 100 厘米/u.test(afterInvalidText);
    check('invalid-preserves-last-record-after-reload', afterInvalidStillSecond, {
      expectedRecordId: 2,
      reads: afterInvalidReads,
      text: afterInvalidText,
    });
    await capture('03-after-invalid-reload-5m');

    begin('cross-identity-read');
    let otherIdentity;
    try {
      otherIdentity = await chooseIdentityByRole(page, ready, '画框师傅');
      const otherOrder = mark();
      await pause(700);
      const otherReads = await readsSince(otherOrder, {
        operation: 'latestResult',
        requireRead: false,
        summarizeRows,
      });
      const otherText = await pageText(frame);
      const otherHasSecond = /5\.00/u.test(otherText) && /内框宽 100 厘米/u.test(otherText);
      check('cross-identity-visible-record', otherHasSecond, {
        identity: otherIdentity,
        reads: otherReads,
        text: otherText,
        expected: '同一 calc 记录按合同查询可见，记录 ID 2 和 5.00 保持一致',
      });
      await capture('04-other-identity-read');

      begin('cross-identity-reload');
      const otherReloadOrder = mark();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await ready();
      const otherReloadReads = await readsSince(otherReloadOrder, {
        operation: 'latestResult',
        requireRead: true,
        summarizeRows,
      });
      const otherReloadText = await pageText(frame);
      const otherReloadHasSecond = /5\.00/u.test(otherReloadText) && /内框宽 100 厘米/u.test(otherReloadText);
      check('cross-identity-reload-record', otherReloadHasSecond, {
        identity: otherIdentity,
        reads: otherReloadReads,
        text: otherReloadText,
      });
      await capture('05-other-identity-after-reload');
    } catch (error) {
      check('cross-identity-actual-execution', false, { reason: error.message, menu });
      await capture('04-cross-identity-blocked');
    }

    return checks.every(item => item.passed) ? 'passed' : 'failed';
  });

  const invalidStep = report.steps.find(step => step.observation === 'invalid-empty-count-ui');
  const invalidRequests = invalidStep
    ? requestsBetween(report, invalidStep.actual.actionStartOrder, invalidStep.actual.actionEndOrder)
    : [];
  const invalidNoCommand = invalidRequests.every(request => request.method !== 'command');
  const actualStatus = report.outcome === 'passed' && invalidNoCommand ? '通过' : report.outcome === 'failed' ? '部分通过或业务失败' : '阻断';
  await writeAcceptance('frame', runId, `
# frame 独立后续验收

## 计划核对

- 以已有两笔真实记录为基准，重载后回读第二笔 100×25 厘米、2 框、500 厘米、5.00 米。
- 用可见身份菜单切换到另一位画框师傅，核对同一主体的跨身份可见结果，再重载核对。
- 用键盘 Enter 提交空框数，观察前端提示，并用请求序列证明是否发出 command。
- 不重复既有两笔成功计算，也不触碰 points 项目。

## 已实际执行

- 来源项目：${receipt.projectId} · ${receipt.title}
- 服务：${origin}
- 运行目录：${runId}
- 浏览器：隔离 Chrome，1440×900，中文界面
- 结论：${actualStatus}
- 实际步骤：
${stepLines(report)}
- 空框数请求核对：${JSON.stringify({ requestsBetween: invalidRequests, noCommand: invalidNoCommand })}
- 请求序列：${JSON.stringify(report.requests)}
- 截图：${report.captures.join(', ')}

## 业务结果与限制

- 既有第一笔 23×41 厘米、3 框为 3.84 米，既有第二笔 100×25 厘米、2 框为 5 米。两笔首次浏览器证据保留在上一轮目录，本轮没有重复写入。
- 本轮的重载和跨身份读回只依据浏览器运行时的页面查询与可见结果。离线 contract 仅用于计划核对，没有作为浏览器读回的替代证据。
- 如果实际失败，失败步骤按 browser.json 与截图记录。身份选项缺失或名称不同属于脚本假设失效，业务计算结果另行判断。
`);
  return report;
}

async function runAdvice(receipt) {
  const runId = `live-${Date.now()}`;
  const report = await runStudioTrial({ approvedProject: projectData(receipt), caseId: 'advice', runId }, async ({
    page, frame, ready, readsSince, capture, begin, record, mark,
  }) => {
    const checks = [];
    const check = (name, passed, actual) => {
      checks.push({ name, passed, actual });
      record({ observation: name, passed, actual });
    };

    begin('visible-identities-and-member-state');
    await ready();
    const menu = await inspectIdentityMenu(page);
    const memberSwitch = menu.options.some(option => option.text.includes('组员'));
    if (!memberSwitch) {
      check('member-identity-option', false, { menu });
      return 'failed';
    }
    const currentIsMember = String(menu.active).includes('组员');
    let memberIdentity = { active: menu.active, options: menu.options };
    if (!currentIsMember) memberIdentity = await chooseIdentityByRole(page, ready, '组员');
    const memberText = await pageText(frame);
    const memberHasOldText = memberText.includes(previousAdviceBody);
    check('member-view-after-existing-submission', !memberHasOldText, {
      identity: memberIdentity,
      expected: '组员页面不提供主持人读取结果，不能看到意见正文',
      text: memberText,
    });
    await capture('00-member-after-existing-submission');

    begin('host-read-after-existing-submission');
    let hostIdentity;
    let hostReads = [];
    try {
      const hostOrder = mark();
      hostIdentity = await chooseIdentityByRole(page, ready, '主持人');
      hostReads = await readsSince(hostOrder, {
        operation: 'readFeedback',
        requireRead: true,
        summarizeRows,
      });
      const hostText = await pageText(frame);
      const hostRecords = await visibleRecords(frame);
      const bodyVisible = hostText.includes(previousAdviceBody);
      const rowBodyVisible = hostReads.some(read => read.observed?.some(row => row.values?.body === previousAdviceBody));
      const authorLeak = /提交人|作者|member-1|member-2|组员甲|组员乙/u.test(hostText) || hostReads.some(read =>
        read.observed?.some(row => Object.keys(row.values ?? {}).some(key => /createdBy|author|member/u.test(key))));
      check('host-anonymous-read', bodyVisible && rowBodyVisible && !authorLeak, {
        identity: hostIdentity,
        reads: hostReads,
        records: hostRecords,
        bodyVisible,
        rowBodyVisible,
        authorLeak,
        text: hostText,
      });
      await capture('01-host-anonymous-read');

      begin('host-reload-read');
      const reloadOrder = mark();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await ready();
      const reloadReads = await readsSince(reloadOrder, {
        operation: 'readFeedback',
        requireRead: true,
        summarizeRows,
      });
      const reloadText = await pageText(frame);
      const reloadRecords = await visibleRecords(frame);
      const reloadBodyVisible = reloadText.includes(previousAdviceBody);
      const reloadRowBodyVisible = reloadReads.some(read => read.observed?.some(row => row.values?.body === previousAdviceBody));
      const reloadAuthorLeak = /提交人|作者|member-1|member-2|组员甲|组员乙/u.test(reloadText) || reloadReads.some(read =>
        read.observed?.some(row => Object.keys(row.values ?? {}).some(key => /createdBy|author|member/u.test(key))));
      check('host-anonymous-read-after-reload', reloadBodyVisible && reloadRowBodyVisible && !reloadAuthorLeak, {
        identity: hostIdentity,
        reads: reloadReads,
        records: reloadRecords,
        bodyVisible: reloadBodyVisible,
        rowBodyVisible: reloadRowBodyVisible,
        authorLeak: reloadAuthorLeak,
        text: reloadText,
      });
      await capture('02-host-after-reload');

      begin('member-return-contrast');
      const memberAgain = await chooseIdentityByRole(page, ready, '组员');
      const memberAgainText = await pageText(frame);
      const memberStillCannotRead = !memberAgainText.includes(previousAdviceBody);
      check('member-return-does-not-show-feedback', memberStillCannotRead, {
        identity: memberAgain,
        text: memberAgainText,
        comparison: '主持人可见正文，组员回到输入界面后正文不可见',
      });
      await capture('03-member-return-contrast');
    } catch (error) {
      check('host-read-actual-execution', false, { reason: error.message, menu, hostReads });
      await capture('01-host-read-blocked');
    }

    return checks.every(item => item.passed) ? 'passed' : 'failed';
  });

  await writeAcceptance('advice', runId, `
# advice 独立后续验收

## 计划核对

- 保留首次 member-1 提交记录，不重复提交相同正文。
- 通过可见身份菜单切换到主持人，实际回读已存在的准确正文和返回字段。
- 重载主持人页面后再次回读，再切回组员核对同一主体的身份差异。
- 将“前端无请求的无效提交”与上一轮 advice 空正文的“发 command 后 denied”分开记录。

## 已实际执行

- 来源项目：${receipt.projectId} · ${receipt.title}
- 服务：${origin}
- 运行目录：${runId}
- 浏览器：隔离 Chrome，1440×900，中文界面
- 结论：${report.outcome}
- 首次记录：上一轮真实提交 recordId 1，正文为合成文本“${previousAdviceBody}”。本轮没有重复写入。
- 实际步骤：
${stepLines(report)}
- 请求序列：${JSON.stringify(report.requests)}
- 截图：${report.captures.join(', ')}

## 业务结果与限制

- 本轮浏览器读回若成功，只证明 4385 运行中的可见查询和页面投影。未用离线查询替代读回。
- 上一轮 advice 空正文已经收到 submitFeedback 的 denied 响应，因此它属于业务拒绝并产生了 command 请求。它不被改写为“前端拦截无写请求”。
- 角色选项名称由当前可见菜单决定。若菜单与历史脚本假设不同，记录为脚本假设失效，不把它写成业务失败。
`);
  return report;
}

const frame = await readReceipt('frame');
const advice = await readReceipt('advice');
const frameReport = await runFrame(frame);
const adviceReport = await runAdvice(advice);
console.log(JSON.stringify({
  service: origin,
  frame: { outcome: frameReport.outcome, runId: frameReport.runId, captures: frameReport.captures },
  advice: { outcome: adviceReport.outcome, runId: adviceReport.runId, captures: adviceReport.captures },
  points: { preservedFailure: true, browserTouched: false },
}, null, 2));

