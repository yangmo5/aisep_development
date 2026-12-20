import test from 'node:test';
import assert from 'node:assert/strict';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {firstTrialStep} from '../ui/shared/first-trial-step.js';
const text='用颜色划分场地分区，最大 80 行和 80 列，点击上色，右击清空，支持 10 步撤销和重做，统计每种分区数量及空白。';
const complete={kind:'matrix',title:'区域图',item:'分区',max:80,depth:10,brush:false};
function prepare(...answers){
 const calls=[];
 const modelClient={chat:async messages=>{calls.push(messages);assert.ok(answers.length);return {content:JSON.stringify(answers.shift()),usage:{total_tokens:17}}}};
 const workflow=withUnifiedIntake({modelClient,prepareIntake:async packet=>({fallback:true,packet})},{});
 return {calls,workflow,run:()=>workflow.prepareIntake({text})};
}
test('when all choices are already stated, resolve an empty question set without asking or fabricating an answer',async()=>{
 const {calls,workflow,run}=prepare({tool:{kind:'matrix',ask:[]}},{tool:complete});
 const initial=await run();assert.deepEqual(initial.questions,[]);assert.equal(initial.receipt.calls,2);assert.equal(calls.length,2);
 assert.equal(calls[1][1].content,text);assert.match(calls[1][0].content,/"depth"/);
 const r=await workflow.draft({text,sourceBundle:{userMessages:[{id:'source.user.1',text}]}});
 assert.equal(r.meta.calls,2);assert.equal(r.meta.usage.total_tokens,34);assert.equal(r.draft.inputText,text);
 assert.equal(r.meta.surface.kind,'matrix');assert.equal(r.meta.surface.max,80);
});
test('complete declaration needs one pass, malformed questions or a second unresolved selection go to full analysis',async()=>{
 const first=prepare({tool:complete});assert.deepEqual((await first.run()).questions,[]);assert.equal(first.calls.length,1);
 for(const first of [{tool:{kind:'matrix',ask:['nonexistent']}},{tool:{kind:'matrix',ask:[],other:true}},{tool:{kind:'matrix',ask:[]},workspace:{}}]){
  const c=prepare(first);assert.ok((await c.run()).fallback);assert.equal(c.calls.length,1);
 }
 const wrong=prepare({tool:{kind:'matrix',ask:[]}},{tool:{kind:'matrix',ask:[]}});
 assert.ok((await wrong.run()).fallback);assert.equal(wrong.calls.length,2);
 const q=prepare({tool:{kind:'matrix',ask:['shape']}});assert.equal((await q.run()).questions[0].id,'matrix-shape');assert.equal(q.calls.length,1);
});
test('the first hint only offers a real operation on a register or a published edition',()=>{
 const hint=(kind,zh)=>firstTrialStep({surface:{kind}},zh);
 assert.doesNotMatch(hint('register',false),/filter/i);assert.match(hint('editions',true),/发布/u);
});
