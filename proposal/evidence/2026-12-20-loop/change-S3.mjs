import {previewTest} from './preview12.mjs';import assert from 'node:assert/strict';
const create=(act,id)=>act('create',{id,title:'稿件'+id});const assign=(act,manuscriptId,issueName,status)=>act('assignIssue',{manuscriptId,issueName},status);
const check=(act,manuscriptId,pass,status)=>act(pass?'proofPass':'proofFail',{manuscriptId},status);
await previewTest(async({act})=>{for(const id of ['a','b']){await create(act,id);await assign(act,id,'第一期');await check(act,id,id==='a')}},async({act,rows,r})=>{
 for(const id of ['c','d','e'])await create(act,id);await assign(act,'c','第一期','denied');await assign(act,'c','第二期');await assign(act,'d','第二期');await assign(act,'e','第二期','denied');
 await check(act,'c',false);assert.notEqual(rows().find(m=>m.id==='c').issue,'第二期');await check(act,'c',true,'denied');await assign(act,'e','第二期');await assign(act,'c','第三期');await check(act,'c',true);
 for(const old of r.base.rows)assert.deepEqual(rows().find(x=>x.id===old.id),old);
});
