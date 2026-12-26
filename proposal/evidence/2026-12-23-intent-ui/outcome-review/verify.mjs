import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, requestProfile, sha256 } from '../candidate-evidence.mjs';
import { archivedCases, fromFrozen, frozenSources, hashJson, out, save } from './replay.mjs';

const read = (...parts) => readJson(join(out, ...parts));
const { digest } = await frozenSources();
const archive = read('archive-replay.json');
const { requestSpec } = await fromFrozen('candidate-meter.mjs');
const originals = new Map(archivedCases(digest).map(row => [row.id, row]));
assert.equal(digest, archive.digest);
assert.equal(archive.newCalls, 0);
for (const row of archive.cases) {
  const { draft, review, receipt } = originals.get(row.id);
  const { total, shared, ...recordedResult } = receipt.result;
  assert.deepEqual(row.draft, draft.proof);
  assert.deepEqual(row.review, review.proof);
  assert.equal(row.sealedResultSha256, hashJson(recordedResult));
  assert.deepEqual(read('replayed', row.id, 'intake.json'), readJson(join(receipt.dir, 'intake.json')));
}

const priorRequests = new Set([...originals.values()].flatMap(row =>
  [row.draft, row.review].map(hit => requestSpec(hit.input).fingerprint)));
const actual = new Set();
const checked = [];
let knownTokens = 0;
let modelWaitMs = 0;
let inputTokens = 0;
let outputTokens = 0;
const first = read('live', 'outcome-started.json');
const freshCases = new Map([...read('new-requests.json'), read('guidance-request.json')].map(row => [row.id, row.text]));

for (const phase of ['live', 'guidance-probe']) {
  const start = read(phase, 'outcome-started.json');
  const finish = read(phase, 'outcome-finished.json');
  assert.equal(finish.accounting.originalEvidenceUnchanged, true);
  assert.equal(finish.accounting.productionUnchangedDuringRun, true);
  assert.deepEqual(start.production, first.production);
  assert.equal(start.newRequestsSha256, sha256(readFileSync(join(out, 'new-requests.json'))));
  if (phase === 'guidance-probe') {
    assert.equal(start.probeRequestSha256, sha256(readFileSync(join(out, 'guidance-request.json'))));
    assert.equal(start.previousCalls, actual.size);
    assert.equal(start.previousTokens, knownTokens);
  }
  assert.deepEqual(finish.results.map(row => row.id), start.selection);
  for (const row of finish.results) {
    assert(!row.error && row.completeUsage);
    const { id } = row;
    const original = originals.get(id);
    const result = read(phase, id, 'intake.json');
    assert.equal(result.decisions.length, row.questions);
    const calls = finish.launches.filter(record => record.id === id);
    const stages = original ? ['productReview'] : ['productDraft', 'productReview'];
    assert.deepEqual(calls.map(call => call.stage), stages);
    assert.equal(row.calls, calls.length);
    const review = read(phase, id, `input-${calls.length}.json`);
    if (original) {
      assert.equal(JSON.stringify(review.data), JSON.stringify(original.review.input.data));
      assert.notEqual(review.instruction, original.review.input.instruction);
      assert.equal(read(phase, id, 'archived-draft.json').rawSha256, original.draft.proof.rawSha256);
    } else {
      assert.deepEqual(read(phase, id, 'input-1.json').data, { text: freshCases.get(id) });
      assert.equal(review.data.draft, readFileSync(join(out, phase, id, 'product-draft.md'), 'utf8'));
    }
    assert.equal(review.data.text, original?.text ?? freshCases.get(id));
    for (const call of calls) {
      const input = read(phase, id, `input-${call.call}.json`);
      const wire = read(phase, id, `wire-${call.call}.json`);
      const fingerprint = requestSpec(input).fingerprint;
      assert.equal(wire.inputSha256, call.inputSha256);
      assert.equal(hashJson(input), call.inputSha256);
      assert.equal(wire.requestSha256, fingerprint);
      assert(!actual.has(fingerprint) && !priorRequests.has(fingerprint));
      actual.add(fingerprint);
      assert.equal(input.retry, 0);
      assert.equal(call.usage.model, requestProfile.model);
      assert.equal(call.usage.reasoningEffort, requestProfile.effort);
      assert.equal(call.usage.maxTokens, requestProfile.maxTokens);
      assert.equal(call.usage.finish, 'stop');
      assert(!call.usage.error && Number.isSafeInteger(call.usage.tokens));
      knownTokens += call.usage.tokens;
      inputTokens += call.usage.promptTokens;
      outputTokens += call.usage.completionTokens;
      modelWaitMs += call.usage.ms;
    }
    checked.push({
      id, calls: row.calls, knownTokens: row.knownTokens, questions: row.questions,
      fields: Object.keys(review.data),
      practices: review.data.practices.map(p => p.id),
      checkCount: review.data.checks.length,
      decisionGuidance: review.data.decisionGuidance?.map(row => row.basis) ?? [],
      ...(original && { comparedReviewDataSha256: hashJson(review.data) }),
    });
  }
}

const final = read('guidance-probe', 'outcome-finished.json');
const firstFinish = read('live', 'outcome-finished.json');
assert.equal(actual.size, final.cumulative.calls);
assert.equal(knownTokens, final.cumulative.knownTokens);
assert.equal(inputTokens + outputTokens, knownTokens);
assert(actual.size <= 10 && knownTokens <= 150000);
assert.equal(checked.reduce((sum, row) => sum + row.knownTokens, 0), knownTokens);
const result = {
  at: new Date().toISOString(), archivedReplayCases: archive.cases.length, sameReviewDataCases: originals.size,
  calls: actual.size, knownTokens, inputTokens, outputTokens, modelWaitMs, retries: 0,
  duplicates: 0, unsettled: 0, originalEvidenceFiles: firstFinish.accounting.originalEvidenceFiles,
  cases: checked,
};
if (process.argv.includes('--record')) save(out, 'verification.json', result);
console.log(JSON.stringify(result));
