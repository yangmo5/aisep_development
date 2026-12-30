import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argument, BASELINE, isolatedEnv, layout, runChecked } from './common.mjs';

const repo = path.resolve(argument('repo', '.'));
const recovery = path.resolve(argument('recovery', ''));
const snapshot = path.join(recovery, 'snapshot');
if (!existsSync(snapshot) || !existsSync(path.join(recovery, 'snapshot-proof.json'))) {
  throw new Error('The protected snapshot and its proof must already exist.');
}
const run = mkdtempSync(path.join(recovery, 'live-work-'));
const dirs = layout(run);
const env = isolatedEnv(run);
const ownTools = path.dirname(fileURLToPath(import.meta.url));

function copySnapshot(source, target) {
  const st = lstatSync(source);
  if (st.isSymbolicLink()) throw new Error('A link was found in the snapshot; stopping.');
  if (st.isDirectory()) {
    mkdirSync(target, { recursive: false });
    for (const name of readdirSync(source)) {
      const lower = name.toLowerCase();
      if (lower === 'node_modules' || lower === '.env' || lower.startsWith('.env.') ||
          lower.endsWith('.pem') || lower.endsWith('.key') ||
          lower.endsWith('-wal') || lower.endsWith('-shm') || lower.endsWith('-journal')) {
        throw new Error('A disallowed file or directory was found in the snapshot; stopping.');
      }
      copySnapshot(path.join(source, name), path.join(target, name));
    }
  } else if (st.isFile()) {
    copyFileSync(source, target);
    chmodSync(target, 0o600);
  } else {
    throw new Error('A non-regular snapshot entry was found; stopping.');
  }
}

function copyOwnTools() {
  mkdirSync(dirs.tools);
  for (const name of readdirSync(ownTools)) {
    if (/\.(mjs|ps1|py)$/.test(name)) copyFileSync(path.join(ownTools, name), path.join(dirs.tools, name));
  }
}

try {
  console.log('Isolated runtime: ' + run);
  mkdirSync(path.join(run, 'data'));
  for (const name of ['studio', 'native-app', 'harness-app']) {
    copySnapshot(path.join(snapshot, name), path.join(run, 'data', name));
  }
  console.log('Copied protected snapshot into a separate writable runtime.');
  mkdirSync(dirs.source);
  const archive = path.join(run, 'baseline.tar');
  runChecked('git.exe', ['archive', '--format=tar', '--output=' + archive, BASELINE, '--',
    'code', ':(exclude)code/.env.example', ':(exclude)code/studio-prototype/.npmrc'],
  { cwd: repo, env, label: 'Git archive' });
  runChecked(path.join(env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', dirs.source],
    { cwd: run, env, label: 'Baseline extraction' });
  unlinkSync(archive);
  if (existsSync(path.join(dirs.code, '.env')) || existsSync(path.join(dirs.code, '.env.example'))) {
    throw new Error('The extracted baseline contains a disallowed environment file.');
  }
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!existsSync(npmCli)) throw new Error('The Node.js npm CLI was not found.');
  console.log('Installing locked dependencies in the isolated runtime, with lifecycle scripts disabled.');
  for (const cwd of [dirs.code, path.join(dirs.code, 'studio-prototype')]) {
    runChecked(process.execPath, [npmCli, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
      { cwd, env, label: 'Isolated npm install', timeout: 600000 });
  }
  copyOwnTools();
  for (const action of ['start', 'stop', 'restart', 'status', 'prelogin']) {
    const text = '@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\\menu.ps1" -Action ' + action + '\r\n';
    writeFileSync(path.join(run, action + '.cmd'), text, { flag: 'wx' });
  }
  const meta = { baseline: BASELINE, created: new Date().toISOString(), snapshot: 'snapshot' };
  writeFileSync(path.join(run, 'runtime.json'), JSON.stringify(meta, null, 2) + '\n', { flag: 'wx' });
  console.log('Setup complete. Baseline: ' + BASELINE);
} catch (error) {
  console.error('Setup stopped: ' + error.message);
  console.error('The partial runtime remains at ' + run);
  process.exitCode = 1;
}
