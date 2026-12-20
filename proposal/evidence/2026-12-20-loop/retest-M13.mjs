import {testTrial} from './test-trial.mjs';import {estimates} from './amount-expected.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,rows,get,key,report})=>{
 const m=key==='M1';let n=0;const expected=[];const ledger=()=>m?rows().filter(r=>r.status==='已记账').map(({customer,count,amount})=>[customer,count,amount]):rows(1).map(({name,jin,charge})=>[name,jin,charge]);
 for(const [name,[q],cost,save] of estimates[key].tests){const id='t'+(++n);
  await act(m?'trial':'estimate',{id,...(m?{customer:name,count:q}:{jin:q})},cost===null?'denied':'allowed');assert.deepEqual(ledger(),expected);if(cost===null)continue;
  assert.equal(get(id)[m?'amount':'charge'],cost);if(!m)assert.equal(get(id).rawFee,q*3+8);if(!save)continue;
  await act(m?'record':'confirm',{quoteId:id,...(m?{}:{id:'entry'+n,name})});expected.push([name,q,cost]);assert.deepEqual(ledger(),expected);
 }
 report.verified=expected;assert.equal(expected.length,m?3:2);
});
