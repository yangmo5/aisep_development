// Isolated, explicitly enabled model trials. Capture only synthetic task outputs and usage.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {canStartActivity} from '../../../code/agent-v1/server/core/activity-intake.mjs';
import {StageBudget} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
import {createBudgetedModelClient} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/model.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=n=>path.join(import.meta.dirname,n),sha=x=>createHash('sha256').update(x).digest('hex');
const checks=fs.readFileSync(f('checks.md'),'utf8')+'\n'+fs.readFileSync(f('extra.md'),'utf8');
const cases=Object.fromEntries([...checks.matchAll(/^\| ([A-I]) \| (.*?) \|/gm)].map(([,id,s])=>[id,s]));
cases.F=fs.readFileSync(f('full.txt'),'utf8');
cases.C=fs.readFileSync(f('../2026-12-15-water/input.txt'),'utf8');
assert.equal(sha(cases.C),'9b83125ce9066af9b83431348b44e210f19405d7417fb96353b12fa9b366778d');
const [flag,run='first',subset='ABCDE']=process.argv.slice(2);
if(flag!=='--live'||!/^\w+$/.test(run)||!/^[A-I]+$/.test(subset)||fs.existsSync(f(run+'.json')))throw Error('Use --live NEW_LABEL CASES');
const dataDir='data/studio-activities-'+run;
const {options}=readStudioConfig({overrides:{port:0,dataDir}});
if(fs.existsSync(options.dataRoot))throw Error('Fresh directory required');
const app=await startServer(options),real=app.modelClient,send=real.chat.bind(real);
const report={dataDir,started:new Date().toISOString(),checks:sha(checks),selection:real.defaultSelection,cases:{}};
const save=()=>fs.writeFileSync(f(run+'.json'),JSON.stringify(report,null,2)+'\n');
let browser;
try {
  assert.ok(real.configured);assert.equal(real.defaultSelection.model,'deepseek-flash');assert.equal(real.defaultSelection.reasoningEffort,'high');
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  for(const id of subset){
    const input=cases[id],record=report.cases[id]={input,hash:sha(input),events:[],errors:[],posts:[]};
    console.log('start',id,canStartActivity({text:input,quickPrototype:true}));
    const events={record(type,{call,elapsedMs,reason,code,usage:u,model,provider,reasoningEffort,messagesHash}={}){
      if(!['model_call_start','model_call_end','model_call_error','budget_cutoff'].includes(type))return;
      record.events.push({type,at:new Date().toISOString(),call,elapsedMs,reason,code,model,provider,reasoningEffort,messagesHash,input:u?.prompt_tokens,output:u?.completion_tokens,total:u?.total_tokens});save();
    }};
    const budget=new StageBudget({stage:id,events,maxCalls:1,maxTokens:20000,wallMs:105000});
    const client=createBudgetedModelClient({router:{model:real.model,defaultSelection:real.defaultSelection,chat:send},budgetFor:()=>budget,events,requireEffort:'high'});
    real.chat=async(...args)=>{const response=await client.chat(...args);record.answer=JSON.parse(response.content);save();return response;};
    const page=await browser.newPage({viewport:{width:'BDFH'.includes(id)?1280:1440,height:'BDFH'.includes(id)?800:900}});page.setDefaultTimeout(8000);
    page.on('pageerror',e=>record.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')record.posts.push(new URL(r.url()).pathname)});
    try {
      await page.goto(app.baseUrl+'/?lang=zh-CN');
      await page.getByTestId('studio-start-input').fill(input);
      const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:110000});
      const t0=Date.now();await page.getByTestId('studio-start-submit').click();
      const res=await response;await res.finished();record.responseMs=Date.now()-t0;
      const b=res.request().postDataJSON();assert.equal(b.text,input);assert.ok(b.quickPrototype&&!b.materials?.length&&!b.images?.length);
      const body=await res.json();record.id=res.url().split('/projects/')[1].split('/')[0];record.status=body.turn?.status;record.http=res.status();record.prompt=body.turn?.result?.meta?.promptVersion;
      if(record.status!=='prototype')throw Error('No prototype: '+(body.turn?.result?.code??body.error??record.status));
      const el=key=>page.getByTestId('activity-'+key);
      await el('app').waitFor();record.usableMs=Date.now()-t0;
      await page.screenshot({path:f(run+'-'+id+'.png')});record.screen=await el('app').innerText();
      record.callsBeforeUse=budget.calls;
      if(id==='B'||id==='H')await el('start').click();else await el('quick').click();
      await el('feedback').filter({hasText:/已记录|已开始/}).waitFor();record.firstActionMs=Date.now()-t0;record.firstResult=await el('app').innerText();
    }catch(e){record.errors.push(e.message.slice(0,400));await page.screenshot({path:f(run+'-'+id+'-failure.png')}).catch(()=>{});}
    finally{await page.close();record.calls=budget.calls;record.tokens=budget.settledTokens;record.cut=budget.cut?.reason;record.engineeringRuns=record.id?app.store.listRuns(record.id).filter(x=>x.scope!=='requirements_candidate_only').length:null;save();console.log(id,record.id,record.status,record.usableMs,record.tokens,record.cut,record.errors,record.answer);}
  }
}finally{await browser?.close();await app.close();report.finished=new Date().toISOString();save();}
