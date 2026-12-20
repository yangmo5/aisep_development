import assert from 'node:assert/strict';
import test from 'node:test';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const text=(key,label=key)=>({key,label,type:'text'});
const num=key=>({key,label:key,type:'integer'});
const refs=['mentor','learner'];
const id=k=>'rules.pair.'+k;
function sample(mode){
  const fixed=mode==='fixed';
  const actions=[{key:'register',label:'登记',inputs:[text('name'),num('quota')],effects:[{op:'insert',table:'people',values:{name:'name',quota:'quota',taken:'0'}}]},
    {key:'pair',label:'结对',inputs:[...refs.map(key=>({...text(key),ref:'people'})),text('venue')],
     checks:[{when:mode==='mixed'?"venue == '园区' || mentor != learner":"venue == '园区' || venue == '线上'",message:'请选择地点'}],
     effects:[{op:'insert',table:'pairs',values:{mentor:'mentor',learner:'learner',venue:'venue'}}]}];
  const pair=actions[1],invariants=[];
  if(fixed){
    pair.checks.push({when:'mentor != learner',message:'请选择不同的人'},...refs.map(k=>({when:`find(people, p => p.id == ${k}).taken < find(people, p => p.id == ${k}).quota`,message:'名额已用完'})));
    pair.effects.push({op:'update',table:'people',cases:refs.map(k=>({when:`id == ${k}`,set:{taken:'taken + 1'}}))});
  }else if(mode==='sum'){
    pair.checks.push({when:'mentor != learner',message:'请选择不同的人'},...refs.map(k=>({when:`count(pairs, r => r.mentor == ${k}) + count(pairs, r => r.learner == ${k}) < find(people, p => p.id == ${k}).quota`,message:'名额已用完'})));
  }else if(mode!=='mixed'){
    invariants.push({key:'different',label:'不同的人',when:'every(pairs, r => r.mentor != r.learner)'},
      {key:'counted',label:'共享名额',when:`every(people, p => count(pairs, r => ${mode==='conditional'?"r.venue == '园区' && ":''}(r.mentor == p.id || r.learner == p.id)) <= p.quota)`});
  }
  return {title:'结对',summary:'登记结对记录',tables:[{key:'people',label:'成员',fields:[text('name'),num('quota'),num('taken')]},
      {key:'pairs',label:'搭档',fields:[text('mentor'),text('learner'),text('venue')]}],actions,invariants,
    examples:[{name:'登记',steps:[{action:'register',input:{id:'a',name:'示例',quota:1},expect:'allowed'}]}]};
}
function setup(t,mode){
  const {draft}=compileComposableRules('记录结对，登记成员名称和名额，选择两位成员和活动地点。',sample(mode));
  const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
  const dir=createTempDir('input-choices-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir);let seq=0;
  function act(name,values,status='allowed'){
    const before=read(), input=Object.fromEntries(Object.entries(values).map(([k,v])=>[`rules.${name}.${k}`,v]));
    const result=updatePrototypeTrial(dir,{},{version:before.version,expectedRevision:before.revision,requestId:`act.${++seq}`,kind:'command',actionId:'action.rules.'+name,input});
    assert.equal(result.last.status,status,JSON.stringify(result.last));if(status==='denied')assert.equal(result.worldHash,before.worldHash);return result;
  }
  for(const member of ['a','b','c'])act('register',{id:member,name:'同名',quota:2});
  const pair=(mentor,learner,status,venue='园区')=>act('pair',{id:`row${seq}`,mentor,learner,venue},status);
  return {read,pair};
}
for(const mode of ['fixed','counted','sum'])test(`both selectors exclude only fully used IDs, including after a reload (${mode})`,t=>{
  const {read,pair}=setup(t,mode);
  const hints=()=>read().linkedRecords.choices;
  assert.deepEqual(hints()?.options?.[id('venue')],['园区','线上']);
  assert.deepEqual(hints()?.distinct,[[id('mentor'),id('learner')]]);
  pair('a','b');assert.equal(hints().blocked,undefined);
  pair('c','a');const full=hints().blocked;
  for(const ref of refs)assert.deepEqual(full[id(ref)].map(x=>x.key),['a']);
  pair('a','c','denied');pair('c','a','denied');pair('b','b','denied');
  assert.deepEqual(hints().blocked,full);pair('b','c');
  for(const ref of refs)assert.deepEqual(hints().blocked[id(ref)].map(x=>x.key).sort(),['a','b','c']);
});
test('a condition depending on the venue must not globally disable an available alternative',t=>{
  const {read,pair}=setup(t,'conditional');pair('a','b');pair('c','a');
  assert.equal(read().linkedRecords.choices?.blocked,undefined);pair('a','b','allowed','线上');
});
test('an alternative path is neither an enumeration nor unconditional inequality',t=>{
  const {read,pair}=setup(t,'mixed');const choices=read().linkedRecords.choices;
  assert.equal(choices?.options,undefined);assert.equal(choices?.distinct,undefined);pair('a','a');pair('b','c','allowed','别处');
});


import {inputPickers} from '../server/requirements/space/hci/linked-records.mjs';
import {linkedChoices} from '../server/requirements/space/hci/linked-choices.mjs';
const col=(fieldId,name='r')=>({op:'get',record:{op:'variable',name},fieldId});
const ref=id=>({op:'field',id});
const compare=(left,operator,right)=>({op:'compare',left,operator,right});
function projections(){
 const test=k=>({op:'some',as:'r',collection:ref('members'),predicate:compare(col('id'),'eq',ref(k))});
 const queries=['open','limited','children','nested','page'].map(id=>({id,rowVariable:'r',inputFields:[],source:ref('members'),
  projection:{op:'record',fields:{id:col('id')}},...(id==='limited'?{predicate:compare(col('status'),'eq',{op:'literal',value:'active'})}:{}),...(id==='page'?{window:{limitInputId:'limit'}}:{})}));
 const tables=queries.map(q=>({queryId:q.id,columns:['id'],key:'id',rows:[],create:[],links:q.id==='open'?[{inputId:'a',actionId:'link'}]:[],scoped:q.id==='children',hierarchy:q.id==='nested'}));
 const action={id:'link',inputFields:['a','b'].map(id=>({id,valueType:{kind:'text'}})),effects:[],allowedRoles:[],guard:{op:'all',args:[test('a'),test('b'),compare(ref('a'),'ne',ref('b'))]}};
 return {tables,candidate:{queryModule:{queries},model:{actions:[action],constraints:[]}}};
}
test('a filtered, nested or paged view cannot displace the visible full selector and the fixed side is still constrained',()=>{
 const {candidate,tables}=projections();
 for(const views of [tables,tables.toReversed()]){
  const map=inputPickers(candidate,views);assert.deepEqual(map,{a:'open',b:'open'});
  assert.deepEqual(linkedChoices(candidate,views,map)?.distinct,[['a','b']]);
 }
 assert.deepEqual(inputPickers(candidate,tables.slice(2)),{});
 assert.deepEqual(inputPickers(candidate,[tables[1]]),{a:'limited',b:'limited'});
});

test('required stored text alternatives reach the insert form, without treating a conditional as a domain',t=>{
 const spec=sample('mixed');spec.actions[1].checks=[];
 spec.invariants=[{key:'medium',label:'地点',when:"every(pairs, r => r.venue == '园区' || r.venue == '线上')"}];
 const {draft}=compileComposableRules('选择活动地点。',spec);const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('insert-choices-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 assert.deepEqual(readPrototypeTrial(dir).linkedRecords.choices?.options?.[id('venue')],['园区','线上']);
});

test('a comparison of columns carries the visible labels and operator, never an invented quota',t=>{
 const {read,pair}=setup(t,'fixed');pair('a','b');pair('c','a');
 assert.deepEqual(read().linkedRecords.choices.blocked[id('learner')][0].comparison,{left:'taken',right:'quota',operator:'lt'});
});

import {linkedChoiceIssue} from '../ui/studio/linked-records.js';
test('empty, singleton, stale and interchangeable choices are explained without a submission',()=>{
 const feedback=(a,b,shown={},tr=zh=>zh)=>linkedChoiceIssue(new Map([['a',{allowed:new Set(a),name:'一方',table:'人选'}],['b',{allowed:new Set(b),name:'另一方',table:'人选'}]]),shown,[['a','b']],tr);
 assert.match(feedback([],['v']),/暂无可选/);
 assert.match(feedback(['v'],['v']),/至少需要两条/);
 assert.equal(feedback([0],[1]),'');assert.equal(feedback([0,1],[0,1],{a:0,b:1}),'');
 assert.match(feedback([0,1],[0,1],{a:1,b:1}),/不同的记录/);
 assert.match(feedback([0,1],[0,1],{a:2,b:1},(zh,en)=>en),/unavailable/);
 assert.equal(feedback([0,1],[0,1],{a:1,b:0}),'');
});

import {prototypeLabel} from '../ui/studio/prototype-presentation.js';
test('a business label preserves its numeric ranges, dates and units in editors',()=>{
  for(const name of ['分数（1-10的整数）','月份（YYYY-MM）','Date (YYYY-MM-DD)','温度（-20-0℃）'])assert.equal(prototypeLabel({name}),name);
  assert.equal(prototypeLabel({id:'customer-name'}),'Customer name');
});

test('two different partial projections cannot decide the entire set of choices by declaration order',()=>{
 const {candidate,tables}=projections();const visible=tables[1];
 const partial=structuredClone(candidate.queryModule.queries[1]);partial.id='other';partial.predicate.right.value='closed';
 candidate.queryModule.queries.push(partial);const second={...visible,queryId:'other'};
 for(const views of [[visible,second],[second,visible]]){
  assert.deepEqual(inputPickers(candidate,views),{});
  assert.equal(inputPickers(candidate,[...views,tables[0]]).a,'open');
 }
});
