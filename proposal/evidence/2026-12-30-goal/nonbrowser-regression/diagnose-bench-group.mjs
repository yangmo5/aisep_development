// Preserve the original benchmark assertions while exposing synthetic UI failure diagnostics.
import { spawnSync } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';

const root = resolve(process.argv[2] || '');
if (!root.includes('aisep-r7-')) throw new Error('Supply an isolated R7 snapshot root');
const sourceFile = join(root, 'code/kernel/test/bench.test.mjs');
const probe = join(root, 'code/kernel/test/bench-r7-diagnostic.test.mjs');
const marker = '  assert.equal(result.overall.passedRuns,3,JSON.stringify(result.overall));';
let source = readFileSync(sourceFile, 'utf8');
if (source.split(marker).length !== 2) throw new Error('Benchmark assertion marker changed');
source = source.replace(marker, `  for (const item of result.topics) if (!item.runs[0].passed) {
    const folder=join(out,item.id,'run-1',item.runs[0].firstFailureLevel || 'L0');
    for (const name of ['ui-failure-1.json','ui-failure-2.json']) {
      const file=join(folder,name);
      if (existsSync(file)) console.log('R7_UI_FAILURE',item.id,name,JSON.stringify(read(file).failure));
    }
  }
${marker}`);
writeFileSync(probe, source, { flag:'wx' });
try {
  const home=join(root,'home'), temp=join(root,'tmp');
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT']
    .filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:temp,TMP:temp,
    PYTHONNOUSERSITE:'1',npm_config_userconfig:join(home,'user.npmrc'),
    npm_config_globalconfig:join(home,'global.npmrc'),npm_config_cache:join(root,'npm-cache')});
  const pythonArg=process.argv.find(arg=>arg.startsWith('--python='));
  if (pythonArg) for (const key of Object.keys(env)) if (key.toLowerCase()==='path') {
    env[key]=dirname(resolve(pythonArg.slice(9)))+delimiter+env[key];
  }
  const files=['test/studio-config.test.mjs',
    ...['action-availability','action-impact','archive-source-map','archive','bench-r7-diagnostic',
      'caps','change','context-and-adapters','contract-time','contract','conversation-interrupt',
      'conversation-reference','coord-delivery-native-acceptance'].map(name=>`kernel/test/${name}.test.mjs`)];
  const result=spawnSync(process.execPath,['--test','--test-concurrency=4','--test-reporter=spec',...files],
    {cwd:join(root,'code'),env,encoding:'utf8',timeout:180000,maxBuffer:10_000_000});
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  if (result.error) console.error(result.error.code || 'SPAWN_FAILED');
  process.exitCode=result.status ?? 1;
} finally { unlinkSync(probe); }
