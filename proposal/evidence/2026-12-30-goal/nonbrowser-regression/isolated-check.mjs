// Run with an unused label: node isolated-check.mjs <label> [--python=<path>] [--focused].
// Copies public source, installed dependencies and named synthetic archives only.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const label = process.argv[2];
if (!/^[a-z0-9-]+$/u.test(label ?? '')) throw new Error('Provide an unused lowercase run label');
const options = process.argv.slice(3);
const pythonArg = options.find(option => option.startsWith('--python='));
if (options.some(option => option !== '--focused' && !option.startsWith('--python=')) ||
    options.filter(option => option.startsWith('--python=')).length > 1) throw new Error('Use --python=<isolated-python-executable> and/or --focused');
const focused = options.includes('--focused');
const python = pythonArg ? resolve(pythonArg.slice('--python='.length)) : null;
if (python && (!existsSync(python) || !/^python(?:\.exe)?$/iu.test(basename(python)))) throw new Error('Isolated Python not found');
const repo = resolve(import.meta.dirname, '../../../..');
const output = import.meta.dirname;
const resultFile = join(output, `${label}-result.json`);
const manifestFile = join(output, `${label}-sha256.txt`);
if (existsSync(resultFile) || existsSync(manifestFile)) throw new Error('Run label already used');
// Vite compares normalized real paths; Windows 8.3 aliases can yield false 403s.
const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'aisep-r7-'));
const source = join(repo, 'code'), target = join(root, 'code');
const forbiddenNames = new Set(['.env', '.npmrc', '.git', '.vite', 'runtime-policy.json']);
const canonicalPath = file => process.platform === 'win32' ? resolve(file).toLowerCase() : resolve(file);
const forbiddenPaths = new Set([join(source, 'data'), join(source, 'studio-prototype', 'dist'), join(source, 'coverage')].map(canonicalPath));
const filter = file => {
  const name = basename(file), lower = name.toLowerCase();
  if (forbiddenPaths.has(canonicalPath(file)) || forbiddenNames.has(lower) ||
      (/^\.env\./u.test(lower) && lower !== '.env.example') || /^\.npmrc\./u.test(lower) ||
      lower.endsWith('.local')) return false;
  return !lstatSync(file).isSymbolicLink();
};
const startedAt = new Date().toISOString();
mkdirSync(target);
for (const name of ['kernel', 'server', 'shared', 'studio-prototype', 'test', 'docs', 'software_engineering_templates', 'node_modules',
  'package.json', 'package-lock.json', 'README.md', 'studio-config.mjs', 'trial-backend.mjs', '.env.example']) {
  cpSync(join(source, name), join(target, name), { recursive:true, filter, errorOnExist:true });
}
for (const dependency of ['node_modules/acorn/dist/acorn.mjs', 'studio-prototype/node_modules/vite/package.json']) {
  if (!existsSync(join(target, dependency))) throw new Error(`Missing snapshot dependency: ${dependency}`);
}
// Do not silently edit the snapshot to mask newly introduced hard-coded paths.
// This checks the known absolute workspace spelling; it is not a sandbox or a
// complete static analysis of writes. Relative archive inputs remain untouched.
let auditedTestFiles = 0;
function auditTestOutputs(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes:true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) { auditTestOutputs(file); continue; }
    if (!entry.isFile() || !/\.(?:mjs|js|jsx)$/u.test(entry.name)) continue;
    const content = readFileSync(file, 'utf8');
    auditedTestFiles++;
    if (/E:[\\/]+AISEP_New[\\/]+/iu.test(content)) throw new Error(`Hard-coded workspace path in ${relative(target, file)}`);
  }
}
for (const path of ['kernel/test', 'test', 'studio-prototype/tests']) auditTestOutputs(join(target, path));
const fixtureRoot = join(root, 'proposal/evidence');
for (const name of ['2026-12-21-G2', '2026-12-21-K5', '2026-12-21-K5-check', '2026-12-21-K6',
  '2026-12-21-K7', '2026-12-21-K8', '2026-12-21-K9', '2026-12-21-U1']) {
  const from = join(repo, 'proposal/evidence', name);
  const fixtureFilter = file => filter(file) && (name !== '2026-12-21-G2' || lstatSync(file).isDirectory() ||
    basename(file) === 'contract-failure-2.json' || (basename(resolve(file, '..')) === 'raw' && file.endsWith('.txt')));
  if (existsSync(from)) cpSync(from, join(fixtureRoot, name), { recursive:true, filter:fixtureFilter, errorOnExist:true });
}
// These two archived Studio experiments are documented synthetic projects.
// Copy only the exact contract/presentation values exercised by the tests;
// never copy their databases, trial rows, settings or model transcripts.
const sha256 = value => createHash('sha256').update(value).digest('hex');
const equipmentSource = join(repo, 'proposal/evidence/2026-12-30-goal/routing-effort/studio/workbench.json');
const qaSource = join(repo, 'tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3/kernel/working.sqlite');
if (!existsSync(equipmentSource) || !existsSync(qaSource) || existsSync(`${qaSource}-wal`)) {
  throw new Error('Required synthetic archives are absent or the QA archive is still being written');
}
const equipmentRaw = readFileSync(equipmentSource);
const equipment = JSON.parse(equipmentRaw);
const current = equipment.kernel?.current;
if (!current?.contract || !current?.presentation) throw new Error('Synthetic equipment archive lacks its frozen contract or presentation');
const equipmentTarget = join(fixtureRoot, '2026-12-30-goal/routing-effort/studio/workbench.json');
mkdirSync(dirname(equipmentTarget), { recursive:true });
writeFileSync(equipmentTarget, JSON.stringify({ kernel:{ current:{ contract:current.contract,
  presentation:current.presentation, labels:current.labels || {} }, actors:equipment.kernel.actors } }) + '\n');
const qaSourceSha = sha256(readFileSync(qaSource));
let qaVersion;
{
  using db = new DatabaseSync(qaSource, { readOnly:true });
  qaVersion = db.prepare('SELECT number, spec FROM _versions ORDER BY number DESC LIMIT 1').get();
}
if (!qaVersion || typeof qaVersion.spec !== 'string' || sha256(readFileSync(qaSource)) !== qaSourceSha) {
  throw new Error('Synthetic QA archive changed during the read or lacks the expected version');
}
const qaTarget = join(fixtureRoot, '2026-12-30-goal/synthetic-qa/working.sqlite');
mkdirSync(dirname(qaTarget), { recursive:true });
{
  using db = new DatabaseSync(qaTarget);
  db.exec('CREATE TABLE _versions (number INTEGER PRIMARY KEY, spec TEXT NOT NULL)');
  db.prepare('INSERT INTO _versions(number, spec) VALUES (?, ?)').run(qaVersion.number, qaVersion.spec);
}
const fixtureSources = {
  equipment: { sourceSha256:sha256(equipmentRaw), fields:['contract','presentation','labels','actors'] },
  qa: { sourceSha256:qaSourceSha, version:qaVersion.number, fields:['_versions.number','_versions.spec'] },
};
if (focused) {
  // G7/G9 browser checks need the documented synthetic device-booking archive
  // and its recorded page. Back up the database read-only into the snapshot.
  const relativeDb = '2026-12-30-goal/routing-effort/isolated-data/studio/projects/p_20261229_8509e5/kernel/working.sqlite';
  const relativePage = '2026-12-30-goal/time-input/live-local-patch/presentation.json';
  const sourceDb = join(repo, 'proposal/evidence', relativeDb), sourcePage = join(repo, 'proposal/evidence', relativePage);
  if (!existsSync(sourceDb) || existsSync(`${sourceDb}-wal`) || !existsSync(sourcePage)) throw new Error('Focused synthetic browser archives unavailable or active');
  const dbHash = sha256(readFileSync(sourceDb)), pageBytes = readFileSync(sourcePage);
  const targetDb = join(fixtureRoot, relativeDb), targetPage = join(fixtureRoot, relativePage);
  mkdirSync(dirname(targetDb), { recursive:true });
  mkdirSync(dirname(targetPage), { recursive:true });
  const db = new DatabaseSync(sourceDb, { readOnly:true });
  try { await backup(db, targetDb); } finally { db.close(); }
  if (sha256(readFileSync(sourceDb)) !== dbHash || existsSync(`${sourceDb}-wal`)) throw new Error('Synthetic browser archive changed during backup');
  writeFileSync(targetPage, pageBytes, { flag:'wx' });
  fixtureSources.focusedBrowser = { databaseSourceSha256:dbHash, pageSourceSha256:sha256(pageBytes), mode:'read-only backup of documented synthetic archive' };
}
const files = [];
function collect(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes:true })) {
    if (entry.name === 'node_modules' || (dir === join(target, 'studio-prototype') && entry.name === 'dist')) continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) collect(file);
    else if (entry.isFile()) files.push(file);
  }
}
collect(target); collect(fixtureRoot);
const entries = files.map(file => [relative(root, file).replaceAll('\\', '/'),
  createHash('sha256').update(readFileSync(file)).digest('hex')]).sort(([a],[b]) => a.localeCompare(b, 'en'));
const manifest = entries.map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n';
writeFileSync(manifestFile, manifest, { flag:'wx' });
const manifestSha256 = createHash('sha256').update(manifest).digest('hex');
const home = join(root, 'home'), temp = join(root, 'tmp');
mkdirSync(home); mkdirSync(temp);
// Windows programs also resolve per-profile AppData via USERPROFILE. Empty
// directory scaffolding avoids first-launch Chrome failures in a fresh HOME.
if (process.platform === 'win32') {
  mkdirSync(join(home, 'AppData', 'Local'), { recursive:true });
  mkdirSync(join(home, 'AppData', 'LocalLow'), { recursive:true });
}
const userConfig = join(home, 'user.npmrc'), globalConfig = join(home, 'global.npmrc');
writeFileSync(userConfig, ''); writeFileSync(globalConfig, '');
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
Object.assign(env, { HOME:home, USERPROFILE:home, APPDATA:home, LOCALAPPDATA:home, TEMP:temp, TMP:temp,
  PYTHONNOUSERSITE:'1', npm_config_userconfig:userConfig, npm_config_globalconfig:globalConfig, npm_config_cache:join(root, 'npm-cache'),
  AISEP_QA_ARCHIVE:qaTarget });
if (python) for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') env[key] = dirname(python) + delimiter + env[key];
const steps = focused ? [
  ['focused-kernel', 'node --test --test-concurrency=1 kernel/test/evolution-scope.test.mjs kernel/test/expectation-action-mapping.test.mjs kernel/test/outcome-anchor-q6.test.mjs kernel/test/outcome-audit-recovery-q5.test.mjs kernel/test/preservation-operation-bridge-q7.test.mjs kernel/test/preservation-outcome-evidence.test.mjs kernel/test/g4-intake-access.test.mjs kernel/test/g4-text-expression.test.mjs kernel/test/g6-trim-prompt.test.mjs'],
  ['focused-browser', 'node --test --test-concurrency=1 kernel/test/g5-native-guard.browser.mjs kernel/test/g6-focus-refresh.browser.mjs kernel/test/g6-visibility.browser.mjs kernel/test/g7-disclosure.browser.mjs'],
  ['focused-browser-archives', 'node --test --test-concurrency=1 kernel/test/g6-studio-visibility.browser.mjs kernel/test/g7-time-input.browser.mjs kernel/test/g7-studio-time.browser.mjs kernel/test/g9-readback.browser.mjs'],
  ['focused-studio', 'node --test --test-name-pattern=wide studio-prototype/tests/project-understanding.browser.mjs'],
] : [
  ['kernel', 'node --test --test-concurrency=4 test/*.test.mjs kernel/test/*.test.mjs'],
  ['studio-build', 'npm --prefix studio-prototype run build'],
  ['studio-test', 'npm --prefix studio-prototype test'],
];
const diagnostic = join(repo, 'tmp/goal-20261230/evolution-v2/tests/preservation-failure.json');
function diagnosticFingerprint() {
  if (!existsSync(diagnostic)) return null;
  const before = statSync(diagnostic);
  const sha = createHash('sha256').update(readFileSync(diagnostic)).digest('hex');
  const after = statSync(diagnostic);
  return { sha256:sha, bytes:after.size, modifiedAt:after.mtime.toISOString(), stableDuringRead:before.size === after.size && before.mtimeMs === after.mtimeMs };
}
const diagnosticBefore = diagnosticFingerprint();
const results = [];
for (const [name, command] of steps) {
  const fd = openSync(join(output, `${label}-${name}.log`), 'wx');
  const stepStart = new Date().toISOString();
  const child = spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', command], {
    cwd:target, env, windowsHide:true, stdio:['ignore', fd, fd],
  });
  const outcome = await new Promise(done => {
    child.once('error', error => done({ status:null, signal:null, error:error.code ?? 'SPAWN_FAILED' }));
    child.once('close', (status, signal) => done({ status, signal, error:null }));
  });
  closeSync(fd);
  results.push({ name, command, startedAt:stepStart, finishedAt:new Date().toISOString(), ...outcome });
  console.log(`${name}: exit=${outcome.status ?? 'unknown'} error=${outcome.error ?? 'none'}`);
}
const result = { mode:'isolated-snapshot', startedAt, finishedAt:new Date().toISOString(), node:process.version,
  files:entries.length, manifestSha256, python, focused, snapshotRoot:root, fixtureSources, auditedTestFiles,
  diagnosticBefore, diagnosticAfter:diagnosticFingerprint(), steps:results,
  note:'Snapshot copies selected source, public .env.example, dependencies and named archives, plus minimal data from two documented synthetic fixtures; no local env, runtime policy or real project data. HOME and npm configs are isolated. The known absolute workspace path is rejected rather than rewritten; this audit is not an OS filesystem sandbox. Concurrent source edits can make the copy non-atomic.' };
writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
console.log(`manifest=${manifestSha256}`);
if (results.some(step => step.status !== 0 || step.error)) process.exitCode = 1;
