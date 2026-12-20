import {previewTest} from './preview12.mjs';import assert from 'node:assert/strict';
const add=async(act,rows,id,jin,fee,save=true)=>{
 const name='张叔';const prev=structuredClone(rows(1));await act('estimate',{id,name,jin});assert.equal(rows().find(r=>r.id===id).fee,fee);assert.deepEqual(rows(1),prev);
 if(save){await act('confirm',{id:'l'+id,quoteId:id});assert.equal(rows(1).find(r=>r.id==='l'+id).fee,fee)}
};
await previewTest(async({act,rows})=>{await add(act,rows,'a',7,20);await add(act,rows,'b',14,50)},async({act,rows,r})=>{
 await add(act,rows,'c',7,30);await add(act,rows,'d',8,40,false);for(const [i,t] of r.base.tables.entries())for(const old of t)assert.deepEqual(rows(i).find(row=>row.id===old.id),old);
});
