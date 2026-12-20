import {canonicalHash} from '../../identity.mjs';
import {isSafeSpaceId} from '../schema.mjs';

const isDirectRead = (expr, fieldId) => expr?.op === 'field' && expr.id === fieldId;
const isScalar = binding => !['list', 'record'].includes(binding.valueType.kind);
const isTrue = expr => expr?.op === 'literal' && expr.valueType?.kind === 'bool' && expr.value === true;

function isScalarValueRead(source, fieldId) {
  return source?.op === 'list' && source.items.length === 1 && source.items[0].op === 'record'
    && Object.keys(source.items[0].fields).length === 1 && isDirectRead(source.items[0].fields.value, fieldId);
}

function canCheckSnapshot(query, binding) {
  return isScalar(binding) && isScalarValueRead(query.source, binding.fieldId)
    && !query.inputFields.length && isTrue(query.visibility) && isTrue(query.predicate)
    && query.projection.op === 'variable' && query.projection.name === query.rowVariable
    && query.window.offsetInputId === null && query.window.limitInputId === null;
}

/** A grant selects an existing project access path. It cannot create or widen one. */
export function resolveReadbackAccess({binding, candidates, readbackGrants, spaceHash, projectSourceIds}) {
  const {id, scopeId, entityId, fieldId, audienceId, roleIds = []} = binding;
  const grant = Object.hasOwn(readbackGrants, id) ? readbackGrants[id] : null;
  if (!grant) return {code: 'AUDIENCE_GRANT_REQUIRED'};
  if (grant.spaceHash !== spaceHash) return {code: 'READBACK_GRANT_STALE'};
  if (grant.scopeId !== scopeId || grant.entityId !== entityId || grant.fieldId !== fieldId || grant.audienceId !== audienceId
    || !audienceId || !isSafeSpaceId(grant.queryId) || !Array.isArray(grant.basis) || !grant.basis.length
    || !grant.basis.every(sourceId => projectSourceIds.has(sourceId))) return {code: 'READBACK_GRANT_BINDING_MISMATCH'};
  if (!roleIds.length || !Array.isArray(grant.roleIds) || !grant.roleIds.length || !grant.roleIds.every(isSafeSpaceId)
    || roleIds.some(role => !grant.roleIds.includes(role))) return {code: 'AUDIENCE_ROLE_NOT_GRANTED'};

  const queries = candidates.map(candidate => candidate.queryModule?.queries.find(query => query.id === grant.queryId));
  if (queries.some(query => !query || (!isDirectRead(query.source, fieldId) && !(isScalar(binding) && isScalarValueRead(query.source, fieldId))))) {
    return {code: 'ORIGINAL_READ_QUERY_REQUIRED'};
  }
  if (queries.some(query => grant.roleIds.some(role => !query.allowedRoles.includes(role)))) {
    return {code: 'QUERY_ROLE_NOT_AUTHORIZED'};
  }
  if (queries.some(query => !grant.basis.some(sourceId => query.sourceRefs.includes(sourceId)))) {
    return {code: 'QUERY_GRANT_SOURCE_MISMATCH'};
  }
  const access = {queryId: grant.queryId, grantHash: canonicalHash(grant), scopeId, entityId, fieldId, audienceId,
    roleIds: [...roleIds].sort(), basis: [...new Set(grant.basis)].sort(), queryHashes: [...new Set(queries.map(canonicalHash))].sort()};
  const deniedRole = candidates[0].model.roles.map(role => role.id).sort().find(role =>
    !queries.some(query => query.allowedRoles.includes(role)) && candidates.every(candidate => candidate.model.roles.some(item => item.id === role)));
  return {access, canCheckSnapshot: queries.every(query => canCheckSnapshot(query, binding)), deniedRoles: deniedRole ? [deniedRole] : []};
}
