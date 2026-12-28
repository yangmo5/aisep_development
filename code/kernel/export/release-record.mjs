import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const manifestFile = 'release-manifest.json';
export const reusedFiles = {
  runtime: ['contract.mjs', 'contract.schema.json', 'expression.mjs', 'extern.mjs', 'extern-worker.mjs',
    'quality.mjs', 'replay.mjs', 'runtime.mjs', 'storage.mjs', 'layout.mjs'],
  ui: ['aisep-base.css', 'aisep-client.js', 'page.mjs', 'protocol.mjs'],
  app: ['server.mjs', 'worker.mjs', 'accounts.mjs', 'local.mjs', 'cli.mjs', 'pages.mjs', 'login.html',
    'migration.mjs', 'upgrade.mjs', 'release-record.mjs'],
  tests: ['acceptance.mjs'],
};
export const fileHash = bytes => createHash('sha256').update(bytes).digest('hex');
const valueHash = value => fileHash(JSON.stringify(value));
const sha256 = /^[a-f0-9]{64}$/u;

// A release may have a working database and other local files after installation.
// The inventory always starts from the fixed source list and its contract's extensions.
export function releasePaths(contract, { legacy = false, includeQuality = true } = {}) {
  const extern = [...new Set([...contract.commands, ...contract.queries].flatMap(op => op.impl ? [op.impl.extern] : []))];
  if (extern.some(id => typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/u.test(id)))
    throw new Error('Invalid extension id');
  return new Map([
    ['contract.json', 'generated'], ['ui/index.html', 'generated'],
    ...extern.map(id => [`extern/${id}.mjs`, 'generated']),
    ...Object.entries(reusedFiles).flatMap(([dir, names]) => names
      .filter(name => (!legacy || name !== 'release-record.mjs') && (includeQuality || !(dir === 'runtime' && name === 'quality.mjs')))
      .map(name => [`${dir}/${name}`, 'reused'])),
    ['tests/expectations.json', 'derived'], ['version.json', 'derived'], ['README.md', 'derived'],
  ]);
}

export function describeRelease(number, hash, paths, read) {
  const files = [...paths].sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1).map(([path, origin]) => {
    const content = read(path);
    return { path, origin, hash: fileHash(content), bytes: Buffer.byteLength(content) };
  });
  const partHash = prefix => valueHash(files.filter(f => f.path.startsWith(prefix)));
  const identity = { format: 'aisep-release/1', number, hash,
    pageHash: files.find(f => f.path === 'ui/index.html').hash,
    uiHash: partHash('ui/'), externHash: partHash('extern/'), files };
  return { ...identity, releaseHash: valueHash(identity) };
}

export function ownedFile(root, ...parts) {
  // Callers pass known components only. Reject linked entries, including links in the middle.
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return;
  let path = root;
  for (const [i, part] of parts.entries()) {
    if (!part || part === '.' || part === '..' || /[\\/:\0]/u.test(part)) return;
    path = join(path, part);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!(i === parts.length - 1 ? info?.isFile() : info?.isDirectory())) return;
  }
  return path;
}

function readSource(directory, path) {
  const file = ownedFile(directory, ...path.split('/'));
  if (!file) throw new Error('Missing source');
  return readFileSync(file);
}

export function inspectRelease(directory) {
  let declared, observed;
  try {
    const declaration = lstatSync(join(directory, manifestFile), { throwIfNoEntry: false });
    if (declaration) declared = JSON.parse(readSource(directory, manifestFile));
    else if (lstatSync(join(directory, 'app', 'release-record.mjs'), { throwIfNoEntry: false }))
      return { integrity: 'incomplete' };
    const contract = JSON.parse(readSource(directory, 'contract.json'));
    const { number, hash } = JSON.parse(readSource(directory, 'version.json'));
    if (!Number.isSafeInteger(number) || number < 1 || !sha256.test(hash)) throw new Error('Invalid version');
    const includeQuality = declaration
      ? Boolean(Array.isArray(declared?.files) && declared.files.some(f => f?.path === 'runtime/quality.mjs'))
      : false;
    observed = describeRelease(number, hash, releasePaths(contract, { legacy: !declaration, includeQuality }),
      path => readSource(directory, path));
    return { integrity: declaration ? isDeepStrictEqual(declared, observed) ? 'verified' : 'changed' : 'legacy',
      manifest: observed };
  } catch {
    return { integrity: 'incomplete' };
  }
}

const checkNames = { acceptance: 'acceptance.json', startup: 'startup.json' };
const migrationNames = { migrationPreview: 'migration-preview', migrationUpgrade: 'migration-upgrade' };
const migrationFile = /^migration-(preview|upgrade)-\d{13}-[a-f0-9-]{36}\.json$/u;
const migrationCodes = new Set(['ACCOUNT', 'BACKUP', 'CANDIDATE', 'DESTINATION', 'EXPRESSION', 'HISTORY',
  'INTEGRITY', 'INVALID', 'INVARIANT', 'JOURNAL_MODE', 'MAPPING', 'PRESERVATION', 'PROOF', 'REFERENCE',
  'SCHEMA', 'SEQUENCE', 'SIDECAR', 'SOURCE', 'STALE', 'TYPE', 'VERSION', 'ENOENT', 'ERR_SQLITE_ERROR']);
const checkCounts = ['scenarios', 'steps', 'independent', 'independentScenarios', 'independentSteps', 'unresolved',
  'unmeasuredQueries', 'writeWithoutReadback', 'qualityTotal', 'qualityMeasured', 'qualityFailed'];
const coverageStates = new Set(['verified', 'untested']);
const count = value => Number.isSafeInteger(value) && value >= 0;
function checkedReport(report) {
  return {
    passed: report.passed,
    ...(/^[A-Z_]+$/u.test(report.code) && { code: report.code }),
    ...Object.fromEntries(checkCounts.filter(key => count(report[key]))
      .map(key => [key, report[key]])),
    ...(coverageStates.has(report.independentCoverage) && { independentCoverage: report.independentCoverage }),
    ...(coverageStates.has(report.outOfGroup) && { outOfGroup: report.outOfGroup }),
    ...(report.strictAligned === false && { strictAligned: false }),
  };
}

function checkedMigration(report, number) {
  if (report.to !== number) return;
  if (!report.passed) return { passed:false, to:number, code:migrationCodes.has(report.code) ? report.code : 'INVALID' };
  const { from, stats } = report;
  if (!count(from) || from < 1 || from + 1 !== number || !stats) return;
  const { rows, accounts, sequences, invariants, integrity, foreignKeyErrors } = stats;
  if (![rows, accounts, sequences, invariants].every(count) || integrity !== 'ok' || foreignKeyErrors !== 0) return;
  return { passed:true, from, to:number, stats:{ rows, accounts, sequences, invariants, integrity, foreignKeyErrors } };
}

function readCheck(directory, manifest, name, check) {
  try {
    const file = ownedFile(directory, 'checks', name);
    if (!file) return;
    const report = JSON.parse(readFileSync(file, 'utf8'));
    if (report.releaseHash !== manifest.releaseHash || report.pageHash !== manifest.pageHash ||
      typeof report.passed !== 'boolean' || !Number.isFinite(Date.parse(report.at))) return;
    const details = check(report, manifest.number);
    if (details) return { at:report.at, ...details };
  } catch { /* an unreadable check provides no evidence */ }
}

function migrationChecks(directory, manifest) {
  const folder = join(directory, 'checks');
  let files;
  try {
    if (!lstatSync(folder, { throwIfNoEntry:false })?.isDirectory()) return {};
    files = readdirSync(folder).filter(name => migrationFile.test(name)).sort().reverse();
  } catch { return {}; }
  const checks = {};
  for (const [kind, prefix] of Object.entries(migrationNames)) {
    for (const name of files) {
      if (!name.startsWith(prefix + '-')) continue;
      const attempt = readCheck(directory, manifest, name, checkedMigration);
      if (!attempt) continue;
      checks[kind] ??= attempt;
      if (attempt.passed) {
        if (checks[kind] !== attempt) checks[kind].lastPassed = attempt;
        break;
      }
    }
  }
  return checks;
}

export function readReleaseChecks(directory, manifest) {
  if (!manifest) return {};
  return { ...Object.fromEntries(Object.entries(checkNames).flatMap(([kind, name]) => {
    const report = readCheck(directory, manifest, name, checkedReport);
    return report ? [[kind, report]] : [];
  })), ...migrationChecks(directory, manifest) };
}

export function releaseCheckBasis(directory) {
  const { integrity, manifest } = inspectRelease(directory);
  if (integrity === 'verified') return manifest;
}

/**
 * Re-computes real SHA-256 hashes for all files in a release bundle and atomically
 * re-seals release-manifest.json (used after verified Track B edits pass acceptance).
 */
export function resealReleaseManifest(directory) {
  const declaration = lstatSync(join(directory, manifestFile), { throwIfNoEntry: false });
  const declared = declaration ? JSON.parse(readSource(directory, manifestFile)) : null;
  const contract = JSON.parse(readSource(directory, 'contract.json'));
  const { number, hash } = JSON.parse(readSource(directory, 'version.json'));
  if (!Number.isSafeInteger(number) || number < 1 || !sha256.test(hash)) {
    throw new Error('Invalid version');
  }
  const includeQuality = declared
    ? Boolean(Array.isArray(declared.files) && declared.files.some(f => f?.path === 'runtime/quality.mjs'))
    : Boolean(ownedFile(directory, 'runtime', 'quality.mjs'));
  const observed = describeRelease(
    number,
    hash,
    releasePaths(contract, { legacy: false, includeQuality }),
    path => readSource(directory, path),
  );
  if (declared && isDeepStrictEqual(declared, observed)) {
    return { resealed: false, previousReleaseHash: declared.releaseHash, releaseHash: observed.releaseHash, manifest: observed };
  }
  const pending = join(directory, `.${manifestFile}.${randomUUID()}.tmp`);
  let written = false;
  try {
    writeFileSync(pending, JSON.stringify(observed, null, 2) + '\n', { flag: 'wx' });
    written = true;
    renameAtomic(pending, join(directory, manifestFile));
  } finally {
    if (written) try { unlinkSync(pending); } catch { /* already renamed */ }
  }
  return {
    resealed: true,
    previousReleaseHash: declared?.releaseHash ?? null,
    releaseHash: observed.releaseHash,
    manifest: observed,
  };
}

const retryPause = new Int32Array(new SharedArrayBuffer(4));
function renameAtomic(source, target) {
  for (let attempt = 0; ; attempt++) {
    try { renameSync(source, target); return; }
    catch (error) {
      if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error;
      Atomics.wait(retryPause, 0, 0, 5);
    }
  }
}

function nextMigrationStamp(folder, prefix, nowMs) {
  let latest = nowMs;
  try {
    for (const file of readdirSync(folder)) {
      if (!file.startsWith(prefix + '-') || !migrationFile.test(file)) continue;
      const value = Number(file.slice(prefix.length + 1, prefix.length + 14));
      if (Number.isSafeInteger(value) && value >= latest) latest = value + 1;
    }
  } catch { /* folder may not exist yet */ }
  return latest;
}

export function recordReleaseCheck(directory, basis, kind, report) {
  const migration = Object.hasOwn(migrationNames, kind);
  if (!basis || !(migration || Object.hasOwn(checkNames, kind)) || typeof report.passed !== 'boolean') return;
  let pending;
  let written = false;
  try {
    const details = migration ? checkedMigration(report, basis.number) : checkedReport(report);
    if (!details) return;
    if (releaseCheckBasis(directory)?.releaseHash !== basis.releaseHash) return;
    const folder = join(directory, 'checks');
    if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder, { recursive: true });
    if (!lstatSync(folder).isDirectory()) return;
    const id = randomUUID(), time = new Date();
    pending = join(folder, `${id}.tmp`);
    const stamp = migration ? nextMigrationStamp(folder, migrationNames[kind], time.getTime()) : time.getTime();
    const name = migration ? `${migrationNames[kind]}-${stamp}-${id}.json` : checkNames[kind];
    const evidence = { releaseHash:basis.releaseHash, pageHash:basis.pageHash, at:time.toISOString(), ...details };
    writeFileSync(pending, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
    written = true;
    renameAtomic(pending, join(folder, name));
  } catch {
    // A local log can be unwritable. Deliver the actual command's result either way.
  } finally {
    if (written) try { unlinkSync(pending); } catch { /* already renamed or unwritable */ }
  }
}

export function recordReleaseMigration(directory, basis, op, { result, code }) {
  if (!basis) return;
  const kind = op === 'preview' ? 'migrationPreview' : 'migrationUpgrade';
  if (!result) return recordReleaseCheck(directory, basis, kind, { passed:false, to:basis.number, code });
  const { rows, sequences, accounts, invariants, integrity, foreignKeyErrors } = result.stats;
  // Both operations validate adjacent versions before returning. Store totals, never row or account data.
  const stats = { rows:Object.values(rows).reduce((sum, value) => sum + value, 0),
    sequences:Object.keys(sequences).length, accounts, invariants, integrity, foreignKeyErrors };
  recordReleaseCheck(directory, basis, kind, { passed:true, from:result.from ?? result.version - 1,
    to:result.to ?? result.version, stats });
}
