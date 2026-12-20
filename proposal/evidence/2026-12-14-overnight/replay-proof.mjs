// No provider is configured. Replay only the archived answer for the same frozen text.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {postStudioTurn} from '../../../code/experiments/requirement-trace/studio-request.mjs';
import {code,dir,read,digest} from './meter.mjs';
const original=read('proof-first'),input=read('transfer').proof;
assert.equal(original.request,input.request);
const answer=JSON.parse(fs.readFileSync(path.join(dir,'proof-first-answers.jsonl'),'utf8').trim()).text;
const file=path.join(dir,'proof-replay.json');assert.ok(!fs.existsSync(file));
const {options}=readStudioConfig({overrides:{dataDir:path.join(code,'data/studio-overnight'),port:0},env:{}});
let calls=0;
const app=await startServer({...options,loadEnv:false,enableTitleGeneration:false,modelClient:{defaultSelection:{},async chat(messages){assert.equal(++calls,1);assert.equal(messages.at(-1).content,input.request);return {content:answer}}}});
try{
 const post=(url,body)=>postStudioTurn(app.baseUrl,url,body,30000);
 const {project}=await post('/api/projects',{title:'Proof approvals · local replay'});
 const url=`/api/projects/${project.id}/requirement-space`;
 const {turn}=await post(url+'/conversation',{intent:'requirements',requestId:'proof-archived-compiler',quickPrototype:true,text:input.request,materials:[]});
 assert.equal(turn.status,'prototype');assert.equal(calls,1);
 const trial=await(await fetch(app.baseUrl+url+'/trials')).json();assert.equal(trial.history.length,0);
 const record={run:'proof-replay',key:'proof',request:input.request,id:project.id,source:original.id,sourceRun:original.run,sourceHash:digest(answer),status:turn.status,origin:'archived answer, recompiled via native intake',paidCalls:0,archivedAnswers:calls,working:trial.working};
 fs.writeFileSync(file,JSON.stringify(record,null,2)+'\n',{flag:'wx'});console.log(project.id,turn.status);
}finally{await app.close();}
