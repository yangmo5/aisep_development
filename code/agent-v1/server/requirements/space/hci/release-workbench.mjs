import {withReplayValidationScope} from '../../replay-validation.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {nowIso, writeJsonAtomic} from '../../../store.mjs';
import {canonicalHash} from '../../identity.mjs';
import {buildCandidates} from '../materialize.mjs';
import {captureRequirementsReleaseEvidence, prepareRequirementsRelease, requirementsReleaseSourceReviewBasis, verifyRequirementsRelease} from '../requirements-release.mjs';
import {validateSpace, SOURCE_CLAUSE_KINDS} from '../schema.mjs';
import {defaultClauseTargetStage, DRAFT_TARGET_STAGE_IDS} from '../drafting/draft-schema.mjs';
import {listSpaceSnapshots, mutateSpaceRecord, readSpaceRecord, readSpaceSnapshot, spaceDir} from '../space-store.mjs';
import {reviewExpectations, checkScopedTrajectories} from './expectation-evidence.mjs';
import {workingIdentity} from './governance.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {confirmQueryAccessReview, queryAccessReview, readQueryAccessHistory, matchesQueryAccessPolicyBasis} from './query-access-review.mjs';
import {confirmScenarioBindingReview, readScenarioBindingReceipt, scenarioBindingReview} from './scenario-binding-review.mjs';
import {prepareRequirementsReviewSuggestion} from '../requirements-release/review-preflight.mjs';
import {releaseSourceLedger} from '../requirements-release/contracts.mjs';
import {referenceSourceInputs, referenceReviewLedger, validateReferenceInterpretation} from '../requirements-release/reference-review.mjs';

const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
const referenceFile = new URL('../../../../ui/space/presentation-reference.json', import.meta.url);
const baselinePattern = /^baseline\.requirements\.[a-f0-9]{24}$/;
const read = file => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
};
const currentSuggestionEvent = (space, working) => space.events.findLast(event => event.kind === 'space_acceptance_reviewed' && event.atRevision + 1 === working.revision);
const area = projectDir => path.join(spaceDir(projectDir), 'requirements-release');
const confirmationFile = (projectDir, id) => path.join(area(projectDir), 'versions', `${id}.json`);
const contractFile = (projectDir, working) => path.join(area(projectDir), 'contracts', `${working.revision}.${working.hash}.json`);

export function presentationReference() {
  const content = read(referenceFile);
  return {id: content.id, version: content.version, content, hash: canonicalHash(content)};
}

function readWork(projectDir) {
  const space = readSpaceRecord(projectDir)?.space;
  if (!space) throw fail(404, 'SPACE_NOT_FOUND', "This project has no requirements working version.");
  return {space, working: workingIdentity(space)};
}

function requireWork(body, working) {
  if (body.workingRevision !== working.revision || body.workingHash !== working.hash) {
    throw fail(409, 'REQUIREMENTS_WORK_STALE', "The working version changed. Review the release scope again.");
  }
}

function listReleased(projectDir, working, candidate, contract) {
  const folder = path.join(area(projectDir), 'versions');
  try {
    return fs.readdirSync(folder).filter(name => baselinePattern.test(name.slice(0, -5)) && name.endsWith('.json')).map(name => {
      const {confirmation, hash, scope, expectationEvidence, bundle} = read(path.join(folder, name));
      // A matching working draft can outlive a validator update. Never present its
      // archive as the current release solely on the basis of the draft hash.
      let needsReview;
      if(confirmation.workingRevision===working.revision&&confirmation.workingHash===working.hash){
        const validator=bundle?.working?.specification?.implementationHash;
        if(validator&&candidate?.specIdentity?.implementationHash&&validator!==candidate.specIdentity.implementationHash)needsReview='validator';
        else if(!contract||bundle?.evidence?.hash!==contract.evidence?.hash||
          canonicalHash(bundle?.handoff?.capabilityIds??null)!==canonicalHash(contract.handoff.capabilityIds))needsReview='review';
      }
      return {confirmation, hash, scope, ...(needsReview?{needsReview}:{}), ...(expectationEvidence ? {hasStepReview:true} : {})};
    }).sort((a, b) => b.confirmation.confirmedAt.localeCompare(a.confirmation.confirmedAt));
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export function readReleasedRequirements(projectDir, id) {
  if (!baselinePattern.test(id)) throw fail(404, 'REQUIREMENTS_RELEASE_UNKNOWN', "The confirmed specification was not found.");
  const record = read(confirmationFile(projectDir, id));
  if (!record) throw fail(404, 'REQUIREMENTS_RELEASE_UNKNOWN', "The confirmed specification was not found.");
  const verification = verifyRequirementsRelease(record.bundle, {expectedHash: record.hash, expectedBaselineId: id, allowLegacy: true});
  if (!verification.valid) throw fail(409, 'REQUIREMENTS_RELEASE_CORRUPT', "The fixed specification failed its integrity check.");
  return record.bundle;
}

/** Optional metadata lives alongside the closed RDL release. Rebuild from the verified release on read. */
export function readReleasedExpectations(projectDir, bundle) {
  const id = bundle.confirmation.id;
  if (!baselinePattern.test(id)) return null;
  const saved = read(confirmationFile(projectDir, id))?.expectationEvidence;
  if (!saved) return null;
  const {hash, ...content} = saved;
  if (canonicalHash(content) !== hash || saved.releaseHash !== bundle.hash || saved.baselineId !== id ||
      saved.review?.workingHash !== bundle.confirmation.workingHash) throw fail(409, 'REVIEW_UNVERIFIED', 'The step receipt did not verify.');
  const working = workingIdentity(bundle.space);
  const selection = saved.review.stepIds.length ? {basisHash:saved.review.basisHash, stepIds:saved.review.stepIds} : undefined;
  const rebuilt = reviewExpectations({space:bundle.space, candidate:bundle.candidate, working, handoff:bundle.handoff,
    selection, report:bundle.evidence.report});
  if (canonicalHash(rebuilt) !== canonicalHash(saved.review)) throw fail(409, 'REVIEW_UNVERIFIED', 'The release does not match the reviewed steps.');
  return saved;
}

const suggestionFile = (projectDir, hash) => path.join(area(projectDir), 'suggestions', `${hash}.json`);

export function recordReleaseSuggestion(projectDir, working, contract, model, evidence = null) {
  const record = {working, contract, model, evidence, createdAt: nowIso()};
  const hash = canonicalHash(record);
  writeJsonAtomic(suggestionFile(projectDir, hash), {...record, hash});
  writeJsonAtomic(path.join(area(projectDir), 'latest-suggestion.json'), {hash});
  return {hash, ...model, working};
}

export function readReleaseSuggestion(projectDir, hash) {
  return typeof hash === 'string' && /^[a-f0-9]{64}$/u.test(hash) ? read(suggestionFile(projectDir, hash)) : null;
}

export function readLatestReleaseSuggestion(projectDir, working) {
  const latest = readReleaseSuggestion(projectDir, read(path.join(area(projectDir), 'latest-suggestion.json'))?.hash);
  if (!latest) return null;
  if (latest.working.revision === working.revision && latest.working.hash === working.hash) return latest;
  const space = readSpaceRecord(projectDir)?.space;
  return space && currentSuggestionEvent(space, working)?.suggestionHash === latest.hash ? latest : null;
}

/** The source-only reference interpretation is sealed to the original sources, not to
 * one working revision, so a validated sealed record stays reusable after the working
 * version is restored or extended without changing those sources. */
export function readStoredReferenceInterpretation(projectDir, space) {
  const directory = path.join(area(projectDir), 'suggestions');
  let names = [];
  try { names = fs.readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/u.test(name)); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const records = names.map(name => read(path.join(directory, name))).filter(Boolean)
    .sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')));
  for (const record of records) {
    const {hash, ...content} = record;
    if (canonicalHash(content) !== hash) continue;
    const interpretation = record.evidence?.referenceInterpretation;
    if (!interpretation) continue;
    const checked = validateReferenceInterpretation({space, interpretation});
    if (checked.ok) return {suggestion: record, interpretation: checked.interpretation};
  }
  return null;
}

export function activeScenarioDraft(projectDir, space) {
  for (const event of [...space.events].reverse()) {
    if (event.kind !== 'space_acceptance_reviewed' || !event.scenarioDraftHash) continue;
    const draft = readReleaseSuggestion(projectDir, event.suggestionHash);
    if (!draft?.evidence?.scenarioAssociations || canonicalHash(draft.evidence.scenarioAssociations) !== event.scenarioDraftHash) {
      throw fail(409, 'REQUIREMENTS_SCENARIO_DRAFT_CORRUPT', "The saved conditional-scenario draft cannot be verified.");
    }
    if (draft.evidence.scenarioAssociations.every(({trajectoryId}) => space.trajectories.some(item => item.id === trajectoryId))) return draft;
    return null;
  }
  return null;
}

export function archivedScenarioSeed(projectDir, space) {
  const repair = space.events.findLast(event => event.kind === 'space_policy_guard_repaired');
  if (!repair) return null;
  const directory = path.join(area(projectDir), 'suggestions');
  let files;
  try { files = fs.readdirSync(directory); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const records = files.filter(name => /^[a-f0-9]{64}\.json$/u.test(name)).map(name => readReleaseSuggestion(projectDir, name.slice(0, -5)))
    .filter(record => record?.working.spaceId === space.id && record.working.revision < repair.working.revision &&
      record.evidence?.raw?.specification?.scenarios?.some(scenario => scenario.steps.some(step => step.actionId === repair.move.actionId)) &&
      (record.evidence.normalizationAwaitingSemanticReview || record.evidence.diagnostics?.some(issue => issue.code === 'UNSAFE_IDENTIFIER')));
  return records.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

export function previousKnowledgeReview(projectDir, space) {
  for (let next = space; next; ) {
    const event = next.events.at(-1);
    if (!['space_knowledge_reprojected', 'space_knowledge_adopted'].includes(event?.kind)) return null;
    const prior = readSpaceSnapshot(projectDir, next.revision - 1)?.space;
    if (!prior || canonicalHash(prior.events) !== canonicalHash(next.events.slice(0, -1)) ||
        prior.sourceLedger?.coverageHash !== space.sourceLedger?.coverageHash) return null;
    const working = workingIdentity(prior);
    const record = read(contractFile(projectDir, working));
    if (record?.handoff?.sourceReview && record.working.hash === working.hash) {
      const {hash, handoff, ...rest} = record;
      if (canonicalHash({...rest, handoff}) !== hash) return null;
      const contract = {acceptance: prior.base.model.acceptance};
      for (const key of ['capabilityIds', 'capabilityBindings', 'specification', 'sourceClassifications', 'interactionRecords', 'futureValidation', 'sourceInputText', 'referenceReview']) {
        if (Object.hasOwn(handoff, key)) contract[key] = handoff[key];
      }
      if (handoff.permissionAcceptance) contract.permissionAcceptance = handoff.permissionAcceptance.map(
        ({queryPolicyHash: _queryHash, readbackBindingIds: _bindings, ...approval}) => approval);
      return {contract, working, hash};
    }
    next = prior;
  }
  return null;
}

export function readApplicableReleaseContract(projectDir, {working, candidate, history, scenarioReceipt}) {
  if (!candidate) return null;
  const stored = read(contractFile(projectDir, working));
  if (!stored || stored.candidateId !== candidate.id || stored.specHash !== candidate.specHash ||
      stored.working?.revision !== working.revision || stored.working?.hash !== working.hash ||
      stored.permissionHistoryHash !== history.historyHash ||
      (stored.scenarioBindingHash ?? null) !== (scenarioReceipt?.hash ?? null)) return null;
  const {hash, ...content} = stored;
  return canonicalHash(content) === hash ? stored : null;
}

export function readReviewedReleaseContract(projectDir, working, candidate) {
  const {space, working: actual} = readWork(projectDir);
  if (working.revision !== actual.revision || working.hash !== actual.hash) return null;
  return readApplicableReleaseContract(projectDir, {working, candidate, history: readQueryAccessHistory(projectDir, space),
    scenarioReceipt: readScenarioBindingReceipt(projectDir, working)});
}

export function readReviewedSpecification(projectDir, working, candidate) {
  const contract = readReviewedReleaseContract(projectDir, working, candidate);
  return contract ? {...candidate.specification, ...contract.handoff.specification} : candidate.specification;
}

// After one explicit engineering-only adoption, compare the complete prior working
// copy to the new one. A different source, permission, note, scenario or action
// keeps the full review path. A GET can only offer the reviewed choices.
function environmentContinuation(projectDir, {space, working, history, candidate}) {
  const change = space.events.at(-1);
  if (!candidate || change?.kind !== 'space-evolution-adopted' || change.evolutionType !== 'application-environment' ||
      change.acceptedBy !== 'user' || change.changes?.length !== 1 || !['environment-source','environment-source-replacement'].includes(change.changes[0].kind)) return null;
  const prior = readSpaceSnapshot(projectDir, space.revision - 1)?.space;
  if (!prior) return null;
  const before = workingIdentity(prior), added = space.sources.at(-1);
  if (before.revision !== change.expectedWorking?.revision || before.hash !== change.expectedWorking.hash ||
      added?.kind !== 'environment' || added.id !== change.changes[0].objectId || canonicalHash(added) !== change.changes[0].afterHash) return null;
  const delta=change.changes[0], replace=delta.kind==='environment-source-replacement';
  const removed=replace?delta.before?.sourceId:null;
  if(replace){
    const source=prior.sources.find(item=>item.id===removed);
    if(source?.kind!=='environment'||!prior.scope.sourceIds.includes(removed)||!prior.scope.environmentSourceIds?.includes(removed)||
       canonicalHash(source)!==delta.beforeHash||delta.beforeHash!==delta.before.sourceHash||delta.after?.sourceId!==added.id)return null;
  }
  const updated=ids=>[...(ids??[]).filter(id=>id!==removed),added.id];
  const expected = {...prior, revision:space.revision, updatedAt:space.updatedAt, events:[...prior.events, change],
    sources:[...prior.sources, added], scope:{...prior.scope, sourceIds:updated(prior.scope.sourceIds),
      environmentSourceIds:updated(prior.scope.environmentSourceIds)}};
  if (canonicalHash(expected) !== canonicalHash(space)) return null;
  const previous = readApplicableReleaseContract(projectDir, {working:before,
    candidate:chooseWorkingCandidate(buildCandidates(prior),prior), history});
  const handoff = previous?.handoff, source = handoff?.sourceReview;
  if (!source?.reviewed?.length || source.acceptedBy !== 'user' || handoff.referenceReview || handoff.scenarioApplicabilityBindings ||
      previous.expectations?.rows?.some(row=>row.reviewable) || canonicalHash(handoff.presentationReference) !== canonicalHash(presentationReference())) return null;
  const {permissionPolicies,sourceReview,presentationReference:reference,...contract} = handoff;
  const input = {...contract, workingRevision:working.revision,workingHash:working.hash};
  const summary = applyReview(projectDir, {...input,action:'review-summary'});
  if (!summary.ok || !summary.access?.ok || summary.expectations?.rows.some(row=>row.reviewable) ||
      summary.sources.length !== source.reviewed.length || summary.sources.some(s=>s.unresolved || s.referenceContext)) return null;
  const queries = [];
  for (const entry of summary.access.entries) {
    const old = history.effective.find(p=>p.operationId===entry.basis.operationId);
    if (!old || old.id!==entry.prior?.id || entry.status==='requires_replacement' ||
        !matchesQueryAccessPolicyBasis(old,{...entry.basis,baseWorking:old.baseWorking})) return null;
    queries.push({operationId:entry.basis.operationId,name:entry.name,access:entry.basis.access,roles:entry.roleNames,visibility:entry.visibility,predicate:entry.predicate});
  }
  const decisions = new Map(source.reviewed.map(item=>[item.obligationId,item]));
  if (summary.sources.some(item=>!decisions.has(item.id))) return null;
  const view = {from:prior.revision,acceptance:space.base.model.acceptance,queries,
    sources:summary.sources.map(item=>({text:item.source ?? item.text,...decisions.get(item.id)}))};
  return {input, summary, reviewed:source.reviewed, view:{...view,hash:canonicalHash({working,prior:previous.hash,view,
    access:summary.access.basisHash,scope:summary.basisHash})}};
}

function confirmEnvironmentReview(projectDir, body, context, prepareKnowledgeReview) {
  const pending = body.confirmed===true && !readApplicableReleaseContract(projectDir,context) &&
    !activeScenarioDraft(projectDir,context.space) && !readLatestReleaseSuggestion(projectDir,context.working) &&
    environmentContinuation(projectDir,context);
  if (!pending || body.reviewHash!==pending.view.hash) {
    throw fail(409,'REQUIREMENTS_CONTINUATION_STALE','Review the current criteria, scope and query access before continuing.');
  }
  const {input,summary,reviewed}=pending, {access}=summary;
  const policies = access.entries.filter(entry=>entry.status!=='confirmed');
  if (policies.length) {
    const result=applyReview(projectDir,{...input, action:'confirm-query-access',confirmedAccess:true,
      policyReviewBasisHash:access.basisHash,policyHistoryHash:access.historyHash,
      policyDecisions:policies.map(entry=>({operationId:entry.basis.operationId,decision:'confirm-source-policy',supersedes:entry.prior.id}))});
    if (!result.ok) return result;
  }
  const current=applyReview(projectDir,{...input,action:'review-summary'});
  if (!current.ok) return current;
  // Recording a policy changes history hashes, never the actual decisions.
  const basis=s=>canonicalHash({working:s.working,sources:s.sources,capabilities:s.capabilityIds,permissions:s.permissions,
    access:s.access.entries.map(e=>e.basis),expectations:s.expectations});
  if(!current.access?.ok||current.access.entries.some(e=>e.status!=='confirmed')||basis(summary)!==basis(current)){
    throw fail(409,'REQUIREMENTS_CONTINUATION_STALE','The reviewed terms changed. Review the current sources and access first.');
  }
  return applyReview(projectDir,{...input,action:'capture-review',sourceReviewBasisHash:current.basisHash,reviewed},{prepareKnowledgeReview});
}

export function readReleaseReview(projectDir) {
  const {space, working} = readWork(projectDir);
  const history = readQueryAccessHistory(projectDir, space);
  const receipt = readScenarioBindingReceipt(projectDir, working);
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  const contract = readApplicableReleaseContract(projectDir, {working, candidate, history, scenarioReceipt: receipt});
  const draft = activeScenarioDraft(projectDir, space);
  const latest = readReleaseSuggestion(projectDir, read(path.join(area(projectDir), 'latest-suggestion.json'))?.hash);
  const latestForWork = latest?.working.revision === working.revision && latest.working.hash === working.hash;
  const amendment = draft && latestForWork && latest.evidence?.supersedesScenarioDraft === draft.hash;
  const suggestion = amendment ? latest : draft ?? ((latest && (latestForWork ||
    currentSuggestionEvent(space, working)?.suggestionHash === latest.hash)) ? latest : null);
  const model = candidate?.model;
  const names = Object.fromEntries([
    ...(model?.roles ?? []), ...(model?.actions ?? []), ...(model?.qualities ?? []), ...(model?.entities ?? []),
    ...(model?.entities ?? []).flatMap(entity => entity.fields), ...(model?.actions ?? []).flatMap(action => action.inputFields),
    ...(candidate?.queryModule?.queries ?? []),
  ].map(item => [item.id, item.name ?? item.title ?? item.id]));
  // Column IDs repeat across tables, so resolve display labels within the
  // actual query. A computed projection does not name its source predicate.
  for(const q of candidate?.queryModule?.queries??[]){
    for(const [key,expression] of Object.entries(q.projection?.fields??{})){
      const name=space.presentation?.queryLabels?.[q.id]?.[key];
      if(name&&expression.op==='get'&&expression.record?.op==='variable'&&expression.record.name==='row')names[q.id+'.'+expression.fieldId]=name;
    }
  }
  const continuation=!contract&&!suggestion&&!receipt&&!draft&&space.events.at(-1)?.evolutionType==='application-environment'
    ? environmentContinuation(projectDir,{space,working,candidate,history})?.view : null;
  return {working, suggestion, names,...(continuation?{continuation}:{}),
    // The draft compiler derives the space id from the domain supplied by the model.
    // Eligibility is structural. The draft compiler still replays and checks the full packet before any write.
    ...(model?.id?.startsWith(space.id+'.') && model.actions?.length && candidate.queryModule?.queries?.length &&
        space.sourceLedger?.clauses?.length && space.sourceLedger.obligations?.length && space.trajectories?.length &&
        !model.qualities?.length ? {processPrototype:true} : {}),
    ...(draft && candidate && !amendment ? {scenarioConditions: scenarioBindingReview({space, working, candidate, draft, receipt})} : {}),
    ...(!draft ? {archivedScenarioSeed: archivedScenarioSeed(projectDir, space)?.hash ?? null} : {}), contract: contract ? {hash: contract.hash, evidence: contract.evidence, expectations: contract.expectations, capabilityIds: contract.handoff.capabilityIds} : null,
    sourceObligations: (space.sourceLedger?.obligations ?? []).map(obligation => ({...obligation,
      source: space.sourceLedger.clauses.find(clause => clause.id === obligation.clauseId)?.text ?? obligation.text})),
    capabilities: space.base.capabilities.filter(item => space.scope.deliveryCapabilityIds.includes(item.id)),
    revisions: listSpaceSnapshots(projectDir), versions: listReleased(projectDir,working,candidate,contract)};
}

export function actReleaseReview(projectDir, body, options) {
  return withReplayValidationScope(()=>applyReview(projectDir,body,options));
}
function applyReview(projectDir, body, {prepareKnowledgeReview} = {}) {
  const {space, working} = readWork(projectDir);
  if (body.action === 'confirm' && typeof body.requestId === 'string' && body.requestId.length <= 128) {
    const id = `baseline.requirements.${canonicalHash(body.requestId).slice(0, 24)}`;
    const previous = read(confirmationFile(projectDir, id));
    if (previous) {
      if (previous.requestHash !== canonicalHash(body)) throw fail(409, 'REQUIREMENTS_RELEASE_REQUEST_CONFLICT', "This confirmation request was already used for another working version.");
      return {ok: true, confirmation: previous.confirmation, hash: previous.hash};
    }
  }
  requireWork(body, working);
  if (Object.hasOwn(body, 'scenarioApplicabilityBindings')) {
    throw fail(400, 'REQUIREMENTS_SCENARIO_BINDINGS_UNTRUSTED', "The server generates conditional-scenario review records.");
  }
  if (body.action === 'correct-source-kinds') {
    const ledger = space.sourceLedger;
    if (body.reviewed !== true || !ledger || !Array.isArray(body.changes) || !body.changes.length || body.changes.length > ledger.obligations.length) {
      throw fail(400, 'REQUIREMENTS_SOURCE_CORRECTION_INVALID', "Explicitly review the original statement and interpretation category to correct.");
    }
    const next = structuredClone(space);
    const obligations = new Map(next.sourceLedger.obligations.map(item => [item.id, item]));
    const seen = new Set();
    const changes = body.changes.map(change => {
      const obligation = obligations.get(change?.obligationId);
      if (!obligation || seen.has(obligation.id) || !SOURCE_CLAUSE_KINDS.includes(change.kind) || change.kind === obligation.kind) {
        throw fail(400, 'REQUIREMENTS_SOURCE_CORRECTION_INVALID', "Each correction must choose a different category for an entry in the current ledger.");
      }
      seen.add(obligation.id);
      const previous = {...obligation};
      const stage = change.kind === 'quality' ? 'system' : change.kind === 'interaction_request' ? 'interaction' : defaultClauseTargetStage(change.kind);
      Object.assign(obligation, {kind: change.kind, targetStageId: DRAFT_TARGET_STAGE_IDS[stage],
        status: 'pending_review', reviewer: null, reviewedAt: null, note: ''});
      return {obligationId: obligation.id, clauseId: obligation.clauseId, previous, kind: obligation.kind, targetStageId: obligation.targetStageId};
    });
    const {inputTextHash, clauses, obligations: corrected} = next.sourceLedger;
    next.sourceLedger.coverageHash = canonicalHash({inputTextHash, clauses, obligations: corrected});
    next.events.push({id: `event.source-kind.${working.revision + 1}`, kind: 'space_source_classifications_corrected',
      acceptedBy: 'user', atRevision: working.revision, recordedAt: nowIso(), previousCoverageHash: ledger.coverageHash,
      coverageHash: next.sourceLedger.coverageHash, changes});
    const checked = validateSpace(next);
    if (!checked.valid) return {ok: false, blockers: checked.diagnostics};
    const saved = mutateSpaceRecord(projectDir, {expectedRevision: working.revision}, () => next);
    return {ok: true, working: workingIdentity(saved.space)};
  }
  if (body.action === 'set-acceptance') {
    if (!Array.isArray(body.acceptance) || !body.acceptance.length || body.acceptance.length > 128 || body.reviewedAcceptance !== true) {
      throw fail(400, 'REQUIREMENTS_ACCEPTANCE_INVALID', "Explicitly review the independent acceptance entries first.");
    }
    if (new Set(body.acceptance.map(item => item?.id)).size !== body.acceptance.length) {
      throw fail(400, 'REQUIREMENTS_ACCEPTANCE_INVALID', "Acceptance-entry identifiers must be distinct.");
    }
    const suggestion = readReleaseSuggestion(projectDir, body.suggestionHash);
    if (body.suggestionHash !== undefined && (!suggestion || ((suggestion.working.hash !== working.hash ||
        suggestion.working.revision !== working.revision) && currentSuggestionEvent(space, working)?.suggestionHash !== suggestion.hash))) {
      throw fail(409, 'REQUIREMENTS_SUGGESTION_STALE', "This acceptance suggestion belongs to another working version.");
    }
    if (suggestion?.evidence?.normalizationAwaitingSemanticReview === true) {
      throw fail(409, 'REQUIREMENTS_SUGGESTION_NEEDS_SEMANTIC_REVIEW', "Identifiers and structure were repaired. Review the independent scenario expectations.");
    }
    const staging = suggestion?.evidence?.scenarioAssociations;
    if (staging && (body.saveScenarioDraft !== true || canonicalHash(suggestion.contract.acceptance) !== canonicalHash(body.acceptance))) {
      throw fail(400, 'REQUIREMENTS_SCENARIO_DRAFT_REVIEW_REQUIRED', "Review and save the original scenarios, proposed conditions and release acceptance draft first.");
    }
    if (suggestion?.evidence?.supersedesScenarioDraft && activeScenarioDraft(projectDir, space)?.hash !== suggestion.evidence.supersedesScenarioDraft &&
        activeScenarioDraft(projectDir, space)?.hash !== suggestion.hash) {
      throw fail(409, 'REQUIREMENTS_SCENARIO_DRAFT_STALE', "The revised draft must match the previously saved review draft.");
    }
    if (staging && activeScenarioDraft(projectDir, space)?.hash === suggestion.hash) {
      return {ok: true, working, draftSaved: true};
    }
    const previous = space.base.model.acceptance;
    const merged = [...new Map([...previous, ...body.acceptance].map(item => [item?.id, item])).values()];
    if (!staging && canonicalHash(previous) === canonicalHash(merged)) return {ok: true, working};
    const next = structuredClone(space);
    next.base.model.acceptance = merged;
    if (staging) {
      for (const proposed of suggestion.evidence.conditionalTrajectories) {
        const existing = next.trajectories.find(item => item.id === proposed.id);
        if (existing && canonicalHash(existing) !== canonicalHash(proposed)) {
          throw fail(409, 'REQUIREMENTS_SCENARIO_TRAJECTORY_EXISTS', "The saved trajectory differs from the scenario declaration under review.");
        }
        if (!existing) next.trajectories.push(proposed);
      }
    }
    const validated = validateSpace(next);
    const domain = validated.valid ? buildCandidates(next) : null;
    const selected = validated.valid ? chooseWorkingCandidate(domain, next) : null;
    if (!selected) return {ok: false, blockers: [...validated.diagnostics, ...(domain?.invalidCandidates ?? []).flatMap(item => item.diagnostics)]};
    if (staging) {
      const reviewed = scenarioBindingReview({space: next, working, candidate: selected, draft: suggestion, receipt: null});
      if (!reviewed.ok) return reviewed;
    }
    const saved = mutateSpaceRecord(projectDir, {expectedRevision: working.revision}, current => ({...next, events: [...current.events, {
      id: `event.acceptance.${working.revision + 1}`, kind: 'space_acceptance_reviewed', acceptedBy: 'user', recordedAt: nowIso(),
      acceptanceHash: canonicalHash(merged), atRevision: working.revision, ...(suggestion ? {suggestionHash: suggestion.hash} : {}),
      ...(staging ? {scenarioDraftHash: canonicalHash(staging)} : {}),
    }]}));
    return {ok: true, working: workingIdentity(saved.space), ...(staging ? {draftSaved: true} : {})};
  }
  if (body.action === 'restore-work') {
    if (!Number.isSafeInteger(body.revision) || body.revision < 1) throw fail(400, 'REQUIREMENTS_REVISION_INVALID', "Select a historical revision that can be restored.");
    const snapshot = readSpaceSnapshot(projectDir, body.revision);
    if (!snapshot) throw fail(404, 'REQUIREMENTS_REVISION_UNKNOWN', "The historical revision was not found.");
    const next = mutateSpaceRecord(projectDir, {expectedRevision: working.revision}, current => ({...snapshot.space,
      events: [...current.events, {id: `event.restore.${working.revision + 1}`, kind: 'space_work_restored', sourceRevision: body.revision, atRevision: working.revision, recordedAt: nowIso()}]}));
    return {ok: true, working: workingIdentity(next.space)};
  }
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  if (!candidate) throw fail(409, 'REQUIREMENTS_CANDIDATE_MISSING', "There is no materializable working candidate.");
  const history = readQueryAccessHistory(projectDir, space);
  const draft = activeScenarioDraft(projectDir, space);
  const receipt = readScenarioBindingReceipt(projectDir, working);
  if (body.action === 'confirm-environment-review') return confirmEnvironmentReview(projectDir,body,{space,working,candidate,history,scenarioReceipt:receipt},prepareKnowledgeReview);
  if (body.action === 'confirm-scenario-conditions' || body.action === 'scenario-conditions-summary') {
    if (!draft) throw fail(409, 'REQUIREMENTS_SCENARIO_DRAFT_REQUIRED', "Save the current policy, conditional trajectories and acceptance draft first.");
    const context = {space, working, candidate, draft, receipt};
    return body.action === 'confirm-scenario-conditions'
      ? confirmScenarioBindingReview(projectDir, {...context, body}) : scenarioBindingReview(context);
  }
  if (Object.hasOwn(body, 'permissionPolicies')) throw fail(400, 'RELEASE_QUERY_ACCESS_HISTORY_INVALID', "The server reads the access-authorization history.");
  if (['review-summary', 'capture-review', 'confirm-query-access'].includes(body.action)) {
    if (draft) {
      const conditions = scenarioBindingReview({space, working, candidate, draft, receipt});
      if (!conditions.ok) return conditions;
      if (!conditions.confirmed) return {ok: false, blockers: [{code: 'REQUIREMENTS_SCENARIO_CONDITIONS_REQUIRED', message: "Review and confirm the scenario-applicability policies for this working version first."}]};
      if (body.suggestionHash !== draft.hash) throw fail(409, 'REQUIREMENTS_SCENARIO_DRAFT_STALE', "The current acceptance must match the reviewed conditional-scenario declarations.");
      const verified = prepareRequirementsReviewSuggestion({space, candidate, suggestion: draft.evidence.raw, scenarioApplicabilityBindings: receipt.bindings});
      if (!verified.ok) return {ok: false, blockers: verified.diagnostics};
      body = {...body, ...verified.contract};
    }
    if (!Array.isArray(body.capabilityIds) || !body.capabilityIds.length || !body.specification) throw fail(400, 'REQUIREMENTS_REVIEW_MISSING', "Specify the release scope and independent acceptance contract.");
    const handoff = {capabilityIds: body.capabilityIds, capabilityBindings: body.capabilityBindings,
      specification: body.specification, qualityStages: body.qualityStages ?? {}, permissionPolicies: history.policies,
      ...(body.sourceInputText ? {sourceInputText: body.sourceInputText} : {}), presentationReference: presentationReference()};
    if (handoff.capabilityBindings === undefined) delete handoff.capabilityBindings;
    if (draft) handoff.scenarioApplicabilityBindings = receipt.bindings;
    for (const key of ['sourceClassifications', 'interactionRecords', 'futureValidation', 'referenceReview']) if (body[key] !== undefined) handoff[key] = body[key];
    if (referenceSourceInputs(space).length || handoff.referenceReview !== undefined) {
      const stored = readLatestReleaseSuggestion(projectDir, working);
      const {hash:storedHash, ...storedContent} = stored ?? {};
      const interpretation = handoff.referenceReview?.interpretation;
      const checked = validateReferenceInterpretation({space, interpretation});
      if (!stored || stored.hash !== body.suggestionHash || canonicalHash(storedContent) !== storedHash || !checked.ok
        || canonicalHash(stored.evidence?.referenceInterpretation ?? null) !== canonicalHash(interpretation ?? null)) {
        throw fail(409, 'REQUIREMENTS_REFERENCE_INTERPRETATION_UNTRUSTED',
          'Reference review must retain the exact stored source-only interpretation for this working version.');
      }
    }
    const queries = new Map((candidate.queryModule?.queries ?? []).map(query => [query.id, query]));
    const spaceRoles = new Map(candidate.model.roles.map(role => [role.id, role.name]));
    if (body.permissionAcceptance !== undefined && !Array.isArray(body.permissionAcceptance)) throw fail(400, 'REQUIREMENTS_PERMISSION_INVALID', "Declare permission acceptance item by item.");
    const permissionPolicies = [];
    if (body.permissionAcceptance !== undefined) handoff.permissionAcceptance = body.permissionAcceptance.map(item => {
      const {queryPolicyHash: omittedPolicy, readbackBindingIds: omittedBindings, ...approval} = item;
      const query = queries.get(approval.operationId);
      if (!query) return approval;
      permissionPolicies.push({operationId: query.id, name: query.name, obligationId: approval.obligationId, scope: space.scope.description,
        roleNames: query.allowedRoles.map(id => spaceRoles.get(id) ?? id), proposedRoleNames: (approval.allowedRoleIds ?? []).map(id => spaceRoles.get(id) ?? id),
        deniedRoleNames: (approval.deniedActorRoles ?? []).map(roles => roles.map(id => spaceRoles.get(id) ?? id)),
        visibility: query.visibility, predicate: query.predicate, sourceRefs: query.sourceRefs});
      return {...approval, queryPolicyHash: canonicalHash(query)};
    });
    const access = queryAccessReview({space, candidate, handoff, history,readPrior:revision=>readSpaceSnapshot(projectDir,revision)});
    if (body.action === 'confirm-query-access') return confirmQueryAccessReview(projectDir, {space, history, review: access, body});
    if (body.action === 'capture-review' && (!access.ok || access.entries.some(entry => entry.status !== 'confirmed'))) {
      return {ok: false, blockers: access.ok ? access.entries.filter(entry => entry.status !== 'confirmed').map(entry => ({
        code: 'RELEASE_QUERY_ACCESS_AUTHORITY_REQUIRED', objectId: entry.basis.operationId,
        message: `${entry.name} requires independent business access authorization for the same working version.`,
      })) : access.blockers};
    }
    const context = {space, working, candidate, handoff};
    const selection = body.action === 'capture-review' ? body.expectationReview : undefined;
    const expectations = reviewExpectations({...context, selection});
    checkScopedTrajectories(context);
    const recordKnowledgeReview = prepareKnowledgeReview?.({space, candidate, handoff, permissionPolicies});
    const basisHash = requirementsReleaseSourceReviewBasis({space, candidate, handoff});
    if (body.action === 'review-summary') {
      const {ledger, reference} = releaseSourceLedger(space, handoff);
      if (!reference.ok) return {ok:false, blockers:reference.diagnostics};
      return {ok: true, working, basisHash, expectations, access, permissions: permissionPolicies, capabilityIds: handoff.capabilityIds, sourceClassifications: handoff.sourceClassifications ?? {},
        sources: (ledger?.obligations ?? []).map(obligation => ({...obligation, source: ledger.clauses.find(clause => clause.id === obligation.clauseId)?.text,
          plans: handoff.specification.semanticPlans?.filter(plan => plan.obligationIds?.includes(obligation.id)) ?? [],
          ...(obligation.referenceTableId ? {referenceTable:{
            ...reference.interpretation.sources.flatMap(source => source.tables).find(table => table.id === obligation.referenceTableId),
            binding:handoff.referenceReview.bindings.find(binding => binding.tableId === obligation.referenceTableId) ?? null,
          }} : {})}))};
    }
    if (body.sourceReviewBasisHash !== undefined || body.reviewed !== undefined) {
      if (body.sourceReviewBasisHash !== basisHash || !Array.isArray(body.reviewed) || !body.reviewed.length) {
        throw fail(409, 'REQUIREMENTS_SOURCE_REVIEW_STALE', "Itemized authorization must match the viewed source and mapping summary.");
      }
      const reviewed = body.reviewed.map(({obligationId, disposition, note}) => ({obligationId, disposition, ...(note ? {note} : {})}));
      handoff.sourceReview = {id: `review.requirements.${canonicalHash({basisHash, reviewed}).slice(0, 24)}`, acceptedBy: 'user',
        acceptedAt: nowIso(), workingRevision: working.revision, workingHash: working.hash, basisHash, reviewed};
    }
    if (handoff.referenceReview) {
      // Ambiguous original material is never silently resolved by the model; the
      // ledger keeps it visible and the release analysis requires an explicit
      // out-of-scope deferral with a reason.
      const unresolved = referenceReviewLedger({space, referenceReview: handoff.referenceReview}).obligations.filter(item => item.unresolved);
      if (unresolved.length) {
        const reviewedIndex = new Map((handoff.sourceReview?.reviewed ?? []).map(item => [item.obligationId, item]));
        const missing = unresolved.filter(item => {
          const review = reviewedIndex.get(item.id);
          return review?.disposition !== 'deferred' || !String(review?.note ?? '').trim();
        });
        if (missing.length) return {ok: false, blockers: missing.map(item => ({
          code: 'RELEASE_REFERENCE_UNRESOLVED_REVIEW_REQUIRED', objectId: item.id,
          message: 'Defer the unresolved original source material out of scope with a reason before release.'}))};
      }
    }
    const checked = captureRequirementsReleaseEvidence({space, candidate, handoff});
    if (!checked.ok) return checked;
    if (handoff.sourceReview) recordKnowledgeReview?.(handoff.sourceReview);
    const record = {working, handoff, expectations:reviewExpectations({...context, selection, report:checked.evidence.report}),
      evidence: checked.evidence, candidateId: candidate.id, specHash: candidate.specHash,
      permissionHistoryHash: history.historyHash, ...(draft ? {scenarioBindingHash: receipt.hash} : {})};
    const hash = canonicalHash(record);
    writeJsonAtomic(contractFile(projectDir, working), {...record, hash});
    return {ok: true, hash, evidence: checked.evidence, expectations:record.expectations};
  }
  if (body.action !== 'confirm' || typeof body.requestId !== 'string' || !body.requestId.trim() || body.requestId.length > 128 ||
      body.confirmed !== true || !Array.isArray(body.capabilityIds)) throw fail(400, 'REQUIREMENTS_CONFIRMATION_INVALID', "Explicitly confirm the scope of the current version.");
  const contract = readApplicableReleaseContract(projectDir, {working, candidate, history, scenarioReceipt:receipt});
  if (!contract || contract.hash !== body.contractHash || canonicalHash(contract.handoff.capabilityIds) !== canonicalHash(body.capabilityIds) ||
      contract.candidateId !== candidate.id || contract.specHash !== candidate.specHash || contract.permissionHistoryHash !== history.historyHash ||
      (contract.scenarioBindingHash ?? null) !== (receipt?.hash ?? null)) {
    throw fail(409, 'REQUIREMENTS_REVIEW_STALE', "Complete acceptance replay for the same working version and scope first.");
  }
  const id = `baseline.requirements.${canonicalHash(body.requestId).slice(0, 24)}`;
  const {handoff, expectations} = contract;
  checkScopedTrajectories({space, candidate, handoff});
  const selection = expectations?.stepIds.length ? {basisHash:expectations.basisHash, stepIds:expectations.stepIds} : undefined;
  const review = reviewExpectations({space, candidate, working, handoff, selection, report:contract.evidence.report});
  if (expectations && canonicalHash(review) !== canonicalHash(expectations)) {
    throw fail(409, 'REQUIREMENTS_EXPECTATION_REVIEW_STALE', 'The reviewed expectations no longer match the working version.');
  }
  const confirmation = {id, acceptedBy: 'user', confirmedAt: nowIso(), workingRevision: working.revision, workingHash: working.hash};
  const prepared = prepareRequirementsRelease({space, candidate, handoff: contract.handoff, evidence: contract.evidence, confirmation});
  if (!prepared.ok) return prepared;
  const {bundle} = prepared;
  const verification = verifyRequirementsRelease(bundle, {expectedHash: bundle.hash, expectedBaselineId: id});
  if (!verification.valid) return {ok: false, blockers: verification.blockers};
  const metadata = {baselineId:id, releaseHash:bundle.hash, contractHash:contract.hash, review};
  writeJsonAtomic(confirmationFile(projectDir, id), {expectationEvidence:{...metadata, hash:canonicalHash(metadata)}, requestHash: canonicalHash(body), hash: bundle.hash, confirmation,
    scope: bundle.scope, bundle});
  return {ok: true, confirmation, hash: bundle.hash};
}
