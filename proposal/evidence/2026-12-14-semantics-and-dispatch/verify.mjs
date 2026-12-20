// Recompute the frozen observations. No network or new model calls.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const file=name=>fs.readFileSync(new URL(name,import.meta.url));
const digest=name=>createHash('sha256').update(file(name)).digest('hex');
const json=name=>JSON.parse(file(name+'.json'));
const examples='../../../code/experiments/requirement-trace/';
const expected=json(examples+'forum-length.expected');
const {legacy,aligned}=json('before'), blocked=json('blocked'), after=json('after');
const final=after['text-limits'], publication=after.published, binding=publication.binding;
const boundaryHash=digest(examples+'forum-length.expected.json');
assert.equal(boundaryHash,'f96973cfd34e395789229610198f6405942cdf030e523f82f24c668c309daf1e');
assert.notEqual(legacy.validatorHash,aligned.validatorHash);
assert.equal(aligned.validatorHash,final.validatorHash);
for(const run of [legacy,aligned,final]) {
  assert.equal(run.caseHash,boundaryHash);
  assert.equal(run.actor,expected.actor);
  assert.equal(run.working.hash,final.working.hash);
  assert.equal(run.serviceHash,final.serviceHash);
  assert.equal(run.rows.length,24);
  const totals={prototype:0,generated:0,application:0};
  for(const field of expected.fields) for(const test of expected.cases){
    const matches=r=>r.id===test.id&&r.field===field.field;
    const rows=run.rows.filter(matches);
    assert.equal(rows.length,1);
    const [r]=rows;
    assert.equal(r.inputHash,final.rows.find(matches).inputHash);
    assert.equal(r.clause,field.clause);assert.equal(r.rule,field.rule);
    assert.equal(r.expected.status,test.allow?'allowed':'denied');
    assert.equal(r.expected.http,test.http);
    assert.equal(r.expected.before!==r.expected.after,test.allow);
    for(const layer of ['prototype','generated']){
      assert.equal(r[layer].status,r.expected.status);
      assert.equal(r[layer].after,r.expected.after);
      assert.equal(r[layer].ok,true);totals[layer]++;
    }
    const app=r.application, rejectedByLegacy=run===legacy&&['trimmed-max','astral-max'].includes(test.id);
    assert.equal(app.http,rejectedByLegacy?400:test.http);
    assert.equal(app.before!==app.after,test.allow&&!rejectedByLegacy);
    const ok=app.http===test.http&&app.after===app.expected;
    assert.equal(ok,!rejectedByLegacy);assert.equal(app.ok,ok);
    if(ok) totals.application++;
  }
  assert.deepEqual(run.passed,totals);
  console.log(run===final?'published':run.mode,totals);
}
const rejected=blocked['dispatch-control'];
assert.deepEqual(rejected.verificationDirectories,[false]);
assert.equal(rejected.dispatches[0].adapter.passed,6);
assert.equal(blocked['blocked-before-publication'].published,false);
assert.equal(blocked.closed.neverDeployed,true);
const dispatch=after['dispatch-control'];
const ordered=dispatch.dispatches.toSorted((a,b)=>a.attempt-b.attempt);
assert.deepEqual(ordered.map(d=>d.attempt),[1,2,3]);
assert.deepEqual(ordered.map(d=>d.files.filter(f=>f.accepted).length),[14,15,15]);
assert.deepEqual(ordered.map(d=>d.allowed),[false,false,true]);
assert.deepEqual(dispatch.verificationDirectories,[false,false,true]);
assert.deepEqual(ordered[0].files.filter(f=>!f.accepted).map(f=>f.path),['application/public/app.js']);
for(const d of ordered){
  for(const k of ['projectId','runId','planHash','inputHash']) assert.equal(d[k],binding[k]);
  assert.equal(d.files.length,15);
  for(const f of d.files.filter(f=>f.accepted)) assert.equal(f.sha256,f.currentSha256);
  if(d.attempt>1){
    const a=d.adapter;assert.equal(a.rows.length,12);assert.deepEqual(a.uncovered,[]);
    assert.equal(a.passed,a.rows.filter(r=>r.ok).length);assert.equal(a.passed,d.attempt===3?12:6);
    assert(a.rows.filter(r=>!r.ok).every(r=>['padded','astral'].includes(r.sample)));
  }
}
assert.equal(binding.attempt,publication.dispatch.attempt);assert.equal(binding.attempt,3);
assert.equal(publication.certified,true);assert.equal(publication.delivered,false);
assert.deepEqual(final.binding,binding);
const external=after['external-checks'];
assert.deepEqual(external.binding,binding);
assert.equal(external.caseHash,digest(examples+'forum-hide.expected.json'));
assert.deepEqual(external.steps.map(x=>x.status),[403,200,409,409]);
assert(external.steps.every(x=>x.ok&&x.stateMatches));
assert.equal(external.queries.length,8);assert(external.queries.every(x=>x.ok&&x.unchanged));
assert.equal(after.studio.review,'model_draft');assert.equal(after.studio.external.status,'passed');
assert.equal(after.studio.deliveryConfirmed,false);assert.equal(after.closed.confirmed,true);
const changes=json('changes');
assert.deepEqual(changes.map(c=>c.kind),['display','behavior','storage']);
assert.deepEqual(changes.map(c=>c.changePlan.added),[['display'],['rules'],['mapping','migration','restart']]);
assert.deepEqual(changes.map(c=>c.changePlan.impact.invalidatedTaskIds.length),[21,22,26]);
for(const c of changes){
  const plan=c.changePlan,impact=plan.impact;
  assert.equal(c.taskMatches,true);assert.equal(c.published,null);assert.equal(c.confirmed,false);
  assert.equal(c.priorDispatches,0);assert.equal(c.changedDispatchInvalidatesPublication,true);
  assert.equal(c.brokenPublication,'unverified');assert.equal(plan.previous.runId,binding.runId);
  assert.equal(impact.previousPlanHash,binding.planHash);
  assert.equal(impact.reuseRequiresArtifactVerification,true);assert.equal(impact.executionAuthorized,false);
  const ids=[...impact.invalidatedTaskIds,...impact.unaffectedTaskIds];
  assert.equal(ids.length,31);assert.equal(new Set(ids).size,31);
}
const ui=json('ui');assert.equal(ui.matched.working.hash,final.working.hash);
for(const kind of ['missing','matched']){
  assert.deepEqual(ui[kind].rows.map(r=>[r.field,r.requested.min,r.requested.max,r.status]),expected.fields.map(f=>[f.field,1,f.max,kind]));
  for(const row of ui[kind].rows) assert.deepEqual(row.actual,kind==='missing'?null:row.requested);
}
assert.deepEqual(ui.actions.map(x=>[x.roleId,x.status,x.before===x.after]),[[null,'allowed',false],[null,'denied',true],['role.moderator','allowed',false]]);
assert.deepEqual(ui.actions[1].reasonCodes,['ROLE_DENIED']);
const startup=json('startup');
assert.deepEqual([startup.before.start.modules,startup.after.start.modules],[390,367]);
assert.equal(startup.before.start.phone.length,29);
for(const stage of ['start','empty','library'])assert.equal(startup.after[stage].phone.length,0);
const model=json('model');
assert.deepEqual(model.turns.map(t=>t.status),['clarification','blocked']);
assert.equal(model.turns[0].proposedTargets,10);assert.equal(model.turns[1].code,'WORKFLOW_MODEL_REQUEST_FAILED');
const events=type=>model.events.filter(e=>e.type===type);
const counts=['model_call_start','model_call_end','model_call_error'].map(t=>events(t).length);
assert.deepEqual(counts,[31,28,3]);assert(events('model_call_error').every(e=>e.code==='bad-response'));
assert.equal(events('budget_cutoff')[0].reason,'token_limit');
const usage=['input','output','total','cached'].map(k=>events('model_call_end').reduce((n,e)=>n+e[k],0));
assert.deepEqual(usage,[345638,228566,574204,217472]);
if(process.argv.includes('--local')){
  const p='../../../code/data/';
  const run=`${p}studio-semantics-20261214/projects/${binding.projectId}/runs/${binding.runId}/harness`;
  for(const d of ordered){
    const name=`${run}/attempt-${d.attempt}/application-dispatch`;
    assert.deepEqual(json(name),d);
    if(d.allowed)assert.equal(digest(name+'.json'),publication.dispatch.sha256);
  }
  const live=p+'studio-feedback-WHUmN2/';
  assert.equal(digest(live+'usage.jsonl'),model.usageSha256);
  assert.equal(digest(`${live}projects/${model.projectId}/dsl/requirement-space/conversation.json`),model.conversationSha256);
}
console.log('Dispatch, publication, external checks, changes, trials, source ranges, startup and usage verified.');

// The retained Studio uses a fresh build in its final directory, not a relocated deployment.
const {projects,run,runtime,changes:fresh}=json('retained');
const now=run.published.binding, shown=runtime.comparison;
assert.equal(now.projectId,projects.publishedId);
assert.equal(projects.canDeploy,true);assert.equal(projects.status,'stopped');
assert.equal(runtime.deployment.current,true);assert.equal(runtime.deployment.status,'running');
assert.equal(runtime.canOpen,true);assert.equal(runtime.delivered,false);assert.equal(runtime.verifiedInputs,18);
for(const key of ['revision','buildHash','inputHash'])assert.equal(runtime.deployment[key],now[key]);
assert.deepEqual(run['dispatch-control'].verificationDirectories,[false,false,true]);
assert.deepEqual(run['dispatch-control'].dispatches.map(d=>d.adapter?.passed??null),[12,6,null]);
assert.deepEqual(run['external-checks'].binding,now);assert.equal(run['external-checks'].ok,true);
assert.equal(run['external-checks'].caseHash,external.caseHash);
assert.deepEqual(shown.binding,now);assert.equal(shown.caseHash,boundaryHash);
assert.equal(shown.reportHash,run.studio.external.reportHash);
assert.deepEqual(runtime.linked,[{stepId:'scenario-step.member.hide',status:'passed',origin:'model_draft',reportHash:shown.reportHash}]);
assert.deepEqual(runtime.missing.rows,ui.missing.rows);assert.deepEqual(runtime.matched.rows,ui.matched.rows);
assert.equal(runtime.change.kind,'storage');assert.equal(runtime.changeHasOldComparison,false);assert.equal(runtime.changeCanDeploy,false);
assert.deepEqual(run['text-limits'].rows,final.rows);assert.equal(shown.rows.length,final.rows.length);
assert.deepEqual(shown.passed,{prototype:24,generated:24,application:24});
for(const [i,s] of shown.rows.entries()) {
  const r=final.rows[i];
  assert.deepEqual(s,{id:r.id,field:r.field,clause:r.clause,expected:r.expected.status,expectedHttp:r.expected.http,
    prototype:r.prototype.status,generated:r.generated.status,http:r.application.http,
    stateChanged:r.application.before!==r.application.after,ok:{prototype:true,generated:true,application:true}});
}
assert.equal(new Set(fresh.map(x=>x.change.projectId)).size,3);
for(const [i,{published:p,change,control}] of fresh.entries()) {
  const plan=change.changePlan, cloned=changes[i].changePlan;
  assert.equal(p.binding.projectId,change.projectId);assert.equal(plan.previous.runId,p.binding.runId);
  assert.equal(plan.impact.previousPlanHash,p.binding.planHash);assert.equal(change.baseDeployment,'stopped');
  assert.equal(change.taskMatches,true);assert.equal(change.published,null);assert.equal(change.priorDispatches,0);
  assert.equal(change.changedDispatchInvalidatesPublication,true);assert.equal(change.brokenPublication,'unverified');
  assert.equal(control.working.hash,final.working.hash);
  for(const key of ['caseHash','serviceHash','validatorHash','passed'])assert.deepEqual(control[key],final[key]);
  for(const key of ['kind','added','retained','omitted'])assert.deepEqual(plan[key],cloned[key]);
  for(const key of ['invalidatedTaskIds','unaffectedTaskIds','executionAuthorized','reuseRequiresArtifactVerification']){
    assert.deepEqual(plan.impact[key],cloned.impact[key]);
  }
}
if(process.argv.includes('--local')){
  const root=`../../../code/data/studio-verified-PwOaO8/projects/${now.projectId}/runs/${now.runId}/`;
  const externalDir=new URL(root+'external-acceptance/',import.meta.url);
  const matched=fs.readdirSync(externalDir).filter(name=>digest(root+'external-acceptance/'+name)===shown.reportHash);
  assert.equal(matched.length,1);
  const saved=JSON.parse(file(root+'external-acceptance/'+matched[0]));
  assert.deepEqual(saved.inputComparison.rows,final.rows);assert.deepEqual(saved.inputComparison.binding,now);
  assert.equal(saved.caseHash,external.caseHash);
  assert.equal(digest(root+`harness/attempt-${now.attempt}/application-dispatch.json`),run.published.dispatch.sha256);
}
console.log('Retained Studio, current deployment, 24 cross-layer samples and three independently built baselines verified.');
const regression=json('regression');
assert.equal(regression.interrupted.counts.fail,1);
assert(regression.interrupted.exceptions.some(x=>x.includes('requirements-workflow-v3-integration.test.mjs')));
assert.equal(regression.suite.counts.tests,738);assert.equal(regression.suite.counts.skipped,1);
assert.equal(regression.targeted.counts.pass,4);
assert(regression.delayedHttp.counts.duration_ms>=305000);
for(const [name,run] of Object.entries(regression)) {
  if(name==='interrupted') continue;
  const t=run.counts;assert.equal(t.fail,0);assert.equal(t.tests,t.pass+t.skipped);
  console.log(name,t.pass,'passed,',t.skipped,'skipped');
}
