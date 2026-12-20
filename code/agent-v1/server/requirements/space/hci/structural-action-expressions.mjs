import {inspectJSON, LIMITS, validateStructure} from '../../../dsl/schema.mjs';
import {modelSchemaV2} from '../../model.mjs';
import {expressionSchemaV2, valueLanguageValidationLimitsV2} from '../../value-language-v2.mjs';

const errorCode = 'EVOLUTION_MODEL_PROPOSAL_INVALID';
const maxDefinitions = 512;
const nativeLimits = valueLanguageValidationLimitsV2;
const actionSchema = modelSchemaV2.properties.actions.items;
const expressionRef = '#/$defs/expression';
const variants = new Map(expressionSchemaV2.oneOf.flatMap(schema => schema.properties.op.enum.map(op => [op, schema])));
const literal = variants.get('literal');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasRef = value => isObject(value) && Object.hasOwn(value, '$expr');
const pointer = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const jsonBytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

export const STRUCTURAL_ACTION_EXPRESSION_GUIDANCE = [
  'For an action, put expressionDefinitions beside id and value. Write each native expression once as a shallow object, with native child expressions replaced by exact {"$expr":n} references to earlier zero-based entries. Use up to 512 entries. With N definitions, the last valid index is N - 1. Check every reference from the guard, effects and notices against the finished definition array. Only definitions reached by the action are expanded.',
  'Example expressionDefinitions: [{"op":"field","id":"input.quantity"},{"op":"literal","valueType":{"kind":"integer","unit":"1"},"value":0},{"op":"compare","operator":"gt","left":{"$expr":0},"right":{"$expr":1}}]. In the complete action value use "guard":{"$expr":2}.',
  'Use the same reference form for effects[].value and notices[].condition or notices[].message. Keep nullable conditions null where appropriate. Keep value types, literal values and lexical variable names native and inline. Never put a reference in a field ID, type, or literal data.',
].join(' ');

function invalid(path, message) {
  throw Object.assign(new Error(message), {code: errorCode, path, diagnostics: [{code: errorCode, path, message}]});
}

/**
 * Deterministically reorder an acyclic action-local expression definition list so every
 * reference points backwards.
 *
 * Models legitimately emit a forward reference (a `list` that contains a `record` declared one
 * index later). The strict expander must keep rejecting that order for hand-written input, so
 * this pre-pass reorders only a provably acyclic graph and leaves everything else untouched.
 * Cycles, self references, out-of-range indices or a partial topological order return the input
 * unchanged so the existing validator still raises its exact diagnostic.
 */
export function reorderAcyclicActionExpressions(value, definitions = []) {
  if (!Array.isArray(definitions) || definitions.length === 0) return {value, definitions};
  const dependencies = definitions.map(() => new Set());
  let unsafe = false;
  const collect = (node, index) => {
    if (Array.isArray(node)) { for (const entry of node) collect(entry, index); return; }
    if (!isObject(node)) return;
    if (hasRef(node)) {
      const target = node.$expr;
      if (!Number.isSafeInteger(target) || target < 0 || target === index || target >= definitions.length) unsafe = true;
      else dependencies[index].add(target);
    }
    for (const [key, entry] of Object.entries(node)) if (key !== '$expr') collect(entry, index);
  };
  definitions.forEach((definition, index) => collect(definition, index));
  if (unsafe) return {value, definitions};

  // Stable Kahn order: ready nodes are consumed in ascending original index order.
  const remaining = new Set(definitions.map((_, index) => index));
  const order = [];
  while (remaining.size) {
    const ready = [...remaining].filter(index => [...dependencies[index]].every(target => !remaining.has(target)));
    if (!ready.length) return {value, definitions};
    const next = Math.min(...ready);
    order.push(next);
    remaining.delete(next);
  }
  if (order.length !== definitions.length || order.every((index, position) => index === position)) {
    return {value, definitions};
  }
  const oldToNew = new Map(order.map((oldIndex, newIndex) => [oldIndex, newIndex]));
  const rewrite = node => {
    if (Array.isArray(node)) return node.map(rewrite);
    if (!isObject(node)) return node;
    if (hasRef(node)) {
      if (Object.keys(node).length !== 1) return {...node};
      const mapped = oldToNew.get(node.$expr);
      return {$expr: mapped === undefined ? node.$expr : mapped};
    }
    const next = {};
    for (const [key, entry] of Object.entries(node)) next[key] = rewrite(entry);
    return next;
  };
  return {value: rewrite(value), definitions: order.map(index => rewrite(definitions[index]))};
}

/** Expand action-local references before the original native and scope checks run. */
export function expandStructuralActionExpressions(value, definitions = []) {
  if (!Array.isArray(definitions) || definitions.length > maxDefinitions) {
    invalid('/expressionDefinitions', `Give an array of at most ${maxDefinitions} native expressions.`);
  }
  const [invalidInput] = inspectJSON({value, expressionDefinitions: definitions});
  if (invalidInput) invalid(invalidInput.path, invalidInput.message);

  let bytes = 0;
  let objects = 0;

  // Charge the expanded tree as it is built, including each copy of a shared node.
  function charge(length, path) {
    bytes += length;
    if (bytes > LIMITS.jsonBytes) invalid(path, 'The expanded action exceeds the native JSON byte budget.');
  }

  function expression(node, schema, path, frame = {nodes: 0}, depth, definition) {
    if (hasRef(node)) {
      if (Object.keys(node).length !== 1) invalid(path, 'A reference object may contain only $expr.');
      const index = node.$expr;
      if (!Number.isSafeInteger(index) || index < 0 || Object.is(index, -0)) invalid(path, '$expr must be a nonnegative integer index.');
      if (index >= definitions.length) invalid(path, `$expr index ${index} is out of range for ${definitions.length} action-local definitions. Use a zero-based index smaller than the array length.`);
      if (definition !== undefined && index >= definition) {
        const targetOp = definitions[index]?.op;
        const target = variants.has(targetOp) ? `${index} (${targetOp})` : String(index);
        const start = Math.max(0, definition - 2);
        const previous = definitions.slice(start, definition).flatMap((entry, offset) =>
          variants.has(entry?.op) ? [`${start + offset}: ${entry.op}`] : []);
        const context = previous.length ? ` Prior entries: ${previous.join(', ')}.` : '';
        invalid(path, `Definition ${definition} (${definitions[definition].op}) references index ${target}. A definition may reference only an earlier expression index.${context} Rebuild the definitions in child-before-parent order, or use an inline native operand.`);
      }
      const entry = definitions[index];
      path = `/expressionDefinitions/${index}`;
      if (hasRef(entry)) invalid(path, 'A definition must be a native expression object. Reference aliases are prohibited.');
      return expandNode(entry, schema, path, frame, depth, index);
    }
    return expandNode(node, schema, path, frame, depth, definition);
  }

  function expandNode(node, schema, path, frame, depth, definition) {
    if (depth >= nativeLimits.depth) invalid(path, 'The expanded expression exceeds the native depth limit.');
    if (++frame.nodes > nativeLimits.nodes) invalid(path, 'The expanded expression exceeds the native node limit.');
    const variant = isObject(node) && variants.get(node.op);
    if (!variant) invalid(`${path}/op`, 'Use a registered native expression op.');
    if (schema === literal && variant !== literal) invalid(path, 'This native position requires a literal expression.');
    return copy(node, variant, path, frame, depth + 1, definition);
  }

  function visit(node, schema, path, frame, depth = 0, definition) {
    if (schema?.anyOf) schema = schema.anyOf.find(variant => (node === null) === (variant.type === 'null'));
    if (schema === literal || schema?.$ref === expressionRef || schema?.oneOf === expressionSchemaV2.oneOf) {
      return expression(node, schema, path, frame, depth, definition);
    }
    return copy(node, schema, path, frame, depth, definition);
  }

  function copy(node, schema, path, frame, depth, definition) {
    if (hasRef(node)) invalid(path, '$expr is allowed only in a native expression position.');
    if (!isObject(node) && !Array.isArray(node)) {
      charge(jsonBytes(node), path);
      return node;
    }
    if (++objects > LIMITS.objects) invalid(path, 'The expanded action exceeds the native JSON object budget.');
    if (Array.isArray(node)) {
      charge(2 + Math.max(0, node.length - 1), path);
      return node.map((item, index) => visit(item, schema?.items, `${path}/${index}`, frame, depth, definition));
    }
    const entries = Object.entries(node);
    charge(2 + Math.max(0, entries.length - 1), path);
    for (const key of schema?.required ?? []) {
      if (!Object.hasOwn(node, key)) invalid(`${path}/${pointer(key)}`, 'Required native field missing.');
    }
    return Object.fromEntries(entries.map(([key, item]) => {
      const childPath = `${path}/${pointer(key)}`;
      charge(jsonBytes(key) + 1, childPath);
      const declared = schema?.properties && Object.hasOwn(schema.properties, key);
      if (!declared && schema?.additionalProperties === false) invalid(childPath, 'Unknown native field.');
      const childSchema = declared ? schema.properties[key] : schema?.additionalProperties;
      return [key, visit(item, childSchema, childPath, frame, depth, definition)];
    }));
  }

  const result = visit(value, actionSchema, '/value');
  const [invalidNative] = validateStructure(result, actionSchema, '/value');
  if (invalidNative) invalid(invalidNative.path, invalidNative.message);
  return result;
}