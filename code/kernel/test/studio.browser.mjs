import { broadenRemoval, exampleExpectations } from './expectation-simulation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createApp } from '../../agent-v1/server/index.mjs';
import { aimAt } from '../ladder/browser.mjs';
import { tempFile } from './database.mjs';

// A small independent view for exercising the sandbox bridge, including capture before a row action.
const sample = `<html><head><title>团队留言墙</title></head><body><section data-aisep-command="post"><input name="body" data-aisep-input="body" autocomplete="off"><button id="save">发布</button></section>
<section data-aisep-command="filter"><input name="body" id="filter"></section>
<div data-aisep-command="post"><input data-aisep-input="pin" id="secure" autocomplete="off"><input data-aisep-input="notes" id="notes" autocomplete="off" data-aisep-private></div>
<input id="ordinary-unbound" autocomplete="off"><input type="password" id="password"><input type="text" autocomplete="one-time-code" id="otp"><ul></ul><script>
const field=document.querySelector('input');
async function render(){
 const {rows}=await aisep.query('feed');
 const list=document.querySelector('ul');list.replaceChildren();
 for (const r of rows){const li=document.createElement('li'); li.dataset.aisepId=r._id;li.dataset.aisepEntity='message';
 const button=document.createElement('button');button.textContent=r.body;
 button.onclick=()=>aisep.command('post',{body:'不应执行'});li.append(button);list.append(li);}
}
document.querySelector('#save').onclick=async()=>{await aisep.command('post',{body:field.value});field.value='';};
aisep.onChange(render);render();</script></body></html>`;

// A restored draft arrives through a cross-frame message after the field is mounted.
async function restored(field, expected) {
  const deadline=performance.now()+5000;
  while (performance.now()<deadline) {
    if (await field.inputValue()===expected) return;
    await field.evaluate(el=>new Promise(resolve=>el.ownerDocument.defaultView.requestAnimationFrame(()=>resolve())));
  }
  assert.equal(await field.inputValue(),expected);
}

test('desktop Studio uses the real shell, trial bridge, keyboard selection, switching, reload and reset without model calls', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const dataRoot = dirname(tempFile(t));
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url)));
  const mismatch = exampleExpectations(contract);
  mismatch.scenarios[0].sources=['s3'];
  mismatch.scenarios[0].steps[1].expect.rows[0].body = '分歧样本';
  const responses = [JSON.stringify({ decisions: [{ text: '谁能发？', options: ['任何人都能发，所有人立即可见。','仅成员'], reason:'公开交流' }] }), JSON.stringify(contract), JSON.stringify(mismatch), JSON.stringify(contract), sample];
  let count = 0;
  const independent=Promise.withResolvers();
  const app = createApp({ dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv:false,
    modelClient: { chat: async () => {
      if (count===2) await independent.promise;
      return { content: responses[count++], usage: { total_tokens: 10 } };
    } } });
  await app.listen();
  t.after(() => app.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(app.baseUrl + '/?lang=zh-CN');
    await page.getByTestId('studio-start-input').waitFor();
    assert.equal((await page.locator('.studio-brand').innerText()).trim(), 'AISEP');
    assert.equal(await page.locator('.studio-brand svg').count(), 0);
    assert.equal(await page.locator('.studio-rail').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(247, 247, 245)');
    assert.ok((await page.locator('.studio-hero').boundingBox()).x < 300);
    await page.getByTestId('studio-start-input').fill('我想做一个轻量的留言板软件。');
    await page.getByTestId('studio-start-submit').click();
    await page.getByTestId('studio-intake-card').getByRole('radio').first().check();
    assert.equal(await page.locator('.studio-clarification').evaluate(el => getComputedStyle(el).boxShadow), 'none');
    const empty = await page.locator('.kernel-empty').boundingBox();
    assert.ok(empty.y < 160);
    assert.equal(await page.locator('.studio-send').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(28, 25, 23)');
    const review = page.getByTestId('studio-review-open');
    assert.ok(await review.isDisabled());
    await page.getByTestId('studio-intake-submit').press('Enter');
    try {
      const live=page.locator('.studio-work-live');
      await live.getByText('正在根据原话设计独立检查').waitFor();
      assert.match(await live.locator('time').innerText(),/^\d{2}:\d{2}$/u);
    } finally {independent.resolve();}
    const iframe = page.frameLocator('iframe[data-kernel-frame]');
    const editor=iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]');
    await editor.fill('未提交草稿');
    const receipt=page.locator('.studio-work-receipt').filter({hasText:'规则未对齐'});
    await page.locator('.requirement-reply').filter({hasText:'规则未对齐'}).waitFor();
    await receipt.locator('summary').click();
    assert.match(await receipt.innerText(),/回放或模拟.*4 次.*40 tokens/);
    assert.match(await receipt.innerText(),/修正业务规则/);
    assert.match(await receipt.innerText(),/规则未对齐.*0\/1/);
    assert.doesNotMatch(await receipt.innerText(),/独立检查通过/);
    const projectId=new URL(page.url()).searchParams.get('project');
    assert.equal(app.store.readProject(projectId).titleSource,'prototype');
    assert.equal(app.store.readProject(projectId).title,'团队留言墙');
    await page.locator('#studio-project-sidebar').getByText('团队留言墙',{exact:true}).first().waitFor();
    assert.match(await page.locator('#hci-conversation-log').innerText(),/我想做一个轻量的留言板软件/);
    await receipt.locator('summary').click();
    await iframe.locator('#filter').fill('保留另一组同名字段');
    await iframe.locator('#password').fill('sample-private');
    await iframe.locator('#otp').fill('sample-otp');
    for (const id of ['secure','notes','ordinary-unbound']) await iframe.locator('#'+id).fill('do-not-save');
    await page.getByTestId('kernel-actor').selectOption('guest-2');
    await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    assert.equal(await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').inputValue(), '');
    await page.getByTestId('kernel-actor').selectOption('guest-1');
    await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    await restored(editor,'未提交草稿');
    await page.reload();
    const reloadedIframe = page.frameLocator('iframe[data-kernel-frame]');
    await restored(reloadedIframe.locator('#filter'),'保留另一组同名字段');
    assert.equal(await iframe.locator('#password').inputValue(),'');
    assert.equal(await iframe.locator('#otp').inputValue(),'');
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)), /sample-private|sample-otp|do-not-save/);
    await reloadedIframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    await restored(editor,'未提交草稿');
    await reloadedIframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').fill('试填一笔');
    await reloadedIframe.locator('#save').click();
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(count, 5);
    const warning = page.locator('[data-kernel-current] [data-kernel-disagreements]');
    await warning.waitFor();
    assert.match(await warning.innerText(),/规则未对齐/);
    assert.match(await warning.innerText(),/任何人都能发/);
    await warning.locator('summary').click();
    assert.match(await warning.innerText(),/分歧样本/);
    assert.match(await warning.innerText(),/第 2 步/);
    await page.getByTestId('kernel-select').click();
    await iframe.getByText('试填一笔').press('Enter');
    await page.locator('#studio-trial-reference').getByText(/试填一笔/).waitFor();
    await page.getByTestId('kernel-actor').selectOption('guest-2');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await iframe.locator('#filter').inputValue(), '');
    await page.getByTestId('kernel-actor').selectOption('guest-1');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await editor.inputValue(),'');
    assert.equal(await iframe.locator('#filter').inputValue(),'保留另一组同名字段');
    await page.getByTestId('kernel-actor').selectOption('guest-2');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await page.locator('#studio-trial-reference').textContent(), '');
    await page.reload();
    await warning.waitFor();
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await iframe.locator('li').count(), 1);
    assert.ok(await review.isEnabled(),'an adopted working version can be reviewed');
    const dialog = page.getByTestId('kernel-export-review');
    const path = app.store.projectDir(new URL(page.url()).searchParams.get('project'))+'/exports';
    await review.click();
    const business=dialog.getByRole('region',{name:'项目理解 · V1'});
    const engineering=dialog.locator('.kernel-export-engineering');
    await business.getByRole('heading',{name:'项目理解 · V1'}).waitFor();
    await dialog.getByRole('heading',{name:'导出内容'}).waitFor();
    assert.equal(await engineering.evaluate(details=>details.open),false);
    assert.equal(await engineering.locator('code').isVisible(),false);
    await dialog.locator('table').waitFor();
    assert.match(await dialog.innerText(),/V1/);
    assert.match(await dialog.innerText(),/规则未对齐/);
    assert.match(await dialog.innerText(),/随包验收.*未通过/);
    const exportWarning=dialog.locator('#kernel-export-warning');
    assert.equal(await dialog.getAttribute('aria-describedby'),'kernel-export-warning');
    assert.ok(await exportWarning.isVisible());
    assert.ok(await exportWarning.evaluate(el=>parseFloat(getComputedStyle(el).paddingInlineStart)>=16));
    await engineering.locator('summary').press('Enter');
    await engineering.locator('code').waitFor();
    assert.match(await dialog.innerText(),/[a-f0-9]{64}/);
    assert.ok(!existsSync(path));
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.ok(await review.evaluate(el=>el.ownerDocument.activeElement===el));
    assert.ok(!existsSync(path));
    assert.equal(count,5);
    await iframe.getByText('试填一笔').waitFor();
    await review.press('Enter');
    await page.getByTestId('kernel-export-confirm').click();
    await dialog.getByText('node tests/acceptance.mjs').waitFor();
    assert.match(await dialog.innerText(),/随包验收.*未通过/);
    assert.ok(await exportWarning.isVisible());
    assert.equal(readdirSync(path).length,1);
    await dialog.getByRole('button',{name:'返回原型'}).click();
    await iframe.getByText('试填一笔').waitFor();
    await page.getByTestId('kernel-reset').click();
    await page.getByTestId('kernel-confirm-reset').press('Enter');
    await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    await iframe.getByText('试填一笔').waitFor({ state: 'hidden' });
    await page.getByTestId('kernel-actor').selectOption('guest-1');
    await editor.waitFor();
    assert.equal(await iframe.locator('#filter').inputValue(),'');
    await page.locator('[data-kernel-current] > details > summary').first().click();
    assert.equal(count, 5);
    assert.deepEqual(errors, []);
  } catch (e) {
    t.diagnostic(JSON.stringify(errors));
    t.diagnostic((await page.locator('body').innerText()).slice(-700));
    throw e;
  }
});

test('desktop follows chat locations, questions and appearance edits without a business version or extra writes',async t=>{
  let chromium;
  try { ({chromium}=createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const contract=JSON.parse(readFileSync(new URL('fixtures/board/L0.json',import.meta.url)));
  const visual=sample.replace('<body>','<body><h1>调整后的标题</h1>');
  const queue=[JSON.stringify(contract),JSON.stringify(exampleExpectations({...contract,sources:[{id:'s1'}]})),sample,
    JSON.stringify({feedback:'answer',reply:'按现行规则可以直接发布。'}),JSON.stringify({feedback:'appearance'}),visual];
  const app=createApp({dataRoot:dirname(tempFile(t)),newTrialBackend:'kernel',engine:'v2',loadEnv:false,
    modelClient:{async chat(){assert.ok(queue.length);return {content:queue.shift(),usage:{total_tokens:10}};}}});
  await app.listen();t.after(()=>app.close());
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(6500);
  const errors=[],commands=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().endsWith('/kernel') && r.method()==='POST' && r.postDataJSON().method==='command')commands.push(r.postDataJSON().id);});
  const frame=page.frameLocator('iframe[data-kernel-frame]');
  const editor=frame.locator('[data-aisep-command=post] input[data-aisep-input=body]'),card=page.locator('[data-kernel-current]');
  const input=page.locator('#hci-conversation-form textarea[name=message]');
  const send=async text=>{await input.fill(text);await input.press('Enter');};
  async function saveAndRead(body) {
    await editor.fill(body);
    const save=await aimAt(frame.locator('#save'));
    const payload=response=>{
      const req=response.request();
      return req.method()==='POST' && req.url().endsWith('/kernel') ? req.postDataJSON() : {};
    };
    const [posted]=await Promise.all([
      page.waitForResponse(r=>{
        const {method,input}=payload(r);
        return method==='command' && input?.body===body;
      }),
      page.waitForResponse(async r=>{
        const {method,id}=payload(r);
        if (method!=='query' || id!=='feed') return false;
        const value=await r.json();
        return value.status==='ok' && value.rows.some(row=>row.body===body);
      }),
      save.click(),
      frame.locator('li').getByText(body,{exact:true}).waitFor(),
    ]);
    assert.equal((await posted.json()).status,'ok');
    assert.equal(await page.evaluate(value=>JSON.stringify(sessionStorage).includes(value),body),false);
  }
  const draft=async text=>{
    await editor.fill(text);
    await page.waitForFunction(value=>JSON.stringify(sessionStorage).includes(value),text);
  };
  try {
    await page.goto(app.baseUrl+'/?lang=zh-CN');
    await page.getByTestId('studio-start-input').fill(contract.sources[0].text);
    await page.getByTestId('studio-start-submit').click();await editor.waitFor();
    await editor.fill('草稿');await card.locator('[data-kernel-locate="commands.post"]').press('Enter');
    await page.locator('.kernel-notice').filter({hasText:'已标出'}).waitFor();
    assert.equal(await editor.inputValue(),'草稿');assert.deepEqual(commands,[]);
    const highlighted=()=>editor.evaluate(el=>el.closest('[data-aisep-command]').getAnimations().length);
    assert.equal(await highlighted(),1);
    await page.getByTestId('kernel-select').click();
    await editor.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert.equal(await highlighted(),0);
    await page.getByTestId('kernel-select').click();
    await saveAndRead('已登记');
    assert.deepEqual(commands,['post']);
    await draft('暂存');await send('现在是谁能发布？');
    await page.getByText('按现行规则可以直接发布。',{exact:true}).first().waitFor();
    assert.equal(await editor.inputValue(),'暂存');assert.equal(await page.getByTestId('kernel-adopt').count(),0);
    await send('把标题放大');await frame.locator('h1').waitFor();
    await page.locator('.kernel-impact').filter({hasText:'界面预览'}).waitFor();
    const styleWork=page.locator('.studio-work-receipt').filter({hasText:'沿用'});
    await styleWork.locator('summary').click();
    assert.doesNotMatch(await styleWork.innerText(),/独立检查.*通过/);
    assert.equal(await page.locator('.kernel-impact [data-impact]').count(),0);
    assert.equal(await page.locator('[data-kernel-history]').count(),0);
    assert.equal(await editor.inputValue(),'');
    await draft('放弃的预览输入');
    await page.getByTestId('kernel-discard').click();await page.getByTestId('kernel-preview').waitFor();
    await restored(editor,'暂存');assert.equal(await frame.locator('h1').count(),0);
    await page.getByTestId('kernel-preview').click();await frame.locator('h1').waitFor();
    assert.equal(await editor.inputValue(),'');
    await saveAndRead('只写入预览的记录');
    await draft('只留在预览的输入');
    await page.getByTestId('kernel-adopt').click();
    await page.getByText('界面已更新，业务仍为 V1。',{exact:true}).first().waitFor();
    await page.reload();await frame.locator('h1').waitFor();await restored(editor,'暂存');
    await frame.getByText('已登记',{exact:true}).waitFor();
    assert.deepEqual(await frame.locator('li').allTextContents(),['已登记']);
    assert.equal(await card.count(),1);assert.equal(await page.locator('[data-kernel-history]').count(),0);
    assert.equal(queue.length,0);assert.deepEqual(commands,['post','post']);assert.deepEqual(errors,[]);
  } catch(e) {
    t.diagnostic(JSON.stringify(errors));t.diagnostic((await page.locator('body').innerText()).slice(-550));throw e;
  } finally { await browser.close();await app.close(); }
});

test('desktop shows permission-only preview effects for the selected person in both languages',async t=>{
  let chromium;
  try { ({chromium}=createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const before=JSON.parse(readFileSync(new URL('fixtures/board/L1.json',import.meta.url)));
  const after=broadenRemoval(before), replies=[before,sample,after];
  const app=createApp({dataRoot:dirname(tempFile(t)),newTrialBackend:'kernel',engine:'v2',loadEnv:false,
    modelClient:{async chat(turns){
      const data=JSON.parse(turns.at(-1).content);
      const next=data.sources ? exampleExpectations(data) : replies.shift();
      assert.ok(next);return {content:typeof next==='string'?next:JSON.stringify(next),usage:{total_tokens:10}};
    }}});
  await app.listen();
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
  const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(6000);
  const errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().endsWith('/kernel') && r.method()==='POST' && r.postDataJSON().method==='command')writes.push(r.postDataJSON().id);});
  const frame=page.frameLocator('iframe[data-kernel-frame]'), actor=page.getByTestId('kernel-actor');
  const banner=page.locator('.kernel-impact'), primary=banner.locator('[data-impact=current]');
  const discardToWorkingVersion=async()=>{
    await banner.getByTestId('kernel-discard').click();
    await banner.waitFor({state:'detached'});
    await page.locator('[data-kernel-current]').getByRole('heading',{name:/ · V1$/}).waitFor();
    await frame.getByText('第二条',{exact:true}).waitFor();
    await frame.getByText('第一条',{exact:true}).waitFor();
    assert.equal(await actor.inputValue(),'student-2');
  };
  try {
    await page.goto(app.baseUrl+'/?lang=zh-CN');
    await page.getByTestId('studio-start-input').fill(before.sources.at(-1).text);
    await page.getByTestId('studio-start-submit').click();
    for(const text of ['第一条','第二条']) {
      await frame.locator('[data-aisep-command=post] input[data-aisep-input=body]').fill(text);await frame.locator('#save').click();
      await frame.getByText(text,{exact:true}).waitFor();
    }
    await actor.selectOption('student-2');await frame.getByText('第二条').waitFor();
    const input=page.locator('#hci-conversation-form textarea[name=message]');
    await input.fill(after.sources.at(-1).text);await input.press('Enter');await banner.waitFor();
    assert.match(await primary.innerText(),/学生乙.*删除.*2 条/s);
    assert.doesNotMatch(await banner.innerText(),/老师|不变|student|#1|第二条/);
    await banner.locator('summary').click();assert.match(await banner.innerText(),/老师甲.*删除.*2 条/s);
    await actor.selectOption('teacher-2');assert.match(await primary.innerText(),/老师乙.*删除.*2 条/s);
    await actor.selectOption('student-1');assert.equal(await primary.count(),0);
    await actor.selectOption('student-2');await page.locator('#studio-language').selectOption('en');
    await page.locator('html[lang=en]').waitFor();assert.match(await primary.innerText(),/student 2.*remove.*2 (more|additional)/is);
    assert.equal(await actor.inputValue(),'student-2');assert.equal(await banner.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await discardToWorkingVersion();
    assert.equal(await banner.count(),0);assert.deepEqual(writes,['post','post']);assert.equal(replies.length,0);assert.deepEqual(errors,[]);
    const changed=structuredClone(before), note='删除自己的留言前必须填写原因。';
    changed.sources.push({id:'reason',text:note});
    changed.commands[1].sources.push('reason');
    changed.commands[1].input.push({id:'reason',type:'text',required:true});
    changed.scenarios[0].sources.push('reason');
    for(const step of changed.scenarios[0].steps) if(step.command==='remove') step.input.reason='录错了';
    replies.push(changed,sample);
    await actor.selectOption('student-1');await input.fill(note);await input.press('Enter');await banner.waitFor();
    assert.match(await primary.innerText(),/remove.*2 .*require.*input/is);
    await page.locator('#studio-language').selectOption('zh-CN');await page.locator('html[lang=zh-CN]').waitFor();
    assert.match(await primary.innerText(),/删除.*2 条.*补填/s);
    assert.doesNotMatch(await primary.innerText(),/增加|减少|第一条|第二条/);
    await actor.selectOption('student-2');assert.equal(await primary.count(),0);
    await discardToWorkingVersion();
    assert.deepEqual(writes,['post','post']);assert.equal(replies.length,0);assert.deepEqual(errors,[]);
    const filter=structuredClone(before), request='增加一个可选的筛选，只看我发的留言。';
    filter.sources.push({id:'filter',text:request});
    filter.queries[0].sources.push('filter');
    filter.queries[0].input=[{id:'mine',type:'boolean',default:false}];
    filter.queries[0].where=['or',['not',['input','mine']],['eq',['row','_createdBy'],['actor.id']]];
    filter.scenarios[0].sources.push('filter');
    replies.push(filter,sample);
    await input.fill(request);await input.press('Enter');await banner.waitFor();
    assert.match(await primary.innerText(),/筛选.*未比较/);
    assert.doesNotMatch(await primary.innerText(),/增加|减少|不变/);
    await page.locator('#studio-language').selectOption('en');await page.locator('html[lang=en]').waitFor();
    assert.match(await primary.innerText(),/filters.*not compared/i);
    await discardToWorkingVersion();
    assert.deepEqual(writes,['post','post']);assert.equal(replies.length,0);assert.deepEqual(errors,[]);
  } catch(e) {
    t.diagnostic(JSON.stringify(errors));t.diagnostic((await page.locator('body').innerText()).slice(-640));throw e;
  } finally { await browser.close();await app.close(); }
});

test('unimplemented clauses stay in the chat, drafts and card answers survive reload, and only an edited request advances',async t=>{
  let chromium;
  try {({chromium}=createRequire(import.meta.url)('playwright'));} catch {return t.skip('Playwright not on NODE_PATH');}
  const base=JSON.parse(readFileSync(new URL('fixtures/board/L0.json',import.meta.url)));
  const intro='我想做一个轻量的留言板软件。', external='发布后发短信通知。', local='任何人都能发，所有人立即可见。';
  const first=intro+external, changes='自动识别设备。\n请把每条记录同步到远程服务。';
  function gap(text,phrases) {
    const c=structuredClone(base);c.sources.push({id:'wanted',text});
    c.gaps=phrases.map(text=>({text,sources:['wanted']}));return c;
  }
  const blocked=gap(first,[external]);
  const question={decisions:[{text:'发布后怎么通知大家？',options:[external,local],reason:'大家能及时收到通知。'}]};
  const queue=[blocked,question,blocked,base,sample,gap(changes,changes.split('\n'))],calls=[];
  const app=createApp({dataRoot:dirname(tempFile(t)),newTrialBackend:'kernel',engine:'v2',loadEnv:false,modelClient:{async chat(turns){
    const data=JSON.parse(turns[1].content);calls.push(data);
    const next=data.sources?exampleExpectations(data):queue.shift();
    assert.ok(next,'unexpected call');
    return {content:typeof next==='string'?next:JSON.stringify(next),usage:{total_tokens:10}};
  }}});
  await app.listen();t.after(()=>app.close());
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(6500);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const input=page.locator('#hci-conversation-form textarea[name=message]'),panel=page.getByTestId('studio-intake-card');
  const submit=page.getByTestId('studio-intake-submit'),replies=page.locator('[data-kernel-unimplemented]');
  const idle=()=>page.locator('#hci-conversation-form button[type=submit]:enabled').waitFor();
  const frame=page.frameLocator('iframe[data-kernel-frame]'),editor=frame.locator('[data-aisep-command=post] input[data-aisep-input=body]');
  try {
    await page.goto(app.baseUrl+'/?lang=zh-CN');
    await page.getByTestId('studio-start-input').fill(first);await page.getByTestId('studio-start-submit').click();
    await replies.first().waitFor();await idle();
    assert.match(await replies.first().innerText(),/发短信通知/);
    assert.equal(await input.inputValue(),first);assert.equal(await page.locator('iframe[data-kernel-frame]').count(),0);
    assert.equal(await page.locator('[data-conversation-notice=true]:visible').count(),0);
    assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('aisep.requirements.pending.'))),false);
    await page.reload();await replies.first().waitFor();await restored(input,first);
    assert.equal(calls.length,1);
    await input.fill(intro);await input.press('Enter');await panel.waitFor();await idle();
    assert.equal(await input.inputValue(),'');
    await panel.getByRole('radio').first().check();await submit.click();await replies.nth(1).waitFor();await idle();
    assert.equal(await panel.getByRole('radio').first().isChecked(),true);
    await page.reload();await replies.nth(1).waitFor();await panel.locator('input[type=radio]:checked').waitFor();
    await page.locator('#studio-language').selectOption('en');await page.locator('html[lang=en]').waitFor();
    assert.match(await replies.nth(1).innerText(),/Edit your answers/);assert.match(await replies.nth(1).innerText(),/发短信通知/);
    assert.equal(await panel.getByRole('radio').first().isChecked(),true);assert.equal(calls.length,3);
    await panel.getByRole('radio').nth(1).check();await submit.press('Enter');await editor.waitFor();
    assert.equal(await panel.count(),0);assert.equal(calls.length,6);assert.equal(calls[3].answer,local);
    await editor.fill('继续保留');await frame.locator('#save').click();await frame.getByText('继续保留').waitFor();
    await page.locator('#studio-language').selectOption('zh-CN');await page.locator('html[lang=zh-CN]').waitFor();
    await input.fill(changes);await input.press('Enter');await replies.nth(2).waitFor();await idle();
    assert.match(await replies.nth(2).innerText(),/V1/);assert.equal(await input.inputValue(),changes);
    const details=replies.nth(2).locator('details');await details.locator('summary').click();
    for(const line of changes.split('\n'))assert.ok((await details.innerText()).includes(line));
    assert.equal(await page.getByTestId('kernel-adopt').count(),0);
    await page.reload();await restored(input,changes);await frame.getByText('继续保留').waitFor();
    assert.equal(await page.locator('[data-kernel-current]').count(),1);
    assert.equal(calls.length,7);assert.equal(queue.length,0);assert.deepEqual(errors,[]);
  } catch(e) {t.diagnostic(JSON.stringify(errors));t.diagnostic((await page.locator('body').innerText()).slice(-650));throw e;}
});

for (const edit of ['before-retry','while-waiting','unchanged']) test(`${edit} composer only resends an unchanged request and never erases a newer draft`,async t=>{
  let chromium;
  try {({chromium}=createRequire(import.meta.url)('playwright'));} catch {return t.skip('Playwright not on NODE_PATH');}
  const original='帮我做一个轻量记录工具。', revised='改成只给我一个人看。';
  const received=[],entered=Promise.withResolvers(),finish=Promise.withResolvers();
  const app=createApp({dataRoot:dirname(tempFile(t)),newTrialBackend:'kernel',engine:'v2',loadEnv:false,modelClient:{async chat(turns){
    received.push(JSON.parse(turns[1].content).text);
    if(received.length===1 && edit!=='while-waiting')throw Object.assign(new Error('offline'),{code:'network'});
    entered.resolve();await finish.promise;
    return {content:JSON.stringify({decisions:[{text:'谁可以记录？',options:['只限我','所有人'],reason:'便于保护资料。'}]}),usage:{total_tokens:4}};
  }}});
  await app.listen();t.after(()=>{finish.resolve();return app.close();});
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(5000);
  const input=page.locator('#hci-conversation-form textarea[name=message]'),notice=page.locator('[data-conversation-notice]');
  const requests=[];
  page.on('request',r=>{if(r.method()==='POST' && r.url().endsWith('/conversation'))requests.push(r.postDataJSON());});
  try {
    await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(original);
    await page.getByTestId('studio-start-submit').click();
    if(edit==='while-waiting'){
      await page.locator('.studio-work-live').waitFor();await entered.promise;await input.fill(revised);
    } else {
      const retry=notice.getByRole('button',{name:'重试'});await retry.waitFor();
      if(edit==='before-retry')await input.fill(revised);
      await retry.click();
      if(edit==='before-retry'){
        await notice.filter({hasText:'草稿已修改'}).waitFor();
        assert.equal(received.length,1);assert.equal(requests.length,1);assert.equal(await input.inputValue(),revised);
        await input.press('Enter');
      }
    }
    finish.resolve();await page.getByTestId('studio-intake-card').waitFor();
    await page.locator('#hci-conversation-form button[type=submit]:enabled').waitFor();
    assert.deepEqual(received,edit==='while-waiting'?[original]:[original,edit==='unchanged'?original:revised]);
    if(requests.length===2)assert.equal(requests[0].requestId===requests[1].requestId,edit==='unchanged');
    const draft=edit==='while-waiting'?revised:'';
    assert.equal(await input.inputValue(),draft);await page.reload();await page.getByTestId('studio-intake-card').waitFor();await restored(input,draft);
  } finally {finish.resolve();}
});

test('an actual filtered read can be quoted by keyboard and pointer, without submitting the row action or leaking the filter',async t=>{
  let chromium;
  try {({chromium}=createRequire(import.meta.url)('playwright'));} catch {return t.skip('Playwright not on NODE_PATH');}
  const {openKernel}=await import('../runtime/runtime.mjs'),{startTrial}=await import('../gen/change.mjs');
  const {join}=await import('node:path'),{mkdirSync}=await import('node:fs');
  const calls=[];
  const app=createApp({dataRoot:dirname(tempFile(t)),newTrialBackend:'kernel',engine:'v2',loadEnv:false,modelClient:{async chat(turns){
    calls.push(JSON.parse(turns.at(-1).content));
    return {content:JSON.stringify({feedback:'answer',reply:'这是你选的那条记录。'}),usage:{total_tokens:3}};
  }}});
  await app.listen();t.after(()=>app.close());
  const {project}=await fetch(app.baseUrl+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:'筛选后选择'})}).then(r=>r.json());
  const dir=join(app.store.projectDir(project.id),'kernel');mkdirSync(dir,{recursive:true});
  const filename=join(dir,'working.sqlite');
  const contract=JSON.parse(readFileSync(new URL('fixtures/board/L0.json',import.meta.url)));
  contract.scenarios=[];
  const [q]=contract.queries;
  q.input=[{id:'n',type:'integer',required:true},{id:'category',type:'text',required:true}];
  q.where=['and',['gte',['row','_id'],['input','n']],['eq',['row','_createdBy'],['actor.id']]];
  {
    using db=openKernel(contract,{filename});
    for(const [role,body] of [[1,'首条'],[1,'同名记录'],[1,'同名记录'],[2,'另一人的结果']]){
      assert.equal(db.command('post',{id:`guest-${role}`,roles:['guest']},{body}).status,'ok');
    }
  }
  const html=sample.replace("query('feed')", "query('feed',new URLSearchParams([['n','2'],['category','saved private term']]))");
  startTrial(filename,{contract,html});
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(5200);
  const errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().endsWith('/kernel') && r.method()==='POST' && r.postDataJSON().method==='command')writes.push(r.postDataJSON().id);});
  const frame=page.frameLocator('iframe[data-kernel-frame]'),pick=page.getByTestId('kernel-select');
  const chip=page.locator('#studio-trial-reference'),actor=page.getByTestId('kernel-actor');
  const row=id=>frame.locator(`[data-aisep-id="${id}"] button`);
  try {
    await page.goto(`${app.baseUrl}/?project=${project.id}&lang=zh-CN`);
    await row(3).waitFor();assert.equal(await frame.locator('li').count(),2);
    await pick.click();await row(3).press('Enter');await chip.getByText(/3.*同名记录/).waitFor();
    assert.equal(calls.length,0);assert.deepEqual(writes,[]);
    await actor.selectOption('guest-2');await row(4).waitFor();assert.equal(await chip.innerText(),'');
    assert.equal(await frame.locator('li').count(),1);
    await pick.click();await row(4).click();await chip.getByText(/4.*另一人的结果/).waitFor();
    await page.reload();await row(4).waitFor();assert.equal(await chip.innerText(),'');
    await actor.selectOption('guest-1');await row(2).waitFor();await pick.click();await row(2).click();
    await chip.getByText(/2.*同名记录/).waitFor();
    const input=page.locator('#hci-conversation-form textarea[name=message]');await input.fill('这条记录可以做什么？');await input.press('Enter');
    await page.getByText('这是你选的那条记录。',{exact:true}).waitFor();
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.equal(calls.length,1);
    assert.deepEqual(calls[0].selection,{entity:'message',id:2});
    const transcript=await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`).then(r=>r.json());
    assert.doesNotMatch(JSON.stringify([transcript,calls[0]]),/saved private term/);
    assert.equal(transcript.turns.at(-1).reference.id,2);
  } catch(e){t.diagnostic(JSON.stringify(errors));t.diagnostic((await page.locator('body').innerText()).slice(-720));throw e;}
});


test('the language menu translates only missing kernel display terms and keeps the live form, actor and original project',async t=>{
  let chromium;
  try {({chromium}=createRequire(import.meta.url)('playwright'));} catch {return t.skip('Playwright not on NODE_PATH');}
  const {openKernel}=await import('../runtime/runtime.mjs'),{startTrial,version}=await import('../gen/change.mjs');
  const {join}=await import('node:path'),{mkdirSync}=await import('node:fs');
  const calls=[],messages=[];
  const app=createApp({dataRoot:dirname(tempFile(t)),newTrialBackend:'kernel',engine:'v2',loadEnv:false,modelClient:{async chat(turns){
    const terms=JSON.parse(turns.at(-1).content);messages.push(turns);calls.push(terms);
    const words={'Parcel dispatcher':'包裹调度员','Log sealed parcel':'登记密封包裹','Dispatch feed':'调度记录'};
    return {content:JSON.stringify({entries:terms.map(({id,text})=>({id,translation:words[text]}))}),usage:{total_tokens:13}};
  }}});
  await app.listen();t.after(()=>app.close());
  const {project}=await fetch(app.baseUrl+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:'Manual name'})}).then(r=>r.json());
  const dir=join(app.store.projectDir(project.id),'kernel');mkdirSync(dir,{recursive:true});
  const filename=join(dir,'working.sqlite');
  const contract=JSON.parse(readFileSync(new URL('fixtures/board/L0.json',import.meta.url)));
  contract.sources[0].text='Original business instructions';
  { using db=openKernel(contract,{filename});assert.equal(db.command('post',{id:'guest-2',roles:['guest']},{body:'Private row'}).id,1); }
  const labels={roles:{guest:'Parcel dispatcher'},commands:{post:'Log sealed parcel'},queries:{feed:'Dispatch feed'},
    fields:{'message.body':'备注'},entities:{message:'包裹记录'},inputs:{'post.body':'备注'}};
  startTrial(filename,{contract,html:sample,labels});
  const before=version(filename);
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(6000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const menu=page.locator('#studio-language'),actor=page.getByTestId('kernel-actor');
  const frame=page.frameLocator('iframe[data-kernel-frame]'),field=frame.locator('input[name=body]').first();
  const current=page.locator('[data-kernel-current]');
  await page.goto(`${app.baseUrl}/?project=${project.id}&lang=zh-CN`);
  await frame.getByText('Private row').waitFor();
  assert.match(await current.innerText(),/Log sealed parcel/);
  await actor.selectOption('guest-2');await frame.getByText('Private row').waitFor();
  await field.fill('Unsent draft');
  const untouched=await field.elementHandle();
  assert.equal(calls.length,0);
  assert.equal(await menu.locator('option[value=translate-zh]').evaluate(e=>e.hidden||e.disabled),false);
  assert.match(await menu.locator('option[value=translate-zh]').innerText(),/项目用语/);
  await menu.selectOption('translate-zh');
  await current.getByText('登记密封包裹',{exact:false}).first().waitFor();
  assert.match(await actor.locator('option:checked').innerText(),/包裹调度员乙/);
  assert.equal(await actor.inputValue(),'guest-2');
  assert.equal(await untouched.inputValue(),'Unsent draft');
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].map(x=>x.text).sort(),['Dispatch feed','Log sealed parcel','Parcel dispatcher']);
  assert.doesNotMatch(JSON.stringify(messages),/Private row|Original business instructions|Unsent draft|Manual name|guest-2/);
  await menu.selectOption('translate-zh');await page.locator('#studio-language:enabled').waitFor();
  assert.equal(calls.length,1);
  await page.reload();await frame.getByText('Private row').waitFor();await restored(field,'Unsent draft');
  assert.match(await current.innerText(),/登记密封包裹/);
  assert.equal(app.store.readProject(project.id).title,'Manual name');
  await menu.selectOption('en');await page.locator('html[lang=en]').waitFor();await restored(field,'Unsent draft');
  assert.doesNotMatch(await current.innerText(),/包裹调度员|登记密封包裹/);
  assert.match(await current.innerText(),/Log sealed parcel/);
  assert.equal(await actor.locator('option:checked').innerText(),'Parcel dispatcher 2');
  await menu.selectOption('zh-CN');await page.locator('html[lang=zh-CN]').waitFor();await restored(field,'Unsent draft');
  assert.match(await current.innerText(),/包裹调度员/);
  assert.deepEqual(version(filename),before);assert.equal(calls.length,1);assert.deepEqual(errors,[]);
  const ledger=readdirSync(dir,{recursive:true}).filter(f=>f.endsWith('usage.jsonl')).flatMap(f=>
    readFileSync(join(dir,f),'utf8').trim().split('\n').map(JSON.parse));
  assert.deepEqual(ledger.map(({stage,mode,tokens,retry})=>({stage,mode,tokens,retry})),
    [{stage:'translation',mode:'simulated',tokens:13,retry:0}]);
});
