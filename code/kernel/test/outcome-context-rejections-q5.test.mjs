import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { alice, example } from './example.mjs';

const words='New entries start at zero; prior refusals and unrelated state remain unchanged.';
const make=()=>({actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}});
const read=qty=>({actor:alice,query:'own',input:{},expect:{status:'ok',rows:[{_id:1,qty}]}});
const change=(delta,expect)=>({actor:alice,command:'change',input:{id:1,delta},expect});
const denied={status:'denied',code:'GUARD',ruleId:'change'};
const ok={status:'ok',id:1};

function setup(extra) {
  const before=example(); before.queries[0].fields=['_id','qty'];
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[make(),extra,read(2)]}];
  const after=structuredClone(before); after.commands[0].effects[0].set.qty=0;
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text:words}],
    scenarios:[{id:'witness',sources:['s1'],steps:[make(),read(0)]}],
    passedIds:['witness'],aligned:true,disagreements:[]};
  return {before,after,verification};
}

test('a double-proved, unchanged refusal need not be repeated before a comparable query',()=>{
  const {before,after,verification}=setup(change(0,denied));
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[words]});
  assert.ok(result.preservation.replaced.some(item=>item.scenario==='oldFlow' && item.step===3 && item.by==='witness'));
  assert.ok(result.preservation.held>=2);
});

test('an old refusal which now succeeds still blocks before the later query',()=>{
  const {before,after,verification}=setup(change(0,denied));
  after.commands[1].guard=true;
  assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[words]}),
    error=>error.code==='BUSINESS_REGRESSION' && (error.diagnostic.reason==='UNVERIFIED_PREDICATE' ||
      (error.diagnostic.rule==='oldFlow' && error.diagnostic.step===2)));
});

test('an omitted successful write remains part of context even when its changed field is not projected',()=>{
  const {before,after,verification}=setup(change(1,ok));
  for (const contract of [before,after]) {
    contract.commands[1].effects[0].set={active:false};
    contract.commands[1].modifies=['item.active'];
    contract.commands[1].ensures=[];
  }
  assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[words]}),
    error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.reason==='OUTCOME_EVIDENCE_MISSING');
});
