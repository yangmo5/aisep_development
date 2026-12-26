import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { archives, caseDir, draftArchive, evidenceRoot, readCases, receiptReader, repo, sha256, successfulReply } from './candidate-evidence.mjs';
import { evaluateIntake, loadProduction, productionRequest } from './candidate-run.mjs';
import { captureCandidate, verifySnapshot } from './freeze-candidate.mjs';
import { replayReceipt } from './replay-intent.mjs';
import { reviewMarkdown } from './review-intent.mjs';
import { summarizeScope } from './summarize-intent.mjs';

const scratch = join(evidenceRoot, 'virtual-candidate-test');
const files = new Map();
const native = { readFileSync: fs.readFileSync, writeFileSync: fs.writeFileSync, readdirSync: fs.readdirSync };
const { fetch } = globalThis;
const virtual = name => typeof name === 'string' && (name === scratch || name.startsWith(scratch + sep));
const missing = file => Object.assign(new Error(`Missing fixture: ${file}`), { code: 'ENOENT' });
const setJson = (file, value) => files.set(file, Buffer.from(JSON.stringify(value)));
const setRaw = (file, value) => files.set(file, Buffer.from(value));

before(() => {
  globalThis.fetch = () => assert.fail('Offline checks attempted to contact a provider');
  fs.readFileSync = (file, encoding) => {
    assert.doesNotMatch(String(file), /(?:^|[\\/])(?:hold(?:\.json)?|\.env)(?:$|[\\/])/u);
    if (!virtual(file)) return native.readFileSync(file, encoding);
    const bytes = files.get(file);
    if (!bytes) throw missing(file);
    return encoding ? bytes.toString(encoding) : bytes;
  };
  fs.readdirSync = (file, options) => {
    assert.doesNotMatch(String(file), /(?:^|[\\/])hold(?:$|[\\/])/u);
    if (!virtual(file)) return native.readdirSync(file, options);
    const entries = [...files.keys()].filter(name => dirname(name) === file).map(name => name.slice(file.length + 1));
    if (!entries.length) throw missing(file);
    return entries;
  };
  fs.writeFileSync = (file, data, options) => {
    assert.ok(virtual(file), `Unexpected disk write: ${file}`);
    if (options?.flag === 'wx') assert.ok(!files.has(file), `Fixture already exists: ${file}`);
    files.set(file, Buffer.from(data));
  };
  syncBuiltinESMExports();
});

after(() => {
  Object.assign(fs, native);
  globalThis.fetch = fetch;
  syncBuiltinESMExports();
});

test('read-only freeze preview covers production imports, practice versions and static assets', () => {
  const { manifest, contents } = captureCandidate();
  assert.equal(captureCandidate().manifest.digest, manifest.digest);
  for (const file of ['code/kernel/gen/pipeline.mjs', 'code/kernel/gen/product-review.mjs', 'code/kernel/gen/usage.mjs',
    'code/agent-v1/server/model.mjs', 'code/agent-v1/server/knowledge/product-review-retrieval.mjs',
    'code/kernel/runtime/contract.schema.json', 'code/kernel/client/aisep-base.css',
    'code/software_engineering_templates/practices/2.2.0.zh-CN.json']) {
    assert.equal(manifest.production[file], sha256(contents.get(file)));
  }
  assert.equal(contents.size, Object.keys(manifest.production).length + Object.keys(manifest.harness).length);
  for (const file of contents.keys()) {
    assert.doesNotMatch(file, /(?:\.env|\bdev\.json|\bhold\.json|\/first\/|\/raw\/)/u);
    if (file.includes('node_modules')) assert.match(file, /^code\/node_modules\/acorn\/(?:package\.json|LICENSE|dist\/acorn\.m?js)$/u);
  }
});

test('second and final locks are distinct and the production modules load from an isolated source copy', async () => {
  const { manifest, contents } = captureCandidate('second');
  const candidate = captureCandidate('candidate').manifest;
  assert.equal(candidate.productionDigest, manifest.productionDigest);
  assert.notEqual(candidate.digest, manifest.digest);
  const scratchRoot = join(repo, 'tmp/intent-ui');
  const scratchCopy = fs.mkdtempSync(join(scratchRoot, 'sol-offline-source-'));
  try {
    for (const [name, bytes] of contents) {
      const target = join(scratchCopy, name);
      fs.mkdirSync(dirname(target), { recursive: true });
      native.writeFileSync(target, bytes, { flag: 'wx' });
    }
    const runner = pathToFileURL(join(scratchCopy, relative(repo, import.meta.dirname), 'candidate-run.mjs'));
    const frozen = await (await import(runner.href)).loadProduction();
    const working = await loadProduction();
    assert.equal(frozen.productDraftPrompt, working.productDraftPrompt);
    assert.notEqual(frozen.generateCandidate, working.generateCandidate);
    verifySnapshot(scratchCopy, evidenceRoot, manifest);
  } finally {
    const resolved = fs.realpathSync(scratchCopy);
    assert.equal(dirname(resolved), fs.realpathSync(scratchRoot));
    assert.match(basename(resolved), /^sol-offline-source-/u);
    fs.rmSync(resolved, { recursive: true });
  }
});

test('the candidate request boundary accepts only the projected original and product artifacts', () => {
  const text = 'Record private feedback.';
  assert.deepEqual(productionRequest(text, 'productDraft', 'Draft', { text }).data, { text });
  assert.throws(() => productionRequest(text, 'productDraft', 'Draft', { text, id: '01' }), /Unexpected/u);
  assert.throws(() => productionRequest(text, 'productReview', 'Review', { text: 'other' }), /Unexpected/u);
  for (const key of ['domain', 'must', 'avoid', 'gold', 'grading', 'criteria', 'rubric']) {
    assert.throws(() => productionRequest(text, 'productReview', 'Review', { text, nested: [{ [key]: 'offline' }] }), /grading key/u);
  }
});

test('current C and D intake accept archived development outputs as offline fixtures and keep exact reuse separate', async t => {
  const read = receiptReader(evidenceRoot);
  const engine = await loadProduction();
  let exact = 0;
  let fixture = 0;
  for (const { id, text } of readCases(evidenceRoot, 'dev').map(({ id, text }) => ({ id, text }))) {
    for (const group of ['C', 'D']) {
      const legacy = read('first/dev', group, id);
      const dir = join(scratch, 'pipeline', group, id);
      const requests = [];
      const send = input => {
        const source = input.stage === 'productDraft' ? read('first/dev', 'C', id) : legacy;
        requests.push(input);
        const match = successfulReply(read, source, input);
        if (match) { exact++; return match.raw; }
        // A historical output can exercise the local parser without being a paid-reuse hit.
        const step = source.attempts.find(row => row.input.stage === input.stage && row.input.retry === input.retry);
        const stored = step && successfulReply(read, source, step.input);
        assert.ok(stored, `${group}/${id} has no fixture at ${input.stage}/${input.retry}`);
        assert.notEqual(JSON.stringify(step.input), JSON.stringify(input));
        fixture++;
        return stored.raw;
      };
      const replay = await evaluateIntake(engine, { group, text, dir, send });
      assert.deepEqual([replay.brief, replay.decisions, replay.productDraft],
        [legacy.result.brief, legacy.result.decisions, legacy.result.productDraft], `${group}/${id} intake replay`);
      assert.deepEqual(requests[0].data, { text });
      const sent = requests.find(row => row.stage === 'productReview').data;
      assert.equal(sent.draft, replay.productDraft);
      const choices = replay.understanding?.choices ?? [];
      for (const [i, topic] of (sent.open ?? []).entries()) {
        assert.equal(choices[i].text, topic.text);
        if (choices[i].question) assert.ok(replay.decisions[choices[i].question - 1]);
      }
      assert.ok(replay.knowledge.some(row => row.status === 'provided'));
      const provided = replay.knowledge.filter(row => row.status === 'provided');
      assert.equal(provided.filter(row => !row.version).length, sent.checks.length);
      assert.deepEqual(provided.filter(row => row.version).map(row => `${row.id}@${row.version}`).sort(),
        sent.practices.map(row => `${row.id}@${row.version}`).sort());
    }
  }
  assert.equal(exact + fixture, 64);
  t.diagnostic(`Exact archived matches ${exact}/64. Parser fixtures with changed input ${fixture}/64. Provider requests 0.`);
});

test('reuse survives a rejected first review and a later transport failure without guessing costs', () => {
  const scope = 'seed/dev';
  const c = caseDir(scratch, scope, 'C', '01');
  const d = caseDir(scratch, 'repeat/dev', 'D', '02');
  const text = 'Record private feedback.';
  const draft = 'Private writer feedback.\n? Who may read it?';
  const review = { brief: 'A writer reads private feedback.', decisions: [] };
  const inputs = [
    productionRequest(text, 'productDraft', 'Draft', { text }),
    productionRequest(text, 'productReview', 'Review', { text, draft }),
    productionRequest(text, 'productReview', 'Correct', { text, draft, previousOutput: 'broken', failure: 'invalid JSON' }, 1),
    productionRequest(text, 'advice', 'Advise', { text }),
  ];
  const usage = (id, [stage, retry], call, tokens) => ({ event: 'call', mode: 'live', level: id,
    stage, retry, call, tokens, model: 'deepseek-flash', reasoningEffort: 'high', maxTokens: 32768,
    finish: 'stop', output: `raw/0${call}.txt` });
  const rows = inputs.map(({ stage, retry }, i) => usage('01', [stage, retry], i + 1, [11, 17, 21, null][i]));
  rows[3] = { ...rows[3], finish: undefined, output: undefined, error: 'MODEL_ERROR' };
  const saveUsage = (dir, rows) => setRaw(join(dir, 'usage.jsonl'), rows.map(row => JSON.stringify(row)).join('\n'));
  for (const [i, input] of inputs.entries()) setJson(join(c, `input-${i + 1}.json`), input);
  setRaw(join(c, 'raw/01.txt'), draft);
  setRaw(join(c, 'raw/02.txt'), 'broken');
  setJson(join(c, 'raw/03.txt'), review);
  setRaw(join(c, 'product-draft.md'), draft);
  setJson(join(c, 'intake.json'), review);
  setJson(join(c, 'productReview-failure-1.json'), { failure: 'invalid JSON', previousOutput: 'broken' });
  setJson(join(c, 'result.json'), { error: 'MODEL_ERROR', total: { mode: 'live', calls: 4, knownTokens: 49 } });
  saveUsage(c, [...rows, { event: 'stop', stage: 'advice', retry: 0, stop: 'MODEL_ERROR' }]);
  const read = receiptReader(scratch);
  const source = read(scope, 'C', '01');
  const first = successfulReply(read, source, inputs[0]);
  const retry = successfulReply(read, source, inputs[2]);
  assert.equal(first.proof.sourceCall, 1);
  assert.equal(retry.proof.sourceCall, 3);
  assert.equal(successfulReply(read, source, inputs[1]), undefined);
  assert.equal(successfulReply(read, source, inputs[3]), undefined);
  assert.equal(successfulReply(read, source, inputs[2], 16384), undefined);
  assert.equal(successfulReply(read, source, { ...inputs[2], data: { ...inputs[2].data, failure: 'different' } }), undefined);
  assert.equal(successfulReply(read, source, { retry: 1, ...inputs[2] }), undefined);

  for (const [i, input] of inputs.slice(0, 3).entries()) setJson(join(d, `input-${i + 1}.json`), input);
  setJson(join(d, 'reuse-1.json'), { num: 1, ...first.proof });
  setJson(join(d, 'reuse-3.json'), { num: 3, ...retry.proof });
  setJson(join(d, 'productReview-failure-1.json'), { failure: 'invalid JSON', previousOutput: 'broken' });
  setRaw(join(d, 'raw/01.txt'), 'broken');
  saveUsage(d, [usage('02', ['productReview', 0], 1, 18)]);
  const replay = replayReceipt(scratch, 'repeat/dev', 'D', '02');
  assert.deepEqual(replay.requests.map(row => [row.num, row.kind, row.usage.call]), [[1, 'reused', 1], [2, 'live', 1], [3, 'reused', 3]]);
  setJson(join(scratch, 'dev.json'), ['01', '02'].map(id => ({ id, text, split: 'dev' })));
  setJson(join(scratch, 'freeze.json'), { sha256: { 'dev.json': sha256(files.get(join(scratch, 'dev.json'))) } });
  const a = summarizeScope(scratch, scope, ['C'], '01').groups.C;
  assert.deepEqual([a.actual.calls, a.actual.tokens, a.actual.knownTokens, a.actual.unknownTokenCalls, a.actual.retries, a.actual.failedCalls, a.meterStops],
    [4, null, 49, 1, 1, 2, 1]);
  const b = summarizeScope(scratch, 'repeat/dev', ['D'], '02').groups.D;
  assert.deepEqual([b.actual.calls, b.actual.tokens, b.logical.calls, b.logical.tokens, b.logical.retries, b.reused.calls], [1, 18, 3, 50, 1, 2]);

  setJson(join(d, 'reuse-3.json'), { num: 3, ...retry.proof, rawSha256: 'different' });
  assert.equal(summarizeScope(scratch, 'repeat/dev', ['D'], '02').groups.D.unverifiedReuses, 1);
});

test('diagnostic history maps exact input to its real original across the nonstandard archive path', () => {
  const read = receiptReader(evidenceRoot);
  const refs = archives(evidenceRoot, draftArchive);
  assert.deepEqual(refs.map(row => row.id), ['01', '05', '10', '16']);
  for (const { scope, group, id } of refs) {
    const receipt = read(scope, group, id);
    for (const row of receipt.attempts) {
      const replay = successfulReply(read, receipt, row.input);
      assert.equal(replay?.proof.sourceCall, receipt.result.history.find(item => item.num === row.num).call);
      assert.equal(replay.proof.scope, draftArchive);
      assert.equal(successfulReply(read, receipt, { ...row.input, instruction: row.input.instruction + '\n' }), undefined);
    }
  }
  const diagnostic = summarizeScope(evidenceRoot, draftArchive, ['new-draft'], '01,05,10,16').groups['new-draft'];
  assert.deepEqual([diagnostic.cases.successful, diagnostic.actual.calls, diagnostic.actual.tokens], [4, 8, 40889]);
});

test('development totals, phase reuse and condensed review agree with the original evidence', () => {
  const { groups: measured } = summarizeScope(evidenceRoot, 'first/dev');
  for (const [group, actualCalls, actualTokens, logicalTokens] of [
    ['A', 16, 33565, 33565], ['B', 32, 124510, 124510], ['C', 32, 216931, 216931], ['D', 6, 67758, 226042],
  ]) {
    const evidence = measured[group];
    assert.deepEqual([evidence.cases.successful, evidence.actual.calls, evidence.actual.tokens, evidence.logical.tokens],
      [16, actualCalls, actualTokens, logicalTokens]);
    assert.equal(evidence.inputsWithoutCallEvidence + evidence.invalidUsageLines + evidence.logical.retries + evidence.logical.failedCalls, 0);
  }
  assert.equal(measured.D.byStage.productDraft.reused.calls, 16);
  assert.equal(measured.D.byStage.productReview.reused.calls, 10);
  const merged = reviewMarkdown(evidenceRoot, 'first/dev', ['C', 'D'], '16');
  assert.match(merged, /\[C 回执\].*\[D 回执\]/u);
  assert.equal([...merged.matchAll(/Brief ·/gu)].length, 1);
  const changed = reviewMarkdown(evidenceRoot, 'first/dev', ['C', 'D'], '01');
  assert.match(changed, /D 回执.*差异/u);
  assert.match(changed, /\*\*核对\*\*.*累加/u);
});
