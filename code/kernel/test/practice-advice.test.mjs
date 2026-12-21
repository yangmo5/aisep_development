import test from 'node:test';
import assert from 'node:assert/strict';
import {dirname} from 'node:path';
import {tempFile} from './database.mjs';
import {createKernelTrial} from '../../agent-v1/server/core/kernel-trial.mjs';
import {validRecommendation} from '../../agent-v1/server/core/question-group.mjs';
import {choicePolicy} from '../../agent-v1/ui/space/clarification-card.js';
import {decisionPractices} from '../../agent-v1/server/knowledge/practices.mjs';

const cases=[
  ['旧订单在调价时怎么办？','已有订单按原价结算','新旧订单都按新价','change-history'],
  ['取消订单时，已预占的库存怎么办？','只释放剩余的预占量','释放整份预占量','reserve-release'],
  ['两人同时编辑发生冲突时怎么处理？','保留我的草稿，显示最新版本','覆盖对方的修改','concurrent-edits'],
  ['成员变化后，过去活动的名单怎么处理？','按活动当时的名单统计','跟随现在的名单','snapshot-membership'],
  ['同一笔入库单重试时库存怎么记？','相同单据只入库一次','每次都累加','stock-retry'],
  ['表单校验失败时怎么处理？','保留其他输入，只改出错的地方','清空后重填','form-errors'],
  ['How should a form handle validation errors?', 'Keep the other input and show the error','Start again','form-errors'],
  ['What happens to existing bookings after a price change?', 'Keep the agreed price','Apply the new price','change-history'],
];
const question=([text,yes,no])=>({text,options:[no,yes],tradeoff:yes+' / '+no,reason:'原建议适合另一种业务情形。'});
const advice=(q,practice,basis)=>({question:'q0',option:q.options[1],practice,basis,
  reason:/[a-z]{4}/iu.test(q.text)?'The submitted values stay intact.':'按原先约定完成这笔业务。'});
function session(t,decisions,review={recommendations:[]}) {
  const root=dirname(tempFile(t)),calls=[];
  const open=()=>{
    const k=createKernelTrial(root,{modelClient:{async chat(turns){
      calls.push(JSON.parse(turns.at(-1).content));
      const value=calls.length===1?{decisions}:review;
      return {content:typeof value==='string'?value:JSON.stringify(value),usage:{total_tokens:11}};
    }}});t.after(()=>k.close());return k;
  };
  return {calls,open};
}

test('knowledge is applied after a question exists, with a pinned source, one metered review and no automatic answer',async t=>{
  for(const row of cases){
    const [text,yes,no,name]=row;
    const basis=['preserve-existing','release-hold','keep-draft','historical-roster','prevent-double-use','preserve-input','preserve-input','preserve-existing'][cases.indexOf(row)];
    const {open,calls}=session(t,[question(row)],{recommendations:[advice(question(row),name,basis)]});const k=open();
    const turn=await k.submit({requestId:'q',text});
    const q=turn.result.intake.questions[0];
    assert.deepEqual(calls[0],{text});assert.equal(calls.length,2);
    assert.equal(calls[1].questions.length,1);assert.deepEqual(calls[1].questions[0].options,[no,yes]);
    assert.ok(calls[1].practices.some(p=>p.id===name && p.scope && p.exceptions));
    assert.equal(turn.result.trialWork.calls,2);assert.equal(turn.result.trialWork.knownTokens,22);
    assert.ok(turn.workSteps.some(s=>s.key==='advice'));
    assert.equal(k.view().kernel.current,undefined);assert.equal(turn.answers,undefined);
    assert.deepEqual(q.options.map(o=>o.text),[yes,no],name);
    const entry=decisionPractices().find(p=>p.id.endsWith('.'+name));
    assert.deepEqual(q.recommendation.practice,{id:entry.id,version:entry.version,hash:entry.hash});
    assert.ok(validRecommendation(q.recommendation,q.options));
    assert.notEqual(q.recommendation.reason,question(row).reason);
    assert.equal(choicePolicy(q).source,name+'@'+entry.version);
    if(text.startsWith('What') || text.startsWith('How'))assert.match(q.recommendation.reason,/^[A-Z]/);
    k.close();assert.deepEqual(open().turns()[0].result.intake,turn.result.intake);assert.equal(calls.length,2);
  }
});

test('a recommendation needs a supported, unique choice and a trusted practice, with no injection into the posted option',async t=>{
  const q=question(cases[0]);
  const reference=advice(q,'change-history','preserve-existing');
  for(const review of [null,'{',{}, {recommendations:[null]}, {recommendations:[reference,reference]},
    ...[{option:'我想编造的选择'},{option:q.options[0]},{basis:'imagined'},{practice:'stock-retry'},
      {reason:''},{question:'q1'},{option:q.options[1]+'。'}].map(r=>({recommendations:[{...reference,...r}]}))]) {
    const {open,calls}=session(t,[q],review);const k=open();
    const {result:{intake}}=await k.submit({requestId:'q',text:q.text});
    const [stored]=intake.questions;assert.equal(stored.recommendation.kind,'ai');
    assert.deepEqual(stored.options.map(o=>o.text),q.options);assert.equal(choicePolicy(stored).source,null);
    assert.equal(calls.length,2);assert.equal(k.turns().length,1);
  }
});

test('review only requested tradeoffs in one call and never re-rank a plain question or user answer',async t=>{
  const first={...question(cases[0]),tradeoff:undefined};
  const second=question(cases[1]),third=question(cases[2]);
  const {open,calls}=session(t,[first,second,third],{recommendations:[advice(first,'change-history','preserve-existing'),
    {...advice(second,'reserve-release','release-hold'),question:'q1'},
    {...advice(third,'concurrent-edits','keep-draft'),question:'q2'}]});
  const k=open();const {result:{intake}}=await k.submit({requestId:'q',text:'怎么处理？'});
  assert.deepEqual(calls[1].questions.map(q=>q.id),['q1','q2']);
  assert.deepEqual(intake.questions.map(q=>q.recommendation.kind),['ai','practice','practice']);
  assert.equal(calls.length,2);assert.equal(k.turns().length,1);
  const plain=session(t,[first]);await plain.open().submit({requestId:'q',text:first.text});assert.equal(plain.calls.length,1);
});

test('negation, partial release and incompatible exceptions are never credited by keyword alone',async t=>{
  for(const [row,option,id,basis] of [
    [cases[1],'不释放剩余的预占量','reserve-release','release-hold'],
    [cases[1],'释放全部库存','reserve-release','release-hold'],
    [cases[2],'保留草稿，但覆盖最新版本','concurrent-edits','keep-draft'],
    [cases[3],'丢弃当时名单','snapshot-membership','historical-roster'],
    [cases[4],'不是只入库一次，每次都累加','stock-retry','prevent-double-use'],
    [cases[5],'不保留输入','form-errors','preserve-input'],
    [cases[6],'Do not keep the input','form-errors','preserve-input'],
  ]) {
    const q=question([row[0],option,row[2]]);
    const {open}=session(t,[q],{recommendations:[advice(q,id,basis)]});
    const {result:{intake}}=await open().submit({requestId:'q',text:q.text});
    assert.equal(intake.questions[0].recommendation.kind,'ai',option);
  }
});
