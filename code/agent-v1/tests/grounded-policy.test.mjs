import test from 'node:test';
import assert from 'node:assert/strict';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {checkedDesignCard} from '../server/core/question-group.mjs';

function engine(...replies){
  return withUnifiedIntake({modelClient:{async chat(){return {content:JSON.stringify(replies.shift()),usage:{total_tokens:11}}}},
    prepareIntake: async ({shortcut})=>({fallback:true,shortcut})});
}
const source='有些可以追加说明';
const question={source,text:'哪类记录可以追加说明？',options:['仅退回的记录可以追加','仅通过的记录可以追加'],reason:'退回后可以解释原因，方便处理。'};
const text='登记稿件，标成通过或退回。'+source+'。';

test('a grounded choice in the default intake is bound to the original quote, separate from the submitted policy',async()=>{
  const out=await engine({decisions:[{...question,span:{start:0,end:1}}]}).prepareIntake({text});
  assert.ok(checkedDesignCard(out.questions));assert.equal(out.receipt.calls,1);
  assert.deepEqual(out.receipt.sources,[{questionId:out.questions[0].id,start:text.indexOf(source),end:text.indexOf(source)+source.length}]);
  assert.equal(out.questions[0].recommendation.kind,'ai');assert.ok(!('answer' in out.questions[0]));
});
test('a claim of source evidence that does not occur in the input cannot create a grounded card',async()=>{
  const r=await engine({decisions:[{...question,source:'退款后一律不能更改'}]}).prepareIntake({text});
  assert.equal(r.fallback,true);assert.equal(r.shortcut.calls,1);
});
test('a legacy card without quotes remains readable without fabricated evidence and does not bleed into a later request',async()=>{
  const {source,...old}=question;const api=engine({decisions:[old]},{unsupported:true});
  const one=await api.prepareIntake({text});assert.ok(checkedDesignCard(one.questions));assert.equal(one.receipt.sources,undefined);
  const two=await api.prepareIntake({text:'跟踪另一项任务'});assert.equal(two.fallback,true);
});
test('a code collection policy may be clarified while an ordinary list cannot replace redemption',async()=>{
  const text='领取码给同事代领时有些要核销。';
  const q={source:'有些要核销',text:'哪些代领要核销？',options:['全部代领都核销','仅指定的代领才核销'],reason:'避免重复领用。'};
  const r=await engine({decisions:[q]}).prepareIntake({text});assert.ok(checkedDesignCard(r.questions??[]));assert.equal(r.receipt.calls,1);
  for(const wrong of [{collection:{title:'物品'}},{decisions:[q],expand:true}])assert.ok((await engine(wrong).prepareIntake({text})).fallback);
});

test('a first, sourced decision discovered during expansion becomes the ordinary unanswered card',async()=>{
  const card=await engine({expand:true},{decisions:[question]}).prepareIntake({text});
  assert.ok(checkedDesignCard(card.questions??[]));assert.equal(card.receipt.calls,2);
  const [span]=card.receipt.sources;assert.equal(text.slice(span.start,span.end),source);
  for(const invalid of [{...question,source:'不存在'},null,{...question,source:undefined}]){
    const bad=await engine({expand:true},{decisions:[invalid]}).prepareIntake({text});
    assert.equal(bad.fallback,true);assert.equal(bad.shortcut.calls,2);
  }
});

test('a follow-up catalogue sees the exact user answer but never opens another card on the same choice',async()=>{
  const calls=[];const answered={source:'有些可以追加说明',text:question.text,options:question.options,reason:question.reason};
  const replies=[{decisions:[question]},{expand:true},{decisions:[answered]}];
  const api=withUnifiedIntake({modelClient:{async chat(m){calls.push(m);return {content:JSON.stringify(replies.shift())}}},draft:async({shortcut})=>({fallback:true,shortcut})});
  const {questions}=await api.prepareIntake({text});const answer='只能给已通过的稿件补充说明。';
  const {buildInitialIntake,initialIntakeSources}=await import('../server/requirements/space/hci/initial-intake.mjs');
  const {canonicalHash}=await import('../server/requirements/identity.mjs');
  const payload={text}, requestId='first.test', intake=buildInitialIntake({projectId:'p',requestId,questions,inputHash:canonicalHash(payload),frozenContext:{userMaterials:[]}});
  const sources=initialIntakeSources({text,payload,requestId,initialIntake:{userMaterials:[]},status:'intake-clarification',result:{intake}},[{questionId:questions[0].id,text:answer}]);
  const sourceBundle={userMessages:[{id:'source.user.1',text},...sources.userMessages],knowledge:sources.questions};
  const result=await api.draft({text:text+'\n'+answer,sourceBundle});assert.ok(result.fallback);assert.equal(result.shortcut.calls,2);
  assert.equal(calls[2][1].content,text+'\n'+answer);assert.ok(calls[2][0].content.includes(question.text));assert.ok(!result.questions);
});
