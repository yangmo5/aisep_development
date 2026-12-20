import {checkStudio} from './studio-helper.mjs';
import assert from 'node:assert/strict';
const runs=process.argv.slice(2);
for(const run of runs.length?runs:['expense-final','loan-final','receiving-final','repair-v1','content-v2','holdout-first','board-v2','list-v1','calc-v1','leave-first','proof-first','visitor-second']){
 await checkStudio('home-'+run,run,async({page,loc,find,pass,shot,meta,report,app})=>{
  const start=find('studio-start-input');await start.waitFor();
  if(run==='expense-final')await shot('empty');
  const shortcut=({'expense-final':'approval','loan-final':'checkout','receiving-final':'receiving','repair-v1':'repair'})[run];
  if(shortcut){
    await loc(`[data-example="${shortcut}"]`).click();assert.equal(await start.inputValue(),meta.request);assert.equal(report.calls,0);
    pass('Editable home example matches the frozen request exactly and makes no request until submitted.');
  }else await start.fill(meta.request);
  if(run==='expense-final')await shot('entered');
  await find('studio-start-submit').click();await loc('.rb-app,.cp-app').first().waitFor({timeout:25000});
  assert.equal(report.calls,1);const ids=report.posts.flatMap(p=>p.match(/p_\d+_[a-f0-9]+/g)??[]);assert.ok(ids.length);const id=ids.at(-1);
  report.archiveSource=meta.id;report.project=id;report.transport='exact archived assistant text for the same input, no paid calls';
  const base=`${app.baseUrl}/api/projects/${id}/requirement-space`;
  const state=async()=>await(await page.request.get(base+'/trials')).json();const trial=await state();
  assert.deepEqual(trial.commands.map(a=>a.name),meta.trial.commands);report.openingActions=trial.history.map(e=>[e.kind,e.label,e.before===e.after]);console.log(run,trial.revision,report.openingActions);assert.ok(trial.history.every(e=>e.kind==='query'&&e.before===e.after));
  assert.ok(app.store.listRuns(id).every(r=>r.scope==='requirements_candidate_only'));
  await shot('opened');pass('From an empty Studio home page, paste original text and start once. Same archived answer produces the expected unmodified prototype. No engineering run.');
  if(trial.recordBoard){
    await find('record-samples').click();await find('record-sample-mark').waitFor();
    const initial=await state();assert.ok(initial.recordBoard.rows.length>1);await page.reload();await find('record-sample-mark').waitFor();
    const next=await state();assert.equal(initial.worldHash,next.worldHash);assert.equal(report.calls,1);
    await shot('restored');pass('Optional samples, then refresh restored state with no further calls.');
  }
 },{answer:true,width:1280,height:800});
}
