import assert from 'node:assert/strict';
import {checkStudio} from './studio-helper.mjs';
await checkStudio('holdout','holdout-first',async({page,find,loc,pass,shot,trial,submit,role,send,load,report})=>{
  const create=async(n,day='2026-09-01')=>{if(!await loc('[name="submit.f1"]').count())await find('record-new').click();await load('submit','f1','艺术作品集');await load('submit','f2',day);await load('submit','f3',n);return send('submit');};
  const [,review,finish]=(await trial()).roles;await create(49);await create(50);await create(80,'2026-10-20');const before=await trial();
  assert.deepEqual(before.recordBoard.rows.map(r=>r.status),['待印刷','待审核','待审核']);assert.equal(await loc('[data-operation$=".approve"]').count(),0);
  await role(finish.name);assert.equal(await loc('[data-operation$=".finish"]').count(),0);await role(review.name);
  await load('reject','reason','   ');const denied=await send('reject');assert.equal(denied.last.status,'denied');assert.equal(denied.worldHash,before.worldHash);
  await load('reject','reason','请补全页码');await send('reject');await loc('[data-record="R-002"]').click();await send('approve');await submit(()=>find('record-handoff').click());await send('finish');
  assert.equal(await loc('[data-operation$=".finish"]').count(),0);await page.reload();await find('record-monthly').waitFor();
  const after=await trial();report.actual=after.recordBoard.monthly.rows;assert.deepEqual(report.actual.map(r=>[r.month,r.completed]),[['2026-10',0],['2026-09',50]]);await shot('monthly');
  pass('Frozen input. 49 straight to print, 50 pending. No teacher approval or early printing. Blank return reason refused. Only completed copies counted monthly.');
  report.unitDisplay=await loc('.rb-header').innerText();assert.match(report.unitDisplay,/50 份/);
});
await checkStudio('repair','repair-v1',async({page,find,loc,pass,shot,trial,submit,role,send,load})=>{
  await find('record-example').click();await send('submit');await submit(()=>find('record-handoff').click());assert.equal(await loc('[data-operation$=".move2"]').count(),0);await send('move1');
  const prior=await trial();await load('move2','f4',' ');const denied=await send('move2');assert.equal(denied.last.status,'denied');assert.equal(prior.worldHash,denied.worldHash);
  await load('move2','f4','更换水管');await send('move2');await submit(()=>find('record-handoff').click());await load('move4','f5','仍有漏水');await send('move4');
  await page.reload();await find('record-id').waitFor();assert.match(await find('record-detail').innerText(),/仍有漏水/);await shot('rework');await submit(()=>find('record-handoff').click());
  await load('move2','f4','更换密封圈');await send('move2');await submit(()=>find('record-handoff').click());await send('move3');assert.equal((await trial()).recordBoard.rows[0].status,'已解决');await shot('done');
  pass('Tenant creates a ticket. Technician accepts it and cannot finish without notes. Tenant sends it back and closes it after a second completion.');
});
await checkStudio('content','content-v2',async({page,find,loc,pass,shot,trial,open,submit,role,send,load})=>{
  await open('en');await find('record-example').click();await send('submit');await role('Publishers');assert.equal(await loc('[data-operation$=".move4"]').count(),0);await role('Editors');
  await load('move1','f3',' ');assert.equal((await send('move1')).last.status,'denied');await load('move1','f3','Incorrect attribution');await send('move1');
  await role('Writers');await find('record-new').click();await find('record-example').click();await send('submit');await submit(()=>find('record-handoff').click());await send('move2');
  await submit(()=>find('record-handoff').click());await load('move3','f4','  ');assert.equal((await send('move3')).last.status,'denied');await load('move3','f4','Edition-14');await send('move3');await shot('layout');
  await submit(()=>find('record-handoff').click());await send('move4');assert.deepEqual((await trial()).recordBoard.rows.map(r=>r.status),['Declined','Published']);assert.equal(await loc('[data-operation$=".move4"]').count(),0);await shot('publish');
  pass('Four actors. A declined story needs a reason. Publishing is only possible after acceptance and a non-blank layout reference.');
});
