import {canonicalHash} from '../../identity.mjs';
import {materializeCandidate} from '../materialize.mjs';
import {closed, hash, ids, indexById, list, same, sorted} from './contracts.mjs';

const operationOf = step => step.actionId ?? step.queryId;
const roleSet = roles => JSON.stringify(sorted(roles));

export function checkPermissionAcceptance({specification, scoped, sourceMappings, declarations, requireCurrentQueryReview = false, add}) {
  if (!Array.isArray(declarations)) {
    add('RELEASE_PERMISSION_ACCEPTANCE_INVALID', "Permission acceptance must be a list of source-bound entries.");
    return;
  }
  const {model} = specification;
  const queries = list(specification.queryModule?.queries);
  const operationIds = new Set(scoped.scope.operationIds);
  const operations = indexById([...model.actions, ...queries]);
  const acceptance = indexById(model.acceptance);
  const sourceByObligation = indexById(sourceMappings);
  const roleIds = new Set(model.roles.map(role => role.id));
  const seen = new Set();
  for (const item of declarations) {
    const id = item?.operationId;
    const operation = operations.get(id);
    const criterion = acceptance.get(item?.acceptanceId);
    const source = sourceByObligation.get(item?.obligationId);
    const basis = source?.sourceIds ?? [];
    const access = item?.access === undefined ? 'restricted' : item.access;
    const isPublic = access === 'public';
    const isQuery = queries.includes(operation);
    const explicitQueryPolicy = isQuery && item?.access !== undefined;
    const grant = item?.allowedRoleIds;
    const refusals = item?.deniedActorRoles;
    const validRefusals = Array.isArray(refusals) && refusals.length > 0 && refusals.every(roles => ids(roles)
      && roles.every(role => roleIds.has(role) && !list(grant).includes(role)));
    const uniqueRefusals = validRefusals && new Set(refusals.map(roleSet)).size === refusals.length;
    const provesNamedRefusal = uniqueRefusals && (refusals.some(roles => roles.length) || [...roleIds].every(role => list(grant).includes(role)));
    if (!closed(item, ['operationId','obligationId','acceptanceId','allowedRoleIds','deniedActorRoles'], ['queryPolicyHash','readbackBindingIds','access'])
      || seen.has(id) || !operationIds.has(id) || !operation || !criterion || source?.disposition !== 'confirmed-in-scope'
      || !criterion.sourceRefs.some(sourceId => basis.includes(sourceId))
      || !source.acceptanceBindings?.some(binding => binding.operationId === id && binding.acceptanceIds.includes(criterion.id))
      || !['public','restricted'].includes(access)
      || (explicitQueryPolicy && !hash(item.queryPolicyHash))
      || (item.queryPolicyHash !== undefined && (!isQuery || canonicalHash(operation) !== item.queryPolicyHash))
      || (item.readbackBindingIds !== undefined && (!ids(item.readbackBindingIds) || !item.readbackBindingIds.length || !hash(item.queryPolicyHash)))
      || !ids(grant) || !same(sorted(grant), sorted(operation.allowedRoles))
      || (isPublic ? (!isQuery || grant.length !== 0 || !same(refusals ?? null, []) || item.readbackBindingIds !== undefined || !hash(item.queryPolicyHash))
        : (!grant.length || !provesNamedRefusal))) {
      add('RELEASE_PERMISSION_ACCEPTANCE_INVALID', `Permission acceptance ${String(id)} does not match the confirmed sources, acceptance entries, role sets or unauthorized roles.`, {objectId:id ?? null});
      continue;
    }
    seen.add(id);
    if (isQuery && (requireCurrentQueryReview || explicitQueryPolicy) && !source.reviewId) {
      const code = isPublic ? 'RELEASE_PERMISSION_PUBLIC_REVIEW_REQUIRED' : 'RELEASE_PERMISSION_POLICY_REVIEW_REQUIRED';
      add(code, `Query ${id} requires individual review of its sources and mappings in the same working version.`, {objectId:id, obligationId:source.id});
    }
    const steps = specification.scenarios.filter(scenario => scenario.acceptanceIds.includes(criterion.id)
      && scenario.sourceRefs.some(sourceId => basis.includes(sourceId))).flatMap(scenario => scenario.steps)
      .filter(step => operationOf(step) === id);
    const allowed = steps.some(step => step.expect.status === 'allowed'
      && (isPublic ? step.actorRoles.length === 0 : step.actorRoles.some(role => grant.includes(role))));
    if (!allowed) add('RELEASE_PERMISSION_ALLOW_REQUIRED', `Permission acceptance ${id} lacks an independent allowed expectation with explicitly authorized roles.`, {objectId:id});
    for (const roles of refusals) {
      const denied = steps.some(step => step.expect.status === 'denied' && roleSet(step.actorRoles) === roleSet(roles)
        && same(step.expect.reasonCodes ?? [], ['ROLE_DENIED'])
        && (step.kind !== 'query' || (step.expect.rows === null && step.expect.worldUnchanged === true)));
      if (!denied) add('RELEASE_PERMISSION_DENIAL_REQUIRED', `Permission acceptance ${id} lacks an independent denial expectation for the confirmed role combination.`,
        {objectId:id, acceptanceId:criterion.id, actorRoles:roles});
    }
  }
  for (const query of queries) if (operationIds.has(query.id) && !seen.has(query.id)) {
    add('RELEASE_PERMISSION_ACCEPTANCE_REQUIRED', `Iteration query ${query.id} requires an explicit source-bound access policy and independent acceptance.`, {objectId:query.id});
  }
}

/** Derive bridge inputs from permission declarations selected by the server review flow. */
export function requirementsReleaseReadbackGrants({inputSpace, bindings, permissionAcceptance, assignment = {}}) {
  const approvals = list(permissionAcceptance).filter(item => list(item.readbackBindingIds).length);
  if (!approvals.length) return {};
  const originalAssignment = Object.fromEntries(inputSpace.holes.filter(hole => Object.hasOwn(assignment, hole.id))
    .map(hole => [hole.id, assignment[hole.id]]));
  const original = materializeCandidate(inputSpace, originalAssignment);
  if (!original.valid) throw new Error("Cannot materialize the original readback query from an unprojected project.");
  const queries = indexById(list(original.queryModule?.queries));
  const byBinding = indexById(bindings);
  const obligations = indexById(list(inputSpace.sourceLedger?.obligations));
  const sourceIds = new Set(inputSpace.sources.map(item => item.id));
  const spaceHash = canonicalHash(inputSpace);
  const grants = new Map();
  for (const approval of approvals) {
    const query = queries.get(approval.operationId);
    const roles = approval.allowedRoleIds;
    const basis = sorted(list(obligations.get(approval.obligationId)?.basis)
      .filter(id => sourceIds.has(id) && query?.sourceRefs.includes(id)));
    if (!query || query.id.startsWith('query.kb.') || !hash(approval.queryPolicyHash)
      || canonicalHash(query) !== approval.queryPolicyHash || !ids(roles) || !roles.length
      || !same(sorted(roles), sorted(query.allowedRoles)) || !basis.length) throw new Error("The original query semantics, reviewed roles or project sources do not match.");
    for (const bindingId of approval.readbackBindingIds) {
      const binding = byBinding.get(bindingId);
      if (!binding?.audienceId || binding.scopeId !== inputSpace.scope.id || !ids(binding.roleIds)
        || !binding.roleIds.length || binding.roleIds.some(role => !roles.includes(role)) || grants.has(bindingId)) {
        throw new Error(`Readback binding ${bindingId} is duplicated or lacks the same scope and reviewed roles.`);
      }
      grants.set(bindingId, {scopeId:binding.scopeId, entityId:binding.entityId, fieldId:binding.fieldId,
        audienceId:binding.audienceId, roleIds:sorted(roles), queryId:query.id, basis, spaceHash});
    }
  }
  return Object.fromEntries(grants);
}
