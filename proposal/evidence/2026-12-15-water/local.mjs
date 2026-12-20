// Exercise the local Studio trial with browser requests confined to the actual Studio origin.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright'),f=n=>path.join(import.meta.dirname,n);
const original=JSON.parse(fs.readFileSync(f('browser.json'),'utf8')),id=original.id;
const {options}=readStudioConfig({overrides:{port:0,dataDir:'data/studio-water-review'}});
const copy=path.join(options.dataRoot,'projects',id),source=path.resolve(import.meta.dirname,'../../../code/data/studio-water-test/projects',id);
assert.ok(!fs.existsSync(options.dataRoot),'Only create a fresh review copy');fs.cpSync(source,copy,{recursive:true,errorOnExist:true,force:false});
const report={id,started:new Date().toISOString(),mode:'Browser allows only the local Studio origin, server model transport disabled for this trial. Not an OS-wide disconnect.',modelAttempts:0,externalRequests:0,errors:[],posts:[]};
const app=await startServer(options);let browser;
try {
 app.modelClient.chat=async()=>{report.modelAttempts++;throw Error('No model requests expected')};
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const context=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
 const project=app.baseUrl+'/?lang=zh-CN&project='+id;const trials='/api/projects/'+id+'/requirement-space/trials';
 await context.route('**/*',route=>{const r=route.request(),url=new URL(r.url());
  if(url.origin!==app.baseUrl){report.externalRequests++;return route.abort()}
  if(r.method()!=='GET'&&r.method()!=='HEAD'){
   if(url.pathname!==trials){report.errors.push('Other write '+url.pathname);return route.abort()}
   const {kind,actionId,queryId}=r.postDataJSON();report.posts.push([kind,actionId??queryId]);
  }return route.continue();});
 const page=await context.newPage();page.setDefaultTimeout(7500);page.on('pageerror',e=>report.errors.push(e.message));
 const nav=page.locator('.studio-bp-business-nav');await page.goto(project);await nav.waitFor();
 const get=async()=>(await(await fetch(app.baseUrl+trials)).json());assert.ok((await get()).history.every(i=>i.kind==='query'));
 for(const {entryDay,amountMl} of original.today){
  await nav.locator('[data-op-id="action.water-intake.record"]').click();await page.locator('.studio-bp input[name$=".entryDay"]').fill(entryDay);await page.locator('.studio-bp input[name$=".amountMl"]').fill(String(amountMl));
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(trials)&&r.request().postDataJSON().kind==='command');
  await page.locator('.studio-bp form [type=submit]').click();const result=await (await response).json();assert.equal(result.last.status,'allowed');await page.waitForTimeout(200);
 }
 await page.reload();await nav.waitFor();await page.locator('.studio-bp table').getByText('300',{exact:true}).waitFor();const t=await get();
 assert.equal(t.working.hash,original.initial.working.hash);assert.deepEqual(t.last.rows,original.today);report.rows=t.last.rows;report.working=t.working;
 await page.screenshot({path:f('review.png')});
 assert.deepEqual(report.errors,[]);assert.equal(report.modelAttempts,0);report.engineeringRuns=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;assert.equal(report.engineeringRuns,0);
 report.completed=true;
} finally {await browser?.close();await app.close();report.finished=new Date().toISOString();console.log(report);fs.writeFileSync(f('local.json'),JSON.stringify(report,null,2)+'\n');}
