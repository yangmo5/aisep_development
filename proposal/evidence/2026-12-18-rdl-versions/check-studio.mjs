// No pre-existing project, live provider or persistent Studio instance is used.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {Store} from '../../../code/agent-v1/server/store.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
import {createPractice} from '../../../code/experiments/record-workflow/fixture.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const dataRoot=createTempDir('business-summary-');
const observations=[],writes=[],errors=[];
let app,browser;
try{
 const store=new Store({dataRoot});
 const project=createPractice(store);
 app=await startServer({loadEnv:false,env:{DEEPSEEK_API_KEY:'',AISEP_GENERATION_EXECUTOR:'internal'},dataRoot,port:0,host:'127.0.0.1',engine:'v2'});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
 for(const viewport of [{width:1440,height:900},{width:1280,height:800}]){
   const page=await browser.newPage({viewport});page.setDefaultTimeout(9000);
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>{
     const req=route.request(),url=new URL(req.url());
     if(url.origin!==app.baseUrl)return route.abort();
     if(!['GET','HEAD'].includes(req.method())){writes.push([req.method(),url.pathname]);return route.abort();}
     return route.continue();
   });
   const panel=page.getByTestId('project-understanding');
   const record=async(lang,step)=>{
     await panel.locator('strong').filter({hasText:lang==='en'?'Project understanding':'项目理解'}).first().waitFor();
     assert.equal(await panel.count(),1);
     const rows=await panel.locator(':scope > dl > div').count();assert.ok(rows>0);
     const text=await panel.textContent();assert.doesNotMatch(text,/技术建议|技术选型|Suggested stack|Technology|Node\.js|SQLite/iu);
     assert.equal(await panel.locator('.summary-stack').count(),0);
     const overflow=await panel.evaluate(n=>n.scrollWidth>n.clientWidth+1);assert.equal(overflow,false);
     observations.push({viewport,lang,step,rows,technicalRow:false,overflow});
   };
   await page.goto(`${app.baseUrl}/?lang=zh-CN&project=${project}`);
   await record('zh-CN','load');
   const more=panel.locator('header button');await more.click();assert.equal(await more.getAttribute('aria-expanded'),'true');await record('zh-CN','expand');
   await more.press('Enter');assert.equal(await more.getAttribute('aria-expanded'),'false');
   await page.locator('#studio-language').selectOption('en');await record('en','switch');
   await page.reload();await record('en','refresh');
   await page.locator('#studio-language').selectOption('zh-CN');await record('zh-CN','return');
   await page.close();
 }
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({scope:'temporary Studio, warehouse transfer fixture, read-only browser',browser:browser.version(),writes,errors,observations},null,2));
}finally{
 await browser?.close();await app?.close();removeTempDir(dataRoot);
}
