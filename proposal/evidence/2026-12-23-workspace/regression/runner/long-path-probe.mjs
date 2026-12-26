import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const prefix = '--data-dir=';
if (process.argv[2]?.startsWith(prefix)) {
  console.log(JSON.stringify({ node: process.execPath, cwd: process.cwd(),
    TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR, osTemp: tmpdir(),
    dataDir: process.argv[2].slice(prefix.length) }));
}

export function verifyLongPaths({ node, ps, cwd, scratch, env }) {
  const dataDir = join(scratch, 'path-probe', '本地 项目');
  mkdirSync(dataDir, { recursive: true });
  for (const path of [cwd, scratch, dataDir]) {
    assert.doesNotMatch(path, /~\d+(?:[\\/]|$)/u, 'The isolation path contains a DOS alias');
    assert.equal(path, realpathSync.native(path), 'The isolation path is not canonical');
  }
  const options = { cwd, env, encoding: 'utf8', timeout: 15000, windowsHide: true };
  const probe = fileURLToPath(import.meta.url);
  const direct = JSON.parse(execFileSync(node, [probe, `${prefix}${dataDir}`], options));
  const forwarded = JSON.parse(execFileSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    join(import.meta.dirname, 'long-path-probe.ps1'), '-NodePath', node, '-Probe', probe, '-DataDir', dataDir], options));
  assert.deepEqual(direct, { node, cwd, TEMP: scratch, TMP: scratch, TMPDIR: scratch, osTemp: scratch, dataDir });
  assert.deepEqual(forwarded, { cwd, TEMP: scratch, TMP: scratch, TMPDIR: scratch, dataDir, child: direct });
  return { direct, forwarded };
}
