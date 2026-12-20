import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {createTranslator} from '../ui/shared/i18n.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {deriveClaims,chooseQuestions,bindClaims} from '../server/requirements/space/hci/business-claims.mjs';

const review='我们班用的，学生发的留言要老师审核通过，其他同学才能看到。';
test('source spans, not the generated design, drive publication and open questions',()=>{
  const messages=['我想做一个轻量的留言板软件。'];assert.deepEqual(deriveClaims({messages}),[]);
  messages.push('给班级用，老师可以管理留言。');
  const open=deriveClaims({messages});assert.equal(chooseQuestions([...open,...open]).length,1);
  const claims=deriveClaims({messages,decisions:[{id:'answer',text:review}]});
  assert.deepEqual(chooseQuestions(claims),[]);assert.deepEqual(claims.map(c=>c.kind),['hiddenBefore','visibleAfter']);
  for(const c of claims)assert.equal(review.slice(c.start,c.end),c.quote);
  assert.deepEqual(chooseQuestions(deriveClaims({messages,decisions:['立即可见']})),[]);
  const direct=deriveClaims({messages:[review,'老师自己发的留言直接发布，学生发的仍然要审核。']});
  assert.deepEqual(direct.map(c=>c.kind),['hiddenBefore','visibleAfter','direct']);
  assert.equal(deriveClaims({messages:['起送调到 30，雨天免运费。']}).length,2);
  assert.equal(deriveClaims({messages:['不需要审核，直接可见。']}).some(c=>c.kind==='hiddenBefore'),false);
});
for(const [name,verb,close,source] of [
 ['建议','投票','关闭建议','做个团队建议箱。成员提建议和投票。不能给自己投票，每人对每条建议限投一次，只有发起人能关闭自己的建议。'],
 ['作品','评价','结束征评','成员发起作品征评。不得评自己的作品，每人对同一作品只能评价一次，只有作者能结束自己作品的征评。']]){
 test(`all eight independent guard combinations: ${name}`,()=>{
  const roles=['成员'],claims=deriveClaims({messages:[source]});
  assert.deepEqual(claims.map(c=>c.kind),['self','duplicate','owner']);
  for(let mask=0;mask<8;mask++){
   const {draft}=compileWorkspace(source,{title:name,summary:source,roles,trackAuthor:true,records:[
     {name,read:roles,add:{label:'提交'+name,roles},fields:[{label:'内容',kind:'text',required:true}],flags:[{label:'已结束',set:close,clear:'恢复',roles,ownerOnly:!!(mask&4)}]},
     {name:verb,parent:name,read:roles,fields:[],add:{label:verb,roles},forbidSelfParent:!!(mask&1),uniquePerAuthor:!!(mask&2)}]});
   const {space}=compileDraft(draft);const candidate={model:space.base.model};
   const bindings=bindClaims({claims,candidate});assert.deepEqual(bindings.map(b=>b.bound),[1,2,4].map(flag=>!!(mask&flag)));
   const dir=createTempDir('guard-checks-');
   try{
     createSpaceRecord(dir,space);const trial=readPrototypeTrial(dir);
     assert.equal(trial.flowCheck.status,'passed');
     assert.deepEqual(trial.businessCheck.checks.map(c=>c.status),[1,2,4].map(flag=>mask&flag?'passed':'failed'));
     const summary=projectUnderstanding(trial,trial.working,createTranslator(null,'zh-CN'));
     assert.deepEqual(summary.rows.filter(r=>r.key.startsWith('rule.')).map(r=>r.label),[1,2,4].map(flag=>mask&flag?'已核对':'发现偏差'));
   }finally{removeTempDir(dir);}
   if(mask===7){
     const unrelated=structuredClone(candidate.model);
     unrelated.entities.find(e=>e.name===verb).name='回复';
     unrelated.actions.find(a=>a.id==='action.work.add1').name='回复';
     unrelated.actions.find(a=>a.id==='action.work.set0flag1').name='置顶';
     assert.deepEqual(bindClaims({claims,candidate:{model:unrelated}}).map(b=>b.bound),[false,false,false]);
   }
   const action=candidate.model.actions.find(a=>a.id==='action.work.add1');action.guard={op:'any',args:[action.guard,{op:'literal',value:true}]};
   assert.equal(bindClaims({claims,candidate})[0].bound,false);
  }
 });
}

test('a daily cap, a read right and a conditional exception must not become unrelated guards',async()=>{
 const {publicationDecision}=await import('../ui/shared/publication.js');
 assert.deepEqual(deriveClaims({messages:['每人每天限领一次，只有作者可以查看。不能给自己发消息。']}).filter(c=>c.decision==='specified'),[]);
 for(const text of ['可以直接发布','不能直接发布','周末可以直接发','仅体育课，学生发的留言要老师审核通过，其他同学才能看到。','老师不能直接发','老师自己发的公告不能直接发布'])assert.equal(publicationDecision(text),null,text);
 assert.equal(publicationDecision('老师可以直接发布。').reviewer,'老师');
 const pending=deriveClaims({messages:[review,'老师自己也能发。']});
 assert.deepEqual(chooseQuestions(pending).map(q=>q.id),['reviewer-posts']);
 assert.deepEqual(chooseQuestions(deriveClaims({messages:[review,'老师自己发的留言直接发布。']})),[]);
});

test('full workflow materials retain their origin and do not override user choices or promote knowledge',async()=>{
 const {buildWorkflowEvidence}=await import('../server/requirements/space/agents/workflow/packets.mjs');
 const {buildConversationSourceBundle}=await import('../server/requirements/space/hci/conversation-sources.mjs');
 const {canStartUnified}=await import('../server/core/unified-intake.mjs');
 const source={id:'source.doc.1',name:'班级说明',text:review};
 const bundle=buildConversationSourceBundle({projectId:'fixture',requestId:'msg001',userMessages:[{id:'source.user.1',text:'请按附件做班级留言。'}],userMaterials:[source]});
 assert.equal(canStartUnified({quickPrototype:true,text:bundle.userMessages[0].text,materials:bundle.userMaterials}),false);
 const evidence=buildWorkflowEvidence({sourceBundle:bundle});
 const claims=deriveClaims({messages:evidence.sources});
 assert.deepEqual(claims.map(c=>[c.origin,c.kind]),[['imported','hiddenBefore'],['imported','visibleAfter']]);
 assert.ok(claims.every(c=>c.sourceId===source.id&&source.text.slice(c.start,c.end)===c.quote));
 assert.deepEqual(deriveClaims({messages:[{kind:'knowledge',text:review},{kind:'transcript_archive',text:review},{kind:'assistant',text:review}]}),[]);
 assert.deepEqual(deriveClaims({messages:[{kind:'user_stated',text:'附件仅供参考，不需要审核。'},evidence.sources[1]]}),[]);
 const answered=deriveClaims({messages:[{id:'source.user.1',text:'给班级用，老师能管理留言。'},{id:'source.user.intakeAnswers',text:'老师审核通过后可见'}]});
 assert.deepEqual(chooseQuestions(answered),[]);assert.deepEqual(answered.map(c=>c.kind),['hiddenBefore','visibleAfter']);
 assert.ok(answered.every(c=>c.origin==='answer'&&c.sourceId==='source.user.intakeAnswers'));
});

test('an observed lower limit is no evidence of a separate fee exception',async t=>{
 const {compileCollection}=await import('../server/core/collection-draft.mjs');
 const source='起送调到 30，雨天免运费。';
 for(const min of [29,30,31]){
   const dir=createTempDir('lower-bound-');t.after(()=>removeTempDir(dir));
   const draft=compileCollection(source,{title:'订单',fields:[{id:'amount',kind:'integer',label:'订单金额（元）',required:true,min}],record:'订单',states:[]});
   const {space}=compileDraft(draft);createSpaceRecord(dir,space);
   const report=readPrototypeTrial(dir).businessCheck;
   assert.deepEqual(report.checks.map(c=>c.path),['minimum','waiver']);
   assert.deepEqual(report.checks.map(c=>c.status),[min===30?'passed':'failed','unmeasured']);
   assert.notEqual(report.status,'passed');
 }
});

test('the proposed multi-sentence change preserves the old queue and never grants a different audience',async()=>{
 const {publicationDecision}=await import('../ui/shared/publication.js');
 const request='我们班用。学生发的留言必须由老师审核通过，其他同学才能看到。';
 const prior=publicationDecision(request);assert.equal(prior.reviewer,'老师');
 const change='老师自己也能发。老师发的直接给全班看，之前排队的学生留言照旧。';
 assert.equal(publicationDecision(change,prior)?.type,'direct');
 assert.deepEqual(deriveClaims({messages:[request,change]}).map(c=>c.kind),['hiddenBefore','visibleAfter','direct']);
 for(const text of [change.replace('全班','全校'),change.replace('照旧','自动通过'),change.replace('学生','家长')])assert.equal(publicationDecision(text,prior),null);
});
