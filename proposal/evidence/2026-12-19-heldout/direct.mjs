import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';import {createDeepSeekAdapter} from '../../../tmp/loop19/heldout-product/code/agent-v1/server/harness/deepseek-adapter.mjs';
import {sdk,rules,follow,hash,line,file,now,data} from './base.mjs';
export async function direct(r,ask){
 const w=path.join(data,'direct',r.run),workspaceDir=path.join(w,'work'),homeDir=path.join(w,'home');fs.mkdirSync(homeDir,{recursive:true});
 if(r.from){fs.cpSync(path.join(data,'direct',r.from,'work'),workspaceDir,{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')})}else fs.mkdirSync(workspaceDir);
 const prompt=r.prompt+'\n'+(r.from?follow:rules);const controller=new AbortController(),limit=r.limit;const conf=sdk(limit.ms+430000);const a=createDeepSeekAdapter(conf);const start=Date.parse(r.at);r.toolCalls=0;r.model=conf.model;r.effort=conf.reasoningEffort;
 const check=()=>{if(r.requests.length>limit.calls||r.requests.reduce((n,q)=>n+(q.total??0),0)>=limit.tokens||Date.now()-start-r.wait>=limit.ms){r.cut=true;controller.abort()}};const timer=setInterval(check,750);
 try{const result=await a.run({sessionId:randomUUID(),workspaceDir,homeDir,prompt,signal:controller.signal,onEvent(evt){const ev=evt.params?.event;if(ev?.type==='tool/call')r.toolCalls++;if(ev?.type!=='assistant/message')return;
 const u=ev.data.usage??{},input=u.prompt_tokens??u.input_tokens??u.inputTokens,output=u.completion_tokens??u.output_tokens??u.outputTokens,total=u.total_tokens??u.totalTokens??(Number.isFinite(input)&&Number.isFinite(output)?input+output:null);
 const row={at:now(),input,output,total,usage:u,tools:r.toolCalls,model:ev.data.message?.model??conf.model};r.requests.push(row);line('live/'+r.run+'.jsonl',row);check()},
 onQuestion:async(q,{signal})=>{if(r.rounds.length||q.questions.length>4){r.cut=true;controller.abort();throw Error('clarification limit');}const answers=await ask(q.questions.map(i=>({text:i.question,options:i.options?.map(o=>o.label)})),signal);return {answers:q.questions.map((i,j)=>({id:i.id,selected:[],custom:answers[j]}))}}});
 r.finish=result.finishReason;r.termination=result.terminationConfirmed;r.final=result.finalResponse;
 }catch(e){r.error=e.code??e.name;r.termination=e.terminationConfirmed}finally{clearInterval(timer);r.files=fs.readdirSync(workspaceDir);const index=path.join(workspaceDir,'index.html');if(fs.existsSync(index)&&fs.lstatSync(index).isFile()){r.html=hash(index);fs.mkdirSync(file('artifacts'),{recursive:true});fs.copyFileSync(index,file('artifacts',r.run+'.html'),fs.constants.COPYFILE_EXCL)}}
}
