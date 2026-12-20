// Start from the home form in a new store. Feed only archived structured replies, never a saved draft.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=n=>path.join(import.meta.dirname,n),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8'));
const app=await startServer(readStudioConfig({overrides:{port:0,dataDir:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-replay-trial-'))}}).options);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const report={type:'offline replay of archived responses',outboundCalls:0,cases:[]};
try{
 for(const [label,source,store] of [['short','../2026-12-15-forum-v01/short','studio-forum-v01-short'],['full','paired2','studio-interaction-paired2']]){
  const {id,input,sha,status}=read(source+'.json');const wf=`../../../code/data/${store}/projects/${id}/.aisep/requirements-workflow/`;
  const calls=fs.readdirSync(f(wf+'calls')).filter(n=>n.endsWith('.json')).sort().map(n=>{const {sequence,hash}=read(wf+'calls/'+n);return {sequence,...read(wf+'objects/'+hash+'.json')}});
  const item={label,sha,archiveCount:calls.length,omitted:[],replayed:[],errors:[]};report.cases.push(item);
  const queue=calls.filter(c=>{const name=c.response.toolCalls?.[0]?.name;if(c.role!=='coordinator'||c.response.toolCalls.length!==1||!['audit_semantic_grounding','submit_verified_candidate'].includes(name))return true;item.omitted.push({sequence:c.sequence,name});return false;});
  app.modelClient.chat=async(messages,tools=[])=>{
   const c=queue.shift();assert.ok(c,'unexpected extra request');assert.equal(tools.length>0,c.role==='coordinator',c.sequence+' '+c.role);
   const {content,toolCalls,finishReason}=c.response;
   item.replayed.push({sequence:c.sequence,role:c.role});
   return {content,toolCalls,finishReason};
  };
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(20000);page.on('pageerror',e=>item.errors.push(e.message));
  await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(input);
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:90000});await page.getByTestId('studio-start-submit').click();
  const res=await response;assert.equal(res.request().postDataJSON().text,input);const {turn}=await res.json();const project=res.url().split('/projects/')[1].split('/')[0];
  item.status=turn.status;item.readiness=turn.result?.readiness;item.questions=turn.result?.intake?.questions?.length??0;item.blockers=turn.result?.blockers?.map(b=>b.code);
  item.engineeringRuns=app.store.listRuns(project).filter(r=>r.scope!=='requirements_candidate_only').length;
  console.log(label,turn.status,item.replayed.length,item.readiness,item.blockers,turn.result?.message?.slice(0,230));
  assert.equal(turn.status,status);assert.equal(queue.length,0);assert.equal(item.engineeringRuns,0);
  if(label==='short'){
   await page.getByTestId('linked-records').waitFor();const trial=await(await fetch(res.url().replace(/conversation$/,'trials'))).json();
   item.working=trial.working;item.flow=trial.flowCheck.status;item.steps=trial.flowCheck.scenarios.flatMap(s=>s.steps).length;
   assert.equal(item.readiness.status,'passed');assert.equal(item.flow,'passed');assert.equal(item.steps,13);assert.equal(item.replayed.length,16);assert.equal(item.replayed.at(-1).role,'semantic.auditor');
  }else{assert.equal(item.questions,1);assert.equal(item.replayed.length,1);assert.equal(turn.result.intake.questions[0].id,read(source+'.json').questions[0].id);}
  assert.deepEqual(item.errors,[]);await page.close();
 }
 report.completed=true;
}finally{await browser.close();await app.close();fs.writeFileSync(f(report.completed?'replay.json':'replay-failure.json'),JSON.stringify(report,null,2)+'\n');}
