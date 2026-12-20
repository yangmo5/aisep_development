import {tasks} from './drive-linked.mjs';import assert from 'node:assert/strict';
await tasks({
 K1:async({add,row,f,start,send,fill,shot,button,proto,page,trial,step})=>{
  for(const name of ['纸鹤','旧灯塔'])await add('录入伏笔',{name,volume:1});
  async function pick(name,kind){if(await button('← 返回列表').count())await button('← 返回列表').click();await row(name).click();await start('定死伏笔类型');const select=f('final_kind');step.choices=await select.locator('option').allTextContents();await shot('options');assert.deepEqual(step.choices.slice(1),['主线揭秘','正文留白']);await select.focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');if(kind==='正文留白')await page.keyboard.press('ArrowDown');assert.equal(await select.inputValue(),kind);await send('final-'+kind);}
  await pick('纸鹤','正文留白');await shot('blank');assert.equal(await button('配番外名').count(),0);await pick('旧灯塔','主线揭秘');if(!await button('配番外名').count())await row('旧灯塔').click();await add('配番外名',{extra_name:'灯塔往事'});const rows=(await trial()).linkedRecords.tables[0].rows;assert.equal(rows.find(x=>x.name==='纸鹤').extra_name,'');assert.equal(rows.find(x=>x.name==='旧灯塔').extra_name,'灯塔往事');await shot('extra');
 },
 L2:async({add,f,start,send,fill,shot,button,proto,page,trial,step,rec,form})=>{
  for(const name of ['红狮','白肋','苹果花'])await add('记录花盆',{name,flowers:2});
  const [red,white,apple]=(await trial()).linkedRecords.tables[0].rows.map(r=>r.id);await button('授粉记录').click();await add('记录授粉',{motherId:red,fatherId:white});
  const prior=rec.posts.length;await start('记录授粉',{motherId:apple,fatherId:apple});await shot('same');assert.equal(await form.locator('[type=submit]').isDisabled(),true);assert.match(await form.innerText(),/不同/);assert.equal(rec.posts.length,prior);
  await fill({fatherId:red});await send('different');await start('记录授粉');const snap=async k=>f(k).locator('option').evaluateAll(os=>os.map(o=>({value:o.value,label:o.label,disabled:o.disabled})));
  for(const field of ['motherId','fatherId']){const choices=await snap(field);step[field]=choices;assert.equal(choices.find(x=>x.value===red).disabled,true);assert.equal(choices.find(x=>x.value===white).disabled,false);assert.equal(choices.find(x=>x.value===apple).disabled,false);}
  await shot('quota');await fill({motherId:white,fatherId:apple});await send('other pair');assert.equal((await trial()).linkedRecords.tables[1].rows.length,3);await start('记录授粉');await shot('all');assert.ok(await form.locator('[type=submit]').isDisabled());
 }
});
