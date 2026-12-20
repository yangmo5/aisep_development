import {test} from 'node:test';
import assert from 'node:assert/strict';
import {withUnifiedIntake,isUnifiedQuestion} from '../server/core/unified-intake.mjs';
import {checkedDesignCard,resumeDesigned} from '../server/core/question-group.mjs';
import {presentQuestion,showChoice} from '../ui/space/clarification-card.js';
const setup=(...replies)=>{
 const calls=[];const api=withUnifiedIntake({modelClient:{async chat(messages){calls.push(messages);return {content:JSON.stringify(replies.shift())}}},prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})},{});
 return {api,calls};
};
const text='帮我算客人用工作间一共应该付多少钱。';
const question={text:'工作间怎么收费？可以举一次使用的例子。',options:['按实际用时收费','有起步价，再加超时费']};
const response='按小时收费，每小时 8 元，按整小时输入。留按天的记录并统计所有费用合计。';
const spec={kind:'worksheet',title:'工作间费用',inputs:[{key:'hours',label:'时长',unit:'小时',min:1,whole:true}],outputs:[{key:'fee',label:'应收',unit:'元',formula:'hours*8',digits:2}],journal:{item:'账单',date:'日期',remove:false,total:'fee'}};
test('the original billing question resumes the estimator with the exact formula, without an extra turn',async()=>{
 const {api,calls}=setup({worksheetQuestions:[question]},{tool:spec});
 const intake=await api.prepareIntake({text}),q=intake.questions?.[0];assert.ok(isUnifiedQuestion(q?.id));assert.equal(q.text,question.text);
 assert.deepEqual(checkedDesignCard(intake.questions),intake.questions);// New cards are independent of the implementation. Previously issued worksheet cards still resume.
 assert.match(calls[0][0].content,/"decisions"/);
 const changed=structuredClone(intake.questions);changed[0].text='other';assert.equal(checkedDesignCard(changed),null);
 const userMessages=[{id:'source.user.1',text},{id:'source.user.intakeAnswers',text:response}];
 const entries=[{questionId:q.id,questionStart:0,questionEnd:q.text.length,answerStart:0,answerEnd:response.length}];
 const sourceBundle={userMessages,knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:userMessages[1].id,entries}}]};
 const result=await api.draft({text:text+'\n'+response,sourceBundle});assert.ok(result.validation?.ok);assert.equal(result.meta.surface.journal.total,'fee');assert.equal(calls.length,2);
 assert.ok(calls[1][0].content.includes(q.text));assert.match(calls[1][0].content,/total/);
 assert.equal(resumeDesigned('flow',sourceBundle,userMessages[1]),null);sourceBundle.knowledge[0].text='替换';assert.equal(resumeDesigned('worksheet',sourceBundle,userMessages[1]),null);
});
test('underspecified estimates use a relevant fallback and never assume inventory for fees or scientific measures',async()=>{
 for(const [input,locale,topic] of [[text,'zh-CN',/费|钱/],['Estimate the cost of a ride','en',/charge|price|cost/i],['计算两个传感器的偏差','zh-CN',/计算|公式/]]){
  const {api}=setup({tool:{kind:'worksheet',title:'Tool'}});const card=(await api.prepareIntake({text:input})).questions;
  assert.equal(card.length,1);const [q]=card;assert.ok(isUnifiedQuestion(q.id));assert.ok(checkedDesignCard(card));
  const title=presentQuestion(q,{locale,narrative:s=>s},input);assert.match(title,topic);const options=q.options.map(o=>showChoice(q,o,{locale,narrative:s=>s},input));
  assert.doesNotMatch([title,...options.map(o=>o.label)].join(' '),/尺寸|整包|余量|损耗|采购|stock|packages/i);
 }
});
test('an explicit formula has zero clarification turns and keeps a journal total without planning another call',async()=>{
 const {api,calls}=setup({tool:spec});const r=await api.prepareIntake({text:response});assert.deepEqual(r.questions,[]);assert.equal(calls.length,1);
});
