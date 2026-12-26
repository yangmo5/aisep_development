import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readCases, readJson, requestProfile, sha256 } from '../candidate-evidence.mjs';
import { draftFile, fromFrozen, fromRepo, frozenSources, hashJson, repo, save, study } from '../outcome-review/replay.mjs';
import { counterexample, draft, insertBefore } from './prompts.mjs';

const out = import.meta.dirname;
const [mode] = process.argv.slice(2);
const phase = mode === '--transfer' ? 'transfer' : 'initial';
const dir = join(out, phase);
const plan = readJson(join(out, 'plan.json'));
const history = ['candidate/hold', 'hold-increment', 'outcome-review'];
const productionFiles = [
  draftFile, 'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/usage.mjs', 'code/kernel/parse-unique.mjs',
  'code/agent-v1/server/model.mjs',
  ...['decision-guidance', 'decision-commitments', 'operation-topics', 'practices', 'product-review-retrieval']
    .map(name => `code/agent-v1/server/knowledge/${name}.mjs`),
  ...['manifest.json', '2.2.0.json', '2.2.0.zh-CN.json']
    .map(name => `code/software_engineering_templates/practices/${name}`),
];
const hashFiles = (root, paths) => Object.fromEntries(paths.map(path =>
  [path, sha256(readFileSync(join(root, path)))]));
const safeCode = error => /^[A-Z][A-Z0-9_]+$/u.test(error.code ?? '') ? error.code : 'TRIAL_ABORTED';
const problem = code => Object.assign(new Error(code), { code });
const { productDraftPrompt, productReviewPrompt } = await fromRepo(draftFile);
const { generateCandidate } = await fromRepo('code/kernel/gen/pipeline.mjs');
const { productReviewContext } = await fromRepo('code/agent-v1/server/knowledge/decision-guidance.mjs');
const { batchBudget, caseMeter, requestSpec } = await fromFrozen('candidate-meter.mjs');
const { loadProjectRuntime, projectTransport } = await fromFrozen('candidate-runtime.mjs');
const { productionRequest } = await fromFrozen('candidate-run.mjs');

function reviewed(instruction) {
  assert(instruction.startsWith(productReviewPrompt));
  assert.equal(instruction.split(insertBefore).length, 2);
  return instruction.replace(insertBefore, counterexample + '\n\n' + insertBefore);
}

function visit(dir, onFile) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    assert(!entry.isSymbolicLink() && !entry.name.startsWith('.env'));
    const path = join(dir, entry.name);
    if (entry.isDirectory()) visit(path, onFile);
    else onFile(path);
  }
}

function protect() {
  const keep = {};
  const add = path => { keep[relative(repo, path)] = sha256(readFileSync(path)); };
  for (const name of history) visit(join(study, name), add);
  for (const file of ['freeze.json', 'hold.json', 'hold-review.md', 'final-candidate.json']) add(join(study, file));
  if (phase === 'transfer') visit(join(out, 'initial'), add);
  return { files: Object.keys(keep).length, sha256: hashJson(keep) };
}

function priorWires() {
  const seen = new Set();
  const add = path => {
    if (!/[/\\]input-\d+\.json$/u.test(path)) return;
    const input = readJson(path);
    if (['productDraft', 'productReview'].includes(input.stage)) seen.add(requestSpec(input).fingerprint);
  };
  for (const name of ['candidate', 'hold-increment', 'first', 'second', 'third', 'diagnosis', 'outcome-review']) {
    visit(join(study, name), add);
  }
  if (phase === 'transfer') visit(join(out, 'initial'), add);
  return seen;
}

async function definition() {
  const { digest } = await frozenSources();
  const source = readCases(study, 'hold', '19,20,22,24', { allowHold: true });
  for (const { id, text } of source) assert.equal(plan.initial.find(row => row.id === id)?.text, text);
  assert.equal(plan.initial.length, 5);
  assert.equal(plan.transfer.length, 2);
  assert.equal(plan.maxRetries, 0);
  assert.equal(plan.concurrency, 1);
  assert.deepEqual(plan.caps, { maxCalls: 14, maxTokens: 165000 });
  assert.equal(new Set([...plan.initial, ...plan.transfer].map(row => row.id)).size, 7);
  return {
    digest, trial: hashFiles(out, ['plan.json', 'prompts.mjs', 'run.mjs']),
    production: hashFiles(repo, productionFiles), request: requestProfile, transport: projectTransport,
    previousProductionDraftSha256: sha256(productDraftPrompt),
    trialDraftSha256: sha256(draft),
    previousProductionReviewSha256: sha256(productReviewPrompt),
    trialReviewBaseSha256: sha256(reviewed(productReviewPrompt)),
  };
}

function admission() {
  if (phase === 'initial') return { caps: plan.caps, previousCalls: 0, previousKnownTokens: 0 };
  const assessment = readJson(join(out, 'gate.json'));
  const initial = readJson(join(out, 'initial', 'finished.json'));
  assert.equal(assessment.runSha256, sha256(readFileSync(join(out, 'initial', 'finished.json'))));
  assert.equal(assessment.proceed, true);
  assert.equal(assessment.noScopeRegression, true);
  assert.equal(assessment.allParsed, true);
  assert.equal(initial.results.length, 5);
  assert(initial.results.every(row => !row.error));
  for (const id of plan.gate.zeroRequired) assert.equal(initial.results.find(row => row.id === id)?.questions, 0);
  assert(new Set(assessment.recovered).size >= plan.gate.minimumRecoveredCases);
  assert(assessment.recovered.every(id => plan.gate.recoverable.includes(id)));
  assert.equal(initial.total.unknown, 0);
  assert.equal(initial.accounting.unsettled, 0);
  assert.equal(initial.accounting.archivesUnchanged, true);
  assert.equal(initial.accounting.sourceUnchanged, true);
  const { calls, knownTokens } = initial.total;
  return {
    previousCalls: calls, previousKnownTokens: knownTokens,
    caps: { maxCalls: plan.caps.maxCalls - calls, maxTokens: plan.caps.maxTokens - knownTokens },
  };
}

async function execute(lock) {
  const { caps, previousCalls, previousKnownTokens } = admission();
  const protectedBefore = protect();
  const prior = priorWires();
  const cases = plan[phase];
  assert(caps.maxCalls >= cases.length * 2);
  assert(caps.maxTokens > 0);
  mkdirSync(dir);
  const startedAt = new Date().toISOString();
  save(dir, 'started.json', {
    startedAt, pid: process.pid, phase, freezeSha256: sha256(readFileSync(join(out, 'freeze.json'))),
    cases: cases.map(({ id }) => id), priorWires: prior.size, caps, previousCalls, previousKnownTokens, protectedBefore,
  });
  const runtime = await loadProjectRuntime(repo, repo, requestProfile.model).catch(() => { throw problem('MODEL_CONFIG_UNAVAILABLE'); });
  const budget = batchBudget(caps.maxCalls, caps.maxTokens);
  const results = [];
  const audited = [];
  for (const { id, text } of cases) {
    if (budget.summary().stopped) break;
    const caseDir = join(dir, id);
    mkdirSync(caseDir);
    const meter = caseMeter({ dir: caseDir, id, budget, runtime });
    const inputs = [];
    let error;
    try {
      await generateCandidate({
        text, dir: caseDir, designReview: true, reviewContext: productReviewContext,
        async ask(stage, instruction, data, retry = 0) {
          if (stage === 'contract') throw problem('REVIEW_COMPLETE');
          if (retry) throw problem('REVISION_NOT_RUN');
          assert(stage === 'productDraft' || stage === 'productReview');
          assert.equal(stage, inputs.length === 0 ? 'productDraft' : 'productReview');
          if (stage === 'productDraft') {
            assert.equal(instruction, productDraftPrompt);
            assert.deepEqual(data, { text });
          } else {
            assert(Array.isArray(data.practices) && Array.isArray(data.checks) && data.draft);
            assert(Object.keys(data).every(key => ['text', 'draft', 'open', 'practices', 'checks', 'decisionGuidance'].includes(key)));
          }
          const trialInstruction = stage === 'productDraft' ? draft : reviewed(instruction);
          const original = productionRequest(text, stage, instruction, data, retry);
          const trial = productionRequest(text, stage, trialInstruction, data, retry);
          const spec = requestSpec(trial);
          assert.notEqual(spec.fingerprint, requestSpec(original).fingerprint);
          assert(!runtime.isPrivate(JSON.stringify(trial)));
          if (prior.has(spec.fingerprint)) throw budget.stop('HISTORICAL_REQUEST_ALREADY_SENT');
          const number = inputs.length + 1;
          const wire = {
            id, stage, retry, number, inputSha256: hashJson(trial), dataSha256: hashJson(data),
            originalInstructionSha256: sha256(instruction), trialInstructionSha256: sha256(trialInstruction),
            fingerprint: spec.fingerprint, reservation: spec.reservation, fields: Object.keys(data),
          };
          save(caseDir, `input-${number}.json`, trial);
          save(caseDir, `wire-${number}.json`, wire);
          inputs.push(wire);
          return meter.send(trial);
        },
      });
    } catch (cause) {
      if (cause.code !== 'REVIEW_COMPLETE') error = safeCode(cause);
    }
    const intakePath = join(caseDir, 'intake.json');
    const intake = existsSync(intakePath) && readJson(intakePath);
    error ??= intake ? undefined : 'REVIEW_NOT_PARSED';
    const usage = readFileSync(join(caseDir, 'usage.jsonl'), 'utf8').split(/\r?\n/u)
      .filter(Boolean).map(line => JSON.parse(line)).filter(row => row.event === 'call');
    const launches = readdirSync(caseDir).filter(name => /^launch-\d+\.json$/u.test(name)).sort()
      .map(name => readJson(join(caseDir, name)));
    for (const launch of launches) {
      const call = usage.find(row => row.call === launch.call && row.stage === launch.stage && row.retry === launch.retry);
      const input = inputs.find(row => row.inputSha256 === launch.inputSha256);
      if (call) {
        assert.equal(call.model, requestProfile.model);
        assert.equal(call.reasoningEffort, requestProfile.effort);
        assert.equal(call.maxTokens, requestProfile.maxTokens);
      }
      assert(input);
      audited.push({ ...input, launch, ...(call && { usage: call }) });
    }
    const result = { id, ...(error && { error }), ...(intake && { questions: intake.decisions.length }),
      calls: usage.length, knownTokens: meter.summary().knownTokens, unsettled: launches.length - usage.length };
    save(caseDir, 'result-status.json', result);
    results.push(result);
    console.log(JSON.stringify(result));
  }
  const total = budget.summary();
  const accounting = {
    archivesUnchanged: hashJson(protect()) === hashJson(protectedBefore),
    sourceUnchanged: hashJson(await definition()) === hashJson(lock),
    settled: audited.filter(row => row.usage).length, unsettled: audited.filter(row => !row.usage).length,
    uniqueLaunched: new Set(audited.map(row => row.fingerprint)).size,
    knownTokens: audited.reduce((sum, row) => sum + (row.usage?.tokens ?? 0), 0),
  };
  save(dir, 'finished.json', {
    startedAt, finishedAt: new Date().toISOString(), phase, results, total, accounting, audited,
    cumulative: { calls: previousCalls + total.calls, knownTokens: previousKnownTokens + total.knownTokens },
  });
  assert.equal(audited.length, total.calls);
  assert.equal(accounting.uniqueLaunched, total.calls);
  assert.equal(accounting.knownTokens, total.knownTokens);
  assert(accounting.sourceUnchanged && accounting.archivesUnchanged);
}

try {
  assert.equal(process.argv.length, 3);
  assert.equal(realpathSync(out), out);
  if (mode === '--freeze') {
    const lock = await definition();
    save(out, 'freeze.json', { ...lock, frozenAt: new Date().toISOString() });
    console.log(JSON.stringify({ stage: 'freeze', digest: hashJson(lock), initial: plan.initial.length, transfer: plan.transfer.length }));
  } else {
    assert(mode === '--initial' || mode === '--transfer');
    const { frozenAt, ...lock } = readJson(join(out, 'freeze.json'));
    assert(frozenAt);
    assert.deepEqual(await definition(), lock);
    await execute(lock);
  }
} catch (error) {
  const code = safeCode(error);
  if (existsSync(join(dir, 'started.json')) && !existsSync(join(dir, 'run-error.json')) && code !== 'EEXIST') {
    save(dir, 'run-error.json', { code, at: new Date().toISOString() });
  }
  console.log(code);
  process.exitCode = 1;
}
