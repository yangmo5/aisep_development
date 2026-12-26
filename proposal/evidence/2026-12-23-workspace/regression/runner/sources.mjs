import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

export const k7 = '073af59eea105770ae65184659ea22ae583d68bd';
const archive = 'proposal/evidence/';
const fixtureDirs = [
  '2026-12-15-activities/', '2026-12-15-model-length/', '2026-12-15-probes/',
  '2026-12-21-G2/live/', '2026-12-21-U1/live/run-2/L2/', '2026-12-21-K5/live/',
  '2026-12-21-K5-check/repair/', '2026-12-21-K5-check/signup/', '2026-12-21-K6/live-2/',
  '2026-12-21-K7/verified/', '2026-12-21-K8/', '2026-12-21-K9/',
  ...['lab', 'frame', 'practice', 'shipment', 'expense', 'points-r5-live']
    .map(name => `2026-12-23-intent-ui/studio/${name}/requests/`),
  '2026-12-23-intent-ui/outcome-review/live/19/',
  '2026-12-23-intent-ui/contract-time/filtered-action/existing-protocol/d-contract.json',
  '2026-12-23-intent-ui/contract-time/filtered-action/existing-protocol/result.json',
  '2026-12-23-intent-ui/studio/poll-slots/receipt.json',
  '2026-12-23-intent-ui/studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/',
  '2026-12-23-intent-ui/expectation-input/lab-r3-corrected.json',
  '2026-12-23-intent-ui/expectation-input/live-correction/live/launch-1.json',
  '2026-12-23-intent-ui/expectation-input/live-correction/live/raw/01.txt',
  '2026-12-23-intent-ui/expectation-input/live-correction/live/usage.jsonl',
  '2026-12-23-intent-ui/expectation-input/time-only/',
  '2026-12-23-workspace/continuity/cases.mjs',
  '2026-12-23-workspace/live/note.request.json',
  '2026-12-23-workspace/live/future.request.json',
  '2026-12-23-workspace/availability/stock-low-limit-01/candidate.html',
  '2026-12-23-workspace/availability/stock-low-limit-01/work-version.json',
  '2026-12-23-workspace/identity/page-edits.json',
  ...['recovery/practice-fence', 'runs/score'].flatMap(name =>
    ['contract.json', 'ui/index.html'].map(path => `2026-12-23-workspace/visual/second/${name}/snapshot/${path}`)),
  ...['expense-layout-model', 'expense-note-model'].flatMap(name =>
    ['contract.json', 'ui/index.html'].map(path => `2026-12-23-workspace/visual/candidates/${name}/${path}`)),
  '2026-12-23-workspace/combined/replay.mjs',
  ...[
    'native/main/6f46d9b9-adcd-4dbc-8108-7e0ba7fafc88/raw/02.txt',
    ...['expectation-input.json', 'contract-before-alignment.json']
      .map(path => `native/main/df0ee945-e730-49dc-bd9d-117db3b90172/${path}`),
    ...['comparison.json', 'expectation-actor-retry.json', 'expectation-failure-1.json',
      'expectation-sample-corrections.json', 'expectations-corrected.json', 'expectations.json',
      'observations-1.json', 'observations-corrected.json']
      .map(path => `actor-repair-01/replay-after-02/actor-reply/${path}`),
    'actor-repair-01/native/main/98b4220c-2788-40ea-a928-4321f1303964/raw/02.txt',
    ...['expectation-input.json', 'contract.json', 'comparison.json']
      .map(path => `actor-repair-01/native/main/db85017f-f0b7-4cac-aaaf-671f1bd8d3f5/${path}`),
  ].map(path => `2026-12-23-workspace/product/${path}`),
].map(path => archive + path);
const repoFiles = ['.gitattributes', '.gitignore', 'AGENTS.md', 'start-aisep.ps1'];
const scopePaths = ['code', ...repoFiles, ...fixtureDirs];
const omittedTrees = /^(?:code\/(?:data|agent-v1\/(?:data|tests\/\.tmp)|studio-prototype\/(?:dist|tests\/inspector-offline-[^/]+)))(?:\/|$)/u;
const untrackedSources = /^code\/(?:kernel\/|agent-v1\/(?:server|ui|tests)\/|studio-prototype\/).+\.(?:[cm]?js|jsx|tsx?|json|css|html|ps1)$/iu;

export function below(root, path) {
  const name = relative(root, path);
  return name !== '' && name !== '..' && !name.startsWith(`..${sep}`) && !isAbsolute(name);
}

function included(path) {
  if (omittedTrees.test(path) || /\.(?:sqlite[\w-]*|db|dmp)$/iu.test(path)) return false;
  return !path.split('/').some(part => part === '.git' || part === '.npmrc' || part === 'node_modules' ||
    part.startsWith('.g3-') || (/^\.env(?:\.|$)/iu.test(part) && part !== '.env.example'));
}

export function captureGit(git, root, env, args) {
  return execFileSync(git, ['-C', root, ...args], {
    env, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

function splitNull(value) {
  return value.split('\0').filter(Boolean);
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function inspectFile(root, path) {
  const source = join(root, path);
  if (!existsSync(source)) return { path, sha256: null, bytes: 0 };
  const info = lstatSync(source);
  if (!info.isFile() || !below(root, realpathSync(source))) throw new Error(`Source escaped the workspace: ${path}`);
  const bytes = readFileSync(source);
  return { path, sha256: hash(bytes), bytes: bytes.length };
}

export function snapshot(git, root, env) {
  const get = (...args) => captureGit(git, root, env, args);
  const names = new Set(splitNull(get('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...scopePaths)));
  const files = [...names].filter(included).sort().map(path => inspectFile(root, path));
  const dirty = splitNull(get('status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...scopePaths));
  const selected = splitNull(get('ls-files', '-z', '--others', '--exclude-standard', '--', 'code'))
    .filter(path => untrackedSources.test(path) && included(path)).sort();
  return {
    head: get('rev-parse', 'HEAD'), dirty, selected, files,
    sourceFiles: files.filter(file => !file.path.startsWith(archive)).length,
    fixtureFiles: files.filter(file => file.path.startsWith(archive)).length,
    digest: hash(JSON.stringify(files)),
  };
}

export function changes(before, after) {
  const old = new Map(before.files.map(file => [file.path, file.sha256]));
  const current = new Map(after.files.map(file => [file.path, file.sha256]));
  return {
    headChanged: before.head !== after.head,
    statusChanged: JSON.stringify(before.dirty) !== JSON.stringify(after.dirty),
    changed: [...new Set([...old.keys(), ...current.keys()])].filter(path => old.get(path) !== current.get(path)),
  };
}

export function checkStagedFiles(workspace, manifest) {
  return manifest.files.filter(file => inspectFile(workspace, file.path).sha256 !== file.sha256)
    .map(file => file.path);
}

export function stageWorkspace({ git, root, workspace, env, before }) {
  mkdirSync(workspace);
  for (const { path, sha256 } of before.files) {
    if (!sha256) continue;
    const source = join(root, path);
    const destination = join(workspace, path);
    if (!below(root, realpathSync(source))) throw new Error(`Staging path escaped: ${path}`);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
    if (hash(readFileSync(destination)) !== sha256) throw new Error(`Source changed during staging: ${path}`);
  }
  for (const path of ['code/node_modules', 'code/studio-prototype/node_modules']) {
    const dependencies = join(root, path);
    cpSync(dependencies, join(workspace, path), { recursive: true, filter: source => {
      const items = relative(dependencies, source).split(sep);
      if (items.some(part => /^(?:\.cache|\.vite(?:-temp)?|\.env(?:\..*)?|\.npmrc)$/iu.test(part))) return false;
      if (lstatSync(source).isSymbolicLink()) throw new Error(`Dependency has a link: ${path}/${items.join('/')}`);
      return true;
    } });
  }
  const get = (...args) => captureGit(git, workspace, env, args);
  get('init', '--quiet', '--template=');
  get('-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always', 'fetch', '--quiet',
    '--no-tags', '--depth=1', '--no-recurse-submodules', '--no-write-fetch-head', root, `${k7}:refs/heads/k7-fixture`);
  if (get('rev-parse', 'refs/heads/k7-fixture') !== k7 || !get('show', `${k7}:code/kernel/export/index.mjs`)) {
    throw new Error('The historical K7 object is unavailable in the isolated repository');
  }
  for (const path of [
    'code/.env', 'code/agent-v1/.env', 'code/studio-prototype/.env', 'code/studio-prototype/.npmrc',
    'code/data', 'code/agent-v1/data', 'code/agent-v1/tests/.tmp', 'code/studio-prototype/dist',
  ]) {
    if (existsSync(join(workspace, path))) throw new Error(`Unexpected local runtime input in staging: ${path}`);
  }
}

export function refreshWorkspace(root, workspace, before, after) {
  const previous = new Map(before.files.map(file => [file.path, file.sha256]));
  const current = new Map(after.files.map(file => [file.path, file.sha256]));
  const drift = changes(before, after);
  const updates = drift.changed.map(path => {
    const oldHash = previous.get(path) ?? null;
    const newHash = current.get(path) ?? null;
    const staged = join(workspace, path);
    if (!below(workspace, staged) || inspectFile(workspace, path).sha256 !== oldHash) {
      throw new Error(`The isolated baseline was modified: ${path}`);
    }
    if (!newHash) return { staged, oldHash };
    const source = join(root, path);
    if (!below(root, realpathSync(source))) throw new Error(`Unsafe source directory: ${path}`);
    const bytes = readFileSync(source);
    if (hash(bytes) !== newHash) throw new Error(`Source changed during refresh: ${path}`);
    mkdirSync(dirname(staged), { recursive: true });
    const parent = realpathSync(dirname(staged));
    if (parent !== workspace && !below(workspace, parent)) throw new Error(`Unsafe isolated directory: ${path}`);
    return { staged, bytes };
  });
  for (const { staged, oldHash, bytes } of updates) {
    if (bytes) writeFileSync(staged, bytes);
    else if (oldHash) unlinkSync(staged);
  }
  return drift;
}
