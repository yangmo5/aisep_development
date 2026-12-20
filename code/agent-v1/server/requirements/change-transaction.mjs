// change-transaction.mjs — T07 isolated candidate change transaction (`aisep-rdl-change-receipt/1`).
//
// The transaction is deliberately independent of the HTTP service (T06 integration
// point): the caller freezes a current committed `before` specification, the
// candidate it wants to save, the pinned baseline identity and optionally exact
// patch evidence. The module then:
//
//   1. verifies the CAS baseline (`expectedSpecHash` + `sourceSetHash`) and the
//      optional target `objectHash`;
//   2. validates the candidate structure/references/types (model/2 closed schema,
//      deep query module gate, semantic-plan references);
//   3. builds both explicit dependency graphs (dependency-index.mjs) and computes
//      the direct change, the affected consumers and the affected scenarios;
//   4. replays the affected composed scenarios with the real T05 executor;
//   5. classifies the receipt (draft vs validated) and writes the pending review
//      differences. Declared `expect` values are never rewritten from actual results.
//
// `draft` may save a structurally legal business candidate whose independent
// scenarios do not pass yet: `publishable=false` and the old approval is
// invalidated. `validated` additionally requires new-capability scenario coverage,
// rule/typed-mapping readiness, affected scenario replay without blocked steps, and
// an independent basis for every changed expectation. Structural/reference errors
// and CAS conflicts are not committed in either mode. The module never creates
// sources, approvals, scenario coverage or acceptance evidence.
import {ID_PATTERN} from '../dsl/schema.mjs';
import {hashBytes} from '../dsl/hash.mjs';
import {
  buildSpecIdentity, computeSpecificationHashes, computeImplementationManifest,
} from './identity.mjs';
import {validateRequirementSpecification} from './specification.mjs';
import {validateSemanticPlans} from './semantic-plan.mjs';
import {auditRuleEvidence} from './rule-audit.mjs';
import {simulateRequirementSpecification} from './scenario-v2.mjs';
import {
  sourceSetHash as ledgerSourceSetHash, modelHash as ledgerModelHash, ledgerContentHash,
} from './source-obligations.mjs';
import {buildRequirementDependencyIndex, reverseDependencyClosure, forwardDependencyClosure} from './dependency-index.mjs';

export const CHANGE_ANALYSIS_SCHEMA = 'aisep-rdl-change-analysis/1';
export const CHANGE_RECEIPT_SCHEMA = 'aisep-rdl-change-receipt/1';
export const CHANGE_REVIEW_SCHEMA = 'aisep-rdl-change-review/1';
export const ID_MIGRATION_SCHEMA = 'aisep-rdl-id-migration/1';
export const CHANGE_MODES = Object.freeze(['draft', 'validated']);
export const HASH_TEXT = /^[0-9a-f]{64}$/;
export const MAX_ID_MIGRATIONS = 256;
export const CHANGE_DIAGNOSTIC_CODES = Object.freeze([
  'CHANGE_MODE_UNSUPPORTED', 'CHANGE_BASELINE_INVALID', 'CHANGE_BASELINE_IDENTITY_INVALID',
  'CHANGE_EXPECTED_IDENTITY_REQUIRED', 'CHANGE_EXPECTED_IDENTITY_INVALID',
  'CHANGE_SPEC_CAS_CONFLICT', 'CHANGE_SOURCE_CAS_CONFLICT', 'CHANGE_PATCH_EVIDENCE_INVALID',
  'CHANGE_PATCH_TARGET_UNKNOWN', 'CHANGE_OBJECT_HASH_CONFLICT', 'CHANGE_FEEDBACK_SOURCE_UNKNOWN',
  'CHANGE_CANDIDATE_INVALID', 'CHANGE_IMPACT_INVALID', 'CHANGE_PLAN_INVALID',
  'CHANGE_RULE_EVIDENCE_INCOMPLETE', 'CHANGE_OBLIGATION_LEDGER_STALE',
  'CHANGE_EXPECTATION_REVIEW_REQUIRED', 'CHANGE_CAPABILITY_COVERAGE_REQUIRED',
  'CHANGE_REPLAY_COVERAGE_REQUIRED', 'CHANGE_REPLAY_FAILED', 'CHANGE_REPLAY_BLOCKED',
  'CHANGE_REPLAY_INVALID', 'CHANGE_SOURCE_IMMUTABLE',
  'ID_MIGRATION_MAPPING_INVALID', 'ID_MIGRATION_OLD_UNKNOWN', 'ID_MIGRATION_NEW_INVALID',
  'ID_MIGRATION_CONFLICT', 'ID_MIGRATION_CYCLE', 'ID_MIGRATION_PROVENANCE_IMMUTABLE',
  'ID_MIGRATION_CANDIDATE_INVALID', 'ID_MIGRATION_DANGLING_REFERENCE', 'ID_MIGRATION_CAS_CONFLICT',
]);
export const EVALUATE_OPTION_KEYS = Object.freeze([
  'before', 'candidate', 'expectedIdentity', 'patchEvidence', 'mode', 'implementationHash',
]);
export const MIGRATION_OPTION_KEYS = Object.freeze([
  'before', 'candidate', 'mapping', 'expectedIdentity', 'mode', 'patchEvidence', 'implementationHash',
]);
export const EXPECTED_IDENTITY_KEYS = Object.freeze(['specHash', 'sourceSetHash', 'revision']);
export const PATCH_EVIDENCE_KEYS = Object.freeze(['feedbackSourceId', 'targetObjectId', 'targetObjectHash', 'expectationReview', 'note']);
export const EXPECTATION_REVIEW_KEYS = Object.freeze(['scenarioId', 'stepId', 'basisSourceIds', 'note']);

const BEHAVIORAL_KINDS = Object.freeze(new Set(['action', 'query', 'constraint', 'model-scenario']));
const COVERAGE_KINDS = Object.freeze(new Set(['action', 'query', 'constraint']));
const ID_RE = new RegExp(ID_PATTERN);
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => structuredClone(value);
const escape = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const contentHash = value => hashBytes(JSON.stringify(value));
const issue = (code, objectId, path, message, severity = 'error') => ({
  code, objectId: objectId || '', path: path || '', message, severity,
});
const isHash = value => typeof value === 'string' && HASH_TEXT.test(value);

function dedupe(diagnostics) {
  const seen = new Set();
  const out = [];
  for (const item of diagnostics) {
    if (!plain(item)) continue;
    // Diagnostics carry `code`; review differences carry `kind`. Both are deduped.
    const label = typeof item.code === 'string' ? item.code : item.kind;
    if (typeof label !== 'string') continue;
    const key = JSON.stringify([label, item.objectId ?? '', item.path ?? '', item.message ?? '', item.severity ?? '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Source-set digest compatible with the T03 obligation ledger `sourceSetHash`. */
export function requirementSourceSetHash(specification) {
  return ledgerSourceSetHash(specification?.model ?? {});
}

function resolveImplementationHash(beforeIdentity, options) {
  if (options?.implementationHash !== undefined) {
    if (!isHash(options.implementationHash)) throw new TypeError('implementationHash must be a lowercase SHA-256 digest');
    return options.implementationHash;
  }
  if (beforeIdentity?.implementationHash) return beforeIdentity.implementationHash;
  return computeImplementationManifest().hash;
}

function specificationIdentity(specification, implementationHash) {
  const hashes = computeSpecificationHashes(specification, {implementationHash});
  return {hashes, identity: buildSpecIdentity(hashes)};
}

// ---------------------------------------------------------------------------
// Node-level change analysis and explicit reverse closure.
// ---------------------------------------------------------------------------
function nodesById(index) {
  return new Map((index?.nodes ?? []).map(node => [node.id, node]));
}

function unchangedObjectHashes(beforeIndex, afterIndex, touched) {
  const collected = [];
  const after = nodesById(afterIndex);
  for (const node of beforeIndex.nodes) {
    if (touched.has(node.id)) continue;
    const counterpart = after.get(node.id);
    if (!counterpart || counterpart.contentHash !== node.contentHash) continue;
    collected.push({id: node.id, objectHash: node.contentHash});
  }
  collected.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return collected;
}

/**
 * Analyze a candidate change between two composed specifications.
 * Returns `{changed, removed, affected, affectedScenarios, reasons, hashes}` plus
 * the typed per-object detail used by the transaction receipt.
 */
export function analyzeRequirementChange(before, after, options = {}) {
  if (!plain(before) || !plain(after)) throw new TypeError('analyzeRequirementChange requires two composed specification objects');
  const beforeIndex = buildRequirementDependencyIndex(before);
  const afterIndex = buildRequirementDependencyIndex(after);
  const beforeNodes = nodesById(beforeIndex);
  const afterNodes = nodesById(afterIndex);
  const added = [];
  const removed = [];
  const changedObjects = [];
  const changedSemantic = [];
  const changedPresentation = [];
  for (const [id, node] of afterNodes) {
    const previous = beforeNodes.get(id);
    if (!previous) {
      added.push(id);
      changedObjects.push({id, kind: node.kind, module: node.module, path: node.path, changeKind: 'added', semanticChanged: true, presentationChanged: true, objectHashBefore: null, objectHashAfter: node.contentHash});
      continue;
    }
    if (previous.contentHash === node.contentHash) continue;
    const semanticChanged = previous.semanticHash !== node.semanticHash;
    changedObjects.push({
      id, kind: node.kind, module: node.module, path: node.path,
      changeKind: semanticChanged ? 'modified' : 'presentation-only',
      semanticChanged, presentationChanged: !semanticChanged,
      objectHashBefore: previous.contentHash, objectHashAfter: node.contentHash,
    });
    if (semanticChanged) changedSemantic.push(id);
    else changedPresentation.push(id);
  }
  for (const [id, node] of beforeNodes) {
    if (afterNodes.has(id)) continue;
    removed.push(id);
    changedObjects.push({id, kind: node.kind, module: node.module, path: node.path, changeKind: 'removed', semanticChanged: true, presentationChanged: false, objectHashBefore: node.contentHash, objectHashAfter: null});
  }
  changedObjects.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const changed = changedObjects.filter(item => item.changeKind === 'modified').map(item => item.id);

  const semanticSeeds = [...new Set([...changedSemantic, ...added])];
  const afterClosure = reverseDependencyClosure(afterIndex, semanticSeeds);
  const beforeClosure = removed.length ? reverseDependencyClosure(beforeIndex, removed) : {affected: [], reasons: []};
  const reasonById = new Map();
  for (const reason of afterClosure.reasons) reasonById.set(reason.objectId, reason);
  for (const reason of beforeClosure.reasons) if (!reasonById.has(reason.objectId)) reasonById.set(reason.objectId, reason);
  for (const item of changedObjects) {
    if (item.changeKind === 'presentation-only') continue;
    const record = reasonById.get(item.id) ?? {objectId: item.id, depth: 0, seeds: [item.id], via: []};
    reasonById.set(item.id, {...record, direct: true, changeKind: item.changeKind, kind: item.kind});
  }
  for (const item of changedObjects) {
    if (item.changeKind !== 'presentation-only') continue;
    reasonById.set(item.id, {objectId: item.id, depth: 0, seeds: [], via: [], direct: false, changeKind: item.changeKind, kind: item.kind, presentationOnly: true});
  }
  const affected = [...new Set([...afterClosure.affected, ...beforeClosure.affected])].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  const reasons = affected.map(id => {
    const record = reasonById.get(id) ?? {objectId: id, depth: 0, seeds: [], via: []};
    const direct = record.direct === true;
    return {
      objectId: id,
      kind: afterNodes.get(id)?.kind ?? beforeNodes.get(id)?.kind ?? record.kind ?? 'unknown',
      direct,
      ...(record.changeKind ? {changeKind: record.changeKind} : {}),
      ...(record.presentationOnly ? {presentationOnly: true} : {}),
      seeds: [...(record.seeds ?? [])],
      via: [...(record.via ?? [])],
      message: direct
        ? `${id} is directly ${record.changeKind === 'added' ? 'added' : record.changeKind === 'removed' ? 'removed' : 'changed'}`
        : `${id} depends on a changed object through ${(record.via ?? []).map(edge => `${edge.kind}(${edge.from}->${edge.to})`).join(' -> ') || 'a direct dependency'}`,
    };
  });
  const scenarioIdsAfter = new Set(afterIndex.nodes.filter(node => node.kind === 'scenario').map(node => node.id));
  const scenarioIdsBefore = new Set(beforeIndex.nodes.filter(node => node.kind === 'scenario').map(node => node.id));
  const affectedScenarios = [...new Set([
    ...[...scenarioIdsAfter].filter(id => affected.includes(id)),
    ...[...scenarioIdsBefore].filter(id => removed.includes(id)),
  ])].sort();
  const affectedModelScenarios = afterIndex.nodes
    .filter(node => node.kind === 'model-scenario' && affected.includes(node.id))
    .map(node => node.id)
    .sort();
  const touched = new Set([...changed, ...added, ...removed, ...affected]);
  const implementationHash = options.implementationHash;
  let beforeSpecHash = null;
  let afterSpecHash = null;
  try {
    beforeSpecHash = specificationIdentity(before, resolveImplementationHash(null, {implementationHash})).identity.specHash;
  } catch { /* hash is optional analysis detail */ }
  try {
    afterSpecHash = specificationIdentity(after, resolveImplementationHash(null, {implementationHash})).identity.specHash;
  } catch { /* hash is optional analysis detail */ }
  return {
    schema: CHANGE_ANALYSIS_SCHEMA,
    changed,
    added: added.sort(),
    removed: removed.sort(),
    changedSemantic: changedSemantic.sort(),
    changedPresentation: changedPresentation.sort(),
    changedObjects,
    affected,
    affectedScenarios,
    affectedModelScenarios,
    reasons,
    hashes: {
      schema: 'aisep-rdl-change-analysis-hashes/1',
      beforeIndexHash: beforeIndex.indexHash,
      afterIndexHash: afterIndex.indexHash,
      beforeSpecHash,
      afterSpecHash,
      beforeSourceSetHash: requirementSourceSetHash(before),
      afterSourceSetHash: requirementSourceSetHash(after),
      unchangedObjectHashes: unchangedObjectHashes(beforeIndex, afterIndex, touched),
    },
  };
}

// ---------------------------------------------------------------------------
// Baseline / evidence validation
// ---------------------------------------------------------------------------
function checkExpectedIdentity(expectedIdentity, beforeIdentity, beforeSourceSetHash, diagnostics) {
  if (!plain(expectedIdentity)) {
    diagnostics.push(issue('CHANGE_EXPECTED_IDENTITY_REQUIRED', '', '/expectedIdentity', 'A candidate transaction must pin the expected baseline specHash/sourceSetHash'));
    return null;
  }
  for (const key of Object.keys(expectedIdentity)) {
    if (!EXPECTED_IDENTITY_KEYS.includes(key)) {
      diagnostics.push(issue('CHANGE_EXPECTED_IDENTITY_INVALID', '', `/expectedIdentity/${escape(key)}`, `expectedIdentity is closed; unknown field ${key}`));
    }
  }
  let valid = true;
  if (!isHash(expectedIdentity.specHash)) {
    diagnostics.push(issue('CHANGE_EXPECTED_IDENTITY_INVALID', '', '/expectedIdentity/specHash', 'expectedSpecHash must be a lowercase SHA-256 digest'));
    valid = false;
  }
  if (!isHash(expectedIdentity.sourceSetHash)) {
    diagnostics.push(issue('CHANGE_EXPECTED_IDENTITY_INVALID', '', '/expectedIdentity/sourceSetHash', 'expected sourceSetHash must be a lowercase SHA-256 digest'));
    valid = false;
  }
  if (expectedIdentity.revision !== undefined && (!Number.isSafeInteger(expectedIdentity.revision) || expectedIdentity.revision < 0)) {
    diagnostics.push(issue('CHANGE_EXPECTED_IDENTITY_INVALID', '', '/expectedIdentity/revision', 'expected revision must be a nonnegative safe integer'));
    valid = false;
  }
  if (!valid) return null;
  if (beforeIdentity && expectedIdentity.specHash !== beforeIdentity.specHash) {
    diagnostics.push(issue('CHANGE_SPEC_CAS_CONFLICT', '', '/expectedIdentity/specHash', 'The committed specification changed after the candidate was prepared; refresh specHash before saving'));
  }
  if (expectedIdentity.sourceSetHash !== beforeSourceSetHash) {
    diagnostics.push(issue('CHANGE_SOURCE_CAS_CONFLICT', '', '/expectedIdentity/sourceSetHash', 'The source set changed after the candidate was prepared; refresh sourceSetHash before saving'));
  }
  return {revision: expectedIdentity.revision ?? null};
}

function checkPatchEvidence(patchEvidence, {before, candidate, beforeIndex, diagnostics}) {
  const evidence = patchEvidence === undefined || patchEvidence === null ? {} : patchEvidence;
  if (!plain(evidence)) {
    diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', '/patchEvidence', 'patchEvidence must be a plain object when supplied'));
    return {evidence: {}, feedbackSourceId: null, expectationReview: []};
  }
  for (const key of Object.keys(evidence)) {
    if (!PATCH_EVIDENCE_KEYS.includes(key)) diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', `/patchEvidence/${escape(key)}`, `patchEvidence is closed; unknown field ${key}`));
  }
  const candidateSources = new Set((candidate?.model?.sources ?? []).map(source => source?.id).filter(value => typeof value === 'string'));
  const beforeSources = new Set((before?.model?.sources ?? []).map(source => source?.id).filter(value => typeof value === 'string'));
  let feedbackSourceId = null;
  if (evidence.feedbackSourceId !== undefined) {
    if (typeof evidence.feedbackSourceId !== 'string' || !evidence.feedbackSourceId) {
      diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', '/patchEvidence/feedbackSourceId', 'feedbackSourceId must be a nonempty source ID'));
    } else if (!candidateSources.has(evidence.feedbackSourceId) && !beforeSources.has(evidence.feedbackSourceId)) {
      diagnostics.push(issue('CHANGE_FEEDBACK_SOURCE_UNKNOWN', '', '/patchEvidence/feedbackSourceId', `Unknown feedback source ${evidence.feedbackSourceId}`));
    } else feedbackSourceId = evidence.feedbackSourceId;
  }
  if (evidence.note !== undefined && (typeof evidence.note !== 'string' || evidence.note.length > 20000)) {
    diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', '/patchEvidence/note', 'note must be bounded text'));
  }
  if (evidence.targetObjectId !== undefined || evidence.targetObjectHash !== undefined) {
    const id = evidence.targetObjectId;
    const hash = evidence.targetObjectHash;
    if (typeof id !== 'string' || !id) {
      diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', '/patchEvidence/targetObjectId', 'targetObjectId must be a stable object ID'));
    } else if (!isHash(hash)) {
      diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', '/patchEvidence/targetObjectHash', 'targetObjectHash must be a lowercase SHA-256 digest'));
    } else {
      const node = nodesById(beforeIndex).get(id);
      if (!node) diagnostics.push(issue('CHANGE_PATCH_TARGET_UNKNOWN', id, '/patchEvidence/targetObjectId', `Target object ${id} does not exist in the pinned baseline`));
      else if (node.contentHash !== hash) {
        diagnostics.push(issue('CHANGE_OBJECT_HASH_CONFLICT', id, '/patchEvidence/targetObjectHash', `Target object ${id} changed after it was read; refresh its exact objectHash before patching`));
      }
    }
  }
  const expectationReview = [];
  if (evidence.expectationReview !== undefined) {
    if (!Array.isArray(evidence.expectationReview) || evidence.expectationReview.length > 256) {
      diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', '/patchEvidence/expectationReview', 'expectationReview must be an array of at most 256 independent expectation decisions'));
    } else {
      const scenarioIds = new Set([
        ...(candidate?.scenarios ?? []).map(scenario => scenario?.id),
        ...(before?.scenarios ?? []).map(scenario => scenario?.id),
      ].filter(value => typeof value === 'string'));
      evidence.expectationReview.forEach((entry, index) => {
        const path = `/patchEvidence/expectationReview/${index}`;
        if (!plain(entry)) {
          diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', path, 'Each expectation review entry must be a plain object'));
          return;
        }
        for (const key of Object.keys(entry)) if (!EXPECTATION_REVIEW_KEYS.includes(key)) diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', `${path}/${escape(key)}`, `Expectation review entries are closed; unknown field ${key}`));
        if (typeof entry.scenarioId !== 'string' || !scenarioIds.has(entry.scenarioId)) {
          diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', `${path}/scenarioId`, 'Expectation review must cite a declared scenario'));
          return;
        }
        if (entry.stepId !== undefined && (typeof entry.stepId !== 'string' || !entry.stepId)) {
          diagnostics.push(issue('CHANGE_PATCH_EVIDENCE_INVALID', '', `${path}/stepId`, 'stepId must be a stable step ID when supplied'));
        }
        if (!Array.isArray(entry.basisSourceIds) || entry.basisSourceIds.length === 0 || new Set(entry.basisSourceIds).size !== entry.basisSourceIds.length) {
          diagnostics.push(issue('CHANGE_EXPECTATION_REVIEW_REQUIRED', entry.scenarioId, `${path}/basisSourceIds`, 'A changed independent expectation requires at least one distinct preserved source as its basis'));
          return;
        }
        for (const sourceId of entry.basisSourceIds) {
          if (typeof sourceId !== 'string' || !candidateSources.has(sourceId)) {
            diagnostics.push(issue('CHANGE_EXPECTATION_REVIEW_REQUIRED', entry.scenarioId, `${path}/basisSourceIds`, `Expectation basis ${String(sourceId)} must be a preserved source of the candidate`));
            return;
          }
        }
        expectationReview.push({scenarioId: entry.scenarioId, stepId: entry.stepId ?? null, basisSourceIds: [...entry.basisSourceIds], note: entry.note ?? null});
      });
    }
  }
  return {evidence, feedbackSourceId, expectationReview};
}

function checkCandidateStructure(candidate, diagnostics) {
  const checked = validateRequirementSpecification(candidate);
  diagnostics.push(...checked.diagnostics);
  if (checked.valid && Array.isArray(candidate.semanticPlans)) {
    try {
      const plans = validateSemanticPlans(candidate);
      diagnostics.push(...plans.diagnostics.map(item => ({...item, path: `/semanticPlans${item.path ?? ''}`})));
    } catch (error) {
      diagnostics.push(issue('CHANGE_PLAN_INVALID', '', '/semanticPlans', `Semantic-plan validation failed: ${String(error?.message ?? error)}`));
    }
  }
  return checked.valid;
}

// Raw sources and the model language identity are immutable inside a candidate:
// only appended sources (a preserved user answer / feedback record) are allowed.
function checkImmutables(before, candidate, diagnostics) {
  const beforeModel = before?.model ?? {};
  const candidateModel = candidate?.model ?? {};
  if (candidateModel.id !== beforeModel.id) {
    diagnostics.push(issue('CHANGE_SOURCE_IMMUTABLE', candidateModel.id ?? '', '/model/id', 'A candidate cannot change the requirement model identity'));
  }
  if (candidateModel.schema !== beforeModel.schema) {
    diagnostics.push(issue('CHANGE_SOURCE_IMMUTABLE', '', '/model/schema', 'A candidate cannot silently change the requirement-model language version; use the explicit migration path'));
  }
  const candidateSources = new Map((candidateModel.sources ?? []).filter(plain).map(source => [source.id, source]));
  for (const source of (beforeModel.sources ?? []).filter(plain)) {
    const current = candidateSources.get(source.id);
    if (!current) {
      diagnostics.push(issue('CHANGE_SOURCE_IMMUTABLE', source.id, '/model/sources', `Preserved source ${source.id} cannot be removed by a candidate`));
      continue;
    }
    if (contentHash(current) !== contentHash(source)) {
      diagnostics.push(issue('CHANGE_SOURCE_IMMUTABLE', source.id, '/model/sources', `Preserved source ${source.id} cannot be rewritten by a candidate; feedback/supersession is an explicit source relation`));
    }
  }
}

// ---------------------------------------------------------------------------
// Obligation ledger diff (T03 typed ledger)
// ---------------------------------------------------------------------------
function ledgerItemsOf(ledger) {
  if (!plain(ledger)) return [];
  for (const key of ['items', 'obligations']) if (Array.isArray(ledger[key])) return ledger[key];
  return [];
}

function analyzeObligationChanges(before, candidate, afterIndex) {
  const beforeLedger = plain(before?.provenance?.obligations) ? before.provenance.obligations : null;
  const afterLedger = plain(candidate?.provenance?.obligations) ? candidate.provenance.obligations : null;
  const safeLedgerHash = ledger => {
    if (!ledger) return null;
    try { return ledgerContentHash(ledger); } catch { return contentHash(ledger); }
  };
  const beforeItems = new Map(ledgerItemsOf(beforeLedger).filter(plain).map(item => [item.id, item]));
  const afterItems = new Map(ledgerItemsOf(afterLedger).filter(plain).map(item => [item.id, item]));
  const added = [...afterItems.keys()].filter(id => !beforeItems.has(id)).sort();
  const removed = [...beforeItems.keys()].filter(id => !afterItems.has(id)).sort();
  const changedItems = [];
  for (const [id, item] of afterItems) {
    const previous = beforeItems.get(id);
    if (!previous) continue;
    if (contentHash(previous) !== contentHash(item)) changedItems.push(id);
  }
  const nodes = nodesById(afterIndex);
  const staleObjectRefs = [];
  const staleRuleEvidence = [];
  for (const [id, item] of afterItems) {
    for (const ref of item.objectRefs ?? []) {
      const node = nodes.get(ref?.id);
      if (!node) staleObjectRefs.push({obligationId: id, objectId: ref?.id ?? null, reason: 'unknown-object'});
      else if (typeof ref.objectHash === 'string' && ref.objectHash !== node.contentHash) staleObjectRefs.push({obligationId: id, objectId: ref.id, reason: 'object-changed'});
    }
    for (const evidence of item.ruleEvidence ?? []) {
      const node = nodes.get(evidence?.objectId);
      if (!node) staleRuleEvidence.push({obligationId: id, objectId: evidence?.objectId ?? null, reason: 'unknown-object'});
      else if (typeof evidence.objectHash === 'string' && evidence.objectHash !== node.contentHash) staleRuleEvidence.push({obligationId: id, objectId: evidence.objectId, reason: 'object-changed'});
    }
  }
  const beforeHash = safeLedgerHash(beforeLedger);
  const afterHash = safeLedgerHash(afterLedger);
  const modelStale = Boolean(afterLedger) && (
    (typeof afterLedger.modelHash === 'string' && afterLedger.modelHash !== ledgerModelHash(candidate.model))
    || (typeof afterLedger.sourceSetHash === 'string' && afterLedger.sourceSetHash !== ledgerSourceSetHash(candidate.model))
  );
  const changed = batchKey(beforeHash) !== batchKey(afterHash) || removed.length > 0;
  return {
    schema: 'aisep-rdl-obligation-change/1',
    beforeLedgerHash: beforeHash,
    afterLedgerHash: afterHash,
    changed,
    added,
    removed,
    changedItems: changedItems.sort(),
    staleObjectRefs,
    staleRuleEvidence,
    stale: modelStale || staleObjectRefs.length > 0 || staleRuleEvidence.length > 0,
    beforeCount: beforeItems.size,
    afterCount: afterItems.size,
  };
}

const batchKey = value => (value === null || value === undefined ? '' : String(value));

// ---------------------------------------------------------------------------
// Independent expectation diff (declared expect only; never derived from actual)
// ---------------------------------------------------------------------------
function expectationMap(specification) {
  const map = new Map();
  for (const scenario of specification?.scenarios ?? []) {
    if (!plain(scenario) || typeof scenario.id !== 'string') continue;
    for (const step of scenario.steps ?? []) {
      if (!plain(step) || typeof step.id !== 'string') continue;
      map.set(`${scenario.id}\u0000${step.id}`, {
        scenarioId: scenario.id, stepId: step.id, kind: step.kind ?? null,
        actionId: step.actionId ?? null, queryId: step.queryId ?? null,
        expect: clone(step.expect ?? null),
      });
    }
  }
  return map;
}

function expectationChanges(before, candidate) {
  const previous = expectationMap(before);
  const next = expectationMap(candidate);
  const changes = [];
  for (const [key, entry] of next) {
    const old = previous.get(key);
    if (!old) continue;
    if (contentHash(old.expect) === contentHash(entry.expect)) continue;
    changes.push({
      kind: 'expectation-change', scenarioId: entry.scenarioId, stepId: entry.stepId,
      stepKind: entry.kind, actionId: entry.actionId, queryId: entry.queryId,
      before: old.expect, after: entry.expect,
      message: 'A declared independent expectation changed; this needs an explicit reviewed difference with its own preserved source basis, never an automatic rewrite of the observed trajectory',
    });
  }
  for (const [key, old] of previous) {
    if (next.has(key)) continue;
    changes.push({
      kind: 'expectation-removed', scenarioId: old.scenarioId, stepId: old.stepId,
      stepKind: old.kind, before: old.expect, after: null,
      message: 'A declared independent expectation was removed; removed acceptance coverage cannot silently disappear',
    });
  }
  changes.sort((left, right) => (left.scenarioId < right.scenarioId ? -1 : left.scenarioId > right.scenarioId ? 1 : 0)
    || (String(left.stepId) < String(right.stepId) ? -1 : String(left.stepId) > String(right.stepId) ? 1 : 0));
  return changes;
}

// ---------------------------------------------------------------------------
// Affected-scenario replay
// ---------------------------------------------------------------------------
function summarizeReplay(run, scenarioIds) {
  const assertionFailures = (run.failures ?? []).map(failure => ({
    scenarioId: failure.scenarioId, stepId: failure.stepId, path: failure.path,
    expected: failure.expected, actual: failure.actual, present: failure.present !== false,
    code: failure.code ?? 'ASSERTION_FAILED',
  }));
  const blockedSteps = [];
  const businessDenials = [];
  for (const scenario of run.scenarios ?? []) {
    for (const step of scenario.steps ?? []) {
      if (step.status === 'blocked') blockedSteps.push({scenarioId: scenario.id, stepId: step.id, kind: step.kind, reasonCodes: [...(step.reasons ?? step.reasonCodes ?? [])]});
      if (step.status === 'denied') businessDenials.push({scenarioId: scenario.id, stepId: step.id, kind: step.kind, reasonCodes: [...(step.reasons ?? step.reasonCodes ?? [])]});
    }
  }
  const errorDiagnostics = (run.diagnostics ?? []).filter(item => item.severity !== 'info' && item.severity !== 'warning');
  const passed = Boolean(run.passed) && blockedSteps.length === 0 && assertionFailures.length === 0 && errorDiagnostics.length === 0;
  return {
    schema: 'aisep-rdl-scenario-replay-receipt/1',
    required: scenarioIds.length > 0,
    executed: true,
    passed,
    expectationsMatched: Boolean(run.expectationsMatched),
    blockedSteps: blockedSteps.length,
    scenarioIds: [...scenarioIds],
    scenarios: (run.scenarios ?? []).map(scenario => ({
      id: scenario.id, passed: Boolean(scenario.passed), expectationsMatched: Boolean(scenario.expectationsMatched),
      blockedSteps: scenario.blockedSteps ?? 0, assertionCount: (scenario.assertions ?? []).length,
      failureCount: (scenario.failures ?? []).length,
    })),
    assertionCount: (run.assertions ?? []).length,
    assertionFailures,
    businessDenials,
    blockedStepRecords: blockedSteps,
    diagnostics: errorDiagnostics,
    identity: run.identity ?? null,
  };
}

function emptyReplay(reason) {
  return {
    schema: 'aisep-rdl-scenario-replay-receipt/1',
    required: false, executed: false, passed: true, expectationsMatched: false,
    blockedSteps: 0, scenarioIds: [], scenarios: [], assertionCount: 0,
    assertionFailures: [], businessDenials: [], blockedStepRecords: [], diagnostics: [], identity: null, reason,
  };
}

// ---------------------------------------------------------------------------
// evaluateRequirementChange
// ---------------------------------------------------------------------------
function buildReceipt({mode, baseline, afterIdentity, impact, obligationChanges, replay, reviewChanges, feedbackSourceId, valid, publishable}) {
  return {
    schema: CHANGE_RECEIPT_SCHEMA,
    mode,
    stage: mode,
    feedbackSourceId: feedbackSourceId ?? null,
    revision: baseline?.revision === null || baseline?.revision === undefined
      ? {before: null, after: null}
      : {before: baseline.revision, after: baseline.revision + 1},
    identity: {
      before: baseline?.identity ? {...baseline.identity} : null,
      after: afterIdentity ? {...afterIdentity} : null,
    },
    changes: impact ? {
      direct: impact.changedObjects,
      affected: impact.affected,
      affectedScenarios: impact.affectedScenarios,
      affectedModelScenarios: impact.affectedModelScenarios,
      reasons: impact.reasons,
    } : null,
    obligationChanges: obligationChanges ?? null,
    replay: replay ?? null,
    unchangedObjectHashes: impact?.hashes?.unchangedObjectHashes ?? [],
    reviewChanges,
    approvalInvalidated: Boolean(baseline?.identity && afterIdentity && baseline.identity.specHash !== afterIdentity.specHash),
    expectationsRewritten: false,
    valid,
    publishable,
  };
}

/**
 * Isolated candidate transaction.
 * @returns {{valid:boolean,publishable:boolean,candidate:object|null,impact:object|null,
 *   replay:object|null,reviewChanges:object[],diagnostics:object[],receipt:object|null}}
 */
export function evaluateRequirementChange(options = {}) {
  if (!plain(options)) throw new TypeError('evaluateRequirementChange requires an options object');
  const unknown = Object.keys(options).filter(key => !EVALUATE_OPTION_KEYS.includes(key));
  if (unknown.length) throw new TypeError(`evaluateRequirementChange does not accept option ${unknown[0]}`);
  const {before, candidate, expectedIdentity, patchEvidence, mode = 'draft'} = options;
  if (!plain(before) || !plain(candidate)) throw new TypeError('evaluateRequirementChange requires plain before and candidate specification objects');
  const diagnostics = [];
  const reviewChanges = [];
  const finish = ({baseline = null, afterIdentity = null, impact = null, obligationChanges = null, replay = null, feedbackSourceId = null}) => {
    const deduped = dedupe(diagnostics);
    const valid = !deduped.some(item => item.severity !== 'info' && item.severity !== 'warning');
    const publishable = mode === 'validated' && valid;
    const review = dedupe(reviewChanges.map(item => ({...item, schema: CHANGE_REVIEW_SCHEMA})));
    return {
      valid,
      publishable,
      candidate: valid ? clone(candidate) : null,
      impact,
      replay,
      reviewChanges: review,
      diagnostics: deduped,
      receipt: buildReceipt({mode, baseline, afterIdentity, impact, obligationChanges, replay, reviewChanges: review, feedbackSourceId, valid, publishable}),
    };
  };
  if (!CHANGE_MODES.includes(mode)) {
    diagnostics.push(issue('CHANGE_MODE_UNSUPPORTED', '', '/mode', `Change transactions require mode ${CHANGE_MODES.join(' or ')}; got ${String(mode)}`));
    return finish({});
  }

  // 1. Pinned baseline (CAS) — a failed baseline never applies the candidate.
  const beforeValidation = validateRequirementSpecification(before);
  if (!beforeValidation.valid) {
    diagnostics.push(issue('CHANGE_BASELINE_INVALID', before?.model?.id ?? '', '/before', 'The pinned current specification is not structurally valid; refresh the committed head before preparing a candidate'));
    return finish({});
  }
  let beforeIdentity = null;
  let implementationHash;
  try {
    implementationHash = resolveImplementationHash(null, options);
    beforeIdentity = specificationIdentity(before, implementationHash).identity;
  } catch (error) {
    diagnostics.push(issue('CHANGE_BASELINE_IDENTITY_INVALID', '', '/before', `Cannot compute the pinned baseline identity: ${String(error?.message ?? error)}`));
    return finish({});
  }
  const beforeSourceSetHash = requirementSourceSetHash(before);
  const baseline = checkExpectedIdentity(expectedIdentity, beforeIdentity, beforeSourceSetHash, diagnostics);
  if (!baseline) return finish({});
  baseline.identity = beforeIdentity;
  baseline.sourceSetHash = beforeSourceSetHash;
  const beforeIndex = buildRequirementDependencyIndex(before);
  const evidence = checkPatchEvidence(patchEvidence, {before, candidate, beforeIndex, diagnostics});
  const casFailed = diagnostics.some(item => ['CHANGE_SPEC_CAS_CONFLICT', 'CHANGE_SOURCE_CAS_CONFLICT', 'CHANGE_OBJECT_HASH_CONFLICT', 'CHANGE_EXPECTED_IDENTITY_REQUIRED', 'CHANGE_EXPECTED_IDENTITY_INVALID', 'CHANGE_OBJECT_HASH_CONFLICT', 'CHANGE_FEEDBACK_SOURCE_UNKNOWN', 'CHANGE_PATCH_TARGET_UNKNOWN'].includes(item.code) && item.severity !== 'warning');
  if (casFailed) return finish({baseline, feedbackSourceId: evidence.feedbackSourceId});

  // 2. Candidate structure/references/types (both modes reject invalid structure).
  checkCandidateStructure(candidate, diagnostics);
  checkImmutables(before, candidate, diagnostics);
  if (diagnostics.some(item => item.severity !== 'info' && item.severity !== 'warning')) {
    return finish({baseline, feedbackSourceId: evidence.feedbackSourceId});
  }
  let afterIdentity;
  try {
    afterIdentity = specificationIdentity(candidate, implementationHash).identity;
  } catch (error) {
    diagnostics.push(issue('CHANGE_CANDIDATE_INVALID', '', '/candidate', `Cannot compute the candidate identity: ${String(error?.message ?? error)}`));
    return finish({baseline, feedbackSourceId: evidence.feedbackSourceId});
  }

  // 3. Explicit dependency graph diff and reverse impact closure.
  let impact = null;
  try {
    impact = analyzeRequirementChange(before, candidate, {implementationHash});
  } catch (error) {
    diagnostics.push(issue('CHANGE_IMPACT_INVALID', '', '/candidate', `Cannot build the explicit dependency impact: ${String(error?.message ?? error)}`));
    return finish({baseline, feedbackSourceId: evidence.feedbackSourceId});
  }

  // 4. Obligation ledger changes and review differences.
  const afterIndex = buildRequirementDependencyIndex(candidate);
  const obligationChanges = analyzeObligationChanges(before, candidate, afterIndex);

  // 5. Declared expectation diff (never auto-rewritten).
  const expectations = expectationChanges(before, candidate);
  const satisfiedExpectationKeys = new Set(evidence.expectationReview.map(entry => `${entry.scenarioId}\u0000${entry.stepId ?? ''}`));
  const pendingExpectations = expectations.filter(change => {
    const scenarioWide = satisfiedExpectationKeys.has(`${change.scenarioId}\u0000`);
    const stepExact = satisfiedExpectationKeys.has(`${change.scenarioId}\u0000${change.stepId}`);
    return !(scenarioWide || stepExact);
  });
  for (const change of expectations) {
    reviewChanges.push({
      kind: change.kind, scenarioId: change.scenarioId, stepId: change.stepId,
      path: `/scenarios/${change.scenarioId}/steps/${change.stepId}/expect`,
      before: change.before, after: change.after,
      satisfied: !pendingExpectations.includes(change),
      requiresIndependentBasis: true,
      message: change.message,
    });
  }
  if (pendingExpectations.length) {
    diagnostics.push(issue(
      'CHANGE_EXPECTATION_REVIEW_REQUIRED',
      pendingExpectations[0].scenarioId,
      '/scenarios',
      `${pendingExpectations.length} declared independent expectation(s) changed without a reviewed basis; the transaction records the difference and must not accept the observed trajectory as the new expect`,
      mode === 'validated' ? 'error' : 'warning',
    ));
  }

  // 6. New-capability coverage: a changed/added behavior needs an independent scenario.
  const candidateScenarioIds = (candidate.scenarios ?? []).filter(plain).map(scenario => scenario.id).filter(value => typeof value === 'string');
  const requiredCoverage = impact.changedObjects
    .filter(item => COVERAGE_KINDS.has(item.kind) && (item.changeKind === 'added' || item.semanticChanged === true))
    .map(item => item.id)
    .filter(id => afterIndex.nodes.some(node => node.id === id));
  const coveringScenarios = [];
  const coveredBy = new Map(requiredCoverage.map(id => [id, []]));
  if (requiredCoverage.length && candidateScenarioIds.length) {
    for (const scenarioId of candidateScenarioIds) {
      const reach = new Set(forwardDependencyClosure(afterIndex, [scenarioId]).affected);
      for (const objectId of requiredCoverage) {
        if (!reach.has(objectId)) continue;
        coveringScenarios.push(scenarioId);
        coveredBy.get(objectId).push(scenarioId);
      }
    }
  }
  const uncoveredCoverage = requiredCoverage.filter(id => (coveredBy.get(id) ?? []).length === 0);
  for (const objectId of uncoveredCoverage) {
    reviewChanges.push({
      kind: 'capability-coverage-required', objectId, requiresIndependentBasis: true, requiresNewScenario: true,
      message: `Changed behavior ${objectId} is not exercised by any declared composed scenario; an empty affected-scenario set does not prove the new capability`,
    });
  }
  if (uncoveredCoverage.length) {
    diagnostics.push(issue(
      'CHANGE_CAPABILITY_COVERAGE_REQUIRED',
      uncoveredCoverage[0], '/scenarios',
      `${uncoveredCoverage.length} changed behavior(s) lack an independent composed scenario exercising them; do not treat an empty affected-scenario set as new-capability evidence`,
      mode === 'validated' ? 'error' : 'warning',
    ));
  }

  // 7. Replay every affected composed scenario and every newly covering scenario.
  const affectedCandidateScenarios = impact.affectedScenarios.filter(id => candidateScenarioIds.includes(id));
  const replayScenarioIds = [...new Set([...affectedCandidateScenarios, ...coveringScenarios])].sort();
  const behavioralImpact = impact.affected.some(id => {
    const node = afterIndex.nodes.find(candidate => candidate.id === id) ?? beforeIndex.nodes.find(candidate => candidate.id === id);
    return node && BEHAVIORAL_KINDS.has(node.kind);
  });
  let replay;
  if (replayScenarioIds.length) {
    try {
      const run = simulateRequirementSpecification(candidate, {scenarioIds: replayScenarioIds, specIdentity: afterIdentity});
      replay = summarizeReplay(run, replayScenarioIds);
    } catch (error) {
      replay = {...emptyReplay('replay-error'), required: true, executed: false, passed: false, scenarioIds: [...replayScenarioIds]};
      diagnostics.push(issue('CHANGE_REPLAY_INVALID', '', '/scenarios', `Affected scenario replay failed to execute: ${String(error?.message ?? error)}`, mode === 'validated' ? 'error' : 'warning'));
    }
    if (!replay.passed) {
      if (!replay.executed) {
        // already recorded above
      } else {
        diagnostics.push(issue('CHANGE_REPLAY_FAILED', replay.scenarioIds[0] ?? '', '/scenarios', `Affected composed scenarios did not satisfy their declared independent expectations (${replay.assertionFailures.length} assertion failure(s)); fix the candidate or author reviewed expectations`, mode === 'validated' ? 'error' : 'warning'));
        if (replay.blockedSteps > 0) diagnostics.push(issue('CHANGE_REPLAY_BLOCKED', replay.blockedStepRecords[0]?.scenarioId ?? '', '/scenarios', `${replay.blockedSteps} blocked step(s) cannot certify behavior`, mode === 'validated' ? 'error' : 'warning'));
        for (const failure of replay.assertionFailures.slice(0, 32)) {
          reviewChanges.push({
            kind: 'replay-expectation-diff', scenarioId: failure.scenarioId, stepId: failure.stepId,
            path: failure.path, expected: failure.expected, actual: failure.actual,
            requiresIndependentBasis: true,
            message: 'The replay trajectory differs from the declared expectation; author a reviewed independent expectation instead of accepting the actual result',
          });
        }
      }
    }
  } else {
    replay = emptyReplay('no-affected-scenarios');
    if (behavioralImpact) {
      diagnostics.push(issue(
        'CHANGE_REPLAY_COVERAGE_REQUIRED',
        '',
        '/scenarios',
        'Behavioral consumers are affected but no composed scenario replays them; an empty affected-scenario set is not an execution proof',
        mode === 'validated' ? 'error' : 'warning',
      ));
      reviewChanges.push({
        kind: 'scenario-replay-required', requiresNewScenario: true, requiresIndependentBasis: true,
        message: 'Behavioral change has no composed scenario to replay; add an independent scenario rather than reading the empty affected set as success',
      });
    }
  }

  // 8. Rules / typed-mapping readiness (validated gate; draft keeps it as a pending review).
  if (plain(candidate.provenance?.obligations)) {
    if (obligationChanges.stale) {
      diagnostics.push(issue('CHANGE_OBLIGATION_LEDGER_STALE', '', '/provenance/obligations', 'The typed-obligation ledger no longer matches the candidate model/sources or its bound object hashes; re-propose it explicitly instead of inheriting review', mode === 'validated' ? 'error' : 'warning'));
    }
    let audit = null;
    try {
      audit = auditRuleEvidence({model: candidate.model, obligations: candidate.provenance.obligations});
    } catch (error) {
      diagnostics.push(issue('CHANGE_RULE_EVIDENCE_INCOMPLETE', '', '/provenance/obligations', `Rule-evidence audit failed: ${String(error?.message ?? error)}`, mode === 'validated' ? 'error' : 'warning'));
    }
    if (audit) {
      const errors = (audit.diagnostics ?? []).filter(item => item.severity !== 'info' && item.severity !== 'warning');
      if (errors.length) {
        for (const error of errors.slice(0, 32)) {
          reviewChanges.push({kind: 'rule-evidence-required', objectId: error.objectId ?? '', path: error.path ?? '', message: error.message ?? 'Rule evidence is incomplete'});
        }
        diagnostics.push(issue('CHANGE_RULE_EVIDENCE_INCOMPLETE', errors[0]?.objectId ?? '', '/provenance/obligations', `${errors.length} typed rule-evidence problem(s) cannot certify the validated stage`, mode === 'validated' ? 'error' : 'warning'));
      }
    }
  } else {
    reviewChanges.push({
      kind: 'rule-evidence-not-supplied', requiresHumanReview: true,
      message: 'No typed source-obligation ledger is attached; rule/typed-mapping review remains pending and cannot be claimed',
    });
  }

  // 9. Pending human decisions visible in the receipt.
  if (impact.changedSemantic.length || impact.added.length || impact.removed.length) {
    reviewChanges.push({
      kind: 'approval-invalidated', requiresHumanReview: true,
      previousSpecHash: baseline.identity.specHash, candidateSpecHash: afterIdentity.specHash,
      message: 'Any business/source identity change invalidates the old approval; a new full-specification decision is required and historical approvals stay read-only',
    });
  }
  for (const item of impact.changedObjects.filter(change => change.changeKind === 'presentation-only')) {
    reviewChanges.push({
      kind: 'presentation-only-change', objectId: item.id, requiresHumanReview: false,
      message: 'Display-only change: business local decisions may be inherited later, but the exported full specification identity still needs new confirmation',
    });
  }
  if (obligationChanges.changed) {
    reviewChanges.push({
      kind: 'obligation-review-required', requiresHumanReview: true,
      beforeLedgerHash: obligationChanges.beforeLedgerHash, afterLedgerHash: obligationChanges.afterLedgerHash,
      message: 'The source-obligation ledger changed; its exact digest needs explicit human review before approval',
    });
  }

  return finish({baseline, afterIdentity, impact, obligationChanges, replay, feedbackSourceId: evidence.feedbackSourceId});
}

/**
 * N02: the exact baseline identity `evaluateRequirementChange` will compare against.
 *
 * The service knows the record it is about to mutate, so it — not the model — must
 * produce `expectedIdentity`. Computing it with the same implementation-manifest
 * resolution as the transaction keeps the two from drifting.
 * @returns {{implementationHash:string,identity:object,sourceSetHash:string,expectedIdentity:object}}
 */
export function requirementChangeIdentity(specification, options = {}) {
  if (!plain(specification)) throw new TypeError('requirementChangeIdentity requires a specification object');
  const implementationHash = resolveImplementationHash(null, options ?? {});
  const {identity} = specificationIdentity(specification, implementationHash);
  const sourceSetHash = requirementSourceSetHash(specification);
  return {
    implementationHash,
    identity,
    sourceSetHash,
    expectedIdentity: {revision: options.revision ?? null, specHash: identity.specHash, sourceSetHash},
  };
}

// ---------------------------------------------------------------------------
// N02: whole-specification capability coverage.
//
// `evaluateRequirementChange` only reports coverage for the behavior objects a single
// write touched. The persistent verification-debt ledger needs the complementary
// question on every later read: is behavior X covered by ANY declared scenario now?
// This is the same dependency graph and the same forward closure, so a debt can close
// only when a real scenario exercises the behavior — never because a validate click
// happened.
// ---------------------------------------------------------------------------
export function requirementCapabilityCoverage(specification) {
  if (!plain(specification)) throw new TypeError('requirementCapabilityCoverage requires a specification object');
  const index = buildRequirementDependencyIndex(specification);
  const scenarioIds = (specification.scenarios ?? []).filter(plain).map(scenario => scenario.id).filter(value => typeof value === 'string').sort();
  const behaviorIds = index.nodes.map(node => node.id).filter(id => COVERAGE_KINDS.has(index.nodes.find(node => node.id === id)?.kind)).sort();
  const coveredBy = new Map(behaviorIds.map(id => [id, []]));
  for (const scenarioId of scenarioIds) {
    const reach = new Set(forwardDependencyClosure(index, [scenarioId]).affected);
    for (const objectId of behaviorIds) if (reach.has(objectId)) coveredBy.get(objectId).push(scenarioId);
  }
  const coverage = Object.fromEntries(behaviorIds.map(id => [id, [...coveredBy.get(id)]]));
  return {
    schema: 'aisep-rdl-capability-coverage/1',
    scenarioIds,
    behaviorIds,
    coverage,
    uncoveredBehaviorIds: behaviorIds.filter(id => coverage[id].length === 0),
  };
}

// ---------------------------------------------------------------------------
// Explicit stable-ID migration (`migrate-id`)
//
// A display rename is not an ID migration: it only changes presentation identity.
// When a stable ID must change, this pure transaction rewrites every structural
// reference at once, records the old->new mapping, and rejects collisions, chains
// (cycles), dangling references and stale CAS baselines. Historical packages, runs,
// approvals and feedback keep their old IDs; `resolveHistoricalId` resolves an old
// artifact ID forward through the recorded mapping instead of rewriting it.
// ---------------------------------------------------------------------------
const REFERENCE_STRING_KEYS = Object.freeze(new Set([
  'sourceId', 'sourceIds', 'sourceRefs', 'entityId', 'enumId', 'roleId', 'actionId',
  'queryId', 'fieldId', 'objectId', 'operationId', 'modelId', 'targetObjectId',
  'targetId', 'controlObjectId', 'commandId', 'inputFieldId', 'resultFieldId',
  'messageEntryId', 'offsetInputId', 'limitInputId', 'supersedes',
]));
const REFERENCE_ARRAY_KEYS = Object.freeze(new Set([
  'sourceRefs', 'sourceIds', 'allowedRoles', 'actorRoles', 'scenarioIds', 'acceptanceIds',
  'obligationIds', 'interpretationIds', 'semanticPlanIds', 'questionIds', 'observationIds',
  'objectIds', 'columnFieldIds', 'fieldIds', 'inputIds', 'targetObjectIds',
  'commandIds', 'queryIds', 'conflictsWith',
]));
const STATE_KEY_PATHS = Object.freeze(['/initialWorld', '/initialState', '/expect/state', '/input']);
const PROVENANCE_IMMUTABLE_KINDS = Object.freeze(new Set(['model', 'source', 'query-module']));

function normalizeMigrationMapping(mapping, beforeIndex, diagnostics) {
  const entries = [];
  if (plain(mapping)) {
    for (const [oldId, newId] of Object.entries(mapping)) entries.push({oldId, newId});
  } else if (Array.isArray(mapping)) {
    for (const [index, pair] of mapping.entries()) {
      if (!plain(pair) || Object.keys(pair).length !== 2 || !Object.hasOwn(pair, 'oldId') || !Object.hasOwn(pair, 'newId')) {
        diagnostics.push(issue('ID_MIGRATION_MAPPING_INVALID', '', `/mapping/${index}`, 'Each mapping entry must be exactly {oldId,newId}'));
        continue;
      }
      entries.push({oldId: pair.oldId, newId: pair.newId});
    }
  } else {
    diagnostics.push(issue('ID_MIGRATION_MAPPING_INVALID', '', '/mapping', 'mapping must be a plain {oldId:newId} object or an array of {oldId,newId} entries'));
    return [];
  }
  if (!entries.length) diagnostics.push(issue('ID_MIGRATION_MAPPING_INVALID', '', '/mapping', 'At least one ID migration is required'));
  if (entries.length > MAX_ID_MIGRATIONS) diagnostics.push(issue('ID_MIGRATION_MAPPING_INVALID', '', '/mapping', `At most ${MAX_ID_MIGRATIONS} IDs can migrate in one transaction`));
  const nodes = nodesById(beforeIndex);
  const oldIds = new Set();
  const newIds = new Set();
  for (const entry of entries) {
    if (typeof entry.oldId !== 'string' || typeof entry.newId !== 'string') {
      diagnostics.push(issue('ID_MIGRATION_MAPPING_INVALID', '', '/mapping', 'Both oldId and newId must be strings'));
      continue;
    }
    if (oldIds.has(entry.oldId)) diagnostics.push(issue('ID_MIGRATION_CONFLICT', entry.oldId, '/mapping', `Old ID ${entry.oldId} is listed twice`));
    oldIds.add(entry.oldId);
    const node = nodes.get(entry.oldId);
    if (!node) {
      diagnostics.push(issue('ID_MIGRATION_OLD_UNKNOWN', entry.oldId, '/mapping', `Unknown stable ID ${entry.oldId} in the pinned baseline`));
      continue;
    }
    if (PROVENANCE_IMMUTABLE_KINDS.has(node.kind)) {
      diagnostics.push(issue('ID_MIGRATION_PROVENANCE_IMMUTABLE', entry.oldId, '/mapping', `Provenance root identity ${entry.oldId} (${node.kind}) cannot be renamed; author a new source/version instead`));
      continue;
    }
    if (!ID_RE.test(entry.newId) || FORBIDDEN.has(entry.newId) || entry.newId.split(/[.:-]/).some(part => FORBIDDEN.has(part))) {
      diagnostics.push(issue('ID_MIGRATION_NEW_INVALID', entry.oldId, '/mapping', `New ID ${entry.newId} must be a safe stable identifier`));
      continue;
    }
    if (entry.oldId === entry.newId) {
      diagnostics.push(issue('ID_MIGRATION_CONFLICT', entry.oldId, '/mapping', 'A migration must change the stable ID'));
      continue;
    }
    if (newIds.has(entry.newId)) diagnostics.push(issue('ID_MIGRATION_CONFLICT', entry.newId, '/mapping', `Two old IDs cannot migrate to the same new ID ${entry.newId}`));
    newIds.add(entry.newId);
    if (nodes.has(entry.newId)) diagnostics.push(issue('ID_MIGRATION_CONFLICT', entry.newId, '/mapping', `New ID ${entry.newId} already exists in the pinned baseline`));
  }
  // Chains/cycles: a new ID that is itself an old ID would make the mapping ambiguous.
  for (const entry of entries) {
    if (!plain(entry) || typeof entry.newId !== 'string') continue;
    if (oldIds.has(entry.newId)) {
      diagnostics.push(issue('ID_MIGRATION_CYCLE', entry.newId, '/mapping', `Migration ${entry.oldId}->${entry.newId} chains into another migration; chained/cyclic renames are rejected, use final IDs in one step`));
    }
  }
  return diagnostics.some(item => item.severity === 'error') ? [] : entries.map(entry => ({oldId: entry.oldId, newId: entry.newId}));
}

function migrationPathMap(candidateIndex, entries) {
  const wanted = new Map(entries.map(entry => [entry.oldId, entry.newId]));
  const paths = new Map();
  for (const node of candidateIndex.nodes) {
    if (!wanted.has(node.id)) continue;
    paths.set(node.path, wanted.get(node.id));
  }
  return paths;
}

function migrateValue(value, entryMap, identityPaths, path, parentOp, diagnostics) {
  if (Array.isArray(value)) return value.map((item, index) => migrateValue(item, entryMap, identityPaths, `${path}/${index}`, null, diagnostics));
  if (!plain(value)) return value;
  const op = typeof value.op === 'string' ? value.op : null;
  const out = {};
  const stateKeys = STATE_KEY_PATHS.some(suffix => path === suffix || path.endsWith(suffix));
  for (const [key, raw] of Object.entries(value)) {
    const itemPath = `${path}/${escape(key)}`;
    let next = raw;
    const renamedIdentity = identityPaths.get(path);
    if (key === 'id' && typeof raw === 'string' && renamedIdentity !== undefined) {
      next = renamedIdentity;
    } else if (key === 'id' && typeof raw === 'string' && path.includes('/objectRefs/') && entryMap.has(raw)) {
      next = entryMap.get(raw);
    } else if (op === 'field' && key === 'id' && typeof raw === 'string' && entryMap.has(raw)) {
      next = entryMap.get(raw);
    } else if (key === 'fieldId' && op === 'get') {
      next = raw; // local record field key, never a global dependency
    } else if (key === 'fieldId' && itemPath.includes('/orderBy/')) {
      next = raw; // projection-local sort key, never a global dependency
    } else if (REFERENCE_STRING_KEYS.has(key) && typeof raw === 'string' && entryMap.has(raw)) {
      next = entryMap.get(raw);
    } else if (REFERENCE_ARRAY_KEYS.has(key) && Array.isArray(raw)) {
      next = raw.map((item, index) => {
        if (typeof item === 'string') return entryMap.get(item) ?? item;
        if (plain(item)) return migrateValue(item, entryMap, identityPaths, `${itemPath}/${index}`, null, diagnostics);
        return item;
      });
    } else if (raw !== null && typeof raw === 'object') {
      next = migrateValue(raw, entryMap, identityPaths, itemPath, op, diagnostics);
    }
    out[key] = next;
  }
  if (stateKeys) {
    // Explicit world/input maps are keyed by stable field IDs.
    const renamed = {};
    for (const [key, item] of Object.entries(out)) renamed[entryMap.get(key) ?? key] = item;
    return renamed;
  }
  return out;
}

function collectReferenceIds(value, path = '') {
  const collected = [];
  const visit = (node, nodePath) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${nodePath}/${index}`));
      return;
    }
    if (!plain(node)) return;
    const op = typeof node.op === 'string' ? node.op : null;
    for (const [key, item] of Object.entries(node)) {
      const itemPath = `${nodePath}/${escape(key)}`;
      if (op === 'field' && key === 'id' && typeof item === 'string') collected.push(item);
      else if (key === 'id' && typeof item === 'string' && nodePath.includes('/objectRefs/')) collected.push(item);
      else if (key === 'fieldId' && op === 'get') continue;
      else if (key === 'fieldId' && itemPath.includes('/orderBy/')) continue;
      else if (REFERENCE_STRING_KEYS.has(key) && typeof item === 'string') collected.push(item);
      else if (REFERENCE_ARRAY_KEYS.has(key) && Array.isArray(item)) for (const entry of item) if (typeof entry === 'string') collected.push(entry);
      else if (item !== null && typeof item === 'object') visit(item, itemPath);
    }
  };
  visit(value, path);
  return collected;
}

/**
 * Explicit `migrate-id` transaction: one atomic old->new mapping updates every
 * structural reference. The pinned baseline CAS is required; collisions, chains,
 * provenance-root renames, dangling references and stale baselines are rejected.
 * @returns {{valid:boolean,candidate:object|null,migration:object|null,diagnostics:object[],reviewChanges:object[]}}
 */
export function migrateRequirementIds(options = {}) {
  if (!plain(options)) throw new TypeError('migrateRequirementIds requires an options object');
  const unknown = Object.keys(options).filter(key => !MIGRATION_OPTION_KEYS.includes(key));
  if (unknown.length) throw new TypeError(`migrateRequirementIds does not accept option ${unknown[0]}`);
  const {before, candidate = before, mapping, expectedIdentity, mode = 'draft'} = options;
  if (!plain(before) || !plain(candidate)) throw new TypeError('migrateRequirementIds requires plain before and candidate specification objects');
  const diagnostics = [];
  const reviewChanges = [];
  const finish = ({migration = null, identity = null, output = candidate}) => {
    const deduped = dedupe(diagnostics);
    const valid = !deduped.some(item => item.severity !== 'info' && item.severity !== 'warning');
    return {valid, candidate: valid ? clone(output) : null, migration, identity, reviewChanges, diagnostics: deduped};
  };
  if (!CHANGE_MODES.includes(mode)) {
    diagnostics.push(issue('CHANGE_MODE_UNSUPPORTED', '', '/mode', `Change transactions require mode ${CHANGE_MODES.join(' or ')}; got ${String(mode)}`));
    return finish({});
  }
  const beforeValidation = validateRequirementSpecification(before);
  if (!beforeValidation.valid) {
    diagnostics.push(issue('CHANGE_BASELINE_INVALID', before?.model?.id ?? '', '/before', 'The pinned current specification is not structurally valid; refresh the committed head before migrating IDs'));
    return finish({});
  }
  let implementationHash;
  let beforeIdentity;
  try {
    implementationHash = resolveImplementationHash(null, options);
    beforeIdentity = specificationIdentity(before, implementationHash).identity;
  } catch (error) {
    diagnostics.push(issue('CHANGE_BASELINE_IDENTITY_INVALID', '', '/before', `Cannot compute the pinned baseline identity: ${String(error?.message ?? error)}`));
    return finish({});
  }
  const beforeSourceSetHash = requirementSourceSetHash(before);
  if (!checkExpectedIdentity(expectedIdentity, beforeIdentity, beforeSourceSetHash, diagnostics)) {
    diagnostics.push(issue('ID_MIGRATION_CAS_CONFLICT', '', '/expectedIdentity', 'ID migration requires the exact pinned specHash/sourceSetHash baseline'));
    return finish({});
  }
  let beforeIndex;
  try {
    beforeIndex = buildRequirementDependencyIndex(before);
  } catch (error) {
    diagnostics.push(issue('CHANGE_IMPACT_INVALID', '', '/before', `Cannot build the baseline dependency index: ${String(error?.message ?? error)}`));
    return finish({});
  }
  const entries = normalizeMigrationMapping(mapping, beforeIndex, diagnostics);
  if (!entries.length) return finish({});
  const entryMap = new Map(entries.map(entry => [entry.oldId, entry.newId]));
  const candidateValidation = validateRequirementSpecification(candidate);
  if (!candidateValidation.valid) {
    diagnostics.push(issue('ID_MIGRATION_CANDIDATE_INVALID', '', '/candidate', 'The ID-migration candidate must be structurally valid before references can be rewritten'));
    return finish({});
  }
  let candidateIndex;
  try {
    candidateIndex = buildRequirementDependencyIndex(candidate);
  } catch (error) {
    diagnostics.push(issue('ID_MIGRATION_CANDIDATE_INVALID', '', '/candidate', `The ID-migration candidate cannot be indexed: ${String(error?.message ?? error)}`));
    return finish({});
  }
  const identityPaths = migrationPathMap(candidateIndex, entries);
  let migrated;
  try {
    migrated = migrateValue(clone(candidate), entryMap, identityPaths, '', null, diagnostics);
  } catch (error) {
    diagnostics.push(issue('ID_MIGRATION_CANDIDATE_INVALID', '', '/candidate', `ID migration failed: ${String(error?.message ?? error)}`));
    return finish({});
  }
  const structuralErrors = diagnostics.filter(item => item.severity !== 'info' && item.severity !== 'warning');
  if (structuralErrors.length) return finish({});
  // Dangling check: no reference position may still point at an old ID.
  const remaining = collectReferenceIds(migrated).filter(id => entryMap.has(id));
  if (remaining.length) {
    diagnostics.push(issue('ID_MIGRATION_DANGLING_REFERENCE', remaining[0], '/candidate', `${remaining.length} structural reference(s) still point at old IDs after migration; the migration was rejected atomically`));
    return finish({});
  }
  let migratedIndex;
  try {
    migratedIndex = buildRequirementDependencyIndex(migrated);
  } catch (error) {
    diagnostics.push(issue('ID_MIGRATION_CANDIDATE_INVALID', '', '/candidate', `Migrated candidate cannot be indexed: ${String(error?.message ?? error)}`));
    return finish({});
  }
  const unrenamed = entries.filter(entry => migratedIndex.nodes.some(node => node.id === entry.oldId));
  if (unrenamed.length) {
    diagnostics.push(issue('ID_MIGRATION_CANDIDATE_INVALID', unrenamed[0].oldId, '/candidate', `Stable identity ${unrenamed[0].oldId} was not renamed; the migration must update object identity and every reference together`));
    return finish({});
  }
  const migratedValidation = validateRequirementSpecification(migrated);
  if (!migratedValidation.valid) {
    const dangling = migratedValidation.diagnostics.some(item => ['REFERENCE_UNKNOWN', 'SOURCE_UNKNOWN', 'DUPLICATE_ID'].includes(item.code));
    diagnostics.push(issue(
      dangling ? 'ID_MIGRATION_DANGLING_REFERENCE' : 'ID_MIGRATION_CANDIDATE_INVALID',
      migratedValidation.diagnostics[0]?.objectId ?? '', '/candidate',
      `Migrated candidate is not valid: ${migratedValidation.diagnostics[0]?.message ?? 'unknown structural failure'}`,
    ));
    return finish({});
  }
  let afterIdentity = null;
  try {
    afterIdentity = specificationIdentity(migrated, implementationHash).identity;
  } catch { /* identity stays null when it cannot be computed */ }
  const aliasMap = Object.fromEntries(entries.map(entry => [entry.oldId, entry.newId]));
  for (const entry of entries) {
    reviewChanges.push({
      kind: 'id-migration', oldId: entry.oldId, newId: entry.newId, requiresHumanReview: true,
      message: 'Stable ID migration must be reviewed; historical packages/runs keep the old ID and resolve through the recorded mapping',
    });
  }
  return finish({
    migration: {
      schema: ID_MIGRATION_SCHEMA,
      mapping: aliasMap,
      entries: entries.map(entry => ({...entry})),
      beforeSpecHash: beforeIdentity.specHash,
      afterSpecHash: afterIdentity?.specHash ?? null,
      history: {
        policy: 'historical-artifacts-keep-old-ids',
        migratedInPlace: false,
        aliasMap,
        note: 'Historical packages, runs, approvals and feedback keep their original IDs; resolveHistoricalId() locates them through this mapping and never rewrites the stored artifacts.',
      },
    },
    identity: afterIdentity,
    output: migrated,
  });
}

/** Resolve a historical artifact ID forward through a recorded migration mapping. */
export function resolveHistoricalId(objectId, migration) {
  const aliasMap = migration?.mapping ?? migration?.history?.aliasMap ?? null;
  if (!plain(aliasMap) || typeof objectId !== 'string') return objectId;
  return Object.hasOwn(aliasMap, objectId) ? aliasMap[objectId] : objectId;
}

/** Presentation-only rename helper: display identity changes; stable IDs never do. */
export function isPresentationOnlyChange(analysis) {
  return Boolean(analysis) && analysis.changedSemantic.length === 0 && analysis.changedPresentation.length > 0;
}
