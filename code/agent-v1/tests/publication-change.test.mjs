import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial,readPrototypeDetail} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {displayRequest} from '../ui/shared/linked-display.js';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {createTranslator} from '../ui/shared/i18n.js';

for(const [name,author,reviewer,feedback] of [
 ['留言','学生','老师','我们班用的，学生发的留言要老师审核通过，其他同学才能看到。'],
 ['设计稿','制图员','审查员','制图员提交的设计稿要审查员审核通过，其他制图员才能查看。']])test(`author and reviewer on ${name} retain old records and direct publishing only for new reviewer posts`,async t=>{
 const text=`我想做一个轻量的${name}软件。`,roles=['成员'];
 const {draft}=compileWorkspace(text,{title:name,summary:text,roles,trackAuthor:true,records:[
   {name,read:roles,add:{label:'发布'+name,roles},fields:[{label:'内容',kind:'text',required:true}]},
   {name:'回复',read:roles,add:{label:'回复',roles},fields:[{label:'正文',kind:'text',required:true}],parent:name}]});
 const {space}=compileDraft(draft),dir=createTempDir('publication-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=target=>readPrototypeTrial(dir,target);
 const act=(body,target)=>{const {version,roleId,participant,revision}=read(target);return updatePrototypeTrial(dir,target??{},{version,expectedRevision:revision,roleId,participant,requestId:randomUUID(),...body});};
 const command=(op,values,target)=>act({kind:'command',actionId:`action.work.${op}`,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[`${op}.${k}`,v]))},target);
 const ids=trial=>trial.linkedRecords.tables[0].rows.map(row=>row.id).sort();
 const switchTo=(roleId,participant=1,target)=>act({kind:'role',roleId,participant},target);
 async function preview(text){
   const {revision,hash}=read().working,working={revision,hash};assert.equal(displayRequest(text,read()),'rules');
   const options={projectId:'fixture',modelClient:{chat(){throw Error('unnecessary model call');}}};
   const {comparison,receipt}=await changeLinkedDisplay(dir,{mode:'preview',working,text},options);
   const target={comparison,side:'new'},copy=read(target);
   assert.equal(copy.businessCheck?.status,'passed',JSON.stringify(copy.businessCheck));
   return {target,copy,adopt:()=>changeLinkedDisplay(dir,{mode:'adopt',working,text,receipt,requestId:'apply.'+randomUUID()},options)};
 }
 for(const id of ['one','two'])command('add0',{id,f1:'相同'});
 const before=read();assert.equal(before.businessCheck,null);
 const first=await preview(feedback);assert.deepEqual(ids(first.copy),['one','two']);
 assert.equal(first.copy.roles[0].name,author);assert.equal(first.copy.roles[1].name,reviewer);
 assert.deepEqual(ids(switchTo('role.r1',2,first.target)),[]);
 assert.equal(command('add1',{id:'r',f1:'回复',parentId:'one'},first.target).last.status,'denied');
 switchTo('role.r2',1,first.target);command('set0flag1',{id:'two'},first.target);
 const peer=switchTo('role.r1',2,first.target);assert.deepEqual(ids(peer),['two']);
 assert.ok(readPrototypeDetail(dir,first.target,{table:'query.work.q0',key:'"two"',revision:String(peer.revision),version:peer.version}));
 assert.equal(read().worldHash,before.worldHash);await first.adopt();
 assert.deepEqual(ids(switchTo('role.r1',2)),[]);
 const {publicationQuestion}=await import('../ui/shared/publication.js');
 const permission=`${reviewer}自己也能发。`;
 const decision=publicationQuestion(permission,read().businessCheck.publication);
 for(const answer of decision.options){
   const {copy}=await preview(`${permission}\n${answer}`);
   assert.equal(copy.businessCheck.publication.direct,answer===decision.options[0]);
   assert.equal(copy.businessCheck.publication.reviewedPost,answer===decision.options[1]);
   assert.ok(copy.businessCheck.checks.some(c=>c.stage===(answer===decision.options[0]?'direct':'pending')));
 }
 const direct=await preview(name==='留言'?'老师自己也能发。老师发的直接给全班看，之前排队的学生留言照旧。':`${reviewer}自己发的${name}直接发布，${author}发的仍然要审核。`);
 await direct.adopt();switchTo('role.r2');assert.equal(command('add0',{id:'d',f1:'直接'}).last.status,'allowed');
 switchTo('role.r1');command('add0',{id:'n',f1:'待审'});const observed=switchTo('role.r1',2);
 assert.deepEqual(ids(observed),['d']);assert.equal(observed.businessCheck.status,'passed');
 const summary=projectUnderstanding(observed,observed.working,createTranslator(null,'zh-CN'));
 assert.match(JSON.stringify(summary),/已核对/);assert.doesNotMatch(JSON.stringify(summary),/内部标识|\.flag1|actor\.|\bID\b/);
});


test('a management request has one real question, both answers retain their source and verify the actual peer read',async t=>{
 const initial='我想做一个轻量的留言板软件。',open='给班级用，老师能管理留言。',roles=['成员'];
 const {draft}=compileWorkspace(initial,{title:'留言板',summary:initial,roles,trackAuthor:true,records:[{name:'留言',read:roles,add:{label:'发布留言',roles},fields:[{label:'内容',kind:'text',required:true}]}]});
 const {space}=compileDraft(draft),dir=createTempDir('decision-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const current=readPrototypeTrial(dir),{revision,hash}=current.working;
 const {withUnifiedIntake}=await import('../server/core/unified-intake.mjs');
 const intake=withUnifiedIntake({modelClient:{chat:async()=>{throw Error('should ask before calling the model');}}},{});
 const {questions}=await intake.prepareIntake({text:open});assert.equal(questions.length,1);
 for(const option of questions[0].options){
   const text=open+'\n'+option.text;
   const {comparison}=await changeLinkedDisplay(dir,{mode:'preview',working:{revision,hash},text},{projectId:'fixture'});
   const view=readPrototypeTrial(dir,{comparison,side:'new'}),review=option.text.includes('审核');
   assert.equal(view.businessCheck?.status,'passed');assert.equal(view.commands.some(c=>c.name==='审核通过'),review);
   assert.equal(view.businessCheck.publication.immediate,!review);
 }
});

test('an explicit first-turn policy compiles a working audience, without duplicate questions or a named board template',async t=>{
 const {withUnifiedIntake,canStartUnified}=await import('../server/core/unified-intake.mjs');
 const {canStartProcess}=await import('../server/core/process-intake.mjs');
 for(const [author,reviewer,item] of [['组员','组长','换班申请'],['学生','老师','留言']]){
  const text=`${author}提交的${item}要${reviewer}审核通过，其他${author}才能看到。`;
  const body={text,quickPrototype:true};assert.equal(canStartProcess(body),false);assert.equal(canStartUnified(body),true);
  const workspace={title:item,summary:text,roles:[author,reviewer],trackAuthor:true,records:[{name:item,read:[author,reviewer],add:{label:'提交'+item,roles:[author]},fields:[{label:'内容',kind:'text',required:true}],flags:[{label:'审核通过',set:'审核通过',roles:[reviewer]}]}]};
  const workflow=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({workspace})})},prepareIntake:()=>({fallback:true})},{});
  const intake=await workflow.prepareIntake({text});assert.deepEqual(intake.questions,[]);
  const {draft}=await workflow.draft({text,sourceBundle:{userMessages:[text]}});
  const {space}=compileDraft(draft);const dir=createTempDir('first-approval-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const report=readPrototypeTrial(dir).businessCheck;assert.equal(report?.status,'passed',JSON.stringify(report));
 }
});
