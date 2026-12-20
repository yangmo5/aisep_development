import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {hash} from './hash.mjs';
import {checkExecutionEligibility} from './eligibility.mjs';
import {evaluateExpression} from './expressions.mjs';

const own = (value, key) => Object.hasOwn(value, key);
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => own(value, key));
const id = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
const safe = value => Number.isSafeInteger(value) && value >= 0;
const diagnostic = (code, message, objectId = 'quote.convert', category = 'invalid') => ({code, severity: 'error', category, objectId, path: '', sourceRefs: [], relatedIds: [], message});
const blocked = (code, message) => ({status: 'blocked', diagnostics: [diagnostic(code, message)]});
const failed = errorCode => ({status: 'failed', errorCode});
const deniedMissing = () => ({status: 'denied', reasons: [{ruleId: 'record-access', reasonCode: 'QUOTE_NOT_ACCESSIBLE'}]});
const supportedEffectCapabilities = new Set(['createOrder', 'linkQuoteOrder', 'incrementSequence', 'appendBusinessEvent', 'registerRequest']);
export const requestLedgerKey = (actorId, commandId, requestId) => JSON.stringify([actorId, commandId, requestId]);

export function validateConvertRequest(request) {
  if (!exact(request, ['commandId', 'input']) || request.commandId !== 'quote.convert' ||
      !exact(request.input, ['quoteId', 'requestId', 'expectedRevision']) ||
      !id(request.input.quoteId) || !id(request.input.requestId) || !safe(request.input.expectedRevision)) {
    return [diagnostic('INPUT_INVALID', 'Expected quote.convert and only quoteId, requestId, expectedRevision.')];
  }
  return [];
}

function tagged(value, exists = true) {
  if (!exists) return {kind: 'missing'};
  if (value === null) return {kind: 'null'};
  if (value && typeof value === 'object' && ['known', 'null', 'missing', 'unavailable'].includes(value.kind)) return structuredClone(value);
  return {kind: 'known', value};
}

function guardResult(contract, bundle, snapshot, input, actor) {
  const quote = own(snapshot.quotes, input.quoteId) ? snapshot.quotes[input.quoteId] : null;
  if (!quote) return deniedMissing();
  if (quote.kind === 'unavailable') return blocked('DATA_UNAVAILABLE', 'The quote record is unavailable.');
  const domain = bundle?.domain;
  if (!domain) return blocked('CONTRACT_STALE', 'The pinned command bundle is unavailable.');
  const values = {};
  for (const symbol of domain.symbols ?? []) {
    if (symbol.kind !== 'field') continue;
    const [prefix, ...rest] = symbol.id.split('.');
    const property = rest.join('.');
    const record = symbol.origin === 'actor' || prefix === 'actor' ? actor : symbol.origin === 'input' ? input : prefix === 'quote' ? quote : undefined;
    values[symbol.id] = tagged(record?.[property], record !== undefined && own(record, property));
  }
  const diagnostics = [];
  const reasons = [];
  for (const ruleId of [...contract.guardRuleIds].sort()) {
    const matches = domain.rules.filter(rule => rule.id === ruleId);
    if (matches.length !== 1) { diagnostics.push(diagnostic('CONTRACT_STALE', 'A pinned guard cannot resolve uniquely.', ruleId)); continue; }
    const rule = matches[0];
    const result = evaluateExpression(rule.condition, {symbols: domain.symbols, values, actor});
    if (result.kind === 'blocked') diagnostics.push(...result.diagnostics);
    else if (result.value?.kind !== 'known' || typeof result.value.value !== 'boolean') diagnostics.push(diagnostic('DATA_UNAVAILABLE', 'A guard did not produce a known boolean.', ruleId));
    else if (!result.value.value) reasons.push({ruleId, reasonCode: rule.denyReasonCode});
  }
  if (diagnostics.length) return {status: 'blocked', diagnostics};
  if (reasons.length) return {status: 'denied', reasons: reasons.filter((reason, index) => reasons.findIndex(other => isDeepStrictEqual(reason, other)) === index)};
  return null;
}

function prepareEffects(prepared, snapshot, input, actor, contract, executionId, capabilities) {
  if (!exact(prepared, ['contractHash', 'snapshotRevision', 'inputHash', 'effects', 'successResult']) ||
      prepared.contractHash !== contract.manifest.contractHash || prepared.snapshotRevision !== snapshot.revision || prepared.inputHash !== hash(input) || !Array.isArray(prepared.effects)) return {error: failed('POSTCONDITION_FAILED')};
  const result = prepared.successResult;
  if (!exact(result, ['orderId', 'quoteId', 'reused']) || typeof result.orderId !== 'string' || result.quoteId !== input.quoteId || typeof result.reused !== 'boolean') return {error: failed('POSTCONDITION_FAILED')};
  const count = {};
  for (const effect of prepared.effects) {
    if (!supportedEffectCapabilities.has(effect?.kind) || !contract.effectCapabilityIds.includes(effect.kind) || !capabilities.has(effect.kind)) return {error: blocked('UNSUPPORTED_CAPABILITY', 'The handler proposed an unregistered effect.')};
    count[effect.kind] = (count[effect.kind] ?? 0) + 1;
  }
  const expected = result.reused ? {registerRequest: 1} : {createOrder: 1, linkQuoteOrder: 1, incrementSequence: 1, appendBusinessEvent: 1, registerRequest: 1};
  if (!isDeepStrictEqual(count, expected)) return {error: failed('POSTCONDITION_FAILED')};
  const next = structuredClone(snapshot);
  const quote = next.quotes[input.quoteId];
  for (const effect of prepared.effects) {
    switch (effect.kind) {
      case 'createOrder': {
        const order = effect.order;
        if (!exact(effect, ['kind', 'order']) || !exact(order, ['id', 'quoteId', 'ownerId', 'number', 'status']) ||
            order.id !== `order.${executionId}` || order.id !== result.orderId || own(next.orders, order.id) || order.quoteId !== quote.id || order.ownerId !== quote.ownerId ||
            order.number !== `SO-${String(snapshot.sequence + 1).padStart(6, '0')}` || order.status !== 'created') return {error: failed('POSTCONDITION_FAILED')};
        next.orders[order.id] = structuredClone(order);
        break;
      }
      case 'linkQuoteOrder':
        if (!exact(effect, ['kind', 'quoteId', 'orderId', 'nextQuoteVersion']) || effect.quoteId !== input.quoteId || effect.orderId !== result.orderId || quote.orderId !== null || effect.nextQuoteVersion !== snapshot.quotes[input.quoteId].version + 1 || !safe(effect.nextQuoteVersion)) return {error: failed('POSTCONDITION_FAILED')};
        quote.orderId = effect.orderId;
        quote.version = effect.nextQuoteVersion;
        next.quoteOrderLinks[input.quoteId] = effect.orderId;
        break;
      case 'incrementSequence':
        if (!exact(effect, ['kind', 'before', 'after']) || effect.before !== snapshot.sequence || effect.after !== snapshot.sequence + 1 || !safe(effect.after)) return {error: failed('POSTCONDITION_FAILED')};
        next.sequence = effect.after;
        break;
      case 'appendBusinessEvent': {
        const event = effect.event;
        if (!exact(effect, ['kind', 'event']) || !exact(event, ['id', 'type', 'quoteId', 'orderId', 'actorId']) || event.id !== `event.${executionId}` || event.type !== 'quote.converted' || event.quoteId !== input.quoteId || event.orderId !== result.orderId || event.actorId !== actor.id || next.businessEvents.some(prior => prior.id === event.id)) return {error: failed('POSTCONDITION_FAILED')};
        next.businessEvents.push(structuredClone(event));
        break;
      }
      case 'registerRequest': {
        const entry = effect.entry;
        if (!exact(effect, ['kind', 'entry']) || !exact(entry, ['actorId', 'commandId', 'requestId', 'quoteId', 'inputHash', 'contractHash', 'scopeRef', 'baselineRef', 'executionId', 'result']) ||
            entry.actorId !== actor.id || entry.commandId !== contract.manifest.commandId || entry.requestId !== input.requestId || entry.quoteId !== input.quoteId ||
            entry.inputHash !== hash(input) || entry.contractHash !== contract.manifest.contractHash || !isDeepStrictEqual(entry.scopeRef, contract.manifest.scopeRef) || !isDeepStrictEqual(entry.baselineRef, contract.manifest.adoptionBaselineRef) || entry.executionId !== executionId || !isDeepStrictEqual(entry.result, result)) return {error: failed('POSTCONDITION_FAILED')};
        const key = requestLedgerKey(actor.id, contract.manifest.commandId, input.requestId);
        if (own(next.requestLedger, key)) return {error: failed('POSTCONDITION_FAILED')};
        next.requestLedger[key] = structuredClone(entry);
        break;
      }
    }
  }
  const requiredChecks = ['quote-order-linked', 'fresh-conversion-once', 'reuse-no-business-effects', 'request-recorded'];
  if (requiredChecks.some(check => !contract.postconditionIds.includes(check)) || contract.postconditionIds.some(check => !requiredChecks.includes(check))) return {error: blocked('UNSUPPORTED_CAPABILITY', 'All fixed postcondition checkers must be registered.')};
  const order = next.orders[result.orderId];
  if (!order || order.quoteId !== input.quoteId || quote.orderId !== result.orderId || next.quoteOrderLinks[input.quoteId] !== result.orderId) return {error: failed('POSTCONDITION_FAILED')};
  if (result.reused && (snapshot.quotes[input.quoteId].orderId !== result.orderId || !isDeepStrictEqual(next.quotes, snapshot.quotes) || !isDeepStrictEqual(next.orders, snapshot.orders) || !isDeepStrictEqual(next.quoteOrderLinks, snapshot.quoteOrderLinks) || next.sequence !== snapshot.sequence || !isDeepStrictEqual(next.businessEvents, snapshot.businessEvents))) return {error: failed('POSTCONDITION_FAILED')};
  next.revision = snapshot.revision + 1;
  return {next, result};
}

/** Only callers holding trusted in-process services can invoke this boundary. */
export async function executeCommand(request, trustedContext, services) {
  const invalid = validateConvertRequest(request);
  if (invalid.length) return {status: 'blocked', diagnostics: invalid};
  // Capture caller-owned data before a queued transaction can observe mutation.
  const input = structuredClone(request.input);
  const commandId = request.commandId;
  const actor = trustedContext?.actor ? structuredClone(trustedContext.actor) : null;
  if (!actor || !id(actor.id) || !(Array.isArray(actor.roles) || actor.roles instanceof Set)) return blocked('DATA_UNAVAILABLE', 'A trusted actor and role collection are required.');
  return services.store.enqueue(async () => {
    const contract = services.getContract(commandId);
    if (!contract) return blocked('CONTRACT_MISSING', 'No executable contract is registered.');
    const context = services.getEligibilityContext();
    const eligibility = checkExecutionEligibility(contract, context);
    if (!eligibility.eligible) return {status: 'blocked', diagnostics: eligibility.diagnostics};
    if (contract.effectCapabilityIds.some(capabilityId => !supportedEffectCapabilities.has(capabilityId))) return blocked('UNSUPPORTED_CAPABILITY', 'A required effect is unsupported by quotation-effects/1.');
    const bundle = context.registry.bundles.get(contract.manifest.bundleHash);
    const repeatPolicy = bundle?.domain?.symbols?.find(symbol => symbol.kind === 'command' && symbol.id === commandId)?.repeatPolicy;
    if (!['reject-repeat', 'return-existing'].includes(repeatPolicy) || services.repeatPolicy !== repeatPolicy) return blocked('CONTRACT_STALE', 'The fixture repeat policy differs from the adopted command policy.');
    const snapshot = services.store.snapshot();
    const previous = snapshot.requestLedger[requestLedgerKey(actor.id, commandId, input.requestId)];
    if (previous && previous.quoteId !== input.quoteId) return blocked('INPUT_INVALID', 'The request identity already belongs to a different quote.');
    const guard = guardResult(contract, bundle, snapshot, input, actor);
    if (guard) return guard;
    if (previous) {
      if (previous.contractHash !== contract.manifest.contractHash || !isDeepStrictEqual(previous.scopeRef, contract.manifest.scopeRef) || !isDeepStrictEqual(previous.baselineRef, contract.manifest.adoptionBaselineRef)) return blocked('CONTRACT_STALE', 'The request ledger belongs to a different contract, scope or baseline.');
      return {status: 'succeeded', result: structuredClone(previous.result), revision: snapshot.revision};
    }
    if (input.expectedRevision !== snapshot.revision) return blocked('REVISION_CONFLICT', 'Read the current revision before submitting this command.');
    const executionId = `exec.${randomUUID()}`;
    let prepared;
    try {
      if (services.faults?.prepare) await services.faults.prepare();
      prepared = await services.handler({snapshot: structuredClone(snapshot), input: structuredClone(input), actor: structuredClone(actor), contract: structuredClone(contract), repeatPolicy: services.repeatPolicy, executionId});
    } catch { return failed('HANDLER_FAILED'); }
    if (prepared?.status === 'denied') return structuredClone(prepared);
    let applied;
    try { applied = prepareEffects(prepared, snapshot, input, actor, contract, executionId, context.registry.capabilities); }
    catch { return failed('POSTCONDITION_FAILED'); }
    if (applied.error) return applied.error;
    if (services.faults?.revisionConflict) return blocked('REVISION_CONFLICT', 'The commit revision changed.');
    try {
      if (services.faults?.beforeCommit) await services.faults.beforeCommit();
      if (!services.store.commit(applied.next, snapshot.revision)) return blocked('REVISION_CONFLICT', 'The commit revision changed.');
    } catch { return failed('COMMIT_FAILED'); }
    return {status: 'succeeded', result: structuredClone(applied.result), revision: applied.next.revision};
  });
}
