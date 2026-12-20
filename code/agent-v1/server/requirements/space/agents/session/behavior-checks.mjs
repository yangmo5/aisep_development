import {canonicalize} from '../../../identity-core.mjs';
import {materializeCandidate} from '../../materialize.mjs';
import {runTrajectory} from '../../projectors.mjs';
import {validateSession} from './contracts.mjs';

// Caller-owned finite tests, not an additional DSL execution engine. All action,
// query, default-state and alternative semantics remain in the native projectors.
export const BEHAVIOR_CHECK_LIMITS = Object.freeze({maxScenarios: 64, maxSteps: 512,
  maxObservations: 2048, maxInputBytes: 4_194_304, maxEvidenceBytes: 4_194_304});
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, required, optional = []) => plain(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
const unique = values => new Set(values).size === values.length;
const invalid = (code, message, path = '') => {
  throw Object.assign(new Error(message), {code, diagnostics: [{code, path, message}]});
};
const malformed = (message, path = '') => invalid('BEHAVIOR_TRACE_INVALID', message, path);
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const equal = (left, right) => canonicalize(left) === canonicalize(right);
const statuses = ['allowed', 'denied', 'blocked'];
const validStatus = value => typeof value === 'string' ? statuses.includes(value)
  : Array.isArray(value) && value.length > 0 && value.length <= statuses.length && unique(value) && value.every(item => statuses.includes(item));
const statusMatches = (expected, actual) => Array.isArray(expected) ? expected.includes(actual) : expected === actual;

function limitsFor(value = {}) {
  if (!plain(value)) invalid('BEHAVIOR_LIMIT_INVALID', 'Limits must be a plain object.', '/limits');
  const result = {...BEHAVIOR_CHECK_LIMITS};
  for (const [key, limit] of Object.entries(value)) {
    if (!Object.hasOwn(result, key) || !Number.isSafeInteger(limit) || limit <= 0 || limit > result[key]) {
      invalid('BEHAVIOR_LIMIT_INVALID', 'Limits must be known positive safe integers no greater than the fixed ceilings.', `/limits/${key}`);
    }
    result[key] = limit;
  }
  return result;
}

function validateObservation(value, path) {
  if (!closed(value, ['target', 'path', 'op'], ['value']) || !['world', 'result'].includes(value.target)
    || !Array.isArray(value.path) || value.path.length > 64 || value.path.some(key =>
      !(typeof key === 'string' && key.length > 0 && key.length <= 256 && !['__proto__', 'prototype', 'constructor'].includes(key)
        || Number.isSafeInteger(key) && key >= 0)) || !['equals', 'includes', 'nonempty'].includes(value.op)) {
    malformed('Observations require a known target, explicit bounded path and supported operation.', path);
  }
  if (value.op === 'nonempty' ? Object.hasOwn(value, 'value') : !Object.hasOwn(value, 'value')) {
    malformed('equals/includes require value; nonempty must not supply value.', path);
  }
  if (value.op === 'includes' && !(typeof value.value === 'string' && value.value.trim().length > 0
    || plain(value.value) && Object.keys(value.value).length > 0)) {
    malformed('includes requires nonempty text or a nonempty record.', path);
  }
}

function validateScenarios(scenarios, candidate, limits) {
  if (!Array.isArray(scenarios) || scenarios.length === 0) malformed('At least one explicit scenario is required.', '/scenarios');
  if (scenarios.length > limits.maxScenarios) invalid('BEHAVIOR_RESOURCE_LIMIT', 'Scenario budget exceeded.', '/scenarios');
  const ids = new Set(), roleIds = new Set(candidate.model.roles.map(role => role.id));
  let steps = 0, observations = 0;
  for (const [scenarioIndex, scenario] of scenarios.entries()) {
    const path = `/scenarios/${scenarioIndex}`;
    if (!closed(scenario, ['id', 'steps']) || !text(scenario.id) || ids.has(scenario.id)
      || !Array.isArray(scenario.steps) || scenario.steps.length === 0) malformed('Scenarios require unique IDs and nonempty steps.', path);
    ids.add(scenario.id);
    steps += scenario.steps.length;
    if (steps > limits.maxSteps) invalid('BEHAVIOR_RESOURCE_LIMIT', 'Total step budget exceeded.', path + '/steps');
    for (const [stepIndex, step] of scenario.steps.entries()) {
      const stepPath = `${path}/steps/${stepIndex}`;
      if (!closed(step, ['kind', 'id', 'input', 'actorRoles', 'expect'], ['actorId'])
        || !['action', 'query'].includes(step.kind) || !text(step.id) || !plain(step.input)
        || !Array.isArray(step.actorRoles) || !unique(step.actorRoles) || step.actorRoles.some(id => !roleIds.has(id))
        || Object.hasOwn(step, 'actorId') && !text(step.actorId)
        || !closed(step.expect, ['status'], ['observations']) || !validStatus(step.expect.status)) {
        malformed('Steps require native operation IDs, explicit input/roles and an expected native status.', stepPath);
      }
      const declarations = step.kind === 'action' ? candidate.model.actions : candidate.queryModule?.queries ?? [];
      const declaration = declarations.find(item => item.id === step.id);
      if (!declaration) invalid('BEHAVIOR_BINDING_INVALID', `No native ${step.kind} declares ${step.id}.`, stepPath + '/id');
      const inputIds = new Set((declaration.inputFields ?? []).map(field => field.id));
      if (Object.keys(step.input).some(id => !inputIds.has(id))) {
        invalid('BEHAVIOR_BINDING_INVALID', 'Each supplied input must belong to the selected native declaration.', stepPath + '/input');
      }
      if (Object.hasOwn(step.expect, 'observations') && !Array.isArray(step.expect.observations)) {
        malformed('observations must be an explicit array.', stepPath + '/expect/observations');
      }
      const items = step.expect.observations ?? [];
      observations += items.length;
      if (observations > limits.maxObservations) invalid('BEHAVIOR_RESOURCE_LIMIT', 'Observation budget exceeded.', stepPath + '/expect/observations');
      items.forEach((item, index) => validateObservation(item, `${stepPath}/expect/observations/${index}`));
    }
  }
}

function selected(root, path) {
  let value = root;
  for (const key of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return {missing: true, actual: null};
    value = value[key];
  }
  return value === undefined ? {missing: true, actual: null} : {missing: false, actual: value};
}

function recordMatches(value, expected) {
  return plain(value) && Object.entries(expected).every(([key, item]) => Object.hasOwn(value, key)
    && (plain(item) ? recordMatches(value[key], item) : equal(value[key], item)));
}

// A string searches string VALUES recursively, never JSON keys or serialized
// escape sequences. A record matches a same-record subset, never separate rows.
function includes(value, expected) {
  if (typeof expected === 'string' && typeof value === 'string') return value.includes(expected);
  if (plain(expected) && recordMatches(value, expected)) return true;
  return value !== null && typeof value === 'object' && Object.values(value).some(item => includes(item, expected));
}
const nonempty = value => typeof value === 'string' ? value.trim().length > 0
  : Array.isArray(value) ? value.length > 0 : plain(value) && Object.keys(value).length > 0;

function checkScenario(scenario, run) {
  const diagnostics = [], stepChecks = [];
  if (run.error) diagnostics.push({code: 'BEHAVIOR_EXECUTION_FAILED', scenarioId: scenario.id, error: structuredClone(run.error)});
  for (const [stepIndex, step] of scenario.steps.entries()) {
    const actualStep = run.steps[stepIndex] ?? null;
    const statusPassed = statusMatches(step.expect.status, actualStep?.status);
    if (!statusPassed) diagnostics.push({code: 'BEHAVIOR_STATUS_MISMATCH', scenarioId: scenario.id, stepIndex,
      operationId: step.id, expected: step.expect.status, actual: actualStep?.status ?? null});
    const observations = (step.expect.observations ?? []).map((observation, observationIndex) => {
      const selection = selected(observation.target === 'world' ? actualStep?.after : actualStep, observation.path);
      const passed = !selection.missing && (observation.op === 'equals' ? equal(selection.actual, observation.value)
        : observation.op === 'includes' ? includes(selection.actual, observation.value) : nonempty(selection.actual));
      const checked = {observationIndex, expected: structuredClone(observation), ...selection, passed};
      if (!passed) diagnostics.push({code: 'BEHAVIOR_OBSERVATION_MISMATCH', scenarioId: scenario.id, stepIndex,
        operationId: step.id, ...structuredClone(checked)});
      return checked;
    });
    stepChecks.push({stepIndex, operationId: step.id, expectedStatus: step.expect.status, actualStatus: actualStep?.status ?? null,
      observations, passed: statusPassed && observations.every(item => item.passed)});
  }
  return {scenarioId: scenario.id, passed: diagnostics.length === 0, trajectory: structuredClone(scenario), run, steps: stepChecks, diagnostics};
}

/**
 * Execute finite explicit scenarios against session.space.proposedAssignment.
 * Every scenario starts from native candidate defaults; no alternate initial
 * state, inferred binding, dynamic expression or model callback is accepted.
 *
 * Observations: {target:'world'|'result',path:[...],op:'equals'|'includes'|
 * 'nonempty',value?}. world is the post-step native world; result is the complete
 * native projector step, including rows, status, reasons, before and after.
 * Invalid requests/bounds throw with diagnostics. Native counterexamples return
 * ok:false with exact trajectories/results. Finite checks do not prove full
 * source conformance or validate photo contents/the truth of supplied evidence.
 */
export function runBehaviorChecks(options) {
  if (!closed(options, ['session', 'scenarios'], ['limits'])) malformed('Expected only session, scenarios and optional limits.');
  const limits = limitsFor(options.limits);
  let serialized;
  try {serialized = canonicalize(options);} catch (error) {
    malformed(`Behavior checks accept complete plain JSON only: ${error.message}`);
  }
  if (Buffer.byteLength(serialized, 'utf8') > limits.maxInputBytes) invalid('BEHAVIOR_RESOURCE_LIMIT', 'Input byte budget exceeded.');
  const value = structuredClone(options);
  const session = validateSession(value.session), space = session.space;
  if (!plain(space.proposedAssignment?.values)) invalid('BEHAVIOR_BINDING_INVALID', 'A complete native proposed assignment is required.');
  const candidate = materializeCandidate(space, space.proposedAssignment.values);
  if (!candidate.valid) throw Object.assign(new Error('The actual proposed native candidate is invalid.'),
    {code: 'BEHAVIOR_CANDIDATE_INVALID', diagnostics: structuredClone(candidate.diagnostics)});
  validateScenarios(value.scenarios, candidate, limits);
  const evidence = {schema: 'aisep-requirements-behavior-checks/1', ok: true,
    candidateId: candidate.id, assignment: structuredClone(candidate.assignment), checks: [], diagnostics: []};
  for (const [scenarioIndex, scenario] of value.scenarios.entries()) {
    const trajectory = {id: `behavior.${scenarioIndex}`, name: scenario.id, steps: scenario.steps.map((step, stepIndex) => ({
      id: `behavior.${scenarioIndex}.${stepIndex}`, kind: step.kind,
      [step.kind === 'action' ? 'actionId' : 'queryId']: step.id, input: structuredClone(step.input), actorRoles: [...step.actorRoles],
      ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}),
      ...(typeof step.expect.status === 'string' ? {expect: {status: step.expect.status}} : {})}))};
    const {wallMs: ignoredWallMs, ...run} = runTrajectory({...space, trajectories: [trajectory]}, candidate, trajectory.id);
    const check = checkScenario(scenario, run);
    evidence.checks.push(check); evidence.diagnostics.push(...structuredClone(check.diagnostics));
    evidence.ok = evidence.ok && check.passed;
    if (bytes(evidence) > limits.maxEvidenceBytes) invalid('BEHAVIOR_RESOURCE_LIMIT', 'Exact behavior evidence exceeds the byte budget.');
  }
  return evidence;
}
