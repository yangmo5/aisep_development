import {canonicalHash} from '../../identity.mjs';
import {runTrajectory} from '../projectors.mjs';

const list = value => Array.isArray(value) ? value : [];
const same = (a, b) => a !== undefined && b !== undefined && canonicalHash(a) === canonicalHash(b);
const roles = values => [...new Set(values)].sort();
const operation = step => step?.actionId ?? step?.queryId ?? null;
const fail = (code, message, details = {}) => Object.assign(new Error(message), {status:409, code, ...details});
export const directSlug = value => String(value).replace(/[^A-Za-z0-9._-]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 120);

// A namespaced candidate operation and its namespaced input field can exceed the
// native 128-character identifier bound when concatenated. Compose deterministic
// identities that stay inside it instead of failing the release preflight.
export const boundedId = (value, limit = 128) => {
  if (value.length <= limit) return value;
  const digest = canonicalHash(value).slice(0, 24);
  return `${value.slice(0, limit - digest.length - 1).replace(/[._-]+$/u, '')}.${digest}`;
};
export const operationCapabilityId = operationId => boundedId(`capability.${directSlug(operationId)}`);

/** Keep raw business values in the pinned specification and replay only. */
export function observeStep(step, previous = []) {
  const {before, after} = step;
  const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return {operationId:operation(step), actorRoles:step.actorRoles ?? null, status:step.status ?? null,
    beforeHash:before ? canonicalHash(before) : null, afterHash:after ? canonicalHash(after) : null,
    changedFields:before && after ? [...fields].filter(key => !same(before[key], after[key])).sort() : null,
    state:after, rows:step.rows, notices:step.notices, reasonCodes:step.reasonCodes ?? step.reasons,
    priorNotices:Object.fromEntries(previous.map(item => [item.id, item.notices]))};
}

export function observationSummary({operationId, actorRoles, status, beforeHash, afterHash, changedFields}) {
  return {operationId, actorRoles, status, beforeHash, afterHash, changedFields};
}

export function compareExpectation({basis, observation:o, current, applicable}) {
  if (current === false) return {status:'stale', reasons:['VERSION_CHANGED']};
  if (applicable === false) return {status:'not_applicable', reasons:['CONDITION_FALSE']};
  const missing = [], conflicts = [];
  const check = (name, present, matches) => {
    if (!present) missing.push(`${name}_MISSING`);
    else if (!matches) conflicts.push(`${name}_MISMATCH`);
  };
  if (!current || !applicable) missing.push('CONTEXT_MISSING');
  if (!['user_confirmed','external_frozen'].includes(basis?.origin)) missing.push('INDEPENDENT_BASIS_MISSING');
  if (basis?.mappingIssue) missing.push(basis.mappingIssue);
  if (o?.error) conflicts.push(o.error);
  if (!o || !basis?.expected) missing.push(!o ? 'OBSERVATION_MISSING' : 'EXPECTATION_MISSING');
  else {
    const e = basis.expected;
    check('OPERATION', basis.operationId && o.operationId, basis.operationId === o.operationId);
    check('ROLE', Array.isArray(basis.actorRoles) && Array.isArray(o.actorRoles),
      same(roles(list(basis.actorRoles)), roles(list(o.actorRoles))));
    check('STATUS', e.status && o.status, e.status === o.status);
    if (e.worldUnchanged) check('UNCHANGED', o.beforeHash && o.afterHash, o.beforeHash === o.afterHash);
    for (const [key, value] of Object.entries(e.state ?? {})) {
      check(`STATE:${key}`, o.state != null, Object.hasOwn(o.state ?? {}, key) && same(value, o.state[key]));
    }
    if (e.includesRow) check('ROW', Array.isArray(o.rows), list(o.rows).some(row =>
      Object.entries(e.includesRow).every(([key, value]) => same(row?.[key], value))));
    if (e.notices) check('NOTICES', Array.isArray(o.notices), e.notices.every(value => list(o.notices).includes(value)));
    if (e.distinctNoticesFrom) {
      const prior = o.priorNotices?.[e.distinctNoticesFrom];
      check('DISTINCT_NOTICES', Array.isArray(o.notices) && Array.isArray(prior), list(o.notices).length && !same(prior, o.notices));
    }
    for (const key of ['rows','reasonCodes']) if (Object.hasOwn(e, key)) check(key.toUpperCase(), o[key] !== undefined, same(e[key], o[key]));
    for (const key of Object.keys(e)) if (!['status','state','rows','reasonCodes','notices','distinctNoticesFrom','worldUnchanged','includesRow'].includes(key)) missing.push(`UNSUPPORTED:${key}`);
  }
  return {status:conflicts.length ? 'failed' : missing.length ? 'missing' : 'passed', reasons:[...conflicts, ...missing]};
}

export function requireMatchingReplay(trajectory, replay, scope = null) {
  if (replay.error) throw fail('DIRECT_RELEASE_TRAJECTORY_FAILED', 'The native trajectory replay failed.', {error:replay.error});
  if (replay.expectations.status === 'not_applicable') return;
  for (const check of replay.expectations.checks) {
    const declared = trajectory.steps.find(step => step.id === check.stepId);
    if (!declared || (scope && !scope.has(operation(declared)))) continue;
    const actual = replay.steps.find(step => step.id === check.stepId);
    const expectedRoles = Array.isArray(declared.actorRoles) ? declared.actorRoles : null;
    const wrongRole = expectedRoles && !same(roles(expectedRoles), roles(list(actual?.actorRoles)));
    if (check.passed && !wrongRole) continue;
    const reasons = ['matchedState','matchedRow','matchedNotices','unchanged'].filter(name => check[name] === false);
    if (wrongRole) reasons.push('ROLE_MISMATCH');
    if (check.expected.status !== check.actualStatus) reasons.push('STATUS_MISMATCH');
    throw fail('DIRECT_RELEASE_EXPECTATION_CONFLICT', 'Replay contradicts a declared expectation.', {
      trajectoryId:trajectory.id, stepId:check.stepId, expectedStatus:check.expected.status, observedStatus:check.actualStatus,
      actorRoles:actual?.actorRoles ?? [], expectedRoles, unchanged:check.unchanged, reasons,
      changedFields:actual ? observeStep(actual).changedFields : null});
  }
}

export function checkScopedTrajectories({space, candidate, handoff}) {
  const scope = new Set(list(handoff.specification.scenarios).flatMap(scenario => list(scenario.steps).map(operation)));
  for (const trajectory of list(space.trajectories)) {
    if (!trajectory.steps.some(step => step.expect && scope.has(operation(step)))) continue;
    requireMatchingReplay(trajectory, runTrajectory(space, candidate, trajectory.id, {includeConstraintFailures:true}), scope);
  }
}

function sourcesFor(space, specification, scenario, step) {
  const ids = new Set();
  for (const plan of list(specification.semanticPlans)) {
    if (list(plan.mappings).some(mapping => mapping.objectId === operation(step) &&
      list(mapping.acceptanceIds).some(id => list(scenario.acceptanceIds).includes(id)) &&
      (!list(mapping.observationIds).length || mapping.observationIds.includes(step.id) || mapping.observationIds.includes(operation(step))))) {
      for (const id of list(plan.obligationIds)) ids.add(id);
    }
  }
  const ledger = space.sourceLedger;
  return [...ids].flatMap(obligationId => {
    const obligation = ledger?.obligations.find(item => item.id === obligationId);
    const clause = ledger?.clauses.find(item => item.id === obligation?.clauseId);
    return clause ? [{obligationId, clauseId:clause.id, text:clause.text, sourceHash:canonicalHash(clause)}] : [];
  });
}

/** A scope confirmation never authorizes individual assertions. The client selects exact displayed steps. */
export function reviewExpectations({space, working, candidate, handoff, selection, report}) {
  const {specification} = handoff;
  const scenarios = list(specification.scenarios);
  const ids = scenarios.flatMap(scenario => list(scenario.steps).map(step => step.id));
  const rows = scenarios.flatMap(scenario => {
    const direct = String(scenario.id).startsWith('scenario.direct.');
    const binding = list(handoff.scenarioApplicabilityBindings).find(item => item.scenarioId === scenario.id);
    const trajectories = list(space.trajectories).filter(t => direct ? scenario.id === `scenario.direct.${directSlug(t.id)}` : t.id === binding?.trajectoryId);
    const trajectory = trajectories.length === 1 ? trajectories[0] : null;
    const condition = binding?.applicableAssignment ?? trajectory?.applicableAssignment ?? {};
    const applicable = Object.entries(condition).every(([id, value]) => same(candidate?.assignment?.[id], value));
    return list(scenario.steps).map(step => {
      const native = direct ? list(trajectory?.steps).filter(item => step.id === `scenario-${directSlug(item.id)}` && operation(item) === operation(step)) : [];
      const source = direct ? (native.length === 1 ? native[0] : null) : step;
      const links = sourcesFor(space, specification, scenario, step);
      const mappingIssue = ids.filter(id => id === step.id).length !== 1 || native.length > 1 || trajectories.length > 1 ? 'AMBIGUOUS_STEP'
        : !source || !links.length ? 'SOURCE_LINK_MISSING' : null;
      const expected = source?.expect ?? null;
      const basis = {origin:expected ? 'model_draft' : 'derived', trajectoryId:trajectory?.id ?? null, stepId:source?.id ?? null,
        operationId:operation(step), actorRoles:Array.isArray(source?.actorRoles) ? source.actorRoles : null,
        expected, condition, links, mappingIssue, sourceHash:source ? canonicalHash(source) : null};
      return {scenarioId:scenario.id, stepId:step.id, applicable, basis, replayRoles:step.actorRoles ?? null,
        reviewable:!!(expected && basis.actorRoles && !mappingIssue && applicable && !direct),
        derivedFields:Object.keys(step.expect?.state ?? {}).filter(key => !Object.hasOwn(expected?.state ?? {}, key))};
    });
  });
  const basisHash = canonicalHash({working, specification, rows, capabilityIds:handoff.capabilityIds ?? [], bindings:handoff.scenarioApplicabilityBindings ?? []});
  const selected = list(selection?.stepIds);
  if (selection !== undefined && (selection?.basisHash !== basisHash || !selected.length || new Set(selected).size !== selected.length ||
    !selected.every(id => rows.some(row => row.reviewable && row.stepId === id)))) {
    throw fail('REQUIREMENTS_EXPECTATION_REVIEW_STALE', 'Review the precise steps, roles and outcomes for this version again.');
  }
  for (const row of rows) {
    if (selected.includes(row.stepId)) row.basis.origin = 'user_confirmed';
    const run = report?.scenarios.find(item => item.id === row.scenarioId);
    const actual = run?.steps.find(step => step.id === row.stepId);
    // The isolated RDL runner uses exactly the scenario roles and omits them from its step report.
    const observation = actual ? observeStep({...actual, actorRoles:row.replayRoles}, run.steps) : null;
    row.prototype = {...compareExpectation({basis:row.basis, observation, current:true, applicable:row.applicable}),
      observation:observation ? observationSummary(observation) : null};
  }
  return {workingHash:working.hash, basisHash, stepIds:selected, rows};
}
