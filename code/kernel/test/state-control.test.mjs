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
