import {verify} from './verify.mjs';
import {cpSync} from 'node:fs';
import {load,save,hash,config,model,reasoningEffort,client,limits,temp} from './common.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {existsSync,mkdirSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
const [tag,key,source='candidate10',archive='live',reply='none',dataset='blind12',mode='unified']=process.argv.slice(2);assert.match(tag,/^[\w-]+$/);
verify(source);assert(['unified','open','intent'].includes(mode));
const from=archive.startsWith('continue:')?archive.split(':')[1]:null;
const prefix=from?load(from):null;
if(from){assert.match(from,/^[\w-]+$/);assert.equal(prefix.key,key);assert.equal(prefix.dataset,dataset);assert.equal(prefix.mode,mode);assert.equal(prefix.revision,load('intake2').revision);assert.equal(source,'freeze');assert.equal(key,'M2');assert.equal(prefix.turns.length,1);assert(prefix.turns[0].questions?.length);assert.equal(prefix.error,undefined);assert.match(prefix.pid,/^p_\w+$/);assert.notEqual(reply,'none');}
const item=load(dataset).items.find(i=>i.key===key);assert(item);const dataRoot=join(temp,'trials',tag);assert(!existsSync(dataRoot));mkdirSync(dataRoot,{recursive:true});
if(prefix)cpSync(join(temp,'trials',from,'projects',prefix.pid),join(dataRoot,'projects',prefix.pid),{recursive:true});
const prior=prefix||archive==='live'?null:load(archive),api=prior?null:client();
const spent={ms:prefix?.ms??0,tokens:prefix?.knownTokens??0,calls:prefix?.liveCalls??0,firstRevision:prefix.revision,kind:'development-answer-only'};
const row={tag,key,dataset,archive,mode,from,spent,revision:load(source).revision,model,reasoningEffort,limits,started:new Date().toISOString(),turns:[],calls:[],approved:false,liveCalls:0};save(tag,row);const write=()=>save(tag,row,'w');let start,deadline;const tokens=()=>row.calls.reduce((a,b)=>a+(b.tokens??0),0);
const wrapper={defaultSelection:{provider:'deepseek-official',model,reasoningEffort},async chat(messages,tools,opts={}){
 const t=Date.now();if(spent.calls+row.calls.length>=limits.maxRequests||spent.tokens+tokens()>=limits.knownTokenStop||t>=deadline){row.exhausted=true;throw Error('Experiment budget');}
 const call={n:row.calls.length+1,hash:hash(JSON.stringify(messages)),kind:String(messages[0]?.content).slice(0,82),tag:opts.logicalCallId};row.calls.push(call);write();
 try{const recorded=prior?.calls[call.n-1];if(recorded?.content){call.sourceHash=recorded.hash;call.content=recorded.content;return {content:call.content}}
 if(prior)throw Error('unplanned replay request');row.liveCalls++;write();const out=await api.chat(messages,tools,{...opts,model,reasoningEffort,requestTimeoutMs:Math.min(opts.requestTimeoutMs??limits.maxMillis,Math.max(1,deadline-t))});call.tokens=out.usage?.total_tokens??null;call.content=out.content;return out;}catch(e){call.error=e.code??e.name;throw e}finally{call.ms=Date.now()-t;write();console.log(tag,call.n,call.kind,call.ms,call.tokens??call.error??'archived');}
}};
import {readStudioConfig} from '../../../code/studio-config.mjs';
const selected=readStudioConfig({env:{...process.env,AISEP_STUDIO_INTAKE:mode}});
assert.equal(selected.summary.intake,mode);assert.equal(selected.options.intentFirst,mode==='intent');
assert.equal(selected.summary.workflow,config.summary.workflow);assert.equal(selected.summary.narrativeGate,config.summary.narrativeGate);
row.config={intake:selected.summary.intake,workflow:selected.summary.workflow,narrativeGate:selected.summary.narrativeGate,title:false};
const app=await startServer({...selected.options,port:0,dataRoot,modelClient:wrapper,enableTitleGeneration:false,requirementsWorkflow:{...selected.options.requirementsWorkflow,mode:'workflow-v3',limits:{timeoutMs:limits.maxMillis,maxCalls:10,maxTotalTokens:320000}}});
try{const req=async(path,body)=>{const res=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const json=await res.json();if(!res.ok){row.failure={http:res.status,error:json.error?.code??json.code??String(json.error).slice(0,120),message:String(json.message??'').slice(0,220)};throw Error('HTTP failed');}return json};
 const pid=prefix?.pid??(await req('/api/projects',{title:'新项目'})).project.id,base='/api/projects/'+pid+'/requirement-space';row.pid=pid;start=Date.now();deadline=start+limits.maxMillis-spent.ms;
 const submit=async body=>{const {turn}=await req(base+'/conversation',body);const q=turn.result?.intake?.questions;row.turns.push({body,status:turn.status,requestId:turn.requestId,intakeHash:turn.result?.intake?.hash,method:turn.result?.review?.method,prompt:turn.result?.meta?.promptVersion,questions:q,receipt:turn.workflowAnalysis?.kind==='unified'?turn.workflowAnalysis:undefined,error:turn.error?.code,code:turn.result?.code,readiness:turn.result?.readiness,ms:Date.now()-start});write();console.log(turn.status,q?.map(z=>z.text),turn.result?.code);return turn};
 const first=prefix?.turns[0];let turn=prefix?{requestId:first.requestId,result:{intake:{questions:first.questions,hash:first.intakeHash}}}:await submit({requestId:'first.test',intent:'requirements',quickPrototype:true,text:item.first});
 if(reply!=='none'&&turn.result?.intake?.questions?.length){const {questions,hash}=turn.result.intake;const answers=load(reply); assert.equal(answers.texts.length,questions.length);assert.deepEqual(questions.map(q=>q.text),answers.questions);turn=await submit({intent:'confirm-intake',requestId:'reply.test',intakeRequestId:turn.requestId,intakeHash:hash,answers:questions.map((q,i)=>({questionId:q.id,text:answers.texts[i]}))})}
 if(turn.status==='prototype'){const space=readSpaceRecord(app.store.projectDir(pid)).space;row.space=space.id;row.actions=space.base.model.actions.map(a=>[a.id,a.name]);const t=await req(base+'/trials');row.surface=t.surface?.plan?.kind;row.roles=t.roles?.map(r=>r.name);row.flow=t.flowCheck?.status;row.businessCheck=t.businessCheck?.status??null;row.guide=projectUnderstanding(t,t.working,{locale:'zh-CN'});save(tag+'-trial',t);}
}catch(e){row.error=e.name+':'+e.message.slice(0,180);process.exitCode=1}finally{await app.close();row.ms=Date.now()-start;row.knownTokens=tokens();row.combined={ms:spent.ms+row.ms,tokens:spent.tokens+row.knownTokens,calls:spent.calls+row.liveCalls};write();console.log(tag,row.space,row.actions,row.error??'',row.ms,tokens());}

