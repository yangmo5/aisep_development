import {canonicalHash} from '../../identity.mjs';
import {runTrajectory} from '../projectors.mjs';
import {resolveReadbackAccess} from './access.mjs';
import {bindHistoryCheck, historyStatePreserved} from './history.mjs';
import {bindRelatedCheck, relatedStateMatches} from './related.mjs';
import {verifyCollectionReadback} from './collection-readback.mjs';
const tag = value => canonicalHash(value).slice(0, 24);
export const bindingKey = (binding, kind) => {
  const {scopeId, entityId, fieldId, audienceId, roleIds = []} = binding;
  return kind === 'save-path' ? [scopeId, entityId, fieldId] : [scopeId, entityId, fieldId, audienceId ?? null, [...roleIds].sort()];
};
export const obligationIdFor = (binding, kind) => `obligation.kb.${kind}.${tag(bindingKey(binding, kind))}`;

export function knowledgeSource(space, release, reference) {
  const id = `source.kb.${tag([release.hash, reference.id])}`;
  if (!space.sources.some(source => source.id === id)) space.sources.push({id, kind: 'knowledge',
    clauseIds: [reference.clauseId], text: reference.text});
  return id;
}

function writerFor(space, candidates, binding) {
  const trajectory = space.trajectories.find(entry => entry.id === binding.writeScenario?.trajectoryId);
  const stepIndex = trajectory?.steps.findIndex(step => step.id === binding.writeScenario?.stepId) ?? -1;
  const step = trajectory?.steps[stepIndex];
  if (step?.kind !== 'action' || stepIndex + 3 > 64) return null;
  if (!candidates.every(candidate => candidate.model.actions.some(action => action.id === step.actionId
    && action.entityId === binding.entityId && action.effects.some(effect => effect.fieldId === binding.fieldId)))) return null;
  return {trajectory, steps: trajectory.steps.slice(0, stepIndex + 1), step};
}

function addObserver(space, stageId, observer) {
  space.observers.push({...observer, includeIn: [stageId]});
  space.stageContracts.find(stage => stage.id === stageId).observerIds.push(observer.id);
  return observer.id;
}

function interfaceObserver(space, stageId, id, title, {actions = [], queries = [], fields = []}) {
  return addObserver(space, stageId, {id, kind: 'interface-shape', title,
    projection: {kind: 'interface', actions, queries, fields, includeRoles: true, includeFieldTypes: true}});
}

function openHole(space, id, title, kind, stageId, basis, affects, details) {
  const stage = space.stageContracts.find(entry => entry.id === stageId);
  space.holes.push({id, kind, title, question: title, status: 'undecided', basis, affects,
    decisionRole: stage.decisionAuthorityRole, targetStageId: stageId, ...details});
}

function readbackTrajectory(space, binding, writer, query, stageId, suffix) {
  const {queryId, roleIds} = query.access;
  const id = `trajectory.kb.${suffix}`;
  const read = {kind: 'query', label: "Query after saving", queryId, input: {}};
  const allowed = `step.kb.allowed.${suffix}`;
  const denied = `step.kb.denied.${suffix}`;
  space.trajectories.push({id, name: "Authorized readback and denial after saving", description: "Reuse the project write scenario and read back as the bound roles.", initial: writer.trajectory.initial,
    steps: [...writer.steps, {...read, id: allowed, actorRoles: [roleIds[0]]}, {...read, id: denied, actorRoles: query.deniedRoles}]});
  const observerId = addObserver(space, stageId, {id: `observe.kb.trace.${suffix}`, kind: 'trajectory', title: "Save and read back",
    projection: {kind: 'trajectory', trajectoryId: id, queryIds: [queryId], observes: [
      {stepId: writer.step.id, source: 'field', fieldId: binding.fieldId, as: 'stored'},
      {stepId: allowed, source: 'status', as: 'authorized'}, {stepId: denied, source: 'status', as: 'unauthorized'},
    ]}});
  return {trajectoryId: id, observerId, writeStepId: writer.step.id, allowedStepId: allowed, deniedStepId: denied};
}

export function projectContributions(space, groups, candidates, bindings, accessContext) {
  const contributions = [];
  const residual = [];
  const queryByBinding = new Map();
  const traceByBinding = new Map();
  const register = (entry, code, detail) => residual.push({id: `${entry.obligationId}.${code.toLowerCase()}`, ...entry, code,
    ...(detail ? {detail} : {})});
  for (const group of groups) {
    const {kind, binding, basis, obligationId} = group;
    const entry = {kind, obligationId, bindingId: binding.id, scopeId: binding.scopeId,
      entityId: binding.entityId, fieldId: binding.fieldId, audienceId: binding.audienceId ?? null};
    const suffix = tag(bindingKey(binding, kind));
    const stageId = binding.stages?.[kind === 'restart' ? 'validation' : 'behavior'];
    const stage = space.stageContracts.find(stage => stage.id === stageId);
    contributions.push(entry);
    if (!stage) {
      register(entry, 'STAGE_BINDING_REQUIRED');
      continue;
    }
    const writer = ['save-path', 'readback-scenario'].includes(kind) ? writerFor(space, candidates, binding) : null;
    let targetId;
    let nativeKind = 'observation';
    switch (kind) {
      case 'save-path': {
        const cases = binding.collectionReadback?.cases ?? [];
        const actions = [...new Set(cases.flatMap(({scenario, checks}) => checks.filter(check => check.writeStepId)
          .map(check => scenario.steps.find(step => step.id === check.writeStepId)?.actionId).filter(Boolean)))].sort();
        if (actions.length) {
          targetId = interfaceObserver(space, stageId, `observe.kb.save.${suffix}`, "Persistent-field write path", {actions, fields: [binding.fieldId]});
          entry.writeActionIds = actions;
          break;
        }
        if (!writer) break;
        targetId = interfaceObserver(space, stageId, `observe.kb.save.${suffix}`, "Persistent-field write path", {actions: [writer.step.actionId], fields: [binding.fieldId]});
        Object.assign(entry, {writeActionId: writer.step.actionId});
        break;
      }
      case 'authorized-query': {
        const query = resolveReadbackAccess({binding, candidates, ...accessContext});
        if (!query.access) {
          register(entry, query.code);
          continue;
        }
        const {access} = query;
        queryByBinding.set(binding.id, query);
        Object.assign(entry, {queryId: access.queryId, access});
        targetId = interfaceObserver(space, stageId, `observe.kb.query.${suffix}`, "Project-authorized readback query", {
          queries: [access.queryId], fields: [binding.fieldId],
        });
        break;
      }
      case 'readback-scenario': {
        const query = queryByBinding.get(binding.id);
        if (query && binding.collectionReadback && binding.collectionReadback.queryId === query.access.queryId) {
          targetId = interfaceObserver(space, stageId, `observe.kb.trace.${suffix}`, "Original-query readback and denial after saving", {
            queries: [query.access.queryId], fields: [binding.fieldId],
          });
          entry.collectionReadback = binding.collectionReadback;
          traceByBinding.set(binding.id, {collection: true});
          break;
        }
        if (!query || !writer) break;
        if (!query.canCheckSnapshot) {
          register(entry, 'READBACK_EXPECTATION_REQUIRED');
          continue;
        }
        const trace = readbackTrajectory(space, binding, writer, query, stageId, suffix);
        traceByBinding.set(binding.id, trace);
        Object.assign(entry, trace);
        targetId = trace.observerId;
        nativeKind = 'behavior';
        break;
      }
      case 'readback-choice': {
        const holeId = binding.choiceHoleId ?? `hole.kb.readback-value.${suffix}`;
        if (binding.choiceHoleId && !space.holes.some(hole => hole.id === holeId && hole.kind === 'value')) break;
        if (!binding.choiceHoleId) openHole(space, holeId, "Read back the event-time value or the current value?", 'value', stageId, basis,
          traceByBinding.has(binding.id) ? [traceByBinding.get(binding.id).observerId] : [], {valueType: 'enum', domain: [
            {value: 'recorded-value', label: "Event-time value", consequence: "Retain event-time records and the corresponding verification path."},
            {value: 'current-value', label: "Current value", consequence: "Read back the current state of the saved field."},
          ]});
        Object.assign(entry, {holeId, policyId: 'readback-value'});
        targetId = holeId;
        nativeKind = 'decision';
        break;
      }
      case 'restart': {
        const trace = traceByBinding.get(binding.id);
        if (!trace) break;
        if (trace.collection) {
          register(entry, 'SYSTEM_EVIDENCE_REQUIRED');
          continue;
        }
        targetId = addObserver(space, stageId, {id: `observe.kb.restart.${suffix}`, kind: 'system-validation', title: "Persistence and readback after process restart",
          projection: {kind: 'system-validation', trajectoryId: trace.trajectoryId, checks: ['persistence-readback']}});
        nativeKind = 'validation';
        register(entry, 'SYSTEM_EVIDENCE_REQUIRED');
        break;
      }
      case 'history-continuity':
      case 'related-readback': {
        const history = kind === 'history-continuity';
        const related = !history && bindings.get(binding.relatedBindingId);
        if (!history && (!related || related.id === binding.id || related.scopeId !== binding.scopeId)) break;
        const reference = history ? binding.historyObserverId : binding.relatedObserverId;
        const observer = space.observers.find(item => item.id === reference && item.kind === 'trajectory' && item.includeIn.includes(stageId));
        const fieldIds = observer?.projection.observes.filter(item => item.source === 'field').map(item => item.fieldId) ?? [];
        if (!fieldIds.includes(binding.fieldId) || (related && !fieldIds.includes(related.fieldId))) break;
        targetId = observer.id;
        nativeKind = 'behavior';
        const checkContext = {space, binding, related, bindings, observer, candidates, accessContext};
        const proof = history ? bindHistoryCheck(checkContext) : bindRelatedCheck(checkContext);
        if (!proof.projectCheck) {
          register(entry, proof.code, proof.detail);
          continue;
        }
        Object.assign(entry, proof);
        break;
      }
    }
    if (!targetId) {
      const code = {
        'save-path': 'TYPED_WRITE_SCENARIO_REQUIRED',
        'readback-scenario': 'READBACK_INPUTS_REQUIRED', 'readback-choice': 'PROJECT_VALUE_HOLE_REQUIRED',
        restart: 'READBACK_TRAJECTORY_REQUIRED', 'history-continuity': 'HISTORY_OBSERVER_REQUIRED', 'related-readback': 'RELATED_BINDING_AND_OBSERVER_REQUIRED',
      }[kind];
      register(entry, code);
      continue;
    }
    entry.targetId = targetId;
    entry.targetStageId = stageId;
    const pins = [...new Set(group.supports.map(support => support.pin.hash))].sort();
    const produced = {id: obligationId, kind: nativeKind, targetId, targetStageId: stageId, discharge: `bridge:${kind}`};
    // The kernel rejects different derivations for one obligation id. One native rule references all active sources.
    space.base.knowledgeModuleInstances.push({id: `instance.kb.${kind}.${suffix}`, moduleId: 'knowledge.scoped-persisted-fact',
      title: kind, version: `pins:${pins.join('+')}`, sourceRefs: basis,
      bindings: {F: binding.fieldId, S: binding.scopeId, ...(binding.audienceId ? {A: binding.audienceId} : {})},
      requires: [{kind: 'capability', capabilityKind: 'fact.persist', factBinding: 'F'},
        ...(kind === 'save-path' ? [] : [{kind: 'capability', capabilityKind: 'fact.promised-later-observation', factBinding: 'F', audienceBinding: 'A'}])],
      rules: [{id: `rule.kb.${kind}`, title: kind, produces: [produced]}],
    });
    stage.mandatoryObligationIds.push(obligationId);
    space.finalDeliveryChecklist.unconditionalObligationIds.push(obligationId);
  }
  return {contributions, residual};
}

export function checkReadbackScenarios(space, candidates, contributions) {
  const failures = [];
  for (const entry of contributions.filter(entry => entry.collectionReadback)) {
    for (const candidate of candidates) {
      if (!verifyCollectionReadback(candidate, entry)) failures.push({code: 'READBACK_SCENARIO_UNSATISFIED', objectId: entry.targetId,
        candidateId: candidate.id, queryId: entry.collectionReadback.queryId});
    }
  }
  for (const entry of contributions.filter(entry => entry.kind === 'readback-scenario' && entry.trajectoryId)) {
    for (const candidate of candidates) {
      const run = runTrajectory(space, candidate, entry.trajectoryId);
      const write = run.steps.find(step => step.id === entry.writeStepId);
      const allowed = run.queries.find(step => step.stepId === entry.allowedStepId);
      const denied = run.queries.find(step => step.stepId === entry.deniedStepId);
      const stored = write?.after?.[entry.fieldId];
      if (run.error || write?.status !== 'allowed' || !Object.hasOwn(write?.after ?? {}, entry.fieldId)
        || allowed?.status !== 'allowed' || canonicalHash(allowed.rows) !== canonicalHash([{value: stored}]) || denied?.status !== 'denied') {
        failures.push({code: 'READBACK_SCENARIO_UNSATISFIED', objectId: entry.targetId, candidateId: candidate.id,
          trajectoryId: entry.trajectoryId, write: write?.status ?? null, allowed: allowed?.status ?? null, denied: denied?.status ?? null,
          reason: run.error ?? null});
      }
    }
  }
  for (const entry of contributions.filter(entry => entry.projectCheck)) {
    for (const candidate of candidates) {
      const run = runTrajectory(space, candidate, entry.trajectoryId);
      for (const [index, expected] of entry.projectCheck.queries.entries()) {
        const prior = entry.projectCheck.queries[index - 1];
        if (entry.kind === 'history-continuity' && !historyStatePreserved(run, entry.projectCheck, expected, prior)) {
          failures.push({code: 'HISTORY_WRITE_DID_NOT_PRESERVE_RECORDS', objectId: entry.targetId, candidateId: candidate.id,
            trajectoryId: entry.trajectoryId, writeStepId: expected.afterWriteStepId, stepId: expected.stepId});
        }
        if (entry.kind === 'related-readback' && !relatedStateMatches(run, candidate, entry.projectCheck, expected)) {
          failures.push({code: 'RELATED_WRITE_DOES_NOT_MATCH_EXPECTATION', objectId: entry.targetId, candidateId: candidate.id,
            trajectoryId: entry.trajectoryId, writeStepId: expected.afterWriteStepId, stepId: expected.stepId});
        }
        const observation = run.queries.find(step => step.stepId === expected.stepId);
        if (run.error || observation?.status !== 'allowed' || canonicalHash(observation.rows) !== canonicalHash(expected.rows)) {
          failures.push({code: 'PROJECT_READBACK_EXPECTATION_FAILED', objectId: entry.targetId, kind: entry.kind, candidateId: candidate.id,
            trajectoryId: entry.trajectoryId, stepId: expected.stepId, expected: expected.rows,
            actual: observation?.rows ?? null, actualStatus: observation?.status ?? null, reason: run.error ?? null});
        }
      }
    }
  }
  return failures;
}
