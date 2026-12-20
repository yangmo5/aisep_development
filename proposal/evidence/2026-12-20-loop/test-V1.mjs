import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,as,seen,get,rows,restore,report})=>{
 await as(1,1);for(const [id,title,durationMinutes] of [['a','等车',4],['a2','睡懒觉',7]])await act('create',{id,title,durationMinutes});seen('a','a2');
 await as(1,2);seen();await act('create',{id:'b',title:'赶路',durationMinutes:3});seen('b');
 await as(1,1);await act('share',{bitId:'a'});await as(1,2);seen('a','b');assert.equal(get('a').durationMinutes,4);await as(2);seen('a');await as(1,1);seen('a','a2');
 await act('archive',{bitId:'a'});await as(1,1);seen('a','a2');await as(1,2);seen('b');await as(2);seen();await restore();
});
