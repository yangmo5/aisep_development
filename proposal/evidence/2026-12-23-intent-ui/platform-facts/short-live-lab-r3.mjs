import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const evidence = import.meta.dirname;
const repo = resolve(evidence, '../../../..');
const dir = join(evidence, 'short-live-lab-r3-001');
const frozen = 'tmp/intent-ui/candidate/proposal/evidence/2026-12-23-intent-ui';
const caps = { maxCalls: 1, maxTokens: 45000 };
const files = ['code/kernel/gen/product-review.mjs', 'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/usage.mjs',
  'code/agent-v1/server/knowledge/decision-guidance.mjs', 'code/agent-v1/server/model.mjs'];
const fromRepo = file => import(pathToFileURL(join(repo, file)).href);
const hash = value => createHash('sha256').update(value).digest('hex');
const hashes = paths => Object.fromEntries(paths.map(path => [path, hash(readFileSync(path))]));
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const stop = code => Object.assign(new Error(code), { code });

async function main() {
  assert.deepEqual(process.argv.slice(2), ['--execute-once']);
  const preflightFile = join(evidence, 'short-preflight/preflight.json');
  const priorRun = join(evidence, 'live-compare-001/run-finished.json');
  const original = join(evidence, 'live-compare-001/lab-r3');
  const preflight = json(preflightFile);
  const previous = json(priorRun);
  const reference = previous.rows.find(row => row.id === 'lab-r3').reviewRequest;
  const text = json(join(original, 'intake.json')).understanding.facts[0];
  const draft = readFileSync(join(original, 'product-draft.md'), 'utf8');
  const shortPrompt = readFileSync(join(evidence, 'short-review-prompt.txt'), 'utf8');
  const oldEvidence = hashes([preflightFile, priorRun, join(original, 'intake.json'), join(original, 'product-draft.md')]);
  const production = hashes(files.map(file => join(repo, file)));
  const [previousLabCall] = readFileSync(join(original, 'usage.jsonl'), 'utf8').trim().split(/\r?\n/u).map(JSON.parse);
  const request = { model: previousLabCall.model, effort: previousLabCall.reasoningEffort, maxTokens: previousLabCall.maxTokens };
  assert.deepEqual(request, { model: 'deepseek-flash', effort: 'high', maxTokens: 32768 });
  assert.equal(preflight.admitted, false);
  assert.equal(hash(text), reference.textSha256);
  assert.equal(hash(draft), reference.draftSha256);
  assert.equal(hash(shortPrompt), preflight.candidatePromptSha256);
  assert(previous.rows.every(row => row.reviewRequest.instructionSha256 !== hash(shortPrompt)));

  const { batchBudget, caseMeter, requestSpec } = await fromRepo(`${frozen}/candidate-meter.mjs`);
  const { loadProjectRuntime } = await fromRepo(`${frozen}/candidate-runtime.mjs`);
  const { generateCandidate } = await fromRepo('code/kernel/gen/pipeline.mjs');
  const { productReviewContext } = await fromRepo('code/agent-v1/server/knowledge/decision-guidance.mjs');

  // A second invocation cannot reuse this destination or send the request again.
  mkdirSync(dir);
  save('run-started.json', { mode: 'independent live increment', startedAt: new Date().toISOString(), case: 'lab-r3',
    caps, request, originalDataSha256: reference.dataSha256, draftSha256: reference.draftSha256,
    expectedRequestSha256: preflight.requestSha256, oldDecision: { remaining: preflight.remainingKnownTokens,
      reservation: preflight.reservedTokens, admitted: preflight.admitted }, production });

  const budget = batchBudget(caps.maxCalls, caps.maxTokens);
  let metered, result, blocked, failed, prepared = false;
  let status = 'review-failed';
  try {
    const runtime = await loadProjectRuntime(repo, repo, request.model);
    metered = caseMeter({ dir, id: 'platform-facts-short-lab-r3', budget, runtime });
    result = await generateCandidate({ text, dir, designReview: true, reviewContext: productReviewContext,
      async ask(stage, _instruction, data, retry = 0) {
        if (retry) {
          blocked = { stage, retry };
          throw stop('REVIEW_RETRY_NOT_SENT');
        }
        if (stage === 'productDraft') {
          assert.deepEqual(data, { text });
          return draft;
        }
        if (stage === 'contract') {
          blocked = { stage, retry };
          throw stop('REVIEW_HANDOFF');
        }
        assert.equal(stage, 'productReview');
        assert.equal(prepared, false);
        assert.equal(hash(JSON.stringify(data)), reference.dataSha256);
        const input = { stage, instruction: shortPrompt, data, retry };
        const spec = requestSpec(input);
        assert.equal(spec.options.maxTokens, request.maxTokens);
        assert.equal(spec.options.reasoningEffort, request.effort);
        assert.equal(spec.fingerprint, preflight.requestSha256);
        assert.equal(spec.reservation, preflight.reservedTokens);
        assert(spec.reservation <= caps.maxTokens);
        assert(!runtime.isPrivate(JSON.stringify(input)));
        prepared = true;
        save('review-input.json', input);
        save('comparison.json', { sameDataAsFirstLiveReview: true, dataSha256: reference.dataSha256,
          previousPromptSha256: reference.instructionSha256, candidatePromptSha256: hash(shortPrompt),
          requestSha256: spec.fingerprint, reservation: spec.reservation });
        return metered.send(input);
      },
    });
    status = 'waiting-for-user-answers';
  } catch (error) {
    if (error.code === 'REVIEW_HANDOFF') {
      result = json(join(dir, 'intake.json'));
      assert.deepEqual(result.decisions, []);
      save('questions.json', []);
      status = 'reviewed-no-questions';
    } else {
      failed = error.code ?? 'RUN_ERROR';
    }
  }

  const total = budget.summary();
  const usage = metered?.summary();
  const noChange = paths => Object.entries(hashes(Object.keys(paths))).every(([file, value]) => paths[file] === value);
  const settlement = { status, case: 'lab-r3', finishedAt: new Date().toISOString(),
    calls: total.calls, knownTokens: total.knownTokens, meter: usage, budget: total,
    ...(result && { questions: result.decisions.length }), ...(failed && { failed }), ...(blocked && { blocked }),
    contractSent: false, retriesSent: 0, answersSupplied: false,
    rawSaved: existsSync(join(dir, 'raw/01.txt')), oldEvidenceUnchanged: noChange(oldEvidence),
    productionUnchanged: noChange(production) };
  save('run-finished.json', settlement);
  console.log(JSON.stringify(settlement));
  if (failed || total.stopped || total.calls !== 1 || total.unknown || !usage?.complete) process.exitCode = 1;
}

main().catch(error => {
  console.error(JSON.stringify({ failed: error.code ?? 'RUN_ERROR' }));
  process.exitCode = 1;
});
