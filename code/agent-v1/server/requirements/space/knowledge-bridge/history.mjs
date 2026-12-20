import {canonicalHash} from '../../identity.mjs';
import {resolveReadbackAccess} from './access.mjs';

const isKeyValue = value => ['string', 'number', 'boolean'].includes(typeof value);
const belongsTo = (row, objectKey) => Object.entries(objectKey).every(([field, value]) => row?.[field] === value);

export function rowsByKey(rows, fields, objectKey) {
  if (!Array.isArray(rows)) return null;
  const keyed = new Map();
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || !fields.every(field => Object.hasOwn(row, field))) return null;
    const values = fields.map(field => row[field]);
    if (!values.every(isKeyValue)) return null;
    if (!belongsTo(row, objectKey)) continue;
    const key = canonicalHash(values);
    if (keyed.has(key)) return null;
    keyed.set(key, canonicalHash(row));
  }
  return keyed;
}

function retains(before, after) {
  return before && after && [...before].every(([key, value]) => after.get(key) === value);
}

function appends(before, after) {
  return retains(before, after) && before.size < after.size;
}

export function storedProjectionFields(query, keyFields) {
  const projection = query.projection;
  if (projection.op === 'variable' && projection.name === query.rowVariable) {
    const ids = query.resultType.elementType.fields.map(field => field.id);
    return keyFields.every(field => ids.includes(field)) ? ids : null;
  }
  if (projection.op !== 'record' || !keyFields.every(field => Object.hasOwn(projection.fields, field))) return null;
  const entries = Object.entries(projection.fields);
  return entries.every(([field, value]) => value.op === 'get' && value.fieldId === field
    && value.record.op === 'variable' && value.record.name === query.rowVariable) ? entries.map(([field]) => field) : null;
}

function declaresKey(query, scope, columns) {
  const declared = query.businessKey;
  return declared?.scope === scope && declared.columns.length === columns.length
    && columns.every(column => declared.columns.includes(column));
}

export function resolveObjectIdentity(binding, objectKey, candidates) {
  const record = binding.valueType.elementType;
  if (binding.valueType.kind !== 'list' || record?.kind !== 'record'
    || !objectKey || typeof objectKey !== 'object' || Array.isArray(objectKey)) return null;
  const columns = Object.keys(objectKey).sort();
  const types = new Map(record.fields.map(({id, valueType}) => [id, valueType]));
  if (!columns.length || !columns.every(column => {
    const type = types.get(column);
    const value = objectKey[column];
    return type?.kind === 'text' ? typeof value === 'string' && value.trim().length > 0
      : type?.kind === 'integer' && Number.isSafeInteger(value);
  })) return null;

  const declarations = new Map();
  for (const candidate of candidates) {
    const entity = candidate.model.entities.find(item => item.id === binding.entityId);
    const queries = candidate.queryModule.queries.filter(query => query.businessKey?.scope === binding.entityId);
    if (!queries.length) return null;
    for (const query of queries) {
      if (!declaresKey(query, binding.entityId, columns) || query.source.op !== 'field'
        || !entity?.fields.some(field => field.id === query.source.id) || !storedProjectionFields(query, columns)) return null;
      const fields = query.resultType.elementType.fields;
      if (!columns.every(column => canonicalHash(fields.find(field => field.id === column).valueType) === canonicalHash(types.get(column)))) return null;
      if (!declarations.has(query.id)) declarations.set(query.id, new Set());
      declarations.get(query.id).add(canonicalHash(query));
    }
  }
  return {scope: binding.entityId, columns, declarations: [...declarations.keys()].sort().map(queryId =>
    ({queryId, queryHashes: [...declarations.get(queryId)].sort()}))};
}

export function bindHistoryCheck({space, binding, bindings, observer, candidates, accessContext}) {
  const history = binding.historyBindingId ? bindings.get(binding.historyBindingId) : binding;
  const fields = history?.valueType.kind === 'list' && history.valueType.elementType?.kind === 'record' && history.valueType.elementType.fields;
  if (!fields || history.scopeId !== binding.scopeId || history.entityId !== binding.entityId || history.audienceId !== binding.audienceId
    || !observer.projection.observes.some(item => item.source === 'field' && item.fieldId === history.fieldId)) {
    return {code: 'HISTORY_COLLECTION_BINDING_REQUIRED'};
  }
  const check = binding.historyChecks;
  const keys = check?.keyFields;
  const objectKey = check?.objectKey;
  const objectFields = objectKey && typeof objectKey === 'object' && !Array.isArray(objectKey) ? Object.keys(objectKey) : [];
  if (!Array.isArray(keys) || !keys.every(id => fields.some(field => field.id === id)) || new Set(keys).size !== keys.length
    || !objectFields.length || objectFields.length >= keys.length || !objectFields.every(id => keys.includes(id) && isKeyValue(objectKey[id]))) {
    return {code: 'HISTORY_INDEPENDENT_ASSERTIONS_REQUIRED'};
  }
  const objectIdentity = resolveObjectIdentity(history, objectKey, candidates);
  if (!objectIdentity) return {code: 'HISTORY_OBJECT_IDENTITY_REQUIRED'};
  const trajectory = space.trajectories.find(item => item.id === observer.projection.trajectoryId);
  const actionsWrite = (candidate, step) => candidate.model.actions.some(action => action.id === step.actionId
    && action.entityId === history.entityId && action.effects.some(effect => effect.fieldId === history.fieldId));
  let priorRead = -1;
  let previousRows = null;
  for (const expectation of check.queries) {
    const write = trajectory.steps.findIndex(step => step.kind === 'action' && step.id === expectation.afterWriteStepId);
    const read = trajectory.steps.findIndex(step => step.kind === 'query' && step.id === expectation.stepId);
    if (write <= priorRead || read <= write || !candidates.every(candidate => actionsWrite(candidate, trajectory.steps[write]))
      || trajectory.steps.slice(write + 1, read).some(step => step.kind === 'action' && candidates.some(candidate => actionsWrite(candidate, step)))) {
      return {code: 'HISTORY_READ_AFTER_WRITE_REQUIRED'};
    }
    const rows = rowsByKey(expectation.rows, keys, objectKey);
    if (!rows || rows.size !== expectation.rows.length || (previousRows && !appends(previousRows, rows))) return {code: 'HISTORY_INDEPENDENT_ASSERTIONS_REQUIRED'};
    priorRead = read;
    previousRows = rows;
  }
  const {access, code} = resolveReadbackAccess({binding: history, candidates, ...accessContext});
  if (!access) return {code: 'HISTORY_QUERY_BINDING_REQUIRED', detail: code};
  const queriesPreserveKeys = candidates.every(candidate => {
    const query = candidate.queryModule.queries.find(item => item.id === access.queryId);
    return query.source.op === 'field' && query.source.id === history.fieldId && storedProjectionFields(query, keys);
  });
  if (!queriesPreserveKeys || !check.queries.every(expectation => trajectory.steps.some(step => step.id === expectation.stepId
    && step.queryId === access.queryId && Array.isArray(step.actorRoles) && step.actorRoles.length
    && step.actorRoles.every(role => access.roleIds.includes(role))))) return {code: 'HISTORY_QUERY_BINDING_REQUIRED'};
  if (!candidates.every(candidate => declaresKey(candidate.queryModule.queries.find(query => query.id === access.queryId), history.fieldId, keys))) {
    return {code: 'HISTORY_EVENT_IDENTITY_REQUIRED'};
  }
  const eventIdentity = {scope: history.fieldId, columns: [...keys].sort(), queryId: access.queryId, queryHashes: access.queryHashes};
  return {trajectoryId: trajectory.id, projectCheck: {...check, historyFieldId: history.fieldId, objectIdentity, eventIdentity, access}};
}

export function historyStatePreserved(run, check, expectation, priorExpectation) {
  const write = run.steps.find(step => step.id === expectation.afterWriteStepId);
  if (write?.status !== 'allowed') return false;
  const {keyFields, objectKey, historyFieldId} = check;
  const before = rowsByKey(write.before?.[historyFieldId], keyFields, objectKey);
  const after = rowsByKey(write.after?.[historyFieldId], keyFields, objectKey);
  const observed = rowsByKey(expectation.rows, keyFields, objectKey);
  if (!appends(before, after) || !observed || ![...observed.keys()].every(key => after.has(key))
    || ![...observed.keys()].some(key => !before.has(key))) return false;
  if (!priorExpectation) return true;
  const priorWrite = run.steps.find(step => step.id === priorExpectation.afterWriteStepId);
  return Boolean(retains(rowsByKey(priorWrite?.after?.[historyFieldId], keyFields, objectKey), before));
}
