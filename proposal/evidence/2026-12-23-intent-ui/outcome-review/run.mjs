import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { groups, readJson, receiptReader, requestProfile, sha256 } from '../candidate-evidence.mjs';
import { archivedCases, draftFile, fromFrozen, fromRepo, frozenSources, hashJson, out, repo, save, study } from './replay.mjs';

const caps = { maxCalls: 10, maxTokens: 150000 };
const firstPhase = join(out, 'live');
const probe = process.argv[2] === '--execute-guidance';
const live = probe ? join(out, 'guidance-probe') : firstPhase;
const scopes = ['candidate/hold', 'hold-increment/hold'];
const productionFiles = [
  draftFile, 'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/usage.mjs',
  'code/agent-v1/server/model.mjs', 'code/agent-v1/server/core/kernel-trial.mjs',
  ...['decision-guidance', 'decision-commitments', 'operation-topics', 'practices', 'product-review-retrieval']
    .map(name => `code/agent-v1/server/knowledge/${name}.mjs`),
  ...['manifest.json', '2.2.0.json', '2.2.0.zh-CN.json']
    .map(name => `code/software_engineering_templates/practices/${name}`),
];
const knownCode = (error, fallback) => /^[A-Z][A-Z0-9_]+$/u.test(error.code ?? '') ? error.code : fallback;
const stop = code => Object.assign(new Error(code), { code });
const sourceBytes = () => Object.fromEntries(productionFiles.map(file => [file, sha256(readFileSync(join(repo, file)))]));

function archiveBytes(includeFirstPhase = false) {
  const files = {};
  function visit(path) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      assert(!entry.name.startsWith('.env') && !entry.isSymbolicLink());
      const file = join(path, entry.name);
      if (entry.isDirectory()) visit(file);
      else files[relative(study, file)] = sha256(readFileSync(file));
    }
  }
  for (const dir of ['candidate/hold', 'hold-increment']) visit(join(study, dir));
  for (const name of ['freeze.json', 'hold.json', 'final-candidate.json', 'hold-review.md', 'hold-summary.json']) {
    files[name] = sha256(readFileSync(join(study, name)));
  }
  if (includeFirstPhase) visit(firstPhase);
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
}

function previousRequests(requestSpec) {
  const read = receiptReader(study, { allowHold: true });
  const requests = new Set();
  for (const scope of scopes) {
    for (const group of groups) {
      for (let id = 17; id <= 24; id++) {
        const { attempts, starts } = read(scope, group, String(id));
        for (const { input, usage, pin } of attempts) {
          if (usage || pin || starts.some(row => row.inputSha256 === hashJson(input))) {
            requests.add(requestSpec(input).fingerprint);
          }
        }
      }
    }
  }
  return requests;
}

async function main() {
  assert.deepEqual(process.argv.slice(2), [probe ? '--execute-guidance' : '--execute']);
  assert.equal(realpathSync(out), out);
  const baseline = await frozenSources();
  const replay = readJson(join(out, 'archive-replay.json'));
  assert.equal(replay.digest, baseline.digest);
  assert.equal(replay.cases.length, 4);
  assert.equal(replay.newCalls, 0);
  const frozenInputs = readFileSync(join(out, 'new-requests.json'));
  assert.equal(sha256(frozenInputs), replay.frozenNewRequestsSha256);
  const probeBytes = probe && readFileSync(join(out, 'guidance-request.json'));
  const fresh = probe ? [JSON.parse(probeBytes)] : JSON.parse(frozenInputs);
  const newCases = fresh.map(({ id, text }) => ({ id, text }));
  const cases = probe ? newCases : [...archivedCases(baseline.digest), ...newCases];
  assert.equal(cases.length, probe ? 1 : 6);
  const production = sourceBytes();
  const historicalEvidence = archiveBytes(probe);
  let previousCalls = 0;
  let previousTokens = 0;
  let previousIssued = [];
  if (probe) {
    const previousStart = readJson(join(firstPhase, 'outcome-started.json'));
    const previous = readJson(join(firstPhase, 'outcome-finished.json'));
    assert.deepEqual(previousStart.production, production);
    assert.equal(previousStart.originalEvidenceSha256, hashJson(archiveBytes()));
    assert.equal(previous.results.length, 6);
    assert(previous.results.every(row => !row.error && row.completeUsage));
    assert(previous.accounting.originalEvidenceUnchanged && previous.accounting.productionUnchangedDuringRun);
    assert.equal(previous.total.calls, previous.accounting.settled);
    assert.equal(previous.total.calls, previous.issued.length);
    assert.equal(previous.total.knownTokens, previous.accounting.knownTokens);
    assert.equal(previous.total.unknown, 0);
    previousCalls = previous.total.calls;
    previousTokens = previous.total.knownTokens;
    previousIssued = previous.issued;
  }
  const phaseCaps = { maxCalls: caps.maxCalls - previousCalls, maxTokens: caps.maxTokens - previousTokens };
  assert(phaseCaps.maxCalls >= (probe ? 2 : 8) && phaseCaps.maxTokens > 0);
  const { batchBudget, caseMeter, requestSpec, reservePhase } = await fromFrozen('candidate-meter.mjs');
  const { loadProjectRuntime, projectTransport } = await fromFrozen('candidate-runtime.mjs');
  const { productionRequest } = await fromFrozen('candidate-run.mjs');
  const { generateCandidate } = await fromRepo('code/kernel/gen/pipeline.mjs');
  const { productReviewContext } = await fromRepo('code/agent-v1/server/knowledge/decision-guidance.mjs');
  const prompts = await fromRepo(draftFile);
  const priorRequests = previousRequests(requestSpec);
  for (const item of previousIssued) priorRequests.add(item.requestSha256);
  const productDraftPromptSha256 = sha256(prompts.productDraftPrompt);
  const productReviewPromptSha256 = sha256(prompts.productReviewPrompt);
  assert.notEqual(productDraftPromptSha256, replay.previousProductionDraftPromptSha256);
  assert.notEqual(productReviewPromptSha256, replay.previousProductionReviewPromptSha256);
  assert.equal(production['code/agent-v1/server/model.mjs'], baseline.manifest.production['code/agent-v1/server/model.mjs']);

  // One exclusive, restart-proof run marker before configuration is loaded.
  mkdirSync(live);
  const startedAt = new Date();
  reservePhase(live, 'outcome', {
    mode: 'live', pid: process.pid, request: requestProfile, transport: projectTransport,
    archivedDigest: baseline.digest, originalEvidenceSha256: hashJson(historicalEvidence),
    production, productDraftPromptSha256, productReviewPromptSha256,
    newRequestsSha256: sha256(frozenInputs), earlierRequestFingerprints: priorRequests.size,
    ...(probe && { probeRequestSha256: sha256(probeBytes), previousCalls, previousTokens, totalCaps: caps }),
    selection: cases.map(c => c.id), concurrency: 1, retries: 0,
  }, phaseCaps);
  const runtime = await loadProjectRuntime(repo, repo, requestProfile.model).catch(() => {
    throw stop('MODEL_CONFIG_UNAVAILABLE');
  });
  const budget = batchBudget(phaseCaps.maxCalls, phaseCaps.maxTokens);
  const results = [];
  const issued = [];
  for (const example of cases) {
    if (budget.summary().stopped) break;
    const { id, text, draft, review } = example;
    const dir = join(live, id);
    mkdirSync(dir);
    const metered = caseMeter({ dir, id, budget, runtime });
    let sent = 0;
    let comparison;
    let outcome;
    let error;
    try {
      outcome = await generateCandidate({
        text, dir, designReview: true, reviewContext: productReviewContext,
        async ask(stage, instruction, data, retry = 0) {
          if (stage === 'contract') throw stop('REVIEW_HANDOFF');
          assert(stage === 'productDraft' || stage === 'productReview');
          if (retry) throw stop('REVISION_NOT_RUN');
          if (stage === 'productDraft' && draft) {
            assert.deepEqual(data, { text });
            save(dir, 'archived-draft.json', { ...draft.proof, reuse: 'saved draft supplied as input, no new draft request' });
            return draft.raw;
          }
          const input = productionRequest(text, stage, instruction, data, retry);
          const keys = Object.keys(data);
          if (stage === 'productReview') {
            assert(keys.every(key => ['text', 'draft', 'open', 'practices', 'checks', 'decisionGuidance'].includes(key)));
            assert(Array.isArray(data.practices) && Array.isArray(data.checks));
          }
          const spec = requestSpec(input);
          if (stage === 'productReview' && review) {
            const originalInstruction = { ...input, instruction: review.input.instruction };
            comparison = {
              sameDataBytes: JSON.stringify(data) === JSON.stringify(review.input.data),
              originalDataSha256: hashJson(review.input.data), currentDataSha256: hashJson(data),
              originalRequestSha256: requestSpec(review.input).fingerprint,
              reconstructedOriginalRequestSha256: requestSpec(originalInstruction).fingerprint,
              newRequestSha256: spec.fingerprint, archive: review.proof,
            };
            save(dir, 'comparison.json', comparison);
            assert(comparison.sameDataBytes && comparison.originalRequestSha256 === comparison.reconstructedOriginalRequestSha256);
          }
          assert.deepEqual(sourceBytes(), production, 'Production input source drifted during run');
          if (priorRequests.has(spec.fingerprint)) throw budget.stop('ALREADY_SENT');
          assert(!runtime.isPrivate(JSON.stringify(input)));
          save(dir, `input-${++sent}.json`, input);
          const audit = {
            id, stage, retry, fields: keys, inputSha256: hashJson(input),
            instructionSha256: sha256(instruction), requestSha256: spec.fingerprint, reservation: spec.reservation,
          };
          save(dir, `wire-${sent}.json`, audit);
          const raw = await metered.send(input);
          issued.push(audit);
          return raw;
        },
      });
    } catch (cause) {
      if (cause.code === 'REVIEW_HANDOFF') outcome = readJson(join(dir, 'intake.json'));
      else error = knownCode(cause, 'RUN_CASE_ERROR');
    }
    if (outcome) save(dir, 'result.json', outcome);
    const total = metered.summary();
    const row = { id, ...(error ? { error } : { questions: outcome.decisions.length }),
      calls: total.calls, knownTokens: total.knownTokens, completeUsage: total.complete, draftReused: Boolean(draft) };
    if (comparison) row.sameDataBytes = comparison.sameDataBytes;
    save(dir, 'case-finished.json', row);
    results.push(row);
    console.log(JSON.stringify(row));
  }

  const changedFiles = sourceBytes();
  const finalEvidence = archiveBytes(probe);
  const launches = results.flatMap(({ id }) => {
    const dir = join(live, id);
    const log = readFileSync(join(dir, 'usage.jsonl'), 'utf8').trim();
    const calls = log ? log.split(/\r?\n/u).map(line => JSON.parse(line)).filter(row => row.event === 'call') : [];
    return readdirSync(dir).filter(name => /^launch-\d+\.json$/u.test(name)).map(name => {
      const launch = readJson(join(dir, name));
      const usage = calls.find(row => row.call === launch.call && row.stage === launch.stage && row.retry === launch.retry);
      return { id, ...launch, ...(usage && { usage }) };
    });
  });
  const total = budget.summary();
  const accounting = {
    launchRecords: launches.length, settled: launches.filter(row => row.usage).length,
    knownTokens: launches.reduce((sum, row) => sum + (row.usage?.tokens ?? 0), 0),
    originalEvidenceFiles: Object.keys(historicalEvidence).length,
    originalEvidenceUnchanged: hashJson(finalEvidence) === hashJson(historicalEvidence),
    productionUnchangedDuringRun: hashJson(changedFiles) === hashJson(production),
  };
  save(live, 'outcome-finished.json', {
    startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), total, accounting, results, issued, launches,
    ...(probe && { cumulative: { calls: previousCalls + total.calls, knownTokens: previousTokens + total.knownTokens } }),
  });
  assert.equal(accounting.originalEvidenceUnchanged && accounting.productionUnchangedDuringRun, true);
  assert.equal(accounting.launchRecords, total.calls);
  assert.equal(accounting.knownTokens, total.knownTokens);
  assert(launches.every(({ usage }) => !usage || usage.model === requestProfile.model &&
    usage.reasoningEffort === requestProfile.effort && usage.maxTokens === requestProfile.maxTokens));
  assert.equal(new Set(issued.map(row => row.requestSha256)).size, issued.length);
  if (results.length !== cases.length || results.some(row => row.error)) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  // Avoid logging model exceptions or environment values.
  const code = knownCode(error, 'RUN_ABORTED');
  if (existsSync(join(live, 'outcome-started.json')) && !existsSync(join(live, 'run-error.json')) &&
      code !== 'EEXIST') {
    save(live, 'run-error.json', { code, at: new Date().toISOString() });
  }
  console.log(code);
  process.exitCode = 1;
}
