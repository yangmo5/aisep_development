import { existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { argument, isolatedEnv, requireRuntime } from './common.mjs';

const dirs = requireRuntime(argument('root', path.resolve(import.meta.dirname, '..')));
const env = isolatedEnv(dirs.run);
const powershell = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const store = path.join(dirs.run, 'credentials');
mkdirSync(store, { recursive: true });

for (const app of ['native', 'harness']) {
  for (const [label, role] of [['teacher', 'teacher'], ['student-a', 'member'], ['student-b', 'member']]) {
    const file = path.join(store, app + '-' + label + '.dpapi');
    if (existsSync(file)) {
      console.log(app + ' ' + label + ': protected credential already exists; unchanged.');
      continue;
    }
    const login = 'live_' + label.replace('-', '_') + '_' + randomBytes(4).toString('hex');
    const password = randomBytes(24).toString('base64url');
    const result = spawnSync(process.execPath, [path.join(dirs[app], 'app', 'cli.mjs'), 'add', login, role], {
      cwd: dirs[app], env, encoding: 'utf8', input: password + '\n', windowsHide: true, timeout: 30000,
    });
    if (result.status !== 0) throw new Error('Native account creation failed for ' + app + ' ' + label + '.');
    const protectedResult = spawnSync(powershell,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(dirs.tools, 'credentials.ps1'), '-Mode', 'protect', '-Path', file],
      { cwd: dirs.run, env, encoding: 'utf8', input: JSON.stringify({ login, password }),
        windowsHide: true, timeout: 30000 });
    if (protectedResult.status !== 0) throw new Error('Account was created, but its protected credential could not be saved.');
    console.log(app + ' ' + label + ': created ' + login + ' (credential protected for this Windows user).');
  }
}
