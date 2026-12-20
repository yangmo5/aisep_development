import {canonicalHash} from '../../identity.mjs';
import {buildCandidates} from '../materialize.mjs';
import {isSafeSpaceId, spaceIdentity, validateSpace} from '../schema.mjs';
import {currentDecision} from '../stage.mjs';
import {resolveObjectIdentity, storedProjectionFields} from './history.mjs';
import {resolveRelatedLink} from './related.mjs';
import {describeSpaceRelatedReadbackRelation, resolveReviewedRelation} from './relation-review.mjs';

const unknown = (code, detail) => ({status: 'unknown', code, ...(detail ? {detail} : {})});

function fieldMatches(candidate, binding) {
  const entity = candidate.model.entities.find(item => item.id === binding.entityId);
  const field = entity?.fields.find(item => item.id === binding.fieldId);
  return field && canonicalHash(field.valueType) === canonicalHash(binding.valueType);
}

function reviewHolePatch(space, relationId, observer, binding, basis, decisionValue) {
  const prior = space.holes.find(hole => hole.id === relationId);
  const current = currentDecision(space, prior);
  const stageId = binding.stages.behavior;
  if (prior && (prior.kind !== 'value' || prior.valueType !== 'enum' || prior.decisionRole !== 'business_owner'
    || prior.targetStageId !== stageId || prior.affects.length !== 1 || prior.affects[0] !== observer.id || prior.activeWhen
    || prior.status === 'out_of_scope' || (prior.status === 'resolved') !== Boolean(current)
    || prior.domain.some(option => !option.value.startsWith('related-readback:')))) return null;
  // Keep the active option in the proposed domain until the owner replaces the decision.
  const option = {value: decisionValue, label: '确认关联键', consequence: '使用本次审阅条款指定的两端键关联记录。'};
  const domain = current ? [...prior.domain.filter(item => item.value === current.value && item.value !== decisionValue), option] : [option];
  const value = {...(prior ?? {id: relationId, kind: 'value', valueType: 'enum', status: 'undecided', decisionRole: 'business_owner',
    title: '关联回看关系', question: '确认此关系的两端记录使用所示键映射关联？', targetStageId: stageId, affects: [observer.id]}), basis, domain};
  return {op: prior ? 'replace' : 'add', expectedHash: prior ? canonicalHash(prior) : null, value};
}

/** Prepare an unapproved Space patch proposal from the server's project snapshot and explicit relation terms. */
export function prepareSpaceRelatedReadbackReview({space, candidate, bindings, bindingId, relationId, queryId, basis, revision} = {}) {
  if (!space || !validateSpace(space).valid) return unknown('RELATED_RELATION_SPACE_INVALID');
  if (!Number.isSafeInteger(revision) || (revision !== space.revision && revision !== space.revision + 1)) {
    return unknown('RELATED_RELATION_REVISION_INVALID');
  }
  if (!Array.isArray(bindings) || !bindings.every(item => isSafeSpaceId(item?.id))
    || new Set(bindings.map(item => item.id)).size !== bindings.length || ![bindingId, relationId, queryId].every(isSafeSpaceId)) {
    return unknown('RELATED_LINK_BINDING_REQUIRED');
  }
  const index = new Map(bindings.map(binding => [binding.id, binding]));
  const binding = index.get(bindingId);
  const primary = binding?.historyBindingId ? index.get(binding.historyBindingId) : binding;
  const related = index.get(binding?.relatedBindingId);
  if (!primary?.valueType || !related?.valueType || related.id === bindingId
    || primary.scopeId !== space.scope.id || binding.scopeId !== primary.scopeId || related.scopeId !== primary.scopeId
    || primary.entityId !== binding.entityId || primary.audienceId !== binding.audienceId) return unknown('RELATED_LINK_BINDING_REQUIRED');
  const observer = space.observers.find(item => item.id === binding.relatedObserverId && item.kind === 'trajectory'
    && item.includeIn.includes(binding.stages?.behavior));
  const observed = observer?.projection.observes.filter(item => item.source === 'field').map(item => item.fieldId) ?? [];
  if (!observer || !observed.includes(binding.fieldId) || !observed.includes(related.fieldId)) return unknown('RELATED_BINDING_AND_OBSERVER_REQUIRED');
  const sources = new Map(space.sources.map(source => [source.id, source]));
  if (!Array.isArray(basis) || !basis.length || !basis.every(sourceId => sources.has(sourceId))) return unknown('RELATED_RELATION_BASIS_REQUIRED');
  const sourceIds = [...new Set(basis)].sort();
  if (candidate?.valid !== true || !isSafeSpaceId(candidate.id) || typeof candidate.specHash !== 'string') {
    return unknown('RELATED_RELATION_CANDIDATE_REQUIRED');
  }
  const materialized = buildCandidates(space);
  if (materialized.status !== 'sat') return unknown('RELATED_RELATION_CANDIDATE_REQUIRED', materialized.reason);
  const candidates = materialized.candidates.filter(item => item.valid);
  const selected = candidates.find(item => item.id === candidate.id && item.specHash === candidate.specHash);
  if (!selected) return unknown('RELATED_RELATION_CANDIDATE_REQUIRED');
  if (!candidates.every(item => fieldMatches(item, primary) && fieldMatches(item, related))) return unknown('RELATED_LINK_BINDING_REQUIRED');
  const objectKey = binding.historyChecks?.objectKey;
  const primaryIdentity = resolveObjectIdentity(primary, objectKey, candidates);
  if (!primaryIdentity) return unknown('RELATED_PRIMARY_IDENTITY_REQUIRED');
  const check = binding.relatedChecks;
  if (!resolveRelatedLink(primary, related, objectKey, check)) return unknown('RELATED_LINK_BINDING_REQUIRED');
  const {keyFields, linkFields} = check;
  const queries = candidates.map(item => item.queryModule.queries.find(query => query.id === queryId));
  if (!related.audienceId || !Array.isArray(related.roleIds) || !related.roleIds.length || queries.some(query => query?.source.op !== 'field'
    || query.source.id !== related.fieldId || !related.roleIds.every(role => query.allowedRoles.includes(role))
    || !storedProjectionFields(query, keyFields))) return unknown('RELATED_QUERY_BINDING_REQUIRED');
  const queryHashes = queries.map(canonicalHash);
  const described = describeSpaceRelatedReadbackRelation({space, revision, relationId, primary, related, keyFields, linkFields,
    queryId, queryHashes, basis: sourceIds});
  const {terms, relationHash, decisionValue} = described;
  const {id: spaceId, revision: originalRevision} = space;
  const {id: scopeId} = space.scope;
  const baseline = {spaceId, scopeId, revision: originalRevision, hash: spaceIdentity(space).spaceHash, spaceHash: canonicalHash(space),
    candidate: {id: selected.id, specHash: selected.specHash, assignment: selected.assignment}, bindingHash: canonicalHash({binding, primary, related})};
  const target = {spaceId, scopeId, revision, relationHash};
  const details = {baseline, target, terms, sources: sourceIds.map(id => sources.get(id)), primaryIdentity};
  if (revision === originalRevision) {
    const review = resolveReviewedRelation({space, primary, related, check: {...check, relationReviewId: relationId},
      access: {queryId, queryHashes}, candidates});
    if (review.relation?.relationHash === relationHash) return structuredClone({status: 'already-current', ...details});
  }
  const hole = reviewHolePatch(space, relationId, observer, binding, sourceIds, decisionValue);
  const current = currentDecision(space, relationId);
  if (!hole || current?.value === decisionValue) return unknown('RELATED_RELATION_HOLE_CONFLICT');
  const holes = hole.op === 'add' ? [...space.holes, hole.value] : space.holes.map(item => item.id === relationId ? hole.value : item);
  if (!validateSpace({...space, holes}).valid) return unknown('RELATED_RELATION_HOLE_CONFLICT');
  const patch = {hole, decision: {op: current ? 'replace' : 'confirm', holeId: relationId, value: decisionValue,
    atRevision: originalRevision, basisSourceIds: sourceIds, requiredRole: 'business_owner'}, binding: {id: bindingId, relationReviewId: relationId}};
  return structuredClone({status: 'ready', ...details, patch});
}
