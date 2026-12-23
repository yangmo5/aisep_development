import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bind } from '../ladder/bind.mjs';
import { example } from './example.mjs';

function setup() {
  const contract=example();
  contract.commands[0].input.push({id:'note',type:'text'});
  for (const id of ['extra','other']) {
    contract.entities.push({...contract.entities[0],id});
    contract.queries.push({...contract.queries[0],id:`read${id}`,entity:id});
  }
  const level={actors:{a:{desc:'owner'}},checks:[
    {by:'a',do:'新增',input:{数量:4},save:'row'},
    {by:'a',do:'新增',input:{标注:'X',数量:3},save:'second'},
    {by:'a',list:'完整项目名',expect:['row','second']},
    {by:'a',read:'row',fields:{可用:true}},
    {by:'a',count:'附表',value:0},
    {by:'a',sum:{of:'明细',field:'数量'},value:0},
    {by:'a',count:'完整项目名',value:2},
  ],browser:{by:'a',do:'调整',target:'row',input:{变化量:2}},compare:['行号']};
  const response={roles:{a:'member'},entities:{完整项目名:'item',附表:'extra',明细:'other'},
    actions:{新增:{id:'create',inputs:{数量:'qty',标注:'note'}},调整:{id:'change',inputs:{变化量:'delta'}}},
    queries:contract.queries.map(q=>({id:q.id,fields:{行号:'_id',数量:'qty',可用:'active'}})),
    ambiguous:[],button:'调整'};
  return {contract,level,response};
}

async function apply({contract,level,response}, saved) {
  const calls=[];
  const binding=await bind({contract,level,controls:['调整'],saved,ask:async(stage,prompt,data)=>{
    calls.push({stage,data});
    return JSON.stringify(response);
  }});
  assert.equal(calls.length,1);
  assert.equal(calls[0].stage,'binding');
  return {data:calls[0].data,binding};
}

test('the binder receives the exact current vocabulary, including sums, compare, rejected inputs and desktop-only actions',async()=>{
  const options=setup();
  options.level.checks[1].reject='限额';
  delete options.level.checks[1].save;
  options.level.checks[2].expect=['row'];
  options.level.checks[6].value=1;
  const {data,binding}=await apply(options);
  assert.deepEqual(data.requiredEntities,['完整项目名','附表','明细']);
  assert.deepEqual(data.requiredActions,{新增:['数量','标注'],调整:['变化量']});
  assert.deepEqual(data.requiredFields,['可用','数量','行号']);
  assert.equal(binding.actions.调整.target,'id');
});

test('a changed level with a saved alias needs no old creation inputs or entity name',async()=>{
  const opts=setup();
  opts.level={actors:opts.level.actors,checks:[{by:'a',detail:'row',visible:true},
    {by:'a',read:'row',fields:{数量:3}},{by:'a',do:'调整',target:'row',input:{变化量:1}}]};
  opts.response.entities={};
  delete opts.response.actions.新增;
  const saved=new Map([['row',{entity:'item',id:1}]]);
  const {data}=await apply(opts,saved);
  assert.deepEqual(data.requiredEntities,[]);
  assert.deepEqual(data.requiredActions,{调整:['变化量']});
  assert.deepEqual(data.requiredFields,['数量']);
  assert.deepEqual(data.records,{row:'item'});
  opts.response.actions.新增={id:'create',inputs:{数量:'qty'}};
  await assert.rejects(apply(opts,saved),{code:'BINDING_INVALID'});
});

test('unused inputs, shortened nouns and genuine ambiguity cannot silently bind',async()=>{
  for (const mutate of [
    ({level})=>{ delete level.checks[1].input.标注; },
    ({response:r})=>{r.entities.项目=r.entities.完整项目名;delete r.entities.完整项目名;},
    ({response:r})=>{r.ambiguous=['调整'];},
    ({response:r})=>{delete r.actions.调整.inputs.变化量;},
    ({response:r})=>{delete r.queries[0].fields.可用;},
  ]) {
    const opts=setup();mutate(opts);
    await assert.rejects(apply(opts),{code:'BINDING_INVALID'},String(mutate));
  }
});


function changeWithHistory() {
  const opts=setup();
  opts.level={change:true,actors:opts.level.actors,checks:[{by:'a',detail:'row',visible:true},
    {by:'a',do:'调整',target:'row',input:{变化量:1}}]};
  opts.response.entities={完整项目名:'item'};
  return opts;
}
const history = new Map([['row',{entity:'item',id:1,input:{数量:1,标注:'old'}}]]);

test('a change projects earlier entity and action mappings out of the active binding',async()=>{
  const {binding,data}=await apply(changeWithHistory(),history);
  assert.deepEqual(data.requiredEntities,[]);
  assert.deepEqual(data.requiredActions,{调整:['变化量']});
  assert.deepEqual(Object.keys(binding.entities),[]);
  assert.deepEqual(Object.keys(binding.actions),['调整']);
  assert.equal(binding.actions.调整.id,'change');
});

test('prior mappings cannot fill a missing key, duplicate an id, bypass ambiguity or introduce unrelated entities',async()=>{
  for (const mutate of [
    ({level})=>level.checks.push({by:'a',list:'规定的完整名称',expect:['row']}),
    ({response:r})=>{delete r.actions.调整;},
    ({response:r})=>{delete r.actions.调整.inputs.变化量;},
    ({response:r})=>{r.actions.另一调整=r.actions.调整;},
    ({response:r})=>{r.entities.另一个名称='item';},
    ({response:r})=>{r.entities.附表='extra';},
    ({response:r})=>{r.actions.新增.inputs.数量='missing';},
    ({response:r})=>{r.ambiguous=['调整'];},
  ]) {
    const opts=changeWithHistory();mutate(opts);
    await assert.rejects(apply(opts,history),{code:'BINDING_INVALID'},String(mutate));
  }
});

const questions=[
  {text:'谁能录入和撤回？',options:['仅本人','由负责人代办']},
  {text:'什么时候公开？',options:['马上','确认后']},
  {text:'如何计算？',options:['逐条四舍五入','汇总后取整']},
];
async function clarify(topics) {
  const {contract,level,response}=setup();
  level.mustAsk=['换算方式','操作人'];
  return bind({contract,level,decisions:questions,controls:['调整'],ask:async(stage,prompt,data)=>{
    assert.deepEqual(data.topics,level.mustAsk);
    return JSON.stringify({...response,topics});
  }});
}

test('named clarification evidence follows required topics, independent of card order and extra questions',async()=>{
  await clarify({操作人:'谁能录入和撤回？',换算方式:'汇总后取整'});
  await clarify(['如何计算？','谁能录入和撤回？']); // archived replies
});

test('missing, substituted, invented or positionally shifted evidence is still a question failure',async()=>{
  for(const topics of [null,{}, {操作人:'仅本人'}, {登记人:'仅本人',换算方式:'如何计算？'},
    {操作人:'仅本人',换算方式:null}, {操作人:'仅本人',换算方式:'向上取整'},
    {操作人:'仅本人',换算方式:'如何计算？',额外:'马上'}, ['谁能录入和撤回？','什么时候公开？','如何计算？']]) {
    await assert.rejects(clarify(topics),{code:'BINDING_INVALID',layer:'question'});
  }
});

test('one business choice can require independent evidence from multiple questions or options',async()=>{
  const selection=['谁能录入和撤回？','仅本人'];
  await clarify({操作人:selection,换算方式:['如何计算？','汇总后取整']});
  await clarify({操作人:['谁能录入和撤回？','什么时候公开？'],换算方式:'如何计算？'});
  for (const evidence of [[],[null],[''],['谁能录入和撤回？',''],['仅本人','仅本人'],['仅本人','未曾问过'],
    [['仅本人']],['仅本人','马上','如何计算？','汇总后取整','逐条'],'谁能录入和撤回？；什么时候公开？']) {
    await assert.rejects(clarify({操作人:evidence,换算方式:'如何计算？'}),{code:'BINDING_INVALID',layer:'question'});
  }
  await assert.rejects(clarify([['如何计算？'],['仅本人']]),{code:'BINDING_INVALID',layer:'question'});
});


test('the binder sees only what was asked, in front of interface mapping, without advice or supplied answers',async()=>{
  const {contract,level,response}=setup();
  level.mustAsk=['操作人'];
  const decisions=questions.map(q=>({...q,reason:'理由中提到撤回',source:'原话',quote:'片段',tradeoff:'后果',answer:'已经确认'}));
  await bind({contract,level,decisions,controls:['调整'],ask:async(stage,prompt,data)=>{
    assert.deepEqual(data.decisions,questions);
    assert.deepEqual(Object.keys(data).slice(0,2),['topics','decisions']);
    assert.match(prompt,/逐个动作.*同一题.*多道题/);
    return JSON.stringify({...response,topics:{操作人:[questions[0].text]}});
  }});
});

test('a fragment cannot stand in for an entire decision, even in the single string form',async()=>{
  for(const topics of [{操作人:'撤回',换算方式:'如何计算？'},['如何计算？','撤回']]) {
    await assert.rejects(clarify(topics),{code:'BINDING_INVALID',layer:'question'});
  }
});
