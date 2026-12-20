import {previewTest} from './preview12.mjs';import assert from 'node:assert/strict';
const day='2030-05-10',create=(act,id)=>act('create',{id,title:'稿件'+id,author:'赵',deadlineDate:day,deadlineTime:1080,receiptDate:day,receiptTime:1050});
const submit=(act,itemId,withdrawTime,status)=>act('withdraw',{itemId,withdrawDate:day,withdrawTime},status);
await previewTest(async({act})=>{await create(act,'a');await create(act,'b');await submit(act,'a',1170)},async({act,rows,r})=>{
 await submit(act,'b',1160,'denied');await submit(act,'b',1130);assert.equal(rows().find(x=>x.id==='b').withdrawTime,1130);assert.deepEqual(rows().find(x=>x.id==='a'),r.base.rows.find(x=>x.id==='a'));
});
