// No network model. Replay each archived answer through the current home form,
// routing, validation, installation and native trial projection in a new store.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright'),f=n=>path.join(import.meta.dirname,n);
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-activity-replay-'));
const app=await startServer(readStudioConfig({overrides:{port:0,dataDir}}).options);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const report={type:'archived structured responses',outboundCalls:0,cases:[]};
try{
 for(const run of ['first','extended','retry'])for(const [key,{input,answer}] of Object.entries(JSON.parse(fs.readFileSync(f(run+'.json'),'utf8')).cases)){
  const item={run,key,archiveReads:0,errors:[]};report.cases.push(item);
  app.modelClient.chat=async messages=>{assert.equal(messages[1]?.content,input);assert.equal(++item.archiveReads,1);return {content:JSON.stringify(answer)}};
  const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(9000);page.on('pageerror',e=>item.errors.push(e.message));
  await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(input);
  const turn=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'));
  await page.getByTestId('studio-start-submit').click();const result=await turn;
  const body=await result.json(),id=result.url().split('/projects/')[1].split('/')[0];item.status=body.turn?.status;item.prompt=body.turn?.result?.meta?.promptVersion;
  assert.equal(item.status,'prototype');assert.equal(item.prompt,'activity/2');
  const el=k=>page.getByTestId('activity-'+k);await el('app').waitFor();item.title=await el('app').locator('h2').innerText();
  if(key==='F'||key==='C')assert.equal(app.store.readProject(id).title,'每日饮水提醒与记录小工具');
  if(answer.measure){await el('quick').click();await el('feedback').filter({hasText:'已记录'}).waitFor();assert.equal(await el('total').innerText(),String(answer.measure.quick));}
  else{await el('start').click();await el('stop').waitFor();assert.equal(await el('total').count(),0);}
  item.active=true;assert.equal(item.archiveReads,1);assert.deepEqual(item.errors,[]);assert.equal(app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length,0);
  console.log(run,key,item.title);await page.close();
 }
 report.passed=true;
}finally{await browser.close();await app.close();console.log(JSON.stringify(report));}
