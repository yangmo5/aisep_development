import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { below } from './sources.mjs';

export function stageTemporalFixtures(root, workspace) {
  const archive = join(workspace, 'proposal/evidence/2026-12-15-probes');
  const read = name => JSON.parse(readFileSync(join(archive, name), 'utf8'));
  const pinned = read('layers.json');
  return ['G', 'H'].map(key => {
    const label = `first-${key}`;
    const { dataDir, id } = read(`${label}.json`);
    assert.equal(dataDir, `data/studio-probes-first-${key}`);
    assert.match(id, /^p_20261215_[a-f0-9]{6}$/u);
    const path = `code/${dataDir}/projects/${id}/dsl/requirement-space/space.json`;
    const source = realpathSync(join(root, path));
    assert.ok(below(join(root, 'code', dataDir), source), `${label} experiment definition escaped its pinned directory`);
    const definition = readFileSync(source);
    const sha256 = createHash('sha256').update(definition).digest('hex');
    assert.equal(sha256, pinned[label].space, `${label} experiment definition hash`);
    const destination = join(workspace, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, definition, { flag: 'wx' });
    return { label, path, sha256, bytes: definition.length };
  });
}
