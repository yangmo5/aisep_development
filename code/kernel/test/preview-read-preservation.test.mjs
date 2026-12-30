import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import test from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { verifyExpectations } from '../gen/expectation.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { tempFile } from './database.mjs';
import { feedback, feedbackReplies } from './fixtures/preview-replay/directed-feedback.mjs';

async function verified(t, { initial = false, widened = false, projectCategory = true } = {}) {
  const [contract, reply] = feedbackReplies({ initial, widened });
  function hideCategory(scenarios) {
    for (const { steps } of scenarios) for (const step of steps) {
      for (const row of step.expect.rows ?? []) delete row.category;
    }
  }
  if (!projectCategory) {
    contract.queries[0].fields = contract.queries[0].fields.filter(field => field !== 'category');
    hideCategory(contract.scenarios);
  }
  assert.equal(replay(contract).passed, true);
  return verifyExpectations({ dir: dirname(tempFile(t)), candidate: { contract }, sources: contract.sources,
    async ask(_kind, instruction, input, retry) {
      assert.equal(retry, 0, instruction.split('\n').slice(-2).join('\n'));
      const proof = reply(input);
      if (!projectCategory) hideCategory(proof.scenarios);
      return JSON.stringify(proof);
    },
    revise: failure => assert.fail(JSON.stringify(failure)),
  });
}

test('a scoped read grant cannot replace a different prior visibility assertion', async t => {
  for (const projectCategory of [true, false]) {
    const before = await verified(t, { initial: true, projectCategory });
    const scope = { originals: [feedback.revision], trialReaders: new Set([feedback.primary, feedback.peer]) };
    const widened = await verified(t, { widened: true, projectCategory });
    const legitimate = await verified(t, { projectCategory });
    assert.equal(widened.verification.aligned, true);
    assert.equal(legitimate.verification.aligned, true);
    assert.throws(() => preserveBusiness(before, widened, scope), error => {
      assert.equal(error.code, 'BUSINESS_REGRESSION');
      assert.equal(error.diagnostic.reason, 'UNVERIFIED_READ_SCOPE');
      assert.deepEqual(Object.keys(error.diagnostic).sort(), ['reason', 'rule', 'step']);
      return true;
    });
    const kept = preserveBusiness(before, legitimate, scope);
    assert.ok(kept.verification.scenarios.some(case_ => case_.id === 'directedSameRole'));
    assert.ok(kept.preservation.replaced.length > 0);
  }
});

test('a prior read cannot supply row values across an intervening write', async t => {
  const before = await verified(t, { initial: true });
  const scenario = before.verification.scenarios[0];
  const [first] = scenario.steps;
  scenario.steps.splice(3, 0, { ...first,
    input: { ...first.input, body: 'another private item' },
    expect: { status: 'ok', id: 3 },
  });
  before.contract.scenarios = [];
  assert.equal(replay(testContract(before.contract, before.verification)).passed, true);
  const legitimate = await verified(t);
  assert.throws(() => preserveBusiness(before, legitimate, {
    originals: [feedback.revision], trialReaders: new Set([feedback.primary, feedback.peer]),
  }), error => {
    assert.deepEqual(error.diagnostic, { rule:'directedSameRole', step:5, reason:'UNVERIFIED_READ_SCOPE' });
    return true;
  });
});

test('an independent grant for one named reader cannot authorize another same-role reader', async t => {
  const before = await verified(t, { initial: true });
  const archived = before.verification.scenarios[0];
  const [first, second, ownerRead] = archived.steps;
  const reverse = { id: 'otherReader', sources: archived.sources, steps: [
    { ...second, input: { ...second.input, recipient: feedback.peer }, expect: first.expect },
    { ...ownerRead, expect: { status: 'ok', rows: [] } },
  ] };
  before.contract.scenarios = [{ ...reverse, sources: [before.contract.sources[0].id] }];
  before.verification.scenarios = [reverse];
  before.verification.passedIds = [reverse.id];
  assert.equal(replay(testContract(before.contract, before.verification)).passed, true);
  const widened = await verified(t, { widened: true });
  const trialReaders = new Set([feedback.primary, feedback.peer]);
  assert.throws(() => preserveBusiness(before, widened, { originals: [feedback.revision], trialReaders }), error => {
    assert.deepEqual(error.diagnostic, { rule:'otherReader', step:2, reason:'UNVERIFIED_READ_SCOPE' });
    return true;
  });
});
