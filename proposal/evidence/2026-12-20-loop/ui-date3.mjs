import assert from 'node:assert/strict';import {tasks} from './drive-linked.mjs';
await tasks({D2:async c=>{
 const {add,start,fill,f,button,shot,send,row,step,trial}=c;
 for(const couponNo of ['A-1101','A-1102'])await add('登记游船券',{couponNo,holderName:'金河',expiryDate:'2030-05-10'});
 const t=await trial(),id=t.linkedRecords.tables[0].rows[0].id;await shot('same');
 await row('A-1101').click();await shot('detail');await start('申请延期',{applicationDate:'2030-05-08'});await send('late','denied');const failed=await shot('refusal');assert.match(failed,/提前|到期日|不足3天/);assert.match(failed,/A-1101/);assert.equal(await f('applicationDate').inputValue(),'2030-05-08');
 await fill({applicationDate:'2030-05-07'});const x=await send('last valid');assert.equal(x.linkedRecords.tables[0].rows[0].extensionDate,'2030-05-07');assert(!x.linkedRecords.tables[0].rows[1].extensionDate);await shot('extended');
 if(await button('← 返回列表').count())await button('← 返回列表').click();
 await button('登船记录').click();await start('记录登船',{couponId:id,boardingDate:'2030-05-18'});await send('late board','denied');await fill({boardingDate:'2030-05-17'});const r=await send('valid board');assert.equal(r.linkedRecords.tables[1].rows[0].boardedOn,'2030-05-17');assert.equal(r.linkedRecords.tables[1].rows[0].coupon,id);step.sibling=r.linkedRecords.tables[0].rows[1];
}});


