import assert from 'node:assert/strict';
import {test,before} from 'node:test';
import {boardFixture} from './business-board-fixture.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {buildDevelopmentTaskPlan,selectDevelopmentTasks} from '../server/engine2/development-task-plan.mjs';
import {canonicalHash as hash} from '../server/requirements/identity-core.mjs';
import {runReadyTasks} from '../server/engine2/development-task-runner.mjs';
let plan;
before(async()=>{
 const dir=createTempDir('ready-board-');
 try{const {input,bundle}=await boardFixture(dir);plan=buildDevelopmentTaskPlan({developmentInput:input,specification:bundle.packageV4.specification});}
 finally{removeTempDir(dir);}
});
const publish='development.publication',verify='development.checks',chain=[publish,verify];
const node=id=>plan.nodes.find(n=>n.id===id);
function setup(targets=chain){
 const history=[],calls=[],material=new Map(),existing=new Map(),abort=new AbortController();
 for(const n of plan.nodes)for(const o of n.outputs)material.set(o.id,hash(['actual-bytes',o.id]));
 const basis={projectId:'isolated',planHash:plan.planHash,attempt:1,inputHash:plan.source.inputHash,developmentInputSha256:hash('approved'),
   environmentHash:hash('runtime'),targets,authorized:()=>true,current:()=>true,read:pin=>material.get(pin.artifactId)};
 const make=n=>({id:'local.'+n.kind,executionKind:n.executionKind,hash:hash(n.kind),
   async run({task,inputs}){calls.push(task.id);assert.equal(inputs.length,n.inputs.length);return {outputs:task.outputs.map(o=>({artifactId:o.id,sha256:material.get(o.id)})),usage:{calls:0}};},
   validate:row=>row.outputs.every(o=>o.sha256===material.get(o.artifactId))});
 const adapters=Object.fromEntries(targets.map(id=>[id,make(node(id))]));
 const options={plan,runId:crypto.randomUUID(),basis,adapters,signal:abort.signal,budget:{maxDispatches:10},
   load:id=>existing.get(id),save:r=>{history.push(structuredClone(r));existing.set(r.taskId,structuredClone(r));}};
 const run=over=>runReadyTasks({...options,...over});
 return {run,basis,adapters,abort,options,history,calls,material,existing};
}
const row=(r,id)=>r.tasks.find(t=>t.taskId===id);
test('planning and filtering stay read-only. A runnable slice uses only exact materialized inputs and writes separate receipts',async()=>{
 const original=structuredClone(plan),f=setup();
 const read=selectDevelopmentTasks({plan,taskIds:chain});assert.equal(read.readOnly,true);assert.equal(read.executionAuthorized,false);assert.equal(f.history.length,0);
 const result=await f.run();assert.ok(result.ok);assert.deepEqual(f.calls,[verify,publish]);assert.deepEqual(original,plan);
 assert.equal(plan.executionScheduled,false);assert.equal(result.executionScheduled,true);
 for(const id of chain){const events=f.history.filter(e=>e.taskId===id);assert.deepEqual(events.map(e=>e.status),['pending','running','passed']);
   const last=events.at(-1);assert.equal(last.attempt,1);assert.equal(last.planHash,plan.planHash);assert.equal(last.runId,f.options.runId);
   assert.equal(last.inputHash,plan.source.inputHash);assert.ok(last.startedAt&&last.finishedAt&&last.executor);assert.equal(last.usage.calls,0);
   assert.match(last.inputsHash,/^[a-f0-9]{64}$/);assert.match(last.outputsHash,/^[a-f0-9]{64}$/);}
});
test('a task name, plan status, or expected contract is never sufficient evidence of its output',async()=>{
 const f=setup();f.material.delete(node(verify).inputs[0].artifactId);const result=await f.run();
 assert.equal(row(result,verify).reason,'MISSING_INPUT');assert.equal(row(result,publish).reason,'PREDECESSOR_BLOCKED');
 assert.equal(result.executionScheduled,false);assert.deepEqual(f.calls,[]);
 const g=setup();g.adapters[verify].run=()=>({outputs:[]});const invalid=await g.run();assert.equal(row(invalid,verify).reason,'OUTPUT_MISSING');assert.deepEqual(g.calls,[]);
});
test('incomplete authority, missing capability, busy files, exhausted budget and a cycle never start work',async()=>{
 for(const [code,change] of [['UNAUTHORIZED',f=>f.basis.authorized=()=>false],['CAPABILITY_MISSING',f=>delete f.adapters[verify]],
   ['PATH_BUSY',f=>f.basis.busyPaths=['RDL\\CHECKS\\rdl-checks.json']],['BUDGET_EXHAUSTED',f=>f.options.budget.spent=10],
   ['CANCELLED',f=>f.abort.abort()],['STALE',f=>f.basis.current=()=>false]]){
   const f=setup();change(f);const r=await f.run();assert.deepEqual(f.calls,[],code);assert.equal(row(r,verify).reason,code);assert.equal(r.executionScheduled,false);
 }
 const f=setup();const cycle=structuredClone(plan);cycle.edges.push({...cycle.edges[0],source:publish,target:verify});
 await assert.rejects(f.run({plan:cycle}),{code:'TASK_PLAN_INVALID'});assert.deepEqual(f.calls,[]);
});
test('independent checks progress after a deterministic failed check, its consumers stay blocked',async()=>{
 const other=plan.nodes.find(n=>n.kind==='application-check').id;
 const sibling=plan.nodes.find(n=>n.kind==='binding-check').id;
 const f=setup([...chain,other,sibling]);f.adapters[other].run=()=>{throw Object.assign(Error('invalid result'),{code:'WRONG_RESULT'});};
 const r=await f.run();assert.equal(row(r,other).status,'failed');assert.equal(row(r,sibling).status,'passed');
 assert.equal(row(r,verify).status,'blocked');assert.equal(row(r,publish).status,'blocked');assert.deepEqual(f.calls,[sibling]);
 const g=setup([...chain,other]);g.adapters[verify].run=()=>{throw Error('invalid');};const next=await g.run();
 assert.equal(row(next,other).status,'passed');assert.equal(row(next,publish).status,'blocked');assert.deepEqual(g.calls,[other]);
});
test('a lost owner, cancelled work and a late change to an input cannot be promoted to passed',async()=>{
 for(const [status,change] of [['cancelled',f=>f.abort.abort()],['stale',f=>f.basis.current=()=>false],['stale',f=>f.material.set(node(verify).inputs[0].artifactId,hash('later'))]]){
  const f=setup();const original=f.adapters[verify].run;f.adapters[verify].run=async args=>{const value=await original(args);change(f);return value;};
  const r=await f.run();assert.equal(row(r,verify).status,status);assert.deepEqual(f.calls,[verify]);assert.ok(!f.history.some(x=>x.status==='passed'));
 }
});
test('duplicate dispatch and overlapping paths are excluded while awaiting a live checker',async()=>{
 const f=setup();const {promise,resolve}=Promise.withResolvers(),ready=Promise.withResolvers();const original=f.adapters[verify].run;
 f.adapters[verify].run=async args=>{ready.resolve();await promise;return original(args);};
 const running=f.run();await ready.promise;
 try{const g=setup();g.basis.projectId=f.basis.projectId;assert.equal(row(await g.run(),verify).reason,'PATH_BUSY');assert.equal(row(await f.run(),verify).reason,'IN_PROGRESS');}
 finally{resolve();}assert.equal((await running).ok,true);assert.deepEqual(f.calls,[verify,publish]);
});
test('restarting revalidates accepted work. An interrupted write requires a real outcome, never a blind retry',async()=>{
 const f=setup();await f.run();const restarted=await f.run();assert.ok(restarted.ok);assert.deepEqual(f.calls,[verify,publish]);
 assert.equal(row(restarted,publish).reused,true);assert.equal(restarted.executionScheduled,false);
 const running=f.history.find(e=>e.taskId===publish&&e.status==='running');f.existing.set(publish,running);
 const held=await f.run();assert.equal(row(held,publish).reason,'OUTCOME_UNKNOWN');assert.deepEqual(f.calls,[verify,publish]);
 f.existing.set(publish,running);f.adapters[publish].recover=()=>({outputs:node(publish).outputs.map(o=>({artifactId:o.id,sha256:f.material.get(o.id)}))});
 const restored=await f.run();assert.equal(row(restored,publish).recovered,true);assert.deepEqual(f.calls,[verify,publish]);
});
test('updated checker, edited bytes, output drift and runtime change recheck only affected nodes and propagate to release',async()=>{
 for(const change of [f=>f.adapters[verify].hash=hash('updated'),f=>f.material.set(node(verify).inputs[0].artifactId,hash('different')),
  f=>f.material.set(node(verify).outputs[0].id,hash('different')),f=>f.basis.environmentHash=hash('new version')]){
  const f=setup();await f.run();f.basis.attempt=2;change(f);const r=await f.run();assert.ok(r.ok);assert.deepEqual(f.calls,[verify,publish,verify,publish]);
 }
});
test('only a retryable, idempotent operation can consume a second slot within its budget',async()=>{
 for(const limit of [1,2]){
   const f=setup([verify]);const a=f.adapters[verify],original=a.run;let calls=0;a.retryable=true;
   a.run=async args=>{if(++calls===1)throw Object.assign(Error('retryable resource'),{transient:true,code:'RESOURCE_BUSY'});return original(args);};
   const r=await f.run({budget:{maxDispatches:limit,maxRetries:1}});assert.equal(calls,limit);assert.equal(r.ok,limit===2);
   assert.equal(f.history.filter(x=>x.status==='failed').length,1);
 }
});
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runApplicationTasks,readTaskExecutions} from '../server/core/task-execution.mjs';
function controllers(t){
 const home=createTempDir('task-running-');t.after(()=>removeTempDir(home));const f=setup();
 const run={id:'run',rdl:{developmentInputHash:f.basis.developmentInputSha256}},store={runDir:()=>home,readRun:()=>run,updateRun:(p,id,patch)=>Object.assign(run,patch)};
 const tasks=plan.nodes.filter(n=>n.kind==='application-check'),files=node('application.assembly').outputs.map(o=>{
  const file=path.join(home,o.path);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,o.id);
  return {artifactId:o.id,path:o.path,sha256:createHash('sha256').update(o.id).digest('hex')};
 });
 const binding={projectId:'example',runId:'run',planHash:plan.planHash,inputHash:plan.source.inputHash,attempt:1,developmentInputSha256:run.rdl.developmentInputHash,
   profileHash:node('development.input').outputs.find(o=>o.id==='artifact.application-profile').contractHash};
 const evidence={sha256:hash('cert'),suites:tasks.map(task=>{const suite=task.sourcePins[0];return {id:suite.id,sha256:suite.contentHash,resultHash:hash(suite.id)};})};
 let calls=0;
 const options={store,plan,binding,files,workspaceDir:home,current:()=>true,authorized:()=>true,execute:async()=>{calls++;return {issuanceId:'actual'};},
  inspect:candidate=>{assert.equal(candidate.issuanceId,'actual');return evidence;}};
 const status=()=>readTaskExecutions({store,projectId:'example',runs:[run],plan,inputSha256:binding.developmentInputSha256});
 return {run,options,count:()=>calls,home,status,files,evidence,tasks};
}
test('one controller owns all suites. A second call after reload requires exact bytes and the original controller certificate',async t=>{
 const c=controllers(t);assert.deepEqual(c.status(),[]);
 assert.deepEqual(await runApplicationTasks(c.options),{issuanceId:'actual'});assert.equal(c.count(),1);
 assert.equal(c.status().length,c.tasks.length+1);assert.ok(c.status().every(r=>r.status==='passed'&&!r.reused));
 assert.deepEqual(await runApplicationTasks({...c.options}),{issuanceId:'actual'});assert.equal(c.count(),1);
 assert.ok(c.status().every(r=>r.status==='passed'&&r.reused));
 fs.appendFileSync(path.join(c.home,c.files[0].path),'new');await assert.rejects(runApplicationTasks(c.options));assert.equal(c.count(),1);
});
test('missing files, a stale checker, a lost certificate or cancelled owner cannot present an independent pass',async t=>{
 const first=controllers(t);fs.unlinkSync(path.join(first.home,first.files[0].path));await assert.rejects(runApplicationTasks(first.options));assert.equal(first.count(),0);
 const c=controllers(t);c.evidence.suites[0].sha256=hash('new');await assert.rejects(runApplicationTasks(c.options));assert.equal(c.count(),1);
 assert.ok(!c.status().some(r=>r.taskId==='application.certificate'&&r.status==='passed'));
 const d=controllers(t);await runApplicationTasks(d.options);d.options.inspect=()=>{throw Error('lost issuance');};
 await assert.rejects(runApplicationTasks(d.options));assert.equal(d.count(),1);
 const e=controllers(t);e.options.authorized=()=>false;await assert.rejects(runApplicationTasks(e.options));assert.equal(e.count(),0);
});
import {runPublicationTask} from '../server/core/task-execution.mjs';
test('a failed certification is visible as a failed publication with its original revision, no second snapshot',async t=>{
 const c=controllers(t);let writes=0;const revision='rev_009',buildHash=hash('snapshot');
 const accepted=node(publish).inputs.map(pin=>({...pin,sha256:hash(pin.artifactId)}));
 const options={...c.options,accepted,currentHash:pin=>pin.sha256,
   publish:async()=>{writes++;return {ok:true,revision,buildHash};},
   confirm:async()=>{throw Object.assign(Error('not certified'),{code:'PUBLICATION_CERTIFICATE_INVALID'});}};
 await assert.rejects(runPublicationTask(options),{code:'PUBLICATION_CERTIFICATE_INVALID'});
 const event=c.status().find(r=>r.taskId===publish);assert.equal(event.status,'failed');assert.equal(event.reason,'PUBLICATION_CERTIFICATE_INVALID');
 await assert.rejects(runPublicationTask(options));assert.equal(writes,1);
});
test('losing authorization or encountering a temporary block cannot erase the outcome of an attempt',async()=>{
 const f=setup([verify]);await f.run();f.basis.authorized=()=>false;await f.run();f.basis.authorized=()=>true;
 assert.ok((await f.run()).ok);assert.deepEqual(f.calls,[verify]);
 const g=setup([verify]);g.adapters[verify].run=()=>{g.calls.push(verify);throw Error('unable');};
 await g.run();await g.run();await g.run();assert.deepEqual(g.calls,[verify]);
});
test('late environment and source changes cannot be attributed to the approved attempt',async()=>{
 for(const field of ['environmentHash','developmentInputSha256','attempt']){
  const f=setup([verify]);const original=f.adapters[verify].run;
  f.adapters[verify].run=async args=>{const result=await original(args);f.basis[field]=field==='attempt'?2:hash('new');return result;};
  assert.equal(row(await f.run(),verify).status,'stale',field);
 }
});
test('a stopped owner or changed assembly cannot proceed from one slow check to the next',async t=>{
 for(const invalidate of [c=>c.options.binding.expired=true,c=>fs.appendFileSync(path.join(c.home,c.files[0].path),'changed')]){
   const c=controllers(t);let issued=false;c.options.current=()=>!c.options.binding.expired;
   c.options.execute=async guard=>{await Promise.resolve();invalidate(c);guard?.();issued=true;return {issuanceId:'actual'};};
   await assert.rejects(runApplicationTasks(c.options));assert.equal(issued,false);
 }
});
test('a pinned issuance interrupted before receipt completion resumes only by inspecting the same bytes',async t=>{
 for(const mutation of ['none','input','certificate','missing']){
  const c=controllers(t);await runApplicationTasks(c.options);
  const file=path.join(c.home,'task-execution','1-checks','events.json');const archive=JSON.parse(fs.readFileSync(file,'utf8'));
  delete archive.complete;archive.events=archive.events.slice(0,2);assert.equal(archive.events.at(-1).status,'running');
  if(mutation==='missing')delete archive.issuanceId;
  fs.writeFileSync(file,JSON.stringify(archive));c.run.taskReceipts[0].sha256=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if(mutation==='input')fs.appendFileSync(path.join(c.home,c.files[0].path),'new');
  if(mutation==='certificate')c.options.inspect=()=>{throw Error('missing certificate');};
  if(mutation==='none'){
   assert.deepEqual(await runApplicationTasks(c.options),{issuanceId:'actual'});
   assert.ok(c.status().every(r=>r.status==='passed'&&r.recovered));
  }else await assert.rejects(runApplicationTasks(c.options));
  assert.equal(c.count(),1);
 }
});
test('simultaneous callers leave no blocked sibling record, even before an async result',async()=>{
 const f=setup();const wait=Promise.withResolvers(),entered=Promise.withResolvers();let original=f.adapters[verify].run;
 f.adapters[verify].run=async args=>{entered.resolve();await wait.promise;return original(args);};
 const run=f.run();await entered.promise;
 try{const second=await f.run();assert.ok(second.tasks.every(r=>r.reason==='IN_PROGRESS'));assert.equal(f.history.length,2);}
 finally{wait.resolve();await run;}
});
test('unmatched prior plans cannot authorize reuse and invalid time limits are rejected',async()=>{
 const f=setup();await f.run();f.basis.attempt=2;
 for(const event of f.existing.values())event.planHash=hash('other plan');
 assert.ok((await f.run()).ok);assert.deepEqual(f.calls,[verify,publish,verify,publish]);
 await assert.rejects(f.run({budget:{maxMs:NaN}}),{code:'TASK_BUDGET_INVALID'});
});
test('an interrupted controller cannot leave a green partial or a perpetually running receipt',async t=>{
 const c=controllers(t);await runApplicationTasks(c.options);const file=path.join(c.home,'task-execution','1-checks','events.json');
 const archive=JSON.parse(fs.readFileSync(file,'utf8'));delete archive.complete;
 c.run.status='interrupted';fs.writeFileSync(file,JSON.stringify(archive));c.run.taskReceipts[0].sha256=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 assert.ok(c.status().every(r=>r.unverified));
});
