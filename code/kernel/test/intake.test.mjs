import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname,join } from 'node:path';
import { readFileSync,existsSync } from 'node:fs';
import {generateTurn} from '../gen/pipeline.mjs';
import {tempFile} from './database.mjs';

const text='我们想做个小工具登记物品转交，不要审核。';
const question={text:'谁可以登记和接手？',options:['交出人登记，接手人确认','任一人都可登记和接手'],reason:'双方能核对经手记录。'};
const card={decisions:[question]};
const askFor=(t,values,extra={})=>{
  const calls=[], dir=dirname(tempFile(t));
  const ask=async(stage,prompt,data,retry=0)=>{
    calls.push({stage,prompt,data:structuredClone(data),retry});
    assert.ok(values.length,'unexpected call');
    const next=values.shift();
    return typeof next==='string' ? next : JSON.stringify(next);
  };
  return {dir,calls,run:()=>generateTurn({dir,text,ask,...extra})};
};

test('both authoring modes wait for the person before any technical choices, even if a response also claims readiness',async t=>{
  for(const authoring of ['rdl','thin']) {
    const {run,dir,calls}=askFor(t,[{...card,ready:true,answer:question.options[0]}],{authoring});
    const turn=await run();
    assert.deepEqual(turn.decisions,[{source:text,...question}]);
    assert.equal(turn.contract,undefined);
    assert.deepEqual(calls.map(c=>c.stage),['intake']);
    assert.deepEqual(calls[0].data,{text});
    assert.doesNotMatch(calls[0].prompt,/rdl-k|借阅|modifies|guard|\.input|schema/i);
    assert.ok(!existsSync(join(dir,'contract.json')));
  }
});

test('a resumed intake sends the original question and actual answer, with no extra intent or practice call',async t=>{
  const answer='一人可代办，须记录双方的名字。';
  const initial=askFor(t,[card]);
  const {decisions}=await initial.run();
  const pending=askFor(t,[{},{}],{resume:{decisions,answer}});
  await assert.rejects(pending.run(),{code:'CONTRACT_INVALID'});
  assert.deepEqual(pending.calls.map(c=>[c.stage,c.retry]),[['contract',0],['contract',1]]);
  assert.equal(pending.calls[0].data.answer,answer);
  assert.deepEqual(pending.calls[0].data.decisions,[{text:question.text,answer}]);
  assert.ok(pending.calls.every(call=>!JSON.stringify(call.data).includes(question.reason)));
  assert.equal(pending.calls[0].data.text,text);
  const request=JSON.parse(readFileSync(join(pending.dir,'request.json')));
  assert.equal(request.answer,answer);assert.deepEqual(request.decisions,decisions);
});

test('missing evidence never discards the original negative constraint or supplies a model-written answer',async t=>{
  const {run,calls}=askFor(t,[{ready:true,evidence:['','审核通过','不需要批准',1],answer:'审核通过'},{},{}]);
  await assert.rejects(run(),{code:'CONTRACT_INVALID'});
  assert.deepEqual(calls.map(c=>[c.stage,c.retry]),[['intake',0],['contract',0],['contract',1]]);
  assert.deepEqual(calls[1].data,{text});
  assert.equal(calls[2].data.answer,undefined);
});

test('a quoted fragment cannot drop a negation or truncate a unit or a condition',async t=>{
  const request='个人自用。不要审核，不超过 100 元，提交后仅本人可见。';
  const {run,calls}=askFor(t,[{ready:true,evidence:['要审核','超过 100','提交后','不要审核','不超过 100 元','提交后仅本人可见。']},{},{}],{text:request});
  await assert.rejects(run(),{code:'CONTRACT_INVALID'});
  assert.deepEqual(calls[1].data,{text:request,evidence:['不要审核','不超过 100 元','提交后仅本人可见。']});
});

test('numeric punctuation inside a business value never delimits an excerpt',async t=>{
  const request='Keep the limit at 1,500.50 units. Do not round up.';
  const {run,calls}=askFor(t,[{ready:true,evidence:['Keep the limit at 1','500','50 units.','Do not round up.']},{},{}],{text:request});
  await assert.rejects(run(),{code:'CONTRACT_INVALID'});
  assert.deepEqual(calls[1].data,{text:request,evidence:['Do not round up.']});
});

test('an answer that explicitly points at an option keeps the visible choices as context but never copies the rationale',async t=>{
  const answer='第二个，但要加签收时间。';
  const {run,calls}=askFor(t,[{},{}],{resume:{decisions:[question],answer}});
  await assert.rejects(run(),{code:'CONTRACT_INVALID'});
  assert.deepEqual(calls[0].data.decisions,[{text:question.text,answer,options:question.options}]);
  assert.equal(calls[0].data.answer,answer);
});

test('an answer list must match the submitted text exactly and cannot lose or invent a question',async t=>{
  for(const replies of [[],['one','two'],['a different answer'],[null]]) {
    const {run,calls}=askFor(t,[],{resume:{decisions:[question],answer:'one',replies}});
    await assert.rejects(run(),{code:'ANSWER_REQUIRED'});assert.equal(calls.length,0);
  }
});

test('ordinary ordinal quantities do not turn rejected suggestions into instructions',async t=>{
  const answer='第一条记录仅自己能查看，第二条记录可公开。';
  const {run,calls}=askFor(t,[{},{}],{resume:{decisions:[question],answer}});
  await assert.rejects(run(),{code:'CONTRACT_INVALID'});
  assert.deepEqual(calls[0].data.decisions,[{text:question.text,answer}]);
});


test('intake considers prerequisite records before downstream choices, without making any of them compulsory',async t=>{
  for (const authoring of ['rdl','thin']) {
    const {calls,run}=askFor(t,[{ready:true,evidence:[]},{},{}],{authoring,text:'我只记自己的日常开销，不用其他人参与。'});
    await assert.rejects(run(),{code:'CONTRACT_INVALID'});
    assert.deepEqual(calls.map(c=>c.stage),['intake','contract','contract']);
    // An archived ready response still uses the old contract prompt. The new
    // first call should identify the origin and readership of shared work.
    assert.match(calls[0].prompt,/第一笔.*谁提供.*谁可以办理.*明细.*谁看/);
    assert.match(calls[0].prompt,/指定做法.*沿用/);
    assert.match(calls[0].prompt,/分工.*合在一题.*各人职责/);
    assert.match(calls[0].prompt,/不要虚构.*附加动作/);
    {
      const {prompt}=calls[1];
      assert.match(prompt,/第一笔.*已有.*谁.*提供/);
      assert.match(prompt,/原话.*可推知.*不.*追问/);
      assert.match(prompt,/相互独立.*分开.*紧密相关.*同一题.*各自/);
      assert.match(prompt,/不.*衍生.*挤掉/);
    }
    assert.deepEqual(calls[1].data,{text:'我只记自己的日常开销，不用其他人参与。'});
  }
});

test('the full source survives a card, but a partial quote cannot reverse an instruction for either author',async t=>{
  const request='不要审核，上限是 1,200.50 元。';
  for (const authoring of ['rdl','thin']) {
    for (const [quote,keep] of [['要审核',false],['200.50 元',false],['不要审核',true]]) {
      const {run,calls}=askFor(t,[{decisions:[{...question,source:quote}]},{},{}],{text:request,authoring,answer:()=>question.options[0]});
      await assert.rejects(run(),{code:'CONTRACT_INVALID'});
      assert.equal(calls[1].data.text,request);
      assert.deepEqual(calls[1].data.decisions,[{text:question.text,answer:question.options[0],...(keep&&{quote})}]);
    }
  }
});

test('a duplicate key cannot silently replace a question or the options before the user sees them',async t=>{
  const valid=JSON.stringify([question]);
  for (const bad of [`{"decisions":${valid},"decisions":${valid}}`, `{"decisions":[{"options":["X","Y"],${JSON.stringify(question).slice(1)}]}`]) {
    const {run,calls}=askFor(t,[bad,card]);
    assert.deepEqual((await run()).decisions,[{...question,source:text}]);
    assert.deepEqual(calls.map(c=>[c.stage,c.retry]),[['intake',0],['question',1]]);
    assert.match(calls[1].data.failure,/duplicate/i);
    assert.equal(calls[1].data.previousOutput,bad);
    const failed=askFor(t,[bad,bad]);
    await assert.rejects(failed.run(),{code:'QUESTION_INVALID',attempts:2});
  }
});
