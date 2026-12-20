import {testTrial} from './test-trial.mjs';
import {estimates} from './amount-expected.mjs';import assert from 'node:assert/strict';
await testTrial(async({key,act,rows,get,report})=>{
 const expected=[];let n=0;
 for(const [customer,[rackets],amount,store] of estimates.M1.tests){
  const id='a'+(++n),before=structuredClone(rows(1));
  await act('quote',{id,rackets},amount===null?'denied':'allowed');assert.deepEqual(rows(1),before);if(amount===null)continue;
  assert.equal(get(id).total,amount);if(!store)continue;
  const lid='l'+n;await act('record',{id:lid,quoteId:id,customer});expected.push({id:lid,customer,rackets,amount});assert.deepEqual(rows(1),expected);
 }
 report.expectations=expected;assert.equal(rows(1).length,3);
});
