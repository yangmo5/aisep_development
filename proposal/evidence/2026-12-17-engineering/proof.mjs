import {verify} from './application.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';const {chromium}=createRequire(import.meta.url)('playwright');
const [suffix,tag,mode='first',port,number='p_20261216_7ac2c1']=process.argv.slice(2),id=number;assert.match(tag,/^[a-z0-9-]+$/);
const base='http://127.0.0.1:'+port,trial=base+'/api/projects/'+id+'/requirement-space/trials';
const asTrial=!!port;
async function check({login,world,shot,step,out,refresh}){
 const roles=new Map();let p;
 const proof=k=>p.getByTestId('proof-'+k),field=k=>proof('view').locator('[name="'+k+'"]');
 const value=async()=>{if(asTrial)return (await (await fetch(trial)).json()).surface;const w=world();return Object.fromEntries(Object.entries(w).map(([k,v])=>[k.split('.').at(-1),v]))};
 const select=async key=>{await proof('record-'+key).click();await proof('current').getByRole('heading',{name:new RegExp(key)}).waitFor()};
 const actor=async (who='editor')=>{
  const role=who==='editor'?'role.owner':'role.reviewer';
  if(asTrial){
   p=await login();const choice=p.getByRole('combobox',{name:'试用身份'}),pattern=who==='editor'?/编辑.*甲$/:/校对.*甲$/;await choice.waitFor();const label=(await choice.locator('option').allTextContents()).find(x=>pattern.test(x));assert.ok(label);
   if((await choice.locator('option:checked').innerText())!==label){await choice.selectOption({label});await choice.locator('option:checked').filter({hasText:label}).waitFor({state:'attached'});await p.waitForLoadState('networkidle');}
  }else if(!roles.has(role)){p=await login(role);roles.set(role,p)}else{p=roles.get(role);await refresh(p)}
  await proof('view').waitFor();await p.locator('[data-testid="proof-view"]:not([inert])').waitFor();
 };
 const go=async(k,title,expect='ok')=>{
   const before=await value();const trigger=proof(k);await trigger.waitFor();
   if(expect==='reject'){await trigger.click();await proof('notice').waitFor();assert.deepEqual(await value(),before);await shot(p,'blocked');step(title);return;}
   const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&(asTrial?r.url().includes('/trials'):/\/api\/commands\//.test(r.url()))),trigger.click()]);
   assert.ok(r.ok(),k+' '+r.status());await p.locator('[data-testid="proof-view"]:not([inert])').waitFor();await proof('notice').waitFor();
   const data=await value();assert.notDeepEqual(data.events,before.events,k);step(title,{rows:data.rows.map(({id,status})=>[id,status]),count:data.versions.length});
 };
 const record=(d,key)=>d.rows.find(r=>r.id===key),status=async key=>record(await value(),key).status;
 const body='同一题目，不同内容。';
 await actor();await shot(p,'start');
 if(mode==='first'||mode==='empty-v2'){
   if(mode==='empty-v2')assert.deepEqual((await value()).rows,[]);
   for(const key of ['E1','E2']){
    if(key==='E2')await proof('new').click();await field('reference').fill(key);await field('v1').fill('校园一角');await field('v2').fill(body+key);await go('register','送交同题稿 '+key);assert.equal(await status(key),'pending');
   }
   await select('E1');assert.equal(await proof('approve').count(),0);step('编辑不能通过自己的稿件');await shot(p,'two');
   await actor('reviewer');await select('E1');await field('reason').fill('  ');await go('return','空白理由不能退回，无写入','reject');
   await field('reason').fill('请核对第二段日期');await go('return','只退回 E1');await select('E2');await go('approve','E2 通过可以排版');
   await actor();await select('E1');await proof('note').waitFor();assert.match(await proof('note').innerText(),/第二段日期/);await shot(p,'returned');
   await field('v2').fill('日期已修订。');await go('save','保存修订稿');await go('submit','重送修改后的 E1');await actor('reviewer');await select('E1');await go('approve','E1 校对通过');
 }
 if(mode==='second'||mode==='empty-v2'){
   if(mode==='empty-v2')await actor();
   await select('E1');assert.equal(await status('E1'),'approved');await go('revise','原样保存仍可排版');assert.equal(await status('E1'),'approved');
   await field('v1').fill('校园一角 · 修订');await go('revise','只改题目仍可排版');assert.equal(await status('E1'),'approved');
   await field('v2').fill('正文变更，重新核对。');await go('revise','改变正文后退出可排版');assert.equal(await status('E1'),'editing');assert.equal(await status('E2'),'approved');await shot(p,'reopened');
   await actor('reviewer');await select('E1');assert.equal(await proof('approve').count(),0);await actor();await select('E1');await go('submit','E1 再次送审');await actor('reviewer');await select('E1');await go('approve','重新通过 E1');
 }
 await p.reload();await select('E1');await proof('history').locator('summary').click();const past=await proof('history').innerText();assert.match(past,/请核对第二段日期/);await shot(p,'history');const d=await value();
 assert.equal(d.events.filter(e=>e.reason).length,1);assert.equal(d.rows.length,2);assert.ok(d.rows.every(r=>r.status==='approved'));assert.equal(record(d,'E2').v2,body+'E2');
 assert.equal(d.versions.filter(v=>v.record==='E1').length,['second','read','empty-v2','read-v2'].includes(mode)?3:2);step('刷新后两稿可排版，每版和退回意见都在',{past});
}
if(!asTrial)await verify({id,suffix,tag,empty:mode==='first',width:1440,check});else{
 const dir=path.join(import.meta.dirname,tag);fs.mkdirSync(dir);const out={id,tag,simulated:true,humanApproval:false,started:new Date().toISOString(),errors:[],posts:[],steps:[]};const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(out,null,2));
 const browser=await chromium.launch({channel:'chrome',headless:true});const p=await browser.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(14500);p.on('pageerror',e=>out.errors.push(e.message.slice(0,168)));p.on('request',r=>{if(r.method()==='POST')out.posts.push(new URL(r.url()).pathname.split('/').at(-1))});const shot=(p,k)=>p.screenshot({path:path.join(dir,k+'.png')});const step=(title,o)=>{console.log(title);out.steps.push({title,...o});save()};
 try{await p.goto(base+'/?lang=zh-CN&project='+id);await p.waitForLoadState('networkidle');await check({login:async()=>p,shot,step,out});assert.deepEqual(out.errors,[]);out.ok=true;}
 catch(e){out.error=e.message.slice(0,420);out.trace=e.stack.split('\n').filter(l=>l.includes('file:///')).slice(0,3);out.visible=(await p.locator('body').innerText()).slice(-770);console.log(out.error,out.trace);await shot(p,'error');process.exitCode=1;}
 finally{out.end=new Date().toISOString();save();await browser.close();}
}
