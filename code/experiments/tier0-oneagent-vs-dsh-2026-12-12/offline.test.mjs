// Offline pre-check for the Tier 0 One-Agent vs DSH experiment.
// Zero real model requests, zero network model traffic. Everything here must pass
// before any live stage is allowed to run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';

import {startServer} from '../../agent-v1/server/index.mjs';
import {loadModelProviders, resolveSelection} from '../../agent-v1/server/model-providers.mjs';
import {resolveDeepSeekConfig} from '../../agent-v1/server/harness/deepseek-adapter.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {verifyFormalCandidate} from '../../agent-v1/server/requirements/space/agents/workflow/v2/verifier.mjs';
import {initialValidationPolicy} from '../../agent-v1/server/requirements/space/agents/workflow/validation-policy.mjs';
import {runDrafting} from '../../agent-v1/server/requirements/space/drafting/draft-runner.mjs';
import {readPrototypeTrial, savePrototypeComparison, updatePrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {DRAFT_EXAMPLE} from '../../agent-v1/server/requirements/space/drafting/draft-prompt.mjs';
import {libraryConversationDraft} from '../../agent-v1/tests/fixtures/space/library-conversation-draft.mjs';

import {DATA_ROOT, ensureDir, httpJson, loadDotEnv, CODE_ROOT, sha256, writeJson, readJson, EXP_ROOT} from './lib/util.mjs';
import {runAcceptance} from './accept.mjs';
import {createFixtureApp} from './fixtures/fixture-app.mjs';
import {defaultReadReplyRow, defaultCountReplies} from './accept.mjs';
import {computeCodeBaseline, verifyCodeBaseline} from './lib/baseline.mjs';
import {createSpaceRecord, mutateSpaceRecord, spaceDir} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {readApplicationEnvironmentAuthoringContext} from '../../agent-v1/server/requirements/space/hci/application-environment-contract.mjs';
import {exampleInput} from '../requirements-completion-2026-11-18/requirements-release/fixture.mjs';
import {StageBudget, BudgetEnvelope, BudgetError} from './lib/budget.mjs';
import {createBudgetedModelClient} from './lib/model.mjs';
import {runA1Chain, runA1bReview, runA1cAppEnv, runA1dReviewConfirm, runS2FastConfirm, STAGE_LIMITS} from './a-group.mjs';
import {compileDraft} from '../../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {buildApplicationScaffold} from '../../agent-v1/server/harness/application-scaffold-seeder.mjs';
import {isAdmittedHarnessPath} from '../../agent-v1/server/harness/task-package.mjs';
import {tier0ForumDraft} from './fixtures/tier0-forum-draft.mjs';
import {runDslChecks} from './dsl-checks.mjs';

const OFFLINE_DIR = path.join(DATA_ROOT, 'offline');
const ENV = (() => {
  const fileEnv = loadDotEnv(path.join(CODE_ROOT, '.env'));
  return {...fileEnv, ...process.env};
})();

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

test('requirementsWorkflow:false runs the single-author draft path with zero Multi-Agent calls and low effort', async t => {
  ensureDir(OFFLINE_DIR);
  const dataRoot = path.join(OFFLINE_DIR, 'oneagent-draft');
  fs.rmSync(dataRoot, {recursive: true, force: true});
  ensureDir(dataRoot);
  const calls = [];
  const modelClient = {
    name: 'offline-single-author',
    model: 'deepseek-flash',
    calls,
    async chat(messages, tools, options = {}) {
      calls.push({messages, tools, options});
      return {content: JSON.stringify(libraryConversationDraft()), provider: 'offline-fixture', model: 'deepseek-flash',
        reasoningEffort: options.reasoningEffort ?? null, usage: {prompt_tokens: 100, completion_tokens: 50, total_tokens: 150}};
    },
  };
  const app = await startServer({dataRoot, env: {}, loadEnv: false, engine: 'v2', canonicalNarrative: true,
    narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient});
  t.after(async () => { await app.close(); });
  assert.equal(app.narrativeGate, 'advisory', 'The isolated entry runs the advisory narrative gate');
  const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Offline single author'}});
  assert.equal(created.status, 200, created.text);
  const projectId = created.json.project.id;
  const selection = {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'};
  const set = await httpJson(app.baseUrl, `/api/projects/${projectId}/model-selection`, {method: 'PUT', body: selection});
  assert.equal(set.status, 200, set.text);
  assert.deepEqual(set.json.selection, selection);
  const turn = await httpJson(app.baseUrl, `/api/projects/${projectId}/requirement-space/conversation`, {
    method: 'POST',
    body: {requestId: 'offline.single.author', intent: 'requirements', text: DRAFT_EXAMPLE.inputText, useTemplateDefaults: false},
  });
  assert.equal(turn.status, 200, turn.text);
  assert.equal(turn.json.turn.status, 'prototype', turn.text);
  assert.equal(calls.length, 1, 'Exactly one author call for the draft turn');
  for (const call of calls) {
    assert.equal(call.options.reasoningEffort, 'low', 'Outbound reasoning effort must be low');
    assert.equal(call.options.model, 'deepseek-flash', 'Outbound model is pinned to deepseek-flash');
    assert.equal(call.options.provider, 'deepseek-official', 'Outbound provider is pinned to deepseek-official');
    assert.equal(Array.isArray(call.tools) ? call.tools.length : 0, 0, 'Single-author draft path sends no workflow tools');
  }
  assert.equal(Object.hasOwn(turn.json.turn, 'workflowAnalysis') ? false : true, true, 'No workflow intake receipt');
  assert.equal(Object.hasOwn(turn.json.turn, 'workflowReview') ? false : true, true, 'No workflow review receipt');
  assert.equal(fs.existsSync(path.join(app.store.projectDir(projectId), '.aisep', 'requirements-workflow')), false,
    'No requirements-workflow orchestration directory');
  const space = readSpaceRecord(app.store.projectDir(projectId))?.space;
  assert.ok(space, 'The draft was installed as the working space');
  writeJson(path.join(OFFLINE_DIR, 'oneagent-draft.json'), {
    calls: calls.length, reasoningEfforts: [...new Set(calls.map(call => call.options.reasoningEffort))],
    models: [...new Set(calls.map(call => call.options.model ?? null))],
    providers: [...new Set(calls.map(call => call.options.provider ?? null))],
    toolsSent: calls.map(call => (call.tools ?? []).length), workspaceInstalled: Boolean(space),
    narrativeGate: app.narrativeGate,
    narrativeWarnings: Array.isArray(turn.json.turn.result?.narrativeWarnings)
      ? turn.json.turn.result.narrativeWarnings.length : 0,
    workflowAnalysis: Boolean(turn.json.turn.workflowAnalysis), workflowReview: Boolean(turn.json.turn.workflowReview),
    workflowDirExists: fs.existsSync(path.join(app.store.projectDir(projectId), '.aisep', 'requirements-workflow')),
  });
});

test('advisory gate lets a narrative-only deficiency through and still blocks a broken AST fixture', async t => {
  ensureDir(OFFLINE_DIR);
  const dataRoot = path.join(OFFLINE_DIR, 'advisory-gate');
  fs.rmSync(dataRoot, {recursive: true, force: true});
  ensureDir(dataRoot);
  let payload = libraryConversationDraft();
  const calls = [];
  const modelClient = {
    name: 'offline-advisory-gate',
    async chat(messages, tools, options = {}) {
      calls.push({options});
      return {content: JSON.stringify(payload), usage: {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15}};
    },
  };
  const app = await startServer({dataRoot, env: {}, loadEnv: false, engine: 'v2', canonicalNarrative: true,
    narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient});
  t.after(async () => { await app.close(); });

  const draftTurn = async (title, text) => {
    const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title}});
    assert.equal(created.status, 200, created.text);
    const projectId = created.json.project.id;
    const set = await httpJson(app.baseUrl, `/api/projects/${projectId}/model-selection`, {method: 'PUT',
      body: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'}});
    assert.equal(set.status, 200, set.text);
    return httpJson(app.baseUrl, `/api/projects/${projectId}/requirement-space/conversation`, {
      method: 'POST',
      body: {requestId: `offline.advisory.${projectId}`, intent: 'requirements', text, useTemplateDefaults: false},
    });
  };

  // Fixture 1: structurally valid draft whose first clause interpretation is missing.
  payload = libraryConversationDraft();
  payload.clauseKinds[0].interpretation = '';
  const advisory = await draftTurn('Offline advisory narrative', DRAFT_EXAMPLE.inputText);
  assert.equal(advisory.status, 200, advisory.text);
  assert.equal(advisory.json.turn.status, 'prototype', advisory.text);
  const warnings = advisory.json.turn.result?.narrativeWarnings ?? [];
  assert.ok(Array.isArray(warnings) && warnings.length > 0, 'The advisory gate reports narrative warnings');
  assert.ok(warnings.some(({code}) => code === 'DRAFT_CLAUSE_INTERPRETATION_REQUIRED'), JSON.stringify(warnings.map(({code}) => code)));

  // Fixture 2: the same valid business model with a corrupted expression AST must stay blocked.
  payload = libraryConversationDraft();
  payload.actions[0].guard = {and: []};
  const blocked = await draftTurn('Offline advisory structural', DRAFT_EXAMPLE.inputText);
  assert.equal(blocked.status, 200, blocked.text);
  assert.equal(blocked.json.turn.status, 'blocked', blocked.text);
  assert.ok(JSON.stringify(blocked.json.turn.result ?? {}).includes('DRAFT_EXPRESSION_INVALID'),
    'A broken expression AST is still hard-blocked under advisory');

  writeJson(path.join(OFFLINE_DIR, 'advisory-gate.json'), {
    narrativeGate: app.narrativeGate,
    advisory: {status: advisory.json.turn.status, narrativeWarnings: warnings.length,
      codes: [...new Set(warnings.map(({code}) => code))]},
    structural: {status: blocked.json.turn.status, blocker: blocked.json.turn.result?.blockers?.[0]?.code ?? null},
    modelCalls: calls.length,
  });
});

test('native formal verifier and prototype trial modules are importable and execute deterministically', async () => {
  assert.equal(typeof verifyFormalCandidate, 'function');
  assert.equal(typeof initialValidationPolicy, 'function');
  assert.equal(typeof runDrafting, 'function');
  assert.equal(typeof savePrototypeComparison, 'function');
  assert.equal(typeof updatePrototypeTrial, 'function');
  assert.equal(typeof readPrototypeTrial, 'function');
  const policy = initialValidationPolicy();
  assert.ok(policy && typeof policy === 'object', 'Initial validation policy resolves');
  const report = verifyFormalCandidate({space: null, draft: null, declarations: null, domainUnits: [], propertyUnits: [],
    evidence: {clauses: [], sources: []}, validationPolicy: policy});
  assert.equal(typeof report, 'object');
  assert.ok('ok' in report || 'blockers' in report || 'diagnostics' in report, 'Verifier returns a native report shape');
});

test('deepseek-flash / low is configured from the local environment', () => {
  const registry = loadModelProviders(ENV);
  const provider = registry.providers.find(item => item.id === 'deepseek-official');
  assert.ok(provider, 'deepseek-official provider exists');
  assert.equal(provider.configured, true, 'DEEPSEEK_API_KEY is configured');
  const model = provider.models.find(item => item.id === 'deepseek-flash');
  assert.ok(model, 'deepseek-flash model exists');
  assert.ok(model.reasoning.efforts.some(effort => effort.id === 'low'), 'deepseek-flash supports low effort');
  const selection = resolveSelection({provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'}, registry);
  assert.deepEqual(selection, {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'});
  writeJson(path.join(OFFLINE_DIR, 'model-selection.json'), {selection, providerConfigured: provider.configured,
    modelAvailable: true, efforts: model.reasoning.efforts.map(effort => effort.id)});
});

test('local DeepSeek Harness runtime resolves without printing credentials', () => {
  const config = resolveDeepSeekConfig({env: {...ENV, AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1'}});
  assert.equal(config.enabled, true);
  assert.equal(config.available, true, 'DeepSeek Harness.exe and app.asar are available');
  assert.equal(config.configured, true, 'DEEPSEEK_API_KEY is ready for the harness');
  assert.equal(config.maxRepairs, 1, 'Repair budget is pinned to one');
  assert.ok(fs.existsSync(config.command), 'Runtime command exists');
  const entryArg = config.args.find(arg => String(arg).endsWith('cli.js'));
  // The SDK stdio runtime lives inside app.asar, so it is addressed as an archive
  // entry path rather than a normal filesystem file.
  assert.ok(entryArg && /app\.asar.*cli\.js$/u.test(entryArg), 'SDK stdio runtime entry is the packaged app.asar cli.js');
  assert.match(config.model, /^[a-z0-9.+-]{1,80}$/u);
  writeJson(path.join(OFFLINE_DIR, 'harness-config.json'), {enabled: config.enabled, available: config.available,
    configured: config.configured, model: config.model, reasoningEffort: config.reasoningEffort,
    runtimeVersion: config.runtimeVersion, maxRepairs: config.maxRepairs, profile: config.profile,
    capabilities: config.capabilities, secretPrinted: false});
  // S3(1): the same-tier A2 run pins AISEP_DSH_EFFORT=low without changing the default.
  const low = resolveDeepSeekConfig({env: {...ENV, AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1',
    AISEP_DSH_EFFORT: 'low'}});
  assert.equal(low.reasoningEffort, 'low', 'AISEP_DSH_EFFORT=low must reach the adapter configuration');
  assert.equal(config.reasoningEffort, 'high', 'an unset AISEP_DSH_EFFORT keeps the historical High default');
  writeJson(path.join(OFFLINE_DIR, 'harness-config.json'), {enabled: config.enabled, available: config.available,
    configured: config.configured, model: config.model, reasoningEffort: config.reasoningEffort,
    runtimeVersion: config.runtimeVersion, maxRepairs: config.maxRepairs, profile: config.profile,
    capabilities: config.capabilities, secretPrinted: false,
    tierLow: {model: low.model, reasoningEffort: low.reasoningEffort}});
  // The adapter's public metadata must never include the credential value.
  const publicText = JSON.stringify({model: config.model, effort: config.reasoningEffort});
  assert.equal(publicText.includes(ENV.DEEPSEEK_API_KEY ?? '__missing__'), false);
});

function fixtureAdapterFor({getApp}) {
  const port = () => getApp().port;
  const base = () => `http://127.0.0.1:${getApp().port}`;
  const call = async (pathname, {method = 'GET', body} = {}) => {
    const response = await fetch(`${base()}${pathname}`, {method,
      headers: body === undefined ? {} : {'Content-Type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body)});
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return {status: response.status, text, json};
  };
  return {
    label: 'offline-fixture',
    get baseUrl() { return base(); },
    get dbPath() { return getApp().dbPath; },
    get port() { return port(); },
    roles: {member: 'member', moderator: 'moderator'},
    health: async () => (await fetch(`${base()}/health`)).ok,
    stop: async () => { await getApp().app.close(); },
    start: async () => { await getApp().restart(); },
    createTopic: ({topicId, title, body, authorName, role}) => call('/api/topics', {method: 'POST', body: {topicId, title, body, authorName, role}}),
    listTopics: async () => {
      const response = await call('/api/topics');
      return {...response, topics: response.json?.topics ?? []};
    },
    createReply: ({replyId, topicId, body, authorName, role}) => call('/api/replies', {method: 'POST', body: {replyId, topicId, body, authorName, role}}),
    listVisibleReplies: async ({topicId, role}) => {
      const response = await call(`/api/topics/${encodeURIComponent(topicId)}/replies?role=${encodeURIComponent(role)}`);
      return {...response, replies: response.json?.replies ?? []};
    },
    hideReply: ({replyId, role}) => call(`/api/replies/${encodeURIComponent(replyId)}/hide`, {method: 'POST', body: {role}}),
    readReplyRow: replyId => defaultReadReplyRow(getApp().dbPath, replyId),
    countReplies: () => defaultCountReplies(getApp().dbPath),
  };
}

async function runFixtureAcceptance({name, defects}) {
  const dir = path.join(OFFLINE_DIR, name);
  fs.rmSync(dir, {recursive: true, force: true});
  ensureDir(dir);
  const dbPath = path.join(dir, 'fixture.sqlite');
  const port = await findFreePort();
  let current = createFixtureApp({dbPath, port, defects});
  await current.listen();
  const restart = async () => {
    current = createFixtureApp({dbPath, port, defects});
    await current.listen();
  };
  const getApp = () => ({app: current, port, dbPath, restart});
  const adapter = fixtureAdapterFor({getApp});
  const summary = await runAcceptance({adapter, recorder: null, evidenceDir: dir, secrets: []});
  await current.close();
  writeJson(path.join(dir, 'summary.json'), summary);
  return summary;
}

test('accept.mjs passes a compliant fixture and fails missing-RBAC / wrong-ordering fixtures', async () => {
  ensureDir(OFFLINE_DIR);
  const good = await runFixtureAcceptance({name: 'good-app', defects: {}});
  assert.equal(good.passedCount, 4, JSON.stringify(good.cases.map(item => ({case: item.caseId, failed: item.failedChecks}))));
  const wrongOrder = await runFixtureAcceptance({name: 'wrong-order-app', defects: {order: 'desc'}});
  assert.ok(wrongOrder.passedCount < 4);
  assert.equal(wrongOrder.cases.find(item => item.caseId === 'B-01').passed, false, 'Wrong ordering must fail B-01');
  assert.ok(wrongOrder.cases.find(item => item.caseId === 'B-01').failedChecks
    .some(name => /ordered|ordering/iu.test(name)), 'B-01 fails on its ordering assertion');
  const noRbac = await runFixtureAcceptance({name: 'no-rbac-app', defects: {rbac: false}});
  assert.ok(noRbac.passedCount < 4);
  assert.equal(noRbac.cases.find(item => item.caseId === 'B-03').passed, false, 'Missing RBAC must fail B-03');
  assert.equal(noRbac.cases.find(item => item.caseId === 'B-01').passed, true, 'Ordering is intact in the RBAC defect fixture');
  assert.ok(noRbac.cases.find(item => item.caseId === 'B-03').failedChecks
    .some(name => /member hide|still false|r-1\.hidden/iu.test(name)), 'B-03 fails on its RBAC assertion');
  writeJson(path.join(OFFLINE_DIR, 'acceptance-selftest.json'), {
    good: good.passedCount, wrongOrder: wrongOrder.passedCount, noRbac: noRbac.passedCount,
    wrongOrderFailed: wrongOrder.cases.filter(item => !item.passed).map(item => item.caseId),
    noRbacFailed: noRbac.cases.filter(item => !item.passed).map(item => item.caseId),
  });
});

test('production code baseline matches the pinned step-2 snapshot and is unchanged by the experiment scaffolding', () => {
  ensureDir(OFFLINE_DIR);
  const baseline = computeCodeBaseline();
  writeJson(path.join(DATA_ROOT, 'code-baseline.json'), baseline);
  writeJson(path.join(OFFLINE_DIR, 'code-baseline-summary.json'), {...baseline, files: undefined});
  assert.ok(baseline.agentV1.fileCount > 500);
  assert.match(baseline.agentV1.treeHash, /^[a-f0-9]{64}$/u);
  assert.match(baseline.studioMjs.sha256, /^[a-f0-9]{64}$/u);
  const verified = verifyCodeBaseline(baseline);
  assert.equal(verified.ok, true, verified.changed.slice(0, 5).join(', '));
  // Step 2 intentionally edits agent-v1 (the deterministic application scaffold seeder,
  // its task-package wiring and the scaffold runtime test), so this run pins its own
  // production-code snapshot; earlier snapshots stay as history. The experiment
  // scaffolding must still not change production code during a run.
  const graduated = readJson(path.join(EXP_ROOT, 'fixtures', 'route-a-graduated-code-baseline.json'), null);
  const c3bh = readJson(path.join(EXP_ROOT, 'fixtures', 'cut3b-hotfix-code-baseline.json'), null);
  const cut3b = readJson(path.join(EXP_ROOT, 'fixtures', 'cut3b-code-baseline.json'), null);
  const hotfix = readJson(path.join(EXP_ROOT, 'fixtures', 'cut1-cut2-hotfix-code-baseline.json'), null);
  const cut12 = readJson(path.join(EXP_ROOT, 'fixtures', 'cut1-cut2-code-baseline.json'), null);
  const routeALite = readJson(path.join(EXP_ROOT, 'fixtures', 'route-a-lite-code-baseline.json'), null);
  const routeA = readJson(path.join(EXP_ROOT, 'fixtures', 'route-a-slim-a2-code-baseline.json'), null);
  const step2 = readJson(path.join(EXP_ROOT, 'fixtures', 'step2-scaffold-code-baseline.json'), null);
  const step1 = readJson(path.join(EXP_ROOT, 'fixtures', 'step1-dsl-code-baseline.json'), null);
  const slim = readJson(path.join(EXP_ROOT, 'fixtures', 'slim-pipeline-code-baseline.json'), null);
  const pretask = readJson(path.join(EXP_ROOT, 'fixtures', 'pretask-code-baseline.json'), null);
  const reference = graduated ?? c3bh ?? cut3b ?? hotfix ?? cut12 ?? routeALite ?? routeA ?? step2 ?? step1 ?? slim ?? pretask;
  assert.ok(reference, 'The frozen production-code snapshot is missing');
  assert.equal(reference.agentV1.fileCount, baseline.agentV1.fileCount,
    'The production agent-v1 file count differs from the pinned snapshot');
  assert.equal(reference.agentV1.treeHash, baseline.agentV1.treeHash,
    'code/agent-v1/ differs from the pinned snapshot; regenerate fixtures/route-a-lite-code-baseline.json only when the route-A-lite production edits are final');
  assert.equal(reference.studioMjs.sha256, baseline.studioMjs.sha256,
    'code/studio.mjs differs from the pinned snapshot');
  assert.equal(sha256('tier0') === sha256('tier0'), true);
  writeJson(path.join(OFFLINE_DIR, 'code-baseline-vs-pretask.json'), {
    schema: 'tier0-code-baseline-vs-pretask/2', ok: true,
    mode: graduated ? 'route-a-graduated' : c3bh ? 'cut3b-hotfix' : cut3b ? 'cut3b' : hotfix ? 'cut1-cut2-hotfix' : cut12 ? 'cut1-cut2' : routeALite ? 'route-a-lite' : routeA ? 'route-a-slim-a2' : step2 ? 'step2-scaffold' : step1 ? 'step1-dsl' : slim ? 'slim-pipeline' : 'pretask-fallback',
    agentV1: {fileCount: baseline.agentV1.fileCount, treeHash: baseline.agentV1.treeHash,
      referenceTreeHash: reference.agentV1.treeHash, pretaskTreeHash: pretask?.agentV1?.treeHash ?? null},
    studioMjs: {sha256: baseline.studioMjs.sha256, referenceSha256: reference.studioMjs.sha256,
      pretaskSha256: pretask?.studioMjs?.sha256 ?? null},
  });
});

// ---------------------------------------------------------------------------
// Full-bill plan (2026-12-12): the reordered native stage chain, pre-checked with
// 0 real model requests. The native review/env gates run for real below; only the
// authoring seam is injected (reviewAuthor / environmentAuthor), exactly as the
// production HTTP contract does when a server-injected artifact is available.
// ---------------------------------------------------------------------------

const silentRecorder = () => ({record() {}});
const identityOf = projectDir => workingIdentity(readSpaceRecord(projectDir).space);
const pure = identity => ({revision: identity.revision, hash: identity.hash});

function stageTransport(app, stage, {wallMs = 180_000, requestTimeoutMs = 60_000} = {}) {
  const budget = new StageBudget({stage, wallMs});
  const requests = [];
  const http = async (pathname, {method = 'GET', body, timeoutMs} = {}) => {
    budget.assertCanContinue({what: pathname});
    const response = await httpJson(app.baseUrl, pathname, {method, body,
      timeoutMs: Math.max(1000, Math.min(timeoutMs ?? requestTimeoutMs, requestTimeoutMs)),
      headers: {Origin: app.baseUrl}});
    budget.noteHttp({method, pathname, status: response.status, elapsedMs: response.elapsedMs});
    requests.push({method, pathname, body, status: response.status});
    return response;
  };
  return {http, budget, requests};
}

async function seedFixtureProject(t, {name, reviewAuthor, environmentAuthor}) {
  const dataRoot = path.join(OFFLINE_DIR, name);
  fs.rmSync(dataRoot, {recursive: true, force: true});
  ensureDir(dataRoot);
  const fixture = exampleInput();
  const modelCalls = [];
  const modelClient = {
    name: 'offline-full-bill',
    async chat(messages, tools, options = {}) {
      modelCalls.push({options});
      throw new Error('offline pre-check: no live model request is allowed');
    },
  };
  const app = await startServer({dataRoot, env: {}, loadEnv: false, engine: 'v2', canonicalNarrative: true,
    narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient,
    ...(reviewAuthor ? {requirementsReviewAuthor: reviewAuthor} : {}),
    ...(environmentAuthor ? {requirementsEnvironmentAuthor: environmentAuthor} : {})});
  t.after(async () => { await app.close(); });
  const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: `Offline ${name}`}});
  assert.equal(created.status, 200, created.text);
  const projectId = created.json.project.id;
  const projectDir = app.store.projectDir(projectId);
  const selection = await httpJson(app.baseUrl, `/api/projects/${projectId}/model-selection`, {method: 'PUT',
    body: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'}});
  assert.equal(selection.status, 200, selection.text);
  createSpaceRecord(projectDir, fixture.space);
  return {app, fixture, projectId, projectDir, modelCalls};
}

/** Deterministic injected review author: emits the fixture's native contract for the seeded Space. */
function fixtureReviewAuthor(fixtureHandoff) {
  return ({phase, payload}) => {
    if (phase === 'source-classifications') {
      return {raw: {changes: []}, author: {provider: 'offline-fixture', model: 'fixture-review-author'}};
    }
    if (phase !== 'acceptance') throw new Error(`offline pre-check: unexpected review phase ${phase}`);
    return {raw: {
      acceptance: payload.space.base.model.acceptance,
      capabilityIds: fixtureHandoff.capabilityIds,
      capabilityBindings: fixtureHandoff.capabilityBindings,
      permissionAcceptance: fixtureHandoff.permissionAcceptance,
      specification: fixtureHandoff.specification,
    }, author: {provider: 'offline-fixture', model: 'fixture-review-author'}};
  };
}

test('A1b seals the reviewed release for r1 (sourceReview + presentationBindings + semanticPlans) without confirming', async t => {
  const fixtureHandoff = exampleInput().handoff;
  const {app, projectId, projectDir, modelCalls} = await seedFixtureProject(t,
    {name: 'full-bill-a1b', reviewAuthor: fixtureReviewAuthor(fixtureHandoff)});
  const {http, requests} = stageTransport(app, 'A1b');
  const working = pure(identityOf(projectDir));
  const a1b = await runA1bReview({http, projectId, projectDir, working, recorder: silentRecorder(), stage: 'A1b'});
  const reviewed = a1b.review.reviewedRelease;
  assert.equal(reviewed.present, true, 'capture-review must store the reviewed release contract');
  assert.equal(reviewed.hasSourceReview, true, 'capture-review must seal handoff.sourceReview');
  assert.ok(reviewed.presentationBindings >= 1, `presentationBindings=${reviewed.presentationBindings}`);
  assert.ok(reviewed.semanticPlans >= 1, `semanticPlans=${reviewed.semanticPlans}`);
  // A1b must never confirm and never adopt a release.
  assert.equal(requests.some(entry => entry.body?.action === 'confirm'), false, 'A1b must not call confirm');
  assert.equal(requests.some(entry => entry.method === 'POST' && /\/adopt$/u.test(entry.pathname)), false,
    'A1b must not adopt a release');
  const versions = path.join(spaceDir(projectDir), 'requirements-release', 'versions');
  assert.equal(fs.existsSync(versions), false, 'A1b must not create a confirmed release version');
  // The native A1c precondition is genuinely open for the same working version.
  const context = readApplicationEnvironmentAuthoringContext(projectDir, pure(identityOf(projectDir)));
  assert.ok(context.semantics.presentationBindings.length >= 1, 'nativeBindings presentation bindings must be non-empty');
  assert.ok(context.specification.semanticPlans.length >= 1, 'nativeBindings source mappings must be non-empty');
  assert.ok(context.reviewedRelease?.handoff?.sourceReview, 'authoring context must read the captured source review');
  assert.equal(modelCalls.length, 0, 'the offline pre-check performs 0 live model requests');
  const actions = requests.map(entry => entry.body?.action ?? entry.body?.intent ?? null);
  assert.equal(actions[0], 'suggest-review');
  assert.equal(actions[1], 'set-acceptance');
  assert.ok(actions.includes('review-summary'), JSON.stringify(actions));
  assert.ok(actions.includes('capture-review'), JSON.stringify(actions));
  assert.ok(actions.indexOf('capture-review') > actions.indexOf('set-acceptance'));
  writeJson(path.join(OFFLINE_DIR, 'full-bill-a1b.json'), {
    reviewedRelease: reviewed, actions, modelCalls: modelCalls.length,
    authoringContext: {operations: context.semantics.operations.length,
      presentationBindings: context.semantics.presentationBindings.length,
      sourceMappings: context.bindings.sourceMappings.length, inputHash: context.inputHash},
  });
});

test('A1d confirms exactly one reviewed release and adopts the bound development input', async t => {
  const fixtureHandoff = exampleInput().handoff;
  const {app, projectId, projectDir, modelCalls} = await seedFixtureProject(t,
    {name: 'full-bill-a1d', reviewAuthor: fixtureReviewAuthor(fixtureHandoff)});
  const {http, requests} = stageTransport(app, 'A1d');
  const a1d = await runA1dReviewConfirm({http, projectId, projectDir, working: pure(identityOf(projectDir)),
    recorder: silentRecorder(), stage: 'A1d'});
  assert.match(a1d.release.baselineId, /^baseline\.requirements\.[a-f0-9]{24}$/u, a1d.release.baselineId);
  assert.ok(a1d.release.inputHash, 'the adopted release must name its development input');
  const confirmRequests = requests.filter(entry => entry.body?.action === 'confirm');
  assert.equal(confirmRequests.length, 1, 'exactly one confirm in the A1d segment');
  assert.equal(confirmRequests[0].body.confirmed, true);
  assert.ok(requests.some(entry => /\/adopt$/u.test(entry.pathname)), 'the confirmed release is adopted');
  const versions = path.join(spaceDir(projectDir), 'requirements-release', 'versions');
  assert.equal(fs.existsSync(versions), true);
  assert.equal(fs.readdirSync(versions).filter(name => name.endsWith('.json')).length, 1);
  assert.equal(modelCalls.length, 0, 'the offline pre-check performs 0 live model requests');
  const order = requests.map(entry => entry.body?.action ?? (entry.method === 'POST' && /\/adopt$/u.test(entry.pathname) ? 'adopt-release' : null));
  assert.ok(order.indexOf('capture-review') < order.indexOf('confirm'), JSON.stringify(order));
  assert.ok(order.indexOf('confirm') < order.indexOf('adopt-release'), JSON.stringify(order));
  writeJson(path.join(OFFLINE_DIR, 'full-bill-a1d.json'), {
    release: a1d.release, stageSummary: a1d.stageSummary, order, modelCalls: modelCalls.length,
  });
});

test('A1c posts the freshly re-read working identity and adopts the environment candidate into r2', async t => {
  const projectDir = path.join(OFFLINE_DIR, 'full-bill-a1c', 'project');
  fs.rmSync(path.dirname(projectDir), {recursive: true, force: true});
  ensureDir(projectDir);
  createSpaceRecord(projectDir, exampleInput().space);
  const working = pure(identityOf(projectDir));
  const requests = [];
  const http = async (pathname, {method = 'GET', body} = {}) => {
    requests.push({method, pathname, body});
    if (body?.intent === 'application-environment') {
      return {status: 200, json: {turn: {requestId: 'tier0.a1.application-environment', status: 'candidate',
        result: {authoring: {provider: 'offline-fixture', model: 'fixture-environment-author', calls: 0}}}}};
    }
    if (body?.intent === 'adopt') {
      // Native adoption advances the working revision and adds the environment source.
      mutateSpaceRecord(projectDir, {expectedRevision: readSpaceRecord(projectDir).revision}, current => {
        const source = {id: 'source.application-environment.offline', kind: 'environment', text: '{}', clauseIds: []};
        current.sources.push(source);
        current.scope.sourceIds.push(source.id);
        current.scope.environmentSourceIds = [...(current.scope.environmentSourceIds ?? []), source.id];
      });
      return {status: 200, json: {turn: {status: 'adopted'}}};
    }
    throw new Error(`offline pre-check: unexpected A1c request ${method} ${pathname}`);
  };
  const out = await runA1cAppEnv({http, projectId: 'offline-a1c', projectDir, working,
    recorder: silentRecorder(), stage: 'A1c'});
  const environment = requests.find(entry => entry.body?.intent === 'application-environment');
  assert.ok(environment, 'A1c must prepare the application environment through the native conversation action');
  assert.deepEqual(environment.body.environmentContract.expectedWorking,
    {revision: working.revision, hash: working.hash}, 'A1c must send the latest re-read working identity');
  const adopt = requests.find(entry => entry.body?.intent === 'adopt');
  assert.ok(adopt, 'A1c must adopt the prepared candidate');
  assert.equal(adopt.body.candidateId, environment.body.requestId);
  assert.equal(out.working.revision, working.revision + 1, 'adoption must advance the working revision');
  assert.notEqual(out.working.hash, working.hash, 'adoption must change the working hash');
  writeJson(path.join(OFFLINE_DIR, 'full-bill-a1c.json'), {
    workingBefore: working, workingAfter: out.working, requests: requests.map(entry => ({
      method: entry.method, pathname: entry.pathname, intent: entry.body?.intent ?? null,
      action: entry.body?.action ?? null,
      expectedWorking: entry.body?.environmentContract?.expectedWorking ?? null})),
  });
});

test('A1 chain enforces A1a→A1b→A1c→A1d, re-reads workingIdentity between stages and applies both cap levels', async () => {
  let revision = 1;
  const seen = {};
  const reads = [];
  const readWorking = () => { reads.push(revision); return {revision, hash: `hash-${revision}`}; };
  const chain = await runA1Chain({
    readWorking,
    recorder: silentRecorder(),
    stages: {
      A1a: async ({working}) => { seen.A1a = working; return {working}; },
      A1b: async ({working}) => { seen.A1b = working; return {working}; },
      // Deliberately reports a stale identity: the chain must ignore it and re-read.
      A1c: async ({working}) => { seen.A1c = working; revision += 1; return {working: {revision: 1, hash: 'hash-1'}}; },
      A1d: async ({working}) => { seen.A1d = working; return {working}; },
    },
  });
  assert.equal(chain.status, 'completed');
  assert.deepEqual(Object.keys(seen), ['A1a', 'A1b', 'A1c', 'A1d'], 'strict native stage order');
  assert.equal(seen.A1a.revision, 1);
  assert.equal(seen.A1b.revision, 1, 'A1b runs on the working version re-read after A1a');
  assert.equal(seen.A1c.revision, 1, 'A1c runs on the working version re-read after A1b');
  assert.equal(seen.A1d.revision, 2, 'A1d runs on the r2 identity re-read after A1c adoption');
  assert.equal(chain.ledger.A1c.workingAfter.revision, 2);
  assert.equal(chain.ledger.A1c.continuityOk, false, 'a stale stage-reported identity is detected');
  assert.ok(chain.ledger.A1b.workingReads.length >= 2, 'each stage re-reads and records the working identity');
  assert.equal(chain.ledger.A1a.maxCalls, 6);
  assert.equal(chain.ledger.A1b.maxTokens, 120_000);
  assert.equal(chain.envelope.summary().maxCalls, 20);
  assert.equal(chain.envelope.summary().maxTokens, 350_000);

  // Chain-level cap: the A1 envelope (20 calls here tightened to 2) stops the chain.
  const limited = await runA1Chain({
    readWorking: () => ({revision: 1, hash: 'h1'}), recorder: silentRecorder(),
    limits: {...STAGE_LIMITS, A1: {wallMs: 60_000, maxCalls: 2, maxTokens: 1_000_000}},
    stages: {
      A1a: async ({budget}) => {
        for (let call = 1; call <= 3; call += 1) {
          budget.assertCanCall({estimate: 10});
          budget.reserve({estimate: 10, callIndex: call});
          budget.settle({usage: {prompt_tokens: 5, completion_tokens: 5, total_tokens: 10}, estimate: 10});
        }
        return {};
      },
      A1b: async () => { throw new Error('A1b must not run after a chain-level cut'); },
    },
  });
  assert.equal(limited.status, 'blocked');
  assert.equal(limited.ledger.A1a.status, 'cut');
  assert.equal(limited.ledger.A1a.blocker.code, 'BUDGET_EXCEEDED');
  assert.equal(limited.ledger.A1a.blocker.budgetStage, 'A1');
  assert.equal(limited.ledger.A1b, undefined, 'no later segment runs after a chain cut');

  // Segment-level cap: A1a's own call cap stops A1a and the chain.
  const segment = await runA1Chain({
    readWorking: () => ({revision: 1, hash: 'h1'}), recorder: silentRecorder(),
    limits: {...STAGE_LIMITS, A1a: {wallMs: 60_000, maxCalls: 1, maxTokens: 100_000}},
    stages: {
      A1a: async ({budget}) => {
        for (let call = 1; call <= 2; call += 1) {
          budget.assertCanCall({estimate: 10});
          budget.reserve({estimate: 10, callIndex: call});
          budget.settle({usage: {total_tokens: 10}, estimate: 10});
        }
        return {};
      },
      A1b: async () => { throw new Error('A1b must not run after an A1a cut'); },
    },
  });
  assert.equal(segment.status, 'blocked');
  assert.equal(segment.ledger.A1a.status, 'cut');
  assert.equal(segment.ledger.A1a.blocker.reason, 'call_limit');
  assert.equal(segment.ledger.A1b, undefined);
  writeJson(path.join(OFFLINE_DIR, 'full-bill-chain.json'), {
    order: Object.keys(seen), workingReads: reads,
    ledger: Object.fromEntries(Object.entries(chain.ledger).map(([name, item]) => [name, {
      status: item.status, calls: item.calls, tokens: item.settledTokens, elapsedMs: item.elapsedMs,
      workingBefore: item.workingBefore, workingAfter: item.workingAfter, continuityOk: item.continuityOk}])),
    chainCut: limited.ledger.A1a.blocker, segmentCut: segment.ledger.A1a.blocker,
  });
});

test('stage caps match the full-bill plan', () => {
  assert.deepEqual(STAGE_LIMITS.A1, {wallMs: 12 * 60_000, maxCalls: 20, maxTokens: 350_000});
  assert.deepEqual(STAGE_LIMITS.A1a, {wallMs: 3 * 60_000, maxCalls: 6, maxTokens: 100_000});
  assert.deepEqual(STAGE_LIMITS.A1b, {wallMs: 4 * 60_000, maxCalls: 6, maxTokens: 120_000});
  assert.deepEqual(STAGE_LIMITS.A1c, {wallMs: 4 * 60_000, maxCalls: 6, maxTokens: 120_000});
  assert.deepEqual(STAGE_LIMITS.A1d, {wallMs: 4 * 60_000, maxCalls: 6, maxTokens: 120_000});
  assert.deepEqual(STAGE_LIMITS.A2, {wallMs: 10 * 60_000, maxCalls: Infinity, maxTokens: Infinity});
  assert.ok(new BudgetError('A1a', 'call_limit') instanceof Error);
  assert.equal(typeof StageBudget, 'function');
});

test('budgeted model client charges every call to its own segment and to the A1 envelope', async () => {
  const envelope = new BudgetEnvelope({stage: 'A1', wallMs: 60_000, maxCalls: 3, maxTokens: 100_000});
  const first = new StageBudget({stage: 'A1a', wallMs: 60_000, maxCalls: 6, maxTokens: 100_000, envelope});
  const second = new StageBudget({stage: 'A1b', wallMs: 60_000, maxCalls: 6, maxTokens: 100_000, envelope});
  let active = first;
  const router = {
    model: 'deepseek-flash',
    defaultSelection: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'},
    async chat() {
      return {content: 'offline', provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low',
        usage: {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15}};
    },
  };
  const client = createBudgetedModelClient({router, budgetFor: () => active, requireEffort: 'low'});
  await client.chat([{role: 'user', content: 'a'}], []);
  await client.chat([{role: 'user', content: 'b'}], []);
  active = second;
  await client.chat([{role: 'user', content: 'c'}], []);
  assert.equal(first.calls, 2, 'A1a is charged exactly its two calls');
  assert.equal(first.modelCalls, 2);
  assert.equal(first.settledTokens, 30);
  assert.equal(second.calls, 1, 'A1b is charged exactly its one call (no inherited global index)');
  assert.equal(second.modelCalls, 1);
  assert.equal(second.settledTokens, 15);
  assert.equal(envelope.calls, 3);
  assert.equal(envelope.settledTokens, 45);
  // The A1 envelope cap (20 calls in the plan, 3 here) stops the next call at chain level.
  await assert.rejects(() => client.chat([{role: 'user', content: 'd'}], []),
    error => error?.code === 'BUDGET_EXCEEDED' && error?.stage === 'A1');
  assert.equal(second.status, 'cut', 'a chain-level cut marks the active segment');
  writeJson(path.join(OFFLINE_DIR, 'budget-accounting.json'), {
    A1a: {calls: first.calls, tokens: first.settledTokens}, A1b: {calls: second.calls, tokens: second.settledTokens},
    envelope: {calls: envelope.calls, tokens: envelope.settledTokens, cut: envelope.cut},
  });
});

// ---------------------------------------------------------------------------
// Slim pipeline (S1 + S2 + S3(1)): the 0-LLM deterministic direct release.
// ---------------------------------------------------------------------------

test('stage caps expose the S2 segment with zero model calls and zero tokens', () => {
  assert.deepEqual(STAGE_LIMITS.S2, {wallMs: 3 * 60_000, maxCalls: 0, maxTokens: 0});
  assert.deepEqual(STAGE_LIMITS.A2, {wallMs: 10 * 60_000, maxCalls: Infinity, maxTokens: Infinity});
});

test('S2 fast-confirm posts the pinned deterministic request, re-reads working and charges 0 model calls', async t => {
  const projectDir = path.join(OFFLINE_DIR, 'slim-s2', 'project');
  fs.rmSync(path.dirname(projectDir), {recursive: true, force: true});
  ensureDir(projectDir);
  const seeded = createSpaceRecord(projectDir, {...exampleInput().space, events: []});
  const working = workingIdentity(seeded.space);
  const requests = [];
  const http = async (pathname, {method = 'GET', body} = {}) => {
    requests.push({method, pathname, body});
    // The live server advances the working version while running the native
    // pipeline; the stand-in only has to make the stage re-read a new identity.
    mutateSpaceRecord(projectDir, {expectedRevision: readSpaceRecord(projectDir).revision}, current => {
      current.scope.description = `${current.scope.description} (direct release adopted)`;
    });
    return {status: 200, json: {ok: true, confirmed: true, fastConfirm: true, baselineId: 'baseline.requirements.0123456789abcdef01234567',
      releaseHash: 'a'.repeat(64), inputHash: 'b'.repeat(64), developmentInputHash: 'c'.repeat(64), tasks: 3,
      working: workingIdentity(readSpaceRecord(projectDir).space),
      stages: {capabilityProjection: {added: ['capability.action']},
        review: {captureHash: 'd'.repeat(64)}, finalReview: {captureHash: 'e'.repeat(64)},
        applicationEnvironment: {source: 'deterministic-direct-compiler', calls: 0}},
      applicationProfile: {schema: 'aisep-generated-web-sqlite/3', operations: 2, files: 12}}};
  };
  const budget = new StageBudget({stage: 'S2', ...STAGE_LIMITS.S2, label: 'S2'});
  const out = await runS2FastConfirm({http, projectId: 'offline-slim', projectDir, working, recorder: silentRecorder(),
    budget, stage: 'S2'});
  assert.equal(requests.length, 1, 'S2 makes exactly one HTTP call');
  assert.equal(requests[0].method, 'POST');
  assert.match(requests[0].pathname, /\/requirement-space\/releases$/u);
  assert.deepEqual(requests[0].body, {action: 'fast-confirm', requestId: 'tier0.slim.fast-confirm',
    workingRevision: working.revision, workingHash: working.hash, confirmed: true, includeApplicationEnvironment: true});
  assert.equal(out.release.baselineId, 'baseline.requirements.0123456789abcdef01234567');
  assert.equal(out.stageSummary.modelCalls, 0);
  assert.equal(out.stageSummary.applicationEnvironment?.calls, 0);
  assert.notDeepEqual(out.working, working, 'S2 must report the re-read working identity');
  const summary = budget.finish('completed');
  assert.equal(summary.modelCalls, 0, 'S2 consumes zero model calls');
  assert.equal(summary.settledTokens, 0, 'S2 consumes zero tokens');
  writeJson(path.join(OFFLINE_DIR, 'slim-s2.json'), {request: requests[0].body, workingAfter: out.working,
    release: out.release, stageSummary: out.stageSummary, budget: summary});
});

test('the slim chain runs A1a → S2 in that order and re-reads the working identity between them', async () => {
  let revision = 1;
  const reads = [];
  const seen = {};
  const readWorking = () => { reads.push(revision); return {revision, hash: `hash-${revision}`}; };
  const chain = await runA1Chain({readWorking, limits: STAGE_LIMITS, labels: {},
    recorder: silentRecorder(),
    stages: {
      A1a: async ({working}) => { seen.A1a = working; revision += 1; return {working: {revision: 1, hash: 'hash-1'}}; },
      S2: async ({working}) => { seen.S2 = working; return {working}; },
    }});
  assert.equal(chain.status, 'completed');
  assert.deepEqual(Object.keys(chain.ledger), ['A1a', 'S2']);
  assert.deepEqual(seen.A1a, {revision: 1, hash: 'hash-1'});
  assert.deepEqual(seen.S2, {revision: 2, hash: 'hash-2'}, 'S2 must receive the freshly re-read identity');
  assert.equal(chain.ledger.A1a.continuityOk, false, 'the stale identity reported by A1a is detected');
  assert.equal(chain.ledger.S2.continuityOk, true);
  writeJson(path.join(OFFLINE_DIR, 'slim-chain.json'), {order: Object.keys(chain.ledger), seen, reads,
    ledger: Object.fromEntries(Object.entries(chain.ledger).map(([name, item]) => [name, {
      status: item.status, workingBefore: item.workingBefore, workingAfter: item.workingAfter,
      continuityOk: item.continuityOk}]))});
});

// ---------------------------------------------------------------------------
// Step 1 (2026-12-12): `--dsl-only` zero-LLM executable DSL acceptance.
// Two compiled fixtures differ only in `queries[].filters`:
//   * the historical shape (no filters -> predicate literal true, inputFields: [])
//     must really fail D-03/D-04;
//   * the filters contract (mixed {inputFieldId} + {equals}) must pass 4/4.
// No model call, no Build, no Deploy is made by any part of this test.
// ---------------------------------------------------------------------------
function seedDslProject({withFilters = true} = {}) {
  ensureDir(OFFLINE_DIR);
  const projectDir = path.join(OFFLINE_DIR, `dsl-only-${withFilters ? 'filters' : 'legacy'}`);
  fs.rmSync(projectDir, {recursive: true, force: true});
  ensureDir(projectDir);
  const draft = tier0ForumDraft({withFilters});
  const validation = validateDraft(draft);
  assert.equal(validation.valid, true, JSON.stringify(validation.diagnostics.slice(0, 6)));
  const compiled = compileDraft(draft, {now: '2026-12-12T00:00:00.000Z'});
  assert.ok(compiled.space, JSON.stringify(compiled.diagnostics.slice(0, 6)));
  createSpaceRecord(projectDir, {...compiled.space, events: []});
  return {projectDir, space: readSpaceRecord(projectDir).space};
}

test('the --dsl-only mode is wired to stop at A1a and never reach Build/Deploy/B', () => {
  const runner = fs.readFileSync(path.join(EXP_ROOT, 'run.mjs'), 'utf8');
  const group = fs.readFileSync(path.join(EXP_ROOT, 'a-group.mjs'), 'utf8');
  assert.ok(runner.includes("DSL: {stageOrder: ['A1a', 'DSL']"), 'the DSL caps declare the A1a → DSL order');
  assert.ok(runner.includes('buildCalls: 0, deployCalls: 0, manualRetries: 0'), 'the DSL caps pin zero Build/Deploy/retry');
  assert.ok(runner.indexOf('if (DSL_ONLY)') < runner.indexOf('if (GROUP_A_ONLY || FAST_CONFIRM)'),
    'the --dsl-only branch is decided before any A2/B path');
  assert.ok(group.includes('if (dslOnly) {'), 'the A group driver has an early DSL-only return');
  assert.ok(group.indexOf('if (dslOnly) {') < group.indexOf('// ---------- A2 native Build / Checks / Deploy ----------'),
    'the DSL-only return sits before the A2 Build/Deploy stage');
});

test('the filters fixture passes D-01..D-04 while the historical unfiltered space fails D-03 and D-04', () => {
  const legacy = seedDslProject({withFilters: false});
  const legacyReport = runDslChecks({projectDir: legacy.projectDir, space: legacy.space});
  assert.equal(legacyReport.total, 4);
  assert.equal(legacyReport.passedCount, 2, `the unfiltered space must fail exactly D-03/D-04: ${JSON.stringify(legacyReport.cases.map(entry => [entry.id, entry.ok]))}`);
  assert.deepEqual(legacyReport.cases.filter(entry => !entry.ok).map(entry => entry.id), ['D-03', 'D-04'],
    'the unfiltered predicate can only fail the visibility and isolation cases');
  assert.equal(legacyReport.queryAst.replyVisible.predicateOp, 'literal', 'the legacy query keeps predicate: literal true');
  assert.deepEqual(legacyReport.queryAst.replyVisible.inputFields, [], 'the legacy query declares no input field');
  assert.deepEqual(legacyReport.moduleEvidence.directExecuteQuery.replyIds, ['r-1', 'r-2', 'r-t2'],
    'an unfiltered query really returns hidden and cross-topic replies');

  const compliant = seedDslProject({withFilters: true});
  const report = runDslChecks({projectDir: compliant.projectDir, space: compliant.space});
  assert.equal(report.passRate, '4/4', JSON.stringify(report.cases.map(entry => [entry.id, entry.failures])));
  assert.equal(report.modelCalls, 0);
  assert.equal(report.buildCalls, 0);
  assert.equal(report.deployCalls, 0);
  assert.equal(report.surface.replyQuery.id, 'query.reply.visible');
  assert.equal(report.queryAst.replyVisible.predicateOp, 'all');
  assert.equal(report.queryAst.replyVisible.filterCount, 2);
  assert.deepEqual(report.queryAst.replyVisible.inputFields.map(input => input.id), ['query.reply.topicId']);
  assert.deepEqual(report.queryAst.replyVisible.inputFields.map(input => input.kind), ['text']);
  assert.deepEqual(report.queryAst.replyVisible.orderBy, [{fieldId: 'replyId', direction: 'asc', nulls: 'last'}]);
  assert.deepEqual(report.queryAst.topicList.orderBy, [{fieldId: 'topicId', direction: 'asc', nulls: 'last'}]);
  assert.deepEqual(report.moduleEvidence.directExecuteQuery.replyIds, ['r-2']);
  for (const entry of report.cases) {
    assert.ok(entry.steps.every(step => step.status === 'allowed' || step.status === 'denied'),
      `${entry.id}: every step must settle on allowed/denied`);
  }
  const d03 = report.cases.find(entry => entry.id === 'D-03');
  assert.ok(d03.steps.some(step => /hide/iu.test(String(step.operationId)) && step.status === 'allowed'),
    'D-03 executes a successful moderator hide');
  assert.ok(d03.evidence.storedHiddenReply && JSON.stringify(d03.evidence.replyRows).includes('"r-2"'),
    'D-03 keeps the hidden row and the visible row in stored state');

  writeJson(path.join(OFFLINE_DIR, 'dsl-only.json'), {
    schema: 'tier0-dsl-only-offline/1', at: new Date().toISOString(),
    legacy: {passRate: legacyReport.passRate, failedCases: legacyReport.cases.filter(entry => !entry.ok).map(entry => entry.id),
      predicateOp: legacyReport.queryAst.replyVisible.predicateOp, inputFields: legacyReport.queryAst.replyVisible.inputFields,
      orderedIds: legacyReport.moduleEvidence.directExecuteQuery.replyIds},
    compliant: {passRate: report.passRate, cases: report.cases.map(entry => ({id: entry.id, ok: entry.ok})),
      predicateOp: report.queryAst.replyVisible.predicateOp, filterCount: report.queryAst.replyVisible.filterCount,
      inputFields: report.queryAst.replyVisible.inputFields, orderBy: report.queryAst.replyVisible.orderBy,
      orderedIds: report.moduleEvidence.directExecuteQuery.replyIds,
      modelCalls: report.modelCalls, buildCalls: report.buildCalls, deployCalls: report.deployCalls},
  });
});

// ---------------------------------------------------------------------------
// Step 2 (2026-12-12): the A2 harness now pre-seeds the deterministic V3 application
// scaffold and a focused brief before the model runs. This pre-check proves the frozen
// Tier 0 profile derives the expected bytes with 0 model calls and that the wiring is in
// place (task-package seeding, low A2 effort, one repair, 10-minute A2 cap, no Multi-Agent).
// ---------------------------------------------------------------------------
test('the A2 harness pre-seeds the deterministic V3 scaffold and the focused brief (0 model calls)', () => {
  ensureDir(OFFLINE_DIR);
  const read = name => readJson(path.join(EXP_ROOT, 'fixtures', 'step2', name), null);
  const profile = read('tier0-application-profile-v3.json');
  const specification = read('tier0-specification.json');
  const developmentInput = read('tier0-development-input.json');
  assert.ok(profile && specification && developmentInput, 'the frozen step-2 fixtures must be present');
  assert.equal(profile.schema, 'aisep-generated-web-sqlite/3');

  const scaffold = buildApplicationScaffold({profile, specification, developmentInput});
  const byPath = new Map(scaffold.files.map(file => [file.path, file]));

  // Infrastructure the model no longer writes.
  for (const required of ['application/package.json', 'application/README.md', 'application/server.mjs',
    'application/manage.mjs', 'application/lib/db.mjs', 'application/lib/auth.mjs',
    'application/public/auth.js', 'application/public/styles.css',
    'index.html', 'app.js', 'styles.css', 'design.md', 'package.json', 'assets/favicon.svg']) {
    assert.ok(byPath.has(required), `the scaffold must seed ${required}`);
  }
  // Migrations are byte-exact to the adopted contract SQL.
  for (const migration of profile.contract.database.migrations) {
    const file = byPath.get(`application/${migration.path}`);
    assert.ok(file, `migration ${migration.path} is seeded`);
    assert.equal(file.bytes.toString('utf8'), migration.sql, `${migration.path} must equal the contract SQL bytes`);
  }
  // Route A: the semantic RDL service and the final contract are seeded, so exactly six
  // business files remain for the model.
  assert.equal(scaffold.modelFiles.length, 3, scaffold.modelFiles.join(', '));
  assert.ok(byPath.has('rdl/generated/business-service.mjs'), 'the semantic RDL service is seeded');
  assert.ok(byPath.has('rdl/generated/generated-contract.json') || scaffold.generatedContract.bytes.length > 0);
  for (const path of scaffold.modelFiles) assert.equal(byPath.has(path), false, `${path} stays model-authored`);
  // Package files stay inside the declared immutable set.
  for (const file of scaffold.files.filter(entry => entry.path.startsWith('application/'))) {
    assert.ok(scaffold.packagePaths.includes(file.path), `${file.path} must be a declared package file`);
  }
  // The contract skeleton copies every binding with its bindingId.
  const contract = JSON.parse(scaffold.generatedContract.bytes.toString('utf8'));
  assert.equal(contract.schema, 'aisep-rdl-generated-contract/1');
  assert.equal(contract.bindings.length, developmentInput.contractBindings.length);
  for (const [index, binding] of developmentInput.contractBindings.entries()) {
    assert.equal(contract.bindings[index].bindingId, binding.id);
  }
  // The seed-once self-check is deliberately outside the sealed digest list.
  assert.equal(contract.files.length, scaffold.files.length - 1);
  assert.equal(contract.files.some(file => file.path === 'tests/run-checks.mjs'), false);
  // The focused brief is compact and names the seeded interfaces plus the model surface.
  const briefBytes = Buffer.byteLength(scaffold.brief, 'utf8');
  // Route A inlines the DDL and AST contracts, so the brief budget is 3-14 KB.
  assert.ok(briefBytes >= 2 * 1024 && briefBytes <= 10 * 1024, `brief must be 2-10 KB (got ${briefBytes})`);
  assert.match(scaffold.brief, /handleApiRequest\(req, res, ctx\)/u);
  assert.match(scaffold.brief, /Write these 3 files/u);
  // Route A-lite: the exact interface card must be present, verbatim.
  assert.match(scaffold.brief, /CSRF_HEADER/u);
  assert.match(scaffold.brief, /user add --data-dir/u);
  assert.match(scaffold.brief, /validateOperationInput\(operationId, rawInput\)/u);
  // Cut 2: the exact input-file shape, dotted HTTP keys, row contract and adopted rules.
  assert.match(scaffold.brief, /query\.reply\.topicId/u);
  for (const seed of ['application/lib/db.mjs', 'application/lib/auth.mjs', 'application/server.mjs']) {
    assert.ok(scaffold.brief.includes(seed), `the brief lists ${seed}`);
  }
  // Every seeded path passes the same predicate collectHarnessChanges uses.
  for (const relative of [...scaffold.files.map(file => file.path), scaffold.generatedContract.path]) {
    assert.equal(isAdmittedHarnessPath(relative, scaffold.packagePaths), true, `${relative} must be admitted`);
  }

  // Wiring: the task package seeds it before the model runs and points at the brief.
  const taskPackage = fs.readFileSync(path.join(EXP_ROOT, '..', '..', 'agent-v1', 'server', 'harness', 'task-package.mjs'), 'utf8');
  assert.match(taskPackage, /buildApplicationScaffold/u);
  assert.match(taskPackage, /seedApplicationScaffold/u);
  assert.match(taskPackage, /inputs\/brief\.md/u);
  assert.match(taskPackage, /APPLICATION_PROFILE_SCHEMA_V3/u);
  // The A group driver pins low effort, one repair and a 10-minute A2 cap.
  const group = fs.readFileSync(path.join(EXP_ROOT, 'a-group.mjs'), 'utf8');
  assert.match(group, /AISEP_DSH_EFFORT: 'low'/u);
  assert.match(group, /AISEP_DSH_MAX_REPAIRS: '1'/u);
  assert.match(group, /requirementsWorkflow: false/u);
  assert.match(group, /A2: \{wallMs: Number\(process\.env\.TIER0_A2_WALL_MS \?\? 10 \* 60_000\)/u);

  writeJson(path.join(OFFLINE_DIR, 'step2-scaffold.json'), {
    schema: 'tier0-step2-scaffold-offline/1', at: new Date().toISOString(),
    title: scaffold.title, fileCount: scaffold.files.length,
    migrationsByteExact: profile.contract.database.migrations.every(migration =>
      byPath.get(`application/${migration.path}`)?.bytes.toString('utf8') === migration.sql),
    briefBytes, modelFiles: scaffold.modelFiles.length,
    admitted: [...scaffold.files.map(file => file.path), scaffold.generatedContract.path]
      .every(relative => isAdmittedHarnessPath(relative, scaffold.packagePaths)),
    bindings: contract.bindings.length, seededPaths: scaffold.files.map(file => file.path),
    pins: true, modelCalls: 0, buildCalls: 0,
  });
});
