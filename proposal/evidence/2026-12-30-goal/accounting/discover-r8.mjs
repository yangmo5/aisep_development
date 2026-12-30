// Inventory usage metadata in the explicitly synthetic goal experiment trees.
// New candidates are not added to accounting without provenance review.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '../../../..');
const label = process.argv[2];
if (!/^[a-z0-9-]+$/u.test(label ?? '') || process.argv.length !== 3) throw new Error('Provide the capture label');
const output = join(here, `r8-${label}`);
const manifest = JSON.parse(readFileSync(join(output, 'source-manifest.json'), 'utf8'));
const knownPaths = new Set(manifest.map(x => x.path));
const knownRows = readFileSync(join(output, 'per-request.jsonl'), 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse);
const byKey = new Map(knownRows.map(row => [row.key, row]));
const byHash = new Map(knownRows.map(row => [row.fullRecordSha256, row.key]));
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes:true })) {
    if (entry.isSymbolicLink()) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', '.git', 'accounting'].includes(entry.name)) walk(path);
    } else if (entry.isFile() && entry.name === 'usage.jsonl') files.push(path);
  }
}
walk(join(root, 'tmp/goal-20261230'));
walk(join(root, 'proposal/evidence/2026-12-30-goal'));
const entries = [], issues = [];
for (const file of files.sort()) {
  const path = relative(root, file).replaceAll('\\', '/');
  if (knownPaths.has(path)) continue;
  const bytes = readFileSync(file), sourceSha256 = hash(bytes);
  const lines = bytes.toString('utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    let row;
    try { row = JSON.parse(lines[i]); } catch { issues.push({ path, line:i + 1, reason:'invalid-json' }); continue; }
    if (row.mode !== 'live' || row.event !== 'call') continue;
    const digest = hash(JSON.stringify(canonical(row)));
    const match = path.match(/\/projects\/([^/]+)\/kernel\/([^/]+)\/usage\.jsonl$/u);
    const key = match && Number.isSafeInteger(row.call) ? `project:${match[1]}/run:${match[2]}/call:${row.call}` : null;
    const known = key && byKey.get(key);
    const category = known ? (known.fullRecordSha256 === digest ? 'same-project-run-call-and-record' : 'identity-conflict')
      : byHash.has(digest) ? 'same-record-hash-provenance-unconfirmed' : 'unreviewed-live-record';
    entries.push({ path, line:i + 1, sourceSha256, key, recordSha256:digest, category,
      matchingKnownKey:known?.key ?? byHash.get(digest) ?? null,
      level:row.level ?? null, stage:row.stage ?? null, call:row.call ?? null, tokens:row.tokens ?? null, error:row.error ?? null });
  }
}
const counts = Object.fromEntries([...new Set(entries.map(x => x.category))].map(key => [key, entries.filter(x => x.category === key).length]));
const result = { capturedAt:new Date().toISOString(), usageFilesScanned:files.length, counts, issues, entries,
  note:'Only synthetic goal trees and usage.jsonl were read. A matching record hash alone does not prove an inherited copy. Candidates are not included in totals until their provenance is checked.' };
writeFileSync(join(output, 'discovery.json'), JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
console.log(JSON.stringify({ usageFilesScanned:files.length, counts, issues }, null, 2));
if (issues.length || entries.some(x => x.category === 'identity-conflict')) process.exitCode = 1;
