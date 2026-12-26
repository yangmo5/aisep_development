import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { batchBudget, caseMeter } from './candidate-meter.mjs';
import { evidenceRoot, readCases, readJson, receiptReader, repo, writeJson } from './candidate-evidence.mjs';
import { evaluateIntake, loadProduction, runCase } from './candidate-run.mjs';
import { frozenCandidate, verifySnapshot } from './freeze-candidate.mjs';
import { loadProjectRuntime, projectTransport } from './candidate-runtime.mjs';
import { responseText } from '../../../code/kernel/gen/usage.mjs';

const scope = 'candidate/hold';
const holdDir = join(evidenceRoot, scope);
const recoveryDir = join(repo, 'tmp/intent-ui/hold-recovery-live');
const remainingTokens = 336036;

function safeChild(parent, child) {
  const target = join(parent, child);
  if (!target.startsWith(`${parent}\`) && !target.startsWith(`${parent}/`)) throw new Error('Recovery path escaped parent');
  return target;
}

function mergeTotal(previous, additional) {
  const bucket = (left, right) => ({
    calls: left.calls + right.calls,
    tokens: left.tokens + right.tokens,
    retries: left.retries + right.retries,
    ms: left.ms + right.ms,
    unknown: left.unknown + right.unknown,
    knownTokens: left.knownTokens + right.knownTokens,
  });
  const product = bucket(previous.product, additional.product);
  const binding = bucket(previous.binding, additional.binding);
  const knownTokens = product.knownTokens + binding.knownTokens;
  return {
    mode: 'live', limits: previous.limits,
    product, binding, calls: product.calls + binding.calls,
    tokens: knownTokens, knownTokens, complete: true,
  };
}

function readUsage(dir) {
  return readFileSync(join(dir, 'usage.jsonl'), 'utf8').trim().split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));
}

async function recoverC23({ manifest, backup, engine, runtime, budget, verify }) {
  const dir = safeChild(holdDir, 'C/23');
  const partial = safeChild(dir, 'partial-recovery');
  mkdirSync(partial, { recursive: true });
  const resultFile = safeChild(dir, 'result.json');
  const stopFile = safeChild(dir, 'meter-stop-2.json');
  if (existsSync(resultFile)) copyFileSync(resultFile, safeChild(partial, 'result.json'));
  if (existsSync(stopFile)) renameSync(stopFile, safeChild(partial, 'meter-stop-2.json'));

  const input = readJson(safeChild(dir, 'input-2.json'));
  const productDraft = readFileSync(safeChild(dir, 'product-draft.md'), 'utf8');
  const text = input.data.text;
  const liveDir = mkdtempSync(join(recoveryDir, 'c23-'));
  const meter = caseMeter({ dir: liveDir, id: '23', budget, runtime });
  const existingInput = readJson(safeChild(dir, 'input-2.json'));
  let nextInput = 2;
  const send = async request => {
    if (request.stage === 'productDraft') return productDraft;
    if (request.stage !== 'productReview') throw new Error('Unexpected C23 recovery stage');
    if (request.retry === 0) {
      if (JSON.stringify(request) !== JSON.stringify(existingInput)) throw new Error('C23 initial request changed');
    } else {
      nextInput++;
      writeJson(safeChild(dir, `input-${nextInput}.json`), request);
    }
    return meter.send(request);
  };

  let result;
  try {
    result = await evaluateIntake(engine, { group: 'C', text, dir, send });
  } catch (error) {
    if (!/^[A-Z][A-Z0-9_]+$/u.test(error.code ?? '')) throw error;
    result = { error: error.code, diagnostic: error.diagnostic ?? error.failure };
  }

  const newUsage = readUsage(liveDir).filter(row => row.event === 'call');
  const oldResult = readJson(safeChild(partial, 'result.json'));
  const total = mergeTotal(oldResult.total, meter.summary());
  const oldLines = readFileSync(safeChild(dir, 'usage.jsonl'), 'utf8');
  const offset = oldResult.total.calls;
  for (const row of newUsage) {
    const call = offset + row.call;
    const sourceRaw = safeChild(liveDir, row.output);
    const targetRaw = safeChild(dir, `raw/${String(call).padStart(2, '0')}.txt`);
    mkdirSync(safeChild(dir, 'raw'), { recursive: true });
    writeFileSync(targetRaw, readFileSync(sourceRaw), { flag: 'wx' });
    const start = { level: row.level, stage: row.stage, retry: row.retry, inputSha256: row.inputSha256, event: 'start', call };
    writeJson(safeChild(dir, `launch-${call}.json`), start);
    const mapped = { ...row, call, output: `raw/${String(call).padStart(2, '0')}.txt` };
    appendFileSync(safeChild(dir, 'usage.jsonl'), JSON.stringify(mapped) + '\n');
  }
  writeJson(resultFile, { ...result, shared: [], total });
  verify();
  rmSync(liveDir, { recursive: true, force: true });
  return { id: '23', result: result.error, calls: newUsage.length, total };
}

async function main() {
  if (existsSync(recoveryDir)) rmSync(recoveryDir, { recursive: true, force: true });
  mkdirSync(recoveryDir, { recursive: true });
  const { manifest, backup } = frozenCandidate('candidate');
  const engine = await loadProduction(backup);
  const baseline = await loadProduction(join(backup, 'baseline'));
  const runtime = await loadProjectRuntime(repo, backup, manifest.request.model);
  const verify = () => verifySnapshot(backup, evidenceRoot, manifest);
  const budget = batchBudget(6, remainingTokens);
  const base = { kind: 'candidate', digest: manifest.digest, productionDigest: manifest.productionDigest,
    request: manifest.request, transport: projectTransport, mode: runtime.mode, batch: `${scope}/recovery` };
  const results = [];
  results.push(await runCase({ study: evidenceRoot, scope, group: 'A', id: '24', text: readCases(evidenceRoot, 'hold', '24', { allowHold: true })[0].text,
    engine: baseline,
    runtime, budget, source: { ...base, engine: manifest.baseline.lockSha256 }, read: receiptReader(evidenceRoot, { allowHold: true }), verify }));
  results.push(await runCase({ study: evidenceRoot, scope, group: 'B', id: '24', text: readCases(evidenceRoot, 'hold', '24', { allowHold: true })[0].text,
    engine: baseline,
    runtime, budget, source: { ...base, engine: manifest.baseline.lockSha256 }, read: receiptReader(evidenceRoot, { allowHold: true }), verify }));
  results.push(await recoverC23({ manifest, backup, engine, runtime, budget, verify }));
  results.push(await runCase({ study: evidenceRoot, scope, group: 'C', id: '24', text: readCases(evidenceRoot, 'hold', '24', { allowHold: true })[0].text,
    engine, runtime, budget, source: { ...base, engine: manifest.productionDigest }, read: receiptReader(evidenceRoot, { allowHold: true }), verify }));
  const read = receiptReader(evidenceRoot, { allowHold: true });
  const text24 = readCases(evidenceRoot, 'hold', '24', { allowHold: true })[0].text;
  results.push(await runCase({ study: evidenceRoot, scope, group: 'D', id: '23', text: readCases(evidenceRoot, 'hold', '23', { allowHold: true })[0].text,
    engine, runtime, budget, source: { ...base, engine: manifest.productionDigest }, read, verify }));
  results.push(await runCase({ study: evidenceRoot, scope, group: 'D', id: '24', text: text24,
    engine, runtime, budget, source: { ...base, engine: manifest.productionDigest }, read, verify }));
  const finalBudget = budget.summary();
  const ledger = { schema: 'aisep-intent-hold-recovery/1', digest: manifest.digest, original: readJson(join(holdDir, 'hold-finished.json')),
    continuation: { caps: { maxCalls: 6, maxTokens: remainingTokens }, results, total: finalBudget },
    combined: { actualCalls: 35 + finalBudget.calls, knownTokens: 143964 + finalBudget.knownTokens, complete: !finalBudget.stopped },
    note: 'The original 35-call hold stopped at C23. This continuation sent only the six missing live requests and kept the original partial ledger under candidate/hold/C/23/partial-recovery.' };
  writeJson(join(evidenceRoot, 'hold-recovery.json'), ledger);
  console.log(JSON.stringify(ledger, null, 2));
}

await main();
