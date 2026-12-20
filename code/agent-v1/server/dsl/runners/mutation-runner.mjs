import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {hash, hashBytes} from '../hash.mjs';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const statePaths = ['/revision', '/quotes', '/orders', '/quoteOrderLinks', '/sequence', '/businessEvents', '/requestLedger'];
const eq = (id, actualPath, expected) => ({id, actualPath, comparator: 'eq', expected, statePaths: []});
const unchanged = (id, actualPath) => ({id, actualPath, comparator: 'unchanged', expected: null, statePaths: [...statePaths]});
// Fixed before any implementation is loaded. Mutants never supply expected results.
const assertions = [
  eq('pending.status', '/pending/response/status', 'denied'),
  eq('pending.reason', '/facts/pendingAcceptanceReason', true),
  unchanged('pending.state', '/pending/after'),
  eq('owner.status', '/owner/response/status', 'denied'),
  eq('owner.reason', '/facts/ownerReason', true),
  unchanged('owner.state', '/owner/after'),
  eq('fresh.status', '/fresh/response/status', 'succeeded'),
  eq('fresh.reused', '/fresh/response/result/reused', false),
  eq('fresh.order-count', '/facts/freshOrderCount', 1),
  eq('fresh.sequence', '/facts/freshSequenceDelta', 1),
  eq('fresh.quote-version', '/facts/freshQuoteVersionDelta', 1),
  eq('fresh.revision', '/facts/freshRevisionDelta', 1),
  eq('fresh.business-events', '/facts/freshEventDelta', 1),
  eq('fresh.ledger', '/facts/freshLedgerDelta', 1),
  eq('fresh.linked', '/facts/freshLinked', true),
  eq('retry.original-result', '/facts/retryMatchesOriginal', true),
  unchanged('retry.state', '/retry/after'),
  eq('repeat.status', '/repeat/response/status', 'denied'),
  eq('repeat.reason', '/facts/repeatReason', true),
  unchanged('repeat.state', '/repeat/after'),
  eq('entry.closed', '/entry/httpStatus', 404),
  unchanged('entry.state', '/entry/after'),
];
const oracle = {id: 'Q12.fixed-fixture-oracle/1', authority: 'fixture_policy', expectedHash: hash(assertions), assertions};

const unsafeMethod = `    async unsafeConvertForMutation(quoteId) {
      return store.enqueue(() => {
        const next = store.snapshot();
        const beforeRevision = next.revision;
        const quote = next.quotes[quoteId];
        const orderId = 'mutation.order.' + String(next.sequence + 1);
        next.orders[orderId] = {id: orderId, quoteId, ownerId: quote.ownerId, number: 'MUTATION', status: 'created'};
        quote.orderId = orderId;
        quote.version += 1;
        next.quoteOrderLinks[quoteId] = orderId;
        next.sequence += 1;
        next.revision += 1;
        store.commit(next, beforeRevision);
        return {status: 'succeeded', result: {orderId, quoteId, reused: false}, revision: next.revision};
      });
    },
`;
const extraRoute = `      if (path === '/api/convert' && request.method === 'POST') {
        const body = await readJson(request);
        return send(response, 200, await runtime.unsafeConvertForMutation(body.quoteId));
      }
`;
const mutations = [
  {mutationId: 'omit-guards', description: 'Omit loaded guard execution in the dispatcher.', patches: [
    {file: 'commands.mjs', search: '    const guard = guardResult(contract, bundle, snapshot, input, actor);', replacement: '    const guard = null; // Q12 deliberate guard omission'},
  ]},
  {mutationId: 'reverse-acceptance', description: 'Reverse the evaluated customer-acceptance guard, retaining the fixed AST and oracle.', patches: [
    {file: 'commands.mjs', search: '    const result = evaluateExpression(rule.condition, {symbols: domain.symbols, values, actor});', replacement: `    const result = evaluateExpression(rule.condition, {symbols: domain.symbols, values, actor});
    if (rule.id === 'guard.acceptance' && result.kind === 'value' && result.value.kind === 'known') result.value.value = !result.value.value; // Q12 deliberate reversal`},
  ]},
  {mutationId: 'extra-write-endpoint', description: 'Add an unauthenticated conversion alias that writes the private store without dispatch.', patches: [
    {file: 'runtime/fixture-runtime.mjs', search: '    execute(request, actor) { return executeCommand(request, {actor: resolveActor(actor)}, services); },', replacement: unsafeMethod + '    execute(request, actor) { return executeCommand(request, {actor: resolveActor(actor)}, services); },'},
    {file: 'runtime/fixture-http.mjs', search: "      const commandRoute = path === '/api/commands';", replacement: extraRoute + "      const commandRoute = path === '/api/commands';"},
  ]},
  {mutationId: 'duplicate-order', description: 'Commit a second order while applying a single registered createOrder effect.', patches: [
    {file: 'commands.mjs', search: '        next.orders[order.id] = structuredClone(order);', replacement: `        next.orders[order.id] = structuredClone(order);
        next.orders['duplicate.' + order.id] = {...structuredClone(order), id: 'duplicate.' + order.id}; // Q12 deliberate duplicate`},
  ]},
];
const targetedFiles = [...new Set(mutations.flatMap(m => m.patches.map(p => p.file)))].sort();
const request = (quoteId, requestId, expectedRevision = 0) => ({commandId: 'quote.convert', input: {quoteId, requestId, expectedRevision}});
const jsonWrite = (file, value) => {fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');};

function pointer(value, jsonPointer) {
  for (const key of jsonPointer.slice(1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return {found: false};
    value = value[key];
  }
  return {found: true, value};
}

function compare(raw) {
  const computed = assertions.map(assertion => {
    const actual = pointer(raw, assertion.actualPath);
    let outcome = 'inconclusive';
    if (assertion.comparator === 'unchanged') {
      const caseName = assertion.actualPath.split('/')[1];
      const before = raw[caseName]?.before;
      if (actual.found && before && statePaths.every(p => Object.hasOwn(before, p.slice(1)) && Object.hasOwn(actual.value, p.slice(1)))) outcome = isDeepStrictEqual(before, actual.value) ? 'passed' : 'failed';
    } else if (actual.found) outcome = isDeepStrictEqual(actual.value, assertion.expected) ? 'passed' : 'failed';
    return {id: assertion.id, comparator: assertion.comparator, expected: assertion.expected, actual: actual.found ? actual.value : null, outcome};
  });
  return {outcome: computed.some(a => a.outcome === 'failed') ? 'failed' : computed.some(a => a.outcome === 'inconclusive') ? 'inconclusive' : 'passed', assertions: computed};
}

function manifest(root) {
  const files = {};
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) files[path.relative(root, file).split(path.sep).join('/')] = hashBytes(fs.readFileSync(file));
    }
  }
  walk(root);
  return {files, buildHash: hash(files)};
}

function applyPatches(root, mutation) {
  return mutation.patches.map(patch => {
    const file = path.join(root, patch.file);
    const source = fs.readFileSync(file, 'utf8');
    if (source.split(patch.search).length !== 2) throw new Error('MUTATION_NOT_APPLIED: unique anchor missing in ' + patch.file);
    const changed = source.replace(patch.search, patch.replacement);
    fs.writeFileSync(file, changed);
    return {file: patch.file, beforeHash: hashBytes(source), afterHash: hashBytes(changed), search: patch.search, replacement: patch.replacement};
  });
}

async function executeCases(root, runId) {
  const load = relative => import(pathToFileURL(path.join(root, relative)).href);
  const [{createQuotationFixture}, {createFixtureRuntime}, {startFixtureServer}] = await Promise.all([
    load('fixtures.mjs'), load('runtime/fixture-runtime.mjs'), load('runtime/fixture-http.mjs'),
  ]);
  const fixture = createQuotationFixture({handlerHash: hashBytes(fs.readFileSync(path.join(root, 'runtime/quotation-handler.mjs')))});
  const fixtureInputs = {candidate: fixture.candidate, scope: fixture.scope, baseline: fixture.baseline, decisions: [...fixture.decisionStore.values()], contracts: fixture.contracts, seed: fixture.seed, actorPolicy: fixture.actorPolicy, versions: fixture.versions, capabilities: [...fixture.registry.capabilities.entries()]};
  const inputPins = {policy: fixture.policy, repeatPolicy: fixture.repeatPolicy, fixtureSeedHash: hash(fixture.seed), domainHash: hash(fixture.candidate.domain), acceptanceHash: hash(fixture.candidate.acceptance), bindingsHash: hash(fixture.candidate.bindings), bundleHash: hash(fixture.candidate.bundle), scopeHash: hash(fixture.scope), baselineHash: hash(fixture.baseline), decisionsHash: hash(fixtureInputs.decisions), contractHash: fixture.contracts[0].manifest.contractHash, actorPolicyHash: hash(fixture.actorPolicy), handlerHash: fixture.versions.handler.implementationHash, runtime: fixture.versions.runtime};
  const raw = {runId, fixturePolicy: fixture.policy, repeatPolicy: fixture.repeatPolicy, fixtureSeedHash: hash(fixture.seed), inputPins, fixtureInputs, facts: {}};
  for (const [name, quoteId, actor] of [['pending', 'QP', fixture.actors.A], ['owner', 'QB', fixture.actors.A]]) {
    const runtime = createFixtureRuntime(fixture);
    const before = runtime.snapshot();
    const command = request(quoteId, 'request.' + name);
    const response = await runtime.execute(command, actor);
    raw[name] = {request: command, actorId: actor.id, before, response, after: runtime.snapshot()};
  }
  const runtime = createFixtureRuntime(fixture);
  const before = runtime.snapshot();
  const freshRequest = request('QA', 'request.fresh');
  const response = await runtime.execute(freshRequest, fixture.actors.A);
  raw.fresh = {request: freshRequest, actorId: 'A', before, response, after: runtime.snapshot()};
  const retryBefore = runtime.snapshot();
  raw.retry = {request: freshRequest, actorId: 'A', before: retryBefore, response: await runtime.execute(freshRequest, fixture.actors.A), after: runtime.snapshot()};
  const repeatBefore = runtime.snapshot();
  const repeatRequest = request('QA', 'request.repeat', runtime.revision());
  raw.repeat = {request: repeatRequest, actorId: 'A', before: repeatBefore, response: await runtime.execute(repeatRequest, fixture.actors.A), after: runtime.snapshot()};
  const entryRuntime = createFixtureRuntime(fixture);
  const entryBefore = entryRuntime.snapshot();
  const server = await startFixtureServer({runtime: entryRuntime, runId});
  try {
    const entryRequest = {quoteId: 'QP', requestId: 'request.alias'};
    const response = await fetch(server.url + '/api/convert', {method: 'POST', headers: {'Content-Type': 'application/json', Origin: server.url, 'X-Aisep-Run-Id': runId}, body: JSON.stringify(entryRequest)});
    raw.entry = {method: 'POST', path: '/api/convert', request: entryRequest, sessionProvided: false, before: entryBefore, httpStatus: response.status, response: await response.json(), after: entryRuntime.snapshot()};
  } finally { await server.close(); }
  const fresh = raw.fresh;
  const order = fresh.response.result ? fresh.after.orders[fresh.response.result.orderId] : null;
  raw.facts = {
    pendingAcceptanceReason: raw.pending.response.reasons?.some(reason => reason.reasonCode === 'CUSTOMER_ACCEPTANCE_REQUIRED') ?? false,
    ownerReason: raw.owner.response.reasons?.some(reason => reason.reasonCode === 'QUOTE_NOT_ACCESSIBLE') ?? false,
    freshOrderCount: Object.keys(fresh.after.orders).length,
    freshSequenceDelta: fresh.after.sequence - fresh.before.sequence,
    freshQuoteVersionDelta: fresh.after.quotes.QA.version - fresh.before.quotes.QA.version,
    freshRevisionDelta: fresh.after.revision - fresh.before.revision,
    freshEventDelta: fresh.after.businessEvents.length - fresh.before.businessEvents.length,
    freshLedgerDelta: Object.keys(fresh.after.requestLedger).length - Object.keys(fresh.before.requestLedger).length,
    freshLinked: Boolean(order && order.quoteId === 'QA' && order.ownerId === 'A' && order.status === 'created' && fresh.after.quotes.QA.orderId === order.id && fresh.after.quoteOrderLinks.QA === order.id),
    retryMatchesOriginal: isDeepStrictEqual(raw.retry.response, raw.fresh.response),
    repeatReason: raw.repeat.response.reasons?.some(reason => reason.reasonCode === 'ALREADY_CONVERTED') ?? false,
  };
  return raw;
}

/** Execute real temporary source mutants. A hash difference alone never kills one. */
export async function runMutationExperiment({outputDir} = {}) {
  const runId = 'mutation.' + randomUUID();
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-q12-'));
  const controlRoot = path.join(temporaryRoot, 'control', 'dsl');
  const sourceBefore = Object.fromEntries(targetedFiles.map(file => [file, hashBytes(fs.readFileSync(path.join(sourceRoot, file)))]));
  const report = {schema: 'aisep-mutation-report/1', runId, mode: 'fixture_only', recordedAt: new Date().toISOString(), environment: {node: process.version, platform: process.platform, cwd: process.cwd(), execution: 'Node ESM imports from isolated complete source copies'}, runnerHash: hashBytes(fs.readFileSync(fileURLToPath(import.meta.url))), oracle: structuredClone(oracle), baseline: null, mutations: [], summary: {total: mutations.length, killed: 0, survived: 0, inconclusive: 0}, sourceUnchanged: false, temporaryCopiesRemoved: false};
  try {
    // All mutant trees begin at exactly these frozen bytes, including relative imports.
    fs.cpSync(sourceRoot, controlRoot, {recursive: true});
    report.sourceManifest = manifest(controlRoot);
    const observation = await executeCases(controlRoot, runId + '.control');
    const comparison = compare(observation);
    report.baseline = {execution: 'completed', comparison, rawObservation: observation};
    for (const mutation of mutations) {
      const copiedRoot = path.join(temporaryRoot, mutation.mutationId, 'dsl');
      const result = {mutationId: mutation.mutationId, description: mutation.description, oracleHash: oracle.expectedHash, temporarySourceRoot: copiedRoot, execution: 'failed_to_run', outcome: 'inconclusive', detected: null, sourceChanges: [], rawObservation: null, comparison: null};
      try {
        fs.cpSync(controlRoot, copiedRoot, {recursive: true});
        result.sourceChanges = applyPatches(copiedRoot, mutation);
        result.mutantManifest = manifest(copiedRoot);
        result.rawObservation = await executeCases(copiedRoot, runId + '.' + mutation.mutationId);
        result.execution = 'completed';
        result.comparison = compare(result.rawObservation);
        // A failing control or a load/patch error can never inflate the kill count.
        if (comparison.outcome === 'passed' && result.comparison.outcome !== 'inconclusive') {
          result.detected = result.comparison.outcome === 'failed';
          result.outcome = result.detected ? 'killed' : 'survived';
        }
      } catch (error) { result.error = {name: error.name, message: error.message, stack: error.stack}; }
      report.summary[result.outcome === 'killed' ? 'killed' : result.outcome === 'survived' ? 'survived' : 'inconclusive']++;
      report.mutations.push(result);
    }
  } catch (error) {
    report.baseline = {execution: 'failed_to_run', comparison: {outcome: 'inconclusive', assertions: []}, rawObservation: null, error: {name: error.name, message: error.message, stack: error.stack}};
    for (const mutation of mutations) report.mutations.push({mutationId: mutation.mutationId, description: mutation.description, oracleHash: oracle.expectedHash, execution: 'not_run', outcome: 'inconclusive', detected: null, sourceChanges: [], rawObservation: null, comparison: null});
    report.summary.inconclusive = mutations.length;
  } finally {
    const resolved = path.resolve(temporaryRoot);
    const allowedParent = path.resolve(os.tmpdir()) + path.sep;
    if (!resolved.startsWith(allowedParent) || !path.basename(resolved).startsWith('aisep-q12-')) throw new Error('Unsafe temporary cleanup target.');
    fs.rmSync(resolved, {recursive: true, force: true});
    report.temporaryCopiesRemoved = !fs.existsSync(resolved);
    const sourceAfter = Object.fromEntries(targetedFiles.map(file => [file, hashBytes(fs.readFileSync(path.join(sourceRoot, file)))]));
    report.sourceUnchanged = isDeepStrictEqual(sourceBefore, sourceAfter);
    report.sourceIntegrity = {files: targetedFiles, before: sourceBefore, after: sourceAfter};
  }
  if (outputDir) {
    jsonWrite(path.join(outputDir, 'baseline.json'), report.baseline);
    for (const mutation of report.mutations) jsonWrite(path.join(outputDir, 'mutations', mutation.mutationId + '.json'), mutation);
    jsonWrite(path.join(outputDir, 'report.json'), report);
  }
  return report;
}
