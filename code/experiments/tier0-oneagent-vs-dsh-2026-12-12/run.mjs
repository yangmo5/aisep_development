// Tier 0 ablation entry point: AISEP One-Agent vs DSH direct output.
//
//   node run.mjs --offline            # zero-network pre-check, must pass first
//   node run.mjs --live               # A group then B group, then the shared acceptance
//   node run.mjs --a | --b            # run one group only (acceptance included)
//   node run.mjs --group-a-only       # full-bill plan: offline pre-check + A group only,
//                                     # native order A1a→A1b→A1c→A1d→A2→B-01~B-04, B reused
//   node run.mjs --fast-confirm       # slim pipeline: offline pre-check + A group only,
//                                     # A1a→S2(deterministic fast-confirm, 0 LLM)→A2→B-01~B-04;
//                                     # group B is never re-run; writes tier0-slim-e2e-<run-id>/
//   node run.mjs --offline --fast-confirm  # slim-pipeline offline pre-check only
//   node run.mjs --offline --dsl-only # zero-LLM DSL pre-check: legacy fixture fails
//                                     # D-03/D-04, the filters fixture passes 4/4
//   node run.mjs --dsl-only           # one live Stage A1a + the zero-LLM D-01..D-04
//                                     # executable DSL acceptance; never A2/Build/B
//   node run.mjs --receipt            # regenerate receipt.md from recorded artifacts
//   node run.mjs --receipt-b1         # regenerate the B1 rerun receipt
//   node run.mjs --receipt-full-bill  # regenerate the 7-row segmented-bill receipt
//   node run.mjs --receipt-slim       # regenerate the slim-pipeline receipt
//
// All generated state lives under code/data/tier0-oneagent-vs-dsh-<run-id>/
// (tier0-b1-full-bill-<run-id>/ for --group-a-only, tier0-slim-e2e-<run-id>/ for
// --fast-confirm). Production code is modified only by the slim-pipeline modules,
// never by these scripts.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';

import {
  CODE_ROOT, DATA_ROOT, EVIDENCE_ROOT, EXP_ROOT, FROZEN_EVIDENCE_ROOT, GROUP_A_ONLY, FAST_CONFIRM, DSL_ONLY, STEP2_SCAFFOLD, ROUTE_A, ROUTE_A_LITE,
  AISEP_DATA, LOGS, RUN_ID, RUN_LABEL,
  appendJsonl, ensureDir, ensureRunDirs, formatMs, loadDotEnv, nowIso, readJson, sha256, writeJson, collectSecrets,
} from './lib/util.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {runDslChecks} from './dsl-checks.mjs';
import {loadBaseline, verifyCodeBaseline} from './lib/baseline.mjs';
import {runAGroup, NARRATIVE_GATE} from './a-group.mjs';
import {runBGroup} from './b-group.mjs';
import {runAcceptance} from './accept.mjs';
import {buildAisepAdapter} from './aisep-adapter.mjs';
import {createDshAdapter} from './adapters/dsh-adapter.mjs';
import {writeReceipt} from './receipt.mjs';
import {writeB1Receipt, writeFullBillReceipt, writeSlimReceipt} from './receipt-b1.mjs';
import {writeDslReceipt} from './receipt-dsl.mjs';
import {writeStep2Receipt} from './receipt-step2.mjs';
import {writeRouteAReceipt} from './receipt-route-a.mjs';
import {writeRouteALiteReceipt} from './receipt-route-a-lite.mjs';

export const FROZEN_SPEC = [
  'Tier 0 Minimal Forum',
  '',
  'Build a minimal local forum application backed by SQLite persistence with two collections (`topics` and `replies`) and two caller roles (`member` and `moderator`).',
  '',
  '### Data Rules',
  '1. `topics`: each topic has a unique non-empty `topicId` (text), non-empty `title` (text, 1–100 chars), non-empty `body` (text, 1–1000 chars), and non-empty `authorName` (text).',
  '2. `replies`: each reply has a unique non-empty `replyId` (text), `topicId` (text, must reference an existing topic), non-empty `body` (text, 1–500 chars), non-empty `authorName` (text), and `hidden` (boolean, defaults to `false`).',
  '',
  '### Functional Rules',
  '- T0-01 Start a topic: Both `member` and `moderator` can create a topic. Reject a duplicate `topicId` or blank/out-of-range `title`, `body`, or `authorName`, leaving stored state unchanged.',
  '- T0-02 List topics: Both `member` and `moderator` can list all topics ordered by `topicId` ascending.',
  '- T0-03 Post a reply: Both `member` and `moderator` can post a reply to an existing `topicId` with `hidden = false`. Reject an unknown `topicId`, duplicate `replyId`, or blank/out-of-range `body` or `authorName`, leaving stored state unchanged.',
  '- T0-04 Hide a reply and list visible replies: Only `moderator` can hide an existing visible reply (`hidden = true`), preserving its `body` and `authorName` and leaving all other replies unchanged. A `member` attempting to hide a reply MUST be rejected server-side with stored state unchanged. Attempting to hide a non-existent or already-hidden reply MUST be rejected with stored state unchanged. Listing visible replies for a topic returns only replies with `hidden = false` for that `topicId`, ordered by `replyId` ascending, for both `member` and `moderator`.',
  '- T0-05 Persistence: All topics, replies, and `hidden` states persist in local SQLite storage across page refresh and full server restart.',
].join('\n');

const SPEC_SHA256 = sha256(FROZEN_SPEC);
const CAPS = {
  A1: {maxCalls: 20, maxTokens: 350000, wallMs: 12 * 60_000, model: 'deepseek-official/deepseek-flash/low',
    segments: {A1a: {maxCalls: 6, maxTokens: 100000, wallMs: 3 * 60_000},
      A1b: {maxCalls: 6, maxTokens: 120000, wallMs: 4 * 60_000},
      A1c: {maxCalls: 6, maxTokens: 120000, wallMs: 4 * 60_000},
      A1d: {maxCalls: 6, maxTokens: 120000, wallMs: 4 * 60_000},
      S2: {calls: 0, tokens: 0, wallTargetMs: 15_000}}},
  A2: {maxRepairs: 1, wallMs: 600000, executor: 'deepseek', effort: 'low', adapterPinned: 'deepseek-v4-flash/low'},
  B: {maxTokens: 200000, wallMs: 600000, effort: 'low', model: 'deepseek-v4-flash (adapter default)'},
  // `--dsl-only`: Stage A1a keeps its frozen cap; S2/A2/B are never entered.
  DSL: {stageOrder: ['A1a', 'DSL'], a1a: {maxCalls: 6, maxTokens: 100000, wallMs: 3 * 60_000},
    buildCalls: 0, deployCalls: 0, manualRetries: 0},
  offline: {maxModelCalls: 0, wallMs: 120000},
};

function parseArgs(argv) {
  const flags = new Set(argv.filter(arg => arg.startsWith('--') && !arg.includes('=')));
  const values = Object.fromEntries(argv.filter(arg => arg.startsWith('--') && arg.includes('=')).map(arg => {
    const index = arg.indexOf('=');
    return [arg.slice(2, index), arg.slice(index + 1)];
  }));
  return {flags, values};
}

function writeManifest() {
  ensureRunDirs();
  const groupAOnly = GROUP_A_ONLY || FAST_CONFIRM;
  const manifest = {
    schema: 'tier0-oneagent-vs-dsh-manifest/1',
    runId: RUN_ID,
    runLabel: RUN_LABEL,
    mode: DSL_ONLY ? 'step1-dsl-only' : STEP2_SCAFFOLD ? 'step2-scaffold-e2e'
      : FAST_CONFIRM ? 'slim-e2e-fast-confirm' : groupAOnly ? 'group-a-only' : 'full',
    startedAt: nowIso(),
    node: process.version,
    platform: process.platform,
    frozenSpec: {sha256: SPEC_SHA256, bytes: Buffer.byteLength(FROZEN_SPEC), text: FROZEN_SPEC},
    caps: CAPS,
    paths: {dataRoot: DATA_ROOT.replace(CODE_ROOT, 'code'), evidenceRoot: EVIDENCE_ROOT.replace(EXP_ROOT, 'experiments')},
    modelSelection: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'},
    a2AdapterDisclosure: FAST_CONFIRM
      ? 'Stage A2 runs with AISEP_DSH_EFFORT=low, so both A1a and A2 use deepseek-flash/deepseek-v4-flash at the same low reasoning tier; the actual values are reported per attempt.'
      : 'agent-v1/server/harness/deepseek-adapter.mjs pins MODEL=deepseek-v4-flash and EFFORT=high for Stage A2; production code is NOT modified and the actual values are reported separately.',
    isolation: {requirementsWorkflow: false, engine: 'v2', port: 4332, multiAgentForbidden: true,
      narrativeGate: NARRATIVE_GATE},
    ...(FAST_CONFIRM ? {fastConfirm: {enabled: true, stageOrder: ['A1a', 'S2', 'A2'],
      callPolicy: {A1a: {maxCalls: 6, maxTokens: 100000, wallMs: 3 * 60_000, effort: 'low'},
        S2: {calls: 0, tokens: 0, wallTargetMs: 15_000},
        A2: {maxRepairs: 1, wallMs: 10 * 60_000, effort: 'low'}}}} : {}),
    ...(DSL_ONLY ? {dslOnly: {stageOrder: CAPS.DSL.stageOrder,
      callPolicy: {A1a: {maxCalls: 6, maxTokens: 100000, wallMs: 3 * 60_000, effort: 'low'}},
      acceptance: {cases: ['D-01', 'D-02', 'D-03', 'D-04'], engine: 'prototype-trials + query-executor', zeroLlm: true},
      forbidden: ['S2', 'A2', 'Build', 'Deploy', 'B-group', 'manual-retry']}} : {}),
    ...(STEP2_SCAFFOLD ? {step2Scaffold: {
      enabled: true,
      stageOrder: ['A1a', 'S2', 'A2', 'B-01..B-04'],
      determinism: 'The V3 application scaffold (SQLite access, scrypt sessions + CSRF, process/management protocol, preview shell, migrations, contract skeleton) is derived by agent-v1/server/harness/application-scaffold-seeder.mjs and seeded into the harness workspace before the model runs; it never overwrites a baseManifest file and only writes admitted paths.',
      modelSurface: ['application/lib/http.mjs', 'application/lib/repository.mjs', 'application/lib/validation.mjs',
        'application/public/index.html', 'application/public/app.js', 'rdl/generated/business-service.mjs', 'tests/run-checks.mjs'],
      brief: 'inputs/brief.md (3–6 KB focused contract)',
      caps: {a1a: {maxCalls: 6, maxTokens: 100000, wallMs: 3 * 60_000}, s2: {calls: 0, tokens: 0},
        a2: {wallMs: 10 * 60_000, maxRepairs: 1, effort: 'low'}},
      groupB: 'never-rerun',
    }} : {}),
    ...(groupAOnly ? {bGroupPolicy: {rerun: false,
      reason: FAST_CONFIRM
        ? 'Slim pipeline rerun: A group only with the 0-LLM fast-confirm stage; the frozen B group baseline is reused verbatim.'
        : 'B1 rerun: the frozen B group baseline is reused verbatim; this run only re-measures group A.',
      frozenBaselineRunId: '20261212-124000',
      frozenEvidence: FROZEN_EVIDENCE_ROOT.replace(EXP_ROOT, 'experiments'),
    }} : {}),
  };
  writeJson(path.join(DATA_ROOT, 'manifest.json'), manifest);
  return manifest;
}

function runOfflineTest() {
  return new Promise(resolve => {
    ensureRunDirs();
    const logFile = path.join(LOGS, 'offline.log');
    const out = fs.createWriteStream(logFile);
    // The child test process must resolve the same isolated roots as this runner.
    const childEnv = {...process.env, TIER0_RUN_ID: RUN_ID, TIER0_RUN_LABEL: RUN_LABEL};
    if (GROUP_A_ONLY) childEnv.TIER0_GROUP_A_ONLY = '1';
    if (FAST_CONFIRM) childEnv.TIER0_FAST_CONFIRM = '1';
    const child = spawn(process.execPath, ['--test', 'offline.test.mjs'],
      {cwd: EXP_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv});
    child.stdout.on('data', bytes => out.write(bytes));
    child.stderr.on('data', bytes => out.write(bytes));
    child.once('error', error => { out.end(); resolve({code: -1, error: String(error?.message ?? error), logFile}); });
    child.once('close', code => { out.end(); resolve({code, logFile}); });
  });
}

/** Parse the node:test summary so the receipt can quote the offline gate exactly. */
function summarizeOfflineLog(logFile) {
  const text = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  const pick = label => {
    const match = new RegExp(`[ℹ#] ${label} (\\d+)`, 'u').exec(text);
    return match ? Number(match[1]) : null;
  };
  const cases = [...text.matchAll(/^✔ (.+?) \(\d/gmu)].map(match => match[1].trim());
  return {tests: pick('tests'), pass: pick('pass'), fail: pick('fail'), cases};
}

/** Summaries of the full-bill offline fixtures (order, gate, caps). */
function offlineFullBillSummary() {
  const chain = readJson(path.join(DATA_ROOT, 'offline', 'full-bill-chain.json'), null);
  const a1b = readJson(path.join(DATA_ROOT, 'offline', 'full-bill-a1b.json'), null);
  const a1c = readJson(path.join(DATA_ROOT, 'offline', 'full-bill-a1c.json'), null);
  const a1d = readJson(path.join(DATA_ROOT, 'offline', 'full-bill-a1d.json'), null);
  const slimChain = readJson(path.join(DATA_ROOT, 'offline', 'slim-chain.json'), null);
  const slimS2 = readJson(path.join(DATA_ROOT, 'offline', 'slim-s2.json'), null);
  return {
    chain: chain ? {order: chain.order, workingReads: chain.workingReads,
      a1cReceivesRevision: chain.ledger?.A1c?.workingBefore?.revision ?? null,
      a1dReceivesRevision: chain.ledger?.A1d?.workingBefore?.revision ?? null,
      a1cWorkingAfter: chain.ledger?.A1c?.workingAfter?.revision ?? null,
      chainCut: chain.chainCut ?? null, segmentCut: chain.segmentCut ?? null} : null,
    a1bGate: a1b ? {present: a1b.reviewedRelease?.present ?? null,
      hasSourceReview: a1b.reviewedRelease?.hasSourceReview ?? null,
      presentationBindings: a1b.reviewedRelease?.presentationBindings ?? null,
      semanticPlans: a1b.reviewedRelease?.semanticPlans ?? null,
      actions: a1b.actions ?? null, modelCalls: a1b.modelCalls ?? null} : null,
    a1c: a1c ? {workingBefore: a1c.workingBefore, workingAfter: a1c.workingAfter,
      requests: a1c.requests} : null,
    a1d: a1d ? {release: a1d.release, order: a1d.order, modelCalls: a1d.modelCalls} : null,
    slimChain: slimChain ? {order: slimChain.order, s2Request: slimS2?.request ?? null,
      workingAfter: slimChain.ledger?.S2?.workingAfter ?? null, continuity: slimChain.ledger?.S2?.continuityOk ?? null,
      s2ModelCalls: slimS2?.budget?.modelCalls ?? null, s2Tokens: slimS2?.budget?.settledTokens ?? null} : null,
  };
}

/** Run the offline pre-check and persist its record; used by --offline and --group-a-only. */
async function performOfflineCheck() {
  const manifest = writeManifest();
  const startedAt = Date.now();
  const outcome = await runOfflineTest();
  const logFile = path.join(LOGS, 'offline.log');
  const summary = summarizeOfflineLog(logFile);
  const record = {schema: 'tier0-offline-record/1', runId: RUN_ID, ok: outcome.code === 0, exitCode: outcome.code,
    elapsedMs: Date.now() - startedAt, at: nowIso(), frozenSpecSha256: SPEC_SHA256, caps: CAPS,
    narrativeGate: NARRATIVE_GATE,
    node: process.version, manifestSha256: sha256(JSON.stringify(manifest)), log: 'logs/offline.log',
    ...summary, ...offlineFullBillSummary()};
  writeJson(path.join(DATA_ROOT, 'offline-record.json'), record);
  console.log(`[run] offline pre-check ${record.ok ? 'PASSED' : 'FAILED'} (exit ${outcome.code}, ${summary.pass ?? '?'}/${summary.tests ?? '?'} cases)`);
  return record;
}

/** Recompute the a1-analysis digest of the isolated project without extra model calls. */
function runAnalyzeA1() {
  return new Promise(resolve => {
    const childEnv = {...process.env, TIER0_RUN_ID: RUN_ID, TIER0_RUN_LABEL: RUN_LABEL};
    if (GROUP_A_ONLY) childEnv.TIER0_GROUP_A_ONLY = '1';
    const child = spawn(process.execPath, ['analyze-a1.mjs'], {cwd: EXP_ROOT, stdio: 'inherit', env: childEnv});
    child.once('error', error => resolve({code: -1, error: String(error?.message ?? error)}));
    child.once('close', code => resolve({code}));
  });
}

async function guardedAcceptance({app, name, adapterFactory}) {
  ensureDir(path.join(DATA_ROOT, 'acceptance', name));
  try {
    const adapter = await adapterFactory();
    const summary = await runAcceptance({adapter, recorder: null, evidenceDir: path.join(DATA_ROOT, 'acceptance', name),
      secrets: collectSecrets({...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env})});
    writeJson(path.join(DATA_ROOT, 'acceptance', name, 'summary.json'), summary);
    return {ok: true, summary, adapterMeta: {label: adapter.label, baseUrl: app?.baseUrl ?? null}};
  } catch (error) {
    const failure = {ok: false, code: error?.code ?? 'ADAPTER_FAILED', message: String(error?.message ?? error),
      detail: error?.detail ?? null, provision: error?.provision ?? null, at: nowIso()};
    writeJson(path.join(DATA_ROOT, 'acceptance', name, 'summary.json'), {schema: 'tier0-blackbox-acceptance/1',
      app: name, cases: [], passedCount: 0, total: 4, error: failure});
    return {ok: false, failure};
  }
}

async function runAPhase({manifest, recorder}) {
  console.log(`[run] A group starting (run ${RUN_ID})`);
  const baseline = loadBaseline(path.join(DATA_ROOT, 'code-baseline.json'));
  if (!baseline) throw new Error('Code baseline is missing; run --offline first.');
  const verified = verifyCodeBaseline(baseline);
  if (!verified.ok) throw new Error(`Production code baseline changed before A group: ${verified.changed.slice(0, 5).join(', ')}`);
  const aResult = await runAGroup({spec: FROZEN_SPEC, recorder, fastConfirm: FAST_CONFIRM});
  const server = aResult.__server ?? null;
  let acceptance = {ok: false, failure: {code: 'A_GROUP_BLOCKED', message: aResult.blocker?.message ?? 'A group did not reach a running application.'}};
  try {
    if (aResult.app?.baseUrl) {
      acceptance = await guardedAcceptance({app: aResult.app, name: 'A', adapterFactory: () => buildAisepAdapter({
        app: aResult.app, projectDir: aResult.projectDir, projectId: aResult.projectId, recorder})});
    }
  } finally {
    if (server) { try { await server.close(); } catch (error) { recorder.record('server_stop_error', {message: String(error?.message ?? error)}); } }
  }
  const record = {group: 'A', at: nowIso(), result: sanitizeGroupResult(aResult), acceptance};
  if (!aResult.app?.baseUrl) {
    ensureDir(path.join(DATA_ROOT, 'acceptance', 'A'));
    writeJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), {schema: 'tier0-blackbox-acceptance/1',
      app: 'aisep-oneagent', cases: [], passedCount: 0, total: 4,
      error: {code: aResult.blocker?.code ?? 'A_GROUP_BLOCKED',
        message: aResult.blocker?.message ?? 'A group produced no running application.',
        nativeCode: 'see a1-analysis.json', at: nowIso()}});
  }
  const after = verifyCodeBaseline(baseline);
  record.codeBaseline = {ok: after.ok, changed: after.changed};
  if (!after.ok) recorder.record('code_baseline_changed', {changed: after.changed.slice(0, 20)});
  writeJson(path.join(DATA_ROOT, 'a-result.json'), record);
  console.log(`[run] A group finished: blocker=${aResult.blocker?.code ?? 'none'} acceptance=${acceptance.summary?.passedCount ?? 'n/a'}`);
  return record;
}

async function runBPhase({manifest, recorder}) {
  console.log(`[run] B group starting (run ${RUN_ID})`);
  const {result: bResult, controller} = await runBGroup({spec: FROZEN_SPEC, recorder});
  let acceptance = {ok: false, failure: {code: 'B_GROUP_BLOCKED', message: bResult.blocker?.message ?? 'DSH group did not reach a running application.'}};
  try {
    if (bResult.app?.baseUrl) {
      let currentBase = bResult.app.baseUrl;
      acceptance = await guardedAcceptance({app: {baseUrl: bResult.app.baseUrl}, name: 'B', adapterFactory: () => createDshAdapter({
        getBaseUrl: () => currentBase,
        getDbPath: () => controller.dbPath,
        getPort: () => controller.port,
        stop: async () => { await controller.stopApp(); },
        start: async () => {
          // Restart on the same port and same SQLite file.
          const started = await controller.startApp();
          if (!started.ok) throw new Error(`Restart failed: ${started.error ?? 'health timeout'}`);
          currentBase = `http://127.0.0.1:${controller.port}`;
        },
      })});
    }
  } finally {
    try { await controller.stopApp(); } catch { /* best effort */ }
  }
  writeJson(path.join(DATA_ROOT, 'b-result.json'), {group: 'B', at: nowIso(), result: sanitizeGroupResult(bResult), acceptance});
  console.log(`[run] B group finished: blocker=${bResult.blocker?.code ?? 'none'} acceptance=${acceptance.summary?.passedCount ?? 'n/a'}`);
  return {group: 'B', at: nowIso(), result: sanitizeGroupResult(bResult), acceptance};
}

function sanitizeGroupResult(result) {
  const copy = {};
  for (const [key, value] of Object.entries(result)) {
    if (key.startsWith('__')) continue;
    if (key === 'projectDir') continue;
    if (key === 'initialize' && value?.initializeRaw) {
      copy[key] = {...value, initializeRaw: sanitizeInitialize(value.initializeRaw)};
      continue;
    }
    copy[key] = value;
  }
  return copy;
}

function sanitizeInitialize(value) {
  try {
    const clone = JSON.parse(JSON.stringify(value));
    return clone;
  } catch { return null; }
}

/**
 * `--dsl-only` live phase: Stage A1a only, then the zero-LLM D-01..D-04 executable
 * DSL acceptance on the installed working space. No S2, no A2/Build/Deploy, no retry.
 */
async function runDslPhase({recorder}) {
  console.log(`[run] DSL-only Stage A1a starting (run ${RUN_ID})`);
  const startedAt = nowIso();
  const baseline = loadBaseline(path.join(DATA_ROOT, 'code-baseline.json'));
  if (!baseline) throw new Error('Code baseline is missing; run --offline --dsl-only first.');
  const verified = verifyCodeBaseline(baseline);
  if (!verified.ok) throw new Error(`Production code baseline changed before A1a: ${verified.changed.slice(0, 5).join(', ')}`);
  let aResult = null;
  try {
    aResult = await runAGroup({spec: FROZEN_SPEC, recorder, dslOnly: true});
  } finally {
    const server = aResult?.__server ?? null;
    if (server) { try { await server.close(); } catch (error) { recorder.record('server_stop_error', {message: String(error?.message ?? error)}); } }
  }
  const dslChecks = aResult?.dslChecks ?? null;
  const record = {schema: 'tier0-dsl-only-result/1', runId: RUN_ID, at: nowIso(), startedAt, finishedAt: nowIso(),
    mode: 'dsl-only',
    frozenSpecSha256: SPEC_SHA256, narrativeGate: NARRATIVE_GATE,
    result: sanitizeGroupResult(aResult ?? {}), dslChecks,
    calls: {a1a: aResult?.ledger?.A1a?.calls ?? null, a1b: null, a1c: null, a1d: null, s2: null, a2: null, build: 0, deploy: 0},
    forbiddenStagesEntered: ['A1b', 'A1c', 'A1d', 'S2', 'A2'].filter(stage => Boolean(aResult?.ledger?.[stage])),
    manualRetries: 0};
  writeJson(path.join(DATA_ROOT, 'dsl-result.json'), record);
  writeJson(path.join(DATA_ROOT, 'dsl-checks.json'), dslChecks);
  const after = verifyCodeBaseline(baseline);
  writeJson(path.join(DATA_ROOT, 'code-baseline-after.json'), {...after, checkedAt: nowIso()});
  if (!after.ok) recorder.record('code_baseline_changed', {changed: after.changed.slice(0, 20)});
  console.log(`[run] DSL-only finished: blocker=${aResult?.blocker?.code ?? 'none'} D-01..D-04=${dslChecks?.passRate ?? 'n/a'}`);
  return record;
}

/**
 * `--dsl-recheck`: re-evaluate the zero-LLM D-01..D-04 acceptance against the already
 * installed working space. It never calls a model and never re-enters Stage A1a; it is
 * only meant for re-running the *acceptance harness* (e.g. after a discovery fix) on the
 * exact DSL the live round produced.
 */
function acceptanceSummary(report, kind) {
  return {at: nowIso(), kind, passedCount: report.passedCount, total: report.total, passRate: report.passRate,
    modelCalls: report.modelCalls, buildCalls: report.buildCalls, deployCalls: report.deployCalls,
    isolated: report.workspace?.isolated ?? null,
    queryAst: report.queryAst?.replyVisible ? {id: report.queryAst.replyVisible.id,
      predicateOp: report.queryAst.replyVisible.predicateOp,
      filterCount: report.queryAst.replyVisible.filterCount,
      inputFields: report.queryAst.replyVisible.inputFields.map(input => input.id),
      orderBy: report.queryAst.replyVisible.orderBy} : null,
    failures: report.cases.filter(entry => !entry.ok).map(entry => ({id: entry.id, failures: entry.failures}))};
}

async function runDslRecheck({recorder}) {
  const record = readJson(path.join(DATA_ROOT, 'dsl-result.json'), null);
  if (!record) throw new Error(`No dsl-result.json under ${DATA_ROOT}; run --dsl-only first.`);
  const projectsRoot = path.join(AISEP_DATA, 'projects');
  const projectId = record.result?.projectId ?? null;
  const candidates = fs.existsSync(projectsRoot)
    ? fs.readdirSync(projectsRoot).map(name => path.join(projectsRoot, name)) : [];
  const projectDir = projectId && candidates.some(dir => path.basename(dir) === projectId)
    ? path.join(projectsRoot, projectId) : candidates.sort().pop() ?? null;
  if (!projectDir) throw new Error('The recorded AISEP project could not be located.');
  const space = readSpaceRecord(projectDir)?.space ?? null;
  if (!space) throw new Error('The recorded AISEP project has no installed working space.');
  const checks = runDslChecks({projectDir, space, recorder,
    formalVerification: record.result?.formalVerification ?? null,
    scratchDir: path.join(AISEP_DATA, 'dsl-acceptance')});
  const rounds = Array.isArray(record.acceptanceRounds) ? record.acceptanceRounds : [];
  if (record.dslChecks && rounds.length === 0) rounds.push(acceptanceSummary(record.dslChecks, 'first-live-acceptance'));
  const replay = acceptanceSummary(checks, 'zero-llm-replay-after-harness-fix');
  // Idempotent: a repeated --dsl-recheck replaces its own replay round instead of stacking.
  if (rounds[rounds.length - 1]?.kind === 'zero-llm-replay-after-harness-fix') rounds[rounds.length - 1] = replay;
  else rounds.push(replay);
  record.acceptanceRounds = rounds;
  record.dslChecks = checks;
  record.recheck = {at: nowIso(), kind: 'zero-llm-acceptance-replay', modelCalls: 0, rounds: rounds.length,
    note: 'Re-evaluated D-01..D-04 on the same installed space without any model call; only the acceptance harness discovery was fixed (reply topic column name, hidden-filter detection, pristine trial isolation).'};
  writeJson(path.join(DATA_ROOT, 'dsl-result.json'), record);
  writeJson(path.join(DATA_ROOT, 'dsl-checks.json'), checks);
  writeJson(path.join(DATA_ROOT, 'dsl-checks-round-1.json'), rounds[0] ?? null);
  console.log(`[run] DSL recheck (0 LLM): D-01..D-04=${checks.passRate}`);
  return record;
}

async function main() {
  const {flags} = parseArgs(process.argv.slice(2));
  if (flags.has('--offline')) {
    const record = await performOfflineCheck();
    process.exit(record.ok ? 0 : 1);
  }
  if (flags.has('--receipt')) {
    await writeReceipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--receipt-dsl')) {
    await writeDslReceipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--a2-replay')) {
    // Measure Stage A2 + B-01..B-04 on a real live draft without spending another A1a
    // round. Only the S2 seal, A2 and acceptance run; no A1a model call is made.
    ensureRunDirs();
    const {Recorder} = await import('./lib/util.mjs');
    const sourceProjectArg = (process.argv.find(arg => arg.startsWith('--source-project=')) ?? '').slice('--source-project='.length);
    if (!sourceProjectArg) throw new Error('--a2-replay requires --source-project=<project id or absolute path>.');
    // The frozen draft normally lives in an earlier run's isolated root, so a project id is
    // resolved against this run's root first and then against the step-2 root.
    const sourceRoots = [path.join(AISEP_DATA, 'projects'),
      path.join(CODE_ROOT, 'data', 'tier0-step2-scaffold-e2e-20261212-124000', 'aisep-oneagent', 'projects')];
    const sourceProjectDir = path.isAbsolute(sourceProjectArg) ? sourceProjectArg
      : sourceRoots.map(root => path.join(root, sourceProjectArg)).find(candidate => fs.existsSync(candidate)) ?? null;
    if (!sourceProjectDir || !fs.existsSync(sourceProjectDir)) throw new Error(`The source project does not exist: ${sourceProjectArg}`);
    const sourceProject = path.basename(sourceProjectDir);
    const recorder = new Recorder('a2-replay');
    recorder.record('a2_replay_start', {runId: RUN_ID, sourceProject});
    // A run whose external process exit was never confirmed keeps a global lease inside its
    // data root (deliberate AISEP safety), so a retry uses a fresh root instead of bypassing it.
    const replayRoot = process.env.TIER0_REPLAY_ROOT
      ? path.resolve(process.env.TIER0_REPLAY_ROOT)
      : path.join(DATA_ROOT, 'aisep-a2-replay');
    const {runA2Replay} = await import('./a2-replay.mjs');
    const result = await runA2Replay({recorder, sourceProjectDir, dataRoot: replayRoot, label: 'a2-replay'});
    const record = {group: 'A', at: nowIso(), mode: 'a2-replay', result: sanitizeGroupResult(result),
      acceptance: result.acceptance ?? {ok: false, failure: result.blocker}};
    writeJson(path.join(DATA_ROOT, 'a-result.json'), record);
    if (result.acceptance?.summary) writeJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), result.acceptance.summary);
    recorder.record('a2_replay_end', {at: nowIso(), blocker: result.blocker?.code ?? null,
      acceptance: result.acceptance?.summary?.passedCount ?? null});
    const written = ROUTE_A_LITE ? await writeRouteALiteReceipt({runId: RUN_ID})
      : ROUTE_A ? await writeRouteAReceipt({runId: RUN_ID}) : await writeStep2Receipt({runId: RUN_ID});
    console.log(`[run] A2 replay complete: blocker=${result.blocker?.code ?? 'none'} acceptance=${result.acceptance?.summary?.passedCount ?? 'n/a'}/4`);
    console.log(`[run] receipt: ${written.receipt}`);
    return;
  }
  if (flags.has('--receipt-step2')) {
    await writeStep2Receipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--receipt-route-a')) {
    await writeRouteAReceipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--receipt-route-a-lite')) {
    await writeRouteALiteReceipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--receipt-slim')) {
    await writeSlimReceipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--receipt-b1')) {
    await writeB1Receipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--receipt-full-bill')) {
    await writeFullBillReceipt({runId: RUN_ID});
    return;
  }
  if (flags.has('--dsl-recheck')) {
    const {Recorder} = await import('./lib/util.mjs');
    const recorder = new Recorder('recheck');
    recorder.record('recheck_start', {runId: RUN_ID, modelCalls: 0});
    await runDslRecheck({recorder});
    recorder.record('recheck_end', {at: nowIso()});
    const written = await writeDslReceipt({runId: RUN_ID});
    console.log(`[run] DSL recheck receipt: ${written.receipt}`);
    return;
  }
  if (DSL_ONLY) {
    // Step 1: Stage A1a only + D-01..D-04. S2/A2/Build/Deploy and group B stay untouched.
    const offline = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
    if (!offline?.ok) {
      console.error('[run] Offline pre-check has not passed; run `node run.mjs --offline --dsl-only` first.');
      process.exit(1);
    }
    ensureRunDirs();
    const {Recorder} = await import('./lib/util.mjs');
    const recorder = new Recorder('live');
    recorder.record('live_start', {runId: RUN_ID, mode: '--dsl-only', specSha256: SPEC_SHA256,
      narrativeGate: NARRATIVE_GATE, groupB: 'never-run', caps: CAPS.DSL, manualRetries: 0});
    try {
      await runDslPhase({recorder});
    } finally {
      recorder.record('live_end', {at: nowIso()});
    }
    const written = await writeDslReceipt({runId: RUN_ID});
    console.log(`[run] DSL-only run complete: ${written.receipt}`);
    return;
  }
  if (GROUP_A_ONLY || FAST_CONFIRM) {
    // A-group-only / slim-pipeline run: offline pre-check first, then group A only.
    // Group B is NEVER re-run; its frozen baseline is reused verbatim.
    const offline = await performOfflineCheck();
    if (!offline.ok) {
      console.error('[run] Offline pre-check failed; refusing to start the live A group.');
      process.exit(1);
    }
    ensureRunDirs();
    const {Recorder} = await import('./lib/util.mjs');
    const recorder = new Recorder('live');
    recorder.record('live_start', {runId: RUN_ID, mode: STEP2_SCAFFOLD ? 'step2-scaffold-e2e'
      : FAST_CONFIRM ? 'fast-confirm' : '--group-a-only',
      specSha256: SPEC_SHA256, narrativeGate: NARRATIVE_GATE, groupB: 'reused-frozen-baseline',
      fastConfirm: FAST_CONFIRM, a2Effort: FAST_CONFIRM ? 'low' : 'high', step2Scaffold: STEP2_SCAFFOLD});
    try {
      await runAPhase({manifest: readJson(path.join(DATA_ROOT, 'manifest.json'), null), recorder});
      await runAnalyzeA1();
    } finally {
      recorder.record('live_end', {at: nowIso()});
    }
    const written = STEP2_SCAFFOLD ? await writeStep2Receipt({runId: RUN_ID})
      : FAST_CONFIRM ? await writeSlimReceipt({runId: RUN_ID})
        : await writeFullBillReceipt({runId: RUN_ID});
    console.log(`[run] ${STEP2_SCAFFOLD ? 'step2-scaffold-e2e' : FAST_CONFIRM ? 'slim-e2e' : 'full-bill'} group-A-only run complete: ${written.receipt}`);
    return;
  }
  const live = flags.has('--live') || flags.has('--a') || flags.has('--b');
  if (!live) {
    console.log('Usage: node run.mjs --offline [--fast-confirm | --dsl-only] | --dsl-only | --live | --a | --b | --group-a-only | --fast-confirm | --step2-scaffold | --receipt | --receipt-dsl | --receipt-step2');
    return;
  }
  ensureRunDirs();
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null) ?? writeManifest();
  const offline = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
  if (!offline?.ok) throw new Error('Offline pre-check has not passed; refusing to start live model stages.');
  const {Recorder} = await import('./lib/util.mjs');
  const recorder = new Recorder('live');
  recorder.record('live_start', {runId: RUN_ID, mode: [...flags].join(' '), specSha256: SPEC_SHA256});
  try {
    if (flags.has('--a') || flags.has('--live')) await runAPhase({manifest, recorder});
    if (flags.has('--b') || flags.has('--live')) await runBPhase({manifest, recorder});
  } finally {
    recorder.record('live_end', {at: nowIso()});
  }
  await writeReceipt({runId: RUN_ID});
}

main().catch(error => {
  console.error(`[run] failed: ${error?.stack ?? error}`);
  process.exit(1);
});
