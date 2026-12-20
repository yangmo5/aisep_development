import {tasks} from './drive-linked.mjs';import assert from 'node:assert/strict';
await tasks({
 N3:async({add,button,start,form,shot,rec,trial,fill,send})=>{
  const open=async()=>{await button('评分记录').click();await start('提交评分')};
  const small=async(n)=>{const before=rec.posts.length;await open();await shot('few'+n);assert(await form.locator('[type=submit]').isDisabled());assert.match(await form.innerText(),/至少|可选|可用|先添加/);assert.equal(rec.posts.length,before);await button('取消').click();await button('小组').click()};
  await small(0);await add('建组',{name:'红组'});await small(1);await add('建组',{name:'蓝组'});await add('建组',{name:'绿组'});
  const [a,b,c]=(await trial()).linkedRecords.tables[0].rows.map(r=>r.id);await open();await fill({fromId:a,toId:a,score:9});assert(await form.locator('[type=submit]').isDisabled());await fill({toId:b});await send('a to b');
  await add('提交评分',{fromId:a,toId:c,score:9},'denied');await shot('denied');await fill({score:8});await send('a to c');await add('提交评分',{fromId:c,toId:b,score:9});await button('小组').click();assert.equal((await trial()).linkedRecords.tables[0].rows.find(r=>r.id===b).totalScore,18);await shot('total');
 },
 M2:async({add,button,row,shot,trial})=>{
  for(const dialect of [true,false])await add('试算并暂存',{person:'小乔',recording:dialect?'方言片段':'普通旁白',minutes:45,dialect});
  assert.deepEqual((await trial()).linkedRecords.tables[0].rows.map(r=>r.total),[240,200]);await shot('pending');await row('方言片段').click();await add('核对并入账',{});await shot('posted');assert.deepEqual((await trial()).linkedRecords.tables[1].rows.map(r=>r.total),[240]);
 },
 N4:async({add,button,row,shot,trial})=>{
  await add('新增业务员',{salesperson:'许依'});await row('许依').click();for(const amount of [8000,7000]){if(!(await button('录入签单').count()))await row('许依').click();await add('录入签单',{amount});}
  assert.equal((await trial()).linkedRecords.tables[0].rows[0].commissionFen,100000);await shot('total');await button('签单明细').click();await row('8000').click();await add('作废错单',{});await button('业务员汇总').click();assert.equal((await trial()).linkedRecords.tables[0].rows[0].commissionFen,35000);await shot('void');
 },
 N2:async({add,row,button,trial,shot,start,send,fill})=>{
  await add('新建歌单',{title:'周五专场'});await row('周五专场').click();
  for(const [songName,tempo]of [['晨雾','慢歌'],['夏日快车','快歌'],['薄暮','慢歌']]){if(!(await button('追加歌曲').count()))await row('周五专场').click();await add('追加歌曲',{songName,singer:'李苗',tempo})}
  const [,b,c]=(await trial()).linkedRecords.tables[1].rows.map(r=>r.id);await button('歌曲').click();await shot('list');await add('删除歌曲',{songId:b},'denied');await shot('blocked');await fill({songId:c});await send('remove last');assert.equal((await trial()).linkedRecords.tables[1].rows.length,2);
 }
});
