import {canonicalize, HASH_TEXT} from '../../identity-core.mjs';
import {isSafeSpaceId} from '../schema.mjs';
import {parseStagedRepairFlatPatch, STAGED_REPAIR_FLAT_PATCH_SCHEMA, STAGED_REPAIR_FLAT_PATCH_LIMITS}
  from './staged-repair-flat-patch.mjs';

const CODE = 'AGENTS_REPAIR_FLAT_PATCH_INVALID';
const MESSAGE = 'Every declared node must be used by an action guard or effect; unused nodes are rejected.';
const limits = STAGED_REPAIR_FLAT_PATCH_LIMITS;
const collections = ['actionUpdates', 'entityFieldAdditions', 'queryReplacements', 'newQueries'];
const operands = Object.freeze({
  field: ['fieldId'], input: ['inputFieldId'], actorId: [], literal: ['type', 'value'],
  add: ['left', 'right'], sub: ['left', 'right'], mul: ['left', 'right'], compare: ['operator', 'left', 'right'],
  and: ['args'], or: ['args'], not: ['arg'], if: ['condition', 'then', 'else'], var: ['name'],
  get: ['record', 'fieldId'], update: ['record', 'fields'], some: ['from', 'as', 'where'],
  every: ['from', 'as', 'where'], filter: ['from', 'as', 'where'], map: ['from', 'as', 'value'],
  only: ['from'], count: ['from'], appendRecord: ['fields'], hasKey: ['from', 'key'],
  readByKey: ['from', 'key', 'fieldId'], updateByKey: ['from', 'key', 'fields'],
});
const referenceKeys = ['left', 'right', 'arg', 'condition', 'then', 'else', 'record', 'from', 'where', 'value'];
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, required, optional = []) => plain(value) && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const assert = condition => {if (!condition) throw new Error('Unproven flat-patch format.');};
const text = (value, maximum) => typeof value === 'string' && value.trim().length > 0 && Array.from(value).length <= maximum;
const integer = value => Number.isSafeInteger(value) && !Object.is(value, -0);
const ids = (values, maximum) => Array.isArray(values) && values.length > 0 && values.length <= maximum
  && values.every(isSafeSpaceId) && new Set(values).size === values.length;

function inspectNode(node) {
  assert(plain(node) && typeof node.op === 'string' && Object.hasOwn(operands, node.op));
  assert(closed(node, ['id', 'op', ...operands[node.op]], node.op === 'literal' ? ['unit'] : []) && isSafeSpaceId(node.id));
  for (const key of ['fieldId', 'inputFieldId', 'name', 'as']) {
    if (Object.hasOwn(node, key)) assert(isSafeSpaceId(node[key]));
  }
  if (node.op === 'literal') {
    assert(node.type === 'integer' ? integer(node.value) : node.type === 'bool' ? typeof node.value === 'boolean'
      : node.type === 'text' && typeof node.value === 'string' && Array.from(node.value).length <= 2000);
    if (Object.hasOwn(node, 'unit')) assert(node.type === 'integer' && typeof node.unit === 'string' && node.unit.length > 0);
  }
  if (node.op === 'compare') assert(['eq', 'ne', 'lt', 'lte', 'gt', 'gte'].includes(node.operator));
  const refs = [];
  const ref = value => {assert(isSafeSpaceId(value)); refs.push(value);};
  for (const key of referenceKeys) {
    if (Object.hasOwn(node, key) && !(node.op === 'literal' && key === 'value')) ref(node[key]);
  }
  if (node.op === 'and' || node.op === 'or') {
    assert(Array.isArray(node.args) && node.args.length >= 1 && node.args.length <= 16);
    node.args.forEach(ref);
  }
  for (const key of ['fields', 'key']) {
    if (!Object.hasOwn(node, key)) continue;
    assert(plain(node[key]));
    const entries = Object.entries(node[key]);
    assert(entries.length >= 1 && entries.length <= 16);
    for (const [fieldId, value] of entries) {assert(isSafeSpaceId(fieldId)); ref(value);}
  }
  return refs;
}

// This observer supports scalar additions and list(record) additions with no
// initial records. Nonempty query operations or list defaults are deliberately
// outside its independently checked subset and retain the original feedback.
function inspectField(field) {
  assert(closed(field, ['id', 'type'], ['name', 'unit', 'default', 'minimum', 'sourceIds', 'element']));
  assert(isSafeSpaceId(field.id) && ['integer', 'bool', 'text', 'list'].includes(field.type));
  if (Object.hasOwn(field, 'name')) assert(text(field.name, 80));
  if (Object.hasOwn(field, 'unit')) assert(field.type === 'integer' && text(field.unit, 40));
  if (Object.hasOwn(field, 'minimum')) assert(field.type === 'integer' && integer(field.minimum));
  if (Object.hasOwn(field, 'sourceIds')) assert(ids(field.sourceIds, 8));
  if (field.type === 'list') {
    assert(closed(field.element, ['fields']) && Array.isArray(field.element.fields)
      && field.element.fields.length >= 1 && field.element.fields.length <= 12);
    const seen = new Set();
    for (const element of field.element.fields) {
      assert(closed(element, ['id', 'type'], ['name', 'unit']) && isSafeSpaceId(element.id)
        && !seen.has(element.id) && ['integer', 'bool', 'text'].includes(element.type));
      seen.add(element.id);
      if (Object.hasOwn(element, 'name')) assert(text(element.name, 80));
      if (Object.hasOwn(element, 'unit')) assert(element.type === 'integer' && text(element.unit, 40));
    }
  } else assert(!Object.hasOwn(field, 'element'));
  if (Object.hasOwn(field, 'default')) {
    assert(field.type === 'integer' ? integer(field.default) : field.type === 'bool' ? typeof field.default === 'boolean'
      : field.type === 'text' ? typeof field.default === 'string' && Array.from(field.default).length <= 2000
        : Array.isArray(field.default) && field.default.length === 0);
  }
}

function inspectOperations(patch) {
  assert(patch.queryReplacements.length === 0 && patch.newQueries.length === 0 && patch.entityFieldAdditions.length <= 32);
  let operations = patch.actionUpdates.length;
  const targets = new Set(), addedFields = new Set(), roots = [];
  const target = id => {assert(isSafeSpaceId(id) && !targets.has(id)); targets.add(id);};
  for (const update of patch.actionUpdates) {
    assert(closed(update, ['actionId'], ['guard', 'effects'])
      && (Object.hasOwn(update, 'guard') || Object.hasOwn(update, 'effects')));
    target(update.actionId);
    if (Object.hasOwn(update, 'guard') && update.guard !== null) {assert(isSafeSpaceId(update.guard)); roots.push(update.guard);}
    if (Object.hasOwn(update, 'effects')) {
      assert(Array.isArray(update.effects) && update.effects.length >= 1 && update.effects.length <= 12);
      const fields = new Set();
      for (const effect of update.effects) {
        assert(closed(effect, ['fieldId', 'expr']) && isSafeSpaceId(effect.fieldId) && isSafeSpaceId(effect.expr)
          && !fields.has(effect.fieldId));
        fields.add(effect.fieldId); roots.push(effect.expr);
      }
    }
  }
  for (const addition of patch.entityFieldAdditions) {
    assert(closed(addition, ['entityId', 'fields']) && Array.isArray(addition.fields) && addition.fields.length >= 1);
    target(addition.entityId);
    operations += addition.fields.length;
    assert(operations <= 32);
    for (const field of addition.fields) {inspectField(field); assert(!addedFields.has(field.id)); addedFields.add(field.id);}
  }
  assert(operations >= 1 && operations <= 32);
  return roots;
}

function unusedPaths(patch) {
  const edges = new Map();
  for (const node of patch.nodes) {
    const refs = inspectNode(node);
    assert(!edges.has(node.id)); edges.set(node.id, refs);
  }
  const roots = inspectOperations(patch);
  for (const id of [...roots, ...[...edges.values()].flat()]) assert(edges.has(id));
  const active = new Set(), sizes = new Map();
  function measure(id) {
    assert(!active.has(id));
    if (sizes.has(id)) return sizes.get(id);
    active.add(id);
    let count = 1, depth = 0;
    for (const child of edges.get(id)) {
      const size = measure(child);
      count += size.count; depth = Math.max(depth, size.depth + 1);
      assert(count <= limits.expressionNodes && depth <= limits.depth);
    }
    active.delete(id);
    const size = {count, depth}; sizes.set(id, size); return size;
  }
  for (const id of edges.keys()) measure(id);
  let expanded = 0;
  const used = new Set();
  function visit(id) {if (!used.has(id)) {used.add(id); edges.get(id).forEach(visit);}}
  for (const root of roots) {
    expanded += sizes.get(root).count;
    assert(expanded <= limits.expandedNodes); visit(root);
  }
  return patch.nodes.flatMap((node, index) => used.has(node.id) ? [] : [`/nodes/${index}`]);
}

/**
 * Offline evidence enrichment after the existing assembler has failed with the
 * exact unused-node diagnostic. `patch` is the unchanged original raw JSON text.
 * The explicit expected hash binds a caller witness; it does not independently
 * prove the original draft, ownership, native semantics, or retry eligibility.
 * Any uncertainty returns the original diagnostics, without stripping nodes,
 * rewriting content, truncating feedback, or changing native correction limits.
 */
export function collectLocalRepairFormatDiagnostics(args) {
  const original = args?.originalDiagnostics;
  try {
    assert(closed(args, ['patch', 'originalDiagnostics', 'expectedBaseDraftHash']));
    const {patch: content, expectedBaseDraftHash} = args;
    assert(typeof content === 'string' && content.length <= limits.contentChars
      && typeof expectedBaseDraftHash === 'string' && HASH_TEXT.test(expectedBaseDraftHash));
    assert(Array.isArray(original) && original.length >= 1 && original.length <= limits.nodes);
    const first = original[0], seen = new Set();
    for (const item of original) {
      assert(closed(item, ['code', 'path', 'message'], ['jobId']) && item.code === CODE && item.message === MESSAGE
        && typeof item.path === 'string' && /^\/nodes\/(?:0|[1-9]\d*)$/.test(item.path) && !seen.has(item.path));
      assert(Object.hasOwn(item, 'jobId') === Object.hasOwn(first, 'jobId'));
      if (Object.hasOwn(item, 'jobId')) assert(isSafeSpaceId(item.jobId) && item.jobId === first.jobId);
      seen.add(item.path);
    }
    // The existing coordinator denies status keys anywhere, including escaped
    // keys. Keep this observer inside that boundary even for otherwise safe IDs.
    for (const [token] of content.matchAll(/"(?:[^"\\]|\\.)*"\s*:/g)) {
      assert(JSON.parse(token.replace(/\s*:$/, '')) !== 'status');
    }
    const patch = parseStagedRepairFlatPatch(content);
    assert(closed(patch, ['schema', 'baseDraftHash', 'nodes', ...collections]) && patch.schema === STAGED_REPAIR_FLAT_PATCH_SCHEMA
      && patch.baseDraftHash === expectedBaseDraftHash && Array.isArray(patch.nodes) && patch.nodes.length <= limits.nodes
      && collections.every(key => Array.isArray(patch[key])));
    assert(canonicalize(patch).length <= limits.contentChars);
    const paths = unusedPaths(patch);
    assert(paths.length > 0 && first.path === paths[0]);
    let prior = -1;
    for (const item of original) {
      const index = paths.indexOf(item.path); assert(index > prior); prior = index;
    }
    const additions = paths.filter(path => !seen.has(path)).map(path => ({code: CODE, path, message: MESSAGE,
      ...(Object.hasOwn(first, 'jobId') ? {jobId: first.jobId} : {})}));
    return additions.length ? [...original, ...additions] : original;
  } catch {return original;}
}
