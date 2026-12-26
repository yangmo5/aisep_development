import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { caseDir, evidenceRoot, knownCount, main, openCountArchive, pilotIds, readCases, readJson, readRaw, receiptReader,
  repo, requestProfile, resolveReuse, sha256, successfulReply, transportFiles, writeJson } from '../../candidate-evidence.mjs';
import { frozenCandidate } from '../../freeze-candidate.mjs';

export const here = import.meta.dirname;
export const ids = Object.freeze(['02', '03', '05', '07', '08', '10', '13', '16']);
export const caps = Object.freeze({ maxCalls: 10, maxTokens: 400000, maxLiveRepairs: 2, concurrency: 1 });
export const thirdScope = 'third/dev';
export const scope = 'concise/dev';
export const study = join(evidenceRoot, 'diagnosis');
export const out = join(here, 'dev');
const thirdDigest = '4e5d7fb1ca1137e15c50ac05d87ee4c890ac7bcda454435fc12824be83adbe1c';
const repairSuffix = '\n根据 failure 修正 previousOutput，重新返回完整审查结果。保留原话约束。';
const language = 'Use the language of the original text for every user-facing string, including the questions, choices, reasons and brief. Do not follow the language of the reference material.';
const problem = code => Object.assign(new Error(code), { code });
const sameBytes = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const condition = (ok, code) => { if (!ok) throw problem(code); };
const receiptFiles = ['product-draft.md', 'intake.json', 'result.json', 'source.json'];
const hashFile = file => sha256(readFileSync(file));

function archived(read, receipt, stage) {
  const matches = receipt.attempts.filter(row => row.input.stage === stage);
  condition(matches.length === 1 && matches[0].input.retry === 0, 'THIRD_ATTEMPTS_CHANGED');
  const attempt = matches[0];
  const hit = attempt.pin ? resolveReuse(read, receipt, attempt) : successfulReply(read, receipt, attempt.input);
  condition(hit?.usage.finish === 'stop' && hit.raw.trim() && hit.proof.maxTokens === requestProfile.maxTokens &&
    !attempt.failedValidation && sameBytes(attempt.input, hit.input), 'INVALID_ARCHIVE');
  return hit;
}

function historyFor(read, id, requestSpec, sameOlderClient) {
  const index = new Map();
  const scopes = [[thirdScope, ['C', 'D'], true], ['second/dev', ['C', 'D'], sameOlderClient],
    ['first/dev', ['A', 'B', 'C', 'D'], false]];
  if (pilotIds.includes(id)) scopes.push([openCountArchive, ['1-draft', '2-review', '3-combined'], sameOlderClient]);
  for (const [scope, groups, sameClient] of scopes) for (const group of groups) {
    const source = read(scope, group, id);
    for (const attempt of source.attempts) {
      const { input, usage } = attempt;
      if (input.stage !== 'productReview' || (!usage && !source.unsettled.some(start =>
        start.stage === input.stage && start.retry === input.retry))) continue;
      const spec = requestSpec(input);
      const rows = index.get(spec.fingerprint) ?? [];
      rows.push({ source, attempt, sameClient, spec });
      index.set(spec.fingerprint, rows);
    }
  }
  return index;
}

export function historicalReview(fixture, spec) {
  const prior = fixture.history.get(spec.fingerprint);
  if (!prior) return undefined;
  for (const { source, attempt, sameClient, spec: earlier } of prior) {
    const { usage, input, num } = attempt;
    if (!sameClient || !sameBytes(earlier.turns, spec.turns) || !sameBytes(earlier.options, spec.options) ||
      source.invalidUsageLines || source.unsettled.length || usage?.mode !== 'live' || usage.error ||
      usage.model !== requestProfile.model || usage.reasoningEffort !== requestProfile.effort ||
      usage.maxTokens !== requestProfile.maxTokens || !knownCount(usage.tokens)) continue;
    const raw = readRaw(source, usage);
    if (raw === undefined || (usage.rawSha256 && sha256(raw) !== usage.rawSha256)) continue;
    return { raw, usage, proof: { scope: source.scope, group: source.group, id: source.id, sourceInput: num,
      sourceCall: usage.call, stage: input.stage, retry: input.retry, tokens: usage.tokens, maxTokens: usage.maxTokens,
      inputSha256: sha256(JSON.stringify(input)), rawSha256: sha256(raw) } };
  }
  throw problem('HISTORICAL_RESPONSE_UNVERIFIED');
}

export async function prepare() {
  condition(realpathSync(here) === here, 'REDIRECTED_EVIDENCE');
  const { manifest, backup } = frozenCandidate('third');
  condition(manifest.digest === thirdDigest && sameBytes(manifest.request, requestProfile), 'THIRD_SNAPSHOT_CHANGED');
  const thirdDev = join(evidenceRoot, thirdScope);
  const summary = readJson(join(thirdDev, 'summary.json'));
  for (const phase of ['sample', 'remaining']) {
    const settled = readJson(join(thirdDev, `${phase}-finished.json`));
    condition(settled.complete && settled.digest === thirdDigest, 'THIRD_BATCH_INCOMPLETE');
  }
  condition(summary.digest === thirdDigest && summary.actual.calls === 30 && summary.actual.unsettled === 0 &&
    summary.logical.calls === 64, 'THIRD_ACCOUNTING_CHANGED');

  const from = file => import(pathToFileURL(join(backup, file)).href);
  const harness = name => from(join(relative(repo, evidenceRoot), name));
  const { evaluateIntake, loadProduction } = await harness('candidate-run.mjs');
  const { batchBudget, caseMeter, requestSpec } = await harness('candidate-meter.mjs');
  const { productDraftPrompt, productReviewPrompt } = await from('code/kernel/gen/product-review.mjs');
  const { responseText, createMeter } = await from('code/kernel/gen/usage.mjs');
  const engine = await loadProduction(backup);
  const prompt = readFileSync(join(here, 'prompt.txt'), 'utf8').replace(/\r\n/gu, '\n').replace(/\n$/u, '');
  const count = [...prompt].filter(char => /[\p{Script=Han}，、。；：（）！？“”《》]/u.test(char)).length;
  condition(count >= 950 && count <= 1200 && prompt.endsWith(language) && productReviewPrompt.endsWith(language), 'PROMPT_PROTOCOL_CHANGED');
  const { manifest: second } = frozenCandidate('second');
  const sameOlderClient = transportFiles.every(file => second.production[file] === manifest.production[file]);
  condition(sameOlderClient, 'METER_OR_CLIENT_CHANGED');

  const read = receiptReader(evidenceRoot);
  const fixtures = readCases(evidenceRoot, 'dev', ids.join(',')).map(({ id, text }) => {
    const receipt = read(thirdScope, 'D', id);
    condition(receipt.source?.digest === thirdDigest && receipt.source.mode === 'live' &&
      sameBytes(receipt.source.request, requestProfile) && !receipt.invalidUsageLines && !receipt.unsettled.length &&
      !receipt.result?.error && receipt.result?.total?.complete && receipt.attempts.length === 2, 'BASELINE_NOT_SETTLED');
    const draft = archived(read, receipt, 'productDraft');
    const review = archived(read, receipt, 'productReview');
    condition(sameBytes(draft.input, { stage: 'productDraft', instruction: productDraftPrompt, data: { text }, retry: 0 }) &&
      review.input.instruction === productReviewPrompt && review.input.data.text === text &&
      review.input.data.draft === draft.raw && readFileSync(join(receipt.dir, 'product-draft.md'), 'utf8') === draft.raw,
    'DRAFT_OR_REVIEW_INPUT_CHANGED');
    const input = { ...review.input, instruction: prompt };
    const spec = requestSpec(input);
    const history = historyFor(read, id, requestSpec, sameOlderClient);
    const fixture = { id, text, receipt, draft, review, history, spec };
    return { ...fixture, firstReuse: historicalReview(fixture, spec), input };
  });
  condition(sameBytes(fixtures.map(row => row.id), ids), 'CASE_SELECTION_CHANGED');
  const files = [import.meta.filename, join(here, 'audit.mjs'), join(here, 'plan.md'), join(here, 'prompt.txt'),
    ...['candidate-evidence.mjs', 'candidate-runtime.mjs', 'freeze-candidate.mjs', 'offline-guard.mjs'].map(name => join(evidenceRoot, name))];
  const definition = { schema: 'intent-concise/1', ids, caps, thirdDigest, node: process.version, request: requestProfile,
    transport: { endpoint: 'unknown', serverRevision: 'unknown', timeoutMs: 'unknown', maxRetries: 0 },
    promptSha256: sha256(prompt), chineseCharactersAndPunctuation: count, promptVisibleCharacters: [...prompt.replace(/\s/gu, '')].length,
    originalReviewPromptSha256: sha256(productReviewPrompt), draftPromptSha256: sha256(productDraftPrompt),
    thirdSummarySha256: hashFile(join(thirdDev, 'summary.json')), output: 'dev/D/<id>',
    files: Object.fromEntries(files.map(file => [relative(repo, file).replaceAll('\\', '/'), hashFile(file)])),
    cases: fixtures.map(row => ({ id: row.id, draft: row.draft.proof, originalReview: row.review.proof,
      originalDataSha256: sha256(JSON.stringify(row.review.input.data)), originalRequest: requestSpec(row.review.input).fingerprint,
      request: row.spec.fingerprint, reservation: row.spec.reservation, firstReuse: row.firstReuse?.proof ?? null,
      baselineFiles: Object.fromEntries(receiptFiles.map(name => [name, hashFile(join(row.receipt.dir, name))])),
      pastReviewFingerprints: [...row.history.keys()].sort() })) };
  return { engine, evaluateIntake, prompt, fixtures, createMeter, responseText, batchBudget, caseMeter, requestSpec, backup,
    definition, digest: sha256(JSON.stringify(definition)) };
}

export function verifyFrozen(prepared, digest) {
  const saved = readJson(join(here, 'freeze.json'));
  const offline = readJson(join(here, 'offline-check.json'));
  condition(saved.digest === digest && prepared.digest === digest && sameBytes(saved.definition, prepared.definition) &&
    offline.digest === digest && offline.replayed === ids.length && offline.repairChecked === true, 'CONCISE_FREEZE_CHANGED');
}

export async function review(prepared, fixture, dir, reply, save = () => {}) {
  let reviews = 0;
  return prepared.evaluateIntake(prepared.engine, { group: 'D', text: fixture.text, dir, send(input) {
    if (input.stage === 'productDraft') {
      condition(!reviews && sameBytes(input, fixture.draft.input), 'DRAFT_CHECKPOINT_CHANGED');
      save(1, input, fixture.draft.proof);
      return fixture.draft.raw;
    }
    const { data, retry } = input;
    condition(input.stage === 'productReview' && retry === reviews && retry <= 1, 'UNAUTHORIZED_STAGE');
    const expect = fixture.review.input;
    const suffix = retry ? repairSuffix : '';
    const failed = retry && readJson(join(dir, 'productReview-failure-1.json'));
    const expectedData = { ...expect.data, ...(failed && { previousOutput: failed.previousOutput, failure: failed.failure }) };
    condition(input.instruction === expect.instruction + suffix && sameBytes(data, expectedData), 'REVIEW_DATA_CHANGED');
    const next = { ...input, instruction: prepared.prompt + suffix };
    save(++reviews + 1, next);
    return reply(next);
  } });
}

export function tempDir(prefix) {
  const temp = join(repo, 'tmp', 'intent-ui', 'concise');
  mkdirSync(temp, { recursive: true });
  condition(realpathSync(temp) === temp, 'REDIRECTED_TEMP');
  return mkdtempSync(join(temp, prefix));
}

async function verifyOffline(prepared) {
  const temp = tempDir('preflight-');
  for (const fixture of prepared.fixtures) {
    const dir = join(temp, fixture.id);
    mkdirSync(dir);
    let seen = 0;
    const replayed = await review(prepared, fixture, dir, input => {
      condition(++seen === 1 && sameBytes(input, fixture.input) && prepared.requestSpec(input).fingerprint === fixture.spec.fingerprint,
        'FIRST_REVIEW_CHANGED');
      return prepared.responseText({ content: fixture.review.raw, finishReason: fixture.review.usage.finish });
    });
    const { total, shared, ...archived } = fixture.receipt.result;
    assert.ok(seen === 1 && sameBytes(replayed, archived), `Third D replay ${fixture.id}`);
  }

  const fixture = prepared.fixtures[0];
  const dir = join(temp, 'fake-repair');
  mkdirSync(dir);
  const budget = prepared.batchBudget(2, caps.maxTokens);
  let calls = 0;
  const simulated = { model: requestProfile.model, async chat(turns, tools, options) {
    const retry = calls++;
    assert.equal(options.maxTokens, requestProfile.maxTokens);
    assert.equal(options.reasoningEffort, requestProfile.effort);
    assert.equal(options.responseFormat, 'json_object');
    assert.equal(turns[0].content, prepared.prompt + (retry ? repairSuffix : ''));
    assert.deepEqual(tools, []);
    return { content: retry ? fixture.review.raw : '{', finishReason: retry ? 'stop' : 'length',
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } };
  } };
  const meter = prepared.caseMeter({ dir, id: fixture.id, budget, runtime: { createMeter: dir => prepared.createMeter(dir, simulated) } });
  const recovered = await review(prepared, fixture, dir, input => meter.send(input));
  assert.equal(recovered.brief, fixture.receipt.result.brief);
  assert.equal(readFileSync(join(dir, 'raw', '01.txt'), 'utf8'), '{');
  assert.equal(readJson(join(dir, 'productReview-failure-1.json')).failure.code, 'OUTPUT_TRUNCATED');
  assert.equal(budget.summary().tokens, 30);
  assert.equal(calls, 2);
  assert.throws(() => budget.admit(fixture.spec), { code: 'DUPLICATE_REQUEST' });
  const oldSpec = prepared.requestSpec(fixture.review.input);
  assert.equal(historicalReview(fixture, oldSpec)?.raw, fixture.review.raw);
  return { digest: prepared.digest, replayed: prepared.fixtures.length, repairChecked: true,
    historyReuseChecked: true, duplicateGuardChecked: true, simulatedMeterCalls: calls, realCalls: 0 };
}

async function execute(prepared) {
  condition(!existsSync(out), 'BATCH_ALREADY_STARTED');
  mkdirSync(out);
  const startedAt = new Date().toISOString();
  writeJson(join(out, 'started.json'), { startedAt, digest: prepared.digest, ids, caps });
  const budget = prepared.batchBudget(caps.maxCalls, caps.maxTokens);
  const results = [];
  let liveRepairs = 0;
  let fatal;
  try {
    const { loadProjectRuntime } = await import('../../candidate-runtime.mjs');
    const runtime = await loadProjectRuntime(repo, prepared.backup, requestProfile.model);
    mkdirSync(join(out, 'D'));
    for (const fixture of prepared.fixtures) {
      if (budget.summary().stopped) break;
      const dir = caseDir(study, scope, 'D', fixture.id);
      mkdirSync(dir);
      const meter = prepared.caseMeter({ dir, id: fixture.id, budget, runtime });
      let result;
      let num;
      try {
        result = await review(prepared, fixture, dir, async input => {
          const spec = prepared.requestSpec(input);
          let hit;
          try { hit = historicalReview(fixture, spec); }
          catch (error) { throw budget.stop(error.code); }
          if (hit) {
            if (runtime.isPrivate(hit.raw)) throw budget.stop('PRIVATE_OUTPUT');
            writeJson(join(dir, `reuse-${num}.json`), { num, ...hit.proof });
            return runtime.responseText({ content: hit.raw, finishReason: hit.usage.finish });
          }
          if (input.retry) {
            if (liveRepairs >= caps.maxLiveRepairs) {
              writeJson(join(dir, 'repair-not-sent.json'), { code: 'REPAIR_LIMIT', request: spec.fingerprint });
              throw problem('REPAIR_LIMIT');
            }
            liveRepairs++;
          }
          return meter.send(input);
        }, (index, input, pin) => {
          num = index;
          if (runtime.isPrivate(JSON.stringify(input)) || pin && runtime.isPrivate(fixture.draft.raw)) throw budget.stop('PRIVATE_INPUT');
          writeJson(join(dir, `input-${num}.json`), input);
          if (pin) writeJson(join(dir, `reuse-${num}.json`), { num, ...pin });
        });
      } catch (error) {
        if (!/^[A-Z][A-Z0-9_]+$/u.test(error.code ?? '') || error.syscall || error.code.startsWith('ERR_')) throw error;
        result = { error: error.code };
      }
      const total = meter.summary();
      writeJson(join(dir, 'result.json'), { ...result, total });
      const row = { id: fixture.id, calls: total.calls, tokens: total.tokens, questions: result.decisions?.length, error: result.error };
      results.push(row);
      console.log(JSON.stringify(row));
    }
  } catch (error) {
    fatal = /^[A-Z][A-Z0-9_]+$/u.test(error.code ?? '') ? error.code : 'RUNNER_OR_CONFIGURATION_ERROR';
  }
  const result = { digest: prepared.digest, completedAt: new Date().toISOString(), results, budget: budget.summary(), fatal,
    complete: results.length === ids.length && results.every(row => !row.error) && !budget.summary().stopped && !fatal };
  writeJson(join(out, 'finished.json'), result);
  console.log(JSON.stringify(result));
  if (!result.complete) process.exitCode = 1;
}

if (main(import.meta.url)) {
  try {
    const [flag, digest, ...extra] = process.argv.slice(2);
    const freeze = flag === '--freeze-offline' && digest === undefined;
    condition(!extra.length && (freeze || ['--verify-offline', '--execute-authorized-eight'].includes(flag) && /^[a-f0-9]{64}$/u.test(digest ?? '')),
      'EXPECTED_EXPLICIT_MODE_AND_DIGEST');
    const prepared = await prepare();
    if (freeze) {
      condition(!['freeze.json', 'offline-check.json', 'dev'].some(name => existsSync(join(here, name))), 'EXISTING_CONCISE_EVIDENCE');
      const offline = await verifyOffline(prepared);
      writeJson(join(here, 'freeze.json'), { digest: prepared.digest, definition: prepared.definition });
      writeJson(join(here, 'offline-check.json'), offline);
      console.log(JSON.stringify(offline));
    } else {
      verifyFrozen(prepared, digest);
      if (flag === '--verify-offline') console.log(JSON.stringify(await verifyOffline(prepared)));
      else await execute(prepared);
    }
  } catch (error) {
    console.error(JSON.stringify({ code: error.code ?? 'PREFLIGHT_INVALID', step: error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : undefined }));
    process.exitCode = 1;
  }
}
