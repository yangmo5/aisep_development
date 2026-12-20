import test from 'node:test';
import assert from 'node:assert/strict';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {publicationRule} from '../server/core/publication-change.mjs';
import {proposeWorkspaceEvolution} from '../server/core/workspace-change.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {deriveClaims,chooseQuestions} from '../server/requirements/space/hci/business-claims.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {createTranslator} from '../ui/shared/i18n.js';
const hidden='学生发的留言要老师审核通过，其他同学才能看到。';
const visible='学生发布的留言由老师审核前，其他学生可见';
const roles=['学生','老师'],member=['成员'];
const root=(name,read,roles=read)=>({name,read,fields:[{label:'内容',kind:'text',required:true}],add:{label:'发布'+name,roles}});
const board={title:'班级留言板',summary:'老师审核',roles,trackAuthor:true,records:[{...root('留言',roles,['学生']),flags:[{label:'已通过',set:'审核通过',roles:['老师']}]}]};
const child=(name,uniquePerAuthor=true)=>({name,parent:'作品',fields:[],read:member,add:{label:name,roles:member},uniquePerAuthor});
const plan=(...records)=>({title:'征评',summary:'发布作品',roles:member,trackAuthor:true,records:[root('作品',member),...records]});
const total='成员发布作品，每位成员在整场评选中总共只能投一票。',each='成员发布作品，每位成员对每件作品只能投一票。';
async function intake(text,workspace){
 const w=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({workspace})})},prepareIntake:async p=>({fallback:p.shortcut?.reason})},{});
 const result=await w.prepareIntake({text});assert.equal(result.receipt?.kind,'unified',JSON.stringify(result));
 const {draft}=await w.draft({text,sourceBundle:{userMessages:[text]}});return compileDraft(draft).space;
}
function trial(t,space){const dir=createTempDir('business-boundaries-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);return readPrototypeTrial(dir);}
function raw(text,workspace){return compileDraft(compileWorkspace(text,workspace).draft).space;}
for (const text of [hidden,hidden+'请把留言做成列表。','学生发的留言，老师审核通过后，其他同学才能看到。','学生发布的留言需要老师审核通过后，全班才能看到',visible]){
 test('first turn keeps the actual publication condition: '+text,async t=>{
  const space=await intake(text,board);const r=trial(t,space);assert.equal(r.businessCheck?.status,'passed');
  assert.equal(r.businessCheck.publication.immediate,text===visible);
  const rows=projectUnderstanding(r,r.working,createTranslator(null,'zh-CN')).rows;
  assert.match(JSON.stringify(rows),text===visible?/立即|审核前.*可见/:/审核前.*看不到/);
 });
}
test('a wrongly restricted prototype fails an explicit before-review requirement',async t=>{
 const space=await intake(hidden,board);space.sources.find(s=>s.text===hidden).text=visible;
 assert.equal(trial(t,space).businessCheck?.status,'failed');
});
for(const change of ['老师自己发的留言直接发布。','老师自己也能发。\n发出后立即可见','老师自己也能发。\n同样要老师审核，允许本人审核']){
 test('reviewer grant supersedes just its auto-generated denial: '+change,async t=>{
  const base=await intake(hidden,board),before=structuredClone(base);
  const {space}=proposeWorkspaceEvolution(base,{text:change,rule:publicationRule(change,base),candidateId:'linked-display-7ca1409a25c69bf1474efec7'});
  assert.deepEqual(base,before);const r=trial(t,space);assert.equal(r.flowCheck.status,'passed');assert.equal(r.businessCheck.status,'passed');
  assert.equal(r.businessCheck.publication.direct,!change.includes('同样'));
 });
}
test('only the unresolved decision is asked when two requests arrive together',()=>{
 const cs=deriveClaims({messages:[hidden+'老师自己也能发。']});assert.deepEqual(chooseQuestions(cs).map(q=>q.id),['reviewer-posts']);
 assert.deepEqual(cs.slice(0,2).map(c=>c.kind),['hiddenBefore','visibleAfter']);
});
test('an unrelated opt-out does not discard designated material',()=>{
 assert.deepEqual(deriveClaims({messages:['请按附件做，不需要导出。',{kind:'imported',text:hidden}]}).map(c=>c.kind),['hiddenBefore','visibleAfter']);
});
test('missing signup is not backed by a successful reply',t=>{
 const text='每人对每件作品只能报名一次。';const r=trial(t,raw(text,plan(child('回复'))));
 assert.equal(r.businessCheck?.checks[0].reason,'missing-action');assert.notEqual(r.businessCheck.status,'passed');
});
for(const reverse of [false,true])test('only the action named in each limit counts, reversed='+reverse,t=>{
 const actions=[child('回复'),child('报名',false)];if(reverse)actions.reverse();
 const r=trial(t,raw('每人对每件作品只能报名一次。每人对每件作品只能回复一次。',plan(...actions)));
 assert.deepEqual(r.businessCheck?.checks.map(c=>c.status),['failed','passed']);
});
for(const [text,scope] of [[total,'workspace'],[each,'parent']]){
 test('intake enforces '+scope+' even if the answer proposed per-item',async t=>{
  const r=trial(t,await intake(text,plan(child('投票'))));assert.equal(r.businessCheck?.status,'passed');
  const check=r.businessCheck.checks[0];assert.equal(check.scope,scope);assert.equal(check.operationId,'action.work.add1');
  assert.deepEqual(check.probes,{first:'allowed',same:'denied',another:scope==='workspace'?'denied':'allowed',otherPerson:'allowed'});
 });
 test('wrong scope is detected on an independently supplied implementation: '+scope,t=>{
  const item=child('投票');if(scope==='parent')item.uniqueScope='workspace';
  const report=trial(t,raw(text,plan(item))).businessCheck;assert.equal(report.status,'failed');assert.equal(report.checks[0].reason,'scope');
 });
}
test('real intake can keep a requested reply available while exposing omitted signup',async t=>{
 const text='成员发布作品和回复，每人对每件作品只能报名一次。';
 const s=await intake(text,plan(child('回复')));const r=trial(t,s);
 assert.equal(r.businessCheck.checks[0].reason,'missing-action');
 assert.match(JSON.stringify(projectUnderstanding(r,r.working,createTranslator(null,'zh-CN')).rows),/未落实.*报名/);
});
for(const answer of ['发出后立即可见','同样要老师审核，允许本人审核'])test('the first-turn question preserves both parties: '+answer,async t=>{
 const text=hidden+'老师自己也能发。\n'+answer;
 const r=trial(t,await intake(text,board));assert.equal(r.businessCheck.status,'passed');
 assert.equal(r.businessCheck.publication.direct,answer==='发出后立即可见');
 assert.equal(r.businessCheck.publication.reviewedPost,answer!=='发出后立即可见');
});

for(const name of ['取消报名','查看报名','报名人数','赞'])test('a different operation cannot back a limit on '+name,t=>{
 const r=trial(t,raw('每人对每件作品只能报名一次。',plan(child(name))));
 assert.equal(r.businessCheck.checks[0].reason,'missing-action');
});
for(const [text,workspace] of [
 [hidden+'禁止学生把留言改成列表。',board],
 ['学生发的留言审核前只给其他同学看标题，看不到正文。',board],
 ['成员发布作品，每位成员每轮只能投一票。',plan(child('投票'))],
 ['成员发布作品，每位成员每天只能投一票。',plan(child('投票'))],
])test('unrepresented policy stays with full requirements: '+text,async()=>{
 const w=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({workspace})})},prepareIntake:async()=>({full:true})},{});
 const result=await w.prepareIntake({text});assert.equal(result.full,true);
});
import {inferWorkspaceRules} from '../server/core/workspace-change.mjs';
for(const [from,to,scope] of [[each,total,'workspace'],[total,each,'parent']])test('later explicit decision changes just the vote scope to '+scope,async t=>{
 const original=await intake(from,plan(child('投票'),child('回复',false)));
 const text=to.split('，')[1];const {rule,usage}=await inferWorkspaceRules({space:original,text});assert.equal(usage,null);
 const {space}=proposeWorkspaceEvolution(original,{text,rule,candidateId:'linked-display-7ca1409a25c69bf1474efec7'});
 const r=trial(t,space);assert.equal(r.flowCheck.status,'passed');assert.equal(r.businessCheck.status,'passed');
 assert.deepEqual(r.businessCheck.checks.map(c=>[c.operationId,c.scope]),[['action.work.add1',scope]]);
 assert.deepEqual(space.base.model.actions.find(a=>a.id==='action.work.add2'),original.base.model.actions.find(a=>a.id==='action.work.add2'));
 assert.equal(trial(t,original).businessCheck.status,'passed');
});

import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {readBusinessVersion} from '../server/requirements/space/hci/business-versions.mjs';
import {randomUUID} from 'node:crypto';
for(const initial of [false,true])test('user changes scope twice with saved votes and a withdrawal, initial='+initial,async t=>{
 const item={...child('投票'),flags:[{label:'投票状态',initial,set:initial?'恢复':'撤回',clear:initial?'撤回':'恢复',ownerOnly:true,roles:member}]};
 const original=await intake(each,plan(item,child('回复',false)));
 const dir=createTempDir('scope-adoption-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,original);
 const read=target=>readPrototypeTrial(dir,target);
 const act=(op,values,status='allowed')=>{
  const {version,revision,roleId,participant,worldHash}=read();
  const r=updatePrototypeTrial(dir,{},{version,expectedRevision:revision,roleId,participant,requestId:randomUUID(),kind:'command',actionId:'action.work.'+op,
   input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))});
  assert.equal(r.last.status,status,JSON.stringify(r.last));if(status==='denied')assert.equal(read().worldHash,worldHash);
  return r;
 };
 const apply=async (text,scope)=>{
  const {working:{revision,hash},worldHash}=read(),working={revision,hash},options={projectId:'scope'};
  const {receipt,comparison,usage}=await changeLinkedDisplay(dir,{mode:'preview',working,text},options);
  assert.equal(usage,null);assert.equal(read({comparison,side:'new'}).businessCheck.checks[0].scope,scope);
  assert.notEqual(read().businessCheck.checks[0].scope,scope);
  await changeLinkedDisplay(dir,{mode:'adopt',working,text,receipt,requestId:'apply.'+randomUUID()},options);
  assert.equal(read().worldHash,worldHash);assert.equal(read().businessCheck.status,'passed');
  assert.deepEqual(read().businessCheck.checks.map(c=>c.scope),[scope]);
 };
 for(const id of ['one','two'])act('add0',{id,f1:'同名'});
 act('add1',{id:'v1',parentId:'one'});
 await apply(total.split('，')[1],'workspace');
 const deny=act('add1',{id:'v2',parentId:'two'},'denied');assert.match(JSON.stringify(deny.last),/本次名额/);
 act(initial?'reset1flag1':'set1flag1',{id:'v1'});
 act('add1',{id:'v2',parentId:'two'});
 act(initial?'set1flag1':'reset1flag1',{id:'v1'},'denied');
 await apply(each.split('，')[1],'parent');
 act(initial?'set1flag1':'reset1flag1',{id:'v1'});
 act('add1',{id:'v3',parentId:'one'},'denied');
 assert.deepEqual(['V1','V2','V3'].map(id=>readBusinessVersion(dir,id).rules),[each,total,each].map(text=>[text.split('，')[1].slice(0,-1)]));
});
