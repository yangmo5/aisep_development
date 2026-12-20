// Controlled local deployment of an already verified Mechanical baseline.
// Standard/template binding for a new adopted revision remains a separate gate.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {createHash, randomUUID} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {withRequirementsReleaseReadScope} from '../requirements/space/requirements-release.mjs';
import {developmentTaskGraphSource} from '../engine2/development-task-graph.mjs';
import {verifyRdlDeliveryFreshness} from '../engine2/rdl-delivery-evidence.mjs';
import {readCurrentDevelopmentInput} from './project-lifecycle.mjs';
import {isFullcaseProject, OPERATIONAL_RUNTIME_FILE} from './case-artifacts.mjs';
import {createGeneratedApplicationProjectDeploymentService} from './project-generated-application-deployment.mjs';

export const PROJECT_DEPLOYMENT_SCHEMA = 'aisep-project-deployment/1';
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const equal = (left, right) => canonicalHash(left) === canonicalHash(right);
const fault = (code, message, status = 409) => Object.assign(new Error(message), {code, status});
const requireThat = (condition, code, message) => { if (!condition) throw fault(code, message); };
const within = (root, file) => file === root || file.startsWith(root + path.sep);
function inspectPath(file, kind = 'file') {
  requireThat(typeof file === 'string' && path.isAbsolute(file), 'DEPLOYMENT_PATH_INVALID', 'An absolute project-owned path is required.');
  const absolute = path.resolve(file), prefix = path.parse(absolute).root;
  let current = prefix;
  for (const part of absolute.slice(prefix.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    requireThat(!fs.lstatSync(current).isSymbolicLink(), 'DEPLOYMENT_PATH_INVALID', 'Deployment paths cannot contain links or junctions.');
  }
  const info = fs.lstatSync(absolute);
  requireThat(kind === 'directory' ? info.isDirectory() : info.isFile() && info.size <= 8 * 1024 * 1024,
    'DEPLOYMENT_PATH_INVALID', 'A bounded regular deployment artifact is required.');
  return absolute;
}
function relative(root, name) {
  requireThat(typeof name === 'string' && name && !/[\\:\u0000<>"|?*]/u.test(name) &&
    !name.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/u.test(part)), 'DEPLOYMENT_PATH_INVALID', 'A confined artifact path is required.');
  const file = path.join(root, ...name.split('/'));
  requireThat(within(root, file), 'DEPLOYMENT_PATH_INVALID', 'An artifact escaped its project directory.');
  return file;
}
const readBytes = file => fs.readFileSync(inspectPath(file));
const read = file => JSON.parse(readBytes(file).toString('utf8'));
function exists(file) { try { fs.lstatSync(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
function writeAtomic(file, value) {
  inspectPath(path.dirname(file), 'directory');
  if (exists(file)) inspectPath(file);
  const temporary = file + '.tmp-' + randomUUID();
  try { fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'}); fs.renameSync(temporary, file); }
  finally { if (exists(temporary)) fs.unlinkSync(temporary); }
}
const safeReason = error => ({code: /^[A-Z0-9_]+$/u.test(error?.code ?? '') ? error.code : 'DEPLOYMENT_FAILED',
  message: typeof error?.message === 'string' ? error.message.slice(0, 600) : 'The generated application could not be deployed.'});
const artifactKeys = ['service', 'generatedContract', 'developmentInput', 'release', 'checks', 'gradingDraft', 'gradingContract', 'sourceBundle', 'runtimeContract'];

function createMechanicalProjectDeploymentService({store, runService, isVerifying = () => false} = {}) {
  let readOperationalRuntimeEvidence;
  async function loadReader(projectId) {
    if (!readOperationalRuntimeEvidence && exists(path.join(store.projectDir(projectId), OPERATIONAL_RUNTIME_FILE))) {
      ({readOperationalRuntimeEvidence} = await import('./operational-runtime-evidence.mjs'));
    }
  }
  requireThat(store?.projectDir && store?.readProject, 'DEPLOYMENT_STORE_REQUIRED', 'A project store is required.');
  const pending = new Map(), managed = new Map();
  const owned = new Set();
  let closed = false;
  const projectRoot = projectId => {
    requireThat(store.readProject(projectId), 'PROJECT_NOT_FOUND', 'Project not found.');
    return inspectPath(path.resolve(store.projectDir(projectId)), 'directory');
  };
  function capture(projectId) {
    const directory = projectRoot(projectId), project = read(path.join(directory, 'project.json'));
    const {record} = readCurrentDevelopmentInput(directory, project);
    const source = developmentTaskGraphSource(record.input), revision = project.previewRevision, buildHash = project.previewBuildHash;
    requireThat(/^rev_[0-9]+$/u.test(revision ?? '') && hash(buildHash), 'DEPLOYMENT_PUBLICATION_REQUIRED', 'Publish the current generated implementation first.');
    const freshness = verifyRdlDeliveryFreshness({projectDir: directory, project});
    requireThat(freshness.ok, 'DEPLOYMENT_CHECKS_STALE', 'Current generated-contract checks are required.');
    const operationalFile = path.join(directory, OPERATIONAL_RUNTIME_FILE);
    requireThat(exists(operationalFile), 'DEPLOYMENT_BINDING_REQUIRED', 'A verified Mechanical runtime binding is required for this adopted revision.');
    requireThat(readOperationalRuntimeEvidence, 'DEPLOYMENT_SOURCE_CHANGED', 'The runtime registration changed during inspection. Refresh the project.');
    const operationalBytes = readBytes(operationalFile), operational = JSON.parse(operationalBytes);
    const proof = readOperationalRuntimeEvidence({projectDir: directory, projectId, source, revision: {revision, buildHash}});
    requireThat(proof.ok && proof.evidence.scope === 'ecoatm.mechanical', 'DEPLOYMENT_BINDING_STALE', 'Revalidate the Mechanical runtime binding for the current adopted revision.');
    requireThat(sha(readBytes(operationalFile)) === sha(operationalBytes), 'DEPLOYMENT_SOURCE_CHANGED', 'Runtime binding changed during deployment.');
    const packageRecord = read(path.join(operational.archive.runDirectory, 'deployment-package.json'));
    const manifest = read(packageRecord.manifestPath);
    const identity = {source, revision, buildHash, inputSha256: record.sha256, bindingHash: freshness.bindingHash,
      operationalSha256: sha(operationalBytes), manifestSha256: packageRecord.expectedManifestSha256};
    return {directory, project, source, revision, buildHash, operational, packageRecord, manifest, identity,
      key: canonicalHash({schema: 'aisep-project-deployment-package/1', ...identity})};
  }
  const current = (snapshot, {requireIdle = true} = {}) => {
    if (requireIdle) {
      requireThat(!closed, 'DEPLOYMENT_SERVICE_CLOSED', 'The deployment service is closed.');
      requireThat(!runService?.busy && !runService?.activeFor?.(snapshot.project.id) && !isVerifying(snapshot.project.id),
        'DEPLOYMENT_BUSY', 'Finish the active generation or checks before deployment.');
    }
    const fresh = capture(snapshot.project.id);
    requireThat(equal(fresh.identity, snapshot.identity), 'DEPLOYMENT_SOURCE_CHANGED', 'The adopted source, checks or publication changed during deployment.');
    saved(fresh);
    return fresh;
  };
  const stateFile = directory => path.join(directory, 'deployment-state.json');
  function saved(snapshot) {
    const file = stateFile(snapshot.directory);
    try {
      if (!exists(file)) return null;
      const value = read(file), source = value?.source;
      requireThat(value?.schema === 'aisep-project-deployment-state/1' && value.projectId === snapshot.project.id &&
        source && ['inputHash', 'specHash', 'verifiedPinsHash', 'releaseHash'].every(key => hash(source[key])) &&
        typeof source.baselineId === 'string' && source.baselineId && value.inputHash === source.inputHash &&
        /^rev_[0-9]+$/u.test(value.revision ?? '') && hash(value.buildHash) && hash(value.packageKey) &&
        ['starting', 'running', 'stopped', 'failed'].includes(value.status) && typeof value.operationId === 'string' &&
        /^[a-f0-9-]{36}$/u.test(value.operationId) && value.humanReviewSubmitted === false && value.businessAcceptance === false &&
        Array.isArray(value.reasons) && value.reasons.every(reason => typeof reason?.code === 'string' && typeof reason.message === 'string'),
      'DEPLOYMENT_STATE_INVALID', 'The saved deployment state is invalid. Preserve it for diagnosis before retrying.');
      if (value.packageKey === snapshot.key) requireThat(equal(value.source, snapshot.source) && value.revision === snapshot.revision && value.buildHash === snapshot.buildHash,
        'DEPLOYMENT_STATE_INVALID', 'The saved deployment identity does not match its current source.');
      if (['running', 'stopped'].includes(value.status)) {
        const expectedLaunch = path.join(snapshot.directory, 'deployment-launches', value.operationId + '.json');
        requireThat(value.launchReceiptPath === expectedLaunch && hash(value.launchReceiptSha256) && sha(readBytes(expectedLaunch)) === value.launchReceiptSha256,
          'DEPLOYMENT_STATE_INVALID', 'The saved native launch receipt changed. Preserve it for diagnosis before retrying.');
        const launch = read(expectedLaunch);
        requireThat(launch.schema === 'galaxy-generated-local-launch/1' && launch.identity?.inputHash === value.inputHash &&
          launch.identity?.revision === value.revision && launch.dataRoot === path.join(snapshot.directory, 'deployment-data', value.packageKey) &&
          launch.archiveDirectory === path.join(snapshot.directory, 'deployment-invocations', value.packageKey) &&
          launch.revisionDirectory === path.join(snapshot.directory, 'deployments', value.packageKey) && launch.dataRoot === value.dataRoot &&
          launch.archiveDirectory === value.archiveDirectory && launch.mandatoryHumanReview === true && launch.businessAcceptance === false,
        'DEPLOYMENT_STATE_INVALID', 'The saved native launch receipt has an invalid deployment identity.');
      }
      return value;
    } catch {
      throw fault('DEPLOYMENT_STATE_INVALID', 'The saved deployment state is invalid. Preserve it for diagnosis before retrying.');
    }
  }
  const projection = (projectId, snapshot, status, reasons = [], url = null) => ({schema: PROJECT_DEPLOYMENT_SCHEMA, projectId,
    supported: Boolean(snapshot), current: Boolean(snapshot), status, source: snapshot?.source ?? null,
    inputHash: snapshot?.source?.inputHash ?? null, revision: snapshot?.revision ?? null, buildHash: snapshot?.buildHash ?? null, url, reasons});
  const stateRecord = (snapshot, state) => ({...state, schema: 'aisep-project-deployment-state/1', projectId: snapshot.project.id, source: snapshot.source,
      inputHash: snapshot.source.inputHash, revision: snapshot.revision, buildHash: snapshot.buildHash, packageKey: snapshot.key,
      humanReviewSubmitted: false, businessAcceptance: false});
  function persist(snapshot, state) {
    const record = stateRecord(snapshot, state);
    writeAtomic(stateFile(snapshot.directory), record);
    return record;
  }
  async function healthy(entry) {
    requireThat(entry.app.server.listening, 'DEPLOYMENT_NOT_RUNNING', 'The managed generated application has stopped.');
    const url = new URL(entry.app.receipt.url), port = entry.app.server.address()?.port;
    requireThat(url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password &&
      Number(url.port) === port && ![5185, 62077, 52652].includes(port) && url.pathname === '/phone-inspection' &&
      url.search === '?lang=en' && !url.hash, 'DEPLOYMENT_HEALTH_FAILED', 'The generated application requires an isolated local runtime address.');
    await entry.app.adapter.verify();
    // Each probe owns its connection. Slow authority replay must not leave a
    // process-global keep-alive socket behind for later lifecycle requests.
    await new Promise((resolve, reject) => {
      const request = http.get(url, {agent: false, timeout: 3000}, response => {
        response.once('error', reject);
        response.once('aborted', () => reject(fault('DEPLOYMENT_HEALTH_FAILED', 'The managed generated application interrupted its HTTP check.')));
        response.once('end', () => response.statusCode === 200 ? resolve() : reject(fault('DEPLOYMENT_HEALTH_FAILED', 'The managed generated application failed its HTTP check.')));
        response.resume();
      });
      request.once('timeout', () => request.destroy(fault('DEPLOYMENT_HEALTH_FAILED', 'The managed generated application timed out during its HTTP check.')));
      request.once('error', reject);
    });
  }
  async function closeEntry(entry) {
    await entry.app.close(); owned.delete(entry);
  }
  function packageContents(snapshot, destination) {
    const publication = path.join(snapshot.directory, 'revisions', snapshot.revision), meta = read(path.join(publication, 'meta.json'));
    const copies = new Map([...meta.files.map(file => file.path), 'meta.json'].map(name => [name, readBytes(relative(publication, name))]));
    for (const key of artifactKeys.filter(key => !['service', 'generatedContract'].includes(key))) {
      const name = snapshot.manifest.artifacts[key]; copies.set(name, readBytes(relative(snapshot.packageRecord.revisionDirectory, name)));
    }
    copies.set('pins/publication.json', readBytes(path.join(snapshot.packageRecord.revisionDirectory, 'pins/publication.json')));
    const files = [...copies].sort(([left], [right]) => left.localeCompare(right)).map(([name, bytes]) => ({path: name, sha256: sha(bytes), bytes: bytes.length}));
    const manifest = {schema: 'galaxy-mechanical-deployment/1', identity: snapshot.manifest.identity,
      artifacts: snapshot.manifest.artifacts, files, initialWorld: snapshot.manifest.initialWorld};
    const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    const receipt = {schema: 'aisep-project-deployment-package/1', packageKey: snapshot.key, source: snapshot.source,
      revision: snapshot.revision, buildHash: snapshot.buildHash, revisionDirectory: destination,
      manifestPath: path.join(destination, 'galaxy-deployment.json'), expectedManifestSha256: sha(bytes),
      origin: {operationalSha256: snapshot.identity.operationalSha256, manifestSha256: snapshot.identity.manifestSha256}};
    return {copies, bytes, receipt};
  }
  async function assembly(snapshot) {
    const {createGeneratedMechanicalAdapter, validateMutableDeploymentTarget} = await import('../cases/phone-inspection/generated-runtime.mjs');
    const deployments = path.join(snapshot.directory, 'deployments'), destination = path.join(deployments, snapshot.key);
    await validateMutableDeploymentTarget({target: deployments, revisionDirectory: snapshot.packageRecord.revisionDirectory});
    await fsp.mkdir(deployments, {recursive: true}); inspectPath(deployments, 'directory');
    const manifests = path.join(snapshot.directory, 'deployment-packages');
    await fsp.mkdir(manifests, {recursive: true}); inspectPath(manifests, 'directory');
    const receiptFile = path.join(manifests, snapshot.key + '.json');
    const expected = packageContents(snapshot, destination);
    if (exists(destination)) {
      inspectPath(destination, 'directory');
      requireThat(exists(receiptFile), 'DEPLOYMENT_PACKAGE_INCOMPLETE', 'The immutable deployment has no validated package receipt.');
      const receipt = read(receiptFile);
      requireThat(equal(receipt, expected.receipt) && readBytes(receipt.manifestPath).equals(expected.bytes),
      'DEPLOYMENT_PACKAGE_CHANGED', 'The saved deployment receipt changed.');
      const adapter = await createGeneratedMechanicalAdapter({revisionDirectory: destination, expectedManifestSha256: receipt.expectedManifestSha256,
        archiveDirectory: path.join(snapshot.directory, 'deployment-invocations', snapshot.key)});
      await adapter.verify(); current(snapshot); return receipt;
    }
    const temporary = path.join(deployments, '.staging-' + randomUUID());
    await fsp.mkdir(temporary);
    try {
      for (const [name, bytes] of expected.copies) {
        const target = relative(temporary, name);
        await fsp.mkdir(path.dirname(target), {recursive: true}); await fsp.writeFile(target, bytes, {flag: 'wx'});
      }
      const bytes = expected.bytes;
      await fsp.writeFile(path.join(temporary, 'galaxy-deployment.json'), bytes, {flag: 'wx'});
      const adapter = await createGeneratedMechanicalAdapter({revisionDirectory: temporary, expectedManifestSha256: sha(bytes),
        archiveDirectory: path.join(snapshot.directory, 'deployment-invocations', snapshot.key)});
      await adapter.verify(); current(snapshot);
      const receipt = expected.receipt;
      await fsp.rename(temporary, destination);
      // Publishing the directory precedes the receipt. If receipt persistence
      // fails, the incomplete package is preserved and cannot be silently reused.
      current(snapshot); writeAtomic(receiptFile, receipt); return receipt;
    } finally {
      if (exists(temporary)) { requireThat(path.dirname(temporary) === deployments && path.basename(temporary).startsWith('.staging-'),
        'DEPLOYMENT_PATH_INVALID', 'Refuse cleanup outside the owned staging directory.'); fs.rmSync(temporary, {recursive: true, force: true}); }
    }
  }
  function validateExpected(expected) {
    requireThat(expected && Object.keys(expected).every(key => ['expectedInputHash', 'expectedRevision', 'expectedBuildHash'].includes(key)) &&
      hash(expected.expectedInputHash) && /^rev_[0-9]+$/u.test(expected.expectedRevision ?? '') && hash(expected.expectedBuildHash),
    'DEPLOYMENT_EXPECTED_IDENTITY_REQUIRED', 'Supply the current input hash, published revision and build hash.');
  }
  async function perform(projectId, expected) {
    await loadReader(projectId);
    const snapshot = capture(projectId);
    requireThat(expected.expectedInputHash === snapshot.source.inputHash && expected.expectedRevision === snapshot.revision &&
      expected.expectedBuildHash === snapshot.buildHash, 'DEPLOYMENT_EXPECTED_IDENTITY_CHANGED', 'Refresh the current project before deployment.');
    saved(snapshot);
    const previous = managed.get(projectId);
    let entry;
    const operationId = randomUUID(), startedAt = new Date().toISOString();
    try {
      if (previous?.key === snapshot.key) {
        let healthFailure;
        try { await healthy(previous); } catch (error) { healthFailure = error; }
        current(snapshot);
        if (!healthFailure) return projection(projectId, snapshot, 'running', [], previous.app.receipt.url);
        const failures = path.join(snapshot.directory, 'deployment-failures'); await fsp.mkdir(failures, {recursive: true});
        writeAtomic(path.join(failures, randomUUID() + '.json'), {schema: 'aisep-project-deployment-failure/1', projectId,
          source: snapshot.source, revision: snapshot.revision, buildHash: snapshot.buildHash, reasons: [safeReason(healthFailure)]});
        await closeEntry(previous); managed.delete(projectId);
      }
      persist(snapshot, {status: 'starting', operationId, startedAt, url: null, reasons: []});
      const packaged = await assembly(snapshot); current(snapshot);
      const receipts = path.join(snapshot.directory, 'deployment-launches'); await fsp.mkdir(receipts, {recursive: true}); inspectPath(receipts, 'directory');
      const dataRoot = path.join(snapshot.directory, 'deployment-data', snapshot.key), archiveDirectory = path.join(snapshot.directory, 'deployment-invocations', snapshot.key);
      const launchReceiptPath = path.join(receipts, operationId + '.json');
      const {launchGeneratedPhoneInspection} = await import('../../scripts/serve-generated-phone-inspection.mjs');
      current(snapshot);
      const app = await launchGeneratedPhoneInspection({revisionDirectory: packaged.revisionDirectory, expectedManifestSha256: packaged.expectedManifestSha256,
        archiveDirectory, dataRoot, launchReceiptPath, port: 0});
      entry = {key: snapshot.key, app, launchReceiptPath, snapshot}; owned.add(entry);
      await healthy(entry); current(snapshot);
      const launchSha256 = sha(readBytes(launchReceiptPath));
      persist(snapshot, {status: 'running', operationId, startedAt, launchedAt: app.receipt.startedAt, dataRoot,
        archiveDirectory, launchReceiptPath, launchReceiptSha256: launchSha256, url: app.receipt.url, reasons: []});
      managed.set(projectId, entry);
      if (previous && previous !== entry && owned.has(previous)) { await closeEntry(previous); current(snapshot); }
      return projection(projectId, snapshot, 'running', [], app.receipt.url);
    } catch (error) {
      if (entry) await closeEntry(entry).catch(() => {});
      if (managed.get(projectId) === entry) managed.delete(projectId);
      const reasons = [safeReason(error)], failures = path.join(snapshot.directory, 'deployment-failures');
      await fsp.mkdir(failures, {recursive: true}); inspectPath(failures, 'directory');
      const failure = {status: 'failed', operationId, startedAt, failedAt: new Date().toISOString(), url: null, reasons};
      const record = error.code === 'DEPLOYMENT_STATE_INVALID' ? stateRecord(snapshot, failure) : persist(snapshot, failure);
      writeAtomic(path.join(failures, operationId + '.json'), record);
      throw error;
    }
  }
  function deploy(projectId, expected) {
    try {
      validateExpected(expected);
      requireThat(!closed, 'DEPLOYMENT_SERVICE_CLOSED', 'The deployment service is closed.');
      requireThat(!runService?.busy && !runService?.activeFor?.(projectId) && !isVerifying(projectId), 'DEPLOYMENT_BUSY', 'Finish the active generation or checks before deployment.');
      const operation = pending.get(projectId);
      if (operation) { requireThat(equal(operation.expected, expected), 'DEPLOYMENT_BUSY', 'Another deployment is running for this project.'); return operation.promise; }
      // Reuse deterministic semantic replay only within this operation. The
      // owning readers still reread current approval, source and artifact bytes.
      const promise = withRequirementsReleaseReadScope(() => perform(projectId, expected)).finally(() => pending.delete(projectId));
      pending.set(projectId, {expected, promise}); return promise;
    } catch (error) { return Promise.reject(error); }
  }
  async function status(projectId) {
    await loadReader(projectId);
    return withRequirementsReleaseReadScope(() => statusInReadScope(projectId));
  }
  async function statusInReadScope(projectId) {
    let snapshot, prior;
    try { snapshot = capture(projectId); prior = saved(snapshot); }
    catch (error) {
      if (error.code === 'DEPLOYMENT_STATE_INVALID') return {...projection(projectId, snapshot, 'failed', [safeReason(error)]), current: false};
      let historical = false; try { historical = exists(path.join(store.projectDir(projectId), OPERATIONAL_RUNTIME_FILE)); } catch { /* Use the owning validation failure. */ }
      return projection(projectId, null, historical ? 'stale' : 'unavailable', [safeReason(error)]);
    }
    if (pending.has(projectId)) return projection(projectId, snapshot, 'starting');
    const entry = managed.get(projectId);
    if (entry && entry.key === snapshot.key) {
      try {
        await healthy(entry);
        try { current(snapshot, {requireIdle: false}); } catch (error) { return projection(projectId, null, error.code === 'DEPLOYMENT_STATE_INVALID' ? 'failed' : 'stale', [safeReason(error)]); }
        return projection(projectId, snapshot, 'running', [], entry.app.receipt.url);
      }
      catch (error) {
        const reasons = [safeReason(error)];
        return projection(projectId, snapshot, 'failed', reasons);
      }
    }
    if (prior && prior.packageKey === snapshot.key) return projection(projectId, snapshot, prior.status === 'failed' ? 'failed' : 'stopped', prior.reasons ?? []);
    return projection(projectId, snapshot, 'ready');
  }
  async function close() {
    if (closed) return;
    closed = true;
    await Promise.allSettled([...pending.values()].map(operation => operation.promise));
    const results = await Promise.allSettled([...owned].map(async entry => {
      await closeEntry(entry);
      try {
        const prior = saved(entry.snapshot);
        if (prior?.launchReceiptPath === entry.launchReceiptPath && prior.status === 'running') persist(entry.snapshot,
          {...prior, status: 'stopped', stoppedAt: new Date().toISOString(), url: null});
      } catch { /* A corrupt state artifact must never prevent owned-resource cleanup. */ }
    }));
    managed.clear();
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
    if (failures.length) throw new AggregateError(failures, 'Some owned deployment listeners could not be closed.');
  }
  return Object.freeze({status, deploy, close});
}

// Explicit application opt-in precedes historical case registrations. A stale
// application source cannot silently acquire an older platform controller.
export function createProjectDeploymentService(options = {}) {
  const mechanical = createMechanicalProjectDeploymentService(options);
  let fullcase;
  const application = createGeneratedApplicationProjectDeploymentService(options);
  const selectedApplications = new Set(), pending = new Map(), runtimeEpochs = new Map(); let closed = false, closing = null, runtimeEpoch = 0;
  const runtimeToken = projectId => [runtimeEpoch, runtimeEpochs.get(projectId) ?? 0];
  const owner = async projectId => {
    const directory = options.store.projectDir(projectId), inputFile = path.join(directory, 'development', 'development-input.json');
    let explicit = false;
    try { if (exists(inputFile)) explicit = Object.hasOwn(read(inputFile), 'applicationProfile'); }
    catch { /* The trusted reader below owns malformed or stale input errors. */ }
    let required = explicit;
    if (typeof options.applicationDelivery?.readFreshness === 'function') {
      try { required ||= (await options.applicationDelivery.readFreshness({projectId})).required === true; }
      catch { return application; }
    }
    if (required) { selectedApplications.add(projectId); return application; }
    if (selectedApplications.has(projectId)) { await application.status(projectId); selectedApplications.delete(projectId); }
    if (!isFullcaseProject(directory)) return mechanical;
    const {createFullcaseProjectDeploymentService} = await import('./project-fullcase-deployment.mjs');
    requireThat(!closed, 'DEPLOYMENT_SERVICE_CLOSED', 'The deployment service is closed.');
    return fullcase ??= createFullcaseProjectDeploymentService(options);
  };
  function deploy(projectId, expected) {
    try {
      requireThat(!closed, 'DEPLOYMENT_SERVICE_CLOSED', 'The deployment service is closed.');
      requireThat(!options.runService?.busy && !options.runService?.activeFor?.(projectId) && !options.isVerifying?.(projectId),
        'DEPLOYMENT_BUSY', 'Finish active generation or checks before deploying.');
      const prior = pending.get(projectId);
      if (prior) { requireThat(equal(prior.expected, expected), 'DEPLOYMENT_BUSY', 'Another deployment is running for this project.'); return prior.promise; }
      const frozen = structuredClone(expected), token = runtimeToken(projectId), promise = owner(projectId).then(service => {
        const current = runtimeToken(projectId);
        requireThat(token[0] === current[0] && token[1] === current[1], 'APPLICATION_MODEL_RUNTIME_CHANGED', 'The private application model provision changed during preparation.');
        requireThat(!closed, 'DEPLOYMENT_SERVICE_CLOSED', 'The deployment service is closed.'); return service.deploy(projectId, frozen);
      }).finally(() => pending.delete(projectId));
      pending.set(projectId, {expected:frozen, promise}); return promise;
    } catch (error) { return Promise.reject(error); }
  }
  return Object.freeze({status: async projectId => (await owner(projectId)).status(projectId), deploy,
    desktopDownload: (projectId,expected) => application.download(projectId,expected),
    invalidateModelRuntime: projectId => {
      if (projectId === undefined) runtimeEpoch++; else runtimeEpochs.set(projectId, (runtimeEpochs.get(projectId) ?? 0) + 1);
      return application.invalidateModelRuntime(projectId);
    },
    close: () => { if (closing) return closing; closed = true; closing = (async () => {
      const ownerClosures = Promise.allSettled([mechanical.close(), fullcase?.close(), application.close()]);
      await Promise.allSettled([...pending.values()].map(item => item.promise));
      const results = await ownerClosures;
      const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
      if (failures.length) throw new AggregateError(failures, 'Owned deployments could not all be closed.');})(); return closing; }});
}
