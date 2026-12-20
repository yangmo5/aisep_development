import {createHash} from 'node:crypto';
import {canonicalHash} from '../../identity-core.mjs';
import {isSafeSpaceId} from '../schema.mjs';
import {splitInputClauses, validateDraft} from '../drafting/draft-schema.mjs';

export const STAGED_REPAIR_SCHEMA = 'aisep-requirements-staged-repair/1';
const MAX_EDITABLE_OBJECTS = 32;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const array = value => Array.isArray(value) ? value : [];
const reject = (code, message, diagnostics = []) => {throw Object.assign(new Error(message), {code, diagnostics});};
const same = (left, right) => left === undefined || right === undefined ? left === right : canonicalHash(left) === canonicalHash(right);
const without = (value, keys) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
function immutable(value) {
  const copy = structuredClone(value);
  const freeze = item => {
    if (!item || typeof item !== 'object' || Object.isFrozen(item)) return item;
    Object.values(item).forEach(freeze); return Object.freeze(item);
  };
  return freeze(copy);
}

// Collect declaration positions only, including option overlays. Literal and
// fixture rows may contain id properties but do not grant edit authority.
function declarationIds(draft) {
  const ids = new Set();
  const add = value => {if (isSafeSpaceId(value?.id)) ids.add(value.id);};
  const addList = values => array(values).forEach(add);
  const model = value => {
    for (const key of ['entities', 'actions', 'queries', 'roles', 'capabilities', 'invariants', 'qualities', 'configConditions']) addList(value?.[key]);
    for (const entity of array(value?.entities)) addList(entity.fields);
    for (const action of array(value?.actions)) for (const field of array(action.inputFields)) {
      if (plain(field)) add(field);
    }
  };
  model(draft); addList(draft.sources);
  for (const hole of array(draft.holes)) {
    add(hole);
    for (const option of array(hole.options)) {add(option); model(option.overlay);}
  }
  for (const scenario of [...array(draft.scenarios), ...(plain(draft.trajectory) ? [draft.trajectory] : [])]) {add(scenario); addList(scenario.steps);}
  for (const key of ['menus', 'actions', 'views', 'reports']) addList(draft.presentation?.odoo?.[key]);
  return ids;
}

function validateAllowances(draft, editableObjectIds, allowedNewQueryIds) {
  const editable = new Set([...array(draft.entities), ...array(draft.actions), ...array(draft.queries)].map(object => object.id));
  if (!Array.isArray(editableObjectIds) || !editableObjectIds.length || editableObjectIds.length > MAX_EDITABLE_OBJECTS
    || new Set(editableObjectIds).size !== editableObjectIds.length
    || editableObjectIds.some(id => !isSafeSpaceId(id) || !editable.has(id))) {
    reject('AGENTS_REPAIR_SCOPE_INVALID', 'Repair needs a bounded unique list of existing action, entity or query declaration IDs.');
  }
  const declared = declarationIds(draft);
  if (!Array.isArray(allowedNewQueryIds) || allowedNewQueryIds.length > 4 || new Set(allowedNewQueryIds).size !== allowedNewQueryIds.length
    || allowedNewQueryIds.some(id => !isSafeSpaceId(id) || declared.has(id))) {
    reject('AGENTS_REPAIR_SCOPE_INVALID', 'At most four unique safe new query IDs may be authorized, without colliding with an original declaration.');
  }
  return declared;
}

/** Validate an isolated rejected whole-source proposal, never an accepted project edit. */
export function validateStagedRepairInput({text, packet, draft, findings, editableObjectIds, allowedNewQueryIds = []} = {}) {
  const clauses = splitInputClauses(text).map((clause, index) => ({index, ...clause}));
  const joined = clauses.map(clause => clause.text).join('\n');
  if (!nonempty(text) || !clauses.length || !plain(packet) || !isSafeSpaceId(packet.id) || packet.mode !== 'core'
    || packet.baseHash != null || !plain(packet.source) || packet.source.textHash !== createHash('sha256').update(text, 'utf8').digest('hex')
    || !same(packet.source.clauses, clauses) || packet.text !== joined || !plain(draft) || draft.inputText !== joined) {
    reject('AGENTS_REPAIR_SOURCE_INVALID', 'Repair requires every exact original source clause in order with its original hash, indexes and UTF-16 ranges, and a matching joined packet/draft input.');
  }
  if (Object.hasOwn(draft, 'decisions') || array(draft.sources).some(source => source?.kind !== 'user_stated')) {
    reject('AGENTS_REPAIR_AUTHORITY_INVALID', 'Repair cannot accept decision-bearing drafts or introduce human, feedback, imported or Knowledge source authority.');
  }
  const checked = validateDraft(draft, {inputText: joined, requireProposedAssignment: true});
  if (!checked.valid) reject('AGENTS_REPAIR_DRAFT_INVALID', 'The original staged proposal must pass native draft validation before a repair call.', checked.diagnostics);
  const declared = validateAllowances(draft, editableObjectIds, allowedNewQueryIds);
  const optional = ['objectIds', 'path', 'jobId', 'sourceClauseIndexes', 'sourceQuote', 'allowedNewQueryIds'];
  const authorized = new Set();
  const invalidFinding = () => reject('AGENTS_REPAIR_FINDINGS_INVALID', 'Repair findings require concrete bounded diagnostics and exact source-linked justification for every new query allowance.');
  if (!Array.isArray(findings) || !findings.length || findings.length > 64) invalidFinding();
  for (const finding of findings) {
    if (!plain(finding) || !nonempty(finding.code) || finding.code.length > 100 || !nonempty(finding.message) || finding.message.length > 4000
      || Object.keys(finding).some(key => !['code', 'message', ...optional].includes(key))) invalidFinding();
    if (Object.hasOwn(finding, 'objectIds') && (!Array.isArray(finding.objectIds) || !finding.objectIds.length || finding.objectIds.length > 64
      || new Set(finding.objectIds).size !== finding.objectIds.length || finding.objectIds.some(id => !declared.has(id)))) invalidFinding();
    if (Object.hasOwn(finding, 'path') && (typeof finding.path !== 'string' || finding.path.length > 500)) invalidFinding();
    if (Object.hasOwn(finding, 'jobId') && finding.jobId !== packet.id) invalidFinding();
    if (Object.hasOwn(finding, 'sourceClauseIndexes') && (!Array.isArray(finding.sourceClauseIndexes) || !finding.sourceClauseIndexes.length
      || new Set(finding.sourceClauseIndexes).size !== finding.sourceClauseIndexes.length
      || finding.sourceClauseIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= clauses.length))) invalidFinding();
    if (Object.hasOwn(finding, 'sourceQuote') && (!nonempty(finding.sourceQuote) || !text.includes(finding.sourceQuote))) invalidFinding();
    if (Object.hasOwn(finding, 'allowedNewQueryIds')) {
      if (!Array.isArray(finding.allowedNewQueryIds) || !finding.allowedNewQueryIds.length
        || new Set(finding.allowedNewQueryIds).size !== finding.allowedNewQueryIds.length
        || finding.allowedNewQueryIds.some(id => !allowedNewQueryIds.includes(id))
        || !finding.sourceClauseIndexes?.length && !finding.sourceQuote) invalidFinding();
      finding.allowedNewQueryIds.forEach(id => authorized.add(id));
    }
  }
  if (allowedNewQueryIds.some(id => !authorized.has(id))) invalidFinding();
  return immutable({schema: STAGED_REPAIR_SCHEMA, text, packet, draft, draftHash: canonicalHash(draft), findings, editableObjectIds, allowedNewQueryIds});
}

/** Enforce canonical section/object equality after the unchanged native gates. */
export function validateStagedRepairBoundary({originalDraft, repairedDraft, editableObjectIds, allowedNewQueryIds = []} = {}) {
  const diagnostics = [];
  const add = (path, message) => diagnostics.push({code: 'AGENTS_REPAIR_BOUNDARY_EXCEEDED', path, message});
  if (!plain(originalDraft) || !plain(repairedDraft)) {
    add('', 'The original and repaired drafts must be complete native objects.'); return {ok: false, diagnostics};
  }
  try {validateAllowances(originalDraft, editableObjectIds, allowedNewQueryIds);} catch {
    add('', 'Repair edit allowances are invalid.'); return {ok: false, diagnostics};
  }
  const editable = new Set(editableObjectIds), originalIds = declarationIds(originalDraft), addedIds = new Set();
  for (const key of new Set([...Object.keys(originalDraft), ...Object.keys(repairedDraft)])) {
    if (['entities', 'actions', 'queries'].includes(key)) continue;
    if (!same(originalDraft[key], repairedDraft[key])) add(`/${key}`, `Unrelated section ${key} must remain unchanged in canonical JSON.`);
  }
  for (const section of ['entities', 'actions', 'queries']) {
    const before = array(originalDraft[section]), after = array(repairedDraft[section]);
    if (section !== 'queries' && after.length !== before.length || section === 'queries' && after.length < before.length
      || before.some((object, index) => after[index]?.id !== object.id)) {
      add(`/${section}`, `Every original ${section} ID must remain in its original array order without deletion or renaming.`); continue;
    }
    for (const [index, previous] of before.entries()) {
      const next = after[index], path = `/${section}/${index}`;
      if (!editable.has(previous.id)) {
        if (!same(previous, next)) add(path, `Declaration ${previous.id} is outside the explicit repair scope.`);
        continue;
      }
      if (section === 'actions') {
        if (!same(without(previous, ['guard', 'effects']), without(next, ['guard', 'effects']))) add(path, 'Editable actions may change guards and effects only; identity, inputs, roles and other metadata remain frozen.');
      } else if (section === 'entities') {
        if (!same(without(previous, ['fields']), without(next, ['fields']))) add(path, 'Editable entity identity, name and metadata must remain unchanged.');
        if (!Array.isArray(next.fields) || next.fields.length < previous.fields.length
          || previous.fields.some((field, fieldIndex) => !same(field, next.fields[fieldIndex]))) {
          add(`${path}/fields`, 'Every original field and its type, unit, default and metadata must remain unchanged in order.'); continue;
        }
        for (const [fieldIndex, field] of next.fields.entries()) {
          if (fieldIndex < previous.fields.length) continue;
          if (!plain(field) || !isSafeSpaceId(field.id) || originalIds.has(field.id) || addedIds.has(field.id)
            || allowedNewQueryIds.includes(field.id) || !['integer', 'bool', 'text', 'list'].includes(field.type)) {
            add(`${path}/fields/${fieldIndex}`, 'Added state fields require an explicit native type and a unique new declaration ID.');
          } else addedIds.add(field.id);
        }
      }
    }
    if (section === 'queries') {
      for (let index = before.length; index < after.length; index++) {
        const query = after[index];
        if (!plain(query) || !allowedNewQueryIds.includes(query.id) || originalIds.has(query.id) || addedIds.has(query.id)) {
          add(`/queries/${index}`, 'New queries may only append explicitly authorized unique IDs after every original query.');
        } else addedIds.add(query.id);
      }
    }
  }
  return {ok: diagnostics.length === 0, diagnostics};
}
