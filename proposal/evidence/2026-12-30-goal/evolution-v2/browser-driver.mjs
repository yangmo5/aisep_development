// Interactive Playwright driver for the isolated synthetic Studio only.
// It does not read configuration, other projects or network credentials.
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {createRequire} from 'node:module';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
const origin='http://127.0.0.1:4784', project='p_20261229_77bed7';
const require=createRequire(`${root}/snapshot-browser/code/package.json`);
const {chromium}=require('playwright');
const record=entry=>fs.appendFile(`${evidence}/browser-events.jsonl`,JSON.stringify({at:new Date().toISOString(),...entry})+'\n');
const context=await chromium.launchPersistentContext(`${root}/browser-profile`,{
  executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
  viewport:{width:1440,height:900},deviceScaleFactor:1,
  env:{...process.env,TMP:`${root}/browser-tmp`,TEMP:`${root}/browser-tmp`},
  args:['--disable-extensions','--disable-crash-reporter','--no-first-run',`--disk-cache-dir=${root}/browser-cache`],
});
const page=context.pages()[0]??await context.newPage();
page.on('request',request=>{
  try {
    const url=new URL(request.url());
    if(url.origin===origin && url.pathname.startsWith(`/api/projects/${project}/`) && request.method()!=='GET')
      void record({type:'request',method:request.method(),path:url.pathname,body:request.postData()});
  } catch { /* detached request */ }
});
page.on('response',response=>{
  const url=new URL(response.url());
  if(url.origin===origin && url.pathname.startsWith(`/api/projects/${project}/`) && response.request().method()!=='GET')
    void record({type:'response',method:response.request().method(),path:url.pathname,status:response.status()});
});
page.on('pageerror',error=>void record({type:'pageerror',message:String(error.message).slice(0,500)}));
async function capture(label,details={}) {
  if(!/^[a-z0-9-]+$/.test(label)) throw Error('Invalid label');
  await page.screenshot({path:`${evidence}/${label}.png`,fullPage:false});
  const frames=[];
  for(const frame of page.frames()) {
    try {
      const url=new URL(frame.url());
      if(![origin,'null'].includes(url.origin)) continue;
      frames.push({path:url.pathname,text:(await frame.locator('body').innerText()).slice(0,50000)});
    } catch { /* detached frame */ }
  }
  await fs.writeFile(`${evidence}/${label}.json`,JSON.stringify({label,...details,frames},null,2)+'\n');
  await record({type:'capture',label,...details});
  return frames;
}
await page.goto(`${origin}/?project=${project}`,{waitUntil:'domcontentloaded'});
await record({type:'browser-start',browser:'installed Chrome via Playwright',viewport:'1440x900',mode:'headless',project});
process.stdout.write(JSON.stringify({ready:true})+'\n');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})) {
  try {
    const req=JSON.parse(line);
    const result=await new AsyncFunction('page','context','capture','record',req.code)(page,context,capture,record);
    process.stdout.write(JSON.stringify({id:req.id,result:result??null})+'\n');
  } catch(error) { process.stdout.write(JSON.stringify({error:String(error.message).slice(0,800)})+'\n'); }
}
await context.close();
