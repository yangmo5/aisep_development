// Template releases are content-addressed input snapshots. This store never follows latest.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalize, hash, hashBytes } from './hash.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../../../software_engineering_templates/', import.meta.url));
const safeId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
const safeVersion = value => typeof value === 'string' && /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(value);
const hashPattern = /^[a-f0-9]{64}$/;
export const templateByteHash = hashBytes;
export const templateCanonicalize = canonicalize;
export const templateObjectHash = hash;
const jsonBytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
const diagnostic = (code, objectId, message, category = 'invalid', pointer = '') => ({ code, severity: 'error', category, objectId, path: pointer, sourceRefs: [], relatedIds: [], message });
const fail = (code, id, message) => ({ release: null, diagnostics: [diagnostic(code, id || 'template', message)] });
const withoutBundleHash = manifest => { const { bundleHash, ...rest } = manifest; return rest; };
const fields = ['schema', 'id', 'version', 'status', 'kind', 'sourceRef', 'sourceHash', 'sourceStatus', 'licenseStatus', 'ownerRole', 'reviewRecords', 'applicability', 'requires', 'conflicts', 'clauses'];
const clauseFields = ['id', 'span', 'excerptHash', 'phase', 'authority', 'asksFor', 'candidateBindings', 'checkerRef'];
const unknownKeys = (value, allowed) => value && typeof value === 'object' ? Object.keys(value).filter(key => !allowed.includes(key)) : [];
const uniqueStrings = value => Array.isArray(value) && value.every(item => typeof item === 'string') && new Set(value).size === value.length;
const array = value => Array.isArray(value) ? value : [];

export function validateTemplatePack(pack, sourceBytes) {
  const out = []; const id = pack?.id || 'template';
  if (!pack || pack.schema !== 'aisep-template-pack/1' || !safeId(pack.id) || !safeVersion(pack.version)) return [diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Invalid template pack identity')];
  for (const key of Object.keys(pack)) if (!fields.includes(key)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, `Unknown pack field ${key}`, 'invalid', `/${key}`));
  for (const key of fields) if (!(key in pack)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, `Missing pack field ${key}`, 'invalid', `/${key}`));
  if (!['draft', 'published'].includes(pack.status) || !['full', 'scoped'].includes(pack.kind)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Invalid release status or consumption kind'));
  if (!Array.isArray(pack.reviewRecords) || (pack.status === 'published' && pack.reviewRecords.length === 0)) out.push(diagnostic('TEMPLATE_REVIEW_REQUIRED', id, 'Published packs require actual review records'));
  if (!['unknown', 'verified'].includes(pack.sourceStatus) || !['unknown', 'verified'].includes(pack.licenseStatus)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Invalid source/license status'));
  if (!pack.applicability || !['profiles', 'phases', 'deliveryShapes', 'excludes'].every(k => Array.isArray(pack.applicability[k]))) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Explicit applicability sets are required'));
  if (unknownKeys(pack.applicability, ['profiles', 'phases', 'deliveryShapes', 'excludes']).length || !['profiles', 'phases', 'deliveryShapes', 'excludes'].every(k => uniqueStrings(pack.applicability?.[k]))) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Applicability only permits explicit unique string sets'));
  if (!safeId(pack.sourceRef) || !hashPattern.test(pack.sourceHash || '') || typeof pack.ownerRole !== 'string' || !pack.ownerRole) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Source identity and owner role are required'));
  if (!Array.isArray(pack.requires) || !Array.isArray(pack.conflicts) || !Array.isArray(pack.clauses) || !pack.clauses.length) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Requires, conflicts and nonempty clauses are required'));
  for (const dependency of array(pack.requires)) if (!dependency || !safeId(dependency.id) || !safeVersion(dependency.version) || !hashPattern.test(dependency.bundleHash || '') || unknownKeys(dependency, ['id', 'version', 'bundleHash']).length) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Dependency requires an exact closed pin'));
  if (!uniqueStrings(pack.conflicts)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Conflicts must be unique pack IDs'));
  if (sourceBytes && templateByteHash(sourceBytes) !== pack.sourceHash) out.push(diagnostic('TEMPLATE_HASH_MISMATCH', id, 'Pack sourceHash differs from immutable source bytes'));
  const ids = new Set();
  for (const clause of array(pack.clauses)) {
    if (!clause || typeof clause !== 'object' || Array.isArray(clause)) { out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Clause must be an object')); continue; }
    if (!safeId(clause.id) || ids.has(clause.id)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, 'Invalid or duplicate clause ID'));
    ids.add(clause.id);
    for (const key of Object.keys(clause)) if (!clauseFields.includes(key)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, `Unknown clause field ${key}`));
    if (typeof clause.phase !== 'string' || !['guidance', 'project-policy-candidate', 'platform-check'].includes(clause.authority) || !Array.isArray(clause.asksFor) || !Array.isArray(clause.candidateBindings)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, `Invalid clause ${clause.id}`));
    for (const ask of array(clause.asksFor)) {
      if (!ask || !safeId(ask.id) || !['parameter', 'symbol', 'domain', 'deferred'].includes(ask.kind) || unknownKeys(ask, ['kind', 'id', 'path', 'question', 'status', 'reason']).length || (['parameter', 'domain'].includes(ask.kind) && (typeof ask.path !== 'string' || !ask.path.startsWith('/'))) || (ask.kind === 'deferred' && (typeof ask.reason !== 'string' || !ask.reason))) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, `Invalid declarative ask in ${clause.id}`));
    }
    for (const candidate of array(clause.candidateBindings)) {
      if (!candidate || !safeId(candidate.id) || !['rule', 'spec', 'projection'].includes(candidate.kind) || typeof candidate.statement !== 'string' || !candidate.statement || unknownKeys(candidate, ['id', 'kind', 'statement', 'parameterRefs', 'targetRefs', 'status', 'reason']).length || (candidate.parameterRefs && !uniqueStrings(candidate.parameterRefs)) || (candidate.targetRefs && !uniqueStrings(candidate.targetRefs))) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, `Invalid candidate binding in ${clause.id}`));
    }
    if (clause.checkerRef && (!safeId(clause.checkerRef.id) || !safeVersion(clause.checkerRef.version) || !hashPattern.test(clause.checkerRef.implementationHash || '') || unknownKeys(clause.checkerRef, ['id', 'version', 'implementationHash']).length)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', id, `Invalid closed checker reference in ${clause.id}`));
    const { startByte, endByte } = clause.span || {};
    if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte) || startByte < 0 || endByte <= startByte || (sourceBytes && endByte > sourceBytes.length)) out.push(diagnostic('TEMPLATE_SOURCE_SPAN_INVALID', id, `Invalid clause byte span ${clause.id}`));
    else if (sourceBytes && templateByteHash(sourceBytes.subarray(startByte, endByte)) !== clause.excerptHash) out.push(diagnostic('TEMPLATE_HASH_MISMATCH', id, `Clause excerpt hash differs: ${clause.id}`));
  }
  return out;
}

export function validateTemplateRegistry(registry, { root } = {}) {
  const out = [];
  if (registry?.schema !== 'aisep-template-registry/1' || !Array.isArray(registry.templates) || !Array.isArray(registry.documentationAssets)) return [diagnostic('TEMPLATE_SCHEMA_INVALID', 'registry', 'Invalid registry schema')];
  const ids = new Set();
  for (const asset of [...registry.templates, ...registry.documentationAssets]) {
    if (ids.has(asset.id)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', asset.id, 'Duplicate asset ID'));
    ids.add(asset.id);
    if (!safeId(asset.id) || !hashPattern.test(asset.sourceHash || '') || !['template', 'documentation'].includes(asset.kind)) out.push(diagnostic('TEMPLATE_SCHEMA_INVALID', asset.id, 'Invalid asset identity'));
    if (root) {
      try {
        const target = within(root, asset.path);
        if (templateByteHash(fs.readFileSync(target)) !== asset.sourceHash) out.push(diagnostic('TEMPLATE_HASH_MISMATCH', asset.id, 'Working source differs from registered bytes'));
      } catch { out.push(diagnostic('TEMPLATE_SOURCE_MISSING', asset.id, 'Registered working source is missing')); }
    }
  }
  return out;
}

export function generateTemplateCatalog(registry) {
  return {
    schema: 'aisep-template-catalog/1',
    templates: registry.templates.map(({ id, title, path: assetPath, consumption, clauseIds = [] }) => ({ id, title, path: assetPath, consumption, clauseIds })),
    documentationAssets: registry.documentationAssets.map(({ id, path: assetPath }) => ({ id, path: assetPath })),
    limitations: ['Catalog is a projection; source Markdown remains byte-for-byte unchanged.', 'PPT_tables.md has no declared automatic generator.', 'Registered-only templates have no executable consumption claim.'],
  };
}

function within(root, relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative)) throw new Error('Relative path required');
  const base = path.resolve(root); const resolved = path.resolve(base, relative);
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) throw new Error('Path escapes template store');
  return resolved;
}

export function createTemplateStore({ root = DEFAULT_ROOT } = {}) {
  root = path.resolve(root);
  const readRegistry = () => JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'));
  function resolve(pin) {
    if (!pin || !safeId(pin.id) || !safeVersion(pin.version) || !hashPattern.test(pin.bundleHash || '')) return fail('TEMPLATE_PIN_REQUIRED', pin?.id, 'Exact id/version/bundleHash required; latest is not supported');
    const releaseRoot = path.join(root, 'releases', pin.id, pin.version);
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(releaseRoot, 'manifest.json'), 'utf8'));
      if (manifest.schema !== 'aisep-template-release/1' || manifest.id !== pin.id || manifest.version !== pin.version || manifest.bundleHash !== pin.bundleHash || templateObjectHash(withoutBundleHash(manifest)) !== pin.bundleHash) return fail('TEMPLATE_HASH_MISMATCH', pin.id, 'Pinned manifest identity/hash differs');
      const sourceBytes = fs.readFileSync(path.join(releaseRoot, 'source.md'));
      const pack = JSON.parse(fs.readFileSync(path.join(releaseRoot, 'pack.json'), 'utf8'));
      if (templateByteHash(sourceBytes) !== manifest.sourceHash || templateObjectHash(pack) !== manifest.packHash || pack.id !== pin.id || pack.version !== pin.version) return fail('TEMPLATE_HASH_MISMATCH', pin.id, 'Pinned source or pack hash differs');
      const diagnostics = validateTemplatePack(pack, sourceBytes);
      const fixtures = {}; const checkers = [];
      for (const item of manifest.fixtureHashes || []) {
        const bytes = fs.readFileSync(within(releaseRoot, item.path));
        if (templateByteHash(bytes) !== item.hash) diagnostics.push(diagnostic('TEMPLATE_HASH_MISMATCH', pin.id, `Pinned fixture differs: ${item.path}`));
        fixtures[item.id] = JSON.parse(bytes.toString('utf8'));
      }
      for (const item of manifest.checkerHashes || []) {
        const bytes = fs.readFileSync(within(releaseRoot, item.path));
        if (templateByteHash(bytes) !== item.hash) diagnostics.push(diagnostic('TEMPLATE_HASH_MISMATCH', pin.id, `Pinned checker differs: ${item.path}`));
        const descriptor = JSON.parse(bytes.toString('utf8'));
        if (descriptor.id !== item.id || descriptor.version !== item.version || item.hash !== item.implementationHash) diagnostics.push(diagnostic('TEMPLATE_HASH_MISMATCH', pin.id, 'Checker descriptor identity differs'));
        checkers.push({ id: item.id, version: item.version, implementationHash: item.hash, descriptor });
      }
      for (const clause of pack.clauses) if (clause.checkerRef && !checkers.some(x => x.id === clause.checkerRef.id && x.version === clause.checkerRef.version && x.implementationHash === clause.checkerRef.implementationHash)) diagnostics.push(diagnostic('TEMPLATE_CHECKER_UNREGISTERED', pin.id, `Clause checker not frozen in release: ${clause.id}`));
      if (diagnostics.length) return { release: null, diagnostics };
      return { release: { id: pin.id, version: pin.version, bundleHash: pin.bundleHash, pack, manifest, source: sourceBytes.toString('utf8'), sourceBytes, fixtures, checkers }, diagnostics: [] };
    } catch (error) {
      return fail(error.code === 'ENOENT' ? 'TEMPLATE_RELEASE_MISSING' : 'TEMPLATE_SCHEMA_INVALID', pin.id, error.code === 'ENOENT' ? 'Pinned release artifact is missing; no fallback permitted' : `Cannot parse pinned release: ${error.message}`);
    }
  }

  function loadRegistry() {
    const registry = readRegistry(); const diagnostics = validateTemplateRegistry(registry); const releases = [];
    for (const pin of registry.releases || []) { const result = resolve(pin); diagnostics.push(...result.diagnostics); if (result.release) releases.push(result.release); }
    return { ...registry, releases, diagnostics };
  }

  function publishRelease({ pack, sourceBytes, fixtures = {}, checkers = [] }) {
    sourceBytes = Buffer.from(sourceBytes);
    const diagnostics = validateTemplatePack(pack, sourceBytes);
    if (diagnostics.length) return { pin: null, diagnostics };
    const releaseRoot = path.join(root, 'releases', pack.id, pack.version);
    if (fs.existsSync(releaseRoot)) return { pin: null, diagnostics: [diagnostic('TEMPLATE_RELEASE_IMMUTABLE', pack.id, 'Release version already exists and cannot be overwritten')] };
    const fixtureFiles = Object.entries(fixtures).map(([id, data]) => {
      if (!safeId(id)) throw new TypeError('Invalid fixture id');
      const bytes = jsonBytes(data); return { id, path: `fixtures/${id}.json`, hash: templateByteHash(bytes), bytes };
    });
    const checkerFiles = checkers.map(item => {
      if (!safeId(item.id) || !safeVersion(item.version)) throw new TypeError('Invalid checker identity');
      const bytes = jsonBytes(item.descriptor); const digest = templateByteHash(bytes);
      if (item.implementationHash && digest !== item.implementationHash) throw new TypeError('Checker descriptor hash differs');
      return { id: item.id, version: item.version, path: `checkers/${item.id}-${item.version}.json`, hash: digest, implementationHash: digest, bytes };
    });
    const manifest = { schema: 'aisep-template-release/1', id: pack.id, version: pack.version, status: pack.status, sourceHash: templateByteHash(sourceBytes), packHash: templateObjectHash(pack), fixtureHashes: fixtureFiles.map(({ bytes, ...item }) => item), checkerHashes: checkerFiles.map(({ bytes, ...item }) => item), requires: pack.requires, checkerRefs: checkerFiles.map(({ id, version, implementationHash }) => ({ id, version, implementationHash })) };
    manifest.bundleHash = templateObjectHash(manifest);
    // mkdir without recursive at the version directory is the exclusive creation boundary.
    fs.mkdirSync(path.dirname(releaseRoot), { recursive: true });
    try { fs.mkdirSync(releaseRoot); } catch (error) {
      if (error.code === 'EEXIST') return { pin: null, diagnostics: [diagnostic('TEMPLATE_RELEASE_IMMUTABLE', pack.id, 'Release version already exists')] };
      throw error;
    }
    fs.writeFileSync(path.join(releaseRoot, 'source.md'), sourceBytes, { flag: 'wx' });
    fs.writeFileSync(path.join(releaseRoot, 'pack.json'), jsonBytes(pack), { flag: 'wx' });
    for (const item of [...fixtureFiles, ...checkerFiles]) { const target = within(releaseRoot, item.path); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, item.bytes, { flag: 'wx' }); }
    fs.writeFileSync(path.join(releaseRoot, 'manifest.json'), jsonBytes(manifest), { flag: 'wx' });
    return { pin: { id: pack.id, version: pack.version, bundleHash: manifest.bundleHash }, diagnostics: [] };
  }

  function resolveLegacyCore(pin) {
    const base = { template: null, diagnostics: [] };
    if (!pin || !/^legacy-core:[A-Za-z][A-Za-z0-9-]*$/.test(pin.id || '') || !safeVersion(pin.version) || !hashPattern.test(pin.bundleHash || '')) return { ...base, diagnostics: [diagnostic('TEMPLATE_PIN_REQUIRED', pin?.id || 'legacy-core', 'Exact legacy-core pin required')] };
    try {
      const dir = path.join(root, 'legacy-core', pin.version);
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
      const snapshot = JSON.parse(fs.readFileSync(path.join(dir, 'registry.json'), 'utf8'));
      const source = fs.readFileSync(path.join(dir, 'source.mjs'));
      if (manifest.bundleHash !== pin.bundleHash || templateObjectHash(withoutBundleHash(manifest)) !== pin.bundleHash || templateObjectHash(snapshot) !== manifest.packHash || templateByteHash(source) !== manifest.sourceHash) return { ...base, diagnostics: [diagnostic('TEMPLATE_HASH_MISMATCH', pin.id, 'Legacy snapshot hash differs')] };
      const template = snapshot.templates.find(x => `legacy-core:${x.id}` === pin.id);
      const mapping = snapshot.mappings.find(x => x.id === pin.id);
      if (!template || !mapping) return { ...base, diagnostics: [diagnostic('TEMPLATE_RELEASE_MISSING', pin.id, 'Legacy entry not present')] };
      return { template, mapping, diagnostics: [], adoption: { state: 'proposed', decisionRefs: [], reason: 'Legacy provenance/version checks establish identity, never project adoption.' }, workflow: { status: 'unavailable', reason: 'Legacy five-item registry contains no workflow sidecar.' }, gates: { status: 'unavailable', reason: 'Legacy provenance guard is not a business adoption or gate execution record.' } };
    } catch { return { ...base, diagnostics: [diagnostic('TEMPLATE_RELEASE_MISSING', pin.id, 'Pinned legacy snapshot is unavailable')] }; }
  }
  return { root, readRegistry, loadRegistry, resolve, publishRelease, resolveLegacyCore };
}
