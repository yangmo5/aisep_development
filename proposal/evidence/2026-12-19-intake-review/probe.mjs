// One public intake. Run explicitly with --live. Do not run a full analysis or create a project.
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {createModelClient,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import {practiceEntries} from '../../../code/agent-v1/server/knowledge/practices.mjs';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {initialIntakeSources,buildInitialIntake,requireInitialIntakeConfirmation} from '../../../code/agent-v1/server/requirements/space/hci/initial-intake.mjs';
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const text='我想做个共享琴房的小工具，能约时间，离开时结账。';
const file=join(import.meta.dirname,'live.json');
const live=process.argv[2]==='--live';assert.ok(live||process.argv[2]==='--replay');
const prior=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;
if(!live)assert.ok(prior);
const out=live?file:process.argv[3];assert.ok(out&&!existsSync(out));
const trace={mode:'open',source:live?'live':'replay',text,calls:[]};const start=Date.now();
let client;
if(live){const config=resolveModelConfig(readStudioConfig().options.env);assert.equal(config.model,'deepseek-flash');trace.model=config.model;trace.effort='high';client=createModelClient(config,{maxRetries:0})}
const ask=async(m,tools,opts)=>{
 const i=trace.calls.length;assert.ok(i<4);const t=Date.now();const step={request:canonicalHash(m),userMessage:m.at(-1).content};trace.calls.push(step);
 try{let reply;if(!live){assert.equal(prior.calls[i].request,step.request);step.replay=true;reply={content:prior.calls[i].content}}else{reply=await client.chat(m,tools,{...opts,reasoningEffort:'high',requestTimeoutMs:120000})}
 step.content=reply.content;step.usage=reply.usage?.total_tokens??null;return reply;
 }finally{step.ms=Date.now()-t;console.log(i+1,step.ms,step.usage,step.content?.slice(0,1100));}
};
async function run(){
 const handoff=p=>({handoff:true,reason:p.shortcut?.reason,retainedText:p.text,packetKeys:Object.keys(p),shortcut:p.shortcut});const api=withUnifiedIntake({modelClient:{chat:ask},prepareIntake:handoff,draft:handoff},{projectId:'public-study',openDecisions:true,deferWorkspaceView:true});
 const knowledgeEntries=practiceEntries(text);const prep=await api.prepareIntake({text,knowledgeEntries,useTemplateDefaults:true});
 if(prep.handoff){trace.handoff=prep;return}
 let request=text,sourceBundle={userMessages:[{id:'source.user.1',text}],knowledge:knowledgeEntries};
 if(prep.questions?.length){
  trace.questions=prep.questions.map(q=>q.text);
  const answer=live?process.argv[3]:prior.answer;
  if(!answer||prep.questions.length!==1){trace.stopped='clarification';return}
  const projectId='public-study',requestId='first.case',payload={text},initialIntake={userMaterials:[]};
  const intake=buildInitialIntake({projectId,requestId,questions:prep.questions,inputHash:canonicalHash(payload),frozenContext:initialIntake});
  const original={text,payload,requestId,initialIntake,status:'intake-clarification',result:{intake}};
  const answers=[{questionId:prep.questions[0].id,text:answer}];requireInitialIntakeConfirmation({original,projectId,hasSpace:false,input:{intakeHash:intake.hash,answers}});
  const s=initialIntakeSources(original,answers);sourceBundle.userMessages.push(...s.userMessages);sourceBundle.knowledge=[...(prep.practiceSelection?.selected??knowledgeEntries),...s.questions];request+='\n'+s.userMessages[0].text;trace.answer=answer;
 }
 const built=await api.draft({text:request,sourceBundle});if(built.handoff){trace.handoff=built;return}
 trace.gate=built.validation.ok;trace.plan=built.meta.surface;trace.actions=built.draft.actions.map(a=>a.id);trace.scenarios=built.draft.scenarios.map(s=>s.name);
}
try{await run()}catch(e){trace.error={name:e.name,code:e.code,status:e.status};process.exitCode=1}finally{trace.ms=Date.now()-start;writeFileSync(out,JSON.stringify(trace,null,2)+'\n',{flag:'wx'});console.log({questions:trace.questions,handoff:trace.handoff,actions:trace.actions,gate:trace.gate,error:trace.error})}

