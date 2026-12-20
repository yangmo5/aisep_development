import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createRevisionStore, cloneJSON, ProjectError} from './revision-store.mjs';
import {saveDomainCandidate, readDomainCandidate} from '../candidate-store.mjs';
import {hash, hashBytes} from '../hash.mjs';
import {createTemplateStore} from '../template-store.mjs';
import {selectTemplatePacks} from '../templates.mjs';
import {consumeCandidateTemplates} from '../template-projection.mjs';
import {compileRequirements} from '../compile.mjs';
import {deriveContracts} from '../contracts.mjs';
import {compileAcceptance} from '../acceptance.mjs';
import {inspectJSON, validateStructure, scopeSchema, baselineSchema, validateCandidate} from '../schema.mjs';
import {captureImplementationManifest} from '../snapshot.mjs';
import {requirementIRHash} from '../../engine2/requirement-ir.mjs';

const defaultTemplateRoot = fileURLToPath(new URL('../../../../software_engineering_templates/', import.meta.url));
const ownKeys = (value, allowed) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => allowed.includes(key));
const fail = (code, message, details) => {throw new ProjectError(code, message, details);};
const identity = candidate => hash(candidate);
const settingsHash = state => hash({scope: state.scope, profileConfig: state.profileConfig});
const contextHash = state => hash({scope: state.scope, baseline: state.baseline, decisions: state.decisions, capabilities: state.capabilities, versions: state.versions, profileConfig: state.profileConfig});

function options(value, extra = []) {
  if (!ownKeys(value, ['expectedRevision', ...extra])) fail('PROJECT_INPUT_INVALID', 'Only documented operation options are accepted');
  return value;
}
function scopeDiagnostics(scope) {return [...inspectJSON(scope), ...validateStructure(scope, scopeSchema)];}
function requireInitialized(state) {if (!state) fail('PROJECT_NOT_INITIALIZED', 'Initialize an explicit fixture workspace first');}
function runtimeContext(state, templateRoot) {
  return {scope: state.scope, baseline: state.baseline, decisionStore: new Map(state.decisions.map(item => [item.id, item])), capabilities: new Map(state.capabilities), protocols: new Map(state.protocols ?? []), versions: state.versions, profileConfig: state.profileConfig, templateRoot};
}
function invalidated(state) {state.baseline = null; state.decisions = []; state.adoptedCandidateRevision = null; state.currentAdoptionId = null; state.currentCompilationId = null;}
function freshness(state, compilation) {return state.adoptedCandidateRevision === compilation.candidateRevision && state.currentAdoptionId === compilation.adoptionId && compilation.contextHash === contextHash(state);}
const REQUIREMENT_SOURCE_ID = /^source\.r\d+\.p\d+$/;
const REQUIREMENT_ARTIFACT_PREFIX = 'dsl/sources/requirements-ir.';
// Registered projection profiles -> exact template profile files (no latest/fallback lookup).
const PROJECTION_PROFILE_FILES = Object.freeze({
  quotation: 'quotation-fixture-v1.json',
  inventory: 'inventory-fixture-v1.json',
});
function writeJsonAtomicFile(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(temporary, file);
}
function readRequirementsIr(projectDir) {
  let bytes;
  try { bytes = fs.readFileSync(path.join(projectDir, 'requirements-ir.json')); } catch { fail('PROJECTION_REQUIREMENT_IR_MISSING', 'requirements-ir.json is required for a projection workspace'); }
  let ir;
  try { ir = JSON.parse(bytes.toString('utf8')); } catch { fail('PROJECTION_REQUIREMENT_IR_INVALID', 'requirements-ir.json is not parseable JSON'); }
  const frozenHash = typeof ir?.frozenHash === 'string' ? ir.frozenHash : '';
  if (!/^[a-f0-9]{64}$/.test(frozenHash)) fail('PROJECTION_REQUIREMENT_IR_UNFROZEN', 'requirements-ir.json must be frozen (frozenHash missing) before projection init');
  // Recompute the stable requirement IR hash: a post-freeze content edit that keeps the old
  // frozenHash string must be rejected instead of trusted.
  if (requirementIRHash(ir) !== frozenHash) fail('PROJECTION_REQUIREMENT_IR_HASH_MISMATCH', 'requirements-ir.json content does not match frozenHash (post-freeze modification)');
  return {bytes, ir, frozenHash};
}
function isRequirementSource(source) {
  return Boolean(source
    && typeof source === 'object'
    && ((typeof source.id === 'string' && REQUIREMENT_SOURCE_ID.test(source.id))
      || (typeof source.artifactRef === 'string' && source.artifactRef.startsWith(REQUIREMENT_ARTIFACT_PREFIX))));
}
function verifyRequirementSources(candidate, artifactRef, artifactBytes) {
  const artifactHash = hashBytes(artifactBytes);
  const sources = Array.isArray(candidate?.domain?.sources) ? candidate.domain.sources : [];
  const derived = sources.filter(isRequirementSource);
  if (!derived.length) fail('PROJECTION_PROVENANCE_MISMATCH', 'Candidate carries no requirement IR derived sources');
  for (const source of derived) {
    if (source.artifactRef !== artifactRef) fail('PROJECTION_PROVENANCE_MISMATCH', `Requirement source must point to ${artifactRef}`);
    if (source.contentHash !== artifactHash) fail('PROJECTION_PROVENANCE_MISMATCH', 'Requirement source contentHash does not match the frozen source artifact');
    const start = source.span?.startByte, end = source.span?.endByte;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > artifactBytes.length) fail('PROJECTION_SOURCE_SPAN_INVALID', `Requirement source span is invalid: ${source.id}`);
  }
  return artifactHash;
}

function changesBetween(current, proposed) {
  const before = new Map(current.lock.packs.map(item => [item.id, item])), after = new Map(proposed.lock.packs.map(item => [item.id, item]));
  const packs = [];
  for (const id of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const previous = before.get(id) ?? null, next = after.get(id) ?? null;
    if (hash(previous) !== hash(next)) packs.push({id, kind: !previous ? 'added' : !next ? 'removed' : 'changed', previous, next});
  }
  const checkers = packs.filter(item => hash(item.previous?.checkerRefs ?? []) !== hash(item.next?.checkerRefs ?? [])).map(item => ({packId: item.id, previous: item.previous?.checkerRefs ?? [], next: item.next?.checkerRefs ?? []}));
  const parameters = [...new Set([...Object.keys(current.parameters), ...Object.keys(proposed.parameters)])].sort().filter(key => JSON.stringify(current.parameters[key]) !== JSON.stringify(proposed.parameters[key])).map(key => ({path: `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`, previousPresent: Object.hasOwn(current.parameters, key), previous: current.parameters[key] ?? null, nextPresent: Object.hasOwn(proposed.parameters, key), next: proposed.parameters[key] ?? null}));
  return {packs, checkers, parameters, profileChanged: hash(current.profile) !== hash(proposed.profile)};
}

export function createProjectWorkspace({projectDir, templateRoot = defaultTemplateRoot, verifyUserEvidence} = {}) {
  if (typeof projectDir !== 'string' || !projectDir) fail('PROJECT_INPUT_INVALID', 'Project directory is required');
  if (verifyUserEvidence !== undefined && typeof verifyUserEvidence !== 'function') fail('PROJECT_INPUT_INVALID', 'Evidence verifier must be a trusted function');
  projectDir = path.resolve(projectDir); templateRoot = path.resolve(templateRoot);
  const store = createRevisionStore({directory: path.join(projectDir, 'dsl', 'project')});

  function validateProfile(input) {
    const config = cloneJSON(input);
    if (!ownKeys(config, ['schema', 'id', 'profile', 'lock', 'parameters']) || config.schema !== undefined && config.schema !== 'aisep-template-profile/1' || !ownKeys(config.profile, ['id', 'phase', 'mode', 'deliveryShape', 'excludedPackIds']) || !['id', 'phase', 'mode', 'deliveryShape'].every(key => typeof config.profile[key] === 'string' && config.profile[key]) || !Array.isArray(config.profile.excludedPackIds) || !config.profile.excludedPackIds.every(item => typeof item === 'string') || new Set(config.profile.excludedPackIds).size !== config.profile.excludedPackIds.length || !config.parameters || typeof config.parameters !== 'object' || Array.isArray(config.parameters)) fail('PROJECT_PROFILE_INVALID', 'A complete profile, exact lock, and parameters object is required');
    let registry, selected;
    try {registry = createTemplateStore({root: templateRoot}).loadRegistry(); selected = selectTemplatePacks(config.profile, registry, config.lock);} catch (error) {fail('PROJECT_PROFILE_INVALID', `Cannot resolve the template registry: ${error.message}`);}
    const diagnostics = [...registry.diagnostics, ...selected.diagnostics];
    if (!ownKeys(config.lock, ['schema', 'id', 'packs']) || typeof config.lock.id !== 'string' || !config.lock.id) fail('PROJECT_PROFILE_INVALID', 'Template lock must have a closed explicit identity');
    for (const pin of config.lock.packs ?? []) {
      const release = registry.releases.find(item => item.id === pin.id && item.version === pin.version && item.bundleHash === pin.bundleHash);
      const refs = pin.checkerRefs;
      if (!ownKeys(pin, ['id', 'version', 'bundleHash', 'requires', 'checkerRefs']) || !Array.isArray(pin.requires) || pin.requires.some(item => !ownKeys(item, ['id', 'version', 'bundleHash'])) || !Array.isArray(refs) || new Set(refs.map(item => `${item?.id}@${item?.version}`)).size !== refs.length || refs.some(ref => !ownKeys(ref, ['id', 'version', 'implementationHash']) || !registry.checkers?.some(item => item.id === ref.id && item.version === ref.version && item.implementationHash === ref.implementationHash) || !release?.checkers.some(item => item.id === ref.id && item.version === ref.version && item.implementationHash === ref.implementationHash))) diagnostics.push({code: 'TEMPLATE_CHECKER_UNREGISTERED', severity: 'error', objectId: pin.id, message: 'Every lock dependency/checker must be a closed exact pin in the registered release'});
    }
    if (diagnostics.length) fail('PROJECT_PROFILE_INVALID', 'Template configuration does not resolve to exact registered pins', {diagnostics});
    return config;
  }
  function candidateRecord(state, candidateRevision) {
    const reference = state.candidates.find(item => item.candidateRevision === candidateRevision);
    if (!reference) fail('CANDIDATE_NOT_FOUND', 'Candidate is not part of this project revision');
    try {
      const recordBytes = fs.readFileSync(path.join(projectDir, 'dsl', 'candidates', candidateRevision, 'record.json'));
      if (hashBytes(recordBytes) !== reference.recordHash) fail('PROJECT_CANDIDATE_CORRUPT', 'Preserved candidate diagnostic record differs');
      const record = readDomainCandidate(projectDir, candidateRevision);
      if (record.revision !== candidateRevision || record.rawHash !== reference.rawHash) fail('PROJECT_CANDIDATE_CORRUPT', 'Preserved candidate identity differs');
      return record;
    } catch (error) {
      if (error.code === 'PROJECT_CANDIDATE_CORRUPT') throw error;
      fail('PROJECT_CANDIDATE_CORRUPT', `Cannot read preserved candidate: ${error.message}`);
    }
  }
  function parseCandidate(state, candidateRevision) {
    const record = candidateRecord(state, candidateRevision);
    try {return {record, candidate: JSON.parse(record.raw)};} catch {fail('CANDIDATE_INVALID', 'Candidate raw JSON cannot be parsed');}
  }
  function artifactBytes(artifactRef) {
    if (typeof artifactRef !== 'string' || !artifactRef || path.isAbsolute(artifactRef)) fail('PROJECT_INPUT_INVALID', 'Run artifact must be relative to the project');
    try {
      const base = fs.realpathSync(projectDir), target = fs.realpathSync(path.resolve(projectDir, artifactRef));
      if (!target.startsWith(base + path.sep) || !fs.statSync(target).isFile()) fail('PROJECT_INPUT_INVALID', 'Run artifact must be a file within the project');
      return fs.readFileSync(target);
    } catch (error) {if (error.code === 'PROJECT_INPUT_INVALID') throw error; fail('RUN_ARTIFACT_MISSING', 'Runner artifact is unavailable');}
  }
  function runView(state, run) {
    const integrity = (artifactRef, contentHash) => {
      try {return hashBytes(artifactBytes(artifactRef)) === contentHash ? 'current' : 'changed';} catch {return 'missing';}
    };
    const evidenceIntegrity = (run.evidenceManifest ?? []).map(item => ({...item, integrity: integrity(item.artifactRef, item.contentHash)}));
    const statuses = [integrity(run.artifactRef, run.artifactHash), ...evidenceIntegrity.map(item => item.integrity)];
    const artifactIntegrity = statuses.includes('missing') ? 'missing' : statuses.includes('changed') ? 'changed' : 'current';
    let implementationIntegrity = 'not_pinned';
    if (run.versions?.implementationHash !== undefined) {
      try {implementationIntegrity = captureImplementationManifest().buildHash === run.versions.implementationHash ? 'current' : 'changed';} catch {implementationIntegrity = 'unavailable';}
    }
    const compilation = state.compilations.find(item => item.id === run.compilationId);
    return {...run, artifactIntegrity, evidenceIntegrity, implementationIntegrity, current: artifactIntegrity === 'current' && ['current', 'not_pinned'].includes(implementationIntegrity) && Boolean(compilation && freshness(state, compilation))};
  }
  function load() {
    const current = store.read();
    if (current.state) for (const candidate of current.state.candidates) candidateRecord(current.state, candidate.candidateRevision);
    return current;
  }
  function mutate(operation, requestOptions, mutator) {
    return store.transact(requestOptions.expectedRevision, operation, async state => {
      if (state) for (const candidate of state.candidates) candidateRecord(state, candidate.candidateRevision);
      return mutator(state);
    });
  }
  function requireReview(state, candidateRevision, candidate) {
    const diagnostics = validateCandidate(candidate);
    if (diagnostics.length) fail('CANDIDATE_INVALID', 'Candidate does not match the closed execution contract', {diagnostics});
    const reviewed = state.reviews.findLast(item => item.candidateRevision === candidateRevision);
    if (!reviewed || reviewed.state !== 'reviewed' || reviewed.settingsHash !== settingsHash(state) || reviewed.candidateHash !== identity(candidate)) fail('REVIEW_REQUIRED', 'Review this exact candidate under the current scope and configuration');
    return reviewed;
  }
  function compile(state, candidate) {
    const context = runtimeContext(state, templateRoot);
    const compilation = compileRequirements(candidate, context);
    const contracts = deriveContracts(candidate.domain, candidate.bindings, {...context, bundle: candidate.bundle});
    const acceptance = compileAcceptance(candidate.acceptance, contracts.commandContracts, {observers: candidate.bindings.observers, sources: candidate.domain.sources, decisionStore: context.decisionStore});
    const templateConsumption = consumeCandidateTemplates(candidate.domain, {root: templateRoot, baseline: state.baseline, profileConfig: state.profileConfig});
    const diagnostics = [...compilation.documentDiagnostics, ...compilation.slices.flatMap(item => item.diagnostics), ...contracts.diagnostics, ...acceptance.diagnostics, ...templateConsumption.diagnostics];
    const ready = compilation.slices.length > 0 && compilation.slices.every(item => item.readiness === 'ready') && ![...contracts.diagnostics, ...acceptance.diagnostics, ...templateConsumption.diagnostics].some(item => item.severity === 'error');
    return {readiness: ready ? 'ready' : 'blocked', diagnostics, compilation, commandContracts: contracts.commandContracts, acceptance, templateConsumption};
  }
  /** Coverage is derived evidence: it never upgrades a gap to a pass and never gates compile. */
  async function projectionCoverageReport(state, candidate, verification) {
    const {buildProjectionCoverage} = await import('../projection/coverage.mjs');
    const {ir} = readRequirementsIr(projectDir);
    const frozenHash = state.projection?.requirementIrHash;
    if (!frozenHash) fail('PROJECTION_REQUIREMENT_IR_UNFROZEN', 'Projection workspace is missing its frozen requirement IR hash');
    const report = buildProjectionCoverage({requirementIr: ir, candidate, compilation: verification.compilation, acceptance: verification.acceptance, scope: state.scope, baseline: state.baseline ?? state.fixture?.baseline ?? null, frozenHash});
    if (!report || typeof report !== 'object' || Array.isArray(report)) fail('PROJECTION_COVERAGE_FAILED', 'Coverage builder did not return a report object');
    return report;
  }
  // Coverage is derived evidence, not immutable input: each successful compilation atomically
  // overwrites dsl/coverage/<candidateRevision>.json and re-points latest.json at it.
  function writeCoverageReport(candidateRevision, report) {
    const relative = `dsl/coverage/${candidateRevision}.json`;
    writeJsonAtomicFile(path.join(projectDir, relative), report);
    writeJsonAtomicFile(path.join(projectDir, 'dsl', 'coverage', 'latest.json'), {schema: 'aisep-requirement-coverage-pointer/1', candidateRevision, path: relative, generatedAt: new Date().toISOString()});
    return {path: relative, summary: report.summary ?? null};
  }

  /**
   * State-independent validation for a projection workspace: frozen IR integrity, candidate
   * provenance/sources, and the server-derived fixture-policy trust. Caller cannot supply trust.
   */
  async function prepareProjection(candidateRevision) {
    const {bytes: irBytes, ir: requirementIr, frozenHash} = readRequirementsIr(projectDir);
    let record;
    try { record = readDomainCandidate(projectDir, candidateRevision); } catch (error) { fail('PROJECT_CANDIDATE_CORRUPT', `Cannot read preserved candidate: ${error.message}`); }
    if (!record.provenance || record.provenance.requirementIrHash !== frozenHash) fail('PROJECTION_PROVENANCE_MISMATCH', 'Candidate provenance does not pin the frozen requirement IR hash');
    let candidate;
    try { candidate = JSON.parse(record.raw); } catch { fail('CANDIDATE_INVALID', 'Candidate raw JSON cannot be parsed'); }
    // The projector records its own provenance under domain.annotations.projection; accept a
    // top-level annotation as well for forward compatibility, but never a different hash.
    const annotationHash = candidate?.domain?.annotations?.requirementIrHash ?? candidate?.domain?.annotations?.projection?.requirementIrHash;
    if (annotationHash !== frozenHash) fail('PROJECTION_PROVENANCE_MISMATCH', 'Candidate domain annotations do not pin the frozen requirement IR hash');
    const artifactRef = `dsl/sources/requirements-ir.${frozenHash}.json`;
    let artifactBytes;
    try { artifactBytes = fs.readFileSync(path.join(projectDir, artifactRef)); } catch { fail('PROJECTION_SOURCE_ARTIFACT_MISSING', `Frozen requirement IR source artifact is missing: ${artifactRef}`); }
    if (hashBytes(artifactBytes) !== hashBytes(irBytes)) fail('PROJECTION_REQUIREMENT_IR_CHANGED', 'requirements-ir.json differs from its frozen source artifact bytes');
    verifyRequirementSources(candidate, artifactRef, artifactBytes);
    // Domain profile decides which registered template profile and projection trust builder
    // validate this candidate. Unknown profiles are rejected, never guessed.
    const candidateProfile = candidate?.domain?.annotations?.projection?.profile;
    const profileId = typeof candidateProfile?.id === 'string' && candidateProfile.id ? candidateProfile.id : 'quotation';
    const profileVersion = typeof candidateProfile?.version === 'string' && candidateProfile.version ? candidateProfile.version : '1';
    const profileFile = PROJECTION_PROFILE_FILES[profileId];
    if (!profileFile) fail('PROJECTION_PROFILE_UNSUPPORTED', `Unsupported projection profile: ${profileId}`);
    const profilePath = path.join(templateRoot, 'profiles', profileFile);
    if (!fs.existsSync(profilePath)) fail('PROJECT_PROFILE_INVALID', `Projection profile configuration is missing: profiles/${profileFile}`);
    let profileConfig;
    try { profileConfig = validateProfile(JSON.parse(fs.readFileSync(profilePath, 'utf8'))); } catch (error) { if (error instanceof ProjectError) throw error; fail('PROJECT_PROFILE_INVALID', `Cannot load the ${profileId} projection profile: ${error.message}`); }
    let trust;
    try {
      if (profileId === 'inventory') {
        const {inventoryProjectionTrust} = await import('../projection/inventory.mjs');
        trust = inventoryProjectionTrust(candidate, {requirementIrRaw: irBytes, frozenHash, profileConfig});
      } else {
        const {projectionFixtureTrust} = await import('../projection/requirement-domain.mjs');
        trust = projectionFixtureTrust(candidate, {requirementIrRaw: irBytes, frozenHash, profileConfig});
      }
    } catch (error) { throw error instanceof ProjectError ? error : new ProjectError(typeof error?.code === 'string' ? error.code : 'PROJECTION_TRUST_INVALID', error?.message ?? String(error)); }
    const decisions = trust?.decisions instanceof Map ? [...trust.decisions.values()] : (Array.isArray(trust?.decisions) ? trust.decisions : []);
    const capabilities = trust?.capabilities instanceof Map ? [...trust.capabilities] : (Array.isArray(trust?.capabilities) ? trust.capabilities : []);
    // Inventory commerce trust carries its own registered command protocol entries; quotation does not.
    const protocols = trust?.protocols instanceof Map ? [...trust.protocols] : (Array.isArray(trust?.protocols) ? cloneJSON(trust.protocols) : []);
    const trusted = cloneJSON({candidate, scope: trust?.scope, baseline: trust?.baseline, decisions, capabilities, versions: trust?.versions});
    if (trusted.scope?.mode !== 'fixture' || trusted.baseline?.mode !== 'fixture' || trusted.baseline.scopeId !== trusted.scope.id || trusted.decisions.length === 0 || trusted.decisions.some(item => item.authority !== 'fixture_policy' || item.status !== 'recorded') || !Array.isArray(trusted.baseline.entries) || trusted.baseline.entries.some(item => item.state !== 'fixture_only') || !Array.isArray(trusted.capabilities) || scopeDiagnostics(trusted.scope).length || validateStructure(trusted.baseline, baselineSchema).length || validateCandidate(trusted.candidate).length) fail('FIXTURE_TRUST_INVALID', 'Projection initializer accepts only explicit fixture-policy trust');
    return {irBytes, requirementIr, frozenHash, record, candidate, artifactBytes, artifactRef, profileConfig, trust, trusted, protocols, profileId, profileVersion};
  }

  async function initProjection(input, requestOptions) {
    options(requestOptions);
    if (!ownKeys(input, ['candidateRevision']) || typeof input.candidateRevision !== 'string' || !input.candidateRevision) fail('PROJECT_INPUT_INVALID', 'An exact candidateRevision is required; trust cannot be supplied by the caller');
    // Validate before the revision CAS so that a tampered IR/candidate fails with a projection
    // diagnostic instead of a generic revision conflict on an already-initialized copy.
    const prepared = await prepareProjection(input.candidateRevision);
    return mutate('projection.init', requestOptions, async state => {
      if (state) fail('PROJECT_ALREADY_INITIALIZED', 'Project initialization is immutable');
      const {requirementIr, frozenHash, record, trusted, profileConfig, artifactRef, artifactBytes, profileId, profileVersion, protocols} = prepared;
      const freshRecord = readDomainCandidate(projectDir, input.candidateRevision);
      if (freshRecord.rawHash !== record.rawHash) fail('PROJECT_CANDIDATE_CORRUPT', 'Candidate changed during projection initialization');
      const recordHash = hashBytes(fs.readFileSync(path.join(projectDir, 'dsl', 'candidates', input.candidateRevision, 'record.json')));
      const next = {
        schema: 'aisep-project-workspace/1',
        profileConfig,
        profileRevision: 1,
        lockRevision: 1,
        scope: trusted.scope,
        scopeRevision: 1,
        baseline: trusted.baseline,
        decisions: trusted.decisions,
        capabilities: trusted.capabilities,
        protocols,
        versions: trusted.versions,
        fixture: {candidateHash: identity(trusted.candidate), scope: trusted.scope, baseline: trusted.baseline, decisions: trusted.decisions},
        projection: {
          schema: 'aisep-projection-workspace/1',
          requirementIrSchema: typeof requirementIr.schema === 'string' ? requirementIr.schema : null,
          requirementIrHash: frozenHash,
          requirementIrFrozenAt: typeof requirementIr.frozenAt === 'string' ? requirementIr.frozenAt : null,
          sourceArtifact: {artifactRef, contentHash: hashBytes(artifactBytes), byteLength: artifactBytes.length},
          projectionProfile: {id: profileId, version: profileVersion},
          candidateRevision: input.candidateRevision,
          generatedAt: new Date().toISOString(),
          coverageSummary: null,
          coveragePath: null,
        },
        candidates: [{candidateRevision: input.candidateRevision, rawHash: record.rawHash, recordHash, savedAt: new Date().toISOString()}],
        reviews: [],
        adoptions: [],
        compilations: [],
        runs: [],
        upgrades: [],
        adoptedCandidateRevision: null,
        currentAdoptionId: null,
        currentCompilationId: null,
      };
      const verified = compile(next, trusted.candidate);
      if (verified.readiness !== 'ready') fail('FIXTURE_TRUST_INVALID', 'Projection trust does not validate against its exact candidate', {diagnostics: verified.diagnostics});
      let coverageSummary = null;
      try {
        const report = await projectionCoverageReport(next, trusted.candidate, verified);
        coverageSummary = report.summary ?? null;
        next.projection.coverageSummary = coverageSummary;
      } catch (error) { if (error instanceof ProjectError) throw error; fail('PROJECTION_COVERAGE_FAILED', `Cannot build requirement coverage: ${error.message}`); }
      return {state: next, result: {initialized: true, mode: 'fixture', projection: {requirementIrHash: frozenHash, candidateRevision: input.candidateRevision, coverageSummary}}};
    });
  }

  async function initFixture(input, requestOptions) {
    options(requestOptions);
    return mutate('fixture.init', requestOptions, state => {
      if (state) fail('PROJECT_ALREADY_INITIALIZED', 'Project fixture initialization is immutable');
      if (!ownKeys(input, ['fixture', 'profileConfig']) || !input.fixture) fail('PROJECT_INPUT_INVALID', 'Explicit fixture and project configuration are required');
      const fixture = input.fixture, profileConfig = validateProfile(input.profileConfig);
      const decisions = fixture.decisionStore instanceof Map ? [...fixture.decisionStore.values()] : fixture.decisions;
      const capabilities = fixture.registry?.capabilities instanceof Map ? [...fixture.registry.capabilities] : fixture.capabilities;
      const trusted = cloneJSON({candidate: fixture.candidate, scope: fixture.scope, baseline: fixture.baseline, decisions, capabilities, versions: fixture.versions});
      if (trusted.scope?.mode !== 'fixture' || trusted.baseline?.mode !== 'fixture' || trusted.baseline.scopeId !== trusted.scope.id || !Array.isArray(trusted.decisions) || trusted.decisions.length === 0 || trusted.decisions.some(item => item.authority !== 'fixture_policy' || item.status !== 'recorded') || trusted.baseline.entries?.some(item => item.state !== 'fixture_only') || !Array.isArray(trusted.capabilities) || scopeDiagnostics(trusted.scope).length || validateStructure(trusted.baseline, baselineSchema).length || validateCandidate(trusted.candidate).length) fail('FIXTURE_TRUST_INVALID', 'Initializer accepts only explicit fixture-policy trust');
      const next = {schema: 'aisep-project-workspace/1', profileConfig, profileRevision: 1, lockRevision: 1, scope: trusted.scope, scopeRevision: 1, baseline: trusted.baseline, decisions: trusted.decisions, capabilities: trusted.capabilities, versions: trusted.versions, fixture: {candidateHash: identity(trusted.candidate), scope: trusted.scope, baseline: trusted.baseline, decisions: trusted.decisions}, candidates: [], reviews: [], adoptions: [], compilations: [], runs: [], upgrades: [], adoptedCandidateRevision: null, currentAdoptionId: null, currentCompilationId: null};
      const verified = compile(next, trusted.candidate);
      if (verified.readiness !== 'ready') fail('FIXTURE_TRUST_INVALID', 'Fixture trust does not validate against its exact candidate', {diagnostics: verified.diagnostics});
      next.baseline = null; next.decisions = [];
      return {state: next, result: {initialized: true, mode: 'fixture', profileConfig}};
    });
  }
  async function saveCandidate(raw, requestOptions) {
    options(requestOptions, ['provenance']);
    return mutate('candidate.save', requestOptions, async state => {
      requireInitialized(state);
      if (typeof raw !== 'string') fail('PROJECT_INPUT_INVALID', 'Candidate content must be original JSON text');
      const context = {...runtimeContext(state, templateRoot), baseline: null, decisionStore: new Map()};
      if (requestOptions.provenance !== undefined) {
        const provenance = cloneJSON(requestOptions.provenance);
        if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance)) fail('PROJECT_INPUT_INVALID', 'Candidate provenance must be a JSON object');
        context.provenance = provenance;
      }
      const candidate = await saveDomainCandidate(projectDir, raw, context);
      const recordHash = hashBytes(fs.readFileSync(path.join(projectDir, 'dsl', 'candidates', candidate.revision, 'record.json')));
      state.candidates.push({candidateRevision: candidate.revision, rawHash: candidate.rawHash, recordHash, savedAt: new Date().toISOString()});
      return {state, result: {candidateRevision: candidate.revision, candidate: {...candidate, readiness: 'blocked', projectStatus: 'candidate'}}};
    });
  }
  /**
   * fixture-policy projection scope -> controlled scope, before a recorded user_event adoption.
   * Clears any fixture adoption/compilation; adoption itself stays a separate verified step.
   */
  async function prepareControlledAdoption(requestOptions) {
    options(requestOptions);
    return mutate('scope.prepare.controlled', requestOptions, state => {
      requireInitialized(state);
      if (!state.projection) fail('PROJECTION_REQUIRED', 'Controlled adoption is only available for a projection workspace');
      if (state.scope.mode === 'controlled') fail('SCOPE_ALREADY_CONTROLLED', 'Controlled adoption scope is already prepared');
      if (state.scope.mode !== 'fixture') fail('PROJECT_SCOPE_INVALID', 'Only a fixture-mode projection scope can be upgraded to controlled');
      const next = {...structuredClone(state.scope), mode: 'controlled'};
      const diagnostics = scopeDiagnostics(next);
      if (diagnostics.length) fail('PROJECT_SCOPE_INVALID', 'Controlled adoption scope does not match the closed scope contract', {diagnostics});
      state.scope = next;
      state.scopeRevision++;
      invalidated(state);
      return {state, result: {scope: cloneJSON(next), scopeRevision: state.scopeRevision, mode: 'controlled'}};
    });
  }
  async function reviewCandidate(candidateRevision, requestOptions) {
    options(requestOptions);
    return mutate('candidate.review', requestOptions, state => {
      requireInitialized(state);
      const record = candidateRecord(state, candidateRevision); let candidate, diagnostics;
      try {candidate = JSON.parse(record.raw); diagnostics = validateCandidate(candidate);} catch {diagnostics = [{code: 'SCHEMA_INVALID', severity: 'error', message: 'Candidate is not valid JSON'}];}
      const review = {id: 'review.' + randomUUID(), candidateRevision, candidateHash: diagnostics.length ? record.rawHash : identity(candidate), hashKind: diagnostics.length ? 'raw_bytes' : 'candidate_identity', settingsHash: settingsHash(state), reviewedAt: new Date().toISOString(), state: diagnostics.length ? 'invalid' : 'reviewed', readiness: 'blocked', adoptionRequired: true, diagnostics: [...new Map([...diagnostics, ...(record.diagnostics ?? [])].map(item => [JSON.stringify(item), item])).values()]};
      state.reviews.push(review);
      return {state, result: {review}};
    });
  }
  function adopt(state, candidateRevision, candidate, trust, kind, evidence) {
    requireReview(state, candidateRevision, candidate);
    const proposed = {...state, scope: trust.scope, baseline: trust.baseline, decisions: trust.decisions};
    const verified = compile(proposed, candidate);
    if (verified.readiness !== 'ready') fail('ADOPTION_INVALID', 'Trusted adoption does not validate this exact candidate and execution scope', {diagnostics: verified.diagnostics});
    state.baseline = trust.baseline; state.decisions = trust.decisions;
    const adoption = {id: 'adoption.' + randomUUID(), candidateRevision, candidateHash: identity(candidate), kind, baseline: trust.baseline, decisionIds: trust.decisions.map(item => item.id), scopeHash: hash(state.scope), settingsHash: settingsHash(state), adoptedAt: new Date().toISOString(), evidence};
    state.adoptions.push(adoption); state.adoptedCandidateRevision = candidateRevision; state.currentAdoptionId = adoption.id; state.currentCompilationId = null;
    return {state, result: {adoption}};
  }
  async function adoptFixtureCandidate(candidateRevision, requestOptions) {
    options(requestOptions);
    return mutate('candidate.adopt.fixture', requestOptions, async state => {
      requireInitialized(state); const {candidate} = parseCandidate(state, candidateRevision);
      requireReview(state, candidateRevision, candidate);
      if (state.projection && state.scope.mode === 'fixture' && candidate.domain.annotations?.projection?.assembly) {
        // A renewed fixture adoption is independent of assembly and pins this exact candidate.
        // Trust is re-derived from immutable project sources and the server slot registry.
        const prepared = await prepareProjection(candidateRevision);
        if (identity(prepared.candidate) !== identity(candidate) || hash(prepared.trust.scope) !== hash(state.scope)) fail('FIXTURE_IDENTITY_MISMATCH', 'Renewed adoption cannot change the registered execution scope');
        state.fixture = {candidateHash:identity(candidate),scope:prepared.trusted.scope,baseline:prepared.trusted.baseline,decisions:prepared.trusted.decisions};
        return adopt(state,candidateRevision,candidate,state.fixture,'fixture',{authority:'fixture_policy',formalPolicyAdopted:false});
      }
      if (identity(candidate) !== state.fixture.candidateHash || hash(state.scope) !== hash(state.fixture.scope)) fail('FIXTURE_IDENTITY_MISMATCH', 'Only the exact registered fixture candidate and scope may use fixture-policy trust');
      return adopt(state, candidateRevision, candidate, state.fixture, 'fixture', {authority: 'fixture_policy', formalPolicyAdopted: false});
    });
  }
  async function adoptControlledCandidate(candidateRevision, requestOptions) {
    options(requestOptions, ['evidenceRef']);
    return mutate('candidate.adopt.controlled', requestOptions, async state => {
      requireInitialized(state); const {candidate} = parseCandidate(state, candidateRevision);
      requireReview(state, candidateRevision, candidate);
      if (!verifyUserEvidence) fail('USER_EVIDENCE_REQUIRED', 'Controlled adoption requires an injected trusted user-event evidence verifier');
      if (typeof requestOptions.evidenceRef !== 'string' || !requestOptions.evidenceRef || requestOptions.evidenceRef.length > 2048) fail('USER_EVIDENCE_INVALID', 'A bounded evidence reference is required');
      const evidence = cloneJSON(await verifyUserEvidence({projectDir, candidateRevision, candidateHash: identity(candidate), evidenceRef: requestOptions.evidenceRef, scope: cloneJSON(state.scope), profileConfig: cloneJSON(state.profileConfig)}));
      if (!evidence || evidence.authority !== 'user_event' || typeof evidence.eventId !== 'string' || !evidence.eventId || evidence.candidateHash !== identity(candidate) || evidence.scope?.mode !== 'controlled' || hash(evidence.scope) !== hash(state.scope) || scopeDiagnostics(evidence.scope).length || evidence.baseline?.mode !== 'project' || evidence.baseline.scopeId !== state.scope.id || validateStructure(evidence.baseline, baselineSchema).length || !Array.isArray(evidence.decisions) || !evidence.decisions.length || evidence.decisions.some(item => item.authority !== 'user_event' || item.status !== 'recorded' || item.scopeId !== state.scope.id)) fail('USER_EVIDENCE_INVALID', 'Verifier must attest exact candidate, controlled scope, project baseline, and recorded user-event decisions');
      return adopt(state, candidateRevision, candidate, evidence, 'controlled', {authority: 'user_event', eventId: evidence.eventId, evidenceRef: requestOptions.evidenceRef});
    });
  }
  async function compileCandidate(candidateRevision, requestOptions) {
    options(requestOptions);
    return mutate('candidate.compile', requestOptions, async state => {
      requireInitialized(state); const {candidate} = parseCandidate(state, candidateRevision);
      if (state.adoptedCandidateRevision !== candidateRevision || !state.baseline) fail('ADOPTION_REQUIRED', 'Adopt this exact candidate before compilation');
      requireReview(state, candidateRevision, candidate);
      validateProfile(state.profileConfig);
      const output = compile(state, candidate);
      if (output.readiness !== 'ready') fail('COMPILATION_BLOCKED', 'Current compilation is blocked', {diagnostics: output.diagnostics});
      const compilation = {id: 'compilation.' + randomUUID(), candidateRevision, candidateHash: identity(candidate), adoptionId: state.currentAdoptionId, contextHash: contextHash(state), profileConfig: state.profileConfig, scope: state.scope, baseline: state.baseline, decisions: state.decisions, versions: state.versions, compiledAt: new Date().toISOString(), ...output};
      state.compilations.push(compilation); state.currentCompilationId = compilation.id;
      let coverage = null;
      if (state.projection) {
        const report = await projectionCoverageReport(state, candidate, output);
        coverage = writeCoverageReport(candidateRevision, report);
        state.projection = {...state.projection, coveragePath: coverage.path, coverageSummary: coverage.summary, coverageAt: new Date().toISOString()};
      }
      return {state, result: {compilation, ...(coverage ? {coverage} : {})}};
    });
  }
  async function updateProfile(profileConfig, requestOptions) {
    options(requestOptions);
    return mutate('profile.update', requestOptions, state => {
      requireInitialized(state); const next = validateProfile(profileConfig);
      if (hash(next.lock) !== hash(state.profileConfig.lock)) state.lockRevision++;
      state.profileRevision++; state.profileConfig = next; invalidated(state);
      return {state, result: {profileConfig: next, profileRevision: state.profileRevision, lockRevision: state.lockRevision}};
    });
  }
  async function updateScope(scope, requestOptions) {
    options(requestOptions);
    return mutate('scope.update', requestOptions, state => {
      requireInitialized(state); const next = cloneJSON(scope), diagnostics = scopeDiagnostics(next);
      if (diagnostics.length) fail('PROJECT_SCOPE_INVALID', 'Scope does not match the closed scope contract', {diagnostics});
      state.scope = next; state.scopeRevision++; invalidated(state);
      return {state, result: {scope: next, scopeRevision: state.scopeRevision}};
    });
  }
  async function proposeUpgrade(profileConfig, requestOptions) {
    options(requestOptions);
    return mutate('upgrade.propose', requestOptions, state => {
      requireInitialized(state); const proposed = validateProfile(profileConfig);
      const proposal = {id: 'upgrade.' + randomUUID(), state: 'proposed', proposedAt: new Date().toISOString(), previousProfileHash: hash(state.profileConfig), proposedProfileConfig: proposed, changes: changesBetween(state.profileConfig, proposed), affectedCandidateRevisions: state.candidates.map(item => item.candidateRevision), affectedCompilationIds: state.compilations.map(item => item.id), affectedRunIds: state.runs.map(item => item.runId), requiredActions: ['review', 'adopt', 'compile', 'rerun'], adopted: false};
      state.upgrades.push(proposal); return {state, result: {proposal}};
    });
  }
  async function recordRun(receipt, requestOptions) {
    options(requestOptions);
    return mutate('run.record', requestOptions, state => {
      requireInitialized(state);
      const run = cloneJSON(receipt);
      if (!ownKeys(run, ['candidateRevision', 'compilationId', 'runId', 'artifactRef', 'execution', 'evidenceRefs', 'evidenceManifest', 'versions']) || !['candidateRevision', 'compilationId', 'runId', 'artifactRef'].every(key => typeof run[key] === 'string' && run[key]) || !['completed', 'failed_to_run', 'failed'].includes(run.execution) || !Array.isArray(run.evidenceRefs) || !run.versions || typeof run.versions !== 'object' || Array.isArray(run.versions)) fail('PROJECT_INPUT_INVALID', 'Run receipt must name a compilation, candidate, execution and local artifact');
      if (run.versions.implementationHash !== undefined && (typeof run.versions.implementationHash !== 'string' || !/^[a-f0-9]{64}$/.test(run.versions.implementationHash))) fail('PROJECT_INPUT_INVALID', 'Run implementation hash must be an exact SHA-256 pin');
      if (run.evidenceManifest !== undefined && (!Array.isArray(run.evidenceManifest) || run.evidenceManifest.some(item => !ownKeys(item, ['artifactRef', 'contentHash']) || typeof item.artifactRef !== 'string' || !item.artifactRef || path.isAbsolute(item.artifactRef) || typeof item.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(item.contentHash)) || new Set(run.evidenceManifest.map(item => item.artifactRef)).size !== run.evidenceManifest.length)) fail('PROJECT_INPUT_INVALID', 'Run evidence manifest requires unique closed relative file references and exact content hashes');
      const compilation = state.compilations.find(item => item.id === run.compilationId);
      if (!compilation || compilation.candidateRevision !== run.candidateRevision || !freshness(state, compilation) || run.versions.contextHash !== compilation.contextHash) fail('COMPILATION_STALE', 'Run receipt requires an adopted current compilation and matching contextHash');
      if (state.runs.some(item => item.runId === run.runId)) fail('RUN_ALREADY_RECORDED', 'Run identifiers are immutable');
      const bytes = artifactBytes(run.artifactRef);
      for (const item of run.evidenceManifest ?? []) if (hashBytes(artifactBytes(item.artifactRef)) !== item.contentHash) fail('RUN_EVIDENCE_CHANGED', 'Run evidence bytes differ from their exact manifest pin', {artifactRef: item.artifactRef});
      const record = {...run, artifactHash: hashBytes(bytes), contextHash: compilation.contextHash, recordedAt: new Date().toISOString(), verifiedAcceptance: false, authority: 'runner_receipt'};
      state.runs.push(record); return {state, result: {run: record}};
    });
  }
  function context() {
    const {revision, state} = load();
    if (!state) return {revision, initialized: false, scope: null, baseline: null, decisions: [], capabilities: [], versions: {}, profileConfig: null, adoptedCandidateRevision: null};
    return cloneJSON({revision, initialized: true, scope: state.scope, baseline: state.baseline, decisions: state.decisions, capabilities: state.capabilities, versions: state.versions, profileConfig: state.profileConfig, adoptedCandidateRevision: state.adoptedCandidateRevision, currentAdoptionId: state.currentAdoptionId, currentCompilationId: state.currentCompilationId, contextHash: contextHash(state)});
  }
  function view() {
    const {revision, state} = load();
    if (!state) return {schema: 'aisep-project-workspace-view/1', revision, initialized: false, candidates: [], reviews: [], adoptions: [], compilations: [], runs: [], upgrades: []};
    const {fixture, ...visible} = state;
    return cloneJSON({...visible, revision, initialized: true, candidateRevision: state.candidates.at(-1)?.candidateRevision ?? null, compilations: state.compilations.map(item => ({...item, current: freshness(state, item)})), runs: state.runs.map(item => runView(state, item)), guarantees: {writerModel: 'single_process', persistence: 'immutable_json_revisions_atomic_pointer', crossProcessLocking: false}});
  }
  function history() {
    load();
    return store.history().map(item => ({revision: item.revision, operation: item.operation, recordedAt: item.recordedAt, stateHash: item.stateHash, profileRevision: item.state.profileRevision, lockRevision: item.state.lockRevision, scopeRevision: item.state.scopeRevision, profileConfig: item.state.profileConfig, scope: item.state.scope, candidateRevision: item.state.candidates.at(-1)?.candidateRevision ?? null, adoptedCandidateRevision: item.state.adoptedCandidateRevision, currentCompilationId: item.state.currentCompilationId}));
  }
  return {projectDir, initFixture, initProjection, saveCandidate, reviewCandidate, adoptFixtureCandidate, adoptControlledCandidate, prepareControlledAdoption, compileCandidate, updateProfile, updateScope, proposeUpgrade, recordRun, context, view, history};
}
