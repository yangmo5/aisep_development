// Read-only. Use `node proposal/evidence/2026-12-14-v02-review/check.mjs` from the project root.
// This runs the native evaluator and the archived, pure input validator. No server or model is started.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {runTrajectory} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {workingIdentity} from '../../../code/agent-v1/server/requirements/space/hci/governance.mjs';
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {validateExpressionV2,expressionSchemaV2} from '../../../code/agent-v1/server/requirements/value-language-v2.mjs';

const root = new URL('../../../', import.meta.url);
const bytes = name => fs.readFileSync(new URL(name,root));
const json = name => JSON.parse(bytes(name));
const lines = name => bytes(name).toString('utf8').trim().split(/\r?\n/).map(JSON.parse);
const sha = name => createHash('sha256').update(bytes(name)).digest('hex');
const a2 = 'code/data/tier0-route-a-graduated-20261212-124000/aisep-a2-replay/';
const old = a2 + 'projects/p_20261213_484aaf/';
const validation = old + 'revisions/rev_001/application/lib/validation.mjs';
const {validateOperationInput} = await import(new URL(validation,root));
const sourceFile = old + 'dsl/requirement-space/space.json';
const original = json(sourceFile);
const candidate = chooseWorkingCandidate(buildCandidates(original),original);
const transcript = a2 + 'acceptance/A2-replay/acceptance-transcripts.jsonl';
const http = lines(transcript);
const specification = [
  ['clause.4','T0-01','step.main.topic','create.title',100,'101-char title rejected'],
  ['clause.4','T0-01','step.main.topic','create.body',1000,null],
  ['clause.5','T0-03','step.main.reply','reply.post.body',500,'501-char body rejected'],
];
const boundaries = [];
for (const [clause,rule,stepId,key,limit,archivedStep] of specification) {
  assert.ok(original.sourceLedger.clauses.find(x=>x.id===clause).text.includes(`1–${limit} chars`));
  for (const size of [limit,limit+1]) {
    const space = structuredClone(original);
    const scenario = space.trajectories.find(t=>t.id==='scenario.forum.main');
    const index = scenario.steps.findIndex(s=>s.id===stepId);
    assert.ok(index>=0);
    scenario.steps = scenario.steps.slice(0,index+1);
    for (const step of scenario.steps) {
      delete step.actorRolesByAction;
      step.actorRoles = ['role.member'];
    }
    const target = scenario.steps[index];
    assert.ok(Object.hasOwn(target.input,key));
    target.input[key] = 'A'.repeat(size);
    const run = runTrajectory(space,candidate,scenario.id,{includeConstraintFailures:true});
    assert.equal(run.error,null);
    assert.ok(run.steps.slice(0,index).every(s=>s.status==='allowed'));
    const observed = run.steps[index];
    assert.deepEqual(observed.actorRoles,['role.member']);
    const changed = canonicalHash(observed.before)!==canonicalHash(observed.after);
    const validator = validateOperationInput(target.actionId,structuredClone(target.input));
    // Success returns the validated fields. Failure returns an explicit error object.
    const accepts = validator[key]===target.input[key];
    assert.ok(accepts || (validator.ok===false && validator.code==='INVALID_INPUT'));
    const valid = size<=limit;
    // A typed input rejection may be denied or blocked. Neither may change business data.
    const nativeMatches = valid ? observed.status==='allowed' && changed : ['denied','blocked'].includes(observed.status) && !changed;
    const archived = !valid && archivedStep ? http.find(line=>line.step===archivedStep) : null;
    if (!valid && archivedStep) {
      assert.equal(archived.request.role,'role.member');
      assert.equal(archived.request.titleLength??archived.request.bodyLength,size);
    }
    boundaries.push({clause,rule,key,limit,size,expected:valid?'accept':'reject-unchanged',native:observed.status,changed,nativeMatches,
      archivedValidatorAccepts:accepts,archivedValidatorMatches:accepts===valid,priorHttpAtSameLength:archived?.response.status??null});
  }
}
const text = {op:'literal',valueType:{kind:'text'},value:'ABC'};
const syntax = [{op:'nonBlank',arg:text},{op:'count',collection:text},{op:'length',arg:text}].map(expr=>({op:expr.op,
  diagnostics:validateExpressionV2(expr).diagnostics.map(d=>d.code)}));
const evidence = 'proposal/evidence/2026-12-14-studio/';
const studio = json(evidence+'studio-check.json');
const decision = json(evidence+'publication-decision.json');
const receipt = json(evidence+'external-acceptance.json');
const frozen = 'code/experiments/requirement-trace/forum-hide.expected.json';
assert.equal(sha(frozen),receipt.caseHash);
assert.equal(sha(evidence+'publication-decision.json'),studio.decisionSha256);
assert.equal(sha(evidence+'external-acceptance.json'),studio.studio.external.reportHash);
for (const key of ['projectId','runId','attempt','revision','buildHash','planHash']) {
  assert.equal(decision[key],studio.publication.binding[key]);
  assert.equal(decision[key],receipt.report.binding[key]);
}
const groupA = 'code/data/route-b-v1-to-v2-20261213/group-a/dsl/requirement-space/space.json';
const tr = json(groupA).trajectories.find(t=>t.id==='scenario.forum.member-hide-denied');
const source = tr.steps.find(s=>s.id==='step.member.hide');
const probe = json(frozen).steps.find(s=>s.id===source.id);
assert.deepEqual(source.expect,receipt.rows[0].expected);
const replay = {projectId:decision.projectId,runId:decision.runId,revision:decision.revision,inputs:decision.predecessors.length,
  accepted:decision.predecessors.filter(row=>row.accepted).length,producers:[...new Set(decision.predecessors.map(row=>row.sourceNodeId))],
  http:receipt.report.steps.map(s=>s.status),queries:receipt.report.queries.length,linked:receipt.rows.length,
  allPassed:receipt.report.ok && [...receipt.report.steps,...receipt.report.queries].every(s=>s.ok),
  review:studio.studio.review,delivery:studio.studio.deliveryConfirmed,expected:source.expect,sourceTarget:source.input['reply.hide.replyId'],
  externalTarget:probe.target,sameTarget:source.input['reply.hide.replyId']===probe.target};

const run = 'code/data/studio-v3-forum-z4WVQG/';
const manifest = json(run+'experiment.json');
const live = run+'projects/'+manifest.projectId+'/dsl/requirement-space/';
const conversation = json(live+'conversation.json').turns;
const intake = conversation.find(t=>t.requestId==='forum.intake.1');
const feedback = conversation.find(t=>t.requestId==='forum.feedback.1');
const events = lines(run+'usage.jsonl');
const input = 'code/experiments/requirement-trace/forum-intake.json';
assert.equal(sha(input),manifest.inputHash);
assert.equal(manifest.fixture.caseHash,receipt.caseHash);
assert.equal(intake.text,manifest.fixture.request);
assert.ok(feedback.text.endsWith(Object.values(manifest.fixture.policy).join('\n')));
const working = intake.orchestrationInstallation.working;
const installed = json(live+'space.json');
assert.equal(workingIdentity(installed).hash,working.hash,'Check the retained revision if this project has since evolved');
const trials = json(run+'prototype-trial.json').filter(item=>item.request.kind==='command').map(item=>{
  assert.equal(item.working.hash,working.hash);
  return {id:item.request.actionId,role:item.role,status:item.outcome,reasons:item.reasons,changed:item.before!==item.after};
});
const turns = [intake,feedback].map(t=>{
  const calls=events.filter(e=>e.at>=t.createdAt && e.at<=t.finishedAt);
  const completed=calls.filter(e=>e.type==='model_call_end');
  const failed=calls.filter(e=>e.type==='model_call_error');
  const attempts=calls.filter(e=>e.type==='model_call_start');
  assert.equal(attempts.length,completed.length+failed.length);
  const sum=key=>completed.reduce((total,e)=>total+e[key],0);
  return {id:t.requestId,status:t.status,code:t.result.clarification?.code??null,elapsedMs:Date.parse(t.finishedAt)-Date.parse(t.createdAt),
    started:attempts.length,completed:completed.length,errors:failed.map(e=>({call:e.call,code:e.code,total:e.total??null})),
    models:[...new Set(attempts.map(e=>`${e.model}/${e.reasoningEffort}`))],
    reported:{input:sum('input'),output:sum('output'),total:sum('total'),cached:sum('cached')}};
});
const result = {schema:'aisep-v02-review/1',runtime:process.version,sha256:Object.fromEntries([sourceFile,validation,transcript,groupA,frozen,
  evidence+'publication-decision.json',evidence+'external-acceptance.json',input,run+'usage.jsonl',run+'prototype-trial.json',live+'space.json',
  'code/agent-v1/server/requirements/value-language-v2.mjs','code/agent-v1/server/requirements/space/projectors.mjs'].map(file=>[file,sha(file)])),
  replay,boundaries,syntax,nativeOps:expressionSchemaV2.oneOf.flatMap(s=>s.properties.op.enum),
  live:{projectId:manifest.projectId,workflow:manifest.workflow,approval:manifest.approval,interaction:'scripted',limits:manifest.fixture.limits,
    working:{revision:working.revision,hash:working.hash},roles:installed.base.model.roles.map(r=>r.id),
    optional:intake.workflowAnalysis.analysis.gaps.filter(g=>g.required===false).map(g=>g.id),trials,turns,
    reportedTotal:turns.reduce((total,t)=>total+t.reported.total,0),unreportedCalls:turns.flatMap(t=>t.errors).filter(e=>e.total===null).length}};
process.stdout.write(JSON.stringify(result,null,2)+'\n');
