// Explicit, metered live run. Only a new synthetic requirements project is submitted.
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
if(!process.argv.includes('--live'))throw Error('Provide --live to request a model response');
const {options}=readStudioConfig({overrides:{dataDir:'data/studio-practices',port:0},env:{...process.env,AISEP_REQUIREMENTS_MAX_CALLS:'2'}});
const app=await startServer(options);
const request='做一个画室委托看板，记录作品名称、委托人和交稿日期，三列依次为待画、绘制中、已交稿。允许编辑，禁止删除，不要拖动，用下拉框更改状态。';
try {
 if(!app.modelConfigured)throw Error('No local model selected');
 async function submit(url,body){const r=await fetch(app.baseUrl+url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(r.status+' '+(data.error?.code??data.code??''));return data;}
 const {project}=await submit('/api/projects',{title:'画室委托 · 用户规则优先'});
 const id=project.id;
 await submit(`/api/projects/${id}/requirement-space/conversation`,{requestId:'studio-practices-new',intent:'requirements',quickPrototype:true,text:request,materials:[]});
 const dir=app.store.projectDir(id);
 const turn=JSON.parse(fs.readFileSync(path.join(dir,'dsl','requirement-space','conversation.json'))).turns.at(-1);
 const receipt={request,id,status:turn.status,meta:turn.result?.meta,hash:turn.result?.draftHash,sourceBundleHash:turn.sourceBundleHash,engineeringRuns:app.store.listRuns(id).filter(run=>run.scope!=='requirements_candidate_only').length};
 console.log(JSON.stringify(receipt));fs.writeFileSync(new URL(`live-${id}.json`,import.meta.url),JSON.stringify(receipt,null,2)+'\n');
}finally{await app.close()}
