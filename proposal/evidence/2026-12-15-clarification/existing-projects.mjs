import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const directory=import.meta.dirname;
const rows=JSON.parse(fs.readFileSync(path.resolve(directory,'../2026-12-15-activities/showcase.json'),'utf8'));
const report=[];
try{
 for(const row of rows){
  const page=await browser.newPage({viewport:{width:1440,height:900}});const errors=[],posts=[];
  await page.route('**/api/**',route=>{const req=route.request();if(req.method()==='GET')return route.continue();posts.push(new URL(req.url()).pathname);return route.abort()});
  page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
  await page.goto('http://127.0.0.1:4339/?lang=zh-CN&project='+row.id);
  await page.getByTestId('activity-app').waitFor();await page.getByTestId('studio-review-open').waitFor();
  for(const width of [1440,1280]){
   await page.setViewportSize({width,height:width===1440?900:800});await page.evaluate(()=>document.fonts.ready);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const metrics=await page.evaluate(()=>{
    const el=s=>document.querySelector(s), text=s=>el(s)?.innerText;
    const clips=[...document.querySelectorAll('.act-app button,.studio-canvas-head button,.studio-chat button')].filter(b=>b.getClientRects().length && b.scrollWidth>b.clientWidth+2).map(b=>b.dataset.testid||b.id);
    return {title:text('.act-app h2'),chatWidth:el('#studio-conversation-pane').clientWidth,prototypeWidth:el('#studio-canvas').clientWidth,
      clips,overflow:el('.act-app').scrollWidth-el('.act-app').clientWidth,chatControls:el('#hci-conversation-log').querySelectorAll('button,form,details').length};
   });
   report.push({id:row.id,width,...metrics,errors,posts});if(row.id==='p_20261215_90fa70')await page.screenshot({path:path.join(directory,`studio-${width}.png`)});
  }
  if(row.id==='p_20261215_90fa70'){
    await page.goto(row.url.replace(':4338/',':4339/')+'&mode=project&review=scope');await page.getByTestId('activity-basis').waitFor();
    assert.ok(await page.locator('#studio-canvas #studio-release-panel').isVisible());await page.getByTestId('studio-review-close').click();await page.getByTestId('activity-app').waitFor();
  }
  await page.close();
 }
}finally{await browser.close();fs.writeFileSync(path.join(directory,'existing-projects.json'),JSON.stringify(report,null,2)+'\n');}
for(const item of report){assert.deepEqual(item.clips,[],item.id);assert.ok(item.chatWidth>300&&item.prototypeWidth>item.chatWidth);assert.ok(item.overflow<=1);assert.equal(item.chatControls,0);assert.deepEqual(item.posts,[]);assert.deepEqual(item.errors,[])}
assert.equal(report.length,16);
for(const {id} of rows) {
 const [wide,narrow]=report.filter(row=>row.id===id);
 assert.ok(wide.chatWidth>narrow.chatWidth && wide.prototypeWidth>narrow.prototypeWidth,id+' columns adapted after resize');
}
console.log('Live Studio GET-only check',report.length);
