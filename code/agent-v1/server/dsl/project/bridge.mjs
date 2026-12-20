import fs from 'node:fs';
import path from 'node:path';
import {createProjectWorkspace} from './workspace.mjs';
import {ProjectError, cloneJSON} from './revision-store.mjs';
import {saveDomainCandidate} from '../candidate-store.mjs';
import {hashBytes} from '../hash.mjs';
import {compileRequirements} from '../compile.mjs';
import {fixtureWithActualHashes} from '../runners/quotation-runner.mjs';
import {createUserEvidenceVerifier, readAdoptionConfirmations} from './adoption-evidence.mjs';

const defaultProfileFile = new URL('../../../../software_engineering_templates/profiles/quotation-fixture-v1.json', import.meta.url);
const PROJECTION_PROFILE_FILES = new Map([
  ['quotation', new URL('../../../../software_engineering_templates/profiles/quotation-fixture-v1.json', import.meta.url)],
  ['inventory', new URL('../../../../software_engineering_templates/profiles/inventory-fixture-v1.json', import.meta.url)],
]);
const REQUIREMENT_ARTIFACT_PREFIX = 'dsl/sources/requirements-ir.';
const actionFields = new Map([
  ['init-quotation', []],
  ['init-projection', ['candidateRevision']],
  ['load-quotation-candidate', []],
  ['review', ['candidateRevision']],
  ['adopt-fixture', ['candidateRevision']],
  ['prepare-controlled-adoption', []],
  ['adopt-controlled', ['candidateRevision', 'evidenceRef']],
  ['compile', ['candidateRevision']],
  ['update-profile', ['profileConfig']],
  ['propose-upgrade', ['profileConfig']],
]);
/** Projection profile config is trusted code/config, never caller-supplied trust. */
export function readProjectionProfileConfig(profile = 'quotation') {
  const profileId = typeof profile === 'string' && profile ? profile : 'quotation';
  const file = PROJECTION_PROFILE_FILES.get(profileId);
  if (!file) throw new ProjectError('PROJECTION_PROFILE_UNSUPPORTED', `Unsupported projection profile: ${profileId}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
/** Latest compiled coverage artifact summary; absent/corrupt state is a normal "not available". */
export function projectionCoverageView(projectDir) {
  try {
    const pointer = JSON.parse(fs.readFileSync(path.join(projectDir, 'dsl', 'coverage', 'latest.json'), 'utf8'));
    if (!pointer || typeof pointer.candidateRevision !== 'string' || typeof pointer.path !== 'string') return {schema: 'aisep-domain-coverage-view/1', available: false};
    const report = JSON.parse(fs.readFileSync(path.join(projectDir, pointer.path), 'utf8'));
    const summary = report && typeof report.summary === 'object' && !Array.isArray(report.summary) ? report.summary : null;
    return {schema: 'aisep-domain-coverage-view/1', available: true, candidateRevision: pointer.candidateRevision, generatedAt: typeof pointer.generatedAt === 'string' ? pointer.generatedAt : null, summary, report};
  } catch {
    return {schema: 'aisep-domain-coverage-view/1', available: false};
  }
}
function coverageSummary(projectDir, view) {
  const fromState = view?.projection?.coverageSummary;
  if (fromState && typeof fromState === 'object') return {available: Boolean(view.projection.coveragePath), candidateRevision: view.projection.candidateRevision ?? null, path: view.projection.coveragePath ?? null, summary: fromState};
  const live = projectionCoverageView(projectDir);
  return live.available ? {available: true, candidateRevision: live.candidateRevision, path: `dsl/coverage/${live.candidateRevision}.json`, summary: live.summary} : {available: false};
}

/** A read-only projection for the project API. Full compilation snapshots stay in the workspace. */
export function projectWorkspaceView(projectDir) {
  const view = createProjectWorkspace({projectDir}).view();
  const confirmations = readAdoptionConfirmations(projectDir);
  const adoptionConfirmations = {count: confirmations.items.length, latest: confirmations.items.length ? {confirmationId: confirmations.items[confirmations.items.length - 1].confirmationId, controlledCandidateRevision: confirmations.items[confirmations.items.length - 1].controlledCandidateRevision, confirmedAt: confirmations.items[confirmations.items.length - 1].confirmedAt, status: confirmations.items[confirmations.items.length - 1].status} : null};
  if (!view.initialized) return {schema: 'aisep-project-workspace-summary/1', initialized: false, state: 'shadow', revision: 0, candidateRevision: null, adoptedCandidateRevision: null, currentCompilationId: null, candidates: [], reviews: [], adoptions: [], compilations: [], runs: [], upgrades: [], projection: null, coverage: {available: false}, adoptionConfirmations};
  const compilations = view.compilations.map(item => ({id: item.id, candidateRevision: item.candidateRevision, candidateHash: item.candidateHash, adoptionId: item.adoptionId, contextHash: item.contextHash, compiledAt: item.compiledAt, readiness: item.readiness, current: item.current, diagnosticCount: item.diagnostics.length, commandContractCount: item.commandContracts.length, selectedTemplateCount: item.templateConsumption.selected.length, templateGapCount: item.templateConsumption.gaps.length, execution: 'not_run'}));
  const candidates = view.candidates.map(item => {
    const review = view.reviews.findLast(review => review.candidateRevision === item.candidateRevision);
    const compilation = compilations.findLast(compilation => compilation.candidateRevision === item.candidateRevision && compilation.current);
    const adopted = view.adoptedCandidateRevision === item.candidateRevision;
    return {...item, state: compilation ? 'compiled' : adopted ? 'adopted_fixture' : review?.state ?? 'candidate', readiness: compilation?.readiness ?? 'blocked', adopted, reviewId: review?.id ?? null, compilationId: compilation?.id ?? null};
  });
  return cloneJSON({schema: 'aisep-project-workspace-summary/1', initialized: true, state: view.projection ? 'projection_workspace' : 'fixture_workspace', revision: view.revision, mode: view.scope.mode, projection: view.projection ?? null, coverage: coverageSummary(projectDir, view), adoptionConfirmations, profileRevision: view.profileRevision, lockRevision: view.lockRevision, scopeRevision: view.scopeRevision, profileConfig: view.profileConfig, scope: view.scope, baseline: view.baseline ? {id: view.baseline.id, revision: view.baseline.revision, mode: view.baseline.mode, scopeId: view.baseline.scopeId, entryCount: view.baseline.entries.length} : null, trust: {authority: view.baseline?.mode === 'project' ? 'user_event' : view.baseline ? 'fixture_policy' : 'unadopted', formalPolicyAdopted: view.baseline?.mode === 'project', decisionCount: view.decisions.length}, candidateRevision: view.candidateRevision, adoptedCandidateRevision: view.adoptedCandidateRevision, currentAdoptionId: view.currentAdoptionId, currentCompilationId: view.currentCompilationId, candidates, reviews: view.reviews, adoptions: view.adoptions.map(item => ({id: item.id, candidateRevision: item.candidateRevision, candidateHash: item.candidateHash, kind: item.kind, adoptedAt: item.adoptedAt, baselineId: item.baseline.id, baselineRevision: item.baseline.revision, decisionIds: item.decisionIds, authority: item.evidence.authority, formalPolicyAdopted: item.kind === 'controlled'})), compilations, runs: view.runs.map(item => ({...item, verifiedAcceptance: false})), upgrades: view.upgrades, guarantees: view.guarantees});
}

/** Keeps the existing candidate-record result shape, with a distinct numeric projectRevision. */
export async function saveProjectDomainCandidate(projectDir, raw, context = {}) {
  const workspace = createProjectWorkspace({projectDir});
  const view = workspace.view();
  if (!view.initialized) {
    const candidate = await saveDomainCandidate(projectDir, raw, context);
    return {...candidate, candidateRevision: candidate.revision, projectRevision: 0, projectStatus: 'shadow'};
  }
  const saved = await workspace.saveCandidate(raw, {expectedRevision: view.revision, ...(context.provenance !== undefined ? {provenance: context.provenance} : {})});
  return {...saved.candidate, candidateRevision: saved.candidateRevision, projectRevision: saved.revision};
}

/** Persist the exact frozen Requirement IR bytes as an immutable projection source artifact. */
export function saveFrozenRequirementSource(projectDir, requirementIrRaw, frozenHash) {
  if (typeof frozenHash !== 'string' || !/^[a-f0-9]{64}$/.test(frozenHash)) throw new ProjectError('PROJECTION_REQUIREMENT_IR_UNFROZEN', 'A frozen requirement IR hash is required');
  const bytes = Buffer.isBuffer(requirementIrRaw) ? Buffer.from(requirementIrRaw) : Buffer.from(String(requirementIrRaw), 'utf8');
  const artifactRef = `${REQUIREMENT_ARTIFACT_PREFIX}${frozenHash}.json`;
  const target = path.join(projectDir, ...artifactRef.split('/'));
  fs.mkdirSync(path.dirname(target), {recursive: true});
  if (fs.existsSync(target)) {
    if (hashBytes(fs.readFileSync(target)) !== hashBytes(bytes)) throw new ProjectError('PROJECTION_SOURCE_CONFLICT', 'Existing requirement source artifact differs from the frozen bytes');
  } else {
    fs.writeFileSync(target, bytes, {flag: 'wx'});
  }
  const written = fs.readFileSync(target);
  if (hashBytes(written) !== hashBytes(bytes)) throw new ProjectError('PROJECTION_SOURCE_CONFLICT', 'Requirement source artifact bytes differ after save');
  return {artifactRef, contentHash: hashBytes(written), byteLength: written.length};
}

/** Deterministic freeze hook: Requirement IR bytes -> projection -> fixture trust -> sealed shadow candidate. */
export async function projectFrozenRequirementCandidate(projectDir, {requirementIrRaw, frozenHash, frozenAt = null, generatedAt = null, profile = 'quotation'} = {}) {
  const raw = Buffer.isBuffer(requirementIrRaw) ? Buffer.from(requirementIrRaw) : Buffer.from(String(requirementIrRaw ?? ''), 'utf8');
  let requirementIr;
  try { requirementIr = JSON.parse(raw.toString('utf8')); } catch { throw new ProjectError('PROJECTION_REQUIREMENT_IR_INVALID', 'requirements-ir.json is not parseable JSON'); }
  if (!requirementIr || typeof requirementIr !== 'object' || Array.isArray(requirementIr)) throw new ProjectError('PROJECTION_REQUIREMENT_IR_INVALID', 'requirements-ir.json must be a JSON object');
  if (requirementIr.frozenHash !== frozenHash) throw new ProjectError('PROJECTION_REQUIREMENT_IR_HASH_MISMATCH', 'requirements-ir.json frozenHash differs from the requested frozen hash');
  const sourceArtifact = saveFrozenRequirementSource(projectDir, raw, frozenHash);
  const profileId = typeof profile === 'string' && profile ? profile : 'quotation';
  if (!PROJECTION_PROFILE_FILES.has(profileId)) throw new ProjectError('PROJECTION_PROFILE_UNSUPPORTED', `Unsupported projection profile: ${profileId}`);
  const profileConfig = readProjectionProfileConfig(profileId);
  const generatedAtValue = generatedAt ?? new Date().toISOString();
  let projected;
  if (profileId === 'inventory') {
    const {projectInventoryRequirementIR} = await import('../projection/inventory.mjs');
    projected = projectInventoryRequirementIR(raw, {frozenHash, profileConfig, sourceArtifactRef: sourceArtifact.artifactRef, generatedAt: generatedAtValue});
  } else {
    const {projectRequirementIR} = await import('../projection/requirement-domain.mjs');
    projected = projectRequirementIR(raw, {frozenHash, profileConfig, sourceArtifactRef: sourceArtifact.artifactRef, generatedAt: generatedAtValue});
  }
  const projectionErrors = (projected.diagnostics ?? []).filter(item => item && item.severity === 'error');
  const coverageSummary = projected.coverage?.summary ?? projected.gaps?.summary ?? null;
  const projectionGaps = projected.gaps ?? projected.coverage?.gaps ?? [];
  if (projectionErrors.length || !projected.candidate) {
    return {status: 'blocked', candidateRevision: null, readiness: 'blocked', profile: profileId, diagnostics: projectionErrors.length ? projectionErrors : [{code: 'PROJECTION_EMPTY', severity: 'error', category: 'invalid', objectId: '', path: '', sourceRefs: [], relatedIds: [], message: 'Projection returned no candidate'}], coverageSummary, gaps: projectionGaps};
  }
  let trust;
  let sealed;
  if (profileId === 'inventory') {
    const {inventoryProjectionTrust} = await import('../projection/inventory.mjs');
    trust = inventoryProjectionTrust(projected.candidate, {requirementIrRaw: raw, frozenHash, profileConfig});
    sealed = projected.candidate;
  } else {
    const {projectionFixtureTrust} = await import('../projection/requirement-domain.mjs');
    trust = projectionFixtureTrust(projected.candidate, {requirementIrRaw: raw, frozenHash, profileConfig});
    const {sealProjection} = await import('../projection/seal.mjs');
    sealed = sealProjection(projected.candidate, {scope: trust.scope, baseline: trust.baseline, decisions: trust.decisions});
  }
  const trustDecisions = trust.decisions instanceof Map ? [...trust.decisions.values()] : (Array.isArray(trust.decisions) ? trust.decisions : []);
  const trustCapabilities = trust.capabilities instanceof Map ? [...trust.capabilities] : (Array.isArray(trust.capabilities) ? trust.capabilities : []);
  let trustCompilation = null;
  try {
    trustCompilation = compileRequirements(sealed, {scope: trust.scope, baseline: trust.baseline, decisionStore: new Map(trustDecisions.map(item => [item.id, item])), capabilities: new Map(trustCapabilities), versions: trust.versions});
  } catch (error) {
    trustCompilation = {documentDiagnostics: [{code: 'PROJECTION_COMPILE_FAILED', severity: 'error', category: 'invalid', objectId: '', path: '', sourceRefs: [], relatedIds: [], message: error.message}], slices: []};
  }
  const compileDiagnostics = [...(trustCompilation.documentDiagnostics ?? []), ...(trustCompilation.slices ?? []).flatMap(slice => slice.diagnostics ?? [])];
  const compileReady = (trustCompilation.slices ?? []).length > 0 && trustCompilation.slices.every(slice => slice.readiness === 'ready') && !compileDiagnostics.some(item => item.severity === 'error');
  const provenanceBase = projected.identity?.provenance && typeof projected.identity.provenance === 'object' ? projected.identity.provenance : null;
  const candidateProfile = sealed?.domain?.annotations?.projection?.profile;
  const provenance = {
    requirementIrSchema: typeof (provenanceBase?.requirementIrSchema ?? requirementIr.schema) === 'string' ? (provenanceBase?.requirementIrSchema ?? requirementIr.schema) : null,
    requirementIrHash: frozenHash,
    requirementIrFrozenAt: typeof (frozenAt ?? requirementIr.frozenAt) === 'string' ? (frozenAt ?? requirementIr.frozenAt) : null,
    sourceArtifact,
    projectionProfile: {id: typeof candidateProfile?.id === 'string' ? candidateProfile.id : profileId, version: typeof candidateProfile?.version === 'string' ? candidateProfile.version : '1'},
    generatedAt: generatedAt ?? provenanceBase?.generatedAt ?? new Date().toISOString(),
    ...(typeof provenanceBase?.candidateHash === 'string' ? {candidateHash: provenanceBase.candidateHash} : {}),
    ...(typeof provenanceBase?.projectionSchema === 'string' ? {projectionSchema: provenanceBase.projectionSchema} : {}),
  };
  const saved = await saveProjectDomainCandidate(projectDir, JSON.stringify(sealed, null, 2), {provenance, profileConfig});
  return {status: 'candidate_saved', candidateRevision: saved.candidateRevision, readiness: compileReady ? 'ready' : 'blocked', profile: profileId, diagnostics: [...(projectionErrors ?? []), ...compileDiagnostics], coverageSummary, gaps: projectionGaps, projected, provenance};
}

/** Public fixture actions never accept caller-supplied trust, verifier functions or run receipts. */
export async function performFixtureProjectAction(projectDir, request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new ProjectError('PROJECT_INPUT_INVALID', 'A closed action request is required');
  const fields = actionFields.get(request.action);
  if (!fields) throw new ProjectError('PROJECT_ACTION_INVALID', 'Unsupported fixture workspace action');
  if (Object.keys(request).some(key => !['action', 'expectedRevision', ...fields].includes(key))) throw new ProjectError('PROJECT_INPUT_INVALID', 'Action contains an unsupported field; trust cannot be supplied by the caller');
  if (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0) throw new ProjectError('EXPECTED_REVISION_REQUIRED', 'A nonnegative integer expectedRevision is mandatory');
  if (fields.includes('candidateRevision') && (typeof request.candidateRevision !== 'string' || !request.candidateRevision)) throw new ProjectError('PROJECT_INPUT_INVALID', 'An exact candidateRevision is required');
  if (fields.includes('evidenceRef') && (typeof request.evidenceRef !== 'string' || !request.evidenceRef)) throw new ProjectError('PROJECT_INPUT_INVALID', 'An exact evidenceRef (adoption confirmation id) is required');
  const workspace = createProjectWorkspace({projectDir, verifyUserEvidence: createUserEvidenceVerifier({projectDir})});
  const options = {expectedRevision: request.expectedRevision};
  switch (request.action) {
    case 'init-quotation': return workspace.initFixture({fixture: fixtureWithActualHashes(), profileConfig: JSON.parse(fs.readFileSync(defaultProfileFile, 'utf8'))}, options);
    case 'init-projection': return workspace.initProjection({candidateRevision: request.candidateRevision}, options);
    case 'load-quotation-candidate': return workspace.saveCandidate(JSON.stringify(fixtureWithActualHashes().candidate, null, 2), options);
    case 'review': return workspace.reviewCandidate(request.candidateRevision, options);
    case 'adopt-fixture': return workspace.adoptFixtureCandidate(request.candidateRevision, options);
    case 'prepare-controlled-adoption': return workspace.prepareControlledAdoption(options);
    case 'adopt-controlled': return workspace.adoptControlledCandidate(request.candidateRevision, {...options, evidenceRef: request.evidenceRef});
    case 'compile': return workspace.compileCandidate(request.candidateRevision, options);
    case 'update-profile': return workspace.updateProfile(request.profileConfig, options);
    case 'propose-upgrade': return workspace.proposeUpgrade(request.profileConfig, options);
    default: throw new ProjectError('PROJECT_ACTION_INVALID', 'Unsupported fixture workspace action');
  }
}
