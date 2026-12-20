import {buildLocalRepairMessagesV5, buildLocalRepairCorrectionMessagesV5}
  from './local-repair-structural-contracts.mjs';
import {decodeLocalRepairContextTransport, LOCAL_REPAIR_CONTEXT_TRANSPORT_INSTRUCTION,
  LOCAL_REPAIR_CONTEXT_TRANSPORT_LIMITS} from './local-repair-context-transport.mjs';

// Planning keeps the exact selected V5 contract; only local repair packets use
// the explicitly identified transport envelope.
export {buildLocalRepairPlanMessagesV5 as buildLocalRepairPlanMessagesV6} from './local-repair-structural-contracts.mjs';
export const LOCAL_REPAIR_TRANSPORT_PROMPT_VERSION = 'aisep-requirements-local-repair-transport-prompt/1';
export const LOCAL_REPAIR_TRANSPORT_LIMITS = Object.freeze({messageChars: LOCAL_REPAIR_CONTEXT_TRANSPORT_LIMITS.maxMessagesChars});

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, required, optional = []) => plain(value)
  && required.every(key => Object.hasOwn(value, key))
  && Reflect.ownKeys(value).every(key => required.includes(key) || optional.includes(key));
function reject(message, budget = false) {
  const code = budget ? 'AGENTS_LOCAL_REPAIR_TRANSPORT_BUDGET_EXCEEDED' : 'AGENTS_LOCAL_REPAIR_TRANSPORT_INVALID';
  throw Object.assign(new Error(message), {code, diagnostics: [{code, path: '/transport', message}]});
}
function checkedBinding({packet, wire, manifest, limits}) {
  if (limits !== undefined && (!plain(limits)
    || Reflect.ownKeys(limits).some(key => !Object.hasOwn(LOCAL_REPAIR_CONTEXT_TRANSPORT_LIMITS, key)))) {
    reject('Transport limits accept only the four explicit character budgets.');
  }
  const initial = buildLocalRepairMessagesV5({packet});
  const restored = decodeLocalRepairContextTransport({wire, manifest, ...(limits === undefined ? {} : {limits})});
  if (wire.originalPacketHash !== packet.packetHash || manifest.originalPacketHash !== packet.packetHash
    || JSON.stringify(restored) !== JSON.stringify(packet)) {
    reject('The trusted transport binding must reconstruct the exact original coordinator packet.');
  }
  return initial;
}
function immutableMessages(messages, limits) {
  if (JSON.stringify(messages).length > (limits?.maxMessagesChars ?? LOCAL_REPAIR_TRANSPORT_LIMITS.messageChars)) {
    reject('The complete guided transport messages exceed their budget; no packet, failed output or diagnostic was truncated.', true);
  }
  return Object.freeze(messages.map(message => Object.freeze({...message})));
}
function initialMessages(initial, wire) {
  return [{role: 'system', content: initial[0].content + LOCAL_REPAIR_CONTEXT_TRANSPORT_INSTRUCTION},
    {role: 'user', content: JSON.stringify(wire)}];
}

/** Keep the original packet/manifest local while sending the exact V5-plus-codec pair. */
export function buildLocalRepairMessagesV6(args) {
  if (!closed(args, ['packet', 'wire', 'manifest'], ['limits'])) {
    reject('Transport messages accept only the original packet, coordinator wire/manifest and optional limits.');
  }
  const original = checkedBinding(args);
  return immutableMessages(initialMessages(original, args.wire), args.limits);
}

/** Preserve the exact encoded initial prefix and unchanged V5 failure-evidence tail. */
export function buildLocalRepairCorrectionMessagesV6(args) {
  if (!closed(args, ['packet', 'wire', 'manifest', 'failedContent', 'diagnostics'], ['limits'])) {
    reject('A transport correction accepts only its original binding, failed raw output, machine diagnostics and optional limits.');
  }
  const original = checkedBinding(args);
  const correction = buildLocalRepairCorrectionMessagesV5({packet: args.packet,
    failedContent: args.failedContent, diagnostics: args.diagnostics});
  if (JSON.stringify(correction.slice(0, 2)) !== JSON.stringify(original)) {
    reject('The V5 correction prefix differs from its original guided initial messages.');
  }
  return immutableMessages([...initialMessages(original, args.wire), ...correction.slice(2)], args.limits);
}
