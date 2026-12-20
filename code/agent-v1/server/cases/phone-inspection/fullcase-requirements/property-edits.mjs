// A deterministic, hash-bound projection of selected top-level DSL properties.
// It copies untouched AST bytes; the existing compiler remains the validator.
import {canonicalHash} from '../../../requirements/identity.mjs';
import {plain, hash, requireTargets, objectKey, reject} from './common.mjs';

const closed = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function projectSelectedPropertyChanges({draft, objectIds, changes} = {}) {
  const targets = new Map(requireTargets(draft, objectIds).map(item => [objectKey(item), item]));
  if (!Array.isArray(changes) || !changes.length || changes.length > targets.size || new Set(changes.map(objectKey)).size !== changes.length) {
    reject('RULE_FEEDBACK_PROPERTY_INVALID', 'Provide distinct selected-object changes.');
  }
  const objects = [];
  const normalized = changes.map(change => {
    const target = targets.get(objectKey(change));
    if (!target) reject('RULE_FEEDBACK_SCOPE_OUTSIDE', 'A property update targets an unselected object.', {objectId: change.id});
    if (!Object.hasOwn(change, 'properties')) return structuredClone(change);
    if (!closed(change, ['kind', 'id', 'baseObjectHash', 'properties']) || !hash(change.baseObjectHash)
      || !Array.isArray(change.properties) || !change.properties.length || change.properties.length > 16
      || new Set(change.properties.map(property => property?.path)).size !== change.properties.length) {
      reject('RULE_FEEDBACK_PROPERTY_INVALID', 'A property update must declare only its exact object identity, base hash and distinct property entries.');
    }
    if (change.baseObjectHash !== canonicalHash(target.value)) reject('RULE_FEEDBACK_PROPERTY_STALE', 'The selected object differs from the model proposal base.');
    const replacement = structuredClone(target.value), updated = new Set();
    for (const property of change.properties) {
      const path = property?.path, name = typeof path === 'string' ? path.slice(1) : '';
      if (!closed(property, ['path', 'baseValueHash', 'value']) || !/^\/[A-Za-z][A-Za-z0-9]*$/u.test(path ?? '')
        || name === 'id' || !Object.hasOwn(target.value, name) || !hash(property.baseValueHash)) {
        reject('RULE_FEEDBACK_PROPERTY_INVALID', 'Update only an existing, explicitly named top-level property; stable IDs and nested paths cannot be replaced.');
      }
      if (property.baseValueHash !== canonicalHash(target.value[name])) reject('RULE_FEEDBACK_PROPERTY_STALE', 'The selected property differs from the model proposal base.');
      replacement[name] = structuredClone(property.value);
      updated.add(name);
    }
    objects.push({kind: target.kind, id: target.id, baseObjectHash: change.baseObjectHash,
      properties: change.properties.map(property => ({path: property.path, baseValueHash: property.baseValueHash, nextValueHash: canonicalHash(property.value)})),
      untouchedProperties: Object.entries(target.value).filter(([name]) => !updated.has(name)).map(([name, value]) => ({path: '/' + name, hash: canonicalHash(value)}))});
    return {kind: target.kind, id: target.id, replacement};
  });
  return {changes: normalized, proof: objects.length ? {schema: 'aisep-scoped-property-projection/1', rawChangesHash: canonicalHash(changes),
    normalizedChangesHash: canonicalHash(normalized), objects} : null};
}
