import test from 'node:test';
import assert from 'node:assert/strict';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

function handoff(roles,ownerOnly=false,child=false){
  const record={name:'作品',read:roles,add:{label:'提交',roles:[roles[0]]},fields:[{label:'内容',kind:'text',required:true}],flags:[{label:'已通过',set:'审核',roles:[roles[1]],ownerOnly}]};
  const records=[record];
  if(child)records.push({name:'批注',parent:'作品',add:{label:'加批注',roles:[roles[1]]},read:roles,fields:record.fields});
  return compileWorkspace('提交作品后审核。',{title:'作品',summary:'提交作品后审核。',roles,trackAuthor:true,records}).draft;
}
for(const [roles,child] of [[['学生','老师'],false],[['制图员','审查员'],true]])test(`sample actors follow actual roles for ${roles.join(' / ')}`,t=>{
  const draft=handoff(roles,false,child);
  const steps=draft.scenarios.find(s=>s.id==='scenario.work.start').steps;
  const review=steps.find(s=>s.actionId==='action.work.set0flag1');
  assert.ok(review.actorId);assert.notEqual(steps[0].actorId,review.actorId);
  assert.equal(review.expect.state['field.work.rows0'][0].author,steps[0].actorId);
  const {space,diagnostics}=compileDraft(draft);assert.ok(space,JSON.stringify(diagnostics));
  const dir=createTempDir('handoff-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const {flowCheck}=readPrototypeTrial(dir);assert.equal(flowCheck.status,'passed',JSON.stringify(flowCheck));
  assert.ok(flowCheck.scenarios.some(s=>s.steps.some(x=>x.operationId===review.actionId)));
});
test('a reviewer-only action cannot be performed by a different role on behalf of its owner',()=>{
  assert.throws(()=>handoff(['作者','审核人'],true));
});
