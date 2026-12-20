import {canonicalHash} from '../../identity.mjs';
import {collectCandidateFacts} from '../materialize.mjs';
import {currentDecision} from '../stage.mjs';
import {resolveObjectIdentity} from './history.mjs';
import {prepareSpaceRelatedReadbackReview} from './relation-preparation.mjs';

const array = value => Array.isArray(value) ? value : [];
const record = value => value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const blocked = code => ({status: 'unknown', residual: [{code}]});

export function relationOptions(space, candidate, bindings, confirmedSources) {
  if (!candidate) return {bindings: [], observers: [], queries: [], sources: []};
  const stored = new Set(collectCandidateFacts(space, candidate.assignment).capabilities
    .filter(item => item.kind === 'fact.persist').map(item => item.fact));
  const fields = new Map(candidate.model.entities.flatMap(entity => entity.fields
    .filter(field => stored.has(field.id) && field.valueType.kind === 'list' && field.valueType.elementType?.kind === 'record')
    .map(field => [field.id, {...field, entityId: entity.id, entityName: entity.name}])));
  const queries = array(candidate.queryModule?.queries);
  const choices = bindings.filter(binding => !binding.referenceOnly && binding.roleIds?.length);
  const observers = space.observers.filter(observer => observer.kind === 'trajectory' && choices.some(binding =>
    observer.includeIn.includes(binding.stages.behavior) && observer.projection.observes.some(item => item.fieldId === binding.fieldId)));
  return {bindings: choices.map(({id, fieldId}) => ({id, fieldId})),
    observers: observers.map(observer => {
      const trace = space.trajectories.find(item => item.id === observer.projection.trajectoryId);
      return {id: observer.id, name: observer.title, fieldIds: observer.projection.observes.filter(item => item.source === 'field').map(item => item.fieldId),
        steps: trace.steps.map(({id, label, kind, queryId}) => ({id, label, kind, ...(queryId ? {queryId} : {})}))};
    }),
    queries: queries.filter(query => query.source.op === 'field' && fields.has(query.source.id)).map(query => {
      const field = fields.get(query.source.id);
      return {id: query.id, name: query.name, entityId: field.entityId, entityName: field.entityName, fieldId: field.id, fieldName: field.name,
        fields: field.valueType.elementType.fields, projectedFields: query.resultType.elementType.fields,
        businessKey: query.businessKey ?? null, roleIds: query.allowedRoles};
    }),
    objectKeys: queries.filter(query => query.businessKey).map(query => query.businessKey),
    sources: space.sources.filter(source => confirmedSources.has(source.id)).map(({id, text}) => ({id, text}))};
}

function assertions(input, observer, query, keys, object, minimum) {
  if (!Array.isArray(input) || input.length < minimum || input.length > 64) return null;
  let previousRead = -1;
  const result = [];
  for (const entry of input) {
    const read = observer.steps.findIndex(step => step.id === entry?.stepId && step.kind === 'query' && step.queryId === query.id);
    const write = observer.steps.findIndex(step => step.id === entry?.afterWriteStepId && step.kind === 'action');
    if (write <= previousRead || read <= write || !Array.isArray(entry.rows) || !entry.rows.length || entry.rows.length > 128) return null;
    if (!entry.rows.every(row => record(row) && query.projectedFields.length === Object.keys(row).length
      && query.projectedFields.every(field => Object.hasOwn(row, field.id) && scalarValue(field, row[field.id]))
      && keys.every(key => Object.hasOwn(row, key) && row[key] !== null)
      && Object.entries(object).every(([id, value]) => row[id] === value))) return null;
    const identities = new Set(entry.rows.map(row => canonicalHash(keys.map(key => row[key]))));
    if (identities.size !== entry.rows.length) return null;
    previousRead = read;
    result.push({stepId: entry.stepId, afterWriteStepId: entry.afterWriteStepId, rows: entry.rows});
  }
  return result;
}

function scalarValue({valueType, nullable, nonEmpty}, value) {
  if (value === null) return nullable;
  if (valueType.kind === 'integer') return Number.isSafeInteger(value) && !Object.is(value, -0);
  if (valueType.kind === 'text') return typeof value === 'string' && (!nonEmpty || value.trim().length > 0);
  if (valueType.kind === 'bool') return typeof value === 'boolean';
  return valueType.kind === 'enum' && array(valueType.values).includes(value);
}

export function prepareWorkbenchRelation({space, candidate, bindings, confirmedSources, selection}) {
  if (!record(selection)) return blocked('RELATED_LINK_BINDING_REQUIRED');
  const options = relationOptions(space, candidate, bindings, confirmedSources);
  const {bindingId, observerId, historyQueryId, relatedQueryId, objectKey, relatedKeyFields, linkFields} = selection;
  const binding = bindings.find(item => item.id === bindingId && !item.referenceOnly && item.roleIds?.length);
  const history = options.queries.find(query => query.id === historyQueryId);
  const related = options.queries.find(query => query.id === relatedQueryId);
  const observer = options.observers.find(item => item.id === observerId);
  const basis = [...new Set(array(selection.basis))].sort();
  if (!basis.length || !basis.every(id => confirmedSources.has(id))) return blocked('RELATED_RELATION_BASIS_REQUIRED');
  const choice = currentDecision(space, binding?.choiceHoleId);
  if (choice?.value !== 'recorded-value') return blocked('RECORDED_VALUE_SEMANTICS_REVIEW');
  if (!history?.businessKey || history.businessKey.scope !== history.fieldId || !related || history.fieldId === related.fieldId
    || history.entityId !== binding.entityId || !observer?.fieldIds.includes(binding.fieldId) || !observer.fieldIds.includes(history.fieldId)
    || !observer.fieldIds.includes(related.fieldId) || ![history, related].every(query => binding.roleIds.every(role => query.roleIds.includes(role)))) {
    return blocked('RELATED_BINDING_AND_OBSERVER_REQUIRED');
  }
  if (!record(objectKey) || !Object.keys(objectKey).length || !record(linkFields) || !Array.isArray(relatedKeyFields)
    || !relatedKeyFields.every(key => typeof key === 'string') || !Object.values(linkFields).every(key => typeof key === 'string')) {
    return blocked('RELATED_LINK_BINDING_REQUIRED');
  }
  const ref = query => {
    const field = space.base.model.entities.find(item => item.id === query.entityId)?.fields.find(item => item.id === query.fieldId);
    return field && {id: `project.reference.${canonicalHash([binding.audienceId, query.fieldId]).slice(0, 20)}`, entityId: query.entityId,
      fieldId: query.fieldId, valueType: field.valueType, scopeId: binding.scopeId, audienceId: binding.audienceId,
      roleIds: binding.roleIds, readbackQueryId: query.id, referenceOnly: true};
  };
  const mainHistory = ref(history);
  const relatedRef = ref(related);
  if (!mainHistory || !relatedRef || !resolveObjectIdentity(mainHistory, objectKey, [candidate])) return blocked('RELATED_PRIMARY_IDENTITY_REQUIRED');
  const historyKeyFields = history.businessKey.columns;
  const foreignKey = Object.fromEntries(Object.entries(linkFields).map(([from, to]) => [from, objectKey[to] ?? null]));
  const historyChecks = assertions(selection.history, observer, history, historyKeyFields, objectKey, 2);
  const relatedChecks = assertions(selection.related, observer, related, relatedKeyFields, foreignKey, 1);
  if (!historyChecks || !relatedChecks) return blocked('RELATED_INDEPENDENT_ASSERTIONS_REQUIRED');
  const relationId = `hole.project.relation.${canonicalHash(binding.id).slice(0, 20)}`;
  const next = {...binding, historyBindingId: mainHistory.id, historyObserverId: observerId, relatedObserverId: observerId,
    relatedBindingId: relatedRef.id, historyChecks: {basis, objectKey, keyFields: historyKeyFields, queries: historyChecks},
    relatedChecks: {basis, keyFields: relatedKeyFields, linkFields, queries: relatedChecks, relationReviewId: relationId}};
  const replacements = new Map([next, mainHistory, relatedRef].map(item => [item.id, item]));
  const retired = new Set([binding.historyBindingId, binding.relatedBindingId]);
  const kept = bindings.filter(item => !replacements.has(item.id) && (!item.referenceOnly || !retired.has(item.id)
    || bindings.some(other => other.id !== binding.id && [other.historyBindingId, other.relatedBindingId].includes(item.id))));
  const merged = [...kept, next, mainHistory, relatedRef];
  // Keep other binding order stable on replay.
  const order = new Map(bindings.map((item, index) => [item.id, index]));
  merged.sort((a, b) => (order.get(a.id) ?? bindings.length) - (order.get(b.id) ?? bindings.length));
  const proposal = prepareSpaceRelatedReadbackReview({space, candidate, bindings: merged, bindingId, relationId, queryId: related.id, basis,
    revision: space.revision + 1});
  if (proposal.status !== 'ready') return blocked(proposal.code);
  const summary = {terms: proposal.terms, sources: proposal.sources, primaryIdentity: proposal.primaryIdentity,
    valueSemantics: {decisionId: choice.id, value: choice.value}, observer, historyQuery: history, relatedQuery: related,
    history: historyChecks, related: relatedChecks};
  return {status: 'ready', proposal, bindings: merged, summary, applicability: {continuityRequired: {value: true, basis}}, bindingId};
}
