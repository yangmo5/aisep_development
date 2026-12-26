import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { openCountArchive, openCountDraft, openCountReviews, pilotDraftSha256, pilotIds, readReceipt, requestProfile, sha256, successfulReply,
  transportFiles } from './candidate-evidence.mjs';

export function checkPilotDrafts(study, cases, productDraftPrompt, version, second) {
  const archive = join(study, openCountArchive);
  const sourceBytes = readFileSync(join(archive, 'source.json'));
  const summaryBytes = readFileSync(join(archive, 'summary.json'));
  const fingerprints = { sourceSha256: sha256(sourceBytes), summarySha256: sha256(summaryBytes) };
  const source = JSON.parse(sourceBytes);
  const summary = JSON.parse(summaryBytes);
  if (source.snapshot !== second.digest || source.production !== second.productionDigest ||
    source.script !== sha256(readFileSync(join(archive, 'run.mjs'))) ||
    summary.snapshot !== second.digest || summary.runner !== source.script || !equal(summary.ids, pilotIds) ||
    source.promptHashes?.draftPrompt !== pilotDraftSha256 ||
    !equal(source.request, requestProfile) || !equal(version.request, requestProfile)) {
    throw new Error('Open-count original request or source lock differs');
  }
  if (!equal(cases.map(({ id }) => id), pilotIds)) throw new Error('The review-only pilot requires the six archived development IDs');

  const sameClientAndMeter = transportFiles.every(file => second.production[file] && second.production[file] === version.production[file]);
  const historicalTransport = { endpoint: 'unknown', serverRevision: 'unknown', timeoutMs: 'unknown' };
  const hits = new Map();
  const fixtures = new Map();
  const reviewArchive = new Map();
  const checks = cases.map(({ id, text }) => {
    const receipt = readReceipt(study, openCountArchive, openCountDraft, id);
    const input = { stage: 'productDraft', instruction: source.prompts?.draftPrompt, data: { text }, retry: 0 };
    const expected = { ...input, instruction: productDraftPrompt };
    const hit = successfulReply(() => undefined, receipt, input);
    const archived = summary.cases.find(row => row.id === id)?.[openCountDraft];
    const [call] = archived?.calls ?? [];
    const total = receipt.result?.total;
    const intact = Boolean(hit && receipt.attempts.length === 1 && receipt.calls.length === 1 && !receipt.invalidUsageLines &&
      !receipt.stops.length && !receipt.failures.size && !receipt.pins.size && !receipt.result?.error &&
      total?.mode === 'live' && total.complete && total.calls === 1 && total.tokens === hit.proof.tokens &&
      total.knownTokens === hit.proof.tokens && call?.call === hit.proof.sourceCall && call.tokens === hit.proof.tokens &&
      call.inputSha256 === hit.proof.inputSha256 && archived.rawDraftSha256 === hit.proof.rawSha256 &&
      call.rawSha256 === hit.proof.rawSha256 &&
      source.cases.find(row => row.id === id)?.newDraftInput === hit.proof.inputSha256 &&
      source.promptHashes?.draftPrompt === sha256(hit.input.instruction));
    const sameRequest = intact && JSON.stringify(hit.input) === JSON.stringify(expected);
    if (sameRequest) fixtures.set(id, hit);
    if (sameRequest && sameClientAndMeter) hits.set(id, hit);
    const prior = openCountReviews.flatMap(group => {
      const record = readReceipt(study, openCountArchive, group, id);
      if (record.invalidUsageLines || record.unsettled.length || record.stops.length || record.result?.error ||
        !record.result?.total?.complete || record.result.total.calls !== record.calls.length) return [];
      return record.attempts.flatMap(({ input: archivedInput }) => {
        const review = successfulReply(() => undefined, record, archivedInput);
        const proof = summary.cases.find(row => row.id === id)?.[group]?.calls?.find(call => call.call === review?.proof.sourceCall);
        return review && proof?.inputSha256 === review.proof.inputSha256 && proof.rawSha256 === review.proof.rawSha256 &&
          proof.tokens === review.proof.tokens ? [review] : [];
      });
    });
    reviewArchive.set(id, prior);
    return { id, intact, sameRequest, tokens: intact ? hit.proof.tokens : null };
  });
  return { checks, sameClientAndMeter, historicalTransport, ...fingerprints, hits, fixtures, reviewArchive };
}
