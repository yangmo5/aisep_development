// Each run creates new projects through the same UI endpoints. Requires a running Studio.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {postStudioTurn} from '../requirement-trace/studio-request.mjs';
const port=Number(process.argv.find(a=>a.startsWith('--port='))?.split('=')[1]);
const only=process.argv.find(a=>a.startsWith('--only='))?.slice(7);
if(!process.argv.includes('--live')||!Number.isSafeInteger(port)||port<1||port>65535)throw Error('Use --live --port=… for a running local Studio. This uses the configured model.');
const base=`http://127.0.0.1:${port}`;
const tasks=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'../../../proposal/evidence/2026-12-14-live-tools/cases.json'),'utf8'));
const titles={print:'印刷报价器',board:'选题看板',boxes:'Packing calculator'};
for (const {id,text} of tasks) {
  if(!titles[id] || (only && only!==id))continue;
  const started=Date.now();
  const {project}=await postStudioTurn(base,'/api/projects',{title:titles[id]},30000);
  console.log(JSON.stringify({id,project:project.id}));
  const path=`/api/projects/${project.id}/requirement-space`;
  const {turn}=await postStudioTurn(base,path+'/conversation',{requestId:`turn.${randomUUID()}`,text,topic:'Project overview',intent:'requirements',materials:[],quickPrototype:true},260000);
  const timeToDraft=Date.now()-started;
  const {meta,code,draftHash,validation}=turn.result;
  let trial;
  if(turn.status==='prototype') {
    const state=await (await fetch(base+path+'/trials')).json();
    const {last,working}=await postStudioTurn(base,path+'/trials',{version:state.version,expectedRevision:state.revision,requestId:randomUUID(),kind:'query',queryId:state.queries[0].id,input:{}},30000);
    trial={working,status:last?.status,count:last?.rows?.length};
  }
  console.log(JSON.stringify({id,project:project.id,status:turn.status,code,timeToDraft,wallMs:Date.now()-started,
    requestId:turn.requestId,draftHash,validation:validation?.ok,meta:meta&&Object.fromEntries(['model','effort','reasoningEffort','promptVersion','usage','calls','elapsedMs','collection'].map(k=>[k,meta[k]])),trial}));
}
