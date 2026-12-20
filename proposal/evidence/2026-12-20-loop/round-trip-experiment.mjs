// Feasibility test on a synthetic copy; never add review records or accept a proposal.
import {requireDirectReleaseWork,buildDirectReleaseScenarios} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {runTrajectory} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {load,temp,save} from './common.mjs';import {join} from 'node:path';import assert from 'node:assert/strict';
const [tag,source='fresh-T']=process.argv.slice(2),r=load(source),projectDir=join(temp,'trials',source,'projects',r.pid),working=load(source+'-trial').working;
const {space,candidate}=requireDirectReleaseWork(projectDir,{workingRevision:working.revision,workingHash:working.hash});
const trajectory=space.trajectories.find(t=>t.steps.some(s=>s.actionId?.endsWith('.lockShift')));
const index=trajectory.steps.findIndex(s=>s.actionId?.endsWith('.lockShift'));
const commands=trajectory.steps.slice(0,index+1),anchor=commands.at(-1);
const observed=runTrajectory(space,candidate,trajectory.id,{includeConstraintFailures:true});
const expected=structuredClone(observed.steps[index].before); // independent of the not-yet-run action
assert.equal(expected['field.rules.shifts'].length,5);assert.equal(expected['field.rules.shifts'].find(r=>r.id==='b').locked,false);
const current=observed.steps[index].after;assert.equal(current['field.rules.shifts'].find(r=>r.id==='b').locked,true);
const queries=candidate.queryModule.queries,acceptanceOf=new Map([...candidate.model.actions,...queries].map(a=>[a.id,'acceptance.direct.'+a.id]));
const report={source,working,approved:false,modelRequests:0,mutations:[],originalExpected:expected,afterFirst:current};save(tag,report);
for(const [variant,id] of [['expected','b'],['wrongKey','a'],['missingKey','unavailable'],['wrongValue','b']]){
 const sample={...structuredClone(trajectory),id:'scenario.aux.roundtrip',name:'系统补充 · 锁定后解锁同一条，其他记录不变',steps:[...commands,
  {...structuredClone(anchor),id:'step.extra.restore',label:'解锁',actionId:'action.rules.unlockShift',input:{'rules.unlockShift.shiftId':id},expect:{status:'allowed',state:structuredClone(expected)}}]};
 if(variant==='wrongValue')sample.steps.at(-1).expect.state['field.rules.shifts'][0].person='不同';
 let scenario=null;try{[scenario]=buildDirectReleaseScenarios({space,candidate,trajectory:sample,queries,acceptanceOf});}catch(e){report.mutations.push({variant,status:e.status,code:e.code,error:e.message,diagnostics:e.diagnostics??null});console.log(variant,e.code);assert.notEqual(variant,'expected');continue;}
 assert.equal(variant,'expected');assert.deepEqual(scenario.steps[index+1].expect.state,expected);report.scenario=scenario;console.log('allowed',scenario.steps.map(s=>[s.actionId??s.queryId,s.expect.status]).slice(-3));
}
assert.equal(report.mutations.length,3);assert.deepEqual(requireDirectReleaseWork(projectDir,{workingRevision:working.revision,workingHash:working.hash}).working,working);report.intact=true;save(tag,report,'w');
