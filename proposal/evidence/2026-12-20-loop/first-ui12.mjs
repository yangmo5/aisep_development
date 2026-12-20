import {tasks} from './drive-linked.mjs';import assert from 'node:assert/strict';
await tasks({
 M1:async({add,shot,button,trial,rows,step})=>{await add('试算',{rackets:5});await shot('estimate');await button('客人账').click();await button('记客人账').click();await shot('selection')},
 M3:async({add,shot,button,trial,rows,step})=>{await add('试算加工费',{name:'赵大叔',jin:7});await shot('estimate');await button('加工账').click();await button('确认榨了并记账').click();await shot('selection')},
 D1:async({add,shot,button,trial,rows,step})=>{await add('登记赛果与公布时刻',{matchName:'四强赛',result:'红方胜',announcedDate:'2030-05-10',announcedMinute:'15:00'});await shot('published');await button('已受理申诉').click();await button('受理申诉并记裁定').click();await shot('selection')},
 D3:async({add,shot,button,trial,rows,step})=>{await add('登记来稿',{author:'小胡',title:'四月风',deadlineDate:'2030-05-10',receiptDate:'2030-05-10',deadlineTime:'18:00',receiptTime:'17:30'});await shot('received')},
 S3:async({add,shot,button,trial,rows,step})=>{await add('登记新稿',{title:'四月风'});await shot('received');await rows.first().click();await shot('select')},
});
