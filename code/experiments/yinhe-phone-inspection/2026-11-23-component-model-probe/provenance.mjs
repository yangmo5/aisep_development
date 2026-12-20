import {createHash} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseChatResponse} from '../../../agent-v1/server/model.mjs';
import {canonicalHash} from '../../../agent-v1/server/requirements/identity.mjs';
import {sourceBundleHash} from '../../../agent-v1/server/requirements/space/hci/conversation-sources.mjs';
import {splitInputClauses} from '../../../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {runDrafting} from '../../../agent-v1/server/requirements/space/drafting/draft-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const ADAPTER_FILE = 'experiments/yinhe-phone-inspection/2026-11-23-model-draft-probe/runner-v3.mjs';
const TRANSFORM_FILE = 'experiments/yinhe-phone-inspection/2026-11-23-model-draft-probe/compact-draft.mjs';
const ADAPTER_VERSION = 'power-english-schema-adapter/3';
const SUPPORTED_ADAPTERS = [
  {harness: 'runner.mjs', file: ADAPTER_FILE, version: ADAPTER_VERSION},
  {harness: 'runner-v2.mjs', file: 'experiments/yinhe-phone-inspection/2026-11-23-component-model-probe/adapter-v4.mjs', version: 'component-english-schema-adapter/4'},
];
const COMPACT_VERSION = 'aisep-compact-draft/1';
const COMPACT_TRANSFORMATION = 'compact-draft-to-native/1';
const FROZEN_FILES = ['brief.md', 'contract.json', 'frozen-source.json', 'oracle.json'];
const PUBLIC_KEYS = ['schema', 'component', 'entityId', 'rowsId', 'actionId', 'queryId', 'writerRole', 'readerRoles',
  'inputPrefix', 'inputNames', 'inputTypes', 'inputEnums', 'resultColumn', 'requiredColumns'];
const REQUIRED_DEPENDENCIES = [
  'agent-v1/server/requirements/space/drafting/draft-runner.mjs',
  'agent-v1/server/requirements/space/drafting/draft-schema.mjs',
  'agent-v1/server/requirements/space/drafting/draft-compiler.mjs',
  'agent-v1/server/requirements/space/drafting/draft-gate.mjs',
  'agent-v1/server/requirements/space/drafting/draft-language.mjs',
  'agent-v1/server/model.mjs',
  'agent-v1/server/model-providers.mjs',
];
const sha256 = value => createHash('sha256').update(value).digest('hex');
const same = (left, right) => canonicalHash(left) === canonicalHash(right);
const list = value => Array.isArray(value) ? value : [];
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const selectionOf = value => Object.fromEntries(['provider', 'model', 'reasoningEffort']
  .filter(key => typeof value?.[key] === 'string' && value[key]).map(key => [key, value[key]]));
const nonEnglishScript = value => [...String(value)].some(char => /\p{Letter}/u.test(char) && !/\p{Script=Latin}/u.test(char));
const sourcePayload = bundle => [
  ...list(bundle.userMessages).map(item => ({id: item.id, kind: 'user_stated', text: item.text})),
  ...list(bundle.userMaterials).map(item => ({id: item.id, kind: 'imported', name: item.name, text: item.text})),
  ...list(bundle.knowledge).map(item => ({id: item.id, kind: 'knowledge', title: item.title, version: item.version, text: item.text})),
];

function contained(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) {
    throw Object.assign(new Error('Expected a relative archive path.'), {code: 'ARCHIVE_PATH_INVALID'});
  }
  const target = path.resolve(root, relative);
  const suffix = path.relative(root, target);
  if (!suffix || suffix.startsWith('..') || path.isAbsolute(suffix)) {
    throw Object.assign(new Error('Archive path escaped its owning directory.'), {code: 'ARCHIVE_PATH_INVALID'});
  }
  return target;
}

function lowerArchivedResponse(response, lowerCompactDraft, maxResponseChars, parseCompactEnvelope = null) {
  const content = typeof response?.content === 'string' ? response.content : '';
  if (content.length > maxResponseChars) throw Object.assign(new Error('The compact model response exceeds the response-character limit.'), {code: 'MODEL_RESPONSE_LIMIT'});
  let envelope;
  if (parseCompactEnvelope) envelope = parseCompactEnvelope(content);
  else {
    try { envelope = JSON.parse(content); }
    catch { throw Object.assign(new Error('The compact model response must be exact valid JSON.'), {code: 'COMPACT_JSON_INVALID'}); }
  }
  return {...response, content: JSON.stringify(lowerCompactDraft(envelope))};
}

function providerUsage(archived) {
  const total = {knownCalls: 0, unknownCalls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0};
  for (const item of archived) {
    const usage = item.modelResponse?.usage;
    if (!usage || !['prompt_tokens', 'completion_tokens', 'total_tokens'].every(key => Number.isFinite(usage[key]) && usage[key] >= 0)) {
      total.unknownCalls++;
      continue;
    }
    total.knownCalls++;
    total.promptTokens += usage.prompt_tokens;
    total.completionTokens += usage.completion_tokens;
    total.totalTokens += usage.total_tokens;
  }
  return {...total, complete: total.unknownCalls === 0,
    note: 'Sums archived raw provider usage, including compact transformation failures. Unknown usage is not counted as zero cost; native drafting usage is reported separately.'};
}

/**
 * Read-only consistency verification and offline replay of a component archive.
 * The optional fixture directory supports disposable synthetic tests. Default
 * fixtures are selected only from the fixed lcd/mechanical component whitelist.
 * This is not protection against rewriting all evidence, a transitive runtime
 * freeze, a provider attestation, or a business-policy acceptance verdict.
 */
export async function verifySavedRunProvenance(runDirectory, fixtureDirectory) {
  const runDir = path.resolve(runDirectory);
  const report = {schema: 'galaxy-component-run-provenance/1', checkedAt: new Date().toISOString(), runDirectory: runDir,
    ok: false, status: 'rejected', generatedDslAuthentic: false, executionMode: null, checks: [], diagnostics: [], artifacts: [], lateEvidence: [],
    replay: {ok: false, attempted: false, chatCalls: 0, networkCalls: 0, matchesSavedResult: false},
    scope: 'Checks the component freeze, exact archived inputs, recorded harness and seven native dependencies, generic adapter and transformation, raw transport linkage, and offline native drafting replay. It is not a full transitive-runtime freeze, provider attestation, tamper-proof archive, or business acceptance.'};
  const check = (id, passed, code, details = {}) => {
    report.checks.push({id, passed: Boolean(passed), ...details});
    if (!passed) report.diagnostics.push({code, check: id, ...details});
    return Boolean(passed);
  };
  const readBytes = async (root, file) => {
    const target = contained(root, file);
    const bytes = await readFile(target);
    report.artifacts.push({file: path.relative(runDir, target).replaceAll('\\', '/'), bytes: bytes.length, sha256: sha256(bytes)});
    return bytes;
  };
  const readJson = async (root, file) => JSON.parse((await readBytes(root, file)).toString('utf8'));
  const checkedFile = async (file, expectedHash, expectedBytes, code) => {
    const bytes = await readBytes(runDir, file);
    check(`hash.${file}`, sha256(bytes) === expectedHash && (expectedBytes === undefined || bytes.length === expectedBytes), code,
      {file, actualSha256: sha256(bytes), actualBytes: bytes.length});
    return bytes;
  };
  try {
    const record = await readJson(runDir, 'run-record.json');
    report.executionMode = record.executionMode;
    check('run-schema', record.schema === 'galaxy-component-model-probe/1', 'RUN_SCHEMA_INVALID');
    if (!check('component', ['lcd', 'mechanical'].includes(record.component), 'COMPONENT_INVALID')) return report;
    report.component = record.component;
    const fixtureDir = fixtureDirectory === undefined ? contained(HERE, record.component) : path.resolve(fixtureDirectory);
    report.fixtureDirectory = fixtureDir;
    check('live-mode', record.executionMode === 'live-model', 'LIVE_MODEL_REQUIRED');
    check('configured-provider', record.modelMetadata?.configured === true && typeof record.modelMetadata?.provider === 'string'
      && Boolean(record.modelMetadata.provider) && typeof record.modelMetadata?.model === 'string'
      && Boolean(record.modelMetadata.model) && record.modelMetadata?.transportRetries === 0, 'LIVE_PROVIDER_NOT_ESTABLISHED');
    check('run-finished', ['drafting_succeeded', 'drafting_failed'].includes(record.finalStatus)
      && Number.isFinite(Date.parse(record.startedAt)) && Number.isFinite(Date.parse(record.finishedAt))
      && Date.parse(record.finishedAt) >= Date.parse(record.startedAt), 'RUN_INCOMPLETE');
    const freezeBytes = await readBytes(fixtureDir, 'freeze.json');
    const freeze = JSON.parse(freezeBytes);
    const entries = list(freeze.files).map(item => ({...item, file: item.file ?? item.path}));
    const validFreeze = check('freeze-file-list', entries.length >= FROZEN_FILES.length
      && freeze.files.every(item => item.file === undefined || item.path === undefined || item.file === item.path)
      && entries.every(item => typeof item.file === 'string' && item.file && validHash(item.sha256)
        && (item.bytes === undefined || Number.isInteger(item.bytes) && item.bytes >= 0))
      && new Set(entries.map(item => typeof item.file === 'string' ? item.file.replaceAll('\\', '/').toLowerCase() : '')).size === entries.length
      && FROZEN_FILES.every(file => entries.some(item => item.file === file))
      && Number.isFinite(Date.parse(freeze.frozenAt)), 'FREEZE_INVALID');
    if (!validFreeze) return report;
    report.oracleFrozenAt = freeze.frozenAt;
    check('oracle-before-run', Date.parse(freeze.frozenAt) <= Date.parse(record.startedAt), 'ORACLE_NOT_FROZEN_BEFORE_RUN');
    const fixtureBytes = {};
    for (const item of entries) {
      const target = contained(fixtureDir, item.file);
      if (!check(`frozen-path.${item.file}`, path.relative(fixtureDir, target).replaceAll('\\', '/') === item.file.replaceAll('\\', '/'), 'FREEZE_INVALID')) continue;
      fixtureBytes[item.file] = await readBytes(fixtureDir, item.file);
      check(`frozen.${item.file}`, sha256(fixtureBytes[item.file]) === item.sha256
        && (item.bytes === undefined || item.bytes === fixtureBytes[item.file].length), 'FROZEN_FILE_HASH_MISMATCH', {file: item.file});
    }
    report.oracleSha256 = sha256(fixtureBytes['oracle.json']);
    check('private-oracle', !(await readdir(runDir)).includes('oracle.json'), 'PRIVATE_ORACLE_COPIED');
    const budgets = record.budgets ?? {};
    check('hard-budgets', Number.isInteger(budgets.maxLogicalCalls) && budgets.maxLogicalCalls >= 1 && budgets.maxLogicalCalls <= 3
      && Number.isFinite(budgets.timeoutMs) && budgets.timeoutMs > 0 && budgets.timeoutMs <= 360000
      && Number.isInteger(budgets.maxResponseChars) && budgets.maxResponseChars > 0 && budgets.maxResponseChars <= 60000,
    'RECORDED_BUDGET_INVALID');
    check('shared-deadline', Date.parse(record.finishedAt) - Date.parse(record.startedAt) <= budgets.timeoutMs + 1000, 'RECORDED_DEADLINE_EXCEEDED');
    const archivedFixtures = [
      ['original-brief.md', fixtureBytes['brief.md'], record.briefHash, 'BRIEF_HASH_MISMATCH'],
      ['frozen-source.json', fixtureBytes['frozen-source.json'], record.frozenSourceFileSha256, 'FROZEN_SOURCE_HASH_MISMATCH'],
      ['contract.json', fixtureBytes['contract.json'], record.contractFileSha256, 'CONTRACT_HASH_MISMATCH'],
      ['freeze.json', freezeBytes, record.freezeFileSha256, 'FREEZE_HASH_MISMATCH'],
    ];
    const archivedBytes = {};
    check('brief-file', record.briefFile === 'original-brief.md', 'BRIEF_FILE_INVALID');
    for (const [file, current, expectedHash, code] of archivedFixtures) {
      archivedBytes[file] = await checkedFile(file, expectedHash, undefined, code);
      check(`fixture-copy.${file}`, archivedBytes[file].equals(current), 'ARCHIVED_FIXTURE_MISMATCH', {file});
    }
    const original = archivedBytes['original-brief.md'].toString('utf8');
    check('input-hash', sha256(archivedBytes['original-brief.md']) === record.inputHash, 'INPUT_HASH_MISMATCH');
    const frozen = JSON.parse(archivedBytes['frozen-source.json']);
    const contract = JSON.parse(archivedBytes['contract.json']);
    check('fixture-component', contract.component === record.component && (frozen.component === undefined || frozen.component === record.component)
      && contract.schema === 'galaxy-component-contract/1'
      && (frozen.schema === undefined || frozen.schema === 'galaxy-component-frozen-source/1'), 'FIXTURE_COMPONENT_MISMATCH');
    const interfaceText = JSON.stringify(Object.fromEntries(PUBLIC_KEYS.filter(key => contract[key] !== undefined).map(key => [key, contract[key]])));
    const interfaceBytes = await checkedFile('public-interface.json', record.publicInterfaceSha256, undefined, 'PUBLIC_INTERFACE_HASH_MISMATCH');
    check('public-interface', record.publicInterfaceFile === 'public-interface.json' && interfaceBytes.toString('utf8') === interfaceText
      && [...interfaceText].length <= 4000, 'PUBLIC_INTERFACE_MISMATCH');
    const sources = list(frozen.sources);
    check('frozen-sources', sources.length >= 1 && sources.length <= 6
      && new Set(sources.map(source => source.sourceId)).size === sources.length
      && sources.every(source => typeof source.sourceId === 'string' && typeof source.title === 'string'
        && typeof source.version === 'string' && typeof source.text === 'string' && source.text.trim()
        && [...source.text].length <= 4000 && sha256(source.text) === source.textSha256
        && Number.isInteger(source.pdfPage) && source.pdfPage > 0), 'SOURCE_TEXT_HASH_MISMATCH');
    for (const [index, source] of sources.entries()) {
      if (!check(`source-file-name.${index}`, typeof source.fileName === 'string' && path.basename(source.fileName) === source.fileName, 'SOURCE_PDF_PATH_INVALID')) continue;
      check(`source-pdf.${index}`, sha256(await readBytes(path.join(ROOT, 'paper/standard'), source.fileName)) === source.fileSha256, 'SOURCE_PDF_HASH_MISMATCH');
    }
    const bundle = JSON.parse(await checkedFile('source-bundle.json', record.sourceBundleFileSha256, undefined, 'SOURCE_BUNDLE_FILE_HASH_MISMATCH'));
    check('source-bundle-content-hash', sourceBundleHash(bundle) === bundle.hash && bundle.hash === record.sourceBundleHash, 'SOURCE_BUNDLE_HASH_MISMATCH');
    report.sourceBundleHash = bundle.hash;
    check('source-bundle-inputs', bundle.profile === null && list(bundle.userMessages).length === 1
      && bundle.userMessages[0].id === 'source.user.1' && bundle.userMessages[0].text === original
      && list(bundle.userMaterials).length === 0 && list(bundle.imageEvidence).length === 0 && list(bundle.knowledge).length === sources.length + 1
      && same(bundle.knowledge.at(-1), {id: 'knowledge.contract.interface', title: 'Public component interface', version: 'galaxy-component-contract/1',
        hash: sha256(interfaceText), text: interfaceText,
        applicability: {artifactRole: 'Fixed public I/O contract; not supplier-standard evidence.'}})
      && sources.every((source, index) => {
        const item = bundle.knowledge[index];
        const applicability = item?.applicability;
        return item?.id === source.sourceId && item.title === source.title && item.version === source.version
          && item.text === source.text && item.hash === source.textSha256 && applicability?.pdfPage === source.pdfPage
          && applicability.fileName === source.fileName && applicability.fileSha256 === source.fileSha256
          && (source.interpretationBoundary === undefined || applicability.interpretationBoundary === source.interpretationBoundary);
      }), 'SOURCE_BUNDLE_INPUT_MISMATCH');
    const adapterSpec = SUPPORTED_ADAPTERS.find(item => item.harness === record.harnessFile);
    check('adapter-harness-pair', adapterSpec && record.adapterVersion === adapterSpec.version
      && record.adapterDependency?.file === adapterSpec.file, 'ADAPTER_HARNESS_PAIR_INVALID');
    if (!adapterSpec) return report;
    check('adapter-version', record.adapterVersion === adapterSpec.version, 'ADAPTER_VERSION_MISMATCH');
    check('harness-version', sha256(await readBytes(HERE, adapterSpec.harness)) === record.harnessFileSha256, 'HARNESS_HASH_MISMATCH');
    const adapter = record.adapterDependency;
    check('adapter-dependency', adapter?.file === adapterSpec.file && validHash(adapter.sha256), 'ADAPTER_DEPENDENCY_INVALID');
    check('adapter-hash', sha256(await readBytes(ROOT, adapterSpec.file)) === adapter?.sha256, 'ADAPTER_HASH_MISMATCH');
    const transformation = record.transformationDependency;
    check('compact-dependency', transformation?.file === TRANSFORM_FILE && validHash(transformation.sha256), 'COMPACT_TRANSFORMATION_DEPENDENCY_INVALID');
    check('compact-helper-hash', sha256(await readBytes(ROOT, TRANSFORM_FILE)) === transformation?.sha256, 'COMPACT_TRANSFORMATION_HASH_MISMATCH');
    check('recorded-native-dependencies', list(record.dependencies).length === REQUIRED_DEPENDENCIES.length
      && new Set(list(record.dependencies).map(item => item.file)).size === REQUIRED_DEPENDENCIES.length
      && REQUIRED_DEPENDENCIES.every(file => list(record.dependencies).some(item => item.file === file)), 'NATIVE_DEPENDENCY_RECORD_INCOMPLETE');
    for (const item of list(record.dependencies)) {
      if (check(`native-path.${item.file}`, REQUIRED_DEPENDENCIES.includes(item.file), 'NATIVE_DEPENDENCY_RECORD_INVALID')) {
        check(`native.${item.file}`, sha256(await readBytes(ROOT, item.file)) === item.sha256, 'NATIVE_DEPENDENCY_HASH_MISMATCH', {file: item.file});
      }
    }
    // Import only the trusted fixed helper, after all dependency and input checks.
    if (report.diagnostics.length) return report;
    const compactModule = await import('../2026-11-23-model-draft-probe/compact-draft.mjs');
    const adapterModule = adapterSpec.harness === 'runner-v2.mjs' ? await import('./adapter-v4.mjs') : null;
    if (adapterModule) check('adapter-module-version', adapterModule.ADAPTER_VERSION === adapterSpec.version
      && typeof adapterModule.parseCompactEnvelope === 'function' && typeof adapterModule.ENGLISH_SCHEMA_CONTRACT === 'string', 'ADAPTER_VERSION_MISMATCH');
    check('compact-helper-version', compactModule.COMPACT_VERSION === COMPACT_VERSION
      && typeof compactModule.lowerCompactDraft === 'function', 'COMPACT_TRANSFORMATION_INVALID');
    const saved = JSON.parse(await checkedFile(record.draftingResultFile, record.draftingResultFileSha256,
      record.draftingResultBytes, 'DRAFTING_RESULT_HASH_MISMATCH'));
    check('drafting-result-status', record.draftingResultFile === 'drafting-result.json' && saved.schema === 'aisep-rdl-space-draft-run/1'
      && saved.textHash === record.inputHash && (saved.ok ? record.finalStatus === 'drafting_succeeded' : record.finalStatus === 'drafting_failed'), 'DRAFTING_RESULT_STATUS_MISMATCH');
    const calls = list(record.calls);
    check('logical-call-count', calls.length === record.logicalCalls && calls.length >= 1 && calls.length <= budgets.maxLogicalCalls, 'LOGICAL_CALL_COUNT_INVALID');
    const archived = [];
    for (const [index, call] of calls.entries()) {
      const prefix = `attempt-${String(index + 1).padStart(3, '0')}`;
      check(`call-order.${index + 1}`, call.n === index + 1 && ['success', 'failure', 'timeout'].includes(call.outcome)
        && Number.isFinite(Date.parse(call.finishedAt)) && Number.isFinite(Date.parse(call.startedAt))
        && Date.parse(call.startedAt) >= Date.parse(index === 0 ? record.startedAt : calls[index - 1].finishedAt)
        && Date.parse(call.finishedAt) >= Date.parse(call.startedAt) && Date.parse(call.finishedAt) <= Date.parse(record.finishedAt) + 1000, 'CALL_RECORD_INCOMPLETE');
      check(`call-version.${call.n}`, call.adapterVersion === record.adapterVersion, 'ADAPTER_VERSION_MISMATCH');
      check(`call-file.${call.n}`, same(await readJson(runDir, `${prefix}/call.json`), call), 'CALL_RECORD_MISMATCH');
      const request = JSON.parse(await checkedFile(call.requestFile, call.requestFileSha256, call.requestBytes, 'REQUEST_HASH_MISMATCH'));
      check(`requested-model.${call.n}`, same(selectionOf(request.options), call.requestedSelection)
        && request.options.provider === record.modelMetadata.provider && request.options.model === record.modelMetadata.model, 'REQUESTED_MODEL_MISMATCH');
      check(`message-hash.${call.n}`, sha256(JSON.stringify(request.messages)) === call.requestHash, 'REQUEST_MESSAGE_HASH_MISMATCH');
      check(`adapter-contract.${call.n}`, request.messages?.length === 2 && request.messages[0].role === 'system'
        && request.messages[1].role === 'user' && sha256(request.messages[0].content) === record.adapterContractSha256
        && request.messages[0].content.includes(record.adapterVersion) && Array.isArray(request.tools) && request.tools.length === 0
        && (!adapterModule || request.messages[0].content === adapterModule.ENGLISH_SCHEMA_CONTRACT)
        && !nonEnglishScript(JSON.stringify(request.messages)), 'OUTBOUND_ADAPTER_CONTRACT_MISMATCH');
      const payload = JSON.parse(request.messages[1].content);
      check(`outbound-inputs.${call.n}`, payload.original === original && payload.sourceBundleHash === bundle.hash
        && same(payload.sources, sourcePayload(bundle)) && same(payload.clauseOrder, splitInputClauses(original).map(({text}, clauseIndex) => ({index: clauseIndex, text})))
        && Object.keys(payload).every(key => ['original', 'sourceBundleHash', 'sources', 'clauseOrder', 'repair'].includes(key))
        && (!payload.repair || Object.keys(payload.repair).every(key => ['diagnostics', 'previousCandidateNote', 'previousCandidateSha256', 'previousCompactResponse', 'compactDiagnostic'].includes(key))), 'OUTBOUND_INPUT_MISMATCH');
      const rawDiagnostics = JSON.parse(await checkedFile(call.serviceDiagnosticsFile, call.serviceDiagnosticsFileSha256, undefined, 'SERVICE_DIAGNOSTICS_HASH_MISMATCH'));
      check(`repair-diagnostics.${call.n}`, same(rawDiagnostics, index === 0 ? [] : saved.attempts?.[index - 1]?.diagnostics ?? []), 'REPAIR_DIAGNOSTICS_MISMATCH');
      check(`transport-budget.${call.n}`, call.transport?.maxAttempts === 1 && [0, 1].includes(call.transport?.attemptsUsed), 'TRANSPORT_RETRY_DETECTED');
      let response = null, error = null, modelResponse = null;
      if (call.responseFile) {
        response = JSON.parse(await checkedFile(call.responseFile, call.responseFileSha256, call.responseBytes, 'RESPONSE_HASH_MISMATCH'));
        const content = typeof response.content === 'string' ? response.content : '';
        check(`response-content.${call.n}`, sha256(content) === call.responseContentSha256 && content.length === call.responseChars
          && (content.length <= budgets.maxResponseChars || call.error?.code === 'MODEL_RESPONSE_LIMIT'), 'RESPONSE_CONTENT_MISMATCH');
        check(`response-usage.${call.n}`, same(response.usage ?? null, call.usage ?? null)
          && (response.finishReason ?? null) === call.finishReason, 'RESPONSE_METADATA_MISMATCH');
      }
      if (call.errorFile) {
        error = JSON.parse(await checkedFile(call.errorFile, call.errorFileSha256, undefined, 'ERROR_HASH_MISMATCH'));
        check(`error-data.${call.n}`, same(error, call.error), 'ERROR_DATA_MISMATCH');
      }
      const requiresModelResponse = Boolean(call.responseFile || /^COMPACT_/u.test(error?.code ?? ''));
      check(`compact-model-response.${call.n}`, !requiresModelResponse || Boolean(call.modelResponseFile), 'COMPACT_MODEL_RESPONSE_MISSING');
      if (call.modelResponseFile) {
        check(`compact-transformation.${call.n}`, call.transformVersion === COMPACT_VERSION
          && call.transformation === COMPACT_TRANSFORMATION, 'COMPACT_TRANSFORMATION_INVALID');
        modelResponse = JSON.parse(await checkedFile(call.modelResponseFile, call.modelResponseFileSha256,
          call.modelResponseBytes, 'COMPACT_MODEL_RESPONSE_HASH_MISMATCH'));
        check(`compact-model-content.${call.n}`, typeof modelResponse.content === 'string'
          && Number.isInteger(call.modelResponseBytes) && call.modelResponseBytes >= 0, 'COMPACT_MODEL_RESPONSE_CONTENT_MISMATCH');
        check(`compact-model-metadata.${call.n}`, same(modelResponse.usage ?? null, call.modelResponseUsage ?? null)
          && (modelResponse.finishReason ?? null) === call.modelResponseFinishReason, 'COMPACT_MODEL_RESPONSE_METADATA_MISMATCH');
        let lowered = null, loweringError = null;
        try { lowered = lowerArchivedResponse(modelResponse, compactModule.lowerCompactDraft, budgets.maxResponseChars, adapterModule?.parseCompactEnvelope); }
        catch (failure) { loweringError = failure; }
        if (loweringError) {
          check(`compact-failure.${call.n}`, call.outcome === 'failure' && !response && Boolean(error)
            && error.code === loweringError.code && error.message === loweringError.message
            && same(error.jsonDiagnostic ?? null, loweringError.jsonDiagnostic ?? null), 'COMPACT_FAILURE_MISMATCH');
        } else {
          check(`compact-lowering.${call.n}`, Boolean(response) && same(lowered, response), 'COMPACT_LOWERING_MISMATCH');
          if (response?.content.length > budgets.maxResponseChars) {
            check(`native-response-limit.${call.n}`, call.outcome === 'failure' && error?.code === 'MODEL_RESPONSE_LIMIT'
              && error.message === 'The model response exceeds the response-character limit; raw evidence was retained.', 'COMPACT_FAILURE_MISMATCH');
          }
        }
      }
      check(`call-evidence.${call.n}`, call.outcome === 'success' ? Boolean(response && !error) : Boolean(error), 'CALL_EVIDENCE_MISSING');
      for (const lateFile of (await readdir(contained(runDir, prefix))).filter(file => /^late-(?:response|error)\.json$/u.test(file))) {
        const relative = `${prefix}/${lateFile}`;
        const bytes = await readBytes(runDir, relative);
        report.lateEvidence.push({file: relative, sha256: sha256(bytes), bytes: bytes.length, adopted: false});
      }
      archived.push({call, request, response, modelResponse, error});
    }
    report.recordedProviderUsage = providerUsage(archived);
    const transportNames = (await readdir(runDir)).filter(name => /^transport-\d{3}$/u.test(name)).sort();
    check('transport-count', transportNames.length >= 1
      && transportNames.length === calls.reduce((sum, call) => sum + (call.transport?.attemptsUsed ?? 0), 0), 'TRANSPORT_EVIDENCE_COUNT_MISMATCH');
    const linked = new Set();
    for (const name of transportNames) {
      const transport = await readJson(runDir, `${name}/transport.json`);
      const body = JSON.parse(await checkedFile(transport.requestBodyFile, transport.requestBodySha256, transport.requestBytes, 'TRANSPORT_REQUEST_HASH_MISMATCH'));
      const item = archived.find(candidate => !linked.has(candidate.call.n) && candidate.call.transport.attemptsUsed === 1
        && same(candidate.request.messages, body.messages) && body.model === candidate.request.options.model);
      check(`transport-link.${name}`, Boolean(item) && body.stream === false && list(body.tools).length === 0
        && body.temperature === item?.request.options.temperature && body.max_tokens === item?.request.options.maxTokens
        && (item?.request.options.responseFormat !== 'json_object' || body.response_format?.type === 'json_object'), 'TRANSPORT_REQUEST_UNLINKED');
      if (item) linked.add(item.call.n);
      if (transport.responseBodyFile) {
        const responseBody = await checkedFile(transport.responseBodyFile, transport.responseBodySha256, transport.responseBytes, 'TRANSPORT_RESPONSE_HASH_MISMATCH');
        if (transport.status >= 200 && transport.status < 300) {
          let parsed;
          try { parsed = parseChatResponse(JSON.parse(responseBody)); } catch { parsed = null; }
          check(`transport-response.${name}`, parsed && item?.modelResponse && same(parsed, item.modelResponse), 'TRANSPORT_RESPONSE_CLIENT_MISMATCH');
        } else check(`transport-failure.${name}`, Boolean(item?.error), 'TRANSPORT_FAILURE_UNEXPLAINED');
      } else check(`transport-network-failure.${name}`, Boolean(transport.error && item?.error), 'TRANSPORT_RESPONSE_MISSING');
    }
    check('transport-complete-linkage', calls.every(call => call.transport.attemptsUsed === 0 || linked.has(call.n)), 'TRANSPORT_REQUEST_UNLINKED');
    // Reject changed archives before trusting their candidate in native replay.
    if (report.diagnostics.length) return report;
    report.replay.attempted = true;
    let consumed = 0;
    const replay = await runDrafting({text: original, sourceBundle: bundle, profileId: null, canonicalNarrative: true,
      requireProposedAssignment: true, selection: selectionOf(record.modelMetadata), maxAttempts: budgets.maxLogicalCalls,
      timeoutMs: 15000, maxResponseChars: budgets.maxResponseChars, temperature: 0.1,
      now: () => saved.space?.createdAt ?? record.startedAt,
      modelClient: {defaultSelection: selectionOf(record.modelMetadata), async chat() {
        const item = archived[consumed++];
        if (!item) throw Object.assign(new Error('Offline replay exhausted recorded calls.'), {code: 'REPLAY_CALLS_EXHAUSTED'});
        if (item.call.outcome === 'success') return structuredClone(item.response);
        throw Object.assign(new Error(item.error.message), item.error);
      }}});
    const sameDraft = replay.draftHash === saved.draftHash && same(replay.draft ?? null, saved.draft ?? null)
      && (saved.draft === null || canonicalHash(saved.draft) === saved.draftHash);
    const sameOutcome = replay.ok === saved.ok && consumed === calls.length;
    const sameUsage = same(replay.meta?.usage ?? null, saved.meta?.usage ?? null);
    report.replay = {ok: sameDraft && sameOutcome && sameUsage, attempted: true, chatCalls: consumed, networkCalls: 0,
      matchesSavedResult: sameDraft && sameOutcome && sameUsage, draftHash: replay.draftHash, savedDraftHash: saved.draftHash,
      draftingOk: replay.ok, savedDraftingOk: saved.ok, usage: replay.meta?.usage ?? null};
    check('native-replay-draft', sameDraft, 'REPLAY_DRAFT_MISMATCH');
    check('native-replay-outcome', sameOutcome, 'REPLAY_OUTCOME_MISMATCH');
    check('native-replay-usage', sameUsage, 'REPLAY_USAGE_MISMATCH');
    report.ok = report.diagnostics.length === 0;
    report.generatedDslAuthentic = report.ok && saved.ok === true;
    report.status = report.ok ? (report.generatedDslAuthentic ? 'verified-generated' : 'verified-failed-run') : 'rejected';
    report.usage = saved.meta?.usage ?? null;
    report.logicalCalls = calls.length;
    report.model = {provider: record.modelMetadata.provider, model: record.modelMetadata.model};
  } catch (error) {
    report.diagnostics.push({code: error.code ?? 'PROVENANCE_ERROR', message: String(error.message ?? error)});
  }
  return report;
}
