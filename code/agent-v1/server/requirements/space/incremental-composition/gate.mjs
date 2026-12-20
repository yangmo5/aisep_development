import {buildCandidates, assignmentKey, resolveProposedAssignment} from '../materialize.mjs';
import {deriveObligationClosure} from '../closure.mjs';
import {runTrajectory} from '../projectors.mjs';
import {validateSpace} from '../schema.mjs';
import {list, same, stop} from './bindings.mjs';

function failCheck(diagnostics, message, details = {}) {
  const resource = diagnostics.find(item => item.code === 'RESOURCE_LIMIT' || item.category === 'resource');
  if (resource) {
    const budget = resource.limit === undefined ? {} : {requested: resource.requested, limit: resource.limit};
    stop('unknown', resource.code, resource.message, {...details, path: resource.path, ...budget, diagnostics});
  }
  stop('invalid', 'SLICE_GATE_FAILED', message, {...details, diagnostics});
}

export function validateSpaceShape(space, side) {
  const result = validateSpace(space);
  if (!result.valid) failCheck(result.diagnostics, `The ${side} Space failed schema or reference validation.`, {side});
  for (const clause of list(space.sourceLedger?.clauses)) {
    if (!clause.sourceIds.length || !clause.obligationIds.length) {
      stop('invalid', 'SLICE_SOURCE_COVERAGE_INCOMPLETE', 'Every source clause requires source evidence and an obligation.', {side, clauseId: clause.id});
    }
  }
}

function referencedFields(expression, result = new Set()) {
  if (!expression || typeof expression !== 'object') return result;
  if (Array.isArray(expression)) {
    for (const node of expression) referencedFields(node, result);
  } else if (expression.op === 'field') {
    result.add(expression.id);
  } else if (expression.op !== 'literal') {
    for (const child of Object.values(expression)) referencedFields(child, result);
  }
  return result;
}

function validatePermissions(candidate, previousQueryIds, sharedFields) {
  const existing = list(candidate.queryModule?.queries).filter(query => previousQueryIds.has(query.id));
  for (const query of list(candidate.queryModule?.queries)) {
    if (previousQueryIds.has(query.id)) continue;
    const reads = new Set([query.source, query.visibility, query.predicate, query.projection].flatMap(node => [...referencedFields(node)]));
    for (const previous of existing) {
      const previousFields = [previous.source, previous.visibility, previous.predicate, previous.projection]
        .flatMap(node => [...referencedFields(node)]);
      const protectedField = previousFields.find(id => sharedFields.has(id) && reads.has(id));
      if (!protectedField) continue;
      const previousRoles = previous.allowedRoles;
      const roleBroadened = previousRoles.length && (!query.allowedRoles.length
        || query.allowedRoles.some(role => !previousRoles.includes(role)));
      const unrestricted = value => value?.op === 'literal' && value.value === true;
      const rowPolicyChanged = ['visibility', 'predicate'].some(key => !unrestricted(previous[key]) && !same(previous[key], query[key]));
      if (roleBroadened || rowPolicyChanged) {
        stop('conflict', 'SLICE_QUERY_PERMISSION_CONFLICT', 'A new query cannot bypass the established role or row policy on a shared field.',
          {fieldId: protectedField, baseQueryId: previous.id, queryId: query.id});
      }
    }
  }
}

function validateSharedPolicy(candidate, previousConstraintIds, sharedFields) {
  for (const constraint of candidate.model.constraints) {
    if (previousConstraintIds.has(constraint.id)) continue;
    const protectedField = [...referencedFields(constraint.condition)].find(id => sharedFields.has(id));
    if (protectedField) {
      stop('conflict', 'SLICE_SHARED_POLICY_REVIEW_REQUIRED', 'A new invariant on canonical state requires a separate policy decision.',
        {fieldId: protectedField, constraintId: constraint.id});
    }
  }
}

export function gateCandidate(space, {budgets, previousQueryIds, previousConstraintIds, sharedFields}) {
  validateSpaceShape(space, 'candidate');
  const candidates = buildCandidates(space, {
    maxCandidates: Math.min(space.universe.maxCandidates, budgets.maxCandidates),
    maxMaterializations: budgets.maxMaterializations,
  });
  if (candidates.status === 'unknown') {
    stop('unknown', candidates.reason.code, candidates.reason.message, candidates.reason.details);
  }
  const resourceDiagnostics = candidates.invalidCandidates.flatMap(candidate => list(candidate.diagnostics))
    .filter(item => item.code === 'RESOURCE_LIMIT' || item.category === 'resource');
  if (resourceDiagnostics.length) failCheck(resourceDiagnostics, 'Combined materialization reached a resource limit.');
  const valid = candidates.candidates.filter(candidate => candidate.valid);
  if (!valid.length) {
    failCheck(candidates.invalidCandidates.flatMap(candidate => list(candidate.diagnostics)), 'No legal combined candidate could be materialized.');
  }
  for (const candidate of valid) {
    validatePermissions(candidate, previousQueryIds, sharedFields);
    validateSharedPolicy(candidate, previousConstraintIds, sharedFields);
  }
  const assignment = resolveProposedAssignment(space);
  const key = assignment && assignmentKey(space, assignment);
  const proposed = key !== null && valid.find(candidate => candidate.key === key);
  if (!proposed) {
    const failed = key !== null && candidates.candidates.find(candidate => candidate.key === key);
    failCheck(list(failed?.diagnostics), 'The explicitly proposed assignment did not materialize.');
  }

  const modules = space.base.knowledgeModuleInstances;
  const obligationsAndRules = space.seeds.obligations.length + modules.reduce((sum, module) => sum + module.requires.length
    + module.rules.reduce((count, rule) => count + list(rule.when).length + rule.produces.length + 1, 0), 0);
  const closureChecks = valid.length * obligationsAndRules;
  if (closureChecks > budgets.maxClosureChecks) {
    stop('unknown', 'SLICE_CLOSURE_BUDGET_EXCEEDED', 'Combined obligation calculation exceeds its work budget.',
      {requested: closureChecks, limit: budgets.maxClosureChecks});
  }
  const closure = deriveObligationClosure(space, candidates);
  if (closure.status !== 'ok') stop('invalid', 'SLICE_CLOSURE_FAILED', 'Combined obligation closure did not complete.', {closureStatus: closure.status});
  const closureIds = new Set(closure.obligations.map(item => item.id));
  for (const contract of space.stageContracts) {
    for (const obligationId of [...contract.mandatoryObligationIds, ...contract.deferrableObligationIds]) {
      if (!closureIds.has(obligationId)) {
        stop('invalid', 'SLICE_STAGE_OBLIGATION_UNRESOLVED', 'A stage references an obligation missing from the combined closure.', {stageId: contract.id, obligationId});
      }
    }
  }

  const stepCount = space.trajectories.reduce((sum, trajectory) => sum + trajectory.steps.length, 0);
  if (!stepCount) stop('invalid', 'SLICE_TRAJECTORIES_REQUIRED', 'The combined Space requires declared trajectories.');
  if (stepCount > budgets.maxTrajectorySteps) {
    stop('unknown', 'SLICE_TRAJECTORY_BUDGET_EXCEEDED', 'Required trajectory execution exceeds its work budget.',
      {requested: stepCount, limit: budgets.maxTrajectorySteps});
  }
  for (const trajectory of space.trajectories) {
    const run = runTrajectory(space, proposed, trajectory.id);
    if (run.error) failCheck(list(run.error.diagnostics), run.error.message, {trajectoryId: trajectory.id, innerCode: run.error.code});
    for (const [index, actual] of run.steps.entries()) {
      const expected = trajectory.steps[index].expect;
      const context = {trajectoryId: trajectory.id, stepId: actual.id, reasonCodes: actual.reasonCodes,
        path: `/trajectories/${space.trajectories.indexOf(trajectory)}/steps/${index}/expect`};
      if (actual.diagnostics.some(item => item.code === 'RESOURCE_LIMIT')) {
        failCheck(actual.diagnostics, 'A trajectory reached a runtime budget.', context);
      }
      const expectation = list(run.expectations?.checks).find(check => check.stepId === actual.id);
      if (actual.status === 'blocked' || expected && expectation?.passed !== true) {
        stop('invalid', 'SLICE_TRAJECTORY_EXPECTATION_FAILED', 'An existing trajectory expectation failed in the combined Space.',
          {...context, expected: expected ?? null, actualStatus: actual.status, expectation: expectation ?? null});
      }
    }
  }
  return {candidateCount: candidates.counts.total, validCandidateCount: valid.length, obligationCount: closureIds.size,
    trajectoryCount: space.trajectories.length, trajectorySteps: stepCount};
}
