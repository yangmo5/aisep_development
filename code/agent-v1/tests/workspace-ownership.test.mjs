import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {updatePrototypeTrial,readPrototypeTrial,refreshBusinessEvidence} from '../server/requirements/space/hci/prototype-trials.mjs';
import {displayRequest} from '../ui/shared/linked-display.js';
import {createTempDir,removeTempDir} from './helpers.mjs';
const review='学生发的留言要老师审核通过，其他同学才能看到。',direct='老师自己发的留言直接发布，学生发的仍然要审核。';
const removal='只有作者能删除自己的留言。';
function fixture(t,noun='留言'){
 const dir=createTempDir('trial-ownership-');t.after(()=>removeTempDir(dir));
 const read=target=>readPrototypeTrial(dir,target),roles=['成员'];
 const workspace={title:noun+'区',summary:'发表'+noun,roles,trackAuthor:true,records:[
   {name:noun,fields:[{label:'内容',kind:'text',required:true}],read:roles,add:{label:'发布'+noun,roles}},
   {name:'回复',parent:noun,fields:[{label:'回复内容',kind:'text',required:true}],read:roles,add:{label:'回复',roles}}
 ]};
 const space=compileDraft(compileWorkspace('我想做一个'+noun+'区。',workspace).draft).space;createSpaceRecord(dir,space);
 const act=(op,values,status='allowed')=>{
  const {version,revision,roleId,participant,worldHash}=read();
  const r=updatePrototypeTrial(dir,{},{version,expectedRevision:revision,roleId,participant,requestId:randomUUID(),kind:'command',actionId:'action.work.'+op,
    input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))});
  assert.equal(r.last.status,status,JSON.stringify(r.last));if(status==='denied')assert.equal(read().worldHash,worldHash);
 };
 const role=(id,number=1)=>{const {version,revision}=read();updatePrototypeTrial(dir,{},{version,expectedRevision:revision,roleId:id,participant:number,kind:'role',requestId:randomUUID()});};
 const apply=async text=>{
   const live=read(),{working:{revision,hash}}=live,working={revision,hash},options={projectId:'authors'};
   assert.equal(displayRequest(text,live),'rules',text);
   const {receipt,comparison,usage}=await changeLinkedDisplay(dir,{mode:'preview',working,text},options);
   const copy=read({comparison,side:'new'});assert.equal(usage,null);assert.equal(copy.businessCheck.status,'passed',JSON.stringify(copy.businessCheck.checks.filter(r=>r.status!=='passed')));
   assert.equal(read().worldHash,live.worldHash);
   await changeLinkedDisplay(dir,{mode:'adopt',working,text,receipt,requestId:'apply.'+randomUUID()},options);
   assert.equal(read().businessCheck.status,'passed');
   const own=read().businessCheck.checks.find(c=>c.path==='owner');
   if(own)assert.deepEqual(own.removal,{other:'denied',self:'allowed',otherRow:'retained',children:1});
 };
 const rows=()=>read().linkedRecords.tables[0].rows;
 return {dir,read,apply,act,role,rows};
}
for(const noun of ['留言','作品'])test('only the creator can remove the selected '+noun+' and children become inaccessible',async t=>{
 const f=fixture(t,noun);f.act('add0',{id:'one',f1:'同题'});f.act('add0',{id:'two',f1:'同题'});
 f.act('add1',{id:'reply',parentId:'one',f1:'旧回复'});
 await f.apply(noun==='留言'?removal:'每个人只能删除自己发布的作品。');
 const link=()=>f.read().linkedRecords.tables[0].links.find(l=>l.actionId==='action.work.set0flag1');
 const {linkedActions}=await import('../ui/studio/linked-records.js');
 const canDelete=()=>linkedActions(f.read().linkedRecords.tables).available(link(),f.rows()[0]);
 assert.equal(canDelete(),true);
 f.role('role.r1',2);assert.equal(canDelete(),false);f.act('set0flag1',{id:'one'},'denied');assert.equal(f.rows().length,2);
 f.role('role.r1');f.act('set0flag1',{id:'one'});assert.deepEqual(f.rows().map(row=>row.id),['two']);
 f.act('set0flag1',{id:'one'},'denied');f.act('add1',{id:'late',parentId:'one',f1:'新回复'},'denied');
 f.role('role.r1',2);assert.deepEqual(f.rows().map(row=>row.id),['two']);f.act('add1',{id:'new',parentId:'two',f1:'新回复'});
});
for(const order of [[review,direct,removal],[review,removal,direct],[removal,review,direct]])test('review, direct posts and removal compose in order '+order.join('→'),async t=>{
 const f=fixture(t);for(const text of order)await f.apply(text);
 const del=order[0]===removal?'set0flag1':'set0flag2',approve=del.endsWith('2')?'set0flag1':'set0flag2';
 f.act('add0',{id:'one',f1:'同题'});f.act('add0',{id:'two',f1:'同题'});
 f.role('role.r2');f.act(approve,{id:'one'});f.act('add0',{id:'teacher',f1:'同题'});f.act(del,{id:'one'},'denied');
 f.role('role.r1',2);assert.deepEqual(f.rows().map(x=>x.id),['one','teacher']);f.act(del,{id:'one'},'denied');
 f.role('role.r1');f.act(del,{id:'one'});f.act(del,{id:'two'});
 f.role('role.r2');assert.deepEqual(f.rows().map(x=>x.id),['teacher']);f.act(approve,{id:'two'},'denied');f.act(del,{id:'teacher'});assert.deepEqual(f.rows(),[]);
});

test('other subjects, exceptions and negations do not turn into a parent removal',t=>{
 const f=fixture(t);
 for(const text of ['用户不能删除自己的留言','只能删除自己的回复','只有作者能删除自己的留言，老师可以删除所有留言。','每天只能删除自己的留言一次','只能删除自己的留言吗？','不要删除自己的留言'])assert.equal(displayRequest(text,f.read()),null,text);
});

import fs from 'node:fs';
import path from 'node:path';
import {spaceDir} from '../server/requirements/space/space-store.mjs';
test('a removal receipt needs both identity checks, the untouched twin and the child readback',async t=>{
 const f=fixture(t);await f.apply(removal);
 const {subjectKey}=refreshBusinessEvidence(f.dir);
 const file=path.join(spaceDir(f.dir),'business-checks',subjectKey+'.json');
 const old=fs.readFileSync(file,'utf8');
 for(const corrupt of [row=>{delete row.removal;},row=>{row.removal.children=0;},row=>{row.removal.other='allowed';}]){
  const data=JSON.parse(old);corrupt(data.checks.find(c=>c.path==='owner'));
  fs.writeFileSync(file,JSON.stringify(data));assert.notEqual(readPrototypeTrial(f.dir,{},{readOnlyChecks:true}).businessCheck.status,'passed');
 }
 fs.writeFileSync(file,old);assert.equal(f.read().businessCheck.status,'passed');
});
test('a plural English request binds to the correct entity',async t=>{
 const f=fixture(t,'post');await f.apply('Users can only delete their own posts.');
 f.act('add0',{id:'one',f1:'Sample'});f.role('role.r1',2);f.act('set0flag1',{id:'one'},'denied');
 f.role('role.r1');f.act('set0flag1',{id:'one'});assert.equal(f.rows().length,0);
});

import {describeWorkspaceApplication} from '../server/harness/workspace-application.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {authorUpdate} from '../server/requirements/space/hci/record-target.mjs';
test('a desktop author control requires matching account and selected record, with both approval and deletion',async t=>{
 const f=fixture(t);await f.apply(review);await f.apply(removal);await f.apply(direct);
 const {model}=readSpaceRecord(f.dir).space.base,queryModule={queries:model.queries};
 const operations=[...model.queries.map(q=>({operationId:q.id,method:'GET',path:'/'+q.id})),...model.actions.map(a=>({operationId:a.id,method:'POST',path:'/'+a.id}))];
 const describe=()=>describeWorkspaceApplication({model,queryModule,operations,title:'班级留言板'});
 const act=model.actions.find(a=>a.id==='action.work.set0flag2');
 assert.ok(authorUpdate(act,'field.work.rows0'));assert.equal(authorUpdate(act,'field.work.rows1'),null);
 const view=describe();assert.ok(view?.workspace);
 assert.equal(view.commands.find(c=>c.id===act.id).authorOnly,true);
 assert.equal(view.commands.find(c=>c.id===act.id).removal,true);
 assert.ok(!view.commands.find(c=>c.id==='action.work.set0flag1').authorOnly);
 const guard=act.guard;act.guard={op:'any',args:[guard,{op:'literal',value:true}]};
 assert.equal(authorUpdate(act,'field.work.rows0'),null);assert.equal(describe(),null);
 act.guard=guard;act.effects[0].value.value.then.fields.author={op:'actorId'};
 assert.equal(authorUpdate(act,'field.work.rows0'),null);assert.equal(describe(),null);
});

import {suggestProcessReview,compileDirectReleaseContract} from '../server/requirements/space/hci/direct-release-compiler.mjs';
for(const order of [[removal],[review,removal],[removal,review,direct]])test('adopted removal has independent post-deletion expectations for '+order.join('→'),async t=>{
 const f=fixture(t);for(const text of order)await f.apply(text);
 const {revision,hash}=f.read().working;
 const result=suggestProcessReview(f.dir,{workingRevision:revision,workingHash:hash});assert.ok(result.ok);
 const {contract}=compileDirectReleaseContract(f.dir);assert.ok(contract);
});

import {actDirectReleaseConfirm} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readQueryAccessHistory} from '../server/requirements/space/hci/query-access-review.mjs';
test('the second release anchors both the parent and the dependent reply visibility in the adopted feedback',async t=>{
 const f=fixture(t);
 const confirm=()=>{
  const {revision,hash}=f.read().working;
  return actDirectReleaseConfirm(f.dir,{action:'fast-confirm',requestId:'test.owner.'+revision,workingRevision:revision,workingHash:hash,confirmed:true,includeApplicationEnvironment:true,replaceApplicationEnvironment:revision>3});
 };
 await f.apply(review);assert.ok((await confirm()).ok);await f.apply(removal);const result=await confirm();assert.ok(result.ok,JSON.stringify(result.blockers));
 const {space}=readSpaceRecord(f.dir),source=space.sources.find(s=>s.text===removal).id;
 const access=readQueryAccessHistory(f.dir,space);assert.equal(access.effective.length,2);
 for(const head of access.effective){
  const change=access.policies.find(p=>p.operationId===head.operationId&&p.decision==='replace-policy');
  assert.ok(change?.supersedes);assert.ok(change.sourcePins.some(pin=>pin.sourceId===source));
 }
});

import {deriveClaims,matchesOwnerAction} from '../server/requirements/space/hci/business-claims.mjs';
test('the entire statement and the named object determine an owner deletion assertion',()=>{
 const statements=['只有作者能删除自己的留言，管理员也能删。','只有作者能删除自己的留言。还有管理员可以删除所有人的留言。'];
 for(const text of statements)assert.equal(deriveClaims({messages:[text]}).filter(c=>c.removal).length,0);
 const [claim]=deriveClaims({messages:['只有作者能删除自己的回复。']});
 assert.equal(matchesOwnerAction(claim,{name:'删除留言'}),false);assert.equal(matchesOwnerAction(claim,{name:'删除回复'}),true);
});
test('singular, plural and repeated removal decisions do not add another flag or another model call',async t=>{
 for(const [subject,request] of [['Posts','Only the author may delete a post.'],['Entry','Users can only delete their own entries.']]){
  const f=fixture(t,subject);await f.apply(request);const live=f.read(),{revision,hash}=live.working;
  const res=await changeLinkedDisplay(f.dir,{mode:'preview',working:{revision,hash},text:request},{projectId:'authors'});
  assert.equal(res.unchanged,true);assert.equal(res.usage,null);assert.equal(res.comparison,undefined);
  assert.equal(f.read().working.hash,hash);assert.equal(f.read().worldHash,live.worldHash);
 }
});

import {adoptedPublication} from '../server/requirements/space/hci/business-versions.mjs';
import {applicationReadback} from '../server/engine2/business-release.mjs';
for(const order of [[removal],[review,direct,removal]])test('desktop readback needs explicit other-writer and creator results '+order.length,async t=>{
 const f=fixture(t);for(const text of order)await f.apply(text);
 const policy=adoptedPublication(readSpaceRecord(f.dir).space);assert.equal(policy?.removal,true);
 const proof=applicationReadback({businessVersion:{id:'test'},authority:{publication:policy},applicationProfile:{},acceptanceBindings:[]});
 assert.deepEqual(proof.requiredCases,['empty','pending',...(order.length>1?['approved','reviewer-post']:[]),'peer-cannot-remove','author-removed','restart']);
});

import {readSpaceSnapshot} from '../server/requirements/space/space-store.mjs';
import {queryAccessReview} from '../server/requirements/space/hci/query-access-review.mjs';
import {describeRowScope} from '../ui/space/requirements-release.js';
test('one adopted narrowing explains each old query, but any extra scope, role or field change reopens individual review',async t=>{
 const f=fixture(t);
 const confirm=()=>{
  const {revision,hash}=f.read().working;
  return actDirectReleaseConfirm(f.dir,{action:'fast-confirm',requestId:'test.owner.'+revision,workingRevision:revision,workingHash:hash,confirmed:true,includeApplicationEnvironment:true,replaceApplicationEnvironment:revision>3});
 };
 await f.apply(review);assert.ok((await confirm()).ok);
 await f.apply(removal);
 const w=f.read().working;suggestProcessReview(f.dir,{workingRevision:w.revision,workingHash:w.hash}); const {space,candidate,contract}=compileDirectReleaseContract(f.dir),history=readQueryAccessHistory(f.dir,space);
 const access=queryAccessReview({space,candidate,handoff:contract,history,readPrior:revision=>readSpaceSnapshot(f.dir,revision)});
 const previous=readSpaceSnapshot(f.dir,history.effective[0].baseWorking.revision);
 const subset=s=>({model:s.base.model.queries,roles:s.base.model.roles,scope:s.scope,labels:s.presentation?.queryLabels,revision:s.revision});

 assert.ok(access.ok);assert.equal(access.entries.length,2);
 for(const e of access.entries){assert.equal(e.status,'requires_replacement');assert.deepEqual(e.removalChange,{parent:'留言',reason:removal});}
 const [parent,child]=access.entries;
 const state={names:{'query.work.q0':'留言','query.work.q0.flag1':'已通过','query.work.q0.flag2':'已删除','role.r2':'老师'}};
 assert.match(describeRowScope(child,state,'zh-CN',parent),/只能查看所选留言的回复/);
 const different=structuredClone(child);different.visibility.args[0]={op:'literal',value:true};
 assert.doesNotMatch(describeRowScope(different,state,'zh-CN',parent)??'',/只能查看所选留言的回复/);
 const revise=fn=>{
   const old=structuredClone(previous);fn(old.space);
   const changed=queryAccessReview({space,candidate,handoff:contract,history,readPrior:()=>old});
   assert.ok(changed.ok);assert.ok(!changed.entries.some(e=>e.removalChange));
 };
 revise(s=>s.base.model.roles[0].name='全校');
 revise(s=>s.base.model.actions.find(a=>a.id==='action.work.set0flag1').allowedRoles.push('role.r1'));
 revise(s=>s.base.model.actions.find(a=>a.id==='action.work.add0').effects[0].value.right.items[0].fields.flag1.value=true);
 revise(s=>s.base.model.queries[1].visibility={op:'literal',value:false});
 revise(s=>delete s.base.model.queries[0].projection.fields.f1);
 revise(s=>s.base.model.queries[1].predicate={op:'literal',value:false});
 revise(s=>s.scope.description='另一个目的');
});
