// Summarize only newly added synthetic-project usage; never reads configuration.
import fs from 'node:fs';
import path from 'node:path';
const root = 'E:/AISEP_New/tmp/goal-20261230/board-round3';
const evidence = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board-round3';
const kernel = `${root}/studio/projects/p_20261229_758d69/kernel`;
const baseline = JSON.parse(fs.readFileSync(`${evidence}/copy-manifest.json`, 'utf8')).results
  .find(item => item.target.endsWith('p_20261229_758d69'));
const oldUsage = new Set(baseline.files.map(item => item.path).filter(name => name.endsWith('/usage.jsonl')));
const files = fs.readdirSync(kernel, { withFileTypes: true }).filter(d => d.isDirectory())
  .map(d => ({ relative: `kernel/${d.name}/usage.jsonl`, path: path.join(kernel, d.name, 'usage.jsonl') }))
  .filter(item => fs.existsSync(item.path) && !oldUsage.has(item.relative));
const calls = files.flatMap(item => fs.readFileSync(item.path, 'utf8').split(/\r?\n/u).filter(Boolean)
  .map(line => ({ ...JSON.parse(line), file: item.relative }))).filter(item => item.event === 'call');
const data = calls.map(({ stage, retry, model, ms, promptTokens, completionTokens, tokens, file }) =>
  ({ stage, retry, model, ms, promptTokens, completionTokens, tokens, file }));
const totals = data.reduce((sum, call) => ({
  calls: sum.calls + 1, retries: sum.retries + Number((call.retry ?? 0) > 0), modelMs: sum.modelMs + (call.ms ?? 0),
  promptTokens: sum.promptTokens + (call.promptTokens ?? 0), completionTokens: sum.completionTokens + (call.completionTokens ?? 0),
  tokens: sum.tokens + (call.tokens ?? 0), unknownTokenCalls: sum.unknownTokenCalls + Number(call.tokens == null),
}), { calls: 0, retries: 0, modelMs: 0, promptTokens: 0, completionTokens: 0, tokens: 0, unknownTokenCalls: 0 });
const result = { at: new Date().toISOString(), calls: data, totals,
  limitation: 'Excludes pre-copy usage. Model duration sums are not wall time; prices and cache split are unknown.' };
fs.writeFileSync(`${evidence}/usage-round3.json`, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(totals));
