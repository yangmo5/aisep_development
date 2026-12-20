// Historical proof of actual generated execution and an unreviewed image flow.
// Reads never start processes, invoke models, submit reviews or write evidence.
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {developmentTaskGraphSource} from '../engine2/development-task-graph.mjs';
import {buildFullcasePlatformContract, inspectFullcasePackage, repositoryRoot,
  fullcaseRegular as regular, fullcaseRelative as relative, fullcaseWalk as walk,
  fullcaseSha as sha, fullcaseHash as hash} from '../cases/phone-inspection-v2/deployment-package.mjs';

export const FULLCASE_RUNTIME_SCHEMA = 'aisep-fullcase-runtime/1';
export const FULLCASE_RUNTIME_FILE = 'fullcase-runtime.json';
const trustedPlatformContract = await buildFullcasePlatformContract();
const equal = (a, b) => canonicalHash(a) === canonicalHash(b);
const requireThat = (condition, message) => {
  if (!condition) throw Object.assign(new Error(message), {code: 'FULLCASE_RUNTIME_INVALID'});
};
const absolute = value => {requireThat(typeof value === 'string' && path.isAbsolute(value), 'An absolute evidence path is required.'); return path.resolve(value);};
const within = (root, file) => file !== root && file.startsWith(root + path.sep);
const english = value => typeof value === 'string' && value.trim() && /[A-Za-z]/u.test(value) && !/[^\p{Script=Latin}\p{Mark}\P{Letter}]/u.test(value);
const components = ['power', 'lcd', 'mechanical', 'alpha'];
const oracles = {
  power: 'experiments/yinhe-phone-inspection/2026-11-23-model-draft-probe/power-oracle.json',
  lcd: 'experiments/yinhe-phone-inspection/2026-11-24-complete-case/lcd/fixture-v2/oracle.json',
  mechanical: 'experiments/yinhe-phone-inspection/2026-11-23-component-model-probe/mechanical/oracle.json',
  alpha: 'experiments/yinhe-phone-inspection/2026-11-24-complete-case/alpha/fixture-v2/oracle.json',
};

function collector() {
  const refs = new Map();
  const bytes = (name, expected) => {
    const file = absolute(name); regular(file); const info = fs.statSync(file);
    requireThat(info.size <= 16 * 1024 * 1024, 'A retained evidence file exceeds the size bound.');
    const value = fs.readFileSync(file), ref = {path: file, sha256: sha(value), bytes: value.length};
    if (expected) requireThat(hash(expected.sha256) && expected.sha256 === ref.sha256 &&
      (expected.bytes === undefined || expected.bytes === ref.bytes), 'Pinned evidence bytes changed.');
    if (refs.has(file)) requireThat(equal(refs.get(file), ref), 'Evidence changed during verification.');
    refs.set(file, ref); requireThat(refs.size <= 8192, 'Too many retained evidence references.'); return value;
  };
  const json = (file, expected) => JSON.parse(bytes(file, expected).toString('utf8'));
  return {bytes, json, references: () => [...refs.values()].sort((a, b) => a.path.localeCompare(b.path)),
    recheck: () => {for (const ref of [...refs.values()]) bytes(ref.path, ref);}};
}

function declarations(c, entries) {
  requireThat(Array.isArray(entries) && entries.length > 0, 'Exact retained artifact declarations are required.');
  const names = new Set();
  for (const entry of entries) {
    const name = absolute(entry.path), key = name.toLowerCase();
    requireThat(!names.has(key) && Number.isSafeInteger(entry.bytes) && entry.bytes >= 0, 'Evidence references require unique paths and exact byte lengths.');
    names.add(key); c.bytes(name, entry);
  }
}

function inspectInvocation(c, checked, {directory, receiptSha256, component, inputHash, result, deviceId, evidenceRef}) {
  directory = absolute(directory);
  const binding = checked.contract.components[component], contract = binding?.contract;
  requireThat(contract, 'The invocation must use one declared source-bound classifier.');
  const receipt = c.json(path.join(directory, 'receipt.json'), {sha256: receiptSha256});
  requireThat(receipt.schema === 'galaxy-fullcase-generated-invocation/1' && receipt.ok === true &&
    receipt.component === component && receipt.inputHash === inputHash && equal(receipt.identity, checked.identity) &&
    receipt.calls?.length === 2 && receipt.calls[0].kind === 'command' && receipt.calls[0].id === contract.actionId &&
    receipt.calls[1].kind === 'query' && receipt.calls[1].id === contract.queryId && receipt.calls.every(call => call.ok === true),
  'Actual current generated command and pure query receipts are required.');
  requireThat(c.bytes(path.join(directory, 'business-service.mjs')).equals(checked.contents.get(checked.manifest.artifacts.service)) &&
    c.bytes(path.join(directory, 'deployment-manifest.json')).equals(checked.manifestBytes), 'The invocation used different generated or deployment bytes.');
  const values = {};
  for (const call of receipt.calls) for (const kind of ['input', 'output']) {
    values[call.kind + kind] = c.json(path.join(directory, call.kind + '.' + kind + '.json'), {sha256: call[kind + 'Sha256']});
  }
  const context = c.json(path.join(directory, 'assessment-context.json'));
  const command = values.commandinput, output = values.commandoutput, query = values.queryinput, readback = values.queryoutput;
  const rows = output.state?.[contract.rowsId], row = rows?.[0];
  const mapped = Object.fromEntries(Object.entries(context.input ?? {}).map(([key, value]) => [binding.inputMap[key], value]));
  requireThat(context.component === component && context.deviceId === deviceId && context.inputHash === inputHash &&
    context.input?.[contract.inputPrefix + 'deviceId'] === deviceId && context.input?.[contract.inputPrefix + 'evidenceRef'] === evidenceRef &&
    equal(Object.keys(context.input).sort(), contract.inputNames.map(name => contract.inputPrefix + name).sort()) &&
    command.schema === 'aisep-rdl-generated-invocation/1' && command.kind === 'command' && command.id === contract.actionId &&
    equal(command.world, checked.manifest.initialWorld) && equal(command.input, mapped) && equal(command.actorRoles, [contract.writerRole]) && command.actorId === null &&
    query.schema === command.schema && query.kind === 'query' && query.id === contract.queryId && equal(query.world, output.state) &&
    equal(query.input, {}) && equal(query.actorRoles, ['role.viewer']) && query.actorId === null,
  'The actual generated invocations lost their exact inputs or authorization basis.');
  requireThat(output.status === 'allowed' && readback.status === 'allowed' && !Object.hasOwn(output, '__entryError') &&
    !Object.hasOwn(readback, 'state') && equal(output.reasonCodes ?? [], []) && equal(readback.reasonCodes ?? [], []) &&
    equal(Object.keys(output.state).sort(), Object.keys(checked.manifest.initialWorld).sort()) &&
    Object.keys(output.state).every(key => key === contract.rowsId || equal(output.state[key], checked.manifest.initialWorld[key])) &&
    Array.isArray(rows) && rows.length === 1 && equal(readback.rows, rows) &&
    equal(Object.keys(row).sort(), [...contract.requiredColumns].sort()) && row.deviceId === deviceId &&
    row.evidenceRef === evidenceRef && row[contract.resultColumn] === result && english(row.reason),
  'The generated result and pure readback must preserve one exact retained candidate.');
  const saved = c.json(path.join(directory, 'candidate.json')), candidate = saved.candidate;
  requireThat(saved.component === component && saved.inspectionId === context.inspectionId && saved.deviceId === deviceId && equal(saved.row, row) &&
    candidate?.result === result && candidate.rationale === row.reason && candidate.inputHash === inputHash &&
    candidate.ruleSetHash === binding.ruleSetHash && equal(candidate.pins, receipt.pins) &&
    candidate.pins.invocationDirectory === directory && candidate.pins.generatedImplementationSha256 === sha(checked.contents.get(checked.manifest.artifacts.service)) &&
    candidate.pins.generatedContractSha256 === sha(checked.contents.get(checked.manifest.artifacts.generatedContract)) &&
    candidate.pins.checksSha256 === sha(checked.contents.get(checked.manifest.artifacts.checks)), 'The candidate no longer binds the actual generated artifact and result.');
  return {context, receipt, row, candidate};
}

function inspectSemantics(c, checked, pin) {
  const file = absolute(pin?.path), report = c.json(file, pin), directory = path.dirname(file);
    requireThat(report.schema === 'galaxy-generated-fullcase-semantic-verification/1' && report.status === 'passed' &&
    report.physicalTruth === false && report.humanReviewSubmitted === false && report.businessAcceptance === false &&
    equal(report.identity, checked.identity) && equal(report.publication?.source, developmentTaskGraphSource(checked.input)) &&
    report.publication.revision === checked.identity.revision && report.publication.buildHash === checked.identity.buildHash &&
    absolute(report.outputDirectory) === directory && report.package?.expectedManifestSha256 === checked.identity.deploymentManifestSha256 &&
    absolute(report.package.revisionDirectory) === checked.directory && report.checks?.length >= 2 &&
    ['publication-unchanged-during-verification', 'generated-package-and-platform-remain-intact'].every(id => report.checks.some(check => check.id === id && check.passed === true)) &&
    report.checks.every(check => check.passed === true), 'A current complete generated semantic verification is required.');
  const packageRecord = c.json(path.join(directory, 'package.json'));
  requireThat(equal(packageRecord.packaged, report.package) && equal(packageRecord.identity, checked.identity) &&
    equal(packageRecord.source, developmentTaskGraphSource(checked.input)), 'The semantic package and source records disagree.');
  let total = 0;
  for (const component of components) {
    const oraclePath = relative(repositoryRoot, oracles[component]), oracleBytes = c.bytes(oraclePath), oracle = JSON.parse(oracleBytes);
    const entries = component === 'alpha' ? oracle.cases.filter(entry => /^[YN]{3}$/u.test(['power', 'lcd', 'mechanical'].map(key => entry.input[key]).join(''))) : oracle.cases;
    const result = report.components?.[component];
    requireThat(result?.component === component && result.oracleFile === oracles[component] && result.oracleSha256 === sha(oracleBytes) &&
      result.total === entries.length && result.passed === entries.length && result.failed === 0 && result.cases?.length === entries.length,
    'Every frozen semantic oracle case must be executed exactly once.');
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index], observed = result.cases[index], expected = entry.expectedResult ?? entry.expectedPower;
      requireThat(observed.id === entry.id && observed.passed === true && observed.result === expected && observed.expectedResult === expected &&
        observed.ruleSetHash === checked.contract.components[component].ruleSetHash &&
        within(path.join(directory, 'generated-invocations'), absolute(observed.invocationDirectory)), 'A semantic case lost its exact oracle or generated invocation identity.');
      requireThat(equal(c.json(path.join(directory, component + '-' + String(index + 1).padStart(3, '0') + '.json')), observed), 'The individual semantic case archive changed.');
      const invocation = inspectInvocation(c, checked, {directory: observed.invocationDirectory, receiptSha256: observed.receiptSha256,
        component, inputHash: observed.inputHash, result: expected, deviceId: observed.row?.deviceId, evidenceRef: observed.row?.evidenceRef});
      requireThat(equal(invocation.row, observed.row) && equal(invocation.receipt.calls, observed.calls) && invocation.candidate.rationale === observed.rationale,
        'Semantic report results differ from actual command/query output.');
      const raw = {...oracle.inputDefaults, ...entry.input}; delete raw.deviceId; delete raw.evidenceRef;
      const input = Object.fromEntries(Object.entries(invocation.context.input).filter(([key]) => !['assess.deviceId', 'assess.evidenceRef'].includes(key)).map(([key, value]) => [key.slice(7), value]));
      requireThat(equal(input, raw), 'The generated semantic invocation did not execute its frozen oracle input.');
      if (component !== 'alpha') requireThat(canonicalHash(invocation.context.input) === observed.inputHash, 'The semantic input hash changed.');
      else requireThat(invocation.context.dependencyBasis &&
        canonicalHash({tuple: ['power', 'lcd', 'mechanical'].map(key => raw[key]).join(''), components: invocation.context.dependencyBasis.components}) === observed.inputHash,
      'The alpha invocation lost its exact synthetic dependency tuple.');
      total++;
    }
    requireThat(equal(c.json(path.join(directory, component + '-summary.json')), result), 'A component semantic summary changed.');
  }
  const blocked = report.blockedAlphaCases;
  const alphaOracle = JSON.parse(c.bytes(relative(repositoryRoot, oracles.alpha)).toString('utf8'));
  const blockedOracle = alphaOracle.cases.filter(entry => !/^[YN]{3}$/u.test(['power', 'lcd', 'mechanical'].map(key => entry.input[key]).join('')));
  requireThat(Array.isArray(blocked) && blocked.length === blockedOracle.length && blocked.length === 6 && blocked.every((entry, index) => {
    const expected = blockedOracle[index], input = {...alphaOracle.inputDefaults, ...expected.input};
    const tuple = ['power', 'lcd', 'mechanical'].map(key => input[key]).join('');
    return entry?.id === expected.id && entry.component === 'alpha' && entry.passed === true && entry.status === 'blocked' &&
      entry.reason === (Object.values(input).includes('contradictory') ? 'contradictory_prerequisite' : 'unknown_prerequisite') &&
      entry.code === 'FULLCASE_GRADE_PREREQUISITES' && entry.expectedResult === (expected.expectedResult ?? 'unknown') &&
      entry.tuple === tuple && equal(entry.input, input) && entry.basis === (expected.basis ?? null) &&
      entry.physicalTruth === false && entry.humanReviewSubmitted === false && entry.businessAcceptance === false;
  }), 'The six unsupported alpha prerequisite cases must be explicitly rejected without invoking the generated alpha action.');
  requireThat(equal(c.json(path.join(directory, 'blocked-alpha-cases.json')), blocked) &&
    report.checks.some(check => check.id === 'unsupported-alpha-prerequisites-blocked-before-generated-invocation' && check.passed === true),
  'The retained blocked alpha proof and pre-invocation guard evidence are required.');
  requireThat(total === 150 && report.totals?.total === total && report.totals.passed === total && report.totals.failed === 0,
    'The complete frozen generated semantic verification contains 150 executable cases.');
  return {total, reportHash: pin.sha256};
}

function pending(projection, imageHash) {
  const check = projection?.checks?.find(item => item.checkId === 'ecoatm.mechanical'), image = projection?.images?.[0];
  requireThat(projection?.revision === 1 && projection.checks?.length === 3 && check?.status === 'pending' &&
    check.currentJudgmentId === check.judgmentId && check.reviews?.length === 0 && check.history?.length === 1 &&
    !Object.hasOwn(check, 'effectiveJudgment') && ['Y', 'N', 'unknown'].includes(check.judgment?.result) &&
    projection.checks.filter(item => item !== check).every(item => ['ecoatm.power', 'ecoatm.lcd'].includes(item.checkId) && item.status === 'missing') &&
    projection.images?.length === 1 && image.status === 'pending_human_review' && image.sha256 === imageHash &&
    image.judgmentId === check.judgmentId && projection.evidence?.length === 1 && projection.attempts?.length === 1 &&
    projection.reports?.length === 0 && projection.grade?.status === 'unavailable' && projection.report?.ok === false &&
    projection.report.status === 'blocked' && !projection.events?.some(event => ['human_review_applied', 'report_exported'].includes(event.type)),
  'The image assessment must remain pending mandatory human review, with no grade or exported report.');
  return {check, image, evidence: projection.evidence[0], attempt: projection.attempts[0]};
}

function inspectImage(c, checked, verification, launch) {
  const v = verification, sourceBytes = c.bytes(v.sourceImage?.path, v.sourceImage), imageHash = sha(sourceBytes);
  const pack = c.json(v.sourceImage?.packManifest?.path, v.sourceImage?.packManifest);
  const asset = pack.assets?.find(item => item.assetId === v.sourceImage.assetId);
  requireThat(pack.schema === 'galaxy-standard-image-pack/1' && asset && asset.pdfPage === v.sourceImage.pdfPage &&
    asset.sourcePdfSha256 === v.sourceImage.sourcePdfSha256 && pack.source?.sha256 === asset.sourcePdfSha256 &&
    asset.crop?.sha256 === imageHash && absolute(v.sourceImage.path) === relative(path.dirname(absolute(v.sourceImage.packManifest.path)), asset.imagePath) &&
    sha(c.bytes(relative(repositoryRoot, pack.source.relativeRepositoryPath))) === pack.source.sha256,
  'The original image must retain its exact supplied-standard crop and PDF provenance.');
  const {check, image, evidence, attempt} = pending(v.uploadProjection, imageHash);
  pending(v.reloadProjection, imageHash);
  requireThat(v.inspectionId === v.uploadProjection.inspectionId && v.deviceId === v.uploadProjection.deviceId &&
    equal(v.reloadProjection, v.uploadProjection) && /^[A-Za-z0-9_-]+$/u.test(v.inspectionId) && /^[A-Za-z0-9_-]+$/u.test(image.id) &&
    /^[A-Za-z0-9_-]+$/u.test(evidence.recordId), 'The image and pending inspection identities disagree.');
  const inspectionRoot = path.join(absolute(launch.dataRoot), v.inspectionId), imageRoot = path.join(inspectionRoot, 'images', image.id);
  const observerRoot = path.join(inspectionRoot, 'observations', image.id), evidenceRoot = path.join(inspectionRoot, 'evidence', evidence.recordId);
  const directory = absolute(v.generated?.directory);
  requireThat(within(absolute(launch.archiveDirectory), directory) && check.observations?.classifier?.pins?.invocationDirectory === directory,
    'The operational classifier invocation escaped its launch archive.');
  declarations(c, v.artifacts);
  const attemptsRoot = path.join(inspectionRoot, 'attempts');
  const inspectionFile = path.join(inspectionRoot, 'inspection.json');
  const roots = [imageRoot, observerRoot, evidenceRoot, directory, attemptsRoot];
  requireThat(v.artifacts.every(ref => absolute(ref.path) === inspectionFile || roots.some(root => absolute(ref.path) === root || within(root, absolute(ref.path)))) &&
    equal(v.artifacts.map(ref => absolute(ref.path)).sort(), roots.flatMap(root => walk(root).map(name => path.join(root, name))).sort()
      .concat([inspectionFile]).sort()),
  'The immutable image, observation, evidence and generated invocation archive must be retained completely.');
  const metadata = c.json(path.join(imageRoot, 'metadata.json')), {recordHash: imageRecordHash, ...imageCore} = metadata;
  requireThat(imageRecordHash === canonicalHash(imageCore) && metadata.id === image.id && metadata.sha256 === imageHash && metadata.inspectionId === v.inspectionId &&
    c.bytes(path.join(imageRoot, metadata.filename)).equals(sourceBytes), 'The retained original image bytes or metadata changed.');
  const record = c.json(path.join(evidenceRoot, 'record.json')), {recordHash, evidenceRef, ...core} = record;
  requireThat(record.schema === 'galaxy-component-evidence/2' && record.component === 'mechanical' && record.inspectionId === v.inspectionId && record.deviceId === v.deviceId &&
    recordHash === canonicalHash(core) && evidenceRef === 'sha256:' + recordHash && evidence.recordHash === recordHash &&
    record.images?.length === 1 && record.images[0].id === image.id && record.images[0].sha256 === imageHash &&
    record.provenance?.method === 'image_observation' && record.provenance.operator?.role === 'agent', 'The physical evidence record lost its retained image binding.');
  const observation = c.json(path.join(observerRoot, 'observation.json')), {recordHash: observationHash, evidenceRef: observationRef, ...observationCore} = observation;
  requireThat(equal(record.observerRecord, observation) && observationHash === canonicalHash(observationCore) && observationRef === 'sha256:' + observationHash &&
    observation.adapterVersion === 'galaxy-image-observer/2' && observation.origin === 'model_inference' && observation.humanConfirmed === false && observation.reviewStatus === 'required' &&
    observation.image?.imageId === image.id && observation.image.sha256 === imageHash && observation.model?.executionMode === 'live_provider', 'A current unreviewed image observer record is required.');
  const manifest = c.json(path.join(observerRoot, 'manifest.json'));
  const observerFiles = ['request.json', 'transport-request.json', 'raw-provider-response.json', 'model-response.json', 'normalized-response.json', 'observation.json'];
  requireThat(manifest.schema === 'galaxy-image-observation-artifacts/1' && manifest.adapterVersion === observation.adapterVersion && manifest.status === 'valid_unreviewed' &&
    manifest.callNumber === 1 && manifest.logicalCallLimit === 1 && manifest.transport?.attemptsUsed === 1 && manifest.transport.maxAttempts === 1 &&
    manifest.model?.executionMode === 'live_provider' && equal(Object.keys(manifest.artifactHashes ?? {}).sort(), observerFiles.sort()), 'One complete retained live image observation is required.');
  for (const name of observerFiles) c.bytes(path.join(observerRoot, name), {sha256: manifest.artifactHashes[name]});
  const native = c.json(path.join(observerRoot, 'request.json')), transport = c.json(path.join(observerRoot, 'transport-request.json'));
  const raw = c.json(path.join(observerRoot, 'raw-provider-response.json')), imageUrl = 'data:' + metadata.type + ';base64,' + sourceBytes.toString('base64');
  const nativeImages = native.messages?.flatMap(message => Array.isArray(message.content) ? message.content.filter(part => part.type === 'image_url').map(part => part.image_url?.url) : []) ?? [];
  const wireImages = [];
  const findImages = value => {if (typeof value === 'string' && value.startsWith('data:image/')) wireImages.push(value);
    else if (Array.isArray(value)) value.forEach(findImages); else if (value && typeof value === 'object') Object.values(value).forEach(findImages);};
  findImages(JSON.parse(transport.body));
  requireThat(equal(nativeImages, [imageUrl]) && equal(wireImages, [imageUrl]) && native.model?.executionMode === 'live_provider' &&
    transport.provenance === 'live_provider' && raw.provenance === 'provider_http_response' && raw.rawHttpAvailable === true && raw.status === 200 &&
    hash(transport.sourceSha256) && hash(raw.sourceSha256) && (transport.redacted === true || sha(transport.body) === transport.sourceSha256) &&
    (raw.redacted === true || sha(raw.body) === raw.sourceSha256), 'The actual provider request must preserve the exact original image.');
  const input = check.observations.effectiveInput, invocation = inspectInvocation(c, checked, {directory,
    receiptSha256: v.generated.receiptSha256, component: 'mechanical', inputHash: canonicalHash(input),
    result: check.judgment.result, deviceId: v.deviceId, evidenceRef});
  requireThat(equal(invocation.context.input, input) && equal(invocation.candidate.pins, check.observations.classifier.pins) &&
    check.observations.recordHash === recordHash && equal(check.observations.acquisition, record.observations) &&
    check.evidenceRefs.includes(evidenceRef) && check.evidenceRefs.includes('image:' + image.id + '@sha256:' + imageHash) &&
    equal(c.json(path.join(inspectionRoot, 'attempts', attempt.outcome.attemptId + '.json')), attempt) &&
    equal(attempt.request.evidenceRecord, record) && equal(attempt.request.input, input) && equal(attempt.candidate, invocation.candidate) &&
    attempt.outcome.status === 'pending_human_review' && attempt.outcome.judgmentId === check.judgmentId,
  'The operational candidate must preserve its exact image-bound acquisition and actual generated invocation.');
  return {sourceBytes, image, check};
}

function inspectHttp(c, v, launch, sourceBytes) {
  const origin = new URL(launch.baseUrl);
  requireThat(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && Number(origin.port) > 0 &&
    !origin.username && !origin.password && !origin.search && !origin.hash && origin.pathname === '/', 'The runtime proof requires an exact loopback origin.');
  const api = '/api/phone-inspection-v2', route = api + '/' + v.inspectionId;
  const routes = [
    ['session', 'GET', api + '/session', 200], ['list-before', 'GET', api, 200],
    ['create-inspection', 'POST', api, 201], ['upload-standard-image', 'POST', route + '/images', 200],
    ['blocked-report-export', 'POST', route + '/report', 409], ['reload-inspection', 'GET', route, 200],
  ];
  requireThat(Array.isArray(v.httpArtifacts) && v.httpArtifacts.length === routes.length, 'All native HTTP exchanges must be retained.');
  const bodies = new Map();
  for (let index = 0; index < routes.length; index++) {
    const [label, method, pathname, status] = routes[index], archived = v.httpArtifacts[index];
    requireThat(archived.label === label && archived.method === method && archived.path === pathname && archived.status === status,
      'The actual HTTP exchange sequence or status changed.');
    const request = c.json(archived.request?.path, archived.request), response = c.json(archived.response?.path, archived.response);
    requireThat(request.method === method && request.url === origin.origin + pathname && response.status === status &&
      typeof response.body === 'string' && (method !== 'GET' || request.body === null), 'An HTTP exchange lost its actual request or response body.');
    const body = JSON.parse(response.body); bodies.set(label, body);
    if (label === 'create-inspection') requireThat(JSON.parse(request.body).deviceId === v.deviceId, 'The HTTP create request changed its device identifier.');
    if (label === 'upload-standard-image') {
      const upload = JSON.parse(request.body);
      requireThat(upload.expectedRevision === 0 && upload.observe === true && upload.sessionId === v.uploadProjection.acquisitionSessionId &&
        upload.type === v.uploadProjection.images[0].type && upload.dataUrl === 'data:' + upload.type + ';base64,' + sourceBytes.toString('base64'), 'The HTTP upload must preserve the original image and acquisition session.');
    }
    if (label === 'blocked-report-export') requireThat(JSON.parse(request.body).expectedRevision === v.uploadProjection.revision, 'The report request targeted another inspection revision.');
  }
  requireThat(bodies.get('session')?.capabilities?.classifierAvailable === true && bodies.get('session').capabilities.imageObserverAvailable === true &&
    equal(bodies.get('session').capabilities.adapterIdentity, v.identity) && Array.isArray(bodies.get('list-before')?.inspections) &&
    !bodies.get('list-before').inspections.some(item => item.deviceId === v.deviceId) && bodies.get('create-inspection')?.inspectionId === v.inspectionId &&
    bodies.get('create-inspection').deviceId === v.deviceId && bodies.get('create-inspection').revision === 0 &&
    equal(bodies.get('upload-standard-image'), v.uploadProjection) && equal(bodies.get('reload-inspection'), v.reloadProjection) &&
    bodies.get('blocked-report-export')?.error?.code === 'FINAL_REPORT_BLOCKED', 'The native HTTP flow must retain the same unreviewed candidate and blocked export.');
}

function inspectArchive({verificationPath, expectedVerificationSha256} = {}) {
  requireThat(hash(expectedVerificationSha256), 'An independently supplied verification SHA-256 is required.');
  const file = absolute(verificationPath), c = collector(), v = c.json(file, {sha256: expectedVerificationSha256});
  requireThat(v.schema === 'galaxy-generated-fullcase-http-verification/1' && v.status === 'passed' &&
    v.candidateStatus === 'pending_human_review' && v.mandatoryHumanReview === true && v.humanReviewSubmitted === false &&
    v.businessAcceptance === false && v.physicalTruth === false && v.reportExport?.status === 409 && v.reportExport.code === 'FINAL_REPORT_BLOCKED',
  'A complete actual generated fullcase HTTP verification is required.');
  const checked = inspectFullcasePackage({...v.package, trustedPlatformContract});
  requireThat(equal(v.identity, checked.identity) && equal(v.source, developmentTaskGraphSource(checked.input)), 'The operational proof refers to another adopted source or deployment.');
  c.bytes(path.join(checked.directory, 'galaxy-fullcase-deployment.json'), {sha256: checked.identity.deploymentManifestSha256});
  for (const ref of checked.manifest.files) c.bytes(relative(checked.directory, ref.path), ref);
  for (const ref of checked.platform.files) c.bytes(relative(repositoryRoot, ref.path), ref);
  const semantics = inspectSemantics(c, checked, v.semanticVerification);
  const launch = c.json(v.launchReceipt?.path, v.launchReceipt);
  requireThat(launch.schema === 'galaxy-generated-fullcase-local-launch/1' && launch.status === 'launched' &&
    equal(launch.identity, checked.identity) && absolute(launch.revisionDirectory) === checked.directory && launch.scope === 'ecoatm.fullcase' &&
    launch.mandatoryHumanReview === true && launch.businessAcceptance === false, 'The operational launch must bind the same checked generated package.');
  const image = inspectImage(c, checked, v, launch); inspectHttp(c, v, launch, image.sourceBytes); c.recheck();
  return {c, checked, verification: v, proof: {kind: 'operational_integration', scope: 'ecoatm.fullcase',
    source: developmentTaskGraphSource(checked.input), revision: checked.identity.revision, buildHash: checked.identity.buildHash,
    inspectionId: v.inspectionId, deviceId: v.deviceId, candidateStatus: 'pending_human_review', mandatoryHumanReview: true,
    humanReviewSubmitted: false, businessAcceptance: false, physicalTruth: false, processLiveness: 'not_asserted',
    semanticCases: semantics.total, reportHash: expectedVerificationSha256,
    archive: {verificationPath: file, verificationSha256: expectedVerificationSha256},
    checks: [{id: 'fullcase-generated-semantics', level: 'info', message: 'All 150 frozen semantic cases executed through the checked generated service and pure query.'},
      {id: 'fullcase-operational-pending-review', level: 'info', message: 'The original image, live observation, generated candidate and HTTP409 preserve mandatory human review.'}]}};
}

function publicationEvidence(projectDir, project, inspected) {
  const {c, checked, proof} = inspected, publication = c.json(path.join(checked.directory, 'pins/publication.json'));
  requireThat(project.id === publication.projectId && project.previewRevision === proof.revision && project.previewBuildHash === proof.buildHash &&
    publication.schema === 'galaxy-fullcase-publication/1' && publication.revision === proof.revision && publication.buildHash === proof.buildHash,
  'The operational proof must describe the current project publication.');
  const directory = path.join(projectDir, 'revisions', proof.revision), metadata = c.json(path.join(directory, 'meta.json'));
  const names = walk(directory).filter(name => name !== 'meta.json');
  requireThat(equal(metadata, publication.metadata) && equal(names, metadata.files?.map(item => item.path).sort()), 'The original publication metadata or complete file set changed.');
  const digest = createHash('sha256');
  for (const name of names) {
    const bytes = c.bytes(relative(directory, name));
    requireThat(metadata.files.find(item => item.path === name)?.bytes === bytes.length &&
      bytes.equals(c.bytes(relative(checked.directory, name))), 'The current publication differs from the operational generated package.');
    for (const part of ['file\0', name, '\0', String(bytes.length), '\0', bytes, '\0']) digest.update(part);
  }
  requireThat(digest.digest('hex') === proof.buildHash && metadata.buildHash === proof.buildHash && metadata.revision === proof.revision, 'The current publication build identity changed.');
  for (const [name, artifact] of [['development/development-input.json', 'developmentInput'], ['rdl/checks/rdl-checks.json', 'checks'], ['.aisep/fullcase-requirements/source.json', null]]) {
    const packaged = artifact ? checked.manifest.artifacts[artifact] : 'pins/requirements-source.json';
    requireThat(c.bytes(path.join(projectDir, ...name.split('/'))).equals(c.bytes(relative(checked.directory, packaged))), 'The current adopted input, checks or source registration changed.');
  }
}

/** Pure archive validation; an archived receipt does not assert process liveness. */
export function inspectGalaxyFullcaseRuntimeArchive(options = {}) {
  const inspected = inspectArchive(options); return {...inspected.proof, references: inspected.c.references()};
}

/** No writes or network requests; invalid runtime evidence never falls back to health. */
export function readFullcaseRuntimeEvidence({projectDir, projectId, source, revision} = {}) {
  try {
    const file = path.join(absolute(projectDir), FULLCASE_RUNTIME_FILE);
    if (!fs.existsSync(file)) return {present: false, ok: false};
    const record = collector().json(file);
    requireThat(record.schema === FULLCASE_RUNTIME_SCHEMA && record.projectId === projectId && equal(record.source, source) &&
      record.revision === revision?.revision && record.buildHash === revision?.buildHash, 'The runtime receipt does not describe the current adopted source and publication.');
    const inspected = inspectArchive({verificationPath: record.archive?.verificationPath, expectedVerificationSha256: record.archive?.verificationSha256});
    // Current project metadata is mutable authority context. Keep it outside the
    // immutable archive reference set, consistently with the explicit importer.
    const project = collector().json(path.join(projectDir, 'project.json')); publicationEvidence(projectDir, project, inspected);
    const expected = {schema: FULLCASE_RUNTIME_SCHEMA, ...inspected.proof, projectId: project.id, references: inspected.c.references()};
    requireThat(equal(record, expected), 'The saved runtime receipt differs from the independently reconstructed operational proof.'); inspected.c.recheck();
    return {present: true, ok: true, evidence: {...inspected.proof, path: FULLCASE_RUNTIME_FILE, ok: true}};
  } catch (error) {return {present: true, ok: false, reasons: [{code: 'FULLCASE_RUNTIME_STALE_OR_INVALID', message: error.message}]};}
}

/** Synchronous final delivery boundary; generic projects have no fullcase obligation. */
export function assertCurrentFullcaseDeliveryEvidence({projectDir, projectId, source, revision} = {}) {
  const registration = path.join(absolute(projectDir), '.aisep', 'fullcase-requirements', 'source.json');
  if (!fs.existsSync(registration)) return null;
  const result = readFullcaseRuntimeEvidence({projectDir, projectId, source, revision});
  if (result.ok === true) return result.evidence;
  const code = result.present ? 'FULLCASE_RUNTIME_STALE_OR_INVALID' : 'FULLCASE_RUNTIME_MISSING';
  const message = result.reasons?.[0]?.message ?? 'Current generated fullcase runtime evidence is required before confirming delivery.';
  throw Object.assign(new Error(message), {httpStatus: 409, code, reasons: result.reasons ?? [{code, message}]});
}

/** Explicit historical import; adopted source and publication are checked across awaits. */
export async function importGalaxyFullcaseRuntime({projectDir, verificationPath, expectedVerificationSha256} = {}) {
  projectDir = absolute(projectDir); regular(projectDir, 'directory');
  const {captureFullcasePublication} = await import('./fullcase-project-package.mjs');
  const capture = async () => {
    const project = collector().json(path.join(projectDir, 'project.json'));
    requireThat(!project.activeRunId, 'Finish the engineering run before importing operational evidence.');
    return captureFullcasePublication({projectDir, project});
  };
  const before = await capture(), inspected = inspectArchive({verificationPath, expectedVerificationSha256});
  requireThat(equal(before.source, inspected.proof.source) && before.revision === inspected.proof.revision && before.buildHash === inspected.proof.buildHash,
    'The runtime archive does not describe this current adopted source and publication.');
  publicationEvidence(projectDir, before.project, inspected);
  requireThat(equal((await capture()).identity, before.identity), 'The adopted source or publication changed during verification.'); inspected.c.recheck();
  const record = {schema: FULLCASE_RUNTIME_SCHEMA, ...inspected.proof, projectId: before.project.id, references: inspected.c.references()};
  const target = path.join(projectDir, FULLCASE_RUNTIME_FILE), temporary = path.join(projectDir, '.fullcase-runtime-' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temporary, JSON.stringify(record, null, 2) + '\n', {flag: 'wx'});
    requireThat(equal((await capture()).identity, before.identity), 'The adopted source or publication changed before saving the receipt.'); inspected.c.recheck();
    fs.renameSync(temporary, target);
  } finally {if (fs.existsSync(temporary)) fs.unlinkSync(temporary);}
  return record;
}
