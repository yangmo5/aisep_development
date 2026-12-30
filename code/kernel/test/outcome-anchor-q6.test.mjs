import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { applyOutcomeAnchor, makeOutcomeAnchor } from '../gen/expectation-outcome-anchor.mjs';
import { alice, bob, example } from './example.mjs';

const root=mkdtempSync(join(tmpdir(),'aisep-outcome-anchor-'));
const words='New balances start at zero. Keep entered quantities and the existing access rules.';
const viewer={id:'v',roles:['viewer']};
const create=qty=>({actor:alice,command:'create',input:{qty},expect:{status:'ok',id:1}});
const read=(qty,balance,extra={})=>({actor:alice,query:'own',input:{},
  expect:{status:'ok',rows:[{_id:1,qty,balance,...extra}]}});
const denied={actor:viewer,command:'create',input:{qty:3},
  expect:{status:'denied',code:'ROLE',ruleId:'create'}};
const changes=[{rowId:1,field:'balance',value:0,source:'s1',quote:'New balances start at zero'}];

function specimen() {
  const before=example();
  before.entities[0].fields.push({id:'balance',type:'integer',required:true,default:2});
  before.commands[0].effects[0].set.balance=2;
  before.commands[0].modifies.push('item.balance');
  before.queries[0].fields=['_id','qty','balance'];
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create(2),denied,read(2,2)]}];
  const after=structuredClone(before);
  after.entities[0].fields.push({id:'memo',type:'text'});
  after.commands[0].effects[0].set.balance=0;
  after.commands[0].modifies.push('item.memo');
  after.queries[0].fields.push('memo');
  after.scenarios=[{id:'candidate',sources:['request'],steps:[create(3),read(3,0,{memo:null})]}];
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text:words}],
    scenarios:[{id:'other',sources:['s1'],steps:[create(3),read(3,0,{memo:null})]}],
    passedIds:['other'],aligned:true,disagreements:[]};
  const previous={contract:before},checked={contract:after,extern:{},verification};
  const preserve=value=>preserveBusiness(previous,value,{originals:[words]});
  let error; try { preserve(checked); } catch (caught) { error=caught; }
  assert.equal(error?.diagnostic?.reason,'OUTCOME_EVIDENCE_MISSING',JSON.stringify({message:error?.message,diagnostic:error?.diagnostic}));
  return {previous,checked,preserve,preservation:{status:'rejected',reason:error}};
}

async function recover(reply, configure=()=>{}) {
  const ctx=specimen();
  configure(ctx);
  const calls=[];
  const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
  const result=await healPreservationRegression({...ctx,ledger,lane:'lane-4-structural',
    totalPeerFixes:0,maxFixRounds:1,initial:ctx.checked,sources:[{text:words}],
    dir:mkdtempSync(`${root}/anchor-`),revise:async()=>{throw Error('contract rewrite forbidden');},
    execution:{ask:()=>async(stage,instruction,input)=>{
      calls.push({stage,instruction,input:structuredClone(input)});
      return JSON.stringify(reply);
    }},orchestration:{preserve:ctx.preserve}});
  return {...ctx,result,calls};
}

test('a source-supported focal value replays the exact old prefix without asking for a new scenario',async()=>{
  const {result,calls,checked}=await recover({changes});
  assert.equal(result.healed,true);
  assert.equal(calls.length,1);
  assert.doesNotMatch(JSON.stringify(calls[0].input),/"(?:actual|expected|expect|guard|effects)"/u);
  assert.equal(calls[0].input.previousControls[0].steps.length,3);
  assert.equal(calls[0].input.previousControls[0].steps[1].actor.id,'v');
  assert.deepEqual(result.final.contract,checked.contract);
  assert.ok(result.final.preservation.preservation.replaced.some(item=>item.scenario==='oldFlow' && item.step===3));
  assert.ok(result.final.verification.scenarios.some(item=>item.id==='other'));
  const carried=result.final.verification.scenarios.find(item=>item.id==='oldFlow');
  assert.ok(!carried || !Object.hasOwn(carried.steps[2].expect.rows[0],'memo'),
    'candidate-only field must not become an independent expectation');
  const history=result.final.verification.preservationHistory?.find(item=>item.scenario.id==='oldFlow');
  assert.equal(history?.scenario.steps[2].expect.rows[0].balance,0);
  assert.equal(Object.hasOwn(history.scenario.steps[2].expect.rows[0],'memo'),false);
});

test('the source-derived old control is replayed again in the next version without guessing the new column',async()=>{
  const {result}=await recover({changes});
  assert.equal(result.healed,true);
  const previous=result.final;
  const next=structuredClone(previous.contract);
  const nextWords='Keep the existing balances and access rules.';
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text:nextWords}],
    scenarios:[{id:'fresh',sources:['s1'],steps:[create(3),read(3,0,{memo:null})]}],
    passedIds:['fresh'],aligned:true,disagreements:[]};
  const preserved=preserveBusiness(previous,{contract:next,verification},{originals:[nextWords]});
  assert.ok(preserved.preservation.held>=3);
  const lost=structuredClone(next);
  lost.commands[0].effects[0].set.balance=1;
  assert.throws(()=>preserveBusiness(previous,{contract:lost,verification},{originals:[nextWords]}),
    error=>error.code==='BUSINESS_REGRESSION');
});

test('unresolved, invented quotations, identity edits and unasserted new fields do not authorize a change',async()=>{
  const samples=[
    {unresolved:'The source does not determine this result.'},
    {changes:[{...changes[0],quote:'fabricated permission'}]},
    {changes:[{...changes[0],field:'_id',value:2}]},
    {changes:[{...changes[0],field:'memo',value:'invented'}]},
    {changes:[{...changes[0],rowId:2}]},
  ];
  for (const reply of samples) {
    const {result,calls}=await recover(reply);
    assert.equal(result.healed,false,JSON.stringify(reply));
    assert.equal(calls.length,1,JSON.stringify(reply));
  }
});

test('an unrelated submitted value cannot be overwritten by focal evidence',async()=>{
  const {result}=await recover({changes:[{...changes[0],field:'qty',value:0}]});
  assert.equal(result.healed,false);
});

test('a new-entry policy cannot replace an explicitly recorded initial value',()=>{
  const {previous}=specimen();
  previous.contract.scenarios[0]={id:'oldFlow',sources:['request'],initial:{item:[
    {_id:1,_rev:1,_createdAt:'2026-01-01T00:00:00.000Z',_createdBy:'a',qty:2,balance:2,active:true},
  ]},steps:[read(2,2)]};
  const gap={rule:'oldFlow',step:1,operation:'queries.own',roles:['member']};
  assert.throws(()=>makeOutcomeAnchor(previous,gap,changes,[{id:'s1',text:words}]),
    error=>error.code==='OUTCOME_ANCHOR_INPUT_PROTECTED');
});

test('every changed row must cite an actual current source',()=>{
  const {previous,checked,preserve}=specimen();
  previous.contract.scenarios[0].steps=[create(2),
    {...create(3),expect:{status:'ok',id:2}},
    {actor:alice,query:'own',input:{},expect:{status:'ok',rows:[
      {_id:1,qty:2,balance:2},{_id:2,qty:3,balance:2}]}}];
  checked.verification.sources.push({id:'s2',text:'An older, unrelated decision.'});
  const gap={rule:'oldFlow',step:3,operation:'queries.own',roles:['member']};
  checked.verification.preservationOutcomeAnchors=[makeOutcomeAnchor(previous,gap,[
    changes[0],{rowId:2,field:'balance',value:0,source:'s2',quote:'older, unrelated decision'},
  ],checked.verification.sources)];
  assert.throws(()=>preserve(checked),error=>error.code==='BUSINESS_REGRESSION');
});

test('two sourced business fields on the same old row can change without editing a field twice',()=>{
  const {previous}=specimen();
  previous.contract.scenarios[0].steps[2].expect.rows[0].active=true;
  const text='New balances start at zero and new items start inactive.';
  const sources=[{id:'s1',text}];
  const gap={rule:'oldFlow',step:3,operation:'queries.own',roles:['member']};
  const updates=[changes[0],{rowId:1,field:'active',value:false,source:'s1',quote:'new items start inactive'}];
  const anchor=makeOutcomeAnchor(previous,gap,updates,sources);
  assert.deepEqual(applyOutcomeAnchor(previous,gap,anchor,sources).expected.rows,
    [{_id:1,qty:2,balance:0,active:false}]);
  assert.throws(()=>makeOutcomeAnchor(previous,gap,[updates[0],updates[0]],sources),
    error=>error.code==='OUTCOME_ANCHOR_INVALID');
});

test('a rejected old call with a newly optional input is localized without inventing its value',()=>{
  const before=example(); before.queries[0].fields=['_id','qty'];
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create(2),
    {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}}]}];
  const after=structuredClone(before);
  after.commands[0].input.push({id:'detail',type:'integer'});
  after.commands[0].guard=['ne',['input','detail'],null];
  const witness={id:'other',sources:['s1'],steps:[
    {...create(3),input:{qty:3,detail:1}},
    {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:3}]}}]};
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text:'Extra detail is needed for new entries.'}],
    scenarios:[witness],passedIds:['other'],aligned:true,disagreements:[]};
  assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},
    {originals:[verification.sources[0].text]}),error=>{
    assert.equal(error.code,'BUSINESS_REGRESSION');
    assert.equal(error.diagnostic.reason,'INTERFACE_INPUT_UNVERIFIED');
    assert.deepEqual(error.diagnostic.missingFields,['detail']);
    assert.equal(error.diagnostic.actual.code,'GUARD');
    return true;
  });
});

test('a correct focal value cannot mask a changed refusal, record scope or unrelated old value',async()=>{
  for (const corruption of ['denial','scope','input']) {
    const {result}=await recover({changes},ctx=>{
      if (corruption==='denial') ctx.checked.contract.commands[0].roles.push('viewer');
      if (corruption==='scope') ctx.checked.contract.queries[0].where=false;
      if (corruption==='input') ctx.checked.contract.commands[0].effects[0].set.qty=0;
    });
    assert.equal(result.healed,false,corruption);
  }
});

test('a lost row in another input or identity cannot justify hiding this old row',()=>{
  for (const kind of ['input','identity']) {
    const before=example(); before.queries[0].fields=['_id','qty'];
    const oldRead={actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}};
    before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create(2),oldRead]}];
    const after=structuredClone(before);
    after.queries[0].where=['and',after.queries[0].where,['gt',['row','qty'],2]];
    const actor=kind==='identity'?bob:alice, qty=kind==='input'?1:2;
    const text='Only the explicitly selected record is hidden; other records remain visible.';
    const witness={id:'other',sources:['s1'],steps:[
      {actor,command:'create',input:{qty},expect:{status:'ok',id:1}},
      {actor,query:'own',expect:{status:'ok',rows:[]}}]};
    const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text}],
      scenarios:[witness],passedIds:['other'],aligned:true,disagreements:[]};
    assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[text]}),
      error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.reason==='OUTCOME_EVIDENCE_MISSING',kind);
  }
});

test('a rejection for another command input or identity cannot replace an old successful call',()=>{
  for (const kind of ['input','identity']) {
    const before=example();
    before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create(2)]}];
    const after=structuredClone(before);
    after.commands[0].guard=['gt',['input','qty'],2];
    const text='Only the separately identified entry is refused; other submissions remain allowed.';
    const witness={id:'other',sources:['s1'],steps:[{actor:kind==='identity'?bob:alice,command:'create',
      input:{qty:kind==='input'?1:2},expect:{status:'denied',code:'GUARD',ruleId:'create'}}]};
    const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text}],
      scenarios:[witness],passedIds:['other'],aligned:true,disagreements:[]};
    assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[text]}),
      error=>error.code==='BUSINESS_REGRESSION',kind);
  }
});

test('a source-backed rejection of the same command, identity and input can replace the old outcome',()=>{
  const before=example(); before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create(2)]}];
  const after=structuredClone(before); after.commands[0].guard=['gt',['input','qty'],2];
  const text='From now on, a submission of two is refused.';
  const witness={id:'same',sources:['s1'],steps:[{...create(2),
    expect:{status:'denied',code:'GUARD',ruleId:'create'}}]};
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'s1',text}],
    scenarios:[witness],passedIds:['same'],aligned:true,disagreements:[]};
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[text]});
  assert.deepEqual(result.preservation.replaced,[{scenario:'oldFlow',step:1,by:'same'}]);
});
