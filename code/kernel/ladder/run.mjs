import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { empty, runLadder as execute, save } from './runner.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const suites = new Map([
  ['board', [...read('./board/levels.json'), read('./board/L3.json')]],
  ['repair', read('./repair/levels.json')],
  ['signup', read('./signup/levels.json')],
]);
export function runLadder({suite='board', to='L2', ...options}) {
  return execute({...options, suite, to, levels:suites.get(suite)});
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
