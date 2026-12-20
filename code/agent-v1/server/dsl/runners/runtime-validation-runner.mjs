import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {hash, hashBytes, objectSemanticHash, pin, computeVersionSet} from '../hash.mjs';
import {createQuotationFixture} from '../fixtures.mjs';
import {deriveContracts} from '../contracts.mjs';
import {recordEvidence} from '../evidence.mjs';
import {captureImplementationManifest, verifyImplementationManifest} from '../snapshot.mjs';
import {createFixtureRuntime} from '../runtime/fixture-runtime.mjs';
import {startFixtureServer} from '../runtime/fixture-http.mjs';
import {prepareQuotationConversion} from '../runtime/quotation-handler.mjs';
import {fixtureUiHtml} from '../ui/quotation-ui.mjs';
import {RUNTIME_VALIDATION_CASES, RUNTIME_VALIDATION_ORACLE} from './runtime-validation-specs.mjs';

const read = relative => fs.readFileSync(new URL(relative, import.meta.url));
const stateKeys = ['revision', 'quotes', 'orders', 'quoteOrderLinks', 'sequence', 'businessEvents', 'requestLedger'];
const businessKeys = ['quotes', 'orders', 'quoteOrderLinks', 'sequence', 'businessEvents'];
const diagnosticCodes = ['INPUT_INVALID', 'RESOURCE_LIMIT', 'CONTRACT_MISSING', 'CONTRACT_STALE', 'ADOPTION_REQUIRED', 'ADOPTION_STALE', 'HANDLER_MISMATCH', 'UNSUPPORTED_CAPABILITY', 'DATA_UNAVAILABLE', 'TYPE_MISMATCH', 'REVISION_CONFLICT'];
const command = (requestId = 'R1', expectedRevision = 0, quoteId = 'QA') => ({commandId: 'quote.convert', input: {quoteId, requestId, expectedRevision}});
const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'}); };
const count = object => Object.keys(object ?? {}).length;

function createFixture(options = {}) {
  const observerHash = hashBytes(read('./observers.mjs'));
  return createQuotationFixture({handlerHash: hashBytes(read('../runtime/quotation-handler.mjs')), uiHash: hashBytes(fixtureUiHtml), observerHashes: {semantic: observerHash, command: observerHash, ui: observerHash}, ...options});
}

function snapshotFixture(fixture) {
  return structuredClone({
    candidate: fixture.candidate, seed: fixture.seed, scope: fixture.scope, baseline: fixture.baseline,
    decisions: [...fixture.decisionStore.values()], contracts: fixture.contracts,
    registry: {bundles: [...fixture.registry.bundles], handlers: [...fixture.registry.handlers], runtime: fixture.registry.runtime, capabilities: [...fixture.registry.capabilities]},
    actors: fixture.actors, actorPolicy: fixture.actorPolicy,
    fixturePolicy: {authority: 'fixture_policy', policy: fixture.policy, repeatPolicy: fixture.repeatPolicy, policyText: fixture.policyText},
  });
}

function rederive(fixture) {
  fixture.candidate.bundle.documents = fixture.candidate.bundle.documents.map(ref => ({...pin(fixture.candidate[ref.kind]), kind: ref.kind}));
  fixture.candidate.bundle.scopeRef = pin(fixture.scope);
  fixture.candidate.bundle.baselineRef = pin(fixture.baseline);
  const derived = deriveContracts(fixture.candidate.domain, fixture.candidate.bindings, {scope: fixture.scope, baseline: fixture.baseline, decisionStore: fixture.decisionStore, capabilities: fixture.registry.capabilities, versions: fixture.versions, bundle: fixture.candidate.bundle});
  if (derived.diagnostics.length) throw new Error('Invalid validation setup: ' + JSON.stringify(derived.diagnostics));
  fixture.contracts = derived.commandContracts;
  fixture.registry.bundles = new Map([[hash(fixture.candidate.bundle), structuredClone(fixture.candidate)]]);
}

function mutateFixture(fixture, mutation, dataMutation) {
  switch (dataMutation) {
    case undefined: break;
    case 'missing-acceptance': delete fixture.seed.quotes.QA.acceptance; break;
    case 'null-acceptance': fixture.seed.quotes.QA.acceptance = null; break;
    case 'illegal-acceptance': fixture.seed.quotes.QA.acceptance = 'illegal-enum'; break;
    case 'unavailable-acceptance': fixture.seed.quotes.QA.acceptance = {kind: 'unavailable', reasonCode: 'OFFLINE'}; break;
    default: throw new Error('Unregistered data setup: ' + dataMutation);
  }
  switch (mutation) {
    case undefined: break;
    case 'missing-contract': fixture.contracts.length = 0; break;
    case 'tampered-contract': fixture.contracts[0].guardRuleIds.pop(); break;
    case 'stale-scope': fixture.scope.revision++; break;
    case 'stale-baseline': fixture.baseline.revision++; break;
    case 'withdrawn-decision': fixture.decisionStore.values().next().value.status = 'withdrawn'; break;
    case 'wrong-runtime': fixture.registry.runtime.version = 'wrong'; break;
    case 'missing-handler': fixture.registry.handlers.clear(); break;
    case 'missing-capabilities': fixture.registry.capabilities.clear(); break;
    case 'repeat-policy-mismatch': fixture.repeatPolicy = 'return-existing'; break;
    case 'annotation-policy-substitution':
      fixture.candidate.domain.annotations.repeatPolicy = 'return-existing';
      fixture.repeatPolicy = 'return-existing';
      rederive(fixture);
      break;
    case 'unsupported-required-effect': {
      const symbol = fixture.candidate.domain.symbols.find(symbol => symbol.id === 'quote.convert');
      symbol.requiredCapabilities = [...symbol.requiredCapabilities, 'reserveInventory'];
      fixture.registry.capabilities.set('reserveInventory', {version: '1'});
      const semanticHash = objectSemanticHash(symbol);
      fixture.baseline.entries.find(entry => entry.objectId === symbol.id).semanticHash = semanticHash;
      const decision = fixture.decisionStore.values().next().value;
      decision.targets.find(target => target.objectId === symbol.id).semanticHash = semanticHash;
      fixture.candidate.domain.decisions = [structuredClone(decision)];
      // An attacker can re-sign JSON without possessing compiler approval. Retain that
      // complete hostile input even when current derivation already rejects its protocol.
      fixture.candidate.bundle.documents = fixture.candidate.bundle.documents.map(ref => ({...pin(fixture.candidate[ref.kind]), kind: ref.kind}));
      fixture.candidate.bundle.baselineRef = pin(fixture.baseline);
      const versions = computeVersionSet({domain: fixture.candidate.domain, acceptance: {}, bindings: fixture.candidate.bindings, scope: fixture.scope, baseline: fixture.baseline, decisionSnapshot: [...fixture.decisionStore.values()]});
      const contract = fixture.contracts[0];
      contract.effectCapabilityIds = [...symbol.requiredCapabilities];
      Object.assign(contract.manifest, {bundleHash: hash(fixture.candidate.bundle), semanticClosureHash: versions.closureHashes[symbol.id], adoptionBaselineRef: pin(fixture.baseline), adoptionReviewHash: versions.reviewHash, capabilityRefs: symbol.requiredCapabilities.map(id => ({id, version: fixture.registry.capabilities.get(id).version}))});
      delete contract.manifest.contractHash;
      contract.manifest.contractHash = hash(contract);
      fixture.registry.bundles = new Map([[hash(fixture.candidate.bundle), structuredClone(fixture.candidate)]]);
      break;
    }
    default: throw new Error('Unregistered registry setup: ' + mutation);
  }
}

// Trusted test-only adapters. Their source and exact identity are retained with each case.
const faultHandlers = {
  'handler-throws': () => { throw new Error('fixture handler preparation failed'); },
  'unregistered-effect': args => ({...prepareQuotationConversion(args), effects: [{kind: 'freeWrite'}]}),
  'missing-event': args => { const prepared = prepareQuotationConversion(args); prepared.effects = prepared.effects.filter(effect => effect.kind !== 'appendBusinessEvent'); return prepared; },
};
const throwingPrepare = () => { throw new Error('fixture preparation hook failed'); };
const throwingCommit = () => { throw new Error('fixture commit hook failed'); };
function runtimeOptions(fault) {
  const handler = faultHandlers[fault] ?? prepareQuotationConversion;
  const metadata = {handler: {id: faultHandlers[fault] ? 'fault.' + fault : 'quotation.convert.handler', version: '1', implementationHash: faultHandlers[fault] ? hashBytes(handler.toString()) : hashBytes(read('../runtime/quotation-handler.mjs')), sourceRef: faultHandlers[fault] ? 'runners/runtime-validation-runner.mjs#faultHandlers.' + fault : 'runtime/quotation-handler.mjs'}, faults: []};
  const options = {handler};
  if (fault === 'prepare-throws' || fault === 'commit-throws') {
    const hook = fault === 'prepare-throws' ? throwingPrepare : throwingCommit;
    options.faults = {[fault === 'prepare-throws' ? 'prepare' : 'beforeCommit']: hook};
    metadata.faults.push({id: 'fault.' + fault, implementationHash: hashBytes(hook.toString()), sourceRef: 'runners/runtime-validation-runner.mjs'});
  } else if (fault === 'revision-conflict') {
    options.faults = {revisionConflict: true};
    metadata.faults.push({id: 'fault.revision-conflict', implementationHash: hash({revisionConflict: true}), sourceRef: 'runtime/fixture-runtime.mjs'});
  } else if (fault && !faultHandlers[fault]) throw new Error('Unregistered fault: ' + fault);
  let calls = 0;
  const observedHandler = args => { calls++; return handler(args); };
  options.handler = observedHandler;
  metadata.instrumentationHash = hashBytes(observedHandler.toString());
  return {options, metadata, calls: () => calls};
}

async function observeCommand(runtime, request, actor, runId) {
  const before = runtime.snapshot();
  const response = await runtime.execute(structuredClone(request), actor);
  return {runId, transport: 'command', before, request: structuredClone(request), trustedActor: runtime.resolveActor(actor), response, after: runtime.snapshot()};
}
async function observeConcurrent(runtime, actor, runId) {
  const requests = [command('R1'), command('R2')];
  const before = runtime.snapshot();
  const response = await Promise.all(requests.map(request => runtime.execute(request, actor)));
  return {runId, transport: 'command-concurrency', before, request: requests, trustedActor: runtime.resolveActor(actor), response, after: runtime.snapshot()};
}
const successfulResponse = response => Array.isArray(response) ? response.find(result => result.status === 'succeeded') ?? null : response?.status === 'succeeded' ? response : null;

async function initializeCase(spec, runId) {
  const config = spec.config;
  let fixture = createFixture(config.fixtureOptions);
  const prerequisites = [];
  if (config.prerequisite === 'old-ledger') {
    const old = fixture;
    const oldRuntime = createFixtureRuntime(old);
    const observation = await observeCommand(oldRuntime, command(), old.actors.A, runId + '.old');
    prerequisites.push({...observation, fixture: snapshotFixture(old)});
    fixture = createFixture(config.replay === 'new-contract' ? {policy: 'accepted-or-pending'} : {});
    fixture.seed = oldRuntime.snapshot();
    if (config.replay === 'new-scope') { fixture.scope.revision++; rederive(fixture); }
    if (config.replay === 'new-baseline') { fixture.baseline.revision++; rederive(fixture); }
  }
  mutateFixture(fixture, config.mutation, config.dataMutation);
  const injection = runtimeOptions(config.fault);
  const runtime = createFixtureRuntime(fixture, injection.options);
  if (['conversion', 'conversion-and-reuse'].includes(config.prerequisite)) prerequisites.push(await observeCommand(runtime, command(), fixture.actors.A, runId + '.first'));
  if (config.prerequisite === 'conversion-and-reuse') prerequisites.push(await observeCommand(runtime, command('R2', 1), fixture.actors.A, runId + '.reuse'));
  if (config.prerequisite === 'concurrency') prerequisites.push(await observeConcurrent(runtime, fixture.actors.A, runId + '.concurrent'));
  const setup = {...snapshotFixture(fixture), caseConfig: structuredClone(config), prerequisites, executionAdapter: {...injection.metadata, repeatPolicy: fixture.repeatPolicy, runnerSourceHash: hashBytes(read('./runtime-validation-runner.mjs'))}};
  return {fixture, runtime, setup, injection};
}

export function deriveRuntimeFacts(raw, setup, handlerCalls) {
  const response = successfulResponse(raw.response);
  const original = setup.prerequisites.map(trace => successfulResponse(trace.response)).find(Boolean) ?? null;
  const diagnostics = raw.response?.diagnostics ?? [];
  const before = raw.before, after = raw.after;
  const numericDelta = key => Number.isSafeInteger(after[key]) && Number.isSafeInteger(before[key]) ? after[key] - before[key] : null;
  const request = raw.transport === 'http' ? raw.request.body : Array.isArray(raw.request) ? raw.request[raw.response.findIndex(result => result.status === 'succeeded')] : raw.request;
  const newLedgerEntries = Object.entries(after.requestLedger).filter(([key]) => !Object.hasOwn(before.requestLedger, key)).map(([, entry]) => entry);
  const newOrderEntries = Object.entries(after.orders).filter(([key]) => !Object.hasOwn(before.orders, key)).map(([, order]) => order);
  const newEvents = after.businessEvents.slice(before.businessEvents.length);
  const ledger = newLedgerEntries[0], order = response ? after.orders[response.result.orderId] : null;
  const ledgerMatches = Boolean(response && ledger && newLedgerEntries.length === 1 && request?.input && isDeepStrictEqual(ledger.result, response.result) && ledger.requestId === request.input.requestId && ledger.quoteId === request.input.quoteId && ledger.commandId === request.commandId && ledger.actorId === 'A' && ledger.inputHash === hash(request.input) && setup.contracts.some(contract => ledger.contractHash === contract.manifest.contractHash && isDeepStrictEqual(ledger.scopeRef, contract.manifest.scopeRef) && isDeepStrictEqual(ledger.baselineRef, contract.manifest.adoptionBaselineRef)));
  return {
    diagnosticCodes: Object.fromEntries(diagnosticCodes.map(code => [code, diagnostics.some(diagnostic => diagnostic.code === code)])),
    reasonCodes: (raw.response?.reasons ?? []).map(reason => reason.reasonCode).sort(),
    handlerCalls,
    prerequisitesSucceeded: setup.prerequisites.every(trace => Array.isArray(trace.response) ? trace.response.filter(result => result.status === 'succeeded').length === 1 && trace.response.filter(result => result.diagnostics?.some(diagnostic => diagnostic.code === 'REVISION_CONFLICT')).length === 1 : trace.response.status === 'succeeded'),
    resultEqualsOriginal: Boolean(response && original && isDeepStrictEqual(response.result, original.result)),
    orderEqualsOriginal: Boolean(response && original && response.result.orderId === original.result.orderId),
    responseRevisionMatchesAfter: Boolean(response && response.revision === after.revision),
    businessEffectsUnchanged: businessKeys.every(key => isDeepStrictEqual(before[key], after[key])),
    revisionDelta: numericDelta('revision'), sequenceDelta: numericDelta('sequence'),
    quoteVersionDelta: after.quotes.QA.version - before.quotes.QA.version,
    orderDelta: count(after.orders) - count(before.orders), eventDelta: after.businessEvents.length - before.businessEvents.length,
    ledgerDelta: count(after.requestLedger) - count(before.requestLedger), newLedgerMatchesResult: ledgerMatches,
    concurrentSucceeded: Array.isArray(raw.response) ? raw.response.filter(result => result.status === 'succeeded').length : null,
    concurrentConflicts: Array.isArray(raw.response) ? raw.response.filter(result => result.status === 'blocked' && result.diagnostics?.some(diagnostic => diagnostic.code === 'REVISION_CONFLICT')).length : null,
    freshTransactionConsistent: Boolean(response && !response.result.reused && order && newOrderEntries.length === 1 && order.id === response.result.orderId && order.quoteId === 'QA' && order.ownerId === 'A' && order.status === 'created' && order.number === `SO-${String(before.sequence + 1).padStart(6, '0')}` && after.quotes.QA.orderId === order.id && after.quoteOrderLinks.QA === order.id && after.quotes.QA.version === before.quotes.QA.version + 1 && newEvents.length === 1 && newEvents[0].type === 'quote.converted' && newEvents[0].orderId === order.id && newEvents[0].quoteId === 'QA' && newEvents[0].actorId === 'A' && ledgerMatches && isDeepStrictEqual(before.quotes.QB, after.quotes.QB) && isDeepStrictEqual(before.quotes.QP, after.quotes.QP)),
    pageContainsRunId: typeof raw.response === 'string' && raw.response.includes(raw.runId),
    fullStatePresent: stateKeys.every(key => Object.hasOwn(before, key) && Object.hasOwn(after, key)),
  };
}

async function observeHttp(spec, context, runId) {
  const {fixture, runtime, setup} = context;
  const http = spec.config.http;
  const servers = [];
  try {
    const server = await startFixtureServer({runtime, runId}); servers.push(server);
    let session = null, metadata = null;
    if (http.session !== 'none') {
      let issuer = server;
      if (http.session === 'foreign') { issuer = await startFixtureServer({runtime: createFixtureRuntime(createFixture()), runId: runId + '.foreign'}); servers.push(issuer); }
      session = issuer.mintSession(fixture.actors[http.session === 'B' ? 'B' : 'A'], http.session === 'expired' ? {ttlMs: 0} : {});
      metadata = {ref: 'session.' + randomUUID(), actorId: session.actorId, runId: session.runId, tokenHash: hashBytes(session.value), cookieName: session.name, attributes: {httpOnly: /HttpOnly/.test(session.cookie), sameSite: 'Strict', path: '/'}, ttlMs: http.session === 'expired' ? 0 : 3600000};
    }
    const original = setup.prerequisites.map(trace => successfulResponse(trace.response)).find(Boolean);
    const pathname = http.path.replace('$orderId', original?.result?.orderId ?? 'missing-order');
    const headers = {'Content-Type': 'application/json', Origin: http.origin === 'preview' ? 'http://localhost:3000' : server.url, 'X-Aisep-Run-Id': http.runHeader === 'wrong' ? 'another-run' : runId, ...(session ? {Cookie: session.cookie} : {})};
    const body = http.oversized ? {padding: 'x'.repeat(1024 * 1024)} : http.body;
    const serialized = Object.hasOwn(http, 'rawBody') ? http.rawBody : body === undefined ? undefined : JSON.stringify(body);
    const before = runtime.snapshot();
    const response = await fetch(server.url + pathname, {method: http.method, headers, ...(serialized === undefined ? {} : {body: serialized})});
    const rawResponseText = await response.text();
    let result;
    try { result = JSON.parse(rawResponseText); } catch { result = rawResponseText; }
    const responseHeaders = {...Object.fromEntries(response.headers), 'set-cookie': response.headers.get('set-cookie')};
    if (responseHeaders['set-cookie'] !== null) responseHeaders['set-cookie'] = '[REDACTED]';
    return {runId, transport: 'http', before, request: {method: http.method, url: server.url + pathname, path: pathname, headers: {...headers, ...(session ? {Cookie: '[REDACTED]'} : {})}, ...(body === undefined ? {} : {body}), ...(serialized === undefined ? {} : {rawBody: serialized})}, session: metadata, httpStatus: response.status, responseHeaders, rawResponseText, response: result, after: runtime.snapshot()};
  } finally { await Promise.all(servers.map(server => server.close())); }
}

function versionsFor(setup, manifest, runId, oracle) {
  return {
    ...computeVersionSet({domain: setup.candidate.domain, acceptance: setup.candidate.acceptance, bindings: setup.candidate.bindings, scope: setup.scope, baseline: setup.baseline, decisionSnapshot: setup.decisions}),
    runId, setupHash: hash(setup), oracleHash: oracle.expectedHash, contractHashes: setup.contracts.map(contract => contract.manifest.contractHash),
    scopeHash: hash(setup.scope), baselineHash: hash(setup.baseline), fixtureHash: hash(setup.seed), actorPolicyHash: hash(setup.actorPolicy),
    executionAdapterHash: hash(setup.executionAdapter), registryHash: hash(setup.registry),
    runnerHash: hashBytes(read('./runtime-validation-runner.mjs')), observerHash: hashBytes(read('./runtime-validation-runner.mjs')),
    oracleSourceHash: hashBytes(read('./runtime-validation-specs.mjs')), implementationHash: manifest.buildHash, implementationMode: manifest.mode,
  };
}

/** Executes only synthetic trusted fixture copies; no caller receives a store or session-mint route. */
export async function runRuntimeValidation({outputDir, snapshotManifest} = {}) {
  const implementationManifest = snapshotManifest === undefined ? captureImplementationManifest() : verifyImplementationManifest(snapshotManifest);
  if (outputDir) {
    outputDir = path.resolve(outputDir);
    if (fs.existsSync(outputDir) && fs.readdirSync(outputDir).length) throw new Error('Output directory already contains runtime validation evidence.');
    fs.mkdirSync(outputDir, {recursive: true});
  }
  const runId = 'runtime.' + randomUUID();
  const oracle = structuredClone(RUNTIME_VALIDATION_ORACLE);
  const report = {schema: 'aisep-runtime-validation-report/1', mode: 'fixture_only', runId, recordedAt: new Date().toISOString(), oracle, implementationManifest, environment: {command: process.argv, cwd: process.cwd(), node: process.version, platform: process.platform}, summary: {total: RUNTIME_VALIDATION_CASES.length, passed: 0, failed: 0, inconclusive: 0}, cases: [], limitations: ['Private single-process fixture state; no persistence or process-crash recovery claim.', 'Q10 browser storage recovery requires browser-layer evidence; this runner records direct command and HTTP entry attempts.', 'Fixture policy expectations do not authorize production sales, acceptance recording, confirmation or inventory effects.']};
  for (const spec of RUNTIME_VALIDATION_CASES) {
    const caseRunId = runId + '.' + spec.caseId;
    let context, rawObservation, versions, execution = 'completed', error = null;
    try {
      context = await initializeCase(spec, caseRunId);
      const callsBefore = context.injection.calls();
      if (spec.config.kind === 'http') rawObservation = await observeHttp(spec, context, caseRunId);
      else if (spec.config.kind === 'concurrency') rawObservation = await observeConcurrent(context.runtime, context.fixture.actors.A, caseRunId);
      else {
        let request = spec.config.request ?? command();
        if (spec.config.retryLoser) {
          const prior = context.setup.prerequisites[0];
          const index = prior.response.findIndex(result => result.diagnostics?.some(diagnostic => diagnostic.code === 'REVISION_CONFLICT'));
          if (index < 0) throw new Error('Concurrent prerequisite did not produce a losing request.');
          request = {...prior.request[index], input: {...prior.request[index].input, expectedRevision: context.runtime.revision()}};
        }
        rawObservation = await observeCommand(context.runtime, request, context.fixture.actors[spec.config.actorId ?? 'A'], caseRunId);
        if (spec.config.queryQuoteId) rawObservation.queryResult = context.runtime.queryQuote(spec.config.queryQuoteId, context.fixture.actors[spec.config.actorId]);
      }
      rawObservation.facts = deriveRuntimeFacts(rawObservation, context.setup, context.injection.calls() - callsBefore);
      versions = versionsFor(context.setup, implementationManifest, caseRunId, oracle);
    } catch (caught) {
      execution = 'failed_to_run'; error = {name: caught.name, message: caught.message, stack: caught.stack};
      rawObservation ??= {runId: caseRunId, transport: spec.config.kind, before: context?.runtime.snapshot() ?? null, request: structuredClone(spec.config), response: null, after: context?.runtime.snapshot() ?? null};
      rawObservation.execution = execution; rawObservation.error = error;
      versions ??= {runId: caseRunId, implementationHash: implementationManifest.buildHash, implementationMode: implementationManifest.mode, oracleHash: oracle.expectedHash};
    }
    let rawRef;
    if (outputDir) { const relative = 'raw/' + spec.caseId + '.json'; write(path.join(outputDir, relative), rawObservation); rawRef = {path: relative, runId: caseRunId, contentHash: hash(rawObservation)}; }
    const evidence = recordEvidence({id: 'spec.runtime.' + spec.caseId, automation: 'automatic', coverageRefs: spec.matrixIds, oracle: {sourceRefs: oracle.sourceRefs, decisionRefs: ['decision.fixture.runtime-validation'], expectedHash: hash(spec.assertions)}, assertions: spec.assertions}, rawObservation, versions);
    const item = {caseId: spec.caseId, matrixIds: [...spec.matrixIds], execution, outcome: evidence.outcome, setup: context?.setup ?? {caseConfig: structuredClone(spec.config), setupError: error}, versions, rawObservation, computedAssertions: evidence.computedAssertions, ...(rawRef ? {rawRef} : {}), ...(error ? {error} : {})};
    report.cases.push(item);
    report.summary[item.outcome === 'passed' ? 'passed' : item.outcome === 'failed' ? 'failed' : 'inconclusive']++;
    if (outputDir) write(path.join(outputDir, 'cases', spec.caseId + '.json'), item);
  }
  try { verifyImplementationManifest(implementationManifest); report.sourceIntegrity = {unchanged: true}; }
  catch (error) { report.sourceIntegrity = {unchanged: false, error: error.message}; }
  if (outputDir) write(path.join(outputDir, 'report.json'), report);
  return report;
}
