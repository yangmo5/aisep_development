// Route B final A/B end-to-end runner. One process per stage so every milestone is
// independently resumable and its artifacts stay in the preserved run directory.
//
//   node final-ab.mjs a0 | a1 | a2 | a3 | b0 | b1 | b2 | all
//
// A0/A1 are zero-LLM except A1's evolution; A1/A2/B1 are model stages under the
// plan's dynamic milestone fuse (A1 <= 700k, A2 <= 600k, B1 <= 250k tokens).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {spawn} from 'node:child_process';

import {startServer} from '../../agent-v1/server/index.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {readRequirementsConversation} from '../../agent-v1/server/requirements/space/hci/conversation.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {validateStructuralEvolutionSpace} from '../../agent-v1/server/requirements/space/hci/structural-evolution.mjs';
import {loadModelProviders, createModelRouter} from '../../agent-v1/server/model-providers.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';

import {StageBudget} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
import {createBudgetedModelClient} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/model.mjs';
import {loadDotEnv, nowIso, readJson, sleep, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {runA2BuildDeploy, STAGE_LIMITS} from '../tier0-oneagent-vs-dsh-2026-12-12/a-group.mjs';
import {runDshDirect} from '../tier0-oneagent-vs-dsh-2026-12-12/dsh-call.mjs';
import {DELIVERY_CONTRACT} from '../tier0-oneagent-vs-dsh-2026-12-12/b-group.mjs';

import {buildV1Host} from './lib/v1-host.mjs';
import {readDevelopmentInput, createAppClient} from './lib/app-client.mjs';
import {storageOf, verifyV2InMemory, checkV2Gates as checkDslGates} from './lib/v2-gates.mjs';
import {createAisepAdapter, createGroupBAdapter, readDatabase, runSuite, suiteSummary} from './lib/blackbox.mjs';
import {confirmUntilCandidate, adoptCandidate} from './route-b.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const GROUP_A = path.join(WORK_ROOT, 'group-a');
const GROUP_B = path.join(WORK_ROOT, 'group-b');
const V2_FILE = path.join(WORK_ROOT, 'v2-requirement.txt');
const RUN_ROOT = path.join(WORK_ROOT, 'final-ab-run');
const A_DIR = path.join(RUN_ROOT, 'group-a-e2e');
const B_DIR = path.join(RUN_ROOT, 'group-b-e2e');
const EVIDENCE = path.join(WORK_ROOT, 'final-ab-run');

const STAGE_TOKENS = {A1: 700_000, A2: 600_000, B1: 250_000};
const events = [];
const record = (type, data = {}) => {
  const entry = {at: nowIso(), stage: 'final-ab', type, ...data};
  events.push(entry);
  console.log('[' + entry.at.slice(11, 19) + '] ' + type + (data.code ? ' ' + data.code : '') + (data.status ? ' ' + data.status : ''));
};
const assert = (condition, message, code = 'FINAL_AB_FAILED') => {
  if (!condition) throw Object.assign(new Error(message), {code});
};
const roles = () => ({
  member: {username: 'alice', password: 'alice-v1-passphrase', role: 'role.member'},
  moderator: {username: 'mona', password: 'mona-v1-passphrase', role: 'role.moderator'},
});

function envOf() {
  process.env.CHROME_PATH ??= 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  return {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env,
    AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1', AISEP_DSH_EFFORT: 'low'};
}

function modelSetup() {
  const env = envOf();
  const registry = loadModelProviders(env);
  const config = {...resolveModelConfig(env), maxRetries: 0};
  const router = createModelRouter(registry, config);
  let active = new StageBudget({stage: 'idle', wallMs: 60_000, label: 'idle', events: {record}});
  const client = createBudgetedModelClient({router, budgetFor: () => active, events: {record}, requireEffort: 'low'});
  return {env, router, client, setBudget: budget => { active = budget; }};
}

async function openServer(dataRoot, env, modelClient) {
  return startServer({host: '127.0.0.1', port: 0, env, loadEnv: false, dataRoot, engine: 'v2',
    canonicalNarrative: true, narrativeGate: 'advisory', requirementsWorkflow: false, enableTitleGeneration: false, modelClient});
}

function httpFor(baseUrl) {
  return async (pathname, {method = 'GET', body, timeoutMs = 600_000} = {}) => {
    const response = await fetch(baseUrl + pathname, {method,
      ...(body === undefined ? {} : {headers: {'Content-Type': 'application/json', Origin: baseUrl},
        body: JSON.stringify(body)}), signal: AbortSignal.timeout(timeoutMs)});
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
    return {status: response.status, json, text};
  };
}

function writeEvidence(name, value) {
  fs.mkdirSync(EVIDENCE, {recursive: true});
  writeJson(path.join(EVIDENCE, name), value);
  return path.join(EVIDENCE, name);
}

// ---------------------------------------------------------------- A0
async function stageA0() {
  fs.mkdirSync(A_DIR, {recursive: true});
  const env = envOf();
  const modelClient = {defaultSelection: {}, chat: async () => { throw new Error('A0 is zero-LLM'); }};
  const host = await buildV1Host({dataRoot: A_DIR, v1Space: readSpaceRecord(GROUP_A).space,
    sourceProjectDir: GROUP_A, env, modelClient, record});
  writeJson(path.join(A_DIR, 'v1-host-result.json'), host);
  assert(!host.blocker, `A0 host rebuild failed: ${JSON.stringify(host.blocker)}`, host.blocker?.code);
  const db = readDatabase(host.deployment.dbPath);
  const a0 = {schema: 'route-b-final-a0/1', at: nowIso(), modelCalls: 0, projectId: host.projectId,
    release: host.release, revision: host.revision, scaffold: host.scaffold,
    checks: {ok: host.checks?.ok, delivery: host.checks?.delivery?.level ?? null},
    deployment: {status: host.deployment?.status, dataDirectory: host.deployment?.dataDirectory, dbPath: host.deployment?.dbPath},
    seed: host.seed, stop: host.stop, provisioning: host.provisioning,
    database: {topics: db.topics.map(row => row.topicId), replies: db.replies.map(row => [row.replyId, row.hidden]),
      users: db.users.map(row => row.username), hasLockedColumn: /locked/u.test(JSON.stringify(db.topics))}};
  writeEvidence('a0-host.json', a0);
  console.log(JSON.stringify({stage: 'A0', projectId: a0.projectId, revision: a0.revision, checks: a0.checks,
    deployment: a0.deployment.status, topics: a0.database.topics, users: a0.database.users}, null, 2));
  return a0;
}

// ---------------------------------------------------------------- A1
async function stageA1() {
  const host = readJson(path.join(A_DIR, 'v1-host-result.json'), null);
  assert(host && !host.blocker, 'A0 has not completed.', 'A1_NEEDS_A0');
  const {env, client: modelClient, setBudget} = modelSetup();
  const server = await openServer(A_DIR, env, modelClient);
  const result = {schema: 'route-b-final-a1/1', at: nowIso(), projectId: host.projectId, conversation: null,
    s2: null, gates: [], memory: null, storage: {}, usage: {}, warnings: [], blocker: null};
  let conversationBudget = null;
  try {
    const projectId = host.projectId, projectDir = server.store.projectDir(projectId);
    const http = httpFor(server.baseUrl);
    const v1 = readSpaceRecord(projectDir).space;
    result.spaces = {v1: {revision: v1.revision, hash: workingIdentity(v1).hash,
      entities: (v1.base?.model?.entities ?? []).length, actions: (v1.base?.model?.actions ?? []).length}};
    const v2text = fs.readFileSync(V2_FILE, 'utf8');
    const conversation = new StageBudget({stage: 'V2-A1', wallMs: 8 * 60_000, maxTokens: STAGE_TOKENS.A1,
      label: 'V2 requirement evolution', events: {record}});
    conversationBudget = conversation;
    setBudget(conversation);
    const requestId = 'final-ab-v2-' + Date.now().toString(36);
    const turn = await http(`/api/projects/${projectId}/requirement-space/conversation`, {method: 'POST',
      body: {intent: 'requirements', requestId, text: v2text, topic: 'V2 topic locking'}});
    const first = readRequirementsConversation(projectDir).turns.find(item => item.requestId === requestId);
    result.conversation = {status: turn.status, requestId, turnStatus: first?.status ?? null,
      scopeTargets: (first?.result?.scopeProposal?.targets ?? []).length, rounds: [], blocker: null};
    assert(turn.status === 200, `A1 conversation failed: ${turn.status} ${String(turn.text).slice(0, 300)}`, 'A1_CONVERSATION_FAILED');
    const scope = first?.result?.scopeProposal ?? null;
    assert(scope, 'A1 produced no related-scope proposal.', 'A1_NO_SCOPE');
    // Confirm identifiers must be unique per run: the conversation record is
    // preserved on disk, so a repeated identifier is rejected as a conflict.
    const runToken = Date.now().toString(36);
    const confirmed = await confirmUntilCandidate({http, projectId, projectDir, scope, budget: conversation, record,
      requestPrefix: `final-ab.confirm.${runToken}`});
    result.conversation.rounds = confirmed.rounds;
    if (confirmed.blocker) { result.conversation.blocker = confirmed.blocker; throw Object.assign(new Error(confirmed.blocker.message), {code: confirmed.blocker.code}); }
    result.conversation.candidate = {turnStatus: confirmed.turn.status, requestId: confirmed.turn.requestId,
      changes: (confirmed.turn.result?.changes ?? []).length};
    result.conversation.adopt = await adoptCandidate({http, projectId, projectDir, turn: confirmed.turn, budget: conversation, record});
    result.usage.a1 = conversation.finish('completed');
    const afterAdopt = readSpaceRecord(projectDir).space;
    assert(afterAdopt.revision > v1.revision, 'A1 adoption did not advance the working revision.', 'A1_NO_PROGRESS');
    result.spaces.afterA1 = {revision: afterAdopt.revision, hash: workingIdentity(afterAdopt).hash,
      entities: (afterAdopt.base?.model?.entities ?? []).length, actions: (afterAdopt.base?.model?.actions ?? []).length};

    const s2 = new StageBudget({stage: 'V2-S2', ...STAGE_LIMITS.S2, label: 'V2 fast-confirm', events: {record}});
    setBudget(s2);
    const working = workingIdentity(readSpaceRecord(projectDir).space);
    const release = await http(`/api/projects/${projectId}/requirement-space/releases`, {method: 'POST', body: {
      action: 'fast-confirm', requestId: 'final-ab.v2.fast-confirm', workingRevision: working.revision,
      workingHash: working.hash, confirmed: true, includeApplicationEnvironment: true,
      replaceApplicationEnvironment: true}});
    assert(release.status === 200 && release.json?.ok,
      `A1 fast-confirm failed: ${release.status} ${String(release.text).slice(0, 400)}`, 'A1_FAST_CONFIRM_FAILED');
    result.s2 = {release: {baselineId: release.json.baselineId, releaseHash: release.json.releaseHash,
      inputHash: release.json.inputHash ?? null}, modelCalls: 0};
    result.usage.s2 = s2.finish('completed');
    const v2 = readSpaceRecord(projectDir).space;
    result.spaces.v2 = {revision: v2.revision, hash: workingIdentity(v2).hash,
      entities: (v2.base?.model?.entities ?? []).length, actions: (v2.base?.model?.actions ?? []).length};
    const development = readDevelopmentInput(projectDir);
    const memory = verifyV2InMemory(v2);
    const dsl = checkDslGates(v2.base?.model ?? {}, development.profile);
    result.gates = [...dsl, {id: 'D2-MEMORY', ok: memory.ok === true, checks: memory.checks}];
    result.memory = {ok: memory.ok, checks: memory.checks};
    result.storage = {v1: storageOf(readDevelopmentInput(GROUP_A)?.profile), v2: storageOf(development.profile)};
    result.storage.equal = JSON.stringify(result.storage.v1) === JSON.stringify(result.storage.v2);
    result.warnings = validateStructuralEvolutionSpace(v2).warnings ?? [];
    result.conversation.saved = readRequirementsConversation(projectDir).turns.map(item => ({requestId: item.requestId,
      intent: item.intent, status: item.status,
      attempts: (item.result?.meta?.attempts ?? []).map(attempt => [attempt.stage ?? null, attempt.ok ?? null])}));
    const failed = result.gates.filter(gate => !gate.ok).map(gate => gate.id);
    if (failed.length) result.blocker = {code: 'A1_GATE_FAILED', failed};
  } catch (error) {
    if (conversationBudget) result.usage.a1 = conversationBudget.finish('failed');
    result.blocker = {code: error?.code ?? 'A1_FAILED', message: String(error?.message ?? error).slice(0, 900)};
  } finally {
    try { await server.close(); } catch { /* best effort */ }
  }
  writeEvidence('a1-gate2.json', result);
  console.log(JSON.stringify({stage: 'A1', blocker: result.blocker, gates: result.gates.map(gate => [gate.id, gate.ok]),
    storageEqual: result.storage.equal, spaces: result.spaces, usage: result.usage,
    rounds: result.conversation?.rounds}, null, 2));
  return result;
}

// ---------------------------------------------------------------- A2
async function stageA2() {
  const host = readJson(path.join(A_DIR, 'v1-host-result.json'), null);
  const a1 = readJson(path.join(EVIDENCE, 'a1-gate2.json'), null);
  assert(host && a1 && !a1.blocker, 'A1 must pass before A2.', 'A2_NEEDS_A1');
  const {env, client: modelClient, setBudget} = modelSetup();
  const server = await openServer(A_DIR, env, modelClient);
  const result = {schema: 'route-b-final-a2/1', at: nowIso(), projectId: host.projectId, usage: null,
    deployment: null, continuation: null, scaffold: null, blocker: null};
  try {
    const projectId = host.projectId, projectDir = server.store.projectDir(projectId);
    const budget = new StageBudget({stage: 'A2', wallMs: 20 * 60_000, maxTokens: STAGE_TOKENS.A2,
      label: 'A2 native Build / Checks / Deploy', events: {record}});
    setBudget(budget);
    const http = httpFor(server.baseUrl);
    const built = await runA2BuildDeploy({http, projectId, projectDir, budget, recorder: {record}, stage: 'A2'});
    result.usage = budget.finish('completed');
    result.build = {runId: built.generation?.runId ?? null, harness: built.harness?.status ?? null,
      deployment: built.deployment?.status ?? null, app: built.app ? {baseUrl: built.app.baseUrl,
        dbPath: built.app.dbPath, dataDirectory: built.app.dataDirectory} : null};
    const state = readJson(path.join(projectDir, 'deployment-application-state.json'), null);
    const initDir = path.join(projectDir, 'deployment-application-initializations');
    const receipts = (fs.existsSync(initDir) ? fs.readdirSync(initDir) : []).map(name => {
      const value = JSON.parse(fs.readFileSync(path.join(initDir, name), 'utf8'));
      return {file: name, status: value.status, dataDirectory: value.dataDirectory,
        packageKeyPrefix: String(value.packageKey).slice(0, 12),
        continuation: value.continuation ? {storageHash: String(value.continuation.storageHash).slice(0, 16),
          predecessorState: value.continuation.predecessor?.state?.status ?? null,
          predecessorPackageKeyPrefix: String(value.continuation.predecessor?.packageKey ?? '').slice(0, 12)} : null};
    });
    const successor = receipts.find(item => item.continuation) ?? null;
    const db = built.app?.dbPath ? readDatabase(built.app.dbPath) : {topics: [], replies: [], users: []};
    result.continuation = {
      revision: state?.revision ?? null, buildHash: state?.buildHash ?? null,
      dataDirectory: built.app?.dataDirectory ?? null,
      sameDatabaseAsV1: Boolean(successor && successor.dataDirectory === host.deployment.dataDirectory),
      successor,
      predecessorDataDirectory: host.deployment.dataDirectory,
      receipts: receipts.length,
      v1TopicsPresent: ['t-1', 't-2'].every(id => db.topics.some(row => row.topicId === id)),
      accountsPresent: ['alice', 'mona'].every(name => db.users.some(row => row.username === name)),
      topics: db.topics.map(row => row.topicId), replies: db.replies.map(row => row.replyId),
    };
    // Scaffold refreshed/skipped counts are emitted by the seeder inside the harness
    // attempt; read them from the attempt record when the executor persisted it.
    const runDir = path.join(projectDir, 'runs');
    if (fs.existsSync(runDir)) {
      for (const run of fs.readdirSync(runDir)) {
        const harness = path.join(runDir, run, 'harness');
        if (!fs.existsSync(harness)) continue;
        for (const attempt of fs.readdirSync(harness)) {
          const file = path.join(harness, attempt, 'attempt.json');
          if (!fs.existsSync(file)) continue;
          const text = fs.readFileSync(file, 'utf8');
          const match = text.match(/"refreshed"\s*:\s*\[([^\]]*)\][\s\S]{0,200}?"skipped"\s*:\s*\[([^\]]*)\]/u)
            ?? text.match(/"skipped"\s*:\s*\[([^\]]*)\][\s\S]{0,200}?"refreshed"\s*:\s*\[([^\]]*)\]/u);
          if (match && !result.scaffold) result.scaffold = {source: path.join('runs', run, 'harness', attempt, 'attempt.json'),
            raw: match[0].slice(0, 800)};
        }
      }
    }
    const deployment = await http(`/api/projects/${projectId}/deployment`);
    result.deployment = {status: deployment.json?.status ?? null, revision: deployment.json?.revision ?? null,
      buildHash: deployment.json?.buildHash ?? null, url: deployment.json?.url ?? null};
    if (result.deployment.status !== 'running') {
      result.blocker = {code: 'A2_DEPLOYMENT_NOT_RUNNING', status: result.deployment.status};
    }
  } catch (error) {
    result.blocker = {code: error?.code ?? 'A2_FAILED', message: String(error?.message ?? error).slice(0, 900)};
  } finally {
    try { await server.close(); } catch { /* best effort */ }
  }
  writeEvidence('a2-build.json', result);
  console.log(JSON.stringify({stage: 'A2', blocker: result.blocker, usage: result.usage, build: result.build,
    deployment: result.deployment, continuation: result.continuation && {sameDatabaseAsV1: result.continuation.sameDatabaseAsV1,
      revision: result.continuation.revision, topics: result.continuation.topics,
      accounts: result.continuation.accountsPresent, receipts: result.continuation.receipts}}, null, 2));
  return result;
}

// ---------------------------------------------------------------- A3
async function withRunningServer(dataRoot, env, modelClient, fn) {
  let server = await openServer(dataRoot, env, modelClient);
  try { return await fn(server, async () => {
    await server.close();
    server = await openServer(dataRoot, env, modelClient);
    return server;
  }); } finally { try { await server.close(); } catch { /* best effort */ } }
}

async function stageA3() {
  const host = readJson(path.join(A_DIR, 'v1-host-result.json'), null);
  const a2 = readJson(path.join(EVIDENCE, 'a2-build.json'), null);
  assert(host && a2 && !a2.blocker, 'A2 must pass before A3.', 'A3_NEEDS_A2');
  const {env, client: modelClient} = modelSetup();
  const result = {schema: 'route-b-final-a3/1', at: nowIso(), modelCalls: 0, projectId: host.projectId, suite: null,
    blocker: null};
  try {
    const a3 = await withRunningServer(A_DIR, env, modelClient, async (server, restartServer) => {
      const projectId = host.projectId;
      let projectDir = server.store.projectDir(projectId);
      const http = httpFor(server.baseUrl);
      const deploy = async () => {
        const status = await http(`/api/projects/${projectId}/deployment`);
        if (status.json?.status === 'running' && status.json.url) return status.json;
        const started = await http(`/api/projects/${projectId}/deployment`, {method: 'POST', body: {}});
        assert(started.status === 200, `A3 redeploy failed: ${started.status} ${String(started.text).slice(0, 300)}`,
          'A3_DEPLOY_FAILED');
        return started.json;
      };
      let deployment = await deploy();
      const development = readDevelopmentInput(projectDir);
      assert(development, 'A3 has no development input.', 'A3_PROFILE_MISSING');
      let client = createAppClient({baseUrl: deployment.url, contract: development.profile.contract, label: 'a3-app'});
      const restart = async () => {
        await restartServer();
        projectDir = server.store.projectDir(projectId);
        deployment = await deploy();
        client = createAppClient({baseUrl: deployment.url, contract: development.profile.contract, label: 'a3-app'});
      };
      const dbPath = a2.build?.app?.dbPath ?? host.deployment.dbPath;
      const adapter = createAisepAdapter({getClient: () => client, dbPath, roles: roles(), restart});
      const suite = await runSuite({adapter, expectV2: true, beforeSnapshot: readDatabase(dbPath)});
      return {suite, deployment: {url: deployment.url, revision: deployment.revision, buildHash: deployment.buildHash},
        dbPath, profileHash: development.profile.profileHash};
    });
    result.suite = a3.suite;
    result.deployment = a3.deployment;
    result.dbPath = a3.dbPath;
    result.profileHash = a3.profileHash;
    result.passed = a3.suite.passed;
    result.total = a3.suite.total;
    if (a3.suite.passed !== a3.suite.total) result.blocker = {code: 'A3_SUITE_FAILED',
      failed: a3.suite.cases.filter(item => !item.ok).map(item => item.id)};
  } catch (error) {
    result.blocker = {code: error?.code ?? 'A3_FAILED', message: String(error?.message ?? error).slice(0, 900)};
  }
  writeEvidence('a3-blackbox.json', result);
  console.log(JSON.stringify({stage: 'A3', blocker: result.blocker, passed: result.passed, total: result.total,
    cases: (result.suite?.cases ?? []).map(item => [item.id, item.ok])}, null, 2));
  return result;
}

// ---------------------------------------------------------------- B0
function stageB0() {
  fs.rmSync(B_DIR, {recursive: true, force: true});
  fs.mkdirSync(path.join(B_DIR, 'app'), {recursive: true});
  fs.mkdirSync(path.join(B_DIR, 'data'), {recursive: true});
  fs.cpSync(path.join(GROUP_B, 'app'), path.join(B_DIR, 'app'), {recursive: true});
  for (const file of fs.readdirSync(path.join(GROUP_B, 'data'))) {
    fs.copyFileSync(path.join(GROUP_B, 'data', file), path.join(B_DIR, 'data', file));
  }
  const dbPath = path.join(B_DIR, 'data', 'forum.sqlite');
  const db = readDatabase(dbPath);
  const b0 = {schema: 'route-b-final-b0/1', at: nowIso(), modelCalls: 0, app: path.join(B_DIR, 'app'), dbPath,
    tables: db.tables, topics: db.topics.map(row => row.topicId), replies: db.replies.map(row => [row.replyId, row.hidden]),
    users: db.users.length, baselineSha256: null};
  writeEvidence('b0-baseline.json', b0);
  console.log(JSON.stringify({stage: 'B0', app: b0.app, dbPath: b0.dbPath, tables: b0.tables, topics: b0.topics,
    replies: b0.replies}, null, 2));
  return b0;
}

// ---------------------------------------------------------------- B1
const V2_BOUNDARY = `
## V2 extension of the interface boundary (no implementation guidance)

Evolve the existing application in place. Keep every existing route, response field, validation rule,
role check and the existing SQLite data exactly working. Additionally:

- \`POST /api/topics/<topicId>/lock\` with JSON \`{"role"}\` -> \`role.moderator\` only: returns 200 and sets
  \`locked\` true when the topic exists and is not locked; a \`member\` request MUST be rejected server-side
  with 403; an unknown \`topicId\` or an already locked topic MUST be rejected with 409 and no state change.
- \`GET /api/topics?role=<role>\` rows MUST additionally carry the boolean \`locked\` (false for existing topics).
- \`POST /api/replies\` and \`POST /api/replies/<replyId>/hide\` MUST keep working for unlocked topics; posting a
  reply to a locked topic MUST be rejected with 409 for BOTH roles.
- The browser UI at \`/\` MUST show each topic's lock state and let a moderator lock an unlocked topic.
- All existing V1 topic/reply/hidden rows MUST remain readable and unchanged.
`;

async function stageB1() {
  const b0 = readJson(path.join(EVIDENCE, 'b0-baseline.json'), null);
  assert(b0, 'B0 has not completed.', 'B1_NEEDS_B0');
  const {env, client: modelClient, setBudget} = modelSetup();
  const budget = new StageBudget({stage: 'B1', wallMs: 12 * 60_000, maxTokens: STAGE_TOKENS.B1,
    label: 'V2-B bare DSH evolution', events: {record}});
  setBudget(budget);
  const v2text = fs.readFileSync(V2_FILE, 'utf8');
  const prompt = `${v2text}\n${DELIVERY_CONTRACT}\n${V2_BOUNDARY}\nThe application currently exists in this working directory; evolve it in place and keep it runnable as delivered.`;
  const homeDir = path.join(B_DIR, 'dsh-home');
  fs.rmSync(homeDir, {recursive: true, force: true});
  fs.mkdirSync(homeDir, {recursive: true});
  const eventsFile = path.join(B_DIR, 'logs', 'dsh-evolution.events.jsonl');
  fs.mkdirSync(path.dirname(eventsFile), {recursive: true});
  const result = {schema: 'route-b-final-b1/1', at: nowIso(), modelCalls: 0, promptSha256: null, usage: null,
    session: null, blocker: null};
  try {
    const session = await runDshDirect({prompt, workspaceDir: b0.app, homeDir, sessionId: 'route-b-b-v2',
      effort: 'low', wallMs: 10 * 60_000, maxTokens: STAGE_TOKENS.B1, recorder: {record}, eventsFile});
    result.session = {finishReason: session.finishReason, toolCalls: session.toolCalls, wallMs: session.wallMs,
      budgetCut: session.budgetCut ?? null, wallCut: session.wallCut ?? null};
    result.usage = {input: session.usageSummary?.input ?? null, output: session.usageSummary?.output ?? null,
      total: session.usageSummary?.total ?? null, cacheHit: session.usageSummary?.cacheHit ?? null,
      messagesWithUsage: session.usageSummary?.messagesWithUsage ?? null};
    result.modelCalls = session.usageSummary?.messagesWithUsage ?? 0;
    const budgetSummary = budget.finish('completed');
    result.budget = budgetSummary;
    result.usage.total = result.usage.total ?? budgetSummary.settledTokens;
    const files = fs.readdirSync(b0.app);
    result.appFiles = files;
    result.blocker = null;
    if (!files.includes('server.mjs') && !files.includes('package.json')) {
      result.blocker = {code: 'B1_APP_MISSING', files};
    }
  } catch (error) {
    result.blocker = {code: error?.code ?? 'B1_FAILED', message: String(error?.message ?? error).slice(0, 900)};
  }
  writeEvidence('b1-evolution.json', result);
  console.log(JSON.stringify({stage: 'B1', blocker: result.blocker, usage: result.usage, session: result.session,
    appFiles: result.appFiles}, null, 2));
  return result;
}

// ---------------------------------------------------------------- B2
function pickEntry(appDir) {
  const pkg = readJson(path.join(appDir, 'package.json'), null);
  if (pkg?.scripts?.start) return {command: 'npm.cmd', args: ['start']};
  if (fs.existsSync(path.join(appDir, 'server.mjs'))) return {command: process.execPath, args: ['server.mjs']};
  return null;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function stageB2() {
  const b0 = readJson(path.join(EVIDENCE, 'b0-baseline.json'), null);
  const b1 = readJson(path.join(EVIDENCE, 'b1-evolution.json'), null);
  assert(b0 && b1 && !b1.blocker, 'B1 must pass before B2.', 'B2_NEEDS_B1');
  const appDir = b0.app, dbPath = b0.dbPath;
  const entry = pickEntry(appDir);
  assert(entry, 'The evolved Group B application has no start command.', 'B2_NO_START_COMMAND');
  const port = await freePort();
  const start = () => spawn(entry.command, entry.args, {cwd: appDir, windowsHide: true,
    env: {...process.env, PORT: String(port), DB_PATH: dbPath, HOST: '127.0.0.1'}, stdio: ['ignore', 'pipe', 'pipe']});
  let child = start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const healthy = async () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await sleep(250);
      try { if ((await fetch(`${baseUrl}/health`, {signal: AbortSignal.timeout(5_000)})).status === 200) return true; }
      catch { /* not ready */ }
    }
    return false;
  };
  const result = {schema: 'route-b-final-b2/1', at: nowIso(), modelCalls: 0, baseUrl, dbPath, suite: null,
    startCommand: entry, blocker: null};
  try {
    assert(await healthy(), 'The evolved Group B application did not become healthy.', 'B2_HEALTH_FAILED');
    const adapter = createGroupBAdapter({baseUrl, dbPath});
    adapter.restart = async () => {
      child.kill();
      await sleep(900);
      child = start();
      assert(await healthy(), 'The evolved Group B application did not restart.', 'B2_RESTART_FAILED');
    };
    result.suite = await runSuite({adapter, expectV2: true, beforeSnapshot: readDatabase(dbPath)});
    result.passed = result.suite.passed;
    result.total = result.suite.total;
    if (result.passed !== result.total) result.blocker = {code: 'B2_SUITE_FAILED',
      failed: result.suite.cases.filter(item => !item.ok).map(item => item.id)};
  } catch (error) {
    result.blocker = {code: error?.code ?? 'B2_FAILED', message: String(error?.message ?? error).slice(0, 900)};
  } finally {
    child.kill();
    await sleep(400);
  }
  writeEvidence('b2-blackbox.json', result);
  console.log(JSON.stringify({stage: 'B2', blocker: result.blocker, passed: result.passed, total: result.total,
    cases: (result.suite?.cases ?? []).map(item => [item.id, item.ok])}, null, 2));
  return result;
}

// ---------------------------------------------------------------- main
const stages = {a0: stageA0, a1: stageA1, a2: stageA2, a3: stageA3, b0: stageB0, b1: stageB1, b2: stageB2};

async function main() {
  const requested = process.argv[2] ?? 'all';
  fs.mkdirSync(RUN_ROOT, {recursive: true});
  const order = requested === 'all' ? Object.keys(stages) : [requested];
  const summary = {};
  for (const name of order) {
    const stage = stages[name];
    assert(stage, `Unknown stage ${name}.`, 'UNKNOWN_STAGE');
    const value = await stage();
    summary[name] = value?.blocker ? {blocker: value.blocker} : 'ok';
    writeJson(path.join(EVIDENCE, 'final-ab-events.json'), events);
    if (value?.blocker) {
      console.error(JSON.stringify({stoppedAt: name, blocker: value.blocker}, null, 2));
      process.exitCode = 1;
      return summary;
    }
  }
  console.log(JSON.stringify({completed: order, summary}, null, 2));
  return summary;
}

main().catch(error => { console.error(error); process.exit(1); });
