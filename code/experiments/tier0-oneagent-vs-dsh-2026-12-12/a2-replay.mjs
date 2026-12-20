// A2 replay: measure Stage A2 (and the B-01..B-04 acceptance) on a *real* live draft
// without spending another A1a round.
//
// Why this exists: Stage A1a is model-backed and stochastic. In this run the frozen Tier 0
// specification produced three consecutive A1a/`S2` outcomes that never reached Build
// (see the receipt's "执行轮次" section). The draft this replay uses is the working space of
// the second live round, which is real model output that the deterministic fast-confirm
// accepts; everything after that point (S2 seal → A2 Build/Checks/Deploy → acceptance) is
// the same code path `--group-a-only --fast-confirm` runs. No A1a call is made here.
import fs from 'node:fs';
import path from 'node:path';

import {startServer} from '../../agent-v1/server/index.mjs';
import {loadModelProviders, createModelRouter} from '../../agent-v1/server/model-providers.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {createSpaceRecord, readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';

import {StageBudget} from './lib/budget.mjs';
import {createBudgetedModelClient} from './lib/model.mjs';
import {AISEP_DATA, CODE_ROOT, assert, loadDotEnv, nowIso, portFree, readJson, writeJson} from './lib/util.mjs';
import {NARRATIVE_GATE, STAGE_LIMITS, runS2FastConfirm, runA2BuildDeploy} from './a-group.mjs';
import {buildAisepAdapter} from './aisep-adapter.mjs';
import {runAcceptance} from './accept.mjs';
import {collectSecrets} from './lib/util.mjs';

/**
 * @param {{recorder: object, sourceProjectDir: string, dataRoot: string, label?: string}} options
 * @returns {Promise<object>} the same shape the A-group result record uses
 */
export async function runA2Replay({recorder, sourceProjectDir, dataRoot, label = 'a2-replay'}) {
  const sourceSpace = readSpaceRecord(sourceProjectDir)?.space ?? null;
  assert(sourceSpace, `The source project has no installed working space: ${sourceProjectDir}`);
  const result = {group: 'A', label: 'AISEP One-Agent (A2 replay)', startedAt: nowIso(), finishedAt: null,
    fastConfirm: true, a2Replay: {sourceProjectDir: path.basename(sourceProjectDir), sourceRevision: sourceSpace.revision,
      sourceWorking: workingIdentity(sourceSpace)},
    stages: {}, ledger: {}, blocker: null, release: null, generation: null, deployment: null, usage: {}, app: null,
    modelSelection: null, multiAgentCalls: 0, notes: []};

  // The isolated entry binds port 0; the actual port is read from the bound address so a
  // leftover process from an earlier round can never stall or block this replay.
  fs.mkdirSync(dataRoot, {recursive: true});
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env,
    AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1', AISEP_DSH_EFFORT: 'low'};
  const registry = loadModelProviders(env);
  const config = {...resolveModelConfig(env), maxRetries: 0};
  const router = createModelRouter(registry, config);
  let active = new StageBudget({stage: 'setup', wallMs: 120_000, label: 'server/project setup', events: recorder});
  const modelClient = createBudgetedModelClient({router, budgetFor: () => active, events: recorder, requireEffort: 'low'});
  const selection = {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'};
  result.modelSelection = selection;

  let baseUrl = null;
  const http = async (pathname, {method = 'GET', body, timeoutMs} = {}) => {
    const remaining = active.remainingMs;
    if (!baseUrl) throw new Error('The isolated AISEP entry is not bound yet.');
    const response = await fetch(`${baseUrl}${pathname}`, {method, ...(body === undefined ? {} : {
      headers: {'Content-Type': 'application/json', Origin: baseUrl}, body: JSON.stringify(body)}),
    signal: AbortSignal.timeout(Math.max(1000, Math.min(timeoutMs ?? remaining, remaining)))});
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return {status: response.status, json, text};
  };

  let app = null;
  let server = null;
  try {
    server = await startServer({host: '127.0.0.1', port: 0, env, loadEnv: false, dataRoot,
      engine: 'v2', canonicalNarrative: true, narrativeGate: NARRATIVE_GATE, requirementsWorkflow: false,
      enableTitleGeneration: false, modelClient});
    baseUrl = server.baseUrl;
    assert(typeof baseUrl === 'string' && /^http:\/\/127\.0\.0\.1:\d+$/u.test(baseUrl), 'The isolated AISEP entry did not report its bound address.');
    recorder.record('a2_replay_server_started', {url: baseUrl, dataRoot});
    const created = await http('/api/projects', {method: 'POST', body: {title: 'Tier 0 A2 replay'}});
    assert(created.status === 200, `Project creation failed: ${created.status} ${created.text.slice(0, 400)}`);
    const projectId = created.json.project.id;
    const projectDir = server.store.projectDir(projectId);
    result.projectId = projectId;
    const set = await http(`/api/projects/${projectId}/model-selection`, {method: 'PUT', body: selection});
    assert(set.status === 200, `Model selection failed: ${set.status}`);
    // Install the real live draft as this project's working space, then release it with the
    // deterministic fast-confirm (0 LLM) exactly as --fast-confirm does.
    createSpaceRecord(projectDir, {...structuredClone(sourceSpace), events: []});
    const working = workingIdentity(readSpaceRecord(projectDir).space);
    active.finish('completed');
    result.usage.setup = active.summary();
    recorder.record('a2_replay_space_installed', {projectId, working});

    const s2 = new StageBudget({stage: 'S2', ...STAGE_LIMITS.S2, label: 'S2 deterministic direct release', events: recorder});
    active = s2;
    const s2out = await runS2FastConfirm({http, projectId, projectDir, working, recorder, budget: s2, stage: 'S2'});
    result.usage.s2 = s2.finish('completed');
    result.ledger.S2 = {...result.usage.s2, blocker: null, stageSummary: s2out.stageSummary};
    result.release = s2out.release;
    result.applicationProfile = s2out.applicationProfile ?? null;
    result.stages.s2FastConfirm = {status: 'completed', ...s2out.stageSummary};

    // Record the deterministic scaffold the harness will preseed for this exact release
    // (byte sizes only; the A2 attempt itself writes the files).
    try {
      const development = readJson(path.join(projectDir, 'development', 'development-input.json'), null);
      const versionsRoot = path.join(projectDir, 'dsl', 'requirement-space', 'requirements-release', 'versions');
      const versionFile = fs.existsSync(versionsRoot) ? fs.readdirSync(versionsRoot).sort().at(-1) : null;
      const released = versionFile ? readJson(path.join(versionsRoot, versionFile), null) : null;
      const specification = (released?.bundle ?? released)?.packageV4?.specification ?? null;
      if (development?.applicationProfile && specification?.model) {
        const {buildApplicationScaffold, scaffoldDigest} = await import('../../agent-v1/server/harness/application-scaffold-seeder.mjs');
        const scaffold = buildApplicationScaffold({profile: development.applicationProfile, specification,
          developmentInput: development});
        const contract = JSON.parse(scaffold.generatedContract.bytes.toString('utf8'));
        writeJson(path.join(dataRoot, '..', 'route-a-contract.json'), {
          schema: 'tier0-route-a-scaffold/1', at: nowIso(),
          seeded: {seededFiles: scaffold.files.length, serviceBytes: scaffold.files.find(file => file.path.endsWith('business-service.mjs'))?.bytes.length ?? null,
            contractFiles: contract.files.length, contractBytes: scaffold.generatedContract.bytes.length, bindings: contract.bindings.length, modelFiles: scaffold.modelFiles.length,
            briefBytes: Buffer.byteLength(scaffold.brief, 'utf8'), digest: scaffoldDigest(scaffold),
            seededPaths: scaffold.files.map(file => file.path)},
        });
      }
    } catch (error) {
      recorder.record('route_a_scaffold_record_failed', {message: String(error?.message ?? error)});
    }

    const a2 = new StageBudget({stage: 'A2', ...STAGE_LIMITS.A2, label: 'A2 native Build / Checks / Deploy', events: recorder});
    active = a2;
    const a2out = await runA2BuildDeploy({http, projectId, projectDir, recorder, budget: a2, stage: 'A2'});
    result.generation = a2out.generation;
    result.harness = a2out.harness;
    result.deployment = a2out.deployment;
    result.app = a2out.app;
    result.usage.a2 = a2.finish('completed');
    result.ledger.A2 = {...result.usage.a2, blocker: null, stageSummary: {
      runState: result.generation?.runState ?? null, attempts: result.harness?.attempts?.length ?? 0,
      model: result.generation?.model ?? null, reasoningEffort: result.generation?.reasoningEffort ?? null,
      publishedRevision: result.generation?.finalRun?.revision ?? null, deploymentUrl: result.deployment?.final?.url ?? null}};
    result.stages.a2 = {status: 'completed', url: result.deployment.final.url, model: result.generation.model,
      reasoningEffort: result.deployment.final ? result.generation.reasoningEffort : null};

    // B-01..B-04 on the deployed process (accept.mjs owns the cases).
    const adapter = await buildAisepAdapter({app: a2out.app, projectDir, projectId, recorder});
    const summary = await runAcceptance({adapter, recorder, evidenceDir: path.join(dataRoot, 'acceptance', 'A2-replay'),
      secrets: collectSecrets({...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env})});
    result.acceptance = {ok: true, summary};
    return result;
  } catch (error) {
    result.blocker = {stage: error?.stage ?? 'A2_REPLAY', code: error?.code ?? 'A2_REPLAY_ERROR',
      message: String(error?.message ?? error), at: nowIso()};
    recorder.record('a2_replay_blocked', result.blocker);
    return result;
  } finally {
    if (app) { try { await app.close(); } catch { /* best effort */ } }
    if (server) { try { await server.close(); } catch { /* best effort */ } }
    result.finishedAt = nowIso();
    result.serverOpen = false;
  }
}

export function writeReplayRecord({record, file}) {
  writeJson(file, record);
  return file;
}

export function readReplaySources({runDataRoot}) {
  const result = readJson(path.join(runDataRoot, 'dsl-result.json'), null);
  return result;
}
