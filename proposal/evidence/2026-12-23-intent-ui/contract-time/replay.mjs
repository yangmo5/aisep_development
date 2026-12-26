import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateCandidate, missingTargetProjections } from '../../../../code/kernel/gen/pipeline.mjs';
import { parseUnique } from '../../../../code/kernel/parse-unique.mjs';
import { validateContract } from '../../../../code/kernel/runtime/contract.mjs';
import { replay } from '../../../../code/kernel/runtime/replay.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const output = new URL('./', import.meta.url);
const archive = new URL('../studio/poll-slots/requests/', output);
const request = new URL('a70b19b9-d193-4f6b-8556-ff40dd08140d/', archive);
const model = new URL('model/ea8fa2ad-585a-466a-9b5c-efc90b0485fb/', request);
const read = (base, path) => readFileSync(new URL(path, base), 'utf8');
const json = (base, path) => JSON.parse(read(base, path));
const save = (path, value) => writeFileSync(new URL(path, output), JSON.stringify(value, null, 2) + '\n');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

const raw03 = read(model, 'raw/03.txt');
const raw04 = read(model, 'raw/04.txt');
const submitted = parseUnique(raw04);
const historicalResult = json(request, 'result.json');
const clipped = json(request, 'generation/contract-failure-1.json').failure;
const originalFailure = json(request, 'generation/contract-failure-2.json').failure;
const usage = read(model, 'usage.jsonl').trim().split('\n').map(line => JSON.parse(line));
assert.deepEqual(usage.map(call => [call.stage, call.retry, call.finish, call.output]), [
  ['contract', 0, 'length', 'raw/03.txt'],
  ['contract', 1, 'stop', 'raw/04.txt'],
]);
assert.equal(clipped.code, 'OUTPUT_TRUNCATED');
assert.equal(historicalResult.failure.code, 'CONTRACT_INVALID');
assert.equal(submitted.extern, undefined);

const intent = json(request, 'intent.json');
const turn = json(archive, intent.body.intakeRequestId + '/turn.json');
const { text } = turn;
const { intake, brief } = turn.result;
const replies = intent.body.answers.map(({ questionId, text: reply }, index) => {
  assert.equal(questionId, intake.questions[index].id);
  return reply;
});
const decisions = intake.questions.map(question => ({
  text: question.text, options: question.options.map(option => option.text), reason: question.recommendation.reason,
}));
const resume = { decisions, replies, answer: replies.join('\n'), brief };
const now = intent.at; // Only freezes the in-memory clock for reproducible newly generated metadata.

async function runGeneration(offlineReply) {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'aisep-contract-time-'));
  const turns = [];
  let result;
  try {
    await generateCandidate({ dir: dir.path, text, now, resume, conversation: true,
      ask: async (stage, instruction, data, retry) => {
        assert.equal(stage, 'contract');
        assert.equal(turns.length, retry);
        assert.equal(data.text, text);
        assert.equal(data.answer, resume.answer);
        assert.equal(instruction.split('\n').filter(line => line.includes('YYYY-MM-DDThh:mm:ssZ')).length, 1);
        turns.push({ stage, retry, ...(data.failure && { failureSent: data.failure }) });
        if (!retry) throw Object.assign(new Error(clipped.code), {
          code: clipped.code, diagnostic: clipped, previousOutput: raw03,
        });
        assert.equal(data.previousOutput, raw03);
        assert.deepEqual(data.failure, clipped);
        return offlineReply;
      },
    });
    assert.fail('Both the archived reply and the UTC-only comparison must fail');
  } catch (error) {
    assert.equal(error.code, 'CONTRACT_INVALID');
    assert.equal(error.attempts, 2);
    result = { code: error.code, attempts: error.attempts, failure: error.failure };
  }
  assert.equal(existsSync(join(dir.path, 'contract.json')), false);
  for (const [i, expected] of [raw03, offlineReply].entries()) {
    const captured = JSON.parse(readFileSync(join(dir.path, `contract-failure-${i + 1}.json`), 'utf8'));
    assert.equal(captured.previousOutput, expected);
    turns[i].recordedFailure = captured.failure;
  }
  return { ...result, turns };
}

let runtimeFailure;
assert.throws(() => replay(submitted.contract), error => {
  runtimeFailure = error.diagnostic;
  assert.equal(error.code, 'CONTRACT');
  assert.deepEqual(runtimeFailure, originalFailure);
  return true;
});
const unchanged = await runGeneration(raw04);
assert.equal(unchanged.failure.path, 'scenarios[1].initial.TimeSlot[0].start');
assert.equal(unchanged.failure.code, 'TIME_FORMAT');

// This one comparison declares that the model-authored scenario samples use UTC.
// Walk only the known synthetic fields and never apply this conversion to a user value.
const synthetic = structuredClone(submitted);
const changes = [];
function specifyUtc(record, path) {
  for (const field of ['start', 'end']) {
    const before = record[field];
    assert.match(before, /^2026-05-0[1-3]T\d\d:\d\d:\d\d$/u);
    const after = before + 'Z';
    record[field] = after;
    changes.push({ path: `${path}.${field}`, before, after });
  }
}
for (const [i, scenario] of synthetic.contract.scenarios.entries()) {
  const path = `scenarios[${i}]`;
  for (const [j, row] of (scenario.initial?.TimeSlot ?? []).entries()) {
    specifyUtc(row, `${path}.initial.TimeSlot[${j}]`);
  }
  for (const [j, step] of scenario.steps.entries()) {
    if (step.command === 'addSlot') specifyUtc(step.input, `${path}.steps[${j}].input`);
    if (step.query === 'listSlots' || step.query === 'leadingSlots') {
      for (const [k, row] of step.expect.rows.entries()) {
        specifyUtc(row, `${path}.steps[${j}].expect.rows[${k}]`);
      }
    }
  }
}
assert.equal(changes.length, 34);
const { path, value, related } = unchanged.failure;
assert.deepEqual([{ path, value }, ...related].sort((a, b) => a.path.localeCompare(b.path)),
  changes.map(({ path, before: value }) => ({ path, value })).sort((a, b) => a.path.localeCompare(b.path)));
const restore = structuredClone(synthetic);
for (const { path, before } of changes) {
  const pieces = path.match(/[A-Za-z][A-Za-z0-9]*|\d+/gu);
  const key = pieces.pop();
  const row = pieces.reduce((node, part) => node[part], restore.contract);
  row[key] = before;
}
assert.deepEqual(restore, submitted, 'Only the listed 34 sample values may differ');

const contract = validateContract(synthetic.contract);
const report = replay(contract, contract.scenarios, { now });
assert.equal(report.passed, false);
const generation = await runGeneration(JSON.stringify(synthetic));
assert.equal(generation.failure.scenario, 'emptyStartAndLock');
assert.equal(generation.failure.actual.code, 'TARGET');
assert.equal(generation.failure.time, undefined);
const cases = report.scenarios.map(({ id, steps, passed }, index) => ({
  id, passed, steps: steps.length, matched: steps.filter(step => step.passed).length,
  firstMismatch: steps.findIndex(step => !step.passed) + 1 || null,
  operations: contract.scenarios[index].steps.map(step => step.command ?? step.query),
}));

function probeTarget() {
  using kernel = openKernel(contract, { now, scenarioId: 'emptyStartAndLock' });
  const scenario = contract.scenarios[0];
  for (const { actor, command, input, expect } of scenario.steps.slice(0, 5)) {
    assert.deepEqual(kernel.command(command, actor, input), expect);
  }
  const { actor, command, input } = scenario.steps[6];
  const before = kernel.stateDigest();
  const detail = kernel.query('listSlots', actor, { pollId: 1 }, { id: input.slotId });
  const withoutPoll = kernel.query('listSlots', actor, {}, { id: input.slotId });
  const result = kernel.command(command, actor, input);
  const unchanged = kernel.stateDigest() === before;
  assert.equal(detail.rows[0]._id, input.slotId);
  assert.deepEqual(withoutPoll, { status: 'invalid', code: 'TYPE', ruleId: 'listSlots' });
  assert.deepEqual(result, { status: 'denied', code: 'TARGET', ruleId: command });
  assert.equal(unchanged, true);
  return { actor, queryWithPollId: detail, queryWithoutPollId: withoutPoll,
    command: { id: command, input, result, unchanged },
    sameEntityQueries: contract.queries.filter(q => q.entity === 'TimeSlot').map(q => ({ id:q.id, input:q.input })),
    missingTargetProjections: missingTargetProjections(contract) };
}

assert.equal(sha(read(model, 'raw/03.txt')), sha(raw03));
assert.equal(sha(read(model, 'raw/04.txt')), sha(raw04));
save('original-replay.json', {
  mode: 'offline', liveCalls: 0, historicalResult, historicalUsage: usage,
  raw03Sha256: sha(raw03), raw04Sha256: sha(raw04), runtimeFailure, generation: unchanged,
});
save('synthetic-utc-contract.json', synthetic);
save('synthetic-utc-replay.json', {
  mode: 'offline synthetic comparison', liveCalls: 0, now, changes, compiled: true,
  cases, generation, targetProbe: probeTarget(), report,
});
console.log(cases.map(({ id, matched, steps }) => `${id} ${matched}/${steps}`).join('\n'));
