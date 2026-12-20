import {canonicalHash} from '../../identity.mjs';
import {buildCandidates, candidateDefaults, isHoleActive, legalHoleValues} from '../materialize.mjs';
import {deriveObligationClosure} from '../closure.mjs';
import {currentDecision, effectiveHoleDecision} from '../stage.mjs';
import {buildInitialState, projectObserver, runTrajectory} from '../projectors.mjs';
import {FUTURE_STAGE, indexById, iso, list, own, same, scopeFor, text} from './contracts.mjs';

export function authorized(space, hole, decision) {
  return decision?.authority?.source === 'user' && decision.authority.role === hole.decisionRole
    && decision.authority.scopeId === space.scope.id && iso(decision.recordedAt)
    && decision.atRevision <= space.revision && list(decision.basisSourceIds).length > 0
    && (!hole.basis.length || decision.basisSourceIds.some(id => hole.basis.includes(id)));
}

function scopeSignature({scope, index}, space, candidate, closure) {
  const included = new Set(scope.objectIds);
  const operations = new Set(scope.operationIds);
  return canonicalHash({
    requiredCapabilities:scope.requiredCapabilityIds,
    objects:index.nodes.filter(node => included.has(node.id)).map(node => ({id:node.id, hash:node.contentHash})),
    defaults:Object.fromEntries(Object.entries(candidateDefaults(space, candidate)).filter(([id]) => included.has(id))),
    // Conservatively retain all native applicable knowledge/seed dependencies. A branch must not suppress a check.
    obligations:closure.obligations.filter(item => item.activeInCandidateIds.includes(candidate.id)).map(item => item.obligationHash),
    projections:space.observers.filter(observer => relevantObserver(space, observer, operations, included)
      && observer.kind !== 'system-validation').map(observer => {
      const projection = scopedProjection(space, observer, operations, included);
      const {hash, error} = projectObserver(space, candidate, {...observer, projection});
      if (error || !hash) throw new Error(`Cannot prove scoped projection for ${observer.id}`);
      return hash;
    }),
  });
}

function hasModeledAlternatives(hole, fragments) {
  const choices = hole.kind === 'fragment' ? hole.alternatives : list(hole.domain);
  return choices.some(choice => {
    const fragment = fragments.get(choice.fragmentId);
    return fragment && (Object.values(fragment.model).some(entries => list(entries).length)
      || Object.keys(fragment.defaults).length || Object.keys(fragment.slots).length);
  });
}

export function decisionsFor({space, candidate, handoff, specificationFor, scoped, closure, add}) {
  const resolved = [];
  const excluded = [];
  const verifyDisjoint = [];
  const fragments = indexById(space.fragments);
  const observers = indexById(space.observers);
  const operations = new Set(scoped.scope.operationIds);
  for (const hole of space.holes) {
    const active = isHoleActive(hole, candidate.assignment);
    const decision = currentDecision(space, hole);
    if (hole.status === 'resolved') {
      if (!authorized(space, hole, decision) || hole.resolution.decisionId !== decision?.id
        || !same(hole.resolution.value, decision?.value ?? null)
        || (active && (!own(candidate.assignment, hole.id) || !same(candidate.assignment[hole.id], decision.value)))) {
        add('RELEASE_DECISION_INVALID', `Hole ${hole.id} lacks a current user decision matching the working selection.`, {objectId:hole.id});
      } else resolved.push({holeId:hole.id, decisionId:decision.id, value:decision.value, active});
      continue;
    }
    if (!active) {
      excluded.push({holeId:hole.id, reason:'inactive-condition', condition:hole.activeWhen});
      continue;
    }
    const disposition = hole.status === 'out_of_scope'
      ? space.decisions.findLast(entry => entry.op === 'scopeChange' && entry.holeId === hole.id)
      : effectiveHoleDecision(space, hole.id);
    const optedOut = hole.status === 'out_of_scope' || (hole.status === 'deferred' && disposition?.op === 'defer'
      && disposition.targetStageId === hole.deferredToStageId);
    const explicitExclusion = optedOut && authorized(space, hole, disposition) && text(disposition.note);
    const modeled = hasModeledAlternatives(hole, fragments);
    const declaresCurrentImpact = hole.affects.some(id => relevantObserver(space, observers.get(id), operations, scoped.objects));
    if (explicitExclusion && declaresCurrentImpact && !modeled) {
      add('RELEASE_DECISION_AFFECTS_SCOPE', `Hole ${hole.id} declares an impact on this iteration; an unmaterialized option cannot establish that it may be deferred.`, {objectId:hole.id});
      continue;
    }
    const uncheckedOutside = hole.status === 'undecided' && !disposition && modeled && !declaresCurrentImpact;
    if (!explicitExclusion && !uncheckedOutside) {
      add('RELEASE_DECISION_REQUIRED', `Hole ${hole.id} still requires a valid decision for this iteration or an authorized disposition with scope evidence.`, {objectId:hole.id});
      continue;
    }
    verifyDisjoint.push(hole.id);
    excluded.push({holeId:hole.id, ...(explicitExclusion ? {decisionId:disposition.id} : {}), reason:'scope-proof-pending'});
  }
  if (verifyDisjoint.length) {
    let disjoint = false;
    try {
      const probe = structuredClone(space);
      for (const hole of probe.holes) if (verifyDisjoint.includes(hole.id)) hole.status = 'undecided';
      // Test every feasible combination, including branches that activate a previously inactive child.
      const budget = probe.universe.maxCandidates;
      const alternatives = buildCandidates(probe, {maxCandidates:budget, maxMaterializations:budget});
      const expected = scopeSignature(scoped, space, candidate, closure);
      disjoint = alternatives.status === 'sat' && alternatives.invalidCandidates.length === 0
        && alternatives.candidates.every(alternative => {
          const issues = [];
          const result = scopeFor({space, candidate:alternative, specification:specificationFor(alternative), handoff, add(code) { issues.push(code); }});
          if (!result || issues.length) return false;
          const nextClosure = deriveObligationClosure(space, {status:'sat', candidates:[alternative]});
          return scopeSignature(result, space, alternative, nextClosure) === expected;
        });
    } catch {
      // An unsupported proof or invalid branch cannot authorize exclusion.
    }
    for (const entry of excluded.filter(item => item.reason === 'scope-proof-pending')) {
      if (!disjoint) add(entry.decisionId ? 'RELEASE_DECISION_AFFECTS_SCOPE' : 'RELEASE_DECISION_REQUIRED',
        `Cannot establish that hole ${entry.holeId} has no effect on this iteration.`, {objectId:entry.holeId});
      else entry.reason = entry.decisionId ? 'authorized-and-scope-invariant' : 'outside-scope-with-proven-invariance';
    }
  }
  return {resolved, excluded};
}

export function checkAssignment(space, assignment, add) {
  const holes = indexById(space.holes);
  for (const id of Object.keys(assignment)) if (!holes.has(id)) add('RELEASE_ASSIGNMENT_INVALID', `The candidate includes an unknown hole: ${id}`, {objectId:id});
  for (const hole of space.holes) {
    const active = isHoleActive(hole, assignment);
    const included = own(assignment, hole.id);
    const enabled = ['resolved', 'deferred', 'undecided'].includes(hole.status);
    if (included && (!active || !enabled || !legalHoleValues(hole).some(value => same(value, assignment[hole.id])))) {
      add('RELEASE_ASSIGNMENT_INVALID', `Candidate hole ${hole.id} is outside the legal domain for the active branch.`, {objectId:hole.id});
    } else if (active && enabled && !included) {
      add('RELEASE_ASSIGNMENT_INVALID', `The candidate lacks an assignment for active hole ${hole.id}.`, {objectId:hole.id});
    }
  }
}

const operation = step => step.actionId ?? step.queryId ?? null;
const sameStep = (step, declaration) => operation(step) === operation(declaration)
  && step.input !== undefined && same(step.input, declaration.input)
  && (step.actorId ?? null) === (declaration.actorId ?? null)
  && same([...list(step.actorRoles)].sort(), [...declaration.actorRoles].sort());

function scopedProjection(space, observer, operationIds, objectIds) {
  const projection = observer.projection;
  if (projection.kind === 'interface') return {...projection, actions:projection.actions.filter(id => operationIds.has(id)),
    queries:projection.queries.filter(id => operationIds.has(id)), fields:projection.fields.filter(id => objectIds.has(id))};
  const trajectory = space.trajectories.find(entry => entry.id === projection.trajectoryId);
  const steps = new Set(list(trajectory?.steps).filter(step => operationIds.has(operation(step))).map(step => step.id));
  return {...projection, queryIds:list(projection.queryIds).filter(id => operationIds.has(id)), observes:list(projection.observes)
    .filter(item => steps.has(item.stepId) && (item.source !== 'field' || objectIds.has(item.fieldId)))};
}

function relevantObserver(space, observer, operationIds, objectIds) {
  if (!observer) return false;
  const projection = observer.projection;
  if (projection.kind === 'interface') return [...projection.actions, ...projection.queries].some(id => operationIds.has(id))
    || projection.fields.some(id => objectIds.has(id));
  const trajectory = space.trajectories.find(entry => entry.id === projection.trajectoryId);
  return list(trajectory?.steps).some(step => operationIds.has(operation(step)))
    || list(projection.queryIds).some(id => operationIds.has(id));
}

function observerScenario(space, candidate, observer, scenarios, scoped, conditional) {
  const projection = observer.projection;
  const operationIds = new Set(scoped.scope.operationIds);
  if (projection.kind === 'interface') {
    const {error, hash} = projectObserver(space, candidate, {...observer,
      projection:scopedProjection(space, observer, operationIds, scoped.objects)});
    return error ? null : {kind:'interface-projection', projectionHash:hash};
  }
  const trajectory = space.trajectories.find(entry => entry.id === projection.trajectoryId);
  if (!trajectory) return null;
  const run = runTrajectory(space, candidate, trajectory.id);
  if (run.error || (conditional && run.applicability?.status === 'not_applicable')) return null;
  const initial = buildInitialState(space, candidate, trajectory);
  const expectedInitial = Object.entries(initial).filter(([id]) => scoped.objects.has(id));
  const steps = run.steps.filter(step => operationIds.has(operation(step)));
  const rawSteps = indexById(trajectory.steps);
  const queryIds = list(projection.queryIds).filter(id => operationIds.has(id));
  if (!steps.length && !queryIds.length) return null;
  for (const scenario of scenarios) {
    if (!expectedInitial.every(([id,value]) => own(scenario.initialWorld, id) && same(scenario.initialWorld[id],value))) continue;
    if (!queryIds.every(id => scenario.steps.some(step => step.queryId === id))) continue;
    let at = -1;
    const hasObservations = steps.every(step => {
      const input = step.kind === 'query' ? rawSteps.get(step.id)?.input : step.input;
      at = scenario.steps.findIndex((declaration, index) => index > at && sameStep({...step, input}, declaration));
      if (at < 0) return false;
      const expected = scenario.steps[at].expect;
      return list(projection.observes).filter(entry => entry.stepId === step.id).every(entry => {
        if (entry.source === 'field') return !scoped.objects.has(entry.fieldId) || own(expected.state ?? {}, entry.fieldId);
        return own(expected, entry.source);
      });
    });
    if (hasObservations) return {kind:'scenario-replay', scenarioId:scenario.id, declarationHash:canonicalHash(scenario)};
  }
  return null;
}

export function obligationsFor({space, candidate, specification, closure, scoped, decisions, conditional = false, add}) {
  const observers = indexById(space.observers);
  const operations = new Set(scoped.scope.operationIds);
  const result = {current:[], future:[], outsideScope:[], inactive:[]};
  const decisionHoles = new Set(decisions.resolved.map(item => item.holeId));
  const excludedHoles = new Set(decisions.excluded.map(item => item.holeId));
  for (const item of closure.obligations) {
    const summary = {id:item.id, targetId:item.targetId, targetStageId:item.targetStageId, obligationHash:item.obligationHash};
    if (!item.activeInCandidateIds.includes(candidate.id)) {
      result.inactive.push(summary);
      continue;
    }
    const observer = observers.get(item.targetId);
    const relevant = observer ? relevantObserver(space, observer, operations, scoped.objects) : true;
    let receipt = null;
    if (item.kind === 'validation' && observer?.kind === 'system-validation') {
      result.future.push({...summary, stage:FUTURE_STAGE, status:'pending_implementation_validation',
        contractHash:canonicalHash(observer), checks:[...observer.projection.checks], sourceIds:[...item.basis]});
      continue;
    }
    if (item.kind === 'decision' || item.kind === 'structure') {
      if (excludedHoles.has(item.targetId)) { result.outsideScope.push(summary); continue; }
      if (decisionHoles.has(item.targetId)) receipt = {kind:'effective-decision'};
    } else if (item.kind === 'observation' || item.kind === 'behavior') {
      if (!relevant) { result.outsideScope.push(summary); continue; }
      if (observer) receipt = observerScenario(space, candidate, observer, specification.scenarios, scoped, conditional);
    } else if (item.kind === 'required-capability' && scoped.available.has(item.targetId)) {
      receipt = {kind:'materialized-capability'};
    }
    if (!receipt) add('RELEASE_OBLIGATION_UNDISCHARGED', `Iteration obligation ${item.id} lacks a recomputable disposition or an independent expected scenario.`, {objectId:item.id});
    else result.current.push({...summary, ...receipt});
  }
  return result;
}
