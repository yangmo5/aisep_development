import assert from 'node:assert/strict';
import {checkStudio} from './studio-helper.mjs';
await checkStudio('expense',process.argv[2]||'expense-v1',async({page,loc,find,pass,shot,open,trial,submit,role,load,send,report})=>{
 const num=loc('[name="submit.f1"]'),date=loc('[name="submit.f3"]'),field=loc('[name="submit.requestId"]');
 assert.match(await loc('.rb-header').innerText(),/1000 元/);assert.equal(await num.getAttribute('step'),'0.01');assert.equal(await date.getAttribute('type'),'date');
 assert.equal(await field.inputValue(),'R-001');await find('record-example').click();assert.equal(await num.inputValue(),'2500');await shot('form');
 await num.fill('999.99');await date.fill('2026-06-12');await num.press('Enter');await find('record-id').waitFor();assert.equal((await trial()).recordBoard.rows[0].f1,99999);
 assert.match(await find('record-detail').innerText(),/999.99/);assert.match(await find('record-detail').innerText(),/待付款/);
 pass('Decimal CNY from keyboard stored in cents. 999.99 proceeds to payment.');
 async function create(v,d){await find('record-new').click();await find('record-example').click();await num.fill(String(v));await date.fill(d);return send('submit');}
 await create(1000,'2026-06-14');await create(2800,'2026-07-02');assert.equal(await find('record-handoff').count(),1);await shot('pending');
 await submit(()=>find('record-handoff').click());assert.equal(await find('record-id').innerText(),'R-003');const prev=await trial();
 await load('reject','reason','   ');await send('reject');assert.equal((await trial()).worldHash,prev.worldHash);assert.equal(await loc('[name="reject.reason"]').inputValue(),'   ');assert.match(await find('record-notice').innerText(),/未变/);
 await load('reject','reason','缺少出差凭证');await send('reject');await loc('[data-record="R-002"]').click();await send('approve');await submit(()=>find('record-handoff').click());await send('finish');
 assert.equal(await loc('[data-operation$=".finish"]').count(),0);await page.reload();await find('record-monthly').waitFor();const t=await trial();
 assert.deepEqual(t.recordBoard.monthly.rows.map(r=>[r.month,r.total,r.completed]),[['2026-07',280000,0],['2026-06',199999,100000]]);
 assert.match(await find('record-monthly').innerText(),/1999.99/);await shot('monthly');pass('Handoff retains ID. Denied reason leaves state unchanged. Approval and single payment persist in two separate months.');
 await page.setViewportSize({width:1280,height:800});await role('员工');const chat=loc('textarea[name="message"]:visible');
 await chat.fill('1000元有点低，把主管审批门槛改成2000元吧。');await chat.press('Enter');await find('approval-apply').waitFor();
 assert.equal(await find('approval-number').inputValue(),'2000');assert.match(await find('approval-checks').innerText(),/1500 元/);assert.equal((await trial()).worldHash,t.worldHash);await find('approval-impact').locator('summary').press('Enter');
 assert.match(await find('approval-impact').innerText(),/R-002 · 1000 元\s+待审批 → 待付款/);
 assert.equal(await find('approval-impact').locator('div').count(),1);await shot('change');
 pass('One visible amount would take another initial route. Its actual paid status was left intact.');
 await find('approval-apply').click();await find('record-retest').waitFor();assert.equal((await trial()).worldHash,t.worldHash);
 await create(1500,'2026-07-03');const updated=await trial();assert.equal(updated.recordBoard.rows.at(-1).status,'待付款');assert.deepEqual(updated.recordBoard.rows.slice(0,3),t.recordBoard.rows);
 await loc('[data-record="R-002"]').click();await find('record-origin').waitFor();await shot('prior');pass('Local language change uses an explicit preview and simulated adoption on a disposable copy. Prior records remain unchanged.');
 await open('en');await find('record-monthly').waitFor();assert.match(await loc('.rb-header').innerText(),/2000 CNY/);assert.equal((await trial()).worldHash,updated.worldHash);await shot('english');
 await loc('#studio-review-open').click();
 const basis=find('process-basis');await basis.locator('summary').press('Enter');
 assert.match(await basis.innerText(),/Grouped by/);assert.match(await basis.innerText(),/1000元有点低，把主管审批门槛改成2000元吧。/);
 assert.equal(await basis.locator('blockquote').innerText(),t.recordBoard.basis.original);
 await basis.scrollIntoViewIfNeeded();await shot('sources');
 assert.equal((await trial()).worldHash,updated.worldHash);pass('English review shows the original Chinese text, adopted edit and exact monthly basis.');
 report.monthly=updated.recordBoard.monthly;pass('English labels, same business values. No model call or engineering run.');
});

