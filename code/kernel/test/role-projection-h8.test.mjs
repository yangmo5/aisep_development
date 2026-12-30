import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import test from 'node:test';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { tempFile } from './database.mjs';
import {example,alice,now} from './example.mjs';

const words='Members can read their own quantities; the display may omit the added flag.';
const sources=[{text:words}];
function fixture(){
  const contract=example();contract.queries[0].fields=['_id','qty','active'];
  const scene={id:'read',sources:['request'],steps:[
    {actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}},
    {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2,active:true}]}}]};
  contract.scenarios=[scene];
  const previous=structuredClone(contract);previous.queries[0].fields=['_id','qty'];
  delete previous.scenarios[0].steps[1].expect.rows[0].active;
  const plan={sources:[{id:'s1',text:words}],now,scenarios:[{...structuredClone(scene),sources:['s1']}],
    aligned:true,passedIds:['read'],disagreements:[],preservationOutcomeAnchors:[{unrelated:'keep'}]};
  return {candidate:{contract,extern:{},verification:plan},previous:{contract:previous,extern:{}},sources,
    sourceReview:{status:'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE',rule:'queries.own',role:'member',field:'active',
      assessedReviews:[{rule:'queries.own',role:'member',sources:[],identity:[],policies:[
        {decision:'allow',source:'s1',fields:['_id','qty'],scope:true,quote:words},
        {decision:'unknown',source:'s1',fields:['active'],scope:true,quote:words}]}]},
    ask:async()=>JSON.stringify({decision:'compatible',reason:'The earlier visible quantity remains.',
      citations:[{source:'s1',quote:words}],recheck:['Read before and after the change.']})};
}
async function fn(){let mod;try{mod=await import('../gen/expectation-role-projection.mjs');}catch{}
  assert.equal(typeof mod?.projectRoleQuery,'function');return mod.projectRoleQuery;}

test('independently approved narrowing preserves all other calls and replays both original and projected evidence',async()=>{
  const project=await fn(), input=fixture(), before=structuredClone(input.candidate);
  const result=await project(input);
  assert.equal(result.status,'proposed',JSON.stringify(result));
  assert.deepEqual(result.candidate.contract.queries[0].fields,['_id','qty']);
  assert.deepEqual(result.candidate.contract.scenarios[0].steps[1].expect.rows,[{_id:1,qty:2}]);
  assert.deepEqual(result.candidate.verification.scenarios[0].steps[0],before.verification.scenarios[0].steps[0]);
  assert.deepEqual(result.candidate.verification.preservationOutcomeAnchors,[{unrelated:'keep'}]);
  assert.deepEqual(input.candidate,before);
  assert.deepEqual(result.projection.originalContractScenarios,before.contract.scenarios);
  assert.deepEqual(result.projection.originalVerificationScenarios,before.verification.scenarios);
});

test('an original field, unsupported review, forged citation, or unsafe reviewer decision cannot narrow',async()=>{
  const project=await fn();
  for(const mutate of [
    x=>{x.previous.contract.queries[0].fields.push('active');},
    x=>{x.sourceReview.status='conflict';},
    x=>{x.sourceReview.field='_id';},
    x=>{x.ask=async()=>JSON.stringify({decision:'compatible',reason:'x',citations:[{source:'s1',quote:'made up'}],recheck:['x']});},
    x=>{x.ask=async()=>JSON.stringify({decision:'unknown',reason:'x',citations:[{source:'s1',quote:words}],recheck:['x']});},
    x=>{x.candidate.verification.scenarios[0].steps[1].expect.rows[0].qty=99;},
  ]){const input=fixture();mutate(input);assert.notEqual((await project(input)).status,'proposed');}
});

test('a separately proven new-record denial does not block narrowing an unknown old-record field',async()=>{
  const project=await fn(), input=fixture();
  const review=input.sourceReview.assessedReviews[0];
  Object.assign(review.policies[1],{cohort:'existing',discriminator:'active'});
  review.policies.push({decision:'deny',source:'s1',fields:['active'],scope:true,quote:words,
    cohort:'created',discriminator:'active'});
  input.migrationFacts={method:'isolated-layout-transfer',entities:[{entity:'item',records:2,fields:[{field:'active',
    separated:true,migrated:{value:null,source:'added-field-default',verifiedRows:2}}]}]};
  assert.equal((await project(input)).status,'proposed');
  input.migrationFacts.entities[0].fields[0].separated=false;
  assert.notEqual((await project(input)).status,'proposed');
});

test('projectRoleQuery ignores non-cloneable host metadata on candidate without crashing',async()=>{
  const project=await fn(), input=fixture();
  input.candidate.hostHelper=()=>'non-cloneable';
  const result=await project(input);
  assert.equal(result.status,'proposed',JSON.stringify(result));
  assert.deepEqual(result.candidate.contract.queries[0].fields,['_id','qty']);
});

test('batch recovery retains command positive evidence across query projection narrowing and keeps unresolved fields blocked',async t=>{
  const t0='2026-01-01T00:00:00.000Z';
  const own=['eq',['row','_createdBy'],['actor.id']];
  const other=['ne',['row','_createdBy'],['actor.id']];
  const oldWords='Authors may remove only their own entries and read all quantities.';
  const newWords='Contributors are authors and can remove their own entries and view existing quantities.';
  const actor=(id,role)=>({id,roles:[role]});
  const row=(id,owner,qty,flag)=>({_id:id,_rev:1,_createdAt:t0,_createdBy:owner,qty,active:true,...(flag!==undefined && {flag})});
  const base=example();
  base.roles=['member'];
  base.sources=[{id:'old',text:oldWords}];
  base.commands=[{id:'remove',sources:['old'],roles:['member'],
    input:[{id:'id',type:'integer',required:true}],target:{entity:'item',by:'id'},guard:own,
    effects:[{op:'delete',entity:'item'}],modifies:['item.qty','item.active'],ensures:[]}];
  base.queries=[{id:'list',sources:['old'],roles:['member'],entity:'item',input:[],
    fields:['_id','_createdBy','qty'],where:true,order:[{field:'_id',direction:'asc'}]}];
  base.invariants=[]; base.scenarios=[];
  const a=actor('a','member'), b=actor('b','member');
  const oldScene={id:'oldFlow',sources:['old'],initial:{item:[row(1,'a',2),row(2,'b',3)]},steps:[
    {actor:b,command:'remove',input:{id:1},expect:{status:'denied',code:'GUARD',ruleId:'remove'}},
    {actor:b,query:'list',expect:{status:'ok',rows:[{_id:1,_createdBy:'a',qty:2},{_id:2,_createdBy:'b',qty:3}]}},
    {actor:a,command:'remove',input:{id:1},expect:{status:'ok',id:1}},
    {actor:b,query:'list',expect:{status:'ok',rows:[{_id:2,_createdBy:'b',qty:3}]}},
  ]};
  const previous={contract:base,verification:{now:t0,aligned:true,sources:[{id:'old',text:oldWords}],
    scenarios:[oldScene],passedIds:['oldFlow'],disagreements:[]}};
  const next=structuredClone(base);
  next.roles=['member','contributor'];
  next.sources.push({id:'cur',text:newWords});
  next.entities[0].fields.push({id:'flag',type:'boolean',default:false});
  next.commands[0].roles=['member','contributor'];
  next.commands[0].sources.push('cur');
  next.commands[0].modifies.push('item.flag');
  next.queries[0].roles=['member','contributor'];
  next.queries[0].sources.push('cur');
  next.queries[0].fields=['_id','_createdBy','qty','flag'];
  const sources=[{text:oldWords},{text:newWords}];
  const proofSources=sources.map((s,i)=>({id:`s${i+1}`,...s}));
  const makeCandidate=()=>({contract:structuredClone(next),extern:{},report:{passed:true},
    hostCallback:()=>{},
    verification:{now:t0,aligned:true,sources:structuredClone(proofSources),
      scenarios:[{id:'memberBaseline',sources:['s2'],initial:{item:[row(1,'a',2,false)]},steps:[
        {actor:a,query:'list',expect:{status:'ok',rows:[{_id:1,_createdBy:'a',qty:2,flag:false}]}}]}],
      passedIds:['memberBaseline'],disagreements:[]}});
  const probeReply={
    actors:{w:{roles:['contributor']},b:{roles:['member']}},
    roleEvidence:[
      {rule:'commands.remove',role:'contributor',effect:'allow',source:'s1',quote:oldWords},
      {rule:'queries.list',role:'contributor',effect:'allow',source:'s2',quote:newWords},
    ],
    scenarios:[{id:'batchProbe',sources:['s1','s2'],initial:{item:[row(1,'w',2,false),row(2,'b',3,false)]},steps:[
      {actor:'w',command:'remove',input:{id:2},expect:{reject:'GUARD'}},
      {actor:'b',query:'list',expect:{rows:[{_id:1,_createdBy:'w',qty:2,flag:false},{_id:2,_createdBy:'b',qty:3,flag:false}]}},
      {actor:'w',query:'list',expect:{rows:[{_id:1,_createdBy:'w',qty:2,flag:false},{_id:2,_createdBy:'b',qty:3,flag:false}]}},
      {actor:'w',command:'remove',input:{id:1},expect:{id:1}},
      {actor:'w',query:'list',expect:{rows:[{_id:2,_createdBy:'b',qty:3,flag:false}]}},
    ]}],
  };
  const batchReviewReply={reviews:[
    {rule:'commands.remove',role:'contributor',
      sources:[{source:'s1',quote:oldWords,disposition:'preserved',reason:'Author delete preserved.'},
        {source:'s2',quote:newWords,disposition:'changed',reason:'Contributor is author.'}],
      identity:[{source:'s2',quote:'Contributors are authors'}],
      policies:[
        {decision:'allow',scope:own,effects:[{op:'delete',entity:'item'}],source:'s1',quote:oldWords},
        {decision:'deny',scope:other,effects:[{op:'delete',entity:'item'}],source:'s1',quote:oldWords},
      ]},
    {rule:'queries.list',role:'contributor',
      sources:[{source:'s1',quote:oldWords,disposition:'preserved',reason:'Quantity read preserved.'},
        {source:'s2',quote:newWords,disposition:'changed',reason:'Contributor views quantities.'}],
      identity:[{source:'s2',quote:'Contributors are authors'}],
      policies:[
        {decision:'allow',scope:true,fields:['_id','_createdBy','qty'],source:'s2',quote:newWords},
        {decision:'unknown',scope:true,fields:['flag'],source:'s2',quote:newWords},
      ]},
  ]};
  async function runCase(projectionDecision) {
    const candidate=makeCandidate();
    let error;
    try { preserveBusiness(previous,candidate,{originals:[newWords]}); } catch (caught) { error=caught; }
    assert.equal(error?.diagnostic?.reason,'UNVERIFIED_ROLE');
    const calls=[];
    const result=await healPreservationRegression({
      preservation:{status:'rejected',reason:error},ledger:createCoordLedger(),lane:'lane-4-structural',
      totalPeerFixes:0,maxFixRounds:1,checked:candidate,initial:candidate,previous,sources,dir:dirname(tempFile(t)),
      orchestration:{preserve:value=>preserveBusiness(previous,value,{originals:[newWords]})},
      execution:{ask:()=>async(_stage,_prompt,input)=>{
        calls.push(input.kind ?? 'probe');
        if (input.kind==='role-batch-source-review') return JSON.stringify(batchReviewReply);
        if (input.kind==='role-field-followup') return JSON.stringify({decision:'unknown',scope:true,quote:newWords,reason:'Not stated.'});
        if (input.kind==='role-projection-review') return JSON.stringify({
          decision:projectionDecision,reason:'Existing quantities remain visible.',
          citations:[{source:'s2',quote:newWords}],recheck:['Verify list columns.'],
        });
        return JSON.stringify(probeReply);
      }},
      async revise(){ throw Error('contract rewrite forbidden'); },
    });
    return {result,calls,error};
  }
  const blocked=await runCase('unknown');
  assert.equal(blocked.result.healed,false);
  assert.ok(blocked.result.checked,JSON.stringify({calls:blocked.calls,diagnostic:blocked.error.diagnostic}));
  assert.ok(blocked.result.checked.verification.preservationSupplements.some(item=>
    item.rule==='commands.remove' && item.roles.includes('contributor')));
  assert.ok(blocked.result.checked.verification.preservationSupplements.some(item=>
    item.rule==='queries.list' && item.roles.length===0));

  const healed=await runCase('compatible');
  assert.equal(healed.result.healed,true,JSON.stringify({calls:healed.calls,diagnostic:healed.error.diagnostic}));
  assert.deepEqual(healed.result.final.contract.queries[0].fields,['_id','_createdBy','qty']);
  assert.deepEqual(healed.result.final.contract.commands[0].roles,['member','contributor']);
});
