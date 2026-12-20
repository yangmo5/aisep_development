import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const field=label=>({label,kind:'text',required:true});
function plan(parent,action,role='成员',manager=role){
 const roles=[...new Set([manager,role])];
 return {title:parent,summary:action,roles,trackAuthor:true,records:[
  {name:parent,read:roles,add:{label:'创建'+parent,roles:[manager]},fields:[field('名称')]},
  {name:action,parent,read:roles,add:{label:action,roles:[role]},fields:action==='投票'?[field('候选人')]:[]},
 ]};
}
async function intake(text,workspace){
 const w=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({workspace})})},prepareIntake:async()=>({full:true})},{});
 const result=await w.prepareIntake({text});if(result.full)return null;
 assert.equal(result.receipt?.kind,'unified');
 const {draft}=await w.draft({text,sourceBundle:{userMessages:[text]}});return compileDraft(draft).space;
}
function trial(t,space){
 assert.ok(space,'expected native trial');const dir=createTempDir('scope-probes-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir);
 function act(n,index,values,want='allowed'){
  const current=read();
  if(current.participant!==n)updatePrototypeTrial(dir,{},{version:current.version,expectedRevision:current.revision,roleId:current.roleId,participant:n,requestId:randomUUID(),kind:'role'});
  const {version,revision,worldHash,roleId}=read(),op='add'+index;
  const r=updatePrototypeTrial(dir,{},{version,expectedRevision:revision,roleId,participant:n,requestId:randomUUID(),kind:'command',actionId:'action.work.'+op,
    input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))});
  assert.equal(r.last.status,want,JSON.stringify(r.last));if(want==='denied')assert.equal(read().worldHash,worldHash);
 }
 return {read,act};
}
const events='想做个社团活动报名板。每位社员对每次活动只能报名一次，可以参加不同活动。';
const round='做一个志愿者评选投票板。每个志愿者在每轮评选中有一票，下一轮可以继续投。';
const course='选课小工具，每个学生每门课程最多报名一次。';
for(const [text,workspace] of [
 [events,plan('活动','报名','社员')],
 [course,plan('课程','报名','学生','教师')],
 ['想给读书会做个签到工具，每人每场活动只能签到一次。',plan('活动','签到','书友')],
 ['每人每次讲座只能预约一次。',plan('讲座','预约')],
 [round,plan('评选轮次','投票','志愿者')],
 ['每轮有好几个参赛作品，每人每轮只能投一票，换个作品也不能再投。',plan('轮次','投票')],
])test('one action per actor and named object: '+text,async t=>{
 const {read}=trial(t,await intake(text,workspace));const r=read();
 assert.equal(r.flowCheck.status,'passed',JSON.stringify(r.flowCheck));assert.equal(r.businessCheck?.status,'passed');
 assert.deepEqual(r.businessCheck.checks[0].probes,{first:'allowed',same:'denied',another:'allowed',otherPerson:'allowed'});
 assert.ok(!r.linkedRecords.tables[0].capacity);
});
test('an unsupported color name cannot discard a working form or field mapping',async t=>{
 const workspace=plan('活动','报名','社员');workspace.view={layout:'cards',accent:'teal',title:'名称',columns:2};
 const space=await intake(events,workspace);const {read}=trial(t,space);
 assert.equal(read().businessCheck?.status,'passed');assert.equal(compileWorkspace(events,workspace).meta.display.view.title,'f1');
});
test('a second candidate in the same round is denied, a new identical round and a new voter both work',async t=>{
 const {act}=trial(t,await intake(round,plan('评选轮次','投票','志愿者')));
 for(const id of ['A','B'])act(1,0,{id,f1:'评选'});
 act(1,1,{id:'v1',parentId:'A',f1:'张三'});act(1,1,{id:'v2',parentId:'A',f1:'李四'},'denied');
 act(2,1,{id:'v3',parentId:'A',f1:'张三'});act(1,1,{id:'v4',parentId:'B',f1:'张三'});
});
test('group capacity and person limit coexist and reject different people for different reasons',async t=>{
 const text='每场活动最多报名2人，每人每场活动最多报名一次。';
 const {read,act}=trial(t,await intake(text,plan('活动','报名')));
 assert.equal(read().linkedRecords.tables[0].capacity?.limit,2);assert.equal(read().flowCheck.status,'passed',JSON.stringify(read().flowCheck));assert.equal(read().businessCheck?.status,'passed');
 act(1,0,{id:'A',f1:'摄影'});act(1,1,{id:'a',parentId:'A'});act(1,1,{id:'b',parentId:'A'},'denied');
 act(2,1,{id:'c',parentId:'A'});act(3,1,{id:'d',parentId:'A'},'denied');
});
for(const [text,root,verb] of [[round,'作品','投票'],[events,'作品','报名'],[course,'教室','报名'],['每人每天只能签到一次。','活动','签到'],['每人每个小时只能预约一次。','展馆','预约']]){
 test('unrepresented unit cannot go through as a normal per-row guard: '+root+text,async()=>{
  const w=plan(root,verb);w.records[1].uniquePerAuthor=true;
  assert.equal(Boolean(await intake(text,w)),false);
 });
}
test('independent check refuses to certify a per-work implementation as per-round voting',t=>{
 const w=plan('作品','投票','志愿者');w.records[1].uniquePerAuthor=true;
 const {read}=trial(t,compileDraft(compileWorkspace(round,w).draft).space);
 const result=read().businessCheck;assert.ok(result);assert.notEqual(result.status,'passed');
});
for(const [text,root,verb] of [
 ['每人每轮对每个作品只能投一票。','作品','投票'],
 ['每人每门课程最多报名2次。','课程','报名'],
 ['每门课程每人只能报名一次。','教室','报名'],
 ['每人每场活动限报名一次，VIP除外。','活动','报名'],
 ['每人每天只能评价一次。','讲座','评价'],
 ['每人每月只能预约一次。','讲座','预约'],
 ['每次活动每人只能报名一次。','展馆','报名'],
 ['每人每场演出只能买一票。','演出','投票'],
 ['每人每场活动只能报名一次，每轮只能投一票。','活动','报名'],
 ['每场活动限报2人，每人最多报名一次。','活动','报名'],
 ['每人每轮只能投一票，每件作品最多一票。','轮次','投票'],
])test('scope review: no silent dimension loss or capacity substitution: '+text,async()=>{
 const w=plan(root,verb);assert.equal(Boolean(await intake(text,w)),false);
});
for(const text of ['每次活动每人只能报名一次。','每个成员对每个活动最多报名一次。','每场活动每位成员只能报名一次。'])test('named event can precede the actor: '+text,async t=>{
 const {read}=trial(t,await intake(text,plan('活动','报名')));assert.equal(read().businessCheck?.status,'passed');assert.equal(read().businessCheck?.checks[0].scope,'parent');
});
test('a single person limit cannot be interpreted as a limit for the whole group',async()=>{
 const {quantityEvidence}=await import('../ui/shared/workspace-rules.js');
 for(const s of ['每人最多报名一次。','每人每门课最多报名2次。','每人每门课最多报名一次。'])assert.equal(quantityEvidence(s),null);
 assert.equal(quantityEvidence('每场活动限报2人，每人最多报名一次。')?.limit,2);
});
