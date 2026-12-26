import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { here, historicalReview, ids, out, prepare, review, scope, study, tempDir, verifyFrozen } from './run.mjs';
import { knownCount, readJson, readRaw, receiptReader, requestProfile, sha256, writeJson } from '../../candidate-evidence.mjs';

const jsonEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const optional = path => existsSync(path) ? readJson(path) : null;
const fields = ['tokens', 'promptTokens', 'completionTokens', 'reasoningTokens', 'ms'];
const sum = (rows, field) => rows.every(row => knownCount(row[field])) ? rows.reduce((n, row) => n + row[field], 0) : null;
const tally = rows => ({ calls: rows.length, ...Object.fromEntries(fields.map(field => [field, sum(rows, field)])) });

async function audit(prepared) {
  const started = readJson(join(out, 'started.json'));
  const finished = optional(join(out, 'finished.json'));
  const temp = tempDir('audit-');
  const read = receiptReader(study);
  const issues = [];
  const cases = [];
  const firstPaid = new Set();
  const actual = [], reused = [];
  for (const fixture of prepared.fixtures) {
    const { id, draft, review: previous } = fixture;
    const receipt = read(scope, 'D', id);
    const check = (pass, detail) => { if (!pass) issues.push(`${id}: ${detail}`); };
    const saved = receipt.result;
    const rows = [];
    check(!receipt.invalidUsageLines && !receipt.conflictingPins.size, 'meter or reuse records');
    for (const row of receipt.attempts) {
      const { input, num } = row;
      const spec = prepared.requestSpec(input);
      if (num === 1) {
        check(jsonEqual(input, draft.input) && equal(row.pin, { num, ...draft.proof }) && !row.usage, 'draft reuse');
        continue;
      }
      check(input.stage === 'productReview' && input.retry === num - 2 && num <= 3, 'review attempt number');
      if (num === 2) check(jsonEqual(input, fixture.input) && jsonEqual(input.data, previous.input.data), 'first review wire input');
      const failure = optional(join(receipt.dir, `productReview-failure-${num - 1}.json`));
      let usage = row.usage;
      let raw;
      let pinned;
      const launch = receipt.starts.find(start => start.inputSha256 === sha256(JSON.stringify(input)));
      if (row.pin) {
        pinned = historicalReview(fixture, spec);
        check(Boolean(pinned) && equal(row.pin, { num, ...pinned?.proof }) && !launch, 'historical response');
        usage = pinned?.usage;
        raw = pinned?.raw;
        if (usage) reused.push(usage);
      } else if (launch) {
        check(!firstPaid.has(spec.fingerprint) && !fixture.history.has(spec.fingerprint), 'duplicate paid request');
        firstPaid.add(spec.fingerprint);
        check(!usage || launch.call === usage.call && usage.mode === 'live' && usage.model === requestProfile.model &&
          usage.reasoningEffort === requestProfile.effort && usage.maxTokens === requestProfile.maxTokens, 'transport and usage row');
        if (usage) actual.push(usage);
        raw = usage && readRaw(receipt, usage);
      } else check(!usage && (saved?.error || !saved), 'request without launch or reuse');
      if (failure) check(failure.previousOutput === raw, 'first rejected response');
      if (usage?.finish === 'stop' && !usage.error) check(typeof raw === 'string', 'raw response');
      const stats = usage ? Object.fromEntries(fields.map(field => [field, usage[field] ?? null])) : undefined;
      rows.push({ retry: input.retry, request: spec.fingerprint, paid: Boolean(launch), shared: pinned?.proof,
        bytes: typeof raw === 'string' ? Buffer.byteLength(raw) : undefined, rawSha256: raw === undefined ? undefined : sha256(raw),
        ...stats, finish: usage?.finish, transport: usage?.transport, status: usage?.status, error: usage?.error,
        validationFailure: Boolean(failure), answered: Boolean(usage), raw, usage });
    }
    const paid = rows.filter(row => row.paid);
    const logical = rows.filter(row => row.answered);
    check(paid.length === receipt.starts.length && receipt.calls.length === paid.filter(row => row.answered).length, 'meter cardinality');
    if (saved?.total) check(saved.total.calls === receipt.calls.length &&
      saved.total.knownTokens === receipt.calls.reduce((n, row) => n + (row.tokens ?? 0), 0), 'case tokens');
    if (saved && !saved.error) {
      const dir = join(temp, id);
      mkdirSync(dir);
      const result = await review(prepared, fixture, dir, input => {
        const row = rows[input.retry];
        if (row?.request !== prepared.requestSpec(input).fingerprint || !row.usage || row.raw === undefined) throw new Error('MISSING_REPLAY');
        return prepared.responseText({ content: row.raw, finishReason: row.usage.finish });
      });
      const { total, ...recorded } = saved;
      check(jsonEqual(result, recorded), 'frozen parser replay');
    }
    cases.push({ id, draftReuse: draft.proof, thirdReview: { ...tally([previous.usage]), reuseInD: Boolean(fixture.receipt.pins.get(2)),
      source: previous.proof, bytes: Buffer.byteLength(previous.raw), questions: fixture.receipt.result.decisions.length },
    conciseReview: { actual: tally(paid), logical: tally(logical), questions: saved?.decisions?.length, result: Boolean(saved && !saved.error) },
    validationFailures: rows.filter(row => row.validationFailure).length,
    recovered: rows.length === 2 && rows[0].validationFailure && Boolean(saved && !saved.error),
    error: saved?.error, unsettled: receipt.unsettled.length, attempts: rows.map(({ raw, usage, ...row }) => row) });
  }
  const unsettled = cases.reduce((n, row) => n + row.unsettled, 0);
  const actualTotals = tally(actual);
  if (started.digest !== prepared.digest || !equal(started.ids, ids) || !equal(started.caps, prepared.definition.caps)) issues.push('start record');
  if (finished && (finished.digest !== started.digest || finished.budget.calls !== firstPaid.size ||
    finished.budget.knownTokens !== actual.reduce((n, row) => n + (row.tokens ?? 0), 0))) issues.push('batch meter totals');
  const max = started.caps;
  if (firstPaid.size > max.maxCalls || actualTotals.tokens > max.maxTokens ||
    cases.flatMap(row => row.attempts).filter(row => row.paid && row.retry > 0).length > max.maxLiveRepairs) issues.push('budget');
  return { digest: prepared.digest, ids, request: requestProfile, caps: max, startedAt: started.startedAt,
    completedAt: finished?.completedAt, wallMs: finished ? Date.parse(finished.completedAt) - Date.parse(started.startedAt) : null,
    complete: Boolean(finished?.complete) && !issues.length && cases.every(row => row.conciseReview.result) && !unsettled,
    actual: { ...actualTotals, launched: firstPaid.size, tokens: unsettled ? null : actualTotals.tokens,
      knownTokens: actual.reduce((n, row) => n + (row.tokens ?? 0), 0), unsettled, failedCalls: actual.filter(row => row.error).length,
      repairs: actual.filter(row => row.retry > 0).length, truncations: actual.filter(row => row.finish === 'length').length },
    logicalReview: tally([...actual, ...reused]), reusedReview: tally(reused),
    reusedDraft: tally(prepared.fixtures.map(row => row.draft.usage)),
    thirdDLogicalReview: tally(prepared.fixtures.map(row => row.review.usage)),
    thirdDSoloBilledReview: tally(prepared.fixtures.filter(row => !row.receipt.pins.get(2)).map(row => row.review.usage)),
    currencyAmount: null, currencyEvidence: 'No supplier bill or cache-rate detail',
    validationFailures: cases.reduce((n, row) => n + row.validationFailures, 0), recovered: cases.filter(row => row.recovered).length,
    stopped: finished?.budget.stopped, fatal: finished?.fatal, cases, issues };
}

try {
  const [flag, digest, ...extra] = process.argv.slice(2);
  if (flag !== '--audit-offline' || !/^[a-f0-9]{64}$/u.test(digest ?? '') || extra.length) throw new Error('AUDIT_ARGUMENTS');
  const prepared = await prepare();
  verifyFrozen(prepared, digest);
  const result = await audit(prepared);
  const file = join(here, 'summary.json');
  if (result.completedAt && !existsSync(file)) writeJson(file, result);
  else if (existsSync(file) && !equal(readJson(file), JSON.parse(JSON.stringify(result)))) throw new Error('SUMMARY_CHANGED');
  console.log(JSON.stringify(result));
  if (!result.complete) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ code: error.code ?? 'AUDIT_FAILED' }));
  process.exitCode = 1;
}
