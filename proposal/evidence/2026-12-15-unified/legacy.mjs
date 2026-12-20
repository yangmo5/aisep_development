// Offline inspection of two synthetic cases. Outputs contain no prompts or generated deliberations.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canStartLinkedList} from '../../../code/agent-v1/server/core/linked-list-intake.mjs';
import {canStartProcess} from '../../../code/agent-v1/server/core/process-intake.mjs';
import {canStartActivity,requiresActivityAnalysis} from '../../../code/agent-v1/server/core/activity-intake.mjs';
import {canStartTimer} from '../../../code/agent-v1/server/core/session-timer.mjs';
import {canStartCollection} from '../../../code/agent-v1/server/core/collection-intake.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {buildInitialState,candidateSpecification} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {trialOperation} from '../../../code/agent-v1/server/requirements/space/hci/trial-flow.mjs';
const load=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const dir=import.meta.dirname;
const root=path.resolve(dir,'../../..');
const batch=path.join(dir,'../2026-12-15-model-freedom');
const {L,R}=load(path.join(batch,'plan.json')).cases;
const first=load(path.join(batch,'new-R-first.json'));
assert.equal(first.input,R.input);assert.equal(first.id,'p_20261215_c70769');
const project=path.join(root,'code/data/studio-freedom-new-R/projects',first.id);
const workflow=path.join(project,'.aisep/requirements-workflow');
const spaceFile=path.join(project,'dsl/requirement-space/space.json');
const browser=load(path.join(dir,'../2026-12-15-architecture-review/browser.json'));
assert.equal(sha(spaceFile),browser.source);
const space=load(spaceFile);
const candidate=chooseWorkingCandidate(buildCandidates(space),space);
const resolved={candidate,space,...candidateSpecification(candidate)};
function check(secondNumber){
  let state=buildInitialState(space,candidate,space.trajectories[0]??null);
  const steps=[];
  for(const [action,values] of [['register',[1,'红伞']],['register',[secondNumber,'手套']],['markClaimed',[1]]]){
    const declaration=candidate.model.actions.find(x=>x.id===`action.lostItem.${action}`);
    const input=Object.fromEntries(declaration.inputFields.map((f,i)=>[f.id,values[i]]));
    const r=trialOperation(resolved,{declaration,state,roleId:'role.dutyStaff',input});
    state=r.state;steps.push({action,values,status:r.status,claimed:state['field.lostItem.rows'].filter(r=>r.claimed).map(r=>r.description)});
  }
  return steps;
}
const control=check(2),duplicate=check(1);
assert.deepEqual(control.at(-1).claimed,['红伞']);assert.equal(duplicate.at(-1).status,'denied');assert.deepEqual(duplicate.at(-1).claimed,[]);
const receipt={control,duplicate,modelCalls:0,source:sha(spaceFile)};
console.log(JSON.stringify(receipt));
