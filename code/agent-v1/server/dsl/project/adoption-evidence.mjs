// server/dsl/project/adoption-evidence.mjs：真实 user_event 采用的证据验证器。
//
// 用户通过 HTTP 确认采用后，服务端（core/dsl-adoption-service.mjs）记录一条
// dsl/adoption-confirmations.json 记录，并生成受控重封存候选。本模块只负责把
// evidenceRef（= confirmationId）解析回**受信** adopted 证据：
//   - 只接受服务端记录的确认，不接受调用方传 scope/baseline/decisions/trust；
//   - 确认记录带内容 hash，任何篡改都会 USER_EVIDENCE_STALE；
//   - 候选 revision/hash、当前 controlled scope hash、frozen IR hash、baseline/decision
//     都必须与确认时一致，并用 validateAdoption 复核候选语义。
import fs from 'node:fs';
import path from 'node:path';

import {createProjectWorkspace} from './workspace.mjs';
import {cloneJSON} from './revision-store.mjs';
import {readDomainCandidate} from '../candidate-store.mjs';
import {hash} from '../hash.mjs';
import {validateCandidate, validateStructure, baselineSchema, scopeSchema} from '../schema.mjs';
import {validateAdoption} from '../provenance.mjs';

export const ADOPTION_CONFIRMATIONS_SCHEMA = 'aisep-dsl-adoption-confirmations/1';

const fail = (code, message) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
};

export function adoptionConfirmationsPath(projectDir) {
  return path.join(projectDir, 'dsl', 'adoption-confirmations.json');
}

/** Read-only confirmation list; missing/corrupt file yields an empty list. */
export function readAdoptionConfirmations(projectDir) {
  try {
    const saved = JSON.parse(fs.readFileSync(adoptionConfirmationsPath(projectDir), 'utf8'));
    if (!saved || saved.schema !== ADOPTION_CONFIRMATIONS_SCHEMA || !Array.isArray(saved.items)) return {schema: ADOPTION_CONFIRMATIONS_SCHEMA, items: []};
    return {schema: ADOPTION_CONFIRMATIONS_SCHEMA, items: saved.items};
  } catch {
    return {schema: ADOPTION_CONFIRMATIONS_SCHEMA, items: []};
  }
}

function confirmationPayload(record) {
  const {contentHash, ...payload} = record;
  return payload;
}

/**
 * Build the trusted user-event evidence verifier injected into workspace.adoptControlledCandidate.
 * It never accepts caller-supplied trust; scope/baseline/decisions come from the recorded confirmation.
 */
export function createUserEvidenceVerifier({projectDir: rootDir = null} = {}) {
  if (rootDir !== null && (typeof rootDir !== 'string' || !rootDir)) throw new TypeError('createUserEvidenceVerifier requires a projectDir');
  return async function verifyUserEvidence({projectDir, candidateRevision, candidateHash, evidenceRef, scope, profileConfig} = {}) {
    const projectDirResolved = projectDir || rootDir;
    if (typeof projectDirResolved !== 'string' || !projectDirResolved) fail('USER_EVIDENCE_INVALID', 'projectDir is required to verify user evidence');
    if (typeof evidenceRef !== 'string' || !evidenceRef) fail('USER_EVIDENCE_INVALID', 'An exact confirmation evidenceRef is required');
    if (typeof candidateRevision !== 'string' || !candidateRevision) fail('USER_EVIDENCE_INVALID', 'An exact candidateRevision is required');
    if (typeof candidateHash !== 'string' || !/^[a-f0-9]{64}$/.test(candidateHash)) fail('USER_EVIDENCE_INVALID', 'A candidate hash is required');
    const file = readAdoptionConfirmations(projectDirResolved);
    const record = file.items.find((item) => item && item.confirmationId === evidenceRef);
    if (!record) fail('USER_EVIDENCE_INVALID', 'Unknown adoption confirmation evidenceRef');
    if (record.status !== 'recorded') fail('USER_EVIDENCE_INVALID', 'The adoption confirmation is not recorded');
    const payload = confirmationPayload(record);
    if (typeof record.contentHash !== 'string' || hash(payload) !== record.contentHash) fail('USER_EVIDENCE_STALE', 'Adoption confirmation file was modified after recording');
    if (record.controlledCandidateRevision !== candidateRevision) fail('USER_EVIDENCE_INVALID', 'The confirmation belongs to another candidate revision');
    if (record.controlledCandidateHash !== candidateHash) fail('USER_EVIDENCE_INVALID', 'The confirmation belongs to another candidate hash');
    // The exact controlled candidate artifact must still hash to the confirmed value.
    let saved;
    try { saved = readDomainCandidate(projectDirResolved, candidateRevision); } catch (error) { fail('USER_EVIDENCE_STALE', `Controlled candidate artifact is unavailable: ${error.message}`); }
    let candidate;
    try { candidate = JSON.parse(saved.raw); } catch { fail('USER_EVIDENCE_STALE', 'Controlled candidate raw JSON is not parseable'); }
    if (hash(candidate) !== candidateHash) fail('USER_EVIDENCE_STALE', 'Controlled candidate bytes no longer match the confirmed candidate hash');
    const candidateDiagnostics = validateCandidate(candidate);
    if (candidateDiagnostics.length) fail('USER_EVIDENCE_STALE', 'Controlled candidate no longer matches the closed execution contract');
    // The workspace must be the projection workspace the confirmation was recorded against.
    const workspace = createProjectWorkspace({projectDir: projectDirResolved});
    const view = workspace.view();
    if (!view.initialized) fail('USER_EVIDENCE_STALE', 'Project workspace is not initialized');
    if (!view.projection) fail('USER_EVIDENCE_STALE', 'Project workspace is not a requirement projection workspace');
    if (view.projection.requirementIrHash !== record.requirementIrHash) fail('USER_EVIDENCE_STALE', 'The confirmation pins a different requirement IR than the current workspace');
    // Current scope must be the controlled scope that was prepared and confirmed.
    if (!scope || scope.mode !== 'controlled') fail('USER_EVIDENCE_INVALID', 'Current scope is not controlled; run prepare-controlled-adoption before adopting');
    if (hash(scope) !== record.scopeHash) fail('USER_EVIDENCE_STALE', 'Current scope differs from the confirmed controlled scope');
    const trust = record.trust;
    if (!trust || typeof trust !== 'object') fail('USER_EVIDENCE_STALE', 'The confirmation carries no adoption trust snapshot');
    const confirmedScope = trust.scope;
    if (!confirmedScope || confirmedScope.mode !== 'controlled' || hash(confirmedScope) !== record.scopeHash) fail('USER_EVIDENCE_STALE', 'Confirmed scope snapshot differs from its pin');
    if (validateStructure(confirmedScope, scopeSchema).length) fail('USER_EVIDENCE_STALE', 'Confirmed scope snapshot is invalid');
    const baseline = trust.baseline;
    if (!baseline || typeof baseline !== 'object') fail('USER_EVIDENCE_STALE', 'The confirmation carries no adopted baseline');
    if (hash(baseline) !== record.baselineHash) fail('USER_EVIDENCE_STALE', 'Confirmed baseline snapshot differs from its pin');
    if (validateStructure(baseline, baselineSchema).length) fail('USER_EVIDENCE_STALE', 'Confirmed baseline snapshot is invalid');
    if (baseline.mode !== 'project' || baseline.scopeId !== scope.id) fail('USER_EVIDENCE_STALE', 'Confirmed baseline is not a project baseline for the controlled scope');
    const decisions = Array.isArray(trust.decisions) ? trust.decisions : [];
    if (decisions.length === 0) fail('USER_EVIDENCE_STALE', 'The confirmation carries no user-event decision');
    if (decisions.some((decision) => !decision || decision.authority !== 'user_event' || decision.status !== 'recorded' || decision.scopeId !== scope.id)) fail('USER_EVIDENCE_STALE', 'Confirmed decisions are not recorded user-event decisions for the controlled scope');
    if (hash(candidate.domain?.decisions) !== hash(decisions)) fail('USER_EVIDENCE_STALE', 'Controlled candidate decisions differ from the confirmed adoption decisions');
    const decisionStore = new Map(decisions.map((decision) => [decision.id, decision]));
    const adoptionDiagnostics = validateAdoption(candidate.domain, baseline, decisionStore);
    if (adoptionDiagnostics.length) fail('USER_EVIDENCE_STALE', `Adoption no longer validates the exact candidate semantics: ${adoptionDiagnostics.slice(0, 3).map((item) => `${item.code}:${item.objectId}`).join('; ')}`);
    // Return the recorded trust only; caller-supplied scope/baseline/decisions are never reused.
    return {
      authority: 'user_event',
      eventId: record.confirmationId,
      candidateHash,
      scope: cloneJSON(confirmedScope),
      baseline: cloneJSON(baseline),
      decisions: cloneJSON(decisions),
      ...(record.requirementIrHash ? {requirementIrHash: record.requirementIrHash} : {}),
      ...(typeof record.confirmedBy === 'string' ? {confirmedBy: record.confirmedBy} : {}),
      ...(typeof record.confirmedAt === 'string' ? {confirmedAt: record.confirmedAt} : {}),
    };
  };
}
