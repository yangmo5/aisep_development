// Independent browser harness. Copy the actual generated projects. Never use production calculations as the oracle.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
export const f=n=>path.join(import.meta.dirname,n);
export async function session(label,src='first'){
 const input=JSON.parse(fs.readFileSync(f(src+'.json'),'utf8'));
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-activity-'));
 fs.cpSync(f('../../../code/'+input.dataDir),dataDir,{recursive:true});
 const output=f(label+'.json');assert.ok(!fs.existsSync(output),'Use a new label to retain past results');
 const report={source:src,started:new Date().toISOString(),label,observations:[],modelAttempts:0,errors:[],posts:[]};
 const save=()=>fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
 let app,browser,page,id,api,url;
 async function start(){
  app=await startServer(readStudioConfig({overrides:{port:0,dataDir}}).options);
  app.modelClient.chat=async()=>{report.modelAttempts++;throw Error('Unexpected model use')};
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 }
 async function close(){await browser?.close();await app?.close();page=browser=app=null;}
 const el=k=>page.getByTestId('activity-'+k);
 const ready=async()=>{await el('app').waitFor();await page.locator('.studio-bp[aria-busy=false]').first().waitFor();};
 const read=async()=>{const r=await fetch(api);assert.equal(r.status,200);return r.json()};
 const shot=async key=>{await page.screenshot({path:f(label+'-'+key+'.png')})};
 const check=async(name,details={})=>{report.observations.push({name,at:Date.now(),id,...details});save();console.log(name,details);};
 async function open(k,width=1440,options={}){
  await page?.close();id=input.cases[k].id;
  api=app.baseUrl+'/api/projects/'+id+'/requirement-space/trials';url=app.baseUrl+'/?lang=zh-CN&project='+id;
  page=await browser.newPage({viewport:{width,height:width===1440?900:800},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(6500);
  page.on('pageerror',e=>report.errors.push(e.message));page.on('dialog',d=>d.accept());
  page.on('request',r=>{if(r.method()==='POST'){const b=r.postDataJSON();report.posts.push({at:Date.now(),path:new URL(r.url()).pathname,kind:b.kind,op:b.actionId??b.queryId})}});
  await options.before?.(page);await page.goto(url);await ready();return page;
 }
 async function command(action){
  const wait=page.waitForResponse(r=>r.url()===api&&r.request().method()==='POST');
  if(typeof action==='string')await el(action).click();else await action();
  const response=await wait;const data=await response.json();assert.equal(response.status(),200);await ready();return data;
 }
 const reset=()=>command(()=>page.getByRole('button',{name:'重置',exact:true}).click());
 async function run(fn){try{await start();await fn();
  report.engineeringRuns=Object.values(input.cases).reduce((n,o)=>n+app.store.listRuns(o.id).filter(r=>r.scope!=='requirements_candidate_only').length,0);
  assert.equal(report.modelAttempts,0);assert.equal(report.engineeringRuns,0);assert.deepEqual(report.errors,[]);report.passed=true;
 }catch(e){report.errors.push(e.stack?.slice(0,1300));console.error(e);await shot('failure').catch(()=>{});process.exitCode=1;}
 finally{await close();report.finished=new Date().toISOString();save();}}
 return {el,ready,read,shot,check,open,command,reset,run,report,restart:async()=>{await close();await start()}};
}
