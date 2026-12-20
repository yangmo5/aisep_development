// review-scope.mjs — T08 scoped review identity and local decision inheritance
// (`aisep-rdl-review-scope/1`).
//
// DESIGN §6.3 / §8.3: a human review binds the exact scope it looked at — the
// obligations, semantic objects, dependency closure and source subset — not a whole
// model byte string. After a revision, a decision whose scope identity is completely
// unchanged is inherited; affected decisions must be reviewed again, while a full
// specification approval still binds the *new* complete identity.
//
// Fixed rules:
//
//   * Presentation-only changes are classified by T01 identity partitions
//     (`classifySpecificationChange`, T09), not by T07's `stripDisplay` node
//     partition. A column-order or display-name change never changes a scope.
//   * Scope semantic identity deliberately excludes presentation-binding nodes and
//     their edges, because `presentationHash` covers them (T09 authoritative
//     classification); provenance (sources, sourceRefs, interpretations) is included
//     and is therefore a different kind of change (T09 classifies it semantic).
//   * A scope's source subset is exact: only sources reachable through
//     `sourceBasis` edges (plus explicitly cited evidence sources) are bound. An
//     unrelated source addition keeps the local decisions inheritable.
//   * New sources are classified first: supplement / replacement / conflict /
//     unclassified. An unclassified new source can never be auto-covered by an
//     existing review. A replacement/conflict or a related supplement invalidates
//     only the decisions whose exact source subset is affected; a completely
//     unrelated supplement keeps the local decisions inheritable, while the full
//     specification still requires confirmation of the new part.
//   * Immutable decisions: the original record is never mutated. An inherited record
//     is a new derived entry that points back with `inheritedFrom` and
//     `originalRecordHash` and explicitly marks `humanEvent:false`; it never records
//     a fabricated second human event.
//   * A record using an unknown identity algorithm stays readable but is never
//     inherited.
import {hashBytes} from '../dsl/hash.mjs';
import {canonicalHash} from './identity.mjs';
import {buildRequirementDependencyIndex, forwardDependencyClosure} from './dependency-index.mjs';
import {classifySpecificationChange} from './presentation-bindings.mjs';

export const REVIEW_SCOPE_SCHEMA = 'aisep-rdl-review-scope/1';
export const REVIEW_SCOPE_ALGORITHM = 'aisep-rdl-review-scope/1';
export const REVIEW_DECISION_SCHEMA = 'aisep-rdl-review-decision/1';
export const REVIEW_INHERITANCE_SCHEMA = 'aisep-rdl-review-inheritance/1';
export const SOURCE_CLASSIFICATION_SCHEMA = 'aisep-rdl-source-classification/1';
export const SOURCE_CLASSIFICATIONS = Object.freeze(['supplement', 'replacement', 'conflict', 'unclassified']);
// Node kinds fully owned by T01's presentationHash. They are excluded from the
// scope's semantic and dependency identity (T09 `classifySpecificationChange`).
export const SCOPE_EXCLUDED_NODE_KINDS = Object.freeze(['presentation-binding']);
export const SCOPE_IDENTITY_FIELDS = Object.freeze(['scopeHash', 'sourceSubsetHash', 'dependencyHash', 'semanticHash']);
// Fields carried by a review record that are *not* part of the immutable human
// decision payload (they describe how the decision is located / inherited).
export const SCOPE_RECORD_FIELDS = Object.freeze([
  'scopeAlgorithm', 'scopeHash', 'sourceSubsetHash', 'dependencyHash', 'semanticHash',
  'templateHash', 'originalRecordHash', 'inheritedFrom', 'inheritance',
]);
export const MAX_REVIEW_RECORDS = 1024;
export const MAX_SCOPE_IDS = 512;

const fail = (code, message) => {
  const error = new TypeError(`${code}: ${message}`);
  error.code = code;
  return error;
};
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function requireSpecification(specification, label = 'specification') {
  if (!plain(specification) || !plain(specification.model)) {
    throw fail('REVIEW_SCOPE_INVALID', `${label} must be a composed specification object with a model`);
  }
  return specification;
}

function normalizeIds(values, label) {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) throw fail('REVIEW_SCOPE_INVALID', `${label} must be an array of stable IDs`);
  if (values.length > MAX_SCOPE_IDS) throw fail('REVIEW_SCOPE_TOO_LARGE', `${label} exceeds ${MAX_SCOPE_IDS} IDs`);
  const unique = new Set();
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim() || value.length > 256) {
      throw fail('REVIEW_SCOPE_INVALID', `${label} entries must be nonempty strings (max 256)`);
    }
    unique.add(value);
  }
  return [...unique].sort(compareUnits);
}

function sourcesOf(specification) {
  const sources = specification?.model?.sources;
  return Array.isArray(sources) ? sources : [];
}

/**
 * Compute the stable identity of one review scope.
 *
 * `obligationIds` / `objectIds` are the stable seed IDs the human decision covers.
 * `sourceIds` optionally adds exact evidence sources that are not reachable through
 * a structural `sourceBasis` edge (e.g. a question-disposition citation).
 * `templatePins` binds the template rule identity at review time; a template rule
 * change therefore changes `scopeHash` and invalidates the scope.
 */
export function computeReviewScopeIdentity({specification, obligationIds = [], objectIds = [], sourceIds = [], templatePins = null} = {}) {
  const spec = requireSpecification(specification);
  const obligations = normalizeIds(obligationIds, 'obligationIds');
  const objects = normalizeIds(objectIds, 'objectIds');
  const explicitSources = normalizeIds(sourceIds, 'sourceIds');
  const index = buildRequirementDependencyIndex(spec);
  const nodeById = new Map(index.nodes.map(node => [node.id, node]));
  const nodes = [];
  const missingIds = [];
  for (const node of index.nodes) nodeById.set(node.id, node);
  const seeds = [...new Set([...obligations, ...objects])].sort(compareUnits);
  const reachable = forwardDependencyClosure(index, seeds);
  for (const id of reachable.affected) {
    const node = nodeById.get(id);
    if (node) nodes.push(node);
    else missingIds.push(id);
  }
  const isExcluded = id => {
    const node = nodeById.get(id);
    return !node || SCOPE_EXCLUDED_NODE_KINDS.includes(node.kind);
  };
  // Semantic identity: exact node semantic hashes inside the forward closure.
  // Sources are represented by the exact source subset (not duplicated here), the
  // ledger container is represented by its individual obligation items, and
  // presentation bindings are T01 presentation identity.
  const semanticNodes = nodes
    .filter(node => !SCOPE_EXCLUDED_NODE_KINDS.includes(node.kind) && node.kind !== 'source' && node.kind !== 'obligation-ledger')
    .map(node => [node.id, node.kind, node.semanticHash])
    .sort((left, right) => compareUnits(left[0], right[0]));
  const semanticHash = hashBytes(JSON.stringify({schema: REVIEW_SCOPE_SCHEMA, missing: [...missingIds].sort(compareUnits), nodes: semanticNodes}));
  // Dependency identity: only semantic edges. Presentation-binding edges move with
  // the presentation identity and never invalidate a business decision alone.
  const scopeIds = new Set(reachable.affected);
  const edges = index.edges
    .filter(edge => scopeIds.has(edge.from) && scopeIds.has(edge.to) && !isExcluded(edge.from) && !isExcluded(edge.to))
    .map(edge => [edge.kind, edge.from, edge.to, edge.path, edge.slot ?? null])
    .sort((left, right) => compareUnits(left[0], right[0]) || compareUnits(left[1], right[1])
      || compareUnits(left[2], right[2]) || compareUnits(String(left[3] ?? ''), String(right[3] ?? '')));
  const dependencyHash = hashBytes(JSON.stringify({schema: REVIEW_SCOPE_SCHEMA, edges}));
  // Exact source subset: explicitly cited evidence plus every structurally reachable
  // sourceBasis target. Adding an unrelated source never changes this hash.
  const referenced = new Set(explicitSources);
  for (const edge of index.edges) {
    if (edge.kind !== 'sourceBasis') continue;
    if (!scopeIds.has(edge.from) || isExcluded(edge.from)) continue;
    if (typeof edge.to === 'string') referenced.add(edge.to);
  }
  const uniqueSources = normalizeIds([...referenced], 'sourceIds').map(id => {
    const source = sourcesOf(spec).find(item => item?.id === id);
    return {id, kind: typeof source?.kind === 'string' ? source.kind : null, textHash: hashBytes(typeof source?.text === 'string' ? source.text : '')};
  });
  const sourceSubsetHash = hashBytes(JSON.stringify({schema: REVIEW_SCOPE_SCHEMA, sources: uniqueSources}));
  const templateHash = templatePins === null || templatePins === undefined ? null : canonicalHash(templatePins);
  const computedSourceIds = uniqueSources.map(item => item.id);
  const scopeHash = hashBytes(JSON.stringify({
    schema: REVIEW_SCOPE_SCHEMA,
    algorithm: REVIEW_SCOPE_ALGORITHM,
    obligationIds: obligations,
    objectIds: objects,
    sourceIds: computedSourceIds,
    sourceSubsetHash,
    dependencyHash,
    semanticHash,
    templateHash,
  }));
  return {
    schema: REVIEW_SCOPE_SCHEMA,
    algorithm: REVIEW_SCOPE_ALGORITHM,
    scopeHash,
    sourceSubsetHash,
    dependencyHash,
    semanticHash,
    templateHash,
    obligationIds: obligations,
    objectIds: objects,
    sourceIds: computedSourceIds,
    nodeIds: [...reachable.affected].sort(compareUnits),
    missingIds: [...missingIds].sort(compareUnits),
    nodeCount: semanticNodes.length,
    edgeCount: edges.length,
    sourceCount: uniqueSources.length,
  };
}

/** True when a stored record claims an identity algorithm this module can check. */
export function isScopedReviewRecord(record) {
  return plain(record) && record.scopeAlgorithm === REVIEW_SCOPE_ALGORITHM
    && SCOPE_IDENTITY_FIELDS.every(field => isHash(record[field]));
}

/** Immutable human-decision payload of a review record (scope/inheritance removed). */
export function reviewDecisionContent(record) {
  if (!plain(record)) throw fail('REVIEW_SCOPE_INVALID', 'A review record must be a plain object');
  const content = {};
  for (const [key, value] of Object.entries(record)) {
    if (SCOPE_RECORD_FIELDS.includes(key)) continue;
    content[key] = clone(value);
  }
  return content;
}

/** Deterministic hash of the immutable human-decision payload. */
export function reviewDecisionHash(record) {
  return canonicalHash(reviewDecisionContent(record));
}

/** Attach an already-computed scope identity to an immutable decision record. */
export function applyReviewScopeIdentity(record, identity, {decisionId} = {}) {
  if (!plain(record)) throw fail('REVIEW_SCOPE_INVALID', 'A review decision must be a plain object');
  if (!plain(identity) || !isHash(identity.scopeHash) || !isHash(identity.sourceSubsetHash)
    || !isHash(identity.dependencyHash) || !isHash(identity.semanticHash)) {
    throw fail('REVIEW_SCOPE_INVALID', 'applyReviewScopeIdentity requires a complete computed scope identity');
  }
  const content = reviewDecisionContent(record);
  const resolvedDecisionId = typeof decisionId === 'string' && decisionId.trim()
    ? decisionId
    : `decision.${canonicalHash(content).slice(0, 32)}`;
  const annotated = {
    ...content,
    decisionId: resolvedDecisionId,
    scopeAlgorithm: REVIEW_SCOPE_ALGORITHM,
    scopeHash: identity.scopeHash,
    sourceSubsetHash: identity.sourceSubsetHash,
    dependencyHash: identity.dependencyHash,
    semanticHash: identity.semanticHash,
    templateHash: identity.templateHash ?? null,
    sourceIds: Array.isArray(identity.sourceIds) ? [...identity.sourceIds] : [],
    obligationIds: Array.isArray(identity.obligationIds) ? [...identity.obligationIds] : [],
    objectIds: Array.isArray(identity.objectIds) ? [...identity.objectIds] : [],
    inheritedFrom: null,
  };
  annotated.originalRecordHash = reviewDecisionHash(annotated);
  return annotated;
}

/**
 * Annotate an immutable human decision with its exact scope identity. The original
 * parameter object is never mutated; the returned record is a new plain object.
 */
export function annotateReviewScope(record, {specification, obligationIds = [], objectIds = [], sourceIds = [], templatePins = null, decisionId} = {}) {
  if (!plain(record)) throw fail('REVIEW_SCOPE_INVALID', 'A review decision must be a plain object');
  const identity = computeReviewScopeIdentity({specification, obligationIds, objectIds, sourceIds, templatePins});
  return applyReviewScopeIdentity(record, identity, {decisionId});
}

/** Build a generic immutable review decision record with its scope identity. */
export function createReviewDecisionRecord({decision = {}, subject = 'unspecified', authority = 'local_human_review', specification, obligationIds = [], objectIds = [], sourceIds = [], templatePins = null, decisionId} = {}) {
  if (!plain(decision)) throw fail('REVIEW_SCOPE_INVALID', 'decision must be a plain object');
  const base = {
    schema: REVIEW_DECISION_SCHEMA,
    subject: typeof subject === 'string' ? subject : 'unspecified',
    authority: typeof authority === 'string' ? authority : 'local_human_review',
    ...clone(decision),
    obligationIds: normalizeIds(obligationIds, 'obligationIds'),
    objectIds: normalizeIds(objectIds, 'objectIds'),
  };
  return annotateReviewScope(base, {specification, obligationIds, objectIds, sourceIds, templatePins, decisionId});
}

/**
 * Classify sources that appeared since a snapshot (`beforeSourceIds`). The relation
 * isnever inferred from prose: it comes from the explicit provenance
 * `sourceRelations` (supersedes / conflictsWith) or an explicit `kind`.
 */
export function classifyNewSources({beforeSourceIds = [], afterSources = [], sourceRelations = []} = {}) {
  if (!Array.isArray(beforeSourceIds) || !Array.isArray(afterSources) || !Array.isArray(sourceRelations)) {
    throw fail('REVIEW_SCOPE_INVALID', 'classifyNewSources requires beforeSourceIds/afterSources/sourceRelations arrays');
  }
  const before = new Set(beforeSourceIds.filter(id => typeof id === 'string'));
  const afterIds = afterSources.map(source => (typeof source === 'string' ? source : source?.id)).filter(id => typeof id === 'string');
  const newSourceIds = [...new Set(afterIds.filter(id => !before.has(id)))].sort(compareUnits);
  const relationById = new Map();
  for (const entry of sourceRelations) {
    if (plain(entry) && typeof entry.sourceId === 'string' && !relationById.has(entry.sourceId)) relationById.set(entry.sourceId, entry);
  }
  const explicitKind = relation => {
    for (const key of ['kind', 'classification', 'relation']) {
      if (typeof relation?.[key] === 'string' && ['supplement', 'replacement', 'conflict'].includes(relation[key])) return relation[key];
    }
    return null;
  };
  const explicitRelated = relation => {
    const out = [];
    for (const key of ['relatedSourceIds', 'relatesTo', 'appliesTo']) {
      if (Array.isArray(relation?.[key])) out.push(...relation[key].filter(value => typeof value === 'string'));
    }
    return out;
  };
  const classifications = newSourceIds.map(sourceId => {
    const relation = relationById.get(sourceId) ?? null;
    const supersedes = typeof relation?.supersedes === 'string' ? relation.supersedes : null;
    const conflictsWith = Array.isArray(relation?.conflictsWith)
      ? relation.conflictsWith.filter(value => typeof value === 'string') : [];
    const declared = explicitKind(relation);
    const related = [...(supersedes ? [supersedes] : []), ...conflictsWith, ...explicitRelated(relation)];
    let kind = 'unclassified';
    if (conflictsWith.length) kind = 'conflict';
    else if (supersedes) kind = 'replacement';
    else if (declared) kind = declared;
    else if (related.length) kind = 'supplement';
    return {
      sourceId,
      kind,
      relatedSourceIds: [...new Set(related)].sort(compareUnits),
      relation: relation ? clone(relation) : null,
    };
  });
  const unclassified = classifications.filter(item => item.kind === 'unclassified');
  const supplements = classifications.filter(item => item.kind === 'supplement');
  const blocking = classifications.filter(item => item.kind === 'replacement' || item.kind === 'conflict'
    || (item.kind === 'supplement' && item.relatedSourceIds.length > 0));
  const diagnostics = [];
  if (unclassified.length) {
    diagnostics.push({
      code: 'REVIEW_SCOPE_SOURCE_UNCLASSIFIED',
      severity: 'warning',
      sourceIds: unclassified.map(item => item.sourceId),
      message: 'New source has no supplement/replacement/conflict relation; no existing review may cover it automatically',
    });
  }
  for (const item of supplements) {
    if (!item.relatedSourceIds.length) {
      diagnostics.push({
        code: 'REVIEW_SCOPE_SUPPLEMENT_SCOPE_UNKNOWN',
        severity: 'info',
        sourceIds: [item.sourceId],
        message: 'A supplement without related source IDs cannot invalidate an existing local decision, but the whole specification still requires new-source confirmation',
      });
    }
  }
  return {
    schema: SOURCE_CLASSIFICATION_SCHEMA,
    beforeSourceIds: [...new Set(beforeSourceIds.filter(id => typeof id === 'string'))].sort(compareUnits),
    newSourceIds,
    classifications,
    unclassified,
    supplements,
    blocking,
    complete: unclassified.length === 0,
    diagnostics,
  };
}

function scopeDiff(record, identity) {
  const changed = [];
  for (const field of SCOPE_IDENTITY_FIELDS) if (record[field] !== identity[field]) changed.push(field);
  if ((record.templateHash ?? null) !== (identity.templateHash ?? null)) changed.push('templateHash');
  return changed;
}

function impactFor(record, impact) {
  if (!plain(impact) || !Array.isArray(impact.reasons)) return null;
  const seeds = new Set([...(Array.isArray(record.objectIds) ? record.objectIds : []), ...(Array.isArray(record.obligationIds) ? record.obligationIds : [])]);
  const reasons = impact.reasons.filter(reason => plain(reason)
    && (seeds.has(reason.objectId) || (Array.isArray(reason.seeds) && reason.seeds.some(seed => seeds.has(seed)))));
  if (!reasons.length) return null;
  return {
    affected: Array.isArray(impact.affected) ? [...impact.affected].slice(0, MAX_SCOPE_IDS) : [],
    reasons: reasons.slice(0, 8).map(reason => ({
      objectId: reason.objectId ?? null,
      direct: reason.direct === true,
      depth: reason.depth ?? 0,
      seeds: Array.isArray(reason.seeds) ? [...reason.seeds] : [],
      via: Array.isArray(reason.via) ? reason.via.map(edge => ({kind: edge.kind, from: edge.from, to: edge.to, path: edge.path ?? '', slot: edge.slot ?? null, reason: edge.reason ?? ''})) : [],
      message: reason.message ?? '',
    })),
  };
}

/**
 * Inherit every review decision whose complete scope identity is unchanged and whose
 * exact source subset is not touched by a replacement/conflict (or a related
 * supplement) and by no unclassified new source.
 *
 * @returns {{schema, algorithm, inherited, stale, notInherited, readable, diagnostics,
 *   sourceClassification, change, crossCheck, coverage}}
 */
export function inheritRequirementReviews({before, after, records = [], impact = null, sourceRelations = null, templatePins = null, recordedAt = null} = {}) {
  const beforeSpec = requireSpecification(before, 'before');
  const afterSpec = requireSpecification(after, 'after');
  if (!Array.isArray(records)) throw fail('REVIEW_SCOPE_INVALID', 'records must be an array');
  if (records.length > MAX_REVIEW_RECORDS) throw fail('REVIEW_SCOPE_TOO_LARGE', `records exceeds ${MAX_REVIEW_RECORDS}`);
  const change = classifySpecificationChange({before: beforeSpec, after: afterSpec});
  const relations = Array.isArray(sourceRelations)
    ? sourceRelations
    : (Array.isArray(afterSpec?.provenance?.sourceRelations) ? afterSpec.provenance.sourceRelations : []);
  const beforeSourceIds = sourcesOf(beforeSpec).map(source => source?.id).filter(id => typeof id === 'string');
  const classification = classifyNewSources({
    beforeSourceIds,
    afterSources: sourcesOf(afterSpec),
    sourceRelations: relations,
  });
  const diagnostics = [...classification.diagnostics];
  const inherited = [];
  const stale = [];
  const notInherited = [];
  const readable = [];
  for (const record of records) {
    if (!plain(record)) {
      diagnostics.push({code: 'REVIEW_SCOPE_RECORD_INVALID', severity: 'error', decisionId: null, message: 'A review record must be a plain object'});
      notInherited.push({decisionId: null, reason: 'invalid-record', record: record ?? null});
      continue;
    }
    const decisionId = typeof record.decisionId === 'string' ? record.decisionId : null;
    readable.push(clone(record));
    if (!isScopedReviewRecord(record)) {
      // Unknown legacy identity algorithm: readable, never auto-inherited.
      diagnostics.push({
        code: 'REVIEW_SCOPE_UNKNOWN_ALGORITHM', severity: 'info', decisionId,
        recordedAlgorithm: record.scopeAlgorithm ?? null,
        message: 'Review record uses an unknown scope-identity algorithm; it stays readable but is not inherited automatically',
      });
      notInherited.push({decisionId, reason: 'unknown-identity-algorithm', recordedAlgorithm: record.scopeAlgorithm ?? null, record: clone(record)});
      continue;
    }
    if (typeof record.authority !== 'string' || !record.authority) {
      diagnostics.push({code: 'REVIEW_SCOPE_RECORD_INVALID', severity: 'error', decisionId, message: 'A review record requires a recorded authority'});
      notInherited.push({decisionId, reason: 'missing-authority', record: clone(record)});
      continue;
    }
    if (isHash(record.originalRecordHash)) {
      const expected = record.inheritedFrom === null || record.inheritedFrom === undefined
        ? reviewDecisionHash(record)
        : (typeof record.inheritance?.originalRecordHash === 'string' ? record.inheritance.originalRecordHash : null);
      if (expected !== null && record.originalRecordHash !== expected) {
        diagnostics.push({code: 'REVIEW_SCOPE_RECORD_TAMPERED', severity: 'error', decisionId, message: 'The immutable review decision payload does not match originalRecordHash'});
        stale.push({decisionId, reason: 'decision-record-tampered', changed: ['originalRecordHash'], impact: impactFor(record, impact), classification});
        continue;
      }
    }
    const scopeInput = {
      specification: beforeSpec,
      obligationIds: record.obligationIds ?? [],
      objectIds: record.objectIds ?? [],
      sourceIds: record.sourceIds ?? [],
      templatePins,
    };
    let beforeIdentity;
    let afterIdentity;
    try {
      beforeIdentity = computeReviewScopeIdentity(scopeInput);
      afterIdentity = computeReviewScopeIdentity({...scopeInput, specification: afterSpec});
    } catch (error) {
      diagnostics.push({code: 'REVIEW_SCOPE_IDENTITY_FAILED', severity: 'error', decisionId, message: String(error?.message ?? error).slice(0, 300)});
      notInherited.push({decisionId, reason: 'identity-computation-failed', message: String(error?.message ?? error).slice(0, 300)});
      continue;
    }
    const changed = scopeDiff(record, afterIdentity);
    if (changed.length) {
      stale.push({
        decisionId,
        reason: 'scope-identity-changed',
        changed,
        impact: impactFor(record, impact),
        classification,
      });
      continue;
    }
    const baselineChanged = scopeDiff(record, beforeIdentity);
    if (baselineChanged.length) {
      // The record was not created for this baseline (already stale before this
      // revision): never resurrect it silently.
      stale.push({decisionId, reason: 'baseline-mismatch', changed: baselineChanged, impact: impactFor(record, impact), classification});
      continue;
    }
    const scopeSourceIds = new Set(Array.isArray(record.sourceIds) ? record.sourceIds : beforeIdentity.sourceIds);
    const blocking = classification.blocking.filter(item => item.relatedSourceIds.some(id => scopeSourceIds.has(id)));
    if (blocking.length) {
      stale.push({
        decisionId,
        reason: blocking.some(item => item.kind === 'conflict')
          ? 'source-conflict'
          : blocking.some(item => item.kind === 'replacement') ? 'source-replaced' : 'source-supplement-related',
        changed: ['sourceSubsetHash'],
        sourceIds: blocking.flatMap(item => item.relatedSourceIds.filter(id => scopeSourceIds.has(id))),
        impact: impactFor(record, impact),
        classification,
      });
      continue;
    }
    if (classification.unclassified.length) {
      // Unclassified new sources can never be auto-covered by an existing review.
      diagnostics.push({
        code: 'REVIEW_SCOPE_UNCLASSIFIED_SOURCE', severity: 'warning', decisionId,
        sourceIds: classification.unclassified.map(item => item.sourceId),
        message: 'An unclassified new source blocks automatic review inheritance',
      });
      stale.push({
        decisionId,
        reason: 'unclassified-new-source',
        changed: ['sourceClassification'],
        sourceIds: classification.unclassified.map(item => item.sourceId),
        impact: impactFor(record, impact),
        classification,
      });
      continue;
    }
    const content = reviewDecisionContent(record);
    const originalHash = isHash(record.originalRecordHash) ? record.originalRecordHash : reviewDecisionHash(record);
    const inheritedId = `inherited.${canonicalHash({schema: REVIEW_INHERITANCE_SCHEMA, from: decisionId, scopeHash: afterIdentity.scopeHash}).slice(0, 32)}`;
    const reasons = ['scope-identity-unchanged', ...(classification.supplements.length ? ['unrelated-supplement-does-not-change-scope'] : [])];
    const inheritedRecord = {
      ...content,
      decisionId: inheritedId,
      scopeAlgorithm: afterIdentity.algorithm,
      scopeHash: afterIdentity.scopeHash,
      sourceSubsetHash: afterIdentity.sourceSubsetHash,
      dependencyHash: afterIdentity.dependencyHash,
      semanticHash: afterIdentity.semanticHash,
      templateHash: afterIdentity.templateHash,
      sourceIds: afterIdentity.sourceIds,
      inheritedFrom: decisionId,
      originalRecordHash: originalHash,
      inheritance: {
        schema: REVIEW_INHERITANCE_SCHEMA,
        algorithm: REVIEW_SCOPE_ALGORITHM,
        fromDecisionId: decisionId,
        originalRecordHash: originalHash,
        scopeAlgorithm: afterIdentity.algorithm,
        scopeHash: afterIdentity.scopeHash,
        reasons,
        humanEvent: false,
        ...(typeof recordedAt === 'string' ? {recordedAt} : {}),
      },
    };
    inherited.push(inheritedRecord);
  }
  const t07PresentationOnly = plain(impact) && Array.isArray(impact.changedSemantic) && Array.isArray(impact.changedPresentation)
    ? impact.changedSemantic.length === 0 && impact.changedPresentation.length > 0
    : null;
  const category = change.category;
  const diverged = t07PresentationOnly === null ? null : (category === 'presentation_only') !== t07PresentationOnly;
  if (diverged === true) {
    diagnostics.push({
      code: 'REVIEW_SCOPE_T07_CLASSIFIER_DIVERGENCE',
      severity: 'info',
      message: 'T09 identity partitions are authoritative; the T07 stripDisplay node classifier disagrees with the presentation/semantic category for this change',
      t09Category: category,
      t07PresentationOnly,
    });
  }
  return {
    schema: REVIEW_INHERITANCE_SCHEMA,
    algorithm: REVIEW_SCOPE_ALGORITHM,
    decision: category,
    inherited,
    stale,
    notInherited,
    readable,
    diagnostics,
    sourceClassification: classification,
    change: {
      schema: change.schema,
      category,
      differing: change.partitions?.differing ?? [],
      requiresReview: change.requiresReview === true,
    },
    crossCheck: {t09Category: category, t07PresentationOnly, diverged},
    coverage: {
      completeSourceCoverage: classification.complete && classification.newSourceIds.length === 0,
      newSourceIds: classification.newSourceIds,
      unclassifiedSourceIds: classification.unclassified.map(item => item.sourceId),
      requiresFullSpecificationReview: true,
      scopeDecisionsInherited: inherited.length,
      scopeDecisionsStale: stale.length,
      inheritedDecisionIds: inherited.map(item => item.decisionId),
      staleDecisionIds: stale.map(item => item.decisionId),
    },
  };
}
