// space/evidence.mjs — 系统验证证据（CONTRACT §10）。
//
// 两类检查都必须“真实执行”：
// * persistence-readback：父进程在本进程内跑轨迹并执行尾部查询，然后把候选
//   （model/queryModule/specification）与轨迹终态写进 os.tmpdir() 的 JSON，用
//   spawnSync 启动一个**独立 Node 子进程**（evidence-worker.mjs）。子进程重新
//   import 引擎、重新编译 specification、核对 spec/model 身份并执行同一组查询；
//   父进程比较两侧的 status/rows 哈希。不是 in-process 冒充进程重启。
// * role-refusals：用确定性模拟器真实执行：同一动作/状态/输入下，允许角色必须
//   allowed，未授权角色必须 denied（ROLE_DENIED）且状态逐字节不变。
//
// 临时目录用 os.tmpdir()+随机名，try/finally 清理；失败/超时如实返回 ok:false。
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {canonicalHash} from '../identity.mjs';
import {executeQuery} from '../query-executor.mjs';
import {executeRequirementAction} from '../simulator.mjs';
import {buildInitialState, candidateSpecification, runTrajectory} from './projectors.mjs';
import {fallbackUniverseHash} from './stability.mjs';

export const SYSTEM_VALIDATION_SCHEMA = 'aisep-rdl-system-validation/1';
export const EVIDENCE_REQUEST_SCHEMA = 'aisep-rdl-evidence-request/1';
export const WORKER_SCHEMA = 'aisep-rdl-evidence-worker/1';
export const VALIDATION_METHODS = Object.freeze({
  'persistence-readback': 'isolated-process-json-readback',
  'role-refusals': 'deterministic-simulator-refusals',
});
export const VALIDATION_SCOPES = Object.freeze({
  'persistence-readback': "An independent Node subprocess reads the serialized candidate and final state; no database, concurrency or actual persistence medium.",
  'role-refusals': "The deterministic simulator executes as candidate roles; no actual identity system, network or concurrency.",
});
export const DEFAULT_CHECKS = Object.freeze(['persistence-readback', 'role-refusals']);

const DEFAULT_WORKER_PATH = fileURLToPath(new URL('./evidence-worker.mjs', import.meta.url));
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const clone = value => structuredClone(value);
const unique = list => [...new Set(list)];

const diagnostic = (code, message, extra = {}) => ({code, message, ...extra});

function canonicalEqual(left, right) {
  try {
    return canonicalHash(left) === canonicalHash(right);
  } catch {
    return false;
  }
}

function resolveTrajectory(space, trajectory) {
  if (trajectory && typeof trajectory === 'object') return trajectory;
  if (typeof trajectory === 'string') return (space?.trajectories ?? []).find(entry => entry.id === trajectory) ?? null;
  return null;
}

function queryActorRoles(candidate, queryId) {
  const declaration = (candidate?.queryModule?.queries ?? []).find(query => query.id === queryId);
  const allowed = [...(declaration?.allowedRoles ?? [])].sort(compareUnits);
  return allowed.length ? [allowed[0]] : [];
}

/** Synthesize a deterministic explicit input for an action's declared input fields. */
export function synthesizeInput(fields, model = {}) {
  const input = {};
  const valueFor = (valueType, depth = 0) => {
    if (!valueType || depth > 4) return undefined;
    switch (valueType.kind) {
      case 'bool':
        return false;
      case 'text':
        return 'probe';
      case 'integer':
        return 1;
      case 'enum': {
        const term = (model.terms ?? []).find(entry => entry.id === valueType.enumId);
        return term?.members?.[0] ?? null;
      }
      case 'entityRef': {
        const entity = (model.entities ?? []).find(entry => entry.id === valueType.entityId);
        return entity?.id ?? null;
      }
      case 'list':
        return [];
      case 'record': {
        const record = {};
        for (const field of valueType.fields ?? []) {
          const value = valueFor(field.valueType, depth + 1);
          if (value === undefined) return undefined;
          record[field.id] = value;
        }
        return record;
      }
      default:
        return undefined;
    }
  };
  for (const field of fields ?? []) {
    if (field.nullable) {
      input[field.id] = null;
      continue;
    }
    const value = valueFor(field.valueType);
    if (value === undefined) return null;
    if (field.nonEmpty && value === '') return null;
    input[field.id] = value;
  }
  return input;
}

// ---------------------------------------------------------------------------
// persistence-readback: parent in-process result vs isolated child result.
// ---------------------------------------------------------------------------
function persistenceReadback({space, candidate, trajectory, universeHash, queryIds, workerPath, timeoutMs}) {
  const entry = {
    id: 'persistence-readback',
    label: "Persistence readback (independent Node subprocess)",
    ok: false,
    method: VALIDATION_METHODS['persistence-readback'],
    scope: VALIDATION_SCOPES['persistence-readback'],
    expected: null,
    observed: null,
    diagnostics: [],
  };
  const run = runTrajectory(space, candidate, trajectory.id);
  if (run.error) {
    entry.diagnostics.push(diagnostic('TRAJECTORY_RUN_FAILED', String(run.error.message ?? 'Trajectory execution failed'), {engineCode: run.error.code}));
    entry.expected = {candidateId: candidate.id, trajectoryId: trajectory.id, status: 'failed'};
    return entry;
  }
  const finalState = run.finalState;
  const ids = (queryIds ?? (candidate?.queryModule?.queries ?? []).map(query => query.id)).slice(0, 8);
  let specification;
  let specIdentity;
  try {
    ({specification, specIdentity} = candidateSpecification(candidate));
  } catch (error) {
    entry.diagnostics.push(diagnostic('SPECIFICATION_UNAVAILABLE', String(error?.message ?? error)));
    return entry;
  }
  const inProcess = [];
  try {
    for (const queryId of ids) {
      const result = executeQuery(queryId, {
        specification,
        world: clone(finalState),
        input: {},
        actorRoles: queryActorRoles(candidate, queryId),
        actorId: null,
        specIdentity,
      });
      inProcess.push({queryId, status: result.status, rows: result.rows, hash: canonicalHash({status: result.status, rows: result.rows})});
    }
  } catch (error) {
    entry.diagnostics.push(diagnostic(error?.code ?? 'IN_PROCESS_QUERY_FAILED', String(error?.message ?? error)));
    return entry;
  }
  const modelCanonicalHash = canonicalHash(specification.model);
  const expected = {
    candidateId: candidate.id ?? null,
    modelCanonicalHash,
    specHash: specIdentity?.specHash ?? null,
    finalStateHash: canonicalHash(finalState),
    queries: inProcess.map(query => ({queryId: query.queryId, status: query.status, hash: query.hash})),
  };
  entry.expected = expected;

  const directory = path.join(os.tmpdir(), `aisep-evidence-${randomUUID()}`);
  const requestPath = path.join(directory, 'request.json');
  const resultPath = path.join(directory, 'result.json');
  try {
    fs.mkdirSync(directory, {recursive: true});
    const request = {
      schema: EVIDENCE_REQUEST_SCHEMA,
      candidate: {
        id: candidate.id ?? null,
        model: specification.model,
        queryModule: candidate.queryModule ?? null,
        specification,
        specIdentity,
      },
      finalState,
      modelCanonicalHash,
      expectedSpecHash: specIdentity?.specHash ?? null,
      queries: ids.map(queryId => ({queryId, input: {}, actorRoles: queryActorRoles(candidate, queryId)})),
    };
    fs.writeFileSync(requestPath, JSON.stringify(request));
    const child = spawnSync(process.execPath, [workerPath ?? DEFAULT_WORKER_PATH, requestPath, resultPath], {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (child.error || child.signal || child.status !== 0) {
      entry.observed = {
        exitStatus: child.status ?? null,
        signal: child.signal ?? null,
        workerError: child.error ? String(child.error.message ?? child.error) : null,
        stderr: typeof child.stderr === 'string' ? child.stderr.slice(0, 2000) : '',
      };
      entry.diagnostics.push(diagnostic('ISOLATED_PROCESS_FAILED', 'Independent Node worker did not complete successfully'));
      return entry;
    }
    if (!fs.existsSync(resultPath)) {
      entry.diagnostics.push(diagnostic('ISOLATED_RESULT_MISSING', 'Independent Node worker produced no result JSON'));
      return entry;
    }
    let workerResult = null;
    try {
      workerResult = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    } catch (error) {
      entry.diagnostics.push(diagnostic('ISOLATED_RESULT_INVALID', `Cannot parse worker result JSON: ${String(error?.message ?? error)}`));
      return entry;
    }
    entry.observed = {
      pid: workerResult.pid ?? null,
      nodeVersion: workerResult.nodeVersion ?? null,
      modelCanonicalHash: workerResult.modelCanonicalHash ?? null,
      specHash: workerResult.specHash ?? null,
      finalStateHash: workerResult.finalStateHash ?? null,
      queries: (workerResult.queries ?? []).map(query => ({queryId: query.queryId, status: query.status, hash: query.hash})),
      diagnostics: workerResult.diagnostics ?? [],
    };
    if (workerResult.schema !== WORKER_SCHEMA) entry.diagnostics.push(diagnostic('ISOLATED_SCHEMA_MISMATCH', `Worker schema ${String(workerResult.schema)} is not ${WORKER_SCHEMA}`));
    if (!workerResult.ok) entry.diagnostics.push(diagnostic('ISOLATED_PROCESS_REPORTED_FAILURE', 'Worker reported ok:false'));
    if (workerResult.modelCanonicalHash !== expected.modelCanonicalHash) entry.diagnostics.push(diagnostic('MODEL_HASH_MISMATCH', 'Serialized model canonical hash differs in the isolated process'));
    if (expected.specHash && workerResult.specHash !== expected.specHash) entry.diagnostics.push(diagnostic('SPEC_HASH_MISMATCH', 'Recompiled specHash differs in the isolated process'));
    if (workerResult.finalStateHash !== expected.finalStateHash) entry.diagnostics.push(diagnostic('WORLD_HASH_MISMATCH', 'Serialized terminal state hash differs in the isolated process'));
    const childHashes = new Map((workerResult.queries ?? []).map(query => [query.queryId, query]));
    for (const query of inProcess) {
      const childQuery = childHashes.get(query.queryId);
      if (!childQuery) {
        entry.diagnostics.push(diagnostic('QUERY_RESULT_MISSING', `Worker did not execute ${query.queryId}`));
        continue;
      }
      if (childQuery.status !== query.status) entry.diagnostics.push(diagnostic('QUERY_STATUS_MISMATCH', `${query.queryId} status ${String(childQuery.status)} != ${String(query.status)}`));
      if (childQuery.hash !== query.hash) entry.diagnostics.push(diagnostic('QUERY_ROWS_MISMATCH', `${query.queryId} rows differ between processes`));
    }
    entry.ok = entry.diagnostics.length === 0;
    return entry;
  } catch (error) {
    entry.diagnostics.push(diagnostic('ISOLATED_PROCESS_UNAVAILABLE', String(error?.message ?? error)));
    return entry;
  } finally {
    try {
      fs.rmSync(directory, {recursive: true, force: true});
    } catch {
      // Cleanup is best-effort; evidence already records what happened.
    }
  }
}

// ---------------------------------------------------------------------------
// role-refusals: deterministic simulator, real allow/deny executions.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// role-refusals：确定性模拟器真实执行「允许 / 拒绝」对。
//
// 真实 LLM 空间的动作 guard 常依赖状态与输入（例如 return.quantity <= borrowed、
// daysLate <= 30）。只用“轨迹终态 + 一个合成输入”会在 guard/状态不满足时把授权角色
// 执行也判成 denied，从而误报证据失败。这里按契约要求：
//   1) 优先使用轨迹中真正执行过该动作的那一步：从初态重放到该步之前，用该步记录的
//      input 与 actorRoles 执行授权角色（allowed），再用未授权角色/匿名 actor 执行（denied）；
//   2) 退回确定性候选：输入字段的最小合法值/min+1/1/0、bool false/true、text ""/probe、
//      轨迹出现过的输入映射；在初态、轨迹每步之前状态、终态上分别尝试；
//   3) 所有尝试都失败才 ok:false，并把每次尝试的 actionId/input/stateHash/reasonCodes
//      写入 diagnostics（截断以防证据过大）。
// 整个过程只调用确定性 executeRequirementAction，不伪造结果。
// ---------------------------------------------------------------------------
function stateFingerprint(state) {
  try {
    return canonicalHash(state);
  } catch {
    return null;
  }
}

function intCandidatesFor(field) {
  const minimum = Number.isSafeInteger(field?.minimum) ? field.minimum : 0;
  const values = [minimum, minimum + 1, 1, 0, minimum + 2];
  const out = [];
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < minimum) continue;
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

function fieldCandidateValues(field, model) {
  const valueType = field?.valueType ?? {};
  if (field?.nullable) return [null, ...fieldCandidateValues({...field, nullable: false}, model)];
  switch (valueType.kind) {
    case 'integer':
      return intCandidatesFor(field);
    case 'bool':
      return [false, true];
    case 'text': {
      const candidates = field?.nonEmpty ? ['probe', 'x'] : ['', 'probe'];
      return candidates;
    }
    case 'enum': {
      const term = (model.terms ?? []).find(entry => entry.id === valueType.enumId);
      const members = Array.isArray(term?.members) ? term.members : [];
      const out = [];
      for (const member of [members[0], members[members.length - 1]]) {
        if (typeof member === 'string' && !out.includes(member)) out.push(member);
      }
      return out.length ? out : ['probe'];
    }
    case 'entityRef': {
      const entity = (model.entities ?? []).find(entry => entry.id === valueType.entityId);
      return entity?.id ? [entity.id] : [];
    }
    case 'list':
      return [[]];
    case 'record': {
      const record = {};
      for (const element of valueType.fields ?? []) {
        const values = fieldCandidateValues(element, model);
        if (!values.length) return [];
        record[element.id] = values[0];
      }
      return [record];
    }
    default:
      return [];
  }
}

/** 生成确定性的输入组合（cross product，上限 limit），全部覆盖声明字段。 */
function syntheticInputCandidates(fields, model, limit = 12) {
  const declared = Array.isArray(fields) ? fields : [];
  if (!declared.length) return [{}];
  let combinations = [{}];
  for (const field of declared) {
    const values = fieldCandidateValues(field, model);
    if (!values.length) return [];
    const next = [];
    for (const base of combinations) {
      for (const value of values) {
        next.push({...base, [field.id]: clone(value)});
        if (next.length >= limit * 4) break;
      }
      if (next.length >= limit * 4) break;
    }
    combinations = next;
    if (!combinations.length) return [];
  }
  // 去重并截断。
  const out = [];
  const seen = new Set();
  for (const input of combinations) {
    const key = JSON.stringify(input);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(input);
    if (out.length >= limit) break;
  }
  return out;
}

function traceStates(space, candidate, trajectory, run) {
  const states = [];
  const seen = new Set();
  const push = (label, state) => {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return;
    const fingerprint = stateFingerprint(state);
    if (!fingerprint || seen.has(fingerprint)) return;
    seen.add(fingerprint);
    states.push({label, state: clone(state), stateHash: fingerprint});
  };
  push('initial', buildInitialState(space, candidate, trajectory ?? null));
  if (run && !run.error) {
    for (const step of run.steps ?? []) {
      if (step?.before && typeof step.before === 'object') push('before:' + String(step.id), step.before);
    }
    push('final', run.finalState);
  }
  return states;
}

function trajectoryInputCandidates(run, action, model) {
  const candidates = [];
  const seen = new Set();
  for (const step of run?.steps ?? []) {
    if ((step.kind ?? 'action') !== 'action' || step.actionId !== action.id) continue;
    if (!step.input || typeof step.input !== 'object' || Array.isArray(step.input)) continue;
    const completed = clone(step.input);
    // 轨迹步骤输入在真实候选里是完整的；若模型/编译器允许缺省某些字段，用合成值补齐，
    // 否则 executeRequirementAction 会以 INPUT_INVALID 拒绝。
    for (const field of action.inputFields ?? []) {
      if (Object.hasOwn(completed, field.id)) continue;
      const values = fieldCandidateValues(field, model);
      if (!values.length) continue;
      completed[field.id] = clone(values[0]);
    }
    const key = JSON.stringify(completed);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({input: completed, source: 'trajectory', stepId: step.id});
  }
  return candidates;
}

function roleRefusals({space, candidate, trajectory}) {
  const entry = {
    id: 'role-refusals',
    label: "Role-denial evidence (deterministic simulator)",
    ok: false,
    method: VALIDATION_METHODS['role-refusals'],
    scope: VALIDATION_SCOPES['role-refusals'],
    expected: null,
    observed: {pairs: [], attempts: []},
    diagnostics: [],
  };
  const model = candidate?.model;
  if (!model || typeof model !== 'object') {
    entry.diagnostics.push(diagnostic('MODEL_MISSING', 'Role refusals require a materialized candidate model'));
    return entry;
  }
  const roles = (model.roles ?? []).map(role => role.id);
  const restricted = (model.actions ?? []).filter(action => Array.isArray(action.allowedRoles) && action.allowedRoles.length > 0);
  entry.expected = {
    candidateId: candidate.id ?? null,
    roles,
    restrictedActionIds: restricted.map(action => action.id),
    requirement: 'at least one allowed and one denied execution; denial must be ROLE_DENIED and preserve state (outside role, or anonymous actor when the policy grants every declared role). Authorized executions are replayed from trajectory steps when available and otherwise searched over deterministic state/input candidates.',
  };
  if (!restricted.length) {
    entry.diagnostics.push(diagnostic('NO_ROLE_RESTRICTED_ACTION', 'Candidate declares no role-restricted action; a refusal cannot be constructed'));
    return entry;
  }
  let run = null;
  if (trajectory) run = runTrajectory(space, candidate, trajectory.id);
  const states = traceStates(space, candidate, trajectory, run);
  if (!states.length) {
    entry.diagnostics.push(diagnostic('WORLD_UNAVAILABLE', 'No explicit world state is available for role refusal execution'));
    return entry;
  }
  // A trusted execution identity is required by commands that record the actor; this
  // harness supplies a synthetic trusted principal exactly as a real authenticated
  // execution would. It is not a business fact and never enters the candidate or space.
  const validationActor = Object.freeze({id: 'system.validation.actor'});
  const attemptLog = [];
  const MAX_ATTEMPTS = 400;
  const recordAttempt = (attempt) => {
    if (attemptLog.length >= 64) return;
    attemptLog.push(attempt);
  };
  const pairs = [];
  let attemptCount = 0;
  let budgetExceeded = false;

  for (const action of restricted.slice(0, 8)) {
    const allowedRoles = [...new Set(action.allowedRoles)].sort(compareUnits);
    // 拒绝主体：动作策略之外的所有已声明角色；若策略授予全部角色，则用匿名 actor（无角色）。
    const outsideRoles = roles.filter(role => !action.allowedRoles.includes(role));
    const denialSets = outsideRoles.length ? outsideRoles.map(role => [role]) : [[]];
    const inputCandidates = [
      ...trajectoryInputCandidates(run, action, model),
      ...syntheticInputCandidates(action.inputFields ?? [], model, 12)
        .map(input => ({input, source: 'synthetic', stepId: null})),
    ].slice(0, 18);
    if (!inputCandidates.length) {
      entry.diagnostics.push(diagnostic('INPUT_NOT_SYNTHESIZABLE', 'Cannot synthesize declared input for ' + action.id, {actionId: action.id}));
      continue;
    }
    let found = false;
    for (const stateEntry of states) {
      if (found || budgetExceeded) break;
      for (const inputEntry of inputCandidates) {
        if (found || budgetExceeded) break;
        for (const allowedRole of allowedRoles.slice(0, 2)) {
          if (found || budgetExceeded) break;
          attemptCount += 1;
          if (attemptCount > MAX_ATTEMPTS) {
            budgetExceeded = true;
            break;
          }
          let allowedObservation = null;
          try {
            allowedObservation = executeRequirementAction(model, {
              entityId: action.entityId,
              state: clone(stateEntry.state),
              actionId: action.id,
              actorRoles: [allowedRole],
              actor: validationActor,
              input: clone(inputEntry.input),
            });
          } catch (error) {
            recordAttempt({
              actionId: action.id,
              stateLabel: stateEntry.label,
              stateHash: stateEntry.stateHash,
              input: clone(inputEntry.input),
              source: inputEntry.source,
              stepId: inputEntry.stepId ?? null,
              actorRoles: [allowedRole],
              phase: 'authorized',
              status: null,
              reasonCodes: [],
              errorCode: error?.code ?? 'EXECUTION_THREW',
            });
            continue;
          }
          if (allowedObservation.status !== 'allowed') {
            recordAttempt({
              actionId: action.id,
              stateLabel: stateEntry.label,
              stateHash: stateEntry.stateHash,
              input: clone(inputEntry.input),
              source: inputEntry.source,
              stepId: inputEntry.stepId ?? null,
              actorRoles: [allowedRole],
              phase: 'authorized',
              status: allowedObservation.status,
              reasonCodes: [...(allowedObservation.reasonCodes ?? [])],
              errorCode: null,
            });
            continue;
          }
          for (const denialRoles of denialSets) {
            if (found || budgetExceeded) break;
            attemptCount += 1;
            if (attemptCount > MAX_ATTEMPTS) {
              budgetExceeded = true;
              break;
            }
            let deniedObservation = null;
            try {
              deniedObservation = executeRequirementAction(model, {
                entityId: action.entityId,
                state: clone(stateEntry.state),
                actionId: action.id,
                actorRoles: [...denialRoles],
                actor: validationActor,
                input: clone(inputEntry.input),
              });
            } catch (error) {
              recordAttempt({
                actionId: action.id,
                stateLabel: stateEntry.label,
                stateHash: stateEntry.stateHash,
                input: clone(inputEntry.input),
                source: inputEntry.source,
                stepId: inputEntry.stepId ?? null,
                actorRoles: [...denialRoles],
                phase: 'denied',
                status: null,
                reasonCodes: [],
                errorCode: error?.code ?? 'EXECUTION_THREW',
              });
              continue;
            }
            const deniedByRole = deniedObservation.status === 'denied' && (deniedObservation.reasonCodes ?? []).includes('ROLE_DENIED');
            const stateUnchanged = canonicalEqual(deniedObservation.state, stateEntry.state);
            if (deniedByRole && stateUnchanged) {
              pairs.push({
                actionId: action.id,
                entityId: action.entityId,
                input: clone(inputEntry.input),
                source: inputEntry.source,
                stepId: inputEntry.stepId ?? null,
                stateLabel: stateEntry.label,
                stateHash: stateEntry.stateHash,
                authorizedRole: allowedRole,
                deniedRoles: [...denialRoles],
                deniedRole: denialRoles[0] ?? null,
                deniedAnonymous: denialRoles.length === 0,
                authorizedStatus: allowedObservation.status,
                deniedStatus: deniedObservation.status,
                deniedReasonCodes: [...(deniedObservation.reasonCodes ?? [])],
                stateUnchanged,
              });
              found = true;
              break;
            }
            recordAttempt({
              actionId: action.id,
              stateLabel: stateEntry.label,
              stateHash: stateEntry.stateHash,
              input: clone(inputEntry.input),
              source: inputEntry.source,
              stepId: inputEntry.stepId ?? null,
              actorRoles: [...denialRoles],
              phase: 'denied',
              status: deniedObservation.status,
              reasonCodes: [...(deniedObservation.reasonCodes ?? [])],
              errorCode: null,
            });
          }
        }
      }
    }
  }
  entry.observed = {
    pairs,
    attempts: attemptLog,
    attemptCount,
    states: states.map(entryState => entryState.label),
    budgetExceeded,
  };
  const hasAllowed = pairs.length > 0;
  const hasDenied = pairs.some(pair => pair.deniedStatus === 'denied' && pair.deniedReasonCodes.includes('ROLE_DENIED') && pair.stateUnchanged);
  if (!hasAllowed) entry.diagnostics.push(diagnostic('ALLOWED_COVERAGE_MISSING', 'No allowed execution was covered over trajectory steps and deterministic state/input candidates'));
  if (!hasDenied) entry.diagnostics.push(diagnostic('REFUSED_COVERAGE_MISSING', 'No refused execution was covered'));
  if (budgetExceeded) entry.diagnostics.push(diagnostic('ROLE_REFUSAL_BUDGET', 'Role refusal search stopped at the deterministic attempt budget'));
  entry.ok = hasAllowed && hasDenied && !budgetExceeded;
  if (!entry.ok) {
    for (const attempt of attemptLog.slice(0, 24)) {
      entry.diagnostics.push({
        code: 'ROLE_REFUSAL_ATTEMPT_FAILED',
        message: 'action ' + attempt.actionId + ' (' + attempt.phase + ') on ' + attempt.stateLabel + ' returned ' + String(attempt.status) + ' ' + (attempt.reasonCodes ?? []).join(',') + (attempt.errorCode ? ' [' + attempt.errorCode + ']' : ''),
        actionId: attempt.actionId,
        stateLabel: attempt.stateLabel,
        stateHash: attempt.stateHash,
        input: attempt.input,
        actorRoles: attempt.actorRoles,
        source: attempt.source,
        stepId: attempt.stepId,
        status: attempt.status,
        reasonCodes: attempt.reasonCodes,
      });
    }
  }
  return entry;
}

/**
 * §10: run the requested system-validation checks for one candidate + trajectory.
 * Every check reports method, scope, expected, observed and diagnostics; `ok` is true
 * only when all executed checks are true. Never throws for engine failures.
 */
export function runSystemValidation({space, candidate, trajectory, checks = null, universeHash = null, queryIds = null, workerPath = DEFAULT_WORKER_PATH, timeoutMs = 30000} = {}) {
  const executedAt = new Date().toISOString();
  const requested = unique(checks ?? DEFAULT_CHECKS);
  const resolvedTrajectory = resolveTrajectory(space, trajectory);
  const results = [];
  for (const checkId of requested) {
    if (checkId === 'persistence-readback') {
      if (!resolvedTrajectory) {
        results.push({
          id: 'persistence-readback',
          label: "Persistence readback (independent Node subprocess)",
          ok: false,
          method: VALIDATION_METHODS['persistence-readback'],
          scope: VALIDATION_SCOPES['persistence-readback'],
          expected: null,
          observed: null,
          diagnostics: [diagnostic('TRAJECTORY_UNKNOWN', 'System validation requires a declared trajectory')],
        });
        continue;
      }
      results.push(persistenceReadback({space, candidate, trajectory: resolvedTrajectory, universeHash, queryIds, workerPath, timeoutMs}));
      continue;
    }
    if (checkId === 'role-refusals') {
      results.push(roleRefusals({space, candidate, trajectory: resolvedTrajectory}));
      continue;
    }
    results.push({
      id: checkId,
      label: checkId,
      ok: false,
      method: 'unsupported',
      scope: "Unknown check",
      expected: null,
      observed: null,
      diagnostics: [diagnostic('VALIDATION_CHECK_UNSUPPORTED', `Unsupported system validation check ${checkId}`)],
    });
  }
  const model = candidate?.model ?? null;
  const modelHash = candidate?.modelHash ?? (model ? canonicalHash(model) : null);
  return {
    schema: SYSTEM_VALIDATION_SCHEMA,
    candidateId: candidate?.id ?? null,
    modelHash,
    universeHash: universeHash ?? candidate?.universeHash ?? fallbackUniverseHash(space),
    checks: results,
    ok: results.length > 0 && results.every(check => check.ok),
    executedAt,
  };
}

