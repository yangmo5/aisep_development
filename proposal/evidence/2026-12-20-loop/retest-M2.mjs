import {testTrial} from './test-trial.mjs';import {estimates} from './amount-expected.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,rows,get,report})=>{
 let n=0;const expected=[];
 for(const [person,[minutes,d],total,save] of estimates.M2.tests){
  const dialect=Boolean(d),id='q'+(++n),before=structuredClone(rows(1));await act('preview',{id,person,minutes,dialect},total===null?'denied':'allowed');assert.deepEqual(rows(1),before);
  if(total===null)continue;
  assert.equal(get(id).total,total);if(!save)continue;
  const input={id:'l'+n,trial_id:id};await act('record',{...input,confirmed:false},'denied');await act('record',{...input,confirmed:true});
  expected.push({id:input.id,person,minutes,dialect,total});assert.deepEqual(rows(1).map(({id,person,minutes,dialect,total})=>({id,person,minutes,dialect,total})),expected);
 }
 assert.equal(rows(1).length,3);report.verified=expected;
});
