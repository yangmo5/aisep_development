// Repeat the Studio checks in disposable projects with the original structured
// model answers. No credentials, paid requests or changes to the saved pilots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {startServer} from '../../agent-v1/server/index.mjs';
import {postStudioTurn} from '../requirement-trace/studio-request.mjs';
const evidence=new URL('../../../proposal/evidence/2026-12-14-live-tools/',import.meta.url);
const lines=name=>fs.readFileSync(new URL(name,evidence),'utf8').trim().split(/\r?\n/u).map(line=>JSON.parse(line));
const runs=[...lines('generation.jsonl'),...lines('print-repeat.jsonl')].filter(item=>item.meta?.collection);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-tools-replay-'));
// Replay the normalized declarations recorded in the project, not the raw model output.
const cases=JSON.parse(fs.readFileSync(new URL('cases.json',evidence),'utf8')).slice(0,3).map(({id,text})=>{
  const run=runs.findLast(item=>item.id===id),answer=structuredClone(run.meta.collection);
  const expression=node=>Array.isArray(node)?[node[0],expression(node[1]),expression(node[2])]:answer.fields.find(f=>f.id===node).label;
  if(answer.calculation)answer.calculation.expression=expression(answer.calculation.expression);
  for(const f of answer.fields)if(f.kind==='money')for(const k of ['min','max'])if(k in f)f[k]/=100;
  return {id,text,answer,draftHash:run.draftHash};
});
const modelClient={defaultSelection:{},async chat(messages,tools){
  const item=cases.find(p=>p.text===messages.at(-1).content);
  assert.ok(item && !tools.length,'Unexpected model request in offline replay');
  return {content:JSON.stringify(item.answer)};
}};
const server=await startServer({dataRoot:root,host:'127.0.0.1',port:0,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,
  canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
try {
  const ids=[];
  for(const id of ['print','board','boxes']) {
    const item=cases.find(p=>p.id===id);
    const {project}=await postStudioTurn(server.baseUrl,'/api/projects',{title:item.answer.title},30000);
    const {turn}=await postStudioTurn(server.baseUrl,`/api/projects/${project.id}/requirement-space/conversation`,{
      requestId:'replay.'+id,text:item.text,quickPrototype:true,intent:'requirements',materials:[]},30000);
    assert.equal(turn.status,'prototype');
    if(item.draftHash)assert.equal(turn.result.draftHash,item.draftHash);
    ids.push(project.id);
    console.log(JSON.stringify({id,mode:'replay',status:turn.status,identicalDraft:item.draftHash?true:null}));
  }
  const port=new URL(server.baseUrl).port;
  for(const [script,...args] of [['accept.py','--studio',port,...ids],['change.py',port,ids[1]]]) {
    const child=spawn(process.env.PYTHON??'python',['-X','utf8',path.join(import.meta.dirname,script),...args],{
      windowsHide:true,stdio:'inherit',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
    const [status]=await once(child,'close');assert.equal(status,0,script+' failed');
  }
} finally {
  await server.close();
  if(path.dirname(root)===path.resolve(os.tmpdir()) && path.basename(root).startsWith('aisep-tools-replay-'))fs.rmSync(root,{recursive:true,force:true});
}
