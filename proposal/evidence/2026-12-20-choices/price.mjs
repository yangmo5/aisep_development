import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async ({act,get,rows,restore})=>{
 const calculate=(id,minutes,dialect,s)=>act('calculate',{id,person:'林林',recording:'旁白',minutes,dialect},s);
 await calculate('bad',0,false,'denied');await calculate('a',45,true);await calculate('b',45,false);await calculate('c',10,true);
 assert.deepEqual(rows().map(r=>[r.base,r.subsidy,r.total,r.status]),[[200,40,240,'待核对'],[200,0,200,'待核对'],[50,40,90,'待核对']]);
 assert.deepEqual(rows(1),[]);await restore();await act('confirm',{id:'post1',estimateId:'a'});await act('confirm',{id:'post2',estimateId:'a'},'denied');
 assert.equal(get('b').status,'待核对');assert.deepEqual(rows(1).map(r=>[r.estimateId,r.total,r.person]),[['a',240,'林林']]);
});
