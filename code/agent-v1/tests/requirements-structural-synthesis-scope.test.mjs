// A validation failure outside the writable workset becomes an exact related-scope
// request; it never triggers another full redraw of the accepted components.
import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {synthesizeStructuralProposal} from '../server/requirements/space/hci/structural-synthesis.mjs';

const source = 'Clarify the repeat-loan rejection while keeping the existing limit.';
const trajectory = {
  id: 'trajectory.library.borrow-limit',
  name: 'Borrow copies within the limit',
  description: 'Attempt a second loan after reaching the existing limit.',
  initial: {values: {'field.book.stock': 5}},
  steps: [{id: 'step.borrow.repeat', label: 'Attempt a repeat loan', kind: 'action', actionId: 'action.book.borrow',
    actorRolesByAction: 'auto', input: {'borrow.quantity': 1}, expect: {status: 'denied', worldUnchanged: true}}],
};
const target = {kind: 'trajectory', id: trajectory.id, objectHash: canonicalHash(trajectory)};
const related = {kind: 'trajectory', id: 'scenario.library.other', label: 'Other scenario', objectHash: canonicalHash({id: 'x'})};
const component = {id: 'change.borrow-limit', kind: target.kind, objectId: target.id,
  intent: 'Clarify the repeat-loan rejection in the trial.', provenance: {origin: 'ai-decided',
    basisType: 'engineering-choice', rationale: 'Match the requested rejection to the existing trial.', clauseIndexes: [0]}};
const reply = value => ({content: JSON.stringify(value)});
const validationFailure = trajectoryId => Object.assign(new Error('The structural proposal failed native checks.'), {
  code: 'EVOLUTION_VALIDATION_FAILED',
  diagnostics: [{code: 'DRAFT_TRAJECTORY_EXPECTATION_FAILED', path: '/trajectories/1/steps/0/expect',
    trajectoryId, stepId: 'step.other', message: 'A related trajectory assertion failed.'}],
});

function harness({relatedScopeTargets, fail}) {
  const stages = [];
  const terminals = [];
  const payload = {
    newObjectPrefix: 'candidate.revision.', sourceClauses: [source], relatedScopeTargets,
    workset: {targets: [target], objects: [{...target, ast: trajectory}], index: []},
  };
  const run = synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete() { throw fail(); },
    validateTerminal(terminal) {
      assert.deepEqual(Object.keys(terminal).sort(), ['route', 'targets']);
      assert.equal(terminal.route, 'request-scope');
      for (const item of terminal.targets) {
        assert.deepEqual(Object.keys(item).sort(), ['id', 'kind', 'reason']);
        assert.ok(item.reason.length > 0 && item.reason.length <= 500);
      }
      terminals.push(terminal);
    },
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      const {bindingHash} = packet;
      stages.push(packet.stage);
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [{
        kind: target.kind, id: target.id, disposition: 'change', rationale: 'Clarify the repeat-loan rejection.',
      }], components: [component]});
      if (packet.stage === 'components') return reply({bindingHash, components: [{id: component.id, value: trajectory}]});
      return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source, kind: 'behavior', objectRefs: [target.id]}]});
    },
  });
  return {run, stages, terminals};
}

test('a validation failure on a related non-writable trajectory returns the exact scope request without a redraw', async () => {
  const {run, stages, terminals} = harness({
    relatedScopeTargets: [{...related, objectHash: canonicalHash(related)}],
    fail: () => validationFailure('scenario.library.other'),
  });
  const result = await run;
  assert.equal(result.raw.route, 'request-scope');
  assert.deepEqual(result.raw.targets.map(item => [item.kind, item.id]), [['trajectory', 'scenario.library.other']]);
  assert.match(result.raw.targets[0].reason, /exact related object must join the confirmed scope/u);
  assert.deepEqual(stages, ['plan', 'components', 'interpretations']);
  assert.equal(result.meta.calls, 3);
  assert.equal(terminals.length, 1);
});

test('a validation failure on an object that is neither writable nor related fails fast', async () => {
  const {run, stages} = harness({
    relatedScopeTargets: [{...related, objectHash: canonicalHash(related)}],
    fail: () => validationFailure('scenario.library.unknown'),
  });
  await assert.rejects(run, error => {
    assert.equal(error.code, 'EVOLUTION_VALIDATION_FAILED');
    assert.equal(error.diagnostics[0].trajectoryId, 'scenario.library.unknown');
    return true;
  });
  // The three accepted drafting calls stay, and no repair call is added.
  assert.deepEqual(stages, ['plan', 'components', 'interpretations']);
});
