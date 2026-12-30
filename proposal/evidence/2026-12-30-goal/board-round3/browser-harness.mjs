// Installed Chrome, separate profile and same-origin local Studio. Actions are simulated.
import fs from 'node:fs/promises';
import process from 'node:process';
import {createRequire} from 'node:module';
const root='E:/AISEP_New/tmp/goal-20261230/board-round3';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/board-round3';
const port=process.env.BOARD_PORT || '4770';
const origin=`http://127.0.0.1:${port}`;
const require=createRequire(`${root}/snapshot-01/code/package.json`);
const {chromium}=require('playwright');
const log=event=>fs.appendFile(`${evidence}/events.jsonl`,JSON.stringify({at:new Date().toISOString(),port,...event})+'\n');
export async function start() {
  const context=await chromium.launchPersistentContext(`${root}/chrome-${port}`,{
    executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
    viewport:{width:1440,height:900},deviceScaleFactor:1,
    env:{...process.env,TMP:`${root}/tmp`,TEMP:`${root}/tmp`},
    args:['--disable-extensions','--disable-crash-reporter',`--disk-cache-dir=${root}/browser-cache-${port}`],
  });
  const page=context.pages()[0] || await context.newPage();
  page.on('response',response=>{
    const url=new URL(response.url());
    if(url.origin!==origin || !url.pathname.startsWith('/api/')) return;
    if(response.request().method()==='GET' && url.pathname.endsWith('/conversation')) return;
    void log({type:'response',method:response.request().method(),path:url.pathname,status:response.status()});
  });
  page.on('pageerror',error=>void log({type:'pageerror',message:String(error.message).slice(0,500)}));
  await page.goto(`${origin}/`,{waitUntil:'domcontentloaded'});
  await log({type:'start',actor:'simulated',browser:'installed Chrome via Playwright, headless',viewport:'1440x900'});
  return {context,page};
}
export async function capture(page,label,details={}) {
  if(!/^[a-z0-9-]+$/u.test(label)) throw Error('Invalid capture label');
  await page.screenshot({path:`${evidence}/${label}.png`,fullPage:false});
  const frames=[];
  for(const frame of page.frames()) {
    try {
      if(frame!==page.mainFrame() && !await (await frame.frameElement()).isVisible()) continue;
      const url=new URL(frame.url());
      if(![origin,'null'].includes(url.origin)) continue;
      frames.push({path:url.pathname,text:(await frame.locator('body').innerText()).slice(0,50000)});
    } catch { /* detached */ }
  }
  await fs.writeFile(`${evidence}/${label}.json`,JSON.stringify({label,at:new Date().toISOString(),...details,frames},null,2)+'\n');
  await log({type:'capture',label,...details});
  return frames;
}
export async function note(label,details={}) {await log({type:'observation',label,...details});}
