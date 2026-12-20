import {load,save,hash,config,model,reasoningEffort,client,limits,temp} from './common.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {existsSync,mkdirSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
const [tag='fresh',source='trial-build']=process.argv.slice(2),mode='unified',type='first';
const item={first:'做个花圃配货登记，订单按待配→备好→交付的顺序走。交付时填实际份数，每份3元，自动算金额。每单至少4份，最多5份，同一笔订单不能重复交付。'};
const api=client(),dataRoot=join(temp,'trials',tag);assert(!existsSync(dataRoot));mkdirSync(dataRoot,{recursive:true});
const row={tag,mode,revision:load(source).revision,type,model,reasoningEffort,limits,started:new Date().toISOString(),turns:[],calls:[]};save(tag,row);const write=()=>save(tag,row,'w');let start,deadline;const tokens=()=>row.calls.reduce((a,b)=>a+(b.tokens??0),0);
const wrapper={defaultSelection:{provider:'deepseek-official',model,reasoningEffort},async chat(messages,tools,opts={}){
 const t=Date.now();if(row.calls.length>=limits.maxRequests||tokens()>=limits.knownTokenStop||t>=deadline){row.exhausted=true;throw Error('Experiment budget');}
 const call={n:row.calls.length+1,hash:hash(JSON.stringify(messages)),kind:String(messages[0]?.content).slice(0,90),tag:opts.logicalCallId};row.calls.push(call);write();
 try{const reply=await api.chat(messages,tools,{...opts,model,reasoningEffort,requestTimeoutMs:Math.min(opts.requestTimeoutMs??limits.maxMillis,Math.max(1,deadline-t))});call.tokens=reply.usage?.total_tokens??null;call.content=reply.content;return reply;}catch(e){call.error=e.code??e.name;throw e}finally{call.ms=Date.now()-t;write();console.log(tag,call.n,call.ms,call.tokens??call.error);}
}};
const app=await startServer({...config.options,port:0,dataRoot,modelClient:wrapper,enableTitleGeneration:false,unifiedIntake:true,openDecisions:mode==='open',requirementsWorkflow:{...config.options.requirementsWorkflow,mode:'workflow-v3',limits:{timeoutMs:limits.maxMillis,maxCalls:10,maxTotalTokens:320000}}});
try{const req=async(path,body)=>{const res=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(230000)}:{});const json=await res.json();if(!res.ok){row.failure={http:res.status,error:json.error?.code??json.code??String(json.error).slice(0,150),message:String(json.message??'').slice(0,300)};throw Error('HTTP failed');}return json};
 const pid=(await req('/api/projects',{title:'新项目'})).project.id,base='/api/projects/'+pid+'/requirement-space';row.pid=pid;start=Date.now();deadline=start+limits.maxMillis;
 const submit=async body=>{const {turn}=await req(base+'/conversation',body);const q=turn.result?.intake?.questions;row.turns.push({body,status:turn.status,method:turn.result?.review?.method,prompt:turn.result?.meta?.promptVersion,questions:q,error:turn.error?.code,keys:Object.keys(turn.result??{}),ms:Date.now()-start});write();console.log(turn.status,q?.map(z=>z.text));return turn};
 const turn=await submit({requestId:'first.test',intent:'requirements',quickPrototype:true,text:item.first});
 if(turn.status==='prototype'){const space=readSpaceRecord(app.store.projectDir(pid)).space;row.actions=space.base.model.actions.map(a=>[a.id,a.name]);const t=await req(base+'/trials');row.surface=t.surface?.plan?.kind;row.roles=t.roles?.map(r=>r.name);row.businessCheck=t.businessCheck?.status??null;save(tag+'-trial',t);}
}catch(e){row.error=e.name+':'+e.message.slice(0,160)}finally{await app.close();row.ms=Date.now()-start;row.knownTokens=tokens();write();console.log(tag,row.actions,row.error??'',row.ms,tokens());}

