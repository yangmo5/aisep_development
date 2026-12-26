import fs, { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { caseDir, evidenceRoot, groups, main, pairedReply, pilotDraftSha256, pilotIds, readCases, readJson, receiptReader, repo,
  requestProfile, sha256, writeJson } from './candidate-evidence.mjs';
import { batchBudget, caseMeter, reservePhase } from './candidate-meter.mjs';
import { checkPilotDrafts } from './candidate-drafts.mjs';
import { captureCandidate, frozenCandidate, verifySnapshot } from './freeze-candidate.mjs';

const excludedKeys = /^(?:domain|must|avoid|gold|grading|criterion|criteria|rubric|answerkey)$/iu;
export const directPrompt = '请像一名有经验的软件产品专家一样回复这位用户。理解对方的目标、主要业务与约束，指出仍需由对方决定的重要问题；可以直接开始时给出清楚的业务方案。用用户的语言自由回答，不写代码。';

export function productionRequest(text, stage, instruction, data, retry = 0) {
  if (!['productDraft', 'productReview', 'advice'].includes(stage) || typeof instruction !== 'string' ||
    data?.text !== text || stage === 'productDraft' && (retry !== 0 || Object.keys(data).length !== 1)) {
    throw new Error(`Unexpected production request at ${stage}/${retry}`);
  }
  const input = { stage, instruction, data, retry };
  JSON.stringify(input, (key, value) => {
    if (excludedKeys.test(key)) throw new Error(`Offline grading key in production request: ${key}`);
    return value;
  });
  return input;
}

const inSource = (root, file) => import(pathToFileURL(join(root, file)).href);

export async function loadProduction(root = repo) {
  const { generateCandidate } = await inSource(root, 'code/kernel/gen/pipeline.mjs');
  const { productReviewContext, adviseQuestions } = await inSource(root, 'code/agent-v1/server/knowledge/decision-guidance.mjs');
  const { productDraftPrompt } = await inSource(root, 'code/kernel/gen/product-review.mjs');
  return { generateCandidate, productReviewContext, adviseQuestions, productDraftPrompt };
}

// The first experiment used the production intake through the contract handoff.
export async function evaluateIntake(engine, { group, text, dir, send }) {
  const ask = (stage, instruction, data, retry = 0) => {
    if (stage === 'contract') throw Object.assign(new Error('Intake complete'), { code: 'HANDOFF' });
    return send(productionRequest(text, stage, instruction, data, retry));
  };
  const reviewContext = (...args) => {
    const context = engine.productReviewContext(...args);
    if (group === 'B' || group === 'D') return context;
    return { checks: context.checks, practices: [], trace: context.trace?.filter(entry => !entry.version) };
  };
  let result;
  try {
    result = await engine.generateCandidate({ ask, text, dir, designReview: true, reviewContext });
  } catch (error) {
    if (error.code !== 'HANDOFF') throw error;
    result = { ...readJson(join(dir, 'intake.json')), productDraft: readFileSync(join(dir, 'product-draft.md'), 'utf8') };
  }
  if ((group === 'B' || group === 'D') && result.decisions?.length) {
    const questions = result.decisions.map(({ text, reason, options }, i) => ({
      id: `q${i}`, text, required: true,
      options: options.map((value, j) => ({ id: `o${j}`, label: value, text: value })),
      recommendation: { kind: 'ai', optionId: 'o0', reason },
    }));
    result.recommendations = (await engine.adviseQuestions(questions, result.decisions, text, ask, result.brief))
      .map(question => question.recommendation);
  }
  return result;
}

export function executionArgs(args) {
  const [flag, phase, digest, calls, tokens, ...extra] = args;
  const final = flag === '--execute-final' && phase === 'hold';
  const third = flag === '--execute-third' && phase === 'remaining';
  if ((!final && !third) || !/^[a-f0-9]{64}$/u.test(digest ?? '') ||
    !/^\d+$/u.test(calls ?? '') || !/^\d+$/u.test(tokens ?? '') || extra.length) {
    throw new Error('Use --check-third, --execute-third remaining DIGEST MAX_CALLS MAX_TOKENS, or --execute-final hold DIGEST MAX_CALLS MAX_TOKENS');
  }
  const maxCalls = Number(calls);
  const maxTokens = Number(tokens);
  batchBudget(maxCalls, maxTokens);
  if (third && maxCalls > 32) throw new Error('The third development continuation allows at most 32 real requests');
  return { phase, digest, maxCalls, maxTokens, kind: final ? 'candidate' : 'third' };
}

function secureOutput(study, scope, selectedGroups) {
  if (realpathSync(study) !== study) throw new Error('Redirected evidence directory');
  const [kind, split] = scope.split('/');
  const dir = join(study, kind, split);
  for (const path of [join(study, kind), dir, ...selectedGroups.map(group => join(dir, group))]) {
    if (existsSync(path) && realpathSync(path) !== path) throw new Error('Redirected batch directory');
  }
  return dir;
}

function requireCompletedSample(out, version) {
  const sample = readJson(join(out, 'sample-finished.json'));
  if (sample.digest !== version.digest || !sample.complete || sample.cases.length !== pilotIds.length * 2 ||
    pilotIds.some(id => !['C', 'D'].every(group => sample.cases.some(row => row.id === id && row.group === group)))) {
    throw new Error('Complete the paired six-case sample with the same frozen candidate first');
  }
}

export async function runCase({ study, scope, group, id, text, engine, runtime, budget, source, read, draftHit, reviewHits = [], verify }) {
  verify();
  const dir = caseDir(study, scope, group, id);
  mkdirSync(dir);
  writeJson(join(dir, 'source.json'), source);
  const meter = caseMeter({ dir, id, budget, runtime });
  const c = group === 'D' ? read(scope, 'C', id) : undefined;
  const draftInput = productionRequest(text, 'productDraft', engine.productDraftPrompt, { text });
  const cDraft = c && pairedReply(read, c, draftInput);
  const acceptedDraft = cDraft?.usage.finish === 'stop' && cDraft.raw.trim() &&
    existsSync(join(c.dir, 'product-draft.md')) && readFileSync(join(c.dir, 'product-draft.md'), 'utf8') === cDraft.raw;
  const shared = [];
  let num = 0;
  async function send(input) {
    verify();
    const serial = JSON.stringify(input);
    if (runtime.isPrivate(serial)) throw budget.stop('PRIVATE_INPUT');
    writeJson(join(dir, `input-${++num}.json`), input);
    const sharedReply = c ? pairedReply(read, c, input) : draftHit;
    const hit = input.stage === 'productDraft' ? sharedReply : (c && sharedReply) ??
      reviewHits.find(review => JSON.stringify(review.input) === serial);
    if (hit) {
      if (JSON.stringify(hit.input) !== serial) throw budget.stop('ARCHIVED_REQUEST_CHANGED');
      const proof = { num, ...hit.proof };
      writeJson(join(dir, `reuse-${num}.json`), proof);
      shared.push(proof);
      return runtime.responseText({ content: hit.raw, finishReason: hit.usage.finish });
    }
    if ((c || draftHit) && input.stage === 'productDraft') throw budget.stop('C_DRAFT_UNAVAILABLE');
    return meter.send(input);
  }

  let result;
  try {
    if (c && !acceptedDraft) result = { error: 'C_DRAFT_UNAVAILABLE', skipped: true };
    else if (group === 'A') {
      const natural = await send(productionRequest(text, 'productDraft', directPrompt, { text }));
      result = natural?.trim() ? { natural } : { error: 'PRODUCT_DRAFT_INVALID' };
    } else result = await evaluateIntake(engine, { group, text, dir, send });
  } catch (error) {
    if (!/^[A-Z][A-Z0-9_]+$/u.test(error.code ?? '') || error.syscall || error.code.startsWith('ERR_')) throw error;
    result = { error: error.code, diagnostic: error.diagnostic ?? error.failure };
  }
  verify();
  const total = meter.summary();
  writeJson(join(dir, 'result.json'), { ...result, shared, total });
  return { group, id, error: result.error, skipped: result.skipped, calls: total.calls, reused: shared.length };
}

export async function runBatch({ study, kind, phase, version, cases, engines, runtime, caps, verify, pilot }) {
  const final = kind === 'candidate' && phase === 'hold';
  if ((!final && (kind !== 'third' || !['sample', 'remaining'].includes(phase))) ||
    !cases.length || final && runtime.mode !== 'live') throw new Error('Invalid experiment batch');
  if (phase === 'sample' && (!pilot || !cases.every(({ id }) => pilot.hits.has(id)))) {
    throw new Error('Review-only pilot requires verified original drafts for every selected case');
  }
  const scope = final ? 'candidate/hold' : 'third/dev';
  const selectedGroups = final ? groups : ['C', 'D'];
  const out = secureOutput(study, scope, selectedGroups);
  const started = join(out, `${phase}-started.json`);
  const finished = join(out, `${phase}-finished.json`);
  if (existsSync(started) || existsSync(finished) || cases.some(({ id }) => selectedGroups.some(group => existsSync(caseDir(study, scope, group, id))))) {
    throw new Error('Batch already started or case evidence already exists');
  }
  if (phase === 'remaining') requireCompletedSample(out, version);
  const budget = batchBudget(caps.maxCalls, caps.maxTokens);
  const source = { kind, digest: version.digest, productionDigest: version.productionDigest, request: version.request,
    transport: version.transport, mode: runtime.mode, batch: `${scope}/${phase}`,
    ...(pilot && { archive: pilot.fingerprints }) };
  reservePhase(out, phase, source, caps);
  for (const group of selectedGroups) mkdirSync(join(out, group), { recursive: true });
  secureOutput(study, scope, selectedGroups);
  const read = receiptReader(study, { allowHold: final });
  const results = [];
  for (const { id, text } of cases) {
    for (const group of selectedGroups) {
      if (budget.summary().stopped) break;
      const engine = engines[group === 'A' || group === 'B' ? 'baseline' : 'current'];
      results.push(await runCase({ study, scope, id, text, group, engine, runtime, budget, source: {
        ...source, engine: group === 'A' || group === 'B' ? version.baseline.lockSha256 : version.productionDigest,
      }, read, verify, draftHit: group === 'C' ? pilot?.hits.get(id) : undefined,
      reviewHits: pilot?.reviewArchive?.get(id) }));
    }
    if (budget.summary().stopped) break;
  }
  const total = budget.summary();
  const summary = { ...source, completedAt: new Date().toISOString(), complete: !total.stopped &&
    results.length === cases.length * selectedGroups.length, cases: results, total };
  writeJson(finished, summary);
  return summary;
}

async function runAuthorized(options) {
  const { kind, phase, digest, maxCalls, maxTokens } = options;
  const { manifest: version, backup } = frozenCandidate(kind);
  if (digest !== version.digest) throw new Error('Execution requires the exact frozen runner digest');
  const final = kind === 'candidate' && phase === 'hold';
  if (!equal(version.request, requestProfile) || final && !version.baseline) throw new Error('Frozen request conditions changed');
  const study = evidenceRoot;
  const split = final ? 'hold' : 'dev';
  const scope = `${kind}/${split}`;
  const selectedGroups = final ? groups : ['C', 'D'];
  const out = secureOutput(study, scope, selectedGroups);
  if (existsSync(join(out, `${phase}-started.json`)) || existsSync(join(out, `${phase}-finished.json`))) throw new Error('Batch already started');
  if (phase === 'remaining') requireCompletedSample(out, version);
  const cases = readCases(study, split, 'all', { allowHold: final })
    .filter(({ id }) => final || !pilotIds.includes(id)).map(({ id, text }) => ({ id, text }));
  if (cases.some(({ id }) => selectedGroups.some(group => existsSync(caseDir(study, scope, group, id))))) {
    throw new Error('Case evidence already exists');
  }
  const harness = relative(repo, evidenceRoot);
  const frozen = await inSource(backup, join(harness, 'candidate-run.mjs'));
  const modelRoot = final ? join(backup, 'baseline') : backup;
  const engines = { current: await frozen.loadProduction(), ...(final && { baseline: await frozen.loadProduction(modelRoot) }) };
  // The final freeze pins the adapter as well. The older third freeze predates it.
  const { loadProjectRuntime, projectTransport } = await inSource(final ? backup : repo, join(harness, 'candidate-runtime.mjs'));
  const runtime = await loadProjectRuntime(repo, modelRoot, version.request.model);
  const verify = () => verifySnapshot(backup, study, version);
  return frozen.runBatch({ study, kind, phase, version: { ...version, transport: projectTransport },
    cases, engines, runtime, caps: { maxCalls, maxTokens }, verify });
}

export async function pilotReviewMatrix(engine, cases, pilot) {
  const saved = fs.writeFileSync;
  const end = new Error('Captured one review');
  const matrix = [];
  const dir = join(repo, 'tmp/intent-ui/virtual-pilot');
  // Exercise the real frozen intake until its first review request. Its draft
  // checkpoint is virtual and no meter or transport is constructed.
  fs.writeFileSync = file => {
    if (file !== join(dir, 'product-draft.md')) throw new Error('Unexpected write in offline review preflight');
  };
  syncBuiltinESMExports();
  try {
    for (const { id, text } of cases) {
      const fixture = pilot.fixtures.get(id);
      if (!fixture) continue;
      const input = {};
      for (const group of ['C', 'D']) {
        try {
          await evaluateIntake(engine, { group, text, dir, send(request) {
            if (request.stage === 'productDraft' && equal(request, fixture.input)) return fixture.raw;
            if (request.stage !== 'productReview' || request.retry !== 0) throw new Error('Unexpected review preflight request');
            input[group] = request;
            throw end;
          } });
          throw new Error('Missing product review in pilot preflight');
        } catch (error) {
          if (error !== end) throw error;
        }
      }
      const keys = [...new Set([...Object.keys(input.C.data), ...Object.keys(input.D.data)])];
      const prior = pilot.reviewArchive.get(id);
      matrix.push({ id, sameReview: JSON.stringify(input.C) === JSON.stringify(input.D),
        changedDataKeys: keys.filter(key => !equal(input.C.data[key], input.D.data[key])),
        exactArchivedReview: Object.fromEntries(['C', 'D'].map(group => [group,
          prior.find(review => JSON.stringify(review.input) === JSON.stringify(input[group]))?.proof.group ?? null])) });
    }
  } finally {
    fs.writeFileSync = saved;
    syncBuiltinESMExports();
  }
  return matrix;
}

if (main(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === '--check-third' && (args.length === 1 || args.length === 2 && args[1] === '--frozen')) {
    const frozen = args.includes('--frozen') ? frozenCandidate('third') : captureCandidate('third');
    const { manifest, backup } = frozen;
    const { manifest: second } = frozenCandidate('second');
    const engine = await loadProduction(backup ?? repo);
    const cases = readCases(evidenceRoot, 'dev', pilotIds.join(','));
    const pilot = checkPilotDrafts(evidenceRoot, cases, engine.productDraftPrompt, manifest, second);
    const { hits, fixtures, reviewArchive, ...preview } = pilot;
    const promptSha256 = sha256(engine.productDraftPrompt);
    console.log(JSON.stringify({ digest: manifest.digest, promptSha256, targetMatches: promptSha256 === pilotDraftSha256,
      ...preview, reviews: await pilotReviewMatrix(engine, cases, pilot), reusable: hits.size }, null, 2));
  } else {
    const result = await runAuthorized(executionArgs(args));
    console.log(JSON.stringify(result, null, 2));
    if (!result.complete) process.exitCode = 1;
  }
}
