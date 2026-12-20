import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,rows,get,restore})=>{
 let n=0;for(const id of ['a','b','c'])await act('registerItem',{id,itemName:'青花包',description:'失物'+id});
 const check=(itemId,claimant,passed,status)=>act('recordCheck',{id:'c'+(++n),itemId,claimant,passed},status);
 const take=(itemId,claimant,status)=>act('collectItem',{itemId,claimant},status);
 await take('a','小吴','denied');await check('a','小吴',false);await take('a','小吴','denied');await check('a','小吴',true);await take('a','别人','denied');await take('a','小吴');assert.equal(get('a').collectedBy,'小吴');await take('a','小吴','denied');await check('a','别人',true,'denied');const done=structuredClone(get('a'));
 await check('b','小吴',false);await check('b','小吴',false);await restore();await check('b','小吴',true,'denied');await take('b','小吴','denied');
 assert.equal(rows(1).filter(r=>r.itemId==='b'&&r.claimant==='小吴').length,2);
 await check('b','小郑',true);await check('c','小吴',true);await take('b','小郑');await take('c','小吴');assert.equal(get('b').collectedBy,'小郑');assert.equal(get('c').collectedBy,'小吴');assert.deepEqual(get('a'),done);
});
