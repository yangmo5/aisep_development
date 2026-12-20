import test from 'node:test';
import assert from 'node:assert/strict';
import {withProcessIntake,canStartProcess} from '../server/core/process-intake.mjs';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {checkedDesignCard} from '../server/core/question-group.mjs';

const text='各部门提交的采购单，其他部门在审批前只看得到总额，看不到明细。';
const shared={record:'采购单',group:'部门',summary:'总额',detail:'明细',kind:'integer'};
function workflow(reply,adapter=withUnifiedIntake){
  const calls=[];
  const intake=adapter({modelClient:{chat:async(messages)=>{
    calls.push(messages);return {content:JSON.stringify(reply),usage:{total_tokens:54}};
  }},prepareIntake:async packet=>({fallback:true,...packet})},{unified:true});
  return {intake,calls};
}
test('cross-group visibility asks only about gaps, without silently granting a role or repeating the stated condition',async()=>{
  const {intake,calls}=workflow({sharedSummary:shared});
  const result=await intake.prepareIntake({text});
  assert.equal(result.fallback,undefined);assert.equal(result.questions.length,4);
  assert.deepEqual(checkedDesignCard(result.questions),result.questions);
  assert.match(result.questions[0].text,/通过后/);assert.match(result.questions[0].options[0].text,/仍然只/);
  assert.match(result.questions[1].text,/谁/);assert.match(result.questions[2].text,/部门/);assert.match(result.questions[3].text,/总额/);
  assert.equal(calls.length,1);assert.equal(result.receipt.usage.total_tokens,54);
  assert.match(calls[0][0].content,/sharedSummary/);
});
test('an English brief with named teams and explicit reviewer only needs the decision after approval',async()=>{
  const text='Amber and Teal teams submit a report. Editor approves. Other teams see only the abstract before approval and cannot see notes.';
  const {intake}=workflow({sharedSummary:{record:'report',group:'team',groups:['Amber','Teal'],reviewer:'Editor',summary:'abstract',kind:'text',detail:'notes'}});
  const result=await intake.prepareIntake({text});
  assert.equal(result.questions.length,1);assert.match(result.questions[0].text,/after approval/i);
  assert.doesNotMatch(result.questions[0].text,/部门/);
});
test('a fabricated label, another policy, or extra data cannot be accepted as a limited summary alone',async()=>{
  for(const reply of [{sharedSummary:{...shared,summary:'税后金额'}},{sharedSummary:shared,workspace:{}},{sharedSummary:{...shared,approval:'sometimes'}}]){
    const {intake}=workflow(reply);
    assert.equal((await intake.prepareIntake({text})).fallback,true);
  }
});
test('the actual fast workflow entrance can pose the same questions in a single call',async()=>{
  assert.equal(canStartProcess({text,quickPrototype:true}),true);
  const {intake,calls}=workflow({sharedSummary:shared},withProcessIntake);
  const result=await intake.prepareIntake({text});
  assert.equal(result.questions?.length,4);assert.equal(calls.length,1);
  assert.match(calls[0][0].content,/sharedSummary/);
});
test('the card is distinct from ordinary workspace questions and never shortens an explicit extra approval rule',async()=>{
  for(const adapter of [withUnifiedIntake,withProcessIntake]){
    const ok=await workflow({sharedSummary:shared},adapter).intake.prepareIntake({text});
    assert.match(ok.questions[0].id,/^summary-/);
    for(const other of ['超过一万元需复审。','财务始终能看明细。','还要求每日自动备份。','除了总部，别的部门不能看。']){
      const bad=await workflow({sharedSummary:shared},adapter).intake.prepareIntake({text:text+other});
      assert.equal(bad.fallback,true,other);
    }
  }
});
