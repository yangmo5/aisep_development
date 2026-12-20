// Repository-discovery facade for the versioned RDL identity (ADR-001).
// Pure canonical/projection/formula exports stay compatible through the core.
import fs from 'node:fs';
import {AsyncLocalStorage} from 'node:async_hooks';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalHash,IMPLEMENTATION_SCHEMA,HASH_ALGORITHM,computeSpecificationHashesForImplementation} from './identity-core.mjs';
export * from './identity-core.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)); // agent-v1/
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

// ---------------------------------------------------------------------------
// 3. implementationHash: every execution-semantic module, auto-discovered.
//
// The legacy `service.mjs` keeps its own frozen hardcoded list for package-v3
// histories; new identity computation must not inherit that list because new
// execution modules would silently escape it. Discovery below includes every
// current and future `.mjs` under server/requirements and server/dsl, the shared
// requirements UI modules and the engine2 package adapter once it exists.
// ---------------------------------------------------------------------------
export const IMPLEMENTATION_DISCOVERY = Object.freeze([
  {kind: 'directory', path: 'server/requirements', pattern: /\.mjs$/, recursive: true},
  {kind: 'directory', path: 'server/dsl', pattern: /\.mjs$/, recursive: true},
  {kind: 'directory', path: 'ui', pattern: /^requirements.*\.js$/, recursive: false},
  {kind: 'file', path: 'server/engine2/requirements-package-adapter.mjs'},
]);

function listFiles(directory, recursive) {
  const out = [];
  const entries = fs.readdirSync(directory, {withFileTypes: true}).sort((left, right) => compareUnits(left.name, right.name));
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (recursive) out.push(...listFiles(absolute, recursive));
    } else if (entry.isFile()) out.push(absolute);
  }
  return out;
}

// Reuse a digest only within one synchronous calculation. An audit, a worker
// reply or any later request must read the bytes again, even when the backing
// filesystem reports identical metadata. Status scopes also re-read on exit.
let moduleDigests;
function synchronousDigests() {
  if (!moduleDigests) {
    moduleDigests = new Map();
    queueMicrotask(() => { moduleDigests = undefined; });
  }
  return moduleDigests;
}
function moduleIdentity(file) {
  const st=fs.statSync(file,{bigint:true});
  return [st.dev,st.ino,st.size,st.ctimeNs,st.mtimeNs,st.birthtimeNs].join('/');
}
function moduleDigest(file, fresh) {
  const stamp=moduleIdentity(file), digests=synchronousDigests(), prior=digests.get(file);
  if (!fresh && prior?.stamp===stamp) return prior.digest;
  const digest=sha256(fs.readFileSync(file));
  if (stamp!==moduleIdentity(file)) {
    digests.delete(file);
    throw Object.assign(Error('The validator changed while it was being read. Refresh the project.'),
      {code:'RELEASE_REPLAY_IMPLEMENTATION_CHANGED',status:409});
  }
  if (digests.size>=2048) digests.clear();
  digests.set(file,{stamp,digest});
  return digest;
}

function implementationRecords(root, fresh) {
  const records = [];
  for (const rule of IMPLEMENTATION_DISCOVERY) {
    const absolute = path.join(root, ...rule.path.split('/'));
    if (rule.kind === 'file') {
      const present = fs.existsSync(absolute) && fs.statSync(absolute).isFile();
      records.push({file: rule.path, present, contentHash: present ? moduleDigest(absolute, fresh) : null});
      continue;
    }
    const found = fs.existsSync(absolute) && fs.statSync(absolute).isDirectory()
      ? listFiles(absolute, rule.recursive).filter(file => rule.pattern.test(path.basename(file)))
      : [];
    if (!found.length) {
      records.push({file: `${rule.path}/*`, present: false, contentHash: null});
      continue;
    }
    for (const file of found) {
      records.push({
        file: path.relative(root, file).split(path.sep).join('/'),
        present: true,
        contentHash: moduleDigest(file, fresh),
      });
    }
  }
  return records.sort((left, right) => compareUnits(left.file, right.file));
}

const statusSnapshots=new AsyncLocalStorage();
// Status projections and independent freshness reads may share a manifest.
// Always re-hash the current bytes before returning an observational result.
// Scope ends even for promises scheduled by a participant after it returns.
export async function withValidatorSnapshot(inspect,{root=ROOT}={}){
  const active=statusSnapshots.getStore();
  if(active?.open&&active.root===root)return inspect();
  const scope={root,open:true};
  try{
    const result=await statusSnapshots.run(scope,inspect);
    if(scope.manifest && readImplementationManifest(root, true).hash!==scope.manifest.hash){
      throw Object.assign(Error('The validator changed during status inspection. Refresh the project.'),
        {code:'RELEASE_REPLAY_IMPLEMENTATION_CHANGED',status:409});
    }
    return result;
  }finally{scope.open=false;}
}
/** Auditable manifest of every execution-semantic file that enters implementationHash. */
export function computeImplementationManifest({root = ROOT} = {}) {
  const scope=statusSnapshots.getStore();
  if(!scope?.open||scope.root!==root)return readImplementationManifest(root);
  scope.manifest??=readImplementationManifest(root, true);
  return structuredClone(scope.manifest);
}
function readImplementationManifest(root, fresh=false) {
  const files = implementationRecords(root, fresh);
  return {
    schema: IMPLEMENTATION_SCHEMA,
    hashAlgorithm: HASH_ALGORITHM,
    root,
    count: files.length,
    files: files.map(record => record.file),
    modules: files,
    hash: canonicalHash({schema: IMPLEMENTATION_SCHEMA, hashAlgorithm: HASH_ALGORITHM, modules: files}),
  };
}

export const computeImplementationHash = options => computeImplementationManifest(options).hash;


/**
 * Compute all versioned hashes of a (structurally validated) specification.
 * `presentationHash` and `provenanceHash` stay separate inputs of `specHash`.
 */
export function computeSpecificationHashes(specification, {implementationHash, implementationRoot} = {}) {
  const pinned = implementationHash ?? computeImplementationHash({root: implementationRoot ?? ROOT});
  return computeSpecificationHashesForImplementation(specification, pinned);
}

