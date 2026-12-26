import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { isDeepStrictEqual as equal } from 'node:util';
import { checkPilotDrafts } from './candidate-drafts.mjs';
import { caseDir, evidenceRoot, pilotIds, readCases, readJson, readRaw, receiptReader, repo, requestProfile,
  resolveReuse, sha256, transportProfile } from './candidate-evidence.mjs';
import { batchBudget, requestSpec } from './candidate-meter.mjs';
import { directPrompt, evaluateIntake, executionArgs, loadProduction, pilotReviewMatrix, runBatch, runCase } from './candidate-run.mjs';
import { projectTransport, withProjectMeter } from './candidate-runtime.mjs';
import { captureCandidate, frozenCandidate, verifySnapshot } from './freeze-candidate.mjs';
import { createMeter, responseText } from '../../../code/kernel/gen/usage.mjs';

function scratch(t) {
  const parent = realpathSync(join(repo, 'tmp/intent-ui'));
  const dir = mkdtempSync(join(parent, 'sol-controlled-offline-'));
  t.after(() => {
    const target = realpathSync(dir);
    assert.equal(dirname(target), parent);
    assert.match(basename(target), /^sol-controlled-offline-/u);
    rmSync(target, { recursive: true });
  });
  return dir;
}

test('only exact batch switches with pinned digest and positive caps are accepted', () => {
  const digest = 'a'.repeat(64);
  assert.equal(executionArgs(['--execute-third', 'remaining', digest, '32', '1280000']).kind, 'third');
  assert.equal(executionArgs(['--execute-final', 'hold', digest, '35', '480000']).kind, 'candidate');
  for (const args of [['--live', 'D', 'dev', 'third'], ['--execute-final', 'dev', digest, '1', '1'],
    ['--execute-third', 'sample', digest, '12', '480000'], ['--execute-third', 'remaining', digest, '32', '0'],
    ['--execute-third', 'remaining', digest, '33', '1280000'],
    ['--execute-final', 'hold', 'later', '1', '1']]) assert.throws(() => executionArgs(args));
  assert.throws(() => readCases(evidenceRoot, 'hold'), /Explicit hold access/u);
  assert.equal(receiptReader(evidenceRoot)('candidate/hold', 'A', '01'), undefined);
});

test('the final preview seals both engines and the public dependency without publishing a manifest', async t => {
  const root = scratch(t);
  const { contents, manifest } = captureCandidate('candidate');
  assert.deepEqual(manifest.transport, projectTransport);
  for (const [file, data] of contents) {
    assert.doesNotMatch(file, /(?:\.env|\bhold\.json|\bdev\.json|\/raw\/)/iu);
    const destination = join(root, file);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, data, { flag: 'wx' });
  }
  verifySnapshot(root, evidenceRoot, manifest);
  const [before, after] = await Promise.all([loadProduction(join(root, 'baseline')), loadProduction(root)]);
  assert.notEqual(before.productDraftPrompt, after.productDraftPrompt);
  const extra = join(root, 'unexpected.txt');
  writeFileSync(extra, 'Synthetic unlisted file');
  assert.throws(() => verifySnapshot(root, evidenceRoot, manifest), /Unexpected entry/u);
});

test('the six archive drafts require identical recorded requests, client and meter', async () => {
  const cases = readCases(evidenceRoot, 'dev', pilotIds.join(','));
  const { manifest: second } = frozenCandidate('second');
  const { manifest: third } = captureCandidate('third');
  const engine = await loadProduction();
  const pilot = checkPilotDrafts(evidenceRoot, cases, engine.productDraftPrompt, third, second);
  assert.equal(pilot.hits.size, 6);
  assert.equal(pilot.fixtures.size, 6);
  assert.equal(pilot.checks.reduce((sum, row) => sum + row.tokens, 0), 25579);
  assert.deepEqual(pilot.historicalTransport, { endpoint: 'unknown', serverRevision: 'unknown', timeoutMs: 'unknown' });
  assert.equal(checkPilotDrafts(evidenceRoot, cases, engine.productDraftPrompt + '\n', third, second).hits.size, 0);
  const changed = { ...third, production: { ...third.production, 'code/kernel/gen/usage.mjs': 'changed' } };
  assert.equal(checkPilotDrafts(evidenceRoot, cases, engine.productDraftPrompt, changed, second).hits.size, 0);
  const matrix = await pilotReviewMatrix(engine, cases, pilot);
  assert.equal(matrix.length, 6);
  assert.deepEqual(matrix.filter(row => !row.sameReview).map(row => [row.id, row.changedDataKeys]), [['05', ['practices']]]);
  assert.ok(matrix.every(({ exactArchivedReview }) => !exactArchivedReview.C && !exactArchivedReview.D));
});

test('the project configuration adapter preserves the original meter and skips its fallback file', async t => {
  const dir = scratch(t);
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.DEEPSEEK_API_KEY;
  const testKey = 'synthetic-offline-meter-key';
  let sent = 0;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options) => {
    sent++;
    assert.equal(url, 'https://fixture.invalid/chat/completions');
    assert.equal(options.headers.Authorization, `Bearer ${testKey}`);
    const body = JSON.parse(options.body);
    assert.equal(body.model, requestProfile.model);
    assert.equal(body.reasoning_effort, requestProfile.effort);
    assert.equal(body.max_tokens, requestProfile.maxTokens);
    return { ok: true, status: 200, text: async () => JSON.stringify({
      choices: [{ message: { content: '{}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    }) };
  };
  const meter = withProjectMeter(createMeter, dir, join(repo, 'code/.env'), {
    DEEPSEEK_API_KEY: testKey, DEEPSEEK_BASE_URL: 'https://fixture.invalid', AISEP_V1_MODEL: requestProfile.model,
  });
  assert.ok(process.env.DEEPSEEK_API_KEY === previousKey, 'the process environment was restored');
  assert.equal(await meter.forLevel('01')('productReview', 'Synthetic review', { text: 'Synthetic case' }), '{}');
  assert.equal(meter.summary().tokens, 5);
  assert.equal(sent, 1);
});

test('standalone A and frozen B can replay first-wave requests byte for byte', async t => {
  const root = scratch(t);
  const baseline = await loadProduction(join(repo, 'tmp/intent-ui/frozen'));
  const read = receiptReader(evidenceRoot);
  let draftOmissions = 0;
  for (const { id, text } of readCases(evidenceRoot, 'dev').map(({ id, text }) => ({ id, text }))) {
    const a = read('first/dev', 'A', id);
    assert.equal(a.attempts.length, 1);
    assert.ok(JSON.stringify(a.attempts[0].input) === JSON.stringify({ stage: 'productDraft', instruction: directPrompt, data: { text }, retry: 0 }));
    assert.ok(a.result.natural === readRaw(a, a.attempts[0].usage));
    const b = read('first/dev', 'B', id);
    const dir = join(root, id);
    mkdirSync(dir);
    let count = 0;
    const replay = await evaluateIntake(baseline, { group: 'B', text, dir, send(input) {
      const original = b.attempts[count++];
      assert.ok(JSON.stringify(original?.input) === JSON.stringify(input), `B/${id} request ${count}`);
      assert.equal(original.usage?.finish, 'stop');
      return readRaw(b, original.usage);
    } });
    const { total, shared, ...expected } = b.result;
    assert.equal(count, b.attempts.length);
    assert.equal(total.calls, count);
    assert.equal(shared.length, 0);
    const normalized = JSON.parse(JSON.stringify(replay));
    if (!Object.hasOwn(expected, 'productDraft')) {
      assert.ok(normalized.productDraft === readRaw(b, b.attempts[0].usage));
      delete normalized.productDraft;
      draftOmissions++;
    }
    const mismatches = [...new Set([...Object.keys(normalized), ...Object.keys(expected)])].filter(key => !equal(normalized[key], expected[key]));
    assert.deepEqual(mismatches, [], `B/${id} frozen replay fields`);
  }
  t.diagnostic(`First B archive results with a separate draft checkpoint only: ${draftOmissions}`);
});

test('the original meter counts a rejected C review once and D replays both attempts', async t => {
  const study = scratch(t);
  const scope = 'fake/dev';
  const id = '01';
  const text = 'A person records a supply item.';
  const engine = await loadProduction();
  const source = { batch: 'fake/dev/test', mode: 'simulated' };
  const read = receiptReader(study);
  const budget = batchBudget(3, 160000);
  for (const group of ['C', 'D']) mkdirSync(dirname(caseDir(study, scope, group, id)), { recursive: true });
  const calls = [];
  const runtime = { mode: 'simulated', responseText, isPrivate: () => false, createMeter: dir => createMeter(dir, {
    model: requestProfile.model,
    async chat(turns, tools, options) {
      calls.push({ turns, options });
      assert.equal(tools.length, 0);
      assert.equal(options.reasoningEffort, 'high');
      assert.equal(options.maxTokens, 32768);
      const data = JSON.parse(turns[1].content);
      const content = !data.draft ? 'A person can add an item.\n@ recording' : data.previousOutput === undefined ? 'broken' :
        JSON.stringify({ brief: 'A person records an item.', decisions: [], choices: [] });
      return { content, finishReason: 'stop', usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } };
    },
  }) };
  for (const group of ['C', 'D']) {
    const result = await runCase({ study, scope, group, id, text, engine, source, runtime, budget, read, verify() {} });
    assert.equal(result.error, undefined);
    assert.equal(result.calls, group === 'C' ? 3 : 0);
    assert.equal(result.reused, group === 'C' ? 0 : 3);
  }
  const d = read(scope, 'D', id);
  assert.equal(calls.length, 3);
  assert.equal(budget.summary().knownTokens, 15);
  assert.equal(d.attempts.filter(tryRow => resolveReuse(read, d, tryRow)).length, 3);
  assert.ok(d.attempts[1].failedValidation);
  assert.equal(d.attempts[2].input.data.previousOutput, 'broken');
  assert.equal(read(scope, 'C', id).unsettled.length, 0);
  assert.equal(readJson(join(d.dir, 'result.json')).total.mode, 'simulated');
  const fingerprint = requestSpec({ stage: 'productReview', instruction: 'a different prompt', data: { text } });
  assert.throws(() => budget.admit(fingerprint), /CALL_LIMIT/u);
  assert.strictEqual(budget.summary().calls, 3);
});

test('budget rejection creates no second launch and exposes an interrupted launch separately', t => {
  const budget = batchBudget(12, 33000);
  const spec = requestSpec({ stage: 'productReview', instruction: 'a'.repeat(1000), data: {} });
  assert.throws(() => budget.admit(spec), /TOKEN_LIMIT/u);
  assert.equal(budget.summary().calls, 0);
  const study = scratch(t);
  const dir = caseDir(study, 'fake/dev', 'C', '03');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'launch-1.json'), JSON.stringify({ event: 'start', call: 1, stage: 'productReview', retry: 0,
    inputSha256: sha256('stub'), level: '03' }));
  const interrupted = receiptReader(study)('fake/dev', 'C', '03');
  assert.equal(interrupted.calls.length, 0);
  assert.equal(interrupted.unsettled.length, 1);
  assert.equal(interrupted.invalidUsageLines, 0);
});

test('an explicitly selected continuation keeps C and D separate when practices change, and reserves the batch once', async t => {
  const study = scratch(t);
  const base = await loadProduction();
  const engine = { ...base, productReviewContext: () => ({ checks: [], practices: [{ id: 'synthetic-practice' }], trace: [] }) };
  const phaseDir = join(study, 'third/dev');
  mkdirSync(phaseDir, { recursive: true });
  const version = { digest: 'mock-version', productionDigest: 'mock-engine', request: requestProfile, transport: transportProfile };
  const sample = { digest: version.digest, complete: true, cases: pilotIds.flatMap(id => ['C', 'D'].map(group => ({ id, group }))) };
  writeFileSync(join(phaseDir, 'sample-finished.json'), JSON.stringify(sample));
  const calls = [];
  const runtime = { mode: 'simulated', responseText, isPrivate: () => false, createMeter: dir => createMeter(dir, {
    model: requestProfile.model,
    async chat(turns) {
      const data = JSON.parse(turns[1].content);
      calls.push(data);
      return { content: data.draft ? JSON.stringify({ brief: 'A person records an item.', decisions: [], choices: [] }) :
        'A person can add an item.\n@ recording', finishReason: 'stop', usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } };
    },
  }) };
  const config = { study, kind: 'third', phase: 'remaining', version, cases: [{ id: '99', text: 'Track an item.' }],
    engines: { current: engine }, runtime, verify() {}, caps: { maxCalls: 3, maxTokens: 160000 } };
  const result = await runBatch(config);
  assert.equal(result.complete, true);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.slice(1).map(call => call.practices.length), [0, 1]);
  assert.deepEqual(result.cases.map(row => [row.group, row.calls, row.reused]), [['C', 2, 0], ['D', 1, 1]]);
  await assert.rejects(runBatch(config), /already started/u);
  assert.equal(calls.length, 3);
  assert.deepEqual(readJson(join(phaseDir, 'sample-finished.json')), sample);
});
