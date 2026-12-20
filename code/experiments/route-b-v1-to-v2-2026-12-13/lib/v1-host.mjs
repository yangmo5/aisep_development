// Rebuild a legal V1 runtime host with zero language-model calls: install the
// frozen V1 Space, seal it deterministically, attest the exact published rev_001
// bytes through the normal delivery verifier, deploy, seed the V1 business data
// and stop the process tree so the retained continuation evidence is complete.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

import {startServer} from '../../../agent-v1/server/index.mjs';
import {createSpaceRecord, readSpaceRecord} from '../../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../../agent-v1/server/requirements/space/hci/governance.mjs';
import {readSpaceDevelopmentSource} from '../../../agent-v1/server/requirements/space/development-handoff.mjs';
import {buildCandidates} from '../../../agent-v1/server/requirements/space/materialize.mjs';
import {candidateSpecification} from '../../../agent-v1/server/requirements/space/projectors.mjs';
import {chooseWorkingCandidate} from '../../../agent-v1/server/requirements/space/hci/projection.mjs';
import {buildApplicationScaffold, seedApplicationScaffold, MODEL_AUTHORED_FILES} from
  '../../../agent-v1/server/harness/application-scaffold-seeder.mjs';
import {WorkspaceService} from '../../../agent-v1/server/engine2/workspace.mjs';
import {buildRdlPlanMarkdown, writePlan} from '../../../agent-v1/server/engine2/plan.mjs';
import {createAppClient, readDevelopmentInput} from './app-client.mjs';

export const V1_SEED = Object.freeze({
  member: {username: 'alice', password: 'alice-v1-passphrase'},
  moderator: {username: 'mona', password: 'mona-v1-passphrase'},
  topics: [
    {topicId: 't-1', title: 'Welcome to the forum', body: 'Introduce yourself here.', authorName: 'Alice'},
    {topicId: 't-2', title: 'Forum rules', body: 'Be civil and stay on topic.', authorName: 'Alice'},
  ],
  replies: [
    {replyId: 'r-1', topicId: 't-1', body: 'This reply will be hidden by a moderator.', authorName: 'Alice'},
    {replyId: 'r-2', topicId: 't-1', body: 'First visible reply.', authorName: 'Alice'},
    // The Group B baseline keeps all three replies on t-1 so both groups expose the
    // same V1 continuity facts: visible [r-2, r-3] and hidden r-1.
    {replyId: 'r-3', topicId: 't-1', body: 'Second visible reply.', authorName: 'Alice'},
  ],
  hiddenReplyId: 'r-1',
});

const now = () => new Date().toISOString();
const assert = (condition, message, code = 'V1_HOST_FAILED') => {
  if (!condition) throw Object.assign(new Error(message), {code});
};

export function copyTree(source, destination) {
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.cpSync(source, destination, {recursive: true, force: true});
  return destination;
}

export function revisionMeta(projectDir, revision) {
  const file = path.join(projectDir, 'revisions', revision, 'meta.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function writeProject(projectDir, mutate) {
  const file = path.join(projectDir, 'project.json');
  const project = JSON.parse(fs.readFileSync(file, 'utf8'));
  const next = mutate(project) ?? project;
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  return next;
}

function runManage(applicationDir, args) {
  const result = spawnSync(process.execPath, [path.join(applicationDir, 'manage.mjs'), ...args],
    {cwd: applicationDir, encoding: 'utf8', timeout: 60_000});
  assert(result.status === 0, `manage.mjs ${args.join(' ')} failed: ${(result.stderr ?? '').slice(0, 400)}`,
    'V1_HOST_MANAGE_FAILED');
  return result.stdout;
}

/** Map declared contract input field IDs onto the seed values by their leaf name. */
export function inputFor(operation, values) {
  const schema = operation?.requestSchema ?? {};
  const keys = schema.required ?? Object.keys(schema.properties ?? {});
  const out = {};
  for (const key of keys) {
    const leaf = String(key).split('.').pop().toLowerCase();
    const name = Object.keys(values).find(candidate => candidate.toLowerCase() === leaf);
    if (name === undefined) {
      throw Object.assign(new Error(`The application contract requires ${key}, which the seed does not declare.`),
        {code: 'V1_HOST_CONTRACT_DRIFT'});
    }
    out[key] = values[name];
  }
  return out;
}

export function createHttp(baseUrl) {
  return async (pathname, {method = 'GET', body, timeoutMs = 120_000} = {}) => {
    const response = await fetch(baseUrl + pathname, {method,
      ...(body === undefined ? {} : {headers: {'Content-Type': 'application/json', Origin: baseUrl}, body: JSON.stringify(body)}),
      signal: AbortSignal.timeout(timeoutMs)});
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
    return {status: response.status, json, text};
  };
}

/** Collapse the identical fact the later deployment continuation re-validates. */
export function databaseSummary(app) {
  const files = fs.existsSync(app.dataDirectory) ? fs.readdirSync(app.dataDirectory) : [];
  const sqlite = files.filter(name => /\.sqlite$/u.test(name));
  return {dataDirectory: app.dataDirectory, files, sqlite};
}

export async function seedV1Application(app, record) {
  const client = createAppClient({baseUrl: app.baseUrl, contract: app.contract, label: 'v1-app'});
  const applicationDir = path.join(app.packageDirectory, 'application');
  const manage = (username, password, role) => runManage(applicationDir,
    ['user', 'add', '--data-dir', app.dataDirectory, '--username', username, '--password', password, '--roles', role]);
  manage(V1_SEED.member.username, V1_SEED.member.password, 'role.member');
  manage(V1_SEED.moderator.username, V1_SEED.moderator.password, 'role.moderator');
  record('v1_host_accounts_seeded');
  const created = [];
  await client.login(V1_SEED.member.username, V1_SEED.member.password);
  for (const topic of V1_SEED.topics) {
    const result = await client.command('action.topic.create', inputFor(client.contract.http.operations
      .find(item => /(?:^|[.-])topic[.-]create$/u.test(item.operationId) || item.operationId === 'action.topic.create'),
    {...topic, ...(topic.locked === undefined ? {} : {locked: topic.locked})}));
    assert(result.status === 200, `V1 topic ${topic.topicId} was not created: ${result.status} ${result.text.slice(0, 200)}`,
      'V1_HOST_SEED_FAILED');
    created.push(topic.topicId);
  }
  for (const reply of V1_SEED.replies) {
    const result = await client.command('action.reply.post', inputFor(client.contract.http.operations
      .find(item => item.operationId === 'action.reply.post'), reply));
    assert(result.status === 200, `V1 reply ${reply.replyId} was not created: ${result.status} ${result.text.slice(0, 200)}`,
      'V1_HOST_SEED_FAILED');
  }
  client.reset();
  await client.login(V1_SEED.moderator.username, V1_SEED.moderator.password);
  const hidden = await client.command('action.reply.hide', inputFor(client.contract.http.operations
    .find(item => item.operationId === 'action.reply.hide'), {replyId: V1_SEED.hiddenReplyId}));
  assert(hidden.status === 200, `V1 hide of ${V1_SEED.hiddenReplyId} failed: ${hidden.status} ${hidden.text.slice(0, 200)}`,
    'V1_HOST_SEED_FAILED');
  record('v1_host_business_data_seeded', {topics: created.length, replies: V1_SEED.replies.length});
  return {topics: created, replies: V1_SEED.replies.map(item => item.replyId), hidden: V1_SEED.hiddenReplyId};
}

/**
 * Build and verify the V1 host inside its own isolated data root. Returns the
 * project identity plus every retained receipt the V2 continuation depends on.
 */
/**
 * Create the isolated project that carries the frozen V1 Space. Gate 2 needs only
 * this legal native base; deploying a V1 runtime additionally requires re-attesting
 * the historical revision under the current implementation manifest.
 */
export async function prepareEvolutionHost({dataRoot, v1Space, env, modelClient, record = () => {}}) {
  fs.mkdirSync(dataRoot, {recursive: true});
  const server = await startServer({host: '127.0.0.1', port: 0, env, loadEnv: false, dataRoot, engine: 'v2',
    canonicalNarrative: true, narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient});
  const http = createHttp(server.baseUrl);
  const created = await http('/api/projects', {method: 'POST', body: {title: 'Route B V1 evolution host'}});
  assert(created.status === 200, `Project creation failed: ${created.status} ${created.text.slice(0, 200)}`);
  const projectId = created.json.project.id, projectDir = server.store.projectDir(projectId);
  const selected = await http(`/api/projects/${projectId}/model-selection`, {method: 'PUT',
    body: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'}});
  assert(selected.status === 200, `Model selection failed: ${selected.status}`);
  createSpaceRecord(projectDir, {...structuredClone(v1Space), events: []});
  const space = readSpaceRecord(projectDir).space;
  const working = workingIdentity(space);
  record('evolution_host_ready', {projectId, revision: space.revision});
  return {server, http, projectId, projectDir, baseUrl: server.baseUrl,
    base: {revision: space.revision, hash: working.hash,
      entities: (space.base?.model?.entities ?? []).length, actions: (space.base?.model?.actions ?? []).length}};
}

export async function buildV1Host({dataRoot, v1Space, sourceProjectDir, env, modelClient, record = () => {}}) {
  const result = {schema: 'route-b-v1-host/1', at: now(), dataRoot, projectId: null, server: null,
    release: null, revision: null, checks: null, deployment: null, seed: null, stop: null, initialization: null,
    scaffold: null, blocker: null};
  let server = null, projectDir = null;
  try {
    server = await startServer({host: '127.0.0.1', port: 0, env, loadEnv: false, dataRoot, engine: 'v2',
      canonicalNarrative: true, narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient});
    result.server = server.baseUrl;
    const http = createHttp(server.baseUrl);
    const created = await http('/api/projects', {method: 'POST', body: {title: 'Route B V1 host'}});
    assert(created.status === 200, `Project creation failed: ${created.status} ${created.text.slice(0, 200)}`);
    const projectId = created.json.project.id;
    result.projectId = projectId;
    projectDir = server.store.projectDir(projectId);
    const selection = {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'};
    const selected = await http(`/api/projects/${projectId}/model-selection`, {method: 'PUT', body: selection});
    assert(selected.status === 200, `Model selection failed: ${selected.status}`);
    // 1. Install the frozen V1 Space and seal it deterministically under the
    //    current implementation manifest. Zero model calls.
    createSpaceRecord(projectDir, {...structuredClone(v1Space), events: []});
    const v1 = readSpaceRecord(projectDir).space;
    const working = workingIdentity(v1);
    result.v1 = {revision: v1.revision, hash: working.hash, entities: (v1.base?.model?.entities ?? []).length,
      actions: (v1.base?.model?.actions ?? []).length};
    const release = await http(`/api/projects/${projectId}/requirement-space/releases`, {method: 'POST', body: {
      action: 'fast-confirm', requestId: 'route-b.v1.host.release', workingRevision: working.revision,
      workingHash: working.hash, confirmed: true, includeApplicationEnvironment: false}});
    assert(release.status === 200 && release.json?.ok,
      `V1 fast-confirm failed: ${release.status} ${String(release.text).slice(0, 300)}`, 'V1_HOST_RELEASE_FAILED');
    result.release = {baselineId: release.json.baselineId, releaseHash: release.json.releaseHash,
      inputHash: release.json.inputHash ?? readDevelopmentInput(projectDir)?.input?.inputHash ?? null};
    record('v1_host_release_sealed', {releaseHash: result.release.releaseHash});

    // 2. Seed the deterministic application scaffold, then restore the three
    //    model-authored business files from the retained rev_001 bytes. The
    //    platform-derived files follow the freshly sealed release, so the package
    //    is coherent under the current implementation manifest.
    const development = readDevelopmentInput(projectDir);
    assert(development, 'The V1 release wrote no development input.', 'V1_HOST_RELEASE_FAILED');
    readSpaceDevelopmentSource(projectDir, {baselineId: result.release.baselineId,
      releaseHash: result.release.releaseHash});
    const compiled = readSpaceRecord(projectDir).space;
    const candidate = chooseWorkingCandidate(buildCandidates(compiled), compiled);
    const generated = buildApplicationScaffold({profile: development.profile,
      specification: candidateSpecification(candidate).specification, developmentInput: development.input});
    const workspaceDir = path.join(projectDir, 'workspace');
    const seeded = seedApplicationScaffold({workspaceDir, scaffold: generated,
      seedFile: (root, relative, bytes) => {
        const target = path.join(root, ...relative.split('/'));
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, bytes);
      }});
    const sourceRevision = path.join(sourceProjectDir, 'revisions', 'rev_001');
    assert(fs.existsSync(sourceRevision), 'The retained V1 rev_001 source bytes are missing.', 'V1_HOST_SOURCE_MISSING');
    for (const relative of MODEL_AUTHORED_FILES) {
      const retainedFile = path.join(sourceRevision, ...relative.split('/'));
      assert(fs.existsSync(retainedFile), `The retained V1 business file ${relative} is missing.`, 'V1_HOST_SOURCE_MISSING');
      fs.copyFileSync(retainedFile, path.join(workspaceDir, ...relative.split('/')));
    }
    writePlan(projectDir, buildRdlPlanMarkdown(projectDir, JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'))));
    result.scaffold = {files: generated.files.length, seeded: seeded.seeded.length, refreshed: seeded.refreshed.length,
      modelAuthored: [...MODEL_AUTHORED_FILES]};
    const snapshot = new WorkspaceService({store: server.store}).snapshot(projectId);
    writeProject(projectDir, project => ({...project, previewRevision: snapshot.revision,
      previewBuildHash: snapshot.buildHash, stage: 'P1.1', engine: 'v2'}));
    result.revision = {revision: snapshot.revision, buildHash: snapshot.buildHash};
    record('v1_host_scaffold_published', {revision: snapshot.revision});

    // 3. Run the ordinary hard-check pipeline so the delivery verifier attests
    //    these exact bytes for this project (no signature is fabricated).
    const checks = await http(`/api/projects/${projectId}/hard-checks`, {method: 'POST', body: {}, timeoutMs: 600_000});
    const delivery = (checks.json?.report?.checks ?? []).find(check => check.id === 'application-delivery') ?? null;
    result.checks = {status: checks.status, ok: checks.json?.ok === true, error: checks.json?.error ?? null,
      message: String(checks.json?.message ?? checks.text ?? '').slice(0, 800),
      failures: (checks.json?.report?.checks ?? []).filter(check => check.level === 'fail').map(check => check.id),
      delivery: delivery ? {level: delivery.level, code: delivery.code ?? null, message: delivery.message} : null};
    assert(result.checks.ok === true && delivery?.level === 'pass',
      `V1 hard checks did not certify the imported revision: ${JSON.stringify(result.checks).slice(0, 500)}`,
      'V1_HOST_CHECKS_FAILED');
    record('v1_host_revision_attested', {buildHash: result.revision.buildHash});

    // 4. Deploy rev_001 and read the exact storage binding it commits to.
    const deployment = await http(`/api/projects/${projectId}/deployment`, {method: 'POST', body: {
      expectedInputHash: result.release.inputHash, expectedRevision: result.revision.revision,
      expectedBuildHash: result.revision.buildHash},
    timeoutMs: 300_000});
    assert(deployment.status === 200 && deployment.json?.status === 'running' && deployment.json.url,
      `V1 deployment failed: ${deployment.status} ${String(deployment.text).slice(0, 400)}`, 'V1_HOST_DEPLOY_FAILED');
    const state = JSON.parse(fs.readFileSync(path.join(projectDir, 'deployment-application-state.json'), 'utf8'));
    const profile = readDevelopmentInput(projectDir)?.profile ?? null;
    assert(profile, 'The V1 development input has no application profile.', 'V1_HOST_PROFILE_MISSING');
    const dataDirectory = state.dataDirectory ?? path.join(projectDir, 'deployment-application-data', profile.profileHash);
    const databaseFile = profile.contract?.database?.file ?? 'application.sqlite';
    const app = {baseUrl: deployment.json.url, contract: profile.contract, dataDirectory,
      packageDirectory: path.join(projectDir, 'revisions', result.revision.revision),
      dbPath: path.join(dataDirectory, databaseFile), profile};
    result.deployment = {status: deployment.json.status, url: deployment.json.url, revision: deployment.json.revision,
      buildHash: deployment.json.buildHash, dataDirectory, dbPath: app.dbPath, profileHash: profile.profileHash,
      storage: {engine: profile.contract.database.engine, file: profile.contract.database.file,
        schemaSql: profile.contract.database.schemaSql, migrations: profile.contract.database.migrations}};
    result.seed = await seedV1Application(app, record);
    result.health = {status: (await http('/health')).status};
    result.stop = {operationId: state.operationId};
  } catch (error) {
    result.blocker = {code: error?.code ?? 'V1_HOST_FAILED', message: String(error?.message ?? error).slice(0, 800)};
  } finally {
    try { if (server) await server.close(); } catch { /* best effort */ }
  }
  // 5. A graceful close writes the retained stop receipt the continuation needs.
  if (projectDir) {
    try {
      const stopDir = path.join(projectDir, 'deployment-application-stops');
      for (const file of fs.existsSync(stopDir) ? fs.readdirSync(stopDir) : []) {
        const receipt = JSON.parse(fs.readFileSync(path.join(stopDir, file), 'utf8'));
        if (receipt.terminationConfirmed !== true) continue;
        result.stop = {operationId: receipt.operationId ?? result.stop?.operationId,
          terminationConfirmed: true, treeTerminationConfirmed: receipt.treeTerminationConfirmed === true,
          exitCode: receipt.exitCode ?? null, receipt: file};
      }
      const initDir = path.join(projectDir, 'deployment-application-initializations');
      result.initialization = {files: fs.existsSync(initDir) ? fs.readdirSync(initDir) : []};
      result.provisioning = {stopConfirmed: result.stop?.terminationConfirmed === true,
        initializationFiles: result.initialization.files.length};
      assert(result.provisioning.stopConfirmed === true && result.initialization.files.length > 0,
        'The retained V1 stop receipt or initialization receipt is incomplete.', 'V1_HOST_RECEIPT_INCOMPLETE');
    } catch (error) {
      result.blocker = result.blocker ?? {code: error?.code ?? 'V1_HOST_RECEIPT_FAILED',
        message: String(error?.message ?? error).slice(0, 400)};
    }
  }
  return result;
}
