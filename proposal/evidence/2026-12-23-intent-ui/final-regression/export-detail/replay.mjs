import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { below, changes, snapshot, stageWorkspace } from '../../../../../tmp/closeout-20261223/final-sol/sources.mjs';

const root = realpathSync(resolve(import.meta.dirname, '../../../../..'));
const helpers = join(root, 'tmp/closeout-20261223/final-sol');
const systemTemp = realpathSync(tmpdir());
assert.ok(systemTemp !== root && !below(root, systemTemp));
const external = realpathSync(mkdtempSync(join(systemTemp, 'aisep-export-detail-')));
const workspace = join(external, 'ws');
const evidence = join(import.meta.dirname, basename(external));
mkdirSync(evidence);

const node = process.execPath;
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
assert.ok(existsSync(chrome));
const system = process.env.SystemRoot ?? 'C:\\Windows';
const ps = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const git = execFileSync(join(system, 'System32', 'where.exe'), ['git.exe'], { encoding:'utf8', windowsHide:true })
  .trim().split(/\r?\n/u)[0];
const json = (file, value) => writeFileSync(join(evidence, file), JSON.stringify(value, null, 2)+'\n', {flag:'wx'});

function environment(scratch) {
  const profile = join(scratch, 'profile');
  const systemKeys = ['ALLUSERSPROFILE','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','SystemDrive','OS','PROCESSOR_ARCHITECTURE'];
  const env = {
    ...Object.fromEntries(systemKeys.filter(key=>process.env[key]).map(key=>[key, process.env[key]])),
    SystemRoot:system, WINDIR:system, ComSpec:join(system,'System32','cmd.exe'),
    PATH:[dirname(node),dirname(git),join(system,'System32'),system,dirname(ps)].join(delimiter),
    PATHEXT:'.COM;.EXE;.BAT;.CMD', TEMP:scratch, TMP:scratch, TMPDIR:scratch,
    USERPROFILE:profile, APPDATA:join(profile,'AppData','Roaming'), LOCALAPPDATA:join(profile,'AppData','Local'),
    CHROME_PATH:chrome, GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'NUL', GIT_TERMINAL_PROMPT:'0', GIT_OPTIONAL_LOCKS:'0',
    NO_COLOR:'1', NODE_OPTIONS:`--import=${pathToFileURL(join(helpers,'isolate.mjs')).href}`,
  };
  for (const path of [env.APPDATA, env.LOCALAPPDATA]) mkdirSync(path, {recursive:true});
  return env;
}

function observe() {
  const args = ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(helpers,'observe-host.ps1'),
    '-Marker',basename(external),'-Chrome',chrome];
  return JSON.parse(execFileSync(ps,args,{encoding:'utf8',timeout:30000,windowsHide:true}));
}

function run(name) {
  const env = environment(join(external,name));
  env.AISEP_FINAL_TRACE = join(evidence,name+'-trace');
  mkdirSync(env.AISEP_FINAL_TRACE);
  const args = ['--test','--test-concurrency=1','--test-reporter=tap',`kernel/test/${name}.browser.mjs`];
  const cwd = join(workspace,'code');
  const stdoutPath = join(evidence,name+'.stdout.log');
  const stderrPath = join(evidence,name+'.stderr.log');
  const started = new Date().toISOString();
  const stdout = openSync(stdoutPath,'wx'), stderr = openSync(stderrPath,'wx');
  let child;
  try {
    child = spawnSync(node,args,{cwd,env,windowsHide:true,stdio:['ignore',stdout,stderr]});
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
  const lines = readFileSync(stdoutPath,'utf8').split(/\r?\n/u);
  const counts = Object.fromEntries(lines.flatMap(line=>{
    const match = /^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/u.exec(line);
    return match ? [[match[1],Number(match[2])]] : [];
  }));
  const result = { node,args,cwd,temporaryDirectories:{ TEMP:env.TEMP,TMP:env.TMP,TMPDIR:env.TMPDIR },started,
    finished:new Date().toISOString(),exitCode:child.status,signal:child.signal,error:child.error?.message,counts };
  json(name+'.json',result);
  console.log(name,child.status,counts);
  return result;
}

console.log(evidence);
const setup = environment(join(external,'setup'));
const result = { external,workspace,nodeVersion:process.version,chrome,stages:[] };
try {
  result.hostBefore = observe();
  const before = snapshot(git,root,setup);
  result.sourceDigest = before.digest;
  result.files = before.files.filter(({path})=>['code/kernel/ladder/l4/export-studio.mjs','code/kernel/test/studio.browser.mjs',
    'code/agent-v1/ui/studio/kernel-export.js','code/agent-v1/ui/studio/kernel-understanding.js'].includes(path));
  stageWorkspace({ git,root,workspace,env:setup,before });
  for (const name of ['export','studio']) result.stages.push(run(name));
  result.scope = changes(before,snapshot(git,root,setup));
} catch (error) {
  result.runnerError = error.stack;
  console.error(error.message);
} finally {
  try { result.hostAfter = observe(); } catch (error) { result.hostError = error.message; }
  json('result.json',result);
}
const allPassed = result.stages.length===2 && result.stages.every(({exitCode,counts})=>
  exitCode===0 && counts.tests>0 && counts.tests===counts.pass && counts.fail===0 && counts.skipped===0);
process.exitCode = allPassed && !result.runnerError && !result.hostError ? 0 : 1;
