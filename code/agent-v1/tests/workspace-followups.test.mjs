import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord,readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial,readPrototypeDetail} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {displayRequest} from '../ui/shared/linked-display.js';
const addReplies='给每条留言添加回复。',review='学生发的留言要老师审核通过，其他同学才能看到。';
const field=label=>({label,kind:'text',required:true});
function setup(t){
 const dir=createTempDir('later-detail-');t.after(()=>removeTempDir(dir));
 const {draft}=compileWorkspace('我想做一个轻量的留言板软件。',{title:'留言板',summary:'成员能发布和查看留言。',roles:['成员'],trackAuthor:true,layout:'list',records:[
   {name:'留言',read:['成员'],add:{label:'发布留言',roles:['成员']},fields:[field('内容')],flags:[]}]});
 createSpaceRecord(dir,compileDraft(draft).space);
 const read=()=>readPrototypeTrial(dir),change=async(text,proposed)=>{
   const {revision,hash}=read().working,working={revision,hash};
   const config={projectId:'fixture',modelClient:{chat:async()=>({content:JSON.stringify({rules:proposed??[{op:'addChild',name:'回复',addLabel:'回复',fields:[field('内容')],roles:['role.r1']}]})})}};
   const {receipt}=await changeLinkedDisplay(dir,{mode:'preview',working,text},config);
   assert.equal(read().working.hash,hash);
   return changeLinkedDisplay(dir,{mode:'adopt',working,text,receipt,requestId:'test.'+randomUUID()},config);
 };
 const post=data=>{const {version,revision,roleId,participant}=read();return updatePrototypeTrial(dir,{},{version,expectedRevision:revision,roleId,participant,requestId:'test.'+randomUUID(),...data});};
 const use=(name,n=1)=>post({kind:'role',roleId:read().roles.find(r=>r.name===name).id,participant:n});
 const add=(index,key,text,parentId)=>{const op='add'+index;return post({kind:'command',actionId:'action.work.'+op,input:{[op+'.id']:key,[op+'.f1']:text,...(parentId?{[op+'.parentId']:parentId}:{})}});};
 const details=id=>{const {version,revision}=read();return readPrototypeDetail(dir,{},{table:'query.work.q0',key:JSON.stringify(id),version,revision:String(revision)}).related[0].rows;};
 const model=()=>readSpaceRecord(dir).space.base.model;
 return {dir,read,change,add,use,details,model,post};
}
for(const text of ['希望大家能在每条留言下面回复。','每条留言下面都能写评论。','在每个项目下记录跟进笔记。','允许在每本书下写摘录。','Let members reply under each message.','Add notes under each project.'])test('a new one-level relationship can be proposed from '+text,()=>{
 const data={mode:'role',roles:[{id:'member'}],queries:[{id:'query.work.q0',columns:[]}],linkedRecords:{tables:[{queryId:'query.work.q0',related:[],columns:[]}]}};
 assert.equal(displayRequest(text,data),'rules');
});
for(const text of ['可以在每条留言下回复吗？','不要给留言添加回复。','删除每条留言下面的评论。','在每个项目下记录跟进笔记并导出。','每条回复下面再嵌套多层回复。','Please do not add replies under each message.'])test('queries, prohibitions and unrelated work stay out of adding a detail: '+text,t=>{
 const {read}=setup(t);assert.notEqual(displayRequest(text,read()),'rules');
});
for(const order of [[addReplies,review],[review,addReplies]])test('retained posts and child access when '+order.join(' then '),async t=>{
 const s=setup(t);for(const key of ['A','B'])assert.equal(s.add(0,key,'同名').last.status,'allowed');
 for(const change of order)await s.change(change);
 s.use('学生',1);assert.equal(s.read().linkedRecords.tables[0].rows.length,2);
 assert.equal(s.add(1,'aa','甲的评论','A').last.status,'allowed');
 assert.equal(s.details('A').length,1);assert.equal(s.details('B').length,0);
 s.use('学生',2);assert.equal(s.read().linkedRecords.tables[0].rows.length,0);
 const stamp=s.read().worldHash;assert.equal(s.add(1,'bb','乙的评论','A').last.status,'denied');assert.equal(s.read().worldHash,stamp);
 s.use('老师');const approve=s.model().actions.find(a=>a.id.startsWith('action.work.set0flag'));
 assert.equal(s.post({kind:'command',actionId:approve.id,input:{[approve.inputFields[0].id]:'A'}}).last.status,'allowed');
 s.use('学生',2);assert.deepEqual(s.read().linkedRecords.tables[0].rows.map(r=>r.id),['A']);assert.equal(s.details('A').length,1);
 assert.equal(s.add(1,'cc','乙的评论','A').last.status,'allowed');assert.equal(s.details('A').length,2);
 s.use('学生',1);assert.equal(s.details('B').length,0);
});
import {publicationDecision} from '../ui/shared/publication.js';
test('the word after in a submission is a time modifier, not part of the business object',()=>{
 for(const text of ['我们班用，学生发布留言后要老师审核通过，其他同学才能看到。','学生提交作品之后需要老师审批，其他同学才能看到。']){
   const p=publicationDecision(text);assert.equal(p.item,text.includes('作品')?'作品':'留言');assert.equal(p.author,'学生');assert.equal(p.reviewer,'老师');
 }
});

const addReviewNote={op:'addChild',name:'评语',addLabel:'写评语',fields:[field('内容')],roles:['role.r2']};
test('only the named reviewer can add a note when the request explicitly assigns it',async t=>{
 const s=setup(t);s.add(0,'A','我的留言');await s.change(review);
 await s.change('老师可以在每条留言下面写评语。',[addReviewNote]);
 s.use('学生');const before=s.read().worldHash;assert.equal(s.add(1,'A1','学生的评语','A').last.status,'denied');assert.equal(s.read().worldHash,before);
 s.use('老师');assert.equal(s.add(1,'A2','请补充时间','A').last.status,'allowed');assert.equal(s.details('A').length,1);
});
test('a new author role is not silently included in an existing student discussion',async t=>{
 const s=setup(t);s.add(0,'A','发言');await s.change(review);await s.change('老师自己发的留言可以直接发布。');
 await s.change('给每条留言添加回复。',[{op:'addChild',name:'回复',addLabel:'回复',fields:[field('内容')]}]);
 assert.deepEqual(s.model().actions.find(a=>a.id==='action.work.add1').allowedRoles,['role.r1']);
 s.use('老师');assert.equal(s.add(0,'B','教师发言').last.status,'allowed');
 s.use('学生',2);assert.equal(s.add(1,'B1','收到','B').last.status,'allowed');
});
test('the proposed list of writers cannot widen or ignore an expressly assigned role',async t=>{
 const s=setup(t);await s.change(review);const before=s.read().working.hash;
 for(const [request,roles] of [['给每条留言添加回复。',['role.r1','role.r2']],['只让老师在每条留言下面写评语。',['role.r1']],['老师在每条留言下写评语。',['role.r2','role.unknown']]]){
   await assert.rejects(s.change(request,[{...addReviewNote,roles}]));assert.equal(before,s.read().working.hash);
 }
});
test('a new relationship cannot be silently attached to the root or drop a separate condition',async t=>{
 const s=setup(t);await s.change(addReplies);
 for(const request of ['每条回复下都能写评论。','每条留言下写备注，仅本人可见。','每个活动下登记报名，限10人。','每条留言下添加回复，最多五条。','每条留言下面写回复，每天不超过3次。','Write notes under each reply.','Add notes under each message, visible only to me.'])assert.notEqual(displayRequest(request,s.read()),'rules',request);
});
test('a later status change on a hidden child obeys the same parent rule as adding a reply',async t=>{
 const s=setup(t);s.add(0,'A','未发布');await s.change(addReplies);s.add(1,'AX','原回复','A');await s.change(review);
 await s.change('给回复添加收藏。',[{op:'addFlag',queryId:'query.work.q1',label:'已收藏',set:'收藏',roles:['role.r1']}]);
 const action=s.model().actions.find(a=>a.name==='收藏');const perform=()=>s.post({kind:'command',actionId:action.id,input:{[action.inputFields[0].id]:'AX'}});
 s.use('学生',2);const before=s.read().worldHash;assert.equal(perform().last.status,'denied');assert.equal(s.read().worldHash,before);
 s.use('学生',1);assert.equal(perform().last.status,'allowed');
});
