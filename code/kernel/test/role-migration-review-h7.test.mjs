import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewRoleBatch } from '../gen/expectation-role-evidence.mjs';

const sources=[{text:'Members can see their previously visible entries.'},
  {text:'Reviewers can see the earlier visible entries and newly accepted entries.'}];
const candidate={contract:{roles:['member','reviewer'],
  entities:[{id:'entry',fields:[{id:'text',type:'text'},{id:'status',type:'enum',values:['waiting','accepted']}]}],
  commands:[],queries:[{id:'list',entity:'entry',roles:['member','reviewer'],input:[],
    fields:['_id','text'],where:['ne',['row','status'],'waiting']}],invariants:[]}};
const previous={contract:{...candidate.contract,roles:['member'],entities:[{id:'entry',fields:[{id:'text',type:'text'}]}]},extern:{}};
const gaps=[{rule:'queries.list',role:'reviewer',roles:['reviewer'],sourceIds:['s2']}];
const facts={method:'isolated-layout-transfer',entities:[{entity:'entry',records:2,fields:[{field:'status',
  migrated:{value:null,source:'added-field-default',verifiedRows:2},
  creation:[{command:'create',value:'waiting'}],updates:[{command:'accept',value:'accepted'}],separated:true}]}],
  baselineVisibility:[{role:'member',entity:'entry',query:'list',visible:2}]};
function answer() {
  return {reviews:[{rule:'queries.list',role:'reviewer',
    sources:[{source:'s1',quote:sources[0].text,disposition:'preserved',reason:'The earlier access is kept.'},
      {source:'s2',quote:sources[1].text,disposition:'changed',reason:'It supplies the new identity and both time scopes.'}],
    identity:[{source:'s2',quote:'Reviewers can see'}],
    policies:[{decision:'allow',cohort:'existing',discriminator:'status',scope:true,fields:['_id','text'],source:'s2',quote:sources[1].text},
      {decision:'allow',cohort:'created',discriminator:'status',scope:['eq',['row','status'],'accepted'],
        fields:['_id','text'],source:'s2',quote:sources[1].text}]}]};
}
const run=(response=answer(),migrationFacts=facts,more={})=>reviewRoleBatch({candidate,previous,sources,gaps,
  migrationFacts,ask:async()=>JSON.stringify(response),...more});

test('distinct source-authorized old and new cohorts cover the actual finite status scope',async()=>{
  let received;
  const result=await run(answer(),facts,{ask:async(_stage,_prompt,input)=>{received=input;return JSON.stringify(answer());}});
  assert.equal(result.status,'supported',JSON.stringify(result));
  assert.deepEqual(received.migrationFacts,facts);
  assert.equal(JSON.stringify(received).includes('"where"'),false);
});

test('cohort names cannot establish facts, roles, fields, or missing source authorization',async()=>{
  assert.notEqual((await run(answer(),null)).status,'supported');
  const unseparated=structuredClone(facts);unseparated.entities[0].fields[0].separated=false;
  assert.notEqual((await run(answer(),unseparated)).status,'supported');
  const identity=answer();identity.reviews[0].identity[0].quote='invented identity';
  assert.notEqual((await run(identity)).status,'supported');
  const field=answer();field.reviews[0].policies[0].fields=['_id'];
  assert.notEqual((await run(field)).status,'supported');
  const source=answer();source.reviews[0].policies[0].quote='invented source';
  assert.notEqual((await run(source)).status,'supported');
  const unknown=answer();unknown.reviews[0].policies[0].decision='unknown';
  assert.notEqual((await run(unknown)).status,'supported');
});

test('a new query including pending rows or a later source denial remains blocked',async()=>{
  const wider=structuredClone(candidate);wider.contract.queries[0].where=true;
  assert.notEqual((await run(answer(),facts,{candidate:wider})).status,'supported');
  const later={text:'Reviewers must no longer see earlier entries.'};
  const response=answer();
  response.reviews[0].sources.push({source:'s3',quote:later.text,disposition:'changed',reason:'The old cohort is withdrawn.'});
  response.reviews[0].policies.push({decision:'deny',cohort:'existing',discriminator:'status',scope:true,
    fields:['_id','text'],source:'s3',quote:later.text});
  assert.notEqual((await run(response,facts,{sources:[...sources,later],gaps:[{...gaps[0],sourceIds:['s2','s3']}]})).status,'supported');
});

test('an unsolicited review of another role is ignored and cannot fill the requested role gap',async()=>{
  const withExtra=answer();
  withExtra.reviews.push({...structuredClone(withExtra.reviews[0]),role:'member'});
  assert.equal((await run(withExtra)).status,'supported');
  withExtra.reviews[0].policies=[];
  assert.notEqual((await run(withExtra)).status,'supported');
  withExtra.reviews.push(structuredClone(withExtra.reviews[0]));
  assert.notEqual((await run(withExtra)).status,'supported');
});

test('a source denial for other peoples records stays disjoint from a real own-record query',async()=>{
  const own=['eq',['row','_createdBy'],['actor.id']];
  const pending=['eq',['row','status'],'waiting'];
  const ownCandidate=structuredClone(candidate);
  ownCandidate.contract.queries[0].where=['and',pending,own];
  const review=answer();
  review.reviews[0].policies=[
    {decision:'allow',cohort:'created',discriminator:'status',scope:['and',pending,own],
      fields:['_id','text'],source:'s2',quote:sources[1].text},
    {decision:'deny',cohort:'created',discriminator:'status',scope:['and',pending,['neq',['row','_createdBy'],['actor.id']]],
      fields:['_id','text'],source:'s2',quote:sources[1].text}];
  assert.equal((await run(review,facts,{candidate:ownCandidate})).status,'supported');
  ownCandidate.contract.queries[0].where=pending;
  assert.notEqual((await run(review,facts,{candidate:ownCandidate})).status,'supported');
});

test('different integer values are not collapsed when checking a source restriction',async()=>{
  const altered=structuredClone(candidate);
  altered.contract.entities[0].fields.push({id:'first',type:'integer',required:true},{id:'second',type:'integer',required:true});
  altered.contract.queries[0].where=true;
  const review=answer();
  review.reviews[0].policies=[{decision:'allow',cohort:'all',scope:['eq',['row','first'],['row','second']],
    fields:['_id','text'],source:'s2',quote:sources[1].text}];
  assert.notEqual((await run(review,facts,{candidate:altered})).status,'supported');
});

test('a numeric field cannot become a boolean policy through JavaScript truthiness',async()=>{
  const altered=structuredClone(candidate);
  altered.contract.entities[0].fields.push({id:'quantity',type:'integer',required:true});
  altered.contract.queries[0].where=['eq',['row','quantity'],0];
  const review=answer();
  review.reviews[0].policies=[{decision:'allow',cohort:'all',scope:['not',['row','quantity']],
    fields:['_id','text'],source:'s2',quote:sources[1].text}];
  assert.notEqual((await run(review,facts,{candidate:altered})).status,'supported');
});

test('a nullable boolean cannot authorize its null rows as false',async()=>{
  const altered=structuredClone(candidate);
  altered.contract.entities[0].fields.push({id:'flag',type:'boolean'});
  altered.contract.queries[0].where=['eq',['row','flag'],null];
  const review=answer();
  review.reviews[0].policies=[{decision:'allow',cohort:'all',scope:['not',['row','flag']],
    fields:['_id','text'],source:'s2',quote:sources[1].text}];
  assert.notEqual((await run(review,facts,{candidate:altered})).status,'supported');
});

test('a proven null allowance short-circuits an inapplicable nullable boolean branch',async()=>{
  const altered=structuredClone(candidate);
  altered.contract.entities[0].fields.push({id:'flag',type:'boolean'});
  altered.contract.queries[0].where=['eq',['row','flag'],null];
  const review=answer();
  review.reviews[0].policies=[{decision:'allow',cohort:'all',
    scope:['or',['eq',['row','flag'],null],['not',['row','flag']]],
    fields:['_id','text'],source:'s2',quote:sources[1].text}];
  assert.equal((await run(review,facts,{candidate:altered})).status,'supported');
});

test('equivalent timestamp spellings cannot establish a false inequality',async()=>{
  const altered=structuredClone(candidate);
  altered.contract.entities[0].fields.push({id:'at',type:'time',required:true});
  altered.contract.queries[0].where=['eq',['row','at'],'2025-01-01T00:00:00Z'];
  const review=answer();
  review.reviews[0].policies=[{decision:'allow',cohort:'all',
    scope:['ne',['row','at'],'2025-01-01T00:00:00.000Z'],
    fields:['_id','text'],source:'s2',quote:sources[1].text}];
  assert.notEqual((await run(review,facts,{candidate:altered})).status,'supported');
});
