import {canonicalHash} from '../../../requirements/identity.mjs';
import {compileDraft} from '../../../requirements/space/drafting/draft-compiler.mjs';

export const list = value => Array.isArray(value) ? value : [];
export const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
export const safeId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/u.test(value);
export const same = (a, b) => canonicalHash(a) === canonicalHash(b);
export const fail = (code, message, extra = {}) => Object.assign(new Error(message), {code, ...extra});
export const reject = (code, message, extra) => {throw fail(code, message, extra);};
export function requireWorking(working) {
  if (!plain(working) || !Number.isSafeInteger(working.revision) || working.revision < 0 || !hash(working.hash)) {
    reject('RULE_FEEDBACK_WORKING_INVALID', 'A trusted working revision and hash are required.');
  }
  return {revision: working.revision, hash: working.hash};
}

const collections = {entities: 'entity', roles: 'role', actions: 'action', queries: 'query', invariants: 'invariant',
  qualities: 'quality', capabilities: 'capability', holes: 'hole', scenarios: 'scenario', sources: 'source'};
export const objectKey = ({kind, id}) => `${kind}:${id}`;
export function draftObjects(draft) {
  const entries = new Map();
  const add = (kind, value, collection, parentId = null) => {
    if (!safeId(value?.id)) return;
    const item = {kind, id: value.id, collection, parentId, value};
    entries.set(objectKey(item), item);
  };
  for (const [collection, kind] of Object.entries(collections)) for (const value of list(draft[collection])) {
    add(kind, value, collection);
    if (kind === 'entity') {
      entries.get(objectKey({kind, id: value.id})).value = Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'fields'));
      for (const field of list(value.fields)) add('field', field, 'fields', value.id);
    }
  }
  if (draft.trajectory) add('scenario', draft.trajectory, 'trajectory');
  return entries;
}

export function requireTargets(draft, objectIds) {
  const objects = draftObjects(draft);
  if (!Array.isArray(objectIds) || objectIds.length < 1 || objectIds.length > 16
    || objectIds.some(item => !plain(item) || !safeId(item.id) || typeof item.kind !== 'string')
    || new Set(objectIds.map(objectKey)).size !== objectIds.length) {
    reject('RULE_FEEDBACK_TARGET_INVALID', 'Select one to sixteen distinct typed object IDs.');
  }
  return objectIds.map(item => {
    const found = objects.get(objectKey(item));
    if (!found || !['action', 'query', 'invariant', 'field', 'role', 'scenario', 'quality', 'capability'].includes(found.kind)) {
      reject('RULE_FEEDBACK_TARGET_UNSUPPORTED', 'The selected existing object cannot be changed by this rule workflow.', {objectId: item.id});
    }
    return found;
  });
}

export function compileGovernedDraft(draft, {now, trustedSources} = {}) {
  const sources = trustedSources ?? new Map(list(draft.sources).filter(source => ['imported', 'knowledge'].includes(source.kind))
    .map(source => [source.id, {kind: source.kind, text: source.text}]));
  const compiled = compileDraft(draft, {now, trustedSources: sources});
  if (!compiled.space) reject('RULE_FEEDBACK_DSL_INVALID', 'The proposed DSL did not pass the existing language validator/compiler.', {diagnostics: compiled.diagnostics});
  return compiled;
}
