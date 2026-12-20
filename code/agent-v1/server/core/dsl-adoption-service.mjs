// server/core/dsl-adoption-service.mjs：真实 user_event 采用的确认记录服务。
//
// 这是**用户动作**的服务端入口（HTTP 路由调用；不注册为模型工具）。流程：
//   用户 HTTP 明确确认 -> 记录确认（本模块，原子写 dsl/adoption-confirmations.json）
//   -> 用 projection/adoption.mjs 把 fixture-policy 投影候选受控重封存为新候选
//   -> 用户 prepare-controlled-adoption -> adopt-controlled（adoption-evidence 验证器）
//   -> compile/run。任何请求 body 中的 trust/scope/baseline 都不被接受。
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

import {createProjectWorkspace} from '../dsl/project/workspace.mjs';
import {readDomainCandidate} from '../dsl/candidate-store.mjs';
import {hash} from '../dsl/hash.mjs';
import {
  ADOPTION_CONFIRMATIONS_SCHEMA,
  adoptionConfirmationsPath,
  readAdoptionConfirmations,
} from '../dsl/project/adoption-evidence.mjs';

const fail = (code, message) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
};

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(temporary, file);
}

function readProjectIfExists(projectDir) {
  try { return JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')); } catch { return null; }
}

/** Read-only list of recorded adoption confirmations. */
export function listAdoptionConfirmations(projectDir) {
  const file = readAdoptionConfirmations(projectDir);
  return {schema: ADOPTION_CONFIRMATIONS_SCHEMA, items: file.items};
}

/**
 * Record an explicit user confirmation of a controlled adoption and save the controlled
 * re-sealed candidate as a new immutable candidate revision.
 *
 * @param {object} input
 * @param {string} input.projectDir
 * @param {object} [input.events] EventLog（可选；注入时 append `dsl_adoption_confirmed`）
 * @param {string} [input.projectId] 事件需要的项目 id
 * @param {string} input.candidateRevision 用户确认的那个投影候选 revision
 * @param {string} [input.confirmedBy]
 * @param {string} [input.note]
 */
export async function recordAdoptionConfirmation({
  projectDir,
  events = null,
  projectId = null,
  candidateRevision,
  confirmedBy = '产品经理',
  note = '',
} = {}) {
  if (typeof projectDir !== 'string' || !projectDir) fail('ADOPTION_INPUT_INVALID', 'projectDir is required');
  if (typeof candidateRevision !== 'string' || !/^candidate-[a-f0-9-]{36}$/.test(candidateRevision)) fail('ADOPTION_INPUT_INVALID', 'An exact candidateRevision is required');
  const confirmedByName = String(confirmedBy || '产品经理').trim().slice(0, 120) || '产品经理';
  const boundedNote = String(note || '').slice(0, 2000);
  const workspace = createProjectWorkspace({projectDir});
  const view = workspace.view();
  if (!view.initialized) fail('ADOPTION_WORKSPACE_NOT_INITIALIZED', 'Initialize the projection workspace (init-projection) before recording adoption');
  if (!view.projection) fail('ADOPTION_PROJECTION_REQUIRED', 'Only a requirement projection workspace can record a controlled adoption');
  if (!view.scope || !['fixture', 'controlled'].includes(view.scope.mode)) fail('ADOPTION_SCOPE_INVALID', `Unsupported scope mode for adoption confirmation: ${view.scope && view.scope.mode}`);
  if (view.baseline && view.baseline.mode === 'project') fail('ADOPTION_ALREADY_RECORDED', 'The project already has a user_event adoption; re-project and re-confirm to change policy');
  const frozenHash = view.projection.requirementIrHash;
  if (typeof frozenHash !== 'string' || !/^[a-f0-9]{64}$/.test(frozenHash)) fail('ADOPTION_PROVENANCE_INVALID', 'The projection workspace has no frozen requirement IR hash');
  let saved;
  try { saved = readDomainCandidate(projectDir, candidateRevision); } catch (error) { fail('CANDIDATE_NOT_FOUND', `The confirmed candidate revision is unavailable: ${error.message}`); }
  let baseCandidate;
  try { baseCandidate = JSON.parse(saved.raw); } catch { fail('CANDIDATE_INVALID', 'The confirmed candidate raw JSON is not parseable'); }
  if (saved.provenance && saved.provenance.requirementIrHash !== frozenHash) fail('ADOPTION_CANDIDATE_STALE', 'The confirmed candidate pins a different requirement IR than the current workspace');
  let buildControlledAdoption;
  try { ({ buildControlledAdoption } = await import('../dsl/projection/adoption.mjs')); } catch (error) { fail('ADOPTION_MODULE_UNAVAILABLE', `Controlled adoption module is unavailable: ${error.message}`); }
  const confirmationId = `confirm.dsl.${randomUUID()}`;
  const confirmedAt = new Date().toISOString();
  const confirmation = {id: confirmationId, confirmedBy: confirmedByName, confirmedAt, note: boundedNote, requirementIrHash: frozenHash};
  let built;
  try { built = buildControlledAdoption(baseCandidate, {frozenHash, confirmation}); } catch (error) { fail(error && typeof error.code === 'string' ? error.code : 'ADOPTION_SEAL_FAILED', error && error.message ? error.message : String(error)); }
  if (!built || built.rejected || !built.candidate || !built.trust) {
    const diagnostic = Array.isArray(built && built.diagnostics) ? built.diagnostics[0] : null;
    fail(diagnostic && diagnostic.code ? diagnostic.code : 'ADOPTION_SEAL_FAILED', diagnostic && diagnostic.message ? diagnostic.message : 'Controlled adoption did not return a sealed candidate and trust');
  }
  const controlledCandidate = built.candidate;
  const controlledCandidateHash = hash(controlledCandidate);
  const trust = built.trust;
  const decisionId = typeof trust.decisionId === 'string' ? trust.decisionId : trust.decision && trust.decision.id;
  if (typeof decisionId !== 'string' || !decisionId) fail('ADOPTION_SEAL_FAILED', 'Controlled adoption trust carries no decision id');
  const provenance = {
    ...(saved.provenance && typeof saved.provenance === 'object' ? saved.provenance : {}),
    controlledAdoption: {
      schema: 'aisep-controlled-adoption/1',
      confirmationId,
      baseCandidateRevision: candidateRevision,
      baseCandidateHash: hash(baseCandidate),
      confirmedBy: confirmedByName,
      confirmedAt,
      decisionId,
      scopeId: trust.scope && trust.scope.id,
      formalPolicyAdopted: true,
    },
  };
  const candidateSaved = await workspace.saveCandidate(JSON.stringify(controlledCandidate, null, 2), {expectedRevision: view.revision, provenance});
  const record = {
    confirmationId,
    status: 'recorded',
    baseCandidateRevision: candidateRevision,
    baseCandidateHash: hash(baseCandidate),
    controlledCandidateRevision: candidateSaved.candidateRevision,
    controlledCandidateHash,
    scopeHash: hash(trust.scope),
    baselineHash: hash(trust.baseline),
    decisionId,
    requirementIrHash: frozenHash,
    confirmedBy: confirmedByName,
    confirmedAt,
    note: boundedNote,
    trust: {
      scope: trust.scope,
      baseline: trust.baseline,
      decisions: trust.decisions,
    },
  };
  record.contentHash = hash(record);
  const existing = readAdoptionConfirmations(projectDir);
  writeJsonAtomic(adoptionConfirmationsPath(projectDir), {schema: ADOPTION_CONFIRMATIONS_SCHEMA, items: [...existing.items, record]});
  const result = {
    schema: 'aisep-adoption-confirmation/1',
    confirmationId,
    status: 'recorded',
    baseCandidateRevision: candidateRevision,
    controlledCandidateRevision: candidateSaved.candidateRevision,
    controlledCandidateHash,
    requirementIrHash: frozenHash,
    decisionId,
    scopeHash: record.scopeHash,
    baselineHash: record.baselineHash,
    nextSteps: ['review the controlled candidate', 'prepare-controlled-adoption', `adopt-controlled (evidenceRef=${confirmationId})`, 'compile'],
  };
  const project = readProjectIfExists(projectDir);
  if (events && typeof events.append === 'function' && typeof projectId === 'string' && projectId) {
    try { events.append(projectId, project && project.activeRunId ? project.activeRunId : 'adoption', 'dsl_adoption_confirmed', result); } catch { /* 事件失败不回滚已记录确认 */ }
  }
  return result;
}
