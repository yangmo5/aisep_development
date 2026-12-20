import {checkStudio} from './studio-helper.mjs';
import assert from 'node:assert/strict';
const names=process.argv.slice(2);
for(const run of names.length?names:['expense-v1','loan-v1','receiving-v1']){
 const family=run.split('-')[0];
 await checkStudio('sample-'+family,run,async({page,find,loc,shot,pass,open,trial,submit,report})=>{
  const start=await trial();assert.equal(start.recordBoard.samples.available,true);
  await shot('start');await find('record-samples').waitFor();const filled=await submit(()=>find('record-samples').click());
  assert.ok(filled.recordBoard.rows.length>1);assert.equal(filled.history.length,0);assert.equal(filled.last,null);assert.equal(filled.recordBoard.samples.count,filled.recordBoard.rows.length);
  assert.equal(await find('record-samples').count(),0);await find('record-sample-mark').waitFor();await shot('populated');
  await page.reload();await find('record-sample-mark').waitFor();assert.equal((await trial()).worldHash,filled.worldHash);
  pass('One explicit action populated an empty trial from native steps without claiming personal actions. Records survive refresh.');
  const review=async()=>{if(await loc('#studio-project-mode').isVisible())await loc('#studio-project-mode').click();await loc('#studio-review-open').click();await find('process-checks').locator('summary').click();await find('process-results').waitFor();};
  await review();const checks=find('process-results').locator('tbody tr');assert.ok(await checks.count()>=5);
  assert.equal(await find('process-results').locator('tr[data-result=mismatch]').count(),0);report.results=await checks.allInnerTexts();await shot('checks');
  assert.equal((await trial()).worldHash,filled.worldHash);assert.equal((await trial()).revision,filled.revision);
  pass('Review shows expected and observed values on initial data, leaving current trial and its revision untouched.');
  await page.setViewportSize({width:1280,height:800});await open('en');await find('record-sample-mark').waitFor();await review();assert.match(await find('process-results').innerText(),/Expected/);await shot('en-checks');
  await open();page.once('dialog',d=>d.accept());const empty=await submit(()=>loc('.rb-toolbar').getByText('重置',{exact:true}).click());
  assert.equal(empty.worldHash,start.worldHash);assert.equal(empty.recordBoard.samples.available,true);pass('English review and reset to the initial world. No model generation.');
 });
}
