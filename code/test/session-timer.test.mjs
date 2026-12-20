import test from 'node:test';import assert from 'node:assert/strict';
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {canStartTimer,compileTimer} from '../agent-v1/server/core/session-timer.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {validateDraft} from '../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
const text='帮我给练琴计时，暂停停表，继续累计，30 分钟提醒。';
const form={text,quickPrototype:true,intent:'requirements'},reply={title:'练琴计时',seconds:1800};
test('a timer is grounded in active time, foreground only, not a daily sum or a wall-clock reminder',()=>{
 for(const source of [text,'做一个烘焙计时器，暂停时不计入，继续累计，到30分钟提醒一次。','Track practice time, pause and resume, alert at 30 minutes.'])assert.ok(canStartTimer({...form,text:source}));
 for(const source of [text+'每人独立',text+'每隔十分钟重复通知',text+'关闭网页也要提醒',text+'要计费',text+'还需导出 CSV','每30分钟提醒我喝水'])assert.equal(canStartTimer({...form,text:source}),false);
 assert.throws(()=>compileTimer(text,{...reply,seconds:60}));const draft=compileTimer(text,reply);const check=validateDraft(draft,{inputText:text});assert.ok(check.valid,JSON.stringify(check.diagnostics)?.slice(0,520));
});
test('native timer spans midnight, ignores paused time, rejects stale operations, reschedules, cancels and fires once',async t=>{
 const {startServer}=await import('../agent-v1/server/index.mjs');const dataRoot=createTempDir('aisep-timer-');let calls=0;
 const server=await startServer({host:'127.0.0.1',port:0,dataRoot,modelClient:{defaultSelection:{},async chat(){calls++;return {content:JSON.stringify(reply)};}},enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
 t.after(async()=>{await server.close();removeTempDir(dataRoot);});const post=async(url,body)=>{const res=await fetch(server.baseUrl+url,{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}});return res.json();};
 const {project}=await post('/api/projects',{title:'timer'});const {turn}=await post(`/api/projects/${project.id}/requirement-space/conversation`,{...form,requestId:'timer-'+crypto.randomUUID(),materials:[]});assert.equal(turn?.status,'prototype',JSON.stringify(turn?.result)?.slice(0,680));assert.equal(calls,1);
 const dir=server.store.projectDir(project.id);const start=Date.parse('2026-12-15T23:50:00+08:00');let now=start;
 t.mock.method(Date,'now',()=>now);const read=()=>readPrototypeTrial(dir);const act=(key,minute,seconds,status='allowed')=>{now=start+minute*60000;const prior=read();const data=updatePrototypeTrial(dir,{}, {kind:'command',actionId:'action.timer.'+key,requestId:crypto.randomUUID(),roleId:prior.roleId,expectedRevision:prior.revision,version:prior.version,input:seconds==null?{}:{'change.seconds':seconds}});assert.equal(data.last.status,status);if(status==='denied')assert.equal(data.worldHash,prior.worldHash);return data.timer;};
 assert.equal(act('start',0).elapsed,0);act('start',1,null,'denied');assert.equal(act('pause',20).elapsed,1200);assert.equal(act('resume',35).elapsed,1200);act('notify',44,null,'denied');assert.equal(act('notify',45).elapsed,1800);act('notify',45,null,'denied');assert.equal(read().timer.notified,true);
 assert.equal(act('end',46).elapsed,1860);act('start',47);assert.equal(act('change',48,120).target,120);act('cancel',48);act('notify',50,null,'denied');assert.equal(read().timer.enabled,false);assert.equal(calls,1);
});
