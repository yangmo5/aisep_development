import {desktop} from './browser.mjs';import assert from 'node:assert/strict';
const [tag,source='key-b',soap='key-soap',sizes='all']=process.argv.slice(2);
await desktop(tag,[source,soap],async({page,proto,guide,button,act,open,trial,dump,rec,snap})=>{
 page.setDefaultTimeout(13000);
 const selector=proto.getByRole('combobox',{name:'试用身份'});
 const row=proto.locator('button.lr-row'),form=proto.locator('form.lr-form');
 const field=key=>form.locator(`[name$=".${key}"]`),target=text=>row.filter({hasText:text});
 const submit=async(name,keyboard=false)=>{const save=form.locator('[type=submit]');await save.focus();const data=await act(()=>keyboard?page.keyboard.press('Enter'):save.click(),name);assert.equal(data.last.status,'allowed',JSON.stringify(data.last).slice(0,160));await form.waitFor({state:'hidden'});return data};
 const switchTo=async label=>{const index=rec.users.findIndex(name=>name.replace(/\s/g,'')===label);assert.notEqual(index,-1,label);
  const t=await act(()=>selector.selectOption({index}),label);await page.waitForFunction(({index})=>document.querySelector('select[aria-label="试用身份"]')?.selectedIndex===index,{index});
  assert.equal(t.businessCheck.subjectKey,rec.key);return t.linkedRecords.tables[0].rows};
 await open(0);await selector.waitFor();rec.users=await selector.locator('option').allInnerTexts();assert.equal(rec.users.length,4);rec.guide=await guide.innerText();assert.match(rec.guide,/草稿仅本人可见/);const initial=await trial();rec.key=initial.businessCheck.subjectKey;
 const create=async(room,content)=>{await button('保存草稿').click();await form.waitFor();assert.equal(await field('id').count(),0);
   if(await field('name').count())await field('name').fill('张伟');
   await field('room').fill(room);await field('content').fill(content);if(room==='1-302')await snap('create');
   const t=await submit('create',true);await target(room).waitFor();return t.linkedRecords.tables[0].rows.find(r=>r.room===room)};
 const shortcut=async(room,label)=>{const control=target(room).locator('..').locator('.lr-shortcut').filter({hasText:label});await control.focus();await page.keyboard.press('Enter');await form.waitFor()};
 const x=await create('1-302','更新地板'),y=await create('1-304','重做防水');assert.notEqual(x.id,y.id);assert.equal(x.name,y.name);await snap('draft');await dump('draft');
 const ref=page.getByRole('button',{name:'定位引用对象'}).locator('..');const pick=proto.getByRole('button',{name:'选择元素'});
 const before=(await trial()).worldHash;await pick.click();const chosen=target('1-302').locator('..').locator('.lr-shortcut').first();await chosen.focus();await page.keyboard.press('Enter');await ref.waitFor();rec.reference=await ref.innerText();assert.match(rec.reference,/1-302/);assert.doesNotMatch(rec.reference,/1-304/);
 assert.equal((await trial()).worldHash,before);assert.equal(await form.count(),0);await snap('picked');await ref.getByRole('button',{name:'定位引用对象'}).click();await proto.locator('[data-feedback-located=true]').waitFor();await ref.getByRole('button',{name:'移除引用'}).click();
 assert.deepEqual(await switchTo('业主乙'),[]);await row.first().waitFor({state:'hidden'});const z=await create('5-606','更换门窗');assert.notEqual(x.id,z.id);
 for(const label of ['物业甲','物业乙']){assert.deepEqual(await switchTo(label),[]);await row.first().waitFor({state:'hidden'});assert.equal(await proto.getByRole('button',{name:'处理备案'}).count(),0);}
 await snap('empty-reader');const own=await switchTo('业主甲');assert.equal(own.length,2);await shortcut('1-302','提交备案');rec.submitCaption=await form.locator('.lr-context').innerText();assert.match(rec.submitCaption,/1-302/);await snap('submit');await submit('submit');
 const peer=await switchTo('业主乙');assert.deepEqual(peer.map(r=>r.id),[z.id]);
 for(const label of ['物业甲','物业乙']){const pending=await switchTo(label);assert.deepEqual(pending.map(r=>r.id),[x.id]);await target('1-302').waitFor();assert.equal(await row.count(),1);await dump(label.endsWith('甲')?'handler-a':'handler-b');}
 await snap('pending');await shortcut('1-302','处理备案');await field('outcome').fill('同意备案');await snap('handle');const decided=await submit('handle',true);const world=decided.worldHash;
 const result=await switchTo('物业甲');assert.equal(result.length,1);assert.equal(result[0].result,'同意备案');await target('1-302').waitFor();await snap('decided');
 const mine=await switchTo('业主甲');assert.deepEqual(mine.find(r=>r.id===y.id),y);assert.equal(mine.find(r=>r.id===x.id).result,'同意备案');await target('1-302').click();await proto.getByText(/同意备案/).first().waitFor();await snap('owner-result');
 await page.reload();await selector.waitFor();const restored=await trial();assert.equal(restored.worldHash,world);assert.equal(restored.businessCheck.subjectKey,rec.key);assert.equal(restored.roleId,'role.r1');assert.equal(restored.participant,1);
 assert.deepEqual((await switchTo('业主乙')).map(r=>r.id),[z.id]);await target('5-606').waitFor();await snap('peer');assert.equal(await guide.innerText(),rec.guide);
 await open(1);await button('登记新批次').click();await form.waitFor();await dump('soap');assert.equal(await field('id').count(),0);assert.equal(await field('batchNo').count(),1);await field('batchNo').fill('ZA-007');await field('madeOn').fill('2026-10-01');await snap('soap-create');const saved=await submit('soap',true);assert.equal(saved.linkedRecords.tables[0].rows[0].batchNo,'ZA-007');await target('ZA-007').waitFor();await snap('soap-saved');
 assert(rec.posts.every(x=>x==='trials'));
},sizes==='one'?[1440]:[1440,1280]);
