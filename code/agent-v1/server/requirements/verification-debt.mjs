// N02 persistent verification debt.
//
// A revision store keeps only the current head; a pure change transaction can only
// compare the head it is handed with the candidate it is handed. That makes
// "draft-changed an expectation, then run validate-candidate" able to erase the
// review requirement, because the second call sees before === candidate.
//
// This module makes the review requirement survive across revisions:
//
//   * every composed write reconciles the change transaction's `reviewChanges` into
//     a persisted ledger with stable `debtId`s, first-seen revision, baseline
//     identity, target object/scenario/step, source basis and full history;
//   * an unrelated later patch, a restart, a revert-then-change-again, a `replace`,
//     a feedback revision or `validate-candidate` cannot delete an item;
//   * an item only closes when its condition is really met (a covering scenario
//     exists / the affected replay passes) or when a TRUSTED human review records an
//     explicit decision bound to the exact current target hash and scope;
//   * when the target changes again the old evidence/target hash is superseded with
//     history rather than silently reused.
//
// The module is pure: it never reads or writes a revision store, and replay is
// injected as a callback so the ledger stays independent of the execution engine.

import {hash} from '../dsl/hash.mjs';
import {requirementCapabilityCoverage} from './change-transaction.mjs';

export const VERIFICATION_DEBT_SCHEMA = 'aisep-rdl-verification-debt/1';
export const VERIFICATION_DEBT_ITEMS_SCHEMA = 'aisep-rdl-verification-debt-items/1';
export const DEBT_KINDS = Object.freeze(['expectation_review', 'capability_coverage', 'affected_replay']);
export const DEBT_STATUSES = Object.freeze(['open', 'satisfied', 'superseded']);
export const DEBT_DECISIONS = Object.freeze(['accepted', 'rejected']);
export const REVIEWABLE_DEBT_KINDS = Object.freeze(['expectation_review']);

const MAX_ITEMS = 256;
const MAX_HISTORY = 32;
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** Every declared expectation of a specification, keyed `scenarioId\u0000stepId`. */
export function expectationIndex(specification) {
  const map = new Map();
  for (const scenario of specification?.scenarios ?? []) {
    if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario) || typeof scenario.id !== 'string') continue;
    for (const step of scenario.steps ?? []) {
      if (!step || typeof step !== 'object' || Array.isArray(step) || typeof step.id !== 'string') continue;
      map.set(`${scenario.id}\u0000${step.id}`, {scenarioId: scenario.id, stepId: step.id, expectHash: hash(step.expect ?? null)});
    }
  }
  return map;
}

function targetOf(change) {
  if (change.kind === 'expectation-change' || change.kind === 'expectation-removed') {
    return {kind: 'expectation_review', targetKey: `expect:${change.scenarioId}:${change.stepId ?? ''}`, scenarioId: change.scenarioId ?? null, stepId: change.stepId ?? null, objectId: null, path: change.path ?? null, afterHash: hash(change.after ?? null), beforeHash: hash(change.before ?? null), changeKind: change.kind};
  }
  if (change.kind === 'expectation-recreated') {
    return {kind: 'expectation_review', targetKey: `expect:${change.scenarioId}:${change.stepId ?? ''}`, scenarioId: change.scenarioId ?? null, stepId: change.stepId ?? null, objectId: null, path: change.path ?? null, afterHash: change.afterHash, beforeHash: null, changeKind: change.kind};
  }
  if (change.kind === 'capability-coverage-required') {
    return {kind: 'capability_coverage', targetKey: `coverage:${change.objectId}`, scenarioId: null, stepId: null, objectId: change.objectId, path: change.path ?? null, afterHash: hash({coverage: change.objectId}), beforeHash: null, changeKind: change.kind};
  }
  if (change.kind === 'replay-expectation-diff') {
    return {kind: 'affected_replay', targetKey: `replay:${change.scenarioId}:${change.stepId ?? ''}:${change.path ?? ''}`, scenarioId: change.scenarioId ?? null, stepId: change.stepId ?? null, objectId: null, path: change.path ?? null, afterHash: hash({replay: change.scenarioId, stepId: change.stepId ?? null, path: change.path ?? null, expected: change.expected ?? null}), beforeHash: null, changeKind: change.kind};
  }
  if (change.kind === 'scenario-replay-required') {
    return {kind: 'affected_replay', targetKey: 'replay:uncovered-behavior', scenarioId: null, stepId: null, objectId: null, path: change.path ?? null, afterHash: hash({replay: 'uncovered-behavior'}), beforeHash: null, changeKind: change.kind};
  }
  return null;
}

export function debtIdFor(target) {
  return hash({schema: VERIFICATION_DEBT_SCHEMA, kind: target.kind, targetKey: target.targetKey, afterHash: target.afterHash});
}

export function emptyDebtLedger() {
  return {schema: VERIFICATION_DEBT_ITEMS_SCHEMA, items: [], lineage: {}, updatedAt: null, updatedRevision: null};
}

const normalizeLineage = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

export function normalizeDebtLedger(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyDebtLedger();
  const items = Array.isArray(value.items) ? value.items.filter(item => item && typeof item === 'object' && DEBT_KINDS.includes(item.kind) && isHash(item.debtId)) : [];
  return {schema: VERIFICATION_DEBT_ITEMS_SCHEMA, items: items.map(item => clone(item)), lineage: clone(normalizeLineage(value.lineage)), updatedAt: value.updatedAt ?? null, updatedRevision: Number.isSafeInteger(value.updatedRevision) ? value.updatedRevision : null};
}

export function openDebts(ledger) {
  return normalizeDebtLedger(ledger).items.filter(item => item.status === 'open');
}

/** Blockers for a validated/approved transition. A debt count of zero must be re-derived. */
export function debtBlockers(ledger, {revision = null} = {}) {
  return openDebts(ledger).map(item => ({
    code: 'VERIFICATION_DEBT_OPEN',
    debtId: item.debtId,
    kind: item.kind,
    severity: 'error',
    objectId: item.objectId ?? item.scenarioId ?? '',
    path: item.path ?? '',
    message: `${item.kind} debt ${String(item.debtId).slice(0, 12)}… opened at revision ${item.firstRevision} is still open${revision === null ? '' : ` (current revision ${revision})`}; validate-candidate and approve must not clear it`,
  }));
}

export function debtSummary(ledger) {
  const items = normalizeDebtLedger(ledger).items;
  const byKind = {};
  for (const kind of DEBT_KINDS) byKind[kind] = {open: 0, satisfied: 0, superseded: 0};
  for (const item of items) if (byKind[item.kind]) byKind[item.kind][item.status] = (byKind[item.kind][item.status] ?? 0) + 1;
  return {
    schema: 'aisep-rdl-verification-debt-summary/1',
    total: items.length,
    open: items.filter(item => item.status === 'open').length,
    satisfied: items.filter(item => item.status === 'satisfied').length,
    superseded: items.filter(item => item.status === 'superseded').length,
    byKind,
    digest: hash(items.map(item => ({debtId: item.debtId, kind: item.kind, status: item.status, afterHash: item.afterHash})).sort((a, b) => (a.debtId < b.debtId ? -1 : 1))),
  };
}

function pushHistory(item, entry) {
  item.history = [...(Array.isArray(item.history) ? item.history : []), entry].slice(-MAX_HISTORY);
  return item;
}

/**
 * Reconcile one write (or a re-validation) into the ledger.
 *
 * @param {object} previous           persisted ledger (`state.verificationObligations`)
 * @param {object} options
 * @param {object[]} options.reviewChanges  T07 `reviewChanges` of this write (may be empty)
 * @param {object}   options.specification  the authoritative candidate AFTER this write
 * @param {number}   options.revision       the revision this write produces
 * @param {object}   options.baseline       `{specHash,sourceSetHash}` of the head this write started from
 * @param {(scenarioIds:string[])=>{passed:boolean,scenarioIds:string[],failures?:object[],identity?:object}} [options.replay]
 * @param {string}   [options.reason]       why reconciliation ran (write action or 'validate')
 */
export function reconcileVerificationDebts(previous, {reviewChanges = [], specification, revision = null, baseline = null, replay = null, reason = 'write'} = {}) {
  const ledger = normalizeDebtLedger(previous);
  const items = new Map(ledger.items.map(item => [item.debtId, item]));
  const at = new Date().toISOString();
  const coverage = requirementCapabilityCoverage(specification);
  const expectations = expectationIndex(specification);
  const replayCache = new Map();
  const runReplay = scenarioIds => {
    const key = [...scenarioIds].sort().join('\u0000');
    if (!replayCache.has(key)) {
      let result = null;
      try { result = typeof replay === 'function' ? replay([...scenarioIds].sort()) : null; } catch (error) { result = {passed: false, scenarioIds: [...scenarioIds], failures: [{code: 'REPLAY_NOT_EVALUATED', message: String(error?.message ?? error).slice(0, 200)}]}; }
      replayCache.set(key, result);
    }
    return replayCache.get(key);
  };

  // 1. Re-check items against the current specification. An expectation review is also
  //    re-checked AFTER it was satisfied: a later change to the same target supersedes the
  //    old evidence instead of silently reusing it.
  for (const item of items.values()) {
    if (item.kind === 'expectation_review' && (item.status === 'open' || item.status === 'satisfied')) {
      const current = expectations.get(`${item.scenarioId}\u0000${item.stepId}`);
      if (!current) {
        if (item.status === 'open') {
          item.status = 'superseded';
          pushHistory(item, {at, revision, event: 'target-removed', detail: 'The expected step no longer exists in the current specification'});
        }
      } else if (current.expectHash !== item.afterHash) {
        item.status = 'superseded';
        pushHistory(item, {at, revision, event: item.status === 'satisfied' ? 'review-evidence-superseded' : 'target-hash-changed', previousAfterHash: item.afterHash, currentAfterHash: current.expectHash, detail: 'The expectation changed again; the earlier review evidence is stale and cannot be reused'});
      }
      continue;
    }
    if (item.status !== 'open') continue;
    if (item.kind === 'capability_coverage') {
      const covering = coverage.coverage[item.objectId] ?? [];
      if (covering.length) {
        item.status = 'satisfied';
        item.satisfiedBy = {schema: 'aisep-rdl-verification-debt-satisfaction/1', reason: 'capability-covered', revision, scenarioIds: covering, at};
        pushHistory(item, {at, revision, event: 'satisfied', detail: `Covered by ${covering.join(', ')}`});
      }
      continue;
    }
    if (item.kind === 'affected_replay') {
      const scenarioIds = item.scenarioId ? [item.scenarioId] : coverage.scenarioIds;
      if (!scenarioIds.length) continue;
      const result = runReplay(scenarioIds);
      if (result && result.passed === true) {
        item.status = 'satisfied';
        item.satisfiedBy = {schema: 'aisep-rdl-verification-debt-satisfaction/1', reason: 'replay-passed', revision, scenarioIds: [...scenarioIds], identity: result.identity ?? null, at};
        pushHistory(item, {at, revision, event: 'satisfied', detail: 'Affected replay passed'});
      } else if (result) {
        item.lastReplay = {revision, at, passed: false, scenarioIds: [...scenarioIds], failures: (result.failures ?? []).slice(0, 8)};
      }
    }
  }

  // 2a. A stable expectation target that was removed and is now back must define its own
  //     reviewed basis: deleting and re-creating the same ID is not a way to clear a debt.
  const lineage = clone(normalizeLineage(ledger.lineage));
  const synthesized = [];
  for (const [key, entry] of Object.entries(lineage)) {
    if (!entry || entry.removedAtRevision === null || entry.removedAtRevision === undefined) continue;
    const current = expectations.get(key);
    if (!current) continue;
    if ((entry.reviewedHashes ?? []).includes(current.expectHash)) continue;
    synthesized.push({
      kind: 'expectation-recreated', scenarioId: current.scenarioId, stepId: current.stepId,
      afterHash: current.expectHash, path: `/scenarios/${current.scenarioId}/steps/${current.stepId}/expect`,
      requiresIndependentBasis: true,
      message: 'A removed stable target was re-created; its expectation lineage already existed, so the re-created expectation needs its own reviewed independent basis',
    });
  }
  for (const [key, current] of expectations) {
    const entry = lineage[key] ?? {firstSeenRevision: revision, reviewedHashes: [], removedAtRevision: null};
    entry.lastSeenRevision = revision;
    entry.lastHash = current.expectHash;
    entry.removedAtRevision = null;
    lineage[key] = entry;
  }
  for (const [key, entry] of Object.entries(lineage)) {
    if (expectations.has(key)) continue;
    if (entry.removedAtRevision === null || entry.removedAtRevision === undefined) entry.removedAtRevision = revision;
  }

  // 2. Fold this write's unsatisfied review changes in. An identical debt that is already
  //    open (or already satisfied for the same target hash) is not duplicated; a superseded
  //    one is reopened with history so a revert-then-change-again keeps its record.
  for (const change of [...reviewChanges, ...synthesized]) {
    if (change?.satisfied === true) continue;
    const target = targetOf(change);
    if (!target) continue;
    if (target.kind === 'capability_coverage' && (coverage.coverage[target.objectId] ?? []).length) continue;
    const debtId = debtIdFor(target);
    const existing = items.get(debtId);
    if (existing) {
      if (existing.status === 'open') {
        existing.lastRevision = revision;
        existing.reason = change.message ?? existing.reason;
        continue;
      }
      if (existing.status === 'satisfied') {
        // Same target and same hash is satisfiable; keep the recorded satisfaction.
        continue;
      }
      existing.status = 'open';
      existing.reopenedAt = at;
      existing.reopenCount = (existing.reopenCount ?? 0) + 1;
      existing.lastRevision = revision;
      pushHistory(existing, {at, revision, event: 'reopened', detail: 'The same unsatisfied requirement recurred after being superseded'});
      continue;
    }
    const item = {
      schema: VERIFICATION_DEBT_SCHEMA,
      debtId,
      kind: target.kind,
      status: 'open',
      targetKey: target.targetKey,
      scenarioId: target.scenarioId,
      stepId: target.stepId,
      objectId: target.objectId,
      path: target.path,
      changeKind: target.changeKind,
      beforeHash: target.beforeHash,
      afterHash: target.afterHash,
      firstRevision: revision,
      lastRevision: revision,
      baseline: baseline ? {specHash: baseline.specHash ?? null, sourceSetHash: baseline.sourceSetHash ?? null} : null,
      basis: {
        schema: 'aisep-rdl-verification-debt-basis/1',
        origin: change.basis ? 'independent_review' : 'transaction-detected',
        sourceIds: Array.isArray(change.basis?.sourceIds) ? [...change.basis.sourceIds].slice(0, 32) : [],
        note: String(change.basis?.note ?? change.message ?? '').slice(0, 500),
        requiresIndependentBasis: change.requiresIndependentBasis === true,
        requiresNewScenario: change.requiresNewScenario === true || target.kind === 'capability_coverage',
      },
      reason: String(change.message ?? '').slice(0, 500),
      decision: null,
      satisfiedBy: null,
      history: [{at, revision, event: 'opened', reason}],
    };
    items.set(debtId, item);
  }

  const ordered = [...items.values()].sort((left, right) => (left.debtId < right.debtId ? -1 : left.debtId > right.debtId ? 1 : 0)).slice(0, MAX_ITEMS);
  const next = {schema: VERIFICATION_DEBT_ITEMS_SCHEMA, items: ordered, lineage, updatedAt: at, updatedRevision: revision};
  return {schema: VERIFICATION_DEBT_SCHEMA, ledger: next, summary: debtSummary(next), open: openDebts(next)};
}

/**
 * Close ONE reviewable debt with an explicit trusted human decision bound to the exact
 * current target hash. Model proposals can never reach this: the caller must be the
 * trusted human entry, and `debtHash` must still match the current expectation.
 */
export function applyDebtDecision(previous, {debtId, decision, reviewText, basisSourceIds = [], revision = null, specification, authority = 'local_human_review'}) {
  const ledger = normalizeDebtLedger(previous);
  const item = ledger.items.find(candidate => candidate.debtId === debtId);
  if (!item) return {ok: false, code: 'VERIFICATION_DEBT_UNKNOWN', message: `Unknown verification debt ${String(debtId)}`};
  if (!REVIEWABLE_DEBT_KINDS.includes(item.kind)) return {ok: false, code: 'VERIFICATION_DEBT_NOT_REVIEWABLE', message: `A ${item.kind} debt can only close by meeting its own condition (a covering scenario or a passing replay), not by a review decision`};
  if (item.status !== 'open') return {ok: false, code: 'VERIFICATION_DEBT_NOT_OPEN', message: `Verification debt ${String(debtId).slice(0, 12)}… is ${item.status}`};
  if (!DEBT_DECISIONS.includes(decision)) return {ok: false, code: 'VERIFICATION_DEBT_DECISION_INVALID', message: `decision must be one of ${DEBT_DECISIONS.join('|')}`};
  const current = expectationIndex(specification).get(`${item.scenarioId}\u0000${item.stepId}`);
  if (!current || current.expectHash !== item.afterHash) return {ok: false, code: 'VERIFICATION_DEBT_STALE', message: 'The reviewed expectation is no longer the current target hash; re-read the exact current expectation before deciding'};
  const sources = new Set((specification?.model?.sources ?? []).map(source => source?.id).filter(value => typeof value === 'string'));
  const ids = Array.isArray(basisSourceIds) ? [...new Set(basisSourceIds)] : [];
  if (!ids.length) return {ok: false, code: 'VERIFICATION_DEBT_BASIS_REQUIRED', message: 'An independent review must cite at least one preserved source as its basis'};
  const unknown = ids.filter(id => !sources.has(id));
  if (unknown.length) return {ok: false, code: 'VERIFICATION_DEBT_BASIS_UNKNOWN', message: `basisSourceIds must identify current preserved sources: ${unknown.join(', ')}`};
  const at = new Date().toISOString();
  item.decision = {
    schema: 'aisep-rdl-verification-debt-decision/1',
    decision,
    authority,
    reviewText: String(reviewText ?? '').slice(0, 8000),
    basisSourceIds: ids,
    scope: {revision, debtId: item.debtId, debtHash: item.afterHash, targetKey: item.targetKey},
    recordedAt: at,
  };
  if (decision === 'accepted') {
    // Lineage remembers the reviewed hash so a delete+re-create of the same target cannot
    // silently re-use it, while an unchanged hash keeps its review.
    const lineage = normalizeLineage(ledger.lineage);
    const key = `${item.scenarioId}\u0000${item.stepId}`;
    const entry = lineage[key] ?? {firstSeenRevision: item.firstRevision, removedAtRevision: null, reviewedHashes: []};
    entry.reviewedHashes = [...new Set([...(entry.reviewedHashes ?? []), item.afterHash])].slice(-32);
    entry.lastHash = item.afterHash;
    lineage[key] = entry;
    ledger.lineage = lineage;
    item.status = 'satisfied';
    item.satisfiedBy = {schema: 'aisep-rdl-verification-debt-satisfaction/1', reason: 'reviewed-independent-basis', revision, authority, basisSourceIds: ids, at};
  }
  pushHistory(item, {at, revision, event: `decision-${decision}`, detail: `Trusted review recorded for ${item.kind}`});
  const next = {...ledger, items: ledger.items.slice(), updatedAt: at, updatedRevision: revision};
  return {ok: true, ledger: next, summary: debtSummary(next), item: clone(item)};
}
