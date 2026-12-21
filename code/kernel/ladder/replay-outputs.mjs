import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseHtml } from '../gen/pipeline.mjs';
import { responseText } from '../gen/usage.mjs';
import { validateUi } from '../ui-check.mjs';
import { bind } from './bind.mjs';

// Reviewed expectations for the first three K4 batches. The first batch stopped before UI generation.
// A truncated draft, a missing topic and a null button must not be counted as valid outputs.
const expected = new Map();
for (const [batch, run, ui, binding] of [
  ['live-2', 1, [3], [4]], ['live-2', 2, [3, 6, 7], [4]], ['live-2', 3, [3, 6, 7], [4]],
  ['live-3', 1, [3, 4], [5]], ['live-3', 2, [3, 4, 7, 8], [5, 9]], ['live-3', 3, [4, 5, 8, 9], [6]],
]) {
  for (const call of ui) expected.set(`${batch}/${run}/ui/${call}`, undefined);
  for (const call of binding) expected.set(`${batch}/${run}/binding/${call}`, undefined);
}
for (const key of ['live-2/2/ui/6', 'live-2/2/ui/7', 'live-2/3/ui/6']) expected.set(key, 'OUTPUT_TRUNCATED');
for (const key of ['live-2/1/binding/4', 'live-3/1/binding/5']) expected.set(key, 'BINDING_INVALID');
const key = r => `${r.batch}/${r.run}/${r.stage}/${r.call}`;
export function matchesExpectations(rows) {
  const pending = new Map(expected);
  return rows.every(r => pending.has(key(r)) && pending.get(key(r)) === r.error && pending.delete(key(r))) && !pending.size;
}

const read = path => readFileSync(path, 'utf8');
const levels = JSON.parse(read(new URL('./board/levels.json', import.meta.url)));
export async function replayOutputs(evidence) {
  const rows = [];
  for (const batch of ['live', 'live-2', 'live-3']) {
    for (let run = 1; run <= 3; run++) {
      const dir = join(evidence, batch, `run-${run}`);
      const log = read(join(dir, 'usage.jsonl')).trim().split('\n').map(JSON.parse);
      const views = new Map();
      for (const { event, level, stage, call, finish, output } of log) {
        if (event !== 'call' || !['ui', 'binding'].includes(stage)) continue;
        const raw = read(join(dir, output));
        const folder = join(dir, level);
        const contract = JSON.parse(read(join(folder, 'contract.json')));
        const externDir = join(folder, 'extern');
        const row = { batch, run, level, stage, call, output, expected: expected.get(key({batch,run,stage,call})) ?? 'pass' };
        try {
          const text = responseText({ content: raw, finishReason: finish });
          if (stage === 'ui') {
            // Only the historical JSON transport needs decoding. New generation never accepts JSON-wrapped pages.
            const html = parseHtml(batch === 'live-2' ? JSON.parse(text).html : text);
            const observed = await validateUi(contract, html, { externDir });
            views.set(level, { ...observed, call });
            Object.assign(row, observed);
          } else {
            const view = views.get(level);
            if (!view) throw new Error('No validated UI for binding');
            row.controls = view.controls;
            row.uiCall = view.call;
            const { decisions } = JSON.parse(read(join(folder, 'request.json')));
            const binding = await bind({ ask: async () => text, level: levels.find(l => l.id === level),
              contract, externDir, decisions, controls: row.controls });
            row.button = binding.button;
          }
        } catch (error) {
          row.error = error.code ?? 'REPLAY_ERROR';
          if (error instanceof TypeError) row.diagnostic = String(error).slice(0, 180);
        }
        row.matched = expected.has(key(row)) && row.error === expected.get(key(row));
        rows.push(row);
      }
    }
  }
  const passed = matchesExpectations(rows) && rows.some(r => key(r) === 'live-3/1/ui/4' && r.controls?.includes('发布留言'));
  return { mode: 'archive', calls: 0, tokens: 0, passed, matched: rows.filter(r => r.matched).length, total: rows.length, rows };
}

if (import.meta.main) {
  const { values: { evidence, out } } = parseArgs({ options: { evidence: { type: 'string' }, out: { type: 'string' } } });
  if (!evidence || !out) throw new Error('Use --evidence <K4 directory> --out <new report file>');
  const report = await replayOutputs(evidence);
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  const { rows, ...summary } = report;
  console.log(JSON.stringify(summary));
  if (!report.passed) process.exitCode = 1;
}
