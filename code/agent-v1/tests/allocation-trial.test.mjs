import {validateNewRecurringQuestions} from '../server/requirements/space/hci/recurring-clarification.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

// The model supplies a design only. The real compiler, gate, query and commands run on a temporary project.
async function setup(t,text,allocation){
  const workflow=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({allocation})})},prepareIntake:async()=>({fallback:true})},{});
  const intake=await workflow.prepareIntake({text});
  assert.equal(intake.fallback,undefined,'the requested resource operation should compile');
  const built=await workflow.draft({text,sourceBundle:{userMessages:[text]}});
  assert.ok(built.validation.ok);
  const {space}=compileDraft(built.draft),dir=createTempDir('allocation-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir);
  const op=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body});};
  op({kind:'role',roleId:'role.owner'});
  const run=(name,values)=>op({kind:'command',actionId:'action.allocation.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
  function deny(name,row){const before=read(),after=run(name,row);assert.equal(after.last.status,'denied');assert.equal(before.worldHash,after.worldHash);}
  function save(row){const result=run('reserve',row);assert.equal(result.last.status,'allowed');return result;}
  return {dir,space,read,run,save,deny};
}
const grid={kind:'grid',title:'工位预留',resource:'工位',subject:'同事',groups:['上午','下午'],rows:2,columns:4,release:true};
test('a cell belongs to one group, release only by live identity and preserve the adjacent occupied position',async t=>{
  const {read,run,save,deny}=await setup(t,'工位图上点位置给同事留位，上午和下午分别登记，可撤销。',grid);
  const a={id:'s1',group:'上午',row:1,column:2,subject:'夏'},b={...a,id:'s2',row:2};
  save(a);save(b);deny('reserve',{...a,id:'s3',subject:'陆'});deny('reserve',{...a,id:'s4',row:3});deny('reserve',{...a,id:'s5',group:'未开放'});
  save({...a,id:'s6',group:'下午',subject:'陆'});assert.equal(run('release',{id:'s1'}).last.status,'allowed');deny('release',{id:'s1'});
  save({...a,id:'s7',subject:'吴'});
  assert.deepEqual(read().surface.rows.map(r=>[r.id,r.subject,r.cancelled]),[['s1','夏',true],['s2','夏',false],['s6','陆',false],['s7','吴',false]]);
});
test('either reserved resource blocks an intersecting time, touching endpoints and different days stay free',async t=>{
  const {read,run,save,deny}=await setup(t,'实验课预约，讲师或者教室都不能排重，允许取消。',{kind:'interval',title:'实验课预约',resource:'讲师',secondary:'教室',release:true});
  const a={id:'a',group:'2026-12-11',resource:'甲',secondary:'1号',start:600,end:660};
  save(a);save({...a,id:'b',resource:'乙',secondary:'2号'});save({...a,id:'c',start:660,end:720});
  deny('reserve',{...a,id:'d',secondary:'3号',start:630});deny('reserve',{...a,id:'e',resource:'丙',start:630});
  deny('reserve',{...a,id:'f',start:720,end:720});save({...a,id:'g',group:'2026-12-12'});
  run('release',{id:'a'});save({...a,id:'h',resource:'丙'});assert.equal(read().surface.rows.filter(r=>!r.cancelled).length,4);
});
test('bounded media intervals can overlap but cannot exceed the selected source',async t=>{
  const {read,save,deny}=await setup(t,'为音频选取可重叠片段，点击试听。',{kind:'clip',title:'听写片段',resource:'录音',subject:'片段名'});
  const a={id:'x',group:'recording-1',subject:'A',start:2000,end:6000,limit:20000};save(a);save({...a,id:'y',subject:'B',start:5000,end:9000});
  deny('reserve',{...a,id:'z',end:20001});deny('reserve',{...a,id:'zz',start:-1});deny('reserve',{...a,id:'zzz',start:6000});
  assert.deepEqual(read().surface.rows.map(r=>[r.start,r.end]),[[2000,6000],[5000,9000]]);
});

test('a missing layout asks once, uses the answer from that question, and keeps both user messages',async()=>{
  const text='我想点工位图上的位置给同事留座。',reply='先开上午，两排每排四个工位，可以取消。';
  let calls=0;const modelClient={chat:async messages=>{calls++;return {content:JSON.stringify({allocation:calls===1?{kind:'grid',title:'共享空间',resource:'工位',subject:'同事'}:{...grid,groups:['上午']}})};}};
  const wrap=()=>withUnifiedIntake({modelClient,prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})},{});
  const intake=await wrap().prepareIntake({text});assert.equal(intake.questions?.length,1);const [q]=validateNewRecurringQuestions(intake.questions,text);
  const userMessages=[{id:'source.user.1',text},{id:'source.user.intakeAnswers',text:reply}];
  const sourceBundle={userMessages,knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:userMessages[1].id,entries:[{questionId:q.id}]}}]};
  const draft=await wrap().draft({text:text+'\n'+reply,sourceBundle});assert.ok(draft.validation?.ok);assert.equal(calls,2);
  assert.equal(draft.draft.presentation.surface.rows,2);assert.equal(draft.draft.presentation.surface.columns,4);
  const other=structuredClone(sourceBundle);other.knowledge[0].applicability.entries[0].questionId='foreign';
  assert.ok((await wrap().draft({text:text+'\n'+reply,sourceBundle:other})).fallback);assert.equal(calls,2);
});

async function preview(t,ctx,text,reply){
  const {changeSurface}=await import('../server/core/surface-change.mjs');
  const {revision,hash}=ctx.read().working,working={revision,hash},projectId='trial',before=ctx.read().worldHash;
  const result=await changeSurface(ctx.dir,{mode:'preview',working,text},{projectId,modelClient:{chat:async()=>({content:JSON.stringify(reply)})}});
  assert.equal(ctx.read().worldHash,before);assert.equal(ctx.read().working.hash,hash);
  const adopt=(actual=text)=>changeSurface(ctx.dir,{mode:'adopt',working,text:actual,receipt:result.receipt,requestId:'apply.'+randomUUID()},{projectId});
  return {result,adopt,before};
}
test('an added session changes the guard only after adoption and never releases a previously occupied seat',async t=>{
  const ctx=await setup(t,'工位图选位置、可取消。',grid);const row={id:'one',group:'上午',row:2,column:3,subject:'小林'};ctx.save(row);
  const added={...row,id:'other',group:'晚场',subject:'小李'};ctx.deny('reserve',added);
  const change=await preview(t,ctx,'再加一个晚场。',{group:'晚场'});await assert.rejects(change.adopt('改成另一件事'));await change.adopt();assert.equal(ctx.read().worldHash,change.before);
  ctx.save(added);ctx.deny('reserve',{...row,id:'dup'});assert.deepEqual(ctx.read().surface.rows.map(r=>r.subject),['小林','小李']);
});
test('a release action can be added to an existing schedule. A stale review cannot change history',async t=>{
  const ctx=await setup(t,'给场馆分配时间，避免排重。',{kind:'interval',title:'场馆排期',resource:'运动场'});
  const row={id:'one',group:'2026-12-11',resource:'一号',start:600,end:660};ctx.save(row);
  const change=await preview(t,ctx,'取消预约后可以再用，保留历史。',{release:true});ctx.save({...row,id:'two',start:660,end:720});await assert.rejects(change.adopt());
  const updated=await preview(t,ctx,'取消预约后可以再用，保留历史。',{release:true});await updated.adopt();
  ctx.run('release',{id:'one'});ctx.save({...row,id:'three'});assert.deepEqual(ctx.read().surface.rows.map(r=>r.cancelled),[true,false,false]);
});
test('duration uses the union, does not reorder the input and does not combine media across sources',async t=>{
  const {coveredDuration}=await import('../ui/studio/allocation-view.js');const ctx=await setup(t,'点击试听片段。',{kind:'clip',title:'片段',resource:'录音',subject:'片段名'});
  const a={id:'x',group:'recording-1',subject:'A',start:2000,end:6000,limit:20000};ctx.save(a);ctx.save({...a,id:'y',start:5000,end:9000});ctx.save({...a,id:'z',group:'recording-2'});
  const change=await preview(t,ctx,'看看去重后时长。',{union:true});await change.adopt();assert.equal(ctx.read().worldHash,change.before);
  const {plan,rows}=ctx.read().surface;assert.ok(plan.union);assert.equal(coveredDuration(rows.filter(r=>r.group===a.group)),7000);assert.equal(rows.length,3);
});

const seating={...grid,title:'座位安排',resource:'座位',subject:'学生',swap:true,locking:true};
const seatText='两排四列的座位图，学生能互换位置，可以锁定单个座位，锁住不能调换。';
test('exchange distinct occupants atomically, refuse stale, cross-session and locked positions, then move to a vacancy',async t=>{
 const {read,run,save,deny}=await setup(t,seatText,seating);
 const a={id:'left',group:'上午',row:1,column:1,subject:'李'},b={...a,id:'right',row:2,column:3,subject:'林'};
 save(a);save(b);save({...a,id:'other',group:'下午'});
 const pair={id:'left',other:'right',row:1,column:1,toRow:2,toColumn:3};
 const locations=()=>read().surface.rows.map(x=>[x.id,x.row,x.column,x.locked]);
 const operate=(op,values)=>assert.equal(run(op,values).last.status,'allowed',op);
 deny('swap',{...pair,other:'other',toRow:1,toColumn:1});deny('swap',{...pair,other:'left',toRow:1,toColumn:1});
 deny('swap',{...pair,other:'absent'});deny('move',{id:'left',row:1,column:1,toRow:2,toColumn:3});
 operate('swap',pair);deny('swap',pair);
 assert.deepEqual(locations(),[['left',2,3,false],['right',1,1,false],['other',1,1,false]]);
 const right={id:'right',row:1,column:1};operate('lock',right);deny('lock',right);deny('release',right);
 const back={...pair,id:'right',other:'left'};deny('swap',back);deny('swap',{...pair,row:2,column:3,toRow:1,toColumn:1});
 const move={...right,toRow:2,toColumn:2};deny('move',move);operate('unlock',right);deny('unlock',right);
 deny('move',{...move,toRow:0});deny('move',{...move,toColumn:5});operate('move',move);
 deny('lock',right);deny('move',move);deny('release',right);operate('release',{id:'left',row:2,column:3});
 deny('move',{id:'left',row:2,column:3,toRow:1,toColumn:1});
 assert.equal(read().surface.rows[1].column,2);
});
test('changing the viewing direction keeps a locked position and both occupant identities intact',async t=>{
 const ctx=await setup(t,seatText,seating);ctx.save({id:'x',group:'上午',row:2,column:2,subject:'林'});
 ctx.run('lock',{id:'x',row:2,column:2});const old=ctx.read();
 const change=await preview(t,ctx,'加一个视角切换，可以旋转一百八十度，切回来复原。',{reverseView:true});
 assert.equal(ctx.read().surface.plan.reverseView,undefined);await change.adopt();assert.equal(ctx.read().worldHash,old.worldHash);
 assert.equal(ctx.read().surface.plan.reverseView,true);assert.deepEqual(ctx.read().surface.rows,old.surface.rows);
});
test('a grid may not silently lose exchange, a lock, or an extra condition',async()=>{
 const {compileAllocation}=await import('../server/core/allocation-draft.mjs');
 for(const [source,design] of [[seatText,grid],[seatText,{...grid,swap:true}],['只能同排互换，可以锁定座位',seating],['互换座位须经过老师批准，支持锁定',seating]])assert.throws(()=>compileAllocation(source,design));
});

test('a simple exchange layout does not need a named session, while different sessions stay distinct',async()=>{
 const {compileAllocation}=await import('../server/core/allocation-draft.mjs');
 const {groups,...plan}=seating;
 assert.equal(compileAllocation(seatText,plan).meta.surface.groups.length,1);
 assert.throws(()=>compileAllocation('座位按上午和下午分开、可以互换和锁定。',plan));
});

test('ordinary wording for locking and swapping works without mixing distinct sessions',async t=>{
 const {groups,...plain}=seating;
 await setup(t,'工位可以互换，分别填写姓名，锁定后不能互换。',plain);
 await setup(t,'Seat swaps and locks in a single room.',plain);
 const {compileAllocation}=await import('../server/core/allocation-draft.mjs');
 assert.throws(()=>compileAllocation('上下午分开，可以互换和锁定。',{...plain,groups:['默认']}));
 assert.throws(()=>compileAllocation('只能同一行互换，可以锁定座位。',plain));
});
test('an opposite view must not reinterpret what is unchanged as a ban on the new orientation',async t=>{
 const ctx=await setup(t,seatText,seating);
 for(const text of ['加对面视角','Opposite view please','180度翻转不要改号'])await preview(t,ctx,text,{reverseView:true});
 for(const text of ['不要对面视角','转90度','Do not add an opposite view'])await assert.rejects(preview(t,ctx,text,{reverseView:true}));
});
test('duration increments are enforced at write time and revisable without rewriting reservations',async t=>{
 const ctx=await setup(t,'排练室按半小时预约，前一场结束时下一场可开始，同一间不能撞时间。',{kind:'interval',title:'排练室预约',resource:'排练室',release:false});
 const a={id:'a',group:'2026-12-21',resource:'甲',start:540,end:570};
 ctx.save(a);ctx.save({...a,id:'b',start:570,end:600});ctx.save({...a,id:'c',resource:'乙'});
 ctx.deny('reserve',{...a,id:'tenMinutes',start:600,end:610});ctx.deny('reserve',{...a,id:'overlap',start:560,end:590});
 const {adopt}=await preview(t,ctx,'改为每 15 分钟一档。',{stepMinutes:15});
 ctx.deny('reserve',{...a,id:'short',start:600,end:615});await adopt();ctx.save({...a,id:'short',start:600,end:615});
 assert.deepEqual(ctx.read().surface.rows.map(r=>r.id),['a','b','c','short']);
});
test('after enabling cancellation the booking rule can still change twice',async t=>{
 const ctx=await setup(t,'会议室预约。',{kind:'interval',title:'会议室预约',resource:'会议室',release:false});
 await (await preview(t,ctx,'可以取消预约。',{release:true})).adopt();
 await (await preview(t,ctx,'改为每30分钟一档。',{stepMinutes:30})).adopt();
 await (await preview(t,ctx,'改为每15分钟一档。',{stepMinutes:15})).adopt();
 const a={id:'a',group:'2026-12-21',resource:'甲',start:540,end:555};ctx.save(a);assert.equal(ctx.run('release',{id:'a'}).last.status,'allowed');
});
test('a gap is enforced in both directions and changing the gap never changes the duration',async t=>{
 const c=await setup(t,'研讨间按30分钟一段预约，每场结束后必须空出 10 分钟。',{kind:'interval',title:'研讨间预约',resource:'研讨间',release:false});
 const reserve=(id,start,resource='A')=>({id,start,end:start+30,group:'2026-12-22',resource});
 c.save(reserve('a',840));c.deny('reserve',reserve('b',870));c.deny('reserve',reserve('c',805));c.save(reserve('d',870,'B'));c.save(reserve('e',800));
 const {adopt}=await preview(t,c,'把必须空出的 10 分钟改成 5 分钟。',{gapMinutes:5});c.deny('reserve',reserve('f',875));await adopt();
 c.deny('reserve',reserve('g',874));c.save(reserve('h',875));assert.equal(c.read().surface.plan.stepMinutes,30);assert.deepEqual(c.read().surface.rows.map(r=>r.id),['a','d','e','h']);
});
test('the understanding includes both independently blocking resources and the gap enforced by the trial',async t=>{
 const {projectUnderstanding}=await import('../ui/studio/trial-guide.js');
 const c=await setup(t,'教室和老师都不能排重，每场结束后必须空出 5 分钟。',{kind:'interval',title:'排课',resource:'教室',secondary:'老师',release:true});
 const a={id:'a',group:'2026-12-19',resource:'301',secondary:'陈老师',start:875,end:905};
 c.save(a);c.deny('reserve',{...a,id:'b',resource:'302',start:909,end:939});
 c.deny('reserve',{...a,id:'c',secondary:'周老师',start:909,end:939});
 c.save({...a,id:'d',resource:'302',start:910,end:940});
 const trial=c.read();
 for(const locale of ['zh-CN','en']){
   const summary=projectUnderstanding(trial,trial.working,{locale});
   const rule=summary.rows.find(r=>r.key==='reserve');
   assert.match(rule.label+' '+rule.text,/教室/);assert.match(rule.label+' '+rule.text,/老师/);
   assert.match(rule.text,/5/);assert.doesNotMatch(rule.text,/陈老师|周老师|301/);
 }
});
test('finite resources and duration changes keep the previous appointment intact',async t=>{
 const c=await setup(t,'有3台设备，按45分钟一段预约。',{kind:'interval',title:'设备预约',resource:'设备',capacity:3,release:false});
 const a={id:'a',group:'2026-12-22',resource:'1',start:840,end:885};c.save(a);c.deny('reserve',{...a,resource:'4',id:'b'});
 await (await preview(t,c,'把每段从 45 分钟改成 30 分钟。',{stepMinutes:30})).adopt();
 c.save({...a,id:'c',start:885,end:915});assert.equal(c.read().surface.rows[0].end,885);
});
