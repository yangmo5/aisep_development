import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewReady, adviseQuestions} from '../server/knowledge/decision-guidance.mjs';

const brief='先从实际业务出发，显示用户能看到的结果。';
const q=(text,first='本人办理')=>({text,options:[first,'其他人办理'],reason:'便于核对。',tradeoff:'影响实际办理结果'});
const card=rows=>rows.map(({text,options,reason},i)=>({id:`q${i}`,text,options:options.map((text,j)=>({text,id:`o${j}`})),recommendation:{kind:'ai',optionId:'o0',reason}}));
const noCall=()=>assert.fail('a completed brief must not trigger a separate ranking call');

test('a missing material decision can be reviewed even with an unrelated initial question',()=>{
  for(const [text,expected] of [
    ['做个乒乓球记分牌，家里人都用。','game-scoring-rules'],
    ['两人同时编辑同一条文稿，出现版本冲突怎么办？','concurrent-edits'],
    ['订单预占库存，允许部分发货后取消。','reserve-release'],
    ['做一个教室预约排期工具。','interval-policy'],
    ['帮我做一个合租室友分摊水费的工具。','allocation-total'],
  ]) {
    const review=reviewReady(text,{brief,decisions:[q('谁能开始？')]});
    assert.deepEqual(review?.practices.map(p=>p.id),[expected],text);
    assert.ok(review.practices[0].exceptions && review.practices[0].scope);
    assert.ok(!review.practices[0].check,'No verification examples in the intake prompt');
  }
});

test('only original words scope maintained knowledge, never a speculative draft',()=>{
  for(const text of ['两个计数器','表单登记工具','A personal lap counter','乒乓球记分牌，我要先到7分就赢','乒乓球只累计双方得分，不判胜负','一个人使用，输入数字后求和']) {
    assert.equal(reviewReady(text,{brief:'乒乓球记分牌，订单预占库存。',decisions:[]}),undefined,text);
  }
});

test('a single verified first choice needs no further model call or assumed answer',async()=>{
  for(const [text,question,first,id] of [
    ['我想做自己的乒乓球记分牌','本局怎么结束？','先到11分就赢，10平后须领先2分才能赢','game-scoring-rules'],
    ['两个人同时编辑文稿时发生版本冲突','冲突时怎么办？','保留我的草稿，显示最新版本','concurrent-edits'],
    ['订单预占库存，允许部分发货后取消','取消后如何处理？','释放剩余的预占量','reserve-release'],
  ]) {
    const decisions=[q('谁先办理？'),q(question,first)];
    assert.equal(reviewReady(text,{brief,decisions}),undefined,text);
    const questions=card(decisions),copy=structuredClone(questions);
    const result=await adviseQuestions(questions,decisions,text,noCall,brief);
    assert.deepEqual(questions,copy);
    assert.equal(result[0].recommendation.kind,'ai');
    assert.equal(result[1].recommendation.practice?.id,`knowledge.practice.${id}`);
    assert.equal(result[1].answer,undefined);
    assert.deepEqual(result[1].options,questions[1].options);
  }
});

test('no invented provenance when advice is incomplete, contrary, or outside declared scope',async()=>{
  const text='乒乓球记分牌';
  for(const [request,first] of [[text,'11分制'],[text,'先到11分，10平后不需要领先2分'],['网球记分牌','先到11分，10平后领先2分就赢'],['个人清单','保留我的草稿，显示最新版本']]) {
    const decisions=[q('怎么做？',first)];
    const [result]=await adviseQuestions(card(decisions),decisions,request,noCall,brief);
    assert.equal(result.recommendation.kind,'ai');
    if(request===text)assert.ok(reviewReady(text,{brief,decisions})?.practices.length);
  }
});

test('existing open conventions remain discoverable without borrowing another domain source',()=>{
  const review=reviewReady('一个人用的羽毛球记分牌，左右能加一分，可以清零。',{brief,decisions:[]});
  assert.ok(review?.review);
  assert.doesNotMatch(JSON.stringify(review),/game-scoring-rules|ITTF|乒乓|11/);
  assert.equal(reviewReady('一个人用的羽毛球记分牌，抢7分，不加赛',{brief,decisions:[]}),undefined);
  assert.equal(reviewReady('给会议室做预约排期',{brief,decisions:[1,2,3,4].map(i=>q(`决定 ${i}`))}),undefined);
});
