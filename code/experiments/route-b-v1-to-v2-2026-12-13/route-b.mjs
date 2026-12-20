// Route B Gate 2: rebuild the legal V1 runtime host with zero model calls, evolve
// the frozen V1 requirement Space through the native conversation protocol, seal
// the result with the deterministic fast-confirm and verify the V2 gates in memory.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {startServer} from '../../agent-v1/server/index.mjs';
import {loadModelProviders, createModelRouter} from '../../agent-v1/server/model-providers.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {readRequirementsConversation} from '../../agent-v1/server/requirements/space/hci/conversation.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {validateStructuralEvolutionSpace} from '../../agent-v1/server/requirements/space/hci/structural-evolution.mjs';

import {StageBudget} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
import {createBudgetedModelClient} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/model.mjs';
import {loadDotEnv, nowIso, readJson, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {NARRATIVE_GATE, STAGE_LIMITS} from '../tier0-oneagent-vs-dsh-2026-12-12/a-group.mjs';

import {buildV1Host, prepareEvolutionHost} from './lib/v1-host.mjs';
import {readDevelopmentInput} from './lib/app-client.mjs';
import {checkV2Gates as checkDslGates, storageOf, verifyV2InMemory} from './lib/v2-gates.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const GROUP_A = path.join(WORK_ROOT, 'group-a');
const V2_FILE = path.join(WORK_ROOT, 'v2-requirement.txt');
// Each run may pin its own directory: recorded evidence must never be cleaned up
// by a later stage that reuses the same path.
const DATA_ROOT = process.env.ROUTE_B_DATA_ROOT ?? path.join(WORK_ROOT, 'host');
const V1_DATA_ROOT = path.join(WORK_ROOT, 'v1-host');
const MAX_SCOPE_ROUNDS = Number(process.env.ROUTE_B_SCOPE_ROUNDS ?? 3);
const REUSE_HOST = process.env.ROUTE_B_REUSE_HOST === '1';

const events = [];
const record = (type, data = {}) => {
  const entry = {at: nowIso(), stage: 'route-b', type, ...data};
  events.push(entry);
  console.log('[' + entry.at.slice(11, 19) + '] ' + type + (data.code ? ' ' + data.code : '') + (data.status ? ' ' + data.status : ''));
};

function assert(condition, message, code = 'ROUTE_B_ERROR') {
  if (!condition) throw Object.assign(new Error(message), {code});
}

/** The four V2 DSL gates plus the zero-LLM in-memory execution proof. */
export function checkV2Gates(space, model, profile) {
  const dsl = checkDslGates(model, profile);
  const memory = verifyV2InMemory(space);
  return {gates: [...dsl, {id: 'D2-MEMORY', ok: memory.ok === true, checks: memory.checks}], memory};
}

function scopeConfirmationOf(scope) {
  return {
    scopeHash: scope.scopeHash,
    targets: (scope.targets ?? []).map(target => ({kind: target.kind, id: target.id, objectHash: target.objectHash,
      ...(typeof target.parentId === 'string' ? {parentId: target.parentId} : {})})),
  };
}

/**
 * Multi-round scope confirmation: one related-scope request from the synthesizer is
 * answered with a fresh confirm-feedback round (at most MAX_SCOPE_ROUNDS) until the
 * candidate is prepared or the request stops making progress.
 */
export async function confirmUntilCandidate({http, projectId, projectDir, scope, budget, record,
  requestPrefix = 'route-b.confirm'}) {
  const rounds = [];
  let current = scope;
  for (let round = 1; current && round <= MAX_SCOPE_ROUNDS; round += 1) {
    const confirmation = scopeConfirmationOf(current);
    const requestId = `${requestPrefix}.${round}`;
    const startedAt = Date.now();
    const confirmed = await http(`/api/projects/${projectId}/requirement-space/conversation`, {method: 'POST',
      timeoutMs: Math.max(30_000, budget.remainingMs), body: {intent: 'confirm-feedback', requestId,
        feedbackRequestId: current.requestId, expectedRevision: current.revision ?? 0, scopeConfirmation: confirmation}});
    const turn = readRequirementsConversation(projectDir).turns.find(item => item.requestId === requestId)
      ?? readRequirementsConversation(projectDir).turns.at(-1);
    rounds.push({round, scopeHash: current.scopeHash, targets: confirmation.targets.length, status: confirmed.status,
      turnStatus: turn?.status ?? null, code: turn?.result?.code ?? null, wallMs: Date.now() - startedAt});
    record('scope_round', {round, status: confirmed.status, turnStatus: turn?.status ?? null});
    if (confirmed.status !== 200) {
      return {rounds, turn, blocker: {code: turn?.result?.code ?? `SCOPE_CONFIRM_HTTP_${confirmed.status}`,
        message: String(confirmed.json?.message ?? confirmed.json?.error ?? confirmed.text).slice(0, 600)}};
    }
    if (turn?.status === 'candidate' && turn?.requestId === requestId) return {rounds, turn, blocker: null};
    if (turn?.status === 'blocked') {
      return {rounds, turn, blocker: {code: turn?.result?.code ?? 'EVOLUTION_BLOCKED',
        message: String(turn?.result?.message ?? '').slice(0, 600),
        diagnostics: (turn?.result?.diagnostics ?? []).slice(0, 6)}};
    }
    const next = turn?.result?.scopeProposal ?? null;
    if (!next) return {rounds, turn, blocker: {code: 'EVOLUTION_NO_CANDIDATE',
      message: 'The conversation turn produced neither a structural candidate nor a related-scope request.'}};
    if (next.scopeHash === current.scopeHash) {
      return {rounds, turn, blocker: {code: 'EVOLUTION_SCOPE_NO_PROGRESS',
        message: 'The related-scope request did not expand the confirmed scope.'}};
    }
    current = next;
  }
  return {rounds, turn: null, blocker: {code: 'EVOLUTION_SCOPE_EXHAUSTED',
    message: `No structural candidate was prepared within ${MAX_SCOPE_ROUNDS} scope rounds.`}};
}

export async function adoptCandidate({http, projectId, projectDir, turn, budget, record}) {
  const requestId = `route-b.adopt.${Date.now().toString(36)}`;
  const reviewedChanges = (turn?.result?.changes ?? []).map(change => change.id).filter(Boolean);
  assert(reviewedChanges.length > 0, 'The prepared candidate lists no reviewed changes.', 'EVOLUTION_REVIEW_EMPTY');
  const adopted = await http(`/api/projects/${projectId}/requirement-space/conversation`, {method: 'POST',
    timeoutMs: Math.max(30_000, budget.remainingMs), body: {intent: 'adopt', requestId, candidateId: turn.requestId,
      reviewedChanges, text: 'Apply the reviewed V2 requirement changes.'}});
  const after = readRequirementsConversation(projectDir).turns.find(item => item.requestId === requestId);
  record('candidate_adopted', {status: adopted.status, turnStatus: after?.status ?? null});
  assert(adopted.status === 200 && after?.status === 'adopted',
    `Candidate adoption failed: ${adopted.status} ${String(adopted.text ?? adopted.json?.message ?? '').slice(0, 400)}`,
    'ADOPT_FAILED');
  return {status: adopted.status, turnStatus: after.status, reviewedChanges: reviewedChanges.length,
    impact: after?.result?.impact ?? null, working: after?.result?.working ?? null};
}

async function main() {
  const v2 = fs.readFileSync(V2_FILE, 'utf8');
  const sourceSpace = readSpaceRecord(GROUP_A)?.space ?? null;
  assert(sourceSpace, 'The cloned group-a project has no V1 working space.', 'V1_SPACE_MISSING');
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env,
    AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1', AISEP_DSH_EFFORT: 'low'};
  const registry = loadModelProviders(env);
  const config = {...resolveModelConfig(env), maxRetries: 0};
  const router = createModelRouter(registry, config);
  let active = new StageBudget({stage: 'setup', wallMs: 180_000, label: 'server/project setup', events: {record}});
  const modelClient = createBudgetedModelClient({router, budgetFor: () => active, events: {record}, requireEffort: 'low'});
  const result = {schema: 'route-b-gate2/2', at: nowIso(), v2Sha256: null, host: null, projectId: null,
    spaces: {}, conversation: null, s2: null, gates: [], memory: null, storage: {}, usage: {}, blocker: null,
    warnings: []};

  try {
    const {createHash} = await import('node:crypto');
    result.v2Sha256 = createHash('sha256').update(Buffer.from(v2, 'utf8')).digest('hex');
    assert(result.v2Sha256 === 'cb9cd1de5cd00c995d9199032e258e756950eb10324372c23e9fa9ef46356852',
      'The frozen V2 requirement text changed.', 'V2_REQUIREMENT_CHANGED');
    // Phase 0: rebuild the legal V1 runtime host with zero model calls. It is the
    // retained predecessor that DEPLOYMENT_CONTINUATION and V2-00 depend on.
    if (process.env.ROUTE_B_V1_HOST !== '0') {
      const priorHost = REUSE_HOST ? readJson(path.join(V1_DATA_ROOT, 'v1-host-result.json'), null) : null;
      result.host = priorHost && !priorHost.blocker ? {...priorHost, reused: true} : await buildV1Host({
        dataRoot: V1_DATA_ROOT, v1Space: sourceSpace, sourceProjectDir: GROUP_A, env, modelClient, record});
      writeJson(path.join(V1_DATA_ROOT, 'v1-host-result.json'), result.host);
      record('v1_host_ready', {code: result.host.blocker?.code ?? 'READY',
        stop: result.host.stop?.terminationConfirmed === true});
      assert(!result.host.blocker, `The V1 host rebuild is blocked: ${JSON.stringify(result.host.blocker)}`,
        result.host.blocker?.code ?? 'V1_HOST_FAILED');
      if (process.env.ROUTE_B_HOST_ONLY === '1') {
        writeJson(path.join(DATA_ROOT, 'gate2-result.json'), result);
        writeJson(path.join(DATA_ROOT, 'gate2-events.json'), events);
        record('host_only_finished');
        return result;
      }
    }

    // Phase 1: evolve the isolated V1 Space through the native conversation protocol.
    let server = null;
    try {
      const host = await prepareEvolutionHost({dataRoot: DATA_ROOT, v1Space: sourceSpace, env, modelClient, record});
      server = host.server;
      const http = host.http;
      const projectId = host.projectId;
      result.projectId = projectId;
      const projectDir = host.projectDir;
      const v1 = readSpaceRecord(projectDir).space;
      result.spaces.v1 = {revision: v1.revision, working: workingIdentity(v1).hash,
        entities: (v1.base?.model?.entities ?? []).length, actions: (v1.base?.model?.actions ?? []).length};
      active.finish('completed');

      const conversation = new StageBudget({stage: 'V2-A1', wallMs: 6 * 60_000, label: 'V2 requirement evolution', events: {record}});
      active = conversation;
      const requestId = 'route-b-v2-' + Date.now().toString(36);
      const turn = await http(`/api/projects/${projectId}/requirement-space/conversation`, {method: 'POST',
        timeoutMs: conversation.remainingMs, body: {intent: 'requirements', requestId, text: v2, topic: 'V2 topic locking'}});
      const first = readRequirementsConversation(projectDir).turns.find(item => item.requestId === requestId);
      result.conversation = {status: turn.status, requestId, turnStatus: first?.status ?? null,
        scopeTargets: (first?.result?.scopeProposal?.targets ?? []).length, blocker: null, rounds: []};
      record('conversation_turn', {status: turn.status, turnStatus: first?.status ?? null});
      assert(turn.status === 200, `Conversation failed: ${turn.status} ${String(turn.text).slice(0, 300)}`, 'CONVERSATION_FAILED');

      const scope = first?.result?.scopeProposal ?? null;
      assert(scope, 'The evolution turn returned no related-object scope proposal.', 'EVOLUTION_NO_SCOPE');
      const confirmed = await confirmUntilCandidate({http, projectId, projectDir, scope, budget: conversation, record});
      result.conversation.rounds = confirmed.rounds;
      if (confirmed.blocker) {
        result.conversation.blocker = confirmed.blocker;
        throw Object.assign(new Error(confirmed.blocker.message), {code: confirmed.blocker.code, fatal: true});
      }
      result.conversation.candidate = {turnStatus: confirmed.turn.status, requestId: confirmed.turn.requestId,
        changes: (confirmed.turn.result?.changes ?? []).length,
        warnings: (confirmed.turn.result?.proposal?.warnings ?? []).length};
      const adoption = await adoptCandidate({http, projectId, projectDir, turn: confirmed.turn, budget: conversation, record});
      result.conversation.adopt = adoption;
      result.conversation.status = 200;
      result.usage.a1 = conversation.finish('completed');
      const afterAdopt = readSpaceRecord(projectDir).space;
      result.spaces.afterA1 = {revision: afterAdopt.revision, working: workingIdentity(afterAdopt).hash,
        entities: (afterAdopt.base?.model?.entities ?? []).length, actions: (afterAdopt.base?.model?.actions ?? []).length};
      assert(afterAdopt.revision > v1.revision, 'Adoption did not advance the working revision.', 'ADOPT_NO_PROGRESS');

      // Phase 2: deterministic V2 release (0 LLM).
      const s2 = new StageBudget({stage: 'V2-S2', ...STAGE_LIMITS.S2, label: 'V2 fast-confirm', events: {record}});
      active = s2;
      const working = workingIdentity(readSpaceRecord(projectDir).space);
      const release = await http(`/api/projects/${projectId}/requirement-space/releases`, {method: 'POST',
        timeoutMs: STAGE_LIMITS.S2.wallMs, body: {action: 'fast-confirm', requestId: 'route-b.v2.fast-confirm',
          workingRevision: working.revision, workingHash: working.hash, confirmed: true,
          includeApplicationEnvironment: true, replaceApplicationEnvironment: true}});
      record('s2_fast_confirm', {status: release.status, code: release.json?.error ?? null});
      assert(release.status === 200 && release.json?.ok === true,
        `V2 fast-confirm failed: ${release.status} ${String(release.text).slice(0, 400)}`, 'V2_FAST_CONFIRM_FAILED');
      result.s2 = {release: {baselineId: release.json.baselineId, releaseHash: release.json.releaseHash,
        inputHash: release.json.inputHash ?? null}, modelCalls: 0};
      result.usage.s2 = s2.finish('completed');
      const v2Space = readSpaceRecord(projectDir).space;
      result.spaces.v2 = {revision: v2Space.revision, working: workingIdentity(v2Space).hash,
        entities: (v2Space.base?.model?.entities ?? []).length, actions: (v2Space.base?.model?.actions ?? []).length};

      const development = readDevelopmentInput(projectDir);
      assert(development, 'The V2 release wrote no development input.', 'V2_DEVELOPMENT_INPUT_MISSING');
      const gates = checkV2Gates(v2Space, v2Space.base?.model ?? {}, development.profile);
      result.gates = gates.gates;
      result.memory = {ok: gates.memory.ok, checks: gates.memory.checks};
      result.storage.v2 = storageOf(development.profile);
      const v1Profile = readDevelopmentInput(GROUP_A)?.profile ?? null;
      result.storage.v1 = storageOf(v1Profile);
      result.storage.equal = JSON.stringify(result.storage.v1) === JSON.stringify(result.storage.v2);
      const evolution = validateStructuralEvolutionSpace(v2Space);
      result.warnings = evolution.warnings ?? [];
      const failed = gates.gates.filter(gate => !gate.ok).map(gate => gate.id);
      if (failed.length) result.blocker = {code: 'D2_GATE_FAILED', failed,
        memory: (gates.memory.checks ?? []).filter(check => !check.ok).slice(0, 8)};
    } finally {
      try { if (server) await server.close(); } catch { /* best effort */ }
    }
  } catch (error) {
    result.blocker = {code: error?.code ?? 'ROUTE_B_ERROR', message: String(error?.message ?? error).slice(0, 900),
      ...(error?.diagnostics ? {diagnostics: error.diagnostics.slice(0, 6)} : {})};
    record('blocked', {code: result.blocker.code});
  }
  writeJson(path.join(DATA_ROOT, 'gate2-result.json'), result);
  writeJson(path.join(DATA_ROOT, 'gate2-events.json'), events);
  console.log(JSON.stringify({blocker: result.blocker, gates: result.gates.map(gate => [gate.id, gate.ok]),
    storageEqual: result.storage.equal, spaces: result.spaces, usage: result.usage}, null, 2));
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch(error => { console.error(error); process.exit(1); });
}
export {main};
