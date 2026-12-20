// Trusted current identity + package download/registry service for v4 composed packages.
//
// This module is the filesystem/service glue around `package-v4.mjs` (pure) and
// `package-evidence.mjs` (file bytes):
//
//   * `getCurrentRequirementsPins(projectDir)` derives pins and the candidate-head
//     stage from the *current* revision-store head. It never falls back to the
//     historical `approvedBaselineRef`. `developmentRelease.allowed` requires an
//     approved head, a current recomputed gate set, a current approval and a current
//     passing formal run.
//   * An append-only consumer identity registry (`aisep-requirements-package-registry/1`)
//     records approval/source/template/implementation identity per version. Consumers
//     must pass registry/current pins as `expectedPins`; they must never copy a
//     package's own pins.
//   * The download descriptor and the offline byte verifier are the actual export
//     chain: one unified serialization, one exclusive file write, one out-of-package
//     `.sha256` sidecar, and the HTTP handler serves those exact file bytes.
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {canonicalHash} from './identity.mjs';
import {
  MINIMUM_EXPECTED_PINS,
  evaluateRequirementsPackageView,
  verifyRequirementsPackageV4,
} from './package-v4.mjs';
import {
  PACKAGE_FILE_EVIDENCE_SCHEMA,
  verifyRequirementsPackageFile,
} from './package-evidence.mjs';
import {exportRequirementsPackageV4, readComposedSpecification} from './service.mjs';

export const CURRENT_PINS_SCHEMA = 'aisep-current-requirements-pins/1';
export const REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA = 'aisep-requirements-package-registry/1';
export const REQUIREMENTS_PACKAGE_REGISTRY_ENTRY_SCHEMA = 'aisep-requirements-package-registry-entry/1';
export const REQUIREMENTS_PACKAGE_DOWNLOAD_SCHEMA = 'aisep-requirements-package-download/1';
export const REQUIREMENTS_PACKAGE_DOWNLOAD_VERIFICATION_SCHEMA = 'aisep-requirements-package-download-verification/1';
export const REQUIREMENTS_PACKAGE_DOWNLOAD_DIRECTORY = 'requirements-packages';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const jsonClone = value => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
const isHashText = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = (code, message, details = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  Object.assign(error, details);
  throw error;
};
const dedupe = list => {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = `${item?.code ?? ''}\u0000${item?.message ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
};

function currentPinsUnavailable(view, checkedAt, code, message) {
  return {
    schema: CURRENT_PINS_SCHEMA,
    initialized: Boolean(view?.initialized),
    composed: false,
    stage: view?.initialized ? (view?.stage ?? 'legacy') : 'uninitialized',
    revision: view?.revision ?? null,
    checkedAt,
    pins: null,
    specHash: null,
    specIdentity: null,
    sourceCurrent: view?.sourceCurrent === true,
    gates: null,
    requirementsReady: false,
    approvalCurrent: view?.approval?.current === true,
    runCurrent: view?.run?.current === true,
    validationCurrent: view?.composition?.validation?.current === true,
    approvedBaselineRef: view?.approvedBaselineRef ? {...jsonClone(view.approvedBaselineRef), historical: true} : null,
    developmentRelease: {allowed: false, blockers: [{code, message}], note: 'Stage and pins are never taken from the historical approved baseline.'},
    note: 'pins and stage come from the current candidate head; approvedBaselineRef is a read-only historical approval and never claims current approval.',
  };
}

/**
 * Trusted pins for the current composed candidate head. Consumers use this (or an
 * append-only consumer registry) as `expectedPins`; the package's own pins are never
 * accepted as external identity.
 */
export function getCurrentRequirementsPins(projectDir, options = {}) {
  const checkedAt = typeof options.checkedAt === 'string' ? options.checkedAt : new Date().toISOString();
  const record = readComposedSpecification(projectDir);
  const view = record?.view ?? null;
  if (!record?.initialized || !view) {
    return currentPinsUnavailable(view, checkedAt, 'REQUIREMENTS_NOT_INITIALIZED', 'Requirements are not initialized in this project');
  }
  if (!record.composed || !view.composition || view.composition.error) {
    const error = view.composition?.error ?? null;
    return currentPinsUnavailable(
      view,
      checkedAt,
      error?.code ?? 'REQUIREMENTS_COMPOSITION_REQUIRED',
      error?.message ?? 'This project has no composed specification; v4 pins require an explicit migrate-specification candidate',
    );
  }
  let evaluated;
  try {
    evaluated = evaluateRequirementsPackageView(view, {
      specification: record.specification,
      revision: record.revision,
      generatedAt: record.recordedAt ?? checkedAt,
      sourceCurrent: view.sourceCurrent === true,
    });
  } catch (error) {
    return currentPinsUnavailable(view, checkedAt, error.code ?? 'REQUIREMENTS_COMPOSITION_INVALID', String(error.message ?? error));
  }
  const stage = evaluated.stage;
  const pins = evaluated.pins;
  const approvalCurrent = view.approval?.current === true;
  const runCurrent = view.run?.current === true;
  const blockers = [];
  const block = (code, message, extra = {}) => blockers.push({code, message, ...extra});
  if (stage !== 'approved') block('COMPOSITION_NOT_APPROVED', `The current candidate head stage is ${stage}; only an approved head can be released for downstream development`, {stage});
  if (!approvalCurrent) block('APPROVAL_NOT_CURRENT', 'The recorded human approval does not bind the current candidate head');
  if (!evaluated.requirementsReady) {
    for (const blocker of evaluated.blockers) block(blocker.code, blocker.message, blocker);
  }
  if (pins?.sourceCurrent !== true) block('SOURCE_STALE', 'Preserved sources are not current for this workspace');
  const allowed = stage === 'approved' && approvalCurrent && evaluated.requirementsReady === true && pins?.sourceCurrent === true;
  return {
    schema: CURRENT_PINS_SCHEMA,
    initialized: true,
    composed: true,
    stage,
    revision: record.revision,
    recordedAt: record.recordedAt ?? null,
    checkedAt,
    pins: jsonClone(pins),
    specHash: pins?.specHash ?? null,
    specIdentity: jsonClone(pins?.specIdentity ?? null),
    sourceCurrent: pins?.sourceCurrent === true,
    gates: jsonClone(evaluated.gates),
    requirementsReady: evaluated.requirementsReady === true,
    approvalCurrent,
    runCurrent,
    validationCurrent: view.composition?.validation?.current === true,
    approvedBaselineRef: view.approvedBaselineRef ? {...jsonClone(view.approvedBaselineRef), historical: true} : null,
    developmentRelease: {
      allowed,
      blockers: dedupe(blockers),
      // A historical receipt's currentReady is not today's state: release is only
      // granted by this recomputation against the current candidate head.
      evaluatedAt: checkedAt,
      note: 'allowed only for an approved current head whose recomputed gates, current approval and current formal run bind the same identity; approvedBaselineRef never grants release.',
    },
    note: 'pins and stage come from the current candidate head; approvedBaselineRef is a read-only historical approval and never claims current approval.',
  };
}

// ---------------------------------------------------------------------------
// Append-only consumer identity registry (outside the exported package).
// ---------------------------------------------------------------------------
function registryEmpty(registryPath) {
  return {schema: REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA, registryPath: registryPath ?? null, entries: []};
}
function readRegistry(registryPath) {
  if (!registryPath) fail('REQUIREMENTS_PACKAGE_REGISTRY_PATH_REQUIRED', 'registryPath is required');
  if (!fs.existsSync(registryPath)) return registryEmpty(registryPath);
  let document;
  try { document = JSON.parse(fs.readFileSync(registryPath, 'utf8')); } catch {
    fail('REQUIREMENTS_PACKAGE_REGISTRY_INVALID', 'The consumer identity registry is not valid JSON');
  }
  if (document?.schema !== REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA || !Array.isArray(document.entries)) {
    fail('REQUIREMENTS_PACKAGE_REGISTRY_INVALID', `The consumer identity registry must be ${REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA} with an entries array`);
  }
  return {...document, registryPath};
}
function writeRegistryAtomic(registryPath, document) {
  fs.mkdirSync(path.dirname(registryPath), {recursive: true});
  const temporary = `${registryPath}.${process.pid}.${randomUUID()}.tmp`;
  const bytes = Buffer.from(JSON.stringify(document, null, 2) + '\n', 'utf8');
  const descriptor = fs.openSync(temporary, 'wx');
  try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
  fs.renameSync(temporary, registryPath);
  return {bytes: bytes.length, sha256: canonicalHash(document)};
}
function registryIdentityHash(entry) {
  return canonicalHash({
    schema: REQUIREMENTS_PACKAGE_REGISTRY_ENTRY_SCHEMA,
    revision: entry.revision,
    stage: entry.stage,
    specHash: entry.specHash,
    sourceSetHash: entry.sourceSetHash,
    templateManifestPinsHash: entry.templateManifestPinsHash,
    implementationHash: entry.implementationHash,
    approvalRecordHash: entry.approvalRecordHash,
    runReportHash: entry.runReportHash,
    assessmentVersion: entry.assessmentVersion,
    ledgerHash: entry.ledgerHash,
    dispositionSetHash: entry.dispositionSetHash,
    reviewScopeHash: entry.reviewScopeHash,
    qualityContractHash: entry.qualityContractHash,
    sourceCurrent: entry.sourceCurrent,
    expectedScenarioIds: entry.expectedScenarioIds,
  });
}

/** Read the append-only registry; the latest entry is the trusted offline identity. */
export function readRequirementsPackageRegistry({registryPath} = {}) {
  const document = readRegistry(registryPath);
  const latest = document.entries.at(-1) ?? null;
  return {
    schema: REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA,
    registryPath: registryPath ?? null,
    count: document.entries.length,
    entries: document.entries,
    latest,
    registryHash: canonicalHash({schema: REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA, entries: document.entries}),
  };
}

/**
 * Append the current candidate-head identity to the append-only consumer registry.
 * Existing entries are never rewritten; a version change appends a new record. A
 * same-revision conflict is reported instead of silently replacing trusted identity.
 */
export function recordRequirementsPackageIdentity({registryPath, currentPins, recordedAt = new Date().toISOString(), note = '', expectedScenarioIds = null} = {}) {
  if (!isPlainObject(currentPins) || currentPins.schema !== CURRENT_PINS_SCHEMA || currentPins.composed !== true || !isPlainObject(currentPins.pins)) {
    fail('REQUIREMENTS_PACKAGE_REGISTRY_INPUT_INVALID', 'recordRequirementsPackageIdentity requires the result of getCurrentRequirementsPins(projectDir) for a composed head');
  }
  const pins = currentPins.pins;
  const missing = MINIMUM_EXPECTED_PINS.filter(key => !Object.hasOwn(pins, key));
  if (missing.length) fail('REQUIREMENTS_PACKAGE_REGISTRY_INPUT_INVALID', 'Current pins are incomplete; refusing to register partial identity', {missing});
  if (!isHashText(pins.specHash) || !isHashText(pins.implementationHash) || !isHashText(pins.approvalRecordHash)) {
    fail('REQUIREMENTS_PACKAGE_REGISTRY_INPUT_INVALID', 'Current pins must bind a composed specHash, implementationHash and approval record');
  }
  const expectedIds = Array.isArray(expectedScenarioIds)
    ? [...new Set(expectedScenarioIds.filter(id => typeof id === 'string'))].sort()
    : null;
  const entry = {
    schema: REQUIREMENTS_PACKAGE_REGISTRY_ENTRY_SCHEMA,
    revision: currentPins.revision,
    stage: currentPins.stage,
    specHash: pins.specHash,
    modelSemanticHash: pins.modelSemanticHash ?? null,
    sourceSetHash: pins.sourceSetHash ?? null,
    dependencyIndexHash: pins.dependencyIndexHash ?? null,
    templateHash: pins.templateHash ?? null,
    templateManifestPinsHash: pins.templateManifestPinsHash ?? null,
    implementationHash: pins.implementationHash,
    assessmentVersion: pins.assessmentVersion ?? null,
    assessmentRuleVersion: pins.assessmentRuleVersion ?? null,
    ledgerHash: pins.ledgerHash ?? null,
    mappingEvidenceHash: pins.mappingEvidenceHash ?? null,
    observationCoverageHash: pins.observationCoverageHash ?? null,
    obligationReviewHash: pins.obligationReviewHash ?? null,
    dispositionSetHash: pins.dispositionSetHash ?? null,
    reviewScopeAlgorithm: pins.reviewScopeAlgorithm ?? null,
    reviewScopeHash: pins.reviewScopeHash ?? null,
    reviewScopeSourceSubsetHash: pins.reviewScopeSourceSubsetHash ?? null,
    reviewInheritanceHash: pins.reviewInheritanceHash ?? null,
    validationReceiptHash: pins.validationReceiptHash ?? null,
    approvalRecordHash: pins.approvalRecordHash,
    runReportHash: pins.runReportHash ?? null,
    qualityContractHash: pins.qualityContractHash ?? null,
    sourceCurrent: pins.sourceCurrent === true,
    expectedScenarioIds: expectedIds,
    pins: jsonClone(pins),
    recordedAt,
    note: String(note ?? '').slice(0, 1000),
    source: 'consumer-maintained identity registry; recorded from the current candidate head, never copied from a package',
  };
  const document = readRegistry(registryPath);
  const conflict = document.entries.find(item => item.revision === entry.revision && item.specHash !== entry.specHash);
  if (conflict) {
    fail('REQUIREMENTS_PACKAGE_REGISTRY_CONFLICT', `Registry already records a different identity for revision ${entry.revision}; trusted identity is append-only`, {existing: conflict.specHash, incoming: entry.specHash});
  }
  const identityHash = registryIdentityHash(entry);
  const latest = document.entries.at(-1) ?? null;
  if (latest) {
    const latestHash = latest.identityHash ?? registryIdentityHash(latest);
    if (latestHash === identityHash) {
      return {schema: REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA, registryPath, appended: false, identityHash, entry: latest, latest, entries: document.entries, registryHash: canonicalHash({schema: REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA, entries: document.entries})};
    }
  }
  const record = {...entry, identityHash};
  document.entries.push(record);
  const written = writeRegistryAtomic(registryPath, document);
  return {
    schema: REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA,
    registryPath,
    appended: true,
    identityHash,
    entry: record,
    latest: record,
    entries: document.entries,
    registryHash: canonicalHash({schema: REQUIREMENTS_PACKAGE_REGISTRY_SCHEMA, entries: document.entries}),
    registryFile: {path: registryPath, ...written},
  };
}

/** Trusted expected pins from the append-only registry (no package involvement). */
export function currentPinsFromRegistry({registryPath} = {}) {
  const registry = readRequirementsPackageRegistry({registryPath});
  if (!registry.latest) fail('REQUIREMENTS_PACKAGE_REGISTRY_EMPTY', 'The consumer identity registry has no recorded identity yet');
  const latest = registry.latest;
  return {
    schema: CURRENT_PINS_SCHEMA,
    source: 'consumer-registry',
    registryPath,
    registryHash: registry.registryHash,
    revision: latest.revision,
    stage: latest.stage,
    recordedAt: latest.recordedAt,
    pins: jsonClone(latest.pins),
    expectedScenarioIds: Array.isArray(latest.expectedScenarioIds) ? latest.expectedScenarioIds : null,
    note: 'External, append-only consumer registry identity. Pass pins as expectedPins; never copy a package pins block.',
  };
}

/**
 * Offline consumer verification driven by the append-only registry: pins and the
 * expected independent scenario IDs come from the registry file, never from the
 * package. A package that is missing a registered independent scenario cannot pass.
 */
export function verifyRequirementsPackageWithRegistry({pkg, registryPath} = {}) {
  const registry = currentPinsFromRegistry({registryPath});
  const verification = verifyRequirementsPackageV4(pkg, {expectedPins: registry.pins});
  const declaredScenarioIds = (pkg?.specification?.scenarios ?? []).map(scenario => scenario?.id).filter(id => typeof id === 'string');
  const expectedScenarioIds = registry.expectedScenarioIds;
  const scenarioMismatches = expectedScenarioIds
    ? expectedScenarioIds.filter(id => !declaredScenarioIds.includes(id)).map(id => ({
      code: 'PACKAGE_REGISTRY_SCENARIO_MISSING',
      severity: 'error',
      path: 'specification/scenarios',
      message: `The consumer registry expects independent scenario ${id}, but the package does not declare it`,
    }))
    : [];
  return {
    ...verification,
    registry: {
      schema: registry.schema,
      registryPath: registry.registryPath,
      registryHash: registry.registryHash,
      revision: registry.revision,
      stage: registry.stage,
      recordedAt: registry.recordedAt,
      expectedScenarioIds,
      declaredScenarioIds,
    },
    registryScenarioMismatches: scenarioMismatches,
    diagnostics: [...verification.diagnostics, ...scenarioMismatches],
    currentReady: verification.currentReady && scenarioMismatches.length === 0,
    ready: verification.ready && scenarioMismatches.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Actual download chain: file + out-of-package sidecar + offline byte verifier.
// ---------------------------------------------------------------------------
function relativeProjectPath(projectDir, filePath) {
  try {
    const relative = path.relative(path.resolve(projectDir), path.resolve(filePath));
    return relative.split(path.sep).join('/');
  } catch { return path.basename(filePath); }
}

/** Build a truthful download descriptor evaluated against the *current* head. */
export function requirementsPackageDownloadDescriptor({projectDir, bundle, evaluatedAt = new Date().toISOString()} = {}) {
  const current = getCurrentRequirementsPins(projectDir, {checkedAt: evaluatedAt});
  const fileEvidence = bundle.fileEvidence;
  const verification = bundle.verification;
  return {
    schema: REQUIREMENTS_PACKAGE_DOWNLOAD_SCHEMA,
    packageId: bundle.package.packageId,
    packageSchema: bundle.package.schema,
    revision: bundle.package.revision,
    stage: bundle.package.stage,
    specHash: bundle.package.pins?.specHash ?? null,
    generatedAt: bundle.package.generatedAt,
    bytes: fileEvidence.bytes,
    sha256: fileEvidence.sha256,
    fileName: fileEvidence.fileName,
    sidecarName: fileEvidence.sidecarName,
    relativePath: relativeProjectPath(projectDir, fileEvidence.filePath),
    sidecarRelativePath: relativeProjectPath(projectDir, fileEvidence.sidecarPath),
    sidecarSchema: PACKAGE_FILE_EVIDENCE_SCHEMA,
    evidencePolicy: 'The package bytes are hashed in a sibling sidecar outside the package; the download endpoint serves the exact bytes it read from that file.',
    currentCheckedAt: evaluatedAt,
    // The descriptor never reuses a historical receipt: current booleans are
    // recomputed against the current candidate head at download time.
    current: {
      headRevision: current.revision,
      headStage: current.stage,
      sameRevision: current.revision === bundle.package.revision,
      specHashMatchesHead: current.specHash === (bundle.package.pins?.specHash ?? null),
      currentReady: bundle.package.revision === current.revision && current.specHash === (bundle.package.pins?.specHash ?? null) ? verification.currentReady === true : false,
      requirementsReady: verification.requirementsReady === true,
      snapshotReady: verification.snapshotReady === true,
      developmentReleaseAllowed: current.developmentRelease?.allowed === true
        && current.revision === bundle.package.revision
        && current.specHash === (bundle.package.pins?.specHash ?? null),
      blockers: current.developmentRelease?.blockers ?? [],
    },
    historicalReceiptWarning: 'A receipt that was currentReady when it was recorded is not current today; re-verify downloaded bytes against the current trusted pins.',
    note: 'Download returns package id/revision/specHash plus the current evaluation time; currentness is decided by verifyRequirementsPackageV4 with trusted pins.',
  };
}

/**
 * Ensure the deterministic package file + sidecar exist, verify their bytes, and
 * return everything the HTTP download route needs. Idempotent: identical package
 * bytes reuse the same exclusive file instead of rewriting it.
 */
export function readRequirementsPackageDownload(projectDir, options = {}) {
  const bundle = exportRequirementsPackageV4(projectDir, options);
  const fileCheck = verifyRequirementsPackageFile(bundle.fileEvidence.filePath, bundle.fileEvidence.sidecarPath);
  if (!fileCheck.valid) {
    fail('REQUIREMENTS_PACKAGE_FILE_INTEGRITY', 'The exported package file does not match its out-of-package SHA-256 sidecar', {diagnostics: fileCheck.diagnostics});
  }
  const evaluatedAt = typeof options.evaluatedAt === 'string' ? options.evaluatedAt : new Date().toISOString();
  return {
    bundle,
    descriptor: requirementsPackageDownloadDescriptor({projectDir, bundle, evaluatedAt}),
    fileCheck,
  };
}

/**
 * Offline/browser-compatible recomputation of the actual downloaded bytes:
 * file SHA-256 and byte count must match the sidecar, then the package must verify
 * against externally supplied trusted pins. Never trusts the package's own booleans.
 */
export function verifyRequirementsPackageDownloadBytes({bytes, sidecar, expectedPins} = {}) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  let evidence = null;
  try {
    if (typeof sidecar === 'string') evidence = JSON.parse(sidecar);
    else if (sidecar && (Buffer.isBuffer(sidecar) || sidecar instanceof Uint8Array)) evidence = JSON.parse(Buffer.from(sidecar).toString('utf8'));
    else evidence = jsonClone(sidecar);
  } catch { evidence = null; }
  const fileSha256 = canonicalHashBytes(buffer);
  const fileBytes = buffer.length;
  const diagnostics = [];
  if (!isPlainObject(evidence)) diagnostics.push({code: 'PACKAGE_DOWNLOAD_SIDECAR_INVALID', severity: 'error', message: 'The sidecar is not valid JSON'});
  else {
    if (evidence.schema !== PACKAGE_FILE_EVIDENCE_SCHEMA) diagnostics.push({code: 'PACKAGE_DOWNLOAD_SIDECAR_SCHEMA_INVALID', severity: 'error', message: `Sidecar schema must be ${PACKAGE_FILE_EVIDENCE_SCHEMA}`});
    if (evidence.sha256 !== fileSha256) diagnostics.push({code: 'PACKAGE_DOWNLOAD_HASH_MISMATCH', severity: 'error', message: 'Downloaded bytes do not match the sidecar SHA-256', expected: evidence.sha256, actual: fileSha256});
    if (evidence.bytes !== fileBytes) diagnostics.push({code: 'PACKAGE_DOWNLOAD_BYTES_MISMATCH', severity: 'error', message: 'Downloaded byte count does not match the sidecar byte count', expected: evidence.bytes, actual: fileBytes});
  }
  let pkg = null;
  try { pkg = JSON.parse(buffer.toString('utf8')); } catch { diagnostics.push({code: 'PACKAGE_DOWNLOAD_JSON_INVALID', severity: 'error', message: 'Downloaded bytes are not valid JSON'}); }
  const fileValid = diagnostics.length === 0;
  const verification = pkg ? verifyRequirementsPackageV4(pkg, {expectedPins}) : null;
  return {
    schema: REQUIREMENTS_PACKAGE_DOWNLOAD_VERIFICATION_SCHEMA,
    fileValid,
    sha256: fileSha256,
    bytes: fileBytes,
    sidecar: isPlainObject(evidence) ? {schema: evidence.schema ?? null, sha256: evidence.sha256 ?? null, bytes: evidence.bytes ?? null, revision: evidence.revision ?? null} : null,
    package: pkg ? {schema: pkg.schema ?? null, packageId: pkg.packageId ?? null, revision: pkg.revision ?? null, stage: pkg.stage ?? null, specHash: pkg.pins?.specHash ?? null} : null,
    verification,
    diagnostics,
    valid: fileValid && verification?.valid === true && verification?.snapshotReady === true,
    currentReady: fileValid && verification?.currentReady === true,
    ready: fileValid && verification?.ready === true,
  };
}

function canonicalHashBytes(buffer) {
  // SHA-256 over the exact file bytes (not a re-stringified package hash).
  return createHash('sha256').update(buffer).digest('hex');
}
