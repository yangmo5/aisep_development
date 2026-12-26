import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { verificationSummary, verifyExpectations } from '../../../../../code/kernel/gen/expectation.mjs';
import { createMeter } from '../../../../../code/kernel/gen/usage.mjs';

const root = import.meta.dirname;
const archive = '../../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20';
const original = archive + '/model/e608044a-b71e-471c-8fd7-d8af8ad7152f/raw/05.txt';
const signature = archive + '/generation/expectation-input.json';
const candidate = archive + '/generation/contract-before-alignment.json';
const snapshot = archive + '/snapshot/verification.json';
const oldRun = '../live-correction/live';
const read = file => readFileSync(resolve(root, file), 'utf8');
const load = file => JSON.parse(read(file));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const stamp = file => hash(readFileSync(resolve(root, file)));
const save = (file, value) => writeFileSync(join(root, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

const pinned = {
  [original]: '90680c7ac628e7be013088f8e720f04a254266725045a90bf2ed2c9ef2a486f2',
  [signature]: 'b93c430e4bc7a06588f88ab62248b2259bc710154a323bada7bbdf9ba8712eea',
  [candidate]: '43764de4813ed0db7054f8772d1e05e0ed94b5721a1c7fb615aa92761a39291f',
  [snapshot]: '99420b0048a2cfd5a6abcba45870b458f2c530c071234b4c1ad9699397738bc3',
  [oldRun + '/usage.jsonl']: '7fc4fba9277d0117f837f3d197b3491f676535c251d82729c93c39537cdb84d7',
};
const checkArchive = () => Object.entries(pinned).forEach(([file, sha]) => assert.equal(stamp(file), sha));
checkArchive();
const publicData = load(signature);
const firstReply = read(original);
const oldRequest = load(oldRun + '/request-body.json');
const oldDiagnostics = load(oldRun + '/expectation-failure-1.json').diagnostics;
const before = load(candidate);
const cap = 60_000;
const engine = Object.fromEntries(['kernel/gen/expectation.mjs', 'kernel/gen/usage.mjs', 'agent-v1/server/model.mjs']
  .map(file => [file, stamp('../../../../../code/' + file)]));

const mode = process.argv[2];
assert(['--preview', '--send'].includes(mode));
const dir = mode === '--preview' ? 'preview' : 'live';
mkdirSync(join(root, dir)); // A second send cannot reuse the attempt directory.
const stopPreview = Symbol('preview without transport');
const nativeFetch = globalThis.fetch;
let replayed = 0, dispatched = 0, revisionSuppressed = 0, meter, guardFailure;

async function ask(stage, prompt, data, retry) {
  assert.equal(stage, 'expectation');
  assert(!existsSync(join(root, dir, 'observations-1.json')));
  if (retry === 0) {
    assert.equal(++replayed, 1);
    assert.deepEqual(data, publicData);
    return firstReply;
  }
  assert.equal(retry, 1);
  const { correction, ...publicSignature } = data;
  assert.deepEqual(publicSignature, publicData);
  assert.deepEqual(Object.keys(correction).sort(), ['fields', 'previousOutput']);
  assert.equal(correction.previousOutput, firstReply);
  assert.deepEqual(correction.fields, oldDiagnostics.map(item => item.path));
  assert.equal(correction.fields.length, 56);
  const failed = load(dir + '/expectation-failure-1.json');
  assert.equal(failed.previousOutput, firstReply);
  assert.deepEqual(failed.diagnostics.map(item => item.timeField), correction.fields);
  assert.match(prompt, /只修改 correction\.fields 列出的时间字段/);
  assert.match(prompt, /故意断言 TYPE 的反例.*原样保留/);
  assert(prompt.includes(failed.failure));
  assert.notEqual(prompt, oldRequest.messages[0].content);
  const messages = [{ role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(data) }];
  const inputAllowance = Buffer.byteLength(JSON.stringify(messages)) + 256;
  const review = { messages, inputAllowance, maxCompletion: 32768, reservation: inputAllowance + 32768,
    maxKnownTokens: cap, engine, pinned };
  assert(review.reservation <= cap, 'REQUEST_EXCEEDS_TOKEN_LIMIT');
  if (mode === '--preview') {
    save(dir + '/request-review.json', review);
    throw stopPreview;
  }
  assert.deepEqual(review, load('preview/request-review.json'));
  globalThis.fetch = async (url, init) => {
    try {
      assert.equal(dispatched, 0);
      assert(['https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions'].includes(String(url)));
      assert.equal(init.method, 'POST');
      const body = JSON.parse(init.body);
      assert.deepEqual(body, {
        model: 'deepseek-flash', messages, stream: false, temperature: 0.2, reasoning_effort: 'high',
        response_format: { type: 'json_object' }, max_tokens: review.maxCompletion,
      });
      const requestSha256 = hash(init.body);
      const oldRequestSha256 = load(oldRun + '/launch-1.json').requestSha256;
      assert.notEqual(requestSha256, oldRequestSha256);
      save(dir + '/request-body.json', body);
      save(dir + '/launch-1.json', {
        at: new Date().toISOString(), mode: 'live', stage, call: 1, retry, requestSha256, oldRequestSha256,
        inputAllowance, maxCompletion: body.max_tokens, reservation: review.reservation,
        maxKnownTokens: cap, transportRetries: 0,
      });
    } catch {
      guardFailure = 'OUTBOUND_ADMISSION_FAILED';
      throw new Error(guardFailure);
    }
    dispatched++;
    return nativeFetch(url, { ...init, redirect: 'error' });
  };
  try {
    meter = createMeter(join(root, dir));
    const reply = await meter.forLevel('lab-r3-expectation-time-only')(stage, prompt, data, retry);
    assert(meter.summary().knownTokens <= cap, 'REPORTED_TOKENS_EXCEED_LIMIT');
    return reply;
  } finally {
    globalThis.fetch = nativeFetch;
  }
}

let outcome;
try {
  const verified = await verifyExpectations({
    dir: join(root, dir), candidate: { contract: before }, sources: publicData.sources, ask,
    revise: async () => {
      revisionSuppressed++;
      return { error: 'OFFLINE_CONTRACT_REVISION_DISABLED' };
    },
  });
  assert.deepEqual(verified.contract, before);
  outcome = { verification: verificationSummary(verified.verification) };
} catch (error) {
  const code = typeof error?.code === 'string' && /^[A-Za-z0-9_-]+$/u.test(error.code) ? error.code : 'LOCAL_FAILURE';
  outcome = error === stopPreview ? { ready: true } : {
    error: guardFailure ?? code,
    ...(code === 'EXPECTATION_INVALID' && { diagnostics: error.diagnostics }),
  };
}
checkArchive();
const result = {
  mode, ...outcome, originalRepliesReplayed: replayed, transportDispatches: dispatched,
  contractRevisionSuppressed: revisionSuppressed, kernelReplay: existsSync(join(root, dir, 'observations-1.json')),
  meter: meter?.summary(), historicalSnapshotSha256: stamp(snapshot),
};
save(dir + '/summary.json', result);
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
if (mode === '--preview' && !outcome.ready) process.exitCode = 1;
