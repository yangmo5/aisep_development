import {canonicalHash} from '../../identity.mjs';
import {isSafeSpaceId} from '../schema.mjs';
import {currentDecision} from '../stage.mjs';

/** Build the terms shown to the business owner and the scalar value for a Space review decision. */
export function describeSpaceRelatedReadbackRelation({space, relationId, revision = space.revision, primary, related,
  keyFields, linkFields, queryId, queryHashes, basis}) {
  const sources = new Map(space.sources.map(source => [source.id, source]));
  const terms = {
    schema: 'aisep-space-related-readback-relation/1', relationId, spaceId: space.id, scopeId: space.scope.id, revision,
    from: {entityId: related.entityId, fieldId: related.fieldId, keyFields: [...keyFields].sort()},
    to: {entityId: primary.entityId, fieldId: primary.fieldId, keyFields: Object.values(linkFields).sort()},
    linkFields, query: {id: queryId, hashes: [...new Set(queryHashes)].sort()},
    basis: [...new Set(basis)].sort().map(sourceId => ({sourceId, sourceHash: canonicalHash(sources.get(sourceId))})),
  };
  const relationHash = canonicalHash(terms);
  return {terms, relationHash, decisionValue: `related-readback:${relationHash}`};
}

export function resolveReviewedRelation({space, primary, related, check, access, candidates}) {
  const {relationReviewId: relationId, keyFields, linkFields} = check;
  if (!isSafeSpaceId(relationId)) return {code: 'RELATED_RELATION_REVIEW_REQUIRED'};
  const hole = space.holes.find(item => item.id === relationId);
  const decision = currentDecision(space, hole);
  if (hole?.kind !== 'value' || hole.valueType !== 'enum' || hole.status !== 'resolved' || hole.decisionRole !== 'business_owner'
    || !decision || decision.id !== hole.resolution?.decisionId || decision.value !== hole.resolution?.value
    || decision.authority.source !== 'user' || decision.authority.role !== hole.decisionRole
    || decision.authority.scopeId !== space.scope.id || ![space.revision, space.revision - 1].includes(decision.atRevision)
    || !candidates.every(candidate => candidate.assignment[relationId] === decision.value)) {
    return {code: 'RELATED_RELATION_REVIEW_REQUIRED'};
  }
  const basis = [...new Set(hole.basis)].sort();
  if (!basis.length || canonicalHash(basis) !== canonicalHash([...new Set(decision.basisSourceIds)].sort())) {
    return {code: 'RELATED_RELATION_REVIEW_REQUIRED'};
  }
  const {terms, relationHash, decisionValue} = describeSpaceRelatedReadbackRelation({space, relationId, primary, related,
    keyFields, linkFields, queryId: access.queryId, queryHashes: access.queryHashes, basis});
  if (decision.value !== decisionValue) return {code: 'RELATED_RELATION_REVIEW_MISMATCH'};
  return {relation: {...terms, relationHash, decisionId: decision.id, decisionHash: canonicalHash(decision)}};
}
