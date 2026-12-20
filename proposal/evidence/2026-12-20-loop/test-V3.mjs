import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({as,act,rows,get,seen,restore,report})=>{
 await as(1);await act('create',{id:'x',arena:'梅花',minutes:25},'denied');seen();
 await act('create',{id:'a',arena:'梅花',minutes:30});await act('create',{id:'b',arena:'梅花',minutes:45});seen('a','b');
 const control=structuredClone(get('b'));await act('accept',{challengeId:'a'},'denied');await as(2);seen('a','b');await as(1,2);seen('a','b');await act('accept',{challengeId:'a'});seen('b');assert.deepEqual(get('b'),control);
 await restore();await as(1);seen('b');await act('accept',{challengeId:'a'},'denied');await as(2);seen('a','b');assert.equal(get('a').status,'封盘');assert.notEqual(get('a').challenger,get('a').opponent);await act('confirmStart',{challengeId:'a'});seen('a','b');assert.equal(get('a').status,'开赛');
 for(const i of [1,2]){await as(1,i);seen('a','b');assert.equal(get('a').status,'开赛');assert.deepEqual(get('b'),control)}
});
