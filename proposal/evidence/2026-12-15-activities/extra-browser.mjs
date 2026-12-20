import assert from 'node:assert/strict';import {session} from './harness.mjs';
const label=process.argv[2]||'extended-check';
const verify=async(src,fn)=>{
 const h=await session(label+'-'+src,src);await h.run(async()=>fn(h));
};
await verify('extended',async ({open,el,read,shot,check,command,reset,ready})=>{
 let page=await open('G');await reset();
 assert.equal(await el('minutes').inputValue(),'35');assert.equal(await el('goal').inputValue(),'1200');
 assert.match(await el('quick').innerText(),/80 字/);await command('quick');await el('amount').fill('40');await command('add');
 assert.equal(await el('total').innerText(),'120');assert.equal(await el('remaining').innerText(),'1080 字');assert.equal(await el('percent').innerText(),'10%');
 assert.equal(await el('history').getByRole('listitem').count(),5);await check('G. writing, goal and reminder',{screen:await el('app').innerText()});await shot('writing');
 await page.locator('.act-quick-edit summary').click();await el('quick-value').fill('24');await command('save-quick');await page.reload();await ready();
 assert.match(await el('quick').innerText(),/24 字/);assert.equal(await el('total').innerText(),'120');await command('quick');assert.equal(await el('total').innerText(),'144');
 const state=await read();assert.equal(state.activity.measure.quick,80);assert.equal(state.activity.quick,24);assert.equal(state.activity.minutes,35);
 await check('G. local quick preference survived refresh without changing working default, totals or interval',{original:80,setting:24,total:144});
 page=await open('H',1280);await reset();await page.getByTestId('studio-language').selectOption('en');await page.waitForURL(/lang=en/);await ready();
 assert.equal(await el('minutes').inputValue(),'25');assert.equal(await el('goal').count(),0);assert.equal(await el('amount').count(),0);
 assert.match(await el('app').innerText(),/look away/i);await command('start');await el('stop').waitFor();await check('H. English reminder only',{screen:await el('app').innerText()});await shot('eye');await command('stop');
 page=await open('I',1280);await reset();await command('quick');await command('quick');assert.equal(await el('total').innerText(),'12');
 assert.equal(await el('history').getByRole('listitem').count(),3);assert.equal(await el('goal').count(),0);assert.equal(await el('minutes').count(),0);
 await check('I. three days, no goals or reminders',{screen:await el('app').innerText()});await shot('packing');
});
await verify('retry',async ({open,el,read,shot,check,command,reset,ready})=>{
 const page=await open('F',1280);await reset();assert.equal(await el('minutes').inputValue(),'60');assert.match(await el('quick').innerText(),/喝了一杯.*250 ml/);
 const q=await command('quick');assert.equal(q.activity.rows[0].amount,250);await el('amount').fill('300');await command('add');
 assert.equal(await el('total').innerText(),'550');assert.equal(await el('percent').innerText(),'27.5%');assert.equal(await el('remaining').innerText(),'1450 ml');
 assert.equal(await el('history').getByRole('listitem').count(),7);await shot('full');await check('F. full request, literal action, 250 + 300, goal and progress',{screen:await el('app').innerText()});
 await el('goal').fill('1500');await command('save-goal');assert.equal(await el('remaining').innerText(),'950 ml');await page.reload();await ready();assert.equal(await el('goal').inputValue(),'1500');
 await page.getByTestId('studio-flow-review').click();await page.getByTestId('prototype-flow').waitFor();const review=await page.getByTestId('prototype-flow').innerText();
 assert.match(review,/正式应用待验证/);for(const item of ['支持离线使用','小于 2 秒','2 次点击'])assert.ok(review.includes(item));
 await check('F. original non-functional constraints still pending for delivery',{review});await shot('review');await page.locator('#studio-review-close').click();
 const t=await read();assert.equal(t.activity.rows.length,2);assert.equal(t.activity.goal,1500);
 const p=await open('C');await reset();await command('quick');await el('amount').fill('300');await command('add');await p.reload();await ready();assert.equal(await el('total').innerText(),'550');
 await check('C. fresh repeat of original short input',{screen:await el('app').innerText()});await shot('repeat');
});
