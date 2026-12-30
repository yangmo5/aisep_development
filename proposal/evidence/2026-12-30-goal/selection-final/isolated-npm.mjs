// Run only with --run. Copy no local environment, projects, or private config.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';

if (!/^--run(?:=[23])?$/u.test(process.argv[2] ?? '')) throw new Error('Explicit --run or --run=2/3 required');
const repo = resolve(import.meta.dirname, '../../../..');
const output = import.meta.dirname;
const suffix = process.argv[2].includes('=') ? `-${process.argv[2].split('=')[1]}` : '';
const log = join(output, `isolated-npm${suffix}.log`);
const resultFile = join(output, `isolated-npm-result${suffix}.json`);
if (existsSync(log) || existsSync(resultFile)) throw new Error('Existing run is never overwritten');
const root = mkdtempSync(join(tmpdir(), 'aisep-r5-snapshot-'));
const source = join(repo, 'code'), target = join(root, 'code');
const skipNames = new Set(['.env', '.npmrc', '.git', '.vite']);
const skipPaths = new Set([join(source, 'data'), join(source, 'studio-prototype', 'dist'), join(source, 'coverage')].map(path => resolve(path)));
const filter = file => {
  const name = basename(file);
  if (skipPaths.has(resolve(file)) || skipNames.has(name) || /^\.env\./iu.test(name) && name !== '.env.example' ||
      /^\.npmrc\./iu.test(name) || name.toLowerCase().endsWith('.local')) return false;
  return !lstatSync(file).isSymbolicLink();
};
mkdirSync(target);
for (const name of ['kernel', 'server', 'shared', 'studio-prototype', 'test', 'docs', 'software_engineering_templates', 'node_modules',
  'package.json', 'package-lock.json', 'README.md', 'studio-config.mjs', 'trial-backend.mjs']) {
  cpSync(join(source, name), join(target, name), { recursive:true, filter, errorOnExist:true });
}
for (const dependency of ['node_modules/acorn/dist/acorn.mjs', 'studio-prototype/node_modules/vite/package.json']) {
  if (!existsSync(join(target, dependency))) throw new Error(`Missing snapshot dependency: ${dependency}`);
}
const fixtureRoot = join(root, 'proposal/evidence');
for (const name of ['2026-12-21-G2', '2026-12-21-K5', '2026-12-21-K5-check', '2026-12-21-K6',
  '2026-12-21-K7', '2026-12-21-K8', '2026-12-21-K9', '2026-12-21-U1']) {
  const from = join(repo, 'proposal/evidence', name);
  if (existsSync(from)) cpSync(from, join(fixtureRoot, name), { recursive:true, filter, errorOnExist:true });
}
const files = [];
function collect(dir) {
  for (const entry of readdirSync(dir, { withFileTypes:true })) {
    if (['node_modules', 'dist'].includes(entry.name)) continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) collect(file);
    else if (entry.isFile()) files.push(file);
  }
}
collect(target);
const entries = files.map(file => [relative(target, file).replaceAll('\\', '/'),
  createHash('sha256').update(readFileSync(file)).digest('hex')]).sort(([a],[b]) => a.localeCompare(b, 'en'));
const manifest = entries.map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n';
writeFileSync(join(output, `isolated-code-sha256${suffix}.txt`), manifest, { flag:'wx' });
const hash = createHash('sha256').update(manifest).digest('hex');
const home = join(root, 'home'), temp = join(root, 'tmp');
mkdirSync(home); mkdirSync(temp);
const userConfig = join(home, 'user.npmrc'), globalConfig = join(home, 'global.npmrc');
writeFileSync(userConfig, ''); writeFileSync(globalConfig, '');
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
Object.assign(env, { HOME:home, USERPROFILE:home, APPDATA:home, LOCALAPPDATA:home, TEMP:temp, TMP:temp,
  npm_config_userconfig:userConfig, npm_config_globalconfig:globalConfig, npm_config_cache:join(root, 'npm-cache') });
const fd = openSync(log, 'wx');
const startedAt = new Date().toISOString();
const child = spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'npm test'], {
  cwd:target, env, windowsHide:true, stdio:['ignore', fd, fd],
});
const outcome = await new Promise(resolve => {
  child.once('error', error => resolve({ status:null, signal:null, error:error.code ?? 'SPAWN_FAILED' }));
  child.once('close', (status, signal) => resolve({ status, signal, error:null }));
});
closeSync(fd);
const result = { ...outcome, mode:'isolated-snapshot', startedAt, finishedAt:new Date().toISOString(),
  node:process.version, sourceFiles:entries.length, manifestSha256:hash,
  note:'Source and selected archived fixtures copied; local env, config, project data and browser tests excluded. HOME, npm config, cache and temporary files are isolated.' };
writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
console.log(`Isolated npm test exit=${result.status ?? 'unknown'} error=${result.error ?? 'none'}; manifest=${hash}`);
