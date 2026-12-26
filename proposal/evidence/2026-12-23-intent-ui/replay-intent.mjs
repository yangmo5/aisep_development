import { evidenceRoot, main, parseScope, readRaw, receiptReader, resolveReuse, sha256 } from './candidate-evidence.mjs';

export function replayReceipt(root, scope, group, id, selected, { allowHold = false } = {}) {
  const { split } = parseScope(scope);
  if (split === 'hold' && !allowHold) throw new Error('Explicit final evidence access is required');
  const read = receiptReader(root, { allowHold });
  const receipt = read(scope, group, id);
  const requests = receipt.attempts.filter(row => selected === undefined || row.num === selected).map(attempt => {
    const { num, input, usage, pin, failedValidation } = attempt;
    const reused = pin && resolveReuse(read, receipt, attempt);
    const raw = reused?.raw ?? readRaw(receipt, usage);
    return {
      num, stage: input.stage, retry: input.retry, failedValidation,
      kind: pin ? reused ? 'reused' : 'unverified reuse' : usage?.mode ?? 'no call evidence',
      ...(reused ? { source: reused.proof, usage: reused.usage } : { ...(pin && { claimedSource: pin }), usage }),
      ...(raw !== undefined && { rawSha256: sha256(raw) }),
      ...(selected !== undefined && { input, raw }),
    };
  });
  return { scope, group, id, requests, stops: receipt.stops, unsettled: receipt.unsettled, invalidUsageLines: receipt.invalidUsageLines };
}

if (main(import.meta.url)) {
  const args = process.argv.slice(2);
  const allowHold = args[0] === '--read-final';
  if (allowHold) args.shift();
  const [scope, group, id, num, ...extra] = args;
  if (!id || extra.length || num !== undefined && !/^[1-9]\d*$/u.test(num)) {
    throw new Error('replay-intent.mjs batch/split A|B|C|D id [input-number] or diagnosis/new-draft new-draft id [input-number]');
  }
  if (allowHold && scope !== 'candidate/hold') throw new Error('Final evidence is in candidate/hold');
  const replay = replayReceipt(evidenceRoot, scope, group, id, num === undefined ? undefined : Number(num), { allowHold });
  console.log(JSON.stringify(replay, null, 2));
  if (!replay.requests.length || replay.invalidUsageLines || replay.requests.some(row => !row.rawSha256)) process.exitCode = 1;
}
