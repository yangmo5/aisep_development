import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { releaseSources } from '../export/index.mjs';
import { fileHash, inspectRelease, manifestFile, ownedFile } from '../export/release-record.mjs';
import { digest } from '../runtime/storage.mjs';
import { planError, runSyncPlan } from './coord-plan.mjs';

const hash = /^[a-f0-9]{64}$/u;
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

function requireThat(ok, code, detail) {
  if (!ok) throw planError(code, detail);
}

function installationBasis(installation) {
  if (installation === undefined || installation?.kind === 'unknown') return { kind: 'unknown' };
  const { kind, directory, releaseHash, mapping } = installation ?? {};
  requireThat(['empty', 'installed'].includes(kind) && typeof directory === 'string' && directory.trim(),
    'DELIVERY_INSTALLATION_INPUT');
  if (kind === 'installed') {
    requireThat(typeof releaseHash === 'string' && hash.test(releaseHash) &&
      (mapping === undefined || (mapping !== null && typeof mapping === 'object' && !Array.isArray(mapping))),
    'DELIVERY_INSTALLATION_INPUT');
  }
  return { kind, directory: resolve(directory), releaseHash, mapping };
}

function emptyInstallation(directory) {
  const entry = lstatSync(directory, { throwIfNoEntry: false });
  if (!entry) requireThat(lstatSync(dirname(directory), { throwIfNoEntry: false })?.isDirectory(), 'DELIVERY_INSTALLATION_UNAVAILABLE');
  else requireThat(entry.isDirectory() && !readdirSync(directory).length, 'DELIVERY_INSTALLATION_OCCUPIED');
  return true;
}

function contains(root, target) {
  const path = relative(root, target);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function inspectInstalled({ directory, releaseHash }, number) {
  const { integrity, manifest } = inspectRelease(directory);
  requireThat(integrity === 'verified' && manifest.releaseHash === releaseHash && manifest.number + 1 === number,
    'DELIVERY_SOURCE_RELEASE');
  requireThat(ownedFile(directory, 'data', 'app.sqlite'), 'DELIVERY_SOURCE_DATABASE');
  return manifest;
}

function verifyPackage(directory, expected, receipt) {
  const { integrity, manifest } = inspectRelease(directory);
  const identity = ['number', 'hash', 'pageHash', 'uiHash', 'externHash', 'releaseHash'];
  requireThat(integrity === 'verified' && manifest.releaseHash === expected.releaseHash &&
    typeof receipt?.directory === 'string' && resolve(receipt.directory) === directory &&
    identity.every(key => receipt[key] === manifest[key]), 'DELIVERY_PACKAGE_MISMATCH');
  const folders = new Map();
  for (const path of [manifestFile, ...manifest.files.map(file => file.path)]) {
    let child = path, kind = 'file';
    for (;;) {
      const parent = posix.dirname(child);
      if (!folders.has(parent)) folders.set(parent, new Map());
      folders.get(parent).set(posix.basename(child), kind);
      if (parent === '.') break;
      child = parent;
      kind = 'directory';
    }
  }
  for (const [folder, entries] of folders) {
    const files = readdirSync(join(directory, folder), { withFileTypes: true });
    requireThat(files.length === entries.size && files.every(file => entries.get(file.name) ===
      (file.isFile() ? 'file' : file.isDirectory() ? 'directory' : 'unsupported')),
      'DELIVERY_PACKAGE_MISMATCH');
  }
  return manifest;
}

// The exported CLI rehearses on its own VACUUM copy. Running it in a second
// package keeps rehearsal state and databases out of the downloadable release.
// The caller supplies an authorized, isolated installation snapshot.
function rehearsePackage(directory, manifest, installation, source) {
  using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-rehearsal-'));
  for (const path of [manifestFile, ...manifest.files.map(file => file.path)]) {
    const input = ownedFile(directory, ...path.split('/'));
    requireThat(input, 'DELIVERY_PACKAGE_MISMATCH');
    const output = join(scratch.path, path);
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(input, output);
  }
  const candidate = inspectRelease(scratch.path);
  requireThat(candidate.integrity === 'verified' && candidate.manifest.releaseHash === manifest.releaseHash, 'DELIVERY_PACKAGE_MISMATCH');
  const args = ['app/cli.mjs', 'preview', installation.directory];
  if (installation.mapping !== undefined) {
    const map = join(scratch.path, 'mapping.json');
    writeFileSync(map, JSON.stringify(installation.mapping), { flag: 'wx' });
    args.push(map);
  }
  const result = spawnSync(process.execPath, args, { cwd: scratch.path, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  if (result.status !== 0) {
    let diagnosis;
    for (const line of result.stderr.trim().split(/\r?\n/u).reverse()) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === 'object' && typeof parsed.code === 'string') { diagnosis = parsed; break; }
      } catch { /* Skip non-JSON warnings on stderr. */ }
    }
    const code = typeof diagnosis?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(diagnosis.code)
      ? diagnosis.code : 'DELIVERY_REHEARSAL_FAILED';
    throw planError(code, { ...(Array.isArray(diagnosis?.blocked) && { blocked: diagnosis.blocked }) });
  }
  let review;
  try { review = JSON.parse(result.stdout); } catch { throw planError('DELIVERY_REHEARSAL_EVIDENCE'); }
  const { proof, from, to, stats, impact } = review;
  const evidenceFile = typeof proof === 'string' && hash.test(proof) && ownedFile(scratch.path, 'rehearsals', `${proof}.json`);
  requireThat(evidenceFile && from === source.number && to === manifest.number, 'DELIVERY_REHEARSAL_EVIDENCE');
  const evidence = readJson(evidenceFile);
  const snapshot = /^[0-9a-f-]{36}$/u.test(evidence.id) && ownedFile(scratch.path, 'rehearsals', evidence.id, 'app.sqlite');
  requireThat(snapshot && digest(evidence) === proof && fileHash(readFileSync(snapshot)) === evidence.candidate &&
    evidence.base?.hash === source.hash && evidence.version?.hash === manifest.hash &&
    digest(stats) === digest(evidence.stats) && digest(impact) === digest(evidence.impact), 'DELIVERY_REHEARSAL_EVIDENCE');
  return { reviewDigest: proof, from, to, stats, impact, sourceReleaseHash: source.releaseHash, releaseHash: manifest.releaseHash };
}

const methods = {
  unknown: { method: 'contract', reason: 'DELIVERY_TARGET_UNKNOWN' },
  empty: { method: 'explore', reason: 'DELIVERY_CHECK_NEW_INSTALL' },
  installed: { method: 'migration', reason: 'DELIVERY_MIGRATION_REQUIRED' },
};

// Studio owns the existing confirmation gate. Its normal call supplies only
// a working version and a fresh export directory, so installation is unknown.
// An explicit installation describes an authorized isolated target, never a
// target to initialize or upgrade here. The original build receipt is returned.
export function runDelivery({ current, directory, orchestration, build, installation, checks = [] }) {
  requireThat(typeof directory === 'string' && directory.trim() && typeof build === 'function' &&
    current && Number.isSafeInteger(current.number) && current.number > 0 && Array.isArray(checks), 'DELIVERY_INPUT');
  const output = resolve(directory), basis = installationBasis(installation);
  requireThat(!basis.directory || (!contains(basis.directory, output) && !contains(output, basis.directory)), 'DELIVERY_DESTINATION');
  orchestration?.decide?.({ route: 'graph', ...methods[basis.kind], targets: ['release'],
    ...(basis.kind === 'installed' && { preserve: ['data'] }) });

  const delivered = ['checkPackage'];
  const tasks = [
    { id: 'assemble', stage: 'assemble', capability: 'sources', writes: ['expected-release'] },
    { id: 'package', stage: 'package', capability: 'export', reads: ['expected-release'], writes: ['release/files'] },
    { id: 'checkPackage', stage: 'checkPackage', capability: 'inventory', reads: ['expected-release', 'release/files'] },
  ];
  const capabilities = [
    { id: 'sources', executor: 'kernel', stages: ['assemble'], writes: ['expected-release'], run: () => {
      requireThat(!lstatSync(output, { throwIfNoEntry: false }), 'DELIVERY_DESTINATION');
      return releaseSources(current).manifest;
    } },
    { id: 'export', executor: 'kernel', stages: ['package'], reads: ['expected-release'], writes: ['release/files'],
      run: () => build() },
    { id: 'inventory', executor: 'kernel', stages: ['checkPackage'], reads: ['expected-release', 'release/files'], artifact: manifestFile,
      run: ({ assemble, package: built }) => verifyPackage(output, assemble.value, built.value) },
  ];
  if (basis.kind === 'empty') {
    tasks.push({ id: 'install', stage: 'install', reads: ['target'], run: () => emptyInstallation(basis.directory) });
    tasks.find(task => task.id === 'assemble').dependsOn = ['install'];
  }
  if (basis.kind === 'installed') {
    tasks.push({ id: 'preserve', stage: 'preserve', reads: ['source'], run: () => inspectInstalled(basis, current.number) },
      { id: 'preview', stage: 'preview', capability: 'rehearsal', reads: ['source', 'release/files'],
        dependsOn: ['preserve', 'checkPackage'], writes: ['release/checks/migration-preview.json'] });
    capabilities.push({ id: 'rehearsal', executor: 'tool', stages: ['preview'], reads: ['release/files', 'source'],
      writes: ['release/checks/migration-preview.json'], artifact: 'checks/migration-preview.json',
      run: ({ checkPackage, preserve }) => {
        const evidence = rehearsePackage(output, checkPackage.value, basis, preserve.value);
        inspectInstalled(basis, current.number);
        // This receipt describes a discarded rehearsal, so its digest cannot be used for cutover.
        const folder = join(output, 'checks');
        mkdirSync(folder);
        writeFileSync(join(folder, 'migration-preview.json'), JSON.stringify({ ...evidence, at: new Date().toISOString() }, null, 2) + '\n', { flag: 'wx' });
        return evidence;
      } });
    delivered.push('preview');
  }
  for (const check of checks) {
    const { id, run } = check ?? {};
    requireThat(typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u.test(id) && typeof run === 'function', 'DELIVERY_CHECK');
    const key = `check.${id}`;
    tasks.push({ id: key, stage: 'checkPackage', capability: key, dependsOn: ['checkPackage'], reads: ['release/files'] });
    capabilities.push({ id: key, executor: 'kernel', stages: ['checkPackage'], reads: ['release/files'],
      run: ({ checkPackage }) => run(structuredClone(checkPackage.value), output), validateOutput: value => value === true });
    delivered.push(key);
  }
  tasks.push({ id: 'deliver', stage: 'deliver', dependsOn: [...delivered, 'package'], artifact: manifestFile,
    run: ({ package: built }) => built.value });
  const results = runSyncPlan({ tasks, capabilities, orchestration });
  if (results.deliver.status === 'fulfilled') return results.deliver.value;
  throw Object.values(results).find(result => result.status === 'rejected')?.reason ?? results.deliver.reason;
}
