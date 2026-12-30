// Compare the same copied launcher fixture through its 8.3 and canonical paths.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '');
if (!root.includes('aisep-r7-')) throw new Error('Supply the isolated R7 snapshot root');
const original = join(root, 'code/studio-prototype/tests/studio-start.test.mjs');
const probe = join(root, 'code/studio-prototype/tests/r7-path-probe.test.mjs');
const source = readFileSync(original, 'utf8');
const before = 'assert.equal(landing.status, 200)';
if (source.split(before).length !== 2) throw new Error('Unexpected launcher fixture');
writeFileSync(probe, source.replace(before, "assert.equal(landing.status, 200, await landing.clone().text())"), { flag:'wx' });
try {
  const env = Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { HOME:join(root,'home'), USERPROFILE:join(root,'home'), APPDATA:join(root,'home'),
    LOCALAPPDATA:join(root,'home'), TEMP:join(root,'tmp'), TMP:join(root,'tmp') });
  for (const [label, path] of [['alias',probe], ['canonical',realpathSync.native(probe)]]) {
    console.log(`PATH_CASE ${label}`);
    const result = spawnSync(process.execPath, ['--test','--test-concurrency=1','--test-reporter=spec',path],
      { cwd:join(root,'code'), env, encoding:'utf8', timeout:70000 });
    process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
    console.log(`PATH_RESULT ${label} ${result.status ?? 'unknown'}`);
  }
} finally { unlinkSync(probe); }
