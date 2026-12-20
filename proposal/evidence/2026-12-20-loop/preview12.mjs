// Isolated trial and change experiment. No adoption, no permanent action. Only model call permitted inside preview.
import {verify} from './verify.mjs';
import {load,save,temp,hash,limits,model,reasoningEffort,client} from './common.mjs';
import {cpSync,existsSync,mkdirSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
export async function previewTest(init,run){
 const [tag,source,snapshot,archive='live',collection='change-cases',testKey='']=process.argv.slice(2);for(const n of [tag,source])assert.match(n,/^[\w-]+$/);
 const prior=load(source),pid=prior.pid;assert.equal(prior.revision,verify(snapshot));assert.match(pid,/^p_\w+$/);const item=load(collection).items.find(i=>i.key===(testKey||prior.key));assert(item);const dataRoot=join(temp,'checks',tag);assert(!existsSync(dataRoot));mkdirSync(dataRoot,{recursive:true});cpSync(join(temp,'trials',source,'projects',pid),join(dataRoot,'projects',pid),{recursive:true});
 const r={tag,source,pid,archive,model,reasoningEffort,limits,key:item.key,revision:load(snapshot).revision,started:new Date().toISOString(),calls:[],liveCalls:0,unexpected:0,approved:false,steps:[],text:item.change};save(tag,r);const flush=()=>save(tag,r,'w');
 let allow=false,deadline;const api=archive==='live'?client():null,rec=api?null:load(archive),tokens=()=>r.calls.reduce((n,c)=>n+(c.tokens??0),0);
 const wrapper={defaultSelection:{provider:'deepseek-official',model,reasoningEffort},async chat(messages,tools,opts={}){
  const t=Date.now();if(!allow||r.calls.length>=1||tokens()>=limits.knownTokenStop||t>=deadline){r.unexpected++;throw Error('No model on trial or over budget')}
  const c={n:r.calls.length+1,hash:hash(JSON.stringify(messages)),kind:String(messages[0].content).slice(0,75)};r.calls.push(c);flush();try{
   if(rec){const was=rec.calls[c.n-1];assert(was?.content,'Unexpected extra call');c.sourceHash=was.hash;return {content:c.content=was.content}}
   r.liveCalls++;flush();const out=await api.chat(messages,tools,{...opts,model,reasoningEffort,requestTimeoutMs:Math.min(opts.requestTimeoutMs??limits.maxMillis,Math.max(1,deadline-t))});c.tokens=out.usage?.total_tokens??null;c.content=out.content;return out
  }catch(e){c.error=e.code??e.name;throw e}finally{c.ms=Date.now()-t;flush();console.log(tag,'change',c.ms,c.tokens??c.error??'archive')}
 }};
 const start=()=>startServer({dataRoot,port:0,env:{},loadEnv:false,modelClient:wrapper,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
 let app=await start(),seq=0,trial,side='main';const base='/api/projects/'+pid+'/requirement-space';
 async function req(path,body){const res=await fetch(app.baseUrl+base+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const j=await res.json();if(!res.ok){r.failure={path,status:res.status,detail:JSON.stringify(j).slice(0,620)};throw Error(r.failure.detail)}return j}
 const trialPath=()=>'/trials'+(side==='main'?'':`?comparison=${r.preview.comparison}&side=${side}`);
 const read=async(which=side)=>{side=which;return trial=await req(trialPath())};const rows=(n=0)=>trial.linkedRecords.tables[n].rows;const tables=()=>trial.linkedRecords.tables.map(t=>structuredClone(t.rows));
 const detail=(op,extra={})=>{r.steps.push({op,side,world:trial.worldHash,revision:trial.revision,as:trial.roleId,tables:tables(),rows:structuredClone(rows()),...extra});flush()};
 const update=async body=>trial=await req(trialPath(),{version:trial.version,requestId:'change.'+(++seq),expectedRevision:trial.revision,...body});
 const act=async(name,values,status='allowed')=>{const {worldHash}=trial;const t=await update({kind:'command',actionId:'action.rules.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[`rules.${name}.${k}`,v]))});detail(name,{input:values,result:t.last});assert.equal(t.last?.status,status,JSON.stringify(t.last)?.slice(0,180));if(status==='denied')assert.equal(t.worldHash,worldHash);else assert.notEqual(t.worldHash,worldHash);await read();assert.equal(trial.worldHash,t.worldHash);return t};
 const as=async(n,p=1)=>{await update({kind:'role',roleId:'role.r'+n,...(trial.participants?.length?{participant:p}:{})});await read();detail('role');assert.equal(trial.roleId,'role.r'+n)};
 const ctx={r,rows,act,as,read,detail,current:()=>trial};const summary=()=>({working:trial.working,world:trial.worldHash,business:trial.businessCheck,guide:projectUnderstanding(trial,trial.working,{locale:'zh-CN'}),role:trial.roleId,tables:tables(),rows:structuredClone(rows())});
 try{await read();await init(ctx);r.base=summary();detail('before');const {hash,revision}=trial.working;
  allow=true;deadline=Date.now()+limits.maxMillis;try{r.preview=await req('/linked-display',{mode:'preview',text:item.change,working:{hash,revision}})}finally{allow=false;flush()}
  await read('new');r.start=summary();detail('start');console.log('checks',trial.businessCheck?.checks?.map(c=>[c.path,c.status,c.at,c.reason]));assert.deepEqual(tables(),r.base.tables);
  await read('old');r.old=summary();detail('old');assert.deepEqual(tables(),r.base.tables);console.log('old',rows().length,'base',r.base.rows.length);
  await read('new');await run(ctx);r.end=summary();await app.close();app=await start();await read('new');assert.deepEqual(summary(),r.end);detail('restart');assert.equal(r.unexpected,0);r.ok=true;
 }catch(e){r.error=e.message.slice(0,400);r.ok=false;throw e}finally{try{await read('main');detail('return');r.intact=Boolean(r.base)&&JSON.stringify(summary())===JSON.stringify(r.base);if(r.base)assert.deepEqual(summary(),r.base)}finally{r.knownTokens=tokens();r.finished=new Date().toISOString();flush();await app.close();console.log(tag,r.ok,r.steps.length,'HTTP steps, preview calls:',r.calls.length,'original unchanged:',r.intact)}}
}


