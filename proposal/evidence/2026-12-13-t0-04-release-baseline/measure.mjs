// Compare recorded results and the current direct compiler without changing either.
// Output goes to stdout. The baseline JSON next to this script is an immutable first measurement.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {runTrajectory} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {buildDirectReleaseScenarios} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {validateDevelopmentTaskPlan} from '../../../code/agent-v1/server/engine2/development-task-plan.mjs';

const root = new URL('../../../', import.meta.url);
const project = 'code/data/tier0-route-a-graduated-20261212-124000/aisep-a2-replay/projects/p_20261213_484aaf/';
const attempt = project + 'runs/r_mxlg0rl6_2032/harness/attempt-1/';
const files = {
  space: project + 'dsl/requirement-space/space.json',
  release: project + 'dsl/requirement-space/requirements-release/versions/baseline.requirements.7741cadbee5cdafcf26ae6a9.json',
  input: attempt + 'inputs/development-input.json', plan: attempt + 'inputs/task-plan.json',
  attempt: attempt + 'attempt.json', checks: project + 'rdl/checks/rdl-checks.json',
  compiler: 'code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs',
  projector: 'code/agent-v1/server/requirements/space/projectors.mjs'
};
const buffers = Object.fromEntries(Object.entries(files).map(([key, path]) => [key, readFileSync(new URL(path, root))]));
const json = key => JSON.parse(buffers[key].toString('utf8'));
const fingerprints = Object.fromEntries(Object.entries(buffers).map(([key, bytes]) =>
  [key, {path: files[key], sha256: createHash('sha256').update(bytes).digest('hex')}]));
const space = json('space');
const candidate = chooseWorkingCandidate(buildCandidates(space), space);
const queries = candidate.queryModule.queries;
const acceptanceOf = new Map([...candidate.model.actions, ...queries].map(o => [o.id, `acceptance.direct.${o.id}`]));
const plan = json('plan'), input = json('input'), receipt = json('attempt');
const specification = json('release').bundle.packageV4.specification;
const validation = validateDevelopmentTaskPlan(plan, {developmentInput: input, specification});
assert.equal(validation.valid, true, JSON.stringify(validation.issues));
assert.equal(plan.planHash, receipt.taskPlanHash);
assert.equal(plan.source.inputHash, input.inputHash);
const results = space.trajectories.map(trajectory => {
  const replay = runTrajectory(space, candidate, trajectory.id, {includeConstraintFailures: true});
  assert.equal(replay.error, null);
  const archived = specification.scenarios.find(s => s.id === `scenario.direct.${trajectory.id}`);
  assert.ok(archived, `Archived scenario missing for ${trajectory.id}`);
  const archivedCheck = json('checks').checks.find(c => c.id === `rdl-scenario:${archived.id}`);
  let generated, conflict;
  try {
    [generated] = buildDirectReleaseScenarios({space, candidate, trajectory, queries, acceptanceOf});
    assert.equal(generated.id, archived.id);
  } catch (error) {
    if (error.code !== 'DIRECT_RELEASE_EXPECTATION_CONFLICT') throw error;
    conflict = error.code;
  }
  const findPublished = (scenario, id) => scenario?.steps.find(s => s.id === `scenario-${id}`);
  const steps = replay.expectations.checks.map(check => {
    const actual = replay.steps.find(s => s.id === check.stepId);
    const frozen = findPublished(archived, check.stepId);
    assert.ok(frozen, `Unmapped archived step ${check.stepId}`);
    return {id: check.stepId, roleMode: trajectory.steps.find(s => s.id === check.stepId).actorRolesByAction,
      roles: actual.actorRoles, expected: check.expected.status, observed: actual.status, unchanged: check.unchanged,
      originalCheckPassed: check.passed, archivedExpectation: frozen.expect.status,
      currentCompiledExpectation: findPublished(generated, check.stepId)?.expect.status ?? null};
  });
  return {trajectoryId: trajectory.id, nativeVerdict: replay.expectations.status, sourceStepCount: trajectory.steps.length,
    archivedStepCount: archived.steps.length, archivedCheckLevel: archivedCheck.level,
    compilerResult: conflict ?? 'compiled', steps};
});
console.log(JSON.stringify({scope: 'Frozen A2 input, native in-memory replay, direct scenario compilation and archived plan validation only',
  runtime: process.version, projectId: receipt.projectId, runId: receipt.runId, revision: receipt.revision,
  summary: {trajectories: results.length, expectationsPassed: results.filter(row => row.nativeVerdict === 'passed').length,
    expectationsFailed: results.filter(row => row.nativeVerdict === 'failed').length,
    failuresCompiled: results.filter(row => row.nativeVerdict === 'failed' && row.compilerResult === 'compiled').length,
    sourceSteps: results.reduce((n, r) => n + r.sourceStepCount, 0), archivedSteps: results.reduce((n,r) => n + r.archivedStepCount,0)},
  plan: {valid: validation.valid, nodes: plan.nodes.length, executionScheduled: plan.executionScheduled,
    publicationPredecessors: plan.nodes.find(n => n.id === 'development.publication').predecessorIds,
    attemptPlanHashMatches: plan.planHash === receipt.taskPlanHash, sourceInputHashMatches: plan.source.inputHash === input.inputHash},
  archivedBusinessAcceptance: json('checks').claims.businessAcceptance, results, fingerprints}, null, 2));
