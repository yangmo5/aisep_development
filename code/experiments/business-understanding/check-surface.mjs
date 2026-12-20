// Desktop interaction and visual regression. Replays a single known reply in
// each disposable project. All edits after the reply run in Studio itself.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out,...cases]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const base=path.resolve(import.meta.dirname,'../../../proposal/evidence');
const src=key=>{
 if(key==='board')return {input:'我想做一个轻量的留言板软件。',answer:fs.readFileSync(path.join(base,'2026-12-18-business-bridge/live/answer.json'),'utf8')};
 const o=JSON.parse(fs.readFileSync(path.join(base,'2026-12-19-loop/baseline',key+'.json'),'utf8'));
 return {input:o.input,answer:o.calls[0].answer};
};
const root=createTempDir('studio-surface-');const result={mode:'archived',externalCalls:0,tests:[]};let app,browser,trial,source;
const modelClient={defaultSelection:{},async chat(messages){assert.equal(messages.at(-1).content,source.input);assert.equal(++trial.replays,1);return {content:source.answer};}};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(result,null,2));
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,
   unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});result.browser=browser.version();
 for(const width of [1440,1280])for(const key of cases.length?cases:['events','board','course','round']){
  source=src(key);const w=JSON.parse(source.answer).workspace,action=w.records[0].add.label;
  trial={key,width,replays:0,writes:0,errors:[],observations:[]};result.tests.push(trial);
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(7000);
  page.on('pageerror',e=>trial.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/trials')&&r.postDataJSON()?.kind==='command')trial.writes++;});
  const proto=page.getByTestId('studio-prototype'),surface=proto.getByTestId('linked-records'),rows=surface.locator('.lr-row'),form=surface.locator('form.lr-form');
  const inputs=form.locator('input:not([type=hidden]),textarea');
  const button=name=>surface.getByRole('button',{name,exact:true});
  const photo=async step=>{
    await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:path.join(out,`${width}-${key}-${step}.png`)});
    const info=await surface.evaluate(n=>({kind:n.dataset.surface,width:n.clientWidth,overflow:Math.max(0,n.scrollWidth-n.clientWidth,document.documentElement.scrollWidth-innerWidth),
      clipped:[...n.querySelectorAll('button:not([hidden]), input,textarea')].filter(el=>el.offsetWidth&&el.getBoundingClientRect().right>n.getBoundingClientRect().right+1).length}));
    trial.observations.push({step,...info});assert.equal(info.clipped,0);assert.ok(info.overflow<=1);
  };
  try{
   await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(source.input);await start.press('Control+Enter');
   await surface.waitFor();await button(action).waitFor();await photo('01-empty');assert.equal(await surface.locator('input[type=search]:visible').count(),0);
   assert.equal(await rows.count(),0);
   await proto.locator('.studio-bp-select-element:visible').click();await button(action).click();
   const remove=page.getByRole('button',{name:'移除引用'});await remove.waitFor();assert.equal(await form.count(),0);assert.equal(trial.writes,0);await remove.click();
   await button('用示例试填').press('Enter');await form.waitFor();await photo('02-draft');
   assert.equal(trial.writes,0);assert.ok(await inputs.first().inputValue());assert.equal(await inputs.first().evaluate(n=>document.activeElement===n),true);
   // Untouched example fields cannot be mistaken for prior user input.
   await button('取消').click();await button(action).click();
   assert.deepEqual(await inputs.evaluateAll(nodes=>nodes.map(n=>n.value)),Array(await inputs.count()).fill(''));
   await button('取消').click();await button('用示例试填').click();
   const custom={board:'周五的读书会，大家想读哪本书？',events:'沿河城市漫步',course:'现代诗选读',round:'最受欢迎的志愿者'}[key];
   await inputs.first().fill(custom);await button('取消').click();await form.waitFor({state:'detached'});
   await button(action).press('Enter');assert.equal(await inputs.first().inputValue(),custom);assert.equal(trial.writes,0);
   const remaining=await inputs.evaluateAll(nodes=>nodes.slice(1).map(n=>n.value));
   assert.deepEqual(remaining,remaining.map(()=>''));
   if(remaining.length){
     await button('取消').click();await button('用示例试填').click();assert.equal(await inputs.first().inputValue(),custom);
     assert.ok(await inputs.nth(1).inputValue());
   }
   await form.locator('[type=submit]').press('Enter');await rows.first().waitFor();assert.equal(trial.writes,1);await photo('03-list');
   if(key==='events')assert.equal(await rows.first().locator('.lr-date').isVisible(),true);
   if(key==='board')assert.equal(await rows.first().locator('.lr-by .lr-count').count(),1);
   assert.equal(await rows.first().locator('.lr-forward').isVisible(),true);
   const search=surface.locator('input[type=search]');assert.equal(await search.isVisible(),false);
   await button('搜索').click();assert.equal(await search.evaluate(n=>document.activeElement===n),true);await search.fill('不会命中的搜索');await button('清除搜索').waitFor();assert.equal(await rows.count(),0);
   await button('清除搜索').click();
   if(['events','round','board'].includes(key)){
     const quick=surface.locator('.lr-shortcut').first();await quick.waitFor();
     await proto.locator('.studio-bp-select-element:visible').click();await quick.click();await remove.waitFor();
     assert.equal(await form.count(),0);assert.equal(trial.writes,1);
     await page.getByRole('button',{name:'定位引用对象'}).click();
     assert.equal(await surface.locator('.lr-shortcut[data-feedback-located=true]').count(),1,'locate the shortcut, not another action');
     await remove.click();
     await quick.press('Enter');await form.waitFor();assert.equal(trial.writes,1);assert.ok((await surface.innerText()).includes(custom));
     if(key==='board'){
       assert.equal(await surface.locator('article.lr-detail').count(),1);await inputs.first().fill('暂存草稿');
       await page.reload();await form.waitFor();assert.equal(await inputs.first().inputValue(),'暂存草稿');
       assert.equal(await surface.locator('article.lr-detail').count(),1);await inputs.first().fill('');
     }
     await button('取消').click();await rows.first().waitFor();
   }else assert.equal(await surface.locator('.lr-shortcut').count(),0);
   await rows.first().press('Enter');await surface.locator('.lr-sub').first().waitFor();await photo('04-detail');
   if(key==='events')assert.equal(await surface.locator('.lr-date').isVisible(),true);
   assert.ok((await surface.innerText()).includes(custom));
   if(key==='board'){
     const thread=surface.locator('article.lr-detail').first(),answer='我想读《城南旧事》。';
     await button('回复').press('Enter');await form.waitFor();await photo('05-respond');
     assert.equal(await thread.isVisible(),true,'The post should stay in view when writing a reply');
     assert.ok((await thread.innerText()).includes(custom));assert.equal(await inputs.first().evaluate(n=>document.activeElement===n),true);
     await inputs.first().fill(answer);await button('取消').click();assert.equal(trial.writes,1);
     await surface.locator('.lr-sub').first().waitFor();await button('回复').click();assert.equal(await inputs.first().inputValue(),answer);
     await form.locator('[type=submit]').click();await surface.getByText(answer,{exact:true}).waitFor();
     assert.equal(trial.writes,2);await photo('06-thread');
     await button('回复').click();await form.waitFor();assert.equal(await inputs.first().inputValue(),'');
     assert.equal(await surface.getByText(answer,{exact:true}).isVisible(),true);await photo('07-followup');await button('取消').click();
   }
   await surface.getByRole('button',{name:/返回列表/}).press('Enter');await rows.first().waitFor();
   await page.reload();await rows.first().waitFor();assert.equal(await rows.count(),1);assert.equal(trial.replays,1);assert.equal(trial.writes,key==='board'?2:1);
   if(key==='board'){
     for(const [index,value] of [custom,'周三读诗','周四运动','周六逛公园'].entries()){
       await button(action).click();await inputs.first().fill(value);await form.locator('button[type=submit]').click();await rows.nth(index+1).waitFor();
       assert.equal(await search.isVisible(),index>=2);
       if(index===1){
         const twins=surface.locator('.lr-object').filter({hasText:custom});assert.equal(await twins.count(),2);
         const target=twins.filter({hasText:'回复 · 0'});assert.equal(await target.count(),1);
         const caption=await target.locator('.lr-headline strong').innerText();
         assert.equal(caption,custom,'automatically assigned keys are not business titles');
         const labels=await twins.locator('.lr-same').allInnerTexts();assert.deepEqual(labels,['同名记录 1 / 2','同名记录 2 / 2']);
         const match=await target.locator('.lr-same').innerText();await target.locator('.lr-shortcut').click();
         assert.equal(await surface.locator('article.lr-detail .lr-same').first().innerText(),match);
         assert.equal(await surface.locator('article.lr-detail .lr-title').first().innerText(),caption);await inputs.first().fill('只回复第二条');
         await form.locator('[type=submit]').click();await surface.getByText('只回复第二条',{exact:true}).waitFor();
         assert.equal(await surface.getByText('我想读《城南旧事》。',{exact:true}).count(),0);
         await surface.getByRole('button',{name:/返回列表/}).click();await rows.nth(2).waitFor();await photo('08-three');
       }
     }
     await photo('09-five');assert.equal(await surface.locator('.lr-shortcut').count(),0);await search.fill('周三');assert.equal(await rows.count(),1);
     await rows.first().click();await surface.locator('.lr-sub').first().waitFor();await surface.getByRole('button',{name:/返回列表/}).click();
     await page.reload();await rows.first().waitFor();assert.equal(await search.inputValue(),'周三');assert.equal(await rows.count(),1);assert.equal(trial.writes,7);
   }
   assert.equal(trial.replays,1);assert.deepEqual(trial.errors,[]);
  }catch(error){trial.errors.push(error.message.slice(0,340));process.exitCode=1;await page.screenshot({path:path.join(out,`${width}-${key}-failure.png`)});}
  finally{console.log(width,key,trial.errors,trial.writes);save();await page.close();}
 }
}finally{await browser?.close();await app?.close();removeTempDir(root);}

