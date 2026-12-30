// Inspect evidence within the release directory. A worker's claims are not an
// acceptance decision; natural-language criteria require a separate verifier.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

function observedFile(root, value) {
  if (typeof value !== 'string' || !value || isAbsolute(value) || value.includes('\\')) return null;
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /^\.env(?:\.|$)/iu.test(part) || part === '.dsh-home')) return null;
  const base = resolve(root), file = resolve(base, ...parts), rel = relative(base, file);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  try {
    let parent = base;
    for (const part of parts) {
      parent = join(parent, part);
      const item = lstatSync(parent);
      if (item.isSymbolicLink()) return null;
    }
    const stat = lstatSync(file);
    if (!stat.isFile()) return null;
    const contents = readFileSync(file);
    return { path: parts.join('/'), sha256: createHash('sha256').update(contents).digest('hex'), bytes: contents.length };
  } catch { return null; }
}

function claimedPath(execution, id) {
  const entries = execution?.artifacts;
  if (Array.isArray(entries)) {
    const entry = entries.find(item => typeof item === 'string' ? item === id : item?.id === id);
    return typeof entry === 'string' ? entry : entry?.path;
  }
  if (entries && typeof entries === 'object') {
    const entry = entries[id];
    return typeof entry === 'string' ? entry : entry?.path;
  }
  return undefined;
}

// Claimed output paths may differ from logical output IDs. Record file names,
// without reading unrelated file contents. Only named expected outputs are
// hashed in advance; an already existing, unannounced mapped path cannot be
// proven fresh and is conservatively refused. Never traverse symlinks.
export function snapshotEvidenceFiles(root, expectedPaths = []) {
  const snapshot = new Map();
  function walk(folder, prefix = '') {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) snapshot.set(path, null);
      else if (entry.isDirectory() && entry.name !== '.dsh-home') walk(join(folder, entry.name), path);
      else if (entry.isFile()) snapshot.set(path, null);
    }
  }
  try { walk(resolve(root)); } catch { throw Object.assign(new Error('Evidence snapshot unavailable'), { code: 'TASK_EVIDENCE_SNAPSHOT_FAILED' }); }
  for (const path of expectedPaths) {
    if (!snapshot.has(path)) continue;
    const observed = observedFile(root, path);
    if (observed) snapshot.set(path, observed.sha256);
  }
  return snapshot;
}

const unchanged = (snapshot, file) => snapshot?.has(file.path) &&
  (snapshot.get(file.path) === null || snapshot.get(file.path) === file.sha256);

export function recheckEvidence(root, artifacts = []) {
  return artifacts.every(item => {
    const actual = observedFile(root, item.path);
    return actual && actual.sha256 === item.sha256 && actual.bytes === item.bytes;
  });
}

export async function inspectTaskEvidence({ releaseDir, request, execution, verifier, beforeExecution }) {
  const outputs = Array.isArray(request.expectedOutputs) ? request.expectedOutputs : [];
  const artifacts = [], missing = [];
  for (const id of outputs) {
    if (typeof id !== 'string' || !id) { missing.push(String(id)); continue; }
    const observed = observedFile(releaseDir, claimedPath(execution, id) ?? id);
    if (observed) artifacts.push({ id, ...observed });
    else missing.push(id);
  }
  if (missing.length) return { accepted: false, artifacts, acceptanceStatus: 'missing',
    reason: { code: 'TASK_ARTIFACT_MISSING', outputs: missing } };
  const empty = artifacts.filter(item => item.bytes === 0).map(item => item.id);
  if (empty.length) return { accepted: false, artifacts, acceptanceStatus: 'missing',
    reason: { code: 'TASK_ARTIFACT_EMPTY', outputs: empty } };
  if (outputs.length && !(beforeExecution instanceof Map)) return { accepted: false, artifacts,
    acceptanceStatus: 'not_checked', reason: { code: 'TASK_EVIDENCE_SNAPSHOT_FAILED' } };
  const stale = artifacts.filter(item => unchanged(beforeExecution, item)).map(item => item.id);
  if (stale.length) return { accepted: false, artifacts, acceptanceStatus: 'missing',
    reason: { code: 'TASK_ARTIFACT_STALE', outputs: stale } };

  const criteria = Array.isArray(request.acceptanceCriteria) ? request.acceptanceCriteria : [];
  if (!criteria.length) return { accepted: true, artifacts, acceptanceStatus: 'not_required', checks: [] };
  if (typeof verifier !== 'function') return { accepted: false, artifacts, acceptanceStatus: 'missing',
    reason: { code: 'TASK_VERIFIER_UNAVAILABLE', criteria } };
  // An explicit callback cannot be classified as independent merely because
  // it is a different function. Preserve this provenance in each receipt.

  let verdict, beforeVerification;
  try { beforeVerification = snapshotEvidenceFiles(releaseDir); }
  catch { return { accepted: false, artifacts, acceptanceStatus: 'not_checked', reason: { code: 'TASK_EVIDENCE_SNAPSHOT_FAILED' } }; }
  try { verdict = await verifier(request, { releaseDir, artifacts: structuredClone(artifacts) }); }
  catch { return { accepted: false, artifacts, acceptanceStatus: 'failed', reason: { code: 'TASK_VERIFIER_FAILED' } }; }
  const reported = Array.isArray(verdict?.checks) ? verdict.checks : [];
  const checks = [], unverified = [], staleChecks = [];
  for (const criterion of criteria) {
    const check = reported.find(item => item?.criterion === criterion && item?.passed === true);
    const proof = observedFile(releaseDir, check?.evidencePath);
    if (!proof || !proof.bytes) unverified.push(criterion);
    else if (unchanged(beforeVerification, proof)) staleChecks.push(criterion);
    else checks.push({ criterion, passed: true, evidence: proof });
  }
  if (staleChecks.length) return { accepted: false, artifacts, checks, acceptanceStatus: 'missing',
    reason: { code: 'TASK_ACCEPTANCE_STALE', criteria: staleChecks } };
  if (verdict?.passed !== true || unverified.length) return { accepted: false, artifacts, checks,
    acceptanceStatus: verdict?.passed === false ? 'failed' : 'missing',
    reason: { code: verdict?.passed === false ? 'TASK_ACCEPTANCE_FAILED' : 'TASK_ACCEPTANCE_MISSING', criteria: unverified } };
  if (!recheckEvidence(releaseDir, artifacts)) return { accepted: false, artifacts, checks,
    acceptanceStatus: 'failed', reason: { code: 'TASK_ARTIFACT_CHANGED' } };
  return { accepted: true, artifacts, checks, acceptanceStatus: 'passed', verifier: 'injected', independence: 'unknown' };
}
