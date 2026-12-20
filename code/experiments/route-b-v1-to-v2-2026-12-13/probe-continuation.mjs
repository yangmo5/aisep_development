// Continuation probe: prove DEPLOYMENT_CONTINUATION with zero model calls by
// publishing a second revision that differs from V1 only by a label, so its
// package differs (new release/profile) while the SQLite storage contract is
// identical. It exercises exactly the predecessor-ancestry, stop-receipt and
// same-data-directory path that the real V2 deployment will use.
import fs from 'node:fs';
import path from 'node:path';

import {startServer} from '../../agent-v1/server/index.mjs';
import {mutateSpaceRecord, readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {buildCandidates} from '../../agent-v1/server/requirements/space/materialize.mjs';
import {candidateSpecification} from '../../agent-v1/server/requirements/space/projectors.mjs';
import {chooseWorkingCandidate} from '../../agent-v1/server/requirements/space/hci/projection.mjs';
import {buildApplicationScaffold, seedApplicationScaffold, MODEL_AUTHORED_FILES} from
  '../../agent-v1/server/harness/application-scaffold-seeder.mjs';
import {WorkspaceService} from '../../agent-v1/server/engine2/workspace.mjs';
import {buildRdlPlanMarkdown, writePlan} from '../../agent-v1/server/engine2/plan.mjs';
import {loadDotEnv, nowIso, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {readDatabase} from './lib/blackbox.mjs';
import {readDevelopmentInput} from './lib/app-client.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const DATA_ROOT = path.join(WORK_ROOT, 'v1-host');
const GROUP_A = path.join(WORK_ROOT, 'group-a');

async function main() {
  process.env.CHROME_PATH ??= 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const host = JSON.parse(fs.readFileSync(path.join(DATA_ROOT, 'v1-host-result.json'), 'utf8'));
  if (host.blocker) throw new Error('The V1 host is not ready: ' + JSON.stringify(host.blocker));
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env};
  const modelClient = {defaultSelection: {}, chat: async () => { throw new Error('continuation probe needs no model'); }};
  const server = await startServer({host: '127.0.0.1', port: 0, env, loadEnv: false, dataRoot: DATA_ROOT, engine: 'v2',
    canonicalNarrative: true, narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient});
  const http = async (pathname, {method = 'GET', body} = {}) => {
    const response = await fetch(server.baseUrl + pathname, {method,
      ...(body === undefined ? {} : {headers: {'Content-Type': 'application/json', Origin: server.baseUrl},
        body: JSON.stringify(body)}), signal: AbortSignal.timeout(600_000)});
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
    return {status: response.status, json, text};
  };
  const record = {schema: 'route-b-continuation-probe/1', at: nowIso(), modelCalls: 0, blocker: null};
  try {
    const projectId = host.projectId, projectDir = server.store.projectDir(projectId);
    // 1. A label-only change: new specification identity, identical storage contract.
    const before = readSpaceRecord(projectDir).space;
    const saved = mutateSpaceRecord(projectDir, {expectedRevision: before.revision}, space => {
      const action = space.base.model.actions.find(item => item.id === 'action.topic.create');
      action.name = `${action.name} (continuation probe)`;
      return space;
    });
    const working = workingIdentity(saved.space);
    record.changed = {revision: working.revision, hash: working.hash};
    const release = await http(`/api/projects/${projectId}/requirement-space/releases`, {method: 'POST', body: {
      action: 'fast-confirm', requestId: 'route-b.continuation.release', workingRevision: working.revision,
      workingHash: working.hash, confirmed: true, includeApplicationEnvironment: false}});
    if (!release.json?.ok) throw Object.assign(new Error(`Continuation release failed: ${release.status} ${String(release.text).slice(0, 300)}`),
      {code: 'CONTINUATION_RELEASE_FAILED'});
    record.release = {baselineId: release.json.baselineId, releaseHash: release.json.releaseHash,
      inputHash: release.json.inputHash ?? readDevelopmentInput(projectDir)?.input?.inputHash ?? null};
    // 2. Fresh deterministic package for the new specification.
    const development = readDevelopmentInput(projectDir);
    const compiled = readSpaceRecord(projectDir).space;
    const candidate = chooseWorkingCandidate(buildCandidates(compiled), compiled);
    const scaffold = buildApplicationScaffold({profile: development.profile,
      specification: candidateSpecification(candidate).specification, developmentInput: development.input});
    const workspaceDir = path.join(projectDir, 'workspace');
    fs.rmSync(workspaceDir, {recursive: true, force: true});
    seedApplicationScaffold({workspaceDir, scaffold,
      seedFile: (root, relative, bytes) => {
        const target = path.join(root, ...relative.split('/'));
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, bytes);
      }});
    for (const relative of MODEL_AUTHORED_FILES) {
      fs.copyFileSync(path.join(GROUP_A, 'revisions', 'rev_001', ...relative.split('/')),
        path.join(workspaceDir, ...relative.split('/')));
    }
    writePlan(projectDir, buildRdlPlanMarkdown(projectDir,
      JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'))));
    const snapshot = new WorkspaceService({store: server.store}).snapshot(projectId);
    const projectFile = path.join(projectDir, 'project.json');
    const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
    fs.writeFileSync(projectFile, JSON.stringify({...project, previewRevision: snapshot.revision,
      previewBuildHash: snapshot.buildHash}, null, 2) + '\n');
    record.revision = snapshot;
    const checks = await http(`/api/projects/${projectId}/hard-checks`, {method: 'POST', body: {}});
    record.checks = {status: checks.status, ok: checks.json?.ok === true,
      failures: (checks.json?.report?.checks ?? []).filter(check => check.level === 'fail').map(check => [check.id, check.code ?? null]),
      delivery: (checks.json?.report?.checks ?? []).find(check => check.id === 'application-delivery')?.level ?? null};
    // 3. Deploy the successor: it must continue the retained predecessor data directory.
    const deployment = await http(`/api/projects/${projectId}/deployment`, {method: 'POST', body: {
      expectedInputHash: record.release.inputHash, expectedRevision: snapshot.revision,
      expectedBuildHash: snapshot.buildHash}});
    record.deployment = {status: deployment.status, json: deployment.json?.status ?? null,
      error: deployment.json?.error ?? null, message: String(deployment.json?.message ?? '').slice(0, 300),
      url: deployment.json?.url ?? null};
    if (deployment.json?.status !== 'running') {
      throw Object.assign(new Error(`Continuation deployment failed: ${deployment.status} ${String(deployment.text).slice(0, 400)}`),
        {code: 'CONTINUATION_DEPLOY_FAILED'});
    }
    const state = JSON.parse(fs.readFileSync(path.join(projectDir, 'deployment-application-state.json'), 'utf8'));
    const rows = readDatabase(host.deployment.dbPath);
    record.continuation = {
      sameDatabaseFile: state.dataDirectory === host.deployment.dataDirectory,
      dataDirectory: state.dataDirectory,
      predecessorDataDirectory: host.deployment.dataDirectory,
      topics: rows.topics.map(row => row.topicId),
      replies: rows.replies.map(row => row.replyId),
      initializationFiles: fs.readdirSync(path.join(projectDir, 'deployment-application-initializations')),
    };
  } catch (error) {
    record.blocker = {code: error?.code ?? 'CONTINUATION_PROBE_FAILED', message: String(error?.message ?? error).slice(0, 800)};
  } finally {
    try { await server.close(); } catch { /* best effort */ }
  }
  writeJson(path.join(WORK_ROOT, 'gate3', 'continuation-probe.json'), record);
  console.log(JSON.stringify(record, null, 2));
}

main().catch(error => { console.error(error); process.exit(1); });
