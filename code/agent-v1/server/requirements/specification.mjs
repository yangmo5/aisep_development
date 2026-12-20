// Composed RDL specification container (`aisep-rdl-specification/1`), ADR-001.
//
// A composed specification has exactly eight top-level fields. The container keeps
// the `aisep-requirements-model/2` model verbatim (no `queries`, no new expression
// nodes are added to it), the four-field query module, the later module arrays
// (semantic plans, composed scenarios, presentation bindings, quality contracts),
// and a provenance ledger. Cross-module symbol identity is checked here; the
// deep closed schema of each later module is owned by its own task/module
// (T03/T05/T09/T11) and is only envelope-checked at this stage.
//
// `valid` means "statically legal" only. It does not mean sources/scenarios/reviews
// are ready, and it never writes back historical approvals or runs.
import {diagnostic, inspectJSON, inspectNativeDocumentJSON, validateStructure, ID_PATTERN} from '../dsl/schema.mjs';
import {modelSchemaV2, validateRequirementModel, compileRequirementModel} from './model.mjs';
import {compileQueryModule} from './query-module.mjs';
import {simulateRequirementSpecification, SCENARIO_V2_SCHEMA} from './scenario-v2.mjs';
import {
  SPECIFICATION_SCHEMA, IDENTITY_SCHEMA, PROVENANCE_SCHEMA, QUERY_MODULE_SCHEMA,
  EXPRESSION_VERSION, HASH_ALGORITHM, MODEL_SCHEMA, IMPLEMENTATION_SCHEMA,
  buildSpecIdentity, computeImplementationManifest, computeSpecificationHashes,
  computeQueryModuleHash, canonicalHash, stripDisplay,
} from './identity.mjs';

export {SPECIFICATION_SCHEMA, IDENTITY_SCHEMA, EXPRESSION_VERSION, HASH_ALGORITHM, SCENARIO_V2_SCHEMA};

export const SEMANTIC_PLAN_SCHEMA = 'aisep-rdl-semantic-plan/1';
export const PRESENTATION_BINDING_SCHEMA = 'aisep-rdl-presentation-binding/1';
export const QUALITY_MEASUREMENT_SCHEMA = 'aisep-rdl-quality-measurement/1';
export const SPECIFICATION_MANIFEST_SCHEMA = 'aisep-rdl-specification-manifest/1';
export const SYMBOL_INDEX_SCHEMA = 'aisep-rdl-symbol-index/1';

const SPECIFICATION_FIELDS = Object.freeze([
  'schema', 'model', 'queryModule', 'semanticPlans', 'scenarios',
  'presentationBindings', 'qualityMeasurements', 'provenance',
]);
export const SPECIFICATION_TOP_LEVEL_FIELDS = SPECIFICATION_FIELDS;

// Closed JSON schema primitives, matching the style of server/dsl/schema.mjs.
const string = {type: 'string', minLength: 1, pattern: '\\S'};
const id = {type: 'string', pattern: ID_PATTERN};
const array = items => ({type: 'array', items});
const ids = {type: 'array', items: id, uniqueItems: true};
// `anyOf` would replace precise child diagnostics with one generic failure, so
// nullable object fields use a JSON type union instead.
const nullableObject = schema => ({...schema, type: [...[].concat(schema.type ?? 'object'), 'null']});
const closed = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter(key => !optional.includes(key)),
  additionalProperties: false,
});

// Query module keeps the original four-field contract; query field set follows
// paper/dsl-design-2026-11-16/QUERY-CONTRACT.md §1. Deep expression/type checking
// belongs to T04 (query-module.mjs); this container only closes the field set and
// resolves identity references.
const querySchema = closed({
  id,
  name: string,
  sourceRefs: ids,
  inputFields: array({type: 'object'}),
  allowedRoles: ids,
  source: {type: 'object'},
  rowVariable: id,
  visibility: {type: 'object'},
  predicate: {type: 'object'},
  projection: {type: 'object'},
  resultType: {type: 'object'},
  orderBy: array({type: 'object'}),
  window: {type: 'object'},
  businessKey: closed({scope: id, columns: {...ids, minItems: 1, maxItems: 8}}),
}, ['businessKey']);
const queryModuleSchema = closed({
  schema: {enum: [QUERY_MODULE_SCHEMA]},
  id,
  imports: closed({
    modelId: id,
    schema: {enum: [MODEL_SCHEMA]},
  }),
  queries: {...array(querySchema), minItems: 1},
});

const provenanceEntry = closed({id});
const provenanceSchema = closed({
  schema: {enum: [PROVENANCE_SCHEMA]},
  obligations: nullableObject({type: 'object'}),
  interpretations: array(provenanceEntry),
  sourceRelations: array(provenanceEntry),
});

/** Closed schema for the eight-field composition container. */
export const requirementSpecificationSchema = {
  type: 'object',
  properties: {
    schema: {enum: [SPECIFICATION_SCHEMA]},
    model: modelSchemaV2,
    queryModule: nullableObject(queryModuleSchema),
    semanticPlans: {type: 'array'},
    scenarios: {type: 'array'},
    presentationBindings: {type: 'array'},
    qualityMeasurements: {type: 'array'},
    provenance: provenanceSchema,
  },
  required: [...SPECIFICATION_FIELDS],
  additionalProperties: false,
};

const MODULE_CONTRACTS = Object.freeze([
  {field: 'semanticPlans', kind: 'semantic-plan', schema: SEMANTIC_PLAN_SCHEMA, idField: 'id'},
  {field: 'scenarios', kind: 'scenario-v2', schema: SCENARIO_V2_SCHEMA, idField: 'id'},
  {field: 'presentationBindings', kind: 'presentation-binding', schema: PRESENTATION_BINDING_SCHEMA, idField: 'id'},
  {field: 'qualityMeasurements', kind: 'quality-measurement', schema: QUALITY_MEASUREMENT_SCHEMA, idField: 'idOrQualityId'},
]);

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const issue = (code, objectId, path, message) => diagnostic(code, objectId || '', path || '', message);
const errorDiagnostics = diagnostics => diagnostics.filter(item => item.severity !== 'info' && item.severity !== 'warning');

function dedupe(diagnostics) {
  const seen = new Set();
  const out = [];
  for (const item of diagnostics) {
    const key = JSON.stringify([item.code, item.objectId ?? '', item.path ?? '', item.message ?? '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

const MODULE_ID = (entry, contract) => (contract.idField === 'idOrQualityId' ? entry?.id ?? entry?.qualityId : entry?.id);

// ---------------------------------------------------------------------------
// Symbol collection: every referenceable identity across all modules.
// Record-local keys (valueType.record fields) are deliberately not symbols.
// ---------------------------------------------------------------------------
function modelSymbols(model) {
  const symbols = [];
  if (!plainObject(model)) return symbols;
  const push = (entry, kind, path) => {
    if (plainObject(entry) && typeof entry.id === 'string') symbols.push({id: entry.id, kind, module: 'model', path});
  };
  (model.sources ?? []).forEach((entry, index) => push(entry, 'source', `/model/sources/${index}`));
  for (const [collection, items] of Object.entries(model)) {
    if (!Array.isArray(items) || collection === 'sources') continue;
    items.forEach((entry, index) => {
      push(entry, collection, `/model/${collection}/${index}`);
      if (!plainObject(entry)) return;
      for (const nested of ['fields', 'inputFields', 'steps']) {
        if (!Array.isArray(entry[nested])) continue;
        entry[nested].forEach((child, childIndex) => push(child, `${collection}.${nested}`, `/model/${collection}/${index}/${nested}/${childIndex}`));
      }
    });
  }
  return symbols;
}

function queryModuleSymbols(queryModule) {
  const symbols = [];
  if (!plainObject(queryModule)) return symbols;
  if (typeof queryModule.id === 'string') symbols.push({id: queryModule.id, kind: 'query-module', module: 'queryModule', path: '/queryModule'});
  (Array.isArray(queryModule.queries) ? queryModule.queries : []).forEach((query, index) => {
    if (!plainObject(query)) return;
    if (typeof query.id === 'string') symbols.push({id: query.id, kind: 'query', module: 'queryModule', path: `/queryModule/queries/${index}`});
    (Array.isArray(query.inputFields) ? query.inputFields : []).forEach((field, fieldIndex) => {
      const fieldId = typeof field === 'string' ? field : field?.id;
      if (typeof fieldId === 'string') symbols.push({id: fieldId, kind: 'query-input-field', module: 'queryModule', path: `/queryModule/queries/${index}/inputFields/${fieldIndex}`});
    });
  });
  return symbols;
}

function moduleSymbols(specification) {
  const symbols = [];
  for (const contract of MODULE_CONTRACTS) {
    const list = specification?.[contract.field];
    if (!Array.isArray(list)) continue;
    list.forEach((entry, index) => {
      if (!plainObject(entry)) return;
      // Module schema mismatches are reported once by semanticDiagnostics.
      const entryId = MODULE_ID(entry, contract);
      if (typeof entryId === 'string') symbols.push({id: entryId, kind: contract.kind, module: contract.field, path: `/${contract.field}/${index}`});
      if (contract.field === 'scenarios' && Array.isArray(entry.steps)) {
        entry.steps.forEach((step, stepIndex) => {
          if (plainObject(step) && typeof step.id === 'string') symbols.push({id: step.id, kind: 'scenario-step', module: contract.field, path: `/${contract.field}/${index}/steps/${stepIndex}`});
        });
      }
    });
  }
  const provenance = specification?.provenance;
  if (plainObject(provenance)) {
    const obligations = provenance.obligations;
    if (plainObject(obligations)) {
      if (typeof obligations.id === 'string') symbols.push({id: obligations.id, kind: 'obligation-ledger', module: 'provenance', path: '/provenance/obligations'});
      for (const key of ['items', 'obligations']) {
        if (!Array.isArray(obligations[key])) continue;
        obligations[key].forEach((entry, index) => {
          if (plainObject(entry) && typeof entry.id === 'string') symbols.push({id: entry.id, kind: 'obligation', module: 'provenance', path: `/provenance/obligations/${key}/${index}`});
        });
      }
    }
    for (const [key, kind] of [['interpretations', 'interpretation'], ['sourceRelations', 'source-relation']]) {
      if (!Array.isArray(provenance[key])) continue;
      provenance[key].forEach((entry, index) => {
        if (plainObject(entry) && typeof entry.id === 'string') symbols.push({id: entry.id, kind, module: 'provenance', path: `/provenance/${key}/${index}`});
      });
    }
  }
  return symbols;
}

function symbolIndex(entries) {
  const sorted = [...entries].filter(entry => typeof entry.id === 'string').sort((left, right) => {
    if (left.id !== right.id) return left.id < right.id ? -1 : 1;
    if (left.module !== right.module) return left.module < right.module ? -1 : 1;
    return left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
  });
  return {schema: SYMBOL_INDEX_SCHEMA, count: sorted.length, entries: sorted};
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
// T05 seam: when a query module is declared, run the T04 deep compiler and merge
// its diagnostics with the container's macro diagnostics. Both codes are kept:
// the container keeps its own EMPTY_QUERY_MODULE / QUERY_MODULE_MODEL_MISMATCH
// gates, and T04 contributes exact per-field / per-expression diagnostics.
function queryModuleDepthDiagnostics(specification) {
  const queryModule = specification?.queryModule;
  const model = specification?.model;
  if (!plainObject(queryModule) || !plainObject(model)) return [];
  let compiled;
  try {
    compiled = compileQueryModule(queryModule, {model});
  } catch (error) {
    return [issue('QUERY_MODULE_INVALID', queryModule.id ?? '', '/queryModule', `Deep query module compilation failed: ${String(error?.message ?? error)}`)];
  }
  if (compiled.valid) return [];
  return compiled.diagnostics.map(item => ({
    ...item,
    objectId: item.objectId || queryModule.id || '',
    path: `/queryModule${item.path ?? ''}`,
  }));
}

function semanticDiagnostics(specification) {
  const diagnostics = [];
  const model = specification.model;
  if (!plainObject(model)) return diagnostics;
  if (model.schema !== MODEL_SCHEMA) {
    diagnostics.push(issue('MODEL_SCHEMA_UNSUPPORTED', model.id, '/model/schema', `Composed specifications require ${MODEL_SCHEMA}; migrate older models explicitly instead of widening the old schema`));
  }
  // Keep using the frozen legacy validator for the model itself: the composed
  // container must not relax model/1 or model/2 rules.
  diagnostics.push(...validateRequirementModel(model).diagnostics);

  const queryModule = specification.queryModule;
  if (queryModule !== null && queryModule !== undefined && plainObject(queryModule)) {
    const queries = Array.isArray(queryModule.queries) ? queryModule.queries : [];
    if (queries.length === 0) diagnostics.push(issue('EMPTY_QUERY_MODULE', queryModule.id, '/queryModule/queries', 'A declared query module must declare at least one query; use queryModule:null when there is no query'));
    const queryIds = new Set();
    queries.forEach((query, index) => {
      if (!plainObject(query) || typeof query.id !== 'string') return;
      if (queryIds.has(query.id)) diagnostics.push(issue('DUPLICATE_ID', query.id, `/queryModule/queries/${index}/id`, `Query identity ${query.id} is not unique inside the query module`));
      queryIds.add(query.id);
    });
    if (plainObject(queryModule.imports)) {
      if (queryModule.imports.modelId !== model.id) {
        diagnostics.push(issue('QUERY_MODULE_MODEL_MISMATCH', queryModule.id, '/queryModule/imports/modelId', `Query module imports ${String(queryModule.imports.modelId)} but the composed model is ${String(model.id)}`));
      }
      if (queryModule.imports.schema !== model.schema) {
        diagnostics.push(issue('QUERY_MODULE_MODEL_MISMATCH', queryModule.id, '/queryModule/imports/schema', `Query module imports ${String(queryModule.imports.schema)} but the composed model schema is ${String(model.schema)}`));
      }
    }
    const sourceIds = new Set((Array.isArray(model.sources) ? model.sources : []).map(source => source?.id).filter(value => typeof value === 'string'));
    const roleIds = new Set((Array.isArray(model.roles) ? model.roles : []).map(role => role?.id).filter(value => typeof value === 'string'));
    queries.forEach((query, index) => {
      if (!plainObject(query)) return;
      for (const sourceId of Array.isArray(query.sourceRefs) ? query.sourceRefs : []) {
        if (!sourceIds.has(sourceId)) diagnostics.push(issue('SOURCE_UNKNOWN', typeof query.id === 'string' ? query.id : '', `/queryModule/queries/${index}/sourceRefs`, `Unknown source ${String(sourceId)}`));
      }
      for (const roleId of Array.isArray(query.allowedRoles) ? query.allowedRoles : []) {
        if (!roleIds.has(roleId)) diagnostics.push(issue('REFERENCE_UNKNOWN', typeof query.id === 'string' ? query.id : '', `/queryModule/queries/${index}/allowedRoles`, `Unknown role ${String(roleId)}`));
      }
    });
    // Deep query-module gate (T04): fields, expressions, types, orderBy and window.
    diagnostics.push(...queryModuleDepthDiagnostics(specification));
  }

  const provenance = specification.provenance;
  if (plainObject(provenance) && provenance.obligations !== null && provenance.obligations !== undefined && !plainObject(provenance.obligations)) {
    diagnostics.push(issue('SCHEMA_INVALID', '', '/provenance/obligations', 'The provenance obligation ledger must be an object snapshot or null'));
  }

  for (const contract of MODULE_CONTRACTS) {
    const list = specification[contract.field];
    if (!Array.isArray(list)) continue;
    list.forEach((entry, index) => {
      const path = `/${contract.field}/${index}`;
      if (!plainObject(entry)) {
        diagnostics.push(issue('SCHEMA_INVALID', '', path, `${contract.field} entries must be plain objects`));
        return;
      }
      if (entry.schema !== contract.schema) {
        diagnostics.push(issue('MODULE_SCHEMA_UNSUPPORTED', typeof entry.id === 'string' ? entry.id : '', `${path}/schema`, `Expected ${contract.schema} for ${contract.kind}; got ${String(entry.schema)}`));
      }
      const entryId = MODULE_ID(entry, contract);
      if (typeof entryId !== 'string' || !new RegExp(ID_PATTERN).test(entryId)) {
        diagnostics.push(issue('SCHEMA_INVALID', '', path, `${contract.field} entries require a stable ID`));
      }
    });
  }
  return diagnostics;
}

function duplicateSymbolDiagnostics(symbols) {
  const diagnostics = [];
  const seen = new Map();
  for (const symbol of symbols) {
    if (typeof symbol.id !== 'string') continue;
    const previous = seen.get(symbol.id);
    if (!previous) {
      seen.set(symbol.id, symbol);
      continue;
    }
    // Duplicates wholly inside the legacy model are already reported by
    // validateRequirementModel; do not double-report them here.
    if (previous.module === 'model' && symbol.module === 'model') continue;
    diagnostics.push(issue('DUPLICATE_ID', symbol.id, symbol.path, `ID ${symbol.id} is already used by ${previous.module} at ${previous.path}; referenceable IDs must be unique across modules`));
  }
  return diagnostics;
}

function structuralDiagnostics(specification) {
  const diagnostics = [];
  const json = specification?.schema === SPECIFICATION_SCHEMA && specification?.model?.schema === MODEL_SCHEMA
    ? inspectNativeDocumentJSON(specification) : inspectJSON(specification);
  if (json.length) return {diagnostics: json, jsonValid: false};
  diagnostics.push(...validateStructure(specification, requirementSpecificationSchema));
  return {diagnostics, jsonValid: true};
}

/** Static validation only: closed container, model contract, query identity, symbols. */
export function validateRequirementSpecification(specification) {
  const structural = structuralDiagnostics(specification);
  let diagnostics = [...structural.diagnostics];
  if (structural.jsonValid && plainObject(specification)) diagnostics.push(...semanticDiagnostics(specification));
  const symbolEntries = [
    ...modelSymbols(specification?.model),
    ...queryModuleSymbols(specification?.queryModule),
    ...moduleSymbols(specification),
  ];
  diagnostics.push(...duplicateSymbolDiagnostics(symbolEntries));
  diagnostics = dedupe(diagnostics);
  return {valid: errorDiagnostics(diagnostics).length === 0, diagnostics, symbolIndex: symbolIndex(symbolEntries)};
}

// ---------------------------------------------------------------------------
// Readiness (structural readiness only; execution/review/business acceptance are
// separate completion kinds and are never claimed here).
//
// T05: composed scenarios are executed by the versioned scenario executor. When a
// specification declares composed scenarios, their independent execution result
// supersedes the legacy model-scenario fixture gate (a pure-query specification has
// no model actions and must not be blocked by the old NO_ACTIONS gate). Without
// composed scenarios the historical model readiness contract is preserved verbatim.
// ---------------------------------------------------------------------------
function readinessFor(specification, valid, diagnostics, {identity = null} = {}) {
  const fallback = {
    specification: {ready: false, blockers: dedupe(errorDiagnostics(diagnostics))},
    simulation: {ready: false, blockers: dedupe(errorDiagnostics(diagnostics))},
  };
  if (!valid || !plainObject(specification) || !plainObject(specification.model)) return fallback;
  let compiled;
  try {
    compiled = compileRequirementModel(specification.model);
  } catch {
    return fallback;
  }
  if (!compiled.valid) return fallback;
  const specificationBlockers = [...compiled.readiness.specification.blockers];
  const scenarios = Array.isArray(specification.scenarios) ? specification.scenarios : [];
  let simulationReady;
  let simulationBlockers;
  if (scenarios.length) {
    simulationBlockers = [];
    let run = null;
    try {
      run = simulateRequirementSpecification(specification, identity ? {specIdentity: identity} : {});
    } catch (error) {
      simulationBlockers.push(issue('SCENARIO_EXECUTION_INVALID', '', '/scenarios', `Composed scenario execution failed: ${String(error?.message ?? error)}`));
    }
    if (run) {
      simulationBlockers.push(...errorDiagnostics(run.diagnostics));
      if (!run.passed) {
        const firstFailure = run.failures[0];
        simulationBlockers.push(issue('SCENARIO_EXECUTION_FAILED', firstFailure?.stepId ?? '', '/scenarios', `Composed scenarios did not pass (${run.blockedSteps} blocked step(s), ${run.failures.length} failed expectation(s)); blocked counterexamples cannot certify readiness`));
      }
      simulationReady = run.passed && simulationBlockers.length === 0;
    } else simulationReady = false;
  } else {
    simulationBlockers = [...compiled.readiness.simulation.blockers];
    simulationReady = compiled.readiness.simulation.ready;
  }
  return {
    specification: {ready: valid && compiled.readiness.specification.ready && specificationBlockers.length === 0, blockers: dedupe(specificationBlockers)},
    simulation: {ready: valid && simulationReady && simulationBlockers.length === 0, blockers: dedupe(simulationBlockers)},
  };
}

// ---------------------------------------------------------------------------
// Compilation
// ---------------------------------------------------------------------------
function buildManifest(specification, hashes, implementation) {
  const model = specification.model;
  const modules = Object.fromEntries(MODULE_CONTRACTS.map(contract => [contract.field, (Array.isArray(specification[contract.field]) ? specification[contract.field] : []).map((entry, index) => ({
    kind: contract.kind,
    id: MODULE_ID(entry, contract) ?? null,
    schema: entry?.schema ?? null,
    path: `/${contract.field}/${index}`,
    hash: canonicalHash(stripDisplay(entry)),
  }))]));
  const provenance = specification.provenance;
  return {
    schema: SPECIFICATION_MANIFEST_SCHEMA,
    specification: SPECIFICATION_SCHEMA,
    hashAlgorithm: HASH_ALGORITHM,
    expressionVersion: EXPRESSION_VERSION,
    model: {schema: model.schema, id: model.id, contentHash: canonicalHash(model), semanticHash: hashes.modelSemanticHash},
    queryModule: specification.queryModule
      ? {
        schema: specification.queryModule.schema,
        id: specification.queryModule.id,
        imports: specification.queryModule.imports,
        contentHash: hashes.queryModuleHash,
      }
      : null,
    modules,
    provenance: {
      schema: provenance.schema,
      obligations: provenance.obligations === null ? 'absent' : 'snapshot',
      interpretations: Array.isArray(provenance.interpretations) ? provenance.interpretations.length : 0,
      sourceRelations: Array.isArray(provenance.sourceRelations) ? provenance.sourceRelations.length : 0,
      hash: hashes.provenanceHash,
    },
    hashes: {...hashes},
    identity: buildSpecIdentity(hashes),
    implementation: {
      schema: implementation.schema,
      hash: implementation.hash,
      count: implementation.count,
      files: implementation.files,
    },
  };
}

/**
 * Compile a composed specification into static validity plus versioned identity.
 * Returns {valid, identity, manifest, symbolIndex, diagnostics, readiness}.
 *
 * T05: `valid` now includes the T04 deep query-module gate; the semantic
 * queryModuleHash is cross-checked against computeSpecificationHashes, and
 * readiness executes declared composed scenarios through the versioned scenario
 * executor instead of the T01 SCENARIO_EXECUTION_PENDING placeholder.
 */
export function compileRequirementSpecification(specification, options = {}) {
  const hashAlgorithm = options.hashAlgorithm ?? HASH_ALGORITHM;
  const hashDiagnostics = [];
  if (hashAlgorithm !== HASH_ALGORITHM) {
    hashDiagnostics.push(issue('HASH_ALGORITHM_VERSION_UNSUPPORTED', '', '', `Unsupported hash algorithm version ${String(hashAlgorithm)}; expected ${HASH_ALGORITHM}`));
  }
  const checked = validateRequirementSpecification(specification);
  const diagnostics = dedupe([...hashDiagnostics, ...checked.diagnostics]);
  let valid = errorDiagnostics(diagnostics).length === 0;
  let implementation = null;
  let hashes = null;
  let identity = null;
  if (valid) {
    implementation = options.implementationHash
      ? {schema: IMPLEMENTATION_SCHEMA, hash: options.implementationHash, count: null, files: []}
      : computeImplementationManifest(options.implementationRoot ? {root: options.implementationRoot} : {});
    hashes = computeSpecificationHashes(specification, {implementationHash: implementation.hash});
    // Single identity seam: the query module hash used by the deep compiler and by
    // computeSpecificationHashes must be the same semantic identity (ADR-001 §4).
    if (specification?.queryModule !== null && specification?.queryModule !== undefined
      && computeQueryModuleHash(specification.queryModule) !== hashes.queryModuleHash) {
      diagnostics.push(issue('QUERY_MODULE_HASH_MISMATCH', '', '/queryModule', 'The deep query module identity and computeSpecificationHashes disagree on queryModuleHash'));
      valid = errorDiagnostics(diagnostics).length === 0;
    } else identity = buildSpecIdentity(hashes);
  }
  const readiness = readinessFor(specification, valid, diagnostics, {identity});
  if (!valid) return {valid: false, identity: null, manifest: null, symbolIndex: checked.symbolIndex, diagnostics, readiness};
  return {valid: true, identity, manifest: buildManifest(specification, hashes, implementation), symbolIndex: checked.symbolIndex, diagnostics, readiness};
}

/** Convenience: the static validity verdict without computing identity/hashes. */
export const checkRequirementSpecification = specification => validateRequirementSpecification(specification).valid;
