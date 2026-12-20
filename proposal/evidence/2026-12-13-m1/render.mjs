// Rebuild the offline report from read-only replay and the frozen, independently stored baseline.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {runTrajectory} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {buildDirectReleaseScenarios} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {observeStep, observationSummary} from '../../../code/agent-v1/server/requirements/space/hci/expectation-evidence.mjs';

const url = name => new URL(name, import.meta.url);
const read = name => readFileSync(url(name), 'utf8');
const frozen = '../2026-12-13-t0-04-release-baseline/';
const baseline = JSON.parse(read(frozen + 'baseline.json'));
const measured = JSON.parse(execFileSync(process.execPath, [fileURLToPath(url(frozen + 'measure.mjs'))], {encoding:'utf8'}));
for (const key of ['space','release','checks','attempt','input','plan','projector']) assert.deepEqual(measured.fingerprints[key], baseline.fingerprints[key]);
assert.equal(baseline.summary.failuresCompiled, 1);
assert.equal(measured.summary.failuresCompiled, 0);
assert.equal(measured.results.filter(r => r.compilerResult === 'compiled').length, 4);
const space = JSON.parse(read('../../../' + measured.fingerprints.space.path));
const memberCase = 'scenario.forum.member-hide-denied';
function run(mode) {
  const copy = structuredClone(space);
  const trajectory = copy.trajectories.find(t => t.id === (mode === 'moderator' ? 'scenario.forum.main' : memberCase));
  const source = trajectory.steps.at(-1);
  assert.equal(source.actionId, 'action.reply.hide');
  if (mode === 'control') {
    delete source.actorRolesByAction;
    source.actorRoles = ['role.member'];
  }
  const candidate = chooseWorkingCandidate(buildCandidates(copy), copy);
  const replay = runTrajectory(copy, candidate, trajectory.id, {includeConstraintFailures:true});
  assert.equal(replay.error, null);
  const step = replay.steps.find(s => s.id === source.id);
  const queries = candidate.queryModule.queries;
  const acceptanceOf = new Map([...candidate.model.actions, ...queries].map(o => [o.id, `acceptance.direct.${o.id}`]));
  let compiled = null, conflict = null;
  try {
    const [result] = buildDirectReleaseScenarios({space:copy,candidate,trajectory,queries,acceptanceOf});
    compiled = result.steps.find(s => s.id === `scenario-${step.id}`).expect.status;
  } catch (error) {
    assert.equal(error.code, 'DIRECT_RELEASE_EXPECTATION_CONFLICT');
    assert.equal(error.stepId, source.id);
    conflict = error.code;
  }
  const hidden = state => state['field.reply.rows'].find(row => row.replyId === 'R-1').hidden;
  const compact = observationSummary(observeStep(step));
  return {trajectoryId:trajectory.id, stepId:source.id, mode:source.actorRolesByAction ?? 'explicit',
    expected:source.expect.status, unchangedRequired:source.expect.worldUnchanged === true, observation:compact,
    hiddenBefore:hidden(step.before), hiddenAfter:hidden(step.after), native:replay.expectations.status, compiled, conflict};
}
const cases = Object.fromEntries(['original','control','moderator'].map(mode => [mode,run(mode)]));
assert.equal(cases.original.conflict, 'DIRECT_RELEASE_EXPECTATION_CONFLICT');
assert.equal(cases.original.observation.actorRoles[0], 'role.moderator');
assert.equal(cases.original.hiddenAfter, true);
assert.equal(cases.control.expected, cases.original.expected);
assert.equal(cases.control.observation.beforeHash, cases.original.observation.beforeHash);
assert.deepEqual(cases.control.observation.changedFields, []);
assert.equal(cases.control.compiled, 'denied');
assert.equal(cases.moderator.compiled, 'allowed');
assert.equal(cases.moderator.hiddenAfter, true);
const moduleHash = createHash('sha256').update(read('../../../code/agent-v1/server/requirements/space/hci/expectation-evidence.mjs')).digest('hex');
const data = {cases, previous:baseline.summary, summary:measured.summary, moduleHash, results:measured.results, plan:measured.plan};
const save = (name, value) => writeFileSync(url(name), JSON.stringify(value,null,2)+'\n');
save('measurement.json', measured);
save('controls.json', {cases, moduleHash});
writeFileSync(url('../../presentation/aisep-m1.html'),read('report.template.html').replace('__MEASUREMENTS__', JSON.stringify(data).replaceAll('<','\\u003c')));
console.log(measured.summary, Object.fromEntries(Object.entries(cases).map(([id,c])=>[id,c.conflict ?? c.compiled])));
