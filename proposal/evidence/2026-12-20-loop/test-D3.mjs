import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,report})=>{
 const day='2030-05-10';
 for(const [id,receiptTime,ok] of [['a',1020,true],['b',1080,true],['c',1081,false]]){
  await act('create',{id,title:'暮色'+id,author:'小陈',deadlineDate:day,deadlineTime:1080,receiptDate:day,receiptTime},ok?'allowed':'denied');if(ok)assert.equal(get(id).receiptTime,receiptTime);
 }
 assert.equal(rows().length,2);const frozen=structuredClone(get('b'));
 for(const [itemId,withdrawTime,status='denied'] of [['a',1050],['a',1080],['a',1201],['a',1170,'allowed'],['b',1200,'allowed']]){
  await act('withdraw',{itemId,withdrawDate:day,withdrawTime},status);if(status==='allowed'){assert.equal(get(itemId).withdrawTime,withdrawTime);assert.equal(get(itemId).withdrawDate,day)}
  if(itemId==='a')assert.deepEqual(get('b'),frozen);
 }
});
