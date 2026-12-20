import editions from '../software_engineering_templates/practices/manifest.json' with {type:'json'};
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {answerBatch, pageOf, questionTurn, receiptFor, showChoice, choicePolicy, presentQuestion} from '../agent-v1/ui/space/clarification-card.js';
import {createTranslator} from '../agent-v1/ui/shared/i18n.js';
import {equalityQuestion} from '../agent-v1/server/core/approval-boundary.mjs';
const q = id => ({id, text:`Which ${id}?`,required:true,options:[{id:'a',label:'Choice A',text:'Use A.'},{id:'b',label:'Choice B',text:'Use B.'}]});
const questions=['one','two','three','four'].map(q);
const intake={schema:'aisep-hci-initial-intake/1',hash:'hash1',requestId:'r1',questions};
const feedback={schema:'aisep-recurring-feedback-clarification/2',questionnaireHash:'hash2',requestId:'r2',revision:0,questions,working:{revision:5,hash:'current'}};
const start={requestId:'r1',result:{intake}},change={requestId:'r2',result:{clarification:feedback}};
for(const [kind,turn,card] of [['intake',start,intake],['feedback',change,feedback]]){
 test(kind+' keeps one active card, one ordered answer set and the exact receipt',()=>{
  const saved=new Map([['three','My own rule'],['two','Use A.'],['one','Use B.']]);
  assert.equal(answerBatch(questions,saved).missing,3);saved.set('four','Use B.');saved.set('one','Use A.');
  const {answers,missing}=answerBatch(questions,saved);assert.equal(missing,-1);assert.deepEqual(answers.map(a=>a.text),['Use A.','Use A.','My own rule','Use B.']);
  const response={requestId:'r3',answers,[kind==='intake'?'intakeRequestId':'feedbackRequestId']:card.requestId};
  const original=structuredClone(turn);assert.equal(questionTurn([original],feedback.working),kind==='intake'?null:original);
  assert.equal(questionTurn([original],kind==='intake'?null:feedback.working),original);
  if(kind==='intake')original.result.intake.confirmedByRequestId=response.requestId;
  assert.equal(questionTurn([original,response],feedback.working),null);
  assert.equal(receiptFor(original,[original,response]),response);
 });
}
test('legacy groups, stale versions, newer questions and optional blanks',()=>{
 assert.deepEqual(pageOf(6,5),{group:2,groups:2,step:2,count:2});
 assert.deepEqual(pageOf(4,2),{group:1,groups:1,step:3,count:4});
 assert.equal(questionTurn([change],{revision:6,hash:'new'}),null);
 assert.equal(questionTurn([start,{...start,requestId:'later'}],null).requestId,'later');
 assert.deepEqual(answerBatch([{...questions[0],required:false}],new Map()).answers,[]);
});
test('approval consequences are local, custom choices clear the last prediction, business rules are never delegated',()=>{
 const z=createTranslator(null,'zh-CN');assert.match(showChoice(equalityQuestion,equalityQuestion.options[0],z).impact,/审批|主管/);
 assert.equal(choicePolicy(equalityQuestion).delegate,false);assert.equal(choicePolicy(q('role')).recommendation,undefined);
 assert.equal(choicePolicy({id:'layout',text:'Which table layout should we use?'}).delegate,true);
 assert.equal(choicePolicy({id:'role',text:'Which role can edit the table layout?'}).delegate,false);
 assert.match(presentQuestion(equalityQuestion,z,'超过1000元需要主管审批，低于1000元待付款'),/1,?000/);
});

test('amount and quantity previews follow the original unit and only an explicit lower route',async()=>{
 const {boundaryPreview}=await import('../agent-v1/ui/space/clarification-card.js');
 const z=createTranslator(null,'zh-CN'),e=createTranslator(null,'en');
 assert.deepEqual(boundaryPreview('超过1000元主管审批，低于1000元直接待付款。',z).amounts,['999.99 元','1,000 元','1,000.01 元']);
 assert.equal(boundaryPreview('超过1000元主管审批，低于1000元直接待付款。',z).lower,'待付款');
 assert.deepEqual(boundaryPreview('超过50本需要审批，低于50本直接借出',z).amounts,['49 本','50 本','51 本']);
 assert.deepEqual(boundaryPreview('Above 1.01 CNY requires approval and below 1.01 CNY does not',e).amounts,['1 CNY','1.01 CNY','1.02 CNY']);
 assert.equal(boundaryPreview('超过50件需要审批，低于50件直接发货。',z).lower,'免审批');
 assert.equal(boundaryPreview('No number here',e),null);
});
test('only one unambiguous practice-backed recommendation can be offered',()=>{
 const question={text:'How should validation errors be shown?',options:[{id:'preserve',text:'Keep all fields after validation errors.'},{id:'clear',text:'Clear everything.'}]};
 assert.deepEqual(choicePolicy(question),{delegate:true,recommendation:'preserve',source:`form-errors@${editions.current}`});
 assert.equal(choicePolicy({...question,text:'Who may read fields after validation errors?'}).delegate,false);
 assert.equal(choicePolicy({...question,options:[...question.options,{id:'two',text:'Keep existing input.'}]}).recommendation,undefined);
});
