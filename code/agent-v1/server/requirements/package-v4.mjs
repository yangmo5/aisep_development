// Verifiable composed development package v4 (`aisep-requirements-package/4`).
//
// This module is deliberately pure: it never touches the filesystem, never calls a
// model provider and never grants write authority. It snapshots an already-computed
// composed requirements view into a versioned handoff package, re-derives every
// identity that can be recomputed offline (specification identity, dependency index,
// presentation/quality contracts, obligation/rule/disposition evidence, independent
// scenario replay, approval/run receipt integrity) and compares the package against
// *externally supplied* trusted pins. A package's own booleans are never accepted as
// proof of currentness or readiness.
//
// v3 (`package-v3.mjs`) is intentionally untouched and keeps its frozen verifier and
// legacy assessment rules; v4 only accepts `aisep-requirements-package/4` packages and
// rejects every unknown sub-module schema version instead of silently releasing it.
//
// Three orthogonal status axes stay separate (same policy as v3):
//   requirementsReady : the snapshot evidence itself supports downstream requirements use
//   snapshotReady     : package content is internally coherent (hashes/derived fields)
//   currentReady      : the snapshot matches trusted current-workspace/registry pins
// `ready` is true only when all three hold and an external verifier supplied pins.
import {hash, hashBytes} from '../dsl/hash.mjs';
import {compileRequirementModel} from './model.mjs';
import {compileRequirementSpecification} from './specification.mjs';
import {
  EXPRESSION_VERSION,
  HASH_ALGORITHM,
  IMPLEMENTATION_SCHEMA,
  MODEL_SCHEMA,
  PROVENANCE_SCHEMA,
  QUERY_MODULE_SCHEMA,
  SPECIFICATION_SCHEMA,
  canonicalHash,
} from './identity.mjs';
import {
  ASSESSMENT_VERSION,
  ASSESSMENT_VERSION_V3,
  SOURCE_OBLIGATIONS_SCHEMA,
  SOURCE_OBLIGATIONS_SCHEMA_V2,
  SOURCE_OBLIGATION_EVALUATION_SCHEMA,
  SOURCE_OBLIGATION_EVALUATION_SCHEMA_V2,
  assessmentVersionFor,
  evaluateSourceObligations,
  ledgerContentHash,
  sourceSetHash,
} from './source-obligations.mjs';
import {RULE_AUDIT_SCHEMA, auditRuleEvidence} from './rule-audit.mjs';
import {evaluateQuestionDispositions} from './question-dispositions.mjs';
import {SEMANTIC_PLAN_SCHEMA, validateSemanticPlans} from './semantic-plan.mjs';
import {DEPENDENCY_INDEX_SCHEMA, buildRequirementDependencyIndex} from './dependency-index.mjs';
import {
  PRESENTATION_BINDING_SCHEMA,
  validatePresentationBindings,
} from './presentation-bindings.mjs';
import {
  OFFLINE_STATUSES,
  PENDING_IMPLEMENTATION_VALIDATION,
  QUALITY_MEASUREMENT_CONTRACT_SCHEMA,
  QUALITY_MEASUREMENT_SCHEMA,
  compileQualityMeasurements,
} from './quality-measurement.mjs';
import {
  SCENARIO_EXECUTION_SCHEMA,
  SCENARIO_V2_SCHEMA,
  simulateRequirementSpecification,
} from './scenario-v2.mjs';
import {REVIEW_INHERITANCE_SCHEMA, REVIEW_SCOPE_ALGORITHM} from './review-scope.mjs';

export const REQUIREMENTS_PACKAGE_V4_SCHEMA = 'aisep-requirements-package/4';
export const REQUIREMENTS_CONSUMER_VIEW_V4_SCHEMA = 'aisep-requirements-consumer-view/2';
export const REQUIREMENTS_PACKAGE_PINS_SCHEMA = 'aisep-requirements-package-pins/4';
export const REQUIREMENTS_READINESS_SCHEMA = 'aisep-requirements-package-readiness/1';
export const REQUIREMENTS_PACKAGE_REPLAY_SCHEMA = 'aisep-requirements-package-replay/1';
export const PACKAGE_VERSION = 4;
export const PACKAGE_STAGE = 'requirements_specification';
export const COMPOSITION_SCHEMA = 'aisep-rdl-composition/1';
export const COMPOSITION_VALIDATION_SCHEMA = 'aisep-rdl-composition-validation/1';
export const APPROVED_BASELINE_SCHEMA = 'aisep-rdl-approved-baseline/1';
export const SUPPORTED_PACKAGE_SCHEMAS = Object.freeze([REQUIREMENTS_PACKAGE_V4_SCHEMA]);
export const SUPPORTED_SPECIFICATION_SCHEMAS = Object.freeze([SPECIFICATION_SCHEMA]);
export const SUPPORTED_MODEL_SCHEMAS = Object.freeze([MODEL_SCHEMA]);
export const SUPPORTED_QUERY_MODULE_SCHEMAS = Object.freeze([QUERY_MODULE_SCHEMA]);
export const SUPPORTED_SEMANTIC_PLAN_SCHEMAS = Object.freeze([SEMANTIC_PLAN_SCHEMA]);
export const SUPPORTED_SCENARIO_SCHEMAS = Object.freeze([SCENARIO_V2_SCHEMA]);
export const SUPPORTED_PRESENTATION_BINDING_SCHEMAS = Object.freeze([PRESENTATION_BINDING_SCHEMA]);
export const SUPPORTED_QUALITY_MEASUREMENT_SCHEMAS = Object.freeze([QUALITY_MEASUREMENT_SCHEMA]);
export const SUPPORTED_PROVENANCE_SCHEMAS = Object.freeze([PROVENANCE_SCHEMA]);
export const SUPPORTED_OBLIGATION_SCHEMAS = Object.freeze([SOURCE_OBLIGATIONS_SCHEMA, SOURCE_OBLIGATIONS_SCHEMA_V2]);
export const SUPPORTED_OBLIGATION_EVALUATION_SCHEMAS = Object.freeze([SOURCE_OBLIGATION_EVALUATION_SCHEMA, SOURCE_OBLIGATION_EVALUATION_SCHEMA_V2]);
export const SUPPORTED_RULE_AUDIT_SCHEMAS = Object.freeze([RULE_AUDIT_SCHEMA]);
export const SUPPORTED_DEPENDENCY_INDEX_SCHEMAS = Object.freeze([DEPENDENCY_INDEX_SCHEMA]);
export const SUPPORTED_QUALITY_CONTRACT_SCHEMAS = Object.freeze([QUALITY_MEASUREMENT_CONTRACT_SCHEMA]);
export const SUPPORTED_REVIEW_INHERITANCE_SCHEMAS = Object.freeze([REVIEW_INHERITANCE_SCHEMA]);
export const COMPOSITION_STAGES = Object.freeze(['draft', 'validated', 'approved']);
export const PACKAGE_FILE_POLICY = "The package must never carry its own file SHA-256; the exported JSON bytes are hashed in a sibling .sha256 evidence file and the HTTP download serves those exact bytes.";

// Everything an external consumer/approval registry must pin for a full handoff.
// The package can never prove currentness with values copied from itself.
export const REQUIRED_EXPECTED_PINS = Object.freeze([
  'revision',
  'stage',
  'specificationSchema',
  'compositionSchema',
  'specHash',
  'modelSemanticHash',
  'queryModuleHash',
  'expressionVersion',
  'implementationHash',
  'presentationHash',
  'provenanceHash',
  'semanticHash',
  'sourceSetHash',
  'dependencyIndexHash',
  'qualityContractHash',
  'templateHash',
  'templateManifestPinsHash',
  'templateManifestHash',
  'assessmentVersion',
  'assessmentRuleVersion',
  'ledgerHash',
  'mappingEvidenceHash',
  'observationCoverageHash',
  'obligationReviewHash',
  'dispositionSetHash',
  'reviewScopeAlgorithm',
  'reviewScopeHash',
  'reviewScopeSourceSubsetHash',
  'reviewInheritanceHash',
  'validationReceiptHash',
  'approvalRecordHash',
  'runReportHash',
  'sourceCurrent',
]);

// Minimum identity set for `currentReady`: binds the complete composed content
// identity plus the approval receipt. Template/implementation identity is anchored
// separately through their own pins (still required for a full handoff/consumer).
export const MINIMUM_EXPECTED_PINS = Object.freeze([
  'revision',
  'stage',
  'specHash',
  'modelSemanticHash',
  'sourceSetHash',
  'dependencyIndexHash',
  'implementationHash',
  'assessmentVersion',
  'ledgerHash',
  'dispositionSetHash',
  'approvalRecordHash',
  'sourceCurrent',
]);

const PINS_KEYS = new Set(REQUIRED_EXPECTED_PINS);
const HASH_TEXT = /^[a-f0-9]{64}$/;
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const jsonClone = value => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
const isSafeInt = value => Number.isSafeInteger(value) && value >= 0;
const isHashText = value => typeof value === 'string' && HASH_TEXT.test(value);
const sameValue = (left, right) => {
  try { return canonicalHash(jsonClone(left)) === canonicalHash(jsonClone(right)); } catch { return false; }
};
const textHash = value => hashBytes(typeof value === 'string' ? value : '');
const fail = (code, message, details = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  if (details.diagnostics) error.diagnostics = details.diagnostics;
  throw error;
};
const dedupe = list => {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = `${item?.code ?? ''}\u0000${item?.path ?? ''}\u0000${item?.message ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
};
const errorDiagnostics = list => list.filter(item => item && item.severity === 'error');

// ---------------------------------------------------------------------------
// Receipt content hashing. These formulas intentionally reproduce the pins that
// service.mjs already records on approval/run receipts so a current approval can
// be proven to bind the v4 snapshot instead of only asserting it.
// ---------------------------------------------------------------------------
const approvalRecordContent = approval => jsonClone(Object.fromEntries(
  ['pins', 'reviewText', 'coverage', 'reviewedDispositions', 'authority', 'recordedAt']
    .filter(key => Object.hasOwn(approval, key))
    .map(key => [key, approval[key]]),
));
const approvalRecordHash = approval => (approval ? hash(JSON.stringify(approvalRecordContent(approval))) : null);
const reviewHash = review => (review ? hash(JSON.stringify(jsonClone(review))) : null);
const runReportHash = run => (run && isPlainObject(run.report) ? hash(run.report) : null);
const templateSelectedHash = selected => hash(selected);
const templateManifestPinsHash = pins => hash(pins ?? null);

// ---------------------------------------------------------------------------
// Small deterministic projections embedded into the package.
// ---------------------------------------------------------------------------
function summarizeDiagnostics(list) {
  return jsonClone((Array.isArray(list) ? list : []).slice(0, 24).map(item => ({
    code: item?.code ?? 'DIAGNOSTIC',
    severity: item?.severity ?? 'error',
    path: item?.path ?? '',
    message: String(item?.message ?? '').slice(0, 240),
  })));
}
function summarizeReplay(report) {
  if (!report) return null;
  return {
    schema: REQUIREMENTS_PACKAGE_REPLAY_SCHEMA,
    executionSchema: report.schema ?? SCENARIO_EXECUTION_SCHEMA,
    reportHash: canonicalHash(jsonClone(report)),
    passed: report.passed === true,
    expectationsMatched: report.expectationsMatched === true,
    blockedSteps: Number.isSafeInteger(report.blockedSteps) ? report.blockedSteps : 0,
    failureCount: Array.isArray(report.failures) ? report.failures.length : 0,
    scenarioIds: (report.scenarios ?? []).map(item => item?.id ?? null),
  };
}
function languageBlock(specification) {
  return {
    schema: 'aisep-requirements-package-language/1',
    specificationSchema: specification.schema,
    modelSchema: specification.model?.schema ?? null,
    hashAlgorithm: HASH_ALGORITHM,
    expressionVersion: EXPRESSION_VERSION,
    identitySchema: 'aisep-rdl-identity/1',
    implementationSchema: IMPLEMENTATION_SCHEMA,
    queryModuleSchema: specification.queryModule?.schema ?? null,
    semanticPlanSchema: SEMANTIC_PLAN_SCHEMA,
    scenarioSchema: SCENARIO_V2_SCHEMA,
    presentationBindingSchema: PRESENTATION_BINDING_SCHEMA,
    qualityMeasurementSchema: QUALITY_MEASUREMENT_SCHEMA,
    provenanceSchema: specification.provenance?.schema ?? null,
    obligationSchema: specification.provenance?.obligations?.schema ?? null,
    compositionSchema: COMPOSITION_SCHEMA,
  };
}
function templatesBlock(view) {
  const assessment = view?.templates ?? {};
  const manifest = view?.templateManifest && isPlainObject(view.templateManifest) ? view.templateManifest : null;
  const pins = manifest?.pins ?? null;
  return {
    schema: 'aisep-requirements-package-templates/1',
    selected: jsonClone(Array.isArray(assessment.selected) ? assessment.selected : []),
    gaps: jsonClone(Array.isArray(assessment.gaps) ? assessment.gaps : []),
    questions: jsonClone(Array.isArray(assessment.questions) ? assessment.questions : []),
    suggestions: jsonClone(Array.isArray(assessment.suggestions) ? assessment.suggestions : []),
    diagnostics: jsonClone(Array.isArray(assessment.diagnostics) ? assessment.diagnostics : []),
    manifest: manifest ? {
      schema: manifest.schema ?? null,
      pins: jsonClone(pins),
      current: jsonClone(manifest.current ?? null),
      verification: jsonClone(manifest.verification ?? null),
      diagnostics: summarizeDiagnostics(manifest.diagnostics),
      needsReview: jsonClone(manifest.needsReview ?? []),
    } : null,
    templateHash: templateSelectedHash(Array.isArray(assessment.selected) ? assessment.selected : []),
    templateManifestPinsHash: templateManifestPinsHash(pins),
    current: manifest?.current?.templatesCurrent === true,
  };
}
function compositionBlock(composition) {
  if (!isPlainObject(composition)) return null;
  return {
    schema: composition.schema ?? COMPOSITION_SCHEMA,
    stage: composition.stage ?? null,
    validation: jsonClone(composition.validation ?? null),
    approvedBaselineRef: jsonClone(composition.approvedBaselineRef ?? null),
    baselineHistory: jsonClone(Array.isArray(composition.baselineHistory) ? composition.baselineHistory.slice(-16) : []),
    migration: jsonClone(composition.migration ?? null),
    runValidation: jsonClone(composition.runValidation ?? null),
    approvedRevision: composition.approvedRevision ?? null,
    updatedRevision: composition.updatedRevision ?? null,
    note: 'stage is the latest candidate head; approvedBaselineRef is a read-only historical approval and never claims current approval.',
  };
}

// ---------------------------------------------------------------------------
// Document: the exact input shape both build (from a service view) and verify
// (from package content) feed into the same deterministic evaluator.
// ---------------------------------------------------------------------------
function documentFromView(view, specification, options = {}) {
  const revision = options.revision ?? view?.revision;
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const stage = options.stage ?? view?.stage ?? 'draft';
  return {
    revision,
    generatedAt,
    stage,
    sourceCurrent: options.sourceCurrent === undefined ? view?.sourceCurrent === true : options.sourceCurrent === true,
    specification: jsonClone(specification),
    implementationHash: options.implementationHash
      ?? view?.currentPins?.implementationHash
      ?? view?.approval?.pins?.implementationHash
      ?? view?.run?.pins?.implementationHash
      ?? null,
    approval: jsonClone(view?.approval ?? null),
    run: jsonClone(view?.run ?? null),
    runHistory: jsonClone(Array.isArray(view?.runHistory) ? view.runHistory : []),
    change: jsonClone(view?.change ?? null),
    reviewInheritance: jsonClone(view?.reviewInheritance ?? null),
    sourceObligationReview: jsonClone(view?.sourceObligationReview ?? null),
    questionDispositions: jsonClone(Array.isArray(view?.questionDispositions) ? view.questionDispositions : []),
    sourceDrift: jsonClone(view?.sourceDrift ?? null),
    templates: templatesBlock(view),
    composition: compositionBlock(view?.composition),
  };
}
function documentFromPackage(pkg) {
  return {
    revision: pkg.revision,
    generatedAt: pkg.generatedAt,
    stage: pkg.stage,
    sourceCurrent: pkg.source?.current === true,
    specification: pkg.specification,
    implementationHash: pkg.pins?.implementationHash ?? null,
    approval: jsonClone(pkg.approval ?? null),
    run: jsonClone(pkg.execution?.run ?? null),
    runHistory: jsonClone(Array.isArray(pkg.execution?.runHistory) ? pkg.execution.runHistory : []),
    change: jsonClone(pkg.execution?.change ?? null),
    reviewInheritance: jsonClone(pkg.review?.inheritance ?? null),
    sourceObligationReview: jsonClone(pkg.assessment?.review ?? null),
    questionDispositions: jsonClone(Array.isArray(pkg.questionDispositions?.ledger) ? pkg.questionDispositions.ledger : []),
    sourceDrift: jsonClone(pkg.source?.drift ?? null),
    templates: jsonClone(pkg.templates),
    composition: jsonClone(pkg.composition ?? null),
  };
}

function specificationFromView(view, options = {}) {
  if (options.specification) return options.specification;
  if (view?.specificationDocument) return view.specificationDocument;
  if (isPlainObject(view?.specification) && view.specification.schema === SPECIFICATION_SCHEMA && isPlainObject(view.specification.model)) return view.specification;
  // A service GET view only exposes a summary of the composed specification; callers
  // must hand the full eight-field document in explicitly (service export does). v4
  // never synthesizes a composition from a legacy uncomposed model, because a legacy
  // approval never bound a composed specHash.
  return null;
}

// ---------------------------------------------------------------------------
// Deterministic evaluation of one document (build and verify both use this).
// ---------------------------------------------------------------------------
function evaluateDocument(document) {
  const errors = [];
  const details = {};
  const specification = document.specification;
  const model = specification?.model ?? null;
  if (!isPlainObject(specification)) {
    errors.push({code: 'PACKAGE_SPECIFICATION_MISSING', severity: 'error', path: '/specification', message: 'The package must contain the composed specification document'});
    return {errors, details};
  }
  let compiled = null;
  try {
    compiled = compileRequirementSpecification(specification, document.implementationHash ? {implementationHash: document.implementationHash} : {});
  } catch (error) {
    errors.push({code: 'PACKAGE_SPECIFICATION_EVALUATION_FAILED', severity: 'error', path: '/specification', message: `Composed specification cannot be compiled: ${error.code ?? error.message}`});
  }
  if (compiled && !compiled.valid) {
    errors.push({code: 'PACKAGE_SPECIFICATION_INVALID', severity: 'error', path: '/specification', message: 'The composed specification is not statically valid', diagnostics: summarizeDiagnostics(compiled.diagnostics)});
  }
  let legacyCompiled = null;
  try { legacyCompiled = isPlainObject(model) ? compileRequirementModel(model) : null; } catch { legacyCompiled = null; }
  const plans = (() => { try { return validateSemanticPlans(specification); } catch (error) { return {valid: false, ready: false, diagnostics: [{code: 'SEMANTIC_PLAN_INVALID', severity: 'error', message: String(error.message ?? error)}]}; } })();
  const dependencyIndex = (() => { try { return buildRequirementDependencyIndex(specification); } catch (error) { return {invalid: true, schema: DEPENDENCY_INDEX_SCHEMA, nodes: [], edges: [], indexHash: null, error: String(error.message ?? error)}; } })();
  const ledger = specification.provenance?.obligations ?? null;
  const review = document.sourceObligationReview ?? null;
  const sourceRelations = Array.isArray(specification.provenance?.sourceRelations) ? specification.provenance.sourceRelations : [];
  const templatePins = document.templates?.manifest?.pins ?? null;
  const obligations = (() => {
    try {
      return evaluateSourceObligations({
        model,
        ledger,
        review,
        specification,
        templatePins,
        sourceRelations,
        semanticPlans: specification.semanticPlans ?? null,
        queryModule: specification.queryModule ?? null,
        qualityMeasurements: specification.qualityMeasurements ?? null,
        presentationBindings: specification.presentationBindings ?? null,
        scenarios: specification.scenarios ?? null,
      });
    } catch (error) {
      errors.push({code: 'PACKAGE_OBLIGATION_EVALUATION_FAILED', severity: 'error', path: '/assessment/evaluation', message: `Source-obligation evidence cannot be re-evaluated: ${error.code ?? error.message}`});
      return null;
    }
  })();
  let dispositions = null;
  try {
    dispositions = evaluateQuestionDispositions(model, document.questionDispositions, legacyCompiled ?? undefined, {sourceRelations});
  } catch (error) {
    errors.push({code: 'PACKAGE_DISPOSITION_EVALUATION_FAILED', severity: 'error', path: '/questionDispositions/evaluation', message: `Question dispositions cannot be re-evaluated: ${error.code ?? error.message}`});
  }
  let ruleAudit = null;
  try { ruleAudit = auditRuleEvidence({model, obligations: ledger}); } catch (error) {
    errors.push({code: 'PACKAGE_RULE_AUDIT_FAILED', severity: 'error', path: '/assessment/ruleAudit', message: `Rule evidence cannot be re-audited: ${error.code ?? error.message}`});
  }
  const quality = (() => {
    try { return compileQualityMeasurements(Array.isArray(specification.qualityMeasurements) ? specification.qualityMeasurements : [], {model}); } catch (error) { return {valid: false, complete: false, contract: null, identity: null, diagnostics: [{code: 'QUALITY_MEASUREMENT_CONTRACT_INVALID', severity: 'error', message: String(error.message ?? error)}], gaps: []}; }
  })();
  const presentation = (() => {
    try { return validatePresentationBindings(Array.isArray(specification.presentationBindings) ? specification.presentationBindings : [], {specification}); } catch (error) { return {valid: false, diagnostics: [{code: 'PRESENTATION_BINDINGS_INVALID', severity: 'error', message: String(error.message ?? error)}], bindings: []}; }
  })();
  const scenarios = Array.isArray(specification.scenarios) ? specification.scenarios : [];
  let replay = null;
  if (scenarios.length && compiled?.valid) {
    try { replay = simulateRequirementSpecification(specification, {specIdentity: compiled.identity}); } catch (error) { replay = null; errors.push({code: 'PACKAGE_SCENARIO_REPLAY_FAILED', severity: 'error', path: '/specification/scenarios', message: `Independent scenario replay failed: ${error.code ?? error.message}`}); }
  }
  const templates = document.templates ?? {selected: [], gaps: [], questions: [], suggestions: [], diagnostics: [], manifest: null, templateHash: templateSelectedHash([]), templateManifestPinsHash: templateManifestPinsHash(null), current: false};
  const pins = {
    schema: REQUIREMENTS_PACKAGE_PINS_SCHEMA,
    revision: document.revision,
    stage: document.stage,
    specificationSchema: specification.schema ?? null,
    compositionSchema: document.composition?.schema ?? COMPOSITION_SCHEMA,
    specIdentity: compiled?.identity ?? null,
    specHash: compiled?.identity?.specHash ?? null,
    modelSemanticHash: compiled?.identity?.modelSemanticHash ?? null,
    queryModuleHash: compiled?.identity?.queryModuleHash ?? null,
    expressionVersion: compiled?.identity?.expressionVersion ?? null,
    implementationHash: compiled?.identity?.implementationHash ?? document.implementationHash ?? null,
    presentationHash: compiled?.manifest?.hashes?.presentationHash ?? null,
    provenanceHash: compiled?.manifest?.hashes?.provenanceHash ?? null,
    semanticHash: legacyCompiled?.semanticHash ?? null,
    sourceSetHash: isPlainObject(model) ? sourceSetHash(model) : null,
    dependencyIndexHash: dependencyIndex?.indexHash ?? null,
    qualityContractHash: quality?.identity?.contractHash ?? null,
    templateHash: templates.templateHash ?? templateSelectedHash([]),
    templateManifestPinsHash: templates.templateManifestPinsHash ?? templateManifestPinsHash(null),
    templateManifestHash: templates.templateManifestPinsHash ?? templateManifestPinsHash(null),
    templatePins: jsonClone(templates.manifest?.pins ?? null),
    assessmentVersion: model?.schema === MODEL_SCHEMA ? ASSESSMENT_VERSION : null,
    assessmentRuleVersion: ledger ? assessmentVersionFor(ledger) : assessmentVersionFor(null),
    ledgerHash: ledger ? (() => { try { return ledgerContentHash(ledger); } catch { return null; } })() : null,
    mappingEvidenceHash: obligations?.mappingEvidenceHash ?? null,
    observationCoverageHash: obligations?.observationCoverageHash ?? null,
    obligationReviewHash: reviewHash(review),
    dispositionSetHash: dispositions?.dispositionSetHash ?? null,
    reviewScopeAlgorithm: model?.schema === MODEL_SCHEMA ? REVIEW_SCOPE_ALGORITHM : null,
    reviewScopeHash: obligations?.reviewScope?.scopeHash ?? null,
    reviewScopeSourceSubsetHash: obligations?.reviewScope?.sourceSubsetHash ?? null,
    reviewInheritanceHash: canonicalHash(jsonClone(document.reviewInheritance ?? null)),
    validationReceiptHash: canonicalHash(jsonClone(document.composition?.validation ?? null)),
    approvalRecordHash: approvalRecordHash(document.approval),
    runReportHash: document.run?.reportHash ?? null,
    sourceCurrent: document.sourceCurrent === true,
  };

  // Receipt integrity and current binding.
  const approvalInfo = approvalState(document.approval, pins);
  const runInfo = runState(document.run, pins, document.composition);
  if (approvalInfo.error) errors.push(approvalInfo.error);
  if (runInfo.error) errors.push(runInfo.error);

  // Independent scenario replay summary.
  const replaySummary = summarizeReplay(replay);

  // Validated-gate recomputation (mirrors service.composeValidation semantics).
  const validationGates = {
    structure: compiled?.valid === true,
    semanticPlans: plans.valid === true,
    rules: ruleAudit?.ready === true,
    scenarios: compiled?.readiness?.simulation?.ready === true,
    obligations: !ledger || (obligations?.blockers ?? []).every(item => item?.code === 'SOURCE_OBLIGATION_REVIEW_REQUIRED' || item?.code === 'SOURCE_OBLIGATION_REVIEW_STALE' || item?.code === 'SOURCE_OBLIGATION_SCOPE_STALE'),
    review: dispositions?.readyForReview === true && templates.current === true,
  };
  const validationGatesPassed = Object.values(validationGates).every(Boolean);

  // Readiness gates: every gate must be recomputable from package content.
  const assessmentRequired = model?.schema === MODEL_SCHEMA;
  const qualityRequired = (model?.qualities ?? []).length > 0 || (specification.qualityMeasurements ?? []).length > 0;
  const qualityReady = !qualityRequired || (quality.valid === true && quality.complete === true);
  const requiresRun = scenarios.length > 0;
  const gates = {
    sourcesCurrent: document.sourceCurrent === true,
    specification: compiled?.valid === true && compiled?.readiness?.specification?.ready === true,
    semanticPlans: plans.valid === true,
    dependencyIndex: dependencyIndex?.invalid !== true && isHashText(dependencyIndex?.indexHash),
    presentation: presentation.valid === true,
    quality: qualityReady,
    templates: templates.current === true,
    assessment: assessmentRequired ? obligations?.ready === true : true,
    ruleEvidence: assessmentRequired ? ruleAudit?.ready === true : true,
    dispositions: (dispositions?.pendingSourceResolutions ?? []).length === 0,
    review: dispositions?.readyForReview === true,
    scenarios: requiresRun
      ? replay !== null && replay.passed === true && replay.expectationsMatched === true && (replay.blockedSteps ?? 0) === 0
      : compiled?.readiness?.simulation?.ready === true,
    run: requiresRun ? runInfo.ready === true : true,
    approval: approvalInfo.current === true,
    stage: document.stage === 'approved',
    validationReceipt: validationReceiptState(document.composition, pins, validationGatesPassed).ready === true,
  };
  const blockers = [];
  const block = (code, message, detailsExtra = {}) => blockers.push(jsonClone({code, message, ...detailsExtra}));
  if (!gates.sourcesCurrent) block('SOURCE_STALE', 'Preserved sources are not current for this workspace');
  if (!gates.specification) block('SPECIFICATION_NOT_READY', 'Composed specification still has structural blockers', {diagnostics: summarizeDiagnostics(compiled?.diagnostics)});
  if (!gates.semanticPlans) block('SEMANTIC_PLAN_NOT_READY', 'Semantic plans are not structurally valid', {diagnostics: summarizeDiagnostics(plans?.diagnostics)});
  if (!gates.dependencyIndex) block('DEPENDENCY_INDEX_INVALID', 'The composed dependency index cannot be rebuilt');
  if (!gates.presentation) block('PRESENTATION_BINDINGS_INVALID', 'Presentation bindings do not resolve to declared semantic objects', {diagnostics: summarizeDiagnostics(presentation?.diagnostics)});
  if (!gates.quality) block('QUALITY_MEASUREMENT_CONTRACT_NOT_READY', 'Declared quality asks require a complete static measurement contract');
  if (!gates.templates) block('TEMPLATE_MANIFEST_NOT_CURRENT', 'The recorded template manifest is not current for this snapshot');
  if (!gates.assessment) block('ASSESSMENT_NOT_READY', 'Source-obligation evidence is not ready', {blockers: summarizeDiagnostics(obligations?.blockers)});
  if (!gates.ruleEvidence) block('RULE_EVIDENCE_NOT_READY', 'Rule-direction/evidence audit has unresolved errors', {diagnostics: summarizeDiagnostics(ruleAudit?.diagnostics)});
  if (!gates.dispositions) block('QUESTION_DISPOSITION_PENDING', 'Source interpretations await explicit human review');
  if (!gates.review) block('REVIEW_NOT_READY', 'Specification does not yet support explicit human review');
  if (!gates.scenarios) block('SCENARIO_EXPECTATION_FAILED', 'Declared independent scenarios did not pass on this snapshot', {replay: replaySummary, failures: summarizeDiagnostics(replay?.failures)});
  if (!gates.run) {
    block('RUN_NOT_CURRENT', 'A current passing formal run receipt is required for the declared independent scenarios', {run: {present: runInfo.present, current: runInfo.currentClaim, passed: runInfo.reportPassed}});
  }
  if (!gates.approval) {
    if (approvalInfo.present) block('APPROVAL_STALE', 'The recorded human approval does not bind this snapshot', {issues: approvalInfo.issues});
    else block('APPROVAL_MISSING', 'No current human approval receipt is present');
  }
  if (!gates.stage) block('COMPOSITION_NOT_APPROVED', `The current candidate head stage is ${document.stage}; only an approved head can be released for downstream development`, {stage: document.stage});
  if (!gates.validationReceipt) block('VALIDATION_RECEIPT_NOT_CURRENT', 'The recorded composition validation receipt does not bind this snapshot as validated');

  const requirementsReady = Object.values(gates).every(Boolean);
  return {
    errors,
    details: {
      specification,
      model,
      compiled,
      legacyCompiled,
      plans,
      dependencyIndex,
      obligations,
      dispositions,
      ruleAudit,
      quality,
      presentation,
      replay,
      replaySummary,
      templates,
      approvalInfo,
      runInfo,
      validationGates,
      validationGatesPassed,
      pins,
      gates,
      blockers,
      requirementsReady,
    },
  };
}

function pinsBind(receiptPins, pins) {
  if (!isPlainObject(receiptPins) || !isPlainObject(pins)) return false;
  let compared = 0;
  for (const key of Object.keys(receiptPins)) {
    if (!Object.hasOwn(pins, key)) continue;
    compared += 1;
    if (!sameValue(receiptPins[key], pins[key])) return false;
  }
  return compared > 0 && sameValue(receiptPins.specHash, pins.specHash);
}

function approvalState(approval, pins) {
  if (approval === null || approval === undefined) return {present: false, current: false, currentClaim: false, bound: false, issues: []};
  if (!isPlainObject(approval)) return {present: true, current: false, currentClaim: false, bound: false, issues: [{key: 'approval', message: 'Approval receipt must be an object'}], error: {code: 'PACKAGE_APPROVAL_INVALID', severity: 'error', path: '/approval', message: 'Approval receipt must be an object'}};
  if (typeof approval.current !== 'boolean') return {present: true, current: false, currentClaim: false, bound: false, issues: [{key: 'current', message: 'approval.current must be boolean'}], error: {code: 'PACKAGE_APPROVAL_INVALID', severity: 'error', path: '/approval/current', message: 'approval.current must be a boolean'}};
  const bound = pinsBind(approval.pins, pins);
  const currentClaim = approval.current === true;
  if (currentClaim && !bound) return {
    present: true, current: false, currentClaim, bound, issues: [{key: 'pins', message: 'Approval claims to be current but its pins do not bind the package snapshot'}],
    error: {code: 'PACKAGE_APPROVAL_STALE_CLAIM', severity: 'error', path: '/approval/pins', message: 'Approval claims to be current but its pins do not bind the package snapshot'},
  };
  return {present: true, current: currentClaim && bound, currentClaim, bound, issues: []};
}

function runState(run, pins, composition) {
  if (run === null || run === undefined) return {present: false, currentClaim: false, current: false, reportPassed: false, reportHash: null, ready: false, issues: []};
  if (!isPlainObject(run)) return {present: true, currentClaim: false, current: false, reportPassed: false, reportHash: null, ready: false, issues: [{key: 'run', message: 'Run receipt must be an object'}], error: {code: 'PACKAGE_RUN_RECEIPT_INVALID', severity: 'error', path: '/execution/run', message: 'Run receipt must be an object'}};
  const computedReportHash = runReportHash(run);
  const hashOk = computedReportHash !== null && run.reportHash === computedReportHash;
  if (!hashOk) return {present: true, currentClaim: run.current === true, current: false, reportPassed: false, reportHash: computedReportHash, ready: false, issues: [{key: 'reportHash', message: 'Run report content hash does not match the recorded reportHash'}], error: {code: 'PACKAGE_RUN_RECEIPT_INVALID', severity: 'error', path: '/execution/run/reportHash', message: 'Run report content hash does not match the recorded reportHash'}};
  if (typeof run.current !== 'boolean') return {present: true, currentClaim: false, current: false, reportPassed: false, reportHash: computedReportHash, ready: false, issues: [{key: 'current', message: 'run.current must be boolean'}], error: {code: 'PACKAGE_RUN_RECEIPT_INVALID', severity: 'error', path: '/execution/run/current', message: 'run.current must be a boolean'}};
  const currentClaim = run.current === true;
  const bound = currentClaim ? pinsBind(run.pins, pins) : true;
  if (currentClaim && !bound) return {present: true, currentClaim, current: false, reportPassed: run.report?.passed === true, reportHash: computedReportHash, ready: false, issues: [{key: 'pins', message: 'Run claims to be current but its pins do not bind the package snapshot'}], error: {code: 'PACKAGE_RUN_STALE_CLAIM', severity: 'error', path: '/execution/run/pins', message: 'Run claims to be current but its pins do not bind the package snapshot'}};
  const runValidation = composition?.runValidation ?? null;
  const runValidationOk = !runValidation || (runValidation.reportHash === computedReportHash && runValidation.passed === (run.report?.passed === true));
  const ready = currentClaim && bound && run.report?.passed === true && runValidationOk;
  return {present: true, currentClaim, current: currentClaim && bound, reportPassed: run.report?.passed === true, reportHash: computedReportHash, ready, issues: runValidationOk ? [] : [{key: 'runValidation', message: 'composition.runValidation does not match the run report'}]};
}

function validationReceiptState(composition, pins, validationGatesPassed) {
  const receipt = composition?.validation ?? null;
  if (!isPlainObject(receipt)) return {present: false, ready: false, reasons: ['missing']};
  const reasons = [];
  if (receipt.schema !== COMPOSITION_VALIDATION_SCHEMA) reasons.push('schema');
  if (receipt.specHash !== pins.specHash) reasons.push('specHash');
  if (receipt.publishable !== true) reasons.push('publishable');
  if (receipt.gatesPassed !== validationGatesPassed) reasons.push('gatesPassed');
  return {present: true, ready: reasons.length === 0, reasons, receipt};
}

// ---------------------------------------------------------------------------
// Envelope validation: package schema + every sub-module schema version is
// checked explicitly. Unknown versions are rejected before any current release.
// ---------------------------------------------------------------------------
function envelopeErrors(pkg, options = {}) {
  const errors = [];
  const add = (code, message, path) => errors.push({code, severity: 'error', message, ...(path ? {path} : {})});
  const supportedPackageSchemas = Array.isArray(options.supportedPackageSchemas) ? options.supportedPackageSchemas : [...SUPPORTED_PACKAGE_SCHEMAS];
  const checkSchema = (value, supported, path, label) => {
    if (value === null || value === undefined) return;
    if (typeof value !== 'string' || !supported.includes(value)) add('PACKAGE_MODULE_SCHEMA_UNSUPPORTED', `${label} schema ${JSON.stringify(value ?? null)} is not supported; supported: ${supported.join(', ')}`, path);
  };
  if (!isPlainObject(pkg)) { add('PACKAGE_INVALID', 'Package must be a JSON object'); return {errors, valid: false}; }
  if (!supportedPackageSchemas.includes(pkg.schema)) {
    add('PACKAGE_SCHEMA_UNSUPPORTED', `Package schema ${JSON.stringify(pkg.schema ?? null)} is not supported; only ${supportedPackageSchemas.join(', ')} may be used for downstream handoff (legacy package schemas stay read-only)`);
    return {errors, valid: false};
  }
  if (!isSafeInt(pkg.revision)) add('PACKAGE_REVISION_INVALID', 'revision must be a nonnegative safe integer', 'revision');
  if (!COMPOSITION_STAGES.includes(pkg.stage)) add('PACKAGE_STAGE_INVALID', `stage must be one of ${COMPOSITION_STAGES.join(', ')}`, 'stage');
  if (typeof pkg.generatedAt !== 'string' || !Number.isFinite(Date.parse(pkg.generatedAt))) add('PACKAGE_GENERATED_AT_INVALID', 'generatedAt must be a valid timestamp', 'generatedAt');
  const required = ['schema', 'packageVersion', 'packageId', 'stage', 'revision', 'generatedAt', 'language', 'specification', 'identity', 'sources', 'source', 'dependencyIndex', 'assessment', 'templates', 'questionDispositions', 'review', 'presentation', 'quality', 'execution', 'composition', 'pins', 'readiness', 'verification', 'capabilities', 'limitations', 'consumerContract', 'manifest'];
  for (const key of required) if (!Object.hasOwn(pkg, key)) add('PACKAGE_FIELD_MISSING', `Required package field ${key} is missing`, key);
  if (errors.length) return {errors, valid: false};
  if (!isPlainObject(pkg.specification)) add('PACKAGE_SPECIFICATION_INVALID', 'specification must be the composed eight-field object', '/specification');
  else {
    const specification = pkg.specification;
    checkSchema(specification.schema, SUPPORTED_SPECIFICATION_SCHEMAS, '/specification/schema', 'composed specification');
    checkSchema(specification.model?.schema, SUPPORTED_MODEL_SCHEMAS, '/specification/model/schema', 'model');
    checkSchema(specification.queryModule?.schema, SUPPORTED_QUERY_MODULE_SCHEMAS, '/specification/queryModule/schema', 'query module');
    checkSchema(specification.provenance?.schema, SUPPORTED_PROVENANCE_SCHEMAS, '/specification/provenance/schema', 'provenance');
    checkSchema(specification.provenance?.obligations?.schema, SUPPORTED_OBLIGATION_SCHEMAS, '/specification/provenance/obligations/schema', 'obligation ledger');
    for (const [index, plan] of (Array.isArray(specification.semanticPlans) ? specification.semanticPlans : []).entries()) checkSchema(plan?.schema, SUPPORTED_SEMANTIC_PLAN_SCHEMAS, `/specification/semanticPlans/${index}/schema`, 'semantic plan');
    for (const [index, scenario] of (Array.isArray(specification.scenarios) ? specification.scenarios : []).entries()) checkSchema(scenario?.schema, SUPPORTED_SCENARIO_SCHEMAS, `/specification/scenarios/${index}/schema`, 'composed scenario');
    for (const [index, binding] of (Array.isArray(specification.presentationBindings) ? specification.presentationBindings : []).entries()) checkSchema(binding?.schema, SUPPORTED_PRESENTATION_BINDING_SCHEMAS, `/specification/presentationBindings/${index}/schema`, 'presentation binding');
    for (const [index, measurement] of (Array.isArray(specification.qualityMeasurements) ? specification.qualityMeasurements : []).entries()) checkSchema(measurement?.schema, SUPPORTED_QUALITY_MEASUREMENT_SCHEMAS, `/specification/qualityMeasurements/${index}/schema`, 'quality measurement');
  }
  if (!isPlainObject(pkg.language)) add('PACKAGE_LANGUAGE_INVALID', 'language block must be an object', 'language');
  else {
    checkSchema(pkg.language.specificationSchema, SUPPORTED_SPECIFICATION_SCHEMAS, '/language/specificationSchema', 'language specification');
    checkSchema(pkg.language.modelSchema, SUPPORTED_MODEL_SCHEMAS, '/language/modelSchema', 'language model');
  }
  if (!isPlainObject(pkg.identity)) add('PACKAGE_IDENTITY_INVALID', 'identity must be an object', 'identity');
  if (!Array.isArray(pkg.sources)) add('PACKAGE_SOURCES_INVALID', 'sources must be an array', 'sources');
  else for (const [index, source] of pkg.sources.entries()) {
    if (!isPlainObject(source) || typeof source.id !== 'string' || typeof source.kind !== 'string' || typeof source.text !== 'string' || !isHashText(source.textHash)) add('PACKAGE_SOURCE_SHAPE_INVALID', 'Each source must carry id/kind/text/textHash', `sources[${index}]`);
  }
  if (!isPlainObject(pkg.source) || typeof pkg.source.current !== 'boolean') add('PACKAGE_SOURCE_STATE_INVALID', 'source.current must be a boolean', 'source.current');
  if (!isPlainObject(pkg.dependencyIndex)) add('PACKAGE_DEPENDENCY_INDEX_INVALID', 'dependencyIndex must be an object', 'dependencyIndex');
  else checkSchema(pkg.dependencyIndex.schema, SUPPORTED_DEPENDENCY_INDEX_SCHEMAS, '/dependencyIndex/schema', 'dependency index');
  if (!isPlainObject(pkg.assessment)) add('PACKAGE_ASSESSMENT_INVALID', 'assessment must be an object', 'assessment');
  else {
    checkSchema(pkg.assessment.schema, SUPPORTED_OBLIGATION_SCHEMAS, '/assessment/schema', 'obligation ledger snapshot');
    checkSchema(pkg.assessment.evaluation?.schema, SUPPORTED_OBLIGATION_EVALUATION_SCHEMAS, '/assessment/evaluation/schema', 'obligation evaluation');
    checkSchema(pkg.assessment.ruleAudit?.schema, SUPPORTED_RULE_AUDIT_SCHEMAS, '/assessment/ruleAudit/schema', 'rule audit');
  }
  if (!isPlainObject(pkg.templates) || !Array.isArray(pkg.templates.selected) || !Array.isArray(pkg.templates.gaps) || !Array.isArray(pkg.templates.diagnostics)) add('PACKAGE_TEMPLATES_INVALID', 'templates must carry selected/gaps/diagnostics arrays', 'templates');
  if (!isPlainObject(pkg.questionDispositions) || !Array.isArray(pkg.questionDispositions.ledger) || !isPlainObject(pkg.questionDispositions.evaluation)) add('PACKAGE_DISPOSITIONS_INVALID', 'questionDispositions must carry a ledger array and evaluation object', 'questionDispositions');
  if (!isPlainObject(pkg.presentation) || !isPlainObject(pkg.quality)) add('PACKAGE_MODULES_INVALID', 'presentation and quality blocks must be objects', 'presentation');
  else checkSchema(pkg.quality.contract?.schema, SUPPORTED_QUALITY_CONTRACT_SCHEMAS, '/quality/contract/schema', 'quality measurement contract');
  if (!isPlainObject(pkg.execution)) add('PACKAGE_EXECUTION_INVALID', 'execution block must be an object', 'execution');
  if (pkg.composition !== null && pkg.composition !== undefined) {
    if (!isPlainObject(pkg.composition)) add('PACKAGE_COMPOSITION_INVALID', 'composition must be an object or null', 'composition');
    else {
      checkSchema(pkg.composition.schema, [COMPOSITION_SCHEMA], '/composition/schema', 'composition');
      checkSchema(pkg.composition.validation?.schema, [COMPOSITION_VALIDATION_SCHEMA], '/composition/validation/schema', 'composition validation');
      checkSchema(pkg.composition.approvedBaselineRef?.schema, [APPROVED_BASELINE_SCHEMA], '/composition/approvedBaselineRef/schema', 'approved baseline');
    }
  }
  if (!isPlainObject(pkg.pins)) add('PACKAGE_PINS_INVALID', 'pins must be an object', 'pins');
  else for (const key of REQUIRED_EXPECTED_PINS) if (!Object.hasOwn(pkg.pins, key)) add('PACKAGE_PIN_MISSING', `pins.${key} is required`, `pins.${key}`);
  if (!isPlainObject(pkg.readiness)) add('PACKAGE_READINESS_INVALID', 'readiness must be an object', 'readiness');
  else if (!isPlainObject(pkg.readiness.gates)) add('PACKAGE_READINESS_INVALID', 'readiness.gates must be an object', 'readiness/gates');
  if (!isPlainObject(pkg.verification)) add('PACKAGE_VERIFICATION_INVALID', 'verification must be an object', 'verification');
  if (pkg.review !== null && pkg.review !== undefined) {
    if (!isPlainObject(pkg.review)) add('PACKAGE_REVIEW_INVALID', 'review must be an object or null', 'review');
    else {
      checkSchema(pkg.review.inheritance?.schema, SUPPORTED_REVIEW_INHERITANCE_SCHEMAS, '/review/inheritance/schema', 'review inheritance receipt');
      checkSchema(pkg.review.reviewScope?.schema, ['aisep-rdl-review-scope/1'], '/review/reviewScope/schema', 'review scope');
    }
  }
  if (pkg.approval !== null && pkg.approval !== undefined && !isPlainObject(pkg.approval)) add('PACKAGE_APPROVAL_INVALID', 'approval must be null or an object', 'approval');
  if (pkg.execution.run !== null && pkg.execution.run !== undefined && !isPlainObject(pkg.execution.run)) add('PACKAGE_RUN_INVALID', 'execution.run must be null or an object', 'execution/run');
  if (!Array.isArray(pkg.limitations)) add('PACKAGE_LIMITATIONS_INVALID', 'limitations must be an array', 'limitations');
  if (!isPlainObject(pkg.consumerContract)) add('PACKAGE_CONSUMER_CONTRACT_INVALID', 'consumerContract must be an object', 'consumerContract');
  if (!isPlainObject(pkg.manifest)) add('PACKAGE_MANIFEST_INVALID', 'manifest must be an object', 'manifest');
  return {errors, valid: errors.length === 0};
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
function packageIdFor({revision, specHash, generatedAt}) {
  return 'aisep-package.' + canonicalHash({schema: REQUIREMENTS_PACKAGE_V4_SCHEMA, revision, specHash, generatedAt}).slice(0, 32);
}

function verificationBlock(evidence, externalRequirements) {
  return {
    schema: 'aisep-requirements-package-verification/1',
    requirementsReadiness: jsonClone(evidence.gates),
    requirementsReady: evidence.requirementsReady,
    modelSimulation: {
      declaredScenarios: evidence.replay ? evidence.replay.scenarios?.length ?? 0 : 0,
      replay: evidence.replaySummary,
      readiness: jsonClone(evidence.compiled?.readiness?.simulation ?? null),
    },
    implementationVerification: 'pending',
    codeGenerationConnected: false,
    externalVerification: 'pending_external',
    externalRequirements: jsonClone(externalRequirements),
    qualityMeasurements: {
      externalVerification: 'pending',
      statuses: (evidence.quality?.contract?.measurements ?? []).map(measurement => measurement.status ?? PENDING_IMPLEMENTATION_VALIDATION),
      offlineStatuses: [...OFFLINE_STATUSES],
      businessAcceptance: false,
      automatesExternalMeasurement: false,
    },
    notes: [
      'Package-owned booleans are not verification credentials; call verifyRequirementsPackageV4 with trusted expectedPins.',
      'A static quality measurement contract is delivered, but no implementation measurement, business acceptance or external verification is claimed.',
      'Independent scenarios replay against the declared expectations inside the package; that replay is not external acceptance.',
    ],
  };
}

const OBJECT_COLLECTIONS = Object.freeze(['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios']);

function assemblePackage(document, evidence) {
  const specification = evidence.specification;
  const model = evidence.model;
  const pins = evidence.pins;
  const externalRequirements = (model?.qualities ?? []).map(quality => jsonClone({
    id: quality.id,
    status: PENDING_IMPLEMENTATION_VALIDATION,
    verified: false,
    target: quality.target ?? null,
    method: quality.verification?.method ?? null,
    procedure: quality.verification?.procedure ?? null,
  }));
  const draft = {
    schema: REQUIREMENTS_PACKAGE_V4_SCHEMA,
    packageVersion: PACKAGE_VERSION,
    packageStage: PACKAGE_STAGE,
    packageId: packageIdFor({revision: document.revision, specHash: pins.specHash, generatedAt: document.generatedAt}),
    stage: document.stage,
    revision: document.revision,
    generatedAt: document.generatedAt,
    language: languageBlock(specification),
    specification: jsonClone(specification),
    identity: jsonClone(evidence.compiled?.identity ?? null),
    sources: (model?.sources ?? []).map(source => jsonClone({id: source.id, kind: source.kind, text: source.text, textHash: textHash(source.text)})),
    source: {current: document.sourceCurrent === true, drift: jsonClone(document.sourceDrift ?? null)},
    sourceSetHash: pins.sourceSetHash,
    dependencyIndex: jsonClone(evidence.dependencyIndex),
    assessment: {
      schema: specification.provenance?.obligations?.schema ?? null,
      ledger: jsonClone(specification.provenance?.obligations ?? null),
      ledgerHash: pins.ledgerHash,
      reviewSchema: document.sourceObligationReview?.schema ?? null,
      review: jsonClone(document.sourceObligationReview ?? null),
      obligationReviewHash: pins.obligationReviewHash,
      assessmentVersion: pins.assessmentVersion,
      assessmentRuleVersion: pins.assessmentRuleVersion,
      evaluation: jsonClone(evidence.obligations),
      ruleAudit: jsonClone(evidence.ruleAudit),
      mappingEvidenceHash: pins.mappingEvidenceHash,
      observationCoverageHash: pins.observationCoverageHash,
      reviewScope: jsonClone(evidence.obligations?.reviewScope ?? null),
      reviewCurrent: evidence.obligations?.reviewCurrent === true,
      reviewStatus: evidence.obligations?.reviewStatus ?? 'required',
    },
    templates: jsonClone(evidence.templates),
    questionDispositions: {
      ledger: jsonClone(document.questionDispositions),
      evaluation: jsonClone(evidence.dispositions),
    },
    review: {
      reviewScope: jsonClone(evidence.obligations?.reviewScope ?? null),
      reviewInheritance: jsonClone(document.reviewInheritance),
      reviewInheritanceHash: pins.reviewInheritanceHash,
      note: 'Inherited local decisions are derived records (humanEvent:false) and never fabricate a second human review event.',
    },
    presentation: {
      schema: 'aisep-requirements-package-presentation/1',
      bindings: jsonClone(specification.presentationBindings ?? []),
      valid: evidence.presentation.valid === true,
      diagnostics: summarizeDiagnostics(evidence.presentation.diagnostics),
      presentationHash: pins.presentationHash,
    },
    quality: {
      schema: 'aisep-requirements-package-quality/1',
      measurements: jsonClone(specification.qualityMeasurements ?? []),
      contract: jsonClone(evidence.quality.contract ?? null),
      identity: jsonClone(evidence.quality.identity ?? null),
      valid: evidence.quality.valid === true,
      complete: evidence.quality.complete === true,
      contractHash: pins.qualityContractHash,
      diagnostics: summarizeDiagnostics(evidence.quality.diagnostics),
      gaps: jsonClone(evidence.quality.gaps ?? []),
    },
    execution: {
      schema: 'aisep-requirements-package-execution/1',
      run: jsonClone(document.run),
      runHistory: jsonClone(document.runHistory ?? []),
      change: jsonClone(document.change),
      replay: jsonClone(evidence.replaySummary),
      declaredScenarioIds: (specification.scenarios ?? []).map(scenario => scenario?.id ?? null),
    },
    composition: jsonClone(document.composition),
    approval: jsonClone(document.approval),
    pins,
    readiness: {
      schema: REQUIREMENTS_READINESS_SCHEMA,
      gates: jsonClone(evidence.gates),
      validationGates: jsonClone(evidence.validationGates),
      validationGatesPassed: evidence.validationGatesPassed,
      requirementsReady: evidence.requirementsReady,
      blockers: jsonClone(evidence.blockers),
    },
    verification: verificationBlock(evidence, externalRequirements),
    capabilities: {
      offlineSnapshotVerification: true,
      externalPinsRequiredForCurrentness: true,
      requirementsReady: evidence.requirementsReady,
      currentWorkspaceVerified: false,
      implementationVerification: false,
      externalQualityVerification: false,
      businessAcceptance: false,
      codeGeneration: false,
      downstreamHandoffAllowed: false,
    },
    limitations: [
      "Specification review and independent behavior simulation do not prove complete natural-language semantic correctness.",
      "External services, production identities and nonfunctional quality have not been measured during this requirements phase; a static measurement contract does not establish implementation verification.",
      "Package ready/currentReady/requirementsReady booleans are not verification credentials; call verifyRequirementsPackageV4 with trusted expectedPins.",
      "Offline verification establishes only snapshot consistency; reporting currentReady/ready requires complete external expectedPins.",
      "implementationVerification remains pending; codeGenerationConnected remains false.",
      "An inherited local review record is derived (humanEvent:false), rather than a second human review event.",
    ],
    consumerContract: {
      consumer: 'downstream-composed-requirements-package-reader',
      packageSchema: REQUIREMENTS_PACKAGE_V4_SCHEMA,
      readOnly: true,
      verificationEntry: 'verifyRequirementsPackageV4(pkg,{expectedPins})',
      consumerEntry: 'consumeRequirementsPackageV4(pkg,{expectedPins})',
      pinsSource: 'trusted current candidate head (getCurrentRequirementsPins) or an append-only consumer identity registry; never copy pins from the package being verified',
      requiresExpectedPins: true,
      minimumExpectedPins: [...MINIMUM_EXPECTED_PINS],
      requiredExpectedPinsForHandoff: [...REQUIRED_EXPECTED_PINS],
      readyRequires: ['valid', 'snapshotReady', 'currentReady', 'requirementsReady'],
      implementationVerification: 'pending',
      externalVerification: 'pending_external',
      codeGenerationConnected: false,
      pendingNeverPassed: [
        'pending source interpretations',
        'external quality measurements',
        'implementation verification',
        'declared independent scenarios whose expectations do not pass',
        'draft/validated candidate heads that are not approved',
      ],
      allowedDownstreamUse: 'versioned development tasks and interface contracts may cite obligation ids, query/plan/scenario ids and quality contracts only after ready verification',
      forbiddenDownstreamUse: [
        'do not treat package-owned booleans as verification',
        'do not copy the package pins into expectedPins',
        'do not treat inferred mappings or synthetic scenario replay as measured behavior',
        'do not claim a delivered business system or verified implementation',
      ],
      requiredOnMismatch: 'report explicit gaps and stop; do not repair the package or trust its own booleans',
    },
    manifest: {
      schema: 'aisep-requirements-package-manifest/4',
      packageSchema: REQUIREMENTS_PACKAGE_V4_SCHEMA,
      packageId: packageIdFor({revision: document.revision, specHash: pins.specHash, generatedAt: document.generatedAt}),
      revision: document.revision,
      generatedAt: document.generatedAt,
      selfHashIncluded: false,
      externalFileHashPolicy: PACKAGE_FILE_POLICY,
      contentHashes: jsonClone(Object.fromEntries(REQUIRED_EXPECTED_PINS.map(key => [key, pins[key]]))),
      counts: {
        sources: (model?.sources ?? []).length,
        objects: OBJECT_COLLECTIONS.reduce((total, collection) => total + (model?.[collection]?.length ?? 0), 0),
        obligations: (specification.provenance?.obligations?.items ?? []).length,
        semanticPlans: (specification.semanticPlans ?? []).length,
        scenarios: (specification.scenarios ?? []).length,
        queries: (specification.queryModule?.queries ?? []).length,
        presentationBindings: (specification.presentationBindings ?? []).length,
        qualityMeasurements: (specification.qualityMeasurements ?? []).length,
        dependencyNodes: (evidence.dependencyIndex?.nodes ?? []).length,
        dependencyEdges: (evidence.dependencyIndex?.edges ?? []).length,
        templates: evidence.templates.selected.length,
        questionDispositions: document.questionDispositions.length,
        runHistory: (document.runHistory ?? []).length,
      },
      verificationEntry: 'verifyRequirementsPackageV4(pkg,{expectedPins})',
      consumerEntry: 'consumeRequirementsPackageV4(pkg,{expectedPins})',
    },
  };
  return draft;
}

/** Truthful, offline composed snapshot. Never asserts currentness. */
export function buildRequirementsPackageV4(view, options = {}) {
  if (!isPlainObject(view)) fail('REQUIREMENTS_PACKAGE_NOT_INITIALIZED', 'Build requires a requirements view');
  const specification = specificationFromView(view, options);
  if (!isPlainObject(specification)) fail('REQUIREMENTS_PACKAGE_COMPOSITION_REQUIRED', 'A composed specification is required to build package v4');
  const revision = options.revision ?? view.revision;
  if (!isSafeInt(revision)) fail('REQUIREMENTS_PACKAGE_REVISION_INVALID', 'revision must be a nonnegative safe integer');
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  if (typeof generatedAt !== 'string' || !Number.isFinite(Date.parse(generatedAt))) fail('REQUIREMENTS_PACKAGE_GENERATED_AT_INVALID', 'generatedAt must be a valid timestamp');
  const document = documentFromView(view, specification, {revision, generatedAt, ...options});
  if (!COMPOSITION_STAGES.includes(document.stage)) fail('REQUIREMENTS_PACKAGE_STAGE_INVALID', `A composed package requires a draft|validated|approved candidate head; got ${String(document.stage)}`);
  const evaluated = evaluateDocument(document);
  const errors = evaluated.errors.filter(item => item.severity === 'error');
  if (errors.length) {
    fail('REQUIREMENTS_PACKAGE_INVALID_STATE', 'The composed requirements state cannot be packaged without internal contradictions', {diagnostics: errors});
  }
  const pkg = assemblePackage(document, evaluated.details);
  pkg.snapshotReady = true;
  pkg.requirementsReady = evaluated.details.requirementsReady;
  // Self-check: the built package must be internally coherent and its recorded
  // readiness must equal the recomputed one. It never claims currentness.
  const selfCheck = verifyRequirementsPackageV4(pkg);
  if (!selfCheck.valid || !selfCheck.snapshotReady) {
    fail('REQUIREMENTS_PACKAGE_SELF_CHECK_FAILED', 'Built package failed its own offline snapshot verification', {diagnostics: selfCheck.diagnostics.filter(item => item.severity === 'error')});
  }
  if (selfCheck.requirementsReady !== evaluated.details.requirementsReady) {
    fail('REQUIREMENTS_PACKAGE_READINESS_INCONSISTENT', 'Build-time readiness differs from recomputed snapshot readiness', {diagnostics: selfCheck.diagnostics});
  }
  pkg.currentReady = false;
  pkg.ready = false;
  pkg.status = selfCheck.requirementsReady ? 'snapshot_ready' : 'partial';
  pkg.blockers = jsonClone(selfCheck.blockers);
  return pkg;
}

/** Pins derived from a trusted current view. Consumers/registries use these as expectedPins. */
export function computeRequirementsPackagePinsV4(view, options = {}) {
  if (!isPlainObject(view)) fail('REQUIREMENTS_PACKAGE_NOT_INITIALIZED', 'Pins require a requirements view');
  const specification = specificationFromView(view, options);
  if (!isPlainObject(specification)) fail('REQUIREMENTS_PACKAGE_COMPOSITION_REQUIRED', 'A composed specification is required for v4 pins');
  const revision = options.revision ?? view.revision;
  if (!isSafeInt(revision)) fail('REQUIREMENTS_PACKAGE_REVISION_INVALID', 'revision must be a nonnegative safe integer');
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const document = documentFromView(view, specification, {revision, generatedAt, ...options});
  if (!COMPOSITION_STAGES.includes(document.stage)) fail('REQUIREMENTS_PACKAGE_STAGE_INVALID', `v4 pins require a composed candidate head; got ${String(document.stage)}`);
  const evaluated = evaluateDocument(document);
  const errors = evaluated.errors.filter(item => item.severity === 'error');
  if (errors.length) fail('REQUIREMENTS_PACKAGE_INVALID_STATE', 'Trusted pins cannot be derived from an inconsistent composed state', {diagnostics: errors});
  return jsonClone(evaluated.details.pins);
}

/**
 * Evaluate the current composed view with the same deterministic evaluator used for
 * packages. Exposed for `getCurrentRequirementsPins` so "current" identity and
 * package identity are derived by one implementation, never by copying the package.
 */
export function evaluateRequirementsPackageView(view, options = {}) {
  const specification = specificationFromView(view, options);
  if (!isPlainObject(specification)) fail('REQUIREMENTS_PACKAGE_COMPOSITION_REQUIRED', 'A composed specification is required');
  const revision = options.revision ?? view.revision;
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const document = documentFromView(view, specification, {revision, generatedAt, ...options});
  if (!COMPOSITION_STAGES.includes(document.stage)) fail('REQUIREMENTS_PACKAGE_STAGE_INVALID', `v4 pins require a composed candidate head; got ${String(document.stage)}`);
  const evaluated = evaluateDocument(document);
  return {
    schema: 'aisep-requirements-package-view-evaluation/1',
    stage: document.stage,
    revision,
    pins: jsonClone(evaluated.details.pins),
    gates: jsonClone(evaluated.details.gates),
    validationGates: jsonClone(evaluated.details.validationGates),
    validationGatesPassed: evaluated.details.validationGatesPassed,
    requirementsReady: evaluated.details.requirementsReady,
    blockers: jsonClone(evaluated.details.blockers),
    errors: evaluated.errors,
    dependencyIndexHash: evaluated.details.pins?.dependencyIndexHash ?? null,
    specHash: evaluated.details.pins?.specHash ?? null,
  };
}

// ---------------------------------------------------------------------------
// Verify
// ---------------------------------------------------------------------------
function claimErrors(pkg, evidence) {
  const errors = [];
  const add = (code, message, path) => errors.push({code, severity: 'error', message, ...(path ? {path} : {})});
  if (pkg.ready === true) add('PACKAGE_READY_CLAIM_UNSUPPORTED', 'A package may not assert ready=true; readiness is established by verification with trusted pins', 'ready');
  if (pkg.currentReady === true) add('PACKAGE_CURRENT_READY_CLAIM_UNSUPPORTED', 'currentReady may not be self-asserted by the package', 'currentReady');
  if (typeof pkg.snapshotReady !== 'boolean') add('PACKAGE_SNAPSHOT_READY_CLAIM_INVALID', 'snapshotReady must be a boolean', 'snapshotReady');
  if (typeof pkg.requirementsReady !== 'boolean') add('PACKAGE_READINESS_CLAIM_INVALID', 'requirementsReady must be a boolean', 'requirementsReady');
  else if (pkg.requirementsReady === true && evidence.requirementsReady !== true) add('PACKAGE_READINESS_CLAIM_UNSUPPORTED', 'The package claims requirements readiness but recomputed evidence does not support it', 'requirementsReady');
  if (!sameValue(pkg.readiness?.requirementsReady, evidence.requirementsReady) && pkg.requirementsReady === evidence.requirementsReady) {
    add('PACKAGE_READINESS_BLOCK_INCONSISTENT', 'readiness.requirementsReady disagrees with the package-level requirementsReady', 'readiness/requirementsReady');
  }
  if (!sameValue(pkg.verification?.requirementsReadiness, evidence.gates)) add('PACKAGE_READINESS_FLAGS_MISMATCH', 'Recorded readiness flags do not match recomputed evidence', 'verification/requirementsReadiness');
  if (pkg.verification?.implementationVerification !== 'pending') add('PACKAGE_IMPLEMENTATION_CLAIM_UNSUPPORTED', 'The package may not claim implementation verification; it is always pending at this stage', 'verification/implementationVerification');
  if (pkg.verification?.codeGenerationConnected === true || pkg.consumerContract?.codeGenerationConnected === true) add('PACKAGE_CODE_GENERATION_CLAIM_UNSUPPORTED', 'The package may not claim connected code generation');
  if (pkg.verification?.externalVerification !== undefined && pkg.verification.externalVerification !== 'pending_external') add('PACKAGE_EXTERNAL_VERIFICATION_CLAIM', 'External verification must remain pending_external', 'verification/externalVerification');
  const modelQualities = (evidence.model?.qualities ?? []).map(item => item.id).sort();
  const external = Array.isArray(pkg.verification?.externalRequirements) ? pkg.verification.externalRequirements : [];
  const externalOk = sameValue(external.map(item => item?.id).sort(), modelQualities)
    && external.every(item => isPlainObject(item) && item.status === PENDING_IMPLEMENTATION_VALIDATION && item.verified !== true);
  if (!externalOk) add('PACKAGE_EXTERNAL_VERIFICATION_CLAIM', 'External requirements must list every declared quality as pending implementation validation and must not claim verification', 'verification/externalRequirements');
  const statuses = Array.isArray(pkg.verification?.qualityMeasurements?.statuses) ? pkg.verification.qualityMeasurements.statuses : [];
  if (statuses.some(status => !OFFLINE_STATUSES.includes(status))) add('PACKAGE_QUALITY_MEASUREMENT_CLAIM', 'A package may not claim a derived implementation measurement status; only offline pending statuses are allowed', 'verification/qualityMeasurements/statuses');
  if (pkg.verification?.qualityMeasurements?.businessAcceptance === true) add('PACKAGE_BUSINESS_ACCEPTANCE_CLAIM', 'A package may not claim business acceptance');
  return errors;
}

/** Recompute package evidence and compare it with external trusted identity pins. */
export function verifyRequirementsPackageV4(pkg, options = {}) {
  const diagnostics = [];
  const add = (severity, code, message, extra = {}) => diagnostics.push({code, severity, message, ...jsonClone(extra)});
  const result = {
    valid: false,
    snapshotReady: false,
    currentReady: false,
    requirementsReady: false,
    ready: false,
    status: 'blocked',
    schema: isPlainObject(pkg) && typeof pkg.schema === 'string' ? pkg.schema : null,
    packageId: isPlainObject(pkg) ? (pkg.packageId ?? null) : null,
    revision: isPlainObject(pkg) && isSafeInt(pkg.revision) ? pkg.revision : null,
    stage: isPlainObject(pkg) ? (pkg.stage ?? null) : null,
    specHash: null,
    diagnostics,
    blockers: [],
    checks: {
      schema: false,
      envelope: false,
      modules: false,
      identity: false,
      language: false,
      sources: false,
      dependencyIndex: false,
      pins: false,
      assessment: false,
      ruleAudit: false,
      dispositions: false,
      plans: false,
      presentation: false,
      quality: false,
      templates: false,
      review: false,
      scenarios: false,
      approval: false,
      run: false,
      readiness: false,
      claims: false,
      expectedPins: false,
    },
    expectedPins: null,
    verifiedPins: null,
  };
  const envelope = envelopeErrors(pkg, options);
  if (!envelope.valid) {
    for (const error of envelope.errors) diagnostics.push(error);
    return result;
  }
  result.checks.envelope = true;
  result.checks.schema = true;
  result.valid = true;
  const document = documentFromPackage(pkg);
  const evaluated = evaluateDocument(document);
  const evidence = evaluated.details;
  for (const error of evaluated.errors) diagnostics.push(error);
  result.specHash = evidence.pins?.specHash ?? null;
  result.checks.modules = evaluated.errors.every(item => item.code !== 'PACKAGE_MODULE_SCHEMA_UNSUPPORTED');

  // 1. Raw source identity: text hashes and the duplicated model source snapshot.
  const model = evidence.model ?? null;
  let sourcesOk = Array.isArray(pkg.sources) && Array.isArray(model?.sources) && pkg.sources.length === model.sources.length;
  if (sourcesOk) {
    for (const [index, source] of pkg.sources.entries()) {
      const modelSource = model.sources[index];
      if (textHash(source.text) !== source.textHash || !isPlainObject(modelSource) || modelSource.id !== source.id || modelSource.kind !== source.kind || modelSource.text !== source.text) sourcesOk = false;
    }
  }
  result.checks.sources = sourcesOk;
  if (!sourcesOk) add('error', 'PACKAGE_SOURCE_MISMATCH', 'Package sources are not an exact, text-hash-verified copy of the composed model sources', {path: 'sources'});

  // 2. Specification identity / language block.
  result.checks.identity = sameValue(pkg.identity, evidence.compiled?.identity ?? null);
  if (!result.checks.identity) add('error', 'PACKAGE_IDENTITY_MISMATCH', 'Recorded specification identity does not match the recomposed specification', {path: 'identity'});
  const expectedLanguage = languageBlock(evidence.specification);
  result.checks.language = sameValue(pkg.language, expectedLanguage);
  if (!result.checks.language) add('error', 'PACKAGE_LANGUAGE_VERSION_MISMATCH', 'Recorded language/module versions do not match the recomputed versions', {path: 'language'});
  const expectedPackageId = packageIdFor({revision: pkg.revision, specHash: evidence.pins?.specHash, generatedAt: pkg.generatedAt});
  if (pkg.packageId !== expectedPackageId) add('error', 'PACKAGE_ID_MISMATCH', 'packageId is not the deterministic identity of this package content', {path: 'packageId'});

  // 3. Dependency index / plans / presentation / quality.
  result.checks.dependencyIndex = sameValue(pkg.dependencyIndex, evidence.dependencyIndex);
  if (!result.checks.dependencyIndex) add('error', 'PACKAGE_DEPENDENCY_INDEX_MISMATCH', 'Recorded dependency index does not match the recomputed composed graph', {path: 'dependencyIndex'});
  result.checks.plans = evidence.plans?.valid === true;
  if (!result.checks.plans) add('error', 'PACKAGE_SEMANTIC_PLANS_INVALID', 'Embedded semantic plans are not structurally valid', {path: 'specification/semanticPlans', diagnostics: summarizeDiagnostics(evidence.plans?.diagnostics)});
  result.checks.presentation = sameValue(pkg.presentation?.valid, evidence.presentation.valid)
    && sameValue(pkg.presentation?.diagnostics, summarizeDiagnostics(evidence.presentation.diagnostics))
    && sameValue(pkg.presentation?.bindings, evidence.specification?.presentationBindings ?? []);
  if (!result.checks.presentation) add('error', 'PACKAGE_PRESENTATION_MISMATCH', 'Recorded presentation validation does not match the recomputed composed bindings', {path: 'presentation'});
  result.checks.quality = sameValue(pkg.quality?.contract, evidence.quality?.contract ?? null)
    && sameValue(pkg.quality?.identity, evidence.quality?.identity ?? null)
    && sameValue(pkg.quality?.valid, evidence.quality.valid)
    && sameValue(pkg.quality?.complete, evidence.quality.complete);
  if (!result.checks.quality) add('error', 'PACKAGE_QUALITY_CONTRACT_MISMATCH', 'Recorded quality measurement contract does not match the recomputed contract', {path: 'quality'});

  // 4. Assessment / rule audit / dispositions.
  result.checks.assessment = sameValue(pkg.assessment?.ledger, evidence.specification?.provenance?.obligations ?? null)
    && sameValue(pkg.assessment?.review, document.sourceObligationReview)
    && sameValue(pkg.assessment?.evaluation, evidence.obligations ?? null)
    && sameValue(pkg.assessment?.ledgerHash, evidence.pins?.ledgerHash)
    && sameValue(pkg.assessment?.mappingEvidenceHash, evidence.pins?.mappingEvidenceHash)
    && sameValue(pkg.assessment?.observationCoverageHash, evidence.pins?.observationCoverageHash);
  if (!result.checks.assessment) add('error', 'PACKAGE_ASSESSMENT_MISMATCH', 'Recorded source-obligation evidence does not match the recomputed evidence', {path: 'assessment'});
  result.checks.ruleAudit = sameValue(pkg.assessment?.ruleAudit, evidence.ruleAudit ?? null);
  if (!result.checks.ruleAudit) add('error', 'PACKAGE_RULE_AUDIT_MISMATCH', 'Recorded rule-evidence audit does not match the recomputed audit', {path: 'assessment/ruleAudit'});
  result.checks.dispositions = sameValue(pkg.questionDispositions?.ledger, document.questionDispositions)
    && sameValue(pkg.questionDispositions?.evaluation, evidence.dispositions ?? null);
  if (!result.checks.dispositions) add('error', 'PACKAGE_DISPOSITION_EVALUATION_MISMATCH', 'Recorded question-disposition evaluation does not match the recomputed evaluation', {path: 'questionDispositions'});

  // 5. Templates / review inheritance / receipts.
  const expectedTemplateHash = templateSelectedHash(pkg.templates?.selected ?? []);
  const expectedTemplateManifestPinsHash = templateManifestPinsHash(pkg.templates?.manifest?.pins ?? null);
  result.checks.templates = pkg.pins?.templateHash === expectedTemplateHash
    && pkg.pins?.templateManifestPinsHash === expectedTemplateManifestPinsHash
    && pkg.pins?.templateManifestHash === expectedTemplateManifestPinsHash
    && sameValue(pkg.templates?.templateHash, expectedTemplateHash)
    && sameValue(pkg.templates?.templateManifestPinsHash, expectedTemplateManifestPinsHash);
  if (!result.checks.templates) add('error', 'PACKAGE_TEMPLATE_PIN_MISMATCH', 'Template/adapter pins do not match the embedded template assessment', {path: 'templates'});
  result.checks.review = sameValue(pkg.review?.reviewInheritance, document.reviewInheritance)
    && sameValue(pkg.review?.reviewScope, evidence.obligations?.reviewScope ?? null)
    && pkg.pins?.reviewInheritanceHash === evidence.pins?.reviewInheritanceHash;
  if (!result.checks.review) add('error', 'PACKAGE_REVIEW_SCOPE_MISMATCH', 'Recorded review/inheritance evidence does not match the recomputed evidence', {path: 'review'});
  if (evidence.approvalInfo.error) add('error', evidence.approvalInfo.error.code, evidence.approvalInfo.error.message, {path: evidence.approvalInfo.error.path});
  if (evidence.runInfo.error) add('error', evidence.runInfo.error.code, evidence.runInfo.error.message, {path: evidence.runInfo.error.path});
  result.checks.approval = sameValue(pkg.approval, document.approval)
    && pkg.pins?.approvalRecordHash === evidence.pins?.approvalRecordHash
    && !evidence.approvalInfo.error;
  if (!result.checks.approval) add('error', 'PACKAGE_APPROVAL_HASH_MISMATCH', 'Approval receipt does not match its content hash', {path: 'approval'});
  if (evidence.approvalInfo.currentClaim && !evidence.approvalInfo.bound) {
    add('error', 'PACKAGE_APPROVAL_STALE_CLAIM', 'Approval claims to be current but its pins do not bind the package snapshot', {path: 'approval/pins'});
  }
  if (document.stage !== 'approved' && document.approval?.current === true) {
    add('error', 'PACKAGE_STAGE_APPROVAL_CONFLICT', 'A non-approved candidate head may not carry a current approval claim', {path: 'approval/current'});
  }
  // The historical baseline is read-only: it may never be presented as the current
  // approval, and it must keep its versioned historical marker.
  const approvedBaselineRef = pkg.composition?.approvedBaselineRef ?? null;
  if (approvedBaselineRef !== null && !isPlainObject(approvedBaselineRef)) {
    add('error', 'PACKAGE_APPROVED_BASELINE_INVALID', 'composition.approvedBaselineRef must be null or a historical baseline object', {path: 'composition/approvedBaselineRef'});
  } else if (approvedBaselineRef !== null && (approvedBaselineRef.schema !== APPROVED_BASELINE_SCHEMA || approvedBaselineRef.historical !== true)) {
    add('error', 'PACKAGE_APPROVED_BASELINE_INVALID', 'composition.approvedBaselineRef must stay a versioned historical-only reference', {path: 'composition/approvedBaselineRef'});
  }
  if (pkg.composition && pkg.composition.stage !== pkg.stage) {
    add('error', 'PACKAGE_STAGE_MISMATCH', 'composition.stage must equal the current candidate-head stage', {path: 'composition/stage'});
  }
  // Run receipt integrity always; a run claiming currentness must bind the snapshot.
  const expectedRunHash = runReportHash(document.run);
  const expectedRunPins = jsonClone(Object.fromEntries(Object.keys(pkg.pins ?? {}).map(key => [key, evidence.pins?.[key] ?? null])));
  result.checks.run = (document.run === null || document.run === undefined)
    ? pkg.pins?.runReportHash === null
    : expectedRunHash !== null && pkg.pins?.runReportHash === document.run.reportHash && document.run.reportHash === expectedRunHash
      && (!document.run.current || pinsBind(document.run.pins, expectedRunPins));
  if (!result.checks.run) add('error', 'PACKAGE_RUN_RECEIPT_INVALID', 'Run receipt/report hash/pins are internally inconsistent', {path: 'execution/run'});

  // 6. Declared independent scenario replay (recomputed offline, never auto-filled).
  const replaySummary = evidence.replaySummary;
  result.checks.scenarios = sameValue(pkg.execution?.replay, replaySummary);
  if (!result.checks.scenarios) add('error', 'PACKAGE_SCENARIO_REPLAY_MISMATCH', 'Recorded independent-scenario replay does not match the recomputed replay', {path: 'execution/replay'});
  if (replaySummary === null && (evidence.specification?.scenarios ?? []).length > 0) add('error', 'PACKAGE_SCENARIO_REPLAY_MISSING', 'Declared composed scenarios require a replay record', {path: 'execution/replay'});

  // 7. Embedded pins must equal the pins recomputed from package content.
  if (evidence.pins) {
    for (const key of REQUIRED_EXPECTED_PINS) {
      if (!Object.hasOwn(pkg.pins ?? {}, key)) continue;
      if (!sameValue(pkg.pins[key], evidence.pins[key])) add('error', 'PACKAGE_PIN_MISMATCH', `pins.${key} does not match the recomputed snapshot identity`, {path: `pins.${key}`});
    }
    result.checks.pins = Object.keys(evidence.pins).every(key => sameValue(pkg.pins?.[key], evidence.pins[key]));
  }
  if (!result.checks.pins) add('error', 'PACKAGE_PIN_MISMATCH', 'Embedded pins are not the recomputed identity of the package content', {path: 'pins'});

  // 8. Recorded readiness must equal recomputed readiness (no forged gate booleans).
  const expectedGateBooleans = Object.fromEntries(Object.entries(evidence.gates).map(([key, ready]) => [key, ready === true]));
  result.checks.readiness = sameValue(pkg.readiness?.gates, expectedGateBooleans)
    && sameValue(pkg.readiness?.requirementsReady, evidence.requirementsReady)
    && pkg.requirementsReady === evidence.requirementsReady;
  if (!result.checks.readiness) add('error', 'PACKAGE_READINESS_GATES_MISMATCH', 'Recorded readiness gates do not match the recomputed readiness', {path: 'readiness'});

  // 9. Package-owned claims are never trusted.
  const claims = claimErrors(pkg, evidence);
  for (const error of claims) diagnostics.push(error);
  result.checks.claims = claims.length === 0;

  // 10. External trusted pins: the only path to currentReady.
  result.gates = jsonClone(evidence.gates);
  result.requirementsReady = evidence.requirementsReady === true;
  result.blockers = jsonClone(evidence.blockers ?? []);
  for (const blocker of result.blockers) {
    const {code, message, ...rest} = blocker;
    add('warning', code, message, {blocker: true, ...rest});
  }
  let currentPinsOk = false;
  if (options.expectedPins === undefined) {
    add('info', 'EXPECTED_PINS_REQUIRED', 'No trusted expectedPins were supplied; only snapshot internals were verified and currentReady/ready must stay false');
  } else if (!isPlainObject(options.expectedPins)) {
    add('warning', 'EXPECTED_PINS_INVALID', 'expectedPins must be a plain object of trusted current-head/registry pins');
    result.expectedPins = {provided: true, complete: false, mismatches: []};
  } else {
    const expected = options.expectedPins;
    const unknownKeys = Object.keys(expected).filter(key => !PINS_KEYS.has(key));
    if (unknownKeys.length) add('warning', 'EXPECTED_PINS_UNKNOWN_KEY', 'expectedPins contains unsupported keys', {keys: unknownKeys.slice(0, 8)});
    const missing = MINIMUM_EXPECTED_PINS.filter(key => !Object.hasOwn(expected, key));
    if (missing.length) add('warning', 'EXPECTED_PINS_INCOMPLETE', 'expectedPins does not bind the minimum identity set; currentReady stays false', {missing});
    const actual = evidence.pins ?? {};
    const mismatches = [];
    for (const key of PINS_KEYS) {
      if (!Object.hasOwn(expected, key)) continue;
      if (!sameValue(expected[key], actual[key] ?? null)) {
        mismatches.push({key, expected: expected[key] ?? null, actual: actual[key] ?? null});
        add('warning', 'PACKAGE_CURRENT_PIN_MISMATCH', `Trusted expected pin ${key} does not match this snapshot`, {path: `expectedPins.${key}`, expected: expected[key] ?? null, actual: actual[key] ?? null});
      }
    }
    result.expectedPins = {provided: true, complete: missing.length === 0, mismatches};
    currentPinsOk = missing.length === 0 && mismatches.length === 0;
    result.checks.expectedPins = currentPinsOk;
    if (currentPinsOk) result.verifiedPins = jsonClone(Object.fromEntries(Object.keys(expected).filter(key => PINS_KEYS.has(key)).map(key => [key, actual[key] ?? null])));
  }

  // 11. Final status axes.
  result.diagnostics = diagnostics;
  const hasError = diagnostics.some(item => item.severity === 'error');
  result.snapshotReady = !hasError;
  result.currentReady = result.snapshotReady && currentPinsOk;
  result.ready = result.snapshotReady && result.currentReady && result.requirementsReady;
  result.status = result.ready ? 'ready' : (!result.snapshotReady ? 'blocked' : 'partial');
  return result;
}

// ---------------------------------------------------------------------------
// Consume: verify first, then expose only explicit read-only fields.
// ---------------------------------------------------------------------------
function objectRefs(model, collection) {
  return (model?.[collection] ?? []).map(item => jsonClone({id: item.id, name: item.name ?? null, objectHash: hashBytes(JSON.stringify(item))}));
}

/** Minimal downstream consumer: verify first, then expose only explicit fields. */
export function consumeRequirementsPackageV4(pkg, options = {}) {
  const verification = verifyRequirementsPackageV4(pkg, options);
  const projected = {
    schema: REQUIREMENTS_CONSUMER_VIEW_V4_SCHEMA,
    ok: false,
    code: 'PACKAGE_NOT_READY',
    status: verification.status,
    package: {
      schema: isPlainObject(pkg) ? (pkg.schema ?? null) : null,
      packageId: isPlainObject(pkg) ? (pkg.packageId ?? null) : null,
      revision: isPlainObject(pkg) ? (pkg.revision ?? null) : null,
      stage: isPlainObject(pkg) ? (pkg.stage ?? null) : null,
      generatedAt: isPlainObject(pkg) ? (pkg.generatedAt ?? null) : null,
      specHash: verification.specHash,
    },
    readiness: {
      valid: verification.valid,
      snapshotReady: verification.snapshotReady,
      currentReady: verification.currentReady,
      requirementsReady: verification.requirementsReady,
      ready: verification.ready,
    },
    diagnostics: verification.diagnostics,
    blockers: verification.blockers,
  };
  const reject = code => ({...projected, code});
  if (!verification.valid) return reject('PACKAGE_INVALID');
  if (!verification.snapshotReady) return reject('PACKAGE_SNAPSHOT_INVALID');
  if (!verification.currentReady) return reject('PACKAGE_NOT_CURRENT');
  if (!verification.requirementsReady) return reject('REQUIREMENTS_NOT_READY');
  const expectedPins = options.expectedPins;
  const missingHandoffPins = isPlainObject(expectedPins) ? REQUIRED_EXPECTED_PINS.filter(key => !Object.hasOwn(expectedPins, key)) : [...REQUIRED_EXPECTED_PINS];
  if (!isPlainObject(expectedPins) || missingHandoffPins.length || !isHashText(expectedPins.specHash) || !isHashText(expectedPins.implementationHash) || !isHashText(expectedPins.approvalRecordHash)) {
    return {...reject('CONSUMER_PINS_INCOMPLETE'), missingPins: missingHandoffPins};
  }
  const specification = pkg.specification;
  const model = specification?.model;
  const ledger = specification?.provenance?.obligations ?? null;
  const review = pkg.assessment?.review ?? null;
  if (!ledger || !Array.isArray(ledger.items) || !review) return reject('CONSUMER_REVIEW_MISSING');
  const unmapped = ledger.items.filter(item => item?.representation !== 'mapped');
  if (unmapped.length) return {...reject('CONSUMER_UNMAPPED_OBLIGATIONS'), blockers: [...projected.blockers, {code: 'UNMAPPED_OBLIGATIONS', message: 'Obligations are not fully mapped to current DSL objects', obligations: unmapped.map(item => item.id).slice(0, 8)}]};
  const pending = pkg.questionDispositions?.evaluation?.pendingSourceResolutions ?? [];
  if (pending.length) return reject('CONSUMER_PENDING_DISPOSITIONS');
  if (pkg.verification?.implementationVerification !== 'pending') return reject('CONSUMER_IMPLEMENTATION_CLAIM');
  if (pkg.verification?.codeGenerationConnected === true || pkg.consumerContract?.codeGenerationConnected === true) return reject('CONSUMER_CODE_GENERATION_CLAIM');
  const external = Array.isArray(pkg.verification?.externalRequirements) ? pkg.verification.externalRequirements : [];
  if (external.some(item => item?.verified === true || item?.status !== PENDING_IMPLEMENTATION_VALIDATION)) return reject('CONSUMER_EXTERNAL_VERIFICATION_CLAIM');
  if (pkg.verification?.qualityMeasurements?.businessAcceptance === true) return reject('CONSUMER_BUSINESS_ACCEPTANCE_CLAIM');
  const assumptions = [];
  const obligations = ledger.items.map(item => {
    const evidenceForms = [...new Set((item.ruleEvidence ?? []).map(entry => entry.form))];
    for (const entry of item.ruleEvidence ?? []) {
      if (entry.form !== 'assumption') continue;
      for (const assumption of entry.assumptions ?? []) assumptions.push(jsonClone({obligationId: item.id, objectId: entry.objectId, path: entry.path, assumption}));
    }
    return jsonClone({
      id: item.id,
      kind: item.kind,
      representation: item.representation,
      sourceSpan: item.sourceSpan,
      objectRefs: item.objectRefs,
      mappings: item.mappings ?? [],
      evidenceForms,
      hasAssumption: evidenceForms.includes('assumption'),
    });
  });
  const queries = (specification.queryModule?.queries ?? []).map(query => jsonClone({
    id: query.id,
    name: query.name ?? null,
    sourceRefs: query.sourceRefs ?? [],
    resultType: query.resultType,
    orderBy: query.orderBy ?? [],
    window: query.window ?? null,
    hasTypedContract: true,
  }));
  const scenarios = (specification.scenarios ?? []).map(scenario => jsonClone({
    id: scenario.id,
    name: scenario.name ?? null,
    acceptanceIds: scenario.acceptanceIds ?? [],
    stepIds: (scenario.steps ?? []).map(step => step.id),
    stepKinds: (scenario.steps ?? []).map(step => step.kind),
    independentExpectations: true,
  }));
  const plans = (specification.semanticPlans ?? []).map(plan => jsonClone({
    id: plan.id,
    obligationIds: plan.obligationIds ?? [],
    operationId: plan.operationId ?? null,
    mappings: (plan.mappings ?? []).map(mapping => ({slot: mapping.slot, targetKind: mapping.targetKind, objectId: mapping.objectId, path: mapping.path})),
  }));
  const qualityContracts = (pkg.quality?.contract?.measurements ?? []).map(measurement => jsonClone({
    id: measurement.id,
    qualityId: measurement.qualityId,
    metric: measurement.metric,
    operator: measurement.operator,
    target: measurement.target,
    unit: measurement.unit,
    workload: measurement.workload ?? null,
    setup: measurement.setup ?? null,
    procedure: measurement.procedure ?? null,
    status: measurement.status ?? PENDING_IMPLEMENTATION_VALIDATION,
    verified: false,
    externalVerification: 'pending',
  }));
  const gaps = [];
  if (assumptions.length) gaps.push({code: 'ASSUMPTIONS_REMAIN', message: 'Reviewed assumption-form evidence remains an assumption, not verified behavior', count: assumptions.length});
  if ((model?.qualities ?? []).length) gaps.push({code: 'EXTERNAL_VERIFICATION_PENDING', message: 'External quality measurements have not been performed', count: (model.qualities ?? []).length});
  if (qualityContracts.length) gaps.push({code: 'QUALITY_MEASUREMENT_PENDING', message: 'The static measurement contract is delivered but not measured', count: qualityContracts.length});
  gaps.push({code: 'IMPLEMENTATION_VERIFICATION_PENDING', message: 'No implementation exists; implementation verification remains pending'});
  if ((pkg.review?.reviewInheritance?.inherited ?? []).length) gaps.push({code: 'REVIEW_DECISIONS_INHERITED', message: 'Local review decisions were inherited by exact scope identity; the full specification still required a new approval', count: pkg.review.reviewInheritance.inherited.length});
  return {
    ...projected,
    ok: true,
    code: 'PACKAGE_READY',
    requirementsReady: true,
    snapshotReady: true,
    currentReady: true,
    ready: true,
    handoff: {
      allowed: true,
      readOnly: true,
      implementationVerification: 'pending',
      externalVerification: 'pending_external',
      codeGenerationConnected: false,
      assumptionAcknowledgementRequired: assumptions.length > 0,
      externalMeasurementRequired: qualityContracts.length > 0,
      businessAcceptance: false,
    },
    requirements: {
      modelSchema: model?.schema ?? null,
      id: model?.id ?? null,
      title: model?.title ?? null,
      sourceCount: (model?.sources ?? []).length,
      objectCounts: Object.fromEntries(OBJECT_COLLECTIONS.map(collection => [collection, (model?.[collection] ?? []).length])),
      expressionVersion: specification.identity?.expressionVersion ?? pkg.identity?.expressionVersion ?? null,
    },
    specificationIdentity: jsonClone(pkg.identity),
    sources: (pkg.sources ?? []).map(source => jsonClone({id: source.id, kind: source.kind, textHash: source.textHash, chars: source.text.length})),
    obligations,
    assumptions,
    plans,
    queries,
    scenarios,
    acceptance: objectRefs(model, 'acceptance'),
    actions: objectRefs(model, 'actions'),
    constraints: objectRefs(model, 'constraints'),
    entities: objectRefs(model, 'entities'),
    qualityContracts,
    presentation: {
      presentationHash: pkg.presentation?.presentationHash ?? null,
      bindings: (pkg.presentation?.bindings ?? []).map(binding => jsonClone({id: binding.id, targetObjectId: binding.targetObjectId ?? null, kind: binding.kind ?? null})),
    },
    dependencyIndex: {
      schema: pkg.dependencyIndex?.schema ?? null,
      indexHash: pkg.dependencyIndex?.indexHash ?? null,
      nodeCount: (pkg.dependencyIndex?.nodes ?? []).length,
      edgeCount: (pkg.dependencyIndex?.edges ?? []).length,
    },
    review: {
      reviewScopeHash: pkg.review?.reviewScope?.scopeHash ?? null,
      reviewInheritanceHash: pkg.review?.reviewInheritanceHash ?? null,
      inheritedDecisionCount: (pkg.review?.reviewInheritance?.inherited ?? []).length,
    },
    execution: {
      runReportHash: pkg.execution?.run?.reportHash ?? null,
      runPassed: pkg.execution?.run?.report?.passed === true,
      replay: jsonClone(pkg.execution?.replay ?? null),
      change: jsonClone(pkg.execution?.change ?? null),
    },
    quality: {
      contractHash: pkg.quality?.contractHash ?? null,
      complete: pkg.quality?.complete === true,
      externalVerification: 'pending_external',
      businessAcceptance: false,
    },
    templates: (pkg.templates?.selected ?? []).map(template => jsonClone({id: template.id, contentHash: template.contentHash, adapterVersion: template.adapterVersion, sourceRef: template.sourceRef ?? null})),
    verifiedPins: verification.verifiedPins,
    gaps,
    limitations: jsonClone(pkg.limitations ?? []),
    consumerNotes: [
      'This projection identifies composed requirement objects, queries, plans, scenarios and quality contracts; it does not generate executable business code, run a harness or deploy a system.',
      'Assumption-form rule evidence is surfaced as an open assumption and is never reported as verified behavior.',
      'Independent scenario replay proves only that the declared expectations hold for this snapshot; it is not external acceptance.',
      'External quality measurement and implementation verification remain pending after handoff.',
      'Differences between these contracts and any downstream mapping must be reported as explicit gaps, not silently adopted.',
    ],
  };
}
