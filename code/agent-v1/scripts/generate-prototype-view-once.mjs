// Opt-in, single-use real exercise. The browser replay never imports this entry point.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {readStudioConfig} from '../../studio-config.mjs';
import {createTransportBudget,normalizeUsageDetail,resolveModelConfig} from '../server/model.mjs';
import {loadModelProviders,createModelRouter,resolveSelection} from '../server/model-providers.mjs';
import {readModelSettings} from '../server/model-settings.mjs';
import {generateViewFragment} from '../server/requirements/space/agents/workflow/view-fragment.mjs';
import {request,declaration} from './check-prototype-view-host.mjs';

assert.deepEqual(process.argv.slice(2),['--live-once'],'Requires explicit --live-once');
const dir=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-15-effects/fragments/flash-high');
const write=(name,data)=>writeFileSync(path.join(dir,name),typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const sha=value=>createHash('sha256').update(value).digest('hex');
const selection={provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'};
const {options}=readStudioConfig({overrides:{port:0,dataDir:path.join(dir,'empty-project')}});
const maxTokens=12000, maxRetries=0, requestTimeoutMs=270000;
const budget=createTransportBudget({maxAttempts:1});
const report={mode:'live',selection,maxTokens,maxRetries,requestTimeoutMs,started:new Date().toISOString(),
  inputs:'public recording request and synthetic interface only',projectReads:0,builds:0,humanApprovals:0,
  calls:0,transportRequests:0,httpStatus:null,retries:0,usage:null,finishReason:null,responseModel:null,
  scriptHash:sha(readFileSync(import.meta.filename)),
  workflowHash:sha(readFileSync(new URL('../server/requirements/space/agents/workflow/view-fragment.mjs',import.meta.url))),
  hostHash:sha(readFileSync(new URL('../ui/studio/prototype-view-host.js',import.meta.url)))};

// Claim the only run before creating a router. Never resume a partial run by sending again.
mkdirSync(dir,{recursive:false});
mkdirSync(options.dataRoot);
const registry=loadModelProviders(options.env,readModelSettings(options.dataRoot));
assert.deepEqual(resolveSelection(null,registry),selection);
assert.deepEqual(resolveSelection(selection,registry),selection);
const provider=registry.providers.find(item=>item.id===selection.provider);
assert.ok(provider.configured && /^https:\/\/api\.deepseek\.com(\/v1)?$/.test(provider.baseUrl));
const router=createModelRouter(registry,{...resolveModelConfig(options.env),maxRetries,fetchImpl:async(url,init)=>{
  assert.equal(report.transportRequests,0);
  assert.ok(url===provider.baseUrl+'/chat/completions' && init.method==='POST');
  const body=JSON.parse(init.body);
  const {version,queries,commands,effects}=declaration;
  assert.deepEqual(body.messages.map(item=>item.role),['system','user']);
  assert.deepEqual(JSON.parse(body.messages[1].content),{request,declaration:{version,queries,commands,effects},
    samples:{markers:[{at:1,duration:1,id:'example',label:'example',track:'example'}]}});
  assert.deepEqual(body,{model:selection.model,messages:body.messages,stream:false,temperature:0,
    reasoning_effort:'high',response_format:{type:'json_object'},max_tokens:maxTokens});
  report.bodyHash=sha(init.body);
  write('request.json',init.body);
  report.transportRequests++;
  const response=await fetch(url,{...init,redirect:'error'});
  report.httpStatus=response.status;
  // Studio's parser does not retain the provider's returned model name.
  if(response.ok)report.responseModel=await response.clone().json().then(data=>data?.model??null,()=>null);
  return response;
}});
let inFlight;
const start=Date.now();
const result=await generateViewFragment({request,declaration,timeoutMs:300000,generate:({messages,signal})=>{
  assert.equal(report.calls,0);
  report.calls++;
  inFlight=router.chat(messages,[],{...selection,signal,temperature:0,responseFormat:'json_object',maxTokens,
    requestTimeoutMs,transportBudget:budget}).then(({content,finishReason,toolCalls,usage,requestId})=>{
    report.elapsedMs=Date.now()-start;
    report.finishReason=finishReason;
    report.usage=usage;
    report.requestId=requestId;
    report.contentHash=sha(content);
    report.toolCalls=toolCalls.length;
    // The assistant's content is saved byte-for-byte, without private reasoning or HTTP headers.
    write('response.txt',content);
    return {content,finishReason,toolCalls,usage,model:report.responseModel??selection.model};
  }).catch(error=>{
    report.failure={code:error.code??'client',status:error.status??null,category:error.responseFailure??null};
    throw error;
  });
  return inFlight;
}});
await inFlight?.catch(()=>{});
report.elapsedMs??=Date.now()-start;
report.finished=new Date().toISOString();
report.transport=budget.report();
report.validation={ok:result.ok,error:result.error,meta:result.meta,
  sourceHash:result.fragment?.sourceHash??null,declarationHash:result.fragment?.declarationHash??null};
write('generation.json',report);
const {raw,...tokens}=normalizeUsageDetail(report.usage);
console.log(JSON.stringify({transportRequests:report.transportRequests,http:report.httpStatus,elapsedMs:report.elapsedMs,
  tokens,finishReason:report.finishReason,ok:result.ok,error:result.error,failure:report.failure}));
if(!result.ok)process.exitCode=1;
