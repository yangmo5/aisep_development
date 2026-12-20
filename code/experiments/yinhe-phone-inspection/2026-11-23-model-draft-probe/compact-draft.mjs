export const COMPACT_VERSION = 'aisep-compact-draft/1';

const LIMITS = Object.freeze({inputChars: 120000, definitions: 128, depth: 80,
  jsonNodes: 50000, expressionNodes: 100000, outputChars: 2000000, recordColumns: 128});
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const safeId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/u.test(value)
  && !value.split(/[.:-]/u).some(part => RESERVED.has(part));
const pointer = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const fail = (code, path, message) => { throw Object.assign(new Error(message), {code, path}); };
const invalid = (path, message) => fail('COMPACT_INVALID', path, message);
const limit = (path, message) => fail('COMPACT_LIMIT_EXCEEDED', path, message);

/**
 * Expand an explicit compact expression DAG into the existing native draft.
 * Only action guards/effect expressions are expression positions. All other JSON
 * declarations are cloned unchanged and remain subject to native validation.
 * This function neither infers identifiers nor supplies business semantics.
 */
export function lowerCompactDraft(envelope) {
  let jsonNodes = 0;
  const activeJson = new Set();
  function inspect(value, at, depth) {
    if (++jsonNodes > LIMITS.jsonNodes || depth > LIMITS.depth + 20) limit(at, 'Compact JSON exceeds its structural budget.');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || Object.is(value, -0)) invalid(at, 'Only finite JSON numbers are supported.');
      return;
    }
    if (!plain(value) && !Array.isArray(value)) invalid(at, 'Only plain JSON values are supported.');
    if (activeJson.has(value)) invalid(at, 'Compact JSON must not contain object cycles.');
    activeJson.add(value);
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Object.getOwnPropertySymbols(value).length) invalid(at, 'JSON values must not have symbol properties.');
    if (Array.isArray(value)) {
      const keys = Object.keys(descriptors).filter(key => key !== 'length');
      if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) invalid(at, 'Arrays must be dense and have no extra properties.');
    }
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (Array.isArray(value) && key === 'length') continue;
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) invalid(`${at}/${pointer(key)}`, 'JSON properties must be enumerable data values.');
      if (RESERVED.has(key)) {
        fail(at === '/expressions' ? 'COMPACT_REFERENCE_INVALID' : 'COMPACT_INVALID', `${at}/${pointer(key)}`, 'Reserved property name.');
      }
      inspect(descriptor.value, `${at}/${pointer(key)}`, depth + 1);
    }
    activeJson.delete(value);
  }
  inspect(envelope, '', 0);
  if (JSON.stringify(envelope).length > LIMITS.inputChars) limit('', 'Compact JSON exceeds the input-character budget.');
  if (!plain(envelope) || Object.keys(envelope).length !== 3
      || !['schema', 'expressions', 'draft'].every(key => Object.hasOwn(envelope, key))
      || envelope.schema !== COMPACT_VERSION || !plain(envelope.expressions) || !plain(envelope.draft)) {
    invalid('', 'Expected exactly schema, expressions and draft in a compact envelope.');
  }
  if (envelope.draft.schema !== 'aisep-rdl-space-draft/1' || !Array.isArray(envelope.draft.actions)) {
    invalid('/draft', 'A native draft schema and actions array are required.');
  }
  const names = Object.keys(envelope.expressions);
  if (names.length > LIMITS.definitions) limit('/expressions', 'Too many compact expression definitions.');
  for (const name of names) if (!safeId(name)) fail('COMPACT_REFERENCE_INVALID', `/expressions/${pointer(name)}`, 'Expression definition name is unsafe.');
  let expanded = 0;
  function walk(tuple, at, depth, activeRefs) {
    if (++expanded > LIMITS.expressionNodes || depth > LIMITS.depth) limit(at, 'Expanded expressions exceed the node or depth budget.');
    if (!Array.isArray(tuple) || typeof tuple[0] !== 'string') invalid(at, 'An expression must be a tagged compact tuple.');
    const [op, ...args] = tuple;
    const arity = (minimum, maximum = minimum) => {
      if (args.length < minimum || args.length > maximum) invalid(at, `Operator ${op} has an invalid operand count.`);
    };
    const child = (value, index) => walk(value, `${at}/${index}`, depth + 1, activeRefs);
    const columnMap = (value, index) => {
      if (!plain(value) || !Object.keys(value).length) invalid(`${at}/${index}`, 'A nonempty column-expression map is required.');
      if (Object.keys(value).length > LIMITS.recordColumns) limit(`${at}/${index}`, 'Too many record columns.');
      const result = {};
      for (const [key, expression] of Object.entries(value)) {
        if (!safeId(key)) invalid(`${at}/${index}/${pointer(key)}`, 'Record column identifier is unsafe.');
        result[key] = walk(expression, `${at}/${index}/${pointer(key)}`, depth + 1, activeRefs);
      }
      return result;
    };
    if (op === 'ref') {
      arity(1);
      const name = args[0];
      if (!safeId(name)) fail('COMPACT_REFERENCE_INVALID', `${at}/1`, 'Expression reference name is unsafe.');
      if (!Object.hasOwn(envelope.expressions, name)) fail('COMPACT_REFERENCE_UNKNOWN', `${at}/1`, 'Expression reference is not defined.');
      if (activeRefs.has(name)) fail('COMPACT_REFERENCE_CYCLE', `${at}/1`, 'Expression references contain a cycle.');
      const next = new Set(activeRefs); next.add(name);
      return walk(envelope.expressions[name], `/expressions/${pointer(name)}`, depth + 1, next);
    }
    if (op === 'text' || op === 'bool' || op === 'integer') {
      arity(1, op === 'integer' ? 2 : 1);
      if (op === 'text' && typeof args[0] !== 'string' || op === 'bool' && typeof args[0] !== 'boolean'
          || op === 'integer' && (!Number.isSafeInteger(args[0]) || Object.is(args[0], -0))) invalid(`${at}/1`, 'Literal value has the wrong scalar type.');
      if (args.length === 2 && (typeof args[1] !== 'string' || !args[1].trim() || args[1].length > 80)) invalid(`${at}/2`, 'Integer unit must be nonempty text of at most 80 characters.');
      return {literal: {type: op, value: args[0], ...(args.length === 2 ? {unit: args[1]} : {})}};
    }
    if (op === 'input' || op === 'field') {
      arity(1);
      if (!safeId(args[0])) invalid(`${at}/1`, 'Expression identifier is unsafe.');
      return {[op]: args[0]};
    }
    if (['eq', 'ne', 'lt', 'lte', 'gt', 'gte'].includes(op)) {
      arity(2); return {compare: [op, child(args[0], 1), child(args[1], 2)]};
    }
    if (op === 'and' || op === 'or') {
      arity(1, 16); return {[op]: args.map((arg, index) => child(arg, index + 1))};
    }
    if (op === 'not') { arity(1); return {not: child(args[0], 1)}; }
    if (op === 'if') { arity(3); return {if: args.map((arg, index) => child(arg, index + 1))}; }
    if (op === 'hasKey') { arity(2); return {hasKey: {from: child(args[0], 1), key: columnMap(args[1], 2)}}; }
    if (op === 'appendRecord') { arity(1); return {appendRecord: columnMap(args[0], 1)}; }
    invalid(at, `Unknown compact expression operator ${op}.`);
  }
  // Validate unused definitions too; no malformed or cyclic branch is silently kept.
  for (const name of names) walk(envelope.expressions[name], `/expressions/${pointer(name)}`, 0, new Set([name]));
  const draft = JSON.parse(JSON.stringify(envelope.draft));
  for (const [index, action] of draft.actions.entries()) {
    const at = `/draft/actions/${index}`;
    if (!plain(action) || !Array.isArray(action.effects)) invalid(at, 'Each action requires an effects array.');
    if (Object.hasOwn(action, 'guard') && action.guard !== null) action.guard = walk(action.guard, `${at}/guard`, 0, new Set());
    for (const [effectIndex, effect] of action.effects.entries()) {
      if (!plain(effect) || !Object.hasOwn(effect, 'expr')) invalid(`${at}/effects/${effectIndex}`, 'Each effect requires an expression.');
      effect.expr = walk(effect.expr, `${at}/effects/${effectIndex}/expr`, 0, new Set());
    }
  }
  if (JSON.stringify(draft).length > LIMITS.outputChars) limit('/draft', 'Expanded draft exceeds the output-character budget.');
  return draft;
}
