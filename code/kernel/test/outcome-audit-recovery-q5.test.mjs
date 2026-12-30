import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { alice, example } from './example.mjs';

const root=mkdtempSync(join(tmpdir(),'aisep-outcome-audit-'));
const words='New entries start at zero; other access and refusals stay unchanged.';
const create=qty=>({actor:alice,command:'create',input:{qty},expect:{status:'ok',id:1}});
const read=qty=>({actor:alice,query:'own',input:{},expect:{status:'ok',rows:[{_id:1,qty}]}});

function setup() {
  const before=example();
  before.queries[0].fields=['_id','qty'];
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create(2),read(2)]}];
  const after=structuredClone(before);
  after.commands[0].effects[0].set.qty=0;
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text:words}],
    scenarios:[{id:'other',sources:['s1'],steps:[create(3),read(0)]}],
    passedIds:['other'],aligned:true,disagreements:[]};
  const previous={contract:before},checked={contract:after,extern:{},verification};
  const preserve=value=>preserveBusiness(previous,value,{originals:[words]});
  let error;
  try { preserve(checked); } catch (caught) { error=caught; }
  assert.equal(error?.diagnostic?.reason,'OUTCOME_EVIDENCE_MISSING');
  return {previous,checked,preserve,preservation:{status:'rejected',reason:error}};
}

async function attempt(reply) {
  const ctx=setup(),calls=[];
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  const result=await healPreservationRegression({...ctx,ledger,lane:'lane-4-structural',
    totalPeerFixes:0,maxFixRounds:1,initial:ctx.checked,sources:[{text:words}],
    dir:mkdtempSync(`${root}/audit-recovery-`),revise:async()=>{throw Error('must not rewrite');},
    execution:{ask:()=>async(stage,instruction,input)=>{
      calls.push({stage,instruction,input:structuredClone(input)});
      if (calls.length===1) return JSON.stringify({actors:{a:{roles:['member']},v:{roles:['viewer']}},
        scenarios:[{id:'matching',sources:['s1'],steps:[
          {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
          {actor:'a',query:'own',expect:{rows:[{_id:1,qty:1}]}},
          {actor:'v',command:'create',input:{qty:3},expect:{reject:'ROLE'}},
        ]}]});
      return JSON.stringify(reply);
    }},orchestration:{preserve:ctx.preserve}});
  return {...ctx,result,calls};
}

test('a reconstructed supplemental scenario is rejected before a numerical self-review',async()=>{
  const {result,calls,preservation}=await attempt({verdict:'expectation_bug',reason:'The source says start at zero.',
    patchedSteps:[{scenario:'matching',step:2,expect:{status:'ok',rows:[{_id:1,qty:0}]}}]});
  assert.equal(calls.length,1);
  assert.equal(result.healed,false);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
});

test('a reconstructed scenario stays blocked without an unrequested blind review',async()=>{
  const {result,calls,preservation}=await attempt({verdict:'unresolved'});
  assert.equal(calls.length,1);
  assert.equal(result.healed,false);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
});

test('a reconstructed scenario cannot trigger an attempted refusal-to-permission patch',async()=>{
  const {result,calls,preservation}=await attempt({verdict:'expectation_bug',reason:'unfounded',patchedSteps:[
    {scenario:'matching',step:2,expect:{status:'ok',rows:[{_id:1,qty:0}]}},
    {scenario:'matching',step:3,expect:{status:'ok',id:2}},
  ]});
  assert.equal(calls.length,1);
  assert.equal(result.healed,false);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
  assert.equal(preservation.reason.diagnostic.reason,'OUTCOME_EVIDENCE_MISSING');
});

async function focused(response) {
  const ctx=setup(); let calls=0;
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  const result=await healPreservationRegression({...ctx,ledger,lane:'lane-4-structural',
    totalPeerFixes:0,maxFixRounds:1,initial:ctx.checked,sources:[{text:words}],
    dir:mkdtempSync(`${root}/focused-outcome-`),revise:async()=>{throw Error('must not rewrite');},
    execution:{ask:()=>async(_stage,_instruction,input)=>{
      calls++;
      assert.ok(input.previousControls[0].steps.every(step=>!Object.hasOwn(step,'expect')));
      assert.doesNotMatch(JSON.stringify(input),/"(?:actual|expected|guard|effects)"/u);
      return JSON.stringify(response);
    }},orchestration:{preserve:ctx.preserve}});
  return {...ctx,result,calls};
}

test('a single reconstructed focus is rejected instead of replacing the fixed prefix',async()=>{
  const {result,calls,preservation}=await focused({actors:{a:{roles:['member']},v:{roles:['viewer']}},
    scenario:{id:'focus',sources:['s1'],steps:[
      {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
      {actor:'v',command:'create',input:{qty:3},expect:{reject:'ROLE'}},
      {actor:'a',query:'own',expect:{rows:[{_id:1,qty:0}]}},
    ]}});
  assert.equal(calls,1);
  assert.equal(result.healed,false);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
});

test('extra authored scenarios are retained as failure, never silently discarded',async()=>{
  const response={actors:{a:{roles:['member']}},scenarios:[
    {id:'first',sources:['s1'],steps:[{actor:'a',command:'create',input:{qty:2},expect:{id:1}},
      {actor:'a',query:'own',expect:{rows:[{_id:1,qty:0}]}}]},
    {id:'additional',sources:['s1'],steps:[{actor:'a',query:'own',expect:{rows:[]}}]},
  ]};
  const {result,calls,preservation}=await focused(response);
  assert.equal(calls,1);
  assert.equal(result.healed,false);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
});

test('a source-only unresolved result stays blocked without guessed values',async()=>{
  const {result,calls,preservation}=await focused({unresolved:'The source does not determine this outcome.'});
  assert.equal(calls,1);
  assert.equal(result.healed,false);
  assert.equal(preservation.reason.diagnostic.recovery,'PRESERVATION_OUTCOME_UNRESOLVED');
});

test('a focused response missing all negative controls remains an invalid supplement',async()=>{
  const {result,calls,preservation}=await focused({actors:{a:{roles:['member']}},
    scenario:{id:'focus',sources:['s1'],steps:[
      {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
      {actor:'a',query:'own',expect:{rows:[{_id:1,qty:0}]}},
    ]}});
  assert.equal(calls,1);
  assert.equal(result.healed,false);
  assert.equal(preservation.reason.diagnostic.recovery,'EXPECTATION_INVALID');
});
