import {executeCommand} from '../commands.mjs';
import {createFixtureStore} from './fixture-store.mjs';
import {prepareQuotationConversion} from './quotation-handler.mjs';

/** Trusted fixture setup remains exclusively in-process. No caller can reach the store. */
export function createFixtureRuntime(fixture, options = {}) {
  const store = createFixtureStore(fixture.seed);
  const actors = new Map(Object.values(fixture.actors).map(actor => [actor.id, structuredClone(actor)]));
  const services = {
    store,
    getContract(commandId) {
      const contracts = Array.isArray(fixture.contracts) ? fixture.contracts : fixture.contracts.commandContracts;
      return contracts.find(contract => contract.manifest.commandId === commandId);
    },
    getEligibilityContext: () => ({baseline: fixture.baseline, currentScope: fixture.scope, decisionStore: fixture.decisionStore, registry: fixture.registry}),
    handler: options.handler ?? prepareQuotationConversion,
    repeatPolicy: fixture.repeatPolicy ?? fixture.actorPolicy?.repeatPolicy,
    faults: options.faults,
  };
  function resolveActor(actor) {
    const actorId = typeof actor === 'string' ? actor : actor?.id;
    const trusted = actors.get(actorId);
    return trusted ? structuredClone(trusted) : null;
  }
  const allowed = (record, actor) => record && actor && record.ownerId === actor.id;
  return Object.freeze({
    execute(request, actor) { return executeCommand(request, {actor: resolveActor(actor)}, services); },
    snapshot: () => store.snapshot(),
    resolveActor,
    initialQuoteIds: () => Object.keys(store.snapshot().quotes),
    queryQuote(quoteId, actor) {
      const quote = store.snapshot().quotes[quoteId];
      return allowed(quote, resolveActor(actor)) ? quote : null;
    },
    queryOrder(orderId, actor) {
      const order = store.snapshot().orders[orderId];
      return allowed(order, resolveActor(actor)) ? order : null;
    },
    revision: () => store.snapshot().revision,
  });
}
