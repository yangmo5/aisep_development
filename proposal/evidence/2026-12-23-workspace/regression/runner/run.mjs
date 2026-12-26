import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync,
  realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { release } from 'node:os';
import { basename, delimiter, dirname, join, parse, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { changes, checkStagedFiles, refreshWorkspace, snapshot, stageWorkspace } from './sources.mjs';
import { stageTemporalFixtures } from './temporal-fixtures.mjs';

const runner = import.meta.dirname;
const evidence = dirname(runner);
const root = realpathSync.native(resolve(evidence, '../../../..'));
const now = () => new Date().toISOString();
const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const node = process.execPath;
const npm = join(dirname(node), 'node_modules/npm/bin/npm-cli.js');
const git = execFileSync(join(process.env.SystemRoot, 'System32/where.exe'), ['git.exe'],
  { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/u)[0];
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const netstat = join(process.env.SystemRoot, 'System32/netstat.exe');
for (const path of [ps, node, npm, git, chrome, netstat]) assert.ok(existsSync(path), path);

const standard = [
  ['10-kernel', 'code', 'npm', 'run', 'test:kernel'],
  ['20-code', 'code', 'npm', 'test'],
  ['40-studio-build', 'code/studio-prototype', 'npm', 'run', 'build'],
  ['30-studio-test', 'code/studio-prototype', 'npm', 'test'],
  ['50-studio-chrome', 'code/studio-prototype', 'node', '--test', '--test-concurrency=1', 'tests/*.browser.mjs'],
  ['60-code-chrome', 'code', 'npm', 'run', 'test:browser'],
];
const archived = ['70-archive-original', '.', 'node',
  'proposal/evidence/2026-12-23-intent-ui/expectation-input/time-only/verify-evidence.mjs'];
const combined = ['72-combined', '.', 'node', 'proposal/evidence/2026-12-23-workspace/combined/replay.mjs'];
const [name, ...parameters] = process.argv.slice(2);
assert.match(name ?? '', /^[a-z0-9-]+$/u);
const selected = parameters.filter(parameter => !parameter.startsWith('--'));
const option = name => parameters.find(parameter => parameter.startsWith(`--${name}=`))?.slice(name.length + 3);
const limitUnitProcessors = Number(option('processors') ?? process.env.AISEP_REGRESSION_UNIT_PROCESSORS ?? '9');
assert.ok(Number.isInteger(limitUnitProcessors) && limitUnitProcessors >= 0 && limitUnitProcessors <= 32);
const files = parameters.filter(parameter => parameter.startsWith('--test-file='))
  .map(parameter => parameter.slice('--test-file='.length));
const testRoot = option('test-root') ?? 'code';
const pattern = option('test-name');
assert.ok(['code', 'code/studio-prototype'].includes(testRoot));
for (const path of files) assert.match(path, /^(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:test|browser)\.mjs$/iu);
const diagnostic = ['80-targeted', testRoot, 'node', '--test', '--test-concurrency=1',
  ...(pattern ? [`--test-name-pattern=${pattern}`] : []), ...files];
const commands = selected.length ? selected.map(id =>
  [...standard, archived, combined].find(([stage]) => stage === id) ??
    (id === '71-archive-matrix' ? [id, '.', 'node', join(runner, 'replay.mjs')] : null) ??
    (id === '73-archive-bytes' ? [id, '.', 'node', join(runner, 'historical-bytes.mjs')] : null) ??
    (id === '80-targeted' && files.length ? diagnostic : null)) : standard;
assert.ok(commands.every(Boolean), 'Unknown stage');

const batch = join(evidence, name);
mkdirSync(batch);
const scratch = realpathSync.native(mkdtempSync(join(parse(root).root, 'ar-')));
const from = option('reuse') ?? process.env.AISEP_REGRESSION_FROM;
const refresh = parameters.includes('--refresh');
const verifyCopy = parameters.includes('--verify-copy');
assert.ok(!refresh || from, 'Refresh requires an earlier isolated workspace');
let reuse;
if (from) {
  assert.match(from, /^[a-z0-9-]+$/u);
  const source = join(evidence, from);
  const eventFile = join(source, 'events.jsonl');
  reuse = {
    source,
    ...JSON.parse(readFileSync(eventFile, 'utf8').split(/\r?\n/u)[0]),
    manifest: JSON.parse(readFileSync(join(source, 'source-before.json'), 'utf8')),
  };
  if (existsSync(join(source, 'reused-workspace.json'))) {
    reuse.scratch = dirname(reuse.workspace);
  }
  assert.ok(existsSync(join(source, 'source-after-staging.json')), 'Parent stage must finish copying first');
  if (refresh && !existsSync(join(source, 'result.json'))) {
    const stopped = JSON.parse(readFileSync(join(source, 'stop.json'), 'utf8'));
    assert.equal(stopped.candidate, reuse.manifest.digest);
    assert.equal(stopped.workspace, reuse.workspace);
    assert.equal(stopped.pid, reuse.pid);
    assert.equal(stopped.taskkillExit, 0);
    assert.deepEqual(stopped.remaining, []);
  }
  assert.equal(reuse.workspace, join(reuse.scratch, 'w'));
  assert.equal(dirname(reuse.scratch), parse(root).root);
  assert.match(basename(reuse.scratch), /^ar-[A-Za-z0-9]+$/u);
  assert.equal(realpathSync.native(reuse.workspace), reuse.workspace);
}
const workspace = reuse?.workspace ?? join(scratch, 'w');
const stamp = join(workspace, '.aisep-regression-fingerprint');
if (reuse && existsSync(stamp)) assert.equal(readFileSync(stamp, 'utf8'), reuse.manifest.digest);
const statuses = [];
const json = (path, data) => writeFileSync(join(batch, path), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const event = item => appendFileSync(join(batch, 'events.jsonl'), JSON.stringify({ at: now(), ...item }) + '\n');
function host() {
  const time = now();
  try {
    const raw = execFileSync(netstat, ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true, timeout: 12000 });
    const listeners = [...raw.matchAll(/^\s*TCP\s+(\S+):(\d+)\s+\S+:0\s+LISTENING\s+(\d+)\s*$/gimu)]
      .map(([, address, port, pid]) => ({ address, port: Number(port), pid: Number(pid) }));
    return { time, os: release(), listeners };
  } catch (failure) {
    return { time, os: release(), listeners: [], netstatError: failure.code ?? failure.message };
  }
}

function environment(temp) {
  const profile = join(temp, 'p');
  const system = process.env.SystemRoot;
  const env = Object.fromEntries(['ALLUSERSPROFILE', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
    'SystemDrive', 'OS', 'PROCESSOR_ARCHITECTURE'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, {
    SystemRoot: system, WINDIR: system, ComSpec: join(system, 'System32/cmd.exe'),
    PATH: [dirname(node), dirname(git), join(system, 'System32'), system, dirname(ps)].join(delimiter),
    PATHEXT: '.COM;.EXE;.BAT;.CMD', TEMP: temp, TMP: temp, TMPDIR: temp,
    USERPROFILE: profile, APPDATA: join(profile, 'AppData/Roaming'), LOCALAPPDATA: join(profile, 'AppData/Local'),
    CHROME_PATH: chrome, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL', GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0', npm_config_cache: join(temp, 'n'), npm_config_offline: 'true',
    npm_config_update_notifier: 'false', npm_config_userconfig: join(temp, 'u'), npm_config_globalconfig: join(temp, 'g'),
    NO_COLOR: '1', NODE_OPTIONS: `--test-reporter=tap --import=${pathToFileURL(join(runner, 'isolate.mjs')).href}`,
  });
  mkdirSync(env.APPDATA, { recursive: true });
  mkdirSync(env.LOCALAPPDATA, { recursive: true });
  for (const path of [env.npm_config_userconfig, env.npm_config_globalconfig]) writeFileSync(path, '', { flag: 'wx' });
  return env;
}

async function run(args, cwd, env, id) {
  const stdout = join(batch, id + '.stdout.log');
  const stderr = join(batch, id + '.stderr.log');
  const output = openSync(stdout, 'wx');
  const errors = openSync(stderr, 'wx');
  const started = now();
  let pid;
  let error;
  let exit;
  let signal;
  let affinity;
  const limit = ['10-kernel', '20-code', '30-studio-test'].includes(id) && limitUnitProcessors;
  try {
    let executable = node;
    let command = args;
    if (limit) {
      const mask = (2n ** BigInt(limit) - 1n).toString(16);
      const script = join(env.TEMP, 'limit.cmd');
      const job = join(batch, id + '-affinity.json');
      writeFileSync(job, JSON.stringify({ limit, mask, args }) + '\n', { flag: 'wx' });
      writeFileSync(script,
        `@echo off\r\nstart "" /b /wait /affinity ${mask} "%AISEP_REGRESSION_NODE_EXE%" "%AISEP_REGRESSION_JOB_ENTRY%"\r\nexit /b %errorlevel%\r\n`,
        { flag: 'wx' });
      env.AISEP_REGRESSION_JOB = job;
      env.AISEP_REGRESSION_NODE_EXE = node;
      env.AISEP_REGRESSION_JOB_ENTRY = join(runner, 'limited-child.mjs');
      executable = env.ComSpec;
      command = ['/d', '/c', script];
      affinity = { limit, mask };
    }
    const child = spawn(executable, command, { cwd, env, stdio: ['ignore', output, errors], windowsHide: true });
    pid = child.pid;
    child.once('error', failure => { error = { code: failure.code, message: failure.message }; });
    [exit, signal] = await new Promise(resolve => child.once('close', (...result) => resolve(result)));
  } finally {
    closeSync(output);
    closeSync(errors);
  }
  const hex = exit == null ? null : '0x' + (exit >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return { id, executable: node, cwd, args, started, finished: now(), pid, exit, signal, hex, error, affinity, stdout, stderr };
}

function tap(path) {
  const counts = {};
  const failures = [];
  const skips = [];
  for (const [index, line] of readFileSync(path, 'utf8').split(/\r?\n/u).entries()) {
    const count = /^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/u.exec(line);
    if (count) counts[count[1]] = Number(count[2]);
    if (/^\s*not ok \d+ - /u.test(line)) failures.push({ line: index + 1, text: line });
    if (/^\s*ok \d+ - .*\s# SKIP(?:\s|$)/iu.test(line)) skips.push({ line: index + 1, text: line });
  }
  return { counts, failures, skips };
}

function archiveAvailability(source, id) {
  const target = join(batch, id + '-availability');
  const archived = [];
  for (const flat of readdirSync(source, { withFileTypes: true })) {
    if (!flat.isDirectory()) continue;
    const root = join(source, flat.name);
    for (const file of readdirSync(root, { withFileTypes: true })) {
      if (!file.isFile() || !/^(?:chrome\.json|work-version\.json|[\w.-]+\.png)$/u.test(file.name)) continue;
      const directory = join(target, flat.name);
      mkdirSync(directory, { recursive: true });
      copyFileSync(join(root, file.name), join(directory, file.name));
      archived.push(`${flat.name}/${file.name}`);
    }
  }
  return archived;
}

const filesMatching = (directory, suffix) => readdirSync(join(workspace, directory))
  .filter(path => path.endsWith(suffix)).map(path => `${directory}/${path}`);
const setup = environment(join(scratch, 's'));
let before;
let after;
let error;
let initialHost;
let finalHost;
try {
  event({ event: 'setup-started', scratch, workspace, pid: process.pid, from, limitUnitProcessors });
  before = reuse && !refresh ? reuse.manifest : snapshot(git, root, setup);
  json('source-before.json', before);
  if (reuse) {
    const temporalPath = existsSync(join(reuse.source, 'temporal-fixtures.json'))
      ? join(reuse.source, 'temporal-fixtures.json') : join(reuse.source, 'reused-workspace.json');
    const temporalRecord = JSON.parse(readFileSync(temporalPath, 'utf8'));
    const temporal = Array.isArray(temporalRecord) ? temporalRecord : temporalRecord.temporal;
    const updated = refresh ? refreshWorkspace(root, workspace, reuse.manifest, before) : undefined;
    json('reused-workspace.json', { from, workspace, candidate: before.digest,
      temporal, updated });
  } else {
    stageWorkspace({ git, root, env: setup, workspace, before });
    json('temporal-fixtures.json', stageTemporalFixtures(root, workspace));
  }
  writeFileSync(stamp, before.digest);
  const captured = reuse && !refresh ? JSON.parse(readFileSync(join(reuse.source, 'source-after-staging.json'), 'utf8'))
    : snapshot(git, root, setup);
  json('source-after-staging.json', captured);
  json('staging-drift.json', changes(before, captured));
  let previous = captured;

  const scripts = ['code', 'code/studio-prototype'].map(directory =>
    JSON.parse(readFileSync(join(workspace, directory, 'package.json'), 'utf8')).scripts);
  for (const [index, names] of [[0, ['test:kernel', 'test', 'test:browser']], [1, ['test', 'build']]]) {
    for (const script of names) {
      assert.equal(typeof scripts[index][script], 'string');
      for (const prefix of ['pre', 'post']) assert.ok(!scripts[index][prefix + script], `Unreviewed ${prefix}${script}`);
    }
  }
  assert.match(scripts[0]['test:browser'], /--test-concurrency=1/u);
  const studioChrome = filesMatching('code/studio-prototype/tests', '.browser.mjs');
  const codeChrome = ['code/test', 'code/kernel/test'].flatMap(directory => filesMatching(directory, '.browser.mjs'));
  const requireCode = createRequire(join(workspace, 'code/package.json'));
  const requireStudio = createRequire(join(workspace, 'code/studio-prototype/package.json'));
  initialHost = host();
  const npmVersion = execFileSync(node, [npm, '--version'], { cwd: workspace, env: setup, encoding: 'utf8',
    windowsHide: true }).trim();
  json('environment.json', { node: process.version, sqlite: process.versions.sqlite, npm: npmVersion, chrome,
    playwright: requireCode('playwright/package.json').version, vite: requireStudio('vite/package.json').version,
    react: requireStudio('react/package.json').version, workspace, scripts, studioChrome, codeChrome, initialHost });
  const baselinePorts = initialHost.listeners.map(listener => listener.port);
  const initialPortSet = new Set(baselinePorts);
  for (const path of [...studioChrome, ...codeChrome]) {
    const source = readFileSync(join(workspace, path), 'utf8');
    for (const [, port] of source.matchAll(/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)\b/gu)) {
      assert.ok(!initialPortSet.has(Number(port)) && ![4327, 4383, 4385].includes(Number(port)),
        `Browser test contains a fixed existing Studio/host port in ${path}`);
    }
  }

  for (const [id, directory, tool, ...command] of commands) {
    const temp = join(scratch, 't' + id.slice(0, 2));
    const env = environment(temp);
    const hostBefore = host();
    env.AISEP_REGRESSION_PROTECTED_PORTS = [...new Set([...baselinePorts, ...hostBefore.listeners.map(x => x.port)])].join(',');
    env.AISEP_FINAL_TRACE = join(batch, id + '-trace');
    mkdirSync(env.AISEP_FINAL_TRACE);
    for (const [key, suffix] of [
      ['AISEP_NAVIGATION_EVIDENCE', 'navigation'], ['AISEP_LIBRARY_EVIDENCE', 'library'], ['AISEP_RULES_EVIDENCE', 'rules'],
    ]) if (id === '50-studio-chrome') env[key] = join(batch, id + '-' + suffix);
    if (id === '60-code-chrome' || (id === '80-targeted' && files.includes('kernel/test/action-availability.browser.mjs'))) {
      env.AISEP_AVAILABILITY_EVIDENCE = join(temp, 'v');
      mkdirSync(env.AISEP_AVAILABILITY_EVIDENCE);
    }
    if (id === '60-code-chrome' || (id === '80-targeted' && files.includes('kernel/test/ui-layout-comparison.browser.mjs'))) {
      env.AISEP_LAYOUT_EVIDENCE = join(batch, id + '-layout');
    }
    if (id === '80-targeted' && parameters.includes('--trace-pick')) {
      env.NODE_OPTIONS += ` --import=${pathToFileURL(join(runner, 'pick-trace.mjs')).href}`;
      env.AISEP_REGRESSION_PICK_TRACE = join(batch, 'pick-events.jsonl');
    }
    if (id === '80-targeted' && parameters.includes('--trace-draft')) {
      env.NODE_OPTIONS += ` --import=${pathToFileURL(join(runner, 'draft-trace.mjs')).href}`;
      env.AISEP_REGRESSION_DRAFT_TRACE = join(batch, 'draft-events.jsonl');
    }
    const cwd = join(workspace, directory);
    const args = tool === 'npm' ? [npm, ...command] : command;
    if (id === '10-kernel' || id === '20-code') {
      const dataDir = join(temp, 'path-probe', '本地 项目');
      mkdirSync(dataDir, { recursive: true });
      for (const path of [cwd, temp, dataDir]) {
        assert.doesNotMatch(path, /~\d+(?:[\\/]|$)/u);
        assert.equal(path, realpathSync.native(path));
      }
      assert.equal(env.TEMP, temp);
      assert.equal(env.TMP, temp);
      assert.equal(env.TMPDIR, temp);
      json(id + '-canonical-paths.json', { cwd, TEMP: env.TEMP, TMP: env.TMP, TMPDIR: env.TMPDIR, dataDir });
    }
    event({ event: 'stage-started', id, cwd, args, temp, candidate: before.digest });
    console.log(id, 'started', workspace, before.digest);
    const result = await run(args, cwd, env, id);
    if (env.AISEP_AVAILABILITY_EVIDENCE) {
      result.availabilityArtifacts = archiveAvailability(env.AISEP_AVAILABILITY_EVIDENCE, id);
    }
    const hostAfter = host();
    const current = snapshot(git, root, setup);
    const drift = changes(previous, current);
    previous = current;
    if (id.endsWith('chrome') || id === '10-kernel' || id === '20-code' || id === '30-studio-test' || id === '80-targeted') {
      result.tap = tap(result.stdout);
    }
    if (id === '40-studio-build' && result.exit === 0) {
      result.artifacts = ['client/index.html', 'server/index.js', '.openai/hosting.json', 'AISEP.html'].map(path => {
        const bytes = readFileSync(join(cwd, 'dist', path));
        return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
      });
    }
    Object.assign(result, { candidate: before.digest, hostBefore, hostAfter, liveTree: current.digest, drift });
    statuses.push(result);
    json(id + '.json', result);
    if (drift.changed.length || drift.headChanged) json(id + '-live-tree.json', current);
    event({ event: 'stage-closed', id, exit: result.exit, signal: result.signal, counts: result.tap?.counts, drift });
    console.log(id, result.hex, JSON.stringify(result.tap?.counts ?? {}));
  }
  if (verifyCopy) {
    const differences = checkStagedFiles(workspace, before);
    json('candidate-readback.json', { candidate: before.digest, entries: before.files.length, differences });
    assert.deepEqual(differences, [], 'The staged source or frozen archive changed during the test run');
  }
} catch (failure) {
  error = failure.stack;
  event({ event: 'runner-error', error });
  console.error(error);
} finally {
  after = snapshot(git, root, setup);
  json('source-after.json', after);
  finalHost = host();
  const status = statuses.every(result => result.exit === 0 && (!result.tap || Number.isInteger(result.tap.counts.tests)));
  json('result.json', { complete: !error && statuses.length === commands.length, status, error, scratch, workspace,
    candidate: before?.digest, current: after.digest, drift: before && changes(before, after), finalHost, statuses });
  process.exitCode = !error && status ? 0 : 1;
}
