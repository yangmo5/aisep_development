// Replay of one archived project. No network, Studio mutation or model client.
// Run in the repo root with the project directory as the only argument.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity-core.mjs';
import {executeQuery} from '../../../code/agent-v1/server/requirements/query-executor.mjs';
import {validateDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {trustedSourceMap} from '../../../code/agent-v1/server/requirements/space/hci/conversation-sources.mjs';
import {assembleSplitWorkflowDraft} from '../../../code/agent-v1/server/requirements/space/agents/workflow/v2/dsl-assembly.mjs';
import {verifyFormalCandidate} from '../../../code/agent-v1/server/requirements/space/agents/workflow/v2/verifier.mjs';
import {validateSpace} from '../../../code/agent-v1/server/requirements/space/schema.mjs';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {candidateSpecification, projectTrajectoryValue, runTrajectory} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';

const root = resolve(process.argv[2]);
const read = (...path) => JSON.parse(readFileSync(join(root,...path),'utf8'));
const log = '.aisep/requirements-workflow';
const object = hash => read(log,'objects',hash+'.json');
const calls = readdirSync(join(root,log,'calls')).sort().map(file=>object(read(log,'calls',file).hash));
const receipt = object('8d16cf95987521fddc6cc686b5b0dbff2dcc3f1cf72f1b1fd07c332261836dd3');
const sourceBundle = read('dsl/requirement-space/source-bundles',receipt.sourceBundleHash+'.json');
const options = {trustedSources:trustedSourceMap(sourceBundle),now:receipt.space.createdAt};
const packet = n => JSON.parse(calls[n-1].request.messages.find(m=>m.role==='user').content);
const output = n => JSON.parse(calls[n-1].response.content);
const sum = items => items.reduce((s,c)=>s+c.usage.totalTokens,0);
assert.equal(calls.length,23);
const roles = {};
for (const {role,usage} of calls) {
  const g = roles[role] ??= {calls:0,promptTokens:0,completionTokens:0,cachedTokens:0,totalTokens:0};
  g.calls++;
  for(const key of ['promptTokens','completionTokens','cachedTokens','totalTokens']) g[key]+=usage[key];
}
const evidence = packet(11).evidence;
const sourceIds = evidence.sources.map(s=>s.id);
const declarations = output(11), domainUnits = [14,15,16,17].map(output);
const assemble = property => assembleSplitWorkflowDraft({declarations,domainUnits,propertyUnits:[property],sourceIds,
  draftInput:{inputText:receipt.draft.inputText,sourceBundle,canonicalNarrative:true}}).draft;
const draft = assemble(output(21));
assert.equal(canonicalHash(draft),receipt.draftHash);
assert.deepEqual(draft.scenarios.map(s=>s.steps.length),[8]);
const queryId = 'query.conversation.messages';
const queryInput = draft.queries.find(q=>q.id===queryId).filters[0].inputFieldId;
const originalSteps = draft.scenarios[0].steps;
const message = originalSteps[3].input;
assert.equal(originalSteps[3].actionId,'action.message.send');
assert.notEqual(message['input.message.conversationKey'],message['input.message.messageKey']);
const readback = {id:'step.check.read',label:'Read the sent message',kind:'query',queryId,
  actorId:originalSteps[1].actorId,input:{[queryInput]:message['input.message.conversationKey']},
  expect:{status:'allowed',includesRow:{messageKey:message['input.message.messageKey']}}};
const expectState = steps => steps.flatMap((step,i)=>step.expect?.state?[i+1]:[]);

// Recompile each intervention so all generated observers refer to existing steps.
function verify(value) {
  assert.equal(validateDraft(value,options).valid,true);
  const {space,diagnostics} = compileDraft(value,options);
  assert.deepEqual(diagnostics,[]);
  const v = verifyFormalCandidate({draft:value,space,validationPolicy:receipt.workflow.review.validationPolicy,canonicalNarrative:true});
  return {space,v};
}
function control(change,checkMessage=false) {
  const d = structuredClone(draft);
  change(d);
  const {space,v} = verify(d);
  assert.equal(v.ok,true);
  assert.deepEqual(v.receipt.checks,packet(23).verification.checks);
  const t = space.trajectories[0];
  const candidate = chooseWorkingCandidate(buildCandidates(space,{implementationHash:'a'.repeat(64)}),space);
  const run = runTrajectory(space,candidate,t.id);
  const projection = space.observers.find(o=>o.projection.queryIds?.includes(queryId)).projection;
  const tail = projectTrajectoryValue(space,candidate,projection,run).queries[queryId];
  const result = {steps:t.steps.length,formalPass:v.ok,actionStateChecks:expectState(t.steps),
    sent:run.steps.some(s=>s.actionId==='action.message.send'&&s.status==='allowed'),tailMessageQuery:tail.status};
  if(checkMessage) {
    // Independent oracle with a known conversation from the input. No UI reachability claim.
    const {specification,specIdentity} = candidateSpecification(candidate);
    const read = executeQuery(queryId,{specification,specIdentity,world:structuredClone(run.steps[3].after),
      actorRoles:['role.user'],actorId:readback.actorId,input:readback.input});
    assert.equal(read.status,'allowed');
    result.matchingRows = read.rows.filter(row=>row.messageKey===readback.expect.includesRow.messageKey).length;
    // Isolate the Space schema and projector. The extra step is never installed.
    t.steps.splice(4,0,{...structuredClone(readback),actorRolesByAction:'auto'});
    const validation = validateSpace(space);
    const replay = runTrajectory(space,candidate,t.id);
    result.extraStep = {spaceIssues:validation.diagnostics.map(({code,path})=>({code,path})),
      rawReplay:replay.expectations.status,rawRows:replay.queries[0].rows.length};
    assert.deepEqual(result.extraStep.spaceIssues,[{code:'REFERENCE_UNKNOWN',path:'/trajectories/0/steps/4/input'}]);
    assert.equal(result.extraStep.rawRows,result.matchingRows);
  }
  return result;
}
const controls = {
  original:control(()=>{},true),
  misbound:control(d=>{d.actions.find(a=>a.id==='action.message.send').effects[0].expr.appendRecord.conversationKey.input='input.message.messageKey';},true),
  removeSendStep:control(d=>d.scenarios[0].steps.splice(3,1)),
  onlyRegisterStep:control(d=>{d.scenarios[0].steps.length=1;})
};
assert.equal(controls.original.matchingRows,1);
assert.equal(controls.misbound.matchingRows,0);
assert.equal(controls.original.extraStep.rawReplay,'passed');
assert.equal(controls.misbound.extraStep.rawReplay,'failed');
assert.equal(controls.onlyRegisterStep.sent,false);
assert.equal(controls.removeSendStep.sent,false);
// Replace one step so the eight-step draft limit cannot explain this rejection.
const withRead = structuredClone(draft);
withRead.scenarios[0].steps[4] = readback;
const draftReadIssues = validateDraft(withRead,options).diagnostics.map(({code,path})=>({code,path}));
assert.ok(draftReadIssues.some(i=>i.path.endsWith('/queryId')));
const property = output(21);
property.scenarios[0].steps[4] = readback;
assert.throws(()=>assemble(property),e=>e.code==='WORKFLOW_MODELING_FLAT_INVALID' && e.diagnostics[0].path.endsWith('/steps/4'));

// Re-evaluate the rejected result. Resolve only unambiguous source IDs via the archived clause table.
const first = output(19), retry = output(21);
const {repairDiagnostics,...retryContext} = packet(21);
assert.deepEqual(retryContext,packet(19));
assert.throws(()=>assemble(first),e=>e.code===repairDiagnostics[0].code && e.diagnostics[0].path===repairDiagnostics[0].path);
let translations=0;
for (const rule of first.invariants) rule.sourceIds=rule.sourceIds.map(id=>{
  if(sourceIds.includes(id))return id;
  const matches=evidence.clauses.filter(clause=>clause.clauseId==='clause.'+id);
  assert.equal(matches.length,1);
  assert.ok(sourceIds.includes(matches[0].sourceId));
  translations++;
  return matches[0].sourceId;
});
const mapped = assemble(first);
const {v:afterMapping} = verify(mapped);
const failedSteps = afterMapping.diagnostics.filter(d=>d.code==='DRAFT_TRAJECTORY_EXPECTATION_FAILED')
  .map(d=>mapped.scenarios[0].steps.findIndex(s=>s.id===d.objectId)+1);
assert.deepEqual(failedSteps,[3,4,6,7]);
const before=first.scenarios[0].steps, after=retry.scenarios[0].steps;
assert.deepEqual(before.map(s=>s.actionId),after.map(s=>s.actionId));
const repair={sourceMappings:translations,afterMappingFormalPass:afterMapping.ok,failedSteps,
  beforeStateSteps:expectState(before),retryStateSteps:expectState(after),
  changedInputs:before.filter((s,i)=>canonicalHash(s.input)!==canonicalHash(after[i].input)).length,
  onlyNewPacketField:'repairDiagnostics',scenarioBaselineSupplied:'scenarioBaseline' in retryContext};
const result={archiveDraftHashMatched:true,newModelCalls:0,roles,totalTokens:sum(calls),
  afterDeclarationTokens:sum(calls.slice(11)),repairCalls20and21Tokens:sum(calls.slice(19,21)),
  declaration:{obligations:output(9).obligations.length,queryIds:declarations.units.flatMap(u=>u.queryIds),
    propertyActionSignatures:packet(21).actionSignatures.length,hasQuerySignatures:'querySignatures' in packet(21)},
  formalChecks:packet(23).verification.checks,controls,draftReadIssues,repair};
console.log(JSON.stringify(result,null,2));
