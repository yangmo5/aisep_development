// One isolated replay of the publicly documented Forum domain schema assignment. Do not run the other 27 calls.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {createTransportBudget,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import {loadModelProviders,createModelRouter,resolveSelection} from '../../../code/agent-v1/server/model-providers.mjs';
import {readModelSettings} from '../../../code/agent-v1/server/model-settings.mjs';
import {validateV2SpecialistPacket,validateV2SpecialistResult} from '../../../code/agent-v1/server/requirements/space/agents/workflow/v2/contracts-v2.mjs';
import {parseStrictWorkflowJson} from '../../../code/agent-v1/server/requirements/space/agents/workflow/contracts.mjs';
import {WORKFLOW_TRANSPORT_DEFAULTS as limits} from '../../../code/agent-v1/server/requirements/space/agents/workflow/workers.mjs';
assert.deepEqual(process.argv.slice(2),['--live-once']);
const hash=x=>createHash('sha256').update(x).digest('hex');
const root=import.meta.dirname;
const archived=readFileSync(path.join(root,'../../../code/data/studio-interaction-full/projects/p_20261215_52f05a/.aisep/requirements-workflow/objects/91a0d9471426cf3bbcc3668eca3b0664b879794e40b2dad1ce82666179bd9fe8.json'));
assert.equal(hash(archived),'214f3ae815069fb3a2c8aca291dab8e36ae99efc9e18f8e1c4f28d071a1e53cc');
const a=JSON.parse(archived),selection={provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'};
const {messages,tools,options:original}=a.request;
const {maxTokens,...same}=original;
assert.deepEqual(same,{...selection,temperature:0.1,responseFormat:'json_object',requestTimeoutMs:498612});
assert.equal(maxTokens,32000);assert.equal(a.id,28);assert.equal(a.role,'domain.schema');assert.equal(a.response.finishReason,'length');assert.equal(a.response.content,'');
assert.deepEqual(a.selection,selection);assert.deepEqual(tools,[]);assert.deepEqual(messages.map(m=>Object.keys(m)),[['role','content'],['role','content']]);
const messagesHash=hash(JSON.stringify(messages));assert.equal(messagesHash,'48d50fc9cb87c2d1a3b4d5d02c2d7a3ecd9a3145e576da072265fde3108fa61b');
const packet=JSON.parse(messages[1].content);validateV2SpecialistPacket(a.role,packet);
assert.equal(packet.evidence.sources.length,1);assert.equal(packet.evidence.sources[0].text,readFileSync(path.join(root,'../2026-12-15-forum-v01/full.md'),'utf8'));
const dir=path.join(root,'forum');mkdirSync(dir);
const save=(name,x)=>writeFileSync(path.join(dir,name),typeof x==='string'?x:JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const {options}=readStudioConfig({overrides:{port:0,dataDir:path.join(dir,'empty-project')}});mkdirSync(options.dataRoot);
const registry=loadModelProviders(options.env,readModelSettings(options.dataRoot));
assert.deepEqual(resolveSelection(null,registry),selection);
const provider=registry.providers.find(p=>p.id===selection.provider);
assert.ok(provider.configured && /^https:\/\/api\.deepseek\.com(\/v1)?$/.test(provider.baseUrl));
const common={role:a.role,messagesHash,selection,requestTimeoutMs:same.requestTimeoutMs,archiveHash:hash(archived)};
save('baseline.json',{...common,kind:'historical',sequence:a.id,maxTokens,usage:a.rawUsage,elapsedMs:a.elapsedMs,
  transportRequests:a.transport.attemptsUsed,finishReason:a.response.finishReason,chars:a.response.originalContentChars,reasoningChars:a.response.originalReasoningChars,error:a.error.code});
const report={...common,mode:'live',scriptHash:hash(readFileSync(import.meta.filename)),transportRequests:0,builds:0,humanApprovals:0,maxRetries:0,maxTokens:null,
  limits:{maxReasoningChars:limits.maxReasoningChars,maxResponseChars:limits.maxResponseChars},clauses:packet.evidence.clauses.length,obligations:packet.obligations.length};
const router=createModelRouter(registry,{...resolveModelConfig(options.env),maxRetries:0,fetchImpl:async(url,init)=>{
   assert.equal(report.transportRequests,0);assert.equal(url,provider.baseUrl+'/chat/completions');assert.equal(init.method,'POST');
   assert.deepEqual(JSON.parse(init.body),{model:selection.model,messages,temperature:0.1,stream:false,reasoning_effort:'high',response_format:{type:'json_object'}});
   report.bodyHash=hash(init.body);save('request.json',init.body);report.transportRequests++;
   const response=await fetch(url,{...init,redirect:'error'});report.httpStatus=response.status;
   if(response.ok)report.responseModel=await response.clone().json().then(x=>x.model??null);
   return response;
}});
const start=Date.now();report.started=new Date(start).toISOString();
try{
  const r=await router.chat(messages,tools,{...same,transportBudget:createTransportBudget({maxAttempts:1})});
  Object.assign(report,{elapsedMs:Date.now()-start,requestId:r.requestId,usage:r.usage,finishReason:r.finishReason,toolCalls:r.toolCalls.length,
   contentHash:hash(r.content),contentBytes:Buffer.byteLength(r.content),chars:r.content.length,reasoningChars:r.reasoningContent.length});
  save('response.txt',r.content);
  report.withinResponseLimits=report.chars<=limits.maxResponseChars&&report.reasoningChars<=limits.maxReasoningChars;
  if(r.finishReason==='stop'&&r.content.trim()&&!r.toolCalls.length){
   try{
    const obj=parseStrictWorkflowJson(r.content);report.jsonOK=true;
    const checked=validateV2SpecialistResult(a.role,obj,packet);report.validSchema=true;
    report.units=checked.units.length;report.propertyUnits=checked.propertyUnits.length;
   }catch(e){report.validSchema=false;report.validationError={code:e.code??'unknown',paths:e.diagnostics?.slice(0,6).map(item=>item.path)};}
  }
  report.usable=Boolean(report.validSchema&&report.withinResponseLimits);
}catch(e){report.failure={code:e.code??'client',status:e.status??null};process.exitCode=1;}
finally{report.elapsedMs??=Date.now()-start;report.finished=new Date().toISOString();save('generation.json',report);console.log(JSON.stringify(report));}
