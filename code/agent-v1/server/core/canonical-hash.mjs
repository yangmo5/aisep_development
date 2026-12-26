import { createHash } from 'node:crypto';

const MAX_CANONICAL_DEPTH = 256;

const invalid = (code, message) => {
  const error = new TypeError(`${code}: ${message}`);
  error.code = code;
  return error;
};
const plainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function canonicalString(value, depth) {
  if (depth > MAX_CANONICAL_DEPTH) throw invalid('RESOURCE_LIMIT', 'JSON nesting exceeds 256 levels');
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalid('SCHEMA_INVALID', 'Only finite numbers are valid JSON');
    if (Object.is(value, -0)) throw invalid('SCHEMA_INVALID', 'Negative zero is not canonical JSON');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw invalid('SCHEMA_INVALID', 'Only JSON values are accepted');
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) {
      throw invalid('SCHEMA_INVALID', 'Sparse arrays and extra array properties are not JSON');
    }
    return '[' + value.map((item) => canonicalString(item, depth + 1)).join(',') + ']';
  }
  if (!plainObject(value)) throw invalid('SCHEMA_INVALID', 'Only plain JSON objects are accepted');
  if (Object.getOwnPropertySymbols(value).length) throw invalid('SCHEMA_INVALID', 'Symbol keys are not JSON');
  const keys = Object.keys(value).sort(compareUnits);
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonicalString(value[key], depth + 1)).join(',') + '}';
}

export function canonicalize(value) {
  return canonicalString(value, 0);
}

export function canonicalHash(value) {
  return createHash('sha256').update(Buffer.from(canonicalize(value), 'utf8')).digest('hex');
}
