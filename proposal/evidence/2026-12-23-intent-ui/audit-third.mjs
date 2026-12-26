import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { evidenceRoot, knownCount, main, pilotIds, readCases, readJson, readRaw, receiptReader, requestProfile,
  resolveReuse, sha256 } from './candidate-evidence.mjs';
import { requestSpec } from './candidate-meter.mjs';
import { summarizeScope } from './summarize-intent.mjs';

const scope = 'third/dev';
const groups = ['C', 'D'];
const stages = ['productDraft', 'productReview', 'advice'];

function inspect(read, receipt, digest, phase, issues) {
  const label = `${receipt.group}/${receipt.id}`;
  if (receipt.source && (receipt.source.digest !== digest || receipt.source.batch !== `${scope}/${phase}` ||
    !equal(receipt.source.request, requestProfile) || receipt.source.mode !== 'live')) issues.push(`${label} source`);
  const attempts = receipt.attempts.map(attempt => {
    const { input, pin, failedValidation } = attempt;
    const { stage, retry } = input;
    const inputSha256 = sha256(JSON.stringify(input));
    const { fingerprint: requestSha256 } = requestSpec(input);
    const launch = receipt.starts.find(entry => entry.stage === stage && entry.retry === retry && entry.inputSha256 === inputSha256);
    const reused = pin && resolveReuse(read, receipt, attempt);
    const usage = reused?.usage ?? attempt.usage;
    if (!stages.includes(stage) || pin && !reused || !pin && usage && (!launch || launch.call !== usage.call) || pin && launch ||
      usage && (usage.mode !== 'live' || usage.model !== requestProfile.model || usage.reasoningEffort !== requestProfile.effort ||
        usage.maxTokens !== requestProfile.maxTokens)) issues.push(`${label} ${stage}/${retry}`);
    const raw = reused?.raw ?? (usage && readRaw(receipt, usage));
    return { stage, retry, requestSha256, launched: Boolean(launch), call: !pin ? usage?.call : undefined,
      reusedFrom: reused ? { scope: reused.proof.scope, group: reused.proof.group, id: reused.proof.id, call: reused.proof.sourceCall } : undefined,
      tokens: usage?.tokens, ms: usage?.ms, finish: usage?.finish, error: usage?.error, status: usage?.status,
      transport: usage?.transport, responseFailure: usage?.responseFailure,
      rawSha256: typeof raw === 'string' ? sha256(raw) : undefined, failedValidation };
  });
  if (receipt.starts.length !== attempts.filter(attempt => attempt.launched).length ||
    receipt.calls.length !== attempts.filter(attempt => attempt.call).length) issues.push(`${label} unmatched launch or usage`);
  const error = receipt.result?.error ?? receipt.result?.total?.stopped;
  const recovered = attempts.filter(attempt => attempt.retry > 0 && attempt.rawSha256 && !attempt.failedValidation &&
    attempt.finish === 'stop' && !attempt.error && attempts.some(previous => previous.stage === attempt.stage &&
      previous.retry < attempt.retry && (previous.failedValidation || previous.finish && previous.finish !== 'stop')));
  return { id: receipt.id, group: receipt.group, finished: Boolean(receipt.result), error, skipped: receipt.result?.skipped,
    questions: receipt.result?.decisions?.length, validationFailures: [...receipt.failures],
    recovered: recovered.map(({ stage, retry, reusedFrom }) => ({ stage, retry, reused: Boolean(reusedFrom) })),
    unsettled: receipt.unsettled.length, attempts };
}

export function auditThird(root, phase) {
  if (!['sample', 'remaining'].includes(phase)) throw new Error('Select sample or remaining');
  const out = join(root, scope);
  const started = readJson(join(out, `${phase}-started.json`));
  const endPath = join(out, `${phase}-finished.json`);
  const ended = existsSync(endPath) ? readJson(endPath) : null;
  const ids = readCases(root, 'dev').map(({ id }) => id).filter(id => pilotIds.includes(id) === (phase === 'sample'));
  const read = receiptReader(root);
  const issues = [];
  const cases = ids.flatMap(id => groups.map(group => inspect(read, read(scope, group, id), started.digest, phase, issues)));
  const { groups: grouped } = summarizeScope(root, scope, groups, ids.join(','), { read });
  const startedAttempts = cases.flatMap(row => row.attempts.filter(attempt => attempt.launched));
  const allCharges = phase === 'sample' ? startedAttempts : [
    ...pilotIds.flatMap(id => groups.flatMap(group => inspect(read, read(scope, group, id), started.digest, 'sample', issues)
      .attempts.filter(attempt => attempt.launched))), ...startedAttempts,
  ];
  const uniqueCharges = new Set(allCharges.map(attempt => attempt.requestSha256)).size;
  const actual = groups.map(group => grouped[group].actual);
  const sum = (field, rows = actual) => rows.every(row => knownCount(row[field])) ? rows.reduce((n, row) => n + row[field], 0) : null;
  if (uniqueCharges !== allCharges.length) issues.push('duplicate real request');
  if (startedAttempts.length > started.maxCalls) issues.push('call cap exceeded');
  if (sum('knownTokens') > started.maxTokens) issues.push('observed token cap exceeded');
  if (ended && (ended.digest !== started.digest || ended.total.calls !== startedAttempts.length ||
    ended.total.knownTokens !== sum('knownTokens'))) issues.push('batch total differs from per-request evidence');
  for (const group of groups) {
    const tally = grouped[group];
    if (tally.invalidUsageLines || tally.meterMismatches.length || tally.actualWithoutInputEvidence || tally.unverifiedReuses ||
      tally.actual.unverifiedOutcomes) {
      issues.push(`${group} accounting evidence`);
    }
  }
  return { phase, digest: started.digest, startedAt: started.startedAt, completedAt: ended?.completedAt,
    wallMs: ended ? Date.parse(ended.completedAt) - Date.parse(started.startedAt) : null, complete: ended?.complete ?? false,
    caps: { maxCalls: started.maxCalls, maxTokens: started.maxTokens }, realRequests: startedAttempts.length,
    distinctAcrossPhases: uniqueCharges, duplicateRealRequests: allCharges.length - uniqueCharges, stopped: ended?.total.stopped,
    actual: { calls: sum('calls'), tokens: cases.some(row => row.unsettled) ? null : sum('tokens'), knownTokens: sum('knownTokens'),
      promptTokens: sum('promptTokens'), completionTokens: sum('completionTokens'), reasoningTokens: sum('reasoningTokens'),
      summedMs: sum('knownMs'), failedCalls: sum('failedCalls'), retries: sum('retries'), unsettled: sum('unsettledLaunches', Object.values(grouped)) },
    logical: { calls: sum('calls', groups.map(group => grouped[group].logical)), tokens: sum('tokens', groups.map(group => grouped[group].logical)) },
    recovery: { real: cases.flatMap(row => row.recovered).filter(repair => !repair.reused).length,
      logical: cases.flatMap(row => row.recovered).length },
    currencyAmount: null, groups: grouped, cases, issues };
}

if (main(import.meta.url)) {
  const [phase, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('audit-third.mjs sample|remaining');
  const audited = auditThird(evidenceRoot, phase);
  console.log(JSON.stringify(audited, null, 2));
  if (audited.issues.length) process.exitCode = 1;
}
