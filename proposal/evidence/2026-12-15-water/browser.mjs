// Operate a fresh copy of the real result in Chrome. No model responses are substituted.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright'),f=n=>path.join(import.meta.dirname,n);
const {id}=JSON.parse(fs.readFileSync(f('first.json'),'utf8'));
const code=path.resolve(import.meta.dirname,'../../../code'),source=path.join(code,'data/studio-water-test/projects',id);
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-water-'));
fs.cpSync(source,path.join(dataDir,'projects',id),{recursive:true});
const report={id,env:'Chrome desktop, Asia/Shanghai, original Studio project copied without modifying specification',started:new Date().toISOString(),errors:[],dialogs:[],posts:[],modelAttempts:0};
const save=()=>fs.writeFileSync(f('browser.json'),JSON.stringify(report,null,2)+'\n');
let app,browser,page,url,trialUrl;
async function open(width,height){
 const {options}=readStudioConfig({overrides:{port:0,dataDir}});app=await startServer(options);
 app.modelClient.chat=async()=>{report.modelAttempts++;throw Error('No model calls during trial')};
 url=app.baseUrl+'/?lang=zh-CN&project='+id;trialUrl=app.baseUrl+'/api/projects/'+id+'/requirement-space/trials';
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 page=await browser.newPage({viewport:{width,height},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(7500);
 page.on('dialog',async d=>{report.dialogs.push({at:Date.now(),text:d.message()});await d.dismiss()});page.on('pageerror',e=>report.errors.push(e.message));
 page.on('request',r=>{if(r.method()==='POST'){const b=r.postDataJSON();report.posts.push({at:Date.now(),path:new URL(r.url()).pathname,kind:b.kind,op:b.actionId??b.queryId})}});
 const t=Date.now();await page.goto(url);await page.locator('.studio-bp-business-nav').waitFor();await idle();return Date.now()-t;
}
async function close(){await browser?.close();await app?.close();browser=app=null;}
const idle=async()=>{await page.waitForTimeout(160);await page.locator('.studio-bp[aria-busy=true]').waitFor({state:'hidden'});};
const state=async()=>{const r=await fetch(trialUrl);assert.equal(r.status,200);return r.json()};
const shot=async n=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:f(n+'.png')})};
const screen=()=>page.locator('.studio-bp').first().innerText();
const choose=async id=>page.locator(`.studio-bp-business-nav [data-op-id="action.${id}"]`).click();
const field=key=>page.locator(`.studio-bp [name$=".${key}"]`);
const submit=async()=>{
 const waiter=page.waitForResponse(r=>r.url()===trialUrl&&r.request().method()==='POST'&&r.request().postDataJSON().kind==='command');
 await page.locator('.studio-bp form button[type=submit]').click();const res=await waiter;const result=await res.json();await idle();
 const {status,operationId,before,after,reasonCodes}=result.last??{};return {http:res.status(),status,operationId,changed:before!==after,reasonCodes};
};
async function query(index){
 await page.locator('nav.studio-bp-business-nav .studio-bp-business-navgroup').first().locator('button').nth(index).click();await idle();
 const t=await state();if(t.last.operationId!==t.queries[index].id){await page.locator('.studio-bp').getByRole('button',{name:'刷新',exact:true}).click();await idle();}
 const u=await state();assert.equal(u.last.operationId,u.queries[index].id);return u.last.rows;
}
const record=async(day,amount)=>{await choose('water-intake.record');await field('entryDay').fill(day);await field('amountMl').fill(String(amount));return submit()};
const plan=async(time,active)=>{await choose('reminder.schedule');await field('reminderTime').fill(time);await field('active').selectOption(String(active));return submit()};
const deliver=async time=>{await choose('reminder.deliver');await field('reminderTime').fill(time);return submit()};
const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
try{
 report.loadedMs=await open(1440,900);const initial=await state();
 const {working,roleId,roles,commands,queries}=initial;report.initial={working,roleId,roles,commands,queries,screen:await screen()};await shot('opened');
 const optional=page.locator('summary').filter({hasText:'可选补充'}).first();if(await optional.count()){
  await optional.click();report.optional=await optional.locator('..').innerText();await shot('questions');await optional.click();
 }
 await choose('water-intake.record');report.defaults=await page.locator('.studio-bp form input').evaluateAll(els=>els.map(e=>({name:e.name,type:e.type,value:e.value,required:e.required})));
 await shot('record');await field('entryDay').click();await page.keyboard.type(day);await page.keyboard.press('Tab');await page.keyboard.type('250');
 report.cup1=await submit();report.afterCup1=await screen();report.firstRows=await query(0);report.cup2=await record(day,300);report.afterCup2=await screen();report.today=await query(0);report.homeAfter=await screen();await shot('two-cups');
 assert.deepEqual(report.today.map(r=>r.amountMl),[250,300]);assert.ok(report.today.every(r=>r.entryDay===day));
 const due=Math.ceil((Date.now()+24000)/60000)*60000;const hhmm=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'}).format(due);
 const timer=report.timer={due,hhmm,clock:'Real local wall clock, no time travel'};
 timer.plan=await plan(hhmm,true);timer.saved=await query(1);await shot('schedule');timer.before=await query(2);
 const pre=await state();timer.waitStart=Date.now();timer.startHash=pre.worldHash;timer.textBefore=await screen();const pos=report.posts.length;
 assert.ok(timer.waitStart<due);assert.ok(timer.saved.some(r=>r.active===true&&r.reminderTime===hhmm));
 console.log('Waiting with the delivered reminders screen open',new Date(timer.waitStart).toISOString(),hhmm,report.today,timer.saved);save();
 await page.waitForTimeout(due-Date.now()+8500);
 timer.waitEnd=Date.now();timer.unattendedPosts=report.posts.slice(pos);timer.textAfter=await screen();timer.endHash=(await state()).worldHash;await shot('due');
 await page.locator('.studio-bp').getByRole('button',{name:'刷新',exact:true}).click();await idle();timer.after=(await state()).last.rows;
 timer.manualCommand=await deliver(hhmm);timer.afterManual=await query(2);await shot('manual');console.log(timer);save();
 await page.reload();await page.locator('.studio-bp-business-nav').waitFor();await idle();report.afterReload=await query(0);
 await close();report.restartedMs=await open(1280,800);report.afterRestart=await query(0);report.scheduleAfterRestart=await query(1);report.deliveriesAfterRestart=await query(2);
 assert.deepEqual(report.afterRestart,report.today);assert.deepEqual(report.afterReload,report.today);await query(0);await shot('restart');
 for(const daysBack of [1,6,7]){
  const date=new Date(day+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-daysBack);await record(date.toISOString().slice(0,10),daysBack*100);
 }
 report.dates=await query(0);report.datesScreen=await screen();await shot('dates');
 report.negative=await record(day,-50);report.badDate=await record('yesterday?',100);report.invalidRows=await query(0);await shot('invalid');
 timer.repeat=await deliver(hhmm);timer.earlyTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'}).format(due+3600000);
 timer.futurePlan=await plan(timer.earlyTime,true);timer.sentEarly=await deliver(timer.earlyTime);timer.earlyAt=Date.now();
 timer.disable=await plan(timer.earlyTime,false);timer.planRows=await query(1);timer.sentAfterDisable=await deliver(timer.earlyTime);timer.manualRows=await query(2);
 report.engineeringRuns=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;
 report.sameWorking=(await state()).working.hash===working.hash;
 assert.ok(report.sameWorking);assert.equal(report.modelAttempts,0);assert.equal(report.engineeringRuns,0);assert.deepEqual(report.errors,[]);
 console.log('Observations',report.dates,report.negative,report.badDate,timer.planRows,timer.manualRows);report.completed=true;
}catch(e){report.harnessError=String(e.stack).slice(0,700);console.log(report.harnessError);if(page&&!page.isClosed()){await shot('browser-error');console.log((await page.locator('body').innerText()).slice(-1300))}process.exitCode=1;}
finally{await close();report.finished=new Date().toISOString();save();}
