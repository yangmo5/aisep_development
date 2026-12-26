import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, requestProfile, sha256 } from '../candidate-evidence.mjs';
import { fromFrozen, hashJson, save } from '../outcome-review/replay.mjs';
import { counterexample } from './prompts.mjs';

const out = import.meta.dirname;
const read = (...parts) => readJson(join(out, ...parts));
const plan = read('plan.json');
const lock = read('freeze.json');
const gate = read('gate.json');
const { requestSpec } = await fromFrozen('candidate-meter.mjs');
const initialFile = join(out, 'initial', 'finished.json');
assert.equal(gate.runSha256, sha256(readFileSync(initialFile)));
const phases = gate.proceed ? ['initial', 'transfer'] : ['initial'];
if (!gate.proceed) assert(!existsSync(join(out, 'transfer')), 'Migration requires a passed gate');

const cards = ['# 实际题卡、原话和本地判据', '',
  '问题与选项来自生产复核解析。判据已在第一次付费请求前冻结，只用于本地判读。', ''];
const fingerprints = new Set();
const cases = [];
let calls = 0;
let knownTokens = 0;
let unknown = 0;
let modelWaitMs = 0;
let sourceUnchanged = true;
let archivesUnchanged = true;

for (const phase of phases) {
  const finish = read(phase, 'finished.json');
  const started = read(phase, 'started.json');
  assert.equal(started.freezeSha256, sha256(readFileSync(join(out, 'freeze.json'))));
  assert.equal(started.previousCalls, calls);
  assert.equal(started.previousKnownTokens, knownTokens);
  calls += finish.total.calls;
  knownTokens += finish.total.knownTokens;
  unknown += finish.total.unknown;
  assert.equal(calls, finish.cumulative.calls);
  assert.equal(knownTokens, finish.cumulative.knownTokens);
  assert.equal(finish.audited.length, finish.total.calls);
  sourceUnchanged &&= finish.accounting.sourceUnchanged;
  archivesUnchanged &&= finish.accounting.archivesUnchanged;

  for (const entry of finish.audited) {
    const { id, number, usage, launch } = entry;
    const input = read(phase, id, `input-${number}.json`);
    assert.equal(hashJson(input), launch.inputSha256);
    assert.equal(hashJson(input.data), entry.dataSha256);
    assert.equal(sha256(input.instruction), entry.trialInstructionSha256);
    assert.equal(requestSpec(input).fingerprint, entry.fingerprint);
    assert(!fingerprints.has(entry.fingerprint));
    fingerprints.add(entry.fingerprint);
    const { text } = plan[phase].find(row => row.id === id);
    assert.equal(input.data.text, text);
    assert.equal(input.retry, 0);
    if (input.stage === 'productDraft') {
      assert.deepEqual(input.data, { text });
      assert.equal(entry.trialInstructionSha256, lock.trialDraftSha256);
    } else {
      assert.equal(input.instruction.split(counterexample).length, 2);
      assert.equal(sha256(input.instruction.replace(counterexample + '\n\n', '')), entry.originalInstructionSha256);
      assert.equal(input.data.draft, readFileSync(join(out, phase, id, 'product-draft.md'), 'utf8'));
      assert.deepEqual(Object.keys(input.data), entry.fields);
    }
    if (usage) {
      assert.equal(usage.model, requestProfile.model);
      assert.equal(usage.reasoningEffort, requestProfile.effort);
      assert.equal(usage.maxTokens, requestProfile.maxTokens);
      modelWaitMs += usage.ms;
    }
  }

  for (const { id, text, criterion } of plan[phase]) {
    cards.push(`## ${id}`, '', `原话「${text}」`, '', criterion, '');
    const status = finish.results.find(row => row.id === id);
    const location = join(out, phase, id, 'intake.json');
    if (!status || !existsSync(location)) {
      cards.push(status ? `复核未通过，记录为 \`${status.error}\`。` : '该题未发起。', '');
      cases.push({ id, phase, ...(status ?? { notStarted: true }) });
      continue;
    }
    const result = readJson(location);
    const draftInput = read(phase, id, 'input-1.json');
    const reviewInput = read(phase, id, 'input-2.json');
    assert.equal(draftInput.stage, 'productDraft');
    assert.equal(reviewInput.stage, 'productReview');
    assert.equal(result.decisions.length, status.questions);
    cases.push({
      ...status, phase, draftOpen: reviewInput.data.open ?? [],
      practiceIds: reviewInput.data.practices.map(value => value.id),
      checks: reviewInput.data.checks.length,
      decisionGuidance: reviewInput.data.decisionGuidance?.map(value => value.basis) ?? [],
      reviewChoices: result.understanding?.choices ?? [],
    });
    if (!result.decisions.length) cards.push('零题。', '');
    for (const [index, question] of result.decisions.entries()) {
      cards.push(`### ${index + 1}. ${question.text}`, '',
        ...question.options.map(option => `- ${option}`), '', `首项理由　${question.reason}`, '');
    }
    cards.push(`[实际正文](${phase}/${id}/intake.json) · [实际首稿](${phase}/${id}/product-draft.md)`, '');
  }
}

assert.equal(calls, fingerprints.size);
assert(calls <= plan.caps.maxCalls && knownTokens <= plan.caps.maxTokens);
const report = { phaseCount: phases.length, calls, knownTokens, unknown, modelWaitMs, duplicates: 0,
  sourceUnchanged, archivesUnchanged, gate, cases };
if (process.argv[2] === '--record') {
  save(out, 'request-audit.json', report);
  writeFileSync(join(out, 'question-cards.md'), cards.join('\n').trimEnd() + '\n', { flag: 'wx' });
}
console.log(JSON.stringify({ phaseCount: phases.length, calls, knownTokens, unknown, sourceUnchanged, archivesUnchanged }));
