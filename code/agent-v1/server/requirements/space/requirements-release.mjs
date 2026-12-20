import {withReplayValidationScope} from '../replay-validation.mjs';
import {canonicalHash, computeImplementationManifest} from '../identity.mjs';
import {AsyncLocalStorage} from 'node:async_hooks';
import {Worker} from 'node:worker_threads';
import {buildRequirementsPackageV4, verifyRequirementsPackageV4} from '../package-v4.mjs';
import {simulateRequirementSpecification} from '../scenario-v2.mjs';
import {compileRequirementSpecification, validateRequirementSpecification} from '../specification.mjs';
import {validatePresentationBindings} from '../presentation-bindings.mjs';
import {deriveObligationClosure} from './closure.mjs';
import {candidateDefaults, materializeCandidate} from './materialize.mjs';
import {spaceIdentity, validateSpace} from './schema.mjs';
import {checkAssignment, decisionsFor, obligationsFor} from './requirements-release/boundary.mjs';
import {classifyReleaseScenarios, closed, hash, iso, list, record, same, scopeFor, sourceFor, qualityFor, futureValidationFor, text} from './requirements-release/contracts.mjs';
export {requirementsReleaseSourceReviewBasis} from './requirements-release/contracts.mjs';
export {requirementsReleaseReadbackGrants} from './requirements-release/permissions.mjs';
import {requireCurrentQueryAccessPolicy, validateRequirementsQueryAccessPolicies} from './requirements-release/access-policy.mjs';
import {checkPermissionAcceptance} from './requirements-release/permissions.mjs';
import {knowledgeFor} from './requirements-release/knowledge.mjs';
import {checkScenarios} from './requirements-release/review-preflight.mjs';
import {resolveScenarioApplicability} from './requirements-release/scenario-applicability.mjs';
import {checkConditionalScenarioCoverage,unmatchedConditionalReplays} from './requirements-release/scenario-coverage.mjs';

export const REQUIREMENTS_RELEASE_SCHEMA = 'aisep-space-requirements-release/2';
export const REQUIREMENTS_RELEASE_EVIDENCE_SCHEMA = 'aisep-space-requirements-release-evidence/2';
export const CONDITIONAL_REQUIREMENTS_RELEASE_SCHEMA = 'aisep-space-requirements-release/3';
export const CONDITIONAL_REQUIREMENTS_RELEASE_EVIDENCE_SCHEMA = 'aisep-space-requirements-release-evidence/3';
const LEGACY_RELEASE_SCHEMA = 'aisep-space-requirements-release/1';
const LEGACY_EVIDENCE_SCHEMA = 'aisep-space-requirements-release-evidence/1';
const EXTENSIONS = ['semanticPlans', 'scenarios', 'presentationBindings', 'qualityMeasurements', 'provenance'];
const HANDOFF = ['capabilityIds', 'specification', 'presentationReference', 'qualityStages'];
const HANDOFF_OPTIONAL = ['capabilityBindings', 'knowledge', 'sourceInputText', 'futureValidation', 'sourceReview', 'sourceClassifications', 'interactionRecords', 'permissionAcceptance', 'referenceReview'];
const CONFIRMATION = ['id', 'acceptedBy', 'confirmedAt', 'workingRevision', 'workingHash'];
const BUNDLE_FIELDS = ['schema', 'confirmation', 'working', 'candidate', 'scope', 'handoff', 'space', 'evidence',
  'sourceMappings', 'decisions', 'obligations', 'knowledge', 'packageV4', 'hash'];
const errorDetails = error => ({details:String(error?.message ?? error), diagnostics:list(error?.diagnostics)});

const releaseReadScopes = new AsyncLocalStorage();
const MAX_RELEASE_REPLAY_WORKERS = 2;
const MAX_RELEASE_REPLAY_MS = 600_000;
let releaseReplayWorkers = 0;
const replayFault = (code, message) => Object.assign(new Error(message), {code});
const MAX_SHARED_REPLAY_ENTRIES = 32;
const MAX_SHARED_REPLAY_BYTES = 8 * 1024 * 1024;
const sharedReplayResults = new Map();
const sharedReplayInFlight = new Map();
let sharedReplayBytes = 0;

function rememberSharedReplay(key, result) {
  const bytes = Buffer.byteLength(JSON.stringify(result));
  if (bytes > MAX_SHARED_REPLAY_BYTES) return;
  const old = sharedReplayResults.get(key);
  if (old) {sharedReplayBytes -= old.bytes; sharedReplayResults.delete(key);}
  while (sharedReplayResults.size >= MAX_SHARED_REPLAY_ENTRIES || sharedReplayBytes + bytes > MAX_SHARED_REPLAY_BYTES) {
    const first = sharedReplayResults.keys().next().value;
    sharedReplayBytes -= sharedReplayResults.get(first).bytes;
    sharedReplayResults.delete(first);
  }
  sharedReplayResults.set(key, {result:structuredClone(result), bytes});
  sharedReplayBytes += bytes;
}

/** Share deterministic replay only inside one read; never cache current approval. */
export function withRequirementsReleaseReadScope(read) {
  const active = releaseReadScopes.getStore();
  if (active) return read(active.statistics);
  const scope = {results:new Map(), verifications:0};
  const statistics = Object.freeze({get verifications() {return scope.verifications;}});
  scope.statistics = statistics;
  return releaseReadScopes.run(scope, () => read(statistics));
}

/** Content identity only; this function neither verifies nor grants authority. */
export function requirementsReleaseReplayKey(bundle, {expectedHash, expectedBaselineId, allowLegacy = false} = {},
  implementationHash = computeImplementationManifest().hash) {
  return canonicalHash({bundle,
    expectedHash:{provided:expectedHash !== undefined, value:expectedHash ?? null},
    expectedBaselineId:{provided:expectedBaselineId !== undefined, value:expectedBaselineId ?? null},
    allowLegacy:bundle?.schema === LEGACY_RELEASE_SCHEMA ? allowLegacy : false, implementationHash});
}

/** Replay in an isolated thread while retaining the existing request-local cache.
 * Current working, authorization and artifact checks remain with their readers. */
export async function primeRequirementsReleaseReadScope(requests, {
  timeoutMs = MAX_RELEASE_REPLAY_MS, workerOnly = false, sharedReplay = false,
} = {}) {
  const scope = releaseReadScopes.getStore();
  if (!scope) throw new Error('A requirements release read scope is required.');
  if (workerOnly) scope.workerOnly = true;
  if (!Array.isArray(requests) || requests.length > 32) throw new Error('A bounded release replay list is required.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_RELEASE_REPLAY_MS) throw new Error('A bounded release replay deadline is required.');
  if (!requests.length) return {primed:0};
  const implementationHash = computeImplementationManifest().hash;
  const pending = new Map();
  for (const {bundle, options = {}} of requests) {
    const key = requirementsReleaseReplayKey(bundle, options, implementationHash);
    if (!scope.results.has(key)) pending.set(key, {key, bundle, options});
  }
  if (!pending.size) return {primed:0};
  let results;
  let independentlyVerified = new Set(pending.keys());
  if (sharedReplay) {
    const selected = await sharedRequirementsReleaseReplay(pending, implementationHash, timeoutMs);
    results = selected.results;
    independentlyVerified = selected.independentlyVerified;
  } else results = await runRequirementsReleaseWorker(pending, implementationHash, timeoutMs);
  const currentImplementation = computeImplementationManifest().hash;
  if (currentImplementation !== implementationHash) {
    throw replayFault('RELEASE_REPLAY_IMPLEMENTATION_CHANGED', 'The requirements validator changed during replay.');
  }
  let primed = 0;
  for (const [key, result] of results) {
    const request = pending.get(key);
    if (!request || requirementsReleaseReplayKey(request.bundle, request.options, currentImplementation) !== key) continue;
    if (independentlyVerified.has(key)) scope.verifications++;
    if (scope.results.size >= 32) scope.results.delete(scope.results.keys().next().value);
    scope.results.set(key, structuredClone(result));
    primed++;
  }
  return {primed};
}

// Optional lifecycle optimization: cache only the pure finite replay, never
// authorization, current-source checks, a lifecycle response or action gates.
async function sharedRequirementsReleaseReplay(pending, implementationHash, timeoutMs) {
  const waiting = new Map();
  const missing = new Map();
  for (const [key, request] of pending) {
    const cached = sharedReplayResults.get(key);
    if (cached) {
      sharedReplayResults.delete(key);
      sharedReplayResults.set(key, cached);
      waiting.set(key, Promise.resolve(structuredClone(cached.result)));
    } else if (sharedReplayInFlight.has(key)) waiting.set(key, sharedReplayInFlight.get(key));
    else missing.set(key, request);
  }
  if (missing.size) {
    const ownPromises = new Map();
    const batch = runRequirementsReleaseWorker(missing, implementationHash, timeoutMs).then(results => {
      for (const [key, result] of results) rememberSharedReplay(key, result);
      return results;
    }).finally(() => {
      for (const [key, promise] of ownPromises) {
        if (sharedReplayInFlight.get(key) === promise) sharedReplayInFlight.delete(key);
      }
    });
    for (const key of missing.keys()) {
      const promise = batch.then(results => structuredClone(results.get(key)));
      ownPromises.set(key, promise);
      sharedReplayInFlight.set(key, promise);
      waiting.set(key, promise);
    }
  }
  const results = new Map(await Promise.all([...waiting].map(async ([key, promise]) => [key, await promise])));
  return {results, independentlyVerified:new Set(missing.keys())};
}

async function runRequirementsReleaseWorker(pending, implementationHash, timeoutMs) {
  if (releaseReplayWorkers >= MAX_RELEASE_REPLAY_WORKERS) {
    throw replayFault('RELEASE_REPLAY_BUSY', 'Requirements release replay capacity is busy. Retry this read shortly.');
  }
  releaseReplayWorkers++;
  let worker;
  let timer;
  let response;
  try {
    worker = new Worker(new URL('../../core/requirements-release-replay-worker.mjs', import.meta.url),
      {workerData:{implementationHash, requests:[...pending.values()]}, execArgv:[]});
    response = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(replayFault('RELEASE_REPLAY_TIMEOUT',
        'Requirements release replay exceeded its deadline. No approval was granted.')), timeoutMs);
      worker.once('message', value => value?.error ? reject(Object.assign(new Error(value.error.message), {code:value.error.code})) : resolve(value));
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`The release replay worker exited before completing (${code}).`)));
    });
  } finally {
    clearTimeout(timer);
    try {if (worker) await worker.terminate();}
    finally {releaseReplayWorkers--;}
  }
  const currentImplementation = computeImplementationManifest().hash;
  if (response.implementationHash !== implementationHash || currentImplementation !== implementationHash) {
    throw Object.assign(new Error('The requirements validator changed during replay.'), {code:'RELEASE_REPLAY_IMPLEMENTATION_CHANGED'});
  }
  const results = new Map();
  for (const entry of response.results ?? []) {
    const request = pending.get(entry.key);
    if (!request || requirementsReleaseReplayKey(request.bundle, request.options, currentImplementation) !== entry.key) continue;
    if (typeof entry.result?.valid === 'boolean' && Array.isArray(entry.result.blockers)) {
      results.set(entry.key, structuredClone(entry.result));
    }
  }
  if (results.size !== pending.size) throw replayFault('RELEASE_REPLAY_INCOMPLETE', 'The exact requirements release replay did not complete.');
  return results;
}

const releaseSchemaFor = handoff => Object.hasOwn(handoff ?? {},'scenarioApplicabilityBindings')
  ? CONDITIONAL_REQUIREMENTS_RELEASE_SCHEMA : REQUIREMENTS_RELEASE_SCHEMA;
const EVIDENCE_SCHEMAS = {
  [LEGACY_RELEASE_SCHEMA]:LEGACY_EVIDENCE_SCHEMA,
  [REQUIREMENTS_RELEASE_SCHEMA]:REQUIREMENTS_RELEASE_EVIDENCE_SCHEMA,
  [CONDITIONAL_REQUIREMENTS_RELEASE_SCHEMA]:CONDITIONAL_REQUIREMENTS_RELEASE_EVIDENCE_SCHEMA,
};

function checkHandoff(handoff, blockers, schema) {
  const optional = schema === LEGACY_RELEASE_SCHEMA ? HANDOFF_OPTIONAL : [...HANDOFF_OPTIONAL, 'permissionPolicies'];
  const required = schema === CONDITIONAL_REQUIREMENTS_RELEASE_SCHEMA ? [...HANDOFF,'scenarioApplicabilityBindings'] : HANDOFF;
  if (!closed(handoff, required, optional) || !closed(handoff.specification, EXTENSIONS)
    || !EXTENSIONS.slice(0, -1).every(key => Array.isArray(handoff.specification[key])) || !record(handoff.qualityStages)) {
    blockers.push({code:'RELEASE_HANDOFF_METADATA_REQUIRED', message:"The release handoff requires a composed specification, confirmed scope, presentation reference and quality target stages."});
    return false;
  }
  return true;
}

function checkPresentation({handoff, specification, scoped, add}) {
  const reference = handoff.presentationReference;
  if (!closed(reference, ['id','version','content','hash']) || !text(reference.id) || !text(reference.version)
    || (!text(reference.content) && (!record(reference.content) || !Object.keys(reference.content).length))
    || !hash(reference.hash) || canonicalHash(reference.content) !== reference.hash) {
    add('RELEASE_PRESENTATION_REFERENCE_INVALID', "Provide a presentation reference version with a verifiable content hash.");
  }
  const bindings = validatePresentationBindings(specification.presentationBindings, {specification});
  if (!bindings.valid) add('RELEASE_PRESENTATION_BINDING_INVALID', "A presentation control has an unresolved field or query binding in the same semantic-model version.", {diagnostics:bindings.diagnostics});
  for (const id of scoped.scope.operationIds) {
    if (!specification.presentationBindings.some(binding => ['command-form','query-list'].includes(binding.kind)
      && binding.targetObjectId === id)) {
      add('RELEASE_PRESENTATION_BINDING_REQUIRED', `Scoped operation ${id} lacks a prototype presentation binding.`, {objectId:id});
    }
  }
}

function addUnrelatedScenarioSetup({space, candidate, specification, scoped}) {
  const {model, scenarios} = specification;
  const outsideFields = new Set(model.entities.flatMap(entity => entity.fields.map(field => field.id)).filter(id => !scoped.objects.has(id)));
  const defaults = Object.entries(candidateDefaults(space, candidate)).filter(([id]) => outsideFields.has(id));
  if (!defaults.length) return specification;
  const operations = new Set(scoped.scope.operationIds);
  const enriched = scenarios.map(scenario => {
    if (!scenario.steps.every(step => operations.has(step.actionId ?? step.queryId))) return scenario;
    const inherited = defaults.filter(([id]) => !Object.hasOwn(scenario.initialWorld,id)
      && !scenario.steps.some(step => Object.hasOwn(step.expect?.state ?? {},id)));
    if (!inherited.length) return scenario;
    return {...scenario,initialWorld:{...Object.fromEntries(inherited),...scenario.initialWorld}};
  });
  return enriched.every((scenario,index) => scenario === scenarios[index]) ? specification : {...specification,scenarios:enriched};
}

function analyze({space, candidate, handoff}, implementationHash, schema = REQUIREMENTS_RELEASE_SCHEMA) {
  const blockers = [];
  const add = (code, message, extra = {}) => blockers.push({code, message, ...extra});
  if (!checkHandoff(handoff, blockers, schema)) return {blockers};
  const checked = validateSpace(space);
  if (!checked.valid) {
    add('RELEASE_SPACE_INVALID', "The working space violates the existing Space contract.", {diagnostics:checked.diagnostics});
    return {blockers};
  }
  if (!record(candidate) || !text(candidate.id) || !record(candidate.assignment) || !hash(candidate.specHash)) {
    add('RELEASE_CANDIDATE_REQUIRED', "Provide an explicit current-space working-candidate identity and complete assignment.");
    return {blockers};
  }
  checkAssignment(space, candidate.assignment, add);
  if (blockers.length) return {blockers};
  const execution = {implementationHash:implementationHash ?? computeImplementationManifest().hash};
  const materialized = materializeCandidate(space, candidate.assignment, execution);
  if (!materialized.valid || materialized.id !== candidate.id || materialized.specHash !== candidate.specHash) {
    add('RELEASE_CANDIDATE_INVALID', "The working candidate is stale, cannot be materialized, or failed type and reference checks.", {diagnostics:materialized.diagnostics});
    return {blockers};
  }
  const declaredScenarios = handoff.specification.scenarios;
  let projection;
  if (schema === CONDITIONAL_REQUIREMENTS_RELEASE_SCHEMA) {
    const bindings = handoff.scenarioApplicabilityBindings;
    if (!Array.isArray(bindings) || !bindings.length) {
      add('RELEASE_SCENARIO_BINDING_INVALID',"A conditional release requires at least one reviewed scenario association.");
      return {blockers};
    }
    const declared = {...materialized.specification,...handoff.specification};
    const checkedDeclarations = validateRequirementSpecification(declared);
    if (!checkedDeclarations.valid) add('RELEASE_SPECIFICATION_INVALID',"The complete scenario declarations failed specification validation.",{diagnostics:checkedDeclarations.diagnostics});
    checkScenarios(declared,(code,path,message) => add(code,message,{path}));
    if (blockers.length) return {blockers};
    projection = resolveScenarioApplicability({space,candidate:materialized,scenarios:declaredScenarios,bindings});
    blockers.push(...projection.diagnostics);
    if (!projection.ok) return {blockers};
    const reviewedSources = new Set(list(handoff.sourceReview?.reviewed).filter(item => item?.disposition === 'confirmed').map(item => item.obligationId));
    if (handoff.sourceReview?.acceptedBy !== 'user' || !iso(handoff.sourceReview.acceptedAt)
      || bindings.some(binding => Date.parse(binding.review.acceptedAt) > Date.parse(handoff.sourceReview.acceptedAt)
        || binding.sourceObligationIds.some(id => !reviewedSources.has(id)))) {
      add('RELEASE_SCENARIO_REVIEW_ORDER_INVALID',"Original-source review must pin every reviewed scenario association.");
    }
  }
  const specificationFor = version => ({...version.specification, ...handoff.specification,
    ...(projection ? {scenarios:projection.activeScenarios} : {})});
  const specification = specificationFor(materialized);
  const compiled = compileRequirementSpecification(specification, execution);
  if (!compiled.valid) {
    add('RELEASE_SPECIFICATION_INVALID', "The composed specification failed existing RDL validation.", {diagnostics:compiled.diagnostics});
    return {blockers};
  }
  const scoped = scopeFor({space, candidate:materialized, specification, handoff, add});
  if (!scoped || blockers.length) return {blockers};
  for (const issue of compiled.readiness.specification.blockers) {
    // Global questions have no existing ownership edge. Preserve them until explicitly answered.
    if (!issue.objectId || issue.objectId === specification.model.id || scoped.objects.has(issue.objectId)
      || specification.model.questions.some(question => question.id === issue.objectId)
      || specification.model.qualities.some(quality => quality.id === issue.objectId)) {
      add('RELEASE_BUSINESS_SEMANTICS_INCOMPLETE', issue.message, {objectId:issue.objectId, diagnostic:issue});
    }
  }
  const sourceMappings = sourceFor({space, candidate:materialized, specification, declaredScenarios, scoped, handoff, add});
  const scenarioChecks = checkConditionalScenarioCoverage({projection,bindings:handoff.scenarioApplicabilityBindings,sourceMappings,specification,scoped,add});
  checkPresentation({handoff, specification, scoped, add});
  checkPermissionAcceptance({specification, scoped, sourceMappings, declarations:handoff.permissionAcceptance ?? [],
    requireCurrentQueryReview:schema !== LEGACY_RELEASE_SCHEMA, add});
  let accessPolicyIdentity;
  if (schema !== LEGACY_RELEASE_SCHEMA) {
    const policies = handoff.permissionPolicies === undefined ? [] : handoff.permissionPolicies;
    const access = validateRequirementsQueryAccessPolicies({space,policies});
    blockers.push(...access.blockers);
    if (access.valid) {
      accessPolicyIdentity = {historyHash:access.historyHash,effectiveHash:access.effectiveHash};
      for (const query of list(specification.queryModule?.queries)) {
        if (!scoped.scope.operationIds.includes(query.id)) continue;
        const declaration = list(handoff.permissionAcceptance).find(item => item?.operationId === query.id);
        if (!declaration) continue;
        const policy = access.effective.find(item => item.operationId === query.id);
        requireCurrentQueryAccessPolicy({space,query,declaration,policy,sourceReview:handoff.sourceReview,add});
      }
    }
  }
  let coverageScenarios = specification.scenarios;
  if (schema !== LEGACY_RELEASE_SCHEMA) {
    const {current, mixed} = classifyReleaseScenarios(specification.scenarios, scoped.scope.operationIds);
    coverageScenarios = current;
    for (const {id, outsideOperationIds} of mixed) {
      add('RELEASE_SCENARIO_MIXED_SCOPE', `Scenario ${id} contains operations outside this release scope; split the release scenarios while preserving independent expected results.`,
        {objectId:id, outsideOperationIds});
    }
  }
  for (const operationId of scoped.scope.operationIds) {
    if (!coverageScenarios.some(scenario => scenario.steps.some(step =>
      (step.actionId ?? step.queryId) === operationId && step.expect?.status === 'allowed'
      && (step.kind === 'query' || Object.keys(step.expect?.state ?? {}).length > 0)))) {
      add('RELEASE_SCENARIO_COVERAGE_REQUIRED', `Scoped operation ${operationId} lacks an independent scenario with an explicit expected result.`, {objectId:operationId});
    }
  }
  const closure = deriveObligationClosure(space, {status:'sat', candidates:[materialized]});
  const decisions = decisionsFor({space, candidate:materialized, handoff, specificationFor, scoped, closure, add});
  const obligations = obligationsFor({space, candidate:materialized, specification, closure, scoped, decisions, conditional:!!projection, add});
  const {future, ...knowledge} = knowledgeFor({space, candidate:materialized, specification, closure, scoped, sourceMappings, decisions, handoff, projection, add});
  obligations.future.push(...future, ...qualityFor({specification, qualityStages:handoff.qualityStages, add}),
    ...futureValidationFor({space, specification, scoped, sourceMappings, contracts:handoff.futureValidation ?? [], add}));
  // The native runner expects a total world. Use the selected branch's defaults only for unrelated setup.
  const replaySpecification = blockers.length ? specification : addUnrelatedScenarioSetup({space, candidate:materialized, specification, scoped});
  const replayCompiled = replaySpecification === specification ? compiled : compileRequirementSpecification(replaySpecification, execution);
  if (!replayCompiled.valid) add('RELEASE_SPECIFICATION_INVALID', "The composed specification failed existing RDL validation.", {diagnostics:replayCompiled.diagnostics});
  const workingSpace = spaceIdentity(space);
  const working = {
    id:space.id, revision:space.revision, spaceHash:workingSpace.spaceHash, universeHash:workingSpace.universeHash,
    sourceSetHash:workingSpace.sourceSetHash, sourceLedgerHash:space.sourceLedger?.coverageHash ?? null,
    scopeHash:workingSpace.scopeHash, knowledgeHash:workingSpace.knowledgeHash,
    handoffHash:canonicalHash(handoff), scopeDependencyHash:canonicalHash(scoped.scope),
    ...(accessPolicyIdentity ? {accessPolicies:accessPolicyIdentity} : {}),
    ...(projection ? {scenarioApplicability:{bindingsHash:canonicalHash(handoff.scenarioApplicabilityBindings),
      declarationsHash:canonicalHash(declaredScenarios),activeScenariosHash:canonicalHash(projection.activeScenarios),
      entries:projection.entries}} : {}),
    specification:replayCompiled.identity, presentationReferenceHash:handoff.presentationReference?.hash ?? null,
  };
  const candidatePin = {id:materialized.id, assignment:materialized.assignment, modelHash:materialized.modelHash,
    queryModuleHash:materialized.queryModuleHash, specHash:materialized.specHash};
  return {blockers, specification:replaySpecification, scope:scoped.scope, working, candidate:candidatePin, sourceMappings, decisions, scenarioChecks,
    obligations:{...obligations, closure, closureHash:canonicalHash(closure)}, knowledge};
}

function runEvidence(analysis, schema = REQUIREMENTS_RELEASE_SCHEMA) {
  const report = simulateRequirementSpecification(analysis.specification, {specIdentity:analysis.working.specification});
  if (!report.passed || !report.expectationsMatched || report.blockedSteps !== 0) {
    return {ok:false, evidence:null, blockers:[{code:'RELEASE_SCENARIO_REPLAY_FAILED',
      message:"Independent scenario expectations on fixed semantics disagree with isolated execution.", failures:report.failures, diagnostics:report.diagnostics}]};
  }
  for (const scenario of report.scenarios) for (const step of scenario.steps) {
    if (step.kind === 'command' && step.status === 'denied' && step.reasons.includes('ROLE_DENIED') && !same(step.before, step.after)) {
      return {ok:false, evidence:null, blockers:[{code:'RELEASE_PERMISSION_DENIAL_MUTATED_WORLD',
        message:"A command denied by permissions must preserve world state.", objectId:step.id}]};
    }
  }
  const missing = unmatchedConditionalReplays(analysis.scenarioChecks,report);
  if (missing.length) return {ok:false,evidence:null,blockers:missing.map(({operationId,acceptanceId,kind}) => ({
    code:'RELEASE_SCENARIO_REPETITION_EFFECT',message:"Release retries or payload conflicts require replay without side effects; conflicts also require a successful new-request control from the same pre-state.",objectId:operationId,acceptanceId,kind}))};
  const {working, candidate} = analysis;
  const payload = {schema:EVIDENCE_SCHEMAS[schema], kind:'isolated-prototype-semantics',
    workingHash:canonicalHash(working), candidateId:candidate.id, reportHash:canonicalHash(report), report};
  return {ok:true, evidence:{...payload, hash:canonicalHash(payload)}, blockers:[]};
}

/** Capture a replay on a pinned candidate, with expectations authored in the input specification. */
export function captureRequirementsReleaseEvidence(input = {}) {
  try {
    const schema = releaseSchemaFor(input.handoff);
    const analysis = analyze(input, undefined, schema);
    return analysis.blockers.length ? {ok:false, evidence:null, blockers:analysis.blockers} : runEvidence(analysis, schema);
  } catch (error) {
    return {ok:false, evidence:null, blockers:[{code:'RELEASE_INPUT_INVALID', message:"The requirements-handoff input cannot be parsed.", ...errorDetails(error)}]};
  }
}

function assemble({space, candidate, handoff, evidence, confirmation}, implementationHash, schema = releaseSchemaFor(handoff)) {
  try {
    const analysis = analyze({space, candidate, handoff}, implementationHash, schema);
    if (analysis.blockers.length) return {ok:false, bundle:null, blockers:analysis.blockers};
    const {working} = analysis;
    if (!closed(confirmation, CONFIRMATION) || !text(confirmation.id) || !text(confirmation.acceptedBy)
      || (schema === CONDITIONAL_REQUIREMENTS_RELEASE_SCHEMA && confirmation.acceptedBy !== 'user')
      || !iso(confirmation.confirmedAt) || confirmation.workingRevision !== working.revision
      || confirmation.workingHash !== working.spaceHash
      || (handoff.sourceReview && (handoff.sourceReview.acceptedBy !== confirmation.acceptedBy
        || Date.parse(handoff.sourceReview.acceptedAt) > Date.parse(confirmation.confirmedAt)))
      || list(handoff.permissionPolicies).some(policy => Date.parse(policy.receipt.acceptedAt) > Date.parse(confirmation.confirmedAt))) {
      return {ok:false, bundle:null, blockers:[{code:'RELEASE_CONFIRMATION_BASELINE_MISMATCH', message:"The confirmation record must pin the current working baseline, confirmer, version ID and timestamp."}]};
    }
    const observed = runEvidence(analysis, schema);
    if (!observed.ok) return {ok:false, bundle:null, blockers:observed.blockers};
    if (!record(evidence) || !same(evidence, observed.evidence)) {
      return {ok:false, bundle:null, blockers:[{code:'RELEASE_EVIDENCE_MISMATCH', message:"Provide original isolated-replay evidence bound to the same working semantics, business access authorization, sources, scope, knowledge and presentation identity."}]};
    }
    const packageV4 = buildRequirementsPackageV4({revision:working.revision}, {
      revision:working.revision, specification:analysis.specification, generatedAt:confirmation.confirmedAt, stage:'draft',
      implementationHash:working.specification.implementationHash,
    });
    const body = {schema, confirmation, working, candidate:analysis.candidate,
      scope:analysis.scope, handoff, space, evidence, sourceMappings:analysis.sourceMappings, decisions:analysis.decisions,
      obligations:analysis.obligations, knowledge:analysis.knowledge, packageV4};
    const snapshot = structuredClone(body);
    return {ok:true, bundle:{...snapshot, hash:canonicalHash(snapshot)}, blockers:[]};
  } catch (error) {
    return {ok:false, bundle:null, blockers:[{code:'RELEASE_BUILD_FAILED', message:"The fixed specification could not be built.", ...errorDetails(error)}]};
  }
}

/** Prepare a detached snapshot. The caller authenticates and persists the confirmation. */
export function prepareRequirementsRelease(input = {}) {
  return assemble(input);
}

export const buildRequirementsRelease = prepareRequirementsRelease;

/** Verify using only the supplied JSON, the known validators, and optional externally stored pins. */
export function verifyRequirementsRelease(bundle, {expectedHash, expectedBaselineId, allowLegacy = false} = {}) {
  const scope = releaseReadScopes.getStore();
  if (!scope) return verifyRequirementsReleaseUncached(bundle, {expectedHash, expectedBaselineId, allowLegacy});
  try {
    // Rehash complete supplied content and the actual current validator files on
    // every lookup. Claimed hashes, mutable object identity and process lifetime
    // are never credentials for a reused replay.
    const key = requirementsReleaseReplayKey(bundle, {expectedHash, expectedBaselineId, allowLegacy});
    if (scope.results.has(key)) return structuredClone(scope.results.get(key));
    if (scope.workerOnly) return {valid:false, blockers:[{code:'RELEASE_REPLAY_REQUIRED',
      message:'The exact current requirements release requires independent worker replay.'}], identity:null};
    scope.verifications++;
    const result = verifyRequirementsReleaseUncached(bundle, {expectedHash, expectedBaselineId, allowLegacy});
    if (result.valid) {
      if (scope.results.size >= 32) scope.results.delete(scope.results.keys().next().value);
      scope.results.set(key, structuredClone(result));
    }
    return result;
  } catch (error) {
    return {valid:false, blockers:[{code:'RELEASE_VERIFICATION_FAILED',
      message:'The fixed requirements content could not be independently verified.', ...errorDetails(error)}], identity:null};
  }
}

function verifyRequirementsReleaseUncached(bundle, options) {
  return withReplayValidationScope(()=>replayRelease(bundle,options));
}
function replayRelease(bundle, {expectedHash, expectedBaselineId, allowLegacy = false} = {}) {
  const blockers = [];
  const finish = identity => ({valid:blockers.length === 0, blockers, identity:blockers.length === 0 ? identity : null});
  const add = (code, message, extra = {}) => blockers.push({code, message, ...extra});
  try {
    if (!closed(bundle, BUNDLE_FIELDS) || !Object.hasOwn(EVIDENCE_SCHEMAS,bundle.schema) || !hash(bundle.hash)) {
      add('RELEASE_ENVELOPE_INVALID', "The requirements-handoff structure or hash format is unsupported.");
      return finish(null);
    }
    if (bundle.schema === LEGACY_RELEASE_SCHEMA && (allowLegacy !== true || !hash(expectedHash))) {
      add('RELEASE_LEGACY_PIN_REQUIRED', "A historical requirements-handoff package requires its independently pinned existing hash and explicit historical-validation mode.");
      return finish(null);
    }
    const {hash:claimedHash, ...body} = bundle;
    const contentHash = canonicalHash(body);
    if (claimedHash !== contentHash || (expectedHash !== undefined && expectedHash !== contentHash)) {
      add('RELEASE_CONTENT_HASH_MISMATCH', "The recomputed specification-package hash differs from its fixed identity.");
    }
    if (expectedBaselineId !== undefined && expectedBaselineId !== bundle.confirmation?.id) {
      add('RELEASE_BASELINE_ID_MISMATCH', "The confirmed-version identity differs from the externally pinned baseline.");
    }
    if (blockers.length) return finish(null);
    const v4 = verifyRequirementsPackageV4(bundle.packageV4);
    if (!v4.valid || !v4.snapshotReady) add('RELEASE_PACKAGE_V4_INVALID', "The embedded standard specification package failed independent validation.", {diagnostics:v4.diagnostics});
    const implementationHash = bundle.packageV4?.pins?.implementationHash;
    if (!hash(implementationHash) || implementationHash !== bundle.working?.specification?.implementationHash) {
      add('RELEASE_IMPLEMENTATION_PIN_MISMATCH', "Historical executor pins differ between the specification package and working version.");
      return finish(null);
    }
    const rebuilt = assemble(bundle, implementationHash, bundle.schema);
    if (!rebuilt.ok) blockers.push(...rebuilt.blockers);
    else if (rebuilt.bundle.hash !== contentHash) add('RELEASE_DERIVATION_MISMATCH', "The packaged candidate, specification, scope, knowledge, decisions, evidence or obligations differ from the recomputed content.");
    return finish({baselineId:bundle.confirmation?.id, working:bundle.working, hash:contentHash});
  } catch (error) {
    add('RELEASE_VERIFICATION_FAILED', "The fixed specification content cannot be independently verified.", errorDetails(error));
    return finish(null);
  }
}
