import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const output=process.argv[2]||'after';
const directory=import.meta.dirname;
const url='http://127.0.0.1:4339/?lang=zh-CN';
const checks=[];
const ids={trial:'p_20261215_90fa70',review:'p_20261215_90fa70&mode=project&review=scope',board:'p_20261214_f808b6',list:'p_20261214_ca4373&mode=edit',intro:''};
try {
 for(const [task,project] of Object.entries(ids)) {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const posts=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()!=='GET')posts.push(new URL(r.url()).pathname)});
  await page.goto(url+(project?'&project='+project:''));
  const target={trial:'[data-testid=activity-app]',review:'[data-testid=prototype-flow]',board:'[data-testid=record-board]',list:'[data-testid=collection]',intro:'[data-testid=studio-start-submit]'}[task];
  await page.locator(target).first().waitFor({timeout:9000});
  assert.equal(await page.locator('#studio-status[data-tone=error]').count(),0);
  await page.evaluate(()=>document.fonts.ready);
  if(project)await page.locator('#hci-conversation-log .requirement-message').first().waitFor();
  await page.waitForTimeout(300);
  for(const width of [1440,1280]){
   await page.setViewportSize({width,height:width===1440?900:800});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const state=await page.evaluate(()=>{
    const el=s=>document.querySelector(s), visible=s=>Boolean(el(s)?.getClientRects().length);
    const rect=s=>Math.round(el(s)?.getBoundingClientRect().width||0);
    return {projectList:visible('#studio-project-sidebar'),chat:rect('#studio-conversation-pane'),canvas:rect('#studio-canvas'),
     tabs:Array.from(document.querySelectorAll('[role=tablist].studio-canvas-tabs [role=tab]')).filter(e=>e.getClientRects().length).map(e=>e.dataset.tab),
     chatActions:Array.from(document.querySelectorAll('#hci-conversation-log :is(button,details,form,select)')).filter(e=>e.getClientRects().length).map(e=>e.tagName),
     reviewOnRight:visible('#studio-canvas #studio-release-panel'),
     reviewControls:Array.from(document.querySelectorAll('button')).filter(e=>e.getClientRects().length && e.textContent.trim()==='核对业务流程').length,
     overflow:Math.max(document.body.scrollWidth,document.documentElement.scrollWidth)-innerWidth,
     chatOverflow:el('#hci-conversation-log').scrollWidth-el('#hci-conversation-log').clientWidth,
     canvasOverflow:el('#studio-canvas-content').scrollWidth-el('#studio-canvas-content').clientWidth};
   });
   checks.push({task,width,...state,errors,posts});
   if(width===1440||task==='board'||task==='trial')await page.screenshot({path:path.join(directory,`${output}-${task}-${width}.png`)});
  }
  await page.close();
 }
}finally{await browser.close();fs.writeFileSync(path.join(directory,`${output}.json`),JSON.stringify(checks,null,2)+'\n');}
for(const c of checks){
 const key=`${c.task} at ${c.width}`;
 assert.deepEqual(c.errors,[],key);assert.deepEqual(c.posts,[],key);
 assert.ok(c.projectList&&c.overflow<=1,key);
 if(c.task==='intro')continue;
 assert.ok(c.chat>=300 && c.canvas>c.chat,key+' needs a visible conversation and wider prototype');
 assert.deepEqual(c.tabs,['prototype','understanding'],key+' primary tabs');
 assert.deepEqual(c.chatActions,[],key+' conversation must contain only messages');
 assert.equal(c.reviewOnRight,c.task==='review',key+' restore review in the canvas');
 assert.equal(c.reviewControls,c.task==='review'?0:1,key+' one review entry');
 assert.ok(c.chatOverflow<=1 && c.canvasOverflow<=1,key+' content fits');
}
console.log('Verified',checks.length,'desktop views');
