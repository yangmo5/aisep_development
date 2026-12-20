import {createHash} from 'node:crypto';
import {canonicalHash, canonicalize} from '../../../identity-core.mjs';
import {isSafeSpaceId} from '../../schema.mjs';
import {validateDraft, splitInputClauses} from '../../drafting/draft-schema.mjs';
import {checkCanonicalNarrative, isCanonicalEnglish} from '../../drafting/draft-language.mjs';
import {compileDraft} from '../../drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../drafting/draft-gate.mjs';
import {gateCandidate} from '../../incremental-composition/gate.mjs';

const SCHEMA = 'aisep-requirements-session/1';
const PATCH_SCHEMA = 'aisep-requirements-session-patch/1';
const HASH = /^[0-9a-f]{64}$/;
const MAX_OPERATIONS = 64;
const MAX_REVISIONS = 200;
const MAX_KNOWLEDGE = 32;
const MAX_JSON_CHARS = 1_000_000;
const MAX_PATCH_CHARS = 160_000;
const SECTIONS = Object.freeze(['entities', 'fields', 'roles', 'actions', 'queries', 'invariants', 'capabilities', 'qualities']);
// These are write-authorization keys, not another draft schema. All complete
// values still pass the owning native draft validator, compiler and admission.
const PROPERTIES = Object.freeze({
  entities: ['name', 'odooModel', 'fields'],
  fields: ['type', 'name', 'unit', 'default', 'minimum', 'sourceIds', 'element'],
  roles: ['name', 'odooGroups', 'userType', 'privilege', 'recordRules'],
  actions: ['entityId', 'inputFields', 'effects', 'name', 'allowedRoles', 'guard', 'notices'],
  queries: ['sourceFieldId', 'name', 'allowedRoles', 'orderByFieldId', 'businessKey'],
  invariants: ['condition', 'text', 'kind', 'axisId', 'configConditionId', 'violationPolicy', 'sourceIds'],
  capabilities: ['kind', 'targetId', 'fact', 'audience'],
  qualities: ['text', 'target', 'condition', 'verification', 'validationStage', 'sourceIds'],
});
const DECISION_KEYS = ['id', 'kind', 'text', 'rationale', 'objectIds', 'sourceClauseIndexes', 'knowledgeIds'];
const FEEDBACK_CHOICE_RATIONALE = 'Selected by the exact user feedback for this revision.';
const ADMISSION_BUDGETS = Object.freeze({maxCandidates: 4096, maxMaterializations: 4096,
  maxClosureChecks: 1_000_000, maxTrajectorySteps: 65_536});
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const closed = (value, required, optional = []) => plain(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const text = (value, maximum = 4000) => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
const list = (value, maximum, minimum = 0) => Array.isArray(value) && value.length >= minimum && value.length <= maximum;
const unique = values => new Set(values).size === values.length;
const same = (left, right) => left === undefined || right === undefined ? left === right : canonicalHash(left) === canonicalHash(right);
const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex');
const decisionContentHash = decision => {
  const {status, supersededBy, ...content} = decision;
  return canonicalHash(content);
};
const keyOf = item => `${item.section}:${item.parentId ?? ''}:${item.id}`;
const fail = (code, message, path = '', diagnostics = null) => {
  throw Object.assign(new Error(message), {code, diagnostics: structuredClone(diagnostics?.length ? diagnostics : [{code, path, message}])});
};
function jsonClone(value, code, maximum = MAX_JSON_CHARS) {
  let serialized;
  try {serialized = canonicalize(value);} catch (error) {
    fail(code, 'The contract accepts complete plain JSON values only.', '', [{code, path: '', message: error.message}]);
  }
  if (serialized.length > maximum) fail(code, `The complete JSON value exceeds ${maximum} characters.`);
  return structuredClone(value);
}
function timestamp(value) {
  const result = value ?? new Date().toISOString();
  if (typeof result !== 'string' || !Number.isFinite(Date.parse(result)) || new Date(result).toISOString() !== result) {
    fail('SESSION_TIME_INVALID', 'now must be an exact UTC ISO timestamp.');
  }
  return result;
}
function nativeFailure(diagnostics, message) {
  fail(diagnostics[0]?.code ?? 'SESSION_NATIVE_INVALID', message, '', diagnostics);
}
function compileNative(draft, createdAt) {
  const checked = validateDraft(draft, {inputText: draft.inputText, requireProposedAssignment: true});
  if (!checked.valid) nativeFailure(checked.diagnostics, 'The native draft failed validation.');
  const language = checkCanonicalNarrative(draft);
  if (language.length) nativeFailure(language, 'The draft must preserve source meaning with canonical English narrative.');
  const compiled = compileDraft(draft, {now: createdAt});
  if (!compiled.space || compiled.diagnostics.length) nativeFailure(compiled.diagnostics, 'The native draft failed compilation.');
  const gate = validateCompiledSpace(compiled.space);
  if (!gate.ok) nativeFailure(gate.diagnostics, 'The compiled native Space failed its gate.');
  try {
    gateCandidate(compiled.space, {budgets: ADMISSION_BUDGETS, previousQueryIds: new Set(),
      previousConstraintIds: new Set(), sharedFields: new Set()});
  } catch (error) {
    const diagnostic = error.composition?.diagnostic;
    const diagnostics = diagnostic?.diagnostics?.length ? diagnostic.diagnostics : diagnostic ? [diagnostic]
      : error.diagnostics?.length ? error.diagnostics : [{code: error.code ?? 'SESSION_NATIVE_INVALID', path: '', message: error.message}];
    nativeFailure(diagnostics, 'The compiled native Space failed complete admission.');
  }
  return compiled.space;
}
function declarations(draft) {
  const result = [];
  for (const section of SECTIONS) {
    if (section === 'fields') continue;
    for (const value of draft[section] ?? []) {
      const projected = structuredClone(value);
      if (section === 'entities') delete projected.fields;
      result.push({section, id: value.id, value: projected});
      if (section === 'entities') for (const field of Array.isArray(value.fields) ? value.fields : []) {
        result.push({section: 'fields', id: field.id, parentId: value.id, value: structuredClone(field)});
      }
    }
  }
  // Native choice declarations participate in hashes and history, but are not
  // ordinary writable sections. Only the closed choices protocol selects them.
  for (const hole of draft.holes ?? []) result.push({section: 'choices', id: hole.id, value: structuredClone(hole)});
  return result;
}
function target(draft, descriptor) {
  return descriptor.section === 'fields'
    ? draft.entities.find(entity => entity.id === descriptor.parentId)?.fields.find(field => field.id === descriptor.id)
    : draft[descriptor.section]?.find(item => item.id === descriptor.id);
}
function idsInDraft(draft) {
  const ids = new Set();
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.id === 'string') ids.add(value.id);
    for (const child of Object.values(value)) visit(child);
  };
  visit(draft);
  return ids;
}

/** Coordinator preflight helper: exact source bodies, checked hashes, no writes. */
export function validateKnowledgeRecords(records) {
  const values = jsonClone(records, 'SESSION_KNOWLEDGE_INVALID', MAX_PATCH_CHARS);
  if (!list(values, MAX_KNOWLEDGE)) fail('SESSION_KNOWLEDGE_INVALID', `Knowledge requires at most ${MAX_KNOWLEDGE} pinned records.`);
  const ids = new Set();
  for (const [index, item] of values.entries()) {
    if (!closed(item, ['id', 'version', 'text', 'sha256']) || !isSafeSpaceId(item.id) || ids.has(item.id)
      || !text(item.version, 128) || !text(item.text, 20_000) || !HASH.test(item.sha256)
      || sha256(item.text) !== item.sha256) fail('SESSION_KNOWLEDGE_INVALID', 'Each Knowledge record requires a unique ID, version and exact SHA-256-pinned text.', `/${index}`);
    ids.add(item.id);
  }
  return values;
}

/** Applicability metadata is separate from the unchanged pinned record bodies. */
export function validateKnowledgeSelection(result, records) {
  const pinned = validateKnowledgeRecords(records), value = jsonClone(result, 'SESSION_KNOWLEDGE_SELECTION_INVALID', MAX_PATCH_CHARS);
  if (!closed(value, ['selections']) || !list(value.selections, MAX_KNOWLEDGE)) {
    fail('SESSION_KNOWLEDGE_SELECTION_INVALID', 'The advisor returns only a bounded selections array.');
  }
  const byId = new Map(pinned.map(item => [item.id, item])), seen = new Set();
  for (const [index, item] of value.selections.entries()) {
    if (!closed(item, ['id', 'rationale']) || !byId.has(item.id) || seen.has(item.id)
      || !text(item.rationale, 4000) || !isCanonicalEnglish(item.rationale, pinned.map(record => record.text))) {
      fail('SESSION_KNOWLEDGE_SELECTION_INVALID', 'Selections require unique pinned record IDs and English applicability rationales.', `/selections/${index}`);
    }
    seen.add(item.id);
  }
  return {records: value.selections.map(item => structuredClone(byId.get(item.id))), selections: value.selections};
}
function validateDecisions(decisions, {draft, knowledge, stored = false, messages = [], history = []}) {
  if (!list(decisions, 64)) fail('SESSION_DECISION_INVALID', 'Decisions must be a bounded array.');
  const objects = new Set(declarations(draft).map(item => item.id)), records = new Set(knowledge.map(item => item.id));
  const seen = new Set();
  for (const [index, decision] of decisions.entries()) {
    const at = `/decisions/${index}`;
    if (!closed(decision, stored ? [...DECISION_KEYS, 'status'] : DECISION_KEYS, stored ? ['supersededBy', 'choice'] : ['choice'])
      || !isSafeSpaceId(decision.id) || seen.has(decision.id) || decision.kind !== 'ai-selected'
      || !text(decision.text, 2000) || !text(decision.rationale, 4000)
      || !isCanonicalEnglish(decision.text, draft.sources.map(item => item.text))
      || !isCanonicalEnglish(decision.rationale, draft.sources.map(item => item.text))
      || !list(decision.objectIds, 64, 1) || !unique(decision.objectIds) || decision.objectIds.some(id => !objects.has(id))
      || !list(decision.sourceClauseIndexes, 64, 1) || !unique(decision.sourceClauseIndexes)
      || decision.sourceClauseIndexes.some(value => !Number.isSafeInteger(value) || value < 0 || value >= draft.clauses.length)
      || !list(decision.knowledgeIds, MAX_KNOWLEDGE) || !unique(decision.knowledgeIds) || decision.knowledgeIds.some(id => !records.has(id))) {
      fail('SESSION_DECISION_INVALID', 'AI-selected decisions require exact English proposal fields and existing declaration, clause and Knowledge bindings.', at);
    }
    const boundHoles = draft.holes.filter(hole => decision.objectIds.includes(hole.id));
    if (boundHoles.length && !Object.hasOwn(decision, 'choice')) {
      fail('SESSION_CHOICE_REQUIRED', 'Every hole-bound AI decision requires an explicit native choice reference.', `${at}/choice`);
    }
    if (Object.hasOwn(decision, 'choice')) {
      const choice = decision.choice, hole = draft.holes.find(item => item.id === choice?.holeId);
      if (!closed(choice, ['holeId', 'optionId']) || !hole || !hole.options.some(item => item.id === choice.optionId)
        || boundHoles.length !== 1 || boundHoles[0].id !== hole.id
        || decision.status !== 'superseded' && hole.defaultOptionId !== choice.optionId) {
        fail('SESSION_CHOICE_REFERENCE_INVALID', 'A choice requires its exact native hole and raw option ID, bound to the selected default and cited hole declaration.', `${at}/choice`);
      }
      if (decision.status !== 'superseded' && hole.defaultOptionBasis.kind !== 'model_assumption') {
        fail('SESSION_CHOICE_AUTHORITY_INVALID', 'An explicit user-selected native default cannot be represented as an active AI selection.', `${at}/choice`);
      }
    }
    const unlinkedClauseIndexes = decision.sourceClauseIndexes.filter(index => !draft.clauses[index].objectRefs.some(id => decision.objectIds.includes(id)));
    const unlinkedObjectIds = decision.objectIds.filter(id => !decision.sourceClauseIndexes.some(index => draft.clauses[index].objectRefs.includes(id)));
    if (unlinkedClauseIndexes.length || unlinkedObjectIds.length) {
      const code = 'SESSION_DECISION_REFERENCE_INVALID';
      const message = `Each decision binding must be linked by its actual cited source clauses. Decision ${decision.id} has unlinked object IDs ${JSON.stringify(unlinkedObjectIds)} and unlinked source clause indexes ${JSON.stringify(unlinkedClauseIndexes)}.`;
      fail(code, message, at, [{code, path: at, message, decisionId: decision.id,
        sourceClauseIndexes: decision.sourceClauseIndexes, unlinkedObjectIds, unlinkedClauseIndexes}]);
    }
    if (stored) {
      if (decision.status === 'active') {
        if (Object.hasOwn(decision, 'supersededBy')) fail('SESSION_DECISION_INVALID', 'An active decision cannot carry supersession authority.', at);
      } else if (decision.status === 'superseded') {
        const turn = messages.findIndex(message => message.id === decision.supersededBy && message.kind === 'feedback');
        if (turn < 1 || !history[turn - 1]?.changedObjectIds.some(id => decision.objectIds.includes(id))) {
          fail('SESSION_DECISION_INVALID', 'Supersession must cite a feedback turn with an actual related declaration change.', at);
        }
      } else fail('SESSION_DECISION_INVALID', 'Stored decisions require a program-owned active or superseded status.', at);
    }
    seen.add(decision.id);
  }
  return structuredClone(decisions);
}
function validateChoiceLedger(draft, decisions) {
  for (const hole of draft.holes) {
    const active = decisions.filter(item => item.status === 'active' && item.choice?.holeId === hole.id);
    if (active.length > 1) fail('SESSION_CHOICE_DUPLICATE', 'A native choice can have only one active AI choice decision.', `/holes/${hole.id}`);
    if (hole.defaultOptionBasis.kind === 'model_assumption' && active.length !== 1) {
      fail('SESSION_CHOICE_REQUIRED', 'Each selected native model assumption requires exactly one active matching choice decision.', `/holes/${hole.id}`);
    }
  }
}
function validateProvenance(draft, messages, revision, history = []) {
  if (!list(messages, MAX_REVISIONS, 1) || messages.length !== revision) fail('SESSION_SOURCE_INVALID', 'There must be exactly one source message per revision.');
  for (const [index, message] of messages.entries()) {
    if (!closed(message, ['id', 'kind', 'text']) || message.id !== `turn.${index + 1}`
      || message.kind !== (index ? 'feedback' : 'user_stated') || !text(message.text, index ? 4000 : 20_000)) {
      fail('SESSION_SOURCE_INVALID', 'Source messages require exact sequential turn IDs and their original authority kind.', `/messages/${index}`);
    }
  }
  if (draft.inputText !== messages.map(item => item.text).join('\n')) fail('SESSION_SOURCE_INVALID', 'The draft inputText must equal the exact cumulative source messages.');
  if (!list(draft.sources, 8, 1)) fail('SESSION_SOURCE_INVALID', 'Native source records must remain bounded.');
  const feedbackCount = revision - 1, initialCount = draft.sources.length - feedbackCount;
  if (initialCount < 1) fail('SESSION_SOURCE_INVALID', 'The initial user source must be retained.');
  for (const [index, source] of draft.sources.entries()) {
    if (index < initialCount) {
      if (source.kind !== 'user_stated' || !text(source.text, 4000) || !messages[0].text.includes(source.text)
        || /^source\.turn\./.test(source.id ?? '')) {
        fail('SESSION_SOURCE_AUTHORITY_INVALID', 'Initial native sources must quote exact user-stated input; Knowledge remains pinned sidecar reference material.', `/sources/${index}`);
      }
    } else {
      const turn = index - initialCount + 2, message = messages[turn - 1];
      // Native explicit_source requires user_stated. A choice feedback source is
      // an exact human assertion, while the session turn retains feedback kind.
      // Prior choice turns remain authorized even after a later selection.
      const choiceTurn = history[turn - 2]?.choiceChanges?.length > 0;
      if (!closed(source, ['id', 'kind', 'text']) || source.id !== `source.turn.${turn}`
        || source.kind !== (choiceTurn ? 'user_stated' : 'feedback') || source.text !== message.text) {
        fail('SESSION_SOURCE_AUTHORITY_INVALID', 'Each feedback source must retain its exact engine-appended ID, kind and text.', `/sources/${index}`);
      }
    }
  }
  for (const hole of draft.holes ?? []) {
    const basis = hole.defaultOptionBasis;
    const latest = history.findLast(entry => entry.choiceChanges?.some(choice => choice.holeId === hole.id));
    if (latest) {
      const choice = latest.choiceChanges.find(item => item.holeId === hole.id);
      if (hole.defaultOptionId !== choice.optionId || basis?.kind !== 'explicit_source'
        || !same(basis.sourceRefs, [`source.turn.${latest.revision + 1}`])) {
        fail('SESSION_CHOICE_AUTHORITY_INVALID', 'The selected native option and feedback basis must match its latest recorded choice change.', `/holes/${hole.id}/defaultOptionBasis`);
      }
    }
    for (const sourceId of basis?.sourceRefs ?? []) if (/^source\.turn\./.test(sourceId)) {
      const turn = Number(sourceId.slice('source.turn.'.length)), message = messages[turn - 1];
      if (basis.kind !== 'explicit_source' || basis.sourceRefs.length !== 1 || !message || message.kind !== 'feedback'
        || basis.quote !== message.text || basis.rationale !== FEEDBACK_CHOICE_RATIONALE
        || latest?.revision !== turn - 1 || !history[turn - 2]?.choiceChanges?.some(choice => choice.holeId === hole.id && choice.optionId === hole.defaultOptionId)) {
        fail('SESSION_CHOICE_AUTHORITY_INVALID', 'Feedback-selected native default metadata must retain exact program-authored feedback authority.', `/holes/${hole.id}/defaultOptionBasis`);
      }
    }
  }
  const messageClauses = messages.map(message => splitInputClauses(message.text));
  const expected = messageClauses.flatMap(clauses => clauses.map(item => item.text));
  if (!Array.isArray(draft.clauses) || !same(expected, draft.clauses.map(item => item.text))) {
    fail('SESSION_SOURCE_INVALID', 'Source clauses must preserve the complete deterministic message split in order.');
  }
  let clauseOffset = 0;
  for (const [messageIndex, clauses] of messageClauses.entries()) {
    const turnClauses = draft.clauses.slice(clauseOffset, clauseOffset + clauses.length);
    for (const choice of history[messageIndex - 1]?.choiceChanges ?? []) {
      if (!turnClauses.some(clause => Array.isArray(clause.objectRefs) && clause.objectRefs.includes(choice.holeId))) {
        fail('SESSION_CHOICE_REFERENCE_INVALID', 'Each recorded native choice change must remain linked by its exact feedback turn clause slice.', `/clauses/${clauseOffset}`);
      }
    }
    clauseOffset += clauses.length;
  }
}
function validateHistory(history, revision, draft, decisions) {
  if (!list(history, MAX_REVISIONS - 1) || history.length !== revision - 1) fail('SESSION_HISTORY_INVALID', 'History must record each previous revision.');
  const ids = new Set(declarations(draft).map(item => item.id));
  let previousPins = [];
  for (const [index, entry] of history.entries()) {
    if (!closed(entry, ['revision', 'sessionHash', 'draftHash', 'changedObjectIds'], ['choiceChanges', 'decisionPins']) || entry.revision !== index + 1
      || !HASH.test(entry.sessionHash) || !HASH.test(entry.draftHash) || !list(entry.changedObjectIds, 256, 1)
      || !unique(entry.changedObjectIds) || entry.changedObjectIds.some(id => !ids.has(id))) {
      fail('SESSION_HISTORY_INVALID', 'History requires consecutive prior identities and unique changed declaration IDs.', `/history/${index}`);
    }
    if (draft.holes.length || Object.hasOwn(entry, 'choiceChanges') || Object.hasOwn(entry, 'decisionPins')) {
      if (!list(entry.choiceChanges, 8) || !list(entry.decisionPins, 64)
        || !unique(entry.choiceChanges.map(item => item?.holeId)) || !unique(entry.decisionPins.map(item => item?.id))) {
        fail('SESSION_HISTORY_INVALID', 'Choice-enabled history requires bounded unique choice changes and prior decision pins.', `/history/${index}`);
      }
      const changedHoles = draft.holes.filter(hole => entry.changedObjectIds.includes(hole.id));
      if (entry.choiceChanges.length !== changedHoles.length || entry.choiceChanges.some(choice => !closed(choice, ['holeId', 'optionId'])
        || !changedHoles.some(hole => hole.id === choice.holeId && hole.options.some(option => option.id === choice.optionId)))) {
        fail('SESSION_HISTORY_INVALID', 'Each changed native hole requires its exact resulting raw option in history.', `/history/${index}/choiceChanges`);
      }
      for (const pin of entry.decisionPins) {
        const decision = Array.isArray(decisions) && decisions.find(item => item?.id === pin?.id);
        if (!closed(pin, ['id', 'contentHash']) || !isSafeSpaceId(pin.id) || !HASH.test(pin.contentHash)
          || !plain(decision) || decisionContentHash(decision) !== pin.contentHash) {
          fail('SESSION_HISTORY_INVALID', 'Every prior pinned decision must retain its ID and immutable proposal contents.', `/history/${index}/decisionPins`);
        }
      }
      if (previousPins.some(pin => !entry.decisionPins.some(item => same(item, pin)))) {
        fail('SESSION_HISTORY_INVALID', 'Later history must preserve every earlier decision identity and content pin.', `/history/${index}/decisionPins`);
      }
      previousPins = entry.decisionPins;
    }
  }
  // Proposal hashes exclude program-owned status, but the first real related
  // transition fixes supersession authority permanently. Consult history only
  // after every entry and pin has passed structural validation above.
  if (draft.holes.length && Array.isArray(decisions)) for (const decision of decisions) {
    if (!plain(decision) || !Array.isArray(decision.objectIds)) continue;
    if (decision.status === 'superseded') {
      const supersession = history.find(entry => decision.supersededBy === `turn.${entry.revision + 1}`);
      if (!supersession?.decisionPins.some(pin => pin.id === decision.id && pin.contentHash === decisionContentHash(decision))) {
        fail('SESSION_HISTORY_INVALID', 'Every superseded decision requires its matching prior content pin at the claimed supersession turn.', '/decisions');
      }
    }
    const firstPinned = history.findIndex(entry => entry.decisionPins.some(pin => pin.id === decision.id));
    if (firstPinned < 0) continue;
    const firstChanged = history.slice(firstPinned).find(entry => entry.changedObjectIds.some(id => decision.objectIds.includes(id)));
    if (firstChanged && (decision.status !== 'superseded' || decision.supersededBy !== `turn.${firstChanged.revision + 1}`)) {
      fail('SESSION_HISTORY_INVALID', 'A retained decision must preserve its first related supersession turn.', '/decisions');
    }
  }
}

export function createSession({id, draft, decisions = [], knowledge = [], now} = {}) {
  if (!isSafeSpaceId(id)) fail('SESSION_ID_INVALID', 'The session requires a safe stable ID.');
  const value = jsonClone(draft, 'SESSION_DRAFT_INVALID', MAX_PATCH_CHARS), at = timestamp(now);
  const records = validateKnowledgeRecords(knowledge);
  const messages = [{id: 'turn.1', kind: 'user_stated', text: value.inputText}];
  // Native schema errors retain their complete owning diagnostics first.
  const space = compileNative(value, at);
  validateProvenance(value, messages, 1);
  const proposals = validateDecisions(jsonClone(decisions, 'SESSION_DECISION_INVALID', MAX_PATCH_CHARS), {draft: value, knowledge: records});
  validateChoiceLedger(value, proposals.map(item => ({...item, status: 'active'})));
  return {schema: SCHEMA, id, revision: 1, draft: value, space,
    decisions: proposals.map(item => ({...item, status: 'active'})), knowledge: records, messages, history: []};
}

export function validateSession(session) {
  const value = jsonClone(session, 'SESSION_INVALID');
  if (!closed(value, ['schema', 'id', 'revision', 'draft', 'space', 'decisions', 'knowledge', 'messages', 'history'])
    || value.schema !== SCHEMA || !isSafeSpaceId(value.id) || !Number.isSafeInteger(value.revision)
    || value.revision < 1 || value.revision > MAX_REVISIONS || !plain(value.draft) || !plain(value.space)) {
    fail('SESSION_INVALID', 'The session must be a closed canonical snapshot with a bounded revision.');
  }
  value.knowledge = validateKnowledgeRecords(value.knowledge);
  validateHistory(value.history, value.revision, value.draft, value.decisions);
  validateProvenance(value.draft, value.messages, value.revision, value.history);
  const compiled = compileNative(value.draft, timestamp(value.space.createdAt));
  if (!same(compiled, value.space)) fail('SESSION_COMPILED_STALE', 'The stored Space differs from exact deterministic native compilation.');
  value.decisions = validateDecisions(value.decisions, {...value, stored: true});
  validateChoiceLedger(value.draft, value.decisions);
  return value;
}

export function sessionContract(session) {
  const value = validateSession(session);
  return {sessionId: value.id, revision: value.revision, sessionHash: canonicalHash(value), draftHash: canonicalHash(value.draft),
    declarations: declarations(value.draft), decisions: value.decisions, knowledge: value.knowledge};
}

function validateScope(value, session) {
  const invalid = (message, path = '') => fail('SESSION_SCOPE_INVALID', message, path);
  if (!closed(value, ['updates', 'additions', 'decisionIds'], ['choices']) || !list(value.updates, MAX_OPERATIONS)
    || !list(value.additions, MAX_OPERATIONS) || value.updates.length + value.additions.length > MAX_OPERATIONS
    || !list(value.decisionIds, 64) || !unique(value.decisionIds)) invalid('Scope requires only bounded update/addition targets and unique decision IDs.');
  const seen = new Set(), existingIds = idsInDraft(session.draft);
  const descriptor = (item, properties, path) => {
    if (!closed(item, properties ? ['section', 'id', 'properties'] : ['section', 'id'], ['parentId'])
      || !SECTIONS.includes(item.section) || !isSafeSpaceId(item.id)
      || item.section === 'fields' && !isSafeSpaceId(item.parentId)
      || item.section !== 'fields' && Object.hasOwn(item, 'parentId')) invalid('Targets require a supported section and exact field parent ownership.', path);
    if (seen.has(keyOf(item))) invalid('Each scoped target must appear exactly once.', path);
    seen.add(keyOf(item));
    if (properties && (!list(item.properties, PROPERTIES[item.section].length, 1) || !unique(item.properties)
      || item.properties.some(property => !PROPERTIES[item.section].includes(property)))) invalid('Scoped properties must be unique native write properties and cannot include identities.', path);
  };
  value.updates.forEach((item, index) => {
    descriptor(item, true, `/updates/${index}`);
    if (!target(session.draft, item)) invalid('Update targets must already exist in their exact section and parent.', `/updates/${index}`);
  });
  value.additions.forEach((item, index) => {
    descriptor(item, false, `/additions/${index}`);
    if (existingIds.has(item.id) || item.section === 'fields' && !session.draft.entities.some(entity => entity.id === item.parentId)
      && !value.additions.some(parent => parent?.section === 'entities' && parent.id === item.parentId)) {
      invalid('Additions require new global IDs and an existing or explicitly scoped new entity parent.', `/additions/${index}`);
    }
  });
  const additionsIds = value.additions.map(item => item.id);
  if (!unique(additionsIds)) invalid('New declaration IDs cannot be repeated across sections or parents.');
  for (const entity of value.updates.filter(item => item.section === 'entities' && item.properties.includes('fields'))) {
    if (value.updates.some(item => item.section === 'fields' && item.parentId === entity.id)
      || value.additions.some(item => item.section === 'fields' && item.parentId === entity.id)) invalid('Entity field replacement cannot overlap separately scoped child operations.');
  }
  for (const id of value.decisionIds) if (!session.decisions.some(item => item.id === id && item.status === 'active')) {
    invalid('Only existing active AI decision IDs can be scoped for supersession.');
  }
  if (Object.hasOwn(value, 'choices')) {
    if (!list(value.choices, 8) || !unique(value.choices.map(item => item?.holeId))) fail('SESSION_CHOICE_SCOPE_INVALID', 'Choice scope requires unique bounded native hole IDs.');
    for (const [index, choice] of value.choices.entries()) {
      if (!closed(choice, ['holeId']) || !session.draft.holes.some(hole => hole.id === choice.holeId)) {
        fail('SESSION_CHOICE_SCOPE_INVALID', 'Choice scope names an existing native hole only.', `/choices/${index}`);
      }
      if (session.decisions.some(item => item.status === 'active' && item.choice?.holeId === choice.holeId && !value.decisionIds.includes(item.id))) {
        fail('SESSION_CHOICE_SCOPE_REQUIRED', 'Selecting a native alternative requires explicit supersession of its active AI choice.', `/choices/${index}`);
      }
    }
  }
  return value;
}

/** Coordinator preflight helper; no model is called for invalid scope authority. */
export function validateFeedbackScope(session, scope) {
  return validateScope(jsonClone(scope, 'SESSION_SCOPE_INVALID', MAX_PATCH_CHARS), validateSession(session));
}

export function applyFeedbackPatch({session, text: feedback, scope, patch, knowledge, now} = {}) {
  const original = validateSession(session), authorized = validateScope(jsonClone(scope, 'SESSION_SCOPE_INVALID', MAX_PATCH_CHARS), original);
  timestamp(now);
  if (!text(feedback, 4000) || !splitInputClauses(feedback).length) fail('SESSION_SOURCE_INVALID', 'Feedback must retain a nonempty exact source of at most 4000 characters.');
  const value = jsonClone(patch, 'SESSION_PATCH_INVALID', MAX_PATCH_CHARS);
  if (!closed(value, ['schema', 'baseDraftHash', 'updates', 'additions', 'clauses', 'decisions'], ['choices']) || value.schema !== PATCH_SCHEMA
    || !list(value.updates, MAX_OPERATIONS) || !list(value.additions, MAX_OPERATIONS)
    || Object.hasOwn(value, 'choices') && !list(value.choices, 8)
    || value.updates.length + value.additions.length + (value.choices?.length ?? 0) < 1
    || value.updates.length + value.additions.length + (value.choices?.length ?? 0) > MAX_OPERATIONS
    || !list(value.clauses, 64, 1) || !list(value.decisions, 64)) fail('SESSION_PATCH_INVALID', 'Feedback requires the exact closed bounded patch envelope and at least one actual declaration operation.');
  if (value.baseDraftHash !== canonicalHash(original.draft)) fail('SESSION_PATCH_STALE', 'The feedback patch must name the exact original draft hash.');
  const records = validateKnowledgeRecords(knowledge ?? original.knowledge);
  for (const previous of original.knowledge) if (!records.some(item => item.id === previous.id && same(item, previous))) {
    fail('SESSION_KNOWLEDGE_INVALID', 'Feedback may append new pinned Knowledge IDs but cannot drop or change any prior record.');
  }
  const draft = structuredClone(original.draft), used = new Set();
  for (const [index, operation] of value.updates.entries()) {
    const at = `/updates/${index}`;
    if (!closed(operation, ['section', 'id', 'changes'], ['parentId']) || !plain(operation.changes)) fail('SESSION_PATCH_INVALID', 'Updates require exactly an identity and a changes object.', at);
    const permission = authorized.updates.find(item => keyOf(item) === keyOf(operation));
    const current = permission && target(draft, operation);
    if (!permission || !current || used.has(keyOf(operation)) || operation.section !== 'fields' && Object.hasOwn(operation, 'parentId')
      || !Object.keys(operation.changes).length) fail('SESSION_SCOPE_INVALID', 'Updates must name unique explicitly scoped declarations.', at);
    used.add(keyOf(operation));
    for (const [property, next] of Object.entries(operation.changes)) {
      if (!permission.properties.includes(property)) fail('SESSION_SCOPE_INVALID', 'The changed property is outside the explicit write scope.', `${at}/changes/${property}`);
      if (same(current[property], next)) fail('SESSION_PATCH_NOOP', 'Each supplied property must change its original value.', `${at}/changes/${property}`);
      if (operation.section === 'entities' && property === 'fields' || operation.section === 'actions' && property === 'inputFields') {
        const previous = current[property];
        if (!Array.isArray(next) || next.length !== previous.length || previous.some((item, position) => next[position]?.id !== item.id)) {
          fail('SESSION_SCOPE_INVALID', 'Parent array replacement must retain every existing child identity in order; field additions use explicit additions.', `${at}/changes/${property}`);
        }
      }
      current[property] = next;
    }
  }
  const originalIds = idsInDraft(original.draft), addedIds = new Set();
  for (const [index, operation] of value.additions.entries()) {
    const at = `/additions/${index}`;
    if (!closed(operation, ['section', 'id', 'value'], ['parentId']) || !plain(operation.value)
      || operation.value.id !== operation.id || !authorized.additions.some(item => keyOf(item) === keyOf(operation))
      || used.has(keyOf(operation)) || originalIds.has(operation.id) || addedIds.has(operation.id)
      || operation.section !== 'fields' && Object.hasOwn(operation, 'parentId')) {
      fail('SESSION_SCOPE_INVALID', 'Additions require a complete native value with the exact authorized new declaration identity.', at);
    }
    used.add(keyOf(operation)); addedIds.add(operation.id);
  }
  // Add parent entities first, then child fields, regardless of operation order.
  // Every embedded entity field is a separate canonical declaration and needs
  // its own exact scope entry even when its value arrives inside its parent.
  for (const operation of value.additions.filter(item => item.section !== 'fields')) {
    (draft[operation.section] ??= []).push(operation.value);
  }
  for (const operation of value.additions.filter(item => item.section === 'fields')) {
    const parent = draft.entities.find(item => item.id === operation.parentId);
    if (!Array.isArray(parent?.fields) || parent.fields.some(item => item?.id === operation.id)) {
      fail('SESSION_SCOPE_INVALID', 'A field addition requires one declared parent and cannot repeat an embedded child declaration.');
    }
    parent.fields.push(operation.value);
  }
  const split = splitInputClauses(feedback);
  if (value.clauses.length !== split.length) fail('SESSION_SOURCE_INVALID', 'New clause metadata must cover every exact feedback clause once.');
  for (const [index, clause] of value.clauses.entries()) {
    if (!closed(clause, ['kind', 'interpretation', 'objectRefs'], ['targetStage'])) {
      fail('SESSION_SOURCE_INVALID', 'Feedback clause metadata excludes text and requires kind, interpretation and objectRefs.', `/clauses/${index}`);
    }
  }
  const revision = original.revision + 1, turnId = `turn.${revision}`;
  const usedChoices = new Set();
  for (const [index, choice] of (value.choices ?? []).entries()) {
    const at = `/choices/${index}`, hole = draft.holes.find(item => item.id === choice?.holeId);
    if (!closed(choice, ['holeId', 'optionId']) || !hole || !hole.options.some(item => item.id === choice.optionId)) {
      fail('SESSION_CHOICE_REFERENCE_INVALID', 'A feedback choice selects one exact existing raw native option; metadata and alternatives are program-owned.', at);
    }
    if (!authorized.choices?.some(item => item.holeId === choice.holeId) || usedChoices.has(choice.holeId)) {
      fail('SESSION_CHOICE_SCOPE_INVALID', 'Each feedback choice requires its unique explicit hole scope.', at);
    }
    if (hole.defaultOptionId === choice.optionId) fail('SESSION_PATCH_NOOP', 'Each choice operation must select a different native alternative.', at);
    if (!value.clauses.some(clause => Array.isArray(clause.objectRefs) && clause.objectRefs.includes(choice.holeId))) {
      fail('SESSION_CHOICE_REFERENCE_INVALID', 'Each selected native hole must be linked by at least one clause in this exact feedback turn.', at);
    }
    usedChoices.add(choice.holeId);
    hole.defaultOptionId = choice.optionId;
    hole.defaultOptionBasis = {kind: 'explicit_source', sourceRefs: [`source.turn.${revision}`],
      rationale: FEEDBACK_CHOICE_RATIONALE, quote: feedback};
  }
  if ((authorized.choices ?? []).some(item => !usedChoices.has(item.holeId))) {
    fail('SESSION_CHOICE_SCOPE_INVALID', 'Each scoped native choice must receive an actual alternative selection.');
  }
  draft.sources.push({id: `source.turn.${revision}`, kind: usedChoices.size ? 'user_stated' : 'feedback', text: feedback});
  draft.inputText = `${original.draft.inputText}\n${feedback}`;
  draft.clauses.push(...value.clauses.map((clause, index) => ({text: split[index].text, ...clause})));
  const shape = validateDraft(draft, {inputText: draft.inputText, requireProposedAssignment: true});
  if (!shape.valid) nativeFailure(shape.diagnostics, 'The assembled native draft failed validation.');
  for (const entry of declarations(draft)) {
    if (!originalIds.has(entry.id) && !authorized.additions.some(item => keyOf(item) === keyOf(entry))) {
      fail('SESSION_SCOPE_INVALID', 'Each new canonical declaration requires its exact section, ID and parent in the addition scope.');
    }
  }
  const previous = new Map(declarations(original.draft).map(item => [keyOf(item), item.value]));
  const changedObjectIds = declarations(draft).filter(item => !previous.has(keyOf(item)) || !same(previous.get(keyOf(item)), item.value)).map(item => item.id);
  const decisions = original.decisions.map(item => {
    const changed = item.objectIds.some(id => changedObjectIds.includes(id));
    if (item.status === 'active' && changed && !authorized.decisionIds.includes(item.id)) {
      fail('SESSION_DECISION_SCOPE_REQUIRED', 'Changing a declaration bound to an active AI choice requires explicitly scoped supersession.');
    }
    if (authorized.decisionIds.includes(item.id)) {
      if (!changed) fail('SESSION_DECISION_SCOPE_INVALID', 'Supersession requires an actual change to a declaration bound by that decision.');
      return {...item, status: 'superseded', supersededBy: turnId};
    }
    return item;
  });
  const newDecisions = validateDecisions(value.decisions, {draft, knowledge: records});
  for (const item of newDecisions) {
    if (decisions.some(previous => previous.id === item.id)) fail('SESSION_DECISION_SCOPE_INVALID', 'Patch decisions may append new IDs only; existing decision content is immutable.');
    decisions.push({...item, status: 'active'});
  }
  const next = {schema: SCHEMA, id: original.id, revision, draft,
    space: compileNative(draft, original.space.createdAt), decisions, knowledge: records,
    messages: [...original.messages, {id: turnId, kind: 'feedback', text: feedback}],
    history: [...original.history, {revision: original.revision, sessionHash: canonicalHash(original),
      draftHash: canonicalHash(original.draft), changedObjectIds,
      ...(original.draft.holes.length ? {choiceChanges: structuredClone(value.choices ?? []),
        decisionPins: original.decisions.map(item => ({id: item.id, contentHash: decisionContentHash(item)}))} : {})}]};
  return validateSession(next);
}
