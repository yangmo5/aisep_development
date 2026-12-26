import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkedInstance, chrome, deepLink, desktop, iso, manifest, projectDir, query,
  report, screenshotPath, usage, workbench } from './fieldwork.mjs';

const [key, candidateMode = 'business', label = key] = process.argv.slice(2);
assert.match(label, /^[a-z][a-z0-9-]+$/u);
const { id } = manifest(key);
const sizes = [[1440,900],[1280,800]];
const eq = (actual, expected) => assert.deepEqual(actual, expected);
const action = (ui, name) => ui.frame.locator(`button[data-aisep-command="${name}"]:visible, [data-aisep-command="${name}"]:not(button) button:visible`);
const input = (ui, name) => ui.frame.locator(`:is(input,select,textarea)[data-aisep-input="${name}"]:visible`);
const row = (ui, entity, rowId) => ui.frame.locator(`[data-aisep-entity="${entity}"][data-aisep-id="${rowId}"]:visible`);

async function eventually(check, expected, message) {
  const end = Date.now() + 6500;
  let answer;
  while (Date.now() < end) {
    answer = await check();
    if (answer === expected) return;
    await delay(80);
  }
  assert.equal(answer, expected, message);
}

function record(page) {
  const traffic = [], errors = [];
  const detail = req => {
    const { pathname, search } = new URL(req.url());
    if (!pathname.startsWith('/api/') && !pathname.startsWith('/__build')) return;
    const body = req.method() === 'POST' && pathname.endsWith('/kernel') ? req.postDataJSON() : null;
    const query = new URLSearchParams(search);
    return { pathname, method:req.method(), ...(body && { action:body.method, operation:body.id, actor:body.actor, inputs:body.input }),
      view:query.get('view') || undefined, file:query.get('file') || undefined };
  };
  page.on('request',req => { const info = detail(req); if(info) traffic.push({ event:'request',...info }); });
  page.on('response',response => {
    const info = detail(response.request());
    if (info) traffic.push({ event:'response', ...info, http:response.status() });
  });
  page.on('pageerror',error => errors.push(error.message));
  page.on('console',line => {
    if (/content security policy|refused to apply/iu.test(line.text())) errors.push(line.text());
  });
  return { traffic,errors };
}

async function shot(ui, suffix) {
  await ui.page.evaluate(() => document.fonts.ready);
  const name = `${label}-${ui.width}-${suffix}`;
  await ui.page.screenshot({ path:screenshotPath(name),animations:'disabled' });
  ui.images.push(`screens/${name}.png`);
}

async function clickCommand(ui, operation, locator) {
  const requestMatches = response => {
    const req = response.request();
    if (!new URL(response.url()).pathname.endsWith('/kernel') || req.method() !== 'POST') return false;
    const post = req.postDataJSON();
    return post.method === 'command' && post.id === operation;
  };
  const [response] = await Promise.all([ui.page.waitForResponse(requestMatches,{ timeout:12_000 }),locator.click()]);
  const data = await response.json();
  const sent = response.request().postDataJSON();
  ui.commands.push({ operation, actor:sent.actor, inputs:sent.input, http:response.status(), data });
  eq(response.status(),200);
  return data;
}

async function candidateExpense(ui) {
  const reason = `浏览器试用｜${ui.width} 报销`;
  const amount = ui.width === 1440 ? 200 : 201;
  const note = ui.width === 1440 ? '候选页备注 · 仅测试' : '';
  if (candidateMode !== 'verify') {
    await input(ui,'reason').fill(reason);
    await input(ui,'amount').fill(String(amount));
    await input(ui,'note').waitFor();
    if (note) await input(ui,'note').fill(note);
    const response = await clickCommand(ui,'submitClaim',action(ui,'submitClaim'));
    eq(response.status,'ok');
  }
  await ui.frame.getByText(reason,{ exact:true }).waitFor();
  await ui.page.reload();
  await ui.frame.getByText(reason,{ exact:true }).waitFor();
  const view = await query(id,'colleague-1','myClaims');
  const saved = view.rows.find(item => item.reason === reason);
  eq(saved.amount,amount);
  eq(saved.status,amount === 200 ? 'approved' : 'pending');
  eq(saved.note ?? '',note);
  return { saved, refreshed:true };
}

async function candidatePoints(ui) {
  const operation = ui.width === 1440 ? 'scoreLeftStart' : 'scoreRight';
  const response = await clickCommand(ui,operation,action(ui,operation));
  eq(response.status,'ok');
  const game = row(ui,'Game',1);
  await game.waitFor();
  const point = name => game.locator(`[data-aisep-field="${name}"]`).innerText();
  await eventually(() => point('scoreLeft'),'1','left score');
  const right = ui.width === 1440 ? '0' : '1';
  await eventually(() => point('scoreRight'),right,'right score');
  await ui.page.reload();
  await eventually(() => point('scoreLeft'),'1','left after refresh');
  await eventually(() => point('scoreRight'),right,'right after refresh');
  const saved = (await query(id,'scorer-1','currentGame')).rows[0];
  eq([saved.scoreLeft,saved.scoreRight],[1,Number(right)]);
  return { saved, refreshed:true };
}

async function candidateBooking(ui) {
  const visits = ui.width === 1440 ? [10,11,true] : [9,10,false];
  const [start,end,accept] = visits;
  await ui.frame.getByText('离心机 A',{ exact:true }).first().waitFor();
  const schedule = () => query(id,'lab_member-1','instrumentBookings',{ instrument:1 });
  if (accept && candidateMode === 'verify') {
    await row(ui,'booking',2).waitFor();
    await ui.page.reload();
    await row(ui,'booking',2).waitFor();
    const after = await schedule();
    eq(after.rows.find(item => item._id === 2)?.startTime,'2026-12-24T02:00:00.000Z');
    return { after:after.rows, refreshed:true };
  }
  await input(ui,'startTime').fill(`2026-12-24T${String(start).padStart(2,'0')}:00`);
  await input(ui,'endTime').fill(`2026-12-24T${String(end).padStart(2,'0')}:00`);
  const before = await schedule();
  const response = await clickCommand(ui,'bookInstrument',action(ui,'bookInstrument'));
  if (accept) {
    eq(response.status,'ok');
    await row(ui,'booking',2).waitFor();
    await ui.page.reload();
    await row(ui,'booking',2).waitFor();
  } else {
    eq(response.status,'denied');
    eq(response.code,'GUARD');
    const feedback = ui.frame.getByRole('status').filter({ hasText:/未新增预约|重叠|已占用|冲突/u });
    await feedback.first().waitFor();
    ui.feedback = await feedback.first().innerText();
  }
  const after = await schedule();
  if (accept) {
    eq(after.rows.length,before.rows.length + 1);
    eq(after.rows.find(item => item._id === 2)?.startTime,'2026-12-24T02:00:00.000Z');
  } else eq(after,before);
  return { before:before.rows, after:after.rows, refreshed:accept };
}

async function identity(ui, target, index) {
  const menu = ui.page.getByRole('button',{ name:/^切换试用身份 ·/u });
  await menu.click();
  await ui.page.getByRole('group',{ name:'切换试用身份' }).getByRole('button').nth(index).click();
  await eventually(() => ui.page.getByTestId('kernel-actor').inputValue(),target,'trial identity');
}

async function thresholdUI(ui) {
  const old = '基线｜300 元培训';
  const new300 = '预览｜新单 300 元';
  const new501 = '预览｜新单 501 元';
  const foreign = '基线｜乙的 422 元采购';
  const focus = title => ui.frame.locator('[data-aisep-entity="claim"]:visible')
    .filter({ hasText:title });
  const badge = title => focus(title).locator('[data-aisep-field="status"]');
  await focus(new501).waitFor();
  eq(await focus(foreign).count(),0);
  const understanding = await ui.page.getByRole('region',{ name:'项目理解 · 预览',exact:true }).innerText();
  const pageRule = await ui.frame.getByText(/新单 500 元以内提交即通过/u).innerText();
  assert.match(understanding,/新单 500 元以内直接通过/u);
  assert.doesNotMatch(understanding,/超过 200 元/u);
  assert.match(await badge(old).innerText(),/待/u);
  assert.match(await badge(new300).innerText(),/通过/u);
  assert.match(await badge(new501).innerText(),/待/u);
  await shot(ui,'claimant');
  await identity(ui,'colleague-2',1);
  await focus(foreign).waitFor();
  eq(await focus(old).count(),0);
  eq(await focus(new501).count(),0);
  await identity(ui,'manager-1',2);
  await focus(old).waitFor();
  await focus(new501).waitFor();
  eq(await focus(new300).count(),0);
  await ui.page.reload();
  await eventually(() => ui.page.getByTestId('kernel-actor').inputValue(),'manager-1','manager identity after refresh');
  await focus(old).waitFor();
  await focus(new501).waitFor();
  await focus(foreign).waitFor();
  eq(await focus(new300).count(),0);
  await shot(ui,'manager');
  return { claimant:[old,new300,new501], manager:[old,new501,foreign], crossPersonHidden:true, refreshed:true, understanding,pageRule };
}

async function nav(ui) {
  const { page } = ui;
  const chat = page.getByRole('textbox',{ name:'对话',exact:true });
  const actor = page.getByTestId('kernel-actor');
  const actor2 = 'colleague-2';
  const title = `用户版草稿 ${ui.width}，不发送`;
  const reason = `业务表单草稿 ${ui.width}，不提交`;
  await input(ui,'reason').waitFor();
  await identity(ui,actor2,1);
  await ui.frame.getByText('基线｜乙的 422 元采购',{ exact:true }).waitFor();
  eq(await ui.frame.getByText('基线｜300 元培训',{ exact:true }).count(),0);
  await chat.fill(title);
  await input(ui,'reason').fill(reason);
  await input(ui,'amount').fill('73');
  await shot(ui,'user');
  const trafficStart = ui.traffic.length;
  const developer = page.getByRole('button',{ name:'开发者版',exact:true });
  const user = page.getByRole('button',{ name:'用户版',exact:true });
  const tab = name => page.getByRole('tab',{ name,exact:true });
  await developer.click();
  await tab('DSL').click();
  await page.getByRole('tabpanel',{ name:'DSL' }).getByText('rdl-k/1',{ exact:true }).waitFor();
  await page.getByRole('button',{ name:'权限矩阵',exact:true }).click();
  await shot(ui,'dsl');
  await tab('变更').click();
  await page.getByRole('heading',{ name:'变更对照',exact:true }).waitFor();
  await shot(ui,'changes');
  await tab('知识库').click();
  await page.getByRole('button',{ name:'项目时间线',exact:true }).waitFor();
  await shot(ui,'knowledge-project');
  await page.getByRole('button',{ name:'实践全库',exact:true }).click();
  await page.getByRole('searchbox',{ name:'搜索实践' }).fill('金额');
  await shot(ui,'knowledge-catalog');
  await tab('代码与交付').click();
  const tree = page.getByRole('navigation',{ name:'交付文件树' });
  await tree.getByRole('button',{ name:/contract\.json/u }).click();
  const code = page.getByLabel('所选文件源码',{ exact:true });
  await code.waitFor();
  assert.match(await code.innerText(),/submitClaim/u);
  await tree.getByRole('button',{ name:/index\.html/u }).click();
  await eventually(async () => /<html|<!doctype/iu.test(await code.innerText()),true,'HTML source');
  await shot(ui,'page-source');
  await tab('原型').click();
  await user.click();
  eq(await actor.inputValue(),actor2);
  eq(await chat.inputValue(),title);
  await eventually(() => input(ui,'reason').inputValue(),reason,'form draft after public view return');
  eq(await input(ui,'amount').inputValue(),'73');
  const issue = ui.traffic.slice(trafficStart).filter(item => item.event === 'request' &&
    (item.pathname.startsWith('/__build') || item.method !== 'GET' && !['caps','query'].includes(item.action)));
  eq(issue,[]);
  await ui.page.reload();
  await eventually(() => actor.inputValue(),actor2,'same identity after refresh');
  await eventually(() => chat.inputValue(),title,'chat draft after refresh');
  await eventually(() => input(ui,'reason').inputValue(),reason,'form draft after refresh');
  eq(await input(ui,'amount').inputValue(),'73');
  await ui.frame.getByText('基线｜乙的 422 元采购',{ exact:true }).waitFor();
  await shot(ui,'after-refresh');
  await identity(ui,'colleague-1',0);
  await ui.frame.getByText('基线｜300 元培训',{ exact:true }).waitFor();
  eq(await input(ui,'reason').inputValue(),'');
  eq(await chat.inputValue(),'');
  await identity(ui,actor2,1);
  await eventually(() => input(ui,'reason').inputValue(),reason,'form draft for second identity');
  await eventually(() => chat.inputValue(),title,'chat draft for second identity');
  const review = page.getByRole('button',{ name:'生成应用',exact:true });
  const reviewTrafficStart = ui.traffic.length;
  if (await review.isEnabled()) {
    await review.click();
    await page.getByTestId('kernel-export-review').waitFor();
    await shot(ui,'review');
    await page.getByRole('button',{ name:'返回原型',exact:true }).click();
    await page.getByTestId('kernel-export-review').waitFor({ state:'detached' });
    eq(await actor.inputValue(),actor2);
    eq(await input(ui,'amount').inputValue(),'73');
  }
  return { actor:actor2, title, reason, draftAmount:73, keptOnSwitch:true, keptOnRefresh:true,
    isolatedAcrossActors:true, reviewPerformed:await review.isEnabled(),
    reviewTraffic:ui.traffic.slice(reviewTrafficStart).filter(entry => entry.event === 'request') };
}

function exportsCount() {
  const dir = join(projectDir(id),'exports');
  return existsSync(dir) ? readdirSync(dir).length : 0;
}

await checkedInstance();
const before = await workbench(id);
const beforeUsage = usage(id).length, beforeExports = exportsCount();
const browser = await chrome();
const results = [];
const candidates = { expense:candidateExpense, points:candidatePoints, booking:candidateBooking };
try {
  for (const [width,height] of sizes) {
    const ui = { ...await desktop(browser,width,height), width, height, commands:[], images:[] };
    Object.assign(ui,record(ui.page));
    const result = { width,height,at:iso(),commands:ui.commands,images:ui.images,traffic:ui.traffic,errors:ui.errors };
    try {
      await ui.page.goto(deepLink(id));
      await ui.page.locator('iframe[data-kernel-frame]').waitFor();
      await ui.frame.locator('body').waitFor();
      result.outcome = await (candidateMode === 'navigation' ? nav(ui) : candidateMode === 'threshold' ? thresholdUI(ui) : candidates[key](ui));
      result.feedback = ui.feedback;
      if (!['navigation','threshold'].includes(candidateMode)) await shot(ui,'trial');
    } catch (error) {
      result.error=error.message;
      await shot(ui,'failed').catch(() => {});
    } finally { await ui.context.close(); }
    results.push(result);
  }
} finally { await browser.close(); }
const after = await workbench(id);
const noModel = usage(id).length === beforeUsage;
const noExport = exportsCount() === beforeExports;
const prohibited = results.flatMap(item => item.traffic.filter(entry => entry.event === 'request' &&
  (entry.pathname.startsWith('/__build') || entry.method !== 'GET' && !['caps','query','command'].includes(entry.action))));
report(`browser-${label}.json`,{ id,url:deepLink(id),browser:browser.version(),noModel,noExport,prohibited,
  basisBefore:before.working,basisAfter:after.working,results });
console.log(JSON.stringify({ id,browser:browser.version(),noModel,noExport,prohibited,
  results:results.map(({ width,height,commands,outcome,error }) => ({ width,height,commands,outcome,error })) }));
assert.ok(noModel && noExport && !prohibited.length);
if (results.some(result => result.error)) process.exitCode = 1;
