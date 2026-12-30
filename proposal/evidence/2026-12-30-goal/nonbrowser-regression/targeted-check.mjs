// Re-run the R7 checks against the working tree with an empty test HOME.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo=resolve(import.meta.dirname,'../../../..'), code=join(repo,'code');
const root=mkdtempSync(join(realpathSync.native(tmpdir()),'aisep-r7-targeted-'));
const home=join(root,'home'), temp=join(root,'tmp'); mkdirSync(home); mkdirSync(temp);
if (process.platform==='win32') {
  mkdirSync(join(home,'AppData','Local'),{recursive:true});
  mkdirSync(join(home,'AppData','LocalLow'),{recursive:true});
}
writeFileSync(join(home,'user.npmrc'),''); writeFileSync(join(home,'global.npmrc'),'');
const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT']
  .filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:temp,TMP:temp,
  PYTHONNOUSERSITE:'1',npm_config_userconfig:join(home,'user.npmrc'),
  npm_config_globalconfig:join(home,'global.npmrc'),npm_config_cache:join(root,'npm-cache')});
const mode=process.argv[2] || 'kernel';
const tests=mode==='kernel' ? [
  'kernel/test/bench.test.mjs','kernel/test/generation.test.mjs',
  'kernel/test/context-and-adapters.test.mjs','kernel/test/overnight-epoch1.test.mjs',
  'kernel/test/r7-render-effort.test.mjs','kernel/test/routing-effort.test.mjs',
  'kernel/test/r7-selection-origin.browser.mjs',
] : mode==='studio' ? ['studio-prototype/tests/kernel-inspector.test.mjs'] : null;
if (!tests) throw new Error('Use kernel or studio');
const inputs=[...tests, 'kernel/client/aisep-client.js', 'kernel/gen/route-coordinated.mjs'];
console.log(JSON.stringify({startedAt:new Date().toISOString(),mode,node:process.version,isolatedHome:true,tests,
  inputSha256:Object.fromEntries(inputs.map(path=>[path,createHash('sha256').update(readFileSync(join(code,path))).digest('hex')]))}));
const result=spawnSync(process.execPath,['--test','--test-concurrency=1','--test-reporter=spec',...tests],
  {cwd:code,env,encoding:'utf8',timeout:180000,maxBuffer:10_000_000});
process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
if (result.error) console.error(result.error.code || 'SPAWN_FAILED');
console.log(JSON.stringify({finishedAt:new Date().toISOString(),exit:result.status,signal:result.signal}));
process.exitCode=result.status ?? 1;
