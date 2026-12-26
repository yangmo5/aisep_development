import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateCandidate } from '../../../../code/kernel/gen/pipeline.mjs';
import { replay } from '../../../../code/kernel/runtime/replay.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = path => JSON.parse(read(path));
const archive = '../studio/poll-slots/requests/';
const intent = json(archive + 'a70b19b9-d193-4f6b-8556-ff40dd08140d/intent.json');
const { text, result: { intake, brief } } = json(archive + intent.body.intakeRequestId + '/turn.json');
const replies = intent.body.answers.map(({ questionId, text: reply }, index) => {
  assert.equal(questionId, intake.questions[index].id);
  return reply;
});
const decisions = intake.questions.map(question => ({
  text: question.text, options: question.options.map(option => option.text), reason: question.recommendation.reason,
}));
const resume = { decisions, replies, answer: replies.join('\n'), brief };

const raw = read('synthetic-utc-contract.json');
const { contract } = JSON.parse(raw);
const previous = json('synthetic-utc-replay.json');
const { now } = previous;
const report = replay(contract, contract.scenarios, { now });
assert.deepEqual(report, previous.report);
const steps = report.scenarios.flatMap(scenario => scenario.steps);
const matched = steps.filter(step => step.passed).length;
assert.deepEqual([matched, steps.length], [12, 26]);

using dir = mkdtempDisposableSync(join(tmpdir(), 'aisep-target-input-replay-'));
let correction;
let failure;
await assert.rejects(generateCandidate({ dir: dir.path, text, now, resume, conversation: true,
  ask: async (stage, instruction, data, retry) => {
    assert.equal(stage, 'contract');
    assert.match(instruction, /cmd\.ids.*目标键/u);
    if (retry) {
      assert.equal(data.previousOutput, raw);
      correction = data.failure;
    }
    return raw;
  },
}), error => {
  assert.equal(error.code, 'CONTRACT_INVALID');
  assert.equal(error.attempts, 2);
  failure = error.failure;
  return true;
});
assert.deepEqual(failure, correction);
const inputGaps = { missing: ['pollId'], invalid: [] };
const queryInputs = ['listSlots', 'leadingSlots'].map(query => ({ query, command: inputGaps, caps: inputGaps }));
const { conflicts, ...first } = failure;
const { conflicts: originalConflicts, ...originalFirst } = previous.generation.failure;
assert.deepEqual(first, originalFirst);
assert.equal(conflicts.length, originalConflicts.length);
for (const [i, { target, hint, ...actual }] of conflicts.entries()) {
  const { target: originalTarget, hint: originalHint, ...original } = originalConflicts[i];
  assert.deepEqual(target, { ...originalTarget, queryInputs });
  assert.deepEqual(actual, original);
  assert.notEqual(hint, originalHint);
  assert.match(hint, /既有可见范围.*cmd\.ids.*行条件/u);
}

const scenario = contract.scenarios.find(value => value.id === failure.scenario);
const { actor, command, input } = scenario.steps[failure.step];
using kernel = openKernel(contract, { now, scenarioId: scenario.id });
for (const step of scenario.steps.slice(0, failure.step)) {
  const outcome = step.command ? kernel.command(step.command, step.actor, step.input)
    : kernel.query(step.query, step.actor, step.input, { id: step.id });
  assert.deepEqual(outcome, step.expect);
}
const before = kernel.stateDigest();
const readable = kernel.query('listSlots', actor, { pollId: 1 }, { id: input.slotId });
const missingFilter = kernel.query('listSlots', actor, {}, { id: input.slotId });
const { ids, availability } = kernel.caps(actor).commands.find(entry => entry.id === command);
const result = kernel.command(command, actor, input);
const unchanged = kernel.stateDigest() === before;
assert.deepEqual(readable, previous.targetProbe.queryWithPollId);
assert.deepEqual(missingFilter, previous.targetProbe.queryWithoutPollId);
assert.deepEqual({ ids, availability }, { ids: [], availability: 'unavailable' });
assert.deepEqual(result, failure.actual);
assert.equal(unchanged, true);
assert.equal(read('synthetic-utc-contract.json'), raw);

const evidence = {
  mode: 'offline, same frozen candidate supplied to both formal contract attempts', liveCalls: 0, modelTokens: 0,
  originalReport: 'synthetic-utc-replay.json', identicalRuntimeReport: true, matched, total: steps.length,
  correction, probe: { actor, readable, missingFilter, command: { id: command, input, result, unchanged },
    caps: { ids, availability } },
};
writeFileSync(new URL('target-input-replay.json', import.meta.url), JSON.stringify(evidence, null, 2) + '\n');
console.log(`${matched}/${steps.length} unchanged; ${conflicts.length} TARGET conflicts diagnosed; ${command} caps.ids=${JSON.stringify(ids)}`);
