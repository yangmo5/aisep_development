import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { generateContract, generateUi } from '../gen/pipeline.mjs';
import { verificationSummary } from '../gen/expectation.mjs';
import { createMeter } from '../gen/usage.mjs';
import { bind } from './bind.mjs';
import { verify } from './checks.mjs';
import { beginChange } from './change-checks.mjs';
import { desktop } from './browser.mjs';
import { validateUi } from '../ui-check.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const suites = new Map([
  ['board', [...read('./board/levels.json'), read('./board/L3.json')]],
  ['repair', read('./repair/levels.json')],
  ['signup', read('./signup/levels.json')],
]);
const save = (dir, summary) => writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
const fail = code => { throw Object.assign(new Error(code), { code }); };
function empty(out) {
  mkdirSync(out, { recursive: true });
  if (readdirSync(out).length) throw new Error('Output directory must be empty');
}
function difference(after, before) {
  return Object.fromEntries(Object.keys(after).map(key => [key, after[key] === null ? null : after[key] - before[key]]));
}

export async function runLadder({ out, suite = 'board', to = 'L2', client, smoke = desktop, inspect = validateUi }) {
  const frozen = suites.get(suite);
  if (!frozen?.some(l => l.id === to)) throw new Error('Expected board L0–L3, repair L0–L1 or signup L0–L1');
  if (!client && (smoke !== desktop || inspect !== validateUi)) throw new Error('A live run requires desktop validation');
  empty(out);
  const meter = createMeter(out, client);
  const report = { suite, to, mode: meter.summary().mode, highest: null, levels: [], interventions: 0 };
  let previous, prior;
  for (const level of frozen) {
    const start = performance.now(), before = meter.summary();
    const dir = join(out, level.id);
    mkdirSync(dir);
    const detail = { id: level.id, passed: false, questions: 0, contractAccepted: null,
      checks: { passed: 0, total: level.checks.length } };
    report.levels.push(detail);
    const ask = meter.forLevel(level.id);
    try {
      const change = level.checks.some(step => step.preview) ? beginChange({ dir, level, prior }) : undefined;
      if (change) detail.checks = change.initial;
      const generated = await generateContract({ dir, ask, text: level.say, previous, sources:prior?.verification?.sources, selection: change?.selection,
        answer: questions => { detail.questions = questions.length; return level.answer; } });
      const { contract, extern, externDir, decisions, attempts } = generated;
      detail.contractAttempts = attempts;
      detail.verification = verificationSummary(generated.verification);
      detail.contractAccepted = true;
      if (contract.gaps.length) fail('GAPS');
      if (level.topics?.length && !decisions.length) fail('MISSING_QUESTION');
      const ui = await generateUi({ dir, ask, contract, externDir, inspect, previous: change && prior });
      detail.uiAttempts = ui.attempts;
      const binding = await bind({ dir, ask, level, contract, externDir, decisions, controls: ui.controls });
      const context = { dir, level, contract, verification:generated.verification, extern, externDir, binding, uiFile: ui.uiFile, html: ui.html, saved: new Map() };
      detail.checks = change ? change.verify(context) : verify(context);
      if (change && detail.checks.passed !== detail.checks.total) fail('CHECK_FAILED');
      if (change) context.trial = change.trial;
      try { detail.browser = await smoke(context); }
      catch (e) { detail.browser = { passed: false, reason: String(e).slice(0, 600) }; }
      if (detail.checks.passed !== detail.checks.total) fail('CHECK_FAILED');
      if (!detail.browser.passed) fail('BROWSER_FAILED');
      detail.passed = true;
      report.highest = level.id;
      previous = { contract, extern };
      prior = context;
    } catch (e) {
      if (e.checks) detail.checks = e.checks;
      detail.error = e.code ?? 'RUN_ERROR';
      if (e.code === 'CONTRACT_INVALID' || e.failedStage === 'contract') {
        detail.contractAccepted = false;
        detail.contractAttempts = e.attempts ?? 1;
      }
      if (e.code === 'UI_INVALID') detail.uiAttempts = e.attempts;
      report.stop = detail.error;
    }
    detail.ms = Math.round(performance.now() - start);
    report.usage = meter.summary();
    detail.product = difference(report.usage.product, before.product);
    detail.binding = difference(report.usage.binding, before.binding);
    save(out, report);
    if (!detail.passed || level.id === to) break;
  }
  return report;
}

// One sample per contract, including at most one correction. An unavailable model yields no sample.
export function assess(runs) {
  const samples = runs.flatMap(r => r.levels).filter(l => typeof l.contractAccepted === 'boolean');
  const valid = samples.filter(l => l.contractAccepted).length;
  const rate = samples.length ? valid / samples.length : null;
  const passed = runs.filter(r => r.highest === 'L2' && r.mode === 'live').length;
  const qualified = runs.length === 3 && runs.every(r => r.mode === 'live' && r.usage.complete);
  const blocked = runs.find(r => r.usage.stopped || ['TOKEN_LIMIT','CALL_LIMIT','MODEL_NOT_CONFIGURED'].includes(r.stop));
  const stop = blocked?.usage.stopped ?? blocked?.stop ??
    (rate !== null && rate < 0.8 ? 'CONTRACT_RATE_LOW' : undefined);
  return { accepted: qualified && !stop && rate >= 0.8 && passed >= 2, stop, passed, rate, valid, attempted: samples.length, runs };
}

async function main() {
  const { values } = parseArgs({ options: {
    suite: { type: 'string', default: 'board' }, to: { type: 'string', default: 'L2' },
    base: { type: 'string' }, archive: { type: 'string' },
    out: { type: 'string' }, runs: { type: 'string', default: '1' },
  } });
  if (!values.out || !['1', '3'].includes(values.runs)) throw new Error('Use --out <empty-directory> [--runs 1|3]');
  const out = resolve(values.out);
  if (values.suite === 'board' && values.to === 'L5' && values.runs === '1') {
    empty(out);
    const { verifyUpgrade } = await import('./l5/upgrade.mjs');
    const result = await verifyUpgrade({ ...values, out });
    console.log(JSON.stringify({ highest:result.highest, checks:result.checks.length, acceptance:result.acceptance }));
    return;
  }
  if (values.base || values.archive) throw new Error('--base and --archive require board L5');
  if (values.suite === 'board' && values.to === 'L4' && values.runs === '1') {
    empty(out);
    const { verifyDelivery } = await import('./l4/delivery.mjs');
    const result = await verifyDelivery(out);
    console.log(JSON.stringify({ highest:result.highest, checks:result.checks.length, acceptance:result.acceptance }));
    return;
  }
  if (values.runs === '1') {
    const report = await runLadder({ ...values, out });
    console.log(JSON.stringify(report));
    if (report.highest !== report.to) process.exitCode = 1;
    return;
  }
  if (values.suite !== 'board' || values.to !== 'L2') throw new Error('Three-run K4 assessment requires board L2');
  empty(out);
  const runs = [];
  for (let i = 1; i <= 3; i++) {
    const report = await runLadder({ ...values, out: join(out, `run-${i}`) });
    runs.push(report);
    save(out, assess(runs));
    if (report.usage.stopped) break;
  }
  const { runs: results, ...summary } = assess(runs);
  console.log(JSON.stringify({ ...summary, runs: results.length }));
  if (!summary.accepted) process.exitCode = 1;
}
if (import.meta.main) await main();
