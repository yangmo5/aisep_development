import test from 'node:test';
import assert from 'node:assert/strict';
import {dirname} from 'node:path';
import {tempFile} from './database.mjs';
import {createKernelTrial} from '../../server/core/kernel-trial.mjs';
import {validRecommendation} from '../../server/core/question-group.mjs';
import {decisionPractices,practiceEntries,applicablePracticeEntries} from '../../server/knowledge/practices.mjs';
import {adviseQuestions} from '../../server/knowledge/decision-guidance.mjs';

test('practice review explicitly requests JSON for the structured response mode',async()=>{
  let instruction;
  const questions=[{id:'q0',text:'Which option?',options:[{text:'One'},{text:'Two'}]}];
  await adviseQuestions(questions,[{tradeoff:'One or two'}],'Choose a policy',async(stage,prompt)=>{
    assert.equal(stage,'advice');instruction=prompt;
    return '{"recommendations":[]}';
  });
  assert.match(instruction,/JSON/i);
});

const cases=[
  ['已有订单在调价时怎么办？','已有订单按原价结算','新旧订单都按新价','change-history','准备调价，旧单已经收了定金。'],
  ['取消订单时，已预占的库存怎么办？','只释放剩余的预占量','释放整份预占量','reserve-release','订单预占库存，允许部分发货后取消。'],
  ['两人同时编辑发生冲突时怎么处理？','保留我的草稿，显示最新版本','覆盖对方的修改','concurrent-edits'],
  ['成员变化后，过去活动的名单怎么处理？','按活动当时的名单统计','跟随现在的名单','snapshot-membership','每次出勤要保存名单，名单会变更。'],
  ['同一笔入库单重试时库存怎么记？','相同单据只入库一次','每次都累加','stock-retry'],
  ['表单校验失败时怎么处理？','保留其他输入，只改出错的地方','清空后重填','form-errors'],
  ['How should a form handle validation errors?', 'Keep the other input and show the error','Start again','form-errors'],
  ['What happens to existing bookings after a price change?', 'Keep the agreed price','Apply the new price','change-history'],
  ['乒乓球记分牌没有说明什么情况下结束一局，按什么规则？','按乒乓球常规，先到11分获胜，10比10后须领先2分','只累计双方分数，不判断胜负','game-scoring-rules'],
];
const question=([text,yes,no],supportedFirst=false)=>({text,options:supportedFirst?[yes,no]:[no,yes],tradeoff:yes+' / '+no,reason:'原建议适合另一种业务情形。'});
const advice=(q,practice,basis,index=1)=>({question:'q0',option:q.options[index],practice,basis,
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

test('scoped first choices keep their pinned source, one metered review and no automatic answer',async t=>{
  for(const row of cases.slice(0,-1)){
    const [asked,yes,no,name,text=asked]=row;
    const basis=['preserve-existing','release-hold','keep-draft','historical-roster','prevent-double-use','preserve-input','preserve-input','preserve-existing'][cases.indexOf(row)];
    const original=question(row,true);
    const {open,calls}=session(t,[original],{recommendations:[advice(original,name,basis,0)]});const k=open();
    const turn=await k.submit({requestId:'q',text});
    const q=turn.result.intake.questions[0];
    assert.deepEqual(calls[0],{text});assert.equal(calls.length,2);
    assert.equal(calls[1].questions.length,1);assert.deepEqual(calls[1].questions[0].options,[yes,no]);
    assert.ok(calls[1].practices.some(p=>p.id===name && p.scope && p.exceptions));
    assert.equal(turn.result.trialWork.calls,2);assert.equal(turn.result.trialWork.knownTokens,22);
    assert.ok(turn.workSteps.some(s=>s.key==='advice'));
    assert.equal(k.view().kernel.current,undefined);assert.equal(turn.answers,undefined);
    assert.deepEqual(q.options.map(o=>o.text),[yes,no],name);
    const entry=decisionPractices().find(p=>p.id.endsWith('.'+name));
    assert.deepEqual(q.recommendation.practice,{id:entry.id,version:entry.version,hash:entry.hash});
    assert.ok(validRecommendation(q.recommendation,q.options));
    assert.notEqual(q.recommendation.reason,question(row).reason);
    assert.equal(q.recommendation.kind,'practice');
    assert.equal(q.recommendation.practice.id.split('.').at(-1)+'@'+q.recommendation.practice.version,name+'@'+entry.version);
    if(text.startsWith('What') || text.startsWith('How'))assert.match(q.recommendation.reason,/^[A-Z]/);
    k.close();assert.deepEqual(open().turns()[0].result.intake,turn.result.intake);assert.equal(calls.length,2);
  }
});

test('a recommendation needs a supported, unique choice and a trusted practice, with no injection into the posted option',async t=>{
  const q=question(cases[0],true);
  const reference=advice(q,'change-history','preserve-existing',0);
  for(const review of [null,'{',{}, {recommendations:[null]}, {recommendations:[reference,reference]},
    ...[{option:'我想编造的选择'},{option:q.options[1]},{basis:'imagined'},{practice:'stock-retry'},
      {reason:''},{question:'q1'},{option:q.options[0]+'。'}].map(r=>({recommendations:[{...reference,...r}]}))]) {
    const {open,calls}=session(t,[q],review);const k=open();
    const {result:{intake}}=await k.submit({requestId:'q',text:cases[0][4]});
    const [stored]=intake.questions;assert.equal(stored.recommendation.kind,'ai');
    assert.deepEqual(stored.options.map(o=>o.text),q.options);assert.equal(stored.recommendation.practice,undefined);
    assert.equal(calls.length,2);assert.equal(k.turns().length,1);
  }
});

test('review only requested tradeoffs in one call and never re-rank a plain question or user answer',async t=>{
  const first={...question(cases[0]),tradeoff:undefined};
  const second=question(cases[1],true),third=question(cases[2],true);
  const {open,calls}=session(t,[first,second,third],{recommendations:[advice(first,'change-history','preserve-existing'),
    {...advice(second,'reserve-release','release-hold',0),question:'q1'},
    {...advice(third,'concurrent-edits','keep-draft',0),question:'q2'}]});
  const k=open();const {result:{intake}}=await k.submit({requestId:'q',text:'怎么处理？'});
  assert.deepEqual(calls[1].questions.map(q=>q.id),['q1','q2']);
  assert.deepEqual(intake.questions.map(q=>q.recommendation.kind),['ai','ai','ai']);
  assert.deepEqual(intake.questions.map(q=>q.options.map(o=>o.text)),[first.options,second.options,third.options]);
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
    const q=question([row[0],option,row[2]],true);
    const {open}=session(t,[q],{recommendations:[advice(q,id,basis,0)]});
    const {result:{intake}}=await open().submit({requestId:'q',text:row[4]??q.text});
    assert.equal(intake.questions[0].recommendation.kind,'ai',option);
  }
});

test('a scoring reference is scoped to a real rule decision, not a sport name or a counter',async t=>{
  const row=cases.at(-1);
  const score=source=>practiceEntries(source).filter(p=>p.id.endsWith('.game-scoring-rules'));
  for(const text of ['乒乓球馆预约','比赛报名表','只要一个左右计数器','round prices to match the catalog','game library','羽毛球计分板','乒乓球记分牌，抢7分','乒乓球只累计，不判胜负','table tennis scoreboard, first to 21 wins','ping pong scoreboard, no winner','我需要一个羽毛球和乒乓球共用的记分牌','Not a table tennis scoreboard, a volleyball scoreboard','羽毛球记分牌，不用乒乓球的通用规则','a scoreboard for ping pong and badminton']){
    assert.equal(score(text).length,0,text);
    const q=question(row,true),{open,calls}=session(t,[q],{recommendations:[advice(q,'game-scoring-rules','game-winning-score',0)]});
    const {result:{intake}}=await open().submit({requestId:'q',text});
    assert.equal(intake.questions[0].recommendation.kind,'ai',text);
    assert.ok(!calls[1].practices.some(p=>p.id==='game-scoring-rules'),text);
  }
  for(const text of ['我想做个乒乓球记分牌','A table tennis scoreboard','Ping-pong score keeper'])assert.equal(score(text).length,1,text);
  assert.equal(applicablePracticeEntries(score(row[0]),row[0]+'\n改成抢 7 分。',{}).length,0);
});

test('the option needs the complete rule and the review sees its actual source basis',async t=>{
  const row=cases.at(-1);
  for(const [option,kind] of [['11分制','ai'],['10 平后领先2分','ai'],['先到11分，10平后只需领先1分','ai'],['先到11分，10平后无需领先2分','ai'],['先到11分，10平后领先2分，15分封顶','ai'],['先到11分，10平后须领先2分获胜，结束后锁定比分','practice'],['First to 11 points, win by two after 10–10','practice']]){
    const q=question([row[0],option,row[2]],true),{open,calls}=session(t,[q],{recommendations:[advice(q,'game-scoring-rules','game-winning-score',0)]});
    const {result:{intake}}=await open().submit({requestId:'q',text:row[0]});
    if(kind==='practice')assert.equal(calls.length,1);
    else assert.match(calls[1].practices.find(p=>p.id==='game-scoring-rules').sourceNote,/11.*10/);
    assert.equal(intake.questions[0].recommendation.kind,kind,option);
  }
});

test('the host binds an unambiguous practice id without requiring the model to echo a second id',async t=>{
  const row=cases[1],q=question(row,true);
  const {open}=session(t,[q],{recommendations:[advice(q,'reserve-release',undefined,0)]});
  const {result:{intake}}=await open().submit({requestId:'q',text:row[4]});
  assert.equal(intake.questions[0].recommendation.basis,'release-hold');
  assert.equal(intake.questions[0].recommendation.kind,'practice');
});

test('a material convention omitted by a ready intake is reviewed after intake only, without manufacturing assent',async t=>{
  const text='我想做个自己用的乒乓球记分牌，左右两边都能一键加一分，能把比分清零重新开始。';
  const args=[], replies=[{ready:true,evidence:[text]}, {decisions:[{text:'怎样结束一局？',options:[cases.at(-1)[1],cases.at(-1)[2]],reason:'常规赛制'}]}];
  const k=createKernelTrial(dirname(tempFile(t)),{modelClient:{async chat(turns){
    args.push(JSON.parse(turns.at(-1).content)); return {content:JSON.stringify(replies.shift()),usage:{total_tokens:8}};
  }}});t.after(()=>k.close());
  const turn=await k.submit({requestId:'rule',text});
  assert.equal(turn.status,'clarification');assert.deepEqual(args[0],{text});
  assert.equal(args.length,2);assert.equal(args[1].practices.length,1);
  assert.match(args[1].practices[0].guidance,/11.*10/);
  assert.equal(turn.result.intake.questions[0].recommendation.kind,'practice');
  assert.equal(turn.answers,undefined);assert.equal(k.view().kernel.current,undefined);
  assert.deepEqual(turn.workSteps.map(s=>s.key),['received','intake','advice']);
});

test('explicit rules, ordinary counters and unrelated tools skip the extra review',async t=>{
  for(const text of ['做个乒乓球记分牌，先得 7 分直接赢。','做个乒乓球记分牌，只累计，不判胜负。','我想做一个左右计数器','乒乓球馆预约','乒乓球记分牌，按国际标准规则执行','乒乓球计分牌，自由计分，不需要领先两分','羽毛球记分牌，抢7分，不加赛','普通记分牌，左右计数不判输赢','乒乓球历史比分管理，录入已结束的比赛结果']) {
    const calls=[],k=createKernelTrial(dirname(tempFile(t)),{modelClient:{async chat(turns){
      calls.push(JSON.parse(turns.at(-1).content));return {content:JSON.stringify(calls.length===1?{ready:true}:{}),usage:{total_tokens:8}};
    }}});t.after(()=>k.close());
    await k.submit({requestId:'rule',text}).catch(()=>{});
    assert.equal(calls.length,3);assert.deepEqual(calls[1],{text});
  }
});

test('a live scoring task without a reviewed reference gets an open question, not a borrowed standard',async t=>{
  const args=[],text='一个人用的羽毛球记分牌，左右能加一分，可以清零。';
  const replies=[{ready:true}, {decisions:[{text:'一局怎么结束？',options:['按比赛规则结束','自由累计'],reason:'便于区分练习'}]}];
  const k=createKernelTrial(dirname(tempFile(t)),{modelClient:{async chat(turns){
    args.push(JSON.parse(turns.at(-1).content)); return {content:JSON.stringify(replies.shift()??{}),usage:{total_tokens:8}};
  }}}); t.after(()=>k.close());
  const turn=await k.submit({requestId:'other',text});
  assert.equal(turn.status,'clarification');assert.deepEqual(args[0],{text});
  assert.equal(args.length,2); assert.doesNotMatch(JSON.stringify(args[1]),/game-scoring-rules|ITTF|乒乓|11/);
  assert.equal(turn.result.intake.questions[0].recommendation.kind,'ai');
});
