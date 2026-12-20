// Read-only evidence check for the 2026-12-13 T0-04 presentation.
// Replays two in-memory trajectories. All application results below are archived.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {buildCandidates} from '../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {runTrajectory} from '../../code/agent-v1/server/requirements/space/projectors.mjs';

const root = new URL('../../code/data/tier0-route-a-graduated-20261212-124000/aisep-a2-replay/', import.meta.url);
const project = new URL('projects/p_20261213_484aaf/', root);
const inputs = 'runs/r_mxlg0rl6_2032/harness/attempt-1/inputs/';
const read = path => JSON.parse(readFileSync(new URL(path, project), 'utf8'));
const byId = (rows, id) => {
  const hits = rows.filter(row => row.id === id);
  assert.equal(hits.length, 1, `Expected one record for ${id}`);
  return hits[0];
};
const space = read('dsl/requirement-space/space.json');
const clause = byId(space.sourceLedger.clauses, 'clause.10');
const obligation = byId(space.sourceLedger.obligations, 'source-obligation.10');
assert.match(clause.text, /T0-04/);
assert.ok(clause.obligationIds.includes(obligation.id) && obligation.objectRefs.includes('action.reply.hide'));
assert.equal(obligation.status, 'pending_review');
const scenarioId = 'scenario.forum.member-hide-denied';
function replay(explicitMember) {
  const copy = structuredClone(space);
  const step = byId(byId(copy.trajectories, scenarioId).steps, 'step.member.hide');
  assert.equal(step.actorRolesByAction, 'auto');
  assert.deepEqual(step.expect, {status: 'denied', worldUnchanged: true});
  if (explicitMember) {
    delete step.actorRolesByAction;
    step.actorRoles = ['role.member'];
  }
  const candidate = chooseWorkingCandidate(buildCandidates(copy), copy);
  const run = runTrajectory(copy, candidate, scenarioId);
  assert.ok(!run.error, 'Trajectory execution failed');
  const actual = byId(run.steps, step.id);
  return {roles: actual.actorRoles, expected: step.expect.status, observed: actual.status,
    unchanged: isDeepStrictEqual(actual.before, actual.after), verdict: run.expectations.status};
}
const original = replay(false);
const control = replay(true);
assert.deepEqual(original, {roles: ['role.moderator'], expected: 'denied', observed: 'allowed', unchanged: false, verdict: 'failed'});
assert.deepEqual(control, {roles: ['role.member'], expected: 'denied', observed: 'denied', unchanged: true, verdict: 'passed'});

const publishedId = `scenario.direct.${scenarioId}`;
const published = byId(read(inputs + 'specification.json').scenarios, publishedId).steps[0];
const invocation = 'rdl/invocations/008-command-action.reply.hide.';
const request = read(invocation + 'input.json');
const result = read(invocation + 'output.json');
assert.equal(published.id, 'scenario-step.member.hide');
assert.equal(published.actorId, 'member.one');
assert.deepEqual(published.actorRoles, original.roles);
assert.deepEqual(request.actorRoles, published.actorRoles);
assert.equal(request.actorId, published.actorId);
assert.equal(published.expect.status, original.observed);
assert.equal(result.status, published.expect.status);
assert.equal(result.state['field.reply.rows'][0].hidden, true);
const check = byId(read('rdl/checks/rdl-checks.json').checks, `rdl-scenario:${publishedId}`);
assert.match(check.message, /passed/);
const observation = JSON.parse(check.evidence).find(step => step.stepId === published.id);
assert.equal(observation.status, result.status);

const binding = byId(read(inputs + 'development-input.json').contractBindings, 'contract.action.action.reply.hide');
assert.ok(binding.obligationIds.includes(obligation.id));
const plan = read(inputs + 'task-plan.json');
for (const id of [`implement.${binding.id}`, `verify.${binding.id}`, `verify.acceptance.scenario.${publishedId}`]) byId(plan.nodes, id);
assert.equal(plan.executionScheduled, false);
const revision = 'revisions/rev_001/';
const manifest = read(revision + 'rdl/generated/generated-contract.json');
const service = manifest.files.find(file => file.path === binding.artifactPath);
const hash = createHash('sha256').update(readFileSync(new URL(revision + binding.artifactPath, project))).digest('hex');
assert.equal(hash, service.sha256);
const log = readFileSync(new URL('acceptance/A2-replay/acceptance-transcripts.jsonl', root), 'utf8');
const tests = log.trim().split(/\r?\n/).map(line => JSON.parse(line)).filter(row => row.caseId === 'B-03');
const named = name => tests.find(row => row.step === name);
const denied = named('member cannot hide r-1');
const visible = named('member still sees r-1');
const allowed = named('moderator hides r-1');
assert.equal(denied.request.role, 'role.member');
assert.equal(allowed.request.role, 'role.moderator');
assert.ok(visible.response.json.rows.some(row => row.replyId === 'r-1' && !row.hidden));
const statuses = [denied, visible, allowed].map(row => row.response.status);
assert.deepEqual(statuses, [403, 200, 200]);
console.log(JSON.stringify({source: clause.id, review: obligation.status, replay: {original, control},
  archived: {publishedRole: published.actorRoles, publishedExpectation: published.expect.status,
    generatedCheck: 'passed', executionScheduled: plan.executionScheduled, serviceSHA256: hash, blackBoxB03: statuses},
  finding: 'The published check exercised moderator approval. The member denial was separately observed in B-03.'}, null, 2));
