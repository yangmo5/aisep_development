import { draftArchive, evidenceRoot, groups, knownCount, main, openCountArchive, openCountDraft, parseScope, pilotIds,
  readCases, readRaw, receiptReader, resolveReuse } from './candidate-evidence.mjs';

function accounting(read, receipt) {
  const byCall = new Map(receipt.attempts.filter(row => row.usage).map(row => [row.usage, row]));
  const actual = receipt.calls.filter(row => row.mode === 'live').map(row => {
    const attempt = byCall.get(row);
    const raw = readRaw(receipt, row);
    const validationFailed = attempt?.failedValidation ?? receipt.failures.has(`${row.stage}/${row.retry}`);
    return { ...row, validationFailed, matched: Boolean(attempt),
      failed: Boolean(row.error || row.finish && row.finish !== 'stop' || validationFailed || typeof raw === 'string' && !raw.trim()),
      unverifiedOutcome: !row.error && !validationFailed && (!row.finish || row.finish === 'stop' && raw === undefined) };
  });
  const reused = [];
  const simulatedReuses = [];
  const missing = [];
  for (const attempt of receipt.attempts) {
    const { input, pin, usage, failedValidation } = attempt;
    const { stage, retry } = input;
    if (pin) {
      const hit = resolveReuse(read, receipt, attempt);
      if (hit) {
        const list = receipt.source?.mode === 'simulated' || hit.usage.mode === 'simulated' ? simulatedReuses : reused;
        list.push({ ...hit.usage, stage, retry, failed: failedValidation || hit.usage.finish !== 'stop', validationFailed: failedValidation });
      }
      else missing.push({ stage, unverifiedReuse: true });
    } else if (!usage) {
      const stopped = receipt.stops.some(row => row.stage === stage && row.retry === retry);
      if (!stopped) missing.push({ stage });
    }
  }
  const inputNums = new Set(receipt.attempts.map(row => row.num));
  for (const [num, pin] of receipt.pins) {
    if (!inputNums.has(num)) missing.push({ stage: pin.stage, unverifiedReuse: true });
  }
  const simulated = receipt.calls.filter(row => row.mode === 'simulated');
  const unknownMode = receipt.calls.filter(row => row.mode !== 'live' && row.mode !== 'simulated');
  const recordedCalls = receipt.result?.total;
  const meterMismatch = recordedCalls?.mode === 'live' && (recordedCalls.calls !== actual.length ||
    recordedCalls.knownTokens !== actual.reduce((sum, row) => sum + (knownCount(row.tokens) ? row.tokens : 0), 0));
  return { ...receipt, actual, reused, missing, simulated, simulatedReuses, unknownMode, meterMismatch };
}

function counts(rows) {
  const reported = rows.filter(row => knownCount(row.tokens));
  const knownTokens = reported.reduce((sum, row) => sum + row.tokens, 0);
  const sum = field => rows.every(row => knownCount(row[field])) ? rows.reduce((total, row) => total + row[field], 0) : null;
  return {
    calls: rows.length, tokens: reported.length === rows.length ? knownTokens : null, knownTokens,
    promptTokens: sum('promptTokens'), completionTokens: sum('completionTokens'), reasoningTokens: sum('reasoningTokens'),
    unknownTokenCalls: rows.length - reported.length,
    retries: rows.filter(row => row.retry > 0).length,
    failedCalls: rows.filter(row => row.failed).length,
    validationFailures: rows.filter(row => row.validationFailed).length,
    unverifiedOutcomes: rows.filter(row => row.unverifiedOutcome).length,
  };
}

function summarize(rows) {
  const measurements = Object.fromEntries(['actual', 'reused', 'stops', 'missing', 'simulated', 'simulatedReuses', 'unknownMode', 'unsettled']
    .map(key => [key, rows.flatMap(row => row[key])]));
  function bucket({ actual, reused, stops, missing, simulated, simulatedReuses, unknownMode, unsettled }) {
    return {
      actual: { ...counts(actual), knownMs: actual.reduce((sum, row) => sum + (knownCount(row.ms) ? row.ms : 0), 0) },
      logical: counts([...actual, ...reused]), reused: counts(reused),
      meterStops: stops.length,
      actualWithoutInputEvidence: actual.filter(row => !row.matched).length,
      inputsWithoutCallEvidence: missing.length,
      unverifiedReuses: missing.filter(row => row.unverifiedReuse).length,
      simulatedCalls: simulated.length,
      simulatedReuses: simulatedReuses.length,
      unsettledLaunches: unsettled.length,
      unknownModeCalls: unknownMode.length,
    };
  }
  const stages = [...new Set(Object.values(measurements).flat().map(row => row.stage ?? 'unknown'))].sort();
  return {
    cases: {
      selected: rows.length,
      successful: rows.filter(row => row.result && row.result.total?.mode !== 'simulated' && !row.result.error && !row.result.total?.stopped).length,
      failed: rows.flatMap(({ id, result }) => result?.error || result?.total?.stopped
        ? [{ id, error: result.error ?? result.total.stopped }] : []),
      pending: rows.filter(row => !row.result).map(row => row.id),
      simulated: rows.filter(row => row.result?.total?.mode === 'simulated').map(row => row.id),
    },
    sourceDigests: [...new Set(rows.flatMap(row => row.source?.digest ? [row.source.digest] : []))],
    invalidUsageLines: rows.reduce((sum, row) => sum + row.invalidUsageLines, 0),
    meterMismatches: rows.filter(row => row.meterMismatch).map(row => row.id),
    ...bucket(measurements),
    byStage: Object.fromEntries(stages.map(stage => [stage, bucket(Object.fromEntries(Object.entries(measurements)
      .map(([key, list]) => [key, list.filter(row => (row.stage ?? 'unknown') === stage)])))])),
  };
}

export function summarizeScope(root, scope, selected = groups, selection = 'all',
  { allowHold = false, read = receiptReader(root, { allowHold }) } = {}) {
  const { split } = parseScope(scope);
  const ids = scope === openCountArchive && selection === 'all' ? pilotIds.join(',') : selection;
  const cases = readCases(root, split, ids, { allowHold });
  return { scope, ids: cases.map(row => row.id), groups: Object.fromEntries(selected.map(group =>
    [group, summarize(cases.map(({ id }) => accounting(read, read(scope, group, id))))])) };
}

if (main(import.meta.url)) {
  const args = process.argv.slice(2);
  const allowHold = args[0] === '--read-final';
  if (allowHold) args.shift();
  const [scopes, groupArg, selection = 'all', ...extra] = args;
  if (!scopes || extra.length) throw new Error('summarize-intent.mjs batch/split[,batch/split] [A,B,C,D] [01,02,...]');
  if (allowHold && scopes !== 'candidate/hold') throw new Error('Final evidence is in candidate/hold');
  const batches = scopes.split(',').map(scope => {
    const allowed = scope === draftArchive ? ['new-draft'] : scope === openCountArchive ? [openCountDraft] : groups;
    const selected = groupArg ? [...new Set(groupArg.split(','))] : allowed;
    if (selected.some(group => !allowed.includes(group))) throw new Error(`Unknown group for ${scope}`);
    return summarizeScope(evidenceRoot, scope, selected, selection, { allowHold });
  });
  console.log(JSON.stringify({
    counting: 'Actual counts live usage.jsonl calls. Logical adds verified reuse of original successful calls. Retries count attempts with retry > 0. Provider tokens are recorded totals. Meter stops and gaps in evidence are reported separately.',
    batches,
  }, null, 2));
}
