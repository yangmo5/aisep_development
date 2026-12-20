// Experiment only. Every letter gets its own store. The server chooses the path.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {cases,route,sha} from '../2026-12-15-probes/inputs.mjs';
import path from 'node:path';
const f=name=>path.join(import.meta.dirname,name),write=(name,x)=>fs.writeFileSync(f(name),JSON.stringify(x,null,2)+'\n');
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {StageBudget} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
import {createBudgetedModelClient} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/model.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [mode,batch,subset,tier='short']=process.argv.slice(2);
const limits={short:{maxCalls:1,maxTokens:19000,wallMs:105000},intake:{maxCalls:3,maxTokens:38000,wallMs:165000},long:{maxCalls:15,maxTokens:145000,wallMs:480000}}[tier];
assert.ok(mode==='--live'&&/^[a-z0-9]+$/.test(batch)&&/^[A-RTX]+$/.test(subset)&&limits,'--live NEWLABEL LETTERS short|intake|long');
const checkFile=f(subset==='X'?'compound.json':'../2026-12-15-probes/checks.md');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try { for(const key of subset){
 const label=batch+'-'+key,input=key==='X'?JSON.parse(fs.readFileSync(f('compound.json'))).input:key==='T'?'帮我给练琴计时，暂停停表，继续累计，30 分钟提醒。':cases[key],dataDir=`data/studio-effects-${label}`,file=label+'.json';
 const {options,summary}=readStudioConfig({overrides:{port:0,dataDir}});
 assert.ok(!fs.existsSync(f(file))&&!fs.existsSync(options.dataRoot),'Fresh outputs only');
 const s={key,input,dataDir,locked:sha(fs.readFileSync(checkFile)),workflow:summary.workflow,gate:summary.narrativeGate,started:new Date().toISOString(),tier,limits,events:[],errors:[],posts:[],viewport:'BDFHJLNP'.includes(key)?{width:1280,height:800}:{width:1440,height:900}};
 const save=()=>write(file,s); save();
 const app=await startServer(options);let page;
 const events={record(type,{call,provider,model,reasoningEffort,elapsedMs,code,reason,usage:u,messagesHash,estimateTokens,contentHash}={}){
  if(!['model_call_start','model_call_end','model_call_error','budget_cutoff'].includes(type))return;
  s.events.push({at:new Date().toISOString(),type,call,provider,model,reasoningEffort,elapsedMs,code,reason,messagesHash,contentHash,estimateTokens,input:u?.prompt_tokens,output:u?.completion_tokens,total:u?.total_tokens,cached:u?.prompt_cache_hit_tokens});save();console.log(label,type,call??'',u?.total_tokens??'',code??reason??'');
 }};
 const budget=new StageBudget({stage:label,events,...limits});
 try{
  const real=app.modelClient;assert.ok(real.configured);assert.equal(real.defaultSelection.model,'deepseek-flash');assert.equal(real.defaultSelection.reasoningEffort,'high');
  s.selection={model:real.defaultSelection.model,effort:real.defaultSelection.reasoningEffort};
  const sendModel=real.chat.bind(real);const client=createBudgetedModelClient({router:{model:real.model,defaultSelection:real.defaultSelection,chat:async (...args)=>{try{return await sendModel(...args);}catch(e){s.providerStatus=Number.isInteger(e?.status)?e.status:null;throw e;}}},budgetFor:()=>budget,events,requireEffort:'high'});
  real.chat=async(...args)=>{const res=await client.chat(...args);if(budget.calls===1&&s.route!=='full'){try{s.extract=JSON.parse(res.content)}catch{s.parseFailed=true}save();}return res;};
  page=await browser.newPage({viewport:s.viewport});page.setDefaultTimeout(12000);
  page.on('pageerror',e=>s.errors.push(e.message.slice(0,250)));page.on('request',r=>{if(r.method()==='POST')s.posts.push(new URL(r.url()).pathname)});
  await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(input);assert.equal(budget.calls,0);
  await page.route('**/requirement-space/conversation',r=>{const req=r.request();if(req.method()!=='POST')return r.continue();const b=req.postDataJSON();
   if(key==='N'&&s.id&&s.simulatedAnswer&&b.intent==='confirm-intake'&&b.answers?.length===1&&b.answers[0].questionId==='caption-review'&&b.answers[0].text===s.simulatedAnswer)return r.continue();
   if(s.id||b.text!==input||b.materials?.length||b.images?.length||!b.quickPrototype||b.intent!=='requirements')return r.abort();
   s.id=req.url().split('/projects/')[1].split('/')[0];s.route=key==='T'?'timer':route(b);s.request={text:b.text,intent:b.intent,quickPrototype:b.quickPrototype,materials:b.materials?.length,images:b.images?.length};save();return r.continue();});
  const pending=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:limits.wallMs+110000});
  const t0=Date.now();await page.getByTestId('studio-start-submit').click();let res=await pending;await res.finished();s.responseMs=Date.now()-t0;
  const first=await res.json();
  if(key==='N'&&first.turn?.result?.intake?.questions?.[0]?.id==='caption-review'){
    s.initialCard=first.turn.result.intake.questions;
    const radio=page.locator('input[data-option-id=manual]');await radio.waitFor({state:'attached'});assert.equal(await radio.isChecked(),false);assert.equal(budget.calls,0);
    await page.screenshot({path:f(label+'-question.png')});
    s.simulatedAnswer=s.initialCard[0].options.find(o=>o.id==='manual').text;save();
    await page.locator('label.studio-question-option').filter({has:radio}).click();
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:limits.wallMs+110000});
    await page.getByTestId('studio-intake-submit').click();res=await response;await res.finished();s.responseMs=Date.now()-t0;
  }
  const data=await res.json(),turn=data.turn,card=turn?.result?.intake??turn?.result?.clarification;
  Object.assign(s,{http:res.status(),status:turn?.status,error:data.error??turn?.result?.code,prompt:turn?.result?.meta?.promptVersion,questions:card?.questions??[],deferred:turn?.result?.deferredQuestions??[],message:turn?.result?.message?.slice(0,600),stage:turn?.workflowAnalysis?.stage});save();
  await page.waitForFunction(()=>!document.querySelector('#studio-preparing:not([hidden])')?.getClientRects().length,null,{timeout:10000}).catch(()=>{});
  await page.waitForTimeout(550);
  const test=await fetch(app.baseUrl+'/api/projects/'+s.id+'/requirement-space/trials');const trial=await test.json();
  s.trial={status:test.status,error:trial.error,roles:trial.roles?.map(r=>r.name),commands:trial.commands?.map(c=>c.name),queries:trial.queries?.map(c=>c.name),revision:trial.revision,history:trial.history?.length};
  s.engineeringRuns=app.store.listRuns(s.id).filter(r=>r.scope!=='requirements_candidate_only').length;
  s.screen=await page.locator('body').innerText();if(!budget.cut)await page.screenshot({path:f(label+'-first.png')});
 } catch(e){s.errors.push(e.message.slice(0,350));console.log(label,s.errors);process.exitCode=1;}
 finally{await page?.close();await app.close();Object.assign(s,{calls:budget.calls,accounted:budget.settledTokens,cut:budget.cut?.reason,finished:new Date().toISOString()});save();console.log(label,s.status,s.route,s.questions?.length,s.extract?.unsupported,s.accounted,s.cut??'',s.error??'');}
 if(s.events.some(e=>e.type==='model_call_error'))break;
}}finally{await browser.close()}
