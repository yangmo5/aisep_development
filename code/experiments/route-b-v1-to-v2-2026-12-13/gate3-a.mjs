// Group A black-box acceptance harness. It deploys the retained V1 revision of the
// 0-LLM host, runs the shared V2-00..V2-04 suite over the real application
// transport and, with `--dry`, proves the suite discriminates V1 from V2 without
// spending any model budget. The V2 build stage itself (AISEP incremental
// generation) is intentionally not executed here: it is the only remaining
// model-billed step of Gate 3.
import fs from 'node:fs';
import path from 'node:path';

import {startServer} from '../../agent-v1/server/index.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {loadDotEnv, nowIso, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {createAppClient, readDevelopmentInput} from './lib/app-client.mjs';
import {createAisepAdapter, readDatabase, runSuite, suiteSummary} from './lib/blackbox.mjs';
import {buildV1Host, V1_SEED} from './lib/v1-host.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const DATA_ROOT = path.join(WORK_ROOT, 'v1-host');
const EVIDENCE = path.join(WORK_ROOT, 'gate3');
const HOST_RESULT = path.join(DATA_ROOT, 'v1-host-result.json');

const ROLES = {
  member: {username: V1_SEED.member.username, password: V1_SEED.member.password, role: 'role.member'},
  moderator: {username: V1_SEED.moderator.username, password: V1_SEED.moderator.password, role: 'role.moderator'},
};

function httpFor(baseUrl) {
  return async (pathname, {method = 'GET', body, timeoutMs = 300_000} = {}) => {
    const response = await fetch(baseUrl + pathname, {method,
      ...(body === undefined ? {} : {headers: {'Content-Type': 'application/json', Origin: baseUrl},
        body: JSON.stringify(body)}), signal: AbortSignal.timeout(timeoutMs)});
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
    return {status: response.status, json, text};
  };
}

async function main() {
  process.env.CHROME_PATH ??= 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env};
  const modelClient = {defaultSelection: {}, chat: async () => { throw new Error('Gate 3 harness needs no model'); }};
  // The suite creates t-3 / r-t2-1, so a repeatable run needs a pristine V1 host.
  // Rebuilding is deterministic and costs no model budget.
  const reuse = process.env.GATE3_A_REUSE === '1' && fs.existsSync(HOST_RESULT);
  let host = reuse ? JSON.parse(fs.readFileSync(HOST_RESULT, 'utf8')) : null;
  const dirty = host && fs.existsSync(host.deployment?.dbPath ?? '')
    && (() => {
      const db = readDatabase(host.deployment.dbPath);
      return db.topics.some(row => row.topicId === 't-3') || db.replies.some(row => row.replyId === 'r-t2-1');
    })();
  if (!host || host.blocker || dirty) {
    host = await buildV1Host({dataRoot: DATA_ROOT, v1Space: readSpaceRecord(path.join(WORK_ROOT, 'group-a')).space,
      sourceProjectDir: path.join(WORK_ROOT, 'group-a'), env, modelClient,
      record: (type, data) => console.log('HOST', type, JSON.stringify(data ?? {}))});
    writeJson(HOST_RESULT, host);
    if (host.blocker) throw new Error('The V1 host is not ready: ' + JSON.stringify(host.blocker));
  }
  const open = async () => startServer({host: '127.0.0.1', port: 0, env, loadEnv: false, dataRoot: DATA_ROOT, engine: 'v2',
    canonicalNarrative: true, narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient});
  const deploy = async (baseUrl, projectId) => {
    const http = httpFor(baseUrl);
    const status = await http(`/api/projects/${projectId}/deployment`);
    if (status.json?.status === 'running' && status.json.url) return status.json;
    const started = await http(`/api/projects/${projectId}/deployment`, {method: 'POST', body: {
      expectedInputHash: host.release.inputHash, expectedRevision: host.revision.revision,
      expectedBuildHash: host.revision.buildHash}});
    if (started.status !== 200 || started.json?.status !== 'running') {
      throw Object.assign(new Error(`The V1 deployment did not start: ${started.status} ${String(started.text).slice(0, 300)}`),
        {code: 'GATE3_A_DEPLOY_FAILED'});
    }
    return started.json;
  };

  let server = await open();
  let projectDir = server.store.projectDir(host.projectId);
  const development = readDevelopmentInput(projectDir);
  if (!development) throw new Error('The V1 host has no development input.');
  let deployment = await deploy(server.baseUrl, host.projectId);
  let client = createAppClient({baseUrl: deployment.url, contract: development.profile.contract, label: 'v1-app'});
  const getClient = () => client;

  const restart = async () => {
    await server.close();
    server = await open();
    projectDir = server.store.projectDir(host.projectId);
    const redeployed = await deploy(server.baseUrl, host.projectId);
    client = createAppClient({baseUrl: redeployed.url, contract: development.profile.contract, label: 'v1-app'});
    return redeployed;
  };

  const adapter = createAisepAdapter({getClient, dbPath: host.deployment.dbPath, roles: ROLES, restart});
  try {
    const suite = await runSuite({adapter, expectV2: process.env.GATE3_EXPECT_V2 === '1'});
    const record = {schema: 'route-b-gate3-a/1', mode: process.env.GATE3_EXPECT_V2 === '1' ? 'v2' : 'v1-dry',
      at: nowIso(), modelCalls: 0, host: {projectId: host.projectId, release: host.release, revision: host.revision},
      deployment: {url: deployment.url, revision: deployment.revision, buildHash: deployment.buildHash}, suite};
    fs.mkdirSync(EVIDENCE, {recursive: true});
    writeJson(path.join(EVIDENCE, `gate3-a-${record.mode}.json`), record);
    console.log(JSON.stringify(suiteSummary(suite), null, 2));
    console.log(JSON.stringify({mode: record.mode, passed: suite.passed, total: suite.total}, null, 2));
    return record;
  } finally {
    await server.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
