// A paired local test. Reuse a previously collected semantic structure, NOT a live answer for the new inputs.
import {checkStudio} from './studio-helper.mjs';
import {read} from './meter.mjs';
import assert from 'node:assert/strict';
import {equalityQuestion} from '../../../code/agent-v1/server/core/approval-boundary.mjs';
const source=read('expense-final').request.replace('达到1000元','超过1000元');
for(const [i,opt] of equalityQuestion.options.entries()){
 await checkStudio('equality-'+opt.id,'expense-final',async({page,find,loc,shot,report,pass,app})=>{
  report.transport='Local semantic stub based on expense-final for an intentionally different request. Real API calls 0.';
  if(i)await page.goto(app.baseUrl+'/?lang=en');
  await find('studio-start-input').fill(source);await find('studio-start-submit').click();
  const card=loc('.studio-question-card:visible');await card.waitFor();assert.equal(await card.count(),1);
  assert.equal(report.calls,0);assert.equal(await card.getByRole('radio',{checked:true}).count(),0);
  await find('approval-gap').waitFor();assert.match(await find('approval-gap').innerText(),/= 1000元/);
  await find('approval-gap').getByRole('button').click();assert.ok(await card.getByRole('radio').first().evaluate(e=>e===document.activeElement&&!e.checked));
  const title=await card.locator('legend').innerText();assert.match(title,i?/equals the threshold/:/刚好达到/);
  await card.getByRole('radio').nth(i).check();assert.equal(await find('approval-gap').locator('.is-unresolved span').innerText(),i?'Skip approval':'需要审批');await shot('choice');await find('studio-intake-submit').click();
  await find('record-board').waitFor({timeout:15000});assert.equal(report.calls,1);
  const id=report.posts.flatMap(p=>p.match(/p_\d+_[a-f0-9]+/g)??[]).at(-1);report.project=id;
  const trial=async()=>await (await page.request.get(`${app.baseUrl}/api/projects/${id}/requirement-space/trials`)).json();
  const state=await trial();assert.equal(state.recordBoard.basis.original,source);assert.equal(state.recordBoard.basis.answer,opt.text);
  assert.equal(state.recordBoard.approval.threshold,i?100001:100000);await find('record-example').click();await loc('[name="submit.f1"]').fill('1000');
  await loc('[name="submit.f1"]').press('Enter');await find('record-id').waitFor();assert.equal((await trial()).recordBoard.rows[0].status,i?'待付款':'待审批');
  await page.reload();await find('record-id').waitFor();await shot('result');assert.equal(report.calls,1);
  pass('One unanswered equality case. No preselected answer. Exact 1000.00 routed to the chosen branch after reload. Separate source and answer preserved.');
 },{answer:true,expectedPrompt:source+'\n'+opt.text,width:1280,height:800});
}
