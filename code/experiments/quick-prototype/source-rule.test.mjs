// Replay against copies only. The second fixture binds one actor explicitly,
// exactly as in the controlled forum replay. No real user or model is involved.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readSpaceRecord,createSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {compareSourceTextRanges} from '../../agent-v1/server/core/source-text-ranges.mjs';
import {textRuleChange} from '../../agent-v1/server/core/text-rule-change.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
import {fileURLToPath} from 'node:url';
const source=fileURLToPath(new URL('../../data/route-b-v1-to-v2-20261213/group-a/',import.meta.url));
for(const bind of [false,true])test(`original title range with ${bind?'explicit member fixture':'retained inconsistent role'}`,t=>{
  const directory=createTempDir('rules-'); t.after(()=>removeTempDir(directory));
  const {space}=readSpaceRecord(source);
  const step=space.trajectories.find(t=>t.id==='scenario.forum.member-hide-denied').steps.find(s=>s.id==='step.member.hide');
  assert.equal(step.actorRolesByAction,'auto');assert.equal(step.expect.status,'denied');
  if(bind){delete step.actorRolesByAction;step.actorRoles=['role.member'];}
  createSpaceRecord(directory,{...space,events:[]});
  const current=()=>readSpaceRecord(directory).space;
  const {revision,hash}=workingIdentity(current());
  const rows=()=>compareSourceTextRanges(current(),current().base.model);
  const {field,actionId,clauseId,sourceText}=rows().find(r=>r.field==='create.title');
  const body={mode:'preview',working:{revision,hash},locale:'zh-CN',selection:{field,actionId,clauseId}};
  if(!bind) {
    assert.throws(()=>textRuleChange(directory,body),{code:'TEXT_RULE_BASELINE_CONFLICT'});
    assert.equal(workingIdentity(current()).hash,hash);return;
  }
  const {actions,receipt,source:quote}=textRuleChange(directory,body);
  assert.equal(quote,sourceText);assert.equal(workingIdentity(current()).hash,hash);
  assert.deepEqual(actions[0].checks.map(c=>[c.length,c.before.status,c.after.status,c.after.written]),[
    [0,'allowed','denied',false],[100,'allowed','allowed',true],[101,'allowed','denied',false]]);
  const result=textRuleChange(directory,{...body,mode:'adopt',receipt,requestId:'test.apply'});
  assert.equal(result.revision,revision+1);
  assert.deepEqual(rows().map(r=>[r.field,r.status]),[['create.title','matched'],['create.body','missing'],['reply.post.body','missing']]);
  console.log(JSON.stringify({fixture:'controlled member role',clauseId,actions,receipt}));
});
