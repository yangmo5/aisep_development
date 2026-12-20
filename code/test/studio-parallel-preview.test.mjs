import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createProjectSession} from '../agent-v1/ui/shared/project-session.js';
function setup(t){
 const id='run',inputHash='e'.repeat(64),developmentInputHash='f'.repeat(64),projectId='one';
 const queue=[],requests=[],storage=new Map();let stream,refuse=false,active=true;
 const pin={businessVersion:'V2',inputHash,developmentInputHash,packageIdentity:{source:'confirmed-space-release'}};
 const start={type:'run_started',projectId,runId:id,seq:1,payload:pin};
 const session=createProjectSession({shouldInspectBuild:()=>false,schedule:fn=>queue.push(fn),cancel:()=>{},
  storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  createStream:opts=>{stream=opts;return {open(){},close(){}};},api:async(url,options)=>{
   requests.push([url,options?.method]);if(url.includes('/trajectory'))return {events:url.includes('/one/')?[start]:[]};
   if(refuse)throw Error('Offline');
   return {schema:'aisep-project-lifecycle/1',projectId:url.includes('/one/')?projectId:'two',interactionPhase:'development',
     execution:{busy:active,activeRun:active?{id,status:'running',inputHash,developmentInputHash}:null},development:{current:true,inputHash},permittedActions:{}};
  }});
 t.after(()=>session.destroy());
 return {session,requests,queue,get stream(){return stream;},stop(fail=false){active=false;refuse=fail;stream.onEvent({type:'run_finished',runId:id,projectId,seq:3,payload:{status:'completed'}});},online(){refuse=false;}};
}
test('an active build allows a saved discussion on reload but cannot be treated as approval for a new run',async t=>{
 const f=setup(t),s=f.session;await s.setProject('one');assert.equal(s.snapshot().previewSource.version,'V2');
 assert.equal(s.snapshot().lifecycle,null);assert.equal(f.requests.length,1);
 s.setInteractionPhase('requirements');await s.startDevelopment();assert.ok(!f.requests.some(([,method])=>method==='POST'));
 assert.equal(s.snapshot().previewSource?.version,'V2');assert.equal(s.snapshot().interactionPhase,'requirements');
 f.stream.onEvent({projectId:'one',runId:'older',type:'run_finished',seq:2,payload:{status:'stopped'}});assert.equal(s.snapshot().previewSource.version,'V2');
 f.stop();await f.queue.pop()();assert.equal(s.snapshot().previewSource,null);assert.equal(s.snapshot().interactionPhase,'requirements');
 await s.setProject('two');assert.equal(s.snapshot().previewSource,null);assert.equal(s.snapshot().interactionPhase,'development');
});
test('lost lifecycle after completion never looks like an active build and can be refreshed without starting again',async t=>{
 const f=setup(t),s=f.session;await s.setProject('one');s.setInteractionPhase('requirements');f.stop(true);await f.queue.pop()();
 assert.equal(s.snapshot().previewSource?.syncing,true);assert.equal(s.snapshot().error.action,'load');
 f.online();await s.load();assert.equal(s.snapshot().previewSource,null);assert.equal(s.snapshot().interactionPhase,'requirements');
 assert.ok(!f.requests.some(([,method])=>method==='POST'));
});
