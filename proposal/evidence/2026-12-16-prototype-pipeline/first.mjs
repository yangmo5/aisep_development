import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const load=p=>import(pathToFileURL(resolve('code',p)).href);
const {readStudioConfig}=await load('studio-config.mjs');
const {startServer}=await load('agent-v1/server/index.mjs');
const {withUnifiedIntake,canStartUnified}=await load('agent-v1/server/core/unified-intake.mjs');
const {canStartActivity,requiresActivityAnalysis}=await load('agent-v1/server/core/activity-intake.mjs');
const {canStartTimer}=await load('agent-v1/server/core/session-timer.mjs');
const {canStartProcess}=await load('agent-v1/server/core/process-intake.mjs');
const {practiceEntries}=await load('agent-v1/server/knowledge/practices.mjs');
const {compileDraft}=await load('agent-v1/server/requirements/space/drafting/draft-compiler.mjs');
const here=import.meta.dirname,live=process.argv[2]==='--live';
if(!live)throw Error('Explicit --live required for two model requests.');
const inputs=JSON.parse(readFileSync(join(here,'result.json'),'utf8').replace(/^\uFEFF/,'' )).tests.slice(0,2).map(({text,id})=>({text,id}));
assert.deepEqual(inputs.map(x=>x.id),['free','capped']);
for(const {text,id} of inputs){assert.equal(text,'布展员登记展柜，选中展柜只看对应展品，可以往里面登记展品。'+(id==='capped'?'每个展柜最多放两件展品，第三件拒绝登记。':''));}
for(const {id,text} of inputs){
if(existsSync(join(here,`first-${id}.json`))){console.log('Existing receipt. No request for',id);continue}
const dataRoot=mkdtempSync(join(tmpdir(),'aisep-first-review-'));
const {options}=readStudioConfig({overrides:{port:0,dataDir:dataRoot}});
const app=await startServer(options);
try{
 const m=app.modelClient;assert.equal(m.defaultSelection.model,'deepseek-flash');assert.equal(m.defaultSelection.reasoningEffort,'high');m.config.maxRetries=0;
  const body={quickPrototype:true,text};assert.ok(options.unifiedIntake&&options.narrativeGate==='advisory'&&options.requirementsWorkflow.mode==='workflow-v3'&&!canStartTimer(body)&&!canStartProcess(body)&&!canStartActivity(body)&&!requiresActivityAnalysis(text)&&canStartUnified(body));
  const knowledgeEntries=practiceEntries(text);
  const record={id,text,mode:'live unified intake only. Stop on handoff, clarification or second model request.',started:new Date().toISOString(),practices:knowledgeEntries.map(k=>k.id),requests:0};const start=Date.now();
  m.config.fetchImpl=async(url,init)=>{assert.match(url,/^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions$/);if(record.requests>=1)throw new Error('stop-after-first');const b=JSON.parse(init.body);assert.equal(b.model,'deepseek-flash');assert.equal(b.reasoning_effort,'high');assert.equal(b.messages.at(-1).content,text);assert.equal(b.stream,false);record.model=b.model;record.effort=b.reasoning_effort;record.systemChars=b.messages[0].content.length;record.requests++;
  const res=await fetch(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(90000)].filter(Boolean))});record.http=res.status;
  if(res.ok){const d=await res.clone().json();record.responseModel=d.model;record.usage=d.usage;record.stop=d.choices[0].finish_reason;record.answer=d.choices[0].message.content;}return res};
  const workflow=withUnifiedIntake({modelClient:m,prepareIntake:async({shortcut})=>({handoff:true,reason:shortcut?.reason})},{projectId:'synthetic-exhibit'});
  try{const intake=await workflow.prepareIntake({text,knowledgeEntries});record.intake=intake;
   if(intake.handoff)record.route='full-analysis-requested';else if(intake.questions?.length)record.route='question';else{const p=await workflow.draft({text,sourceBundle:{userMessages:[{text,id:'source.user.1'}]}});const {space}=compileDraft(p.draft);record.route='compiled';record.validation=p.validation.ok;record.actionNames=space.base.model.actions.map(a=>a.name);record.review=await workflow.reviewCandidate({draft:p.draft});}
  }catch(e){record.failure=e.code??e.name;record.secondCallStopped=e.message.includes('stop-after-first')}
  record.ms=Date.now()-start;writeFileSync(join(here,`first-${id}.json`),JSON.stringify(record,null,2)+'\n',{flag:'wx'});console.log({id,requests:record.requests,http:record.http,tokens:record.usage?.total_tokens,route:record.route,ms:record.ms,failure:record.failure});
}finally{await app.close()}
}
