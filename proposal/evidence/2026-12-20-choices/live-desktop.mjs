import {tasks} from './drive-linked.mjs';import assert from 'node:assert/strict';
await tasks({
 S2:async({add,row,button,start,fill,send,shot,trial,form,f,rec})=>{
  await add('登记失物',{itemName:'蓝框眼镜盒'});await row('蓝框眼镜盒').click();
  const check=async(claimant,result,s)=>{if(!(await button('记录核对结果').count()))await row('蓝框眼镜盒').click();await start('记录核对结果',{claimant,result});assert.deepEqual((await f('result').locator('option').allTextContents()).slice(1),['通过','未通过']);await send(claimant+result,s)};
  await check('陈楠','未通过');await check('陈楠','未通过');await check('陈楠','通过','denied');assert.equal(await f('claimant').inputValue(),'陈楠');await shot('denied');await fill({claimant:'赵敏'});await send('other');if(!(await button('办理领走').count()))await row('蓝框眼镜盒').click();await add('办理领走',{claimant:'赵敏'});await shot('claimed');assert.equal((await trial()).linkedRecords.tables[0].rows[0].claimedBy,'赵敏');
 },
 N1:async({add,button,proto,act,shot,trial,row,f,send,start,page})=>{
  const who=proto.getByRole('combobox',{name:'试用身份',exact:true});const names=await who.locator('option').allTextContents();assert.equal(names.length,5);await add('创建提案',{title:'周末读书会',deadline:(await trial()).businessDate});
  const cast=async(i,choice)=>{if(i>1){await act(()=>who.selectOption(`role.r1#${i}`),'switch');await proto.locator('select[aria-label="试用身份"]').waitFor();assert.equal((await trial()).participant,i)}if(!(await button('实名投票').count()))await row('周末读书会').click();await start('实名投票',{choice});assert.deepEqual((await f('choice').locator('option').allTextContents()).slice(1),['赞成','反对','弃权']);if(i===5)await shot('choice');await send('vote-'+i)};
  for(const i of [1,2,3,4,5])await cast(i,i<=3?'赞成':i===4?'反对':'弃权');await button('表决票').click();assert.equal((await trial()).linkedRecords.tables[1].rows.length,5);await shot('votes');
 },
 N4:async({add,row,button,trial,shot,form,f,start,send})=>{
  await start('新建业务员提成行',{salesperson:'方圆',month:'2026-12'});assert.match(await form.innerText(),/YYYY-MM/);await send('create');await row('方圆').click();for(const amount of [8000,7000]){if(!(await button('录入签单').count()))await row('方圆').click();await add('录入签单',{amount})}await shot('combined');assert.equal((await trial()).linkedRecords.tables[0].rows[0].commissionCents,100000);await button('签单明细').click();await row('8000').click();await add('作废错单',{});await button('月度业务员提成').click();assert.equal((await trial()).linkedRecords.tables[0].rows[0].commissionCents,35000);await shot('void');
 }
});
