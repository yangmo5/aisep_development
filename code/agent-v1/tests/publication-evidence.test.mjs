import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {createFakeModel, toolCall, waitFor} from './helpers.mjs';
import {releasedProject, implementReceivables} from './lifecycle-fixture.mjs';
import {readCurrentDevelopmentInput} from '../server/core/project-lifecycle.mjs';
import {buildDevelopmentTaskPlan} from '../server/engine2/development-task-plan.mjs';
import {decidePublication, publicationInputs} from '../server/engine2/publication-evidence.mjs';

const digest = 'a'.repeat(64);

test('publication dispatch requires every exact predecessor, a current plan, permission and resources', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  const {source, record} = readCurrentDevelopmentInput(ctx.projectDir, ctx.app.store.readProject(ctx.project.id));
  const plan = buildDevelopmentTaskPlan({developmentInput:record.input, specification:source.package.specification});
  const binding = {projectId:ctx.project.id, runId:'run_1', attempt:1, planHash:plan.planHash};
  const expected = publicationInputs(plan);
  assert.equal(expected.length, 3);
  const accepted = expected.map(item => ({...item,...binding,sha256:digest}));
  const input = {plan, binding, accepted, currentHash:() => digest, gates:true, policy:true, resources:true};
  let calls = 0;
  function dispatch(changes) {
    const decision = decidePublication({...input,...changes});
    if (decision.allowed) calls++;
    return decision;
  }
  for (const item of accepted) {
    const others = accepted.filter(entry => entry !== item);
    for (const invalid of [others, [...accepted,item], ...[{runId:'old'}, {attempt:2}, {planHash:digest},
      {contractHash:digest}, {sha256:'b'.repeat(64)}, {path:'other'}, {sourceNodeId:'other'}].map(change => [...others,{...item,...change}])]) {
      assert.equal(dispatch({accepted:invalid}).allowed,false);
    }
  }
  for (const change of [{policy:false},{resources:false},{gates:false},{binding:{...binding,planHash:digest}},
    {currentHash:()=>null},{accepted:[]}]) assert.equal(dispatch(change).allowed,false);
  assert.equal(calls,0);
  assert.equal(dispatch({}).allowed,true);
  assert.equal(calls,1);
});

test('Studio publish tool records a blocked attempt without a snapshot, then publishes repaired bytes and pins the run', async t => {
  let repair;
  const model = createFakeModel({script:[toolCall('publish_preview', {}), () => { repair(); return toolCall('publish_preview', {}); }, {content:'Done.'}]});
  const ctx = await releasedProject(t, model);
  assert.equal((await ctx.adopt()).status, 200);
  const {project:{id}, app:{store}, projectDir} = ctx;
  const {workspace} = implementReceivables(ctx,{publish:false});
  const service = 'rdl/generated/business-service.mjs';
  const original = fs.readFileSync(path.join(workspace.dir(id),service),'utf8');
  workspace.writeFile(id,service,'throw new Error("unimplemented");');
  let countAtRepair;
  repair = () => { countAtRepair = store.listRevisionRecords(id).length; workspace.writeFile(id,service,original); };
  const input = readCurrentDevelopmentInput(projectDir,store.readProject(id)).record.input;
  const started = await ctx.post(`${ctx.route}/messages`, {text:'Publish the checked implementation.',expectedDevelopmentInputHash:input.inputHash});
  assert.equal(started.status,202,started.text);
  const {runId} = started.json;
  await waitFor(() => store.readRun(id,runId).status !== 'running', {timeout:90000});
  assert.equal(countAtRepair,0);
  assert.equal(store.listRevisionRecords(id).length,1);
  const state = (await ctx.lifecycle()).json;
  const {latest, published} = state.development.publication;
  assert.equal(latest.attempt,2);
  assert.equal(state.development.publication.previous[0].status,'blocked');
  assert.equal(latest.status,'published',JSON.stringify(latest));
  assert.equal(published.runId,runId);
  assert.equal(published.buildHash,state.preview.buildHash);
  assert.equal(published.predecessors.every(item => item.accepted),true);
  assert.equal(state.development.requirementEvidence[0].binding.runId,runId);
  const dir = path.join(store.runDir(id,runId),'publication');
  const first = JSON.parse(fs.readFileSync(path.join(dir,'attempt-1','publication-decision.json')));
  assert.equal(first.status,'blocked');
  assert.ok(first.reasons.length);
  assert.equal(first.revision,null);
  assert.ok(fs.existsSync(path.join(dir,'attempt-2','rdl-checks.json')));
  const html = path.join(projectDir,'revisions',published.revision,'index.html');
  const checked = fs.readFileSync(html);
  fs.appendFileSync(html,'modified');
  const altered = (await ctx.lifecycle()).json;
  assert.equal(altered.development.publication.published,null);
  assert.equal(altered.development.publication.latest.status,'unverified');
  assert.equal(altered.permittedActions.deliver,false);
  assert.equal((await ctx.post(`${ctx.route}/deliver-confirm`,{confirmedBy:'user'})).status,409);
  const deployment = await ctx.post(`${ctx.route}/deployment`,{expectedInputHash:input.inputHash,
    expectedRevision:published.revision,expectedBuildHash:published.buildHash});
  assert.equal(deployment.status,409);
  assert.equal(deployment.json.error,'PUBLICATION_RECORD_UNVERIFIED');
  fs.writeFileSync(html,checked);
  assert.equal((await ctx.lifecycle()).json.development.publication.published.runId,runId);
  const revisionCount = store.listRevisionRecords(id).length;
  workspace.writeFile(id,'index.html','<h1>Unverified edit</h1>');
  assert.throws(() => workspace.snapshot(id,{expectedBuildHash:published.buildHash}),{code:'PUBLICATION_WORKSPACE_CHANGED'});
  assert.equal(store.listRevisionRecords(id).length,revisionCount);
  assert.equal(store.readProject(id).previewRevision,published.revision);
  fs.appendFileSync(path.join(dir,'attempt-2','rdl-checks.json'),' ');
  const changed = (await ctx.lifecycle()).json.development;
  assert.equal(changed.publication.published,null);
  assert.equal(changed.requirementEvidence[0].binding.runId,null);
  assert.equal((await ctx.post(`${ctx.route}/deliver-confirm`,{confirmedBy:'user'})).status,409);
});

test('DeepSeek executor binds the imported attempt and accepts only the protected plan', async t => {
  const harnessAdapter = {async run({workspaceDir}) {
    fs.appendFileSync(path.join(workspaceDir,'index.html'),'\n<!-- generated -->');
    return {terminationConfirmed:true, finishReason:'stop',sessionId:'local-test'};
  }};
  const ctx = await releasedProject(t,undefined,{harnessConfig:{enabled:true,configured:true,available:true,
    model:'offline',maxRepairs:0},harnessAdapter});
  assert.equal((await ctx.adopt()).status,200);
  const {project:{id},app:{store},projectDir} = ctx;
  implementReceivables(ctx,{publish:false});
  const input = readCurrentDevelopmentInput(projectDir,store.readProject(id)).record.input;
  const started = await ctx.post(`${ctx.route}/messages`, {text:'Publish the checked implementation.',expectedDevelopmentInputHash:input.inputHash});
  assert.equal(started.status,202,started.text);
  const {runId} = started.json;
  await waitFor(() => store.readRun(id,runId).status !== 'running',{timeout:120000});
  const run = store.readRun(id,runId);
  const {latest,published} = (await ctx.lifecycle()).json.development.publication;
  assert.equal(published?.executor,'deepseek',JSON.stringify({run,latest}));
  const receipt = JSON.parse(fs.readFileSync(path.join(store.runDir(id,runId),'harness','attempt-1','attempt.json')));
  assert.equal(published.planHash,receipt.taskPlanHash);
  assert.equal(published.attempt,receipt.attempt);
  assert.equal(published.revision,receipt.revision);
  assert.equal(store.listRevisionRecords(id).length,1);
  const restored = await ctx.restore();
  assert.equal(restored.status,200);
  const superseded = (await ctx.lifecycle()).json;
  assert.equal(superseded.development.publication.published,null);
  assert.equal(superseded.development.requirementEvidence[0].binding.runId,null);
  assert.equal(superseded.permittedActions.deliver,false);
});

test('real publication owner refuses a stopped run, missing index, stale attempt and interrupted snapshot', async t => {
  const {createPublicationRunner} = await import('../server/core/publication-runner.mjs');
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status,200);
  const {app:{store},project:{id:projectId},projectDir} = ctx;
  const {workspace,snapshot} = implementReceivables(ctx);
  const {record,source} = readCurrentDevelopmentInput(projectDir,store.readProject(projectId));
  const {id:runId} = store.createRun(projectId,{prompt:'test'});
  store.updateRun(projectId,runId,{rdl:{developmentInputHash:record.sha256}});
  store.updateProject(projectId,project => ({...project,activeRunId:runId}));
  const loop = {abortController:new AbortController()};
  const runService = {activeFor:()=>({runId,loop})};
  let calls = 0;
  const options = {store,runService,projectId,runId,workspace,publish:() => {calls++; throw new Error('unexpected snapshot');}};
  const publish = createPublicationRunner(options);
  loop.abortController.abort();
  assert.equal((await publish()).checks[0].id,'PUBLICATION_POLICY_DENIED');
  loop.abortController = new AbortController();
  workspace.deleteFile(projectId,'index.html');
  assert.equal((await publish()).checks[0].id,'PUBLICATION_RESOURCE_MISSING');
  workspace.writeFile(projectId,'index.html','<h1>Repaired</h1>');
  const root = path.join(store.runDir(projectId,runId),'harness','attempt-3');
  const contextDir = path.join(root,'inputs');
  fs.mkdirSync(contextDir,{recursive:true});
  const plan = buildDevelopmentTaskPlan({developmentInput:record.input,specification:source.package.specification});
  const task = {root,contextDir,attempt:3,projectId,runId,taskPlanHash:plan.planHash,
    sourcePins:{inputHash:record.input.inputHash,developmentInputSha256:record.sha256}};
  const receipt = {...task,verified:true,imported:true,terminationConfirmed:true};
  fs.writeFileSync(path.join(contextDir,'task-plan.json'),JSON.stringify(plan));
  fs.writeFileSync(path.join(root,'attempt.json'),JSON.stringify({...receipt,taskPlanHash:digest}));
  const harness = createPublicationRunner({...options,harness:true});
  assert.equal((await harness({task,receipt})).checks[0].id,'PUBLICATION_ATTEMPT_STALE');
  await assert.rejects(harness({task,receipt}),{code:'PUBLICATION_ATTEMPT_USED'});
  assert.equal(calls,0);
  assert.equal(store.readProject(projectId).previewRevision,snapshot.revision);
  assert.equal(store.listRevisionRecords(projectId).length,1);
});
