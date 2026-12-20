import {previewTest} from './preview-test.mjs';import assert from 'node:assert/strict';
const create=(act,id,week,weekday,person,status)=>act('createShift',{id,week,weekday,person},status);
const swap=(act,shiftA,shiftB,status)=>act('swapShifts',{shiftA,shiftB},status);
const seed=async({act})=>{
 for (const [id,w,d,p] of [['m',1,1,'林'],['t',1,2,'顾'],['r',1,4,'林'],['s',1,6,'许'],['w',2,3,'梁']])await create(act,id,w,d,p);
 await act('lockShift',{shiftId:'s'});await swap(act,'s','w','denied');await swap(act,'t','r','denied');
};
await previewTest(seed,async({act,as,rows,r})=>{
 const who=id=>rows().find(x=>x.id===id).person;
 await as(2);await swap(act,'t','r');assert.equal(who('t'),'林');assert.equal(who('r'),'顾');
 await swap(act,'s','w','denied');await swap(act,'w','s','denied');await as(1);
 await create(act,'Sun',1,7,'林','denied');await create(act,'m2',2,1,'林');await swap(act,'m2','r','denied');
 await create(act,'t2',2,2,'林');await create(act,'Thu2',2,4,'林','denied');
 assert.deepEqual(rows().find(b=>b.id==='s'),r.base.rows.find(b=>b.id==='s'));
});
