import {createHash} from 'node:crypto';
import {canonicalHash} from '../../identity.mjs';
import {evaluateSpaceKnowledge} from '../knowledge-bridge.mjs';
import {requirementsReleaseReadbackGrants} from './permissions.mjs';
import {spaceIdentity} from '../schema.mjs';
import {FUTURE_STAGE, closed, hash, indexById, list, record, same, text} from './contracts.mjs';

const bridgeArtifacts = space => space.sources.some(source => source.id.startsWith('source.kb.'))
  || space.base.knowledgeModuleInstances.some(instance => instance.id.startsWith('instance.kb.'));
const helperFields = ['baseline', 'applicability', 'contributions', 'supports', 'policies', 'residual'];
const sha256 = value => createHash('sha256').update(value).digest('hex');

function verifiedRelease(release) {
  const {hash:releaseHash, sources, rules, checks, ...body} = release;
  if (body.schema !== 'aisep-space-knowledge-interpretation/1' || body.status !== 'published'
    || !text(body.id) || !text(body.version) || !text(body.review?.author) || body.review.kind !== 'regression-suite'
    || !hash(releaseHash) || !list(sources).length || !list(rules).length || !list(checks).length) {
    throw new Error("The knowledge release lacks a version, review identity, original clauses, rules or pinned checks.");
  }
  const rawSources = sources.map(({id, template, clauseId, excerptHash, span, text:excerpt, sourceHash}) => {
    if (!text(id) || !text(template?.id) || !text(template.version) || !hash(template.bundleHash) || !hash(sourceHash)
      || !text(clauseId) || typeof excerpt !== 'string' || sha256(excerpt) !== excerptHash
      || !Number.isSafeInteger(span?.startByte) || !Number.isSafeInteger(span.endByte)
      || span.startByte < 0 || span.endByte - span.startByte !== Buffer.byteLength(excerpt)) throw new Error(`Invalid original knowledge text or byte span: ${id}`);
    return {id, template, clauseId, excerptHash};
  });
  const rawChecks = checks.map(({hash:checkHash, ...check}) => {
    if (!text(check.id) || !text(check.expectation) || canonicalHash(check) !== checkHash) throw new Error(`Invalid check identity: ${check.id}`);
    return check;
  });
  const rawRules = rules.map(({hash:ruleHash, ...rule}) => {
    if (!text(rule.id) || canonicalHash(rule) !== ruleHash || !list(rule.sourceIds).length || !list(rule.checkIds).length
      || rule.sourceIds.some(id => !rawSources.some(source => source.id === id))
      || rule.checkIds.some(id => !rawChecks.some(check => check.id === id))) throw new Error(`Invalid rule, original-source or check identity: ${rule.id}`);
    return rule;
  });
  if ([rawSources, rawChecks, rawRules].some(entries => new Set(entries.map(entry => entry.id)).size !== entries.length)
    || canonicalHash({...body, sources:rawSources, rules:rawRules, checks:rawChecks}) !== releaseHash) {
    throw new Error(`The knowledge interpretation differs from its pin: ${body.id}@${body.version}`);
  }
  return release;
}

export function knowledgeFor({space, candidate, specification, closure, scoped, sourceMappings, decisions, handoff, projection, add}) {
  const instances = space.base.knowledgeModuleInstances.map(instance => ({id:instance.id, moduleId:instance.moduleId,
    version:instance.version, bindings:instance.bindings, contentHash:canonicalHash(instance)}));
  const knowledge = handoff.knowledge ?? null;
  if (!knowledge) {
    if (bridgeArtifacts(space)) add('RELEASE_KNOWLEDGE_PIN_REQUIRED', "Bridge-derived working semantics require the original space, exact release content and binding records.");
    return {instances, bridge:null, future:[]};
  }
  const future = [];
  try {
    if (!closed(knowledge, ['inputSpace','bindings','applicabilityFacts','capabilityScopes','releases', ...helperFields], ['migration','verification','readbackGrants','budgets'])
      || !record(knowledge.inputSpace) || !list(knowledge.releases).length || !list(knowledge.baseline?.pins).length) {
      throw new Error("The bridge snapshot requires the input space, pinned releases, bindings, three-state applicability and rule contributions.");
    }
    const releases = indexById(knowledge.releases.map(verifiedRelease));
    const pins = knowledge.baseline.pins;
    if (releases.size !== pins.length || releases.size !== knowledge.releases.length) throw new Error("The knowledge release list and version pins have different lengths.");
    const catalog = {resolve(pin) {
      const release = releases.get(pin.id);
      if (release?.hash !== pin.hash || release.version !== pin.version) throw new Error(`The knowledge pin has no corresponding pinned release: ${pin.id}`);
      return structuredClone(release);
    }};
    const approvals = list(handoff.permissionAcceptance);
    const grants = requirementsReleaseReadbackGrants({inputSpace:knowledge.inputSpace, bindings:knowledge.bindings,
      permissionAcceptance:approvals, assignment:candidate.assignment});
    if (!same(grants, knowledge.readbackGrants ?? {})) throw new Error("The bridge grant differs from the grant derived from the same-version permission declarations.");
    if (projection) {
      const active = indexById(projection.activeScenarios);
      const archived = new Set(projection.retainedScenarios.map(scenario => scenario.id));
      const archivedTrajectories = new Set(handoff.scenarioApplicabilityBindings.filter(binding => archived.has(binding.scenarioId))
        .map(binding => binding.trajectoryId));
      // A fixed knowledge snapshot embeds copies of its readback contracts. Check them before any replay.
      const inactiveCases = knowledge.bindings.flatMap(binding => list(binding.collectionReadback?.cases)).filter(({scenario}) =>
        !active.has(scenario?.id) || !same(active.get(scenario.id),scenario));
      const inactiveTrajectories = knowledge.contributions.filter(item => archivedTrajectories.has(item.trajectoryId)
        && (item.kind === 'readback-scenario' || item.projectCheck));
      if (inactiveCases.length || inactiveTrajectories.length) {
        add('RELEASE_KNOWLEDGE_SCENARIO_INACTIVE',"Review the knowledge readback again and reference only currently applicable scenarios and trajectories.",{
          scenarioIds:inactiveCases.map(({scenario}) => scenario?.id ?? null),
          trajectoryIds:inactiveTrajectories.map(({trajectoryId}) => trajectoryId),
        });
        return {instances, bridge:null, future:[]};
      }
    }
    const replay = evaluateSpaceKnowledge({space:knowledge.inputSpace, pins, bindings:knowledge.bindings,
      applicabilityFacts:knowledge.applicabilityFacts, capabilityScopes:knowledge.capabilityScopes,
      readbackGrants:grants, budgets:knowledge.budgets ?? {}, catalog});
    if (!['ok','unknown'].includes(replay.status) || !replay.closure || replay.diagnostics.length
      || spaceIdentity(replay.space).spaceHash !== spaceIdentity(space).spaceHash
      || helperFields.some(key => !same(replay[key], knowledge[key]))
      || (knowledge.verification && !same(replay.verification ?? null, knowledge.verification))) {
      throw new Error(`The bridge record, bindings or adopted working space differ from independent recomputation (${replay.status})`);
    }
    const queryById = indexById(list(specification.queryModule?.queries));
    const sourceById = indexById(sourceMappings);
    const approvalByQuery = new Map(approvals.map(item => [item.operationId,item]));
    const authorizationBlocker = queryId => add('RELEASE_KNOWLEDGE_AUTHORIZATION_UNVERIFIED',
      `Readback query ${queryId} lacks query permissions, source review or binding review for the same working version.`, {objectId:queryId});
    for (const grant of Object.values(grants)) {
      if (!scoped.objects.has(grant.queryId)) continue;
      const query = queryById.get(grant.queryId);
      const approval = approvalByQuery.get(grant.queryId);
      const source = sourceById.get(approval?.obligationId);
      if (!replay.verification || !query || !approval || !source?.reviewId || source.reviewId !== handoff.sourceReview?.id
        || source.disposition !== 'confirmed-in-scope' || !grant.basis.every(id => source.sourceIds.includes(id))
        || canonicalHash(query) !== approval.queryPolicyHash) authorizationBlocker(grant.queryId);
    }
    for (const contribution of replay.contributions) {
      const access = contribution.kind === 'authorized-query' ? contribution.access : contribution.projectCheck?.access;
      if (!access || !scoped.objects.has(access.queryId)) continue;
      const approval = approvalByQuery.get(access.queryId);
      const grant = grants[contribution.kind === 'authorized-query' ? contribution.bindingId
        : approval?.readbackBindingIds?.find(id => canonicalHash(grants[id] ?? null) === access.grantHash)];
      if (!grant || !approval || grant.queryId !== access.queryId || canonicalHash(grant) !== access.grantHash
        || !same(grant.basis, access.basis) || !access.queryHashes.includes(approval.queryPolicyHash)) authorizationBlocker(access.queryId);
    }
    if (knowledge.migration !== undefined) {
      const migration = knowledge.migration;
      if (!record(migration) || !Array.isArray(migration.oldPins) || !same(migration.newPins ?? null, pins)
        || !Array.isArray(migration.retainedDecisionIds) || migration.retainedDecisionIds.some(id => !space.decisions.some(decision => decision.id === id))
        || !Array.isArray(migration.conflicts) || migration.conflicts.length) throw new Error("The knowledge adoption migration has unresolved conflicts or does not bind the current decisions.");
    }
    const bindingById = indexById(knowledge.bindings);
    for (const entry of knowledge.residual) {
      const binding = bindingById.get(entry.bindingId);
      const inScope = !binding || scoped.objects.has(binding.fieldId) || scoped.objects.has(binding.entityId);
      if (entry.code === 'SYSTEM_EVIDENCE_REQUIRED') {
        future.push({id:entry.id, kind:'knowledge-system-evidence', targetId:entry.obligationId ?? entry.bindingId ?? null,
          stage:FUTURE_STAGE, status:'pending_implementation_validation', contractHash:canonicalHash(entry)});
      } else if (inScope && !(entry.code === 'RECORDED_VALUE_SEMANTICS_REVIEW'
        && decisions.resolved.some(item => item.holeId === entry.holeId && item.active))) {
        add('RELEASE_KNOWLEDGE_RESIDUAL', `A knowledge rule leaves an incomplete obligation for this iteration: ${entry.id} (${entry.code})`, {objectId:entry.id});
      }
    }
    return {instances, bridge:{pins, bindingHash:knowledge.baseline.bindingHash,
      snapshotHash:canonicalHash(knowledge), verification:replay.verification ?? null, closureHash:canonicalHash(closure.obligations)}, future};
  } catch (error) {
    add('RELEASE_KNOWLEDGE_INVALID', error.message);
    return {instances, bridge:null, future:[]};
  }
}
