import assert from 'node:assert/strict';
import {checkStudio} from './studio-helper.mjs';
await checkStudio('loan',process.argv[2]||'loan-v1',async({page,loc,find,pass,shot,open,trial,submit,role,load,send,report})=>{
 const stock=async()=> (await trial()).recordBoard.related[0].rows.map(r=>r.available);
 const register=async (id,name,qty)=>{if(!await loc('[data-operation$=".register"]').count())await find('record-other').click();
   await load('register','itemId',id);await load('register','itemName',name);await load('register','available',qty);return send('register');};
 assert.equal(await loc('[data-operation$=".register"]').count(),1);
 await register('A','投影仪',3);await register('B','笔记本',2);assert.deepEqual(await stock(),[3,2]);
 await submit(()=>find('record-start-handoff').click());
 const selection=find('record-lookup');assert.match(await selection.innerText(),/A.*投影仪.*3/);await shot('choice');
 async function apply(who){if(!await selection.count())await find('record-new').click();await selection.selectOption({index:1});await load('submit','borrower',who);await load('submit','quantity',2);return send('submit');}
 await apply('苏月');await apply('王明');assert.deepEqual(await stock(),[3,2]);assert.equal(await loc('[data-operation$=".issue"]').count(),0);
 pass('Two item records, live picker, two applications with unchanged inventory and no issue permission.');
 await loc('[data-record="L-001"]').click();await submit(()=>find('record-handoff').click());await send('issue');assert.deepEqual(await stock(),[1,2]);await shot('issued');
 await loc('[data-record="L-002"]').click();const before=await trial();const failed=await send('issue');assert.equal(failed.last.status,'denied');assert.equal(failed.worldHash,before.worldHash);
 assert.match(await find('record-notice').innerText(),/数量.*未变/);await shot('denied');pass('First issue subtracts from A only. Insufficient stock refuses the second and preserves both records.');
 await page.setViewportSize({width:1280,height:800});await loc('[data-record="L-001"]').click();await send('return');assert.deepEqual(await stock(),[3,2]);assert.equal(await loc('[data-operation$=".return"]').count(),0);
 await page.reload();await find('record-related').waitFor();await shot('returned');assert.deepEqual(await stock(),[3,2]);pass('Return restores original stock and cannot be repeated in the record view. Persists after reload.');
 await open('en');await role('员工');await find('record-new').click();assert.match(await selection.innerText(),/A.*投影仪.*3/);await shot('english');pass('English Studio keeps both resource names and quantities.');
});
