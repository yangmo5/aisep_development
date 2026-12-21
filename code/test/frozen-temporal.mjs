import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';

// Only copy the pinned definition. Never open an existing trial session for writing.
export function frozen(key) {
  const archive = new URL('../../proposal/evidence/2026-12-15-probes/', import.meta.url);
  const read = name => JSON.parse(readFileSync(new URL(name, archive), 'utf8'));
  if (!existsSync(new URL('layers.json', archive))) return null;
  const {dataDir, id} = read(`first-${key}.json`);
  const file = new URL(`../${dataDir}/projects/${id}/dsl/requirement-space/space.json`, import.meta.url);
  if (!existsSync(file)) return null;
  const bytes = readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), read('layers.json')[`first-${key}`].space);
  return JSON.parse(bytes);
}
