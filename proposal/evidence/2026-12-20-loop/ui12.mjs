import {tasks} from './drive-linked.mjs';import assert from 'node:assert/strict';
const data=(t,n=0)=>t.linkedRecords.tables[n].rows;
await tasks({
 M1:async({add,shot,button,trial,rows,step,start,send,f})=>{
 for(const [rackets,amount] of [[3,61],[5,97],[6,100]]){const t=await add('试算',{rackets});assert.equal(data(t).find(r=>r.rackets===rackets).total,amount);assert.equal(data(t,1).length,0)}
 await shot('estimates');await button('客人账').click();const expected=[];
 for(const [rackets,amount] of [[5,97],[6,100]]){
 await start('记客人账',{customer:'老张'});const select=f('quoteId');const opts=await select.locator('option').allInnerTexts();const found=opts.filter(s=>s.includes('球拍数 '+rackets)&&s.includes('金额 '+amount));assert.equal(found.length,1);await select.selectOption({label:found[0]});await shot('pick'+rackets);const t=await send('record');expected.push({customer:'老张',rackets,amount});assert.deepEqual(data(t,1).map(({id,...rest})=>rest),expected);
 }await shot('billed');
 },
 M3:async({add,shot,button,trial,row,step,start,send,f})=>{
 for(const [jin,fee] of [[10,30],[7,20],[14,50]]){const t=await add('试算加工费',{name:'赵大叔',jin});assert.equal(data(t).find(r=>r.jin===jin).fee,fee);assert.equal(data(t,1).length,0)}
 await shot('estimates');await row('整斤数 7').click();await shot('details');await start('确认榨了并记账');await shot('picked');const t=await send('confirm');assert.equal(data(t,1).length,1);assert.equal(data(t,1)[0].fee,20);if(await button('加工账').count())await button('加工账').click();await shot('posted');
 },
 D1:async({add,shot,button,trial,rows,step,send,f,fill,start})=>{
 await add('登记赛果与公布时刻',{matchName:'四强赛',result:'红方胜',announcedDate:'2030-05-10',announcedMinute:'15:00'});await rows.first().click();await shot('details');await start('受理申诉并记裁定',{appellant:'黑方',submitDate:'2030-05-10',submitMinute:'15:31',reason:'计时问题',ruling:'维持原判'});await shot('filing');const r=await send('late','denied');assert.equal(data(r,1).length,0);assert.equal(await f('appellant').inputValue(),'黑方');await shot('late');await fill({submitMinute:'15:30'});const t=await send('on-time');assert.equal(data(t,1)[0].ruling,'维持原判');assert.equal(data(t,1)[0].submitMinute,930);if(await button('已受理申诉').count())await button('已受理申诉').click();await shot('accepted');
 },
 D3:async({add,shot,shortcut,button,trial,row,step,send,fill})=>{
 await add('登记来稿',{author:'小胡',title:'四月风',deadlineDate:'2030-05-10',receiptDate:'2030-05-10',deadlineTime:'18:00',receiptTime:'17:30'});await row('小胡').waitFor();await shortcut('四月风',{withdrawDate:'2030-05-10',withdrawTime:'18:00'});await send('too-soon','denied');await shot('early');await fill({withdrawTime:'20:01'});await send('too-late','denied');await shot('late');await fill({withdrawTime:'20:00'});const t=await send('exact');assert.equal(data(t)[0].withdrawTime,1200);await shot('accepted');
 },
 S3:async({add,shot,shortcut,button,trial,row,rows,step,send,fill,start})=>{
 await add('登记新稿',{title:'四月风'});await row('四月风').click();await start('校对通过并定稿');await send('no-slot','denied');await shot('rejected');await button('取消').click();await add('定入某期占版',{issueName:'三月刊'});await shot('assigned');if(!await button('记录校对未通过').count())await row('四月风').click();await start('记录校对未通过');await send('failed');await shot('proof');if(!await button('校对通过并定稿').count())await row('四月风').click();await start('校对通过并定稿');const result=await send('corrected');assert.match(data(result)[0].status,/定稿/);assert.equal(data(result)[0].issue,'三月刊');await shot('final');
 }
});
