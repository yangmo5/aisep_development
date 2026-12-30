import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { example } from './example.mjs';

const words='Allow the other member to see this record; retain the same ownership and inputs.';
const actor=id=>({id,roles:['member']});
const create=(who,qty=2,id=1)=>({command:'create',actor:who,input:{qty},expect:{status:'ok',id}});
const read=(who,id,rows)=>({query:'own',id,actor:who,expect:{status:'ok',rows}});

function setup({merge=false,qty=2,otherRecord=false,literal=false,attrs=false,priorReader=false}={}) {
  const old=example();
  old.queries[0].fields=['_id','qty'];
  if (literal) old.queries[0].where=['and',old.queries[0].where,['ne',['actor.id'],'locked']];
  const next=structuredClone(old);
  next.queries[0].where=literal ? ['ne',['actor.id'],'locked'] : true;
  const a=actor('a'), b=actor('b'), x=actor('x'), y=merge ? x : actor('y');
  if (attrs) y.attrs={department:'other'};
  const oldSteps=[create(a),...(otherRecord ? [create(a,2,2)] : []),read(b,1,[])];
  if (priorReader) {
    old.queries.push({...old.queries[0],id:'summary',where:true});
    next.queries.push({...next.queries[0],id:'summary',where:true});
    oldSteps.splice(1,0,{...read(actor('c'),1,[{_id:1,qty:2}]),query:'summary'});
  }
  old.scenarios=[{id:'oldFlow',sources:['request'],steps:oldSteps}];
  const proofSteps=[create(x,qty),...(otherRecord ? [create(x,2,2)] : []),
    read(y,otherRecord?2:1,[{_id:otherRecord?2:1,qty:otherRecord?2:qty}])];
  if (priorReader) proofSteps.splice(1,0,{...read(x,1,[{_id:1,qty:2}]),query:'summary'});
  const verification={sources:[{id:'s1',text:words}],passedIds:['proof'],
    scenarios:[{id:'proof',sources:['s1'],steps:proofSteps}]};
  return ()=>preserveBusiness({contract:old},{contract:next,verification},{originals:[words]});
}

test('a bijective renaming preserves the two-person owner/other relation and same record',()=>{
  const result=setup()();
  assert.deepEqual(result.preservation.replaced,[{scenario:'oldFlow',step:2,by:'proof'}]);
});

test('a different person or input cannot be smuggled in by the actor renaming',()=>{
  for (const options of [{merge:true},{qty:3},{otherRecord:true},{attrs:true},{literal:true},{priorReader:true}]) {
    assert.throws(setup(options),error=>error.code==='BUSINESS_REGRESSION',JSON.stringify(options));
  }
});
