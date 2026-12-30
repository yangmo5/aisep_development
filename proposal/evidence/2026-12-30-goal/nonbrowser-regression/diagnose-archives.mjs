// Diagnose a copied R7 snapshot without loading local model configuration.
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] ?? process.env.AISEP_R7_ROOT ?? '');
if (!root || !root.includes('aisep-r7-')) throw new Error('Supply the isolated R7 snapshot root');
const load = path => import(pathToFileURL(join(root, 'code', path)).href);
const { bench } = await load('kernel/ladder/bench.mjs');
const { archivedTopics, archivedAdapters } = await load('kernel/test/ladder-archives.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'aisep-r7-archive-diagnostic-'));
const out = join(scratch, 'out');
const result = await bench({ set:archivedTopics, out, runs:1, adapterFactory:args => archivedAdapters(args) });
for (const topic of result.topics) {
  const run = topic.runs[0];
  const folder = join(out, topic.id, 'run-1', run.firstFailureLevel ?? 'L0');
  const failures = readdirSync(folder).filter(name => /(?:failure|error)/u.test(name)).map(name => {
    try {
      const failure = JSON.parse(readFileSync(join(folder, name), 'utf8'));
      return { name, code:failure.code, diagnostic:failure.diagnostic, failure:failure.failure };
    } catch { return { name }; }
  });
  console.log(JSON.stringify({ id:topic.id, passed:run.passed, layer:run.firstFailureLayer,
    level:run.firstFailureLevel, stop:run.stop, failures }));
}
