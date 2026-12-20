// One real Studio conversation from a blank home page. Only input.txt is submitted.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {canStartCollection} from '../../../code/agent-v1/server/core/collection-intake.mjs';
import {canStartProcess} from '../../../code/agent-v1/server/core/process-intake.mjs';
import {StageBudget} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
import {createBudgetedModelClient} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/model.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=n=>path.join(import.meta.dirname,n),sha=x=>createHash('sha256').update(x).digest('hex');
const input=fs.readFileSync(f('input.txt'),'utf8');
assert.equal(sha(input),'9b83125ce9066af9b83431348b44e210f19405d7417fb96353b12fa9b366778d');
assert.equal(sha(fs.readFileSync(f('checks.md'))),'5d81c2d912724085db554672ae403d6d8b283766c1db085caef46ba5481bc6d9');
const {options,summary}=readStudioConfig({overrides:{port:0,dataDir:'data/studio-water-test'}});
const label='first';
const report={input,sha:sha(input),checksSha:sha(fs.readFileSync(f('checks.md'))),workflow:summary.workflow,gate:summary.narrativeGate,posts:[],errors:[],started:new Date().toISOString()};
if(!process.argv.includes('--live')||fs.existsSync(f(label+'.json'))||fs.existsSync(f('usage.jsonl'))||fs.existsSync(options.dataRoot))throw Error('Requires --live, fresh output and project directory');
const store=()=>fs.writeFileSync(f(label+'.json'),JSON.stringify(report,null,2)+'\n');
const events={record(type,{call,provider,model,reasoningEffort,elapsedMs,code,reason,usage:u,messagesHash,estimateTokens}={}){
 if(!['model_call_start','model_call_end','model_call_error','budget_cutoff'].includes(type))return;
 const event={at:new Date().toISOString(),type,call,provider,model,reasoningEffort,elapsedMs,code,reason,messagesHash,estimateTokens,input:u?.prompt_tokens,output:u?.completion_tokens,total:u?.total_tokens,cached:u?.prompt_cache_hit_tokens};
 fs.appendFileSync(f('usage.jsonl'),JSON.stringify(event)+'\n'); console.log(event.at,type,call,event.total??'',code??reason??'');
}};
const limits={maxCalls:40,maxTokens:430000,wallMs:600000};
const app=await startServer(options);let browser,page;
const budget=new StageBudget({stage:label,events,...limits});
try{
 const real=app.modelClient;
 assert.ok(real.configured); assert.equal(real.defaultSelection.model,'deepseek-flash');assert.equal(real.defaultSelection.reasoningEffort,'high');
 const client=createBudgetedModelClient({router:{model:real.model,defaultSelection:real.defaultSelection,chat:real.chat.bind(real)},budgetFor:()=>budget,events,requireEffort:null});
 real.chat=client.chat.bind(client);
 report.selection=real.defaultSelection;report.limits=limits;
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(15000);
 page.on('pageerror',e=>report.errors.push(e.message));
 page.on('request',req=>{if(req.method()==='POST')report.posts.push(new URL(req.url()).pathname)});
 await page.goto(app.baseUrl+'/?lang=zh-CN');
 const start=page.getByTestId('studio-start-input');await start.fill(input);assert.equal(await start.inputValue(),input);
 await page.screenshot({path:f('home.png')});assert.equal(budget.calls,0);
 await page.route('**/requirement-space/conversation',async route=>{
  const r=route.request();if(r.method()!=='POST')return route.continue();
  const b=r.postDataJSON();
  if(report.id||b.text!==input||b.materials?.length||b.images?.length||!b.quickPrototype||b.intent!=='requirements')return route.abort();
  report.id=r.url().split('/projects/')[1].split('/')[0];report.request={text:b.text,intent:b.intent,quickPrototype:b.quickPrototype,materials:b.materials?.length,images:b.images?.length,collection:canStartCollection(b),process:canStartProcess(b)};store();console.log(report.id,report.request);
  return route.continue();
 });
 const turnResponse=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:limits.wallMs+90000});
 const t0=Date.now();await page.getByTestId('studio-start-submit').click();
 const progress=setInterval(()=>{page.screenshot({path:f('progress.png')}).catch(()=>{});},15000);progress.unref();
 const response=await turnResponse;clearInterval(progress);await response.finished();report.responseMs=Date.now()-t0;
 const result=await response.json(),turn=result.turn;
 Object.assign(report,{http:response.status(),status:turn?.status,error:result.error??turn?.result?.code,promptVersion:turn?.result?.meta?.promptVersion});
 store(); console.log(report.http,report.status,report.error);
 await page.waitForFunction(()=>!document.querySelector('#studio-preparing:not([hidden])')?.getClientRects().length,null,{timeout:12000}).catch(()=>{});
 await page.waitForTimeout(1000);
 const root=app.baseUrl+'/api/projects/'+report.id+'/requirement-space/';
 const test=await fetch(root+'trials');report.trialHttp=test.status;const trial=await test.json();
 report.trial={error:trial.error,roles:trial.roles?.map(r=>r.name),commands:trial.commands?.map(c=>c.name),queries:trial.queries?.map(c=>c.name),revision:trial.revision,history:trial.history?.length};
 report.engineeringRuns=app.store.listRuns(report.id).filter(r=>r.scope!=='requirements_candidate_only').length;
 await page.screenshot({path:f('first.png')});
 report.screen=await page.locator('body').innerText();console.log(report.screen.slice(0,2500));
} catch(e) {report.errors.push(e.message.slice(0,350)); console.log(e.name,report.errors);await page?.screenshot({path:f('failure.png')}).catch(()=>{});process.exitCode=1;}
finally{await browser?.close();await app.close();Object.assign(report,{calls:budget.calls,accountedTokens:budget.settledTokens,cut:budget.cut?.reason,finished:new Date().toISOString()});store();console.log({id:report.id,calls:report.calls,tokens:report.accountedTokens,elapsedMs:report.responseMs,trial:report.trial,cut:report.cut});}
