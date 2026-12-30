import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { releaseSources } from '../export/index.mjs';
import { fileHash, inspectRelease, manifestFile, ownedFile } from '../export/release-record.mjs';
import { digest } from '../runtime/storage.mjs';
import { planError, runSyncPlan } from './coord-plan.mjs';
import { normalizeExecutionBoundary } from '../orchestration/execution-boundary.mjs';
import { runLocalDeliveryPlan } from '../orchestration/local-delivery-plan.mjs';
import { prepareNativeAcceptance, runNativeAcceptance } from '../adapters/native-acceptance.mjs';

const hash = /^[a-f0-9]{64}$/u;
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const reservedCheckScopes = ['release', 'source', 'target', 'expected-release'];
const overlapsReserved = value => reservedCheckScopes.some(root => value === root || value.startsWith(`${root}/`) || root.startsWith(`${value}/`));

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

function sourceDataFingerprint(directory) {
  const files = ['app.sqlite', 'app.sqlite-wal', 'app.sqlite-journal'];
  const values = files.map((name, index) => {
    const path = join(directory, 'data', name);
    const exists = lstatSync(path, { throwIfNoEntry: false });
    if (!exists && index > 0) return null;
    const owned = ownedFile(directory, 'data', name);
    requireThat(owned, 'DELIVERY_SOURCE_DATABASE');
    return fileHash(readFileSync(owned));
  });
  return digest(values);
}

function verifyPackage(directory, expected, receipt, extras = [], handoff = false) {
  const { integrity, manifest } = inspectRelease(directory);
  const identity = ['number', 'hash', 'pageHash', 'uiHash', 'externHash', 'releaseHash'];
  requireThat(integrity === 'verified' && manifest.releaseHash === expected.releaseHash &&
    typeof receipt?.directory === 'string' && resolve(receipt.directory) === directory &&
    identity.every(key => receipt[key] === manifest[key]), 'DELIVERY_PACKAGE_MISMATCH');
  const folders = new Map();
  for (const path of [manifestFile, ...manifest.files.map(file => file.path), ...extras]) {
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
    if (handoff && folder === '.') requireThat(files.some(file => file.name === 'handoff' && file.isDirectory()), 'DELIVERY_PACKAGE_MISMATCH');
    const observed = handoff && folder === '.' ? files.filter(file => file.name !== 'handoff') : files;
    requireThat(observed.length === entries.size && observed.every(file => entries.get(file.name) ===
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
export function runDelivery({ current, directory, orchestration, build, installation, checks = [], maxConcurrency = 1, nativeAcceptance,
  prepareOnly = false, finalizeDelivery }) {
  requireThat(typeof directory === 'string' && directory.trim() && typeof build === 'function' &&
    current && Number.isSafeInteger(current.number) && current.number > 0 && Array.isArray(checks) &&
    Number.isInteger(maxConcurrency) && maxConcurrency >= 1 && maxConcurrency <= 4 && typeof prepareOnly === 'boolean' &&
    (finalizeDelivery === undefined || typeof finalizeDelivery === 'function') && !(prepareOnly && finalizeDelivery), 'DELIVERY_INPUT');
  const checkIds = new Set();
  for (const check of checks) {
    requireThat(typeof check?.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u.test(check.id) &&
      typeof check.run === 'function' && !checkIds.has(check.id), 'DELIVERY_CHECK');
    checkIds.add(check.id);
    if (maxConcurrency > 1 && check.boundary !== undefined) {
      const boundary = normalizeExecutionBoundary(check.boundary);
      requireThat(boundary && !boundary.writes.some(overlapsReserved), 'DELIVERY_CHECK_SCOPE');
    }
  }
  const acceptancePlan = nativeAcceptance === undefined ? null : prepareNativeAcceptance(current, nativeAcceptance);
  const output = resolve(directory), basis = installationBasis(installation);
  requireThat(!basis.directory || (!contains(basis.directory, output) && !contains(output, basis.directory)), 'DELIVERY_DESTINATION');
  orchestration?.decide?.({ route: 'graph', ...methods[basis.kind], targets: ['release'],
    ...(basis.kind === 'installed' && { preserve: ['data'] }) });

  let delivered = ['checkPackage'];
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
        const sourceDataHash = sourceDataFingerprint(basis.directory);
        const evidence = rehearsePackage(output, checkPackage.value, basis, preserve.value);
        inspectInstalled(basis, current.number);
        requireThat(sourceDataFingerprint(basis.directory) === sourceDataHash, 'DELIVERY_SOURCE_CHANGED');
        // This receipt describes a discarded rehearsal, so its digest cannot be used for cutover.
        const folder = join(output, 'checks');
        mkdirSync(folder);
        const file = join(folder, 'migration-preview.json');
        writeFileSync(file, JSON.stringify({ ...evidence, at: new Date().toISOString() }, null, 2) + '\n', { flag: 'wx' });
        return { ...evidence, evidenceHash: fileHash(readFileSync(file)), sourceDataHash };
      } });
    delivered.push('preview');
  }
  if (acceptancePlan) {
    // Prepare the handoff before the check so its failure prevents delivery.
    if (typeof nativeAcceptance.beforeCheck === 'function') {
      tasks.push({ id: 'handoff', stage: 'assemble', dependsOn: ['package'], reads: ['release/files'],
        run: () => { nativeAcceptance.beforeCheck(); return true; } });
    }
    tasks.push({ id: 'acceptance.native', stage: 'checkPackage', capability: 'nativeAcceptance',
      dependsOn: ['checkPackage', ...(typeof nativeAcceptance.beforeCheck === 'function' ? ['handoff'] : [])],
      reads: ['release/files'], writes: ['release/checks/native-acceptance.json'] });
    capabilities.push({ id: 'nativeAcceptance', executor: 'kernel', stages: ['checkPackage'],
      reads: ['release/files'], writes: ['release/checks/native-acceptance.json'], artifact: 'checks/native-acceptance.json',
      run: async ({ checkPackage }) => {
        const evidence = await runNativeAcceptance(output, checkPackage.value, acceptancePlan);
        try {
          const folder = join(output, 'checks');
          mkdirSync(folder, { recursive: true });
          const file = join(folder, 'native-acceptance.json');
          writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
          return { ...evidence, evidenceHash: fileHash(readFileSync(file)) };
        } catch (cause) {
          throw Object.assign(new Error('DELIVERY_NATIVE_ACCEPTANCE_EVIDENCE', { cause }),
            { code: 'DELIVERY_NATIVE_ACCEPTANCE_EVIDENCE', nativeAcceptance: evidence, deliveryStatus: 'blocked' });
        }
      } });
    delivered.push('acceptance.native');
  }
  for (const check of checks) {
    const { id, run } = check ?? {};
    requireThat(typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u.test(id) && typeof run === 'function', 'DELIVERY_CHECK');
    const key = `check.${id}`;
    const boundary = maxConcurrency > 1 ? normalizeExecutionBoundary(check.boundary) : null;
    const reads = [...new Set(['release/files', ...(boundary?.reads ?? [])])], writes = boundary?.writes ?? [];
    tasks.push({ id: key, stage: 'checkPackage', capability: key, dependsOn: ['checkPackage'], reads, writes, boundary });
    capabilities.push({ id: key, executor: 'kernel', stages: ['checkPackage'], reads, writes,
      run: ({ checkPackage }) => run(structuredClone(checkPackage.value), output), validateOutput: value => value === true });
    delivered.push(key);
  }
  if (checks.length || basis.kind === 'installed' || acceptancePlan) {
    const dependencies = [...new Set([...delivered, 'package'])];
    tasks.push({ id: 'checkFinal', stage: 'checkPackage', capability: 'finalInventory',
      dependsOn: dependencies, reads: ['release/files'] });
    capabilities.push({ id: 'finalInventory', executor: 'kernel', stages: ['checkPackage'], reads: ['release/files'],
      run: ({ checkPackage, package: built, preview, 'acceptance.native': native }) => {
        const extras = basis.kind === 'installed' ? ['checks/migration-preview.json'] : [];
        if (acceptancePlan) extras.push('checks/native-acceptance.json');
        const verified = verifyPackage(output, checkPackage.value, built.value, extras,
          Boolean(acceptancePlan && typeof nativeAcceptance.beforeCheck === 'function'));
        if (acceptancePlan) {
          const file = ownedFile(output, 'checks', 'native-acceptance.json');
          requireThat(file && fileHash(readFileSync(file)) === native.value.evidenceHash, 'DELIVERY_NATIVE_ACCEPTANCE_EVIDENCE');
        }
        if (basis.kind === 'installed') {
          const file = ownedFile(output, 'checks', 'migration-preview.json');
          requireThat(file && fileHash(readFileSync(file)) === preview.value.evidenceHash, 'DELIVERY_REHEARSAL_EVIDENCE');
          inspectInstalled(basis, current.number);
          requireThat(sourceDataFingerprint(basis.directory) === preview.value.sourceDataHash, 'DELIVERY_SOURCE_CHANGED');
        }
        return verified;
      } });
    delivered = ['checkFinal'];
  }
  if (typeof nativeAcceptance?.beforeDeliver === 'function') {
    tasks.push({ id: 'authorization', stage: 'checkPackage', dependsOn: [...delivered], reads: ['release/files'],
      run: () => { nativeAcceptance.beforeDeliver(); return true; } });
    delivered = ['authorization'];
  }
  const terminal = prepareOnly ? 'prepareRelease' : 'deliver';
  tasks.push({ id: terminal, stage: prepareOnly ? 'checkPackage' : 'deliver', dependsOn: [...delivered, 'package'], artifact: manifestFile,
    run: ({ package: built }) => finalizeDelivery ? finalizeDelivery(built.value) : built.value });
  if (maxConcurrency === 1 && !acceptancePlan) {
    const results = runSyncPlan({ tasks, capabilities, orchestration });
    if (results[terminal].status === 'fulfilled') return results[terminal].value;
    throw Object.values(results).find(result => result.status === 'rejected')?.reason ?? results[terminal].reason;
  }
  return runLocalDeliveryPlan({ tasks, capabilities, orchestration, maxConcurrency }).then(({ results, evidence }) => {
    const executionEvidence = { mode: acceptancePlan ? 'local-native-acceptance' : 'local-injected-checks', maxConcurrency, tasks: evidence,
      ...(results['acceptance.native']?.status === 'fulfilled' && { nativeAcceptance: results['acceptance.native'].value }),
      checks: evidence.filter(item => item.taskId.startsWith('check.')).map(item => ({ ...item,
        status: item.status === 'completed' ? 'passed' : item.status })) };
    if (results[terminal].status === 'fulfilled') return { ...results[terminal].value, executionEvidence };
    const reason = Object.values(results).find(result => result.status === 'rejected')?.reason ?? results[terminal].reason;
    if (results['acceptance.native']?.status === 'fulfilled') reason.nativeAcceptance = results['acceptance.native'].value;
    reason.executionEvidence = executionEvidence;
    throw reason;
  });
}
