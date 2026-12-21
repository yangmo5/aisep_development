import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { verifyExpectations } from '../gen/expectation.mjs';
import { testContract, replay } from '../runtime/replay.mjs';
import { example, alice, now } from './example.mjs';
import { tempFile } from './database.mjs';

function pair() {
  const contract = example();
  const op = contract.commands[1];
  op.effects[0].set={active:false};op.modifies=['item.active'];op.ensures=[];
  contract.queries[0].where=['and',['row','active'],['eq',['row','_createdBy'],['actor.id']]];
  contract.queries[0].fields=['_id','qty','active'];
  const initial = (qty,active)=>({item:[{_id:1,_rev:1,_createdAt:now,_createdBy:'a',qty,active}]});
  const read=(rows=[])=>({actor:alice,query:'own',expect:{status:'ok',rows}});
  const write=expect=>({actor:alice,command:'change',input:{id:1,delta:1},expect});
  const good={id:'before',sources:['s1'],initial:initial(4,true),steps:[
    read([{_id:1,qty:4,active:true}]),write({status:'ok',id:1}),read(),
  ]};
  const bad={id:'after',sources:['s1'],initial:initial(6,false),steps:[
    write({status:'denied',code:'GUARD',ruleId:'change'}),read(),
  ]};
  return {contract,good,bad};
}
async function run(t,{contract,good,bad}) {
  const dir=dirname(tempFile(t));
  const {verification}=await verifyExpectations({dir,candidate:{contract},sources:contract.sources,
    ask:async()=> JSON.stringify({scenarios:[good,bad]}),revise:async()=>({error:'UNRESOLVED'})});
  return {dir,verification};
}

test('separate initial-state probes require the same command to enact the single changed state and prove invisibility',async t=>{
  const data=pair();
  const {dir,verification:v}=await run(t,data);
  assert.equal(v.aligned,true);
  assert.equal(v.strictAligned,false);
  const evidence=v.denialDifferences[0];
  assert.equal(evidence.actual.code,'TARGET');
  assert.equal(evidence.expected.code,'GUARD');
  assert.equal(evidence.unchanged,true);
  assert.deepEqual(evidence.stateControl,{entity:'item',field:'active',id:1,source:'before'});
  assert.equal(JSON.parse(readFileSync(join(dir,'expectations.json'))).scenarios[1].steps[0].expect.code,'GUARD');
  assert.equal(replay(testContract(data.contract,v),undefined,{now:v.now}).passed,true);
});

test('an invisible record by itself is insufficient to reinterpret a rejected action',async t=>{
  for(const mutate of [
    p=>p.good.steps.shift(),
    p=>p.bad.steps.pop(),
    p=>p.bad.initial.item[0]._createdBy='other',
    p=>p.contract.commands[1].guard=['lt',['row','qty'],5],
    p=>p.contract.queries[0].where=['lt',['row','qty'],5],
    p=>p.contract.commands[1].effects[0].set={active:false,qty:1},
    p=>p.good.steps[1].input.delta=2,
    p=>p.contract.queries[0].limit=1,
  ]) {
    const data=pair();mutate(data);
    const {verification:v}=await run(t,data);
    assert.equal(v.aligned,false,String(mutate));
    assert.equal(v.denialDifferences,undefined);
  }
});


test('an impossible positive control cannot explain the original rejection even if the command repairs the invariant', async t=>{
  const data=pair();
  data.contract.invariants.push({id:'smallWhenActive',sources:['request'],
    check:['not',['exists','item',['and',['row','active'],['gt',['row','qty'],4]]]]});
  const {verification:v}=await run(t,data);
  assert.equal(v.aligned,false);
  assert.equal(v.denialDifferences,undefined);
  assert.equal(v.disagreements[0].actual.code,'TARGET');
});

// The same person can supply a positive control without a second reader. The
// previous action must change exactly one state field and retain the original row.
function lifecycle() {
  const {contract}=pair();
  const add=(qty,id)=>({actor:alice,command:'create',input:{qty},expect:{status:'ok',id}});
  const read=(id,qty)=>({actor:alice,query:'own',id,expect:{status:'ok',rows:qty ? [{_id:id,qty,active:true}] : []}});
  const call=expect=>({actor:alice,command:'change',input:{id:1,delta:1},expect});
  const good={id:'setup',sources:['s1'],steps:[add(1,1),read(1,1)]};
  const bad={id:'cycle',sources:['s1'],steps:[add(4,1),add(2,2),read(1,4),read(2,2),
    call({status:'ok',id:1}),read(1),read(2,2),call({status:'denied',code:'GUARD',ruleId:'change'}),read(1),read(2,2)]};
  return {contract,good,bad};
}

test('a hidden repeat separated by reads needs a retained state change and a stable visible control',async t=>{
  const data=lifecycle();
  const {dir,verification:v}=await run(t,data);
  assert.equal(v.aligned,true);
  assert.equal(v.strictAligned,false);
  const [proof]=v.denialDifferences;
  assert.deepEqual(proof.transition,{entity:'item',id:1,field:'active',controlId:2,commandStep:5});
  assert.equal(proof.unchanged,true);
  assert.equal(proof.expected.code,'GUARD');
  assert.equal(proof.actual.code,'TARGET');
  assert.equal(JSON.parse(readFileSync(join(dir,'expectations.json'))).scenarios[1].steps[7].expect.code,'GUARD');
  assert.equal(JSON.parse(readFileSync(join(dir,'observations-1.json')))[1].steps[7].passed,false);
  assert.equal(replay(testContract(data.contract,v),undefined,{now:v.now}).passed,true);
});

test('a missing control, a deleted target or an unrelated update cannot establish a hidden repeat',async t=>{
  for(const mutate of [
    ...[2,3,5,6,8,9].map(i=>p=>p.bad.steps.splice(i,1)),
    p=>p.bad.steps[7].input.delta=2,
    p=>p.bad.steps[7].actor={id:'b',roles:['member']},
    p=>p.bad.steps[9].expect.rows[0].qty=8,
    p=>p.bad.steps.splice(7,0,{...p.bad.steps[1],expect:{status:'ok',id:3}}),
    p=>p.contract.queries[0].limit=1,
    p=>p.contract.queries.push({...p.contract.queries[0],id:'also'}),
    p=>{p.contract.commands[1].effects=[{op:'delete',entity:'item'}];p.contract.commands[1].modifies.push('item.qty');},
    p=>{p.contract.commands[1].effects[0].set.qty=7;p.contract.commands[1].modifies.push('item.qty');},
  ]) {
    const data=lifecycle();mutate(data);
    const {verification:v}=await run(t,data);
    assert.equal(v.aligned,false,String(mutate));
    assert.equal(v.denialDifferences,undefined);
    assert.ok(v.disagreements.length>0);
  }
});
