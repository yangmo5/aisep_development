// Read-only replay of the frozen second development run. Emit JSON on stdout.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { frozenCandidate } from './freeze-candidate.mjs';
import { main, evidenceRoot, repo, readCases, receiptReader, readRaw, resolveReuse, sha256 } from './candidate-evidence.mjs';

if (!main(import.meta.url)) throw new Error('Run audit-second-dev.mjs as a standalone offline check');
const { manifest, backup } = frozenCandidate('second');
const scope = 'second/dev';
const read = receiptReader(evidenceRoot);
const cases = readCases(evidenceRoot, 'dev', process.argv[2]).map(({ id, text }) => ({ id, text }));
const fromCopy = file => import(pathToFileURL(join(backup, file)).href);
const { loadProduction, evaluateIntake } = await fromCopy(join(relative(repo, evidenceRoot), 'candidate-run.mjs'));
const { draftNotes, productReviewPrompt, productDraftPrompt } = await fromCopy('code/kernel/gen/product-review.mjs');
const { parseUnique } = await fromCopy('code/kernel/parse-unique.mjs');
const { responseText } = await fromCopy('code/kernel/gen/usage.mjs');
const engine = await loadProduction();
const roles = productReviewPrompt.includes('自助办理、由专人统一办理、按职责交接');
const scopedChecks = /reviewedChecks\s*=\s*scopedChecks\(selection\)/u.test(fs.readFileSync(
  join(backup, 'code/agent-v1/server/knowledge/product-review-retrieval.mjs'), 'utf8'));
assert.ok(roles && scopedChecks);
const summary = { scope, manifest: manifest.digest, production: manifest.productionDigest,
  frozenAt: manifest.frozenAt, model: manifest.request, roles, scopedChecks,
  draftPrompt: sha256(productDraftPrompt), reviewPrompt: sha256(productReviewPrompt), cases: [] };

// Use the original product parser, handoff and retrieval. Every checkpoint write
// is redirected to memory and compared to its recorded bytes, even for retries.
const nativeRead = fs.readFileSync;
const virtual = new Map();
const scratch = join(evidenceRoot, 'in-memory-second-replay');
const virtualFile = path => typeof path === 'string' && path.startsWith(scratch + sep);
fs.writeFileSync = (file, data) => {
  assert.ok(virtualFile(file), 'Unexpected offline write');
  assert.ok(!virtual.has(file), 'Duplicate checkpoint');
  virtual.set(file, Buffer.from(data));
};
fs.readFileSync = (file, options) => {
  assert.doesNotMatch(String(file), /(?:^|[\\/])(?:hold(?:\.json)?|\.env)(?:$|[\\/])/u);
  if (!virtualFile(file)) return nativeRead(file, options);
  const stored = virtual.get(file);
  assert.ok(stored, 'Missing replay checkpoint');
  return options ? stored.toString(options) : stored;
};
fs.mkdirSync = fs.renameSync = fs.appendFileSync = () => assert.fail('Unexpected filesystem operation');
globalThis.fetch = () => assert.fail('Network access during offline replay');
syncBuiltinESMExports();

async function audit(group, id, text) {
  const row = read(scope, group, id);
  const { result, attempts, source } = row;
  const out = { group, id, state: result?.error ?? result?.total?.stopped ?? (result ? 'complete' : 'pending'),
    issues: [], requests: [] };
  const check = (ok, item) => { if (!ok) out.issues.push(item); };
  if (!result) return out;
  check(source?.digest === manifest.digest && source.productionDigest === manifest.productionDigest &&
    source.kind === 'second' && equal(source.request, manifest.request), 'source');
  check(!row.invalidUsageLines && !row.conflictingPins.size && result.total?.mode === 'live' &&
    result.total.calls === row.calls.length && row.calls.length === attempts.filter(a => a.usage).length &&
    result.total.knownTokens === row.calls.reduce((n, u) => n + (u.tokens ?? 0), 0), 'meter');
  const dir = join(scratch, group, id);
  const raw = [];
  let sent = 0;
  function send(input) {
    const attempt = attempts[sent++];
    assert.ok(attempt && attempt.num === sent, 'Missing sequenced input');
    assert.ok(JSON.stringify(input) === JSON.stringify(attempt.input), 'Frozen request differs');
    const reuse = attempt.pin && resolveReuse(read, row, attempt);
    const usage = reuse?.usage ?? attempt.usage;
    const content = reuse?.raw ?? readRaw(row, usage);
    const { stage, retry } = input;
    const request = { num: sent, stage, retry, inputSha256: sha256(JSON.stringify(input)),
      mode: reuse ? 'reused' : usage?.mode ?? 'unknown', call: usage?.call, tokens: usage?.tokens ?? null,
      validationFailed: attempt.failedValidation, finish: usage?.finish, error: usage?.error };
    out.requests.push(request);
    if (reuse) request.origin = `${reuse.proof.scope}/${reuse.proof.group}/${reuse.proof.id}`;
    if (attempt.pin) assert.ok(reuse, 'Unverified reuse');
    if (usage) check(usage.stage === stage && usage.retry === retry && usage.mode === 'live' &&
      usage.model === manifest.request.model && usage.reasoningEffort === manifest.request.effort &&
      usage.maxTokens === manifest.request.maxTokens, `request profile ${sent}`);
    if (content !== undefined) request.rawSha256 = sha256(content);
    raw.push(content);
    const stop = row.stops.find(s => s.stage === stage && s.retry === retry)?.stop;
    const failure = usage?.error ?? stop;
    if (failure) throw Object.assign(new Error(failure), { code: failure });
    assert.ok(typeof content === 'string', 'Missing original raw output');
    if (stage === 'productReview') {
      try { parseUnique(content); request.uniqueJson = true; } catch { request.uniqueJson = false; }
    }
    return responseText({ content, finishReason: usage.finish });
  }
  let replay;
  try { replay = await evaluateIntake(engine, { group, text, dir, send }); }
  catch (err) {
    if (!err.code || err.syscall || err.code === 'ERR_ASSERTION') throw err;
    replay = { error: err.code, diagnostic: err.diagnostic ?? err.failure };
  }
  const { shared, total, ...archived } = result;
  out.replayed = equal(JSON.parse(JSON.stringify(replay)), archived) && sent === attempts.length;
  check(out.replayed, 'replay');
  check(equal(shared, [...row.pins.values()]), 'reuse records');
  for (const [file, bytes] of virtual) {
    if (!file.startsWith(dir + sep)) continue;
    const name = relative(dir, file);
    check(bytes.equals(nativeRead(join(row.dir, name))), `checkpoint ${name}`);
  }
  out.actualCalls = total.calls;
  out.actualTokens = total.tokens;
  out.retries = out.requests.filter(r => r.retry > 0).length;
  out.validationFailures = out.requests.filter(r => r.validationFailed).length;
  out.invalidJson = out.requests.filter(r => r.uniqueJson === false).length;
  out.reused = out.requests.filter(r => r.mode === 'reused').length;
  if (out.state !== 'complete') return out;
  const { open, concepts } = draftNotes(raw[0]);
  const review = attempts.filter(r => r.input.stage === 'productReview').at(-1);
  const data = review.input.data;
  const accepted = parseUnique(raw[review.num - 1]);
  const choices = result.understanding?.choices ?? [];
  const original = choices.slice(0, open.length);
  const questions = result.decisions;
  const ctx = engine.productReviewContext(text, { concepts });
  const expectedTrace = group === 'C' ? ctx.trace.filter(entry => !entry.version) : ctx.trace;
  check(raw[0] === result.productDraft && raw[0] === data.draft, 'raw draft');
  check(equal(data.open ?? [], open.map((text, i) => ({ n: i + 1, text }))), 'draft to open');
  check(equal(original.map(x => x.text), open), 'open to choices');
  check(original.every(x => x.disposition === 'asked' ? Boolean(questions[x.question - 1]) :
    x.disposition === 'given' ? Boolean(x.quote && text.includes(x.quote)) :
    ['design', 'outside', 'deferred'].includes(x.disposition) && Boolean(x.reason)), 'open dispositions');
  check(questions.every((_, i) => choices.some(x => x.disposition === 'asked' && x.question === i + 1)), 'question references');
  check(equal(data.checks, ctx.checks) && equal(data.practices, group === 'C' ? [] : ctx.practices), 'retrieval');
  check(equal(result.knowledge, expectedTrace) && expectedTrace.some(t => t.status === 'provided'), 'trace');
  const provided = result.knowledge.filter(x => x.status === 'provided');
  const key = p => `${p.id}@${p.version}`;
  check(provided.filter(x => !x.version).length === data.checks.length &&
    equal(provided.filter(x => x.version).map(key).sort(), data.practices.map(key).sort()), 'provided references');
  out.open = open.length;
  out.routes = original.map(x => x.question ? `Q${x.question}` : x.disposition);
  out.rawChoicesExact = Array.isArray(accepted.choices) && equal(accepted.choices.map(c => c?.n).sort((a,b)=>a-b), open.map((_, i) => i + 1));
  out.questions = questions.length;
  out.checks = data.checks.length;
  out.practices = data.practices.map(key);
  out.reviewOnly = data.practices.filter(p => p.reviewOnly).map(key);
  out.excludedPractices = result.knowledge.filter(p => p.version && p.status === 'excluded').map(key);
  out.trace = result.knowledge.length;
  out.recommendations = questions.map((q,i) => {
    const rec = result.recommendations?.[i];
    if (group === 'C') return q.reason ? 'ai' : 'unknown';
    return rec?.kind === 'practice' ? key(rec.practice) : rec?.kind ?? 'unknown';
  });
  if (group === 'D') {
    const c = read(scope, 'C', id);
    const first = attempts[0];
    check(c.source.digest === source.digest && !!first.pin && raw[0] === nativeRead(join(c.dir, 'product-draft.md'), 'utf8') &&
      JSON.stringify(c.attempts[0].input) === JSON.stringify(first.input), 'paired C draft');
    const reviewC = c.attempts.find(a => a.input.stage === 'productReview');
    const reviewD = attempts.find(a => a.input.stage === 'productReview');
    out.sameInitialReview = JSON.stringify(reviewC?.input) === JSON.stringify(reviewD.input);
    const base = reviewC?.input.data ?? {};
    const next = reviewD.input.data;
    out.reviewDataDifferences = [...new Set([...Object.keys(base), ...Object.keys(next)])].filter(k => !equal(base[k], next[k]));
    if (out.sameInitialReview && !reviewC.failedValidation && reviewC.usage?.finish === 'stop' && !reviewC.usage.error) {
      check(!!reviewD.pin, 'eligible initial review not reused');
    }
  }
  return out;
}

for (const { id, text } of cases) {
  for (const group of ['C', 'D']) summary.cases.push(await audit(group, id, text));
}
summary.groups = {};
for (const group of ['C', 'D']) {
  const rows = summary.cases.filter(row => row.group === group);
  const done = rows.filter(row => row.state === 'complete');
  const requests = rows.flatMap(row => row.requests);
  const reviews = requests.filter(r => r.stage === 'productReview');
  const counts = names => Object.fromEntries([...new Set(names)].map(name => [name, names.filter(x => x === name).length]));
  summary.groups[group] = {
    completed: done.length, replayed: rows.filter(r => r.replayed).length,
    drafts: requests.filter(r => r.stage === 'productDraft').length,
    reviews: reviews.length, uniqueJson: reviews.filter(r => r.uniqueJson === true).length,
    rejected: requests.filter(r => r.validationFailed).length, retries: requests.filter(r => r.retry > 0).length,
    recovered: done.filter(r => r.validationFailures && r.retries).map(r => r.id),
    open: done.reduce((n,r) => n + r.open, 0), dispositions: counts(done.flatMap(r => r.routes).map(s => /^Q\d+$/u.test(s) ? 'asked' : s)),
    rawChoiceMismatches: done.filter(r => !r.rawChoicesExact).map(r => r.id),
    withTrace: done.filter(r => r.trace).length, questions: done.reduce((n,r) => n + r.questions, 0),
    recommendations: counts(done.flatMap(r => r.recommendations)),
    practiceIdsByCase: Object.fromEntries(done.filter(r => r.practices.length).map(r => [r.id, r.practices])),
    ...(group === 'D' && { changedInitialReview: done.filter(r => !r.sameInitialReview).map(r => r.id) }),
  };
}
summary.issues = summary.cases.filter(r => r.issues.length || r.state !== 'complete').map(({group,id,state,issues}) => ({group,id,state,issues}));
console.log(JSON.stringify(summary, null, 2));
if (summary.issues.length) process.exitCode = 1;
