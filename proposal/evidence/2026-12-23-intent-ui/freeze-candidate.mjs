import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { evidenceRoot, main, pilotDraftSha256, readJson, repo, requestProfile, sha256, transportFiles, transportProfile, writeJson } from './candidate-evidence.mjs';
import { projectTransport } from './candidate-runtime.mjs';

const schema = 'aisep-intent-candidate/1';
const evRelative = relative(repo, evidenceRoot).split(/[\\/]/u).join('/');
const library = 'code/software_engineering_templates/practices';
const acornFiles = ['package.json', 'LICENSE', 'dist/acorn.mjs', 'dist/acorn.js'].map(file => `code/node_modules/acorn/${file}`);
const entries = [
  'code/kernel/gen/pipeline.mjs',
  'code/kernel/gen/usage.mjs',
  'code/agent-v1/server/knowledge/decision-guidance.mjs',
];
const harness = ['candidate-evidence.mjs', 'candidate-run.mjs', 'candidate-drafts.mjs', 'candidate-meter.mjs',
  'candidate-runtime.mjs', 'freeze-candidate.mjs']
  .map(file => `${evRelative}/${file}`);
const staticFiles = ['code/package.json', 'code/package-lock.json', `${library}/manifest.json`];
const assets = ['code/kernel/runtime/contract.schema.json', 'code/kernel/client/aisep-base.css'];
const allowKernel = /^code\/kernel\/(?:(?:gen|runtime|client)\/)?[a-z0-9-]+\.mjs$/u;
const allowAgent = /^code\/agent-v1\/server\/(?:model\.mjs|(?:core|dsl|knowledge|requirements)\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.mjs)$/u;
const edition = /^\d+\.\d+\.\d+$/u;
const practiceFile = /^code\/software_engineering_templates\/practices\/\d+\.\d+\.\d+(?:\.zh-CN)?\.json$/u;
const allowed = name => [...harness, ...staticFiles, ...assets, ...acornFiles].includes(name) ||
  allowKernel.test(name) || allowAgent.test(name) || practiceFile.test(name);

function freezePaths(kind) {
  if (!['second', 'third', 'candidate'].includes(kind)) throw new Error('Select second, third or candidate');
  const name = kind === 'candidate' ? 'final-candidate' : kind;
  return { file: join(evidenceRoot, `${name}.json`), backup: join(repo, 'tmp/intent-ui', kind) };
}

function ownedFile(root, name) {
  if (!allowed(name.replace(/^baseline\//u, ''))) throw new Error('Source outside backup allowlist');
  const file = resolve(root, name);
  if (realpathSync(file) !== file) throw new Error(`Redirected source path: ${name}`);
  return file;
}

function* references(node) {
  if (!node || typeof node !== 'object') return;
  if (['ImportDeclaration', 'ImportExpression', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source) {
    if (typeof node.source.value !== 'string') throw new Error('Computed module import requires a freeze rule');
    yield node.source.value;
  }
  // Static text assets and worker modules resolve next to their caller.
  if (node.type === 'NewExpression' && node.callee.name === 'URL' &&
    /^\.\.?\/.+\.(mjs|json|css)$/u.test(node.arguments[0]?.value ?? '') &&
    node.arguments[1]?.object?.meta?.name === 'import') yield node.arguments[0].value;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) yield* references(child);
    } else if (value?.type) yield* references(value);
  }
}

function hashes(bytes, paths) {
  return Object.fromEntries([...paths].sort().map(name => [name, sha256(bytes.get(name))]));
}

function captureProduction(root, acorn, originalHashes) {
  const contents = new Map();
  function collect(name) {
    if (contents.has(name)) return;
    const bytes = readFileSync(ownedFile(root, name));
    if (originalHashes && sha256(bytes) !== originalHashes[name]) throw new Error(`Old baseline source mismatch: ${name}`);
    contents.set(name, bytes);
    if (!name.endsWith('.mjs')) return;
    const ast = acorn.parse(bytes.toString('utf8'), { ecmaVersion: 'latest', sourceType: 'module' });
    for (const reference of references(ast)) {
      if (reference.startsWith('.')) collect(posix.normalize(posix.join(posix.dirname(name), reference)));
      else if (!reference.startsWith('node:') && reference !== 'acorn') throw new Error(`Unrecorded dependency: ${reference}`);
    }
  }
  for (const file of [...entries, ...staticFiles, ...assets]) {
    if (!originalHashes || file !== 'code/package-lock.json') collect(file);
  }
  const practices = JSON.parse(contents.get(`${library}/manifest.json`));
  const versions = Object.keys(practices.editions);
  if (!versions.includes(practices.current)) throw new Error('Invalid active practice edition');
  for (const version of versions) {
    if (!edition.test(version)) throw new Error(`Invalid practice edition: ${version}`);
    collect(`${library}/${version}.json`);
    if (practices.display?.[version]?.['zh-CN']) collect(`${library}/${version}.zh-CN.json`);
  }
  return contents;
}

function captureBaseline(acorn, current, lock) {
  const root = join(repo, 'tmp/intent-ui/frozen');
  if (realpathSync(root) !== root) throw new Error('Redirected old baseline');
  const bytes = readFileSync(join(evidenceRoot, 'baseline.json'));
  const lockSha256 = sha256(bytes);
  if (lockSha256 !== lock.sha256['baseline.json']) throw new Error('Old baseline lock changed');
  const source = captureProduction(root, acorn, JSON.parse(bytes).sha256);
  for (const file of transportFiles) {
    if (!source.get(file).equals(current.get(file))) throw new Error(`Different request client or meter in old and new versions: ${file}`);
  }
  // The original source lock predates dependency pinning in the experiment.
  // Both engines use the same public parser bytes from today's package lock.
  for (const file of acornFiles) source.set(file, current.get(file));
  return { lockSha256, source };
}

export function captureCandidate(kind = 'second') {
  freezePaths(kind);
  const root = realpathSync(repo);
  const acorn = createRequire(join(root, 'code/package.json'))('acorn');
  const studyLock = readFileSync(join(evidenceRoot, 'freeze.json'));
  const contents = captureProduction(root, acorn);
  for (const file of acornFiles) contents.set(file, readFileSync(ownedFile(root, file)));
  const production = hashes(contents, contents.keys());
  // Frozen runner code is explicit. Its import of the freezer must not make it production code.
  for (const file of harness) contents.set(file, readFileSync(ownedFile(root, file)));
  const lock = JSON.parse(contents.get('code/package-lock.json'));
  if (acorn.version !== lock.packages?.['node_modules/acorn']?.version) throw new Error('Installed acorn differs from the lockfile');

  let baseline;
  if (kind === 'candidate') {
    const { lockSha256, source } = captureBaseline(acorn, contents, JSON.parse(studyLock));
    const files = Object.fromEntries(Object.entries(hashes(source, source.keys())).map(([name, hash]) => [`baseline/${name}`, hash]));
    for (const [name, bytes] of source) contents.set(`baseline/${name}`, bytes);
    baseline = { lockSha256, files };
  }
  const definition = {
    schema,
    kind,
    production,
    productionDigest: sha256(JSON.stringify(production)),
    harness: hashes(contents, harness),
    node: process.version,
    acorn: acorn.version,
    request: requestProfile,
    ...(kind !== 'second' && { transport: kind === 'candidate' ? projectTransport : transportProfile }),
    ...(baseline && { baseline }),
    studyLockSha256: sha256(studyLock),
  };
  return { manifest: { ...definition, digest: sha256(JSON.stringify(definition)) }, contents };
}

function verifyFiles(root, files) {
  const physical = realpathSync(root);
  for (const [file, hash] of Object.entries(files)) {
    if (sha256(readFileSync(ownedFile(physical, file))) !== hash) throw new Error(`Candidate source changed: ${file}`);
  }
}

export function verifySnapshot(root, study, version) {
  if (process.version !== version.node) throw new Error(`Candidate needs Node ${version.node}`);
  if (sha256(readFileSync(join(study, 'freeze.json'))) !== version.studyLockSha256) throw new Error('Study lock changed');
  const files = { ...version.production, ...version.harness, ...version.baseline?.files };
  verifyFiles(root, files);
  if (version.kind !== 'second') {
    const remaining = new Set(Object.keys(files));
    function verifyTree(path = '') {
      for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
        const name = posix.join(path, entry.name);
        if (entry.isDirectory() && [...remaining].some(file => file.startsWith(`${name}/`))) verifyTree(name);
        else if (!entry.isFile() || !remaining.delete(name)) throw new Error('Unexpected entry in frozen source');
      }
    }
    verifyTree();
    if (remaining.size) throw new Error('Incomplete frozen source');
  }
}

export function frozenCandidate(kind) {
  const { file, backup } = freezePaths(kind);
  const { frozenAt, digest, ...definition } = readJson(file);
  if (definition.schema !== schema || definition.kind !== kind || !frozenAt || digest !== sha256(JSON.stringify(definition))) {
    throw new Error(`Invalid ${kind} manifest`);
  }
  if (sha256(JSON.stringify(definition.production)) !== definition.productionDigest) throw new Error('Invalid production digest');
  if (realpathSync(backup) !== backup) throw new Error(`Redirected ${kind} backup`);
  const manifest = { ...definition, digest, frozenAt };
  verifySnapshot(backup, evidenceRoot, manifest);
  return { manifest, backup };
}

async function freeze(kind) {
  const { file, backup } = freezePaths(kind);
  if (existsSync(file) || existsSync(backup)) throw new Error(`${kind} manifest or backup already exists`);
  const { manifest, contents } = captureCandidate(kind);
  verifyFiles(repo, { ...manifest.production, ...manifest.harness });
  for (const parent of [join(repo, 'tmp'), dirname(backup)]) {
    if (!existsSync(parent)) mkdirSync(parent);
    if (realpathSync(parent) !== parent) throw new Error('Redirected candidate backup parent');
  }
  mkdirSync(backup);
  for (const [name, bytes] of contents) {
    const target = join(backup, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
  }
  // Load the copy before publishing its manifest. Production in-flight changes
  // cannot affect imports from here on.
  const { loadProduction } = await import(pathToFileURL(join(backup, evRelative, 'candidate-run.mjs')).href);
  const product = await loadProduction();
  if (kind === 'third' && sha256(product.productDraftPrompt) !== pilotDraftSha256) throw new Error('Third draft prompt differs from the approved pilot');
  if (kind === 'candidate') await loadProduction(join(backup, 'baseline'));
  verifySnapshot(backup, evidenceRoot, manifest);
  writeJson(file, { ...manifest, frozenAt: new Date().toISOString() });
  return manifest;
}

if (main(import.meta.url)) {
  const [mode = '--preview', kind, ...extra] = process.argv.slice(2);
  const help = 'freeze-candidate.mjs --preview|--freeze|--verify second|third|candidate';
  if (extra.length || mode !== '--preview' && !kind) throw new Error(help);
  let manifest;
  switch (mode) {
    case '--preview': manifest = captureCandidate(kind).manifest; break;
    case '--freeze': manifest = await freeze(kind); break;
    case '--verify': ({ manifest } = frozenCandidate(kind)); break;
    default: throw new Error(help);
  }
  console.log(JSON.stringify(manifest, null, 2));
}
