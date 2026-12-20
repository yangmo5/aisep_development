import {launch,archive,client,file,save,startServer} from './fixtures.mjs';
import {verify} from './lock.mjs';
import assert from 'node:assert/strict';import {resolve} from 'node:path';
const report={source:'Pre-registered third batch in the same archived runtime. Real desktop browser with previously generated model answers.',lock:verify('fresh-lock'),results:{},errors:[],requests:[]};
const app=await startServer({port:0,dataRoot:resolve('code/data/studio-task-1216-fresh'),env:{},unifiedIntake:true,loadEnv:false,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},modelClient:{async chat(){report.requests.push('Unexpected');throw Error('No new model calls')}}});
const browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(6000);page.on('pageerror',e=>report.errors.push(e.message));
const host=page.locator('#studio-prototype'),idle=()=>page.locator('.studio-bp[aria-busy=false]').waitFor(),shot=name=>page.screenshot({path:file('first-fresh-'+name+'.png')}),send=client(app);
const after=async click=>{const r=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await click();await r;await idle()};
const open=async(key,run)=>{
 const base=archive('blind-fresh-'+key),id=base.project,answer=key==='volume'?archive('blind-fresh-volume-answers'):null;
 const r=report.results[key]={id,firstMessage:base.text,calls:base.requests.length+(answer?.requests.length??0),tokens:base.knownTokens+(answer?.knownTokens??0),ms:[base.serverRoundTripMs,...(answer?[answer.serverRoundTripMs]:[])],checks:[]};
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();const read=()=>send(`/api/projects/${id}/requirement-space/trials`);
  await run(r,read);r.visible=await host.innerText();await shot(key);console.log(key,r.checks,r.core,r.gaps);
 }catch(e){r.failure=e.message.substring(0,300);console.log(key,r.failure,(await host.innerText()).slice(-420));await shot(key+'-debug');process.exitCode=1;}
};
try{
 await open('catalog',async(r,read)=>{
  const entries=host.locator('.cp-rows .cp-row'),controls=host.locator('.cp-form :is(input,textarea)');assert.equal(await controls.count(),4);
  for(const row of [['P-1','20×30 cm','N1','1.5'],['P-2','10×20 cm','N2','2']].slice(await entries.count())){
   for(const [i,value] of row.entries())await controls.nth(i).fill(value);
   await after(()=>host.getByRole('button',{name:'添加纸样',exact:true}).click());
  }
  await page.reload();await idle();await entries.nth(1).waitFor();r.checks.push('Two rows with all four values saved and reopened.');
  const child=host.locator('iframe');r.frames=await child.count();if(r.frames){
   const f=child.first().contentFrame();await f.getByText('P-1',{exact:false}).first().waitFor();r.initialView=await f.locator('body').innerText();
   const choices=f.locator('button,[role=button],label').filter({hasText:'1.5'});await choices.first().click();r.filtered=await f.locator('body').innerText();await shot('filter');
   assert.match(r.filtered,/P-1/);assert.doesNotMatch(r.filtered,/P-2/);await f.getByText('清除筛选',{exact:true}).first().click();await f.getByText('P-2',{exact:false}).first().waitFor();assert.match(await f.locator('body').innerText(),/P-2/);r.core=true;r.checks.push('Custom view filters by thickness and clears.');
  }else r.core=false;
  r.gaps='Thickness required, missing-value path unavailable. Check repeated full list outside interactive view.';
 });
 await open('events',async(r,read)=>{
  const start=host.locator('[data-op-id="action.work.add0"]'),child=host.locator('[data-op-id="action.work.add1"]'),field=host.locator('.lr-form input').first();
  const add=async(button,value)=>{await button.first().click();await field.fill(value);await after(()=>field.press('Enter'))};
  const back=async()=>{const b=host.getByRole('button',{name:/返回列表/});if(await b.count())await b.first().click()};await back();const records=host.locator('.lr-app [data-row-key]');for(const value of ['P1','P2'].slice(await records.count()))await add(start,value);
  await records.filter({hasText:'P1'}).first().click();await child.waitFor();const people=host.locator('.lr-child');
  for(const who of ['甲','乙'].slice(await people.count()))await add(child,who);
  await page.reload();await idle();await back();await records.filter({hasText:'P1'}).first().click();await child.waitFor();r.first=await host.innerText();await shot('two-events');assert.match(r.first,/翻堆人 · 甲/);assert.match(r.first,/翻堆人 · 乙/);await back();
  await records.filter({hasText:'P2'}).first().click();await child.waitFor();r.second=await host.innerText();assert.doesNotMatch(r.second,/翻堆人 · 甲/);assert.doesNotMatch(r.second,/翻堆人 · 乙/);
  const mark=host.getByRole('button',{name:'标记腐熟',exact:true});if(await mark.count()){await mark.click();await after(()=>mark.last().click());}await back();r.after=await host.innerText();
  r.checks.push('Two batches created and distinct, parent selection and child addition attempted.');r.inputs=(await read()).commands.map(c=>[c.name,c.inputs.map(i=>i.name)]);r.core=false;r.gaps='Names entered manually. No date field or same-role operator switch. No same-day duplicate protection.';
 });
 await open('volume',async(r,read)=>{
  const fields=host.locator('input:visible');r.fields=await fields.evaluateAll(nodes=>nodes.map(n=>[n.name,n.type,n.parentElement.innerText,n.value]));console.log(r.fields);
  if(await fields.count()!==6)throw Error('Inspect form');
  for(const [i,value] of ['A','2026-12-10','40','25','3','6'].entries())await fields.nth(i).fill(value);
  r.a=await host.innerText();assert.match(r.a,/3\.00/);assert.match(r.a,/未满7天/);await shot('volume-a');await fields.nth(2).fill('80');await fields.nth(5).fill('7');r.b=await host.innerText();await shot('volume-b');
  await fields.nth(1).fill('2026-12-16');r.today=await host.innerText();assert.match(r.today,/6\.00/);assert.match(r.today,/该换/);r.core=false;r.gaps='The user must enter elapsed days manually alongside a date. The date alone does not control the prompt.';
  r.checks.push('Switched dimensions and manual day count, then independently changed the previous event date.');
 });
 assert.deepEqual(report.requests,[]);assert.deepEqual(report.errors,[]);report.lockAfter=verify('fresh-lock');save('fresh-observations',report);
}finally{await browser.close();await app.close()}


