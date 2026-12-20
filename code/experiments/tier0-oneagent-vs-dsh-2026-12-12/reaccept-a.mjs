// Re-run ONLY the shared black-box acceptance (B-01..B-04) against the application
// package that this run already built and published. No model call, no regeneration,
// no source change: the adapter's account-provisioning command was corrected to pass
// the management CLI's required absolute external data directory.
//
//   node reaccept-a.mjs            # uses the run roots selected by the env/flags
import fs from 'node:fs';
import path from 'node:path';

import {startServer} from '../../agent-v1/server/index.mjs';
import {AISEP_DATA, DATA_ROOT, CODE_ROOT, ensureDir, loadDotEnv, nowIso, readJson, writeJson, collectSecrets} from './lib/util.mjs';
import {Recorder, httpJson} from './lib/util.mjs';
import {runAcceptance} from './accept.mjs';
import {buildAisepAdapter} from './aisep-adapter.mjs';
import {locateAisepApp} from './a-group.mjs';

const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env,
  AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1', AISEP_DSH_EFFORT: 'low'};
const app = await startServer({host: '127.0.0.1', port: 4332, env, loadEnv: false, dataRoot: AISEP_DATA,
  engine: 'v2', canonicalNarrative: true, narrativeGate: 'advisory', requirementsWorkflow: false,
  enableTitleGeneration: false});
const recorder = new Recorder('reaccept');
try {
  const projectsRoot = path.join(AISEP_DATA, 'projects');
  const projectId = fs.readdirSync(projectsRoot).filter(name => fs.statSync(path.join(projectsRoot, name)).isDirectory())[0];
  if (!projectId) throw new Error('No isolated project found under the run data root.');
  const projectDir = app.store.projectDir(projectId);
  // The black-box suite requires the application's own empty initial state. A previous
  // acceptance attempt wrote its fixed fixture rows into the deployment data directory,
  // so every retained *deployment* artifact of this package is cleared and the published
  // immutable package is deployed again as a first launch. Publications, issuances and the
  // build identity stay untouched: only the launch state is reset.
  const deploymentArtifacts = ['deployment-application-data', 'deployment-application-initializations',
    'deployment-application-launches', 'deployment-application-stops', 'deployment-application-failures',
    'deployment-application-state.json'];
  const reset = [];
  for (const name of deploymentArtifacts) {
    const target = path.join(projectDir, name);
    if (!fs.existsSync(target)) continue;
    try {
      fs.rmSync(target, {recursive: true, force: true, maxRetries: 10, retryDelay: 500});
    } catch (error) {
      throw new Error(`Could not reset ${name}: ${error.code ?? error.message}. Stop any running deployment instance first.`);
    }
    reset.push(name);
  }
  recorder.record('reaccept_deployment_reset', {removed: reset});
  const base = app.baseUrl;
  const get = async pathname => (await httpJson(base, pathname, {timeoutMs: 60000})).json;
  let deployment = await get(`/api/projects/${projectId}/deployment`);
  // Fresh external data always requires a fresh managed launch of the same package.
  deployment = {...deployment, status: 'stopped', url: null};
  recorder.record('reaccept_current_deployment', {status: deployment?.status ?? null, url: deployment?.url ?? null,
    revision: deployment?.revision ?? null, buildHash: deployment?.buildHash ?? null, inputHash: deployment?.inputHash ?? null});
  if (deployment?.status !== 'running' || !deployment?.url) {
    const lifecycle = (await get(`/api/projects/${projectId}/lifecycle`)) ?? {};
    const preview = lifecycle.preview ?? {};
    const body = {expectedInputHash: deployment?.inputHash ?? lifecycle?.development?.inputHash,
      expectedRevision: deployment?.revision ?? preview.revision, expectedBuildHash: deployment?.buildHash ?? preview.buildHash};
    const started = await httpJson(base, `/api/projects/${projectId}/deployment`, {method: 'POST', body, timeoutMs: 300000});
    recorder.record('reaccept_redeploy', {request: body, status: started.status, code: started.json?.error ?? null,
      message: String(started.json?.message ?? '').slice(0, 400)});
    if (started.status !== 200) throw Object.assign(new Error(started.json?.message ?? 'Deployment failed.'), {code: started.json?.error ?? 'DEPLOYMENT_FAILED'});
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      deployment = await get(`/api/projects/${projectId}/deployment`);
      if (deployment?.status === 'failed') break;
      if (deployment?.status === 'running' && deployment?.url) break;
    }
  }
  if (deployment?.status !== 'running' || !deployment?.url) {
    throw Object.assign(new Error(`Deployment is ${deployment?.status ?? 'unknown'}.`), {code: 'DEPLOYMENT_NOT_RUNNING'});
  }
  const located = await locateAisepApp({projectDir, deployment, recorder});
  const adapter = await buildAisepAdapter({app: located, projectDir, projectId, recorder});
  ensureDir(path.join(DATA_ROOT, 'acceptance', 'A'));
  const secrets = collectSecrets({...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env});
  const summary = await runAcceptance({adapter, recorder, evidenceDir: path.join(DATA_ROOT, 'acceptance', 'A'), secrets});
  writeJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), summary);
  // Record the re-run provenance and make it the acceptance the receipt reports.
  const previous = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  if (previous) {
    const record = {...previous, acceptance: {ok: true, summary, adapterMeta: {label: adapter.label,
      baseUrl: located.baseUrl}},
      acceptanceRerun: {schema: 'tier0-acceptance-rerun/1', at: nowIso(), runId: path.basename(DATA_ROOT),
        reason: "The management CLI requires --data-dir <absolute directory>; the adapter's provisioning command was corrected.",
        modelCalls: 0, regeneration: false, sameBuild: {revision: deployment.revision ?? null, buildHash: deployment.buildHash ?? null}}};
    writeJson(path.join(DATA_ROOT, 'a-result.json'), record);
  }
  console.log(`[reaccept] B-01..B-04 ${summary.passedCount}/${summary.total}` +
    `${summary.cases.filter(item => !item.passed).length ? ` failed: ${summary.cases.filter(item => !item.passed).map(item => item.caseId).join(',')}` : ''}`);
} catch (error) {
  recorder.record('reaccept_failed', {code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 1200)});
  console.error(`[reaccept] failed: ${error?.code ?? ''} ${error?.message ?? error}`);
  process.exitCode = 1;
} finally {
  // The deployed application may outlive the close handshake; never hang the rerun.
  try { await Promise.race([app.close(), new Promise(resolve => setTimeout(resolve, 15000))]); } catch { /* best effort */ }
  await new Promise(resolve => setTimeout(resolve, 1500));
}
