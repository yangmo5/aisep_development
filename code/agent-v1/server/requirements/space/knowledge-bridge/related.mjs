import {canonicalHash} from '../../identity.mjs';
import {resolveReadbackAccess} from './access.mjs';
import {resolveObjectIdentity, rowsByKey, storedProjectionFields} from './history.mjs';
import {resolveReviewedRelation} from './relation-review.mjs';

const recordFields = binding => binding?.valueType.kind === 'list' && binding.valueType.elementType?.kind === 'record'
  ? binding.valueType.elementType.fields : [];
const owns = (row, key) => Object.entries(key).every(([field, value]) => row?.[field] === value);

export function resolveRelatedLink(primary, related, primaryKey, check) {
  const {keyFields, linkFields} = check ?? {};
  if (!Array.isArray(keyFields) || !linkFields || typeof linkFields !== 'object' || Array.isArray(linkFields)
    || new Set(keyFields).size !== keyFields.length) return null;
  const primaryTypes = new Map(recordFields(primary).map(field => [field.id, field.valueType]));
  const relatedTypes = new Map(recordFields(related).map(field => [field.id, field.valueType]));
  const mapping = Object.entries(linkFields);
  const primaryKeyNames = new Set(Object.keys(primaryKey));
  if (!mapping.length || keyFields.length <= mapping.length || !keyFields.every(key => relatedTypes.has(key))
    || mapping.length !== primaryKeyNames.size || new Set(mapping.map(([, key]) => key)).size !== mapping.length) return null;
  for (const [relatedKey, primaryField] of mapping) {
    if (!keyFields.includes(relatedKey) || !primaryKeyNames.has(primaryField) || !primaryTypes.has(primaryField)
      || canonicalHash(primaryTypes.get(primaryField)) !== canonicalHash(relatedTypes.get(relatedKey))) return null;
  }
  return {keyFields, objectKey: Object.fromEntries(mapping.map(([key, primaryField]) => [key, primaryKey[primaryField]]))};
}

export function bindRelatedCheck({space, binding, related, bindings, observer, candidates, accessContext}) {
  const check = binding.relatedChecks;
  const primary = binding.historyBindingId ? bindings.get(binding.historyBindingId) : binding;
  if (!primary || primary.entityId !== binding.entityId || primary.scopeId !== binding.scopeId || primary.audienceId !== binding.audienceId) {
    return {code: 'RELATED_LINK_BINDING_REQUIRED'};
  }
  const primaryKey = binding.historyChecks?.objectKey;
  const primaryIdentity = resolveObjectIdentity(primary, primaryKey, candidates);
  if (!primaryIdentity) return {code: 'RELATED_PRIMARY_IDENTITY_REQUIRED'};
  const link = resolveRelatedLink(primary, related, primaryKey, check);
  if (!link) return {code: 'RELATED_LINK_BINDING_REQUIRED'};
  const {keyFields, objectKey} = link;
  if (!accessContext.isPersisted(primary) || !accessContext.isPersisted(related)) return {code: 'RELATED_PERSISTENCE_BINDING_REQUIRED'};
  const {access, code} = resolveReadbackAccess({binding: related, candidates, ...accessContext});
  if (!access) return {code: 'RELATED_QUERY_BINDING_REQUIRED', detail: code};
  for (const candidate of candidates) {
    const query = candidate.queryModule.queries.find(item => item.id === access.queryId);
    if (query.source.op !== 'field' || query.source.id !== related.fieldId || !storedProjectionFields(query, keyFields)) {
      return {code: 'RELATED_QUERY_BINDING_REQUIRED'};
    }
  }
  const review = resolveReviewedRelation({space, primary, related, check, access, candidates});
  if (!review.relation) return {code: review.code};
  const trajectory = space.trajectories.find(item => item.id === observer.projection.trajectoryId);
  const touches = (action, field) => action?.effects.some(effect => effect.fieldId === field);
  const actionAt = (candidate, step) => candidate.model.actions.find(action => action.id === step.actionId);
  for (const expected of check.queries) {
    const readIndex = trajectory.steps.findIndex(step => step.id === expected.stepId && step.kind === 'query');
    const writeIndex = trajectory.steps.findIndex(step => step.id === expected.afterWriteStepId && step.kind === 'action');
    if (writeIndex < 0 || readIndex <= writeIndex || candidates.some(candidate => {
      const write = actionAt(candidate, trajectory.steps[writeIndex]);
      return write?.entityId !== primary.entityId || !touches(write, primary.fieldId) || !touches(write, related.fieldId)
        || trajectory.steps.slice(writeIndex + 1, readIndex).some(step => {
          const action = actionAt(candidate, step);
          return touches(action, primary.fieldId) || touches(action, related.fieldId);
        });
    })) return {code: 'RELATED_READ_AFTER_WRITE_REQUIRED'};
    const read = trajectory.steps[readIndex];
    if (read.queryId !== access.queryId || !Array.isArray(read.actorRoles) || !read.actorRoles.length
      || !read.actorRoles.every(role => access.roleIds.includes(role))) return {code: 'RELATED_QUERY_BINDING_REQUIRED'};
    if (rowsByKey(expected.rows, keyFields, objectKey)?.size !== expected.rows.length) {
      return {code: 'RELATED_INDEPENDENT_ASSERTIONS_REQUIRED'};
    }
  }
  return {trajectoryId: trajectory.id, projectCheck: {...check, primaryFieldId: primary.fieldId, relatedEntityId: related.entityId,
    relatedFieldId: related.fieldId, primaryKey, primaryIdentity, objectKey, relation: review.relation, access}};
}

export function relatedStateMatches(run, candidate, check, expected) {
  const write = run.steps.find(step => step.id === expected.afterWriteStepId);
  if (write?.status !== 'allowed') return false;
  const primaryRows = snapshot => snapshot[check.primaryFieldId]?.filter(row => owns(row, check.primaryKey));
  const beforePrimary = primaryRows(write.before);
  const afterPrimary = primaryRows(write.after);
  if (!beforePrimary || !afterPrimary?.length || canonicalHash(beforePrimary) === canonicalHash(afterPrimary)) return false;
  const query = candidate.queryModule.queries.find(item => item.id === check.access.queryId);
  const projectionFields = storedProjectionFields(query, check.keyFields);
  const project = row => Object.fromEntries(projectionFields.map(field => [field, row[field]]));
  const projectedRows = snapshot => snapshot[check.relatedFieldId]?.filter(row => owns(row, check.objectKey)).map(project);
  const before = rowsByKey(projectedRows(write.before), check.keyFields, check.objectKey);
  const after = rowsByKey(projectedRows(write.after), check.keyFields, check.objectKey);
  const assertions = rowsByKey(expected.rows, check.keyFields, check.objectKey);
  return Boolean(before && after && assertions && [...assertions].every(([key, value]) => after.get(key) === value)
    && [...assertions].some(([key, value]) => before.get(key) !== value));
}
