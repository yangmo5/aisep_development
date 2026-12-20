import test from 'node:test';import assert from 'node:assert/strict';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {practiceEntries} from '../server/knowledge/practices.mjs';
import {checkedDesignCard} from '../server/core/question-group.mjs';
const text='展会工位开放给大家登记，复核后只让相关人员查看。';
const decision={source:'只让相关人员查看',text:'复核以后，谁还能看到工位安排？',options:['本人和负责人','仅负责人'],reason:'保留登记人查阅安排的权利。'};
const fixture=(...answers)=>{
 const calls=[];const api=withUnifiedIntake({modelClient:{async chat(messages){calls.push(messages);return {content:JSON.stringify(answers.shift()),usage:{total_tokens:17}}}},
  prepareIntake:async({shortcut})=>({fallback:true,shortcut}),draft:async()=>({fallback:true})},{intentFirst:true});
 const prepare=(s=text)=>api.prepareIntake({text:s,useTemplateDefaults:true,knowledgeEntries:practiceEntries(s)});
 return {calls,api,prepare};
};
test('an isolated business question sees no implementation catalogue, asks once and binds neither suggestion nor guessed result',async()=>{
 const {prepare,calls}=fixture({decisions:[decision]});const r=await prepare();assert.equal(r.receipt.calls,1);
 assert.ok(checkedDesignCard(r.questions));assert.equal(r.questions[0].recommendation.kind,'ai');assert.equal(calls[0][1].content,text);
 assert.doesNotMatch(calls[0][0].content,/"rules"|reviewForm|"collection"|Engineering defaults|workflow-v3/);
});
test('when no business choice is open, the original text is compiled once, counted and reused without a synthetic answer',async()=>{
 const s='记一下摄影地点和备注。';const {prepare,calls,api}=fixture({ready:true},{collection:{title:'摄影地点',record:'地点',fields:[{label:'地点',kind:'text',required:true},{label:'备注',kind:'text',required:false}],states:[],edit:true,remove:false}});
 const r=await prepare(s);assert.deepEqual(r.questions,[]);assert.equal(calls.length,2);assert.equal(r.receipt.calls,2);assert.equal(calls[1][1].content,s);
 const built=await api.draft({text:s,sourceBundle:{userMessages:[s]}});assert.equal(built.draftHash,r.receipt.draftHash);assert.equal(calls.length,2);assert.equal(built.meta.calls,2);assert.equal(built.meta.usage.total_tokens,34);
});
test('missing evidence, contradictory envelopes or a declaration instead of an intent do not bypass the decision stage',async()=>{
 for(const answer of [{ready:true,decisions:[decision]},{decisions:[{...decision,source:'不存在的条件'}]},{decisions:[{...decision,source:''}]},{expand:true},{collection:{title:'通用记录',record:'项目',fields:[{label:'题目',kind:'text',required:true}],states:[],edit:true,remove:true}}]){
  const {prepare,calls}=fixture(answer);const r=await prepare();assert.equal(r.fallback,true,JSON.stringify(answer));assert.equal(calls.length,1);assert.equal(r.shortcut.usage,17);
 }
});

test('question evidence indexes original quotes in order without putting a guessed decision on the card',async()=>{
 const q1={...decision,source:'复核后 只让相关人员查看',span:{start:555,end:777}};
 const q2={...decision,source:'参加时段有冲突',text:'两个时段冲突，保留哪一个？',options:['保留先报的时段','可以替换成后报的时段']};
 const s='工位 🪟：参加时段有冲突要管。\n复核后\r\n  只让相关人员查看。';
 const {prepare}=fixture({decisions:[q1,q2]});const r=await prepare(s);
 assert.ok(checkedDesignCard(r.questions));assert.equal(r.receipt.calls,1);assert.equal(r.receipt.promptVersion,'unified/intent-4');
 assert.deepEqual(r.receipt.sources.map(({questionId,start,end})=>[questionId,s.slice(start,end)]),[
  [r.questions[0].id,'复核后\r\n  只让相关人员查看'],[r.questions[1].id,'参加时段有冲突']]);
 assert.ok(r.questions.every(q=>!('source' in q)&&!('span' in q)));
 for(const source of ['相关人 员查看','参加时段有冲突 复核后','复核后只让大家查看']){
   assert.equal((await fixture({decisions:[{...q1,source}]}).prepare(s)).fallback,true);
 }
});
test('an unrepresented expansion falls back once with the total number of real calls and no invented answers',async()=>{
 const {prepare,calls}=fixture({ready:true},{unsupported:true});const r=await prepare();
 assert.ok(r.fallback);assert.equal(calls.length,2);assert.equal(r.shortcut.calls,2);assert.equal(r.shortcut.usage,34);assert.equal(r.shortcut.answers,undefined);
});
