// Test-only, isolated state transition, not a user decision or an approval.
import {load,save,temp} from './common.mjs';import assert from 'node:assert/strict';import {join} from 'node:path';import {cpSync,existsSync} from 'node:fs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const tag=process.argv[2],dataRoot=join(temp,tag),pid=load('final-http').projects[0].pid,old='../2026-12-19-new-task/';
assert(!existsSync(dataRoot));cpSync(join(temp,'final-http'),dataRoot,{recursive:true});
const result={simulated:true,actualUserDecision:false,liveCalls:0,archiveCalls:0};
const modelClient={defaultSelection:{},async chat(messages){assert.equal(++result.archiveCalls,1);assert(messages[0].content.startsWith('Revise an existing'));return {content:load(old+'free-tests').calls[0].content};}};
const open=()=>startServer({port:0,dataRoot,loadEnv:false,env:{},modelClient,enableTitleGeneration:false,engine:'v2',canonicalNarrative:true,narrativeGate:'advisory',unifiedIntake:true,requirementsWorkflow:{mode:'workflow-v3'}});
let app=await open();const get=async (path,body)=>{const r=await fetch(app.baseUrl+'/api/projects/'+pid+'/requirement-space/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await r.json();assert(r.ok,JSON.stringify(data).slice(0,500));return data};
try{
 const original=await get('trials'),{hash,revision}=original.working;const params={text:load(old+'sealed').item.change,working:{hash,revision}};
 const preview=await get('linked-display',{mode:'preview',...params});assert.equal(preview.checks.businessStatus,'passed');
 result.before=original.businessCheck;result.preview=(await get('trials?side=new&comparison='+preview.comparison)).businessCheck;
 await get('linked-display',{mode:'adopt',requestId:'fixture.evolution',receipt:preview.receipt,...params});
 const after=await get('trials');result.after=after.businessCheck;assert.notEqual(after.working.hash,hash);assert.equal(after.worldHash,original.worldHash);
 assert.equal(result.after.status,'passed');assert.equal(result.after.checks.find(c=>c.path==='calendarHistory')?.probes.completed,'retained');
 await app.close();app=await open();assert.deepEqual((await get('trials')).businessCheck,result.after);result.restored=true;
}catch(e){result.error=e.message.slice(0,800);throw e}finally{await app.close();save(tag,result);console.log(result.after?.checks,result.restored)}
