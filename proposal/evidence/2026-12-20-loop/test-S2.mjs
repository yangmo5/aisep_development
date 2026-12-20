import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,current,report})=>{
 let i=0;report.unasked=true;
 for(const id of ['a','b'])await act('registerItem',{id,name:'蓝色提包',location:'二楼'+id});const second=structuredClone(get('b'));
 const check=(passed,claimant='小彭',itemId='a',status)=>act('recordCheck',{id:'c'+(++i),itemId,claimant,passed},status);
 const hand=(itemId,status)=>act('handover',{itemId},status);await hand('a','denied');await check(false);await hand('a','denied');await check(false);await hand('a','denied');
 report.thirdObservation=(await check(true,'小彭','a',null)).last.status;if(report.thirdObservation==='allowed'){await hand('a');await hand('a','denied');assert.equal(get('a').claimant,'小彭')}
 assert.deepEqual(get('b'),second);await check(true,'小陈','b');await hand('b');assert.equal(get('b').claimant,'小陈');
});
