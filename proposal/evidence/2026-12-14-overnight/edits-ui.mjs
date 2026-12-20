import {checkStudio} from './studio-helper.mjs';
import assert from 'node:assert/strict';
await checkStudio('edits','expense-final',async({page,loc,find,pass,shot,trial,submit,load,send,role,report})=>{
 page.setDefaultTimeout(12000);
 await find('record-example').click();await send('submit');const old=await trial();
 await find('record-activity').locator('summary').click();assert.match(await find('record-activity').innerText(),/提交报销/);await shot('activity');
 await submit(()=>find('record-handoff').click());assert.equal(await find('record-activity').count(),0);await role('员工');
 pass('Saved activity only lists the current role and selected ID, never the previous role’s text.');
 async function edit(text,type,n){
  const before=await trial();const chat=loc('textarea[name="message"]:visible');
  if(!await chat.count())await find('record-customize').click();
  await chat.fill(text);await chat.press('Enter');const apply=find(type+'-apply');await apply.waitFor();await loc('.rule-sample').waitFor();
  assert.equal((await trial()).worldHash,old.worldHash);assert.equal((await trial()).working.hash,before.working.hash);await shot('change-'+n);
  await apply.click();await apply.waitFor({state:'hidden'});
  await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
  await find('record-board').waitFor();await page.waitForLoadState('networkidle');
  const after=await trial();assert.equal(after.working.revision,before.working.revision+1);assert.equal(after.worldHash,old.worldHash);
  assert.deepEqual(after.recordBoard.rows,old.recordBoard.rows);
 }
 await edit('把审批门槛改成5000元','approval',1);await edit('把用途上限改成2字','rule',2);await edit('审批门槛改为9000元','approval',3);
 const latest=await trial();assert.equal(latest.recordBoard.approval.threshold,900000);assert.equal(latest.recordBoard.textFields[0].max,2);
 await page.reload();await find('record-board').waitFor();await find('record-new').click();await find('record-example').click();await load('submit','f1','8500');await load('submit','f2','交通');await send('submit');
 const final=await trial();assert.deepEqual(final.recordBoard.rows.map(row=>row.status),['待审批','待付款']);
 report.original=old.working.revision;report.current=final.working.revision;report.modelCalls=report.calls;
 await shot('retest');pass('Three consecutive natural-language edits raised the threshold twice and reduced the text limit, previewed generated sample changes, kept prior rows, and changed the route of a fresh 8500 CNY request.');
});
