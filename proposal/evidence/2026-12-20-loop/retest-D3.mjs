import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,seen})=>{
 const date='2030-05-10';let n=0;const expected=[];
 for(const [id,receiptTime,status] of [['a',1020],['b',1080],['c',1081,'denied']])await act('registerSubmission',{id,author:'胡',title:'新稿'+id,deadlineDate:date,deadlineTime:1080,receiptDate:date,receiptTime},status);
 seen('a','b');const control=structuredClone(get('b'));
 for(const [submissionId,withdrawTime,status='denied'] of [['a',1050],['a',1080],['a',1201],['a',1170,'allowed'],['b',1200,'allowed']]){
  const report={id:'w'+(++n),submissionId,withdrawDate:date,withdrawTime};await act('withdrawSubmission',report,status);if(status==='allowed'){assert.equal(get(submissionId).status,'已撤稿');expected.push(report)}assert.deepEqual(rows(1),expected);if(submissionId==='a')assert.deepEqual(get('b'),control);
 }
});
