import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { verificationSummary, verifyExpectations } from '../../../../../code/kernel/gen/expectation.mjs';
import { createMeter } from '../../../../../code/kernel/gen/usage.mjs';
import { parseUnique } from '../../../../../code/kernel/parse-unique.mjs';

const root = import.meta.dirname;
const repository = resolve(root, '../../../../..');
const archive = resolve(root, '../../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20');
const modelDir = 'model/e608044a-b71e-471c-8fd7-d8af8ad7152f';
const load = path => JSON.parse(readFileSync(path, 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fingerprint = path => hash(readFileSync(path));
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const ledger = path => readFileSync(path, 'utf8').trim().split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));

const signaturePath = join(archive, 'generation/expectation-input.json');
const firstOutputPath = join(archive, modelDir, 'raw/05.txt');
const candidatePath = join(archive, 'generation/contract-before-alignment.json');
const historicalPath = join(archive, 'snapshot/verification.json');
const meterPath = join(archive, modelDir, 'usage.jsonl');
const live = join(root, 'live');
const preview = join(root, 'preview');
const requestLimit = 50_000;
const previewStop = Symbol('halt after public diagnostics');

// These are the two inspected synthetic artifacts. Pin both before allowing outbound data.
assert.equal(fingerprint(signaturePath), 'b93c430e4bc7a06588f88ab62248b2259bc710154a323bada7bbdf9ba8712eea');
assert.equal(fingerprint(firstOutputPath), '90680c7ac628e7be013088f8e720f04a254266725045a90bf2ed2c9ef2a486f2');
assert.equal(fingerprint(historicalPath), '99420b0048a2cfd5a6abcba45870b458f2c530c071234b4c1ad9699397738bc3');
const oldCall = ledger(meterPath).filter(row => row.stage === 'expectation' && row.event === 'call');
assert.deepEqual(oldCall.map(({ call, retry, mode, output }) => ({ call, retry, mode, output })),
  [{ call: 5, retry: 0, mode: 'live', output: 'raw/05.txt' }]);
const publicSignature = load(signaturePath);
const firstOutput = readFileSync(firstOutputPath, 'utf8');
const before = load(candidatePath);
const engine = Object.fromEntries([
  'code/kernel/gen/expectation.mjs', 'code/kernel/gen/usage.mjs', 'code/agent-v1/server/model.mjs',
].map(path => [path, fingerprint(join(repository, path))]));

// Compare the original author's document and the verbatim new reply before replay.
// Clock-only normalization is solely for this comparison, never for the runtime.
function authored(text) {
  const doc = parseUnique(text);
  const scenarios = Array.isArray(doc?.scenarios) ? doc.scenarios : [];
  return {
    actors: doc?.actors,
    cases: scenarios.map(scenario => ({
      id: scenario?.id, sources: scenario?.sources, initial: scenario?.initial,
      steps: (Array.isArray(scenario?.steps) ? scenario.steps : []).map(step =>
        ({ ...step, actor: step?.actor ?? scenario?.actor })),
    })),
  };
}

function clockOnly(step) {
  return JSON.parse(JSON.stringify(step, (key, value) => {
    if (!['startTime', 'endTime'].includes(key) || typeof value !== 'string') return value;
    return /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}):00(?:\.000)?Z$/u.exec(value)?.[1] ?? value;
  }));
}

function compareAuthor(text) {
  const original = authored(firstOutput);
  let correction;
  try { correction = authored(text); }
  catch { return { parseable: false, original }; }
  const comparisons = original.cases.map(test => {
    const sameId = correction.cases.find(candidate => candidate.id === test.id);
    const sameSteps = candidate => isDeepStrictEqual(candidate.steps.map(clockOnly), test.steps.map(clockOnly));
    const equivalent = sameId && sameSteps(sameId) ? sameId : correction.cases.find(sameSteps);
    return { originalId: test.id, sameId: sameId?.id, equivalentStepsIgnoringTimestampDates: equivalent?.id,
      originalSteps: test.steps.length, correctedStepsWithSameId: sameId?.steps.length };
  });
  return { parseable: true, original, correction, comparisons };
}

const mode = process.argv[2];
assert(['--preview', '--send', '--replay', '--inspect-reply'].includes(mode));
const dir = mode === '--preview' ? preview : mode === '--send' ? live :
  join(root, mode === '--replay' ? 'offline-replay' : 'standalone-reply');
// A preexisting attempt directory blocks a second send, even after a crash.
mkdirSync(dir);

const nativeFetch = globalThis.fetch;
let modelMeter, sends = 0, replayed = 0, networkBegins = 0, contractRevisions = 0;
let reviewedReply;
const archivedReplyPath = join(live, 'raw/01.txt');
if (mode === '--replay' || mode === '--inspect-reply') reviewedReply = readFileSync(archivedReplyPath, 'utf8');

async function ask(stage, prompt, data, retry) {
  assert.equal(stage, 'expectation');
  assert.deepEqual(data, publicSignature);
  if (mode === '--inspect-reply') {
    assert.equal(replayed++, 0);
    assert.equal(retry, 0);
    return reviewedReply;
  }
  if (retry === 0) {
    assert.equal(replayed++, 0);
    return firstOutput;
  }
  assert.equal(retry, 1);
  const rejected = load(join(dir, 'expectation-failure-1.json'));
  assert.equal(rejected.previousOutput, firstOutput);
  assert.equal(rejected.diagnostics.length, 56);
  assert(rejected.diagnostics.every(issue => issue.reason.includes('YYYY-MM-DDTHH:mm:ss')));
  assert(!existsSync(join(dir, 'observations-1.json')));
  const messages = [{ role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(data) }];
  assert(prompt.includes(rejected.failure));
  assert(!prompt.includes(firstOutput.trim()));
  const inputAllowance = Buffer.byteLength(JSON.stringify(messages)) + 256;
  const review = { messages, inputAllowance, engine, signatureHash: fingerprint(signaturePath),
    firstOutputHash: fingerprint(firstOutputPath), localContractHash: fingerprint(candidatePath) };
  if (mode === '--preview') {
    save(join(dir, 'request-review.json'), review);
    throw previewStop;
  }
  assert.deepEqual(review, load(join(preview, 'request-review.json')));
  if (mode === '--replay') {
    replayed++;
    return reviewedReply;
  }
  assert.equal(sends++, 0);
  globalThis.fetch = async (url, init) => {
    assert.equal(networkBegins, 0);
    assert(['https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions'].includes(String(url)),
      'UNVERIFIED_MODEL_ENDPOINT');
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body);
    assert.deepEqual(Object.keys(body).sort(),
      ['max_tokens', 'messages', 'model', 'reasoning_effort', 'response_format', 'stream', 'temperature'].sort());
    assert.equal(body.model, 'deepseek-flash');
    assert.deepEqual(body.messages, messages);
    assert.equal(body.stream, false);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.equal(body.reasoning_effort, 'high');
    assert(Number.isSafeInteger(body.max_tokens) && body.max_tokens > 0);
    const reservation = inputAllowance + body.max_tokens;
    assert(reservation <= requestLimit, 'REQUEST_EXCEEDS_TOKEN_LIMIT');
    save(join(dir, 'request-body.json'), body);
    save(join(dir, 'launch-1.json'), {
      at: new Date().toISOString(), mode: 'live', stage: 'expectation', call: 1, retry: 1,
      requestSha256: hash(init.body), inputAllowance, maxCompletion: body.max_tokens, reservation,
      maxKnownTokens: requestLimit, transportRetries: 0,
    });
    networkBegins++;
    return nativeFetch(url, { ...init, redirect: 'error' });
  };
  try {
    modelMeter = createMeter(dir);
    const content = await modelMeter.forLevel('lab-r3-expectation-live-correction')(stage, prompt, data, retry);
    assert(modelMeter.summary().knownTokens <= requestLimit, 'REPORTED_TOKENS_EXCEED_LIMIT');
    save(join(dir, 'preservation.json'), compareAuthor(content));
    return content;
  } finally {
    globalThis.fetch = nativeFetch;
  }
}

let result;
try {
  const verified = await verifyExpectations({
    dir, candidate: { contract: before }, sources: publicSignature.sources, ask,
    revise: async () => {
      contractRevisions++;
      return { error: 'OFFLINE_CONTRACT_REVISION_DISABLED' };
    },
  });
  assert.deepEqual(verified.contract, before);
  result = { verification: verificationSummary(verified.verification) };
} catch (error) {
  result = error === previewStop ? { preview: true } : {
    error: typeof error?.code === 'string' && /^[A-Za-z0-9_-]+$/u.test(error.code) ? error.code : 'LOCAL_FAILURE',
    ...(error?.attempts && { attempts: error.attempts }),
    ...(error?.diagnostics && { diagnostics: error.diagnostics }),
  };
}
const summary = {
  ...result, mode, authorRepliesReplayed: replayed, transportDispatches: networkBegins,
  correctionMeterInvocations: sends, meter: modelMeter?.summary(), contractRevisionSuppressed: contractRevisions,
  kernelReplay: existsSync(join(dir, 'observations-1.json')), originalSnapshotSha256: fingerprint(historicalPath),
};
save(join(dir, 'summary.json'), summary);
process.stdout.write(JSON.stringify({ ...summary, diagnostics: summary.diagnostics?.length }, null, 2) + '\n');
if (mode === '--preview' && !result.preview) process.exitCode = 1;
