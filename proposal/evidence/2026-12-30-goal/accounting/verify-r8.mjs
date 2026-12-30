// Verify the saved accounting against its explicitly named synthetic ledgers.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '../../../..');
const label = process.argv[2];
if (!/^[a-z0-9-]+$/u.test(label ?? '') || process.argv.length !== 3) throw new Error('Provide the capture label');
const output = join(here, `r8-${label}`);
const parse = path => JSON.parse(readFileSync(join(output, path), 'utf8'));
const lines = path => readFileSync(path, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const manifest = parse('source-manifest.json'), summary = parse('summary.json');
const items = lines(join(output, 'per-request.jsonl')).filter(Boolean).map(JSON.parse);
const duplicates = parse('duplicates-excluded.json');
const cache = new Map();
for (const entry of manifest) {
  assert(!cache.has(entry.path), `duplicate source path: ${entry.path}`);
  const bytes = readFileSync(resolve(root, entry.path));
  assert.equal(hash(bytes), entry.sha256, `source changed: ${entry.path}`);
  cache.set(entry.path, { ...entry, lines: bytes.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/) });
}
const keys = new Map(), groups = {};
for (const item of items) {
  assert(!keys.has(item.key), `duplicate key in retained calls: ${item.key}`);
  const source = cache.get(item.source);
  assert(source && source.category === 'real', `missing real source: ${item.source}`);
  assert.equal(source.sha256, item.sourceSha256);
  const row = JSON.parse(source.lines[item.line - 1]);
  assert.equal(row.mode, 'live');
  assert.equal(row.event, 'call');
  assert.equal(item.key, `${source.namespace}/call:${row.call}`);
  assert.equal(hash(JSON.stringify(canonical(row))), item.fullRecordSha256);
  for (const [name, value] of Object.entries(item.fact)) assert.deepEqual(value, row[name], `${item.key}: ${name}`);
  keys.set(item.key, item);
  const group = groups[item.accountingGroup] ??= { calls: 0, knownTokens: 0, unknownTokenCalls: 0, retryCalls: 0, retryKnownTokens: 0, truncatedCalls: 0, errorCalls: 0 };
  group.calls++;
  if (Number.isSafeInteger(row.tokens) && row.tokens >= 0) group.knownTokens += row.tokens; else group.unknownTokenCalls++;
  if (row.retry > 0) { group.retryCalls++; if (Number.isSafeInteger(row.tokens) && row.tokens >= 0) group.retryKnownTokens += row.tokens; }
  if (row.finish === 'length') group.truncatedCalls++;
  if (row.error) group.errorCalls++;
}
for (const duplicate of duplicates) {
  const original = keys.get(duplicate.key), source = cache.get(duplicate.duplicate);
  assert(original && source, `duplicate without source or original: ${duplicate.key}`);
  assert.equal(original.source, duplicate.original);
  const row = JSON.parse(source.lines[duplicate.line - 1]);
  assert.equal(duplicate.key, `${source.namespace}/call:${row.call}`);
  assert.equal(hash(JSON.stringify(canonical(row))), original.fullRecordSha256, `different records under one key: ${duplicate.key}`);
}
assert.deepEqual(Object.keys(groups).sort(), Object.keys(summary.groups).sort());
const overall = { calls: 0, knownTokens: 0, unknownTokenCalls: 0, retryCalls: 0, retryKnownTokens: 0, truncatedCalls: 0, errorCalls: 0 };
for (const [name, group] of Object.entries(groups)) {
  for (const [key, value] of Object.entries(group)) { assert.equal(summary.groups[name][key], value, `${name}: ${key}`); overall[key] += value; }
}
assert.deepEqual(summary.overall, overall);
assert.equal(summary.duplicatesExcluded, duplicates.length);
assert.equal(summary.issues.length, 0);
const simulations = lines(join(output, 'simulation-records.jsonl')).filter(Boolean).map(JSON.parse);
assert.equal(simulations.length, summary.simulated.records);
assert(simulations.every(row => row.mode === 'simulated'));
console.log(JSON.stringify({ ok: true, verifiedSourceFiles: manifest.length, verifiedCalls: items.length,
  verifiedDuplicateRows: duplicates.length, simulationRows: simulations.length, overall }, null, 2));
