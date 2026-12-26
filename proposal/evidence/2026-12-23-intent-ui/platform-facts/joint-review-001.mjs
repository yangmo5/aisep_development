import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const evidence = import.meta.dirname;
const repo = resolve(evidence, '../../../..');
const dir = join(evidence, 'joint-review-001');
const previousDir = join(evidence, 'live-compare-001');
const frozen = 'tmp/intent-ui/candidate/proposal/evidence/2026-12-23-intent-ui';
const files = ['code/kernel/gen/product-review.mjs', 'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/usage.mjs',
  'code/agent-v1/server/model.mjs', 'code/agent-v1/server/knowledge/decision-guidance.mjs'];
const cases = ['poll-slots', 'lab-r3', 'bike-log'];
const caps = { maxCalls: 3, maxTokens: 130000 };
const model = 'deepseek-flash';
const effort = 'high';
const maxCompletionTokens = 32768;
const target = '追到必要的初始对象、数值和名录从何而来，由谁建立。';
const replacement = '新应用可识别当前操作者及其角色，可据此区分本人、归属和去重。现实已有的对象不等于应用已建档。查清第一笔所需的业务记录由谁建立或按原话导入。原话未要求额外资格时，直接用已有角色，不为分配角色另建名册。草案自选的边界与生效时点也要回到原话核实，会改变结果又未定的留给用户。';
const fromRepo = file => import(pathToFileURL(join(repo, file)).href);
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = path => hash(readFileSync(path));
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const stop = code => Object.assign(new Error(code), { code });

async function main() {
  assert.deepEqual(process.argv.slice(2), ['--execute-once']);
  const production = Object.fromEntries(files.map(file => [file, digest(join(repo, file))]));
  const gateFile = join(evidence, 'joint-review-gate.md');
  const gateHash = digest(gateFile);
  const baseline = readJson(join(evidence, '../outcome-review/live/bike-log/input-2.json')).instruction;
  assert.equal(hash(baseline), 'dd4bd255f31c34f52a0044b9103ce52ee009672cdffe0cd339f726f7454459c7');
  assert.equal(baseline.split(target).length, 2);
  const candidate = baseline.replace(target, replacement);
  const previous = readJson(join(previousDir, 'run-finished.json'));
  assert(previous.rows.every(row => row.reviewRequest.instructionSha256 !== hash(candidate)));
  assert.notEqual(hash(candidate), digest(join(evidence, 'short-review-prompt.txt')));
  const selected = cases.map(id => {
    const original = join(previousDir, id);
    const { reviewRequest: reference } = previous.rows.find(row => row.id === id);
    const text = readJson(join(original, 'intake.json')).understanding.facts[0];
    const draft = readFileSync(join(original, 'product-draft.md'), 'utf8');
    assert.equal(hash(text), reference.textSha256);
    assert.equal(hash(draft), reference.draftSha256);
    return { id, text, draft, reference };
  });

  const { batchBudget, caseMeter, requestSpec } = await fromRepo(`${frozen}/candidate-meter.mjs`);
  const { loadProjectRuntime } = await fromRepo(`${frozen}/candidate-runtime.mjs`);
  const { generateCandidate } = await fromRepo('code/kernel/gen/pipeline.mjs');
  const { productReviewContext } = await fromRepo('code/agent-v1/server/knowledge/decision-guidance.mjs');

  function review(example, out, boundary, onReview) {
    return generateCandidate({ text: example.text, dir: out, designReview: true, reviewContext: productReviewContext,
      async ask(stage, official, data, retry = 0) {
        if (retry || stage === 'contract') {
          Object.assign(boundary, { stage, retry });
          throw stop(retry ? 'RETRY_NOT_SENT' : 'REVIEW_HANDOFF');
        }
        if (stage === 'productDraft') {
          assert.deepEqual(data, { text: example.text });
          return example.draft;
        }
        assert.equal(stage, 'productReview');
        assert.equal(official, baseline);
        assert.equal(hash(JSON.stringify(data)), example.reference.dataSha256);
        return onReview({ stage, instruction: candidate, data, retry });
      },
    });
  }

  // The exclusive run directory also prevents a restarted script from resending any case.
  mkdirSync(dir);
  writeFileSync(join(dir, 'joint-review-prompt.txt'), candidate, { flag: 'wx' });
  const planningDir = join(dir, 'preflight');
  mkdirSync(planningDir);
  const planned = [];
  for (const example of selected) {
    const out = join(planningDir, example.id);
    mkdirSync(out);
    await assert.rejects(review(example, out, {}, input => {
      const spec = requestSpec(input);
      assert.equal(spec.options.maxTokens, maxCompletionTokens);
      assert.equal(spec.options.reasoningEffort, effort);
      save(join(out, 'review-input.json'), input);
      planned.push({ id: example.id, dataSha256: example.reference.dataSha256,
        fingerprint: spec.fingerprint, reservation: spec.reservation });
      throw stop('PREFLIGHT_CAPTURE');
    }), { code: 'PREFLIGHT_CAPTURE' });
  }
  const reservation = planned.reduce((sum, item) => sum + item.reservation, 0);
  assert.equal(new Set(planned.map(item => item.fingerprint)).size, selected.length);
  assert(reservation <= caps.maxTokens);
  assert.equal(digest(gateFile), gateHash);
  save(join(dir, 'run-started.json'), { mode: 'live', startedAt: new Date().toISOString(), gateHash,
    baselinePromptSha256: hash(baseline), candidatePromptSha256: hash(candidate), production,
    caps, model, effort, maxCompletionTokens, planned, reservation, providerRetries: 0 });
  const runtime = await loadProjectRuntime(repo, repo, model);
  const budget = batchBudget(caps.maxCalls, caps.maxTokens);
  const rows = [];
  for (const [index, example] of selected.entries()) {
    if (budget.summary().stopped) break;
    const out = join(dir, example.id);
    mkdirSync(out);
    const meter = caseMeter({ dir: out, id: `platform-facts-joint-${example.id}`, budget, runtime });
    const boundary = {};
    let result, failed;
    let status = 'review-failed';
    try {
      result = await review(example, out, boundary, input => {
        const spec = requestSpec(input);
        assert.equal(spec.fingerprint, planned[index].fingerprint);
        assert(!runtime.isPrivate(JSON.stringify(input)));
        save(join(out, 'review-input.json'), input);
        return meter.send(input);
      });
      status = 'waiting-for-user-answers';
    } catch (error) {
      if (error.code === 'REVIEW_HANDOFF') {
        result = readJson(join(out, 'intake.json'));
        assert.deepEqual(result.decisions, []);
        save(join(out, 'questions.json'), []);
        status = 'reviewed-no-questions';
      } else {
        failed = error.code ?? 'RUN_ERROR';
      }
    }
    const usage = meter.summary();
    const row = { id: example.id, status, meter: usage, ...(result && { questions: result.decisions.length }),
      ...(failed && { failed }), ...(boundary.stage && { blocked: boundary }),
      rawSaved: existsSync(join(out, 'raw/01.txt')) };
    save(join(out, 'case-finished.json'), row);
    rows.push(row);
    console.log(JSON.stringify({ id: row.id, status, knownTokens: usage.knownTokens, questions: row.questions, failed }));
  }
  const total = budget.summary();
  const productionUnchanged = Object.entries(production).every(([file, value]) => digest(join(repo, file)) === value);
  const summary = { finishedAt: new Date().toISOString(), total, rows, productionUnchanged,
    gateUnchanged: digest(gateFile) === gateHash, contractSent: 0, retriesSent: 0, answersSupplied: 0,
    archivedDraftsReused: rows.length };
  save(join(dir, 'run-finished.json'), summary);
  console.log(JSON.stringify(summary));
  if (rows.length !== cases.length || rows.some(row => row.failed || !row.meter.complete) || total.stopped) process.exitCode = 1;
}

main().catch(error => {
  console.error(JSON.stringify({ failed: error.code ?? 'RUN_ERROR' }));
  process.exitCode = 1;
});
