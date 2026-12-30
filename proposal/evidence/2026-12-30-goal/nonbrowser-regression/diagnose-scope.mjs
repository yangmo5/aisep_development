// Run an altered synthetic fixture in the copied snapshot, never in the shared tree.
import { spawnSync } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '');
if (!root.includes('aisep-r7-')) throw new Error('Supply the isolated R7 snapshot root');
const original = join(root, 'code/kernel/test/studio.test.mjs');
const probe = join(root, 'code/kernel/test/r7-scope-fixture-probe.test.mjs');
let source = readFileSync(original, 'utf8');
for (const [before, after] of [
  ["const base=spec(0), next='<html><body>New drawing</body></html>';", "const base=spec(0), after=spec(1), next='<html><body>New drawing</body></html>';"],
  ["base.queries[0].input=[{id:'term',type:'text'}];", "base.queries[0].input=[{id:'term',type:'text'}]; after.queries[0].input=structuredClone(base.queries[0].input);"],
  ["[base,html,questions,{contract:spec(1),refreshUi:true},'invalid','invalid',next]", "[base,html,questions,{contract:after,refreshUi:true},'invalid','invalid',next]"],
  ["assert.deepEqual(view().preview.contract,spec(1));", "assert.deepEqual(view().preview.contract,after);"],
  ["const turn=await app.submit(retry);", "const turn=await app.submit(retry).catch(error=>{console.log('SCOPE_DIAGNOSTIC '+JSON.stringify(error.failure)); throw error;});"],
]) {
  if (source.split(before).length !== 2) throw new Error(`Expected exactly one fixture marker: ${before}`);
  source = source.replace(before, after);
}
writeFileSync(probe, source, { flag:'wx' });
try {
  const env = Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { HOME:join(root,'home'), USERPROFILE:join(root,'home'), APPDATA:join(root,'home'),
    LOCALAPPDATA:join(root,'home'), TEMP:join(root,'tmp'), TMP:join(root,'tmp') });
  const result = spawnSync(process.execPath, ['--test','--test-concurrency=1','--test-reporter=spec',
    '--test-name-pattern=a resumed feedback answer rechecks', probe], { cwd:join(root,'code'), env, encoding:'utf8', timeout:60000 });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  process.exitCode = result.status ?? 1;
} finally { unlinkSync(probe); }
