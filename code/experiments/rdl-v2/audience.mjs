// Real signed question from a synthetic run. Only work with fresh copies.
import {cpSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readStudioConfig} from '../../studio-config.mjs';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createModelClient,resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
const root=resolve(import.meta.dirname,'../../..'), ev=join(root,'proposal/evidence/2026-12-20-audience');
const [tag,mode='replay',only='all',from]=process.argv.slice(2);
if(from)assert.match(from,/^[\w-]+$/);assert.ok(['all','review','public','news','watch','reverse','team','handler','quota','brief','personal','specified'].includes(only));assert.match(tag,/^[\w-]+$/); assert.ok(['live','replay'].includes(mode));
const read=file=>JSON.parse(readFileSync(file,'utf8')),cases=read(join(ev,'cases.json'));
const config=readStudioConfig({root:join(root,'code')});
const selected={provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'};
const first5=process.argv[6]==='first5';
const origin=first5?read(join(ev,'first5-brief.json')):read(join(ev,'../2026-12-20-rdl-v2/brief.json'));
if(first5){assert.equal(origin.status,'intake-clarification');assert.equal(only,'public');}
else {assert.equal(origin.text,cases.brief.input);assert.equal(origin.answersSent,0);}
for(const [id,option] of [['review',1],['public',0],['news',2],['watch',null],['reverse',null],['team',1],['handler',0],['quota',null],['brief',null],['personal',null],['specified',null]]){
 if(only==='all'?['quota','brief','personal','specified'].includes(id):id!==only)continue;
 const dir=join(root,'tmp/audience',tag+'-'+id),path=join(ev,tag+'-'+id+'.json');mkdirSync(dir);
 const row={id,mode,selected,simulation:true,approvals:0,calls:0,extraRequests:0,started:new Date().toISOString()};
 const save=(flag='w')=>writeFileSync(path,JSON.stringify(row,null,2)+'\n',{flag});save('wx');
 const client=mode==='live'?createModelClient({...resolveModelConfig(config.options.env),model:selected.model},{maxRetries:0}):null;
 const wrapper={defaultSelection:selected,async chat(messages,tools,opts){
   if(row.calls||tools?.length){row.extraRequests++;throw Error('Single response per turn');}
   row.calls++;row.prompt=createHash('sha256').update(JSON.stringify(messages)).digest('hex');save();
   if(!client){row.source=(from??({watch:'fresh',reverse:'inverse',team:'inverse',handler:'inverse',news:'third'})[id]??'before')+'-'+id+'.json';const original=read(join(ev,row.source));row.samePrompt=original.prompt===row.prompt;return {content:original.content};}
   const res=await client.chat(messages,tools,{...opts,...selected,requestTimeoutMs:120000});
   row.tokens=res.usage?.total_tokens??null;row.observed=res.model??null;row.content=res.content;save();return res;
 }};
 let payload;
 if(option!==null){
  const repair=['team','handler'].includes(id);const base=repair?read(join(ev,'inverse-reverse.json')):origin;
  row.pid=base.pid;const src=join(root,repair?'tmp/audience/inverse-reverse/projects':first5?'tmp/audience/first5-brief/projects':'tmp/rdl-v2/brief/projects',row.pid);
  cpSync(src,join(dir,'projects',row.pid),{recursive:true,errorOnExist:true,force:false});
  const [first]=read(join(src,'dsl/requirement-space/conversation.json')).turns;
  const {hash,questions:[q]}=first.result.intake;if(repair||first5)assert.equal(q.text,base.questions[0]);else assert.deepEqual(q,origin.questions[0]);
  if(first5)row.questionSource='first5-brief.json';
  row.answer=q.options[option].text;
  payload={intent:'confirm-intake',requestId:'exp.answer',intakeRequestId:first.requestId,intakeHash:hash,answers:[{questionId:q.id,text:row.answer}]};
 }else payload={intent:'requirements',text:(id==='quota'?read(join(ev,'holdout.json')):["personal","specified"].includes(id)?read(join(ev,'first-turn.json'))[id]:cases[id]).input,quickPrototype:true,requestId:'exp.start'};
 const app=await startServer({...config.options,newTrialBackend:'rdl-v2',modelClient:wrapper,port:0,dataRoot:dir,enableTitleGeneration:false});
 const start=Date.now();
 try{
  const req=async(path,body)=>{const r=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const j=await r.json();if(!r.ok)throw Error(j.code??j.error?.code??String(r.status));return j};
  row.pid??=(await req('/api/projects',{title:'新项目'})).project.id;
  const base='/api/projects/'+row.pid+'/requirement-space';
  const {turn}=await req(base+'/conversation',payload); row.status=turn.status;row.failure=turn.error?.code??turn.result?.code;row.audit=turn.result?.meta?.coverageAudit;
  row.questions=turn.result?.intake?.questions?.map(q=>q.text);
  if(turn.status==='prototype'){
   const t=await req(base+'/trials');row.space=readSpaceRecord(app.store.projectDir(row.pid)).space.id;
   row.peer=t.contract?.peerCheck;row.roles=t.roles?.map(r=>r.name);row.commands=t.commands.map(c=>c.name);row.access=t.queries?.map(q=>q.access);
  }
 }catch(e){row.error=e.message;process.exitCode=1;}
 finally{row.ms=Date.now()-start;save();await app.close();console.log(id,row.status,row.error??row.failure??'',row.tokens,row.extraRequests,row.peer?.status,row.samePrompt)}
}

