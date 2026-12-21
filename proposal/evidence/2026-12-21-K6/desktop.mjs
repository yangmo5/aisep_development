import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { readStudioConfig } from '../../../code/studio-config.mjs';
import { createApp } from '../../../code/agent-v1/server/index.mjs';
import { rowHashes } from '../../../code/kernel/row-hashes.mjs';

// Use the ordinary Studio entry point. Only the model transport is substituted on archive runs.
const [dest, widthArg, replay] = process.argv.slice(2);
const width = Number(widthArg), height = width === 1440 ? 900 : 800;
assert.ok(dest && [1280,1440].includes(width));
const out = resolve(dest);
mkdirSync(out);
const dataRoot = mkdtempSync(join(tmpdir(), 'aisep-studio-k6-'));
const read = f => readFileSync(f, 'utf8');
const frozen = file => JSON.parse(read(new URL(`../../../code/kernel/ladder/board/${file}.json`, import.meta.url)));
const levels = [...frozen('levels'), frozen('L3')];
const lines = path => read(path).trim().split('\n').filter(Boolean).map(JSON.parse);
const queue = replay && lines(join(replay,'usage.jsonl')).filter(r => r.event === 'call');
const options = readStudioConfig({ env: { ...process.env, AISEP_STUDIO_TRIAL_BACKEND:'kernel' }, overrides: { dataDir:dataRoot, port:0 } }).options;
if (queue) options.modelClient = { model:'archived', async chat() {
  const r = queue.shift();
  return { content:read(join(replay,r.output)), finishReason:r.finish, usage:{total_tokens:r.tokens} };
} };
const app = createApp(options);
await app.listen();
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath:process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) });
const page = await browser.newPage({ viewport:{width,height}, locale:'zh-CN' });
page.setDefaultTimeout(9000);
const report = { width,height,mode:queue?'archive':'live', steps:[], trial:[], errors:[], screens:[], passed:false };
page.on('pageerror', e => report.errors.push(e.name));
const by = id => page.getByTestId('kernel-'+id);
const frame = page.frameLocator('iframe[data-kernel-frame]');
const list = frame.locator('[data-aisep-entity][data-aisep-id]');
const row = text => list.filter({hasText:text});
const current = page.locator('[data-kernel-current]');
const directory = () => join(app.store.projectDir(report.project), 'kernel');
const db = () => join(directory(), 'working.sqlite');
const logs = () => readdirSync(directory(), {recursive:true}).filter(f => f.endsWith('usage.jsonl')).map(f => join(directory(), f));
const used = () => logs().flatMap(lines).filter(r => r.event === 'call').length;
const sleep = () => page.waitForTimeout(170);
async function shot(name) {
  await sleep();
  const file = `${name}.png`;
  await page.screenshot({path:join(out,file)});
  report.screens.push(file);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
function step(name) { report.steps.push(name); console.log(name); }
async function trial(name, task) {
  step(name);
  const before = used(), remaining = queue?.length;
  await task();
  if (queue) assert.equal(queue.length,remaining,'trial unexpectedly contacted model transport');
  const calls = used() - before;
  report.trial.push({ name, before, calls });
  assert.equal(calls,0);
}
async function conversation(trigger) {
  const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/requirement-space/conversation'), { timeout:300000 });
  await trigger();
  const result = await (await response).json();
  assert.ok(result.turn, result.error ?? 'missing receipt');
  const project = new URL(page.url()).searchParams.get('project');
  if (report.project) assert.equal(project, report.project);
  report.project = project;
  return result.turn;
}
async function generate(n) {
  const level = levels[n];
  step(`L${n} 提交原话`);
  let turn = await conversation(async () => {
    const field = n ? page.locator('#hci-conversation-form textarea[name=message]') : page.getByTestId('studio-start-input');
    await field.click(); await page.keyboard.insertText(level.say);
    if (n) await field.press('Enter'); else await page.getByTestId('studio-start-submit').click();
  });
  if (!n) assert.equal(turn.status, 'clarification');
  if (turn.status === 'clarification') {
    const card = page.locator('.studio-clarification:visible');
    await card.waitFor();
    await shot(`L${n}-question`);
    const count = await card.locator('fieldset').count();
    for (let i=0;i<count;i++) {
      const field = card.locator('fieldset:visible');
      await field.locator('[data-option-id="__other__"]').check();
      const answer = n === 0 && count === 2 ? ['任何人都能发，','所有人立即可见。'][i] : level.answer;
      await field.locator('textarea').fill(answer);
      if (i+1<count) await card.getByRole('button',{name:'下一题'}).click();
    }
    turn = await conversation(() => card.locator('[data-testid$="-submit"]').press('Enter'));
  }
  if (n === 3) assert.ok(turn.reference?.id, 'selected record must accompany change');
  await (n ? by('adopt') : by('actor')).waitFor();
  await sleep();
  step(`L${n} 已生成 · ${used()} 次`);
}
const actorOptions = () => by('actor').locator('option').evaluateAll(els => els.map(e => e.value));
async function roles(n) {
  const ids = await actorOptions();
  const primary = ids.find(s => (n === 0 || (n === 1 ? /member|student|user/i : /student|pupil/i).test(s)) && s.endsWith('-1')) ?? ids[0];
  const t = ids.find(s => /teacher|instructor/i.test(s) && s.endsWith('-1'));
  const x = ids.find(s => /out|guest|external|visitor|stranger/i.test(s) && s.endsWith('-1') && s !== primary);
  return { a:primary, b:primary.slice(0,-1)+'2', t, x };
}
async function as(id) {
  assert.ok(id, 'missing trial role');
  if (await by('actor').inputValue() !== id) {
    const response = page.waitForResponse(r => r.url().includes('/kernel-frame?'));
    await by('actor').selectOption(id); await response;
    await frame.locator('body').waitFor(); await sleep();
  }
}
async function post(text) {
  const input = frame.locator('input:not([type=hidden]),textarea').first();
  await input.click(); await page.keyboard.insertText(text);
  await frame.getByRole('button', {name:/发布|提交|发送|发表|新增|发出|添加/}).first().click();
  await row(text).waitFor();
}
async function expectRows(...texts) {
  await sleep();
  assert.equal(await list.count(), texts.length, `expected ${texts.join(',')}`);
  for (const text of texts) assert.equal(await row(text).count(),1,text);
}
async function approve(text) {
  await row(text).getByRole('button',{name:/通过|批准|审核/}).first().click();
  await sleep();
}
async function adopt(n) {
  await by('adopt').click();
  await current.locator('h3').filter({hasText:`V${n}`}).waitFor();
  await frame.locator('body').waitFor(); await sleep();
}
async function reset() {
  await by('reset').click(); await by('confirm-reset').press('Enter');
  await by('confirm-reset').waitFor({state:'hidden'}); await sleep(); await expectRows();
}
try {
  await page.goto(app.baseUrl + '/?lang=zh-CN');
  await page.getByTestId('studio-start-input').waitFor(); await shot('home');
  await generate(0);
  await trial('L0 发布、换人、刷新、看理解', async () => {
    const {a,b} = await roles(0); await as(a);
    const snapshot = rowHashes(db());
    await frame.getByRole('button',{name:/发布|发送|提交/}).first().click();
    await frame.getByRole('status').filter({hasText:/不满足|不能为空|请.*输入/}).waitFor();
    assert.deepEqual(rowHashes(db()),snapshot); report.emptyRejected = true;
    await post('大家好'); await as(b); await expectRows('大家好');
    await page.reload(); await by('actor').waitFor(); await row('大家好').waitFor();
    await current.locator('summary').press('Enter'); await current.locator('details[open]').waitFor(); await current.locator('summary').click();
  });
  await generate(1);
  await trial('L1 同结构采用、作者删除、旁人受限', async () => {
    assert.doesNotMatch(await by('adopt').innerText(), /清空/); await adopt(2);
    const {a,b,x} = await roles(1); await as(a); await expectRows('大家好'); await post('明天见');
    await as(b); await expectRows('大家好','明天见');
    assert.equal(await row('明天见').locator('button:enabled').filter({hasText:/删除/}).count(),0);
    assert.ok(x); await as(x); await expectRows(); report.outside = x;
    await as(a); await row('明天见').getByRole('button',{name:/删除/}).click(); await expectRows('大家好');
    await as(b); await expectRows('大家好');
  });
  await generate(2);
  const old = ['周五班会','图书馆见','操场见','临时停课'];
  await trial('L2 跨结构清空提示、空副本、放弃、重新预览、采用', async () => {
    const before = rowHashes(db());
    report.clear = await page.locator('.kernel-impact strong').innerText();
    assert.match(report.clear,/清空 1 条/); await expectRows(); await shot('L2-clear');
    await by('discard').click(); await by('preview').waitFor(); assert.deepEqual(rowHashes(db()),before);
    await row('大家好').waitFor(); await by('preview').click(); await adopt(3); await expectRows();
    assert.equal(Object.values(rowHashes(db())).flat().length,0);
  });
  const {a,b,t} = await roles(2);
  await trial('L2 跨身份可见性和逐条审核', async () => {
    await as(t); await post(old[0]); await as(b); await expectRows(); await as(t); await approve(old[0]);
    await as(a); await post(old[1]); await post(old[2]); await expectRows(...old.slice(0,3));
    await as(b); await expectRows(old[0]); await as(t); await expectRows(...old.slice(0,3)); await approve(old[1]);
    await as(b); await expectRows(...old.slice(0,2)); await as(t); await post(old[3]); await expectRows(...old);
    await current.scrollIntoViewIfNeeded(); await shot('L2-trial');
  });
  const before = rowHashes(db());
  await trial('选择引用只插入，不写记录', async () => {
    await by('select').click(); await row(old[3]).click(); await page.locator('#studio-trial-reference').getByText(/临时停课/).waitFor();
    assert.deepEqual(rowHashes(db()),before); await shot('L2-reference');
  });
  await generate(3);
  await trial('L3 试填、影响预览、放弃与刷新', async () => {
    await page.locator('.kernel-impact summary').click(); await shot('L3-preview');
    assert.doesNotMatch(await by('adopt').innerText(), /清空/); await as(t); await post('预览调课');
    await as(a); await post('预览提问'); await as(b); await expectRows(...old.slice(0,2),'预览调课');
    assert.deepEqual(rowHashes(db()),before); await by('discard').click(); await by('preview').waitFor();
    await page.reload(); await by('preview').waitFor(); await as(t); await expectRows(...old); assert.deepEqual(rowHashes(db()),before);
    await post('原版通知'); await as(b); await expectRows(...old.slice(0,2));
  });
  await trial('L3 重新预览、采用、五行原样保留、新规则生效', async () => {
    old.push('原版通知'); report.before = rowHashes(db());
    await by('preview').click(); await adopt(4); await page.reload(); await by('actor').waitFor();
    report.after = rowHashes(db()); assert.deepEqual(report.after,report.before);
    await as(t); await expectRows(...old);
    report.pending = await list.filter({hasText:/待审/}).locator('.item-title').allTextContents();
    assert.deepEqual(report.pending.sort(), old.slice(2).sort());
    await post('明天调课'); await as(a); await post('几点集合');
    await as(b); await expectRows(...old.slice(0,2),'明天调课'); await as(t); await expectRows(...old,'明天调课','几点集合');
    await approve('几点集合'); await as(b); await expectRows(...old.slice(0,2),'明天调课','几点集合');
    await page.locator('.requirement-reply').filter({hasText:/已采用.*V4/}).waitFor();
    await page.locator('blockquote').filter({hasText:/留言 #4 · 临时停课/}).waitFor();
    await current.scrollIntoViewIfNeeded(); await shot('L3-adopted');
  });
  await trial('只读历史', async () => {
    const history = page.locator('[data-kernel-history="3"]');
    const frameId = await page.locator('iframe[data-kernel-frame]').getAttribute('data-kernel-frame');
    await history.locator(':scope > summary').press('Enter'); await history.locator('table').waitFor();
    assert.equal(await page.locator('iframe[data-kernel-frame]').getAttribute('data-kernel-frame'),frameId);
    assert.equal(await current.locator('tr.changed').count(),1);
    assert.match(await current.locator('tr.changed').innerText(),/老师/);
    await expectRows(...old.slice(0,2),'明天调课','几点集合'); await shot('history');
    await history.locator(':scope > summary').click();
  });
  await trial('切换界面语言、同项目切换桌面尺寸再恢复', async () => {
    const other = width === 1440 ? {width:1280,height:800} : {width:1440,height:900};
    await page.setViewportSize(other);
    await page.getByTestId('studio-language').selectOption('en');
    await current.locator('h3').filter({hasText:'Project understanding'}).waitFor();
    await row('明天调课').waitFor(); await expectRows(...old.slice(0,2),'明天调课','几点集合');
    assert.equal(new URL(page.url()).searchParams.get('project'),report.project);
    await page.setViewportSize({width,height});
    await page.getByTestId('studio-language').selectOption('zh-CN');
    await current.locator('h3').filter({hasText:'项目理解'}).waitFor(); await row('明天调课').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('project'),report.project);
  });
  await trial('重置与刷新保留版本', async () => {
    await reset(); await page.reload(); await by('actor').waitFor(); await expectRows();
    assert.equal(await page.locator('[data-kernel-history]').count(),3);
    assert.match(await current.innerText(),/V4/);
  });
  assert.deepEqual(report.errors,[]);
  if (queue) assert.equal(queue.length,0);
  report.passed = true;
} catch (e) {
  report.failure = { step:report.steps.at(-1), error:e.name, detail:e.message.split('\n').slice(0,3).join(' ') };
  console.error(report.failure); process.exitCode = 1;
  await shot('failure').catch(()=>{});
} finally {
  report.project ??= new URL(page.url()).searchParams.get('project');
  if (report.project && existsSync(directory())) {
    for (const path of logs()) {
      const usage = lines(path);
      copyFileSync(path,join(out,'usage.jsonl'));
      mkdirSync(join(out,'raw'));
      for (const r of usage.filter(r => r.output)) copyFileSync(join(dirname(path),r.output),join(out,r.output));
      report.calls = usage.filter(r=>r.event==='call').length;
      report.trialCalls = report.trial.reduce((sum,s)=>sum+s.calls,0);
    }
  }
  writeFileSync(join(out,'result.json'), JSON.stringify(report,null,2)+'\n');
  await browser.close(); await app.close();
  rmSync(dataRoot,{recursive:true,force:true});
}
