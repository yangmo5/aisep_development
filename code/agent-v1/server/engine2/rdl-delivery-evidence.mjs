// N04 delivery freshness evidence.
//
// The old gap: `present` read `<projectDir>/rdl/checks/rdl-checks.json`, checked
// `ok === true` and compared one specHash. After the checks passed, changing a
// verified implementation file still let `present` succeed, because nothing re-hashed
// the files that were actually verified.
//
// This module binds a passed hard-check report to the exact artefacts it verified and
// re-derives that binding at delivery time:
//
//   * package identity + current pins of the consumed package;
//   * development-input identity (`inputHash` + file sha256);
//   * a manifest of every generated implementation/data file (path, sha256, bytes);
//   * checker identity (schema + version), so tightening the checker invalidates old
//     reports instead of trusting them;
//   * the published preview revision/buildHash used as the execution target.
//
// Nothing here approves anything: it only answers "is this report about exactly the
// bytes that are on disk right now, for exactly the package the project adopted?".
// Human adoption, implementation checks and business acceptance stay separate.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {readAdoptedSpaceDevelopmentSource} from '../requirements/space/development-handoff.mjs';
import {GENERATED_CONTRACT_RELATIVE_PATH} from './requirements-package-adapter.mjs';

export const DELIVERY_EVIDENCE_SCHEMA = 'aisep-rdl-delivery-evidence/1';
export const DELIVERY_FRESHNESS_SCHEMA = 'aisep-rdl-delivery-freshness/1';
export const DELIVERY_CHECKER_ID = 'aisep-rdl-generated-contract-checker/2';
export const RDL_CHECKS_FILE = 'rdl/checks/rdl-checks.json';
export const RDL_DEVELOPMENT_INPUT_FILE = 'development/development-input.json';

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function fileIdentity(absolute) {
  try {
    const bytes = fs.readFileSync(absolute);
    return { exists: true, sha256: sha256(bytes), bytes: bytes.length };
  } catch (error) {
    return { exists: false, code: error?.code ?? 'READ_FAILED' };
  }
}

/** Stable hash over an ordered manifest, so a report can pin one digest. */
export function manifestHash(files) {
  const ordered = [...(files ?? [])]
    .map(file => ({ path: String(file.path), sha256: String(file.sha256), bytes: Number(file.bytes) }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return sha256(Buffer.from(JSON.stringify(ordered), 'utf8'));
}

function projectRdlMode(project) {
  const mode = project && project.rdlMode;
  return mode && typeof mode === 'object' ? mode : null;
}

/**
 * Collect the binding that a delivery certificate must be true for. Pure read: no
 * writes and no side effects, safe to call from any gate.
 */
export function collectRdlDeliveryBinding({ projectDir, project = null, workspaceDir = null, artifacts = null, rehashFromDisk = true } = {}) {
  if (!projectDir) throw new Error('collectRdlDeliveryBinding requires projectDir');
  const workspace = workspaceDir || path.join(projectDir, 'workspace');
  const developmentFile = path.join(projectDir, ...RDL_DEVELOPMENT_INPUT_FILE.split('/'));
  const developmentIdentity = fileIdentity(developmentFile);
  const development = developmentIdentity.exists ? readJson(developmentFile) : null;
  const mode = projectRdlMode(project);
  const reportFile = path.join(projectDir, ...RDL_CHECKS_FILE.split('/'));
  const report = readJson(reportFile);
  // While a report is being generated the on-disk report is the previous one, so the
  // caller passes the in-memory artifact list instead.
  const artifactSource = Array.isArray(artifacts) ? artifacts : (Array.isArray(report?.artifacts) ? report.artifacts : []);
  const implementationFiles = artifactSource
    .filter(artifact => artifact && artifact.role === 'generated-implementation' && typeof artifact.path === 'string')
    .map(artifact => {
      const recorded = { path: artifact.path, sha256: artifact.sha256 ?? null, bytes: Number(artifact.bytes) || 0 };
      if (!rehashFromDisk) return recorded;
      // The manifest must describe the bytes that are on disk NOW. Otherwise comparing it
      // with the recorded manifest would be tautological.
      const current = fileIdentity(path.resolve(workspace, ...String(artifact.path).split('/')));
      return { path: artifact.path, sha256: current.sha256 ?? null, bytes: current.bytes ?? 0, exists: current.exists };
    });
  return {
    schema: DELIVERY_EVIDENCE_SCHEMA,
    checker: { id: DELIVERY_CHECKER_ID, checksSchema: report?.schema ?? null },
    packageIdentity: {
      specHash: development?.packageIdentity?.specHash ?? mode?.packageIdentity?.specHash ?? null,
      packageId: development?.packageIdentity?.packageId ?? mode?.packageIdentity?.packageId ?? null,
      packageSchema: development?.packageIdentity?.schema ?? null,
      adoptedAt: mode?.adoptedAt ?? null,
      adoptedRevision: mode?.revision ?? null,
    },
    developmentInput: {
      path: RDL_DEVELOPMENT_INPUT_FILE,
      exists: developmentIdentity.exists,
      sha256: developmentIdentity.sha256 ?? null,
      bytes: developmentIdentity.bytes ?? null,
      inputHash: development?.inputHash ?? null,
    },
    generatedManifest: {
      manifestHash: manifestHash(implementationFiles),
      files: implementationFiles,
      count: implementationFiles.length,
    },
    preview: {
      revision: project?.previewRevision ?? null,
      buildHash: project?.previewBuildHash ?? null,
    },
    workspace: { path: workspace },
  };
}

/** Digest of a binding, used as the certificate identity recorded on delivery. */
export function bindingHash(binding) {
  if (!binding || typeof binding !== 'object') return null;
  const projection = {
    schema: binding.schema,
    checker: binding.checker ?? null,
    packageIdentity: binding.packageIdentity ?? null,
    developmentInput: binding.developmentInput ?? null,
    generatedManifest: binding.generatedManifest ?? null,
    preview: binding.preview ?? null,
  };
  return sha256(Buffer.from(JSON.stringify(projection), 'utf8'));
}

/**
 * Verify that a passed report still describes the current bytes.
 *
 * @returns {{ok:boolean, schema:string, reasons:object[], binding:object, reportBinding:object|null, recorded:boolean}}
 */
export function verifyRdlDeliveryFreshness({ projectDir, project = null, report = null, workspaceDir = null, preflight = false } = {}) {
  project ??= readJson(path.join(projectDir, 'project.json'));
  // An unpublished candidate has its own report, separate from the preview report.
  const binding = collectRdlDeliveryBinding({ projectDir, project, workspaceDir,
    artifacts: preflight ? report?.artifacts : null });
  const workspace = workspaceDir || path.join(projectDir, 'workspace');
  const stored = report ?? readJson(path.join(projectDir, ...RDL_CHECKS_FILE.split('/')));
  const reasons = [];
  const reject = (code, message, detail = {}) => reasons.push({ code, message, ...detail });

  // Byte equality alone cannot keep a superseded requirements/access review current.
  if (project?.rdlMode?.packageIdentity?.source === 'confirmed-space-release') {
    try {
      const source = readAdoptedSpaceDevelopmentSource(projectDir, project.rdlMode.packageIdentity);
      if (source.developmentInput.inputHash !== binding.developmentInput.inputHash ||
          project.rdlMode.developmentInputHash !== binding.developmentInput.sha256) {
        reject('DELIVERY_REQUIREMENTS_RELEASE_STALE', 'Development input no longer matches the adopted confirmed release');
      }
    } catch (error) {
      reject('DELIVERY_REQUIREMENTS_RELEASE_STALE', 'Confirmed requirements or access review changed after the checks', {cause:error.code ?? error.message});
    }
  }

  if (!stored) {
    reject('DELIVERY_REPORT_MISSING', `No ${RDL_CHECKS_FILE} evidence: run the generated-contract hard checks before delivering`);
    return { schema: DELIVERY_FRESHNESS_SCHEMA, ok: false, reasons, binding, reportBinding: null, recorded: false };
  }
  if (stored.ok !== true) {
    reject('DELIVERY_REPORT_NOT_PASSED', 'The stored generated-contract report did not pass; re-run the checks after fixing the implementation');
  }
  if (stored.claims && stored.claims.businessAcceptance === true) reject('DELIVERY_REPORT_CLAIMS_ACCEPTANCE', 'A check report may not claim business acceptance');
  if (stored.claims && stored.claims.externalVerification === 'verified') reject('DELIVERY_REPORT_CLAIMS_EXTERNAL', 'A check report may not claim external verification');

  // Checker identity: a report produced by an older checker cannot certify current rules.
  const reportChecker = stored.checker ?? null;
  if (!reportChecker || reportChecker.id !== DELIVERY_CHECKER_ID) {
    reject('DELIVERY_CHECKER_CHANGED', `The report was not produced by ${DELIVERY_CHECKER_ID}; re-run the checks with the current checker`, { recorded: reportChecker, current: DELIVERY_CHECKER_ID });
  }

  // Development input: changed bytes or changed inputHash means the report is about a
  // different implementation contract.
  const reportInput = stored.metrics?.developmentInput ?? null;
  if (!reportInput) reject('DELIVERY_INPUT_UNBOUND', 'The report does not record the development-input identity it was checked against');
  else {
    if (reportInput.sha256 && binding.developmentInput.sha256 && reportInput.sha256 !== binding.developmentInput.sha256) {
      reject('DELIVERY_INPUT_CHANGED', 'The development input changed after the checks ran', { report: reportInput.sha256, current: binding.developmentInput.sha256 });
    }
    if (reportInput.inputHash && reportInput.inputHash !== binding.developmentInput.inputHash) {
      reject('DELIVERY_INPUT_CHANGED', 'The development input identity changed after the checks ran', { report: reportInput.inputHash, current: binding.developmentInput.inputHash });
    }
  }

  // Package identity: the report must be about the package the project adopted AND the
  // package must still be the one the report names (adoption is not re-derived here; the
  // package/consumer gates own that).
  const reportSpecHash = reportInput?.specHash ?? stored.deliveryBinding?.packageIdentity?.specHash ?? null;
  if (reportSpecHash && binding.packageIdentity.specHash && reportSpecHash !== binding.packageIdentity.specHash) {
    reject('DELIVERY_PACKAGE_CHANGED', 'The adopted package identity changed after the checks ran', { report: reportSpecHash, current: binding.packageIdentity.specHash });
  }
  if (!reportSpecHash) reject('DELIVERY_PACKAGE_UNBOUND', 'The report does not record the package identity it was checked against');

  // Binding declarations are checked separately from their implementation files.
  // Rehash the exact contract the checker read; a new contract with the same specHash
  // cannot inherit a passed report about different bindings or unimplemented work.
  const reportContract = stored.metrics?.generatedContract;
  if (stored.ok === true || reportContract) {
    const valid = reportContract?.path === GENERATED_CONTRACT_RELATIVE_PATH &&
      typeof reportContract.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(reportContract.sha256) &&
      (!Object.hasOwn(reportContract, 'bytes') || Number.isSafeInteger(reportContract.bytes) && reportContract.bytes >= 0);
    if (!valid) {
      reject('DELIVERY_GENERATED_CONTRACT_UNBOUND', 'The report does not identify the exact checked generated contract');
    } else {
      const current = fileIdentity(path.join(workspace, ...GENERATED_CONTRACT_RELATIVE_PATH.split('/')));
      if (!current.exists) {
        reject('DELIVERY_GENERATED_CONTRACT_MISSING', 'The checked generated contract is missing or unreadable', {path: GENERATED_CONTRACT_RELATIVE_PATH});
      } else if (current.sha256 !== reportContract.sha256 ||
          Object.hasOwn(reportContract, 'bytes') && current.bytes !== reportContract.bytes) {
        reject('DELIVERY_GENERATED_CONTRACT_CHANGED', 'The generated contract changed after the checks ran',
          {path: GENERATED_CONTRACT_RELATIVE_PATH, report: reportContract.sha256, current: current.sha256});
      }
    }
  }

  // Generated implementation/data files: re-hash the exact files the report names.
  const reportFiles = Array.isArray(stored.artifacts)
    ? stored.artifacts.filter(artifact => artifact && artifact.role === 'generated-implementation' && typeof artifact.path === 'string')
      .map(artifact => ({ path: artifact.path, sha256: artifact.sha256 ?? null, bytes: Number(artifact.bytes) || 0 }))
    : [];
  const reportManifest = { manifestHash: manifestHash(reportFiles), files: reportFiles, count: reportFiles.length };
  if (reportManifest.count !== binding.generatedManifest.count || reportManifest.manifestHash !== binding.generatedManifest.manifestHash) {
    reject('DELIVERY_MANIFEST_CHANGED', 'The generated implementation/data manifest changed after the checks ran', { report: reportManifest.manifestHash, current: binding.generatedManifest.manifestHash, reportCount: reportManifest.count, currentCount: binding.generatedManifest.count });
  }
  for (const file of reportFiles) {
    const absolute = path.resolve(workspace, ...String(file.path).split('/'));
    const current = fileIdentity(absolute);
    if (!current.exists) {
      reject('DELIVERY_FILE_MISSING', `A file the report verified is missing: ${file.path}`, { path: file.path });
      continue;
    }
    if (current.sha256 !== file.sha256) {
      reject('DELIVERY_FILE_CHANGED', `A file the report verified changed after the checks ran: ${file.path}`, { path: file.path, report: file.sha256, current: current.sha256 });
    }
  }

  // Preview identity: the delivery must describe the published revision the checks used.
  const reportPreview = stored.deliveryBinding?.preview ?? null;
  if (reportPreview && reportPreview.revision && binding.preview.revision && reportPreview.revision !== binding.preview.revision) {
    reject('DELIVERY_PREVIEW_CHANGED', 'The published preview changed after the checks ran', { report: reportPreview.revision, current: binding.preview.revision });
  }

  return {
    schema: DELIVERY_FRESHNESS_SCHEMA,
    ok: reasons.length === 0,
    reasons,
    binding,
    bindingHash: bindingHash(binding),
    reportBinding: clone(stored.deliveryBinding ?? null),
    reportManifest,
    recorded: true,
  };
}

/** One-line human summary of the first few reasons, for tool/HTTP error text. */
export function describeFreshnessFailure(result) {
  const reasons = Array.isArray(result?.reasons) ? result.reasons : [];
  if (!reasons.length) return '';
  return reasons.slice(0, 4).map(item => `${item.code}: ${item.message}`).join('；');
}
