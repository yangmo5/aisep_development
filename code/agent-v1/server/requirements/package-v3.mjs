// Verifiable requirements package v3 and its read-only consumer contract.
//
// This module is deliberately pure: it never touches the filesystem, never calls a
// model provider, owns no clock beyond the optional `generatedAt` input, and never
// grants write authority. It snapshots an already-computed requirements view into a
// versioned handoff package, re-derives every hash/pin that can be derived offline,
// and compares the package against *externally supplied* trusted pins. A package's
// own booleans are never accepted as proof of readiness or currentness.
//
// Three orthogonal status axes are deliberately separate:
//   requirementsReady : the snapshot evidence itself supports downstream requirements use
//   snapshotReady     : the package content is internally coherent (hashes/derived fields)
//   currentReady      : the snapshot matches trusted pins for the current workspace
// `ready` is true only when all three hold and an external verifier supplied trusted pins.
import {hash, hashBytes} from '../dsl/hash.mjs';
import {compileRequirementModel} from './model.mjs';
import {ASSESSMENT_VERSION, evaluateSourceObligations, ledgerContentHash, modelHash, sourceHash, sourceSetHash} from './source-obligations.mjs';
import {auditRuleEvidence} from './rule-audit.mjs';
import {evaluateQuestionDispositions} from './question-dispositions.mjs';

export const REQUIREMENTS_PACKAGE_V3_SCHEMA = 'aisep-requirements-package/3';
export const REQUIREMENTS_CONSUMER_VIEW_SCHEMA = 'aisep-requirements-consumer-view/1';
export const PACKAGE_VERSION = 3;
export const PACKAGE_STAGE = 'requirements_specification';
export const SUPPORTED_MODEL_SCHEMAS = Object.freeze(['aisep-requirements-model/1', 'aisep-requirements-model/2']);
export const SUPPORTED_PACKAGE_SCHEMAS = Object.freeze([REQUIREMENTS_PACKAGE_V3_SCHEMA]);

// Everything an external consumer/approval registry must pin. The package cannot
// prove currentness with its own values; these must be read from the current
// workspace or a consumer-maintained approval identity registry.
export const REQUIRED_EXPECTED_PINS = Object.freeze([
  'revision',
  'sourceSetHash',
  'modelHash',
  'semanticHash',
  'presentationHash',
  'templateHash',
  'templateAssessmentHash',
  'templateManifestPinsHash',
  'adapterSetHash',
  'implementationHash',
  'assessmentVersion',
  'ledgerHash',
  'obligationReviewHash',
  'dispositionSetHash',
  'approvalRecordHash',
  'runReportHash',
  'sourceCurrent',
]);

// Minimum identity set for `currentReady`. It still binds every content digest
// that can be recomputed offline; runtime/approval identity remains externally
// pinned when present.
export const MINIMUM_EXPECTED_PINS = Object.freeze([
  'revision',
  'sourceSetHash',
  'modelHash',
  'semanticHash',
  'templateHash',
  'templateManifestPinsHash',
  'assessmentVersion',
  'ledgerHash',
  'dispositionSetHash',
  'sourceCurrent',
]);

const PINS_KEYS = new Set(REQUIRED_EXPECTED_PINS);
const fail = (code, message, details = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  if (details.diagnostics) error.diagnostics = details.diagnostics;
  throw error;
};
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const jsonClone = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
const isSafeInt = value => Number.isSafeInteger(value) && value >= 0;
const isHashText = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const textHash = value => hashBytes(typeof value === 'string' ? value : '');
const sameValue = (left, right) => {
  try { return hash(jsonClone(left)) === hash(jsonClone(right)); } catch { return false; }
};
const defaultTemplates = templates => isPlainObject(templates)
  ? {
    selected: Array.isArray(templates.selected) ? templates.selected : [],
    gaps: Array.isArray(templates.gaps) ? templates.gaps : [],
    questions: Array.isArray(templates.questions) ? templates.questions : [],
    diagnostics: Array.isArray(templates.diagnostics) ? templates.diagnostics : [],
    suggestions: Array.isArray(templates.suggestions) ? templates.suggestions : [],
  }
  : {selected: [], gaps: [], questions: [], diagnostics: [], suggestions: []};
const reviewHash = review => review ? hash(JSON.stringify(jsonClone(review))) : null;
const approvalRecordContent = approval => jsonClone(Object.fromEntries(
  ['pins', 'reviewText', 'coverage', 'reviewedDispositions', 'authority', 'recordedAt']
    .filter(key => Object.hasOwn(approval, key))
    .map(key => [key, approval[key]]),
));
const approvalRecordHash = approval => approval ? hash(JSON.stringify(approvalRecordContent(approval))) : null;
const runReportHash = run => run && isPlainObject(run.report) ? hash(run.report) : null;
const implementationPin = (view, options = {}) => {
  if (options.implementationHash !== undefined) {
    if (!isHashText(options.implementationHash)) fail('REQUIREMENTS_PACKAGE_IMPLEMENTATION_HASH_INVALID', 'implementationHash must be a SHA-256 digest');
    return options.implementationHash;
  }
  const candidates = [view?.approval?.pins?.implementationHash, view?.run?.pins?.implementationHash];
  return candidates.find(isHashText) ?? null;
};
function templatePins(templates) {
  const selected = Array.isArray(templates?.selected) ? templates.selected : [];
  return {
    templateHash: hash(selected),
    templateAssessmentHash: hash({
      selected,
      gaps: templates?.gaps ?? [],
      questions: templates?.questions ?? [],
      diagnostics: templates?.diagnostics ?? [],
    }),
    adapterSetHash: hash(selected.map(template => ({id: template.id, adapterVersion: template.adapterVersion, contentHash: template.contentHash}))),
  };
}

function summarizeCompilation(model, compilation, templateBlockers) {
  return jsonClone({
    schema: 'aisep-requirements-compilation-summary/1',
    modelSchema: model?.schema ?? null,
    valid: compilation?.valid === true,
    semanticHash: compilation?.semanticHash ?? null,
    presentationHash: compilation?.presentationHash ?? null,
    templateBlockers: Array.isArray(templateBlockers) ? templateBlockers : [],
    readiness: compilation?.readiness ?? null,
    diagnostics: compilation?.diagnostics ?? [],
    scope: compilation?.scope ?? null,
  });
}
function summarizeObligationEvaluation(evaluation) {
  if (!evaluation) return null;
  return jsonClone({
    schema: evaluation.schema,
    assessmentVersion: evaluation.assessmentVersion,
    ready: evaluation.ready === true,
    reviewCurrent: evaluation.reviewCurrent === true,
    ledgerHash: evaluation.ledgerHash ?? null,
    sourceSetHash: evaluation.sourceSetHash ?? null,
    modelHash: evaluation.modelHash ?? null,
    counts: evaluation.counts ?? null,
    blockers: evaluation.blockers ?? [],
    unreviewedSourceIds: evaluation.unreviewedSourceIds ?? [],
    sourceCoverage: evaluation.sourceCoverage ?? [],
  });
}
function summarizeRuleAudit(audit) {
  if (!audit) return null;
  return jsonClone(audit);
}
function summarizeDispositionEvaluation(evaluation) {
  if (!evaluation) return null;
  const brief = item => jsonClone({
    id: item?.id ?? null,
    proposalHash: item?.proposalHash ?? null,
    questionId: item?.questionId ?? null,
    status: item?.status ?? null,
    decision: item?.decision?.decision ?? null,
  });
  return jsonClone({
    schema: evaluation.schema,
    pendingSourceResolutions: (evaluation.pendingSourceResolutions ?? []).map(brief),
    acceptedSourceResolutions: (evaluation.acceptedSourceResolutions ?? []).map(brief),
    staleSourceResolutions: (evaluation.staleSourceResolutions ?? []).map(brief),
    rejectedSourceResolutions: (evaluation.rejectedSourceResolutions ?? []).map(brief),
    supersededSourceResolutions: (evaluation.supersededSourceResolutions ?? []).map(brief),
    needsInformationQuestionIds: evaluation.needsInformationQuestionIds ?? [],
    pendingDispositionSetHash: evaluation.pendingDispositionSetHash ?? null,
    dispositionSetHash: evaluation.dispositionSetHash ?? null,
    reviewBlockers: evaluation.reviewBlockers ?? [],
    specificationBlockers: evaluation.specificationBlockers ?? [],
    readyForReview: evaluation.readyForReview === true,
    scope: evaluation.scope ?? null,
  });
}

// Reproduce the service evaluation (model + templates + disposition ledger) without
// importing service.mjs: this module must stay free of filesystem/transaction deps.
function evaluateModelEvidence({model, templates, questionDispositions}) {
  const compiled = compileRequirementModel(model);
  const templateBlockers = [
    ...defaultTemplates(templates).gaps.filter(gap => gap?.blocking),
    ...defaultTemplates(templates).diagnostics.filter(diagnostic => diagnostic?.severity === 'error'),
  ];
  const specification = compiled.readiness.specification;
  const original = {
    ...compiled,
    readiness: {
      ...compiled.readiness,
      specification: {
        ready: specification.ready && templateBlockers.length === 0,
        blockers: [...specification.blockers, ...templateBlockers.map(blocker => blocker.message ?? blocker.code)],
      },
    },
  };
  const dispositionEvaluation = evaluateQuestionDispositions(model, Array.isArray(questionDispositions) ? questionDispositions : [], original);
  const accepted = new Set(dispositionEvaluation.acceptedSourceResolutions.map(item => item.questionId));
  const pending = new Set(dispositionEvaluation.pendingSourceResolutions.map(item => item.questionId));
  const keep = diagnostic => !(diagnostic && typeof diagnostic === 'object' && diagnostic.code === 'UNANSWERED_QUESTION' && accepted.has(diagnostic.objectId));
  const specificationBlockers = dispositionEvaluation.specificationBlockers;
  const simulationBlockers = original.readiness.simulation.blockers.filter(keep);
  const compilation = {
    ...original,
    diagnostics: original.diagnostics.filter(keep).map(diagnostic => diagnostic.code === 'UNANSWERED_QUESTION' && pending.has(diagnostic.objectId)
      ? {...diagnostic, code: 'QUESTION_DISPOSITION_REVIEW_REQUIRED', message: 'Source interpretation awaits explicit human specification review.'}
      : diagnostic),
    readiness: {
      ...original.readiness,
      specification: {ready: original.valid && specificationBlockers.length === 0, blockers: specificationBlockers},
      simulation: {ready: original.valid && simulationBlockers.length === 0, blockers: simulationBlockers},
      review: {ready: dispositionEvaluation.readyForReview, blockers: dispositionEvaluation.reviewBlockers},
    },
  };
  return {compiled, compilation, dispositionEvaluation, templateBlockers, simulationBlockers};
}

function pinsFromEvidence({revision, model, templates, compiled, dispositionEvaluation, ledger, review, approval, run, implementationHash, templateManifestPinsHash, sourceCurrent}) {
  let ledgerHash = null;
  if (ledger) {
    if (!isPlainObject(ledger) || !Array.isArray(ledger.items)) fail('REQUIREMENTS_PACKAGE_LEDGER_INVALID', 'Obligation ledger must be an object with items');
    ledgerHash = ledgerContentHash(ledger);
  }
  return jsonClone({
    revision,
    sourceSetHash: sourceSetHash(model),
    modelHash: modelHash(model),
    semanticHash: compiled?.semanticHash ?? null,
    presentationHash: compiled?.presentationHash ?? null,
    ...templatePins(templates),
    templateManifestPinsHash: isHashText(templateManifestPinsHash) ? templateManifestPinsHash : null,
    implementationHash: isHashText(implementationHash) ? implementationHash : null,
    assessmentVersion: model?.schema === 'aisep-requirements-model/2' ? ASSESSMENT_VERSION : null,
    ledgerHash,
    obligationReviewHash: reviewHash(review),
    dispositionSetHash: dispositionEvaluation?.dispositionSetHash ?? null,
    approvalRecordHash: approvalRecordHash(approval),
    runReportHash: runReportHash(run),
    sourceCurrent: sourceCurrent === true,
  });
}

// Compare the approval/run pins that a snapshot can recompute. implementationHash is
// opaque offline; it is anchored by external expectedPins, never by the package.
function approvalPinIssues(approvalPins, pins) {
  if (!isPlainObject(approvalPins)) return [{key: 'pins', message: 'Approval pins are missing'}];
  if (!pins) return [{key: 'pins', message: 'Current package pins are unavailable'}];
  const issues = [];
  for (const key of ['semanticHash', 'templateHash', 'templateManifestPinsHash', 'dispositionSetHash', 'assessmentVersion', 'ledgerHash', 'obligationReviewHash', 'implementationHash']) {
    const expected = pins[key];
    if (expected === undefined) continue;
    if (expected === null) {
      if (approvalPins[key] !== undefined && approvalPins[key] !== null) issues.push({key, message: `Approval pin ${key} should be null for this snapshot`, actual: approvalPins[key] ?? null});
      continue;
    }
    if (approvalPins[key] !== expected) issues.push({key, message: `Approval pin ${key} does not bind the current snapshot`, expected, actual: approvalPins[key] ?? null});
  }
  return issues;
}

function runState(run, pins) {
  if (run === null || run === undefined) return {present: false, reportHash: null, hashOk: false, currentClaim: false, pinIssues: [], valid: false};
  if (!isPlainObject(run)) return {present: true, reportHash: null, hashOk: false, currentClaim: false, pinIssues: [{key: 'run', message: 'Run receipt must be an object'}], valid: false};
  const computedReportHash = runReportHash(run);
  const hashOk = computedReportHash !== null && run.reportHash === computedReportHash;
  const pinIssues = run.current === true ? approvalPinIssues(run.pins, pins) : [];
  return {
    present: true,
    reportHash: computedReportHash,
    hashOk,
    currentClaim: run.current === true,
    reportPassed: run.report?.passed === true,
    pinIssues,
    valid: hashOk && (run.current !== true || pinIssues.length === 0),
  };
}

function approvalState(approval, pins) {
  if (approval === null || approval === undefined) return {present: false, current: false, pinsOk: false, issues: []};
  if (!isPlainObject(approval)) return {present: true, current: false, pinsOk: false, issues: [{key: 'approval', message: 'Approval receipt must be an object'}]};
  const pinsOk = isPlainObject(approval.pins) && approvalPinIssues(approval.pins, pins).length === 0;
  const issues = pinsOk ? [] : approvalPinIssues(approval.pins, pins);
  return {present: true, current: approval.current === true && pinsOk, pinsOk, currentClaim: approval.current === true, issues};
}

function evaluateEvidence({
  model,
  templates: rawTemplates,
  questionDispositions,
  ledger,
  review,
  sourceCurrent,
  implementationHash,
  templateManifestPinsHash,
  revision,
  approval,
  run,
}) {
  const errors = [];
  const templates = defaultTemplates(jsonClone(rawTemplates ?? {}));
  if (!isPlainObject(model)) {
    errors.push({code: 'PACKAGE_MODEL_MISSING', message: 'The package does not contain a requirement model'});
    return {errors, requirementsReady: false, blockers: [], flags: {}, pins: null};
  }
  let compiled, compilation, dispositionEvaluation, templateBlockers, simulationBlockers;
  try {
    ({compiled, compilation, dispositionEvaluation, templateBlockers, simulationBlockers} = evaluateModelEvidence({
      model,
      templates,
      questionDispositions,
    }));
  } catch (error) {
    errors.push({code: 'PACKAGE_DISPOSITION_LEDGER_INVALID', message: `Question disposition ledger cannot be re-evaluated: ${error.code ?? 'ledger invalid'}`});
    try { compiled = compileRequirementModel(model); } catch { compiled = null; }
    return {errors, compiled, requirementsReady: false, blockers: [], flags: {}, pins: null};
  }
  let obligationEvaluation = null;
  try {
    if (ledger !== null && ledger !== undefined) {
      const declared = typeof ledger.ledgerHash === 'string' ? ledger.ledgerHash : null;
      const recomputed = ledgerContentHash(ledger);
      if (declared !== null && declared !== recomputed) errors.push({code: 'PACKAGE_LEDGER_HASH_MISMATCH', message: 'Recorded obligation ledgerHash does not match the ledger content'});
    }
    obligationEvaluation = evaluateSourceObligations({model, ledger: ledger ?? null, review: review ?? null});
  } catch (error) {
    errors.push({code: 'PACKAGE_OBLIGATION_LEDGER_INVALID', message: `Obligation ledger cannot be re-evaluated: ${error.code ?? 'ledger invalid'}`});
    obligationEvaluation = null;
  }
  let ruleAudit = null;
  try { ruleAudit = auditRuleEvidence({model, obligations: ledger ?? null}); }
  catch (error) { errors.push({code: 'PACKAGE_RULE_AUDIT_INVALID', message: `Rule-evidence audit cannot be re-evaluated: ${error.code ?? 'audit invalid'}`}); }
  let pins = null;
  try {
    pins = pinsFromEvidence({revision, model, templates, compiled, dispositionEvaluation, ledger, review, approval, run, implementationHash, templateManifestPinsHash, sourceCurrent});
  } catch (error) {
    errors.push({code: 'PACKAGE_PINS_UNCOMPUTABLE', message: `Package pins cannot be derived: ${error.code ?? error.message}`});
  }
  const approvalInfo = approvalState(approval, pins);
  const runInfo = runState(run, pins);
  const requiresSimulation = (model.actions?.length ?? 0) > 0 || (model.scenarios?.length ?? 0) > 0;
  let modelSimulation;
  if (!requiresSimulation) modelSimulation = {status: 'not_applicable', passed: null, current: false, reportHash: null};
  else if (!runInfo.present) modelSimulation = {status: 'pending', passed: null, current: false, reportHash: null};
  else if (!runInfo.hashOk) modelSimulation = {status: 'invalid_report', passed: null, current: false, reportHash: runInfo.reportHash};
  else modelSimulation = {
    status: runInfo.currentClaim ? (runInfo.reportPassed ? 'reported_passed' : 'failed') : 'pending',
    passed: runInfo.reportPassed === true,
    current: runInfo.currentClaim && runInfo.pinIssues.length === 0,
    reportHash: runInfo.reportHash,
  };
  const flags = {
    sourcesCurrent: sourceCurrent === true,
    modelValid: compiled?.valid === true,
    templates: templateBlockers.length === 0,
    specification: compilation?.readiness?.specification?.ready === true,
    review: compilation?.readiness?.review?.ready === true,
    dispositions: (dispositionEvaluation.pendingSourceResolutions ?? []).length === 0,
    assessment: model?.schema === 'aisep-requirements-model/2' ? obligationEvaluation?.ready === true : true,
    ruleEvidence: model?.schema === 'aisep-requirements-model/2' ? ruleAudit?.ready === true : true,
    simulation: !requiresSimulation || (compilation?.readiness?.simulation?.ready === true && modelSimulation.passed === true && modelSimulation.current === true),
    approval: approvalInfo.current === true,
  };
  const blockers = [];
  const block = (code, message, details = {}) => blockers.push(jsonClone({code, message, ...details}));
  if (!flags.sourcesCurrent) block('SOURCE_STALE', 'Preserved sources are not current for this workspace');
  if (!flags.modelValid) block('MODEL_INVALID', 'Requirement model is not valid', {diagnostics: (compiled?.diagnostics ?? []).slice(0, 8)});
  if (!flags.templates) block('TEMPLATE_REQUIREMENTS_NOT_READY', 'Template assessment contributes blocking gaps or errors', {templateBlockers: templateBlockers.slice(0, 8)});
  if (!flags.specification) block('SPECIFICATION_NOT_READY', 'Requirement specification still has blockers', {blockers: (compilation?.readiness?.specification?.blockers ?? []).slice(0, 8)});
  if (!flags.review) block('REVIEW_NOT_READY', 'Specification does not yet support explicit human review', {blockers: (compilation?.readiness?.review?.blockers ?? []).slice(0, 8)});
  if (!flags.dispositions) block('QUESTION_DISPOSITION_PENDING', 'Source interpretations await explicit human review', {pending: (dispositionEvaluation.pendingSourceResolutions ?? []).map(item => ({id: item.id, questionId: item.questionId, proposalHash: item.proposalHash})).slice(0, 8)});
  if (!flags.assessment) block('ASSESSMENT_NOT_READY', 'Source-obligation assessment is not ready', {blockers: (obligationEvaluation?.blockers ?? []).slice(0, 8)});
  if (!flags.ruleEvidence) block('RULE_EVIDENCE_NOT_READY', 'Rule-direction/evidence audit has unresolved errors', {diagnostics: (ruleAudit?.diagnostics ?? []).slice(0, 8)});
  if (requiresSimulation && !flags.simulation) {
    block(modelSimulation.status === 'failed' ? 'SIMULATION_FAILED' : 'SIMULATION_NOT_READY', 'Declared behavior requires a current independent simulation run', {
      modelSimulation,
      blockers: (simulationBlockers ?? []).slice(0, 8),
    });
  }
  if (!flags.approval) {
    if (approvalInfo.present) block('APPROVAL_STALE', 'The recorded human approval does not bind this snapshot', {pins: approvalInfo.issues});
    else block('APPROVAL_MISSING', 'No current human approval receipt is present');
  }
  const requirementsReady = Object.values(flags).every(Boolean);
  return {
    errors,
    compiled,
    compilation,
    dispositionEvaluation,
    obligationEvaluation,
    ruleAudit,
    templates,
    templateBlockers,
    simulationBlockers,
    pins,
    requiresSimulation,
    modelSimulation,
    approvalInfo,
    runInfo,
    flags,
    requirementsReady,
    blockers,
  };
}

function evidenceFromView(view, options = {}) {
  if (!isPlainObject(view) || !isPlainObject(view.model)) fail('REQUIREMENTS_PACKAGE_NOT_INITIALIZED', 'Build requires an initialized requirements view with a model');
  if (options.revision !== undefined && view.revision !== undefined && options.revision !== view.revision) {
    fail('REQUIREMENTS_PACKAGE_REVISION_MISMATCH', 'options.revision must equal the revision of the view being packaged');
  }
  const revision = options.revision ?? view.revision;
  if (!isSafeInt(revision)) fail('REQUIREMENTS_PACKAGE_REVISION_INVALID', 'revision must be a nonnegative safe integer');
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  if (typeof generatedAt !== 'string' || !Number.isFinite(Date.parse(generatedAt))) fail('REQUIREMENTS_PACKAGE_GENERATED_AT_INVALID', 'generatedAt must be a valid timestamp');
  const sourceCurrent = options.sourceCurrent === undefined ? view.sourceCurrent === true : options.sourceCurrent === true;
  const templates = defaultTemplates(jsonClone(view.templates ?? {}));
  const questionDispositions = Array.isArray(view.questionDispositions) ? jsonClone(view.questionDispositions) : [];
  const evidence = evaluateEvidence({
    model: jsonClone(view.model),
    templates,
    questionDispositions,
    ledger: view.sourceObligations === undefined ? null : jsonClone(view.sourceObligations),
    review: view.sourceObligationReview === undefined ? null : jsonClone(view.sourceObligationReview),
    sourceCurrent,
    implementationHash: implementationPin(view, options),
    templateManifestPinsHash: view.templateManifest?.pins ? hash(view.templateManifest.pins) : null,
    revision,
    approval: view.approval === undefined ? null : jsonClone(view.approval),
    run: view.run === undefined ? null : jsonClone(view.run),
  });
  return {evidence, revision, generatedAt, sourceCurrent};
}

/** Truthful, offline snapshot of a requirement view. Never asserts currentness. */
export function buildRequirementsPackageV3(view, options = {}) {
  const {evidence, revision, generatedAt, sourceCurrent} = evidenceFromView(view, options);
  if (evidence.errors.length) {
    fail('REQUIREMENTS_PACKAGE_INVALID_STATE', 'The requirements state cannot be packaged without internal contradictions', {diagnostics: evidence.errors});
  }
  if (!evidence.pins) fail('REQUIREMENTS_PACKAGE_PINS_UNCOMPUTABLE', 'Package pins could not be derived');
  const model = jsonClone(view.model);
  const pins = evidence.pins;
  const assessmentRequired = model.schema === 'aisep-requirements-model/2';
  const externalRequirements = (model.qualities ?? []).map(quality => jsonClone({
    id: quality.id,
    status: 'external_pending',
    verified: false,
    target: quality.target ?? null,
    method: quality.verification?.method ?? null,
    procedure: quality.verification?.procedure ?? null,
  }));
  const requirementsReady = evidence.requirementsReady === true;
  const draft = {
    schema: REQUIREMENTS_PACKAGE_V3_SCHEMA,
    packageVersion: PACKAGE_VERSION,
    stage: PACKAGE_STAGE,
    revision,
    generatedAt,
    requirementsReady,
    snapshotReady: true,
    currentReady: false,
    ready: false,
    readinessStatus: requirementsReady ? 'snapshot_ready' : 'partial',
    blockers: requirementsReady ? [] : jsonClone(evidence.blockers),
    model,
    sources: (model.sources ?? []).map(source => jsonClone({id: source.id, kind: source.kind, text: source.text, textHash: sourceHash(source)})),
    source: {current: sourceCurrent, drift: jsonClone(view.sourceDrift ?? null)},
    sourceSetHash: pins.sourceSetHash,
    modelPins: {
      modelSchema: model.schema,
      modelHash: pins.modelHash,
      semanticHash: pins.semanticHash,
      presentationHash: pins.presentationHash,
      valid: evidence.compiled?.valid === true,
    },
    compilation: summarizeCompilation(model, evidence.compilation, evidence.templateBlockers),
    assessment: {
      required: assessmentRequired,
      assessmentVersion: pins.assessmentVersion,
      ledger: jsonClone(view.sourceObligations ?? null),
      ledgerHash: pins.ledgerHash,
      review: jsonClone(view.sourceObligationReview ?? null),
      obligationReviewHash: pins.obligationReviewHash,
      evaluation: summarizeObligationEvaluation(evidence.obligationEvaluation),
      ruleAudit: summarizeRuleAudit(evidence.ruleAudit),
    },
    templates: evidence.templates,
    questionDispositions: {
      ledger: Array.isArray(view.questionDispositions) ? jsonClone(view.questionDispositions) : [],
      evaluation: summarizeDispositionEvaluation(evidence.dispositionEvaluation),
    },
    approval: view.approval === undefined ? null : jsonClone(view.approval),
    run: view.run === undefined ? null : jsonClone(view.run),
    runHistory: Array.isArray(view.runHistory) ? jsonClone(view.runHistory) : [],
    change: view.change === undefined ? null : jsonClone(view.change),
    pins,
    verification: {
      requirementsReadiness: jsonClone(evidence.flags),
      modelSimulation: jsonClone(evidence.modelSimulation),
      simulationBlockers: jsonClone((evidence.simulationBlockers ?? []).slice(0, 12)),
      implementationVerification: 'pending',
      externalRequirements,
      externalVerification: 'pending_external',
      codeGenerationConnected: false,
      assumptions: [],
      notes: [
        'This package is a requirements snapshot, not an implementation or business delivery.',
        'Package-owned booleans are not verification credentials; call verifyRequirementsPackageV3 with trusted expectedPins.',
        'External quality targets remain unmeasured until an external verification procedure runs.',
      ],
    },
    verificationPlan: [],
    capabilities: {
      offlineSnapshotVerification: true,
      externalPinsRequiredForCurrentness: true,
      requirementsReady,
      currentWorkspaceVerified: false,
      implementationVerification: false,
      externalQualityVerification: false,
      codeGeneration: false,
      downstreamHandoffAllowed: false,
    },
    limitations: [
      "Specification review and finite behavior simulation do not prove complete natural-language semantic correctness.",
      "External services, production identities and nonfunctional quality have not been measured during this requirements phase.",
      "Package ready/currentReady booleans are not verification credentials; call verifyRequirementsPackageV3 with trusted expectedPins.",
      "Offline verification establishes only snapshot consistency; reporting currentReady requires external expectedPins.",
      "implementationVerification remains pending; codeGenerationConnected remains false.",
      "Assumption-form ruleEvidence remains a human-reviewed assumption rather than verified behavior.",
    ],
    consumerContract: {
      consumer: 'downstream-requirements-package-reader',
      packageSchema: REQUIREMENTS_PACKAGE_V3_SCHEMA,
      readOnly: true,
      verificationEntry: 'verifyRequirementsPackageV3(pkg,{expectedPins})',
      consumerEntry: 'consumeRequirementsPackageV3(pkg,{expectedPins})',
      requiresExpectedPins: true,
      minimumExpectedPins: [...MINIMUM_EXPECTED_PINS],
      requiredExpectedPinsForHandoff: [...REQUIRED_EXPECTED_PINS],
      expectedPinsSource: 'trusted current workspace or consumer-maintained approval identity registry; never copy pins from the package being verified',
      readyRequires: ['valid', 'snapshotReady', 'currentReady', 'requirementsReady'],
      implementationVerification: 'pending',
      externalVerification: 'pending_external',
      codeGenerationConnected: false,
      pendingNeverPassed: [
        'pending question dispositions',
        'assumption-form rule evidence',
        'external quality measurements',
        'implementation verification',
        'simulation when declared behavior requires it',
      ],
      allowedDownstreamUse: 'versioned development tasks and interface contracts may cite obligation ids and DSL object ids only after ready verification',
      forbiddenDownstreamUse: [
        'do not adopt shadow candidates implicitly',
        'do not overwrite requirements-ir.json automatically',
        'do not treat inferred mapping as measured behavior',
        'do not claim a delivered business system or verified implementation',
      ],
      requiredOnMismatch: 'report explicit gaps and stop; do not repair the package or trust its own booleans',
    },
    manifest: {
      packageSchema: REQUIREMENTS_PACKAGE_V3_SCHEMA,
      revision,
      generatedAt,
      selfHashIncluded: false,
      externalFileHashPolicy: 'Record the exported file SHA-256 outside the package in the evidence manifest; a package manifest must not self-reference its own file hash.',
      contentHashes: jsonClone({
        modelHash: pins.modelHash,
        semanticHash: pins.semanticHash,
        presentationHash: pins.presentationHash,
        sourceSetHash: pins.sourceSetHash,
        templateHash: pins.templateHash,
        templateAssessmentHash: pins.templateAssessmentHash,
        templateManifestPinsHash: pins.templateManifestPinsHash,
        adapterSetHash: pins.adapterSetHash,
        implementationHash: pins.implementationHash,
        assessmentVersion: pins.assessmentVersion,
        ledgerHash: pins.ledgerHash,
        obligationReviewHash: pins.obligationReviewHash,
        dispositionSetHash: pins.dispositionSetHash,
        approvalRecordHash: pins.approvalRecordHash,
        runReportHash: pins.runReportHash,
      }),
      counts: {
        sources: (model.sources ?? []).length,
        objects: SUPPORTED_OBJECT_COLLECTIONS.reduce((total, collection) => total + (model[collection]?.length ?? 0), 0),
        obligations: (view.sourceObligations?.items ?? []).length,
        questionDispositions: (view.questionDispositions ?? []).length,
        templates: evidence.templates.selected.length,
        runHistory: (view.runHistory ?? []).length,
        externalRequirements: externalRequirements.length,
      },
      verificationEntry: 'verifyRequirementsPackageV3(pkg,{expectedPins})',
      consumerEntry: 'consumeRequirementsPackageV3(pkg,{expectedPins})',
    },
  };
  draft.verification.assumptions = collectAssumptionsFromLedger(draft.assessment.ledger);
  draft.verificationPlan = buildVerificationPlan({evidence, assessmentRequired, externalRequirements});
  const selfCheck = verifyRequirementsPackageV3(draft);
  if (!selfCheck.valid || !selfCheck.snapshotReady) {
    fail('REQUIREMENTS_PACKAGE_SELF_CHECK_FAILED', 'Built package failed its own offline snapshot verification', {diagnostics: selfCheck.diagnostics.filter(diagnostic => diagnostic.severity === 'error')});
  }
  if (selfCheck.requirementsReady !== requirementsReady) {
    fail('REQUIREMENTS_PACKAGE_READINESS_INCONSISTENT', 'Build-time readiness differs from recomputed snapshot readiness', {diagnostics: selfCheck.diagnostics});
  }
  draft.snapshotReady = true;
  draft.requirementsReady = selfCheck.requirementsReady;
  draft.blockers = jsonClone(selfCheck.blockers);
  draft.readinessStatus = selfCheck.requirementsReady ? 'snapshot_ready' : 'partial';
  return draft;
}

const SUPPORTED_OBJECT_COLLECTIONS = Object.freeze(['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios']);

function collectAssumptionsFromLedger(ledger) {
  const assumptions = [];
  for (const item of ledger?.items ?? []) {
    for (const evidence of item.ruleEvidence ?? []) {
      if (evidence?.form !== 'assumption') continue;
      for (const assumption of evidence.assumptions ?? []) {
        assumptions.push(jsonClone({obligationId: item.id, objectId: evidence.objectId, path: evidence.path, assumption}));
      }
    }
  }
  return assumptions;
}

function buildVerificationPlan({evidence, assessmentRequired, externalRequirements}) {
  const flags = evidence.flags;
  const plan = [
    {
      id: 'package-snapshot-integrity',
      kind: 'offline-recompute',
      requiredFor: ['snapshotReady'],
      state: 'recomputed',
      satisfied: true,
      evidence: 'source text hashes, model/ledger/template/disposition hashes and derived readiness are recomputed by verifyRequirementsPackageV3',
    },
    {
      id: 'current-workspace-identity',
      kind: 'external-expected-pins',
      requiredFor: ['currentReady'],
      state: 'required',
      satisfied: false,
      evidence: 'trusted expectedPins from the current workspace or approval identity registry must be supplied to verifyRequirementsPackageV3',
    },
    {
      id: 'human-obligation-review',
      kind: 'human-recorded',
      requiredFor: ['requirementsReady'],
      state: assessmentRequired ? (flags.assessment ? 'recorded_current' : 'required') : 'not_applicable',
      satisfied: assessmentRequired ? flags.assessment : true,
      evidence: 'human receipt binds ledgerHash/sourceSetHash/modelHash exactly',
    },
    {
      id: 'rule-direction-evidence',
      kind: 'structural-recompute',
      requiredFor: ['requirementsReady'],
      state: assessmentRequired ? (flags.ruleEvidence ? 'recomputed' : 'required') : 'not_applicable',
      satisfied: assessmentRequired ? flags.ruleEvidence : true,
      evidence: 'ruleEvidence pointers are re-resolved against the current model',
    },
    {
      id: 'independent-model-simulation',
      kind: 'recomputed-input-traces',
      requiredFor: ['requirementsReady'],
      state: evidence.requiresSimulation ? (evidence.modelSimulation.passed && evidence.modelSimulation.current ? 'recomputed' : 'required') : 'not_applicable',
      satisfied: evidence.requiresSimulation ? evidence.modelSimulation.passed === true && evidence.modelSimulation.current === true : true,
      evidence: 'the recorded report hash and current pins are recomputed; synthetic simulation is not external acceptance',
    },
    {
      id: 'external-quality-measurement',
      kind: 'external',
      requiredFor: [],
      state: externalRequirements.length ? 'pending_external' : 'not_applicable',
      satisfied: false,
      evidence: 'target/procedure are preserved; no measurement exists in this snapshot',
    },
    {
      id: 'implementation-verification',
      kind: 'external-post-handoff',
      requiredFor: [],
      state: 'pending',
      satisfied: false,
      evidence: 'no generated implementation exists, so implementation verification cannot be claimed',
    },
  ];
  return plan;
}

/** Pins derived from a trusted current view. Consumers/roots use this as expectedPins. */
export function computeRequirementsPackagePins(view, options = {}) {
  const {evidence, revision} = evidenceFromView(view, options);
  if (evidence.errors.length) {
    fail('REQUIREMENTS_PACKAGE_INVALID_STATE', 'Trusted pins cannot be derived from an inconsistent requirements state', {diagnostics: evidence.errors});
  }
  return {...evidence.pins, revision};
}

function envelopeErrors(pkg, supportedPackageSchemas, supportedModelSchemas) {
  const errors = [];
  const add = (code, message, path) => errors.push({code, severity: 'error', message, ...(path ? {path} : {})});
  if (!isPlainObject(pkg)) { add('PACKAGE_INVALID', 'Package must be a JSON object'); return {errors, valid: false}; }
  if (!supportedPackageSchemas.includes(pkg.schema)) {
    add('PACKAGE_SCHEMA_UNSUPPORTED', `Package schema ${JSON.stringify(pkg.schema ?? null)} is not supported; only ${supportedPackageSchemas.join(', ')} may be used for downstream handoff (legacy package schemas stay read-only)`);
    return {errors, valid: false};
  }
  if (!isSafeInt(pkg.revision)) add('PACKAGE_REVISION_INVALID', 'revision must be a nonnegative safe integer');
  if (typeof pkg.generatedAt !== 'string' || !Number.isFinite(Date.parse(pkg.generatedAt))) add('PACKAGE_GENERATED_AT_INVALID', 'generatedAt must be a valid timestamp');
  const required = ['model', 'sources', 'source', 'sourceSetHash', 'modelPins', 'compilation', 'assessment', 'templates', 'questionDispositions', 'pins', 'verification', 'verificationPlan', 'capabilities', 'limitations', 'consumerContract', 'manifest'];
  for (const key of required) if (!Object.hasOwn(pkg, key)) add('PACKAGE_FIELD_MISSING', `Required package field ${key} is missing`, key);
  if (errors.length) return {errors, valid: false};
  if (!isPlainObject(pkg.model)) add('PACKAGE_MODEL_INVALID', 'model must be an object', 'model');
  else if (!supportedModelSchemas.includes(pkg.model.schema)) add('PACKAGE_MODEL_SCHEMA_UNSUPPORTED', `Model schema ${JSON.stringify(pkg.model.schema ?? null)} is not supported`, 'model.schema');
  else if (!Array.isArray(pkg.model.sources)) add('PACKAGE_MODEL_INVALID', 'model.sources must be an array', 'model.sources');
  if (!Array.isArray(pkg.sources)) add('PACKAGE_SOURCES_INVALID', 'sources must be an array', 'sources');
  else for (const [index, source] of pkg.sources.entries()) {
    if (!isPlainObject(source) || typeof source.id !== 'string' || typeof source.kind !== 'string' || typeof source.text !== 'string' || !isHashText(source.textHash)) {
      add('PACKAGE_SOURCE_SHAPE_INVALID', 'Each source must carry id/kind/text/textHash', `sources[${index}]`);
    }
  }
  if (!isPlainObject(pkg.source) || typeof pkg.source.current !== 'boolean') add('PACKAGE_SOURCE_STATE_INVALID', 'source.current must be a boolean', 'source.current');
  if (!isHashText(pkg.sourceSetHash)) add('PACKAGE_SOURCE_SET_HASH_INVALID', 'sourceSetHash must be a SHA-256 digest', 'sourceSetHash');
  if (!isPlainObject(pkg.modelPins)) add('PACKAGE_MODEL_PINS_INVALID', 'modelPins must be an object', 'modelPins');
  if (!isPlainObject(pkg.compilation)) add('PACKAGE_COMPILATION_INVALID', 'compilation must be an object', 'compilation');
  if (!isPlainObject(pkg.assessment)) add('PACKAGE_ASSESSMENT_INVALID', 'assessment must be an object', 'assessment');
  else {
    if (!isPlainObject(pkg.assessment.evaluation)) add('PACKAGE_ASSESSMENT_EVALUATION_MISSING', 'assessment.evaluation is required', 'assessment.evaluation');
    if (!isPlainObject(pkg.assessment.ruleAudit)) add('PACKAGE_RULE_AUDIT_MISSING', 'assessment.ruleAudit is required', 'assessment.ruleAudit');
    if (!Object.hasOwn(pkg.assessment, 'ledger')) add('PACKAGE_ASSESSMENT_INVALID', 'assessment.ledger must be present (null when no ledger exists)', 'assessment.ledger');
    if (!Object.hasOwn(pkg.assessment, 'review')) add('PACKAGE_ASSESSMENT_INVALID', 'assessment.review must be present (null when no review exists)', 'assessment.review');
  }
  if (!isPlainObject(pkg.templates) || !Array.isArray(pkg.templates.selected) || !Array.isArray(pkg.templates.gaps) || !Array.isArray(pkg.templates.diagnostics)) add('PACKAGE_TEMPLATES_INVALID', 'templates must carry selected/gaps/diagnostics arrays', 'templates');
  if (!isPlainObject(pkg.questionDispositions) || !Array.isArray(pkg.questionDispositions.ledger) || !isPlainObject(pkg.questionDispositions.evaluation)) add('PACKAGE_DISPOSITIONS_INVALID', 'questionDispositions must carry a ledger array and evaluation object', 'questionDispositions');
  if (!isPlainObject(pkg.pins)) add('PACKAGE_PINS_INVALID', 'pins must be an object', 'pins');
  else for (const key of REQUIRED_EXPECTED_PINS) if (!Object.hasOwn(pkg.pins, key)) add('PACKAGE_PIN_MISSING', `pins.${key} is required`, `pins.${key}`);
  if (!isPlainObject(pkg.verification)) add('PACKAGE_VERIFICATION_INVALID', 'verification must be an object', 'verification');
  else if (!isPlainObject(pkg.verification.requirementsReadiness)) add('PACKAGE_VERIFICATION_INVALID', 'verification.requirementsReadiness must be an object', 'verification.requirementsReadiness');
  if (pkg.approval !== null && pkg.approval !== undefined && !isPlainObject(pkg.approval)) add('PACKAGE_APPROVAL_INVALID', 'approval must be null or an object', 'approval');
  if (pkg.run !== null && pkg.run !== undefined && !isPlainObject(pkg.run)) add('PACKAGE_RUN_INVALID', 'run must be null or an object', 'run');
  if (pkg.assessment && Object.hasOwn(pkg.assessment, 'ledger') && pkg.assessment.ledger !== null && !isPlainObject(pkg.assessment.ledger)) add('PACKAGE_ASSESSMENT_INVALID', 'assessment.ledger must be null or an object', 'assessment.ledger');
  if (pkg.assessment && Object.hasOwn(pkg.assessment, 'review') && pkg.assessment.review !== null && !isPlainObject(pkg.assessment.review)) add('PACKAGE_ASSESSMENT_INVALID', 'assessment.review must be null or an object', 'assessment.review');
  if (!Array.isArray(pkg.verificationPlan)) add('PACKAGE_VERIFICATION_PLAN_INVALID', 'verificationPlan must be an array', 'verificationPlan');
  if (!isPlainObject(pkg.capabilities)) add('PACKAGE_CAPABILITIES_INVALID', 'capabilities must be an object', 'capabilities');
  if (!Array.isArray(pkg.limitations)) add('PACKAGE_LIMITATIONS_INVALID', 'limitations must be an array', 'limitations');
  if (!isPlainObject(pkg.consumerContract)) add('PACKAGE_CONSUMER_CONTRACT_INVALID', 'consumerContract must be an object', 'consumerContract');
  if (!isPlainObject(pkg.manifest)) add('PACKAGE_MANIFEST_INVALID', 'manifest must be an object', 'manifest');
  return {errors, valid: errors.length === 0};
}

/** Recompute package evidence and compare it with external trusted identity pins. */
export function verifyRequirementsPackageV3(pkg, options = {}) {
  const supportedPackageSchemas = Array.isArray(options.supportedPackageSchemas) ? options.supportedPackageSchemas : [...SUPPORTED_PACKAGE_SCHEMAS];
  const supportedModelSchemas = Array.isArray(options.supportedModelSchemas) ? options.supportedModelSchemas : [...SUPPORTED_MODEL_SCHEMAS];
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
    revision: isPlainObject(pkg) && isSafeInt(pkg.revision) ? pkg.revision : null,
    diagnostics,
    blockers: [],
    checks: {
      schema: false,
      envelope: false,
      sourceText: false,
      sourceSetHash: false,
      modelHash: false,
      semanticHash: false,
      compilation: false,
      templates: false,
      assessment: false,
      ruleAudit: false,
      dispositions: false,
      approval: false,
      run: false,
      claims: false,
      expectedPins: false,
    },
    expectedPins: null,
    verifiedPins: null,
  };
  const envelope = envelopeErrors(pkg, supportedPackageSchemas, supportedModelSchemas);
  if (!envelope.valid) {
    for (const error of envelope.errors) diagnostics.push(error);
    return result;
  }
  result.checks.envelope = true;
  result.checks.schema = true;
  result.valid = true;
  const model = pkg.model;
  const templates = defaultTemplates(jsonClone(pkg.templates));
  const ledger = pkg.assessment.ledger ?? null;
  const review = pkg.assessment.review ?? null;
  const questionDispositionLedger = pkg.questionDispositions.ledger;
  const approval = pkg.approval ?? null;
  const run = pkg.run ?? null;
  const sourceCurrent = pkg.source.current === true;

  // 1. Raw source identity: text hashes and the duplicated model source snapshot.
  let sourceTextOk = true;
  for (const [index, source] of pkg.sources.entries()) {
    if (textHash(source.text) !== source.textHash) {
      sourceTextOk = false;
      add('error', 'PACKAGE_SOURCE_TEXT_HASH_MISMATCH', 'Source text does not match its recorded textHash', {path: `sources[${index}].textHash`});
    }
    const modelSource = model.sources[index];
    if (!isPlainObject(modelSource) || modelSource.id !== source.id || modelSource.kind !== source.kind || modelSource.text !== source.text) {
      sourceTextOk = false;
      add('error', 'PACKAGE_SOURCE_MODEL_MISMATCH', 'Package sources are not an exact copy of model.sources', {path: `sources[${index}]`});
    }
  }
  if (model.sources.length !== pkg.sources.length) {
    sourceTextOk = false;
    add('error', 'PACKAGE_SOURCE_MODEL_MISMATCH', 'Package sources and model.sources have different lengths');
  }
  result.checks.sourceText = sourceTextOk;

  // 2. Re-evaluate all evidence from the package's own raw content.
  const evidence = evaluateEvidence({
    model,
    templates,
    questionDispositions: questionDispositionLedger,
    ledger,
    review,
    sourceCurrent,
    implementationHash: pkg.pins.implementationHash,
    templateManifestPinsHash: pkg.pins.templateManifestPinsHash,
    revision: pkg.revision,
    approval,
    run,
  });
  for (const error of evidence.errors) add('error', error.code ?? 'PACKAGE_EVIDENCE_INVALID', error.message ?? 'Package evidence cannot be re-evaluated');
  const pins = evidence.pins;

  if (pins) {
    const actualSourceSetHash = pins.sourceSetHash;
    const match = (label, embedded, actual) => embedded === actual;
    result.checks.sourceSetHash = match('sourceSetHash', pkg.sourceSetHash, actualSourceSetHash) && match('pins.sourceSetHash', pkg.pins.sourceSetHash, actualSourceSetHash) && match('pins.modelHash', pkg.pins.modelHash, pins.modelHash);
    if (!result.checks.sourceSetHash) add('error', 'PACKAGE_SOURCE_SET_HASH_MISMATCH', 'Source-set/model hash does not match the package content');
    result.checks.modelHash = match('modelPins.modelHash', pkg.modelPins.modelHash, pins.modelHash) && match('modelPins.semanticHash', pkg.modelPins.semanticHash, pins.semanticHash) && match('modelPins.presentationHash', pkg.modelPins.presentationHash, pins.presentationHash) && pkg.modelPins.modelSchema === model.schema && pkg.modelPins.valid === (evidence.compiled?.valid === true);
    if (!result.checks.modelHash) add('error', 'PACKAGE_MODEL_HASH_MISMATCH', 'Model identity or presentation hash does not match the package model');
    result.checks.semanticHash = pins.semanticHash === (evidence.compiled?.semanticHash ?? null) && match('pins.semanticHash', pkg.pins.semanticHash, pins.semanticHash);
    if (!result.checks.semanticHash) add('error', 'PACKAGE_SEMANTIC_HASH_MISMATCH', 'Semantic hash does not match the package model');
    if (evidence.compilation?.valid === false) add('error', 'PACKAGE_MODEL_INVALID', 'Package model is not a valid requirement model', {diagnostics: (evidence.compiled?.diagnostics ?? []).slice(0, 8)});

    // 3. Pins recorded by the package itself.
    const knownPins = {...pins, revision: pkg.revision};
    for (const key of REQUIRED_EXPECTED_PINS) {
      if (!Object.hasOwn(pkg.pins, key)) continue;
      if (!sameValue(pkg.pins[key], knownPins[key])) add('error', 'PACKAGE_PIN_MISMATCH', `pins.${key} does not match the recomputed snapshot identity`, {path: `pins.${key}`});
    }
    result.checks.expectedPins = false; // set below when external pins are compared

    // 4. Derived evidence summaries.
    const expectedCompilation = summarizeCompilation(model, evidence.compilation, evidence.templateBlockers);
    result.checks.compilation = sameValue(pkg.compilation, expectedCompilation);
    if (!result.checks.compilation) add('error', 'PACKAGE_COMPILATION_MISMATCH', 'Recorded compilation readiness/diagnostics do not match the recomputed evaluation');
    result.checks.templates = pkg.pins.templateHash === pins.templateHash && pkg.pins.templateAssessmentHash === pins.templateAssessmentHash && pkg.pins.adapterSetHash === pins.adapterSetHash;
    if (!result.checks.templates) add('error', 'PACKAGE_TEMPLATE_PIN_MISMATCH', 'Template/adapter pins do not match the embedded template assessment');
    if (pkg.assessment.ledgerHash !== pins.ledgerHash) add('error', 'PACKAGE_LEDGER_HASH_MISMATCH', 'assessment.ledgerHash does not match the recomputed ledger content');
    result.checks.assessment = sameValue(pkg.assessment.evaluation, summarizeObligationEvaluation(evidence.obligationEvaluation)) && pkg.assessment.obligationReviewHash === pins.obligationReviewHash;
    if (!result.checks.assessment) add('error', 'PACKAGE_ASSESSMENT_MISMATCH', 'Recorded source-obligation evaluation/review does not match the recomputed evidence');
    result.checks.ruleAudit = sameValue(pkg.assessment.ruleAudit, summarizeRuleAudit(evidence.ruleAudit));
    if (!result.checks.ruleAudit) add('error', 'PACKAGE_RULE_AUDIT_MISMATCH', 'Recorded rule-evidence audit does not match the recomputed audit');
    result.checks.dispositions = sameValue(pkg.questionDispositions.evaluation, summarizeDispositionEvaluation(evidence.dispositionEvaluation));
    if (!result.checks.dispositions) add('error', 'PACKAGE_DISPOSITION_EVALUATION_MISMATCH', 'Recorded disposition evaluation does not match the recomputed ledger evaluation');

    // 5. Approval and run receipts bind their own exact pins. Historical receipts
    // whose `current` flag is false may legitimately carry older pins; only a
    // receipt that claims to be current must bind the current snapshot exactly.
    const runReceipt = run === null ? null : runState(run, pins);
    result.checks.approval = approval === null
      ? pkg.pins.approvalRecordHash === null
      : pkg.pins.approvalRecordHash === pins.approvalRecordHash && (approval.current !== true || evidence.approvalInfo.pinsOk);
    if (approval === null && pkg.pins.approvalRecordHash !== null) add('error', 'PACKAGE_APPROVAL_HASH_MISMATCH', 'pins.approvalRecordHash must be null when no approval receipt is present');
    if (approval !== null && pkg.pins.approvalRecordHash !== pins.approvalRecordHash) add('error', 'PACKAGE_APPROVAL_HASH_MISMATCH', 'Approval receipt does not match its content hash');
    if (approval !== null && approval.current === true && !evidence.approvalInfo.pinsOk) {
      add('error', 'PACKAGE_APPROVAL_STALE_CLAIM', 'Approval claims to be current but its pins do not bind the package snapshot', {pins: evidence.approvalInfo.issues});
    }
    if (approval !== null && typeof approval.current !== 'boolean') add('error', 'PACKAGE_APPROVAL_INVALID', 'approval.current must be a boolean');
    result.checks.run = run === null
      ? pkg.pins.runReportHash === null
      : runReceipt.valid && pkg.pins.runReportHash === runReceipt.reportHash;
    if (run === null && pkg.pins.runReportHash !== null) add('error', 'PACKAGE_RUN_RECEIPT_INVALID', 'pins.runReportHash must be null when no run receipt is present');
    if (!result.checks.run && run !== null) add('error', 'PACKAGE_RUN_RECEIPT_INVALID', 'Run receipt/report hash/pins are internally inconsistent');
  }

  // 6. Verification claims inside the package are compared with recomputed evidence.
  const verification = pkg.verification;
  const externalRequirements = Array.isArray(verification.externalRequirements) ? verification.externalRequirements : [];
  const modelQualities = model.qualities ?? [];
  const externalIds = externalRequirements.map(item => item?.id).sort();
  const qualityIds = modelQualities.map(item => item.id).sort();
  const externalShapeOk = sameValue(externalIds, qualityIds) && externalRequirements.every(item => isPlainObject(item) && item.status === 'external_pending' && item.verified !== true);
  if (!externalShapeOk) add('error', 'PACKAGE_EXTERNAL_VERIFICATION_CLAIM', 'External requirements must list every quality as external_pending and must not claim external verification');
  if (verification.implementationVerification !== 'pending') add('error', 'PACKAGE_IMPLEMENTATION_CLAIM_UNSUPPORTED', 'The package may not claim implementation verification; it is always pending at this stage');
  if (verification.codeGenerationConnected === true || pkg.consumerContract.codeGenerationConnected === true) add('error', 'PACKAGE_CODE_GENERATION_CLAIM_UNSUPPORTED', 'The package may not claim connected code generation');
  if (verification.externalVerification !== undefined && verification.externalVerification !== 'pending_external') add('error', 'PACKAGE_EXTERNAL_VERIFICATION_CLAIM', 'External verification must remain pending_external');
  if (!sameValue(pkg.verification.requirementsReadiness, evidence.flags)) add('error', 'PACKAGE_READINESS_FLAGS_MISMATCH', 'Recorded requirements-readiness flags do not match recomputed evidence');
  if (!sameValue(pkg.verification.modelSimulation, evidence.modelSimulation)) add('error', 'PACKAGE_SIMULATION_STATUS_MISMATCH', 'Recorded simulation status does not match the recomputed run receipt');

  // 7. Package-owned readiness claims are not trusted.
  const requirementsReady = evidence.requirementsReady === true;
  result.requirementsReady = requirementsReady;
  result.blockers = jsonClone(evidence.blockers);
  for (const blocker of result.blockers) {
    const {code, message, ...rest} = blocker;
    add('warning', code, message, {blocker: true, ...rest});
  }
  const claimsConsistentBefore = diagnostics.filter(diagnostic => diagnostic.severity === 'error').length;
  if (pkg.ready === true) add('error', 'PACKAGE_READY_CLAIM_UNSUPPORTED', 'A package may not assert ready=true; readiness is established by verification with trusted pins');
  if (pkg.currentReady === true) add('error', 'PACKAGE_CURRENT_READY_CLAIM_UNSUPPORTED', 'currentReady may not be self-asserted by the package; supply trusted expectedPins to the verifier');
  if (pkg.requirementsReady === true && !requirementsReady) {
    add('error', 'PACKAGE_READINESS_CLAIM_UNSUPPORTED', 'The package claims requirements readiness but recomputed evidence does not support it', {blockers: result.blockers.map(blocker => blocker.code)});
  } else if (pkg.requirementsReady === false && requirementsReady) {
    add('warning', 'PACKAGE_READINESS_CLAIM_CONSERVATIVE', 'The package claims requirementsReady=false although recomputed evidence is ready');
  } else if (typeof pkg.requirementsReady !== 'boolean') {
    add('error', 'PACKAGE_READINESS_CLAIM_INVALID', 'requirementsReady must be a boolean');
  }
  const claimsConsistentAfter = diagnostics.filter(diagnostic => diagnostic.severity === 'error').length === claimsConsistentBefore;
  result.checks.claims = claimsConsistentAfter;
  if (pkg.snapshotReady !== true && claimsConsistentBefore === 0 && claimsConsistentAfter) {
    add('warning', 'PACKAGE_SNAPSHOT_READY_CLAIM_CONSERVATIVE', 'The package claims snapshotReady=false although offline recomputation found it consistent');
  }

  // 8. External trusted pins: the only path to currentReady.
  let currentPinsOk = false;
  if (options.expectedPins === undefined) {
    add('info', 'EXPECTED_PINS_REQUIRED', 'No trusted expectedPins were supplied; only snapshot internals were verified and currentReady/ready must stay false');
  } else if (!isPlainObject(options.expectedPins)) {
    add('warning', 'EXPECTED_PINS_INVALID', 'expectedPins must be a plain object of trusted workspace/approval-registry pins');
    result.expectedPins = {provided: true, complete: false, mismatches: []};
  } else {
    const expected = options.expectedPins;
    const unknownKeys = Object.keys(expected).filter(key => !PINS_KEYS.has(key));
    if (unknownKeys.length) add('warning', 'EXPECTED_PINS_UNKNOWN_KEY', 'expectedPins contains unsupported keys', {keys: unknownKeys.slice(0, 8)});
    const missing = MINIMUM_EXPECTED_PINS.filter(key => !Object.hasOwn(expected, key));
    if (missing.length) add('warning', 'EXPECTED_PINS_INCOMPLETE', 'expectedPins does not bind the minimum identity set; currentReady stays false', {missing});
    const actual = {...pins, revision: pkg.revision, sourceCurrent};
    const mismatches = [];
    for (const key of PINS_KEYS) {
      if (!Object.hasOwn(expected, key)) continue;
      if (!sameValue(expected[key], actual[key])) {
        mismatches.push({key, expected: expected[key] ?? null, actual: actual[key] ?? null});
        add('warning', 'PACKAGE_CURRENT_PIN_MISMATCH', `Trusted expected pin ${key} does not match this snapshot`, {path: `expectedPins.${key}`, expected: expected[key] ?? null, actual: actual[key] ?? null});
      }
    }
    result.expectedPins = {provided: true, complete: missing.length === 0, mismatches};
    currentPinsOk = missing.length === 0 && mismatches.length === 0;
    result.checks.expectedPins = currentPinsOk;
    if (currentPinsOk) {
      result.verifiedPins = jsonClone(Object.fromEntries(Object.keys(expected).filter(key => PINS_KEYS.has(key)).map(key => [key, actual[key] ?? null])));
    }
  }

  // 9. Final status axes.
  result.diagnostics = diagnostics;
  const hasError = diagnostics.some(diagnostic => diagnostic.severity === 'error');
  result.snapshotReady = !hasError;
  result.currentReady = result.snapshotReady && currentPinsOk;
  result.ready = result.snapshotReady && result.currentReady && result.requirementsReady;
  result.status = result.ready ? 'ready' : (!result.snapshotReady ? 'blocked' : 'partial');
  return result;
}

function projectionCounts(model) {
  return Object.fromEntries(SUPPORTED_OBJECT_COLLECTIONS.map(collection => [collection, (model[collection] ?? []).length]));
}
function objectRefHash(value) {
  try { return hashBytes(JSON.stringify(value)); } catch { return null; }
}

/**
 * Minimal downstream consumer: verify first, then expose only explicit fields.
 * Pending dispositions, assumption-form rule evidence, external evidence and
 * implementation verification are never projected as passed.
 */
export function consumeRequirementsPackageV3(pkg, options = {}) {
  const verification = verifyRequirementsPackageV3(pkg, options);
  const projected = {
    schema: REQUIREMENTS_CONSUMER_VIEW_SCHEMA,
    ok: false,
    code: 'PACKAGE_NOT_READY',
    status: verification.status,
    package: {
      schema: isPlainObject(pkg) ? (pkg.schema ?? null) : null,
      revision: isPlainObject(pkg) ? (pkg.revision ?? null) : null,
      generatedAt: isPlainObject(pkg) ? (pkg.generatedAt ?? null) : null,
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

  // Defense in depth: even a verified snapshot must not smuggle a pass claim.
  const ledger = pkg.assessment?.ledger;
  const review = pkg.assessment?.review;
  if (!ledger || !Array.isArray(ledger.items) || !review) return reject('CONSUMER_REVIEW_MISSING');
  const unmapped = ledger.items.filter(item => item?.representation !== 'mapped');
  if (unmapped.length) {
    return {...reject('CONSUMER_UNMAPPED_OBLIGATIONS'), blockers: [...projected.blockers, {code: 'UNMAPPED_OBLIGATIONS', message: 'Obligations are not fully mapped to current DSL objects', obligations: unmapped.map(item => item.id).slice(0, 8)}]};
  }
  const pending = pkg.questionDispositions?.evaluation?.pendingSourceResolutions ?? [];
  if (pending.length) return reject('CONSUMER_PENDING_DISPOSITIONS');
  if (pkg.verification?.implementationVerification !== 'pending') return reject('CONSUMER_IMPLEMENTATION_CLAIM');
  if (pkg.verification?.codeGenerationConnected === true || pkg.consumerContract?.codeGenerationConnected === true) return reject('CONSUMER_CODE_GENERATION_CLAIM');
  const external = Array.isArray(pkg.verification?.externalRequirements) ? pkg.verification.externalRequirements : [];
  if (external.some(item => item?.verified === true || item?.status !== 'external_pending')) return reject('CONSUMER_EXTERNAL_VERIFICATION_CLAIM');
  const expectedPins = options.expectedPins;
  const missingHandoffPins = isPlainObject(expectedPins) ? REQUIRED_EXPECTED_PINS.filter(key => !Object.hasOwn(expectedPins, key)) : [...REQUIRED_EXPECTED_PINS];
  if (!isPlainObject(expectedPins) || missingHandoffPins.length || !isHashText(expectedPins.implementationHash) || !isHashText(expectedPins.approvalRecordHash)) {
    return {...reject('CONSUMER_PINS_INCOMPLETE'), missingPins: missingHandoffPins};
  }

  const model = pkg.model;
  const sourceList = pkg.sources.map(source => jsonClone({id: source.id, kind: source.kind, textHash: source.textHash, chars: source.text.length}));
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
      evidenceForms,
      hasAssumption: evidenceForms.includes('assumption'),
    });
  });
  const objectRefs = collection => (model[collection] ?? []).map(item => jsonClone({id: item.id, name: item.name ?? null, objectHash: objectRefHash(item)}));
  const qualities = (model.qualities ?? []).map(quality => jsonClone({
    id: quality.id,
    target: quality.target ?? null,
    method: quality.verification?.method ?? null,
    procedure: quality.verification?.procedure ?? null,
    verificationStatus: 'external_pending',
    verified: false,
  }));
  const gaps = [];
  if (assumptions.length) gaps.push({code: 'ASSUMPTIONS_REMAIN', message: 'Reviewed assumption-form evidence remains an assumption, not verified behavior', count: assumptions.length});
  if (qualities.length) gaps.push({code: 'EXTERNAL_VERIFICATION_PENDING', message: 'External quality measurements have not been performed', count: qualities.length});
  gaps.push({code: 'IMPLEMENTATION_VERIFICATION_PENDING', message: 'No implementation exists; implementation verification remains pending'});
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
      externalMeasurementRequired: qualities.length > 0,
    },
    requirements: {
      modelSchema: model.schema,
      id: model.id,
      title: model.title,
      sourceCount: model.sources.length,
      objectCounts: projectionCounts(model),
    },
    sources: sourceList,
    obligations,
    assumptions,
    externalRequirements: external.map(item => jsonClone({...item, status: 'external_pending', verified: false})),
    actions: objectRefs('actions'),
    constraints: objectRefs('constraints'),
    acceptance: objectRefs('acceptance'),
    qualities,
    templates: pkg.templates.selected.map(template => jsonClone({id: template.id, contentHash: template.contentHash, adapterVersion: template.adapterVersion, sourceRef: template.sourceRef ?? null})),
    gaps,
    openItems: {
      pendingDispositions: 0,
      unmappedObligations: 0,
      assumptions,
      externalVerification: 'pending_external',
      implementationVerification: 'pending',
    },
    verifiedPins: verification.verifiedPins,
    limitations: jsonClone(pkg.limitations ?? []),
    consumerNotes: [
      'This projection identifies obligations and DSL object ids only; it does not generate executable business code, run a harness or deploy a system.',
      'Assumption-form rule evidence is surfaced as an open assumption and is never reported as verified behavior.',
      'External quality targets remain unmeasured and implementation verification remains pending after handoff.',
      'Differences between these obligations and any downstream mapping must be reported as explicit gaps, not silently adopted.',
    ],
  };
}







