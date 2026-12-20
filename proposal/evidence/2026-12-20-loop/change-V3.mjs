import {previewTest} from './preview12.mjs';import assert from 'node:assert/strict';
const create=(act,id,minutes,status)=>act('create',{id,arena:'同名擂台',minutes},status);
await previewTest(async({as,act})=>{await as(1);await create(act,'a',30);await create(act,'b',45)},async({act,rows,r,as})=>{
 await create(act,'c',35,'denied');await create(act,'d',40);for(const old of r.base.rows)assert.deepEqual(rows().find(x=>x.id===old.id),old);
 await as(1,2);await act('accept',{challengeId:'a'});assert.deepEqual(rows().map(row=>row.id).sort(),['b','d']);await as(1);assert.deepEqual(rows().map(row=>row.id).sort(),['b','d']);await as(2);assert.equal(rows().find(x=>x.id==='a').status,'封盘');
});
