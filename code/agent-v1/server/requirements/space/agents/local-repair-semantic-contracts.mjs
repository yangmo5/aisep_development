import {buildLocalRepairMessagesV2} from './local-repair-contracts-v2.mjs';
import {buildLocalRepairCorrectionMessages, LOCAL_REPAIR_CORRECTION_LIMITS} from './local-repair-correction-contracts.mjs';

export const LOCAL_REPAIR_SEMANTIC_PROMPT_VERSION = 'aisep-requirements-local-repair-native-semantics-prompt/1';
export const LOCAL_REPAIR_SEMANTIC_LIMITS = Object.freeze({messageChars: LOCAL_REPAIR_CORRECTION_LIMITS.messageChars});

// Runtime facts only. This is neither a case-specific repair nor another source
// of business requirements, observed records, permissions or accepted decisions.
export const LOCAL_REPAIR_SEMANTIC_GUIDANCE = '\nNative optional-data semantics v4: '
  + 'A rule or policy declaration specifies a condition; it does not establish that a required event occurred or a corresponding current record exists. '
  + 'Establish observed facts from explicit source-authorized current state. Preserve the distinction between requirements, proposed rules and observed data; diagnostics add no new business policy. '
  + 'Draft and/or compile to native all/any, which eagerly evaluate every operand and propagate diagnostic failures. '
  + 'A false existence operand in and, or a true operand in or, does not protect a partial read in another operand. '
  + 'Collection some/every/filter evaluate their predicates for every visited row rather than stopping at the first decisive boolean; keep each predicate defined for every such row. '
  + 'On an empty known collection, some is false, every is true, count is zero and filter is empty. Every alone therefore proves no existence. '
  + 'only requires exactly one item and emits CARDINALITY_MISMATCH for zero or multiple items. '
  + 'readByKey is shorthand for a filtered only followed by a field get: it requires exactly one matching row and returns that field scalar, not a record. '
  + 'hasKey checks some matching row; it does not establish uniqueness and does not make a neighboring readByKey safe in an eager conjunction. '
  + 'Native if evaluates its condition and only the selected branch at runtime; both branches must still be statically valid and type compatible. '
  + 'When a source-authorized condition needs a scalar from a genuinely unique match, test matching count equal to one and place the partial read only in the selected if branch. '
  + 'Give the zero-match and multiple-match paths explicit, defined boolean results consistent with the source; when the required precondition is not established, the guard must yield known false rather than a cardinality exception. '
  + 'When the source permits multiple records and requires an existential or universal condition, use total collection predicates instead of inventing uniqueness. '
  + 'An otherwise valid false guard can produce GUARD_DENIED; an evaluation diagnostic produces blocked DATA_UNAVAILABLE, not an ordinary supported refusal. '
  + 'Keep refusal guards and applicable notice expressions defined when optional data is absent. Do not fabricate a record, successful evidence or a default that satisfies an unmet obligation. '
  + 'Use only registered native operators with their exact operand shapes. There is no coalesce, optional chaining, try/catch or trim operator in this repair language. '
  + 'Do not invent normalization, vocabulary, cardinality, permissions or business restrictions from these runtime facts. '
  + 'All original source, ownership, hash, context, no-change/needs-context alternatives, compatibility and native validation contracts remain unchanged.\n';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, keys) => plain(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
function reject(message, budget = false) {
  const code = budget ? 'AGENTS_LOCAL_REPAIR_SEMANTIC_BUDGET_EXCEEDED' : 'AGENTS_LOCAL_REPAIR_SEMANTIC_INVALID';
  throw Object.assign(new Error(message), {code, diagnostics: [{code, path: '/semanticGuidance', message}]});
}
function immutableMessages(messages) {
  if (JSON.stringify(messages).length > LOCAL_REPAIR_SEMANTIC_LIMITS.messageChars) {
    reject('The complete semantic-guidance messages exceed their fixed budget; no packet, output or diagnostic was truncated.', true);
  }
  return Object.freeze(messages.map(message => Object.freeze({...message})));
}

/** Add fixed native runtime guidance without changing the frozen v2 packet. */
export function buildLocalRepairMessagesV4(args) {
  if (!closed(args, ['packet'])) reject('Semantic repair messages accept only the original bound packet.');
  const messages = buildLocalRepairMessagesV2(args);
  return immutableMessages([{role: 'system', content: messages[0].content + LOCAL_REPAIR_SEMANTIC_GUIDANCE}, messages[1]]);
}

/** Preserve the complete frozen correction feedback, including its authority. */
export function buildLocalRepairCorrectionMessagesV4(args) {
  if (!closed(args, ['packet', 'failedContent', 'diagnostics'])) {
    reject('A semantic correction accepts only its original packet, failed raw output and machine diagnostics.');
  }
  const frozen = buildLocalRepairCorrectionMessages(args);
  const initial = buildLocalRepairMessagesV4({packet: args.packet});
  return immutableMessages([...initial, ...frozen.slice(2)]);
}
