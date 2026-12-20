import {checkStudio} from './studio-helper.mjs';
import assert from 'node:assert/strict';
await checkStudio('find-record','expense-final',async({page,loc,find,pass,trial,role,shot,submit,open})=>{
 await submit(()=>find('record-samples').click());await role('主管');const original=await trial();
 page.on('request',r=>{if(r.method()==='POST')console.log(r.postDataJSON()?.kind,r.postDataJSON()?.actionId??'')});
 const rows=loc('.rb-row:visible');assert.equal(await rows.count(),4);
 const monthly=await find('record-monthly').innerText();
 await find('record-mine').check();assert.equal(await rows.count(),1);assert.match(await rows.innerText(),/S-004/);await shot('mine');
 await find('record-search').fill('s-002');assert.equal(await rows.count(),0);assert.ok(await find('record-detail').isHidden());
 await find('record-mine').uncheck();assert.equal(await rows.count(),1);await find('record-search').press('Enter');assert.equal(await find('record-id').innerText(),'S-002');
 await find('record-search').fill('999.99');assert.equal(await rows.count(),1);
 await find('record-search').fill('办公');assert.equal(await rows.count(),1);await shot('search');
 assert.equal(await find('record-monthly').innerText(),monthly);assert.equal((await trial()).revision,original.revision);assert.equal((await trial()).worldHash,original.worldHash);
 pass('Search accepts an ID, a displayed amount, or Chinese text. Role work and text filters intersect. Enter opens the match. Monthly totals and all stored data stay unchanged.');
 await loc('#studio-project-mode').click();await loc('#studio-review-open').click();await find('process-checks').locator('summary').click();await find('process-results').waitFor();
 assert.ok(await loc('[data-practice="money-boundaries"]').count()>=3);await shot('wide');
 await page.keyboard.press('Escape');await find('process-report').waitFor({state:'hidden'});await find('process-checks').waitFor();assert.equal(await find('process-checks').locator('summary').evaluate(el=>el===document.activeElement),true);
 await find('process-checks').locator('summary').press('Enter');await find('process-results').waitFor();await find('process-report').getByRole('button').click();await find('process-report').waitFor({state:'hidden'});pass('Pinned practice version linked to executed checks. Keyboard opens and closes only the report and returns to review.');
});

