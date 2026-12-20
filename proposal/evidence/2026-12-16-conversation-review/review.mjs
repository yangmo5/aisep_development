// Local review of one completed run. Output contains aggregates and control results only.
// Run from the repository root with the local project directory as the sole argument.
import {readFileSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {planTrialPeople,previewIdentity,checkTrialFlows} from '../../../code/agent-v1/server/requirements/space/hci/trial-flow.mjs';
import {buildInitialState,candidateSpecification} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const root=resolve(process.argv[2]);
const get=(...p)=>JSON.parse(readFileSync(join(root,...p),'utf8'));
const space=get('dsl/requirement-space','space.json'),{turns}=get('dsl/requirement-space','conversation.json');
assert.equal(turns.length,3);assert.equal(space.revision,2);
const log='.aisep/requirements-workflow';
const calls=readdirSync(join(root,log,'calls')).sort().map(file=>get(log,'objects',get(log,'calls',file).hash+'.json'));
const phases=turns.map(t=>{
 const picked=calls.filter(c=>c.startedAt>=t.startedAt&&c.startedAt<=t.finishedAt);
 return {durationMs:Date.parse(t.finishedAt)-Date.parse(t.startedAt),calls:picked.length,attempts:picked.reduce((s,c)=>s+c.transport.attemptsUsed,0),tokens:picked.reduce((s,c)=>s+c.usage.totalTokens,0),status:t.status};
});
assert.equal(phases.reduce((s,p)=>s+p.calls,0),calls.length);
assert.ok(calls.every(c=>c.selection.model==='deepseek-flash'&&c.selection.reasoningEffort==='high'));
const trial=readPrototypeTrial(root,{});
const candidate=chooseWorkingCandidate(buildCandidates(space,{implementationHash:'a'.repeat(64)}),space);
const {specification,specIdentity}=candidateSpecification(candidate);
function run(s){
 const {plans,participants}=planTrialPeople(s,candidate),initial=buildInitialState(s,candidate,plans[0].trajectory);
 const r=checkTrialFlows({space:s,candidate,specification,specIdentity,plans,participants,roles:candidate.model.roles,initial,record:{version:trial.version}});
 return {status:r.status,steps:r.scenarios[0].steps.map(x=>x.status),mismatches:r.scenarios[0].steps.flatMap((x,i)=>x.reason?[i+1]:[])};
}
const original=run(space);assert.deepEqual(original.steps,trial.flowCheck.scenarios[0].steps.map(x=>x.status));assert.equal(original.status,'failed');
const copy=structuredClone(space);const steps=copy.trajectories[0].steps;
const role=candidate.model.roles[0].id;const last=steps.at(-1);assert.equal(last.actionId,'action.transfer.send');
const sender=steps.find(s=>s.actionId==='action.user.register'&&s.actorId===last.actorId);
const profile=planTrialPeople(copy,candidate).plans[0].steps.find(x=>x.step===sender);
const registrationId=sender.input['input.action.user.register.userKey'];assert.equal(registrationId,last.actorId);
const replacement=previewIdentity(role,profile.number);assert.notEqual(replacement,registrationId);
// Counterfactual A. Only align the sender's registration input. Keep the expected
// registration state unchanged to expose the resulting assertion difference.
sender.input['input.action.user.register.userKey']=replacement;
const changedSenderOnly=run(copy);assert.equal(changedSenderOnly.steps.at(-1),'allowed');
// Counterfactual B. Also translate that same key in the expected registered row.
const row=sender.expect.state['field.user.records'].find(r=>r.userKey===registrationId);row.userKey=replacement;
const withConsistentRegistration=run(copy);assert.equal(withConsistentRegistration.status,'passed');
assert.equal(run(space).status,'failed');
const result={model:'deepseek-flash',effort:'high',phases,totalMs:phases.reduce((s,p)=>s+p.durationMs,0),totalTokens:phases.reduce((s,p)=>s+p.tokens,0),calls:calls.length,
  finalReviewReportedOk:JSON.parse(calls.at(-1).response.content).ok,workflowErrors:calls.filter(c=>c.error).map(c=>c.error.code),
  actionCount:candidate.model.actions.length,queryCount:candidate.queryModule.queries.length,topLevelLists:trial.linkedRecords.tables.length,openDirectInputs:candidate.model.actions.find(a=>a.id==='action.conversation.openDirect').inputFields.length,scenarioQueries:steps.filter(x=>x.kind==='query').length,scenarioDirectConversations:steps.filter(x=>x.actionId==='action.conversation.openDirect').length,
  actual:original,changedSenderOnly,withConsistentRegistration};
console.log(JSON.stringify(result,null,2));
