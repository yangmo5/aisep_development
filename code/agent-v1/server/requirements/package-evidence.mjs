// Out-of-package evidence for the bytes actually handed to a consumer. A package
// must never self-reference its own file hash (that would be circular); this module
// writes the package file plus a sibling SHA-256 sidecar and can re-verify it.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const PACKAGE_FILE_EVIDENCE_SCHEMA = 'aisep-requirements-package-file-evidence/1';
export const PACKAGE_FILE_EXPORT_SCHEMA = 'aisep-requirements-package-file-export/1';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/**
 * The one unified serialization used by the export action, the exclusive file write
 * and the HTTP download. Nothing may re-stringify a package to pretend it is the
 * downloaded file: the HTTP route serves the exact bytes read from this file.
 */
export function serializeRequirementsPackage(pkg) {
  return Buffer.from(JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

export function writeRequirementsPackageFile(pkg, {filePath, evidencePath} = {}) {
  if (!filePath || typeof filePath !== 'string') throw Object.assign(new Error('filePath is required'), {code: 'PACKAGE_FILE_PATH_REQUIRED'});
  const bytes = Buffer.from(JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  const digest = sha256(bytes);
  fs.mkdirSync(path.dirname(filePath), {recursive: true});
  fs.writeFileSync(filePath, bytes, {flag: 'wx'});
  const sidecar = evidencePath || `${filePath}.sha256`;
  fs.writeFileSync(sidecar, JSON.stringify({schema: PACKAGE_FILE_EVIDENCE_SCHEMA, file: path.basename(filePath), revision: pkg?.revision ?? null, bytes: bytes.length, sha256: digest, recordedAt: new Date().toISOString()}, null, 2) + '\n', {flag: 'wx'});
  return {filePath, sidecar, bytes: bytes.length, sha256: digest, revision: pkg?.revision ?? null};
}

/**
 * Exclusive, content-addressed export write for the real download chain:
 *
 *   * unified serialization -> exact bytes -> SHA-256;
 *   * file name derived from the SHA-256, created with `wx` (exclusive create);
 *   * a sibling `.sha256` sidecar written outside the package;
 *   * idempotent: identical bytes reuse the existing exclusive file, different bytes
 *     under the same name are a hard conflict (never silently overwritten).
 */
export function writeRequirementsPackageFileExclusive(pkg, {directory, fileStem = 'requirements-package-v4', evidenceSuffix = '.sha256'} = {}) {
  if (!directory || typeof directory !== 'string') throw Object.assign(new Error('directory is required'), {code: 'PACKAGE_FILE_DIRECTORY_REQUIRED'});
  if (!pkg || typeof pkg !== 'object') throw Object.assign(new Error('package is required'), {code: 'PACKAGE_FILE_PACKAGE_REQUIRED'});
  const bytes = serializeRequirementsPackage(pkg);
  const digest = sha256(bytes);
  const fileName = `${fileStem}-${digest}.json`;
  const filePath = path.join(directory, fileName);
  const sidecarName = `${fileName}${evidenceSuffix}`;
  const sidecarPath = path.join(directory, sidecarName);
  fs.mkdirSync(directory, {recursive: true});
  let reused = false;
  let created = false;
  try {
    const descriptor = fs.openSync(filePath, 'wx');
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    created = true;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const existing = fs.readFileSync(filePath);
    const existingDigest = sha256(existing);
    if (existingDigest !== digest) {
      throw Object.assign(new Error(`Existing package file ${fileName} has different bytes (${existingDigest}) than the current serialization (${digest})`), {code: 'PACKAGE_FILE_CONFLICT', expected: digest, actual: existingDigest});
    }
    reused = true;
  }
  const sidecarRecordedAt = new Date().toISOString();
  const sidecarBody = {
    schema: PACKAGE_FILE_EVIDENCE_SCHEMA,
    file: fileName,
    revision: pkg?.revision ?? null,
    packageId: pkg?.packageId ?? null,
    packageSchema: pkg?.schema ?? null,
    generatedAt: pkg?.generatedAt ?? null,
    bytes: bytes.length,
    sha256: digest,
    recordedAt: sidecarRecordedAt,
    policy: 'The package must not self-reference its file hash; this sidecar lives outside the package and the HTTP download serves the exact file bytes.',
  };
  const sidecarBytes = Buffer.from(JSON.stringify(sidecarBody, null, 2) + '\n', 'utf8');
  let sidecarReused = false;
  try {
    const descriptor = fs.openSync(sidecarPath, 'wx');
    try { fs.writeFileSync(descriptor, sidecarBytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const existing = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'));
    if (existing?.sha256 !== digest || existing?.bytes !== bytes.length || existing?.file !== fileName) {
      throw Object.assign(new Error(`Existing sidecar ${sidecarName} does not describe the exported package bytes`), {code: 'PACKAGE_FILE_EVIDENCE_CONFLICT'});
    }
    sidecarReused = true;
  }
  return {
    schema: PACKAGE_FILE_EXPORT_SCHEMA,
    filePath,
    sidecarPath,
    fileName,
    sidecarName,
    directory,
    sha256: digest,
    bytes: bytes.length,
    revision: pkg?.revision ?? null,
    packageId: pkg?.packageId ?? null,
    packageSchema: pkg?.schema ?? null,
    generatedAt: pkg?.generatedAt ?? null,
    created,
    reused,
    sidecarReused,
    recordedAt: sidecarRecordedAt,
  };
}

/** Read the exact bytes that the download endpoint must serve for this evidence. */
export function readRequirementsPackageFileBytes(evidence) {
  if (!evidence || typeof evidence.filePath !== 'string') throw Object.assign(new Error('package file evidence is required'), {code: 'PACKAGE_FILE_EVIDENCE_REQUIRED'});
  const bytes = fs.readFileSync(evidence.filePath);
  const digest = sha256(bytes);
  if (evidence.sha256 && digest !== evidence.sha256) {
    throw Object.assign(new Error('Package file bytes no longer match the recorded SHA-256'), {code: 'PACKAGE_FILE_INTEGRITY', expected: evidence.sha256, actual: digest});
  }
  return {bytes, sha256: digest, length: bytes.length};
}

export function verifyRequirementsPackageFile(filePath, sidecarPath = `${filePath}.sha256`) {
  const bytes = fs.readFileSync(filePath);
  const sidecar = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'));
  const computed = createHash('sha256').update(bytes).digest('hex');
  const diagnostics = [];
  if (sidecar.schema !== PACKAGE_FILE_EVIDENCE_SCHEMA) diagnostics.push({code: 'PACKAGE_FILE_EVIDENCE_SCHEMA_INVALID', severity: 'error'});
  if (sidecar.sha256 !== computed) diagnostics.push({code: 'PACKAGE_FILE_HASH_MISMATCH', severity: 'error', expected: sidecar.sha256, actual: computed});
  if (sidecar.bytes !== bytes.length) diagnostics.push({code: 'PACKAGE_FILE_BYTES_MISMATCH', severity: 'error'});
  let parsed = null;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { diagnostics.push({code: 'PACKAGE_FILE_JSON_INVALID', severity: 'error'}); }
  return {schema: PACKAGE_FILE_EVIDENCE_SCHEMA, filePath, sidecarPath, sha256: computed, bytes: bytes.length, revision: parsed?.revision ?? null, valid: diagnostics.length === 0, diagnostics};
}
