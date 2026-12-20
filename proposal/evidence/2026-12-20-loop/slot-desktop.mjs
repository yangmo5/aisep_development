import {desktop} from './browser.mjs';import assert from 'node:assert/strict';
const [tag,p='restore-P',w='restore-T']=process.argv.slice(2);
await desktop(tag,[p,w],async({rec,page,proto,open,button,act,trial,snap,dump,guide})=>{
 page.setDefaultTimeout(8500);const form=proto.locator('form.lr-form'),f=key=>form.locator(`[name$=".${key}"]`),rows=proto.locator('button.lr-row'),row=text=>rows.filter({hasText:text});
 const perform=async(label,status='allowed')=>{
   const before=await trial();await form.locator('[type=submit]').focus();const t=await act(()=>page.keyboard.press('Enter'),label);assert.equal(t.last.status,status);
   if(status==='denied'){assert.equal(before.worldHash,t.worldHash);return t}await form.waitFor({state:'hidden'});return t;
 };
 const day='2026-12-23';
 await open(0);const check=page.getByTestId('recheck-rules');if(await check.count()){await check.click();await check.waitFor({state:'hidden'})}
 const book=async(a,b,status)=>{await button('预约时段').click();await form.waitFor();await f('date').fill(day);await f('startMin').fill(a);await f('endMin').fill(b);return perform(a,status)};
 await book('00:00','00:40');await book('14:00','15:30');await row('00:00–00:40').waitFor();await row('14:00–15:30').waitFor();const before=await trial();const target=before.linkedRecords.tables[0].rows.find(r=>r.startMin===0);assert(target);
 assert.doesNotMatch(await rows.allInnerTexts().then(r=>r.join(' ')),/费用|实际离场|实际开始|当日分钟|840/);await snap('times');
 const pick=proto.getByRole('button',{name:'选择元素'}),ref=page.getByRole('button',{name:'定位引用对象'}).locator('..');
 const locate=async text=>{await pick.click();await row(text).click();await ref.waitFor();const caption=await ref.innerText();assert(caption.includes(text),caption);await ref.getByRole('button',{name:'定位引用对象'}).click();await proto.locator('[data-feedback-located=true]').waitFor();await snap('ref'+rec.steps.length);await ref.getByRole('button',{name:'移除引用'}).click();await button('← 返回列表').click();return caption};
 rec.timeCaption=await locate('00:00–00:40');assert.equal((await trial()).worldHash,before.worldHash);
 const shortcut=target=>row(target).locator('..').locator('.lr-shortcut');await shortcut('00:00–00:40').click();await f('actualStartMin').fill('00:00');await perform('midnight');assert.match(await row('00:00–00:40').innerText(),/实际开始 00:00/);assert.doesNotMatch(await row('14:00–15:30').innerText(),/实际开始/);
 await shortcut('00:00–00:40').click();await f('leaveMin').fill('00:31');const paid=await perform('bill');assert.equal(paid.linkedRecords.tables[0].rows.find(r=>r.id===target.id).fee,40);await snap('paid');
 await button('搜索').click();const search=proto.getByRole('searchbox');await search.fill('14:00');assert.equal(await rows.count(),1);await search.fill('');await book('00:35','00:55','denied');assert.equal(await f('startMin').inputValue(),'00:35');await f('startMin').fill('00:36');await perform('corrected');await page.reload();await row('00:36–00:55').waitFor();await snap('corrected');
 await open(1);for(const [weekday,person]of [[1,'梁'],[2,'许'],[4,'梁']]){
   await button('录入夜班').click();await form.waitFor();await f('week').fill('1');await f('weekday').selectOption(String(weekday));await f('person').fill(person);if(weekday===1)await snap('weekday');
   const t=await perform('week'+weekday);assert(t.linkedRecords.tables[0].rows.some(r=>r.person===person&&r.weekday===weekday));
 }
 await row('周四').waitFor();assert.doesNotMatch(await rows.allInnerTexts().then(r=>r.join(' ')),/同名|1=周一/);rec.weekCaption=await locate('周四');assert.match(rec.weekCaption,/梁/);
 await button('搜索').click();await proto.getByRole('searchbox').fill('周四');assert.equal(await rows.count(),1);await proto.getByRole('searchbox').fill('');await button('对调两晚').click();await form.waitFor();const options=await f('shiftA').locator('option').allInnerTexts();rec.options=options;assert(options.some(o=>o.includes('周四')&&o.includes('梁')));assert(options.every(o=>!o.includes('#')));await snap('choices');
});


