import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,as,seen,get,rows,restore,report,current})=>{
 await as(1);const expected={a:['桃花涧','白云村',71],b:['桃花涧','夏村',60]};
 const check=(...ids)=>{seen(...ids);for(const id of ids){const r=get(id);assert.deepEqual([r.storyName,r.villageName,r.elderAge],expected[id])}};
 for(const [id,[storyName,villageName,elderAge]]of Object.entries(expected))await act('create',{id,storyName,villageName,elderAge});check('a','b');
 const control=structuredClone(get('b'));const transfer=(status)=>act('takeover',{clueId:'a'},status);await transfer('denied');check('a','b');await as(2);check('a','b');await as(1,2);check('a','b');await transfer();check('a','b');assert.notEqual(get('a').handler,get('a').creator);assert.deepEqual(get('b'),control);
 await as(1);check('b');await transfer('denied');await restore();check('b');await as(2);check('a','b');await as(1,2);check('a','b');await transfer('denied');
});
