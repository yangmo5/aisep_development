import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { evidenceRoot, main, pilotDraftSha256, pilotIds, readCases, repo, requestProfile, sha256 } from './candidate-evidence.mjs';
import { frozenCandidate, verifySnapshot } from './freeze-candidate.mjs';
import { loadProjectRuntime, projectTransport } from './candidate-runtime.mjs';

const caps = Object.freeze({ maxCalls: 12, maxTokens: 480000 });

async function prepare(digest) {
  const { manifest, backup } = frozenCandidate('third');
  if (manifest.digest !== digest) throw new Error('Third frozen digest differs from the authorized batch');
  const verify = () => verifySnapshot(backup, evidenceRoot, manifest);
  const from = path => import(pathToFileURL(join(backup, path)).href);
  const harness = name => from(join(relative(repo, evidenceRoot), name));
  const { manifest: second } = frozenCandidate('second');
  const { loadProduction, pilotReviewMatrix, runBatch } = await harness('candidate-run.mjs');
  const { checkPilotDrafts } = await harness('candidate-drafts.mjs');
  const engine = await loadProduction();
  if (sha256(engine.productDraftPrompt) !== pilotDraftSha256) throw new Error('Frozen third draft prompt changed');
  const cases = readCases(evidenceRoot, 'dev', pilotIds.join(',')).map(({ id, text }) => ({ id, text }));
  const archive = checkPilotDrafts(evidenceRoot, cases, engine.productDraftPrompt, manifest, second);
  if (!archive.sameClientAndMeter || archive.fixtures.size !== pilotIds.length) throw new Error('Archived draft request or meter evidence differs');
  const reviews = await pilotReviewMatrix(engine, cases, archive);
  return { manifest, backup, verify, runBatch, engine, cases, archive, reviews };
}

if (main(import.meta.url)) {
  const [flag, digest, ...extra] = process.argv.slice(2);
  if (!['--check', '--execute-authorized-six'].includes(flag) || !/^[a-f0-9]{64}$/u.test(digest ?? '') || extra.length) {
    throw new Error('third-pilot.mjs --check|--execute-authorized-six THIRD_DIGEST');
  }
  const { manifest, backup, verify, runBatch, engine, cases, archive, reviews } = await prepare(digest);
  const fingerprints = { sourceSha256: archive.sourceSha256, summarySha256: archive.summarySha256,
    matchingPolicy: 'recorded-request-and-original-response', endpoint: 'unknown', serverRevision: 'unknown', timeoutMs: 'unknown' };
  const summary = { digest, ids: pilotIds, caps, archive: fingerprints, verifiedDrafts: archive.fixtures.size, reviews };
  if (flag === '--check') console.log(JSON.stringify(summary, null, 2));
  else {
    const out = join(evidenceRoot, 'third/dev');
    if (['sample-started.json', 'sample-finished.json'].some(file => existsSync(join(out, file))) ||
      cases.some(({ id }) => ['C', 'D'].some(group => existsSync(join(out, group, id))))) throw new Error('Existing six-case evidence');

    const runtime = await loadProjectRuntime(repo, backup, requestProfile.model);
    console.log(JSON.stringify({ event: 'authorized-six-start', digest, firstAttempts: reviews.reduce((sum, row) => sum + (row.sameReview ? 1 : 2), 0), caps }));
    const result = await runBatch({ study: evidenceRoot, kind: 'third', phase: 'sample',
      version: { ...manifest, transport: projectTransport }, cases, engines: { current: engine }, runtime, caps, verify,
      pilot: { hits: archive.fixtures, reviewArchive: archive.reviewArchive, fingerprints } });
    console.log(JSON.stringify(result, null, 2));
    if (!result.complete) process.exitCode = 1;
  }
}
