import {inspectJSON,validateStructure} from '../../../dsl/schema.mjs';
import {canonicalHash} from '../../identity.mjs';
import {scenarioV2Schema} from '../../scenario-v2.mjs';
import {isHoleActive,legalHoleValues,materializeCandidate} from '../materialize.mjs';
import {isSafeSpaceId,spaceIdentity} from '../schema.mjs';
import {currentDecision} from '../stage.mjs';
import {authorized} from './boundary.mjs';
import {closed,indexById,ids,iso,list,record,same,sorted} from './contracts.mjs';

export const SCENARIO_APPLICABILITY_BINDING_SCHEMA = 'aisep-release-scenario-binding/1';
const operationId = step => step.actionId ?? step.queryId;
const issue = (code,message,objectId,path) => ({code,message,objectId,path});

function linkedSources(space, scenario, trajectory, obligationIds) {
  const obligations = indexById(list(space.sourceLedger?.obligations));
  const clauses = indexById(list(space.sourceLedger?.clauses));
  const sources = indexById(list(space.sources));
  const selected = [];
  for (const id of obligationIds) {
    const obligation = obligations.get(id);
    const clause = clauses.get(obligation?.clauseId);
    const evidence = list(obligation?.basis).flatMap(id => {
      const source = sources.get(id);
      return source && list(clause?.sourceIds).includes(id) && scenario.sourceRefs.includes(id)
        && list(trajectory.sourceRefs).includes(id) && source.text?.includes(clause.text) ? [source] : [];
    });
    if (!['behavior','policy','observation','exception','example'].includes(obligation?.kind)
      || !list(clause?.obligationIds).includes(id) || !evidence.length) return null;
    selected.push({obligation,clause,evidence:evidence.sort((a,b) => a.id.localeCompare(b.id))});
  }
  return selected;
}

// The trajectory supplies the condition and a separate, source-linked witness for the concrete case.
// V2 alone carries the full independent assertions, including exact command state and query rows.
function matchesTrajectory(trajectory, scenario) {
  return record(trajectory.initial?.values) && same(trajectory.initial.values,scenario.initialWorld) && trajectory.steps.length === scenario.steps.length
    && trajectory.steps.every((step,index) => {
      const given = scenario.steps[index];
      return operationId(step) === operationId(given) && step.kind === (given.kind === 'command' ? 'action' : 'query')
        && (step.actorId ?? null) === (given.actorId ?? null) && !Object.hasOwn(step,'actorRolesByAction')
        && !Object.keys(step.inputFrom ?? {}).length && Array.isArray(step.actorRoles)
        && same(sorted(step.actorRoles),sorted(given.actorRoles)) && record(step.input) && same(step.input,given.input)
        && step.expect?.status === given.expect.status;
    });
}

function affectedCommands(space, candidate, hole, expectedBranch, commandIds, execution) {
  const signature = version => new Map(version.model.actions.filter(action => commandIds.has(action.id))
    .map(({id,allowedRoles,inputFields,guard,effects,notices}) => [id,{allowedRoles,inputFields,guard:guard ?? null,effects,notices:notices ?? []}]));
  const required = expectedBranch.assignment[hole.id];
  const current = candidate.assignment[hole.id];
  const comparisons = same(required,current) ? legalHoleValues(hole).filter(value => !same(value,required)) : [current];
  const expectedSignature = signature(expectedBranch);
  return sorted(comparisons.flatMap(value => {
    const alternative = materializeCandidate(space,{...expectedBranch.assignment,[hole.id]:value},execution);
    if (!alternative.valid) return [];
    const other = signature(alternative);
    return [...commandIds].filter(id => !same(expectedSignature.get(id) ?? null,other.get(id) ?? null));
  }));
}

export function requirementsScenarioApplicabilityBasis({space,candidate,scenario,trajectoryId,sourceObligationIds} = {}) {
  const reject = (code,message,path = '/scenarioApplicabilityBindings') => ({ok:false,basis:null,diagnostics:[issue(code,message,scenario?.id,path)]});
  if (!record(space) || !candidate?.valid || !record(candidate.assignment) || !isSafeSpaceId(scenario?.id)
    || !isSafeSpaceId(trajectoryId) || !ids(sourceObligationIds) || !sourceObligationIds.length
    || sourceObligationIds.some(id => !isSafeSpaceId(id)) || inspectJSON(scenario).length
    || validateStructure(scenario,scenarioV2Schema).length) {
    return reject('RELEASE_SCENARIO_BINDING_INVALID',"A scenario association requires a complete independent scenario declaration, the current working candidate and original-source obligations.");
  }
  const trajectory = list(space.trajectories).find(item => item.id === trajectoryId);
  const assignment = trajectory?.applicableAssignment;
  if (!record(assignment) || !Object.keys(assignment).length || !Array.isArray(trajectory.steps) || !matchesTrajectory(trajectory,scenario)) {
    return reject('RELEASE_SCENARIO_TRAJECTORY_INVALID',"A conditional trajectory must preserve the same initial state, roles, inputs, order and expected state.");
  }
  const execution = {implementationHash:candidate.specIdentity?.implementationHash};
  const current = materializeCandidate(space,candidate.assignment,execution);
  const selected = linkedSources(space,scenario,trajectory,sorted(sourceObligationIds));
  if (!selected) return reject('RELEASE_SCENARIO_SOURCE_INVALID',"The conditional trajectory and scenario must reference the same declared original-source obligation.");
  const sourceIds = new Set(selected.flatMap(item => item.evidence.map(source => source.id)));
  const holes = indexById(list(space.holes));
  const commandIds = new Set(scenario.steps.filter(step => step.kind === 'command').map(operationId));
  for (const [holeId,expected] of Object.entries(assignment)) {
    const hole = holes.get(holeId);
    if (!hole || !legalHoleValues(hole).some(option => same(option,expected))
      || !list(hole.basis).some(id => sourceIds.has(id))) {
      return reject('RELEASE_SCENARIO_CONDITION_INVALID',`A conditional trajectory requires a business hole from the same source and a legal alternative: ${holeId}。`);
    }
    const decision = currentDecision(space,hole);
    if (hole.status !== 'resolved' || !isHoleActive(hole,candidate.assignment) || !Object.hasOwn(candidate.assignment,holeId)
      || !authorized(space,hole,decision) || decision.id !== hole.resolution?.decisionId
      || !same(decision.value,hole.resolution.value) || !same(decision.value,candidate.assignment[holeId])
      || !legalHoleValues(hole).some(value => same(value,decision.value))) {
      return reject('RELEASE_SCENARIO_DECISION_REQUIRED',`A scenario condition requires a current in-scope user decision matching the candidate value: ${holeId}。`);
    }
  }
  if (!current.valid || current.id !== candidate.id || current.specHash !== candidate.specHash) {
    return reject('RELEASE_SCENARIO_BINDING_STALE',"The current candidate identity differs from the working space.");
  }
  const expectedBranch = materializeCandidate(space,{...candidate.assignment,...assignment},execution);
  if (!expectedBranch.valid) return reject('RELEASE_SCENARIO_CONDITION_INVALID',"The scenario precondition does not form a legal business branch.");
  const actions = indexById(expectedBranch.model.actions);
  const queries = indexById(list(expectedBranch.queryModule?.queries));
  if (trajectory.steps.some(step => step.kind === 'query' ? !queries.has(step.queryId)
    : !actions.has(step.actionId) || (step.entityId !== undefined && actions.get(step.actionId).entityId !== step.entityId))) {
    return reject('RELEASE_SCENARIO_TRAJECTORY_INVALID',"A conditional trajectory must reference the original commands and queries in that policy branch.");
  }
  const affectedOperationIds = [];
  for (const holeId of Object.keys(assignment)) {
    const hole = holes.get(holeId);
    const affected = affectedCommands(space,candidate,hole,expectedBranch,commandIds,execution);
    if (!isHoleActive(hole,expectedBranch.assignment) || !affected.length) {
      return reject('RELEASE_SCENARIO_CONDITION_UNRELATED',`The alternative policy for a scenario condition must actually affect a command in the scenario: ${holeId}。`);
    }
    affectedOperationIds.push(...affected);
  }
  const basis = {scenarioId:scenario.id,declarationHash:canonicalHash(scenario),trajectoryId,trajectoryHash:canonicalHash(trajectory),
    applicableAssignment:assignment,sourceObligationIds:sorted(sourceObligationIds),sourceClauseIds:sorted(selected.map(item => item.clause.id)),
    sourceBasisHash:canonicalHash(selected),scopeId:space.scope.id,working:{revision:space.revision,spaceHash:spaceIdentity(space).spaceHash,
      candidateId:candidate.id,specHash:candidate.specHash}};
  return {ok:true,basis:structuredClone(basis),affectedOperationIds:sorted(affectedOperationIds),diagnostics:[]};
}

export function resolveScenarioApplicability({space,candidate,scenarios,bindings = []} = {}) {
  const diagnostics = [];
  const entries = [];
  const activeScenarios = [];
  const retainedScenarios = [];
  const result = () => ({ok:diagnostics.length === 0,diagnostics,entries,activeScenarios,retainedScenarios});
  if (!Array.isArray(scenarios) || !Array.isArray(bindings) || inspectJSON(bindings).length || inspectJSON(scenarios).length || scenarios.some(item => !record(item))) {
    diagnostics.push(issue('RELEASE_SCENARIO_BINDING_INVALID',"Scenario declarations and trusted associations must be JSON arrays.",null,'/scenarioApplicabilityBindings'));
    return result();
  }
  const declarations = indexById(scenarios);
  if (declarations.size !== scenarios.length) {
    diagnostics.push(issue('RELEASE_SCENARIO_BINDING_INVALID',"Scenario declaration identifiers must be unique.",null,'/scenarios'));
    return result();
  }
  const reviewIds = new Set();
  const reviewed = new Map();
  for (const [index,binding] of bindings.entries()) {
    const path = `/scenarioApplicabilityBindings/${index}`;
    const scenario = declarations.get(binding?.scenarioId);
    if (!scenario || reviewed.has(binding.scenarioId)) {
      diagnostics.push(issue('RELEASE_SCENARIO_BINDING_INVALID',"An association must uniquely reference a complete scenario declaration.",binding?.scenarioId,path));
      continue;
    }
    reviewed.set(scenario.id,null);
    const checked = requirementsScenarioApplicabilityBasis({space,candidate,scenario,trajectoryId:binding.trajectoryId,
      sourceObligationIds:binding.sourceObligationIds});
    if (!checked.ok) {
      diagnostics.push(...checked.diagnostics.map(item => ({...item,path})));
      continue;
    }
    const {basis} = checked;
    const {schema,review,...savedBasis} = binding;
    const decisions = Object.keys(basis.applicableAssignment).sort().map(holeId => {
      const decision = currentDecision(space,holeId);
      return {holeId,decisionId:decision.id,value:decision.value,recordedAt:decision.recordedAt};
    });
    if (schema !== SCENARIO_APPLICABILITY_BINDING_SCHEMA || !same(savedBasis,basis)
      || !closed(review,['id','acceptedBy','acceptedAt','basisHash']) || !isSafeSpaceId(review.id)
      || reviewIds.has(review.id) || review.acceptedBy !== 'user' || !iso(review.acceptedAt) || review.basisHash !== canonicalHash(basis)
      || decisions.some(decision => Date.parse(decision.recordedAt) > Date.parse(review.acceptedAt))) {
      diagnostics.push(issue('RELEASE_SCENARIO_BINDING_STALE',"An association requires actual user review of this working version, the same original source and the original scenario.",scenario.id,path));
      continue;
    }
    reviewIds.add(review.id);
    const differing = decisions.flatMap(({holeId,value}) => same(basis.applicableAssignment[holeId],value) ? []
      : [{holeId,expected:basis.applicableAssignment[holeId],actual:value}]);
    reviewed.set(scenario.id,{status:differing.length ? 'not_applicable' : 'applicable',bindingReviewId:review.id,
      applicableAssignment:basis.applicableAssignment,affectedOperationIds:checked.affectedOperationIds,decisions,differing});
  }
  for (const scenario of scenarios) {
    const condition = reviewed.get(scenario?.id);
    const status = reviewed.has(scenario?.id) ? condition?.status ?? 'pending_review' : 'applicable';
    entries.push({scenarioId:scenario?.id ?? null,declarationHash:canonicalHash(scenario),...condition,status});
    if (status !== 'not_applicable') activeScenarios.push(scenario);
    if (status === 'not_applicable') retainedScenarios.push(scenario);
  }
  return result();
}
