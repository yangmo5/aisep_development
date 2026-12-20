import {createHash} from 'node:crypto';
import {canonicalHash} from '../../identity-core.mjs';
import {isSafeSpaceId} from '../schema.mjs';
import {buildLocalRepairMessagesV2} from './local-repair-contracts-v2.mjs';

export const LOCAL_REPAIR_CONTEXT_TRANSPORT_SCHEMA = 'aisep-requirements-local-context-transport/1';
export const LOCAL_REPAIR_CONTEXT_MANIFEST_SCHEMA = 'aisep-requirements-local-context-manifest/1';
export const LOCAL_REPAIR_CONTEXT_TRANSPORT_LIMITS = Object.freeze({maxWireChars: 262144, maxManifestChars: 262144,
  maxPacketChars: 262144, maxMessagesChars: 262144});
export const LOCAL_REPAIR_CONTEXT_TRANSPORT_INSTRUCTION = '\nTransport codec experiment v1: the user message is a hashed transport envelope, not an ordinary v2 packet. '
  + 'Its payload preserves the original runtime declarations, ownership, findings, alternatives, actual handoffs and compatibility. '
  + 'Full original source text remains at payload.source.text. Each payload.source.clauses entry is exactly index,start,end; '
  + 'read its exact text as source.text.slice(start,end), using zero-based UTF-16 offsets and an exclusive end. '
  + 'All original clauses are present in order; no source text is dropped or summarized. '
  + 'Duplicated proposed context.shared.clauses annotations stay only in the coordinator manifest and grant no business authority. '
  + 'originalPacketHash binds the reconstructed v2 packet; transportHash covers this wire envelope without its own hash property. '
  + 'The original packet hash does not validate the compressed wire form. Return the original response alternative for payload.baseDraftHash '
  + 'and the unchanged owned scope; this codec grants no new permission, accepted policy, finding resolution or approval.\n';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, required, optional = []) => plain(value) && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const chars = value => JSON.stringify(value).length;
const same = (left, right) => canonicalHash(left) === canonicalHash(right);
function reject(message, budget = false) {
  const code = budget ? 'AGENTS_LOCAL_REPAIR_TRANSPORT_BUDGET_EXCEEDED' : 'AGENTS_LOCAL_REPAIR_TRANSPORT_INVALID';
  throw Object.assign(new Error(message), {code, diagnostics: [{code, path: '/transport', message}]});
}
function checked(operation) {
  try {return operation();} catch (error) {
    if (typeof error?.code === 'string' && error.code.startsWith('AGENTS_')) throw error;
    reject('Transport data must contain only complete canonical JSON values.');
  }
}
function immutable(value) {
  const copy = structuredClone(value);
  const freeze = item => {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) {Object.values(item).forEach(freeze); Object.freeze(item);}
    return item;
  };
  return freeze(copy);
}
function limitsOf(limits = {}) {
  if (!closed(limits, [], Object.keys(LOCAL_REPAIR_CONTEXT_TRANSPORT_LIMITS))) reject('Transport limits accept only the four explicit character budgets.');
  const result = {...LOCAL_REPAIR_CONTEXT_TRANSPORT_LIMITS, ...limits};
  for (const [key, value] of Object.entries(result)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > LOCAL_REPAIR_CONTEXT_TRANSPORT_LIMITS[key]) {
      reject('Transport character budgets must be positive safe integers within the fixed ceilings.');
    }
  }
  return result;
}
function budget(value, limit, label) {
  canonicalHash(value);
  if (chars(value) > limit) reject(`The complete ${label} exceeds its character budget; no data was truncated.`, true);
}
function ownHash(value, key) {
  const {[key]: digest, ...body} = value;
  if (!hash(digest) || canonicalHash(body) !== digest) reject(`The ${key} binding differs from the complete canonical object.`);
}
function sourceClauses(source, hasText) {
  if (!closed(source, ['text', 'clauses', 'sourceIds']) || typeof source.text !== 'string' || !source.text.trim()
    || !Array.isArray(source.clauses) || source.clauses.length === 0 || !Array.isArray(source.sourceIds)
    || source.sourceIds.length === 0 || source.sourceIds.some(id => !isSafeSpaceId(id))
    || new Set(source.sourceIds).size !== source.sourceIds.length) reject('The complete source envelope and original source IDs must be retained.');
  let endOfPrevious = 0;
  const clauses = source.clauses.map((clause, index) => {
    if (!closed(clause, hasText ? ['index', 'text', 'start', 'end'] : ['index', 'start', 'end'])
      || clause.index !== index || !Number.isSafeInteger(clause.start) || !Number.isSafeInteger(clause.end)
      || clause.start < endOfPrevious || clause.end <= clause.start || clause.end > source.text.length
      || source.text.slice(endOfPrevious, clause.start).trim()) reject('Source clauses require exact ordered nonoverlapping spans with no omitted nonwhitespace.');
    const text = source.text.slice(clause.start, clause.end);
    if (!text.trim() || hasText && clause.text !== text) reject('Every source clause must reconstruct exactly from the unchanged raw source.');
    endOfPrevious = clause.end;
    return {index, text, start: clause.start, end: clause.end};
  });
  if (source.text.slice(endOfPrevious).trim()) reject('Source spans may not omit a trailing source obligation.');
  return clauses;
}
function checkedPacket(packet, config) {
  budget(packet, config.maxPacketChars, 'restored v2 packet');
  buildLocalRepairMessagesV2({packet});
  sourceClauses(packet.source, true);
  if (sha256(packet.source.text) !== packet.sourceHash || !plain(packet.context?.shared)
    || !Array.isArray(packet.context.shared.clauses)) reject('Source identity and original proposed clause annotations must remain bound to the v2 packet.');
}

/** Pure offline encoding. Keep manifest in trusted coordinator state; never send it to a worker. */
export function encodeLocalRepairContextTransport(args) {
  return checked(() => {
    if (!closed(args, ['packet'], ['limits'])) reject('Encoding accepts only an original v2 packet and optional character limits.');
    const {packet} = args, config = limitsOf(args.limits);
    checkedPacket(packet, config);
    const manifestBody = {schema: LOCAL_REPAIR_CONTEXT_MANIFEST_SCHEMA, originalPacketHash: packet.packetHash,
      sourceHash: packet.sourceHash, sourceClausesHash: canonicalHash(packet.source.clauses),
      proposedClausesHash: canonicalHash(packet.context.shared.clauses), proposedClauses: packet.context.shared.clauses,
      sharedKeyOrder: Object.keys(packet.context.shared)};
    const manifest = {...manifestBody, manifestHash: canonicalHash(manifestBody)};
    const {packetHash: ignored, ...body} = packet;
    const payload = structuredClone(body);
    payload.source.clauses = packet.source.clauses.map(({index, start, end}) => ({index, start, end}));
    delete payload.context.shared.clauses;
    const wireBody = {schema: LOCAL_REPAIR_CONTEXT_TRANSPORT_SCHEMA, originalPacketHash: packet.packetHash,
      manifestHash: manifest.manifestHash, payload};
    const wire = {...wireBody, transportHash: canonicalHash(wireBody)};
    budget(wire, config.maxWireChars, 'wire envelope');
    budget(manifest, config.maxManifestChars, 'coordinator manifest');
    return immutable({wire, manifest, measurement: {unit: 'JSON.stringify UTF-16 code units',
      originalPacketChars: chars(packet), payloadChars: chars(payload), wireChars: chars(wire), manifestChars: chars(manifest),
      wireEnvelopeOverheadChars: chars(wire) - chars(payload), packetCharacterReduction: chars(packet) - chars(wire)}});
  });
}

/** Reconstruct only against the coordinator-owned original manifest, never a worker-supplied replacement. */
export function decodeLocalRepairContextTransport(args) {
  return checked(() => {
    if (!closed(args, ['wire', 'manifest'], ['limits'])) reject('Decoding accepts only the wire, trusted original manifest and optional character limits.');
    const {wire, manifest} = args, config = limitsOf(args.limits);
    if (!closed(wire, ['schema', 'originalPacketHash', 'manifestHash', 'payload', 'transportHash'])
      || wire.schema !== LOCAL_REPAIR_CONTEXT_TRANSPORT_SCHEMA
      || !closed(manifest, ['schema', 'originalPacketHash', 'sourceHash', 'sourceClausesHash', 'proposedClausesHash',
        'proposedClauses', 'sharedKeyOrder', 'manifestHash']) || manifest.schema !== LOCAL_REPAIR_CONTEXT_MANIFEST_SCHEMA) {
      reject('Transport and coordinator manifest require their exact versioned closed envelopes.');
    }
    budget(wire, config.maxWireChars, 'wire envelope'); budget(manifest, config.maxManifestChars, 'coordinator manifest');
    ownHash(wire, 'transportHash'); ownHash(manifest, 'manifestHash');
    if (!hash(manifest.originalPacketHash) || !hash(manifest.sourceHash) || !hash(manifest.sourceClausesHash)
      || !hash(manifest.proposedClausesHash) || wire.originalPacketHash !== manifest.originalPacketHash
      || wire.manifestHash !== manifest.manifestHash || !Array.isArray(manifest.proposedClauses)
      || !same(manifest.proposedClausesHash, canonicalHash(manifest.proposedClauses))) reject('The wire differs from its trusted original coordinator manifest.');
    const payload = wire.payload;
    if (!plain(payload) || Object.hasOwn(payload, 'packetHash') || !plain(payload.context?.shared)
      || Object.hasOwn(payload.context.shared, 'clauses') || payload.sourceHash !== manifest.sourceHash
      || typeof payload.source?.text !== 'string' || sha256(payload.source.text) !== manifest.sourceHash) {
      reject('The transformed payload may not impersonate a full v2 packet, repeat annotations or change source identity.');
    }
    const clauses = sourceClauses(payload.source, false);
    if (canonicalHash(clauses) !== manifest.sourceClausesHash) reject('The original source-clause catalog differs from the exact reconstructed spans.');
    const keys = manifest.sharedKeyOrder, currentKeys = Object.keys(payload.context.shared);
    if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string') || new Set(keys).size !== keys.length
      || keys.filter(key => key === 'clauses').length !== 1 || keys.length !== currentKeys.length + 1
      || currentKeys.some(key => !keys.includes(key))) reject('The original shared-section inventory must be restored exactly.');
    const packet = structuredClone(payload);
    packet.source.clauses = clauses;
    packet.context.shared = Object.fromEntries(keys.map(key => [key, key === 'clauses' ? manifest.proposedClauses : packet.context.shared[key]]));
    packet.packetHash = manifest.originalPacketHash;
    checkedPacket(packet, config);
    return immutable(packet);
  });
}

/** Build and budget offline messages only; no transport, provider or runtime integration is performed. */
export function buildLocalRepairContextTransportMessages(args) {
  return checked(() => {
    const packet = decodeLocalRepairContextTransport(args), config = limitsOf(args.limits);
    const original = buildLocalRepairMessagesV2({packet});
    const messages = [{role: 'system', content: original[0].content + LOCAL_REPAIR_CONTEXT_TRANSPORT_INSTRUCTION},
      {role: 'user', content: JSON.stringify(args.wire)}];
    budget(messages, config.maxMessagesChars, 'transport messages');
    return immutable(messages);
  });
}
