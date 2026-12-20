import {launch,archive,file,save,startServer,client} from './fixtures.mjs';
import {resolve} from 'node:path';import assert from 'node:assert/strict';
const report={source:'Previously generated live Studio projects, read-only navigation. No test replaces a user decision.',projects:[],errors:[],requests:[],builds:0};
const browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(14000);
page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))report.builds++});
const get=k=>page.getByTestId(k),shot=name=>page.screenshot({path:file('guide-'+name+'.png')}),idle=()=>page.locator('.studio-bp[aria-busy=false]').waitFor();
let app;
try{
 for(const [folder,keys] of [['studio-task-1216',['talk-scope','talk-retest','dispatch-first','reserve-first']],['studio-task-1216-retest',['blind-retest-personal','blind-retest-numeric','blind-retest-shared']],['studio-task-1216-targeted',['targeted-events']]]){
  app=await startServer({port:0,dataRoot:resolve('code/data/'+folder),env:{},unifiedIntake:true,loadEnv:false,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},modelClient:{async chat(){report.requests.push('unexpected');throw Error('No calls during navigation')}}});const send=client(app);
  for(const [i,key] of keys.entries()){
   const id=archive(key).project,url=app.baseUrl+'/?lang=zh-CN&project='+id,read=()=>send(`/api/projects/${id}/requirement-space/trials`);
   await page.setViewportSize(i%2?{width:1280,height:800}:{width:1440,height:900});await page.goto(url);await idle();const trial=await read();const p={key,id,before:trial.worldHash,revision:trial.working};report.projects.push(p);
   await page.locator('[data-tab=understanding]').click();await get('doc-trial-steps').waitFor();p.steps=await get('doc-trial-steps').innerText();p.rules=await get('doc-trial-rules').innerText();p.understanding=await page.locator('#studio-understanding').innerText();await shot(key);
   assert.doesNotMatch(p.understanding,/尚未定义业务规则/);
   p.fields=await get('doc-trial-inputs').innerText();for(const f of trial.surface.plan.fields)assert.ok(p.fields.includes(f.label));
   if(key==='targeted-events'){assert.match(p.fields,/建堆日期/);assert.match(p.rules,/堆肥管理员调整状态/);await get('doc-trial-inputs').scrollIntoViewIfNeeded();await shot('fields');}
   if(key==='talk-scope'){
    for(const s of trial.surface.plan.pending)assert.ok((await get('doc-pending').innerText()).includes(s));assert.match(await get('doc-excluded').innerText(),/商户支付/);
    await get('studio-review-open').click();await get('studio-review-close').waitFor();await get('studio-release').waitFor();await page.waitForFunction(()=>document.querySelector('#studio-release-host')?.innerText.length>28);p.review=await page.locator('#studio-release-panel').innerText();assert.match(p.review,/本期不做/);for(const label of trial.surface.plan.pending)assert.ok(p.review.includes(label));await shot('review');console.log('review',p.review.slice(0,300));
    await get('studio-review-close').click();
   }
   if(key==='reserve-first')for(const label of trial.surface.plan.uniqueOn)assert.ok(p.rules.includes(label));
   if(key==='blind-retest-numeric')assert.match(p.rules,/×/);
   await page.locator('[data-tab=prototype]').click();await idle();const current=await read();p.after=current.worldHash;assert.equal(p.before,p.after);assert.deepEqual(trial.working,current.working);console.log(key,'OK');
  }
  await app.close();app=null;
 }
 assert.equal(report.builds,0);assert.deepEqual(report.requests,[]);assert.deepEqual(report.errors,[]);save('guide-browser',report);
}catch(e){console.log(report.errors);await shot('debug');throw e}finally{await browser.close();await app?.close()}

