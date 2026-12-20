// Real experiment only. Each arm is single-use. Offline validation imports no live entry point.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {createTransportBudget,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import {loadModelProviders,createModelRouter,resolveSelection} from '../../../code/agent-v1/server/model-providers.mjs';
import {readModelSettings} from '../../../code/agent-v1/server/model-settings.mjs';
import {generateViewFragment} from '../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs';
import {request,declaration} from '../../../code/agent-v1/scripts/check-prototype-view-host.mjs';
const hash = x=>createHash('sha256').update(x).digest('hex');
const archive=readFileSync(new URL('../2026-12-15-effects/fragments/flash-high/request.json',import.meta.url),'utf8');
assert.equal(hash(archive),'67a95e6658adbea14c9072ed4b9f01b8778b6b3514c0cee248a8be3de2145b45');
const selection={provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'};
const strip=' Limit html and css to 12288 characters each, js to 32768.';
const semantics="For markers, track identifies the recording, at is the position in seconds from the start of that recording, and duration is the full length in seconds of that recording. A marker represents a point in time.";
const args=process.argv.slice(2);
assert.ok(args[0]==='--live' && args.length===1,'Use --live once');
const root=path.join(import.meta.dirname,'semantics');
mkdirSync(root);
const {options}=readStudioConfig({overrides:{port:0,dataDir:path.join(root,'empty-project')}});
mkdirSync(options.dataRoot);
const registry=loadModelProviders(options.env,readModelSettings(options.dataRoot));
assert.deepEqual(resolveSelection(null,registry),selection);
assert.deepEqual(resolveSelection(selection,registry),selection);
const provider=registry.providers.find(p=>p.id===selection.provider);
assert.ok(provider.configured && /^https:\/\/api\.deepseek\.com(\/v1)?$/.test(provider.baseUrl));
async function run(arm){
  const dir=path.join(root,arm);mkdirSync(dir);
  const save=(name,x)=>writeFileSync(path.join(dir,name),typeof x==='string'?x:JSON.stringify(x,null,2)+'\n',{flag:'wx'});
  const expected=JSON.parse(archive);
  delete expected.max_tokens;
  {
    assert.ok(expected.messages[0].content.includes(strip));
    expected.messages[0].content=expected.messages[0].content.replace(strip,'')+'\n'+semantics;
  }
  const start=Date.now(), requestTimeoutMs=270000;
  const report={mode:'live',arm,selection,started:new Date(start).toISOString(),maxTokens:expected.max_tokens??null,
    requestTimeoutMs,workflowTimeoutMs:300000,transportRequests:0,httpStatus:null,maxRetries:0,projectReads:0,builds:0,humanApprovals:0,
    scriptHash:hash(readFileSync(import.meta.filename)),baselineHash:hash(archive),
    workflowHash:hash(readFileSync(new URL('../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs',import.meta.url))),
    hostHash:hash(readFileSync(new URL('../../../code/agent-v1/ui/studio/prototype-view-host.js',import.meta.url)))};
  const router=createModelRouter(registry,{...resolveModelConfig(options.env),maxRetries:0,fetchImpl:async(url,init)=>{
    assert.equal(report.transportRequests,0);assert.equal(url,provider.baseUrl+'/chat/completions');assert.equal(init.method,'POST');
    assert.deepEqual(JSON.parse(init.body),expected);
    report.bodyHash=hash(init.body);save('request.json',init.body);
    report.transportRequests++;
    const response=await fetch(url,{...init,redirect:'error'});
    report.httpStatus=response.status;
    if(response.ok)report.responseModel=await response.clone().json().then(x=>x?.model??null,()=>null);
    return response;
  }});
  let pending;
  const result=await generateViewFragment({request,declaration,timeoutMs:report.workflowTimeoutMs,generate:({messages,signal})=>{
    assert.deepEqual(messages,JSON.parse(archive).messages);
    messages[0].content=messages[0].content.replace(strip,'')+'\n'+semantics;
    pending=router.chat(messages,[],{...selection,temperature:0,signal,responseFormat:'json_object',requestTimeoutMs,
      transportBudget:createTransportBudget({maxAttempts:1})})
      .then(({content,toolCalls,finishReason,usage,requestId})=>{
        Object.assign(report,{elapsedMs:Date.now()-start,requestId,finishReason,usage,toolCalls:toolCalls.length,
          contentHash:hash(content),contentBytes:Buffer.byteLength(content),chars:content.length});
        save('response.txt',content);
        return {content,toolCalls,finishReason,usage,model:report.responseModel};
      }).catch(error=>{report.failure={code:error.code??'client',status:error.status??null};throw error;});
    return pending;
  }});
  await pending?.catch(()=>{}); report.elapsedMs??=Date.now()-start;
  report.finished=new Date().toISOString();report.calls=result.meta.calls;
  report.validation={ok:result.ok,error:result.error,sourceHash:result.fragment?.sourceHash??null,declarationHash:result.fragment?.declarationHash??null};
  save('generation.json',report);
  const {httpStatus,elapsedMs,finishReason,usage,chars,failure,validation}=report;
  console.log(JSON.stringify({arm,httpStatus,elapsedMs,finishReason,usage,chars,failure,validation}));
  if(report.transportRequests!==1||httpStatus!==200)process.exitCode=1;
}
await Promise.all(['s1','s2'].map(run));
