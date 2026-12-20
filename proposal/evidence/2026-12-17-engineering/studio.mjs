// Meter the regular Studio router and official engineering adapter without replacing the browser handoff.
import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const arg=key=>process.argv.find(v=>v.startsWith('--'+key+'='))?.split('=')[1];
const frozen=arg('frozen'),suffix=arg('suffix')??'b';assert.match(suffix,/^[a-z][a-z0-9-]*$/);
if(frozen)assert.match(frozen,/^[a-z][a-z0-9-]*$/);
const code=path.resolve(import.meta.dirname,'../../../',frozen?'tmp/eng-frozen-'+frozen+'/code':'code');
const {startServer}=await import(pathToFileURL(path.join(code,'agent-v1/server/index.mjs')));

import {createDeepSeekAdapter,resolveDeepSeekConfig} from '../../../code/agent-v1/server/harness/deepseek-adapter.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
const base=import.meta.dirname,log=path.join(base,'usage.jsonl'),budget=5000000;
const end=Date.parse(JSON.parse(fs.readFileSync(path.join(base,'baseline.json'))).target);
const live=process.argv.includes('--live');
const dataDir='data/studio-engineering-1217'+suffix,port=Number(arg('port')??4367);
const {options}=readStudioConfig({overrides:{dataDir,port},env:{...process.env,AISEP_GENERATION_EXECUTOR:process.argv.includes('--default')?'internal':'deepseek',AISEP_DSH_EFFORT:'high',AISEP_DSH_INIT_TIMEOUT_MS:'90000'}});
assert.ok(fs.existsSync(path.join(options.dataRoot,'projects','p_20261216_9c0f43')));
const config=resolveDeepSeekConfig({env:options.env});if(!process.argv.includes('--default'))assert.ok(config.enabled&&config.available&&config.configured);assert.equal(config.reasoningEffort,'high');
const totals=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse).reduce((n,r)=>n+(r.total??0),0):0;
const write=(evt)=>fs.appendFileSync(log,JSON.stringify({at:new Date().toISOString(),...evt})+'\n');
// Operator-selected model budget for an isolated feedback run. No limits are
// sent to the model, and regular application generation is not re-routed.
let remaining=arg('calls')==null?Infinity:Number(arg('calls'));
function check(){if(!live||remaining<=0||totals()>=budget||Date.now()>=end)throw Error('Experiment limit reached');}
function observe(id,channel,u={},extra={}){
 const input=u?.prompt_tokens??u?.input_tokens??u?.inputTokens??null, output=u?.completion_tokens??u?.output_tokens??u?.outputTokens??null;
 const total=u?.total_tokens??u?.totalTokens??(Number.isFinite(input)&&Number.isFinite(output)?input+output:null);
 write({event:'usage',id,channel,input,output,total,cached:u?.prompt_cache_hit_tokens??u?.cache_read_input_tokens??u?.cacheReadTokens??null,...extra});console.log(channel,id,total,totals());
}
const client=createDeepSeekAdapter(config);let busy=0;
const harnessAdapter={...client,async run(args){
 if(!process.argv.includes('--allow-external'))throw Object.assign(Error('External coding is excluded from this test.'),{terminationConfirmed:true});
 check(); const id=randomUUID(),start=Date.now(),controller=new AbortController();let messages=0,tools=0;
 const parts=args.workspaceDir.split(/[\\/]/),project=parts.find(p=>/^p_\d+_[0-9a-f]+$/.test(p));busy++;
 write({event:'attempt',channel:'engineering',id,project,model:config.model,effort:config.reasoningEffort});
 try{
  const result=await client.run({...args,signal:args.signal?AbortSignal.any([args.signal,controller.signal]):controller.signal,onEvent:evt=>{
   const ev=evt.params?.event;
   if(ev?.type==='tool/call')tools++;
   if(ev?.type==='assistant/message'){
    observe(id,'engineering',ev.data.usage,{seq:++messages,tools,ms:Date.now()-start,project});
    if(totals()>=budget)controller.abort();
   }
   return args.onEvent?.(evt);
  }});
  write({event:'end',channel:'engineering',id,ms:Date.now()-start,messages,tools,terminationConfirmed:result.terminationConfirmed,finish:result.finishReason});return result;
 }catch(e){write({event:'end',channel:'engineering',id,ms:Date.now()-start,messages,tools,error:e.code??e.name});if(!messages)observe(id,'engineering',null,{error:true,project});throw e;}
 finally{busy--;}
}};
const s=await startServer({...options,uiDir:path.join(code,'agent-v1/ui'),...(process.argv.includes('--default')?{}:{harnessAdapter,harnessConfig:{...config,maxRepairs:0}})});
// Isolated test fixture. Withdraw checker availability for one new run only.
// No evidence, approvals, publishing, generated source or application data is replaced.
if(process.argv.includes('--outage-once')){
 assert.ok(!live&&frozen&&process.argv.includes('--default'));
 const request=path.resolve('tmp/unavailable-'+process.pid);
 const off=s.events.subscribe('p_20261216_9c0f43',event=>{
  if(!['harness_attempt_started','application_compiled','harness_checking'].includes(event.type))return;
  const active=s.activeRun;
  if(active?.runId!==event.runId||!active?.loop?.applicationDelivery||!fs.existsSync(request)||fs.readFileSync(request,'utf8').trim()!==active.projectId)return;
  const real=active.loop.applicationDelivery;const projected=real.registeredChecks();assert.ok(projected.length);
  const decision={at:new Date().toISOString(),upon:event.type,project:active.projectId,runId:active.runId,availableBefore:projected.map(r=>r.id),fixture:'missing independent checkers',queries:0};
  const record=()=>fs.writeFileSync(path.join(base,'outage-'+suffix+'.json'),JSON.stringify(decision,null,2)+'\n');record();
  active.loop.applicationDelivery={...real,registeredChecks(){decision.queries++;record();return [];}};
  console.log('missing service fixture',active.runId);off();
 });
}
const model=s.modelClient;model.config.maxRetries=0;assert.equal(model.defaultSelection.reasoningEffort,'high');
model.config.fetchImpl=async(url,init)=>{
 check();remaining--;const b=JSON.parse(init.body);assert.equal(b.stream,false);assert.equal(b.reasoning_effort,'high');assert.match(b.model,/^deepseek-(v4-)?flash$/);
 const id=randomUUID(),start=Date.now();busy++;write({event:'attempt',id,channel:'studio',model:b.model,effort:b.reasoning_effort});
 try{const resp=await fetch(url,init); const data=await resp.clone().json().catch(()=>null);observe(id,'studio',data?.usage,{ms:Date.now()-start,status:resp.status});
  if(process.argv.includes('--record-design')){
    // Synthetic test cases only. Record just the final typed design, never the prompt, credentials or reasoning.
    let answer;try{answer=JSON.parse(data?.choices?.[0]?.message?.content)}catch{}
    if(answer&&typeof answer==='object'&&(answer.reframe||answer.recheck||answer.tool||answer.inTransit||answer.unsupported)){
      fs.writeFileSync(path.join(base,'design-'+suffix+'-'+id+'.json'),JSON.stringify(answer,null,2),{flag:'wx'});
    }
  }
  return resp;}
 catch(e){observe(id,'studio',null,{ms:Date.now()-start,error:e.code??e.name});throw e;}finally{busy--;}
};
console.log('ready',s.baseUrl,model.defaultSelection.model,config.model,config.reasoningEffort,live,totals());
// Local operator-controlled restarts between stages only.
const stop=path.join(base,'../../../tmp/stop-study-'+process.pid);
const marker=path.join(base,'../../../tmp/profile-study-'+process.pid);
let session,tag,changing=false;
async function profile(next){
 if(tag===next)return;
 if(session){const {profile}=await session.post('Profiler.stop');session.disconnect();session=null;
  fs.writeFileSync(path.join(base,'../../../tmp/prof17-'+tag+'.json'),JSON.stringify(profile),{flag:'wx'});console.log('profile saved',tag);tag=null;}
 if(next){assert.match(next,/^[a-z0-9-]+$/);const {Session}=await import('node:inspector/promises');session=new Session();session.connect();await session.post('Profiler.enable');await session.post('Profiler.setSamplingInterval',{interval:4000});await session.post('Profiler.start');tag=next;console.log('profiling',tag)}
}
const timer=setInterval(async()=>{
 if(changing)return;changing=true;
 try{
 if(!busy&&fs.existsSync(stop)){clearInterval(timer);if(session)await profile(null);await s.close();console.log('closed');return;}
 if(process.argv.includes('--profile'))await profile(fs.existsSync(marker)?fs.readFileSync(marker,'utf8').trim()||null:null);
 }finally{changing=false;}
},800);
