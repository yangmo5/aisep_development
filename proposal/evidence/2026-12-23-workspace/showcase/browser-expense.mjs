import assert from 'node:assert/strict';
import { join } from 'node:path';
import { evidence, read, save } from './paths.mjs';
import { bench, chrome, instance, project, query, releases } from './studio.mjs';
import { action, desktop, field, identity, input, layout, noSideEffects, open, runCommand, shot, shown, sizes, until } from './browser-support.mjs';

const [key, label = `${key}-chrome`, phase = 'exercise'] = process.argv.slice(2);
assert.ok(['threshold','note','review','expense'].includes(key));
assert.match(label,/^[a-z][a-z0-9-]+$/u);
const site=project(key);
const oldReason='基线｜300 元培训';
const foreignReason='基线｜乙的 422 元采购';
const new300='浏览器｜新单 300 元';
const new500='浏览器｜新单 500 元';
const new501='浏览器｜新单 501 元';
const claim = (ui,reason) => ui.frame.locator('[data-aisep-entity="claim"][data-aisep-id]:visible').filter({hasText:reason});
const status = (ui,reason) => field(claim(ui,reason),'status');
const form = ui => ui.page.getByRole('textbox',{name:'对话',exact:true});
const panel = (ui,name) => ui.page.getByRole('tabpanel',{name,exact:true});
const tab = (ui,name) => ui.page.getByRole('tab',{name,exact:true});
const reviewButton = ui => ui.page.getByRole('button',{name:'生成应用',exact:true});
const send = (ui, name, button, queryId, options) => runCommand(ui,name,button,queryId,options);
const currentSummary = (ui,name) => ui.page.getByRole('region',{name:`项目理解 · ${name}`,exact:true});

async function createClaim(ui,reason,amount,expected,{note,enter=false}={}) {
  const exists = await claim(ui,reason).count();
  if (!exists && phase === 'exercise') {
    await input(ui,'reason').fill(reason);
    await input(ui,'amount').fill(String(amount));
    if (note !== undefined) await input(ui,'note').fill(note);
    const {result,readResult} = await send(ui,'submitClaim',enter ? input(ui,'amount') : action(ui,'submitClaim'),'myClaims',
      {actor:'colleague-1',...(enter && {keyboard:'Enter'})});
    assert.equal(result.status,'ok');
    const saved=readResult.rows.find(item=>item._id===result.id);
    assert.equal(saved.reason,reason);
    assert.equal(saved.amount,amount);
    assert.equal(saved.status,expected);
    if (note !== undefined) assert.equal(saved.note ?? '',note);
  }
  await claim(ui,reason).waitFor();
  await shown(status(ui,reason),expected==='approved' ? /通过/u : /待/u);
  if (note) await shown(field(claim(ui,reason),'note'),new RegExp(note,'u'));
  if (note==='') assert.equal(await field(claim(ui,reason),'note').count(),0);
}

async function checkThreshold(ui) {
  await claim(ui,oldReason).waitFor();
  const summary = currentSummary(ui,'预览');
  await shown(summary,/新单 500 元以内直接通过/u);
  await shown(summary,/历史待点头单沿用原上限继续处理/u);
  const copy = ui.frame.locator('[data-aisep-rule]:visible');
  await shown(copy,/新单 500 元以内直接通过，超过 500 元进入待负责人点头/u);
  assert.doesNotMatch(await copy.innerText(),/200/u);
  const answerDisclosure = ui.page.locator('details.answer-log').filter({hasText:'已回答 3 题'});
  await answerDisclosure.locator('summary').click();
  const expectedAnswers = read(join(evidence,'base-threshold.json')).archivedAnswers;
  assert.deepEqual(await answerDisclosure.locator('p b').allInnerTexts(),expectedAnswers);
  await shot(ui,`${label}-archived-answers`);
  await answerDisclosure.locator('summary').click();
  assert.equal(await reviewButton(ui).isEnabled(),false);
  assert.equal(await reviewButton(ui).getAttribute('title'),'请先采用或放弃预览');

  await createClaim(ui,new300,300,'approved');
  await createClaim(ui,new500,500,'approved',{enter:true});
  await createClaim(ui,new501,501,'pending');
  await shown(status(ui,oldReason),/待/u);
  assert.equal(await claim(ui,foreignReason).count(),0);
  await shot(ui,`${label}-colleague-a`);

  const snapshot = (await query(site.id,'colleague-1','myClaims')).rows;
  await input(ui,'reason').fill('浏览器｜零元应拒绝');
  await input(ui,'amount').fill('0');
  const checkpoint = ui.traffic.length;
  await action(ui,'submitClaim').click();
  await shown(ui.frame.getByRole('alert'),/金额需为大于 0 的整数/u);
  assert.equal(await input(ui,'reason').inputValue(),'浏览器｜零元应拒绝');
  assert.equal(await input(ui,'amount').inputValue(),'0');
  assert.ok(!ui.traffic.slice(checkpoint).some(item=>item.action==='command'));
  assert.deepEqual((await query(site.id,'colleague-1','myClaims')).rows,snapshot);

  await identity(ui,'manager-1',2);
  await claim(ui,oldReason).waitFor();
  await claim(ui,new501).waitFor();
  assert.equal(await claim(ui,new300).count(),0);
  assert.equal(await claim(ui,new500).count(),0);
  assert.equal(await claim(ui,oldReason).getByRole('button').isEnabled(),true);
  await shown(copy,/新单超过 500 元待批；此前待批单仍在待办/u);
  await shot(ui,`${label}-manager-a`);
  await identity(ui,'manager-2',3);
  await claim(ui,new501).waitFor();
  await claim(ui,oldReason).waitFor();
  const managerOne = await query(site.id,'manager-1','pendingApprovals');
  const managerTwo = await query(site.id,'manager-2','pendingApprovals');
  assert.deepEqual(managerOne,managerTwo);
  assert.deepEqual(managerOne.rows.map(item=>item.amount),[300,422,501]);

  await identity(ui,'colleague-2',1);
  await claim(ui,foreignReason).waitFor();
  for (const reason of [oldReason,new300,new500,new501]) assert.equal(await claim(ui,reason).count(),0);
  await shot(ui,`${label}-colleague-b`);
  return { summary:await summary.innerText(), managerCopy:'both managers see old 300 and new 501',managerOne,managerTwo,
    mine:snapshot, other:(await query(site.id,'colleague-2','myClaims')).rows, zeroLocalDenied:true };
}

function fileText(locator) {
  return locator.evaluate(element => Array.from(element.querySelectorAll('.kl-code-line'), line =>
    line.lastChild?.textContent ?? '').join('\n'));
}

function dslText(locator) {
  return locator.locator('.kr-code-line code').allTextContents().then(lines=>lines.join('\n'));
}

async function devViews(ui) {
  const {page} = ui;
  const draft={chat:`对话草稿 ${ui.width}，未发送`,reason:`业务草稿 ${ui.width}，未提交`,amount:'73'};
  await form(ui).fill(draft.chat);
  await input(ui,'reason').fill(draft.reason);
  await input(ui,'amount').fill(draft.amount);
  const from = ui.traffic.length;
  await page.getByRole('button',{name:'开发者版',exact:true}).click();
  const names = await page.getByRole('tablist',{name:'工作区视图'}).getByRole('tab').allInnerTexts();
  assert.deepEqual(names,['原型','理解','DSL','变更','知识库','代码与交付']);
  await tab(ui,'原型').press('ArrowRight');
  const understanding = panel(ui,'理解');
  await shown(understanding,/从现在起500元以内提交就过，只改新单/u);
  await shot(ui,`${label}-developer-understanding`);

  await tab(ui,'DSL').click();
  const dsl = panel(ui,'DSL');
  const versions = dsl.getByLabel('查看的版本',{exact:true});
  await until(()=>versions.inputValue(),'expense-live-future','default DSL revision');
  await dsl.getByRole('button',{name:'契约源码',exact:true}).click();
  const source = dsl.getByLabel('契约源文本',{exact:true});
  const all = dsl.getByRole('button',{name:'查看完整源码',exact:true});
  if (await all.count()) await all.click();
  await until(async()=>/"approvalLimit"\s*:\s*500/u.test(await dslText(source)),true,'preview DSL writes 500');
  await source.locator('code').filter({hasText:/"approvalLimit": 500/u}).first().scrollIntoViewIfNeeded();
  await shot(ui,`${label}-developer-dsl-preview`);
  await versions.selectOption('expense-live-remove');
  await dsl.getByRole('button',{name:'契约源码',exact:true}).click();
  if (await all.count()) await all.click();
  await until(async()=>/\b200\b/u.test(await dslText(source)) && !/"approvalLimit"/u.test(await dslText(source)),true,'V1 DSL uses 200');
  await shot(ui,`${label}-developer-dsl-v1`);
  await versions.selectOption('expense-live-future');
  await dsl.getByRole('button',{name:'权限矩阵',exact:true}).click();
  const matrix=dsl.getByRole('region',{name:'角色与操作资格'});
  const submitRoles=matrix.getByRole('row').filter({hasText:'提交报销'});
  await submitRoles.waitFor();
  assert.deepEqual(await submitRoles.getByRole('cell').allInnerTexts(),['有资格','未授予']);
  await shot(ui,`${label}-developer-permissions`);

  await tab(ui,'变更').click();
  const changes=panel(ui,'变更');
  await changes.getByRole('heading',{name:'变更对照',exact:true}).waitFor();
  const submit = changes.locator('details.kr-diff').filter({hasText:'submitClaim'});
  if (await submit.getAttribute('open') === null) await submit.locator('summary').click();
  await shown(submit,/500/u);
  await shown(submit,/200/u);
  await submit.locator('summary').scrollIntoViewIfNeeded();
  await shot(ui,`${label}-developer-change`);

  await tab(ui,'知识库').click();
  await panel(ui,'知识库').getByRole('button',{name:'项目时间线',exact:true}).waitFor();
  await shot(ui,`${label}-developer-knowledge`);
  await panel(ui,'知识库').getByRole('button',{name:'实践全库',exact:true}).click();
  await panel(ui,'知识库').getByRole('searchbox',{name:'搜索实践'}).fill('金额');
  await shot(ui,`${label}-developer-catalog`);

  await tab(ui,'代码与交付').click();
  const delivery=panel(ui,'代码与交付');
  const files = delivery.getByLabel('文件修订',{exact:true});
  await files.selectOption('expense-live-future');
  const tree = delivery.getByRole('navigation',{name:'交付文件树'});
  const code = delivery.getByLabel('所选文件源码',{exact:true});
  await tree.getByRole('button',{name:/contract\.json/u}).click();
  await until(async()=>/"approvalLimit"\s*:\s*500/u.test(await fileText(code)),true,'preview source writes 500');
  const contract = JSON.parse(await fileText(code));
  assert.deepEqual(contract,(await bench(site.id)).preview.contract);
  await code.locator('.kl-code-line').filter({hasText:/"approvalLimit": 500/u}).first().scrollIntoViewIfNeeded();
  await shot(ui,`${label}-developer-contract`);
  await tree.getByRole('button',{name:/index\.html/u}).click();
  await until(async()=>/新单 500 元以内直接通过/u.test(await fileText(code)),true,'preview page source uses 500');
  await code.locator('.kl-code-line').filter({hasText:/新单 500 元以内/u}).first().scrollIntoViewIfNeeded();
  await shot(ui,`${label}-developer-page`);
  await delivery.getByRole('button',{name:'比较上一修订',exact:true}).click();
  const previous=delivery.getByLabel('上一修订源码',{exact:true});
  await shown(previous,/200 元以内提交即通过/u);
  await shot(ui,`${label}-developer-page-diff`);

  await tab(ui,'原型').click();
  await page.getByRole('button',{name:'用户版',exact:true}).click();
  assert.equal(await form(ui).inputValue(),draft.chat);
  await until(()=>input(ui,'reason').inputValue(),draft.reason,'draft after navigating');
  assert.equal(await input(ui,'amount').inputValue(),draft.amount);
  const after = ui.traffic.slice(from);
  assert.ok(!after.some(entry=>entry.action==='command'));
  noSideEffects(after);
  await page.reload({waitUntil:'domcontentloaded'});
  await until(()=>page.getByTestId('kernel-actor').inputValue(),'colleague-2','actor after refresh');
  await until(()=>form(ui).inputValue(),draft.chat,'chat draft after refresh');
  await until(()=>input(ui,'reason').inputValue(),draft.reason,'form draft after refresh');
  assert.equal(await input(ui,'amount').inputValue(),draft.amount);
  await shot(ui,`${label}-draft-return`);
  await identity(ui,'colleague-1',0);
  await claim(ui,new300).waitFor();
  assert.notEqual(await input(ui,'reason').inputValue(),draft.reason);
  assert.notEqual(await form(ui).inputValue(),draft.chat);
  await identity(ui,'colleague-2',1);
  await until(()=>input(ui,'reason').inputValue(),draft.reason,'draft isolated by actor');
  return {names,draft,keptOnReturn:true,keptOnRefresh:true,isolatedAcrossActors:true,readOnlyNavigation:true};
}

async function note(ui,browser) {
  await claim(ui,oldReason).waitFor();
  const reference=await desktop(browser,ui.width,ui.height);
  try {
    await open(reference,project('threshold').link);
    const baseline=await layout(reference);
    const modified=await layout(ui);
    assert.deepEqual(modified,baseline);
    assert.equal(await input(ui,'note').getAttribute('required'),null);
    const noteField = await input(ui,'note').boundingBox();
    const button = await action(ui,'submitClaim').boundingBox();
    assert.ok(noteField.y>=button.y+button.height);
    await createClaim(ui,'浏览器｜带备注 201 元',201,'pending',{note:'仅试用备注'});
    await createClaim(ui,'浏览器｜留空 200 元',200,'approved',{note:'',enter:true});
    await ui.page.reload({waitUntil:'domcontentloaded'});
    await shown(field(claim(ui,'浏览器｜带备注 201 元'),'note'),/仅试用备注/u);
    assert.equal(await field(claim(ui,'浏览器｜留空 200 元'),'note').count(),0);
    assert.equal(await field(claim(ui,oldReason),'note').count(),0);
    await shot(ui,`${label}-claimant`);
    await identity(ui,'colleague-2',1);
    await claim(ui,foreignReason).waitFor();
    assert.equal(await claim(ui,'浏览器｜带备注 201 元').count(),0);
    await identity(ui,'manager-1',2);
    await shown(field(claim(ui,'浏览器｜带备注 201 元'),'note'),/仅试用备注/u);
    assert.equal(await claim(ui,'浏览器｜留空 200 元').count(),0);
    await shot(ui,`${label}-manager`);
    return {baseline,modified,noteField,button,rows:(await query(site.id,'colleague-1','myClaims')).rows};
  } finally { await reference.context.close(); }
}

async function review(ui) {
  const {page}=ui;
  await input(ui,'reason').fill('工程审阅前未提交的草稿');
  await input(ui,'amount').fill('75');
  const from = ui.traffic.length;
  await reviewButton(ui).click();
  const modal=page.getByTestId('kernel-export-review');
  await modal.getByRole('heading',{name:'生成应用 · V2',exact:true}).waitFor();
  await shown(modal.getByRole('region',{name:'项目理解 · V2',exact:true}),/新单 500 元以内直接通过/u);
  await modal.getByText('工程详情',{exact:true}).click();
  await shown(modal,new RegExp((await bench(site.id)).working.hash,'u'));
  await shot(ui,`${label}-engineering`);
  await modal.getByRole('button',{name:'返回原型',exact:true}).click();
  await modal.waitFor({state:'detached'});
  assert.equal(await input(ui,'reason').inputValue(),'工程审阅前未提交的草稿');
  assert.equal(await input(ui,'amount').inputValue(),'75');
  assert.deepEqual(ui.traffic.slice(from),[]);
  await shot(ui,`${label}-returned`);
  const read = await query(site.id,'colleague-1','myClaims');
  if (phase==='exercise' && ui.width===1440 && read.rows.find(item=>item.reason===oldReason).status==='pending') {
    await identity(ui,'manager-2',3);
    const old = claim(ui,oldReason);
    await old.waitFor();
    const done=await send(ui,'approveClaim',old.getByRole('button'),'pendingApprovals',{actor:'manager-2'});
    assert.equal(done.result.status,'ok');
    assert.ok(!done.readResult.rows.some(item=>item.reason===oldReason));
    await identity(ui,'colleague-1',0);
    await shown(status(ui,oldReason),/通过/u);
    await shot(ui,`${label}-old-approved`);
  }
  return {returnedDraft:true,openingAndReturningRequests:0,oldRow:(await query(site.id,'colleague-1','myClaims')).rows.find(item=>item.reason===oldReason)};
}

async function visualExpense(ui) {
  await input(ui,'reason').waitFor();
  await createClaim(ui,'视觉稿｜200 元耗材',200,'approved');
  await createClaim(ui,'视觉稿｜300 元采购',300,'pending',{enter:true});
  await ui.page.reload({waitUntil:'domcontentloaded'});
  await shown(status(ui,'视觉稿｜200 元耗材'),/通过/u);
  await shown(status(ui,'视觉稿｜300 元采购'),/待/u);
  await shot(ui,`${label}-claimant`);
  await identity(ui,'colleague-2',1);
  await ui.frame.getByText(/提交后，可在这里查看处理状态/u).waitFor();
  assert.equal(await claim(ui,'视觉稿｜300 元采购').count(),0);
  await identity(ui,'manager-1',2);
  await claim(ui,'视觉稿｜300 元采购').waitFor();
  assert.equal(await claim(ui,'视觉稿｜200 元耗材').count(),0);
  await shot(ui,`${label}-manager`);
  return { rows:(await query(site.id,'colleague-1','myClaims')).rows };
}

const active = await instance();
const before = await bench(site.id);
const beforeExports = releases(site.id);
const browser = await chrome();
const results = [];
try {
  for (const [width,height] of sizes) {
    const ui=await desktop(browser,width,height);
    const {images,commands,traffic,errors,external}=ui;
    const value={width,height,images,commands,traffic,errors,external};
    try {
      await open(ui,site.link);
      value.result = await ({
        threshold:async()=>({ ...await checkThreshold(ui), developer:await devViews(ui) }),
        note:()=>note(ui,browser),review:()=>review(ui),expense:()=>visualExpense(ui),
      })[key]();
      noSideEffects(traffic);
      assert.deepEqual(errors,[]);
      assert.deepEqual(external,[]);
    } catch(error) {
      value.failure=error.message;
      await shot(ui,`${label}-failure`).catch(()=>{});
    } finally { await ui.context.close(); }
    results.push(value);
  }
} finally { await browser.close(); }
const after=await bench(site.id);
assert.deepEqual(after.working,before.working);
assert.deepEqual(after.preview,before.preview);
assert.deepEqual(releases(site.id),beforeExports);
save(join(evidence,`${label}.json`),{ key,link:site.link,phase,instanceId:active.id,browser:browser.version(),results });
console.log(JSON.stringify({key,link:site.link,browser:browser.version(),results:results.map(item=>({width:item.width,commands:item.commands.length,failure:item.failure}))},null,2));
if (results.some(item=>item.failure)) process.exitCode=1;
