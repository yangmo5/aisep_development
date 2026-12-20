import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const f=name=>path.join(import.meta.dirname,name),read=name=>JSON.parse(fs.readFileSync(f(name),'utf8'));
const showcase=read('showcase.json'),report={views:[],errors:[],posts:[]};
try{
 for(const row of showcase.filter(r=>!r.key.startsWith('activity-'))){
  for(const [width,height,locale] of [[1440,900,'zh-CN'],[1280,800,'zh-CN'],[1280,800,'en'],[1440,900,'en']]){
   const page=await browser.newPage({viewport:{width,height}});page.setDefaultTimeout(6000);
   await page.route('**/api/**',route=>{const req=route.request();if(req.method()==='GET')return route.continue();report.posts.push(new URL(req.url()).pathname);return route.abort()});
   page.on('pageerror',e=>report.errors.push(e.message));
   const by=name=>page.getByTestId(name),chat=page.locator('#hci-conversation-log'),card=chat.locator('.studio-clarification'),current=card.locator('fieldset:visible');
   await page.goto(row.url.replace('lang=zh-CN','lang='+locale));const feedback=row.key==='feedback',questions=[];
   const check=async()=>{
    const fits=await page.evaluate(()=>{
      const w=document.querySelector('#hci-conversation-form').getBoundingClientRect();
      return {composerVisible:w.top>=0 && w.bottom<=innerHeight+1,clipped:[...document.querySelectorAll('.studio-clarification button,.studio-question-card,.studio-clarification,.studio-choice-preview,.studio-boundary-grid')].filter(el=>el.getClientRects().length&&el.scrollWidth>el.clientWidth+2).map(el=>el.className)};
    });assert.ok(fits.composerVisible);assert.deepEqual(fits.clipped,[]);
   };
   try{
    if(row.key==='water'){await by('activity-app').waitFor();assert.equal(await card.count(),0);assert.equal(await chat.locator('button,input').count(),0);await check();}
    else{
     await card.waitFor();if(feedback)await by('record-board').waitFor();if(row.key==='boundary')await by('approval-gap').waitFor();
     assert.equal(await card.count(),1);assert.equal(await page.locator('#studio-canvas [data-option-id]').count(),0);
     const n=row.key==='boundary'?1:2;assert.equal(await card.locator('fieldset').count(),n);
     for(let i=0;i<n;i++){
      assert.equal(await current.count(),1);assert.equal(await current.locator('input:checked').count(),0);assert.equal(await current.locator('[data-option-id=__ai__]').count(),0);
      const title=await current.locator('legend').innerText();questions.push(title);assert.equal(/[\u4e00-\u9fff]/.test(title),locale==='zh-CN');
      const radio=current.locator('input[type=radio]:enabled').first();await radio.waitFor();await radio.focus();await page.keyboard.press('Space');await page.keyboard.press('ArrowDown');assert.equal(await current.locator('input:checked').count(),1);
      if(n===2){await by('choice-preview').waitFor();assert.equal(await by('studio-tab-prototype').getAttribute('aria-selected'),'true');}
      await check();if(i===0)await page.screenshot({path:f(`view-${row.key}-${width}-${locale}.png`)});
      if(i<n-1)await card.getByRole('button',{name:locale==='zh-CN'?'下一题':'Next',exact:true}).click();
     }
     const submit=by(feedback?'studio-feedback-submit':'studio-intake-submit');await submit.focus();await page.keyboard.press('Tab');assert.ok(!await card.evaluate(c=>c.contains(document.activeElement)));
    }
    report.views.push({key:row.key,width,height,locale,questions});
   }catch(e){await page.screenshot({path:f('view-failure.png')});throw e;}
   finally{await page.close();}
  }
 }
 assert.deepEqual(report.posts,[]);assert.deepEqual(report.errors,[]);assert.equal(report.views.length,16);report.ok=true;console.log('Passed',report.views.length,'desktop views.');
}finally{fs.writeFileSync(f('views.json'),JSON.stringify(report,null,2)+'\n');await browser.close();}
