// space/stage.mjs — 阶段契约、Ready 五条件、阶段产物与重开分析（CONTRACT §9）。
//
// 三个函数都是确定性纯函数：只读取传入的 space / closure / stability / evidence，
// 不写文件。证据与产物的持久化由 service.mjs 负责（同一事务内写 space.evidence /
// space.artifacts 与事件）。
import {canonicalHash} from '../identity.mjs';
import {projectionHashFor} from './stability.mjs';

export const STAGE_CONTRACT_SCHEMA = 'aisep-rdl-stage-contract/1';
export const STAGE_READINESS_SCHEMA = 'aisep-rdl-stage-readiness/1';
export const STAGE_ARTIFACT_SCHEMA = 'aisep-rdl-stage-artifact/1';
export const REOPEN_PLAN_SCHEMA = 'aisep-rdl-reopen-plan/1';
export const STABILITY_EVIDENCE_SCHEMA = 'aisep-rdl-stability-evidence/1';
export const VALIDATION_EVIDENCE_SCHEMA = 'aisep-rdl-validation-evidence/1';

const clone = value => structuredClone(value);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const unique = list => [...new Set(list)];

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

function sameJson(left, right) {
  if (left === right) return true;
  try {
    return canonicalHash(left) === canonicalHash(right);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 索引与通用判定。
// ---------------------------------------------------------------------------
export function stageById(space, stageId) {
  return (space?.stageContracts ?? []).find(stage => stage.id === stageId) ?? null;
}

export function orderedStages(space) {
  return [...(space?.stageContracts ?? [])].sort((left, right) => (left.order ?? 0) - (right.order ?? 0) || compareUnits(left.id, right.id));
}

export function holeById(space, holeId) {
  return (space?.holes ?? []).find(hole => hole.id === holeId) ?? null;
}

export function observerById(space, observerId) {
  return (space?.observers ?? []).find(observer => observer.id === observerId) ?? null;
}

/** 决策事件是唯一事实来源（space 的 hole 上不写 resolution，避免与 store 关闭校验冲突）。 */
export function effectiveHoleDecision(space, holeId) {
  if (typeof holeId !== 'string') return null;
  const decisions = space?.decisions ?? [];
  const retracted = retractedDecisionIds(space);
  const stack = [];
  for (const decision of decisions) {
    if (!decision || decision.holeId !== holeId) continue;
    if (decision.op === 'retract') continue;
    if (retracted.has(decision.id)) continue;
    if (['confirm', 'replace', 'defer'].includes(decision.op)) stack.push(decision);
  }
  return stack.length ? stack[stack.length - 1] : null;
}

/** 当前有效决策：最近一次未撤回的 confirm/replace。 */
export function currentDecision(space, hole) {
  const decision = effectiveHoleDecision(space, typeof hole === 'string' ? hole : hole?.id);
  return decision && ['confirm', 'replace'].includes(decision.op) ? decision : null;
}

/** 洞的当前已决值；没有有效决策时为 undefined。 */
export function resolvedValue(space, hole) {
  const decision = currentDecision(space, hole);
  if (decision) return decision.value;
  return hole?.resolution?.value;
}

/** 洞的有效状态（由决策历史推导；defer 未撤回时是 deferred）。 */
export function effectiveHoleStatus(space, holeId) {
  const decision = effectiveHoleDecision(space, holeId);
  if (!decision) {
    const declared = holeById(space, holeId)?.status;
    return declared === 'out_of_scope' ? 'out_of_scope' : 'undecided';
  }
  return decision.op === 'defer' ? 'deferred' : 'resolved';
}

/** 洞的延期目标阶段（有效 defer 决策的 targetStageId）。 */
export function deferredToStageId(space, hole) {
  const decision = effectiveHoleDecision(space, typeof hole === 'string' ? hole : hole?.id);
  return decision?.op === 'defer' ? (decision.targetStageId ?? null) : null;
}

function retractedDecisionIds(space) {
  return new Set((space?.decisions ?? []).filter(entry => entry.op === 'retract').map(entry => entry.retractedDecisionId));
}

/** 有效洞：没有 activeWhen，或 activeWhen 所指洞已决为等值；未决时按“可能激活”处理。 */
export function holeActive(space, hole, values = new Map()) {
  const condition = hole?.activeWhen;
  if (!condition) return true;
  const current = values.has(condition.holeId) ? values.get(condition.holeId) : resolvedValue(space, holeById(space, condition.holeId));
  if (current === undefined) return true;
  return sameJson(current, condition.equals);
}

export function resolvedValueMap(space) {
  const values = new Map();
  for (const hole of space?.holes ?? []) {
    const value = resolvedValue(space, hole);
    if (value !== undefined) values.set(hole.id, value);
  }
  return values;
}

function obligationIndex(space, closure) {
  const index = new Map();
  for (const obligation of space?.seeds?.obligations ?? []) index.set(obligation.id, obligation);
  for (const obligation of closure?.obligations ?? []) index.set(obligation.id, obligation);
  return index;
}

function obligationSummaries(space, closure) {
  return [...obligationIndex(space, closure).values()].map(obligation => ({
    id: obligation.id,
    kind: obligation.kind,
    targetId: obligation.targetId,
    discharge: obligation.discharge ?? null,
    targetStageId: obligation.targetStageId ?? null,
    source: obligation.source ?? 'seed',
    conditional: obligation.conditional === true,
    activeInCandidateIds: [...(obligation.activeInCandidateIds ?? [])],
    deferredToStageId: obligation.deferredToStageId ?? null,
  }));
}

function obligationDeactivated(obligation) {
  return obligation?.deactivatedByApplicability === true
    || (obligation?.conditional === true && (obligation?.activeInCandidateIds?.length ?? 0) === 0);
}

function obligationSatisfiedNow(space, obligation, closure, stability) {
  if (!obligation) return false;
  if (obligationDeactivated(obligation)) return true;
  switch (obligation.kind) {
    case 'decision':
    case 'structure':
      return holeById(space, obligation.targetId)?.status === 'resolved';
    case 'observation':
    case 'behavior': {
      const report = (stability?.observerReports ?? []).find(entry => entry.observerId === obligation.targetId);
      return report?.status === 'stable';
    }
    case 'validation':
      return findValidationEvidence(space, obligation.id).length > 0;
    case 'required-capability': {
      const required = obligation.requiresCapabilityIds ?? obligation.requiredCapabilityIds ?? [];
      if (!required.length) return true;
      const facts = closure?.facts ?? {};
      const candidates = Object.values(facts);
      if (!candidates.length) return false;
      return candidates.every(candidate => required.every(id => (candidate?.capabilityIds ?? []).includes(id)));
    }
    default:
      return false;
  }
}

function countValidCandidates(candidates, closure) {
  if (Array.isArray(candidates)) return candidates.filter(candidate => candidate?.valid !== false).length;
  if (candidates && Array.isArray(candidates.validCandidateIds)) return candidates.validCandidateIds.length;
  if (candidates && Array.isArray(candidates.candidates)) return candidates.candidates.filter(candidate => candidate?.valid !== false).length;
  const facts = closure?.facts;
  return facts && typeof facts === 'object' ? Object.keys(facts).length : 0;
}

function domainStatus(candidates, closure) {
  if (candidates && !Array.isArray(candidates) && typeof candidates.status === 'string') return candidates.status;
  if (Array.isArray(candidates)) return candidates.length ? 'sat' : 'unsat';
  if (closure?.status === 'ok') return 'sat';
  return closure?.status ?? 'unknown';
}

function validCandidateList(candidates, closure) {
  const list = Array.isArray(candidates)
    ? candidates
    : Array.isArray(candidates?.candidates)
      ? candidates.candidates
      : null;
  if (list) return list.filter(candidate => candidate?.valid !== false);
  const ids = candidates?.validCandidateIds ?? Object.keys(closure?.facts ?? {});
  return ids.map(id => ({id, assignment: null}));
}

// ---------------------------------------------------------------------------
// 证据查询。
// ---------------------------------------------------------------------------
export function findValidationEvidence(space, obligationId, extraEvidence = null) {
  const evidence = extraEvidence ?? space?.evidence ?? [];
  return evidence.filter(entry => entry?.schema === VALIDATION_EVIDENCE_SCHEMA
    && Array.isArray(entry.obligationIds)
    && entry.obligationIds.includes(obligationId)
    && entry.ok !== false);
}

function latestRecordedAt(list) {
  const times = list.map(entry => Date.parse(entry?.recordedAt ?? entry?.executedAt ?? '') || 0);
  return times.length ? Math.max(...times) : 0;
}

function validationEvidenceMatches(space, evidence, obligationId, universeHash, modelHash) {
  const matching = (evidence ?? []).filter(entry => entry?.schema === VALIDATION_EVIDENCE_SCHEMA
    && Array.isArray(entry.obligationIds)
    && entry.obligationIds.includes(obligationId)
    && entry.ok !== false);
  return matching.filter(entry => {
    if (universeHash && entry.universeHash !== universeHash) return false;
    if (modelHash && entry.modelHash && entry.modelHash !== modelHash) return false;
    const recordedAt = Date.parse(entry.recordedAt ?? entry.executedAt ?? '') || 0;
    const latestDecisionAt = latestRecordedAt(space?.decisions ?? []);
    return recordedAt >= latestDecisionAt;
  });
}

/**
 * 找到当前空间某阶段仍有效的稳定性证据（身份 = universeHash + projectionHash + 观察者覆盖）。
 * 返回证据 id 或 null。
 */
export function findStabilityEvidence(space, stageId, {universeHash = null, projectionHash = null, observerIds = null} = {}) {
  const required = observerIds ?? stageById(space, stageId)?.observerIds ?? [];
  const evidence = space?.evidence ?? [];
  const matches = evidence.filter(entry => entry?.schema === STABILITY_EVIDENCE_SCHEMA
    && entry.stageId === stageId
    && entry.status === 'stable'
    && (universeHash === null || entry.universeHash === universeHash)
    && (projectionHash === null || entry.projectionHash === projectionHash)
    && required.every(id => (entry.observerIds ?? []).includes(id)));
  if (!matches.length) return null;
  return matches[matches.length - 1].id;
}

// ---------------------------------------------------------------------------
// 阶段契约（§9.1）。
// ---------------------------------------------------------------------------
export function buildStageContract(space, stageId, closure = null) {
  const stage = stageById(space, stageId);
  if (!stage) throw fail('SPACE_STAGE_UNKNOWN', `Stage ${String(stageId)} is not declared by the space`, {targetId: stageId});
  const index = obligationIndex(space, closure);
  const mandatory = [...(stage.mandatoryObligationIds ?? [])];
  const obligations = mandatory
    .map(id => index.get(id) ?? null)
    .filter(Boolean)
    .map(obligation => ({
      id: obligation.id,
      kind: obligation.kind,
      targetId: obligation.targetId ?? null,
      discharge: obligation.discharge ?? null,
      targetStageId: obligation.targetStageId ?? null,
      source: obligation.source ?? 'seed',
      conditional: obligation.conditional === true,
      activeInCandidateIds: [...(obligation.activeInCandidateIds ?? [])],
      deferredToStageId: obligation.deferredToStageId ?? null,
    }));
  const contract = {
    schema: STAGE_CONTRACT_SCHEMA,
    id: stage.id,
    title: stage.title ?? stage.id,
    order: stage.order ?? 0,
    deliveryTask: stage.deliveryTask ?? '',
    scopeId: stage.scopeId ?? space.scope?.id ?? null,
    requiredStageIds: [...(stage.requiredStageIds ?? [])],
    observerIds: [...(stage.observerIds ?? [])],
    obligationIds: obligations.map(obligation => obligation.id),
    obligations,
    deferrableObligationIds: [...(stage.deferrableObligationIds ?? [])],
    evidencePolicy: stage.evidencePolicy ?? '',
    decisionAuthorityRole: stage.decisionAuthorityRole ?? null,
    deliveryOutputs: [...(stage.deliveryOutputs ?? [])],
  };
  contract.contractHash = canonicalHash(contract);
  return contract;
}

// ---------------------------------------------------------------------------
// Ready 五条件（§9.1）。
// ---------------------------------------------------------------------------
function blocker(id, code, message, action) {
  return {id, code, message, action};
}

function witnessHoleId(space, stability) {
  const witness = stability?.witness;
  if (!witness) return null;
  const values = resolvedValueMap(space);
  for (const holeId of Object.keys(witness.candidateA?.assignment ?? {})) {
    if (values.has(holeId)) continue;
    if (!sameJson(witness.candidateA.assignment[holeId], witness.candidateB?.assignment?.[holeId])) return holeId;
  }
  return null;
}

// ---------------------------------------------------------------------------
// P0-1 来源覆盖（sourceCovered）：无台账的旧空间按 legacy 通过。
// ---------------------------------------------------------------------------
export function sourceLedgerSnapshot(space) {
  const ledger = space?.sourceLedger;
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) {
    return {hasLedger: false, legacy: true, clauses: [], obligations: [], coverage: null, coverageHash: null, inputTextHash: null};
  }
  const clauses = Array.isArray(ledger.clauses) ? ledger.clauses : [];
  const obligations = Array.isArray(ledger.obligations) ? ledger.obligations : [];
  const coverage = ledger.coverage && typeof ledger.coverage === 'object' ? ledger.coverage : null;
  const uncoveredClauseIds = coverage && Array.isArray(coverage.uncoveredClauseIds)
    ? [...coverage.uncoveredClauseIds]
    : clauses.filter(clause => !Array.isArray(clause?.sourceIds) || clause.sourceIds.length === 0).map(clause => clause.id);
  return {
    hasLedger: true,
    legacy: false,
    clauses,
    obligations,
    coverage: coverage
      ? {
        totalClauses: coverage.totalClauses ?? clauses.length,
        coveredClauses: coverage.coveredClauses ?? (clauses.length - uncoveredClauseIds.length),
        uncoveredClauseIds,
      }
      : {totalClauses: clauses.length, coveredClauses: clauses.length - uncoveredClauseIds.length, uncoveredClauseIds},
    coverageHash: typeof ledger.coverageHash === 'string' ? ledger.coverageHash : null,
    inputTextHash: typeof ledger.inputTextHash === 'string' ? ledger.inputTextHash : null,
  };
}

function sourceCoveredBlockers(space, stageId) {
  const snapshot = sourceLedgerSnapshot(space);
  if (!snapshot.hasLedger) return {condition: {ok: true, legacy: true}, blockers: [], snapshot};
  const blockers = [];
  for (const clauseId of snapshot.coverage.uncoveredClauseIds) {
    blockers.push(blocker(
      `${stageId}:sourceCovered:${clauseId}:SOURCE_COVERAGE_INCOMPLETE`,
      'SOURCE_COVERAGE_INCOMPLETE',
      `Source coverage is incomplete: clause ${clauseId} is not covered by any source text`,
      {kind: 'open-source', targetId: clauseId},
    ));
  }
  for (const obligation of snapshot.obligations) {
    if (obligation?.status === 'confirmed') continue;
    blockers.push(blocker(
      `${stageId}:sourceCovered:${obligation?.id}:SOURCE_REVIEW_PENDING`,
      'SOURCE_REVIEW_PENDING',
      `Source obligation ${String(obligation?.id)} awaits user review and confirmation (current status: ${String(obligation?.status)})`,
      {kind: 'review-source', targetId: String(obligation?.id)},
    ));
  }
  const confirmed = snapshot.obligations.filter(obligation => obligation?.status === 'confirmed').length;
  return {
    condition: {
      ok: blockers.length === 0,
      legacy: false,
      coverage: {...snapshot.coverage},
      coverageHash: snapshot.coverageHash,
      totalObligations: snapshot.obligations.length,
      confirmedObligations: confirmed,
      blockers,
    },
    blockers,
    snapshot,
  };
}

export function checkReady({space, stageContract, closure = null, stability = null, evidence = null, candidates = null, identity = null} = {}) {
  const stageId = stageContract?.id ?? null;
  const index = obligationIndex(space, closure);
  const evidenceList = evidence ?? space?.evidence ?? [];
  const stage = stageById(space, stageId);
  const universeHash = identity?.universeHash ?? stability?.universeHash ?? null;
  const uniqueCandidateList = validCandidateList(candidates, closure);
  const uniqueModelHash = uniqueCandidateList.length === 1 ? uniqueCandidateList[0].modelHash ?? null : null;
  const blockers = [];
  const deferred = [];

  // 1. nonEmpty.
  const status = domainStatus(candidates ?? closure, closure);
  const validCount = countValidCandidates(candidates, closure);
  const nonEmptyBlockers = [];
  if (!(status === 'sat' && validCount > 0)) {
    if (status === 'unsat' || (status === 'sat' && validCount === 0)) {
      nonEmptyBlockers.push(blocker(
        `${stageId}:nonEmpty:CONFLICT`,
        'CONFLICT',
        `Candidate domain is empty (status ${status}); resolve the conflicting requirements`,
        {kind: 'resolve-conflict', targetId: space?.id ?? 'space'},
      ));
    } else {
      nonEmptyBlockers.push(blocker(
        `${stageId}:nonEmpty:UNKNOWN`,
        'UNKNOWN',
        `Candidate domain status is ${status}; adjust the enumeration budget and retry`,
        {kind: 'adjust-budget', targetId: space?.universe?.id ?? space?.id ?? 'space'},
      ));
    }
  }
  const conditions = {
    nonEmpty: {ok: nonEmptyBlockers.length === 0, detail: `status=${status}, valid=${validCount}`},
    covered: {ok: true, blockers: []},
    stable: {ok: true, unstableObserverIds: [], unknownObserverIds: []},
    authorized: {ok: true, blockers: []},
    evidenceReady: {ok: true, blockers: []},
    sourceCovered: {ok: true, legacy: true},
  };

  // 2. covered: every mandatory obligation of the stage.
  const stageObligationIds = [...(stageContract?.obligationIds ?? (stageContract?.obligations ?? []).map(obligation => obligation.id))];
  const coveredBlockers = [];
  for (const obligationId of stageObligationIds) {
    const obligation = index.get(obligationId) ?? (stageContract?.obligations ?? []).find(entry => entry.id === obligationId) ?? null;
    if (!obligation) {
      coveredBlockers.push(blocker(`${stageId}:covered:${obligationId}:OBLIGATION_UNKNOWN`, 'OBLIGATION_UNKNOWN', `Obligation ${obligationId} is not resolved by the current closure`, {kind: 'open-hole', targetId: obligationId}));
      continue;
    }
    if (obligationDeactivated(obligation)) continue;
    const targetId = obligation.targetId ?? '';
    switch (obligation.kind) {
      case 'decision': {
        const hole = holeById(space, targetId);
        if (!hole) {
          coveredBlockers.push(blocker(`${stageId}:covered:${obligationId}:TARGET_UNKNOWN`, 'OBLIGATION_TARGET_UNKNOWN', `Decision obligation target ${targetId} is not a hole`, {kind: 'open-hole', targetId}));
          break;
        }
        if (hole.status === 'resolved' && currentDecision(space, hole)) break;
        const deferredAllowed = (stageContract?.deferrableObligationIds ?? []).includes(obligationId);
        if (hole.status === 'deferred' && deferredAllowed) {
          deferred.push({...obligation, deferredToStageId: hole.deferredToStageId ?? null});
          break;
        }
        coveredBlockers.push(blocker(`${stageId}:covered:${obligationId}:DECISION_PENDING`, 'DECISION_PENDING', `Hole ${hole.title ?? hole.id} still needs a confirmed decision`, {kind: 'open-hole', targetId: hole.id}));
        break;
      }
      case 'structure': {
        const hole = holeById(space, targetId);
        const resolved = hole?.status === 'resolved';
        const value = resolved ? resolvedValue(space, hole) : undefined;
        const instantiated = resolved && uniqueCandidateList.every(candidate => !candidate.assignment || sameJson(candidate.assignment[hole.id], value));
        if (resolved && instantiated) break;
        coveredBlockers.push(blocker(`${stageId}:covered:${obligationId}:STRUCTURE_HOLE_UNDECIDED`, 'STRUCTURE_HOLE_UNDECIDED', `Structure hole ${targetId} is not decided and instantiated in all valid candidates`, {kind: 'open-hole', targetId}));
        break;
      }
      case 'observation':
      case 'behavior': {
        const report = (stability?.observerReports ?? []).find(entry => entry.observerId === targetId) ?? null;
        if (report?.status === 'stable') break;
        const unstable = report?.status === 'unstable';
        const actionTarget = unstable ? (witnessHoleId(space, stability) ?? targetId) : targetId;
        coveredBlockers.push(blocker(
          `${stageId}:covered:${obligationId}:${unstable ? 'OBSERVATION_UNSTABLE' : 'OBSERVATION_UNKNOWN'}`,
          unstable ? 'OBSERVATION_UNSTABLE' : 'OBSERVATION_UNKNOWN',
          unstable
            ? `Observer ${targetId} has more than one projection; decide the differing holes`
            : `Observer ${targetId} has no stable projection yet`,
          {kind: 'open-hole', targetId: actionTarget},
        ));
        break;
      }
      case 'validation': {
        const matches = validationEvidenceMatches(space, evidenceList, obligationId, universeHash, uniqueModelHash);
        if (matches.length) break;
        coveredBlockers.push(blocker(`${stageId}:covered:${obligationId}:EVIDENCE_MISSING`, 'EVIDENCE_MISSING', `Validation obligation ${obligationId} has no executed evidence bound to the current identity`, {kind: 'record-evidence', targetId: stageId}));
        break;
      }
      case 'required-capability': {
        const required = obligation.requiresCapabilityIds ?? obligation.requiredCapabilityIds ?? [];
        const facts = closure?.facts ?? {};
        const entries = Object.values(facts);
        const ok = !required.length || (entries.length > 0 && entries.every(candidate => required.every(id => (candidate?.capabilityIds ?? []).includes(id))));
        if (ok) break;
        coveredBlockers.push(blocker(`${stageId}:covered:${obligationId}:CAPABILITY_MISSING`, 'CAPABILITY_MISSING', `Not every valid candidate provides capabilities [${required.join(', ')}]`, {kind: 'open-hole', targetId}));
        break;
      }
      default:
        coveredBlockers.push(blocker(`${stageId}:covered:${obligationId}:OBLIGATION_KIND_UNSUPPORTED`, 'OBLIGATION_KIND_UNSUPPORTED', `Obligation kind ${String(obligation.kind)} has no coverage rule`, {kind: 'open-hole', targetId}));
        break;
    }
  }
  conditions.covered = {ok: coveredBlockers.length === 0, blockers: coveredBlockers};

  // 3. stable（system-validation 观察者不参与比较）。
  const expectedObservers = (stageContract?.observerIds ?? [])
    .map(id => observerById(space, id))
    .filter(observer => observer && observer.kind !== 'system-validation')
    .map(observer => observer.id);
  const unstableObserverIds = (stability?.observerReports ?? []).filter(entry => entry.status === 'unstable').map(entry => entry.observerId);
  const unknownObserverIds = expectedObservers.filter(id => {
    const report = (stability?.observerReports ?? []).find(entry => entry.observerId === id);
    return !report || report.status === 'unknown';
  });
  const stableBlockers = [];
  let stabilityEvidenceId = null;
  if (stability) {
    stabilityEvidenceId = findStabilityEvidence(space, stageId, {
      universeHash: stability.universeHash ?? universeHash,
      projectionHash: stability.projectionHash ?? null,
      observerIds: stageContract?.observerIds ?? null,
    });
    for (const observerId of unstableObserverIds) {
      stableBlockers.push(blocker(`${stageId}:stable:${observerId}:OBSERVATION_UNSTABLE`, 'OBSERVATION_UNSTABLE', `Observer ${observerId} is unstable across the finite candidate domain`, {kind: 'open-hole', targetId: witnessHoleId(space, stability) ?? observerId}));
    }
    for (const observerId of unknownObserverIds) {
      stableBlockers.push(blocker(`${stageId}:stable:${observerId}:OBSERVATION_UNKNOWN`, 'OBSERVATION_UNKNOWN', `Observer ${observerId} has no decided projection`, {kind: 'open-hole', targetId: observerId}));
    }
  } else {
    // Callers normally pass the computed report. If stability was not computed this
    // round, a still-valid persisted evidence record with the same identity (and the
    // same current projection identity) can stand in for it (§9.1).
    const projectionHash = identity?.universeHash
      ? projectionHashFor(space, stageContract?.observerIds ?? [])
      : null;
    stabilityEvidenceId = identity?.universeHash
      ? findStabilityEvidence(space, stageId, {universeHash: identity.universeHash, projectionHash, observerIds: stageContract?.observerIds ?? null})
      : null;
    if (!stabilityEvidenceId) {
      for (const observerId of expectedObservers) {
        stableBlockers.push(blocker(`${stageId}:stable:${observerId}:OBSERVATION_UNKNOWN`, 'OBSERVATION_UNKNOWN', `Observer ${observerId} was not checked in this round`, {kind: 'open-hole', targetId: observerId}));
      }
      if (!expectedObservers.length) stableBlockers.push(blocker(`${stageId}:stable:REPORT_MISSING`, 'OBSERVATION_UNKNOWN', 'Stability report is missing', {kind: 'open-hole', targetId: stageId}));
    }
  }
  conditions.stable = {
    ok: stableBlockers.length === 0,
    unstableObserverIds,
    unknownObserverIds,
    ...(stabilityEvidenceId ? {evidenceId: stabilityEvidenceId} : {}),
  };

  // 4. authorized: every consumed decision obligation resolved with matching authority.
  const authorityBlockers = [];
  for (const obligationId of stageObligationIds) {
    const obligation = index.get(obligationId) ?? (stageContract?.obligations ?? []).find(entry => entry.id === obligationId) ?? null;
    if (!obligation || obligation.kind !== 'decision' || obligationDeactivated(obligation)) continue;
    const hole = holeById(space, obligation.targetId);
    if (!hole || hole.status !== 'resolved') continue;
    const decision = currentDecision(space, hole);
    if (!decision) continue;
    const authority = decision.authority ?? {};
    const mismatch = authority.source !== 'user'
      || authority.role !== stageContract?.decisionAuthorityRole
      || authority.scopeId !== (space?.scope?.id ?? null);
    if (mismatch) {
      authorityBlockers.push(blocker(
        `${stageId}:authorized:${obligationId}:AUTHORITY_MISMATCH`,
        'AUTHORITY_MISMATCH',
        `Decision ${decision.id} for hole ${hole.id} lacks the stage authority (${String(stageContract?.decisionAuthorityRole)})`,
        {kind: 'open-hole', targetId: hole.id},
      ));
    }
  }
  conditions.authorized = {ok: authorityBlockers.length === 0, blockers: authorityBlockers};

  // 5. evidenceReady: evidence policy requirements.
  const evidenceBlockers = [];
  const policy = stageContract?.evidencePolicy ?? '';
  if (policy.includes('nonempty-plus') && !stabilityEvidenceId) {
    evidenceBlockers.push(blocker(
      `${stageId}:evidenceReady:STABILITY_EVIDENCE_MISSING`,
      'EVIDENCE_MISSING',
      `Evidence policy ${policy} requires a persisted stability evidence record for this stage`,
      {kind: 'record-evidence', targetId: stageId},
    ));
  }
  if (policy.includes('independent-executed-evidence')) {
    for (const obligationId of stageObligationIds) {
      const obligation = index.get(obligationId) ?? (stageContract?.obligations ?? []).find(entry => entry.id === obligationId) ?? null;
      if (!obligation || obligation.kind !== 'validation' || obligationDeactivated(obligation)) continue;
      const matches = validationEvidenceMatches(space, evidenceList, obligationId, universeHash, uniqueModelHash);
      if (!matches.length) {
        evidenceBlockers.push(blocker(
          `${stageId}:evidenceReady:${obligationId}:EVIDENCE_MISSING`,
          'EVIDENCE_MISSING',
          `Validation obligation ${obligationId} requires independently executed evidence`,
          {kind: 'record-evidence', targetId: stageId},
        ));
      }
    }
  }
  conditions.evidenceReady = {ok: evidenceBlockers.length === 0, blockers: evidenceBlockers, ...(stabilityEvidenceId ? {evidenceId: stabilityEvidenceId} : {})};

  // Residual / deferred ledger.
  const values = resolvedValueMap(space);
  const residualHoleIds = (space?.holes ?? [])
    .filter(hole => hole.status !== 'resolved' && hole.status !== 'out_of_scope' && holeActive(space, hole, values))
    .map(hole => hole.id);
  const deferredIds = deferred.map(entry => entry.id);
  const residualSet = new Set(deferredIds);
  for (const obligation of index.values()) {
    if (residualHoleIds.includes(obligation.targetId)) residualSet.add(obligation.id);
  }
  const residualObligationIds = [...residualSet].sort(compareUnits);
  // P0-1 第 6 条件：来源覆盖 + 来源义务审阅。旧空间（无 sourceLedger）按 legacy 通过。
  const sourceCoverage = sourceCoveredBlockers(space, stageId);
  conditions.sourceCovered = sourceCoverage.condition;
  for (const list of [nonEmptyBlockers, coveredBlockers, stableBlockers, authorityBlockers, evidenceBlockers, sourceCoverage.blockers]) blockers.push(...list);

  const ready = conditions.nonEmpty.ok
    && conditions.covered.ok
    && conditions.stable.ok
    && conditions.authorized.ok
    && conditions.evidenceReady.ok
    && conditions.sourceCovered.ok;

  return {
    schema: STAGE_READINESS_SCHEMA,
    stageId,
    ready,
    conditions,
    deferredObligations: deferred,
    residualHoleIds,
    residualObligationIds,
    blockers,
    ...(stage ? {atRevision: space?.revision ?? null} : {}),
  };
}

// ---------------------------------------------------------------------------
// 阶段产物（§9.4）。只有 Ready 才产出；否则返回 blockers。
// ---------------------------------------------------------------------------
function fallbackIdentity(space) {
  const kernel = space?.kernel ?? null;
  const presentation = space?.presentation ?? null;
  const sources = space?.sources ?? [];
  return {
    spaceHash: canonicalHash({
      schema: 'aisep-rdl-space/1',
      scope: space?.scope ?? null,
      sources,
      universe: space?.universe ?? null,
      base: space?.base ?? null,
      fragments: space?.fragments ?? null,
      holes: space?.holes ?? null,
      constraints: space?.constraints ?? null,
      seeds: space?.seeds ?? null,
      observers: space?.observers ?? null,
      trajectories: space?.trajectories ?? null,
      stageContracts: space?.stageContracts ?? null,
      finalDeliveryChecklist: space?.finalDeliveryChecklist ?? null,
      presentation,
      decisions: space?.decisions ?? [],
    }),
    sourceSetHash: canonicalHash(sources.map(source => ({id: source.id, kind: source.kind, text: source.text}))),
    scopeHash: canonicalHash(space?.scope ?? null),
    universeHash: canonicalHash({kernel, base: space?.base ?? null, fragments: space?.fragments ?? null, holes: space?.holes ?? null, constraints: space?.constraints ?? null, universe: space?.universe ?? null}),
    knowledgeHash: canonicalHash({modules: space?.base?.knowledgeModuleInstances ?? [], rules: (space?.base?.knowledgeModuleInstances ?? []).flatMap(module => module.rules ?? [])}),
  };
}

export function emitStageArtifact({space, stageContract, readiness, stability = null, closure = null, candidates = null, identity = null} = {}) {
  const stageId = stageContract?.id ?? null;
  if (readiness?.ready !== true) {
    return {
      schema: 'aisep-rdl-stage-emit-blocked/1',
      ok: false,
      stageId,
      blockers: readiness?.blockers ?? [{id: `${stageId}:not-ready`, code: 'NOT_READY', message: 'Stage is not ready', action: {kind: 'open-hole', targetId: stageId}}],
    };
  }
  const spaceIdentity = {...fallbackIdentity(space), ...(identity ?? {})};
  const index = obligationIndex(space, closure);
  const validCandidates = validCandidateList(candidates, closure);
  const stageObservers = stageContract?.observerIds ?? [];
  const decisionIds = [];
  for (const obligationId of stageContract?.obligationIds ?? []) {
    const obligation = index.get(obligationId);
    if (!obligation || obligation.kind !== 'decision') continue;
    const hole = holeById(space, obligation.targetId);
    const decision = currentDecision(space, hole);
    if (decision) decisionIds.push(decision.id);
  }
  const evidenceIds = [];
  if (readiness?.conditions?.stable?.evidenceId) evidenceIds.push(readiness.conditions.stable.evidenceId);
  const validationIds = [];
  for (const obligationId of stageContract?.obligationIds ?? []) {
    const obligation = index.get(obligationId);
    if (!obligation || obligation.kind !== 'validation') continue;
    for (const evidence of findValidationEvidence(space, obligationId)) {
      evidenceIds.push(evidence.id);
      if (!validationIds.includes(evidence.id)) validationIds.push(evidence.id);
    }
  }
  const checklist = space?.finalDeliveryChecklist ?? {};
  const unconditional = [...(checklist.unconditionalObligationIds ?? index.keys())];
  const conditional = [...(checklist.conditionalObligationIds ?? [...index.values()].filter(obligation => obligation.conditional).map(obligation => obligation.id))];
  const outstandingObligationIds = unconditional.filter(obligationId => !obligationSatisfiedNow(space, index.get(obligationId), closure, stability));
  // P0-1：产物固定来源台账身份与覆盖率摘要（无台账的旧空间为 null）。
  const ledgerSnapshot = sourceLedgerSnapshot(space);
  const sourceLedgerHash = ledgerSnapshot.hasLedger ? canonicalHash(space.sourceLedger) : null;
  const sourceCoverage = ledgerSnapshot.hasLedger
    ? {
      inputTextHash: ledgerSnapshot.inputTextHash,
      coverageHash: ledgerSnapshot.coverageHash,
      totalClauses: ledgerSnapshot.coverage.totalClauses,
      coveredClauses: ledgerSnapshot.coverage.coveredClauses,
      uncoveredClauseIds: [...ledgerSnapshot.coverage.uncoveredClauseIds],
      totalObligations: ledgerSnapshot.obligations.length,
      confirmedObligations: ledgerSnapshot.obligations.filter(obligation => obligation?.status === 'confirmed').length,
    }
    : null;
  const artifact = {
    schema: STAGE_ARTIFACT_SCHEMA,
    id: `artifact.${stageId}.${(space?.artifacts ?? []).filter(entry => entry.stageId === stageId).length + 1}`,
    stageId,
    deliveryTask: stageContract?.deliveryTask ?? '',
    status: 'stable',
    spaceHash: spaceIdentity.spaceHash,
    sourceSetHash: spaceIdentity.sourceSetHash,
    scopeHash: spaceIdentity.scopeHash,
    universeHash: spaceIdentity.universeHash,
    knowledgeHash: spaceIdentity.knowledgeHash,
    stageContractHash: stageContract?.contractHash ?? null,
    projectionHash: stability?.projectionHash ?? projectionHashFor(space, stageObservers),
    sourceLedgerHash,
    sourceCoverage,
    observerIds: [...stageObservers],
    evidenceIds: unique(evidenceIds),
    decisionIds: unique(decisionIds),
    residualHoleIds: [...(readiness?.residualHoleIds ?? [])],
    residualObligationIds: [...(readiness?.residualObligationIds ?? [])],
    finalChecklist: {
      requiredStageIds: [...(checklist.requiredStageIds ?? (space?.stageContracts ?? []).map(stage => stage.id))],
      outstandingObligationIds,
      conditionalObligationIds: conditional,
    },
    contracts: {
      modelIds: validCandidates.map(candidate => candidate.id),
      queryModuleIds: validCandidates.map(candidate => candidate.queryModule?.id ?? null).filter(Boolean),
      specHashes: validCandidates.map(candidate => candidate.specHash ?? candidate.specIdentity?.specHash ?? null).filter(Boolean),
    },
    emittedAt: new Date().toISOString(),
    revision: space?.revision ?? null,
  };
  return artifact;
}

// ---------------------------------------------------------------------------
// 重开分析（§9.3）。
// ---------------------------------------------------------------------------
function downstreamStages(stages, initiallyAffected) {
  const reopened = new Set(initiallyAffected);
  let changed = true;
  while (changed) {
    changed = false;
    for (const stage of stages) {
      if (reopened.has(stage.id)) continue;
      if ((stage.requiredStageIds ?? []).some(id => reopened.has(id))) {
        reopened.add(stage.id);
        changed = true;
      }
    }
  }
  return reopened;
}

export function analyzeReopen({
  space,
  change = {},
  closureBefore = null,
  artifactsBefore = null,
  evidenceBefore = null,
  identity = null,
  stabilityByStage = null,
} = {}) {
  const stages = orderedStages(space);
  const orderIndex = new Map(stages.map((stage, index) => [stage.id, index]));
  const artifacts = artifactsBefore ?? space?.artifacts ?? [];
  const evidence = evidenceBefore ?? space?.evidence ?? [];
  const index = obligationIndex(space, closureBefore);
  const trigger = {
    kind: change.kind ?? change.op ?? 'change',
    holeId: change.holeId ?? null,
    decisionId: change.decisionId ?? null,
  };
  const notes = [];

  if (trigger.kind === 'scopeChange' || trigger.kind === 'presentation' || trigger.kind === 'change-presentation') {
    notes.push("Only presentation order changed: business semantics are unchanged, no stages reopen and evidence can be inherited");
    return {
      schema: REOPEN_PLAN_SCHEMA,
      trigger,
      reopenedStageIds: [],
      preservedStageIds: stages.map(stage => stage.id),
      invalidatedArtifactIds: [],
      invalidatedEvidenceIds: [],
      preservedEvidenceIds: evidence.map(entry => entry.id),
      inheritedEvidenceIds: evidence.filter(entry => entry.status === 'stable' || entry.ok === true).map(entry => entry.id),
      reopenedObligationIds: [],
      residualObligationIds: [...index.keys()].sort(compareUnits),
      affectedHoleIds: [],
      notes,
    };
  }

  const decision = trigger.decisionId
    ? (space?.decisions ?? []).find(entry => entry.id === trigger.decisionId) ?? null
    : null;
  const targetHoleId = trigger.holeId ?? decision?.holeId ?? null;
  const targetHoles = new Set(targetHoleId ? [targetHoleId] : []);
  const observerIds = new Set();
  const addHole = holeId => {
    if (!holeId || targetHoles.has(holeId)) return false;
    targetHoles.add(holeId);
    return true;
  };
  const collectForHole = holeId => {
    const hole = holeById(space, holeId);
    for (const affected of hole?.affects ?? []) if (typeof affected === 'string') observerIds.add(affected);
    for (const observer of space?.observers ?? []) {
      if ((observer.dependsOnHoleIds ?? []).includes(holeId)) observerIds.add(observer.id);
    }
  };
  for (const holeId of [...targetHoles]) collectForHole(holeId);
  // 受影响观察者 = 目标洞 affects 中列出的观察者 + dependsOnHoleIds 引用目标洞的观察者。
  // 不再从受影响观察者反向扩张“哪些洞也 affects 它”：那会把与决策无关的洞（例如
  // access.policy 也影响 ship.outcome）误判为受影响，导致 interaction 阶段被无关重开。

  const affectedHoleIds = [...targetHoles].sort(compareUnits);
  const affectedObserverIds = [...observerIds].filter(id => observerById(space, id)).sort(compareUnits);
  const reopenedObligations = new Set();
  for (const obligation of index.values()) {
    if (affectedHoleIds.includes(obligation.targetId) || affectedObserverIds.includes(obligation.targetId)) reopenedObligations.add(obligation.id);
    const conditionalOn = obligation.derivation?.conditionalOn?.holeId;
    if (conditionalOn && affectedHoleIds.includes(conditionalOn)) reopenedObligations.add(obligation.id);
  }
  const affectedStages = new Set();
  for (const stage of stages) {
    if ((stage.observerIds ?? []).some(id => affectedObserverIds.includes(id))) affectedStages.add(stage.id);
    if ((stage.mandatoryObligationIds ?? []).some(id => reopenedObligations.has(id))) affectedStages.add(stage.id);
    const touches = (stage.mandatoryObligationIds ?? []).some(id => {
      const obligation = index.get(id);
      return obligation && affectedHoleIds.includes(obligation.targetId);
    });
    if (touches) affectedStages.add(stage.id);
  }
  const reopenedStages = downstreamStages(stages, affectedStages);
  const reopenedStageIds = stages.filter(stage => reopenedStages.has(stage.id)).map(stage => stage.id);
  const preservedStageIds = stages.filter(stage => !reopenedStages.has(stage.id)).map(stage => stage.id);

  const currentUniverseHash = identity?.universeHash ?? null;
  const currentModelHash = identity?.modelHash ?? null;
  const invalidatedEvidenceIds = [];
  const preservedEvidenceIds = [];
  const inheritedEvidenceIds = [];
  for (const entry of evidence) {
    let invalid = false;
    if (entry?.schema === STABILITY_EVIDENCE_SCHEMA) {
      if (currentUniverseHash && entry.universeHash && entry.universeHash !== currentUniverseHash) invalid = true;
      const report = stabilityByStage?.[entry.stageId] ?? null;
      if (report) {
        if (report.status !== 'stable') invalid = true;
        if (entry.projectionHash && report.projectionHash !== entry.projectionHash) invalid = true;
      }
      const stageReopened = reopenedStages.has(entry.stageId);
      if (stageReopened && !invalid && report?.status === 'stable') inheritedEvidenceIds.push(entry.id);
    } else if (entry?.schema === VALIDATION_EVIDENCE_SCHEMA) {
      if (currentUniverseHash && entry.universeHash && entry.universeHash !== currentUniverseHash) invalid = true;
      if (currentModelHash && entry.modelHash && entry.modelHash !== currentModelHash) invalid = true;
      if (reopenedStages.has(entry.stageId) && !invalid) inheritedEvidenceIds.push(entry.id);
    }
    if (invalid) invalidatedEvidenceIds.push(entry.id);
    else preservedEvidenceIds.push(entry.id);
  }

  const invalidatedArtifactIds = [];
  for (const artifact of artifacts) {
    let invalid = reopenedStages.has(artifact.stageId);
    if (!invalid && (artifact.evidenceIds ?? []).some(id => invalidatedEvidenceIds.includes(id))) invalid = true;
    if (invalid) invalidatedArtifactIds.push(artifact.id);
  }

  const reopenedObligationIds = [...reopenedObligations].sort(compareUnits);
  const residualObligationIds = [...index.keys()].filter(id => !reopenedObligations.has(id)).sort(compareUnits);
  if (reopenedStageIds.length) notes.push(`The decision affects ${affectedHoleIds.length} holes and ${affectedObserverIds.length} observers; reopen stages: ${reopenedStageIds.join(', ')}`);
  else notes.push("The change affects no stage observations or obligations");
  if (invalidatedArtifactIds.length) notes.push(`Invalidated artifacts: ${invalidatedArtifactIds.join(', ')}`);
  if (inheritedEvidenceIds.length) notes.push(`Evidence eligible for inheritance: ${inheritedEvidenceIds.join(', ')}`);

  return {
    schema: REOPEN_PLAN_SCHEMA,
    trigger,
    reopenedStageIds,
    preservedStageIds,
    invalidatedArtifactIds,
    invalidatedEvidenceIds,
    preservedEvidenceIds,
    inheritedEvidenceIds,
    reopenedObligationIds,
    residualObligationIds,
    affectedHoleIds,
    notes,
  };
}

/** Helpers used by the service view (kept here so obligations render identically everywhere). */
export function obligationSummariesFor(space, closure) {
  return obligationSummaries(space, closure);
}

export function obligationStatus(space, obligation, closure, stability) {
  if (!obligation) return {status: 'open', ok: false, code: 'OBLIGATION_UNKNOWN', message: 'Obligation is not resolved by the current closure'};
  if (obligationDeactivated(obligation)) return {status: 'deactivated', ok: true, code: null, message: "Discharged by an applicability proof"};
  const hole = holeById(space, obligation.targetId);
  if (hole && hole.status === 'deferred') return {status: 'deferred', ok: true, code: 'DEFERRED', message: `Deferred to ${hole.deferredToStageId ?? "a later stage"}`};
  switch (obligation.kind) {
    case 'decision':
      return hole?.status === 'resolved' && currentDecision(space, hole)
        ? {status: 'covered', ok: true, code: null, message: "Decision confirmed"}
        : {status: 'open', ok: false, code: 'DECISION_PENDING', message: "Awaiting a decision"};
    case 'structure':
      return hole?.status === 'resolved'
        ? {status: 'covered', ok: true, code: null, message: "Structure is resolved and instantiated in candidates"}
        : {status: 'open', ok: false, code: 'STRUCTURE_HOLE_UNDECIDED', message: "Awaiting a structural decision"};
    case 'observation':
    case 'behavior': {
      const report = (stability?.observerReports ?? []).find(entry => entry.observerId === obligation.targetId);
      if (report?.status === 'stable') return {status: 'covered', ok: true, code: null, message: "Observation is stable across the complete candidate domain"};
      return {
        status: 'open',
        ok: false,
        code: report?.status === 'unstable' ? 'OBSERVATION_UNSTABLE' : 'OBSERVATION_UNKNOWN',
        message: report?.status === 'unstable' ? "A witness shows behavioral differences in the observation" : "Observation is not yet determined",
      };
    }
    case 'validation': {
      const evidence = findValidationEvidence(space, obligation.id);
      return evidence.length
        ? {status: 'covered', ok: true, code: null, message: `Executed validation evidence: ${evidence[0].id}`}
        : {status: 'open', ok: false, code: 'EVIDENCE_MISSING', message: "Independent execution evidence is missing"};
    }
    case 'required-capability': {
      const required = obligation.requiresCapabilityIds ?? obligation.requiredCapabilityIds ?? [];
      const entries = Object.values(closure?.facts ?? {});
      const ok = !required.length || (entries.length > 0 && entries.every(candidate => required.every(id => (candidate?.capabilityIds ?? []).includes(id))));
      return ok ? {status: 'covered', ok: true, code: null, message: "All valid candidates have the required capabilities"} : {status: 'open', ok: false, code: 'CAPABILITY_MISSING', message: "Required capabilities do not cover all candidates"};
    }
    default:
      return {status: 'open', ok: false, code: 'OBLIGATION_KIND_UNSUPPORTED', message: "Unknown obligation kind"};
  }
}

export function targetLabelFor(space, obligation) {
  const target = obligation?.targetId ?? '';
  const hole = holeById(space, target);
  if (hole) return hole.title ?? hole.id;
  const observer = observerById(space, target);
  if (observer) return observer.title ?? observer.id;
  if (target === stageById(space, target)?.id) return stageById(space, target)?.title ?? target;
  return target;
}

export {retractedDecisionIds};
