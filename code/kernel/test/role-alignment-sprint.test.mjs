import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviseContractForAlignment } from '../gen/plan-and-revise.mjs';

const contract = { entities: [{ id: 'message' }, { id: 'profile' }], roles: ['member', 'reviewer'] };
const oldRole = [{ role: 'reviewer', relation: 'subset', parent: 'member', citations: [], exceptions: [] }];
const correctedRole = [{ role: 'reviewer', relation: 'independent', citations: [], exceptions: [] }];

function fixture(failure, state = {}) {
  const current = { contract, extern: { 'helper.mjs': 'export default 1;' },
    labels: { member: 'Member' }, design: { goal: 'Read' }, roleContinuity: oldRole };
  const frames = [];
  const args = {
    failure, current, result: current, state, orchestration: {}, compact: false, thin: false,
    data: { sources: ['Explicit source'] }, fullContext: () => ({}),
    effectiveFullPrompt: 'full', ready: true, answered: '', citation: '', guidanceRules: '', planNote: '',
    drafting: 'draft', dir: '.',
    async send(stage, prompt, data) {
      frames.push({ stage, prompt, data: structuredClone(data) });
      return JSON.stringify({ roleContinuity: correctedRole });
    },
    check(output, attempt, amendment) {
      assert.equal(attempt, 'alignment');
      assert.equal(amendment, current);
      return output;
    },
  };
  return { args, current, frames };
}

for (const failure of [
  { code: 'ROLE_CONTINUITY_REVIEW_REQUIRED', diagnostic: { reason: 'ROLE_CONTINUITY_CONFLICT' } },
  { code: 'BUSINESS_REGRESSION', diagnostic: { reason: 'ROLE_CONTINUITY_CONFLICT' } },
]) {
  test(`${failure.code} keeps the current multi-entity candidate for role-only repair`, async () => {
    const { args, current, frames } = fixture(failure, { submitted: { ruleEdits: [{ at: ['commands', 'old'] }] } });
    const result = await reviseContractForAlignment(args);
    assert.equal(frames.length, 1);
    assert.match(frames[0].prompt, /主体关系/);
    assert.doesNotMatch(frames[0].prompt, /契约定向对齐修订器/);
    const supplied = JSON.parse(frames[0].data.previousOutput);
    assert.deepEqual(supplied.contract, current.contract);
    assert.deepEqual(supplied.roleContinuity, oldRole);
    assert.deepEqual(result.contract, current.contract);
    assert.deepEqual(result.extern, current.extern);
    assert.deepEqual(result.labels, current.labels);
    assert.deepEqual(result.design, current.design);
    assert.deepEqual(result.roleContinuity, correctedRole);
  });
}

test('ordinary multi-entity acceptance mismatches still request a candidate-based rule patch', async () => {
  const { args, current, frames } = fixture({ code: 'EXPECTATION_MISMATCH', disagreements: [] });
  const edits = [{ at: ['commands', 'create', 'guard'], from: false, to: true }];
  args.send = async (stage, prompt, data) => {
    frames.push({ stage, prompt, data: structuredClone(data) });
    return JSON.stringify({ ruleEdits: edits });
  };
  const result = await reviseContractForAlignment(args);
  assert.match(frames[0].prompt, /契约定向对齐修订器/);
  assert.deepEqual(frames[0].data.previous.contract, current.contract);
  assert.deepEqual(result.ruleEdits, edits);
});
