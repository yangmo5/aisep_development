// Content-addressed boundary between generated classification and trusted evidence/review services.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalHash} from '../../requirements/identity.mjs';
import {buildPhoneInspectionRuntimeContract} from '../phone-inspection/generated-runtime.mjs';
import {validateDevelopmentInput} from '../../engine2/requirements-package-adapter.mjs';
import {verifyRequirementsRelease} from '../../requirements/space/requirements-release.mjs';
import {DELIVERY_CHECKER_ID, manifestHash} from '../../engine2/rdl-delivery-evidence.mjs';

export const FULLCASE_DEPLOYMENT_SCHEMA = 'galaxy-fullcase-deployment/1';
export const FULLCASE_MANIFEST_FILE = 'galaxy-fullcase-deployment.json';
export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
export const fullcaseArtifactNames = Object.freeze(['service', 'generatedContract', 'developmentInput', 'release', 'checks', 'fullcaseContract', 'runtimeContract']);
export const fullcaseSha = bytes => createHash('sha256').update(bytes).digest('hex');
export const fullcaseHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
export const fullcaseFault = (code, message) => Object.assign(new Error(message), {code, status: 409});
export const fullcaseRequire = (condition, code, message) => {if (!condition) throw fullcaseFault(code, message);};
const equal = (left, right) => canonicalHash(left) === canonicalHash(right);
const within = (root, file) => file === root || file.startsWith(root + path.sep);
const verifiedReleases = new Set();

export function fullcaseRegular(file, kind = 'file') {
  fullcaseRequire(typeof file === 'string' && path.isAbsolute(file), 'FULLCASE_PATH_INVALID', 'An absolute owned path is required.');
  const resolved = path.resolve(file), prefix = path.parse(resolved).root;
  let current = prefix;
  for (const part of resolved.slice(prefix.length).split(path.sep).filter(Boolean)) {current = path.join(current, part); fullcaseRequire(!fs.lstatSync(current).isSymbolicLink(), 'FULLCASE_PATH_INVALID', 'Links and junctions cannot enter immutable evidence.');}
  const info = fs.lstatSync(resolved);
  fullcaseRequire(kind === 'directory' ? info.isDirectory() : info.isFile() && info.size <= 16 * 1024 * 1024, 'FULLCASE_PATH_INVALID', 'A bounded regular artifact is required.');
  return resolved;
}
export function fullcaseRelative(root, name) {
  fullcaseRequire(typeof name === 'string' && name && !/[\\:\u0000<>"|?*]/u.test(name) && !name.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/u.test(part)), 'FULLCASE_PATH_INVALID', 'Use a confined normalized artifact path.');
  const file = path.join(root, ...name.split('/'));
  fullcaseRequire(within(root, file), 'FULLCASE_PATH_INVALID', 'An artifact escaped its package.'); return file;
}
export function fullcaseWalk(directory, prefix = '') {
  fullcaseRegular(path.join(directory, prefix), 'directory');
  return fs.readdirSync(path.join(directory, prefix), {withFileTypes: true}).flatMap(entry => {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    fullcaseRequire(!entry.isSymbolicLink(), 'FULLCASE_PATH_INVALID', 'Package files cannot be links.');
    if (entry.isDirectory()) return fullcaseWalk(directory, name);
    fullcaseRequire(entry.isFile(), 'FULLCASE_PATH_INVALID', 'Package artifacts must be regular files.'); return [name];
  }).sort();
}
export function readFullcaseBytes(file) {return fs.readFileSync(fullcaseRegular(file));}
export function readFullcaseJson(file) {try {return JSON.parse(readFullcaseBytes(file).toString('utf8'));} catch (error) {if (error.code) throw error; throw fullcaseFault('FULLCASE_JSON_INVALID', 'A pinned JSON artifact cannot be read.');}}

export async function buildFullcasePlatformContract() {
  const baseline = await buildPhoneInspectionRuntimeContract();
  const roots = ['agent-v1/server/cases/phone-inspection-v2', 'agent-v1/ui/phone-inspection-v2'];
  const names = new Set(baseline.files.map(file => file.path));
  for (const root of roots) for (const file of fullcaseWalk(path.join(repositoryRoot, root))) if (/\.(?:mjs|js|json|html|css)$/u.test(file)) names.add(root + '/' + file);
  names.add('agent-v1/scripts/serve-generated-phone-inspection-v2.mjs');
  const queue = [...names].filter(name => !name.startsWith('agent-v1/tests/'));
  while (queue.length) {
    const name = queue.pop();
    if (!/\.(?:mjs|js)$/u.test(name)) continue;
    const absolute = fullcaseRelative(repositoryRoot, name), source = readFullcaseBytes(absolute).toString('utf8');
    const references = [...source.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+(?:[^'";]*?\s+from\s*)?['"]([^'"]+)['"]/gu),
      ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu)];
    for (const reference of references) {
      if (!reference[1].startsWith('.')) continue;
      const dependency = path.resolve(path.dirname(absolute), reference[1]);
      fullcaseRequire(within(repositoryRoot, dependency), 'FULLCASE_PATH_INVALID', 'A trusted platform import escaped the repository.');
      const relative = path.relative(repositoryRoot, dependency).split(path.sep).join('/');
      if (!names.has(relative)) {names.add(relative); queue.push(relative);}
    }
  }
  const files = [...names].sort().map(name => {const bytes = readFullcaseBytes(fullcaseRelative(repositoryRoot, name)); return {path: name, sha256: fullcaseSha(bytes), bytes: bytes.length};});
  return {schema: 'galaxy-fullcase-platform-contract/1', scope: 'ecoatm.fullcase', implementation: 'trusted_platform', nodeVersion: process.versions.node, files};
}

export function inspectFullcasePackage({revisionDirectory, expectedManifestSha256, trustedPlatformContract} = {}) {
  fullcaseRequire(fullcaseHash(expectedManifestSha256), 'FULLCASE_MANIFEST_PIN_REQUIRED', 'An external manifest SHA-256 is required.');
  const directory = fullcaseRegular(path.resolve(revisionDirectory), 'directory');
  const manifestBytes = readFullcaseBytes(path.join(directory, FULLCASE_MANIFEST_FILE));
  fullcaseRequire(fullcaseSha(manifestBytes) === expectedManifestSha256, 'FULLCASE_MANIFEST_CHANGED', 'The generated deployment manifest changed.');
  const manifest = JSON.parse(manifestBytes), identity = manifest.identity;
  fullcaseRequire(manifest.schema === FULLCASE_DEPLOYMENT_SCHEMA && identity && ['inputHash', 'specHash', 'releaseHash', 'buildHash'].every(key => fullcaseHash(identity[key])) && /^rev_[0-9]+$/u.test(identity.revision ?? '') && manifest.artifacts && Array.isArray(manifest.files) && manifest.files.length > 0 && manifest.files.length <= 1024, 'FULLCASE_MANIFEST_INVALID', 'A complete full-case generated deployment is required.');
  const contents = new Map(), seen = new Set();
  for (const file of manifest.files) {
    const name = fullcaseRelative(directory, file.path), key = name.toLowerCase();
    fullcaseRequire(!seen.has(key) && fullcaseHash(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes >= 0, 'FULLCASE_FILES_INVALID', 'Every package file requires a unique exact byte pin.'); seen.add(key);
    const bytes = readFullcaseBytes(name);
    fullcaseRequire(bytes.length === file.bytes && fullcaseSha(bytes) === file.sha256, 'FULLCASE_FILE_CHANGED', 'A generated deployment artifact changed.'); contents.set(file.path, bytes);
  }
  fullcaseRequire(equal(fullcaseWalk(directory), [...manifest.files.map(file => file.path), FULLCASE_MANIFEST_FILE].sort()), 'FULLCASE_FILE_SET_CHANGED', 'The complete immutable package file set changed.');
  for (const key of fullcaseArtifactNames) fullcaseRequire(typeof manifest.artifacts[key] === 'string' && contents.has(manifest.artifacts[key]), 'FULLCASE_ARTIFACT_MISSING', 'The immutable package lacks ' + key + '.');
  const artifact = key => JSON.parse(contents.get(manifest.artifacts[key]).toString('utf8'));
  const input = artifact('developmentInput'), generated = artifact('generatedContract'), checks = artifact('checks'), release = artifact('release'), contract = artifact('fullcaseContract'), platform = artifact('runtimeContract');
  const inputValidation = validateDevelopmentInput(input);
  fullcaseRequire(inputValidation.valid && input.inputHash === identity.inputHash && input.packageIdentity?.specHash === identity.specHash && input.packageIdentity?.releaseHash === identity.releaseHash && release.hash === identity.releaseHash, 'FULLCASE_SOURCE_MISMATCH', 'The adopted input, release and deployment must have one exact source identity.');
  const releasePin = fullcaseSha(contents.get(manifest.artifacts.release));
  if (!verifiedReleases.has(releasePin)) {
    fullcaseRequire(verifyRequirementsRelease(release, {expectedHash: identity.releaseHash, expectedBaselineId: input.packageIdentity.baselineId}).valid,
      'FULLCASE_RELEASE_INVALID', 'The packaged release failed independent derivation verification.');
    if (verifiedReleases.size >= 64) verifiedReleases.delete(verifiedReleases.values().next().value);
    verifiedReleases.add(releasePin);
  }
  fullcaseRequire(generated.schema === 'aisep-rdl-generated-contract/1' && equal(generated.packageIdentity, input.packageIdentity) && Array.isArray(generated.unimplemented) && generated.unimplemented.length === 0 && Array.isArray(generated.bindings) && Array.isArray(generated.files), 'FULLCASE_GENERATED_CONTRACT_INVALID', 'A complete current generated contract is required.');
  const bindings = [...input.contractBindings, ...input.acceptanceBindings];
  fullcaseRequire(generated.bindings.length === bindings.length && new Set(generated.bindings.map(binding => binding.id)).size === bindings.length, 'FULLCASE_BINDINGS_INVALID', 'Every current contract and acceptance binding must appear exactly once.');
  for (const binding of bindings) {
    const implemented = generated.bindings.find(item => item.id === binding.id);
    fullcaseRequire(implemented && ['requirementObjectId', 'specHash', 'artifactPath', 'entryPoint', 'bindingHash'].every(key => implemented[key] === binding[key]) && equal(implemented.checkIds, binding.checkIds), 'FULLCASE_BINDINGS_INVALID', 'A generated binding differs from its adopted contract.');
  }
  for (const file of generated.files) fullcaseRequire(contents.has(file.path) && fullcaseSha(contents.get(file.path)) === file.sha256 && contents.get(file.path).length === file.bytes, 'FULLCASE_GENERATED_FILES_INVALID', 'Generated file bytes must match their declared hashes.');
  fullcaseRequire(generated.files.some(file => file.path === manifest.artifacts.service) && checks.ok === true && checks.checks?.length > 0 && !checks.checks.some(check => check.level === 'fail') && checks.metrics?.developmentInput?.inputHash === identity.inputHash && checks.deliveryBinding?.preview?.revision === identity.revision && checks.deliveryBinding?.preview?.buildHash === identity.buildHash, 'FULLCASE_CHECKS_INVALID', 'Current passing generated entry-point checks and exact publication evidence are required.');
  const checkedManifest = checks.deliveryBinding?.generatedManifest;
  fullcaseRequire(checks.checker?.id === DELIVERY_CHECKER_ID && checks.deliveryBinding?.checker?.id === DELIVERY_CHECKER_ID
    && checks.metrics.developmentInput.sha256 === fullcaseSha(contents.get(manifest.artifacts.developmentInput))
    && checks.deliveryBinding.developmentInput?.sha256 === checks.metrics.developmentInput.sha256
    && Array.isArray(checkedManifest?.files) && checkedManifest.files.length === generated.files.length
    && checkedManifest.manifestHash === manifestHash(checkedManifest.files)
    && generated.files.every(file => checkedManifest.files.some(checked => checked.path === file.path && checked.sha256 === file.sha256 && checked.bytes === file.bytes && checked.exists === true)),
    'FULLCASE_CHECKS_INVALID', 'The owning checker must bind every generated file and the exact adopted input bytes.');
  fullcaseRequire(checks.metrics.generatedContract?.path === manifest.artifacts.generatedContract
    && checks.metrics.generatedContract?.sha256 === fullcaseSha(contents.get(manifest.artifacts.generatedContract)),
    'FULLCASE_CHECKS_INVALID', 'Checks must bind the exact generated-contract bytes.');
  fullcaseRequire(contract.schema === 'galaxy-fullcase-runtime-contract/1' && ['power', 'lcd', 'mechanical', 'alpha'].every(component => contract.components?.[component]?.contract?.component === component && fullcaseHash(contract.components[component].ruleSetHash)), 'FULLCASE_RUNTIME_CONTRACT_INVALID', 'Four source-bound generated grading interfaces are required.');
  for (const component of Object.values(contract.components)) {
    const publicContract = component.contract;
    fullcaseRequire(publicContract.inputNames?.every(name => typeof component.inputMap?.[publicContract.inputPrefix + name] === 'string') && Array.isArray(publicContract.requiredColumns) && Array.isArray(publicContract.resultEnum ?? publicContract.resultValues) && typeof publicContract.actionId === 'string' && typeof publicContract.queryId === 'string', 'FULLCASE_RUNTIME_CONTRACT_INVALID', 'Exact original-to-composed input maps are required.');
    fullcaseRequire(input.contractBindings.some(binding => binding.kind === 'action' && binding.requirementObjectId === publicContract.actionId) && input.contractBindings.some(binding => binding.kind === 'query' && binding.requirementObjectId === publicContract.queryId), 'FULLCASE_RUNTIME_CONTRACT_INVALID', 'Every classifier operation must be in the current adopted input.');
    const action = release.packageV4.specification.model.actions.find(item => item.id === publicContract.actionId);
    fullcaseRequire(action && canonicalHash(action) === component.ruleSetHash
      && input.contractBindings.find(binding => binding.kind === 'action' && binding.requirementObjectId === action.id).objectHash === component.ruleSetHash
      && equal(action.inputFields.map(field => field.id).sort(), Object.values(component.inputMap).sort()),
      'FULLCASE_RULESET_CHANGED', 'The exact adopted action and composed input identifiers must match the runtime interface.');
  }
  fullcaseRequire(platform.schema === 'galaxy-fullcase-platform-contract/1' && platform.scope === 'ecoatm.fullcase' && platform.nodeVersion === process.versions.node && trustedPlatformContract && equal(platform, trustedPlatformContract), 'FULLCASE_PLATFORM_CHANGED', 'The complete trusted platform and Node identity must match the package.');
  for (const file of platform.files) {const bytes = readFullcaseBytes(fullcaseRelative(repositoryRoot, file.path)); fullcaseRequire(bytes.length === file.bytes && fullcaseSha(bytes) === file.sha256, 'FULLCASE_PLATFORM_CHANGED', 'A pinned trusted platform dependency changed.');}
  fullcaseRequire(manifest.initialWorld && typeof manifest.initialWorld === 'object' && !Array.isArray(manifest.initialWorld), 'FULLCASE_INITIAL_WORLD_INVALID', 'An explicit initial world is required.');
  for (const component of Object.values(contract.components)) fullcaseRequire(Array.isArray(manifest.initialWorld[component.contract.rowsId]) && manifest.initialWorld[component.contract.rowsId].length === 0, 'FULLCASE_INITIAL_WORLD_INVALID', 'Generated assessment invocations require empty component report roots.');
  return {directory, manifest, manifestBytes, contents, input, generated, checks, release, contract, platform, identity: {...identity, deploymentManifestSha256: expectedManifestSha256}};
}
