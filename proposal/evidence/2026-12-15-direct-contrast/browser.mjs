// Replay an unmodified single-file response against the pre-existing desktop checks.
// No API calls. Only the fixture and the local navigation target can be loaded.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=n=>path.join(import.meta.dirname,n), read=n=>JSON.parse(fs.readFileSync(f(n),'utf8').replace(/^\uFEFF/,''));
const sha=b=>createHash('sha256').update(b).digest('hex');
const home='http://127.0.0.1:49091/', target=home+'bookmark-sample';
const keys=process.argv[2]||'BDQM';assert.match(keys,/^[BDQM]+$/);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try {for(const key of keys) {
 const model=read('ext-'+key+'.json'),html=fs.readFileSync(f('ext-'+key+'.html.txt'));
 assert.ok(model.complete && model.contentHash===sha(html));
 const viewport='BD'.includes(key)?{width:1280,height:800}:{width:1440,height:900};
 const label='direct-'+key;
 assert.ok(!fs.existsSync(f(label+'.json')),'Use a fresh copy of the archive to replay');
 const context=await browser.newContext({timezoneId:'Asia/Shanghai',serviceWorkers:'block',acceptDownloads:true,viewport});
 const report={key,contentHash:sha(html),checks:read('extended.json').plan.checks,started:new Date().toISOString(),browser:browser.version(),viewport,requests:[],blocked:[],errors:[],dialogs:[],steps:[],images:{}};
 await context.route('**/*',r=>{
   const u=r.request().url();
   if(r.request().method()==='GET' && [home,target].includes(u)){
    report.requests.push(u);
    return r.fulfill(u===home?{contentType:'text/html;charset=utf-8',body:html}:{contentType:'text/plain',body:'AISEP local sample'});
   }
   report.blocked.push(new URL(u).origin);return r.abort();
 });
 const page=await context.newPage();page.setDefaultTimeout(4500);
 page.on('pageerror',e=>report.errors.push(e.message));
 page.on('dialog',async d=>{report.dialogs.push([d.type(),d.message()]);await d.accept()});
 const loc=sel=>page.locator(sel), click=sel=>loc(sel).click(), fill=(sel,value)=>loc(sel).fill(value);
 const note=async(name,fields={},image=false)=>{
   await page.waitForTimeout(250);
   const record={name,text:await loc('body').innerText(),...fields};report.steps.push(record);
   if(image){const name=label+'-'+record.name+'.png';report.images[name]=sha(await page.screenshot({path:f(name),fullPage:true}));}
 };
 try {
   if(key==='D')await page.clock.setFixedTime(new Date('2026-12-14T12:00:00+08:00'));
   await page.goto(home);await note('initial');
   if(key==='B') {
     await click('#addBtn');await fill('#fTitle','本机样例站');await fill('#fUrl',target);await click('#form [type=submit]');
     await note('save');await page.reload();const title=page.getByText('本机样例站',{exact:true});
     await note('reload',{url:await loc('a.card-main').filter({has:title}).getAttribute('href')},true);
     const result=context.waitForEvent('page',{timeout:2500}).catch(()=>null);
     await title.click(); const opened=await result, dest=opened||page;await dest.waitForLoadState();
     await note('click',{newTab:!!opened,url:dest.url(),destination:await dest.locator('body').innerText()});
   }else if(key==='D') {
     const record=async(name)=>note(name,{current:await loc('#bigVal').innerText(),days:await loc('#list .row').allInnerTexts(),mean:await loc('#sAvg').innerText(),count:await loc('#sCount').innerText()},name==='reload');
     const measure=async(v)=>{await fill('#tempInput',v);await click('#saveBtn');await record('saved'+v)};
     await measure('21');await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+08:00'));await page.reload();await record('next-day');
     await measure('20');await measure('22');await page.reload();await record('reload');
   }else {
     const {run}=await import(`./${key}-steps.mjs`);
     await run({page,report,loc,click,fill,note,sha,f});
   }
   report.completed=true;
 }catch(e){report.harnessError=e.message;await note('interrupted',{},true).catch(()=>{});process.exitCode=1;}
 finally {
  report.finished=new Date().toISOString();await context.close();
  const name=label+(report.completed?'':'-interrupted-'+Date.now())+'.json';
  fs.writeFileSync(f(name),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(name,report.steps.map(s=>s.name),report.steps.at(-1),report.errors,report.harnessError||'');
 }
}} finally{await browser.close()}
