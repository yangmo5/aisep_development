import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const BASELINE = '8a52dbe688edd1d62ba03784c7d4da19f61449aa';
export const PORTS = Object.freeze({ studio: 4328, native: 4391, harness: 4393 });

export function isolatedEnv(root) {
  const win = process.env.SystemRoot || 'C:\\Windows';
  const nodeDir = path.dirname(process.execPath);
  const home = path.join(root, 'private-home');
  const tmp = path.join(root, 'temp');
  const appData = path.join(home, 'AppData', 'Roaming');
  const localData = path.join(home, 'AppData', 'Local');
  const npm = path.join(root, 'npm');
  for (const dir of [home, tmp, appData, localData, npm]) mkdirSync(dir, { recursive: true });
  return {
    SystemRoot: win, WINDIR: win,
    ComSpec: path.join(win, 'System32', 'cmd.exe'),
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    PATH: [nodeDir, path.join(win, 'System32'), win, 'C:\\Program Files\\Git\\cmd'].join(';'),
    TEMP: tmp, TMP: tmp, HOME: home, USERPROFILE: home,
    APPDATA: appData, LOCALAPPDATA: localData,
    NPM_CONFIG_CACHE: path.join(npm, 'cache'),
    NPM_CONFIG_PREFIX: path.join(npm, 'prefix'),
    NPM_CONFIG_USERCONFIG: path.join(npm, 'user-config'),
    NPM_CONFIG_GLOBALCONFIG: path.join(npm, 'global-config'),
    NPM_CONFIG_UPDATE_NOTIFIER: 'false',
    NPM_CONFIG_FUND: 'false', NPM_CONFIG_AUDIT: 'false',
    PLAYWRIGHT_BROWSERS_PATH: '0',
    DEEPSEEK_BASE_URL: 'http://127.0.0.1:1',
  };
}

export function layout(root) {
  const run = path.resolve(root);
  return {
    run, source: path.join(run, 'source'),
    code: path.join(run, 'source', 'code'),
    studio: path.join(run, 'data', 'studio'),
    native: path.join(run, 'data', 'native-app'),
    harness: path.join(run, 'data', 'harness-app'),
    tools: path.join(run, 'tools'),
    state: path.join(run, 'state.json'),
    lock: path.join(run, 'control.lock'),
  };
}

export function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: options.timeout ?? 300000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    const why = result.error?.code || ('exit ' + result.status);
    throw new Error((options.label || path.basename(command)) + ' failed (' + why + ').');
  }
  return result.stdout;
}

export function requireRuntime(root) {
  const dirs = layout(root);
  for (const p of [dirs.code, dirs.studio, dirs.native, dirs.harness, dirs.tools]) {
    if (!existsSync(p)) throw new Error('The isolated runtime is incomplete.');
  }
  if (existsSync(path.join(dirs.code, '.env'))) {
    throw new Error('An .env file exists in the isolated baseline; refusing to start.');
  }
  return dirs;
}

export function argument(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return fallback;
  if (!process.argv[i + 1] || process.argv[i + 1].startsWith('--')) throw new Error('Missing --' + name);
  return process.argv[i + 1];
}
