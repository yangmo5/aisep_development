import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,as,rows,get,current,restore,key})=>{
 assert.equal(key,'N3');for(const [i,id]of ['a','b','c','d'].entries()){
   assert(current().participants.some(p=>p.number===i+1),'Missing a separate trial group '+id);await as(1,i+1);await act('createGroup',{id,name:'小组'+id});
 }
 let seq=0;const rate=(targetId,score,s)=>act('submitScore',{id:'score'+(++seq),targetId,score},s);
 await as(1,1);await rate('b',9);await rate('c',8);await as(1,3);await rate('b',9);assert.equal(get('b').total,18);await restore();
 await as(1,1);await rate('a',7,'denied');await rate('b',7,'denied');await rate('d',9,'denied');await rate('d',0,'denied');await rate('d',11,'denied');await rate('d',10);assert.equal(get('d').total,10);assert.equal(get('b').total,18);assert.equal(rows(1).length,4);
});
