// Read-only composition of existing requirements, execution and delivery authorities.
// Action flags are conservative UI hints. The owning POST routes still enforce gates.
import {isDeepStrictEqual} from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

import {readSpaceRecord} from '../requirements/space/space-store.mjs';
import {workingIdentity} from '../requirements/space/hci/governance.mjs';
import {readReleasedRequirements, readReleaseReview} from '../requirements/space/hci/release-workbench.mjs';
import {readAdoptedSpaceDevelopmentSource, readSpaceDevelopmentSource} from '../requirements/space/development-handoff.mjs';
import {isRdlProject, readDevelopmentInput, readGeneratedContract, validateDevelopmentInput,buildDevelopmentInputFromRelease} from '../engine2/requirements-package-adapter.mjs';
import {readReleaseBasis} from '../engine2/business-release.mjs';
import {buildDevelopmentTaskGraph, developmentTaskGraphSource} from '../engine2/development-task-graph.mjs';
import {readTaskExecutions} from './task-execution.mjs';
import {buildDevelopmentTaskPlan} from '../engine2/development-task-plan.mjs';
import {planDevelopmentChange} from '../engine2/change-plan.mjs';
import {planHash, readPlan, verifyPlanGate} from '../engine2/plan.mjs';
import {projectSteps} from '../engine2/steps.mjs';
import {RDL_CHECKS_FILE, verifyRdlDeliveryFreshness} from '../engine2/rdl-delivery-evidence.mjs';
import {withRequirementsReleaseReadScope} from '../requirements/space/requirements-release.mjs';
import {readExternalChecks} from './external-checks.mjs';
import {publicationSourceMatches, readPublication, verifiedDispatchForPublication, readApplicationDispatches, verifyCurrentPublication,previousPublication} from './publication-record.mjs';
import {projectRequirementEvidence} from './requirement-evidence.mjs';
import {isFullcaseProject,loadRuntimeReaders,runtimeReadersReady} from './case-artifacts.mjs';

export const PROJECT_LIFECYCLE_SCHEMA = 'aisep-project-lifecycle/1';
const hashText = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const list = value => Array.isArray(value) ? value : [];
const issue = (code, message) => ({code, message});
const fault = (code, message, status = 409) => Object.assign(new Error(message), {code, status});
const problem = (error, fallback) => issue(error?.code ?? fallback, error?.message ?? 'The current evidence could not be verified.');
const evidenceHash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function taskGraphEvidence({inputRecord, current, runs, report, freshness, revision, runtime, operational, directory}) {
  if (!current) return {};
  const source = developmentTaskGraphSource(inputRecord.input);
  const result = {};
  const run = runs.find(run => run.rdl?.developmentInputHash === inputRecord.sha256);
  if (run) result.run = {source, id: run.id, status: run.status};
  const reportInput = report?.metrics?.developmentInput;
  const reportCurrent = reportInput?.inputHash === source.inputHash && reportInput?.sha256 === inputRecord.sha256 &&
    (reportInput?.specHash ?? report?.deliveryBinding?.packageIdentity?.specHash) === source.specHash;
  if (!reportCurrent) return result;
  const changed = list(freshness?.reasons).some(reason => !['DELIVERY_REPORT_NOT_PASSED'].includes(reason.code));
  // Failed checks remain observed failures. A stale checker, source, manifest or
  // publication can never certify the current graph's artifacts.
  if (changed) return result;
  result.checks = {source, reportHash: evidenceHash(report), ok: report.ok, checks: list(report.checks)};
  const generated = readGeneratedContract(path.join(directory, 'workspace'));
  const manifest = freshness?.binding?.generatedManifest;
  if (generated.contract?.packageIdentity?.specHash === source.specHash && hashText(generated.sha256) &&
      hashText(manifest?.manifestHash) && list(manifest.files).length && list(manifest.files).every(file => file.exists === true && hashText(file.sha256))) {
    const files = [...manifest.files.map(({path, sha256, bytes}) => ({path, sha256, bytes})),
      {path: generated.relativePath, sha256: generated.sha256, bytes: fs.statSync(generated.filePath).size}];
    result.generated = {source, manifestHash: evidenceHash(files), files};
  }
  const published = report.deliveryBinding?.preview;
  if (freshness.ok && revision && published?.revision === revision.revision &&
      published?.buildHash === revision.buildHash && hashText(revision.buildHash)) {
    result.publication = {source, revision: revision.revision, buildHash: revision.buildHash};
    if (operational?.present) {
      if (operational.ok) result.runtime = operational.evidence;
    } else if (runtime?.revision === revision.revision && runtime.buildHash === revision.buildHash && list(runtime.checks).length) {
      result.runtime = {source, revision: revision.revision, buildHash: runtime.buildHash,
        reportHash: evidenceHash(runtime), ok: runtime.ok, checks: runtime.checks};
    }
  }
  return result;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw fault('LIFECYCLE_EVIDENCE_UNREADABLE', `Cannot read ${path.basename(file)}.`);
  }
}

/** Revalidate the human-adopted identity and exact persisted input before starting a run. */
export function readCurrentDevelopmentInput(projectDir, project, {expectedDevelopmentInputHash} = {}) {
  if (!isRdlProject(project)) throw fault('DEVELOPMENT_INPUT_NOT_ADOPTED', 'Adopt a confirmed requirements release before generation.');
  const marker = project.rdlMode;
  const source = readAdoptedSpaceDevelopmentSource(projectDir, marker.packageIdentity);
  return matchCurrentInput(projectDir,marker,source,expectedDevelopmentInputHash);
}
function matchCurrentInput(projectDir,marker,source,expectedDevelopmentInputHash){
  const record = readDevelopmentInput(projectDir);
  if (!record.input) throw fault(record.error, 'The adopted development input is unavailable.');
  const validation = validateDevelopmentInput(record.input);
  if (!validation.valid) throw fault(validation.issues[0]?.code ?? 'DEVELOPMENT_INPUT_INVALID', 'The adopted development input failed validation.');
  if (!hashText(record.input.inputHash)) throw fault('DEVELOPMENT_INPUT_HASH_MISSING', 'The development input has no valid identity.');
  if (record.sha256 !== marker.developmentInputHash) {
    throw fault('DEVELOPMENT_INPUT_FILE_HASH_MISMATCH', 'The development input bytes no longer match the adopted input.');
  }
  if (record.input.inputHash !== source.developmentInput.inputHash) {
    throw fault('DEVELOPMENT_INPUT_RELEASE_MISMATCH', 'The development input does not describe the current adopted release.');
  }
  if (record.input.businessVersion && !readReleaseBasis(projectDir,record.input,record.sha256)) {
    throw fault('BUSINESS_RELEASE_CHANGED', 'The saved business version no longer matches this build. Review the release again.');
  }
  if (expectedDevelopmentInputHash !== undefined && expectedDevelopmentInputHash !== record.input.inputHash) {
    throw fault('DEVELOPMENT_INPUT_CHANGED', 'The development input changed. Refresh the project before starting generation.');
  }
  return {source, record};
}

function releaseView(bundle, current) {
  return {baselineId: bundle.confirmation.id, releaseHash: bundle.hash,
    workingRevision: bundle.confirmation.workingRevision, workingHash: bundle.confirmation.workingHash,
    confirmedAt: bundle.confirmation.confirmedAt, current};
}

// Historical inspection must not depend on rematerializing today's working
// candidate. Only the immutable human-adopted bundle and exact pinned input can
// supply its specification; this does not restore currentness or action gates.
function historicalTaskSpecification(directory, project, inputRecord) {
  const marker = project.rdlMode, identity = marker?.packageIdentity, input = inputRecord?.input;
  if (identity?.source !== 'confirmed-space-release' || !input ||
      inputRecord.sha256 !== marker.developmentInputHash || !validateDevelopmentInput(input).valid) {
    throw fault('TASK_PLAN_ADOPTED_INPUT_UNVERIFIED', 'Historical task inspection requires the exact adopted development input.');
  }
  for (const key of ['baselineId', 'releaseHash', 'packageId', 'specHash', 'verifiedPinsHash']) {
    if (typeof identity[key] !== 'string' || input.packageIdentity?.[key] !== identity[key]) {
      throw fault('TASK_PLAN_ADOPTED_IDENTITY_CHANGED', 'Historical task inspection does not match the adopted package identity.');
    }
  }
  const bundle = readReleasedRequirements(directory, identity.baselineId);
  if (bundle.hash !== identity.releaseHash || bundle.confirmation?.acceptedBy !== 'user' ||
      bundle.confirmation.id !== identity.baselineId || bundle.packageV4?.pins?.specHash !== identity.specHash) {
    throw fault('TASK_PLAN_ADOPTED_RELEASE_CHANGED', 'The immutable requirements release does not match its adoption identity.');
  }
  return bundle.packageV4.specification;
}

export function changeFromPublication({store,projectId,runs,inputRecord,specification,plan,onVerifiedPrevious}) {
  if (!plan?.current) return null;
  try {
    const previous = previousPublication({store,projectId,runs,inputSha256:inputRecord.sha256});
    if (!previous) return null;
    const {baselineId,releaseHash} = previous.source;
    const bundle = readReleasedRequirements(store.projectDir(projectId),baselineId);
    const prior = {specification:bundle.packageV4.specification,developmentInput:buildDevelopmentInputFromRelease({
      bundle,expectedHash:releaseHash,expectedBaselineId:baselineId})};
    prior.plan = buildDevelopmentTaskPlan({...prior,current:false});
    if (prior.plan.planHash!==previous.planHash || prior.plan.source.inputHash!==previous.source.inputHash) throw Error();
    const change = planDevelopmentChange(prior,{plan,developmentInput:inputRecord.input,specification});
    onVerifiedPrevious?.({specification:prior.specification,developmentInput:prior.developmentInput,
      profile:prior.developmentInput.applicationProfile});
    return {...change,previous:{revision:previous.revision,baselineId,releaseHash,runId:previous.runId}};
  } catch {
    return {kind:'unverified',instructions:'The earlier publication could not be verified. Review storage compatibility and all changed requirements before any reuse.'};
  }
}

function runView(run, inputRecord) {
  return run ? {id: run.id, status: run.status ?? 'unknown', startedAt: run.startedAt ?? null,
    endedAt: run.endedAt ?? null, scope: run.scope ?? null,
    developmentInputHash: run.rdl?.developmentInputHash ?? null,
    inputHash: run.rdl?.developmentInputHash === inputRecord?.sha256 ? inputRecord.input?.inputHash ?? null : null} : null;
}

function stepsView(events, runs) {
  const byRun = new Map(runs.map(run => [run.id, run]));
  const results = new Set(events.filter(event => event.type === 'tool_result')
    .map(event => event.payload?.callId ?? event.payload?.call_id ?? event.payload?.id));
  return projectSteps(events, {limit: events.length}).steps.map(step => {
    const run = byRun.get(step.runId);
    let status = step.status;
    if (step.kind === 'tool' && !results.has(step.id)) status = run?.status === 'running' ? 'running' : 'interrupted';
    if (step.kind === 'run_started' || step.kind === 'run_finished') status = run?.status ?? 'unknown';
    return {...step, title: step.tool || step.kind, status};
  });
}

/** No writes, model calls, compilation, checks or automatic adoption occur here. */
export async function buildProjectLifecycle(options = {}) {
  const directory = options.store.projectDir(options.projectId);
  const readers = await loadRuntimeReaders(directory);
  // Imports yield the event loop. A newly registered case needs its own
  // reader, even if it appeared while a different reader was loading.
  if (!runtimeReadersReady(directory,readers)) Object.assign(readers,await loadRuntimeReaders(directory));
  if (!runtimeReadersReady(directory,readers)) throw fault('LIFECYCLE_SOURCE_CHANGED','Runtime evidence changed during inspection. Refresh the project.');
  return withRequirementsReleaseReadScope(() => buildProjectLifecycleInReadScope(options, readers));
}

function buildProjectLifecycleInReadScope({projectId, store, events, runService, modelConfigured = false,
  generationConfigured = modelConfigured, generationExecutor = null,
  verifying = false, readDelivery, deployment = null, applicationFreshness = null, replayBlocker = null} = {}, readers) {
  const project = store.readProject(projectId);
  if (!project) throw fault('not-found', 'Project not found.', 404);
  const directory = store.projectDir(projectId);
  const requirements = {working: null, confirmedRelease: null, adoptedRelease: null, current: false,
    blockers: replayBlocker ? [replayBlocker] : []};
  let review = null;
  try {
    const space = readSpaceRecord(directory)?.space;
    if (space) {
      const identity = workingIdentity(space);
      requirements.working = {revision: identity.revision, hash: identity.hash};
      if (!replayBlocker) review = readReleaseReview(directory);
    } else requirements.blockers.push(issue('REQUIREMENTS_WORKING_MISSING', 'No working requirements exist.'));
  } catch (error) { requirements.blockers.push(problem(error, 'REQUIREMENTS_WORKING_UNREADABLE')); }
  const orderedVersions = list(review?.versions).toSorted((left, right) => {
    const matches = version => version.confirmation?.workingRevision === requirements.working?.revision &&
      version.confirmation?.workingHash === requirements.working?.hash;
    return Number(matches(right)) - Number(matches(left));
  });
  for (const version of orderedVersions) {
    try {
      const bundle = readReleasedRequirements(directory, version.confirmation?.id);
      let current = false;
      try {
        readSpaceDevelopmentSource(directory, {baselineId: bundle.confirmation.id, releaseHash: bundle.hash});
        current = true;
      } catch (error) { requirements.blockers.push(problem(error, 'REQUIREMENTS_RELEASE_NOT_CURRENT')); }
      requirements.confirmedRelease = releaseView(bundle, current);
      break;
    } catch (error) { requirements.blockers.push(problem(error, 'REQUIREMENTS_RELEASE_CORRUPT')); }
  }
  if (!requirements.confirmedRelease && !replayBlocker) requirements.blockers.push(issue('REQUIREMENTS_RELEASE_MISSING', 'No verified confirmed requirements release exists.'));

  const marker = project.rdlMode;
  const developmentAdopted = isRdlProject(project);
  let source = null;
  let inputRecord = null;
  let adoptedBundle = null;
  const developmentIssues = [];
  if (developmentAdopted && marker.packageIdentity?.source === 'confirmed-space-release') {
    const identity = marker.packageIdentity;
    requirements.adoptedRelease = {baselineId: identity.baselineId, releaseHash: identity.releaseHash,
      workingRevision: null, workingHash: identity.verifiedPins?.workingHash ?? null, current: false};
    if (!replayBlocker) {
      try {
        const bundle = readReleasedRequirements(directory, identity.baselineId);
        adoptedBundle = bundle;
        requirements.adoptedRelease = releaseView(bundle, false);
        source = readAdoptedSpaceDevelopmentSource(directory, identity);
        requirements.adoptedRelease.current = true;
        requirements.current = true;
      } catch (error) { requirements.blockers.push(problem(error, 'REQUIREMENTS_RELEASE_NOT_CURRENT')); }
      try { if(source)({record:inputRecord}=matchCurrentInput(directory,marker,source));
        else developmentIssues.push(requirements.blockers.at(-1)??issue('DEVELOPMENT_INPUT_INVALID','No adopted release.')); }
      catch (error) { developmentIssues.push(problem(error, 'DEVELOPMENT_INPUT_INVALID')); }
    }
  } else requirements.blockers.push(issue('REQUIREMENTS_RELEASE_NOT_ADOPTED', 'Adopt the current confirmed release before generation.'));
  // A stale input may be inspected, but its tasks cannot be mistaken for current work.
  inputRecord ??= readDevelopmentInput(directory);
  const input = inputRecord.input;
  const developmentCurrent = Boolean(source && !developmentIssues.length && input && hashText(input.inputHash));
  const markdown = readPlan(directory);
  let planCheck;
  try { planCheck = verifyPlanGate({projectDir: directory, projectMeta: project, required: true}); }
  catch (error) { planCheck = {ok: false, level: 'fail', ...problem(error, 'PLAN_UNVERIFIED')}; }
  const planCurrent = Boolean(developmentCurrent && markdown.trim() && planCheck.ok === true);
  const development = {current: developmentCurrent, inputHash: input?.inputHash ?? null,
    packageIdentity: input?.packageIdentity ?? null, tasks: list(input?.tasks),
    gaps: [...list(input?.gaps), ...developmentIssues],
    plan: {present: Boolean(markdown.trim()), current: planCurrent,
      hash: markdown.trim() ? planHash(markdown) : null,
      status: !markdown.trim() ? 'missing' : planCurrent ? 'current' : 'stale', checks: [planCheck]}};

  const runs = store.listRuns(projectId);
  const log = store.readAllEvents(projectId);
  const active = runService.activeFor(projectId);
  const questionId = project.clarification?.pendingQuestionId;
  const pendingQuestion = questionId ? events.findQuestion(projectId, questionId)?.payload ?? null : null;
  const execution = {activeRun: active ? runView(store.readRun(projectId, active.runId), inputRecord) : null,
    latestRun: runView(runs[0], inputRecord), eventCursor: events.latestSeq(projectId),
    steps: stepsView(log, runs), pendingQuestion,
    verifying, busy: runService.busy, busyProjectId: runService.active?.projectId ?? null};
  const revisions = store.listRevisionRecords(projectId).map(record => ({revision: record.revision,
    buildHash: record.buildHash, createdAt: record.createdAt, files: record.files,
    url: `/p/${encodeURIComponent(projectId)}/${encodeURIComponent(record.revision)}/index.html`}));
  const revision = project.previewRevision ?? null;
  const currentRevision = revisions.find(record => record.revision === revision);
  const preview = {revision, buildHash: currentRevision?.buildHash ?? project.previewBuildHash ?? null,
    url: currentRevision?.url ?? null, revisions};
  const runtimeOptions = {projectDir: directory, projectId,
    source: developmentCurrent ? developmentTaskGraphSource(input) : null, revision: currentRevision};
  let application = null;
  if (input?.applicationProfile) {
    const profile = input.applicationProfile, value = applicationFreshness;
    const matches = value?.required === true && value.ok === true && developmentCurrent
      && value.profile?.profileHash === profile.profileHash && value.adoptedIdentity?.profileHash === profile.profileHash
      && value.adoptedIdentity.inputHash === input.inputHash && value.adoptedIdentity.developmentInputSha256 === inputRecord.sha256
      && evidenceHash(value.adoptedIdentity.packageIdentity) === evidenceHash(input.packageIdentity)
      && value.publication?.revision === revision && value.publication?.buildHash === preview.buildHash
      && hashText(value.bindingHash) && hashText(value.certificateIdentity?.sha256)
      && Number.isSafeInteger(value.certificateIdentity?.bytes) && value.certificateIdentity.bytes > 0;
    const reasons = !value ? [issue('APPLICATION_CERTIFICATE_REQUIRED', 'Verify the complete generated application before delivery.')]
      : value.ok !== true ? list(value.reasons).length ? list(value.reasons) : [issue('APPLICATION_CERTIFICATE_INVALID', 'Application verification is unavailable.')]
      : matches ? [] : [issue('APPLICATION_FRESHNESS_STALE', 'Application evidence describes a different adopted input or publication.')];
    application = {required: true, ok: Boolean(matches), profileHash: profile.profileHash,
      bindingHash: matches ? value.bindingHash : null, reasons,
      ...(matches ? {certificateIdentity: value.certificateIdentity, publication: value.publication} : {})};
    development.application = application;
  }
  const fullcaseOperational = readers.fullcase?.(runtimeOptions);
  const fullcaseRegistered = isFullcaseProject(directory);
  const operational = application ? {present: true, ok: application.ok, reasons: application.reasons,
    ...(application.ok ? {evidence: {implementation: 'generated_application', bindingHash: application.bindingHash,
      certificateSha256: application.certificateIdentity.sha256}} : {})} : fullcaseOperational?.present ? fullcaseOperational : fullcaseRegistered
    ? {present:true, ok:false, reasons:[issue('FULLCASE_RUNTIME_MISSING',
      'Verify the generated full-case service and actual image flow before completing runtime verification.')]}
    : readers.operational?.(runtimeOptions) ?? {present:false, ok:false};

  const blockers = [...requirements.blockers, ...developmentIssues];
  const publicationVerified = verifyCurrentPublication({store,project});
  if (!publicationVerified) blockers.push(issue('PUBLICATION_RECORD_UNVERIFIED','The current publication or its evidence could not be verified.'));
  if (operational.present && !operational.ok) blockers.push(...operational.reasons);
  let release = null;
  let runtime = null;
  let rdlReport = null;
  let deliveryFacts = null;
  for (const [file, assign] of [
    ['release.json', value => { release = value; }],
    ['runtime-verification.json', value => { runtime = value; }],
    [RDL_CHECKS_FILE, value => { rdlReport = value; }],
  ]) {
    try { assign(readJson(path.join(directory, ...file.split('/')))); }
    catch (error) { blockers.push(problem(error, 'DELIVERY_EVIDENCE_UNREADABLE')); }
  }
  let freshness = {ok: false, recorded: false,
    reasons: [issue('DELIVERY_REQUIREMENTS_NOT_ADOPTED', 'No current adopted requirements input is available.')]};
  let taskGraphFreshness = null;
  if (isRdlProject(project)) {
    try {
      const checked = verifyRdlDeliveryFreshness({projectDir: directory, project});
      taskGraphFreshness = checked;
      freshness = {schema: checked.schema, ok: checked.ok === true, recorded: checked.recorded === true,
        reasons: list(checked.reasons), bindingHash: checked.bindingHash ?? null};
    } catch (error) { freshness.reasons = [problem(error, 'DELIVERY_FRESHNESS_UNAVAILABLE')]; }
  }
  blockers.push(...freshness.reasons);
  try { deliveryFacts = readDelivery?.(projectId) ?? null; }
  catch (error) { blockers.push(problem(error, 'DELIVERY_STATE_UNAVAILABLE')); }
  // Legacy readers deliberately return permissive defaults on parse failure. A UI
  // action must not treat that fallback as evidence that an unreadable gate passed.
  for (const file of ['acceptance.json', 'modules.json', 'scope.json']) {
    if (!fs.existsSync(path.join(directory, file))) continue;
    try {
      const evidence = readJson(path.join(directory, file));
      const object = evidence && typeof evidence === 'object' && !Array.isArray(evidence);
      if (!object || (file === 'modules.json' && !Array.isArray(evidence.modules)) ||
          (file === 'acceptance.json' && (!evidence.records || typeof evidence.records !== 'object' || Array.isArray(evidence.records)))) {
        blockers.push(issue('LIFECYCLE_EVIDENCE_INVALID', `The ${file} evidence has an invalid structure.`));
      }
    } catch (error) { blockers.push(problem(error, 'LIFECYCLE_EVIDENCE_UNREADABLE')); }
  }
  if (!planCurrent) blockers.push(issue(markdown.trim() ? 'PLAN_STALE' : 'PLAN_MISSING',
    'The implementation plan must be bound to the current adopted input.'));
  if (!revision) blockers.push(issue('PREVIEW_MISSING', 'Publish the generated application before delivery.'));
  else if (!currentRevision) blockers.push(issue('PREVIEW_REVISION_MISSING', 'The published preview revision is unavailable.'));
  if (!runtime || runtime.revision !== revision || !Array.isArray(runtime.checks) || !runtime.checks.length) {
    blockers.push(issue('RUNTIME_CHECKS_MISSING_OR_STALE', 'Runtime checks must describe the current published preview.'));
  }
  const checks = [...list(runtime?.checks).map(check => ({...check, source: 'runtime'})),
    ...list(rdlReport?.checks).map(check => ({...check, source: 'rdl'}))];
  for (const check of checks) {
    if (check.level === 'fail') blockers.push(issue(check.id ?? 'CHECK_FAILED', check.message ?? 'A required check failed.'));
    else if (!['pass', 'warn', 'info'].includes(check.level)) blockers.push(issue('CHECK_RESULT_UNKNOWN', 'A check result has an unknown state.'));
  }
  const advisories = checks.filter(check => check.level === 'warn');
  const acceptance = deliveryFacts?.acceptance;
  if (!acceptance || acceptance.complete !== true || list(acceptance.staleRecords).length) {
    blockers.push(issue('REQUIREMENT_ACCEPTANCE_INCOMPLETE', 'Required acceptance evidence is incomplete or stale.'));
  }
  if (!deliveryFacts?.moduleLock || deliveryFacts.moduleLock.error || deliveryFacts.moduleLock.ok !== true ||
      list(deliveryFacts.moduleLock.lockedViolations).length) {
    blockers.push(issue('MODULE_LOCK_UNVERIFIED', 'Module lock evidence is unavailable or violated.'));
  }
  if (!deliveryFacts?.changeScope || deliveryFacts.changeScope.error || deliveryFacts.changeScope.ok !== true ||
      (project.pendingChange && deliveryFacts.changeScope.declared !== true)) {
    blockers.push(issue('CHANGE_SCOPE_UNVERIFIED', 'The change scope has not passed its existing gate.'));
  }
  if (fs.existsSync(path.join(directory, 'modules.json')) || fs.existsSync(path.join(directory, 'requirements-ir.json'))) {
    if (list(runtime?.coverage?.missing).length) blockers.push(issue('REQUIREMENT_COVERAGE_INCOMPLETE', 'Published requirements coverage is incomplete.'));
    if (Object.values(acceptance?.records ?? {}).some(record => record?.status === 'pass' &&
        (!record.evidenceScope || typeof record.evidenceScope !== 'object'))) {
      blockers.push(issue('ACCEPTANCE_SCOPE_MISSING', 'Acceptance evidence is missing its scope.'));
    }
  }
  const history = log.filter(event => event.type === 'delivery_confirmed').map(event => ({
    revision: event.payload?.revision ?? null, confirmedAt: event.payload?.at ?? event.time,
    confirmedBy: event.payload?.confirmedBy ?? null, verified: true,
    bindingHash: event.payload?.rdlBindingHash ?? null, current: false,
  }));
  if (release?.verified === true) history.push({revision: release.revision ?? null,
    confirmedAt: release.confirmedAt ?? null, confirmedBy: release.confirmedBy ?? null, verified: true,
    bindingHash: release.rdlDelivery?.bindingHash ?? null, current: false});
  const uniqueHistory = [...new Map(history.map(item => [`${item.revision}:${item.confirmedAt}`, item])).values()]
    .sort((left, right) => String(right.confirmedAt).localeCompare(String(left.confirmedAt)));
  const confirmed = Boolean(developmentCurrent && planCurrent && blockers.length === 0 && release?.verified === true &&
    release.revision === revision && release.confirmedAt && release.confirmedBy && freshness.ok &&
    (!application || application.ok && release.applicationDelivery?.bindingHash === application.bindingHash
      && release.applicationDelivery?.certificateSha256 === application.certificateIdentity.sha256) &&
    hashText(release.rdlDelivery?.bindingHash) && release.rdlDelivery.bindingHash === freshness.bindingHash);
  if (confirmed) {
    const entry = uniqueHistory.find(item => item.revision === revision && item.bindingHash === freshness.bindingHash);
    if (entry) entry.current = true;
  }
  const status = confirmed ? 'verified' : uniqueHistory.length ? 'stale' : !revision ? 'missing' : blockers.length ? 'blocked' : 'draft';
  const delivery = {status, confirmed, freshness, checks, blockers, advisories, history: uniqueHistory};
  development.operationalRuntime = {present: operational.present, ok: operational.ok,
    ...(operational.evidence ? {evidence: operational.evidence} : {}), ...(operational.reasons ? {reasons: operational.reasons} : {})};
  if (operational.present && !operational.ok) development.gaps.push(...operational.reasons);
  development.taskGraph = null;
  development.taskPlan = null;
  development.requirementEvidence = [];
  if (input) {
    try {
      const executionEvidence = taskGraphEvidence({inputRecord, current: developmentCurrent, runs, report: rdlReport,
        freshness: taskGraphFreshness, revision: publicationVerified ? currentRevision : null, runtime, operational, directory});
      if (application?.ok) executionEvidence.application = {source: developmentTaskGraphSource(input),
        profileHash: input.applicationProfile.profileHash, bindingHash: application.bindingHash, ok: true,
        files: applicationFreshness.packageFiles, packageManifestHash: applicationFreshness.packageManifestHash,
        certificate: application.certificateIdentity,
        suites: list(applicationFreshness.suiteResults)};
      let specification = developmentCurrent ? source?.package?.specification : null;
      let semanticPlan;
      if (specification && developmentCurrent && input.presentationEffects?.length && application?.ok && publicationVerified) {
        semanticPlan=buildDevelopmentTaskPlan({developmentInput:input,specification});
        const {published}=readPublication({store,project,runs,plan:semanticPlan,verified:true,inputSha256:inputRecord.sha256});
        if (published?.applicationDispatch && published.runId===executionEvidence.run?.id) {
          const {runId,attempt,planHash,developmentInputSha256}=published;
          executionEvidence.effectBinding={projectId,runId,attempt,planHash,developmentInputSha256};
          executionEvidence.verifiedEffectDispatch=verifiedDispatchForPublication({store,projectId,runId,attempt,
            pin:published.applicationDispatch,plan:semanticPlan,inputSha256:inputRecord.sha256});
        }
      }
      development.taskGraph = buildDevelopmentTaskGraph({developmentInput: input, current: developmentCurrent, executionEvidence,semanticPlan});
      development.gaps.push(...development.taskGraph.gaps);
      // Preserve the stale graph even when the old specification cannot be recovered.
      if (!developmentCurrent && developmentAdopted) specification=historicalTaskSpecification(directory, project, inputRecord);
      if (specification) {
        development.taskPlan = buildDevelopmentTaskPlan({developmentInput: input,
          specification, current: developmentCurrent, executionEvidence});
        development.publication = readPublication({store, project, runs, plan:development.taskPlan,
          verified:publicationVerified, inputSha256:inputRecord.sha256});
        development.taskExecutions=readTaskExecutions({store,projectId,runs,activeRunId:active?.runId,plan:development.taskPlan,inputSha256:inputRecord.sha256});
        development.applicationDispatches = readApplicationDispatches({store,projectId,runs,plan:development.taskPlan,inputSha256:inputRecord.sha256});
        development.changePlan = changeFromPublication({store,projectId,runs,inputRecord,specification,plan:development.taskPlan});
        const external = application?.ok ? readExternalChecks({store,published:development.publication.published}) : null;
        if (external?.inputComparison) development.inputComparison = external.inputComparison;
        development.requirementEvidence = projectRequirementEvidence({directory, bundle:adoptedBundle,
          projectId, published:development.publication.published, external,
          plan:development.taskPlan, execution:executionEvidence, report:rdlReport});
        development.gaps.push(...development.taskPlan.gaps.filter(gap =>
          !development.gaps.some(existing => existing.code === gap.code && existing.message === gap.message)));
      }
    } catch (error) { development.gaps.push(problem(error, 'TASK_GRAPH_UNAVAILABLE')); }
  }
  const idle = !runService.busy && !verifying;
  const deploymentSource = developmentCurrent ? developmentTaskGraphSource(input) : null;
  const published=development.publication?.published;
  const dispatch=deploymentSource?.businessReadback&&published?.applicationDispatch?verifiedDispatchForPublication({store,projectId,
    runId:published.runId,attempt:published.attempt,pin:published.applicationDispatch,plan:development.taskPlan,inputSha256:inputRecord.sha256}):null;
  const deploymentCurrent = Boolean(publicationVerified && deploymentSource && deployment?.schema === 'aisep-project-deployment/1' &&
    deployment.projectId === projectId && deployment.supported === true && deployment.current === true &&
    deployment.inputHash === input.inputHash && deployment.revision === revision &&
    deployment.buildHash === preview.buildHash && deploymentSourceMatches(deploymentSource,deployment,published,dispatch));
  return {schema: PROJECT_LIFECYCLE_SCHEMA, projectId,
    // Adoption establishes the discussion phase; stale evidence only closes action gates.
    // Returning to requirements is an explicit UI action, never a recovery side effect.
    interactionPhase: confirmed ? 'delivered' : developmentAdopted ? 'development' : 'requirements',
    requirements, development, execution, preview, delivery, deployment,
    ...(generationExecutor ? {generationExecutor} : {}),
    permittedActions: {start: Boolean(idle && generationConfigured && developmentCurrent),
      stop: Boolean(active), recheck: Boolean(idle && developmentCurrent && currentRevision),
      deliver: Boolean(idle && developmentCurrent && planCurrent && blockers.length === 0 && !confirmed),
      deploy: Boolean(idle && deploymentCurrent && ['ready', 'stopped', 'failed'].includes(deployment.status)),
      // Opening an installed version has no write or scheduling effects. Another
      // project's build must not replace this project's app with a static preview.
      openSystem: Boolean(!active && !verifying && deploymentCurrent && deployment.status === 'running' && deployment.url)}};
}

// The process receipt owns the installed identity. Business verification lives
// with the certified publication and its separately verified dispatch.
export function deploymentSourceMatches(expected,deployment,published,dispatch){
  const {businessReadback,...identity}=expected;
  if(!Object.entries(identity).every(([key,value])=>isDeepStrictEqual(deployment.source?.[key],value)))return false;
  if(!businessReadback)return true;
  return published?.status==='published'&&published.allowed===true&&published.applicationCertified===true&&
    published.projectId===deployment.projectId&&published.buildHash===deployment.buildHash&&published.revision===deployment.revision&&
    publicationSourceMatches(published.source,expected)&&dispatch?.allowed===true&&dispatch.inputHash===expected.inputHash&&
    ['projectId','runId','attempt','planHash','developmentInputSha256'].every(key=>published[key]!=null&&dispatch[key]===published[key]);
}
