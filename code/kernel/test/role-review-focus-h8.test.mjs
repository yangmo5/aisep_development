import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewRoleBatch } from '../gen/expectation-role-evidence.mjs';

const sources=[
  {text:'The group may read earlier entries, including their empty status.'},
  {text:'Reviewers belong to the group and may see earlier entries and accepted new entries.'},
  {text:'A reviewer may approve their own new entry.'},
];
const candidate={contract:{roles:['member','reviewer'],entities:[{id:'entry',fields:[
  {id:'text',type:'text'},{id:'status',type:'enum',values:['waiting','accepted']}]}],
  commands:[{id:'approve',roles:['reviewer'],effects:[{op:'update',entity:'entry'}]}],
  queries:[{id:'list',entity:'entry',roles:['member','reviewer'],fields:['_id','text','status'],
    where:['ne',['row','status'],'waiting']}],invariants:[]}};
const previous={contract:{...candidate.contract,roles:['member'],entities:[{id:'entry',fields:[{id:'text',type:'text'}]}]},extern:{}};
const gaps=[{rule:'queries.list',role:'reviewer',roles:['reviewer'],sourceIds:['s2','s3']}];
const facts={method:'isolated-layout-transfer',entities:[{entity:'entry',records:2,fields:[{field:'status',
  migrated:{value:null,source:'added-field-default',verifiedRows:2},
  creation:[{command:'create',value:'waiting'}],updates:[{command:'approve',value:'accepted'}],separated:true}]}]};
function initial(){return {reviews:[{rule:'queries.list',role:'reviewer',
  sources:sources.map((s,i)=>({source:`s${i+1}`,quote:s.text,disposition:i===0?'preserved':'changed',reason:'Source assessed.'})),
  identity:[{source:'s2',quote:'Reviewers belong to the group'}],policies:[
    {decision:'allow',cohort:'existing',discriminator:'status',scope:true,fields:['_id','text'],source:'s1',quote:sources[0].text},
    {decision:'unknown',cohort:'existing',discriminator:'status',scope:true,fields:['status'],source:'s1',quote:sources[0].text},
    {decision:'allow',cohort:'created',discriminator:'status',scope:['eq',['row','status'],'accepted'],
      fields:['_id','text','status'],source:'s2',quote:sources[1].text},
  ]}]};}
function follow(){return {sources:[{rule:'queries.list',role:'reviewer',source:'s3',
  relation:'unrelated',affectedRule:'commands.approve',quote:sources[2].text,reason:'Approval authority does not alter list read permission.'}],
  fields:[{rule:'queries.list',role:'reviewer',source:'s1',field:'status',decision:'allow',
    basis:'source',quote:'including their empty status',reason:'The source explicitly includes the empty status.'}]};}
async function run(response=follow(),first=initial(),migrationFacts=facts){
  const calls=[];
  const result=await reviewRoleBatch({candidate,previous,sources,gaps,migrationFacts,refine:true,
    ask:async(_stage,_prompt,input)=>{calls.push(input);return JSON.stringify(calls.length===1?first:response);}});
  return {result,calls};
}

test('a focused follow-up resolves only the outstanding source and field while retaining the original review',async()=>{
  const {result,calls}=await run();
  assert.equal(result.status,'supported',JSON.stringify(result));
  assert.equal(calls.length,2);
  assert.equal(calls[1].kind,'role-review-follow-up');
  assert.equal(Object.hasOwn(calls[1].pending.find(item=>item.kind==='source'),'reason'),false);
  assert.deepEqual(result.initialReviews,initial().reviews);
  assert.equal(result.assessedReviews[0].sources[2].disposition,'unrelated');
  assert.equal(result.initialReviews[0].sources[2].disposition,'changed');
  assert.deepEqual(result.refinement,follow());
});

test('an ungrounded, cross-role, cross-operation or fabricated focused answer cannot grant a read',async()=>{
  for(const alter of [
    a=>{a.sources[0].quote='invented'},
    a=>{a.sources[0].affectedRule='queries.list'},
    a=>{a.sources[0].role='member'},
    a=>{a.fields[0].role='member'},
    a=>{a.fields[0].field='text'},
    a=>{a.fields[0].quote='invented'},
    a=>{a.fields[0].scope=true},
  ]){const response=follow();alter(response);assert.notEqual((await run(response)).result.status,'supported');}
});

test('unknown and forbidden fields stay blocked; existing denials cannot be replaced by follow-up',async()=>{
  for(const decision of ['unknown','deny']){const response=follow();response.fields[0].decision=decision;
    assert.notEqual((await run(response)).result.status,'supported');}
  const first=initial();first.reviews[0].policies.push({decision:'deny',cohort:'existing',discriminator:'status',
    scope:true,fields:['status'],source:'s2',quote:sources[1].text});
  assert.notEqual((await run(follow(),first)).result.status,'supported');
});

test('an empty-result rationale requires a single verified null for every existing record',async()=>{
  const response=follow();response.fields[0].basis='empty';
  assert.equal((await run(response)).result.status,'supported');
  for(const change of [
    f=>{f.entities[0].fields[0].migrated.value='accepted';},
    f=>{f.entities[0].fields[0].migrated.verifiedRows=1;},
    f=>{f.entities[0].fields[0].separated=false;},
    f=>{f.entities[0].fields[0].migrated.source='unknown';},
  ]){const altered=structuredClone(facts);change(altered);
    assert.notEqual((await run(response,initial(),altered)).result.status,'supported');}
});

test('an unavailable follow-up preserves the independently supported operations',async()=>{
  let calls=0;
  const result=await reviewRoleBatch({candidate,previous,sources,gaps,migrationFacts:facts,refine:true,
    ask:async()=>{if(++calls===1)return JSON.stringify(initial());throw Object.assign(Error('offline'),{code:'MODEL_ERROR'});}});
  assert.notEqual(result.status,'supported');
  assert.deepEqual(result.initialReviews,initial().reviews);
  assert.equal(result.refinement.error,'MODEL_ERROR');
});

test('a failed or absent follow-up never turns the original unresolved review into permission',async()=>{
  assert.notEqual((await run({sources:[],fields:[]})).result.status,'supported');
  let calls=0;
  const result=await reviewRoleBatch({candidate,previous,sources,gaps,migrationFacts:facts,
    ask:async()=>{calls++;return JSON.stringify(initial());}});
  assert.equal(calls,1);assert.notEqual(result.status,'supported');
});
