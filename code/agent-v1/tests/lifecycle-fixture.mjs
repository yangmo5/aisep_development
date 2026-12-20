import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';

import {startServer} from '../server/index.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readDevelopmentInput, GENERATED_CONTRACT_RELATIVE_PATH, GENERATED_SERVICE_RELATIVE_PATH} from '../server/engine2/requirements-package-adapter.mjs';
import {buildRdlPlanMarkdown, writePlan} from '../server/engine2/plan.mjs';
import {WorkspaceService} from '../server/engine2/workspace.mjs';
import {exampleInput} from '../../experiments/requirements-completion-2026-11-18/requirements-release/fixture.mjs';
import {createFakeModel, createTempDir, httpJson, removeTempDir} from './helpers.mjs';

export async function appFor(t, modelClient = createFakeModel(), options = {}) {
  const dataRoot = createTempDir('project-lifecycle-');
  const app = await startServer({dataRoot, env: {}, loadEnv: false, modelClient,
    engine: 'v2', enableTitleGeneration: false, ...options});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const post = (route, body) => httpJson(app.baseUrl, route, {method: 'POST', body});
  const {json: {project}} = await post('/api/projects', {title: 'Lifecycle fixture'});
  const route = `/api/projects/${project.id}`;
  return {app, post, project, projectDir: app.store.projectDir(project.id), route,
    lifecycle: () => httpJson(app.baseUrl, `${route}/lifecycle`)};
}

export async function releasedProject(t, modelClient, options) {
  const ctx = await appFor(t, modelClient, options);
  const {space, handoff} = exampleInput();
  createSpaceRecord(ctx.projectDir, space);
  const releaseRoute = `${ctx.route}/requirement-space/releases`;
  const {json: {working}} = await httpJson(ctx.app.baseUrl, releaseRoute);
  const expected = {workingRevision: working.revision, workingHash: working.hash};
  const {presentationReference, ...contract} = handoff;
  const review = action => ctx.post(releaseRoute, {action, ...expected, ...contract});
  const {json: summary} = await review('review-summary');
  const approved = await ctx.post(releaseRoute, {action: 'confirm-query-access', ...expected, ...contract,
    confirmedAccess: true, policyReviewBasisHash: summary.access.basisHash,
    policyHistoryHash: summary.access.historyHash,
    policyDecisions: summary.access.entries.map(item => ({operationId: item.basis.operationId,
      decision: 'confirm-source-policy', supersedes: null}))});
  assert.equal(approved.json.ok, true, approved.text);
  const {json: reviewed} = await review('review-summary');
  const captured = await ctx.post(releaseRoute, {action: 'capture-review', ...expected, ...contract,
    expectationReview:{basisHash:reviewed.expectations.basisHash, stepIds:['scenario-step.receivable.post']},
    sourceReviewBasisHash: reviewed.basisHash,
    reviewed: reviewed.sources.map(item => ({obligationId: item.id, disposition: 'confirmed'}))});
  assert.equal(captured.json.ok, true, captured.text);
  const released = await ctx.post(releaseRoute, {action: 'confirm', ...expected,
    requestId: 'lifecycle-release', confirmed: true, capabilityIds: contract.capabilityIds,
    contractHash: captured.json.hash});
  assert.equal(released.json.ok, true, released.text);
  const baselineId = released.json.confirmation.id;
  return {...ctx, releaseRoute, working, expected, baselineId, releaseHash: released.json.hash,
    adopt: () => ctx.post(`${releaseRoute}/${baselineId}/adopt`, {
      ...expected, confirmed: true, releaseHash: released.json.hash}),
    restore: () => ctx.post(releaseRoute, {action: 'restore-work', ...expected,
      revision: working.revision})};
}

export function implementReceivables(ctx, {publish = true} = {}) {
  const workspace = new WorkspaceService({store: ctx.app.store});
  const input = readDevelopmentInput(ctx.projectDir).input;
  const source = `import fs from 'node:fs';
const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
const request = JSON.parse(fs.readFileSync(arg('--input'), 'utf8'));
const {kind, id, world, input, actorRoles} = request;
let result;
if (kind === 'command' && id === 'action.receivable.post') {
  result = actorRoles.includes('role.accountant')
    ? {status:'allowed', state:{...world, 'field.receivable.entries':[...world['field.receivable.entries'], {reference:input['posting.reference']}]}, reasonCodes:[]}
    : {status:'denied', state:world, reasonCodes:['ROLE_DENIED']};
} else if (kind === 'query' && id === 'query.receivable.details') {
  result = actorRoles.includes('role.accountant')
    ? {status:'allowed', rows:[...world['field.receivable.entries']].sort((a,b)=>a.reference.localeCompare(b.reference)).slice(0,input['paging.limit']), reasonCodes:[]}
    : {status:'denied', rows:null, reasonCodes:['ROLE_DENIED']};
} else throw new Error('Unknown operation');
fs.writeFileSync(arg('--output'), JSON.stringify(result));
`;
  workspace.writeFile(ctx.project.id, GENERATED_SERVICE_RELATIVE_PATH, source);
  workspace.writeFile(ctx.project.id, GENERATED_CONTRACT_RELATIVE_PATH, JSON.stringify({
    schema: 'aisep-rdl-generated-contract/1', packageIdentity: input.packageIdentity,
    bindings: input.contractBindings.map(binding => ({...binding, bindingId: binding.id})),
    files: [{path: GENERATED_SERVICE_RELATIVE_PATH,
      sha256: createHash('sha256').update(source).digest('hex'), bytes: Buffer.byteLength(source)}],
    unimplemented: [],
  }));
  workspace.writeFile(ctx.project.id, 'index.html', '<!doctype html><html lang="en"><title>Receivables</title><body>Receivables</body></html>');
  writePlan(ctx.projectDir, buildRdlPlanMarkdown(ctx.projectDir));
  if (!publish) return {workspace};
  const snapshot = workspace.snapshot(ctx.project.id);
  ctx.app.store.updateProject(ctx.project.id, current => ({...current,
    previewRevision: snapshot.revision, previewBuildHash: snapshot.buildHash}));
  return {workspace, snapshot};
}
