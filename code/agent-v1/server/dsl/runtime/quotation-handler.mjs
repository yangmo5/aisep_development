import {hash} from '../hash.mjs';

export const quotationHandlerMetadata = Object.freeze({id: 'quotation.convert.handler', version: '1'});

/** Prepare effects only; eligibility and all business guards belong to the dispatcher. */
export function prepareQuotationConversion({snapshot, input, actor, contract, repeatPolicy, executionId}) {
  const quote = snapshot.quotes[input.quoteId];
  const reused = quote.orderId !== null;
  if (reused && repeatPolicy === 'reject-repeat') {
    return {status: 'denied', reasons: [{ruleId: 'repeat-policy', reasonCode: 'ALREADY_CONVERTED'}]};
  }
  if (!['reject-repeat', 'return-existing'].includes(repeatPolicy)) throw new Error('INVALID_REPEAT_POLICY');
  const orderId = reused ? quote.orderId : `order.${executionId}`;
  const result = {orderId, quoteId: input.quoteId, reused};
  const effects = reused ? [] : [
    {kind: 'createOrder', order: {id: orderId, quoteId: quote.id, ownerId: quote.ownerId, number: `SO-${String(snapshot.sequence + 1).padStart(6, '0')}`, status: 'created'}},
    {kind: 'linkQuoteOrder', quoteId: quote.id, orderId, nextQuoteVersion: quote.version + 1},
    {kind: 'incrementSequence', before: snapshot.sequence, after: snapshot.sequence + 1},
    {kind: 'appendBusinessEvent', event: {id: `event.${executionId}`, type: 'quote.converted', quoteId: quote.id, orderId, actorId: actor.id}},
  ];
  effects.push({kind: 'registerRequest', entry: {
    actorId: actor.id, commandId: contract.manifest.commandId, requestId: input.requestId,
    quoteId: input.quoteId, inputHash: hash(input), contractHash: contract.manifest.contractHash,
    scopeRef: structuredClone(contract.manifest.scopeRef), baselineRef: structuredClone(contract.manifest.adoptionBaselineRef),
    executionId, result,
  }});
  return {contractHash: contract.manifest.contractHash, snapshotRevision: snapshot.revision, inputHash: hash(input), effects, successResult: result};
}
