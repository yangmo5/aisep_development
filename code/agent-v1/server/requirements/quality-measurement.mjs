// Quality measurement contracts for the composed RDL specification (T11).
//
// `aisep-rdl-quality-measurement/1` is the versioned extension the design asks
// for (DESIGN §5.5; plan §2.1/T11): the old `model.qualities[]` structure keeps
// its frozen `target`/`verification` shape and is never rewritten, while the
// measurable commitment is carried by this contract:
//
//   qualityId / metric / operator / target / unit
//   workload / setup / procedure          <- measurement conditions
//   environmentEvidence / sourceRefs      <- provenance + verification inputs
//   status                                <- derived from evidence, never declared
//
// Identity is deliberately partitioned:
//   * semantic identity: schema/id/qualityId/metric/operator/target/unit/
//     workload/setup/procedure (a changed threshold or unit MUST change it);
//   * provenance identity: sourceRefs (raw immutable sources);
//   * verification identity: environmentEvidence + derived status.
// All hashes use T01's `aisep-rdl-c14n/1+sha256` (`canonicalHash`) so the new
// contract joins the composed-specification identity instead of inventing a
// second canonicalization algorithm.
//
// Status honesty rules:
//   * without real implementation measurements the only admissible status is
//     `pending_implementation_validation`;
//   * `implementation_validated` / `implementation_failed` are derived only from
//     caller-supplied verified measurement records (trusted execution/evidence
//     feed owned by T05/T13). A contract cannot certify itself by carrying
//     `"status":"implementation_validated"` or a hand-written "we measured it"
//     evidence entry; both are rejected with diagnostics.
//   * `implementation_validated` never means business acceptance, and no
//     scenario/DSL pass is upgraded into a real performance/reliability pass.
//
// `valid` only means the contract is structurally closed and every reference
// resolves. `complete` additionally requires the measurement conditions
// (workload/setup/procedure) and that every declared quality has a contract.
import {diagnostic, inspectJSON, validateStructure, ID_PATTERN} from '../dsl/schema.mjs';
import {canonicalHash} from './identity.mjs';
import {collectRequirementObjects} from './model.mjs';

export const QUALITY_MEASUREMENT_SCHEMA = 'aisep-rdl-quality-measurement/1';
export const QUALITY_MEASUREMENT_IDENTITY_SCHEMA = 'aisep-rdl-quality-measurement-identity/1';
export const QUALITY_MEASUREMENT_CONTRACT_SCHEMA = 'aisep-rdl-quality-measurement-contract/1';
export const QUALITY_MEASUREMENT_CONTRACT_IDENTITY_SCHEMA = 'aisep-rdl-quality-measurement-contract-identity/1';

export const PENDING_IMPLEMENTATION_VALIDATION = 'pending_implementation_validation';
export const IMPLEMENTATION_VALIDATED = 'implementation_validated';
export const IMPLEMENTATION_FAILED = 'implementation_failed';
export const QUALITY_MEASUREMENT_STATUSES = Object.freeze([
  PENDING_IMPLEMENTATION_VALIDATION,
  IMPLEMENTATION_VALIDATED,
  IMPLEMENTATION_FAILED,
]);
// Statuses a static contract may carry when no trusted measurement feed exists.
export const OFFLINE_STATUSES = Object.freeze([PENDING_IMPLEMENTATION_VALIDATION]);
export const QUALITY_OPERATORS = Object.freeze(['eq', 'lt', 'lte', 'gt', 'gte']);
export const ENVIRONMENT_EVIDENCE_KINDS = Object.freeze(['declared-environment', 'verification-record']);
export const MEASUREMENT_FIELDS = Object.freeze([
  'schema', 'id', 'qualityId', 'metric', 'operator', 'target', 'unit',
  'workload', 'setup', 'procedure', 'environmentEvidence', 'sourceRefs', 'status',
]);
// Fields whose values are the measurable commitment (semantic identity).
export const SEMANTIC_FIELDS = Object.freeze(['schema', 'id', 'qualityId', 'metric', 'operator', 'target', 'unit', 'workload', 'setup', 'procedure']);
// Fields that are provenance only (never semantic identity).
export const PROVENANCE_FIELDS = Object.freeze(['sourceRefs']);
// Fields that are verification identity (evidence + derived status).
export const VERIFICATION_FIELDS = Object.freeze(['environmentEvidence', 'status']);
export const MAX_QUALITY_MEASUREMENTS = 64;
export const MAX_ENVIRONMENT_EVIDENCE = 16;

const string = {type: 'string', minLength: 1, pattern: '\\S'};
const id = {type: 'string', pattern: ID_PATTERN};
const nullableString = {type: ['string', 'null'], minLength: 1, pattern: '\\S'};
const closed = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter(key => !optional.includes(key)),
  additionalProperties: false,
});

const environmentEvidenceSchema = closed({
  id,
  kind: {enum: [...ENVIRONMENT_EVIDENCE_KINDS]},
  sourceId: id,
  text: string,
  synthetic: {type: 'boolean'},
  // Verification records must reference a trusted measurement record; the
  // reference is checked against the caller-supplied verified feed.
  verificationId: {type: ['string', 'null'], pattern: ID_PATTERN},
});

/** Closed schema for one quality measurement contract. */
export const qualityMeasurementSchema = closed({
  schema: {enum: [QUALITY_MEASUREMENT_SCHEMA]},
  id,
  qualityId: id,
  metric: string,
  operator: {enum: [...QUALITY_OPERATORS]},
  target: {type: 'integer'},
  unit: string,
  workload: nullableString,
  setup: nullableString,
  procedure: nullableString,
  environmentEvidence: {type: 'array', items: environmentEvidenceSchema, maxItems: MAX_ENVIRONMENT_EVIDENCE},
  sourceRefs: {type: 'array', items: id, uniqueItems: true},
  status: {enum: [...QUALITY_MEASUREMENT_STATUSES]},
});
export const qualityMeasurementsSchema = {type: 'array', items: qualityMeasurementSchema, maxItems: MAX_QUALITY_MEASUREMENTS};

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const array = value => (Array.isArray(value) ? value : []);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const issue = (code, objectId, path, message, details = {}) => ({
  ...diagnostic(code, objectId, path, message),
  ...details,
});
function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = JSON.stringify([item.code, item.objectId ?? '', item.path ?? '', item.message ?? '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
const errorDiagnostics = diagnostics => diagnostics.filter(item => item.severity !== 'info' && item.severity !== 'warning');

// ---------------------------------------------------------------------------
// Fixed-field normal form. Every one of the eleven fixed fields is always
// present on the exported contract (null when the measurement preparation has
// not been answered yet). Keeping the shape fixed is what lets a downstream
// consumer distinguish "not prepared" from "unknown module version".
// ---------------------------------------------------------------------------
const normalForm = measurement => ({
  schema: measurement?.schema ?? null,
  id: measurement?.id ?? null,
  qualityId: measurement?.qualityId ?? null,
  metric: hasText(measurement?.metric) ? measurement.metric : null,
  operator: QUALITY_OPERATORS.includes(measurement?.operator) ? measurement.operator : null,
  target: Number.isSafeInteger(measurement?.target) ? measurement.target : null,
  unit: hasText(measurement?.unit) ? measurement.unit : null,
  workload: hasText(measurement?.workload) ? measurement.workload : null,
  setup: hasText(measurement?.setup) ? measurement.setup : null,
  procedure: hasText(measurement?.procedure) ? measurement.procedure : null,
  environmentEvidence: array(measurement?.environmentEvidence).map(entry => ({...entry})),
  sourceRefs: array(measurement?.sourceRefs).filter(ref => typeof ref === 'string'),
  status: measurement?.status ?? null,
});

/** True when every measurement condition needed to hand a contract downstream is present. */
export function isMeasurementPreparationComplete(measurement) {
  return Boolean(hasText(measurement?.metric) && QUALITY_OPERATORS.includes(measurement?.operator)
    && Number.isSafeInteger(measurement?.target) && hasText(measurement?.unit)
    && hasText(measurement?.workload) && hasText(measurement?.setup) && hasText(measurement?.procedure));
}

/**
 * Derive the contract status from evidence.
 *
 * `verifiedMeasurements` is a trusted feed supplied by the execution/evidence
 * layer (T05/T13), never by a requirements-stage model. A record is only usable
 * when it names this measurement, pins this contract's semantic hash, is not
 * flagged synthetic, and states a boolean `passed`; anything else keeps the
 * contract at `pending_implementation_validation`.
 */
export function deriveQualityMeasurementStatus(measurement, {verifiedMeasurements = [], semanticHash = null} = {}) {
  const prepared = isMeasurementPreparationComplete(measurement);
  const expectedHash = semanticHash ?? computeQualityMeasurementIdentity(measurement).semanticHash;
  const reasons = [];
  if (!prepared) reasons.push('measurement-preparation-incomplete');
  const records = array(verifiedMeasurements).filter(record => isPlainObject(record) && record.measurementId === measurement?.id);
  if (!records.length) reasons.push('no-trusted-measurement-record');
  const trusted = records.filter(record => record.synthetic !== true && Boolean(record.verificationId) && (record.semanticHash === null || record.semanticHash === expectedHash));
  if (records.length && !trusted.length) reasons.push('untrusted-or-mismatched-record');
  const failed = trusted.find(record => record.passed === false);
  const validated = trusted.find(record => record.passed === true);
  if (prepared && failed) return {status: IMPLEMENTATION_FAILED, reasons: [...reasons, 'trusted-failure-record'], verifiedBy: failed.verificationId};
  if (prepared && validated) return {status: IMPLEMENTATION_VALIDATED, reasons: [...reasons, 'trusted-pass-record'], verifiedBy: validated.verificationId};
  return {status: PENDING_IMPLEMENTATION_VALIDATION, reasons, verifiedBy: null};
}

// ---------------------------------------------------------------------------
// Partitioned identities.
// ---------------------------------------------------------------------------
/** Semantic identity: the measurable commitment, display/evidence insensitive. */
export function qualityMeasurementSemanticProjection(measurement) {
  const normal = normalForm(measurement);
  return Object.fromEntries(SEMANTIC_FIELDS.map(field => [field, normal[field]]));
}
/** Provenance identity: raw immutable sources only. */
export function qualityMeasurementProvenanceProjection(measurement) {
  const normal = normalForm(measurement);
  return Object.fromEntries(PROVENANCE_FIELDS.map(field => [field, normal[field]]));
}
/** Verification identity: environment evidence plus the derived status. */
export function qualityMeasurementVerificationProjection(measurement, {status = null} = {}) {
  const normal = normalForm(measurement);
  return {
    environmentEvidence: normal.environmentEvidence,
    status: status ?? normal.status ?? PENDING_IMPLEMENTATION_VALIDATION,
  };
}

/** Compute the partitioned identity of one measurement. */
export function computeQualityMeasurementIdentity(measurement, {status = null} = {}) {
  const semanticHash = canonicalHash(qualityMeasurementSemanticProjection(measurement));
  const provenanceHash = canonicalHash(qualityMeasurementProvenanceProjection(measurement));
  const verificationHash = canonicalHash(qualityMeasurementVerificationProjection(measurement, {status}));
  return {
    schema: QUALITY_MEASUREMENT_IDENTITY_SCHEMA,
    id: measurement?.id ?? null,
    qualityId: measurement?.qualityId ?? null,
    semanticHash,
    provenanceHash,
    verificationHash,
    contractHash: canonicalHash({
      schema: QUALITY_MEASUREMENT_IDENTITY_SCHEMA,
      semanticHash,
      provenanceHash,
      verificationHash,
    }),
  };
}

// ---------------------------------------------------------------------------
// Cross-reference checks against the frozen model.
// ---------------------------------------------------------------------------
function modelObjectIds(model) {
  const ids = new Set();
  if (!isPlainObject(model)) return ids;
  if (typeof model.id === 'string') ids.add(model.id);
  for (const source of array(model.sources)) if (isPlainObject(source) && typeof source.id === 'string') ids.add(source.id);
  try {
    for (const object of collectRequirementObjects(model)) if (object && typeof object.id === 'string') ids.add(object.id);
  } catch {
    // A structurally invalid model is reported by the model validator; identity
    // collision detection then relies on the model/source ids only.
  }
  return ids;
}
const qualityById = model => new Map(array(model?.qualities).filter(isPlainObject).map(quality => [quality.id, quality]));
const sourceIdsOf = model => new Set(array(model?.sources).filter(isPlainObject).map(source => source.id));
const qualityTarget = quality => (isPlainObject(quality?.target) ? quality.target : null);
const targetAgrees = (measurement, quality) => {
  const legacy = qualityTarget(quality);
  if (!legacy) return null;
  return legacy.metric === measurement.metric
    && legacy.operator === measurement.operator
    && legacy.value === measurement.target
    && legacy.unit === measurement.unit;
};

// ---------------------------------------------------------------------------
// Validation / compilation.
// ---------------------------------------------------------------------------
/**
 * Compile measurement preparation gaps for every declared model quality.
 *
 * A declared quality without any contract, or a contract whose workload/setup/
 * procedure is still `null`, is an explicit measurement-contract gap. These are
 * question obligations (workload, setup and procedure are stated by the user/
 * source, never inferred from the template), not external verification
 * evidence; the contract completeness flag is therefore false and the status
 * stays pending.
 */
export function qualityMeasurementGaps({model = null, measurements = []} = {}) {
  const gaps = [];
  const diagnostics = [];
  const qualities = array(model?.qualities).filter(isPlainObject);
  const list = array(measurements).filter(isPlainObject);
  for (const [index, quality] of qualities.entries()) {
    const contract = list.find(entry => entry.qualityId === quality.id);
    const base = {templateId: 'quality_attribute', destination: 'external-measurement-contract', qualityId: quality.id, blocking: true, planSlot: 'preserves', targetKind: 'quality'};
    if (!contract) {
      gaps.push({...base, code: 'QUALITY_MEASUREMENT_CONTRACT_MISSING', path: `/qualities/${index}`, message: `Quality ${quality.id} has no aisep-rdl-quality-measurement/1 contract: metric, operator, target, unit, workload, setup and procedure must be stated by the user/source, not filled from the template.`});
      continue;
    }
    if (!hasText(contract.workload)) gaps.push({...base, code: 'QUALITY_MEASUREMENT_WORKLOAD_MISSING', path: `/qualities/${index}/workload`, message: `Which workload/load conditions does the ${quality.id} target assume? This is a measurement condition, not external evidence.`});
    if (!hasText(contract.setup)) gaps.push({...base, code: 'QUALITY_MEASUREMENT_SETUP_MISSING', path: `/qualities/${index}/setup`, message: `Which environment/measurement preparation executes the ${quality.id} contract (tool, environment, dataset, isolation)?`});
    if (!hasText(contract.procedure)) gaps.push({...base, code: 'QUALITY_MEASUREMENT_PROCEDURE_MISSING', path: `/qualities/${index}/procedure`, message: `Which measurement procedure produces the ${quality.id} observation?`});
    if (!array(contract.sourceRefs).length) gaps.push({...base, code: 'QUALITY_MEASUREMENT_SOURCE_MISSING', path: `/qualities/${index}/sourceRefs`, message: `Quality ${quality.id} measurement has no immutable source; the threshold cannot be traced to a user/source statement.`});
  }
  for (const [index, measurement] of list.entries()) {
    if (!qualities.some(quality => quality.id === measurement.qualityId)) {
      diagnostics.push(issue('QUALITY_MEASUREMENT_QUALITY_UNKNOWN', measurement.id ?? '', `/qualityMeasurements/${index}/qualityId`, `qualityId ${String(measurement.qualityId)} does not point to a model.qualities entry; the contract must extend a declared quality`));
    }
  }
  return {gaps, diagnostics};
}

/**
 * Validate and normalize `aisep-rdl-quality-measurement/1` contracts.
 *
 * Returns `{valid, diagnostics, measurements, gaps}` where `measurements` is the
 * normal form of every entry (all fixed fields present), with `status` replaced
 * by the derived value and a partitioned `identity` attached. A stored status
 * that disagrees with the derived status is a diagnostic, not a hint.
 */
export function validateQualityMeasurements(input, {
  model = null,
  verifiedMeasurements = [],
  pathPrefix = '',
  allowUnverifiedStatus = false,
} = {}) {
  const measurementsInput = input === undefined || input === null ? [] : input;
  const diagnostics = [];
  if (!Array.isArray(measurementsInput)) {
    diagnostics.push(issue('QUALITY_MEASUREMENTS_INVALID', '', `${pathPrefix}`, 'qualityMeasurements must be an array of measurement contracts'));
    return {valid: false, diagnostics, measurements: [], gaps: []};
  }
  const json = inspectJSON(measurementsInput);
  if (json.length) return {valid: false, diagnostics: json.map(item => ({...item, path: `${pathPrefix}${item.path ?? ''}`})), measurements: [], gaps: []};
  if (!isPlainObject(model)) diagnostics.push(issue('QUALITY_MEASUREMENT_MODEL_REQUIRED', '', `${pathPrefix}`, 'A model is required to resolve qualityId/sourceRefs; a contract cannot be validated without the frozen model.'));
  const objects = modelObjectIds(model);
  const qualityMap = qualityById(model);
  const sources = sourceIdsOf(model);
  const seenIds = new Set();
  const normalized = [];
  for (const [index, measurement] of measurementsInput.entries()) {
    const path = `${pathPrefix}/${index}`;
    const objectId = isPlainObject(measurement) && typeof measurement.id === 'string' ? measurement.id : '';
    const structure = validateStructure(measurement, qualityMeasurementSchema, path, objectId);
    if (structure.length) {
      diagnostics.push(...structure);
      continue;
    }
    if (seenIds.has(measurement.id)) diagnostics.push(issue('QUALITY_MEASUREMENT_DUPLICATE_ID', measurement.id, `${path}/id`, `Measurement identity ${measurement.id} is not unique inside qualityMeasurements`));
    seenIds.add(measurement.id);
    // The measurement is its own module object; it must not reuse a model
    // object's identity or the composed-spec symbol table reports DUPLICATE_ID.
    if (objects.has(measurement.id)) diagnostics.push(issue('QUALITY_MEASUREMENT_ID_COLLIDES_WITH_MODEL', measurement.id, `${path}/id`, `Measurement id ${measurement.id} collides with a model object identity; use a distinct stable measurement id and reference the quality through qualityId`));
    const quality = qualityMap.get(measurement.qualityId);
    if (!quality) diagnostics.push(issue('QUALITY_MEASUREMENT_QUALITY_UNKNOWN', measurement.id, `${path}/qualityId`, `qualityId ${String(measurement.qualityId)} does not point to a model.qualities entry; the contract must extend a declared quality`));
    for (const [sourceIndex, sourceRef] of measurement.sourceRefs.entries()) {
      if (!sources.has(sourceRef)) diagnostics.push(issue('QUALITY_MEASUREMENT_SOURCE_UNKNOWN', measurement.id, `${path}/sourceRefs/${sourceIndex}`, `Unknown source ${String(sourceRef)}`));
    }
    for (const [evidenceIndex, evidence] of measurement.environmentEvidence.entries()) {
      const evidencePath = `${path}/environmentEvidence/${evidenceIndex}`;
      if (sources.size && !sources.has(evidence.sourceId)) diagnostics.push(issue('QUALITY_MEASUREMENT_EVIDENCE_SOURCE_UNKNOWN', measurement.id, `${evidencePath}/sourceId`, `Environment evidence sourceId ${String(evidence.sourceId)} is not an immutable model source`));
      if (evidence.kind === 'verification-record') {
        const record = array(verifiedMeasurements).find(candidate => isPlainObject(candidate) && candidate.verificationId === evidence.verificationId);
        if (evidence.synthetic === true) diagnostics.push(issue('QUALITY_MEASUREMENT_EVIDENCE_SYNTHETIC', measurement.id, `${evidencePath}/synthetic`, 'A synthetic verification record cannot certify an implementation measurement; keep the status pending and label the fixture explicitly synthetic'));
        else if (!record) diagnostics.push(issue('QUALITY_MEASUREMENT_EVIDENCE_UNTRUSTED', measurement.id, `${evidencePath}/verificationId`, 'A verification-record evidence entry must be backed by a trusted measurement record supplied by the execution/evidence feed; a requirements-stage contract cannot certify itself'));
      }
    }
    const identity = computeQualityMeasurementIdentity(measurement);
    const derived = deriveQualityMeasurementStatus(measurement, {verifiedMeasurements, semanticHash: identity.semanticHash});
    if (derived.status !== measurement.status) diagnostics.push(issue('QUALITY_MEASUREMENT_STATUS_NOT_DERIVED', measurement.id, `${path}/status`, `Stored status ${String(measurement.status)} is not derived from evidence; the derived status is ${derived.status}. A contract must not declare its own validation.`));
    if (!allowUnverifiedStatus && !array(verifiedMeasurements).length && !OFFLINE_STATUSES.includes(derived.status)) diagnostics.push(issue('QUALITY_MEASUREMENT_STATUS_OFFLINE_UNSUPPORTED', measurement.id, `${path}/status`, `Without a trusted measurement feed the only admissible status is ${PENDING_IMPLEMENTATION_VALIDATION}`));
    const conflict = quality ? targetAgrees(measurement, quality) : null;
    if (conflict === false) diagnostics.push(issue('QUALITY_MEASUREMENT_TARGET_MISMATCH', measurement.id, `${path}`, `The measurement contract disagrees with the frozen model quality target of ${quality.id} (metric/operator/value/unit must stay identical; the old model quality structure is not rewritten)`));
    normalized.push({
      ...normalForm(measurement),
      status: derived.status,
      identity,
      derived,
    });
  }
  const gapResult = qualityMeasurementGaps({model, measurements: measurementsInput});
  diagnostics.push(...gapResult.diagnostics);
  const errors = dedupe(errorDiagnostics(diagnostics));
  return {
    valid: errors.length === 0,
    diagnostics: dedupe(diagnostics),
    measurements: normalized,
    gaps: gapResult.gaps,
  };
}

/**
 * Compile the static measurement contract. The exported contract keeps the old
 * model quality untouched and always reports external verification as pending /
 * recorded separately from business acceptance.
 */
export function compileQualityMeasurements(input, options = {}) {
  const checked = validateQualityMeasurements(input, options);
  const measurements = checked.measurements.map(entry => ({...entry}));
  const blockingGaps = checked.gaps.filter(gap => gap.blocking);
  const complete = checked.valid && measurements.length > 0 && blockingGaps.length === 0
    && measurements.every(measurement => isMeasurementPreparationComplete(measurement));
  const statuses = measurements.map(measurement => measurement.status);
  const verifiedCount = statuses.filter(status => status !== PENDING_IMPLEMENTATION_VALIDATION).length;
  const sorted = [...measurements].sort((left, right) => (String(left.id) < String(right.id) ? -1 : String(left.id) > String(right.id) ? 1 : 0));
  const semanticHash = canonicalHash({schema: QUALITY_MEASUREMENT_CONTRACT_IDENTITY_SCHEMA, measurements: sorted.map(measurement => qualityMeasurementSemanticProjection(measurement))});
  const provenanceHash = canonicalHash({schema: QUALITY_MEASUREMENT_CONTRACT_IDENTITY_SCHEMA, measurements: sorted.map(measurement => qualityMeasurementProvenanceProjection(measurement))});
  const verificationHash = canonicalHash({schema: QUALITY_MEASUREMENT_CONTRACT_IDENTITY_SCHEMA, measurements: sorted.map(measurement => qualityMeasurementVerificationProjection(measurement))});
  const identity = {
    schema: QUALITY_MEASUREMENT_CONTRACT_IDENTITY_SCHEMA,
    count: measurements.length,
    measurements: sorted.map(measurement => measurement.identity),
    semanticHash,
    provenanceHash,
    verificationHash,
    contractHash: canonicalHash({schema: QUALITY_MEASUREMENT_CONTRACT_IDENTITY_SCHEMA, semanticHash, provenanceHash, verificationHash}),
  };
  return {
    valid: checked.valid,
    complete,
    contract: {
      schema: QUALITY_MEASUREMENT_CONTRACT_SCHEMA,
      modelId: isPlainObject(options.model) ? options.model.id ?? null : null,
      fields: [...MEASUREMENT_FIELDS],
      measurements,
      gaps: checked.gaps,
      complete,
      identity,
      // The contract's distribution form: every fixed field is present, the
      // derived status is explicit, and external evidence remains separate.
      verification: {
        statuses,
        offlineStatuses: [...OFFLINE_STATUSES],
        verifiedMeasurementCount: verifiedCount,
        externalEvidenceRequired: true,
        externalVerification: verifiedCount > 0 ? 'recorded' : 'pending',
        businessAcceptance: false,
      },
      claims: {
        // A static, exportable measurement contract is delivered; no real
        // performance/reliability measurement, business acceptance or external
        // verification is claimed.
        staticContractDelivered: true,
        externalVerification: verifiedCount > 0 ? 'recorded' : 'pending',
        businessAcceptance: false,
        automatesExternalMeasurement: false,
      },
    },
    identity,
    diagnostics: checked.diagnostics,
    gaps: checked.gaps,
  };
}

/** Convenience single-contract compile (used by tools/tests and T13 import checks). */
export function compileQualityMeasurement(measurement, options = {}) {
  const result = compileQualityMeasurements([measurement], options);
  return {...result, measurement: result.contract.measurements[0] ?? null};
}
