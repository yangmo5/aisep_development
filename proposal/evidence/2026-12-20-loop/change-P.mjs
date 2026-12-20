import {previewTest} from './preview-test.mjs';import assert from 'node:assert/strict';
const start=(act,bookingId,actualStartMin=840)=>act('start',{bookingId,actualStartMin});
const leave=(act,bookingId,leaveMin=871,status)=>act('leave',{bookingId,leaveMin},status);
const reserve=(act,id,date,startMin=840,endMin=930,status)=>act('reserve',{id,date,startMin,endMin},status);
const old='U-902',active='U-907',waiting='U-921',when='2026-12-21';
const bill=(rows,id,fee)=>assert.equal(rows().find(b=>b.id===id)?.fee,fee);
await previewTest(async({act,rows})=>{
 await reserve(act,old,'2026-12-20');await start(act,old);await leave(act,old);bill(rows,old,40);
 await reserve(act,active,when);await start(act,active);await reserve(act,waiting,'2026-12-22');
},async({act,rows,r})=>{
 await leave(act,old,872,'denied');await leave(act,active);bill(rows,old,40);bill(rows,active,50);
 await reserve(act,'reject',when,875,910,'denied');await reserve(act,'rebook',when,876,910);
 await start(act,waiting);await leave(act,waiting,870);bill(rows,waiting,25);
 await reserve(act,'new','2026-12-23');await start(act,'new');await leave(act,'new',841);bill(rows,'new',25);
 assert.deepEqual(rows().find(b=>b.id===old),r.base.rows.find(b=>b.id===old));
});
