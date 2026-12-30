import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { alice, example } from './example.mjs';

const words='New items start at zero instead of the entered quantity.';
const root=mkdtempSync(join(tmpdir(),'aisep-preservation-outcome-'));
const create=qty=>({actor:alice,command:'create',input:{qty},expect:{status:'ok',id:1}});
const read=qty=>({actor:alice,query:'own',input:{},expect:{status:'ok',rows:[{_id:1,qty}]}});
function specimen() {
  const before=example(); before.queries[0].fields=['_id','qty'];
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create(2),read(2)]}];
  const after=structuredClone(before);
  after.commands[0].effects[0].set.qty=0;
  const witness={id:'differentQuantity',sources:['current'],steps:[create(3),read(0)]};
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'current',text:words}],
    scenarios:[witness],passedIds:['differentQuantity'],aligned:true,disagreements:[]};
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  return {before,after,verification};
}

test('a noncomparable independently passing outcome is localized rather than treated as permission to change the old result',()=>{
  const {before,after,verification}=specimen();
  assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[words]}),error=>{
    assert.equal(error.code,'BUSINESS_REGRESSION');
    assert.deepEqual(error.diagnostic,{rule:'oldFlow',step:2,reason:'OUTCOME_EVIDENCE_MISSING',
      operation:'queries.own',roles:['member'],expected:read(2).expect,actual:read(0).expect});
    return true;
  });
});

test('the same value transition in another business context cannot replace an old outcome',()=>{
  const before=example();
  before.entities[0].fields.push({id:'category',type:'text',required:true});
  before.commands[0].input.push({id:'category',type:'text',required:true});
  before.commands[0].effects[0].set.category=['input','category'];
  before.commands[0].modifies.push('item.category');
  before.queries[0].fields=['_id','qty'];
  const createFor=category=>({actor:alice,command:'create',input:{qty:2,category},expect:{status:'ok',id:1}});
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[createFor('existing'),read(2)]}];
  const after=structuredClone(before);
  after.commands[0].effects[0].set.qty=0; // Wrong: also changes the unrelated category.
  const text='Only newly classified items start at zero; existing items keep their quantity.';
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text}],
    scenarios:[{id:'otherCategory',sources:['s1'],steps:[createFor('new'),read(0)]}],
    passedIds:['otherCategory'],aligned:true,disagreements:[]};
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[text]}),
    error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.reason==='OUTCOME_EVIDENCE_MISSING');
});

function queriedContext(kind) {
  const before=example();
  before.entities[0].fields.push({id:'category',type:'text',required:true});
  before.commands[0].input.push({id:'category',type:'text',required:true});
  before.commands[0].effects[0].set.category=['input','category'];
  before.commands[0].modifies.push('item.category');
  before.queries[0].fields=['qty'];
  if (kind==='input') {
    before.queries[0].input=[{id:'category',type:'text',required:true}];
    before.queries[0].where=['and',before.queries[0].where,['eq',['row','category'],['input','category']]];
  }
  const createCategory=(category,id)=>({actor:alice,command:'create',input:{qty:2,category},expect:{status:'ok',id}});
  const readCategory=(which,qty)=>({actor:alice,query:'own',
    ...(kind==='input' ? {input:{category:which===1?'existing':'new'}} : {id:which,input:{}}),
    expect:{status:'ok',rows:[{qty}]}});
  const setup=[createCategory('existing',1),createCategory('new',2)];
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[...setup,readCategory(1,2)]}];
  const after=structuredClone(before);
  after.commands[0].effects[0].set.qty=0; // Incorrectly changes both categories.
  const text='Only newly classified items start at zero; existing items keep their quantity.';
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text}],
    scenarios:[{id:'otherQuery',sources:['s1'],steps:[...setup,readCategory(2,0)]}],
    passedIds:['otherQuery'],aligned:true,disagreements:[]};
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  return {before,after,text,verification,setup,readCategory};
}

for (const kind of ['input','id']) {
  test(`an equal value transition for another query ${kind} cannot replace the old result`,()=>{
    const {before,after,text,verification}=queriedContext(kind);
    assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[text]}),
      error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.reason==='OUTCOME_EVIDENCE_MISSING');
  });

  test(`a replayed outcome for the same query ${kind} can replace the old result`,()=>{
    const {before,after,text,verification,setup,readCategory}=queriedContext(kind);
    verification.scenarios.push({id:'sameQuery',sources:['s1'],steps:[...setup,readCategory(1,0)]});
    verification.passedIds.push('sameQuery');
    const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[text]});
    assert.deepEqual(result.preservation.replaced,[{scenario:'oldFlow',step:3,by:'sameQuery'}]);
  });
}

test('an independently authored same-context outcome is replayed before replacing the old value',()=>{
  const {before,after,verification}=specimen();
  verification.scenarios.push({id:'sameContext',sources:['current'],steps:[create(2),read(0)]});
  verification.passedIds.push('sameContext');
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[words]});
  assert.deepEqual(result.preservation.replaced,[{scenario:'oldFlow',step:2,by:'sameContext'}]);
  const stale=structuredClone(verification);
  stale.scenarios.find(item=>item.id==='sameContext').steps[0].expect={status:'ok',id:99};
  assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification:stale},{originals:[words]}),
    error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.reason==='OUTCOME_EVIDENCE_MISSING');
});

test('missing comparable outcome evidence does not cause a blind contract rewrite',async()=>{
  let revisions=0,requests=0;
  const preservation={reason:Object.assign(new Error('BUSINESS_REGRESSION'),{code:'BUSINESS_REGRESSION',
    diagnostic:{rule:'oldFlow',step:2,reason:'OUTCOME_EVIDENCE_MISSING',operation:'queries.own',roles:['member']}})};
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',totalPeerFixes:0,maxFixRounds:2,
    revise:async()=>{revisions++;return {error:'STOP'};},execution:{ask:()=>{requests++;}},
    checked:{},dir:mkdtempSync(`${root}/outcome-refusal-`),initial:{},sources:[],previous:{},orchestration:{}});
  assert.equal(result.healed,false);
  assert.equal(revisions,0);
  assert.equal(requests,0);
  assert.equal(preservation.reason.diagnostic.recovery,'COMPARABLE_CONTROL_UNAVAILABLE');
});

test('the old full-scenario supplement is rejected without rewriting the contract',async()=>{
  const {before,after,verification}=specimen();
  verification.sources[0].id='s1'; verification.scenarios[0].sources=['s1'];
  const previous={contract:before}, checked={contract:after,extern:{},verification};
  const originals=[words];
  let error;
  try { preserveBusiness(previous,checked,{originals}); } catch (caught) { error=caught; }
  assert.equal(error?.diagnostic?.reason,'OUTCOME_EVIDENCE_MISSING');
  const preservation={status:'rejected',reason:error};
  const calls=[];
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',totalPeerFixes:0,maxFixRounds:1,
    checked,initial:checked,previous,sources:[{text:words}],dir:mkdtempSync(`${root}/outcome-recovery-`),
    revise:async()=>{throw Error('must not rewrite contract');},
    execution:{ask:()=>async(stage,instruction,input)=>{
      calls.push({stage,instruction,input:structuredClone(input)});
      return JSON.stringify({actors:{a:{roles:['member']}},scenarios:[{id:'matching',sources:['s1'],steps:[
        {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
        {actor:'a',query:'own',expect:{rows:[{_id:1,qty:0}]}},
        {actor:'a',command:'create',input:{qty:'not a number'},expect:{reject:'TYPE'}},
        {actor:'a',query:'own',expect:{rows:[{_id:1,qty:0}]}},
      ]}]});
    }},
    orchestration:{preserve:value=>preserveBusiness(previous,value,{originals})},
  });
  assert.equal(result.healed,false,JSON.stringify(preservation.reason?.diagnostic));
  assert.equal(calls.length,1);
  const input=calls[0].input;
  assert.ok(input.previousControls[0].steps.every(step=>!Object.hasOwn(step,'expect')));
  assert.doesNotMatch(JSON.stringify(input),/"(?:actual|expected|guard|effects)"/u);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
  assert.deepEqual(checked.contract,after);
});

test('a conflicting or noncomparable supplement remains blocked without revising the contract',async()=>{
  for (const mode of ['conflict','different-context']) {
    const {before,after,verification}=specimen();
    verification.sources[0].id='s1'; verification.scenarios[0].sources=['s1'];
    const previous={contract:before},checked={contract:after,extern:{},verification},originals=[words];
    let error; try { preserveBusiness(previous,checked,{originals}); } catch (caught) { error=caught; }
    const preservation={status:'rejected',reason:error};
    let calls=0,revisions=0;
    const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
    const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',totalPeerFixes:0,maxFixRounds:1,
      checked,initial:checked,previous,sources:[{text:words}],dir:mkdtempSync(`${root}/outcome-rejection-`),
      revise:async()=>{revisions++;},
      execution:{ask:()=>async()=>{
        calls++;
        return JSON.stringify({actors:{a:{roles:['member']}},scenarios:[{id:'attempt',sources:['s1'],steps:[
          {actor:'a',command:'create',input:{qty:mode==='conflict'?2:3},expect:{id:1}},
          {actor:'a',query:'own',expect:{rows:[{_id:1,qty:mode==='conflict'?2:0}]}},
          {actor:'a',command:'create',input:{qty:'bad'},expect:{reject:'TYPE'}},
          {actor:'a',query:'own',expect:{rows:[{_id:1,qty:mode==='conflict'?2:0}]}},
        ]}]});
      }},
      orchestration:{preserve:value=>preserveBusiness(previous,value,{originals})},
    });
    assert.equal(result.healed,false,mode);
    assert.equal(revisions,0,mode);
    assert.equal(calls,1,mode);
    assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
  }
});

test('the outcome supplement respects the shared recovery budget and never grants a denied read',async()=>{
  const {before,after,verification}=specimen();
  const previous={contract:before},checked={contract:after,extern:{},verification};
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  let calls=0,revisions=0;
  for (const mode of ['exhausted','denial']) {
    const preservation={status:'rejected',reason:Object.assign(new Error('BUSINESS_REGRESSION'),{code:'BUSINESS_REGRESSION',
      diagnostic:{rule:'oldFlow',step:2,reason:'OUTCOME_EVIDENCE_MISSING',operation:'queries.own',roles:['member'],
        expected:{status:mode==='denial'?'denied':'ok'},actual:{status:'ok'}}})};
    const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',
      totalPeerFixes:mode==='exhausted'?1:0,maxFixRounds:1,checked,initial:checked,previous,sources:[{text:words}],
      dir:mkdtempSync(`${root}/outcome-budget-`),revise:async()=>{revisions++;},
      execution:{ask:()=>async()=>{calls++;}},orchestration:{}});
    assert.equal(result.healed,false,mode);
    assert.equal(preservation.reason.diagnostic.recovery,
      mode==='exhausted'?'COMPARABLE_REVIEW_BUDGET_EXHAUSTED':'COMPARABLE_CONTROL_UNAVAILABLE');
  }
  assert.equal(calls,0);
  assert.equal(revisions,0);
});

test('an invalid outcome supplement uses at most two requests and remains blocked',async()=>{
  const {before,after,verification}=specimen();
  verification.sources[0].id='s1'; verification.scenarios[0].sources=['s1'];
  const previous={contract:before},checked={contract:after,extern:{},verification},originals=[words];
  let error; try { preserveBusiness(previous,checked,{originals}); } catch (caught) { error=caught; }
  const preservation={status:'rejected',reason:error};
  let calls=0,revisions=0;
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',totalPeerFixes:0,maxFixRounds:1,
    checked,initial:checked,previous,sources:[{text:words}],dir:mkdtempSync(`${root}/outcome-invalid-`),
    revise:async()=>{revisions++;},execution:{ask:()=>async()=>{calls++;return '{';}},
    orchestration:{preserve:value=>preserveBusiness(previous,value,{originals})}});
  assert.equal(result.healed,false);
  assert.equal(calls,1);
  assert.equal(revisions,0);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
});
