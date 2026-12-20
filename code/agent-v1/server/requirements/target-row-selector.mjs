// These shapes are inspected only after the requirement model has been type-checked.
const fieldReference = (node, id) => node?.op === 'field' && node.id === id;
const variableReference = (node, name) => node?.op === 'variable' && node.name === name;

function refersToBinder(node, name) {
  return node !== null && typeof node === 'object' &&
    (variableReference(node, name) || Object.values(node).some(child => refersToBinder(child, name)));
}

export function isCanonicalRowAppend({fieldId, value}) {
  return value.op === 'concat' && fieldReference(value.left, fieldId) &&
    value.right.op === 'list' && value.right.items.length === 1 && value.right.items[0].op === 'record';
}

export function inspectTargetRowSelector({fieldId, value: map}, elementType) {
  if (map.op !== 'map') return {reason: 'effect-is-not-a-map'};
  if (!fieldReference(map.collection, fieldId)) return {reason: 'map-source-is-not-target-container'};
  const branch = map.value;
  if (branch.op !== 'if' || branch.then.op !== 'record' || !variableReference(branch.else, map.as)) {
    return {reason: 'map-must-replace-only-the-matching-row'};
  }
  const columns = new Map(elementType.fields.map(field => [field.id, field.valueType.kind]));
  const keys = new Map();
  function collectKeys(node) {
    if (node.op === 'all') return node.args.every(collectKeys);
    if (node.op !== 'compare' || node.operator !== 'eq' || node.left.op !== 'get' ||
        !variableReference(node.left.record, map.as)) return false;
    const fieldId = node.left.fieldId;
    if (!['text', 'integer'].includes(columns.get(fieldId)) || keys.has(fieldId) || refersToBinder(node.right, map.as)) return false;
    keys.set(fieldId, node.right);
    return true;
  }
  if (!collectKeys(branch.condition) || !keys.size) return {reason: 'condition-is-not-a-row-independent-key-conjunction'};
  // The evaluator sees only the selector, with the same binder and comparison semantics as the effect.
  return {keys, predicateMap: {op: 'map', collection: map.collection, as: map.as, value: branch.condition}};
}
