import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { argument, isolatedEnv, requireRuntime } from './common.mjs';

const dirs = requireRuntime(argument('root', path.resolve(import.meta.dirname, '..')));
const env = isolatedEnv(dirs.run);
const ps = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const helper = path.join(dirs.tools, 'process.ps1');
const marker = 'aisep-ownership-test-' + process.pid;
const child = spawn(process.execPath, ['-e', "process.stdin.resume();process.stdin.on('end',()=>process.exit(0))",
  '--', marker, '--service=studio', '--port=4328'],
{ cwd: dirs.run, env, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
await once(child, 'spawn');
const common = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper,
  '-TargetPid', String(child.pid), '-ExpectedImage', process.execPath, '-ExpectedScript', marker,
  '-Service', 'studio', '-Port', '4328'];
try {
  const inspection = spawnSync(ps, [...common, '-Mode', 'inspect'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(inspection.status, 0);
  const info = JSON.parse(inspection.stdout);
  assert.equal(info.matches, true);
  for (const [creation, hash] of [
    [(BigInt(info.creation) + 1n).toString(), info.commandHash],
    [info.creation, '0'.repeat(64)],
  ]) {
    const attempt = spawnSync(ps, [...common, '-Mode', 'terminate', '-Creation', creation, '-CommandHash', hash],
      { env, encoding: 'utf8', windowsHide: true });
    assert.notEqual(attempt.status, 0);
    assert.equal(child.exitCode, null);
  }
  console.log('Changed process creation time and command hash each refused; test process remained alive (2/2).');
} finally {
  child.stdin.end();
  await once(child, 'exit');
}
