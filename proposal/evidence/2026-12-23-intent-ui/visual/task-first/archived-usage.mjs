import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const evidence = resolve(import.meta.dirname, '../..');
const sources = {
  visualFirst: ['visual/live-X02Z7O'],
  visualSecond: ['visual/live-second-tmsabS'],
  nextResults: ['visual/brief-comparison/live-rGyXjt'],
  trials: ['frame', 'advice', 'points', 'expense', 'lab', 'practice', 'shipment', 'tools'].map(name => `studio/${name}`),
  labR2: ['studio/lab-r2'],
  pointsR5: ['studio/points-r5-live'],
};

const entries = [];
const missing = [];
for (const [source, directories] of Object.entries(sources)) {
  for (const name of directories) {
    const directory = join(evidence, name);
    if (!existsSync(directory)) {
      missing.push(name);
      continue;
    }
    const files = readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter(file => file.isFile() && file.name === 'usage.jsonl');
    for (const file of files) {
      const path = join(file.parentPath, file.name);
      const calls = readFileSync(path, 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse);
      for (const call of calls) {
        if (call.mode !== 'live' || call.event !== 'call' || call.stage !== 'ui' || call.model !== 'deepseek-flash') continue;
        const raw = call.output && join(dirname(path), call.output);
        const { retry, finish, call: sequence, tokens, reasoningTokens, completionTokens, maxTokens, ms } = call;
        entries.push({ source, path: relative(evidence, path).replaceAll('\\', '/'), sequence, retry, effort: call.reasoningEffort,
          finish, tokens, reasoningTokens, completionTokens, maxTokens, ms, rawBytes: raw && existsSync(raw) ? statSync(raw).size : null });
      }
    }
  }
}

function byEffort(rows) {
  const efforts = {};
  for (const effort of [...new Set(rows.map(row => row.effort ?? 'unknown'))]) {
    const calls = rows.filter(row => (row.effort ?? 'unknown') === effort);
    const clipped = calls.filter(row => row.finish === 'length');
    efforts[effort] = {
      calls: calls.length, clipped: clipped.length, emptyClipped: clipped.filter(row => row.rawBytes === 0).length,
      spentOnReasoning: clipped.filter(row => Number.isFinite(row.reasoningTokens) && row.reasoningTokens === row.completionTokens).length,
      knownTokens: calls.reduce((sum, row) => sum + (row.tokens ?? 0), 0),
      unknownUsage: calls.filter(row => !Number.isFinite(row.tokens)).length,
    };
  }
  return efforts;
}

const counts = Object.fromEntries(Object.keys(sources).map(key => [key, byEffort(entries.filter(row => row.source === key))]));
const totals = byEffort(entries);
writeFileSync(join(import.meta.dirname, 'archived-usage.json'), JSON.stringify({ counts, totals, missing, entries }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ counts, totals, missing }, null, 2));
