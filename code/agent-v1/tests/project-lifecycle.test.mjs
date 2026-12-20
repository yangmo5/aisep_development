import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {test} from 'node:test';

import {spaceDir} from '../server/requirements/space/space-store.mjs';
import {readDevelopmentInput, GENERATED_SERVICE_RELATIVE_PATH} from '../server/engine2/requirements-package-adapter.mjs';
import {buildRdlPlanMarkdown, writePlan} from '../server/engine2/plan.mjs';
import {runRdlDevelopmentChecks} from '../server/engine2/hard-checks.mjs';
import {developmentTaskGraphSource} from '../server/engine2/development-task-graph.mjs';
import {createFakeModel, httpJson} from './helpers.mjs';
import {buildProjectLifecycle} from '../server/core/project-lifecycle.mjs';

import {appFor, releasedProject, implementReceivables} from './lifecycle-fixture.mjs';

function diskSnapshot(root) {
  const result = {};
  for (const entry of fs.readdirSync(root, {withFileTypes: true})) {
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) {
      for (const [name, data] of Object.entries(diskSnapshot(absolute))) result[`${entry.name}/${name}`] = data;
    } else {
      const bytes = fs.readFileSync(absolute);
      result[entry.name] = {hash: createHash('sha256').update(bytes).digest('hex'),
        modified: fs.statSync(absolute).mtimeMs};
    }
  }
  return result;
}

test('deployment actions require the exact current source and publication independently of delivery confirmation', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).json.ok, true);
  const {snapshot} = implementReceivables(ctx);
  const input = readDevelopmentInput(ctx.projectDir).input;
  const deployment = {schema: 'aisep-project-deployment/1', projectId: ctx.project.id,
    supported: true, current: true, status: 'ready', source: developmentTaskGraphSource(input),
    inputHash: input.inputHash, revision: snapshot.revision, buildHash: snapshot.buildHash, url: null, reasons: []};
  const project = (value,busy=false) => buildProjectLifecycle({projectId: ctx.project.id, store: ctx.app.store,
    events: ctx.app.events, runService: {busy, activeFor: () => null}, deployment: value});
  const ready = await project(deployment);
  assert.equal(ready.permittedActions.deploy, true);
  assert.equal(ready.permittedActions.openSystem, false);
  assert.equal(ready.delivery.confirmed, false);
  const running = {...deployment, status: 'running', url: 'http://127.0.0.1:54321/phone-inspection?lang=en'};
  assert.equal((await project(running)).permittedActions.openSystem, true);
  // A build in another project blocks deployment and never hides a verified running app.
  const duringBuild=(await project(running,true)).permittedActions;
  assert.equal(duringBuild.openSystem,true);
  assert.equal(duringBuild.start,false);
  assert.equal((await project(deployment,true)).permittedActions.deploy,false);
  assert.equal((await project({...running,current:false},true)).permittedActions.openSystem,false);
  for (const changed of [{projectId: 'p_other'}, {current: false}, {supported: false},
    {inputHash: '0'.repeat(64)}, {source: {...deployment.source, releaseHash: '0'.repeat(64)}},
    {revision: 'rev_999'}, {buildHash: '0'.repeat(64)}, {status: 'starting'}]) {
    const value = await project({...running, ...changed});
    assert.equal(value.permittedActions.deploy, false, JSON.stringify(changed));
    assert.equal(value.permittedActions.openSystem, false, JSON.stringify(changed));
  }
  assert.equal((await project({...running, url: null})).permittedActions.openSystem, false);
});

test('missing requirements and evidence cannot become actionable or delivered by reading lifecycle', async t => {
  const ctx = await appFor(t, null);
  const before = diskSnapshot(ctx.projectDir);
  const result = await ctx.lifecycle();
  assert.equal(result.status, 200, result.text);
  assert.equal(result.json.schema, 'aisep-project-lifecycle/1');
  assert.equal(result.json.projectId, ctx.project.id);
  assert.equal(result.json.interactionPhase, 'requirements');
  assert.equal(result.json.requirements.current, false);
  assert.equal(result.json.development.current, false);
  assert.equal(result.json.delivery.confirmed, false);
  assert.equal(result.json.delivery.freshness.ok, false);
  assert.deepEqual(result.json.permittedActions, {start: false, stop: false, recheck: false, deliver: false,
    deploy: false, openSystem: false});
  assert.deepEqual(diskSnapshot(ctx.projectDir), before, 'GET must not create or update evidence');
});

test('confirmed release is distinct from adoption and its current plan and tasks are read without writes', async t => {
  const ctx = await releasedProject(t);
  const beforeAdoption = (await ctx.lifecycle()).json;
  assert.equal(beforeAdoption.requirements.confirmedRelease.baselineId, ctx.baselineId);
  assert.equal(beforeAdoption.requirements.confirmedRelease.current, true);
  assert.equal(beforeAdoption.requirements.adoptedRelease, null);
  assert.equal(beforeAdoption.interactionPhase, 'requirements');
  assert.equal(beforeAdoption.permittedActions.start, false);
  assert.equal((await ctx.adopt()).status, 200);
  writePlan(ctx.projectDir, buildRdlPlanMarkdown(ctx.projectDir));
  const before = diskSnapshot(ctx.projectDir);
  const {json: view} = await ctx.lifecycle();
  assert.equal(view.requirements.current, true);
  assert.equal(view.requirements.adoptedRelease.baselineId, ctx.baselineId);
  assert.equal(view.development.current, true);
  assert.equal(view.development.inputHash, readDevelopmentInput(ctx.projectDir).input.inputHash);
  assert.deepEqual(view.development.tasks.map(task => task.kind), ['commands', 'queries', 'data', 'acceptance']);
  assert.ok(view.development.tasks.every(task => task.status === 'pending_implementation'));
  assert.ok(view.development.tasks.every(task => !/[\u3400-\u9fff]/u.test(task.title)));
  assert.equal(view.development.taskGraph.schema, 'aisep-development-task-graph/1');
  assert.equal(view.development.taskGraph.source.inputHash, view.development.inputHash);
  assert.equal(view.development.taskGraph.source.releaseHash, ctx.releaseHash);
  const evidence = view.development.requirementEvidence;
  assert.equal(evidence.length, 3);
  assert.equal(evidence[0].prototype.status, 'passed');
  assert.equal(evidence[0].binding.releaseHash, ctx.releaseHash);
  assert.equal(evidence[0].binding.planHash, view.development.taskPlan.planHash);
  assert.equal(evidence[0].generated.status, 'missing');
  assert.equal(evidence[0].external.status, 'missing');
  assert.equal(evidence[1].basis.origin, 'model_draft');
  assert.ok(evidence[0].tasks.some(task => task.kind === 'scenario' && task.artifactIds.length));
  assert.deepEqual((await ctx.lifecycle()).json.development.requirementEvidence, evidence);
  assert.equal(view.development.taskGraph.current, true);
  assert.equal(view.development.taskPlan.schema, 'aisep-development-task-graph/2');
  assert.equal(view.development.taskPlan.source.inputHash, view.development.inputHash);
  assert.equal(view.development.taskPlan.nodes.filter(node => node.kind === 'action').length, 1);
  assert.equal(view.development.taskPlan.nodes.find(node => node.kind === 'action').status, 'pending');
  assert.equal(view.development.taskPlan.executionScheduled, false);
  const implementation = view.development.taskGraph.nodes.find(node => node.kind === 'implementation');
  assert.deepEqual(implementation.taskIds, ['task.business-commands', 'task.business-queries', 'task.state-data']);
  assert.equal(implementation.status, 'pending');
  assert.equal(view.development.taskGraph.nodes.filter(node => node.outputs.some(artifact =>
    artifact.path === GENERATED_SERVICE_RELATIVE_PATH)).length, 1);
  assert.equal(view.development.plan.current, true);
  assert.equal(view.development.plan.status, 'current');
  assert.equal(view.interactionPhase, 'development');
  assert.equal(view.permittedActions.start, true);
  assert.equal(view.permittedActions.deliver, false);
  assert.equal(view.execution.activeRun, null);
  assert.equal(view.execution.latestRun, null);
  assert.deepEqual(diskSnapshot(ctx.projectDir), before);
});

test('a new working revision makes old adopted inputs and historical confirmed delivery stale', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  writePlan(ctx.projectDir, buildRdlPlanMarkdown(ctx.projectDir));
  // Real checker output deliberately fails: no generated implementation exists.
  const report = runRdlDevelopmentChecks({projectDir: ctx.projectDir});
  assert.equal(report.ok, false);
  assert.equal((await ctx.lifecycle()).json.interactionPhase, 'development');
  ctx.app.store.updateProject(ctx.project.id, current => ({...current, previewRevision: 'rev-history'}));
  fs.writeFileSync(path.join(ctx.projectDir, 'release.json'), JSON.stringify({schema: 'aisep-release/1',
    verified: true, revision: 'rev-history', confirmedBy: 'user', confirmedAt: '2026-11-23T00:00:00Z'}));
  assert.equal((await ctx.restore()).status, 200);
  const before = diskSnapshot(ctx.projectDir);
  const {json: view} = await ctx.lifecycle();
  assert.equal(view.requirements.current, false);
  assert.equal(view.requirements.confirmedRelease.current, false);
  assert.equal(view.requirements.adoptedRelease.current, false);
  assert.equal(view.development.current, false);
  assert.equal(view.development.taskGraph.current, false);
  assert.equal(view.development.requirementEvidence[0].external.status, 'stale');
  assert.equal(view.development.requirementEvidence[0].prototype.status, 'stale');
  assert.equal(view.development.requirementEvidence[0].prototype.previousStatus, 'passed');
  assert.ok(view.development.taskGraph.nodes.every(node => node.status === 'stale'));
  assert.equal(view.development.taskPlan.schema, 'aisep-development-task-graph/2');
  assert.equal(view.development.taskPlan.current, false);
  assert.equal(view.development.taskPlan.source.releaseHash, ctx.releaseHash);
  assert.ok(view.development.taskPlan.nodes.some(node => node.kind === 'action'));
  assert.ok(view.development.taskPlan.nodes.every(node => node.status === 'stale' && node.evidence.length === 0));
  assert.equal(view.development.plan.current, false);
  assert.equal(view.interactionPhase, 'development');
  assert.equal(view.delivery.status, 'stale');
  assert.equal(view.delivery.confirmed, false);
  assert.equal(view.delivery.history[0].verified, true);
  assert.equal(view.delivery.history[0].current, false);
  assert.ok(view.delivery.freshness.reasons.some(item => item.code === 'DELIVERY_REQUIREMENTS_RELEASE_STALE'));
  assert.equal(view.permittedActions.start, false);
  assert.equal(view.permittedActions.deliver, false);
  assert.deepEqual(diskSnapshot(ctx.projectDir), before);
  const refused = await ctx.post(`${ctx.route}/messages`, {text: 'Implement the adopted requirements.'});
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.json.error, 'REQUIREMENTS_RELEASE_NOT_CURRENT');
  assert.equal(ctx.app.store.listRuns(ctx.project.id).length, 0);
  assert.deepEqual(diskSnapshot(ctx.projectDir), before, 'refused generation must not clear questions or save attachments');
});

test('tampering adopted release or input fails closed and CAS prevents starting a different input', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  const before = diskSnapshot(ctx.projectDir);
  const changed = await ctx.post(`${ctx.route}/messages`, {text: 'Generate the confirmed system.',
    expectedDevelopmentInputHash: '0'.repeat(64)});
  assert.equal(changed.status, 409, changed.text);
  assert.equal(changed.json.error, 'DEVELOPMENT_INPUT_CHANGED');
  assert.deepEqual(diskSnapshot(ctx.projectDir), before);
  const inputFile = path.join(ctx.projectDir, 'development', 'development-input.json');
  const adoptedInputBytes = fs.readFileSync(inputFile);
  fs.appendFileSync(inputFile, '\n');
  const badInput = (await ctx.lifecycle()).json;
  assert.equal(badInput.development.current, false);
  assert.equal(badInput.interactionPhase, 'development');
  assert.equal(badInput.permittedActions.start, false);
  assert.equal(badInput.permittedActions.recheck, false);
  assert.equal(badInput.permittedActions.deliver, false);
  assert.equal(badInput.development.taskPlan, null, 'Different input bytes cannot supply a historical semantic task plan');
  assert.ok(badInput.development.gaps.some(item => item.code === 'DEVELOPMENT_INPUT_FILE_HASH_MISMATCH'));
  assert.ok(badInput.development.gaps.some(item => item.code === 'TASK_PLAN_ADOPTED_INPUT_UNVERIFIED'));
  const refused = await ctx.post(`${ctx.route}/messages`, {text: 'Generate the confirmed system.'});
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.json.error, 'DEVELOPMENT_INPUT_FILE_HASH_MISMATCH');
  // Isolate archive integrity from the independently rejected input mutation.
  fs.writeFileSync(inputFile, adoptedInputBytes);
  const releaseFile = path.join(spaceDir(ctx.projectDir), 'requirements-release', 'versions', `${ctx.baselineId}.json`);
  const record = JSON.parse(fs.readFileSync(releaseFile, 'utf8'));
  record.bundle.scope.operationIds = [];
  fs.writeFileSync(releaseFile, JSON.stringify(record));
  const corrupted = (await ctx.lifecycle()).json;
  assert.equal(corrupted.requirements.confirmedRelease, null);
  assert.equal(corrupted.requirements.current, false);
  assert.equal(corrupted.interactionPhase, 'development');
  assert.equal(corrupted.permittedActions.start, false);
  assert.equal(corrupted.permittedActions.recheck, false);
  assert.equal(corrupted.permittedActions.deliver, false);
  assert.equal(corrupted.development.taskPlan, null);
  assert.ok(corrupted.development.gaps.some(item => item.code === 'REQUIREMENTS_RELEASE_CORRUPT'));
  assert.ok(corrupted.requirements.blockers.length > 0);
});

test('checker implementation drift blocks adopted work without reopening requirements', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  const originalRead = fs.readFileSync;
  const changedSource = fs.realpathSync(new URL('../server/engine2/requirements-package-adapter.mjs', import.meta.url));
  // Simulate upgraded checker bytes at the filesystem boundary without modifying shared sources.
  t.mock.method(fs, 'readFileSync', (file, ...options) => {
    const content = originalRead(file, ...options);
    if (typeof file !== 'string' || path.resolve(file) !== changedSource) return content;
    return Buffer.isBuffer(content) ? Buffer.concat([content, Buffer.from('\n// upgraded checker')]) : content + '\n// upgraded checker';
  });
  const before = diskSnapshot(ctx.projectDir);
  const {status, text, json: view} = await ctx.lifecycle();
  assert.equal(status, 200, text);
  assert.equal(view.interactionPhase, 'development');
  assert.equal(view.development.current, false);
  assert.equal(view.permittedActions.start, false);
  assert.equal(view.permittedActions.recheck, false);
  assert.equal(view.permittedActions.deliver, false);
  assert.equal(view.permittedActions.deploy, false);
  assert.equal(view.permittedActions.openSystem, false);
  assert.equal(view.requirements.adoptedRelease.current, false);
  assert.ok(view.requirements.blockers.some(item => item.code === 'RELEASE_REPLAY_IMPLEMENTATION_CHANGED'), JSON.stringify(view.requirements.blockers));
  const refused = await ctx.post(`${ctx.route}/messages`, {text: 'Continue the adopted implementation.'});
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.json.error, 'REQUIREMENTS_RELEASE_NOT_CURRENT');
  assert.deepEqual(diskSnapshot(ctx.projectDir), before);
});

test('only actual current checks and explicit delivery confirmation mark the lifecycle delivered', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  const {snapshot} = implementReceivables(ctx);
  const checked = runRdlDevelopmentChecks({projectDir: ctx.projectDir});
  assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(check => check.level === 'fail')));
  // Runtime evidence is an isolated test receipt; generated-contract evidence above executes the real artifact.
  fs.writeFileSync(path.join(ctx.projectDir, 'runtime-verification.json'), JSON.stringify({
    revision: snapshot.revision, checks: [{id: 'fixture-runtime', level: 'info', message: 'Isolated fixture runtime receipt'}]}));
  const beforeConfirmation = (await ctx.lifecycle()).json;
  assert.equal(beforeConfirmation.delivery.freshness.ok, true);
  assert.equal(checked.stepObservations.length, 3);
  const [first, , refused] = beforeConfirmation.development.requirementEvidence;
  assert.equal(first.generated.status, 'passed');
  assert.equal(first.binding.buildHash, snapshot.buildHash);
  assert.equal(first.external.status, 'missing');
  assert.deepEqual(first.generated.observation.changedFields, ['field.receivable.entries']);
  assert.deepEqual(first.generated.observation.actorRoles, ['role.accountant']);
  assert.equal(refused.generated.observation.status, 'denied');
  assert.equal(refused.generated.status, 'passed');
  assert.equal(refused.prototype.status, 'missing');
  assert.equal(checked.claims.businessAcceptance, false);
  assert.equal(beforeConfirmation.delivery.confirmed, false);
  assert.equal(beforeConfirmation.permittedActions.deliver, true, JSON.stringify(beforeConfirmation.delivery.blockers));
  assert.equal(beforeConfirmation.interactionPhase, 'development');
  const graphStatuses = Object.fromEntries(beforeConfirmation.development.taskGraph.nodes.map(node => [node.kind, node.status]));
  assert.deepEqual(graphStatuses, {input: 'completed', implementation: 'completed', checks: 'completed',
    publication: 'completed', runtime: 'pending'}, 'a legacy runtime receipt without an explicit result is not launch proof');
  for (const buildHash of [undefined, '0'.repeat(64), snapshot.buildHash]) {
    fs.writeFileSync(path.join(ctx.projectDir, 'runtime-verification.json'), JSON.stringify({ok:true,
      revision:snapshot.revision, buildHash, checks:[{id:'fixture-runtime',level:'info',message:'Synthetic bound runtime receipt'}]}));
    const view = (await ctx.lifecycle()).json;
    assert.equal(view.development.taskGraph.nodes.find(node => node.kind === 'runtime').status,
      buildHash === snapshot.buildHash ? 'completed' : 'pending', 'runtime evidence must bind exact published bytes');
  }
  const acceptanceFile = path.join(ctx.projectDir, 'acceptance.json');
  fs.writeFileSync(acceptanceFile, '{invalid-json');
  const unreadable = (await ctx.lifecycle()).json;
  assert.equal(unreadable.permittedActions.deliver, false, 'unreadable evidence cannot inherit a permissive legacy fallback');
  assert.ok(unreadable.delivery.blockers.some(item => item.code === 'LIFECYCLE_EVIDENCE_UNREADABLE'));
  assert.equal(fs.readFileSync(acceptanceFile, 'utf8'), '{invalid-json');
  fs.unlinkSync(acceptanceFile);
  const confirmed = await ctx.post(`${ctx.route}/deliver-confirm`, {confirmedBy: 'user'});
  assert.equal(confirmed.status, 200, confirmed.text);
  const before = diskSnapshot(ctx.projectDir);
  const delivered = (await ctx.lifecycle()).json;
  assert.equal(delivered.delivery.status, 'verified');
  assert.equal(delivered.delivery.confirmed, true);
  assert.equal(delivered.interactionPhase, 'delivered');
  assert.equal(delivered.delivery.history[0].current, true);
  assert.equal(delivered.permittedActions.deliver, false);
  assert.deepEqual(diskSnapshot(ctx.projectDir), before);
  fs.appendFileSync(path.join(ctx.projectDir, 'workspace', ...GENERATED_SERVICE_RELATIVE_PATH.split('/')), '\n// changed after delivery');
  const changed = (await ctx.lifecycle()).json;
  assert.equal(changed.delivery.status, 'stale');
  assert.equal(changed.delivery.confirmed, false);
  assert.equal(changed.delivery.history[0].current, false);
  assert.equal(changed.interactionPhase, 'development');
  assert.equal(changed.development.taskGraph.nodes.find(node => node.kind === 'checks').status, 'pending');
  assert.equal(changed.development.taskGraph.nodes.find(node => node.kind === 'publication').status, 'pending');
});

test('an invalid operational receipt cannot fall back to generic browser runtime success', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  const {snapshot} = implementReceivables(ctx);
  assert.equal(runRdlDevelopmentChecks({projectDir: ctx.projectDir}).ok, true);
  fs.writeFileSync(path.join(ctx.projectDir, 'runtime-verification.json'), JSON.stringify({ok: true,
    revision: snapshot.revision, buildHash: snapshot.buildHash, checks: [{id: 'synthetic-static', level: 'info'}]}));
  assert.equal((await ctx.lifecycle()).json.development.taskGraph.nodes.find(node => node.kind === 'runtime').status, 'completed');
  fs.writeFileSync(path.join(ctx.projectDir, 'operational-runtime.json'), '{malformed-operational-proof');
  const before = diskSnapshot(ctx.projectDir), view = (await ctx.lifecycle()).json;
  assert.equal(view.development.taskGraph.nodes.find(node => node.kind === 'runtime').status, 'pending');
  assert.equal(view.development.operationalRuntime.present, true);
  assert.equal(view.development.operationalRuntime.ok, false);
  assert.ok(view.development.gaps.some(item => item.code === 'OPERATIONAL_RUNTIME_STALE_OR_INVALID'));
  assert.deepEqual(diskSnapshot(ctx.projectDir), before);
  fs.writeFileSync(path.join(ctx.projectDir, 'fullcase-runtime.json'), '{malformed-fullcase-proof');
  const fullcaseBefore = diskSnapshot(ctx.projectDir), fullcase = (await ctx.lifecycle()).json;
  assert.equal(fullcase.development.taskGraph.nodes.find(node => node.kind === 'runtime').status, 'pending');
  assert.equal(fullcase.development.operationalRuntime.present, true);
  assert.equal(fullcase.development.operationalRuntime.ok, false);
  assert.ok(fullcase.development.gaps.some(item => item.code === 'FULLCASE_RUNTIME_STALE_OR_INVALID'));
  assert.ok(fullcase.delivery.blockers.some(item => item.code === 'FULLCASE_RUNTIME_STALE_OR_INVALID'));
  assert.deepEqual(diskSnapshot(ctx.projectDir), fullcaseBefore, 'invalid fullcase evidence takes priority without recovery writes');
  fs.unlinkSync(path.join(ctx.projectDir, 'fullcase-runtime.json'));
  fs.mkdirSync(path.join(ctx.projectDir, '.aisep/fullcase-requirements'), {recursive:true});
  fs.writeFileSync(path.join(ctx.projectDir, '.aisep/fullcase-requirements/source.json'), '{}');
  const missingBefore = diskSnapshot(ctx.projectDir), missing = (await ctx.lifecycle()).json;
  assert.equal(missing.development.taskGraph.nodes.find(node => node.kind === 'runtime').status, 'pending');
  assert.ok(missing.delivery.blockers.some(item => item.code === 'FULLCASE_RUNTIME_MISSING'));
  assert.deepEqual(diskSnapshot(ctx.projectDir), missingBefore);
});

test('superseded adopted source invalidates operational evidence before opening its archive', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  const {snapshot} = implementReceivables(ctx);
  const source = developmentTaskGraphSource(readDevelopmentInput(ctx.projectDir).input);
  fs.writeFileSync(path.join(ctx.projectDir, 'operational-runtime.json'), JSON.stringify({
    schema: 'aisep-operational-runtime/1', projectId: ctx.project.id, source,
    revision: snapshot.revision, buildHash: snapshot.buildHash,
    archive: {runDirectory: ctx.projectDir, verificationSha256: 'a'.repeat(64)}}));
  ctx.app.store.updateProject(ctx.project.id, current => ({...current, rdlMode: {...current.rdlMode,
    packageIdentity: {...current.rdlMode.packageIdentity, releaseHash: '0'.repeat(64)}}}));
  const view = (await ctx.lifecycle()).json;
  assert.equal(view.development.current, false);
  assert.equal(view.development.operationalRuntime.present, true);
  assert.equal(view.development.operationalRuntime.ok, false);
  assert.match(view.development.operationalRuntime.reasons[0].message, /current adopted input and publication/);
  assert.equal(view.development.taskGraph.nodes.find(node => node.kind === 'runtime').status, 'stale');
});

test('global busy and per-project active/latest runs are separate and engineering questions do not reopen requirements', async t => {
  const model = createFakeModel({script: [({options}) => new Promise(resolve => {
    options.signal.addEventListener('abort', () => resolve({content: 'Stopped.'}), {once: true});
  })]});
  const ctx = await releasedProject(t, model);
  assert.equal((await ctx.adopt()).status, 200);
  const inputHash = readDevelopmentInput(ctx.projectDir).input.inputHash;
  const started = await ctx.post(`${ctx.route}/messages`, {text: 'Implement the adopted input.', expectedDevelopmentInputHash: inputHash});
  assert.equal(started.status, 202, started.text);
  const {json: {project: other}} = await ctx.post('/api/projects', {title: 'Other project'});
  const active = (await ctx.lifecycle()).json;
  assert.equal(active.execution.busy, true);
  assert.equal(active.execution.activeRun.id, started.json.runId);
  assert.equal(active.execution.latestRun.id, started.json.runId);
  assert.equal(active.execution.eventCursor > 0, true);
  assert.equal(active.permittedActions.start, false);
  assert.equal(active.permittedActions.stop, true);
  const {json: blocked} = await httpJson(ctx.app.baseUrl, `/api/projects/${other.id}/lifecycle`);
  assert.equal(blocked.execution.activeRun, null);
  assert.equal(blocked.execution.busyProjectId, ctx.project.id);
  assert.equal(blocked.permittedActions.stop, false);
  ctx.app.events.append(ctx.project.id, started.json.runId, 'question_asked', {questionId: 'engineering', question: 'Use the current build target?'});
  ctx.app.store.updateProject(ctx.project.id, current => ({...current, clarification: {pendingQuestionId: 'engineering'}}));
  const pending = (await ctx.lifecycle()).json;
  assert.equal(pending.execution.pendingQuestion.questionId, 'engineering');
  assert.equal(pending.interactionPhase, 'development');
  await ctx.post(`${ctx.route}/stop`, {});
  await ctx.app.close();
});

test('a failed historical run remains inspectable without an active run or a reopened requirements phase', async t => {
  const ctx = await releasedProject(t);
  assert.equal((await ctx.adopt()).status, 200);
  const run = ctx.app.store.createRun(ctx.project.id, {prompt: 'Isolated failed implementation', model: 'fake'});
  ctx.app.events.append(ctx.project.id, run.id, 'run_started', {});
  ctx.app.events.append(ctx.project.id, run.id, 'tool_call', {callId: 'unfinished', name: 'write_file'});
  ctx.app.store.updateRun(ctx.project.id, run.id, {status: 'failed', endedAt: '2026-11-23T00:00:00Z'});
  ctx.app.events.append(ctx.project.id, run.id, 'run_finished', {status: 'failed'});
  const {json: view} = await ctx.lifecycle();
  assert.equal(view.execution.activeRun, null);
  assert.equal(view.execution.latestRun.status, 'failed');
  assert.equal(view.execution.steps.find(step => step.id === 'unfinished').status, 'interrupted');
  assert.equal(view.interactionPhase, 'development');
  assert.equal(view.permittedActions.start, true);
  assert.equal(view.permittedActions.stop, false);
});


test('legacy releases and damaged expectation metadata show missing evidence without changing the RDL', async t => {
  const ctx = await releasedProject(t);
  await ctx.adopt();
  const file = path.join(spaceDir(ctx.projectDir), 'requirements-release', 'versions', `${ctx.baselineId}.json`);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  saved.expectationEvidence.review.rows[0].basis.expected.status = 'denied';
  for (const reason of ['REVIEW_UNVERIFIED','REVIEW_MISSING']) {
    fs.writeFileSync(file, JSON.stringify(saved));
    const view = (await ctx.lifecycle()).json;
    assert.equal(view.development.current, true);
    assert.equal(view.development.requirementEvidence[0].prototype.status, 'missing');
    assert.ok(view.development.requirementEvidence[0].prototype.reasons.includes(reason));
    delete saved.expectationEvidence;
  }
});
