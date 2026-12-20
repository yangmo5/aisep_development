// Probe: rebuild the V1 runtime revision with zero model calls by seeding the
// deterministic application scaffold from the freshly sealed V1 release and then
// restoring the three model-authored files from the retained rev_001 bytes.
import fs from 'node:fs';
import path from 'node:path';

import {startServer} from '../../agent-v1/server/index.mjs';
import {createSpaceRecord, readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {readSpaceDevelopmentSource} from '../../agent-v1/server/requirements/space/development-handoff.mjs';
import {buildCandidates} from '../../agent-v1/server/requirements/space/materialize.mjs';
import {candidateSpecification} from '../../agent-v1/server/requirements/space/projectors.mjs';
import {chooseWorkingCandidate} from '../../agent-v1/server/requirements/space/hci/projection.mjs';
import {buildApplicationScaffold, seedApplicationScaffold, MODEL_AUTHORED_FILES} from
  '../../agent-v1/server/harness/application-scaffold-seeder.mjs';
import {WorkspaceService} from '../../agent-v1/server/engine2/workspace.mjs';
import {buildRdlPlanMarkdown, writePlan} from '../../agent-v1/server/engine2/plan.mjs';
import {loadDotEnv} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {readDevelopmentInput} from './lib/app-client.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const GROUP_A = path.join(WORK_ROOT, 'group-a');
const DATA_ROOT = path.join(WORK_ROOT, 'host-scaffold');

function atomicText(file, bytes) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, bytes);
}

async function main() {
  process.env.CHROME_PATH ??= 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  fs.rmSync(DATA_ROOT, {recursive: true, force: true});
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env};
  const modelClient = {defaultSelection: {}, chat: async () => { throw new Error('no model in scaffold probe'); }};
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
  try {
    const created = await http('/api/projects', {method: 'POST', body: {title: 'V1 scaffold host'}});
    const projectId = created.json.project.id, projectDir = server.store.projectDir(projectId);
    await http(`/api/projects/${projectId}/model-selection`, {method: 'PUT',
      body: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'}});
    const v1 = structuredClone(readSpaceRecord(GROUP_A).space);
    createSpaceRecord(projectDir, {...v1, events: []});
    const working = workingIdentity(readSpaceRecord(projectDir).space);
    const release = await http(`/api/projects/${projectId}/requirement-space/releases`, {method: 'POST', body: {
      action: 'fast-confirm', requestId: 'scaffold.v1.release', workingRevision: working.revision,
      workingHash: working.hash, confirmed: true, includeApplicationEnvironment: false}});
    console.log('release', release.status, release.json?.ok, release.json?.error ?? '');
    if (!release.json?.ok) { console.log(String(release.text).slice(0, 400)); return; }
    const source = readSpaceDevelopmentSource(projectDir, {baselineId: release.json.baselineId,
      releaseHash: release.json.releaseHash});
    const development = readDevelopmentInput(projectDir);
    const compiled = readSpaceRecord(projectDir).space;
    const candidate = chooseWorkingCandidate(buildCandidates(compiled), compiled);
    const scaffold = buildApplicationScaffold({profile: development.profile,
      specification: candidateSpecification(candidate).specification, developmentInput: development.input});
    console.log('scaffold files', scaffold.files.length);
    const workspaceDir = path.join(projectDir, 'workspace');
    const seeded = seedApplicationScaffold({workspaceDir, scaffold,
      seedFile: (root, relative, bytes) => atomicText(path.join(root, ...relative.split('/')), bytes)});
    console.log('seeded', JSON.stringify({seeded: seeded.seeded.length, refreshed: seeded.refreshed.length,
      skipped: seeded.skipped.length}));
    // Restore the three model-authored business files from the retained revision bytes.
    const retained = path.join(GROUP_A, 'revisions', 'rev_001');
    for (const relative of MODEL_AUTHORED_FILES) {
      const sourceFile = path.join(retained, ...relative.split('/'));
      if (!fs.existsSync(sourceFile)) { console.log('MISSING model file', relative); continue; }
      fs.copyFileSync(sourceFile, path.join(workspaceDir, ...relative.split('/')));
    }
    // PLAN.md is also deterministic: derive it from the current development input.
    const projectMeta = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'));
    writePlan(projectDir, buildRdlPlanMarkdown(projectDir, projectMeta));
    const workspace = new WorkspaceService({store: server.store});
    const snapshot = workspace.snapshot(projectId);
    console.log('snapshot', JSON.stringify(snapshot));
    const project = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'));
    fs.writeFileSync(path.join(projectDir, 'project.json'), JSON.stringify({...project,
      previewRevision: snapshot.revision, previewBuildHash: snapshot.buildHash}, null, 2) + '\n');
    const checks = await http(`/api/projects/${projectId}/hard-checks`, {method: 'POST', body: {}});
    const report = checks.json?.report ?? null;
    console.log('hard-checks', checks.status, checks.json?.ok, report ? JSON.stringify(
      report.checks.filter(check => check.level === 'fail').map(check => [check.id, check.code ?? null])) : checks.text.slice(0, 300));
    const delivery = (report?.checks ?? []).find(check => check.id === 'application-delivery');
    console.log('delivery', JSON.stringify(delivery ?? null).slice(0, 400));
  } finally {
    await server.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
