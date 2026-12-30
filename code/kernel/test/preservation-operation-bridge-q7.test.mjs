import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { digest } from '../runtime/storage.mjs';
import { supplementOperationBridge } from '../gen/expectation-operation-bridge.mjs';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { alice, example } from './example.mjs';

const text='Each new operation requires the actual portion. Portions may be entered separately and must not exceed the requested total.';
const ok=id=>({status:'ok',id});
const denied={status:'denied',code:'GUARD',ruleId:'change'};
const create={command:'create',actor:alice,input:{qty:2},expect:ok(1)};
const modify=(part,expect=ok(1))=>({command:'change',actor:alice,input:{id:1,delta:2,...(part===undefined?{}:{part})},expect});
const read=qty=>({query:'own',id:1,actor:alice,expect:{status:'ok',rows:[{_id:1,qty}]}});

function setup() {
  const old=example(); old.queries[0].fields=['_id','qty'];
  old.scenarios=[{id:'oldFlow',sources:['request'],steps:[create,modify(),read(4),
    {command:'change',actor:alice,input:{id:1,delta:0},expect:denied}]}];
  const next=structuredClone(old);
  next.commands[1].input.push({id:'part',type:'integer'});
  next.commands[1].guard=['and',['ne',['input','part'],null],['gt',['input','delta'],0],['gt',['input','part'],0],['lte',['input','part'],['input','delta']]];
  next.commands[1].effects[0].set.qty=['add',['row','qty'],['input','part']];
  const witness={id:'parts',sources:['s1'],steps:[create,modify(1),read(3),modify(3,denied),modify(1),read(4)]};
  const review={scenario:'oldFlow',step:2,operation:'commands.change',digest:digest(old.scenarios[0]),
    missingFields:['part'],status:'denied',code:'GUARD',source:'s1',quote:'Each new operation requires the actual portion'};
  const verification={now:'2026-01-01T00:00:00.000Z',aligned:true,sources:[{id:'s1',text}],passedIds:['parts'],scenarios:[witness],
    preservationOperationReviews:[review]};
  return {old,next,verification,preserve(){return preserveBusiness({contract:old},{contract:next,verification},{originals:[text]});}};
}

test('a sourced no-input refusal and the same successful setup can bridge to the passed multi-step group',()=>{
  const sample=setup();
  const result=sample.preserve();
  assert.ok(result.preservation.adaptedCalls?.some(call=>call.scenario==='oldFlow' && call.step===2));
  const history=result.verification.preservationHistory.find(item=>item.scenario.id==='oldFlow').scenario;
  assert.deepEqual(history.steps[1].input,{id:1,delta:2});
  assert.equal(history.steps[1].expect.code,'GUARD');
  assert.ok(history.steps.some(step=>step.input?.part===3 && step.expect.code==='GUARD'));
  assert.deepEqual(history.steps.at(-1).input,{id:1,delta:0});
});

test('the focused review receives no candidate or prior outcome and can authorize only a cited refusal',async()=>{
  const sample=setup(); delete sample.verification.preservationOperationReviews;
  let blocked; try {sample.preserve();} catch(error) {blocked=error.diagnostic;}
  const root=mkdtempSync(join(tmpdir(),'aisep-operation-bridge-'));
  const inputs=[];
  const base={dir:mkdtempSync(`${root}/operation-`),previous:{contract:sample.old},
    candidate:{contract:sample.next,verification:sample.verification},sources:[{text}],gap:blocked};
  const reply={status:'denied',code:'GUARD',source:'s1',quote:'Each new operation requires the actual portion'};
  const result=await supplementOperationBridge({...base,ask:async(_stage,instruction,input)=>{
    assert.match(instruction,/\bjson\b/iu,'JSON response mode requires the prompt to request JSON');
    inputs.push(input); return JSON.stringify(reply);
  }});
  assert.doesNotMatch(JSON.stringify(inputs),/"(?:actual|expected|expect|guard|effects)"/u);
  assert.equal(result.verification.preservationOperationReviews.length,1);
  const preserved=preserveBusiness(base.previous,result,{originals:[text]});
  assert.ok(preserved.preservation.adaptedCalls.length);
  for (const answer of [{unresolved:'The source does not settle it.'},{...reply,quote:'fabricated'},
    {...reply,status:'ok'},{...reply,source:'s2'}]) {
    await assert.rejects(()=>supplementOperationBridge({...base,ask:async()=>JSON.stringify(answer)}));
  }
});

test('the production recovery uses one budgeted review and the original preservation gate for a missing input',async()=>{
  const sample=setup(); delete sample.verification.preservationOperationReviews;
  const previous={contract:sample.old}, candidate={contract:sample.next,extern:{},verification:sample.verification};
  const preserve=value=>preserveBusiness(previous,value,{originals:[text]});
  let error; try {preserve(candidate);} catch(caught) {error=caught;}
  const preservation={status:'rejected',reason:error};
  const root=mkdtempSync(join(tmpdir(),'aisep-operation-bridge-'));
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  let calls=0;
  const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',
    totalPeerFixes:0,maxFixRounds:1,checked:candidate,initial:candidate,previous,sources:[{text}],
    dir:mkdtempSync(`${root}/recovery-`),orchestration:{preserve},
    revise:async()=>{throw Error('contract rewrite forbidden');},
    execution:{ask:()=>async()=>{calls++; return JSON.stringify({status:'denied',code:'GUARD',source:'s1',
      quote:'Each new operation requires the actual portion'});}}});
  assert.equal(result.healed,true);
  assert.equal(calls,1);
  assert.deepEqual(result.final.contract,candidate.contract);
  assert.ok(result.preservation.value.preservation.adaptedCalls.length);
});

test('the bridge cannot borrow another setup, record, source, passed group or a disappearing rejection',()=>{
  const changes=[
    x=>{x.verification.scenarios[0].steps[0].input.qty=3;},
    x=>{x.verification.scenarios[0].steps[1].input.id=2;},
    x=>{x.verification.preservationOperationReviews[0].quote='not in the source';},
    x=>{x.verification.passedIds=[];},
    x=>{x.next.commands[1].guard=['gt',['input','part'],0];},
    x=>{x.verification.scenarios[0].steps.pop();},
  ];
  for (const mutate of changes) {
    const sample=setup(); mutate(sample);
    assert.throws(()=>sample.preserve(),error=>error.code==='BUSINESS_REGRESSION');
  }
});
