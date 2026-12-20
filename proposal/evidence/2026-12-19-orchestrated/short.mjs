// Real, bounded HTTP comparison. Public synthetic projects only. Run from the AISEP root.
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';import assert from 'node:assert/strict';
const [revision,group,mode,...ids]=process.argv.slice(2);assert.ok(['before','current','frozen'].includes(revision)&&/^[a-z0-9-]+$/.test(group)&&['full','unified','open','natural'].includes(mode));
const home=resolve('tmp/orchestrated-1219'),root=revision==='current'?resolve('code'):join(home,revision,'code'),load=f=>import(pathToFileURL(join(root,f)).href);
const {readStudioConfig}=await load('studio-config.mjs'),{createModelClient,resolveModelConfig}=await load('agent-v1/server/model.mjs'),{startServer}=await load('agent-v1/server/index.mjs'),{readSpaceRecord}=await load('agent-v1/server/requirements/space/space-store.mjs');
const d=import.meta.dirname,all=JSON.parse(readFileSync(join(d,'cases.json'),'utf8').replace(/^\uFEFF/,'')),cfg=readStudioConfig({root:resolve('code')}),config=resolveModelConfig(cfg.options.env),client=createModelClient(config,{maxRetries:0});assert.equal(config.model,'deepseek-flash');
const limits={timeoutMs:210000,maxCalls:10,maxTotalTokens:320000};
async function run(id){
 const item=all[id];assert.ok(item);const text=mode==='natural'?item.text:[item.text,item.facts].filter(Boolean).join('\n');const name=`${group}-${mode}-${id}`,dest=join(d,name+'.json');const dataRoot=join(home,'trials',name);assert(!existsSync(dataRoot));mkdirSync(dataRoot,{recursive:true});
 const row={shortcutOnly:true,clientCap:3,revision,id,mode,text,started:new Date().toISOString(),model:config.model,effort:'high',limits,calls:[],turns:[]};const save=()=>writeFileSync(dest,JSON.stringify(row,null,2)+'\n');writeFileSync(dest,'{}',{flag:'wx'});let began,deadline;const totals=()=>row.calls.reduce((n,c)=>n+(c.tokens||0),0);
 const wrapper={defaultSelection:{provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'},async chat(messages,tools,opts={}){
  if(row.calls.length>=3||totals()>=limits.maxTotalTokens||Date.now()>=deadline){row.exhausted=true;throw Error('Experiment budget');}
  if(!String(messages[0]?.content).match(/^(Design the smallest|Return one JSON object|Repair one invalid)/i)){row.fullHandoff=true;throw Error('End of shortcut evaluation');}const t=Date.now(),call={n:row.calls.length+1,hash:createHash('sha256').update(JSON.stringify(messages)).digest('hex'),length:JSON.stringify(messages).length,tag:opts.logicalCallId??null,kind:String(messages[0]?.content).slice(0,85)};row.calls.push(call);save();
  try{const reply=await client.chat(messages,tools,{...opts,model:config.model,reasoningEffort:'high',requestTimeoutMs:Math.min(opts.requestTimeoutMs??210000,Math.max(1,deadline-t))});call.tokens=reply.usage?.total_tokens??null;call.content=reply.content;return reply;}
  catch(e){call.error=e.code??e.name;throw e}finally{call.ms=Date.now()-t;save();console.log(name,'request',call.n,call.ms,call.tokens??call.error);}
 }};
 const app=await startServer({...cfg.options,dataRoot,port:0,modelClient:wrapper,enableTitleGeneration:false,unifiedIntake:true,openDecisions:['open','natural'].includes(mode),requirementsWorkflow:{...cfg.options.requirementsWorkflow,mode:'workflow-v3',limits}});
 try{const req=async (path,body)=>{const r=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(230000)}:{});const json=await r.json();if(!r.ok){row.failure={http:r.status,error:json.error?.code??json.code??String(json.error).slice(0,150),message:String(json.message??'').slice(0,300)};throw Error('HTTP failed');}return json};
 const pid=(await req('/api/projects',{title:'公开开发题'})).project.id,base='/api/projects/'+pid+'/requirement-space';row.pid=pid;began=Date.now();deadline=began+limits.timeoutMs;
 const submit=async body=>{const {turn}=await req(base+'/conversation',body);const q=turn.result?.intake?.questions;row.turns.push({status:turn.status,method:turn.result?.review?.method,prompt:turn.result?.meta?.promptVersion,questions:q?.map(z=>z.text),error:turn.error?.code??turn.result?.code,keys:Object.keys(turn.result??{}),ms:Date.now()-began});save();return turn};
 let turn=await submit({requestId:'first.public',intent:'requirements',...(mode==='full'?{}:{quickPrototype:true}),text});
 if(mode==='natural'&&turn.result?.intake?.questions?.length){const {questions,hash}=turn.result.intake;row.answer=item.facts;turn=await submit({intent:'confirm-intake',requestId:'answer.public',intakeRequestId:turn.requestId,intakeHash:hash,answers:questions.map(q=>({questionId:q.id,text:item.facts}))});}
 if(turn.status==='prototype'){
  const space=readSpaceRecord(app.store.projectDir(pid)).space;row.actions=space.base.model.actions.map(a=>[a.id,a.name]);row.space=space.id;
  const trial=await req(base+'/trials');row.surface=trial.surface?.plan?.kind;row.roles=trial.roles?.map(r=>r.name);row.businessCheck=trial.businessCheck?.status??null;
 }
 }catch(e){row.error=e.name+':'+e.message.slice(0,160)}finally{await app.close();row.ms=Date.now()-began;row.knownTokens=totals();save();console.log(name,row.turns.map(t=>t.status),row.actions,row.error??'',row.ms,totals());}
}
for(const id of ids)await run(id);


