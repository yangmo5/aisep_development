import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {exercise} from './interaction-exercise.mjs';
import {reviewFormDraft} from '../server/core/review-form-draft.mjs';
import {validReviewForm} from '../server/requirements/space/measured-tools.mjs';
const plan={kind:'reviewForm',title:'展览说明校审',item:'展签',key:'展签号',editor:'撰写人',reviewer:'审阅人',direct:true,approved:'可印制',fields:[{name:'标题',type:'text'},{name:'说明',type:'text',multiline:true}]};
const input={v1:'油画',v2:'展品说明'};
const values=(id,data)=>({id,at:123,event:randomUUID(),...data});
test('submit by stable reference without a separate claim, return with reasons and preserve all revisions',async t=>{
 const {role,run,state}=await exercise(t,plan,reviewFormDraft);
 const op=(name,key,body,ok=true)=>run(name,values(key,body),ok);
 op('register','K1',{...input,v2:' '},false);op('register','K1',input);op('register','K1',input,false);op('register','K2',input);
 op('approve','K2',{},false);role('role.reviewer');op('return','K1',{reason:'  '},false);op('return','K1',{reason:'补年代'});op('approve','K2',{});op('approve','K1',{},false);
 role('role.owner',2);op('submit','K1',input,false);role('role.owner');op('submit','K1',{...input,v2:'补充版'});
 role('role.reviewer');op('return','K1',{reason:'请补作者'});role('role.owner');op('submit','K1',{...input,v2:'修订版'});
 role('role.reviewer');op('approve','K1',{});
 assert.deepEqual(state().events.filter(e=>e.reason).map(e=>e.reason),['补年代','请补作者']);
 assert.deepEqual(state().versions.filter(e=>e.record==='K1').map(e=>e.v2),['展品说明','补充版','修订版']);
 assert.ok(state().rows.every(r=>r.status==='approved'));
});
test('changing a reviewed field reopens only that record, preserving same values, caption changes and past decisions',async t=>{
 const {role,run,state,revise}=await exercise(t,plan,reviewFormDraft);const op=(name,key,body,ok=true)=>run(name,values(key,body),ok);
 op('register','A',input);op('register','B',input);role('role.reviewer');op('approve','A',{});op('approve','B',{});
 await revise('已通过的展签如修改说明就重新审核，改标题不用。',{recheck:['说明']});
 op('revise','A',input,false);role('role.owner',2);op('revise','A',input,false);role('role.owner');
 op('revise','A',input);assert.equal(state().rows[0].status,'approved');
 op('revise','A',{...input,v1:'展览'});assert.equal(state().rows[0].status,'approved');
 op('revise','A',{...input,v2:' '},false);op('revise','A',{...input,v1:'展览',v2:'改写'});
 assert.deepEqual(state().rows.map(r=>r.status),['editing','approved']);role('role.reviewer');op('approve','A',{},false);
 role('role.owner');op('submit','A',{v1:'展览',v2:'改写'});role('role.reviewer');op('approve','A',{});
 assert.equal(state().rows[0].status,'approved');assert.equal(state().versions.length,3);
 assert.equal(validReviewForm({...plan,recheck:['丢失字段']}),false);
});

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../server/harness/process-application.mjs';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
test('author and reviewer see the same workflow in the plan, preview and independent package',()=>{
 const proposed={...plan,recheck:['说明']};const {draft}=reviewFormDraft('撰写人提交展签给审阅人。',proposed);
 const {space}=compileDraft(draft);const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 const view=describeProcessApplication({model,queryModule,operations,title:draft.title});assert.equal(view?.surface?.kind,'reviewForm');
 const app=processApplicationFiles(view)['public/app.js'];assert.match(app,/function createReviewFormView/);assert.match(app,/function deskControls/);assert.doesNotMatch(app,/requirement-space/);
 const working={hash:'a'.repeat(64),revision:3};const trial={working,surface:{plan:model.presentation.surface}};
 const summary=projectUnderstanding(trial,working,{locale:'zh-CN'});
 const text=JSON.stringify(summary?.rows);for(const label of ['撰写人','审阅人','可印制','退回','说明','重新'])assert.ok(text?.includes(label),text);
});

import {measuredTools,chooseMeasured} from '../server/core/measured-intake.mjs';
test('submission questions allow an author to submit directly and preserve the existing claim option',()=>{
 const [question]=chooseMeasured('reviewForm',['process']);
 assert.ok(question.options.some(o=>o.id==='directReview'));
 assert.ok(question.options.some(o=>o.id==='claimReview'));
 const {instructions}=measuredTools.get('reviewForm').prompt({asked:question.text});
 for(const word of ['direct','multiline','recheck','approved'])assert.match(instructions,new RegExp(word));
});
test('claim-based approval covers a successful save and return as well as optional field feedback',()=>{
 for(const fieldNotes of [false,true]){
  const {direct,...rest}=plan;const {draft}=reviewFormDraft('撰写人先认领，提交后由审阅人审核。',{...rest,fieldNotes,recheck:['说明']});
  const {space}=compileDraft(draft);assert.ok(space);
  const allowed=draft.scenarios.flatMap(s=>s.steps.filter(step=>step.expect.status==='allowed').map(s=>s.actionId));
  for(const {id} of draft.actions)assert.ok(allowed.includes(id),id);
  assert.ok(draft.scenarios.every(s=>s.steps.length<=8));
 }
});

import {firstTrialStep} from '../ui/shared/first-trial-step.js';
test('direct submission has a working first gesture and expresses the user-stated outcome without repeating the verb',()=>{
 const raw='设计人员提交图样，由复核员通过后才可投产。';
 const {meta}=reviewFormDraft(raw,{...plan,approved:'通过'});
 const step=firstTrialStep(meta,true);assert.doesNotMatch(step,/认领/);assert.match(step,/提交/);assert.match(step,/审阅人/);
 assert.doesNotMatch(firstTrialStep(meta,false),/claim/i);assert.equal(meta.surface.approved,'可投产');
 const working={hash:'a'.repeat(64),revision:3},trial={working,surface:{plan:{...plan,approved:'通过'}}};
 assert.doesNotMatch(JSON.stringify(projectUnderstanding(trial,working,{locale:'zh-CN'}).rows),/通过后通过/);
});

// Desktop intake: no record-format interview for a business request.
test('a field-only route asks the compiler for the form without manufacturing a user answer',async()=>{
 const {withUnifiedIntake}=await import('../server/core/unified-intake.mjs');
 const text='展签校审，撰写人交稿，审阅人可以退回修改，通过后可印制。';
 const saved={...plan};delete saved.recheck;
 const calls=[];const api=withUnifiedIntake({modelClient:{async chat(messages){calls.push(messages);return {content:JSON.stringify({tool:calls.length===1?{kind:'reviewForm',ask:['fields']}:saved})}}},
  prepareIntake:async()=>assert.fail('unexpected fallback'),draft:async()=>assert.fail('unexpected draft')});
 const result=await api.prepareIntake({text});assert.equal(calls.length,2);assert.equal(result.questions?.length??0,0);
 assert.ok(calls.every(m=>m.at(-1).content===text));assert.equal(result.receipt.calls,2);
 const body=calls[0][0].content;assert.ok(body.includes('holderField'));assert.doesNotMatch(body,/"kind":"reviewForm","ask":\["fields"/);
 const ready=await api.draft({text,sourceBundle:{userMessages:[text]}});assert.equal(ready.draftHash,result.receipt.draftHash);
});
