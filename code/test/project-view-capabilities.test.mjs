import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as views from '../agent-v1/server/core/collection-view.mjs';
import {withUnifiedIntake} from '../agent-v1/server/core/unified-intake.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {createPrototypeViewHost} from '../agent-v1/ui/studio/prototype-view-host.js';
const tool={kind:'pulse',title:'节奏练习',steps:4,bpm:120,adjustable:true,loop:true,sound:true,save:true};
const text='四拍练习工具，循环播放并敲响选中的格子，速度可调，保存时能起名字。';
async function intake(t,answer={tool},input=text){
 let calls=0;
 const workflow=withUnifiedIntake({modelClient:{async chat(){calls++;return {content:JSON.stringify(answer)};}},prepareIntake:async()=>({full:true})},{});
 const packet=await workflow.prepareIntake({text:input});assert.equal(calls,1);
 if(packet.full||packet.questions?.length)return null;
 const {draft}=await workflow.draft({text:input,sourceBundle:{userMessages:[input]}});
 const {space}=compileDraft(draft);const dir=createTempDir('pulse-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 let trial=readPrototypeTrial(dir);
 const apply=(name,fields)=>trial=updatePrototypeTrial(dir,{}, {kind:'command',requestId:crypto.randomUUID(),version:trial.version,expectedRevision:trial.revision,
  working:trial.working,roleId:trial.roleId,actionId:`action.interaction.${name}`,input:Object.fromEntries(Object.entries(fields).map(([key,v])=>[name+'.'+key,v]))});
 return {trial,dir,apply,read:()=>readPrototypeTrial(dir)};
}
const scope={projectId:'p',roleId:'role.owner'};
test('custom collection views remain read-only, without a clock or an unbound command',()=>{
 const {declaration}=views.collectionViewContract({...scope,basis:'a',plan:{record:'记录',fields:[{id:'n',label:'名',kind:'text'}],states:[]},request:'目录'});
 assert.deepEqual(declaration.commands,{});assert.deepEqual(declaration.effects,{});
 assert.equal(typeof views.projectViewContract,'function');
});
test('timed controls require an actual trial binding, user and version, with no play command in ephemeral mode',async t=>{
 const result=await intake(t,{tool:{...tool,sound:false,adjustable:false,save:false}},'四格闪灯，每秒走两格，可以选择亮的格子，循环，不发声。');
 assert.ok(result);const {trial,read,apply}=result;
 const get=(data,roleId=scope.roleId)=>views.projectViewContract({...scope,basis:trial.working.hash,roleId,bindings:data});
 const {declaration}=get(trial);
 assert.deepEqual(declaration.commands,{});assert.deepEqual(declaration.queries,{});assert.deepEqual(Object.keys(declaration.effects),['play','stop']);
 assert.equal(trial.surface.plan.sound,false);assert.equal(trial.commands.length,0);
 assert.throws(()=>apply('play',{id:'a',mask:15,bpm:120}));assert.deepEqual(read().surface.rows,[]);
 assert.deepEqual(get(trial,'role.other').declaration.effects,{});
 assert.deepEqual(get({...trial,working:{...trial.working,hash:'another'}}).declaration.effects,{});
});
test('save only persists an explicit new preset with an independent id. Guards enforce tempo, range and duplicate id',async t=>{
 const result=await intake(t);assert.ok(result);const {trial,apply}=result;
 const contract=views.projectViewContract({...scope,basis:trial.working.hash,bindings:trial});
 assert.deepEqual(Object.keys(contract.declaration.queries),['rows']);assert.deepEqual(Object.keys(contract.declaration.commands),['save']);
 const row={id:'a',name:'一组',mask:9,bpm:120};
 assert.deepEqual(apply('save',row).surface.rows,[row]);
 for(const patch of [{mask:16},{mask:-1},{bpm:0},{name:''},{id:'a'}])assert.deepEqual(apply('save',{...row,id:'b',...patch}).surface.rows,[row]);
 const next={...row,id:'b',mask:0,bpm:94};assert.deepEqual(apply('save',next).surface.rows,[row,next]);
 const current={...contract.declaration.scope,version:contract.declaration.version};
 const host=createPrototypeViewHost({declaration:contract.declaration,getContext:()=>current,query:()=>[row,next]});
 assert.deepEqual(await host.query('rows',{}),[row,next]);current.actorId='new';await assert.rejects(host.query('rows',{}),{code:'stale'});
});
test('a passive table plus a promise of playback never substitutes for the requested effect',async t=>{
 const collection={title:'节拍',record:'节奏',states:[],fields:[{label:'名字',kind:'text',required:true}],edit:true,remove:true};
 assert.equal(!!await intake(t,{collection,interaction:'按播放循环敲响每一拍。'}),false);
 for(const changes of [{steps:3.5},{bpm:0},{save:false},{extraCommand:'publish'},{sound:false}])assert.equal(!!await intake(t,{tool:{...tool,...changes}}),false,JSON.stringify(changes));
});
import {createPulseClock} from '../agent-v1/ui/studio/pulse-clock.js';
import {togglePulse,pulseOn} from '../agent-v1/ui/shared/pulse.js';
test('clock schedules against audio time, never runs catch-up bursts, cancels queued beats and stops on lost scope',async()=>{
 let alive=true,clockTick;const events=[];let t=0;
 const ctx={state:'running',get currentTime(){return t;},close(){this.state='closed';}};
 const clock=createPulseClock({plan:{...tool,layout:'grid'},valid:()=>alive,open:()=>ctx,
  ticker:fn=>{clockTick=fn;return ()=>{clockTick=null;};},note:(_,time)=>{const entry={time};events.push(entry);return ()=>entry.cancelled=true;}});
 assert.deepEqual(events,[]);await clock.start({mask:13,bpm:120});assert.equal(events.length,1);
 const base=events[0].time;for(let i=1;i<=146;i++){t=base+i/100;clockTick();}
 assert.deepEqual(events.map(e=>Math.round((e.time-base)*1000)),[0,1000,1500]);
 clock.change({mask:5,bpm:120});assert.equal(events.at(-1).cancelled,true);
 t=base+22.12;clockTick();assert.equal(events.length,3);
 alive=false;clockTick();assert.equal(ctx.state,'closed');assert.equal(clockTick,null);
 const mask=togglePulse(togglePulse(0,45),2);assert.equal(pulseOn(mask,45),true);assert.equal(pulseOn(mask,2),true);assert.equal(pulseOn(mask,3),false);
});
test('audio permission resolving after a stop cannot start a late sequence',async()=>{
 let allow;const before=[];const ctx={state:'suspended',currentTime:0,resume:()=>new Promise(resolve=>allow=resolve),close(){this.state='closed';}};
 const clock=createPulseClock({plan:{...tool,layout:'grid'},valid:()=>true,open:()=>ctx,ticker:()=>before.push('tick'),note:()=>before.push('play')});
 const started=clock.start({mask:13,bpm:120});clock.stop();allow();await started;
 assert.equal(ctx.state,'closed');assert.deepEqual(before,[]);
});
test('distinguish step count from rate, one pass from a loop, silence and no persistence from positive requirements',async t=>{
 const circle={...tool,steps:12,sound:false,save:false,loop:false,adjustable:false,layout:'circle'};
 const description='把 12 盏小灯绕成一圈。我来选哪几盏亮，每秒走 2 格，走完一圈就停，不要声音，也不保存。';
 const accepted=await intake(t,{tool:circle},description);assert.ok(accepted);
 for(const wrong of [{steps:2},{bpm:132},{loop:true},{layout:'grid'},{sound:true},{save:true}]){
   assert.equal(!!await intake(t,{tool:{...circle,...wrong}},description),false,JSON.stringify(wrong));
 }
 const silent={...tool,steps:6,save:false,sound:false};
 const english='I need six flashing steps, 2 steps per second in a loop, silent with no saved presets.';
 assert.ok(await intake(t,{tool:silent},english));
 assert.equal(!!await intake(t,{tool:{...silent,bpm:90}},english),false);
 const example={...tool,steps:8};assert.equal(!!await intake(t,{tool:example}),false);
});
test('user can explicitly request manual save without automatic recording. Extra persistence rules cannot be dropped',async t=>{
 const hand='四拍循环，不自动保存，要我手动起名字保存组合。';
 assert.ok(await intake(t,{tool},hand));assert.equal(!!await intake(t,{tool:{...tool,save:false}},hand),false);
 for(const condition of ['每次自动保存','名字不能重复','允许删除任意组合','能改名','速度限制 60 到 100 BPM'])assert.equal(!!await intake(t,{tool},text+condition),false,condition);
 const {trial}=await intake(t);const data={...trial,commands:[]};
 const grant=views.projectViewContract({...scope,basis:trial.working.hash,bindings:data}).declaration;
 assert.deepEqual(Object.keys(grant.queries),['rows']);assert.deepEqual(grant.commands,{});
});
