// space/stability.mjs — 稳定性与见证（CONTRACT §8）。
//
// 计算方式固定为 `complete-finite-enumeration`：对声明的完整有限候选域逐候选投影，
// 按规范化投影值分组；>1 组即存在行为见证。报告是纯函数：不读写文件，不写证据。
// 证据持久化与继承判断在 service.mjs（§8.2）。
import {canonicalHash, stripDisplay} from '../identity.mjs';
import {spaceIdentity} from './schema.mjs';
import {
  PROJECTOR_VERSION,
  buildInitialState,
  differingKeysFor,
  observerKind,
  projectCandidate,
  runTrajectory,
} from './projectors.mjs';

export const STABILITY_SCHEMA = 'aisep-rdl-stage-stability/1';
export const STABILITY_METHOD = 'complete-finite-enumeration';
export const PROJECTION_SCHEMA = 'aisep-rdl-stage-projection/1';
export const ENVIRONMENT = Object.freeze({
  modelSchema: 'aisep-requirements-model/2',
  queryModuleSchema: 'aisep-rdl-query-module/1',
  specificationSchema: 'aisep-rdl-specification/1',
  expressionVersion: 'aisep-rdl-query-expressions/1',
  simulator: 'aisep-requirements-simulator/2',
});

const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const clone = value => structuredClone(value);
const unique = list => [...new Set(list)];

// ---------------------------------------------------------------------------
// 投影缓存：投影值只依赖候选模型/查询模块内容 + 观察者/轨迹定义（projectionHash）。
// 决策只收缩候选域，不会改变同一赋值的候选；因此跨 revision 复用投影能把
// “完整有限域检查”从每次重算变成一次物化 + 增量投影（service 视图性能要求）。
// 缓存只保存纯值，不保存证据结论（证据仍由 service 按 revision 持久化）。
// ---------------------------------------------------------------------------
const PROJECTION_CACHE_LIMIT = 4096;
const projectionCache = new Map();
const semanticKeyCache = new WeakMap();

function cloneWithout(value, keys) {
  const out = clone(value);
  for (const key of keys) delete out[key];
  return out;
}

/**
 * 语义稳定的候选键：忽略候选派生 id/title/imports.modelId 等“每个候选都不同”
 * 的展示/装箱字段，这样 external-effect/repeat-semantics 这类不改变模型和查询
 * 声明的洞的不同候选共享同一次轨迹投影。
 */
function semanticCandidateKey(candidate) {
  const cached = semanticKeyCache.get(candidate);
  if (cached) return cached;
  const model = cloneWithout(stripDisplay(candidate.model ?? {}), ['id']);
  const queryModule = candidate.queryModule
    ? cloneWithout(stripDisplay(candidate.queryModule), ['id', 'imports'])
    : null;
  const key = canonicalHash({
    model,
    queries: queryModule?.queries ?? null,
    queryModuleSchema: candidate.queryModule?.schema ?? null,
  });
  semanticKeyCache.set(candidate, key);
  return key;
}

function candidateProjectionKey(projectionHash, candidate) {
  return `${projectionHash}|${semanticCandidateKey(candidate)}`;
}

function cachedProjection(space, candidate, observers, projectionHash) {
  const key = candidateProjectionKey(projectionHash, candidate);
  const hit = projectionCache.get(key);
  if (hit) {
    const out = {};
    for (const observer of observers) {
      const entry = hit[observer.id];
      if (!entry) return null;
      out[observer.id] = {
        ...entry,
        details: {cached: true, executions: {actions: 0, queries: 0}},
      };
    }
    return out;
  }
  const projected = projectCandidate(space, candidate, {observers});
  const cacheable = observers.every(observer => projected[observer.id] && !projected[observer.id].error);
  if (cacheable) {
    const slim = {};
    for (const observer of observers) {
      const entry = projected[observer.id];
      slim[observer.id] = {
        observerId: entry.observerId,
        kind: entry.kind,
        value: entry.value,
        hash: entry.hash,
      };
    }
    if (projectionCache.size >= PROJECTION_CACHE_LIMIT) {
      const oldest = projectionCache.keys().next().value;
      if (oldest !== undefined) projectionCache.delete(oldest);
    }
    projectionCache.set(key, slim);
  }
  return projected;
}


function safeHash(value, fallback = null) {
  try {
    return canonicalHash(value);
  } catch {
    return fallback;
  }
}

function sameValue(left, right) {
  if (left === right) return true;
  return safeHash(left, 'left') === safeHash(right, 'right');
}

/**
 * Universe identity. space-core's `spaceIdentity` owns the canonical universe hash
 * (§3); this module prefers it so evidence identity lines up with `buildCandidates`.
 * The local form below only keeps hand-built fixtures self-consistent if the schema
 * module is unavailable.
 */
export function fallbackUniverseHash(space) {
  try {
    const identity = spaceIdentity(space);
    if (typeof identity?.universeHash === 'string') return identity.universeHash;
  } catch {
    // fall through to the local canonical form
  }
  return localUniverseHash(space);
}

function localUniverseHash(space) {
  const holes = (space?.holes ?? []).map(hole => ({
    id: hole.id,
    kind: hole.kind,
    nonterminal: hole.nonterminal ?? null,
    valueType: hole.valueType ?? null,
    domain: hole.domain ?? null,
    alternatives: (hole.alternatives ?? []).map(alternative => ({
      id: alternative.id,
      fragmentId: alternative.fragmentId ?? null,
    })),
    activeWhen: hole.activeWhen ?? null,
  }));
  return canonicalHash({
    schema: 'aisep-rdl-space-universe/1',
    kernel: space?.kernel ?? null,
    universe: space?.universe ?? null,
    base: {
      model: space?.base?.model ?? null,
      defaults: space?.base?.defaults ?? null,
      slots: space?.base?.slots ?? null,
      capabilities: space?.base?.capabilities ?? null,
      policyFacts: space?.base?.policyFacts ?? null,
      knowledgeModuleInstances: space?.base?.knowledgeModuleInstances ?? null,
    },
    fragments: space?.fragments ?? null,
    holes,
    constraints: space?.constraints ?? null,
  });
}

export function resolveObservers(space, observerIds = null) {
  const declared = space?.observers ?? [];
  const ids = observerIds ?? declared.map(observer => observer.id);
  const resolved = [];
  const missing = [];
  for (const id of ids) {
    const observer = declared.find(entry => entry.id === id);
    if (observer) resolved.push(observer);
    else missing.push(id);
  }
  return {resolved, missing};
}

/**
 * §8.1 投影身份：观察者定义（含 projection）+ 轨迹定义 + 内核版本 + projector 版本。
 * Delegates to space-core's `spaceIdentity().projectionHashFor` so the hash persisted
 * in stability evidence matches the identity other components can recompute.
 */
export function projectionHashFor(space, observerIds = null) {
  const ids = observerIds ?? (space?.observers ?? []).map(observer => observer.id);
  try {
    return spaceIdentity(space).projectionHashFor([...ids]);
  } catch {
    return localProjectionHash(space, ids);
  }
}

function localProjectionHash(space, observerIds) {
  const {resolved, missing} = resolveObservers(space, observerIds);
  const sortedObservers = [...resolved].map(observer => clone(observer)).sort((left, right) => compareUnits(left.id, right.id));
  const trajectoryIds = unique(sortedObservers
    .map(observer => observer.projection?.trajectoryId)
    .filter(id => typeof id === 'string'))
    .sort(compareUnits);
  const trajectories = trajectoryIds
    .map(id => (space?.trajectories ?? []).find(trajectory => trajectory.id === id) ?? {id, missing: true})
    .map(trajectory => clone(trajectory));
  return canonicalHash({
    schema: PROJECTION_SCHEMA,
    projectorVersion: PROJECTOR_VERSION,
    method: STABILITY_METHOD,
    kernel: space?.kernel ?? null,
    observers: sortedObservers,
    trajectories,
    missingObserverIds: [...missing].sort(compareUnits),
  });
}

function emptyReport(observer, {universeHash, projectionHash, reason}) {
  return {
    observerId: observer.id,
    kind: observerKind(observer),
    status: 'unknown',
    stable: false,
    groups: [],
    differingKeys: [],
    evidenceIdentity: {universeHash, projectionHash, observerIds: [observer.id]},
    reason: reason?.code ?? null,
    applicableCandidateIds: [],
  };
}

function resourceReport(startedAt, executions, candidatesEvaluated) {
  return {
    wallMs: Math.max(0, Date.now() - startedAt),
    candidatesEvaluated,
    actionExecutions: executions.actions,
    queryExecutions: executions.queries,
  };
}

function stepSummary(step) {
  if (!step) return {missing: true, status: null};
  const summary = {
    stepId: step.id,
    label: step.label ?? step.id,
    kind: step.kind ?? 'action',
    actionId: step.actionId ?? null,
    queryId: step.queryId ?? null,
    status: step.status ?? null,
    reasonCodes: [...(step.reasonCodes ?? [])],
    notices: [...(step.notices ?? [])],
  };
  if (step.state) summary.state = clone(step.state);
  if (step.after) summary.state = clone(step.after);
  if (step.rows !== null && step.rows !== undefined) summary.rows = clone(step.rows);
  if (step.error) summary.error = clone(step.error);
  return summary;
}

function witnessTrajectory(space, observer, candidateA, candidateB) {
  const trajectoryId = observer?.projection?.trajectoryId;
  if (typeof trajectoryId !== 'string') return null;
  const runA = runTrajectory(space, candidateA, trajectoryId);
  const runB = runTrajectory(space, candidateB, trajectoryId);
  const ids = [];
  for (const step of runA.steps ?? []) ids.push(step.id);
  for (const step of runB.steps ?? []) if (!ids.includes(step.id)) ids.push(step.id);
  const steps = ids.map(stepId => {
    const a = (runA.steps ?? []).find(step => step.id === stepId) ?? null;
    const b = (runB.steps ?? []).find(step => step.id === stepId) ?? null;
    const summaryA = stepSummary(a);
    const summaryB = stepSummary(b);
    return {
      stepId,
      label: a?.label ?? b?.label ?? stepId,
      kind: a?.kind ?? b?.kind ?? 'action',
      values: {candidateA: summaryA, candidateB: summaryB},
      differingKeys: differingKeysFor(summaryA, summaryB),
      statuses: {candidateA: a?.status ?? null, candidateB: b?.status ?? null},
    };
  });
  return {
    trajectoryId,
    initial: {
      candidateA: buildInitialState(space, candidateA, null),
      candidateB: buildInitialState(space, candidateB, null),
    },
    steps,
  };
}

function candidateSummary(candidate) {
  return {
    id: candidate.id,
    assignment: clone(candidate.assignment ?? {}),
    summary: candidate.key ?? candidate.id,
  };
}

/**
 * §8.1：对 stage 的必要观察做完整有限候选域比较。
 *
 * @param {object} options
 *   space          需求空间
 *   candidates     buildCandidates 结果（也接受裸数组）
 *   stageContract  阶段契约（取 observerIds）
 *   observerIds    可选子集（callers 可传子集）
 *   universeHash   可选；缺省用 candidates.universeHash，最后回退本地规范化
 */
export function checkStageStability({space, candidates, stageContract = null, observerIds = null, universeHash = null} = {}) {
  const startedAt = Date.now();
  const requestedIds = observerIds ?? stageContract?.observerIds ?? (space?.observers ?? []).map(observer => observer.id);
  const {resolved, missing} = resolveObservers(space, requestedIds);
  const participating = resolved.filter(observer => observerKind(observer) !== 'system-validation');
  const candidateList = Array.isArray(candidates) ? candidates : (candidates?.candidates ?? []);
  const candidateStatus = Array.isArray(candidates) ? null : (candidates?.status ?? null);
  const valid = candidateList.filter(candidate => candidate && candidate.valid !== false);
  const resolvedUniverseHash = universeHash
    ?? (Array.isArray(candidates) ? null : candidates?.universeHash)
    ?? fallbackUniverseHash(space);
  const projectionHash = projectionHashFor(space, resolved.map(observer => observer.id));
  const unknowns = [];
  const executions = {actions: 0, queries: 0};

  let domainReason = null;
  if (candidateStatus && candidateStatus !== 'sat') {
    domainReason = {
      code: candidateStatus === 'unsat' ? 'DOMAIN_UNSAT' : 'DOMAIN_UNKNOWN',
      message: `Candidate domain status is ${candidateStatus}; stability cannot be decided`,
    };
  } else if (!valid.length) {
    domainReason = {code: 'NO_APPLICABLE_CANDIDATES', message: 'No valid candidate exists in the declared finite domain'};
  }
  for (const observerId of missing) {
    unknowns.push({observerId, code: 'OBSERVER_UNKNOWN', message: `Observer ${observerId} is not declared by the space`});
  }

  const projectionsByCandidate = new Map();
  if (!domainReason) {
    for (const candidate of valid) {
      let projected = {};
      try {
        projected = cachedProjection(space, candidate, participating, projectionHash) ?? {};
      } catch (error) {
        projectionsByCandidate.set(candidate.id, {});
        unknowns.push({
          candidateId: candidate.id,
          code: error?.code ?? 'PROJECTION_FAILED',
          message: String(error?.message ?? error),
        });
        continue;
      }
      projectionsByCandidate.set(candidate.id, projected);
      for (const observer of participating) {
        const projectedObserver = projected[observer.id];
        const details = projectedObserver?.details?.executions;
        if (details) {
          executions.actions += details.actions ?? 0;
          executions.queries += details.queries ?? 0;
        }
        if (projectedObserver?.error) {
          unknowns.push({
            candidateId: candidate.id,
            observerId: observer.id,
            code: projectedObserver.error.code,
            message: projectedObserver.error.message,
          });
        }
      }
    }
  }

  const observerReports = [];
  for (const observer of participating) {
    if (domainReason) {
      observerReports.push(emptyReport(observer, {universeHash: resolvedUniverseHash, projectionHash, reason: domainReason}));
      continue;
    }
    const conditional = observer.conditional ?? null;
    const applicable = conditional
      ? valid.filter(candidate => {
        const assignment = candidate.assignment ?? {};
        return Object.hasOwn(assignment, conditional.holeId) && sameValue(assignment[conditional.holeId], conditional.equals);
      })
      : valid;
    const applicableCandidateIds = applicable.map(candidate => candidate.id);
    if (!applicable.length) {
      const reason = {code: 'NO_APPLICABLE_CANDIDATES', message: `Observer ${observer.id} is conditional and no candidate satisfies its condition`};
      unknowns.push({observerId: observer.id, code: reason.code, message: reason.message});
      observerReports.push(emptyReport(observer, {universeHash: resolvedUniverseHash, projectionHash, reason}));
      continue;
    }
    const groups = new Map();
    const order = [];
    let unknown = null;
    for (const candidate of applicable) {
      const projected = projectionsByCandidate.get(candidate.id)?.[observer.id];
      if (!projected) {
        unknown = unknown ?? {code: 'PROJECTION_MISSING', message: `No projection for observer ${observer.id} and candidate ${candidate.id}`};
        continue;
      }
      if (projected.error) {
        unknown = unknown ?? {
          code: projected.error.code,
          message: projected.error.message,
          diagnostics: projected.error.diagnostics,
        };
        continue;
      }
      if (typeof projected.hash !== 'string') {
        unknown = unknown ?? {code: 'PROJECTION_HASH_MISSING', message: `Observer ${observer.id} produced no projection hash`};
        continue;
      }
      if (!groups.has(projected.hash)) {
        groups.set(projected.hash, {valueHash: projected.hash, value: clone(projected.value), candidateIds: []});
        order.push(projected.hash);
      }
      groups.get(projected.hash).candidateIds.push(candidate.id);
    }
    let status;
    let reason = null;
    if (unknown) {
      status = 'unknown';
      reason = {code: unknown.code, message: unknown.message};
    } else if (groups.size > 1) {
      status = 'unstable';
    } else if (groups.size === 1) {
      status = 'stable';
    } else {
      status = 'unknown';
      reason = {code: 'NO_APPLICABLE_CANDIDATES', message: `Observer ${observer.id} produced no comparable projection`};
    }
    if (reason && !unknowns.some(entry => entry.observerId === observer.id)) {
      unknowns.push({observerId: observer.id, code: reason.code, message: reason.message});
    }
    const grouped = order.map(valueHash => groups.get(valueHash));
    const differingKeys = status === 'unstable'
      ? differingKeysFor(grouped[0].value, grouped[1].value)
      : [];
    observerReports.push({
      observerId: observer.id,
      kind: observerKind(observer),
      status,
      stable: status === 'stable',
      groups: grouped,
      differingKeys,
      evidenceIdentity: {universeHash: resolvedUniverseHash, projectionHash, observerIds: [observer.id]},
      reason: reason?.code ?? null,
      applicableCandidateIds,
    });
  }

  const reportsForMissing = missing.map(observerId => ({
    observerId,
    kind: null,
    status: 'unknown',
    stable: false,
    groups: [],
    differingKeys: [],
    evidenceIdentity: {universeHash: resolvedUniverseHash, projectionHash, observerIds: [observerId]},
    reason: 'OBSERVER_UNKNOWN',
    applicableCandidateIds: [],
  }));

  const allReports = [...observerReports, ...reportsForMissing];
  let status;
  let reason = domainReason;
  if (allReports.some(report => report.status === 'unstable')) {
    status = 'unstable';
    reason = null;
  } else if (domainReason || allReports.some(report => report.status === 'unknown')) {
    status = 'unknown';
    if (!reason) {
      const firstUnknown = allReports.find(report => report.status === 'unknown');
      reason = firstUnknown?.reason ? {code: firstUnknown.reason, message: `Observer ${firstUnknown.observerId} is unknown`} : {code: 'UNKNOWN', message: 'Stability could not be decided'};
    }
  } else {
    status = 'stable';
    reason = null;
  }

  let witness = null;
  if (status === 'unstable') {
    const unstable = observerReports.find(report => report.status === 'unstable');
    const groups = unstable.groups
      .map((group, index) => ({group, index}))
      .sort((left, right) => right.group.candidateIds.length - left.group.candidateIds.length || left.index - right.index);
    const first = groups[0]?.group;
    const second = groups[1]?.group;
    if (first && second) {
      const candidateA = valid.find(candidate => candidate.id === first.candidateIds[0]);
      const candidateB = valid.find(candidate => candidate.id === second.candidateIds[0]);
      if (candidateA && candidateB) {
        const observer = participating.find(entry => entry.id === unstable.observerId);
        const differingKeys = differingKeysFor(first.value, second.value);
        witness = {
          observerId: unstable.observerId,
          candidateA: candidateSummary(candidateA),
          candidateB: candidateSummary(candidateB),
          differingKeys,
          trajectory: observer ? witnessTrajectory(space, observer, candidateA, candidateB) : null,
        };
      }
    }
  }

  return {
    schema: STABILITY_SCHEMA,
    stageId: stageContract?.id ?? null,
    atRevision: space?.revision ?? null,
    universeHash: resolvedUniverseHash,
    projectionHash,
    method: STABILITY_METHOD,
    environment: {...ENVIRONMENT},
    domain: {
      candidateCount: candidateList.length,
      applicableCandidateIds: valid.map(candidate => candidate.id),
      observerIds: [...requestedIds],
    },
    status,
    stable: status === 'stable',
    reason: reason ?? null,
    observerReports: allReports,
    witness,
    resource: resourceReport(startedAt, executions, valid.length),
    unknowns,
  };
}

function unknownReasonStatus(domainReason) {
  if (!domainReason) return null;
  return 'unknown';
}

/** Human-facing compact summary used by service views. */
export function summarizeStability(report) {
  if (!report) return null;
  return {
    status: report.status,
    stable: report.stable,
    method: report.method,
    domain: {
      candidateCount: report.domain?.candidateCount ?? 0,
      observerIds: [...(report.domain?.observerIds ?? [])],
      applicableCandidateCount: (report.domain?.applicableCandidateIds ?? []).length,
    },
    unstableObserverIds: (report.observerReports ?? []).filter(entry => entry.status === 'unstable').map(entry => entry.observerId),
    unknownObserverIds: (report.observerReports ?? []).filter(entry => entry.status === 'unknown').map(entry => entry.observerId),
    witness: report.witness ?? null,
    projectionHash: report.projectionHash,
    universeHash: report.universeHash,
    atRevision: report.atRevision,
    candidateCount: report.domain?.candidateCount ?? 0,
    resource: report.resource ?? null,
  };
}
