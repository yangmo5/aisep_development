import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { collectRoleGaps, historicalRoleReads, reviewRoleBatch } from '../gen/expectation-role-evidence.mjs';
import { supplementPreservationExpectations } from '../gen/expectation.mjs';
import { applyOutcomeAnchor, makeOutcomeAnchor } from '../gen/expectation-outcome-anchor.mjs';
import { generateCoordinated } from '../gen/route-coordinated.mjs';
import { tempFile } from './database.mjs';
import { example, alice } from './example.mjs';

const own = ['eq',['row','_createdBy'],['actor.id']];
const other = ['ne',['row','_createdBy'],['actor.id']];
const sources = [
  { text:'Authors may remove only their own entries; never those of others.' },
  { text:'New contributors are authors; they may read their own entries.' },
  { text:'The heading is blue.' },
];
const query = { id:'mine', roles:['member','contributor'], entity:'entry', fields:['_id','qty'], where:own };
const command = { id:'remove', roles:['member','contributor'], target:{entity:'entry',by:'id'}, guard:own,
  effects:[{op:'delete',entity:'entry'}] };
const previous = { contract:{roles:['member'],entities:[{id:'entry',fields:[{id:'qty'}]}],
  commands:[{...command,roles:['member']}],queries:[{...query,roles:['member']}],invariants:[]},extern:{} };
const candidate = { contract:{...previous.contract,roles:['member','contributor'], commands:[command],queries:[query]},extern:{},
  verification:{sources:sources.map((x,i)=>({id:`s${i+1}`,...x})),passedIds:['old'],
    scenarios:[{id:'old',sources:['s2'],steps:[{actor:{id:'a',roles:['member']},query:'mine',expect:{status:'ok',rows:[{_id:1,qty:3}]}}]}]} };
const initialGap = {reason:'UNVERIFIED_ROLE',rule:'commands.remove',role:'contributor',roles:['contributor'],sourceIds:['s2','s3']};
const reusable = { 'commands.remove':[{role:'contributor',sources:['old'],scenario:'historical'}], 'queries.mine':[] };
const reusedSourceIds = { 'commands.remove':{contributor:['s1']}, 'queries.mine':{} };

function review(gaps) {
  return {reviews:gaps.map(({rule})=>({rule,role:'contributor',
    sources:sources.map((s,i)=>({source:`s${i+1}`,quote:s.text,
      disposition:i===0?'preserved':i===1?'changed':'unrelated', reason:i===2?'Only the appearance is addressed.':'The source states the relevant identity or access.'})),
    identity:[{source:'s2',quote:'New contributors are authors'}],
    policies:rule==='commands.remove' ? [
      {decision:'allow',scope:own,effects:[{op:'delete',entity:'entry'}],source:'s1',quote:sources[0].text},
      {decision:'deny',scope:other,effects:[{op:'delete',entity:'entry'}],source:'s1',quote:sources[0].text},
    ] : [{decision:'allow',scope:own,fields:['_id','qty'],source:'s2',quote:sources[1].text}],
  }))};
}

async function run(answer, data = {}) {
  const gaps = collectRoleGaps(previous,candidate,initialGap);
  return reviewRoleBatch({ask:async()=>JSON.stringify(answer ?? review(gaps)),candidate,previous,sources,gaps,reusable,reusedSourceIds,...data});
}

test('collects the missing operations for one new role without using setup as authority', () => {
  const gaps=collectRoleGaps(previous,candidate,initialGap);
  assert.deepEqual(gaps.map(g=>g.rule),['commands.remove','queries.mine']);
  const withSetup=structuredClone(candidate);
  withSetup.verification.scenarios.push({id:'setup',sources:['s2'],steps:[{actor:{id:'c',roles:['contributor']},
    query:'mine',expect:{status:'ok',rows:[{_id:1,qty:3}]}}]});
  withSetup.verification.passedIds.push('setup');
  withSetup.verification.preservationSupplements=[{rule:'commands.remove',roles:['contributor'],scenarios:['setup']}];
  assert.deepEqual(collectRoleGaps(previous,withSetup,initialGap).map(g=>g.rule),['commands.remove','queries.mine']);
});

test('a shared scenario retains each operation scope without granting an unreviewed scope', () => {
  const withShared=structuredClone(candidate);
  withShared.verification.scenarios.push({id:'shared',sources:['s2'],steps:[
    {actor:{id:'c',roles:['contributor']},command:'remove',expect:{status:'ok',id:1}},
    {actor:{id:'c',roles:['contributor']},query:'mine',expect:{status:'ok',rows:[{_id:1,qty:3}]}},
  ]});
  withShared.verification.passedIds.push('shared');
  withShared.verification.preservationSupplements=[
    {rule:'queries.mine',roles:['contributor'],scenarios:['shared']},
    {rule:'commands.remove',roles:['contributor'],scenarios:['shared']},
  ];
  assert.deepEqual(collectRoleGaps(previous,withShared,initialGap).map(g=>g.rule),['commands.remove']);
  withShared.verification.preservationSupplements[0].roles=[];
  assert.deepEqual(collectRoleGaps(previous,withShared,initialGap).map(g=>g.rule),['commands.remove','queries.mine']);
});

test('operation-level source dispositions coexist with independent per-field and command evidence', async () => {
  let received;
  const gaps=collectRoleGaps(previous,candidate,initialGap);
  const outcome=await run(review(gaps),{ask:async(_stage,_prompt,input)=>{received=input;return JSON.stringify(review(gaps));}});
  assert.equal(outcome.status,'supported',JSON.stringify(outcome));
  assert.equal(outcome.reviews.length,2);
  assert.equal(Object.hasOwn(received,'scenarios'),false);
  assert.equal(JSON.stringify(received).includes('"guard"'),false);
  assert.equal(JSON.stringify(received).includes('"where"'),false);
  assert.ok(received.operations.every(operation=>!Object.hasOwn(operation,'roles')));
});

test('missing, unknown, forged or implicitly unrelated sources cannot be treated as assessed', async () => {
  const gaps=collectRoleGaps(previous,candidate,initialGap);
  for (const edit of [
    r=>r.reviews[0].sources.pop(),
    r=>{r.reviews[0].sources[2].disposition='unknown';},
    r=>{r.reviews[0].sources[2].quote='made up';},
    r=>{r.reviews[0].sources[2].reason='';},
  ]) {
    const answer=review(gaps); edit(answer);
    assert.notEqual((await run(answer)).status,'supported');
  }
});

test('a later withdrawal, broader candidate or read-only authorization cannot grant a write', async () => {
  const later={text:'Contributors must not remove entries anymore.'};
  const all=[...sources,later];
  const gaps=collectRoleGaps(previous,candidate,{...initialGap,sourceIds:['s2','s3','s4']});
  const answer=review(gaps);
  for (const r of answer.reviews) r.sources.push({source:'s4',quote:later.text,disposition:'changed',reason:'This changes the authorization.'});
  answer.reviews[0].policies.push({decision:'deny',scope:true,effects:[{op:'delete',entity:'entry'}],source:'s4',quote:later.text});
  answer.reviews[1].sources.at(-1).disposition='unrelated';
  assert.equal((await run(answer,{sources:all,gaps})).status,'conflict');
  const broader=structuredClone(candidate);broader.contract.commands[0].guard=true;
  assert.notEqual((await run(review(gaps),{candidate:broader})).status,'supported');
  const noWrite=review(gaps);noWrite.reviews[0].policies=[];
  assert.notEqual((await run(noWrite)).status,'supported');
});

test('field omission and invented actor identity stay blocked', async () => {
  const gaps=collectRoleGaps(previous,candidate,initialGap);
  const missingField=review(gaps);missingField.reviews[1].policies[0].fields=['_id'];
  assert.notEqual((await run(missingField)).status,'supported');
  const badIdentity=review(gaps);badIdentity.reviews[0].identity[0].quote='made up';
  assert.notEqual((await run(badIdentity)).status,'supported');
});

test('a changed historical source may cite a specific later replacement, never an unsupported or earlier one', async () => {
  const gaps=collectRoleGaps(previous,candidate,initialGap), answer=review(gaps);
  answer.reviews[1].sources[0].disposition='changed';
  answer.reviews[1].sources[0].supersededBy='s2';
  assert.equal((await run(answer)).status,'supported');
  answer.reviews[1].sources[0].supersededBy='s3';
  assert.notEqual((await run(answer)).status,'supported');
  answer.reviews[1].sources[0].supersededBy='s1';
  assert.notEqual((await run(answer)).status,'supported');
});

test('unknown access to another person is recorded and cannot erase or widen an owner-only query', async () => {
  const gaps=collectRoleGaps(previous,candidate,initialGap), answer=review(gaps);
  answer.reviews[1].policies.push({decision:'unknown',scope:other,fields:[],source:'s1',quote:sources[0].text});
  assert.equal((await run(answer)).status,'supported');
  answer.reviews[1].policies.at(-1).scope=true;
  assert.notEqual((await run(answer)).status,'supported');
});

test('a supported write remains separately identified when a read is unresolved', async () => {
  const gaps=collectRoleGaps(previous,candidate,initialGap), answer=review(gaps);
  answer.reviews[0].policies[1].scope=['neq',['row','_createdBy'],['actor.id']];
  answer.reviews[1].policies[0].fields=['qty'];
  const result=await run(answer);
  assert.equal(result.status,'unresolved');
  assert.equal(result.outcomes.find(item=>item.rule==='commands.remove').status,'supported');
  assert.equal(result.outcomes.find(item=>item.rule==='queries.mine').status,'unresolved');
  answer.reviews[0].policies[1].scope=['neq',['row','qty'],['actor.id']];
  assert.equal((await run(answer)).outcomes[0].status,'conflict');
});

test('historical field evidence comes from an actual replay, and never grants the new identity by itself', () => {
  const contract=example();contract.queries[0].fields=['_id','qty'];contract.queries[0].where=true;
  const words=contract.sources[0].text;
  const before={contract,extern:{},verification:{now:'2026-01-01T00:00:00.000Z',aligned:true,disagreements:[],
    sources:[{id:'old',text:words}],passedIds:['oldFlow'],scenarios:[{id:'oldFlow',sources:['old'],steps:[
      {actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}},
      {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}}]}]}};
  const after=structuredClone(before);after.contract.queries[0].roles=['member','viewer'];
  after.contract.queries[0].fields=['_id','qty','active'];
  after.contract.queries[0].where=own;
  const gap={rule:'queries.own',role:'viewer',roles:['viewer'],sourceIds:['s2']};
  const history=historicalRoleReads(before,after,gap,[{text:words},{text:'Viewers may read their own items.'}]);
  assert.equal(history.length,1);
  assert.deepEqual(history[0].fields,['_id','qty']);
  assert.equal(history[0].previousRole,'member');
  assert.deepEqual(history[0].sources,['s1']);
  const shared=structuredClone(before);
  shared.verification.preservationSupplements=[
    {rule:'queries.own',roles:['member'],scenarios:['oldFlow']},
    {rule:'commands.create',roles:['member'],scenarios:['oldFlow']},
  ];
  assert.equal(historicalRoleReads(shared,after,gap,[{text:words},{text:'Viewers may read their own items.'}]).length,1);
  shared.verification.preservationSupplements[0].roles=[];
  assert.deepEqual(historicalRoleReads(shared,after,gap,[{text:words},{text:'Viewers may read their own items.'}]),[]);
  const broken=structuredClone(before);broken.verification.scenarios[0].steps[1].expect.rows[0].qty=99;
  assert.deepEqual(historicalRoleReads(broken,after,gap,[{text:words}]),[]);
  const expanded=structuredClone(after);expanded.contract.queries[0].where=true;
  const narrow=structuredClone(before);narrow.contract.queries[0].where=own;
  assert.deepEqual(historicalRoleReads(narrow,expanded,gap,[{text:words}]),[]);
});

test('historical fields require a current source-backed role link and explicit scoped inheritance', async () => {
  const contract=example();contract.queries[0].fields=['_id','qty'];contract.queries[0].where=true;
  const old=contract.sources[0].text, current='Viewers are members and may read their own items.';
  const before={contract,extern:{},verification:{now:'2026-01-01T00:00:00.000Z',aligned:true,disagreements:[],
    sources:[{id:'old',text:old}],passedIds:['oldFlow'],scenarios:[{id:'oldFlow',sources:['old'],steps:[
      {actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}},
      {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}}]}]}};
  const after=structuredClone(before);after.contract.queries[0].roles=['member','viewer'];after.contract.queries[0].where=own;
  const sources=[{text:old},{text:current}], gap={rule:'queries.own',role:'viewer',roles:['viewer'],sourceIds:['s2']};
  const hist=historicalRoleReads(before,after,gap,sources)[0];
  const answer={reviews:[{rule:gap.rule,role:gap.role,sources:[
    {source:'s1',quote:old,disposition:'preserved',reason:'The prior supported access remains relevant.'},
    {source:'s2',quote:current,disposition:'changed',reason:'It explicitly identifies the new role and its scope.'}],
    identity:[{source:'s2',quote:current,previousRole:'member'}],
    policies:[{decision:'inherit',scope:own,fields:['_id','qty'],history:hist.id,source:'s2',quote:current}]}]};
  const check=value=>reviewRoleBatch({ask:async()=>JSON.stringify(value),candidate:after,previous:before,sources,gaps:[gap]});
  assert.equal((await check(answer)).status,'supported');
  const direct=structuredClone(answer);direct.reviews[0].sources[0].disposition='changed';
  direct.reviews[0].policies[0].decision='allow';delete direct.reviews[0].policies[0].history;
  assert.equal((await check(direct)).status,'supported');
  const missingIdentity=structuredClone(answer);delete missingIdentity.reviews[0].identity[0].previousRole;
  assert.notEqual((await check(missingIdentity)).status,'supported');
  const fabricated=structuredClone(answer);fabricated.reviews[0].policies[0].history='invented';
  assert.notEqual((await check(fabricated)).status,'supported');
  const expanded=structuredClone(answer);expanded.reviews[0].policies[0].fields.push('active');
  assert.notEqual((await check(expanded)).status,'supported');
  const withdrawal='Viewers must no longer read any items.';
  const unresolved=structuredClone(answer);
  unresolved.reviews[0].sources.push({source:'s3',quote:withdrawal,disposition:'changed',reason:'The latest statement withdraws the earlier access.'});
  const result=await reviewRoleBatch({ask:async()=>JSON.stringify(unresolved),candidate:after,previous:before,
    sources:[...sources,{text:withdrawal}],gaps:[{...gap,sourceIds:['s2','s3']}]});
  assert.notEqual(result.status,'supported');
});

test('one supplemental scenario is replayed once while each operation retains its own scope', async t => {
  const contract=example();
  contract.queries[0].fields=['_id','qty'];
  contract.commands[0].roles=['member','viewer'];
  contract.queries[0].roles=['member','viewer'];
  const words='Members and viewers can create and read items.';
  const sources=[{text:words}], proofSources=[{id:'s1',text:words}];
  const current={id:'current',sources:['s1'],steps:[
    {actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}},
    {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}}]};
  const candidate={contract,extern:{},verification:{now:'2026-01-01T00:00:00.000Z',sources:proofSources,
    scenarios:[current],passedIds:['current'],aligned:true,disagreements:[]}};
  const gaps=[{rule:'commands.create',role:'viewer',roles:['viewer'],sourceIds:['s1']},
    {rule:'queries.own',role:'viewer',roles:['viewer'],sourceIds:['s1']}];
  const response={actors:{v:{roles:['viewer']}},roleEvidence:gaps.map(g=>({rule:g.rule,role:'viewer',effect:'allow',source:'s1',quote:words})),
    scenarios:[{id:'both',sources:['s1'],steps:[
      {actor:'v',command:'create',input:{qty:3},expect:{id:1}},
      {actor:'v',query:'own',expect:{rows:[{_id:1,qty:3}]}},
      {actor:'v',command:'create',input:{qty:30},expect:{reject:'TYPE'}},
      {actor:'v',query:'own',expect:{rows:[{_id:1,qty:3}]}}]}]};
  const dir=dirname(tempFile(t));
  const result=await supplementPreservationExpectations({ask:async()=>JSON.stringify(response),
    dir,candidate,sources,gap:{...gaps[0],batch:gaps}});
  const scopes=result.verification.preservationSupplements;
  assert.equal(scopes.length,2);
  assert.deepEqual(scopes.map(scope=>({rule:scope.rule,roles:scope.roles,scenarios:scope.scenarios})),[
    {rule:'commands.create',roles:['viewer'],scenarios:['both']},
    {rule:'queries.own',roles:['viewer'],scenarios:['both']},
  ]);
  assert.deepEqual(result.verification.scenarios.map(scene=>scene.id),['current','both']);
  assert.deepEqual(result.verification.passedIds,['current','both']);
  const observations=JSON.parse(readFileSync(join(dir,'observations-preservation-added.json'),'utf8'));
  assert.equal(observations.filter(scene=>scene.id==='both').length,1);
  assert.ok(scopes.every(scope=>scope.scenarios.every(id=>result.verification.passedIds.includes(id))));
});

test('a role supplement keeps the separately sourced outcome anchor available for rechecking',async t=>{
  const contract=example();
  contract.queries[0].fields=['_id','qty'];
  contract.queries[0].roles=['member','viewer'];
  const words='Members and viewers can read the changed quantity.';
  const sources=[{text:words}], proofSources=[{id:'s1',text:words}];
  const initial={item:[{_id:1,_rev:1,_createdAt:'2026-01-01T00:00:00.000Z',_createdBy:'a',qty:2,active:true}]};
  const old={id:'old',sources:['request'],initial,steps:[
    {actor:alice,command:'change',input:{id:1,delta:1},expect:{status:'ok',id:1}},
    {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:3}]}}]};
  const previous={contract:{...contract,scenarios:[old]},extern:{}};
  const gap={rule:'old',step:2,operation:'queries.own',roles:['member']};
  const anchor=makeOutcomeAnchor(previous,gap,[{rowId:1,field:'qty',value:4,source:'s1',quote:words}],proofSources);
  const current={id:'current',sources:['s1'],steps:[
    {actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}},
    {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}}]};
  const candidate={contract,extern:{},verification:{now:'2026-01-01T00:00:00.000Z',sources:proofSources,
    scenarios:[current],passedIds:['current'],aligned:true,disagreements:[],preservationOutcomeAnchors:[anchor]}};
  const supplement={actors:{a:{roles:['member']},v:{roles:['viewer']}},
    roleEvidence:[{role:'viewer',effect:'allow',source:'s1',quote:words}],
    scenarios:[{id:'roleRead',sources:['s1'],steps:[
      {actor:'v',query:'own',expect:{rows:[]}},
      {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
      {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}},
      {actor:'v',query:'own',expect:{rows:[]}}]}]};
  const result=await supplementPreservationExpectations({ask:async()=>JSON.stringify(supplement),dir:dirname(tempFile(t)),
    candidate,sources,gap:{rule:'queries.own',roles:['viewer'],sourceIds:['s1']}});
  assert.deepEqual(result.verification.preservationOutcomeAnchors,[anchor]);
  assert.equal(applyOutcomeAnchor(previous,gap,result.verification.preservationOutcomeAnchors[0],proofSources).expected.rows[0].qty,4);
});

test('the coordinator carries a reviewed role probe to a later independent outcome gate', async t => {
  const before=example();before.queries[0].fields=['_id','qty'];before.queries[0].where=true;
  const words='Members create items; viewers may read items and quantity.';
  const create={actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}};
  const read={actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}};
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[create,read]}];
  const after=structuredClone(before);after.queries[0].roles=['member','viewer'];
  const html='<!doctype html><html><head><title>Items</title></head><body><main></main></body></html>';
  const previous={contract:before,extern:{},html}, checked={contract:after,extern:{},report:{passed:true}};
  const first={actors:{a:{roles:['member']},v:{roles:['viewer']}},scenarios:[{id:'initial',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}},
    {actor:'v',command:'create',input:{qty:3},expect:{reject:'ROLE'}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}}]}]};
  const supplement={actors:first.actors,roleEvidence:[{role:'viewer',effect:'allow',source:'s1',quote:words}],
    scenarios:[{id:'roleProbe',sources:['s1'],steps:[
      {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
      {actor:'v',query:'own',expect:{rows:[{_id:1,qty:2}]}},
      {actor:'v',command:'create',input:{qty:3},expect:{reject:'ROLE'}},
      {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}}]}]};
  const audit={policies:[{role:'viewer',entity:'item',fields:['_id','qty'],decision:'allow',scope:true,
    citations:[{source:'s1',quote:words}]}]};
  const control={actors:first.actors,scenarios:[{id:'outcomeProbe',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}},
    {actor:'v',command:'create',input:{qty:3},expect:{reject:'ROLE'}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}}]}]};
  const failure=diagnostic=>Object.assign(Error('BUSINESS_REGRESSION'),{code:'BUSINESS_REGRESSION',diagnostic});
  let handedOff=false;
  const result=await generateCoordinated({...checked,sources:[{text:words}],route:{},async revise(){throw Error('no rewrite');}}, {
    previous,dir:dirname(tempFile(t)),maxFixRounds:2,
    orchestration:{
      preserve(value) {
        const proof=value.verification;
        if (!proof.preservationSupplements?.length) throw failure({rule:'queries.own',reason:'UNVERIFIED_ROLE',
          role:'viewer',roles:['viewer'],sourceIds:['s1'],entity:'item',fields:['_id','qty']});
        if (!proof.passedIds.includes('outcomeProbe')) throw failure({rule:'oldFlow',step:2,reason:'OUTCOME_EVIDENCE_MISSING',
          operation:'queries.own',roles:['member'],expected:{status:'ok',rows:[{_id:1,qty:1}]},actual:read.expect});
        assert.equal(proof.preservationRoleReview?.status,'supported');
        assert.ok(proof.passedIds.includes('roleProbe'));
        handedOff=true;
        return {verification:proof,preservation:{held:1,replaced:[]}};
      },
      async inspect(){return {queries:['own'],commands:[],records:true,controls:[],display:{viewports:[]}};},
    },
    async ask(stage,instruction,input){
      if (stage==='ui') return html;
      if (input.kind==='role-source-review') return JSON.stringify(audit);
      if (input.previousControls) return JSON.stringify(control);
      if (instruction.includes('【保持检查的证据缺口】')) return JSON.stringify(supplement);
      return JSON.stringify(first);
    },
  });
  assert.equal(handedOff,true);
  assert.equal(result.verification.preservationRoleReview.status,'supported');
  assert.ok(result.verification.passedIds.includes('roleProbe'));
  assert.ok(result.verification.passedIds.includes('outcomeProbe'));
});
