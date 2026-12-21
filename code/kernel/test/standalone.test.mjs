import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

test('a standalone copy of runtime replays all three domains with no Studio source tree', async t => {
  const root = mkdtempSync(join(tmpdir(), 'rdl-k-copy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../runtime/', import.meta.url), join(root, 'runtime'), { recursive: true });
  const { replay } = await import(pathToFileURL(join(root, 'runtime', 'replay.mjs')));
  for (const name of ['board/L2', 'repair/contract', 'signup/contract']) {
    const c = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
    const report = replay(c, c.scenarios, { now: '2026-12-21T01:00:00.000Z' });
    assert.equal(report.passed, true, name);
  }
});
