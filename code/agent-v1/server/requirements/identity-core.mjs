// Pure versioned RDL identity. The caller supplies the implementation pin; this
// portable module never discovers or reads repository files. Formulas retain
// aisep-rdl-c14n/1+sha256 and the existing six-field SpecIdentity contract.
import {createHash} from 'node:crypto';
import {diagnostic} from '../dsl/schema.mjs';
import {collectRequirementObjects} from './model.mjs';

// ---------------------------------------------------------------------------
// Versioned contract constants. Other modules import them from here so a language
// version bump is a single edit that also changes `implementationHash`.
// ---------------------------------------------------------------------------
export const SPECIFICATION_SCHEMA = 'aisep-rdl-specification/1';
export const IDENTITY_SCHEMA = 'aisep-rdl-identity/1';
export const IDENTITY_HASHES_SCHEMA = 'aisep-rdl-specification-hashes/1';
export const PROVENANCE_SCHEMA = 'aisep-rdl-provenance/1';
export const QUERY_MODULE_SCHEMA = 'aisep-rdl-query-module/1';
export const EXPRESSION_VERSION = 'aisep-rdl-query-expressions/1';
export const HASH_ALGORITHM = 'aisep-rdl-c14n/1+sha256';
export const IMPLEMENTATION_SCHEMA = 'aisep-rdl-implementation/1';
export const MODEL_SCHEMA = 'aisep-requirements-model/2';
export const HASH_TEXT = /^[0-9a-f]{64}$/;
export const MAX_CANONICAL_DEPTH = 256;

// Display-only keys: changing them must not change `modelSemanticHash`, but must
// change `presentationHash` (and therefore `specHash`). See ADR-001 §4.
const DISPLAY_KEYS = new Set(['name', 'title', 'label', 'presentation']);
// Model keys that belong to the provenance ledger instead of the semantic state.
const MODEL_PROVENANCE_KEYS = new Set(['sources', 'sourceRefs']);
const SEMANTIC_EXCLUDED_KEYS = new Set([...DISPLAY_KEYS, ...MODEL_PROVENANCE_KEYS]);


const invalid = (code, message) => {
  const error = new TypeError(`${code}: ${message}`);
  error.code = code;
  return error;
};
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const hex = value => typeof value === 'string' && HASH_TEXT.test(value);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const escapePointer = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');

// ---------------------------------------------------------------------------
// 1. canonicalHash: UTF-16 key order + UTF-8 SHA-256, JSON only.
// ---------------------------------------------------------------------------
function canonicalString(value, depth) {
  if (depth > MAX_CANONICAL_DEPTH) throw invalid('RESOURCE_LIMIT', 'JSON nesting exceeds 256 levels');
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalid('SCHEMA_INVALID', 'Only finite numbers are valid JSON');
    // JSON cannot distinguish -0 from 0; refusing it keeps the canonical form unambiguous.
    if (Object.is(value, -0)) throw invalid('SCHEMA_INVALID', 'Negative zero is not canonical JSON');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw invalid('SCHEMA_INVALID', 'Only JSON values are accepted');
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw invalid('SCHEMA_INVALID', 'Sparse arrays and extra array properties are not JSON');
    return '[' + value.map(item => canonicalString(item, depth + 1)).join(',') + ']';
  }
  if (!plainObject(value)) throw invalid('SCHEMA_INVALID', 'Only plain JSON objects are accepted');
  if (Object.getOwnPropertySymbols(value).length) throw invalid('SCHEMA_INVALID', 'Symbol keys are not JSON');
  const keys = Object.keys(value).sort(compareUnits);
  return '{' + keys.map(key => JSON.stringify(key) + ':' + canonicalString(value[key], depth + 1)).join(',') + '}';
}

/** Canonical JSON text: object keys sorted by UTF-16 code unit order, arrays preserved. */
export function canonicalize(value) {
  return canonicalString(value, 0);
}

/** SHA-256 of the UTF-8 canonical JSON text. */
export function canonicalHash(value) {
  return sha256(Buffer.from(canonicalize(value), 'utf8'));
}

// ---------------------------------------------------------------------------
// 2. Semantic / presentation / provenance projections.
// ---------------------------------------------------------------------------
function stripKeys(value, excluded, depth = 0) {
  if (depth > MAX_CANONICAL_DEPTH) throw invalid('RESOURCE_LIMIT', 'JSON nesting exceeds 256 levels');
  if (Array.isArray(value)) return value.map(item => stripKeys(item, excluded, depth + 1));
  if (!plainObject(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (excluded.has(key)) continue;
    out[key] = stripKeys(item, excluded, depth + 1);
  }
  return out;
}

/** Remove display-only keys (name/title/label/presentation) from a JSON value. */
export function stripDisplay(value) {
  return stripKeys(value, DISPLAY_KEYS);
}

function collectDisplay(value, out, pointer, depth) {
  if (depth > MAX_CANONICAL_DEPTH) throw invalid('RESOURCE_LIMIT', 'JSON nesting exceeds 256 levels');
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectDisplay(item, out, `${pointer}/${index}`, depth + 1));
    return out;
  }
  if (!plainObject(value)) return out;
  for (const [key, item] of Object.entries(value)) {
    const next = `${pointer}/${escapePointer(key)}`;
    if (DISPLAY_KEYS.has(key)) out.push({path: next, value: item});
    else collectDisplay(item, out, next, depth + 1);
  }
  return out;
}

/** Deterministic path-ordered display entries; used only by presentationHash. */
export function collectDisplayEntries(value) {
  return collectDisplay(value, [], '', 0).sort((left, right) => compareUnits(left.path, right.path));
}

function modelSourceReferences(model) {
  try {
    return collectRequirementObjects(model);
  } catch {
    return [];
  }
}

/** New semantic projection: state types, roles/policies, expressions, observations. */
export function semanticModelProjection(model) {
  return stripKeys(model, SEMANTIC_EXCLUDED_KEYS);
}

/** Display names, titles, presentation object and presentation bindings. */
export function modelPresentationProjection(model) {
  return {display: collectDisplayEntries(model)};
}

/** Raw sources, per-object source references, provenance ledger and semantic plans. */
export function provenanceProjection(specification) {
  return {
    sources: specification?.model?.sources ?? [],
    objectSourceRefs: modelSourceReferences(specification?.model),
    provenance: specification?.provenance ?? null,
    semanticPlans: stripDisplay(specification?.semanticPlans ?? []),
  };
}

export const computeModelSemanticHash = model => canonicalHash(semanticModelProjection(model));
export const computeQueryModuleHash = module => (module === null || module === undefined ? null : canonicalHash(stripDisplay(module)));

export function computePresentationHash(specification) {
  const queryModule = specification?.queryModule ?? null;
  return canonicalHash({
    model: modelPresentationProjection(specification?.model),
    queryModuleDisplay: queryModule === null ? null : collectDisplayEntries(queryModule),
    scenarioDisplay: collectDisplayEntries(specification?.scenarios ?? []),
    planDisplay: collectDisplayEntries(specification?.semanticPlans ?? []),
    presentationBindings: specification?.presentationBindings ?? [],
  });
}

export const computeProvenanceHash = specification => canonicalHash(provenanceProjection(specification));


// ---------------------------------------------------------------------------
// 4. Specification hashes and the six-field SpecIdentity.
// ---------------------------------------------------------------------------
function specificationHashes(specification, implementationHash) {
  const hashes = {
    schema: IDENTITY_HASHES_SCHEMA,
    hashAlgorithm: HASH_ALGORITHM,
    expressionVersion: EXPRESSION_VERSION,
    modelSemanticHash: computeModelSemanticHash(specification?.model),
    presentationHash: computePresentationHash(specification),
    provenanceHash: computeProvenanceHash(specification),
    queryModuleHash: computeQueryModuleHash(specification?.queryModule ?? null),
    scenariosHash: canonicalHash(stripDisplay(specification?.scenarios ?? [])),
    qualityMeasurementsHash: canonicalHash(stripDisplay(specification?.qualityMeasurements ?? [])),
    implementationHash,
  };
  hashes.specHash = canonicalHash({
    schema: SPECIFICATION_SCHEMA,
    identitySchema: IDENTITY_SCHEMA,
    hashAlgorithm: HASH_ALGORITHM,
    expressionVersion: hashes.expressionVersion,
    modelSemanticHash: hashes.modelSemanticHash,
    presentationHash: hashes.presentationHash,
    provenanceHash: hashes.provenanceHash,
    queryModuleHash: hashes.queryModuleHash,
    scenariosHash: hashes.scenariosHash,
    qualityMeasurementsHash: hashes.qualityMeasurementsHash,
    implementationHash: hashes.implementationHash,
  });
  return hashes;
}


/** Compute the existing specification identity against one explicit implementation pin. */
export function computeSpecificationHashesForImplementation(specification, implementationHash) {
  if (!hex(implementationHash)) throw invalid('IMPLEMENTATION_HASH_INVALID', 'A lowercase SHA-256 implementation hash is required');
  return specificationHashes(specification ?? {}, implementationHash);
}

/** SpecIdentity is fixed to exactly six fields (ADR-001 §6). */
export const buildSpecIdentity = hashes => ({
  schema: IDENTITY_SCHEMA,
  specHash: hashes.specHash,
  modelSemanticHash: hashes.modelSemanticHash,
  queryModuleHash: hashes.queryModuleHash ?? null,
  expressionVersion: hashes.expressionVersion,
  implementationHash: hashes.implementationHash,
});

const SPEC_IDENTITY_FIELDS = Object.freeze(['schema', 'specHash', 'modelSemanticHash', 'queryModuleHash', 'expressionVersion', 'implementationHash']);

/** Closed validation of a serialized SpecIdentity (used by consumers/reviews). */
export function validateSpecIdentity(identity) {
  const diagnostics = [];
  const add = (code, path, message) => diagnostics.push(diagnostic(code, '', path, message));
  if (!plainObject(identity)) {
    add('SPEC_IDENTITY_INVALID', '', 'SpecIdentity must be a plain JSON object');
    return {valid: false, diagnostics};
  }
  for (const field of SPEC_IDENTITY_FIELDS) if (!Object.hasOwn(identity, field)) add('SPEC_IDENTITY_FIELD_MISSING', `/${field}`, `SpecIdentity requires ${field}`);
  for (const field of Object.keys(identity)) if (!SPEC_IDENTITY_FIELDS.includes(field)) add('SPEC_IDENTITY_UNKNOWN_FIELD', `/${field}`, `SpecIdentity is closed; unknown field ${field}`);
  if (identity.schema !== IDENTITY_SCHEMA) add('SPEC_IDENTITY_SCHEMA_UNSUPPORTED', '/schema', `Unsupported identity schema ${String(identity.schema)}; expected ${IDENTITY_SCHEMA}`);
  for (const field of ['specHash', 'modelSemanticHash', 'implementationHash']) if (!hex(identity[field])) add('SPEC_IDENTITY_HASH_INVALID', `/${field}`, `${field} must be a lowercase SHA-256 digest`);
  if (identity.queryModuleHash !== null && !hex(identity.queryModuleHash)) add('SPEC_IDENTITY_HASH_INVALID', '/queryModuleHash', 'queryModuleHash must be null or a lowercase SHA-256 digest');
  if (identity.expressionVersion !== EXPRESSION_VERSION) add('EXPRESSION_VERSION_UNSUPPORTED', '/expressionVersion', `Unsupported query expression version ${String(identity.expressionVersion)}; expected ${EXPRESSION_VERSION}`);
  return {valid: diagnostics.length === 0, diagnostics};
}

export const isSpecIdentity = identity => validateSpecIdentity(identity).valid;
