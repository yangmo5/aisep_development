import {canonicalHash} from '../../identity.mjs';

export const list = value => value ?? [];
export const same = (left, right) => left === undefined || right === undefined
  ? left === right : canonicalHash(left) === canonicalHash(right);
export const union = (left, right) => [...new Set([...list(left), ...list(right)])];
export const indexed = (items, key = 'id') => new Map(list(items).map(item => [item[key], item]));
export const modelParts = space => [space.base.model, ...space.fragments.map(fragment => fragment.model)];
export const modelCollections = {
  goals: 'goal', terms: 'term', roles: 'role', entities: 'entity', actions: 'action', constraints: 'model-constraint',
  qualities: 'quality', questions: 'question', acceptance: 'acceptance', scenarios: 'scenario', queries: 'query',
};

export function rewriteValueType(type, id) {
  if (!type) return type;
  switch (type.kind) {
    case 'enum': type.enumId = id('term', type.enumId); break;
    case 'entityRef': type.entityId = id('entity', type.entityId); break;
    case 'list': rewriteValueType(type.elementType, id); break;
    case 'record': for (const field of type.fields) rewriteValueType(field.valueType, id); break;
  }
  return type;
}

export function stop(status, code, message, details = {}) {
  const error = new Error(message);
  error.composition = {status, diagnostic: {code, message, ...details}};
  throw error;
}

export function modelObjects(space) {
  const objects = new Map();
  for (const model of modelParts(space)) {
    for (const [collection, kind] of Object.entries(modelCollections)) {
      for (const item of list(model[collection])) {
        objects.set(item.id, kind);
        for (const field of list(item.fields)) objects.set(field.id, 'field');
        if (kind === 'action' || kind === 'query') {
          for (const input of list(item.inputFields)) objects.set(input.id, `${kind}-input`);
        }
        if (kind === 'scenario') for (const step of item.steps) objects.set(step.id, 'scenario-step');
      }
    }
  }
  return objects;
}

function baseFields(space) {
  return new Map(list(space.base.model.entities).flatMap(entity =>
    list(entity.fields).map(field => [field.id, {field, owner: entity.id}])));
}

export function validateBindings(space, slice, bindings, mapped) {
  if (!Array.isArray(bindings)) stop('invalid', 'SLICE_BINDINGS_INVALID', 'Bindings must be an array.');
  const byKind = (subject) => ({entity: indexed(subject.base.model.entities), field: baseFields(subject), role: indexed(subject.base.model.roles)});
  const from = byKind(slice), to = byKind(space);
  const leftSources = indexed(slice.sources), rightSources = indexed(space.sources);
  const origins = new Map(), targets = new Set();
  for (const item of bindings) {
    const {kind, fromId, toId, sourceRefs} = item ?? {};
    if (!['entity', 'field', 'role'].includes(kind) || !from[kind].has(fromId) || !to[kind].has(toId)) {
      stop('conflict', 'SLICE_BINDING_TARGET_UNKNOWN', 'Both ends must be declared base objects of the binding kind.', {kind, fromId, toId});
    }
    if (origins.has(fromId) || targets.has(toId)) {
      stop('conflict', 'SLICE_BINDING_AMBIGUOUS', 'Each declaration and canonical target can take part in one binding.', {kind, fromId, toId});
    }
    if (!Array.isArray(sourceRefs) || !sourceRefs.every(id => leftSources.has(id) || rightSources.has(id))
      || !sourceRefs.some(id => leftSources.has(id) && ['user_stated', 'user_answer', 'feedback', 'imported'].includes(leftSources.get(id).kind))) {
      stop('conflict', 'SLICE_BINDING_SOURCE_MISSING', 'A binding requires source evidence from this slice.', {kind, fromId, toId});
    }
    origins.set(fromId, item);
    targets.add(toId);
  }
  const projectedDefault = (table, id) => Object.hasOwn(table, id) ? table[id] : undefined;
  return bindings.map(({kind, fromId, toId, sourceRefs}) => {
    const left = from[kind].get(fromId), right = to[kind].get(toId);
    if (kind === 'field') {
      const owner = origins.get(left.owner);
      if (owner?.kind !== 'entity' || owner.toId !== right.owner) {
        stop('conflict', 'SLICE_BINDING_OWNER_MISMATCH', 'The owning entities require a matching explicit binding.',
          {fromId, toId, fromEntityId: left.owner, toEntityId: right.owner});
      }
      const projectedType = rewriteValueType(structuredClone(left.field.valueType), (referenceKind, value) => {
        const binding = origins.get(value);
        return binding?.kind === referenceKind ? binding.toId : value;
      });
      for (const property of ['valueType', 'nullable', 'nonEmpty']) {
        const fromValue = property === 'valueType' ? projectedType : left.field[property];
        if (!same(fromValue, right.field[property])) {
          stop('conflict', 'SLICE_BINDING_FIELD_TYPE_MISMATCH', 'A bound field must keep its canonical type, unit and value restrictions.',
            {fromId, toId, property, sliceValue: left.field[property], baseValue: right.field[property]});
        }
      }
      if (!same(projectedDefault(slice.base.defaults, fromId), projectedDefault(space.base.defaults, toId))
        || slice.fragments.some(fragment => Object.hasOwn(fragment.defaults, fromId)
          || list(fragment.model.entities).some(entity => list(entity.fields).some(field => field.id === fromId)))) {
        stop('conflict', 'SLICE_BINDING_DEFAULT_OR_OVERLAY_CONFLICT', 'A binding cannot replace a canonical field default or declaration.', {fromId, toId});
      }
    }
    if (kind === 'role' && left.name !== right.name) {
      stop('conflict', 'SLICE_BINDING_ROLE_MISMATCH', 'A role binding requires the same declared role authority.',
        {fromId, toId, sliceName: left.name, baseName: right.name});
    }
    return {kind, fromId, toId, sourceRefs: union([], sourceRefs.map(id => leftSources.has(id) ? mapped('source', id) : id))};
  });
}
