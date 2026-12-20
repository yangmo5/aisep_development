// Historical operational integration evidence. This never starts a process,
// invokes a model, submits a review, or certifies business acceptance.
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalHash} from '../requirements/identity.mjs';
import {developmentTaskGraphSource} from '../engine2/development-task-graph.mjs';
import {verifyRdlDeliveryFreshness} from '../engine2/rdl-delivery-evidence.mjs';
import {createGeneratedMechanicalAdapter, buildPhoneInspectionRuntimeContract} from '../cases/phone-inspection/generated-runtime.mjs';
import {toMechanicalInput} from '../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer.mjs';

export const OPERATIONAL_RUNTIME_SCHEMA = 'aisep-operational-runtime/1';
export const OPERATIONAL_RUNTIME_FILE = 'operational-runtime.json';
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Compute the native complete closure once at module initialization. Synchronous
// reads also rehash every referenced file, so source edits cannot reuse this pin.
const trustedRuntimeContract = await buildPhoneInspectionRuntimeContract();
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const equal = (left, right) => canonicalHash(left) === canonicalHash(right);
const requireThat = (condition, message) => {
  if (!condition) throw Object.assign(new Error(message), {code: 'OPERATIONAL_RUNTIME_INVALID'});
};
const within = (root, file) => file === root || file.startsWith(root + path.sep);
const present = file => { try { fs.lstatSync(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } };
const absolute = value => {
  requireThat(typeof value === 'string' && path.isAbsolute(value), 'An absolute evidence path is required.');
  return path.resolve(value);
};
function regular(file, kind = 'file') {
  const target = absolute(file), prefix = path.parse(target).root;
  let current = prefix;
  for (const part of target.slice(prefix.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    requireThat(!fs.lstatSync(current).isSymbolicLink(), 'Evidence cannot use symbolic links or junctions.');
  }
  const info = fs.lstatSync(target);
  requireThat(kind === 'file' ? info.isFile() : info.isDirectory(), 'Evidence has an incompatible file type.');
  return info;
}
function relativeFile(root, name) {
  requireThat(typeof name === 'string' && name && !name.includes('\\') && !/[:<>"|?*\u0000]/u.test(name) &&
    !name.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/u.test(part)),
  'Evidence paths must be normalized relative paths.');
  const result = path.join(root, ...name.split('/'));
  requireThat(within(root, result), 'An evidence path escaped its archive.');
  return result;
}
function walk(root, prefix = '') {
  regular(root, 'directory');
  const result = [];
  for (const entry of fs.readdirSync(path.join(root, prefix), {withFileTypes: true})) {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    relativeFile(root, name);
    requireThat(!entry.isSymbolicLink(), 'Evidence cannot use symbolic links.');
    if (entry.isDirectory()) result.push(...walk(root, name));
    else { requireThat(entry.isFile(), 'Evidence must contain regular files.'); result.push(name); }
  }
  return result.sort();
}
function collector() {
  const refs = new Map();
  const bytes = (file, expected) => {
    file = absolute(file);
    const info = regular(file);
    requireThat(info.size <= 8 * 1024 * 1024, 'An evidence file exceeds the size bound.');
    const value = fs.readFileSync(file), ref = {path: file, sha256: sha(value), bytes: value.length};
    if (expected) requireThat(hash(expected.sha256) && expected.sha256 === ref.sha256 &&
      (expected.bytes === undefined || expected.bytes === ref.bytes), 'Pinned evidence bytes changed.');
    if (refs.has(file)) requireThat(equal(refs.get(file), ref), 'Evidence changed while being inspected.');
    refs.set(file, ref);
    requireThat(refs.size <= 1024, 'Too many operational evidence references.');
    return value;
  };
  const json = (file, expected) => JSON.parse(bytes(file, expected).toString('utf8'));
  return {bytes, json, refs: () => [...refs.values()].sort((a, b) => a.path.localeCompare(b.path)),
    recheck: () => { for (const ref of [...refs.values()]) bytes(ref.path, ref); }};
}
function pending(inspection, imageHash) {
  const check = inspection?.checks?.[0], image = inspection?.images?.[0];
  requireThat(Number.isSafeInteger(inspection?.revision) && inspection.revision === 1 && inspection.checks?.length === 1 &&
    check.checkId === 'ecoatm.mechanical' && check.status === 'pending' && check.currentJudgmentId === check.judgmentId &&
    Array.isArray(check.reviews) && check.reviews.length === 0 && !Object.hasOwn(check, 'effectiveJudgment') &&
    !Object.hasOwn(check, 'invalidations') && ['Y', 'N', 'unknown'].includes(check.judgment?.result) &&
    inspection.images?.length === 1 && image.status === 'pending_human_review' && image.sha256 === imageHash &&
    image.judgmentId === check.judgmentId && inspection.report?.ok === false && inspection.report.status === 'blocked' &&
    equal(inspection.report.pendingCheckIds, ['ecoatm.mechanical']) && Array.isArray(inspection.events) &&
    !inspection.events.some(event => ['human_review_applied', 'report_exported'].includes(event.type)),
  'The candidate must remain pending mandatory human review with no exported report.');
}
function localOrigin(value) {
  const url = new URL(value);
  requireThat(url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password &&
    !url.search && !url.hash && url.pathname === '/' && Number(url.port) > 0, 'The archive must identify a loopback runtime.');
  return url.origin;
}
function exactDeclarations(c, declarations, root) {
  requireThat(Array.isArray(declarations) && declarations.length > 0, 'A complete evidence manifest is required.');
  const names = new Set();
  for (const ref of declarations) {
    const file = root ? relativeFile(root, ref.path) : absolute(ref.path);
    const key = process.platform === 'win32' ? file.toLowerCase() : file;
    requireThat(!names.has(key), 'Duplicate evidence references are forbidden.'); names.add(key);
    requireThat(Number.isSafeInteger(ref.bytes) && ref.bytes >= 0, 'Evidence needs an exact byte length.');
    c.bytes(file, ref);
  }
}

// Synchronous structural validation is reused by GET/lifecycle reads. Every
// derived fact is reconstructed from the pinned native archive, not saved flags.
function inspectArchive({runDirectory, expectedVerificationSha256}) {
  const root = absolute(runDirectory); regular(root, 'directory');
  requireThat(hash(expectedVerificationSha256), 'An independently supplied verification SHA-256 is required.');
  const c = collector(), packagePath = path.join(root, 'deployment-package.json');
  const verificationPath = path.join(root, 'runtime-verification/verification.json');
  const v = c.json(verificationPath, {sha256: expectedVerificationSha256}), deployment = c.json(packagePath);
  requireThat(v.schema === 'galaxy-generated-runtime-verification/1' && v.status === 'passed' &&
    v.mandatoryHumanReview === true && v.businessAcceptance === false && v.humanReviewSubmitted === false &&
    v.observerCallLimit === 1 && v.pinsUnchanged === true && v.candidateStatus === 'pending_human_review' &&
    v.reportExport?.status === 409 && v.reportExport.code === 'FINAL_REPORT_BLOCKED', 'A complete native operational verification is required.');
  requireThat(deployment.schema === 'galaxy-generated-deployment-package/1' && hash(deployment.buildHash) &&
    hash(deployment.expectedManifestSha256), 'A hash-bound generated package is required.');
  const revisionRoot = absolute(deployment.revisionDirectory), manifestPath = absolute(deployment.manifestPath);
  requireThat(manifestPath === path.join(revisionRoot, 'galaxy-deployment.json'), 'The manifest must belong to the immutable deployment.');
  const manifest = c.json(manifestPath, {sha256: deployment.expectedManifestSha256});
  requireThat(manifest.schema === 'galaxy-mechanical-deployment/1', 'A native Mechanical deployment manifest is required.');
  exactDeclarations(c, manifest.files, revisionRoot);
  requireThat(equal(walk(revisionRoot), [...manifest.files.map(file => file.path), 'galaxy-deployment.json'].sort()),
    'The complete immutable deployment file set changed.');
  const get = name => c.json(relativeFile(revisionRoot, manifest.artifacts[name]));
  const input = get('developmentInput'), checks = get('checks'), runtime = get('runtimeContract'), contract = get('gradingContract');
  const publication = c.json(path.join(revisionRoot, 'pins/publication.json'));
  const identity = {...manifest.identity, deploymentManifestSha256: deployment.expectedManifestSha256,
    runtimeContractSha256: sha(c.bytes(relativeFile(revisionRoot, manifest.artifacts.runtimeContract))),
    generatedContractSha256: sha(c.bytes(relativeFile(revisionRoot, manifest.artifacts.generatedContract))),
    checksSha256: sha(c.bytes(relativeFile(revisionRoot, manifest.artifacts.checks)))};
  requireThat(equal(deployment.identity, identity) && hash(identity.inputHash) && hash(identity.specHash) && hash(identity.releaseHash) &&
    /^rev_[0-9]+$/u.test(identity.revision) && input.inputHash === identity.inputHash && input.packageIdentity?.specHash === identity.specHash &&
    input.packageIdentity?.releaseHash === identity.releaseHash && checks.ok === true && checks.checks?.length > 0 &&
    checks.checker?.id === 'aisep-rdl-generated-contract-checker/2' && !checks.checks.some(check => check.level === 'fail') &&
    publication.schema === 'galaxy-generated-publication/1' && publication.revision === identity.revision &&
    publication.buildHash === deployment.buildHash && checks.deliveryBinding?.preview?.revision === identity.revision &&
    checks.deliveryBinding.preview.buildHash === deployment.buildHash, 'Deployment, generated checks and publication identities disagree.');
  requireThat(equal(runtime, trustedRuntimeContract), 'The complete current native runtime contract and Node identity are required.');
  exactDeclarations(c, runtime.files, repository);
  const launchPath = path.join(root, 'launch-receipt.json'), launch = c.json(launchPath, {sha256: v.launchReceiptSha256});
  requireThat(launch.schema === 'galaxy-generated-local-launch/1' && launch.status === 'launched' &&
    launch.implementation === 'model_generated_cli_with_trusted_platform' && launch.scope === 'ecoatm.mechanical' &&
    launch.mandatoryHumanReview === true && launch.businessAcceptance === false && equal(launch.identity, identity) &&
    absolute(launch.revisionDirectory) === revisionRoot && absolute(launch.archiveDirectory) === absolute(deployment.archiveDirectory) &&
    absolute(v.packagePath) === packagePath && absolute(v.launchReceiptPath) === launchPath && equal(v.identity, identity),
  'The native launch and verification must bind the same immutable package.');
  const origin = localOrigin(launch.baseUrl);
  requireThat(v.baseUrl === origin, 'The verification must refer to the launched local runtime.');
  const imageBytes = c.bytes(v.sourceImage?.path, v.sourceImage), imageHash = sha(imageBytes), inspection = v.uploadProjection;
  requireThat(imageBytes.length > 0 && v.inspectionId === inspection?.inspectionId && v.deviceId === inspection?.deviceId &&
    v.revision === inspection?.revision && /^[A-Za-z0-9_-]+$/u.test(v.inspectionId), 'The source image and inspection identities disagree.');
  pending(inspection, imageHash);
  const image = inspection.images[0], inspectionRoot = relativeFile(absolute(launch.dataRoot), v.inspectionId);
  requireThat(/^[A-Za-z0-9_-]+$/u.test(image.id), 'An exact stored image identity is required.');
  const imageRoot = path.join(inspectionRoot, 'images', image.id), observerRoot = path.join(inspectionRoot, 'observations', image.id);
  const invocationRoot = absolute(v.generated?.directory);
  requireThat(within(absolute(deployment.archiveDirectory), invocationRoot) && invocationRoot !== absolute(deployment.archiveDirectory),
    'The generated invocation must belong to its archive.');
  exactDeclarations(c, v.artifacts);
  requireThat(v.artifacts.every(ref => [imageRoot, observerRoot, invocationRoot].some(directory => path.dirname(absolute(ref.path)) === directory)),
    'Native artifact declarations escaped their owning image, observer or invocation archive.');
  const declaredArtifacts = v.artifacts.map(ref => absolute(ref.path)).sort();
  const actualArtifacts = [imageRoot, observerRoot, invocationRoot].flatMap(directory => walk(directory).map(name => relativeFile(directory, name))).sort();
  requireThat(equal(declaredArtifacts, actualArtifacts), 'The retained native artifact declarations are incomplete.');
  requireThat(c.bytes(path.join(imageRoot, 'original.png')).equals(imageBytes), 'The original image bytes changed.');
  const observation = c.json(path.join(imageRoot, 'observation.json')), candidate = c.json(path.join(imageRoot, 'candidate.json'));
  const observerManifest = c.json(path.join(observerRoot, 'manifest.json'));
  const observerFiles = ['request.json', 'transport-request.json', 'raw-provider-response.json', 'model-response.json', 'normalized-response.json', 'observation.json'];
  requireThat(observerManifest.schema === 'galaxy-image-observation-artifacts/1' && observerManifest.adapterVersion === 'galaxy-image-observer/2' &&
    observerManifest.status === 'valid_unreviewed' && observerManifest.callNumber === 1 && observerManifest.logicalCallLimit === 1 &&
    observerManifest.timeoutMs === 60000 && observerManifest.transport?.maxAttempts === 1 && observerManifest.transport.attemptsUsed === 1 &&
    observerManifest.model?.executionMode === 'live_provider' && observerManifest.imageId === image.id &&
    equal(Object.keys(observerManifest.artifactHashes ?? {}).sort(), observerFiles.sort()), 'One complete native observer call is required.');
  for (const name of observerFiles) c.bytes(path.join(observerRoot, name), {sha256: observerManifest.artifactHashes[name]});
  const native = c.json(path.join(observerRoot, 'request.json')), wire = c.json(path.join(observerRoot, 'transport-request.json'));
  const raw = c.json(path.join(observerRoot, 'raw-provider-response.json'));
  const nativeImages = native.messages?.flatMap(message => Array.isArray(message.content) ? message.content.filter(part => part.type === 'image_url') : []) ?? [];
  const wireImages = [];
  const collectImages = value => { if (typeof value === 'string' && value.startsWith('data:image/')) wireImages.push(value);
    else if (Array.isArray(value)) value.forEach(collectImages); else if (value && typeof value === 'object') Object.values(value).forEach(collectImages); };
  collectImages(JSON.parse(wire.body));
  requireThat(native.adapterVersion === 'galaxy-image-observer/2' && native.model?.executionMode === 'live_provider' &&
    wire.provenance === 'live_provider' && raw.provenance === 'provider_http_response' && raw.rawHttpAvailable === true && raw.status === 200 &&
    hash(wire.sourceSha256) && hash(raw.sourceSha256) && (wire.redacted === true || sha(wire.body) === wire.sourceSha256) &&
    (raw.redacted === true || sha(raw.body) === raw.sourceSha256) && nativeImages.length === 1 && wireImages.length === 1 &&
    nativeImages[0].image_url?.url === 'data:image/png;base64,' + imageBytes.toString('base64') && wireImages[0] === nativeImages[0].image_url.url,
  'The native provider request must preserve the exact original image.');
  const {recordHash, evidenceRef, ...observationCore} = observation;
  requireThat(observation.adapterVersion === 'galaxy-image-observer/2' && observation.origin === 'model_inference' &&
    observation.humanConfirmed === false && observation.reviewStatus === 'required' && observation.model?.executionMode === 'live_provider' &&
    observation.image?.imageId === image.id && observation.image.sha256 === imageHash && recordHash === canonicalHash(observationCore) &&
    evidenceRef === 'sha256:' + recordHash && equal(observation, c.json(path.join(observerRoot, 'observation.json'))), 'The observation is not bound to the image.');
  const implementation = c.bytes(relativeFile(revisionRoot, manifest.artifacts.service));
  requireThat(c.bytes(path.join(invocationRoot, 'business-service.mjs')).equals(implementation) &&
    c.bytes(path.join(invocationRoot, 'deployment-manifest.json')).equals(c.bytes(manifestPath)), 'The invocation must archive exact deployed bytes.');
  const receipt = c.json(path.join(invocationRoot, 'receipt.json'));
  requireThat(receipt.schema === 'galaxy-generated-runtime-invocation/1' && receipt.ok === true && equal(receipt.identity, identity) &&
    receipt.calls?.length === 2 && receipt.calls[0].kind === 'command' && receipt.calls[0].id === contract.actionId && receipt.calls[0].ok === true &&
    receipt.calls[1].kind === 'query' && receipt.calls[1].id === contract.queryId && receipt.calls[1].ok === true &&
    equal(v.generated.identity, receipt.identity) && equal(v.generated.pins, receipt.pins) && equal(v.generated.calls, receipt.calls), 'Actual command and query receipts are required.');
  for (const call of receipt.calls) for (const kind of ['input', 'output']) c.bytes(path.join(invocationRoot, call.kind + '.' + kind + '.json'), {sha256: call[kind + 'Sha256']});
  const command = c.json(path.join(invocationRoot, 'command.input.json')), query = c.json(path.join(invocationRoot, 'query.input.json'));
  const commandOutput = c.json(path.join(invocationRoot, 'command.output.json')), queryOutput = c.json(path.join(invocationRoot, 'query.output.json'));
  requireThat(command.schema === 'aisep-rdl-generated-invocation/1' && command.kind === 'command' && command.id === contract.actionId &&
    equal(command.input, toMechanicalInput(observation, {deviceId: v.deviceId})) && equal(command.world, manifest.initialWorld) &&
    equal(command.actorRoles, [contract.writerRole]) && command.actorId === null && query.schema === 'aisep-rdl-generated-invocation/1' &&
    query.kind === 'query' && query.id === contract.queryId && equal(query.world, commandOutput.state) && query.actorId === null &&
    equal(query.input, {}) && equal(query.actorRoles, ['role.viewer']) && commandOutput.status === 'allowed' && queryOutput.status === 'allowed' &&
    equal(commandOutput.state[contract.rowsId], queryOutput.rows) && queryOutput.rows?.length === 1 && equal(queryOutput.rows[0], candidate.candidateRow),
  'The generated command and read-only query must preserve the same image-bound candidate.');
  requireThat(candidate.inspectionId === v.inspectionId && candidate.deviceId === v.deviceId && equal(candidate.pins, receipt.pins) &&
    candidate.candidateRow.deviceId === v.deviceId && candidate.candidateRow.evidenceRef === evidenceRef &&
    candidate.candidateRow.mechanical === inspection.checks[0].judgment.result && candidate.candidateRow.reason === inspection.checks[0].judgment.rationale &&
    candidate.pins.observationRecordHash === recordHash && candidate.pins.deploymentManifestSha256 === deployment.expectedManifestSha256 &&
    candidate.pins.generatedImplementationSha256 === sha(implementation) && equal(candidate, c.json(path.join(invocationRoot, 'candidate.json'))),
  'Candidate, native observation, generated execution and projection pins disagree.');
  const reviewRoot = path.join(inspectionRoot, 'review'), head = c.json(path.join(reviewRoot, 'head.json'));
  const review = c.json(relativeFile(reviewRoot, head.snapshotFile), {sha256: head.snapshotSha256});
  const judgments = review.checks?.['ecoatm.mechanical']?.judgments, candidateCheck = candidate.reviewState?.checks?.['ecoatm.mechanical'];
  const judgment = candidateCheck?.judgments?.find(item => item.judgmentId === candidateCheck.currentJudgmentId);
  requireThat(review.revision === inspection.revision && judgments?.length === 1 && judgments[0].status === 'pending' &&
    judgments[0].reviews?.length === 0 && !Object.hasOwn(judgments[0], 'effectiveJudgment') && candidateCheck.judgments.length === 1 &&
    judgment?.status === 'pending' && judgment.reviews?.length === 0 && !Object.hasOwn(judgment, 'effectiveJudgment') &&
    candidate.finalReport?.ok === false && review.history?.length === 1 && review.history[0].type === 'agent_judgment_recorded', 'No human decision or final report may be invented.');
  const finalReports = path.join(reviewRoot, 'final-reports');
  requireThat(!present(finalReports) || walk(finalReports).length === 0, 'The pending integration case cannot have a final report.');
  const httpRoot = path.join(root, 'runtime-verification/http'), route = '/api/phone-inspection/' + encodeURIComponent(v.inspectionId);
  requireThat(absolute(v.httpDirectory) === httpRoot, 'HTTP evidence must use its native archive.');
  const exchanges = [['session', 'GET', '/api/phone-inspection/session', 200], ['list-before', 'GET', '/api/phone-inspection', 200],
    ['create-inspection', 'POST', '/api/phone-inspection', 201], ['upload-standard-image', 'POST', route + '/images', 200],
    ['blocked-report-export', 'POST', route + '/report', 409], ['reload-inspection', 'GET', route, 200],
    ['read-original-image', 'GET', route + '/images/' + encodeURIComponent(image.id), 200]];
  requireThat(v.httpArtifacts?.length === exchanges.length, 'Exactly seven native HTTP exchanges are required.');
  const responses = new Map();
  for (let index = 0; index < exchanges.length; index++) {
    const [label, method, url, status] = exchanges[index], file = path.join(httpRoot, String(index + 1).padStart(2, '0') + '-' + label + '.json');
    const ref = v.httpArtifacts.find(item => absolute(item.path) === file);
    requireThat(ref, 'A required native HTTP exchange is missing.');
    const exchange = c.json(file, ref), request = exchange.request, response = exchange.response;
    requireThat(exchange.schema === 'galaxy-generated-runtime-http-exchange/1' && exchange.label === label &&
      request?.method === method && request.url === origin + url && response?.status === status && !exchange.error, 'Native HTTP method, route or status is inconsistent.');
    for (const [side, body] of [[request, request.body === null ? null : Buffer.from(request.body ?? '')],
      [response, Buffer.from(response.body ?? '', response.bodyEncoding === 'base64' ? 'base64' : 'utf8')]]) {
      if (body === null) requireThat(side.sourceSha256 === null && side.byteLength === 0, 'Unexpected HTTP request body.');
      else requireThat(hash(side.sourceSha256) && (side.redacted === true || sha(body) === side.sourceSha256 && body.length === side.byteLength), 'An HTTP body changed.');
    }
    if (label === 'read-original-image') requireThat(response.bodyEncoding === 'base64' && Buffer.from(response.body, 'base64').equals(imageBytes), 'The image GET must return exact original bytes.');
    else responses.set(label, JSON.parse(response.body));
    if (label === 'upload-standard-image') {
      requireThat(request.redacted === false, 'The upload body must be retained exactly.');
      const uploaded = JSON.parse(request.body);
      requireThat(uploaded.expectedRevision === 0 && uploaded.evidenceMode === 'replace' && uploaded.type === 'image/png' &&
        uploaded.dataUrl === 'data:image/png;base64,' + imageBytes.toString('base64'), 'The actual upload must preserve the source image.');
    }
    if (label === 'blocked-report-export') requireThat(request.redacted === false && JSON.parse(request.body).expectedRevision === inspection.revision,
      'The report export request must target the pending revision.');
  }
  const created = responses.get('create-inspection'), blocked = responses.get('blocked-report-export'), reloaded = responses.get('reload-inspection');
  requireThat(responses.get('session')?.capabilities?.modelAvailable === true && Array.isArray(responses.get('list-before')?.inspections) &&
    !responses.get('list-before').inspections.some(item => item.deviceId === v.deviceId) && created?.inspectionId === v.inspectionId &&
    created.deviceId === v.deviceId && created.revision === 0 && equal(responses.get('upload-standard-image'), inspection), 'The HTTP archive must show a fresh inspection and the same uploaded projection.');
  pending(reloaded, imageHash);
  requireThat(reloaded.inspectionId === inspection.inspectionId && reloaded.revision === inspection.revision &&
    blocked?.error?.code === 'FINAL_REPORT_BLOCKED' && blocked.projection?.inspectionId === inspection.inspectionId &&
    blocked.projection.revision === inspection.revision && equal(blocked.projection.checks, inspection.checks) && equal(blocked.projection.report, inspection.report) &&
    equal(reloaded.checks, inspection.checks) && equal(reloaded.report, inspection.report), 'HTTP409 and reload must preserve the same pending review gate.');
  c.recheck();
  return {proof: {kind: 'operational_integration', scope: 'ecoatm.mechanical', source: developmentTaskGraphSource(input),
    revision: identity.revision, buildHash: deployment.buildHash, inspectionId: v.inspectionId, deviceId: v.deviceId,
    candidateStatus: 'pending_human_review', humanReviewSubmitted: false, businessAcceptance: false,
    mandatoryHumanReview: true, processLiveness: 'not_asserted',
    archive: {runDirectory: root, verificationSha256: expectedVerificationSha256}, reportHash: expectedVerificationSha256,
    checks: [{id: 'operational-generated-runtime', level: 'info', message: 'Archived generated command, query, image and HTTP409 preserve mandatory human review.'}],
    references: c.refs()}, c, deployment, manifest, publication};
}

/** Read-only; native adapter verification adds complete deployment/closure validation. */
export async function inspectGalaxyOperationalArchive(options = {}) {
  const inspected = inspectArchive(options), {deployment, c} = inspected;
  const adapter = await createGeneratedMechanicalAdapter({revisionDirectory: deployment.revisionDirectory,
    expectedManifestSha256: deployment.expectedManifestSha256, archiveDirectory: deployment.archiveDirectory});
  await adapter.verify();
  requireThat(equal(adapter.identity, deployment.identity), 'The native adapter identity changed.');
  c.recheck();
  return inspected.proof;
}

function publicationEvidence(projectDir, project, inspected) {
  const {c, deployment, manifest, publication} = inspected, revision = project.previewRevision;
  requireThat(revision === inspected.proof.revision && project.previewBuildHash === inspected.proof.buildHash &&
    publication.projectId === project.id, 'The operational package must describe the current project publication.');
  const root = path.join(projectDir, 'revisions', revision), meta = c.json(path.join(root, 'meta.json'));
  const names = walk(root).filter(name => name !== 'meta.json' && !name.split('/').some(part => part.startsWith('.') || part === 'node_modules'));
  requireThat(Array.isArray(meta.files) && equal(names, meta.files.map(file => file.path).sort()) &&
    equal(meta, publication.metadata), 'The original publication metadata changed.');
  const digest = createHash('sha256');
  for (const name of names) {
    const bytes = c.bytes(relativeFile(root, name));
    requireThat(meta.files.find(file => file.path === name).bytes === bytes.length &&
      bytes.equals(c.bytes(relativeFile(deployment.revisionDirectory, name))), 'The original publication differs from the packaged bytes.');
    for (const part of ['file\0', name, '\0', String(bytes.length), '\0', bytes, '\0']) digest.update(part);
  }
  requireThat(digest.digest('hex') === inspected.proof.buildHash && meta.buildHash === inspected.proof.buildHash && meta.revision === revision,
    'The published build hash no longer describes its immutable bytes.');
  for (const [original, packaged] of [['development/development-input.json', 'developmentInput'], ['rdl/checks/rdl-checks.json', 'checks']]) {
    requireThat(c.bytes(path.join(projectDir, ...original.split('/'))).equals(c.bytes(relativeFile(deployment.revisionDirectory, manifest.artifacts[packaged]))),
      'Current adopted input or checks differ from the operational package.');
  }
  return {revision, buildHash: meta.buildHash};
}

/** No writes. A malformed operational receipt never falls back to static checks. */
export function readOperationalRuntimeEvidence({projectDir, projectId, source, revision} = {}) {
  const file = path.join(projectDir, OPERATIONAL_RUNTIME_FILE);
  try {
    if (!present(file)) return {present: false, ok: false};
    const record = collector().json(file);
    requireThat(record.schema === OPERATIONAL_RUNTIME_SCHEMA && (!projectId || record.projectId === projectId) &&
      equal(record.source, source) && record.revision === revision?.revision && record.buildHash === revision?.buildHash,
    'Operational evidence does not describe the current adopted input and publication.');
    const inspected = inspectArchive({runDirectory: record.archive?.runDirectory, expectedVerificationSha256: record.archive?.verificationSha256});
    const project = collector().json(path.join(projectDir, 'project.json'));
    publicationEvidence(projectDir, project, inspected);
    const expected = {schema: OPERATIONAL_RUNTIME_SCHEMA, ...inspected.proof, projectId: project.id, references: inspected.c.refs()};
    requireThat(equal(record, expected), 'The project receipt differs from its independently rederived native proof.');
    inspected.c.recheck();
    return {present: true, ok: true, evidence: {source, revision: record.revision, buildHash: record.buildHash,
      reportHash: record.reportHash, kind: record.kind, path: OPERATIONAL_RUNTIME_FILE, scope: record.scope,
      candidateStatus: record.candidateStatus, humanReviewSubmitted: false, businessAcceptance: false,
      processLiveness: 'not_asserted', ok: true, checks: inspected.proof.checks}};
  } catch (error) { return {present: true, ok: false, reasons: [{code: 'OPERATIONAL_RUNTIME_STALE_OR_INVALID', message: error.message}]}; }
}

/** Programmatic opt-in import. Current authority is checked across every await. */
export async function importGalaxyOperationalRuntime({projectDir, runDirectory, expectedVerificationSha256} = {}) {
  projectDir = absolute(projectDir); regular(projectDir, 'directory');
  const {readCurrentDevelopmentInput} = await import('./project-lifecycle.mjs');
  const capture = () => {
    const project = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'));
    requireThat(!project.activeRunId, 'Finish the engineering run before importing runtime evidence.');
    const {record} = readCurrentDevelopmentInput(projectDir, project);
    const freshness = verifyRdlDeliveryFreshness({projectDir, project});
    requireThat(freshness.ok === true, 'Current independent generated-contract checks are required.');
    return {project, source: developmentTaskGraphSource(record.input), inputSha256: record.sha256,
      previewRevision: project.previewRevision, previewBuildHash: project.previewBuildHash, bindingHash: freshness.bindingHash,
      adoption: project.rdlMode};
  };
  const before = capture(), inspected = inspectArchive({runDirectory, expectedVerificationSha256});
  requireThat(equal(before.source, inspected.proof.source), 'The operational archive describes another adopted source.');
  publicationEvidence(projectDir, before.project, inspected);
  await inspectGalaxyOperationalArchive({runDirectory, expectedVerificationSha256});
  requireThat(equal(capture(), before), 'The adopted source or publication changed during verification.');
  inspected.c.recheck();
  const record = {schema: OPERATIONAL_RUNTIME_SCHEMA, ...inspected.proof, projectId: before.project.id, references: inspected.c.refs()};
  const target = path.join(projectDir, OPERATIONAL_RUNTIME_FILE), temporary = path.join(projectDir, '.operational-runtime-' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temporary, JSON.stringify(record, null, 2) + '\n', {flag: 'wx'});
    requireThat(equal(capture(), before), 'The adopted source or publication changed before saving.');
    inspected.c.recheck();
    fs.renameSync(temporary, target);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  return record;
}
