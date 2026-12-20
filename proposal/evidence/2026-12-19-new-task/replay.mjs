// Offline replay: the only model responses available are the two frozen messages.
import {load,save,temp,hash} from './common.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const [tag='ready',source='choose-fact',revision='after']=process.argv.slice(2);
const info=load(source),{model,reasoningEffort,mode,type}=info;
const dataRoot=join(temp,'trials',tag);mkdirSync(dataRoot);
const row={tag,replayOf:source,revision:load(revision).revision,mode,type,model,reasoningEffort,liveCalls:0,turns:[],calls:[]};
const modelClient={defaultSelection:{provider:'deepseek-official',model,reasoningEffort},async chat(messages){
 const response=info.calls[row.calls.length];assert(response?.content,'unexpected request');
 row.calls.push({hash:hash(JSON.stringify(messages)),content:response.content,sourceHash:response.hash});return {content:response.content};
}};
const app=await startServer({port:0,dataRoot,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true,openDecisions:mode==='open'});
try{
 const request=async(path,body)=>{const r=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const json=await r.json();assert(r.ok,JSON.stringify(json).slice(0,600));return json};
 row.pid=(await request('/api/projects',{title:'手工皂晾晒管理'})).project.id;
 const root='/api/projects/'+row.pid+'/requirement-space';
 let turn;
 for(const original of info.turns){
   const body=structuredClone(original.body);
   if(body.intent==='confirm-intake'){
     const {intake}=turn.result;assert.deepEqual(intake.questions,info.turns[0].questions);
     body.intakeHash=intake.hash;body.intakeRequestId=turn.requestId;
   }
   ({turn}=await request(root+'/conversation',body));
   row.turns.push({status:turn.status,body,questions:turn.result?.intake?.questions,prompt:turn.result?.meta?.promptVersion});
   assert.equal(turn.status,original.status);
 }
 assert.equal(turn.status,'prototype');assert.equal(row.calls.length,2);
 const t=await request(root+'/trials');assert.equal(t.flowCheck.status,'passed');assert.equal(t.businessRules.find(r=>r.kind==='calendarGate')?.offset,type==='option'?29:27);
 save(tag+'-trial',t);row.ok=true;
}finally{await app.close();save(tag,row);console.log(row.pid,row.turns.map(t=>t.status),row.ok,row.calls.map(c=>c.hash===c.sourceHash))}
