import {buildLocalRepairPlanMessages} from './local-repair-contracts.mjs';
import {buildLocalRepairMessagesV4} from './local-repair-semantic-contracts.mjs';
import {buildLocalRepairCorrectionMessages, LOCAL_REPAIR_CORRECTION_LIMITS}
  from './local-repair-correction-contracts.mjs';

export const LOCAL_REPAIR_STRUCTURAL_PROMPT_VERSION = 'aisep-requirements-local-repair-structural-prompt/1';
export const LOCAL_REPAIR_STRUCTURAL_LIMITS = Object.freeze({messageChars: LOCAL_REPAIR_CORRECTION_LIMITS.messageChars});

// These are deterministic format facts, not a target decomposition or business
// repair. The original validators remain the sole schema/ownership authority.
export const LOCAL_REPAIR_PLAN_STRUCTURAL_GUIDANCE = '\nPlanner structural contract v5: '
  + 'The root has exactly the single key jobs. Each job has exactly these six keys: id, title, editableObjectIds, allowedNewQueryIds, findingIndexes, dependsOn. '
  + 'id is a unique safe native ID. title is a nonempty English responsibility label of at most 120 characters, including spaces; shorten the label before returning it. '
  + 'editableObjectIds contains 0..32 unique IDs from the supplied edit allowance. '
  + 'allowedNewQueryIds contains 0..4 unique IDs from the supplied new-query allowance. '
  + 'findingIndexes contains 1..64 unique zero-based integer indexes into the supplied findings array, each within that array. '
  + 'dependsOn contains 0..2 unique IDs of other declared jobs; no self-reference or unknown job is valid. '
  + 'Every job must own at least one editableObjectId or allowedNewQueryId; an evidence-only job has no write authority and is invalid. '
  + 'Every supplied editable object and authorized new query has exactly one owner across all jobs, with no omissions, duplicates or extra allowances. '
  + 'An action body is owned as a whole; individual field reads or effects do not create another object allowance. '
  + 'Cover every supplied finding index. Every owner of an explicitly affected editable object must receive that finding index. '
  + 'A new-query owner must receive every finding authorizing its query ID. The same finding may therefore appear in several jobs. '
  + 'The dependency graph must be a DAG: declared and deterministically derived entity-state dependencies together must be acyclic. '
  + 'The validator derives a dependency on another editable entity owner when a job owns an action on that entity or an object referencing its fields. '
  + 'A new-query owner also depends on every editable entity owner because its future source field is not yet known. '
  + 'A job does not depend on itself when it also owns the entity. Group coupled responsibilities if the combined dependencies would cycle. '
  + 'These bounds do not supply a repair, resolve findings, add business policy or permit changes to the original user packet.\n';

export const LOCAL_REPAIR_FLAT_REFERENCE_GUIDANCE = '\nFlat reference structural contract v5: '
  + 'Expression references name declared node IDs in the same patch nodes array. A state-field declaration ID and an action-input declaration ID are not automatically expression node IDs. '
  + 'To read a state field, declare a node with op:"field" and put the exact declared field ID in fieldId; use that node\'s id as the operand. '
  + 'To read an action input, declare a node with op:"input" and put the exact declared input ID in inputFieldId; use that node\'s id as the operand. '
  + 'A non-null action guard and each effect expr reference a declared node ID; the existing native null-guard alternative remains valid. The shallow operands left, right, arg, condition, then, else, record, from, where and nonliteral value also reference declared node IDs. '
  + 'Every args entry and every value in a key or fields map is a declared node ID, never an inline native expression or a bare field/input declaration reference. '
  + 'The keys of key and fields maps are element-field IDs. fieldId on get/readByKey, effect target fieldId, inputFieldId on input, and fieldId on field are declaration references; they are not operand node references. '
  + 'Literal value is the typed scalar required by its literal node. as and var name are lexical binding names, not node references. '
  + 'Keep declaration IDs, node IDs, element-field IDs and binding names in their respective positions; one namespace does not grant a declaration in another. '
  + 'References may point forward or reuse declared nodes. Every referenced ID must be present, every node must be reachable from an action guard or effect, and the node graph must have no cycles. '
  + 'Reused nodes still count for every expanded occurrence under the existing depth and expansion limits. '
  + 'The program performs no automatic declaration-to-node mapping, node insertion, renaming or JSON salvage. An undeclared operand is rejected as submitted. '
  + 'Return a complete closed response using the unchanged packet, ownership and baseDraftHash; these format facts add no business policy, evidence or permission. '
  + 'The retained native optional-data semantics still apply, including eager all/any and lazy if; reference syntax does not make a partial read safe.\n';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, required, optional = []) => plain(value)
  && required.every(key => Object.hasOwn(value, key))
  && Reflect.ownKeys(value).every(key => required.includes(key) || optional.includes(key));

function reject(message, budget = false) {
  const code = budget ? 'AGENTS_LOCAL_REPAIR_STRUCTURAL_BUDGET_EXCEEDED' : 'AGENTS_LOCAL_REPAIR_STRUCTURAL_INVALID';
  throw Object.assign(new Error(message), {code, diagnostics: [{code, path: '/structuralGuidance', message}]});
}

function immutableMessages(messages) {
  if (JSON.stringify(messages).length > LOCAL_REPAIR_STRUCTURAL_LIMITS.messageChars) {
    reject('The complete structural-guidance messages exceed their fixed budget; no packet, output or diagnostic was truncated.', true);
  }
  return Object.freeze(messages.map(message => Object.freeze({...message})));
}

/** Add exact planner bounds without changing the frozen source/inventory packet. */
export function buildLocalRepairPlanMessagesV5(args) {
  if (!closed(args, ['input'], ['maxJobs'])) reject('Structural planner messages accept only the original input and optional bounded maxJobs.');
  const {input, maxJobs = 3} = args;
  if (!Number.isSafeInteger(maxJobs) || maxJobs < 2 || maxJobs > 3) reject('The planner job bound must be the integer 2 or 3.');
  const messages = buildLocalRepairPlanMessages({input});
  return immutableMessages([{role: 'system', content: messages[0].content + LOCAL_REPAIR_PLAN_STRUCTURAL_GUIDANCE
    + `For this request return 2..${maxJobs} jobs; maxJobs is ${maxJobs}.\n`}, messages[1]]);
}

/** Keep the exact v4 semantics and v2 user packet; append only reference syntax. */
export function buildLocalRepairMessagesV5(args) {
  if (!closed(args, ['packet'])) reject('Structural repair messages accept only the original bound packet.');
  const messages = buildLocalRepairMessagesV4(args);
  return immutableMessages([{role: 'system', content: messages[0].content + LOCAL_REPAIR_FLAT_REFERENCE_GUIDANCE}, messages[1]]);
}

/** The unchanged v3 failure evidence follows the exact new initial prefix. */
export function buildLocalRepairCorrectionMessagesV5(args) {
  if (!closed(args, ['packet', 'failedContent', 'diagnostics'])) {
    reject('A structural correction accepts only its original packet, failed raw output and machine diagnostics.');
  }
  const frozen = buildLocalRepairCorrectionMessages(args);
  const initial = buildLocalRepairMessagesV5({packet: args.packet});
  return immutableMessages([...initial, ...frozen.slice(2)]);
}
