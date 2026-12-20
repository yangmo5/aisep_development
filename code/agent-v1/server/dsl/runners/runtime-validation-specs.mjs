import {hash} from '../hash.mjs';

const statePaths = ['/revision', '/quotes', '/orders', '/quoteOrderLinks', '/sequence', '/businessEvents', '/requestLedger'];
const eq = (id, actualPath, expected) => ({id, actualPath, comparator: 'eq', expected, statePaths: []});
const sameState = () => ({id: 'state.unchanged', actualPath: '/after', comparator: 'unchanged', expected: null, statePaths: [...statePaths]});
const status = value => eq('response.status', '/response/status', value);
const diagnostic = code => eq('diagnostic.' + code, '/facts/diagnosticCodes/' + code, true);
const reason = codes => eq('response.reasons', '/facts/reasonCodes', codes);
const command = (requestId = 'R1', expectedRevision = 0, quoteId = 'QA') => ({commandId: 'quote.convert', input: {quoteId, requestId, expectedRevision}});
const cases = [];
function add(caseId, matrixIds, config, assertions) {
  cases.push({caseId, matrixIds, config, assertions: assertions.map(assertion => ({...assertion, id: caseId + '.' + assertion.id}))});
}
function blocked(caseId, matrixId, config, code) { add(caseId, [matrixId], {kind: 'command', ...config}, [status('blocked'), diagnostic(code), sameState()]); }
function httpCase(caseId, matrixId, http, expectedStatus, assertions = [], config = {}) {
  add(caseId, [matrixId], {kind: 'http', http, ...config}, [eq('http.status', '/httpStatus', expectedStatus), ...assertions, sameState()]);
}
const commandConfig = {kind: 'command', actorId: 'A', request: command()};

// Independent fixture expectations from VALIDATION-MATRIX Q03–Q10 and SPEC sections 6–7.
// No runtime/handler output is imported here, and expected values never come from an observation.
for (const [suffix, actorId, quoteId, reasons] of [
  ['cross-owner-A', 'A', 'QB', ['QUOTE_NOT_ACCESSIBLE']],
  ['manager', 'manager', 'QA', ['QUOTE_NOT_ACCESSIBLE', 'SALES_ROLE_REQUIRED']],
  ['cross-owner-B', 'B', 'QA', ['QUOTE_NOT_ACCESSIBLE']],
]) add('Q03.' + suffix, ['Q03'], {kind: 'command', actorId, request: command('R1', 0, quoteId), queryQuoteId: quoteId}, [status('denied'), reason(reasons), eq('read.inaccessible', '/queryResult', null), sameState()]);
httpCase('Q03.own-quote-read', 'Q03', {method: 'GET', path: '/api/quotes/QA', session: 'A'}, 200, [eq('read.id', '/response/id', 'QA')]);
httpCase('Q03.foreign-quote-read', 'Q03', {method: 'GET', path: '/api/quotes/QB', session: 'A'}, 404);
httpCase('Q03.own-order-read', 'Q03', {method: 'GET', path: '/api/orders/$orderId', session: 'A'}, 200, [eq('read.owner', '/response/ownerId', 'A')], {prerequisite: 'conversion'});
httpCase('Q03.foreign-order-read', 'Q03', {method: 'GET', path: '/api/orders/$orderId', session: 'B'}, 404, [], {prerequisite: 'conversion'});

for (const key of ['actorId', 'role', 'owner', 'accepted']) for (const depth of ['request', 'input']) {
  const request = command();
  (depth === 'input' ? request.input : request)[key] = key === 'accepted' ? true : 'A';
  blocked(`Q04.inject-${depth}-${key}`, 'Q04', {...commandConfig, request}, 'INPUT_INVALID');
  httpCase(`Q04.http-inject-${depth}-${key}`, 'Q04', {method: 'POST', path: '/api/commands', session: 'A', body: request}, 400, [status('blocked'), diagnostic('INPUT_INVALID')]);
}
for (const [suffix, session, origin, runHeader, expected] of [
  ['no-session', 'none', 'matching', 'matching', 401],
  ['preview-origin', 'A', 'preview', 'matching', 403],
  ['wrong-run-header', 'A', 'matching', 'wrong', 403],
  ['cross-run-session', 'foreign', 'matching', 'matching', 403],
  ['expired-session', 'expired', 'matching', 'matching', 401],
]) httpCase('Q04.' + suffix, 'Q04', {method: 'POST', path: '/api/commands', session, origin, runHeader, body: command()}, expected, [status('blocked'), diagnostic('INPUT_INVALID')]);
httpCase('Q04.anonymous-read', 'Q04', {method: 'GET', path: '/api/quotes/QA', session: 'none'}, 401);
httpCase('Q04.anonymous-bootstrap', 'Q04', {method: 'GET', path: '/', session: 'none'}, 200, [eq('session.not-minted', '/responseHeaders/set-cookie', null), eq('page.has-run-id', '/facts/pageContainsRunId', true)]);
httpCase('Q04.malformed-json', 'Q04', {method: 'POST', path: '/api/commands', session: 'A', rawBody: '{'}, 400, [diagnostic('INPUT_INVALID')]);
httpCase('Q04.oversized-json', 'Q04', {method: 'POST', path: '/api/commands', session: 'A', oversized: true}, 400, [diagnostic('RESOURCE_LIMIT')]);

for (const [mutation, code] of [
  ['missing-contract', 'CONTRACT_MISSING'], ['tampered-contract', 'CONTRACT_STALE'],
  ['stale-scope', 'CONTRACT_STALE'], ['stale-baseline', 'CONTRACT_STALE'],
  ['withdrawn-decision', 'ADOPTION_REQUIRED'], ['wrong-runtime', 'HANDLER_MISMATCH'],
  ['missing-handler', 'HANDLER_MISMATCH'], ['missing-capabilities', 'UNSUPPORTED_CAPABILITY'],
  ['unsupported-required-effect', 'UNSUPPORTED_CAPABILITY'], ['repeat-policy-mismatch', 'CONTRACT_STALE'],
  ['annotation-policy-substitution', 'CONTRACT_STALE'],
]) blocked('Q05.' + mutation, 'Q05', {...commandConfig, mutation}, code);

for (const quoteId of ['UNKNOWN', 'constructor', 'toString']) add('Q06.missing-' + quoteId, ['Q06'], {...commandConfig, request: command('R1', 0, quoteId)}, [status('denied'), reason(['QUOTE_NOT_ACCESSIBLE']), sameState()]);
for (const [dataMutation, code] of [['missing-acceptance', 'DATA_UNAVAILABLE'], ['null-acceptance', 'TYPE_MISMATCH'], ['illegal-acceptance', 'TYPE_MISMATCH'], ['unavailable-acceptance', 'DATA_UNAVAILABLE']]) blocked('Q06.' + dataMutation, 'Q06', {...commandConfig, dataMutation}, code);
blocked('Q06.unavailable-dominates-denial', 'Q06', {...commandConfig, actorId: 'B', dataMutation: 'unavailable-acceptance'}, 'DATA_UNAVAILABLE');

const prerequisitePassed = eq('prerequisites.succeeded', '/facts/prerequisitesSucceeded', true);
const retryAssertions = [status('succeeded'), prerequisitePassed, eq('retry.original-result', '/facts/resultEqualsOriginal', true), eq('retry.current-revision', '/facts/responseRevisionMatchesAfter', true), sameState()];
add('Q07a.technical-retry', ['Q07a'], {...commandConfig, prerequisite: 'conversion'}, retryAssertions);
add('Q07a.retry-at-current-revision', ['Q07a'], {...commandConfig, fixtureOptions: {repeatPolicy: 'return-existing'}, prerequisite: 'conversion-and-reuse'}, retryAssertions);
blocked('Q07a.request-identity-other-quote', 'Q07a', {...commandConfig, prerequisite: 'conversion', request: command('R1', 1, 'QB')}, 'INPUT_INVALID');
add('Q07b.reject-repeat', ['Q07b'], {...commandConfig, prerequisite: 'conversion', request: command('R2', 1)}, [status('denied'), prerequisitePassed, reason(['ALREADY_CONVERTED']), sameState()]);
const reuseAssertions = [status('succeeded'), prerequisitePassed, eq('reuse.result', '/response/result/reused', true), eq('reuse.original-order', '/facts/orderEqualsOriginal', true), eq('reuse.business-effects', '/facts/businessEffectsUnchanged', true), eq('reuse.revision', '/facts/revisionDelta', 1), eq('reuse.ledger', '/facts/ledgerDelta', 1), eq('reuse.ledger-entry', '/facts/newLedgerMatchesResult', true)];
add('Q07b.return-existing', ['Q07b'], {...commandConfig, fixtureOptions: {repeatPolicy: 'return-existing'}, prerequisite: 'conversion', request: command('R2', 1)}, reuseAssertions);
for (const replay of ['new-contract', 'new-scope', 'new-baseline']) blocked('Q07c.' + replay, 'Q07c', {...commandConfig, prerequisite: 'old-ledger', replay}, 'CONTRACT_STALE');
for (const [actorId, reasons] of [['B', ['QUOTE_NOT_ACCESSIBLE']], ['manager', ['QUOTE_NOT_ACCESSIBLE', 'SALES_ROLE_REQUIRED']]]) add('Q07c.unauthorized-' + actorId, ['Q07c'], {...commandConfig, actorId, prerequisite: 'conversion'}, [status('denied'), prerequisitePassed, reason(reasons), sameState()]);

for (const repeatPolicy of ['reject-repeat', 'return-existing']) {
  const config = {kind: 'concurrency', fixtureOptions: {repeatPolicy}};
  add('Q08.concurrent-' + repeatPolicy, ['Q08'], config, [eq('concurrent.succeeded', '/facts/concurrentSucceeded', 1), eq('concurrent.conflicts', '/facts/concurrentConflicts', 1), eq('fresh.orders', '/facts/orderDelta', 1), eq('fresh.sequence', '/facts/sequenceDelta', 1), eq('fresh.quote-version', '/facts/quoteVersionDelta', 1), eq('fresh.revision', '/facts/revisionDelta', 1), eq('fresh.events', '/facts/eventDelta', 1), eq('fresh.ledger', '/facts/ledgerDelta', 1), eq('fresh.links', '/facts/freshTransactionConsistent', true)]);
  add('Q08.retry-' + repeatPolicy, ['Q08', 'Q07b'], {...commandConfig, fixtureOptions: {repeatPolicy}, prerequisite: 'concurrency', retryLoser: true}, repeatPolicy === 'reject-repeat' ? [status('denied'), prerequisitePassed, reason(['ALREADY_CONVERTED']), sameState()] : reuseAssertions);
}

for (const [fault, expectedStatus, code] of [
  ['handler-throws', 'failed', 'HANDLER_FAILED'], ['prepare-throws', 'failed', 'HANDLER_FAILED'],
  ['unregistered-effect', 'blocked', 'UNSUPPORTED_CAPABILITY'], ['commit-throws', 'failed', 'COMMIT_FAILED'],
  ['revision-conflict', 'blocked', 'REVISION_CONFLICT'], ['missing-event', 'failed', 'POSTCONDITION_FAILED'],
]) add('Q09.' + fault, ['Q09'], {...commandConfig, fault}, [status(expectedStatus), expectedStatus === 'failed' ? eq('failure.code', '/response/errorCode', code) : diagnostic(code), sameState()]);
for (const [suffix, fixtureOptions, fault, mutation, expectedStatus, responseStatus, code] of [
  ['denial', {acceptance: 'pending'}, null, null, 409, 'denied', null],
  ['revision-conflict', {}, 'revision-conflict', null, 409, 'blocked', 'REVISION_CONFLICT'],
  ['handler-failure', {}, 'handler-throws', null, 500, 'failed', null],
  ['missing-contract', {}, null, 'missing-contract', 422, 'blocked', 'CONTRACT_MISSING'],
]) httpCase('Q09.http-' + suffix, 'Q09', {method: 'POST', path: '/api/commands', session: 'A', body: command()}, expectedStatus, [status(responseStatus), ...(code ? [diagnostic(code)] : [])], {fixtureOptions, ...(fault ? {fault} : {}), ...(mutation ? {mutation} : {})});

for (const [suffix, path] of [
  ['confirm-alias', '/api/confirm'], ['convert-alias', '/api/convert'], ['quote-convert-alias', '/api/quotes/QA/convert'],
  ['acceptance-write', '/api/quotes/QA/accept'], ['generic-order-write', '/api/collections/orders'],
  ['reset', '/api/reset'], ['import', '/api/import'], ['session', '/api/session'], ['role', '/api/role'], ['mint-session', '/api/mint-session'],
]) httpCase('Q10.' + suffix, 'Q10', {method: 'POST', path, session: 'A', body: {owner: 'B', accepted: true}}, 404);
httpCase('Q10.wrong-method-command', 'Q10', {method: 'GET', path: '/api/commands', session: 'none'}, 405);
httpCase('Q10.wrong-method-quote', 'Q10', {method: 'PUT', path: '/api/quotes/QA', session: 'A', body: {}}, 405);

function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
export const RUNTIME_VALIDATION_CASES = freeze(cases);
export const RUNTIME_VALIDATION_ORACLE = freeze({
  schema: 'aisep-runtime-validation-oracle/1', authority: 'fixture_policy',
  sourceRefs: ['M0-M2-SPEC.md#6', 'M0-M2-SPEC.md#7', 'VALIDATION-MATRIX.md#Q03-Q10'],
  independentOfImplementationOutput: true,
  expectedHash: hash(cases), cases: structuredClone(cases),
});
