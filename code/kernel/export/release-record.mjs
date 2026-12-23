import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const manifestFile = 'release-manifest.json';
export const reusedFiles = {
  runtime: ['contract.mjs', 'contract.schema.json', 'expression.mjs', 'extern.mjs', 'extern-worker.mjs',
    'replay.mjs', 'runtime.mjs', 'storage.mjs', 'layout.mjs'],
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
export function releasePaths(contract, { legacy = false } = {}) {
  const extern = [...new Set([...contract.commands, ...contract.queries].flatMap(op => op.impl ? [op.impl.extern] : []))];
  if (extern.some(id => typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/u.test(id)))
    throw new Error('Invalid extension id');
  return new Map([
    ['contract.json', 'generated'], ['ui/index.html', 'generated'],
    ...extern.map(id => [`extern/${id}.mjs`, 'generated']),
    ...Object.entries(reusedFiles).flatMap(([dir, names]) => names
      .filter(name => !legacy || name !== 'release-record.mjs')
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
    observed = describeRelease(number, hash, releasePaths(contract, { legacy: !declaration }),
      path => readSource(directory, path));
    return { integrity: declaration ? isDeepStrictEqual(declared, observed) ? 'verified' : 'changed' : 'legacy',
      manifest: observed };
  } catch {
    return { integrity: 'incomplete' };
  }
}

const checkNames = { acceptance: 'acceptance.json', startup: 'startup.json' };
const checkCounts = ['scenarios', 'steps', 'independent', 'independentScenarios', 'independentSteps', 'unresolved'];
function checkedReport(report) {
  return {
    passed: report.passed,
    ...(/^[A-Z_]+$/u.test(report.code) && { code: report.code }),
    ...Object.fromEntries(checkCounts.filter(key => Number.isSafeInteger(report[key]) && report[key] >= 0)
      .map(key => [key, report[key]])),
    ...(report.strictAligned === false && { strictAligned: false }),
  };
}

export function readReleaseChecks(directory, manifest) {
  return Object.fromEntries(Object.entries(checkNames).flatMap(([kind, name]) => {
    try {
      const file = ownedFile(directory, 'checks', name);
      if (!file) return [];
      const report = JSON.parse(readFileSync(file, 'utf8'));
      if (report.releaseHash !== manifest.releaseHash || report.pageHash !== manifest.pageHash ||
        typeof report.passed !== 'boolean' || !Number.isFinite(Date.parse(report.at))) return [];
      return [[kind, { at: report.at, ...checkedReport(report) }]];
    } catch {
      return [];
    }
  }));
}

export function releaseCheckBasis(directory) {
  const { integrity, manifest } = inspectRelease(directory);
  if (integrity === 'verified') return manifest;
}

export function recordReleaseCheck(directory, basis, kind, report) {
  if (!basis || !Object.hasOwn(checkNames, kind) || typeof report.passed !== 'boolean') return;
  let pending;
  let written = false;
  try {
    if (releaseCheckBasis(directory)?.releaseHash !== basis.releaseHash) return;
    const folder = join(directory, 'checks');
    if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder, { recursive: true });
    if (!lstatSync(folder).isDirectory()) return;
    pending = join(folder, `${randomUUID()}.tmp`);
    const evidence = { releaseHash: basis.releaseHash, pageHash: basis.pageHash, at: new Date().toISOString(),
      ...checkedReport(report) };
    writeFileSync(pending, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
    written = true;
    renameSync(pending, join(folder, checkNames[kind]));
  } catch {
    // A local log can be unwritable. Deliver the actual command's result either way.
  } finally {
    if (written) try { unlinkSync(pending); } catch { /* already renamed or unwritable */ }
  }
}
