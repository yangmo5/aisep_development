import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
import {estimates} from './amount-expected.mjs';
await testTrial(async({key,act,rows,get,report})=>{
 const expected=[];let n=0;const m=key==='M2';assert(m||key==='M3');
 for(const [name,[units,dialect],fee,store,afterReply] of estimates[key].tests){
  if(afterReply)continue;
  const id='q'+(++n),before=structuredClone(rows(1));const values=m?{name,minutes:units,dialect:Boolean(dialect)}:{name,jin:units};
  await act(m?'trial':'estimate',{id,...values},fee===null?'denied':'allowed');assert.deepEqual(rows(1),before);if(fee===null)continue;
  assert.equal(get(id).fee,fee);if(!store)continue;
  const lid='l'+n;await act(m?'post':'confirm',{id:lid,[m?'trialId':'quoteId']:id});expected.push({id:lid,...values,fee});assert.deepEqual(rows(1),expected);
 }
 report.expectations=expected;assert.equal(rows(1).length,2);
 if(m){report.unasked=true;await act('trial',{id:'obs',name:'小王',minutes:45,dialect:true});report.unscored=get('obs').fee;assert.deepEqual(rows(1),expected)}
});
