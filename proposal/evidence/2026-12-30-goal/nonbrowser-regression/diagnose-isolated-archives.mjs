// Re-run the archived topics with the snapshot's exact restricted environment.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';

const root = resolve(process.argv[2] || '');
if (!root.includes('aisep-r7-') || !existsSync(join(root, 'code/kernel/ladder/bench.mjs'))) {
  throw new Error('Supply an existing isolated R7 snapshot');
}
const home = join(root, 'home'), temp = join(root, 'tmp');
const asTest = process.argv[3] === '--as-test';
const benchTest = process.argv[3] === '--bench-test';
const pythonArg = process.argv.find(arg => arg.startsWith('--python='));
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
Object.assign(env, { HOME:home, USERPROFILE:home, APPDATA:home, LOCALAPPDATA:home, TEMP:temp, TMP:temp,
  PYTHONNOUSERSITE:'1', npm_config_userconfig:join(home, 'user.npmrc'),
  npm_config_globalconfig:join(home, 'global.npmrc'), npm_config_cache:join(root, 'npm-cache'), AISEP_R7_ROOT:root });
if (pythonArg) {
  const python = resolve(pythonArg.slice('--python='.length));
  if (!existsSync(python)) throw new Error('Isolated Python not found');
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') env[key] = dirname(python) + delimiter + env[key];
}
const script = join(import.meta.dirname, 'diagnose-archives.mjs');
const args = benchTest ? ['--test', join(root, 'code/kernel/test/bench.test.mjs')]
  : asTest ? ['--test', script] : [script, root];
const result = spawnSync(process.execPath, args,
  { cwd:join(root, 'code'), env, encoding:'utf8', timeout:120000 });
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
if (result.error) console.error(result.error.code || 'SPAWN_FAILED');
process.exitCode = result.status ?? 1;
