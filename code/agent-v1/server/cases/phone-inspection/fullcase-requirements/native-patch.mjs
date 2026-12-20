// Apply only selected compiled objects to the existing working space.
// Recompilation validates semantics but must never erase overlays or source reviews.
import {canonicalHash} from '../../../requirements/identity.mjs';
import {validateSpace} from '../../../requirements/space/schema.mjs';
import {materializeCandidate} from '../../../requirements/space/materialize.mjs';
import {workingIdentity} from '../../../requirements/space/hci/governance.mjs';
import {applyScopedRuleChange} from './feedback.mjs';
import {list, objectKey, reject, requireWorking} from './common.mjs';

const modelCollections = {action: 'actions', query: 'queries', role: 'roles', invariant: 'constraints', quality: 'qualities'};
export function nativeObjects(space) {
  const map = new Map();
  const add = (kind, value, parentId = null) => map.set(objectKey({kind, id: value.id}), {kind, id: value.id, value, parentId});
  for (const [kind, collection] of Object.entries(modelCollections)) for (const item of list(space.base.model[collection])) add(kind, item);
  for (const entity of list(space.base.model.entities)) {
    add('entity', Object.fromEntries(Object.entries(entity).filter(([key]) => key !== 'fields')));
    for (const field of list(entity.fields)) add('field', field, entity.id);
  }
  for (const item of list(space.base.capabilities)) add('capability', item);
  for (const item of list(space.trajectories)) add('scenario', item);
  return map;
}

export function projectScopedNativeChange({currentSpace, currentDraft, candidate, trustedSources} = {}) {
  const working = requireWorking(workingIdentity(currentSpace));
  const result = applyScopedRuleChange({currentDraft, currentWorking: working, candidate, trustedSources});
  const before = nativeObjects(currentSpace), compiled = nativeObjects(result.space), next = structuredClone(currentSpace);
  const changed = new Set(candidate.changes.map(objectKey));
  for (const change of candidate.changes) {
    const key = objectKey(change), previous = before.get(key), replacement = compiled.get(key);
    if (!previous || !replacement) reject('RULE_FEEDBACK_NATIVE_TARGET_MISSING', 'The selected existing object has no native compiled counterpart.', {objectId: change.id});
    const value = structuredClone(replacement.value);
    // Preserve precise original bindings; the stock compiler assigns all sources.
    if (Object.hasOwn(previous.value, 'sourceRefs')) value.sourceRefs = [...new Set([...previous.value.sourceRefs, candidate.source.id])];
    if (Object.hasOwn(previous.value, 'basis')) value.basis = [...new Set([...previous.value.basis, candidate.source.id])];
    if (change.kind === 'field') {
      const owner = next.base.model.entities.find(entity => entity.id === previous.parentId);
      owner.fields[owner.fields.findIndex(field => field.id === change.id)] = value;
      if (Object.hasOwn(result.space.base.defaults, change.id)) next.base.defaults[change.id] = structuredClone(result.space.base.defaults[change.id]);
    } else if (change.kind === 'capability') next.base.capabilities[next.base.capabilities.findIndex(item => item.id === change.id)] = value;
    else if (change.kind === 'scenario') next.trajectories[next.trajectories.findIndex(item => item.id === change.id)] = value;
    else {
      const collection = modelCollections[change.kind];
      if (!collection) reject('RULE_FEEDBACK_NATIVE_TARGET_UNSUPPORTED', 'This object kind is not supported by the native scoped patch.');
      next.base.model[collection][next.base.model[collection].findIndex(item => item.id === change.id)] = value;
      if (change.kind === 'invariant') {
        const constraint = result.space.constraints.find(item => item.id === change.id), index = next.constraints.findIndex(item => item.id === change.id);
        if (constraint && index >= 0) next.constraints[index] = {...structuredClone(constraint), basis: value.sourceRefs ?? value.basis ?? [candidate.source.id]};
      }
    }
  }
  for (const source of result.space.sources) {
    const index = next.sources.findIndex(item => item.id === source.id);
    if (index < 0) next.sources.push(structuredClone(source));
    else if (source.id === candidate.source.id) next.sources[index] = structuredClone(source);
  }
  // Bounded object edits retain project scope. Their sources remain on changed
  // objects and every ledger obligation still needs the normal release review.
  // Expanding scope here would invalidate unrelated query authority policies.
  if (result.space.sourceLedger) {
    const generated = result.space.sourceLedger, previous = next.sourceLedger;
    next.sourceLedger = {...structuredClone(generated),
      clauses: generated.clauses.map(item => structuredClone(previous?.clauses.find(old => old.id === item.id) ?? item)),
      obligations: generated.obligations.map(item => structuredClone(previous?.obligations.find(old => old.id === item.id) ?? item)),
    };
  }
  next.revision = currentSpace.revision + 1;
  next.updatedAt = candidate.createdAt;
  const after = nativeObjects(next), unchanged = [];
  for (const [key, item] of before) if (!changed.has(key)) {
    const previousHash = canonicalHash(item.value);
    if (!after.has(key) || canonicalHash(after.get(key).value) !== previousHash) reject('RULE_FEEDBACK_NATIVE_SCOPE_OUTSIDE', 'An unrelated native object changed.', {objectId: item.id});
    unchanged.push({kind: item.kind, id: item.id, hash: previousHash});
  }
  const checked = validateSpace(next);
  if (!checked.valid) reject('RULE_FEEDBACK_NATIVE_INVALID', 'The scoped native result violates the existing space schema.', {diagnostics: checked.diagnostics});
  const nativeCandidate = materializeCandidate(next, Object.fromEntries(list(next.holes).map(hole => [hole.id, hole.provisionalAlternativeId]).filter(([, id]) => id)));
  if (!nativeCandidate.valid) reject('RULE_FEEDBACK_NATIVE_INVALID', 'The existing materializer rejected the scoped native result.', {diagnostics: nativeCandidate.diagnostics});
  return {...result, space: next, working: workingIdentity(next), proof: {...result.proof,
    schema: 'aisep-scoped-native-unchanged-proof/1', unchangedNative: unchanged,
    changedNative: [...changed].map(key => {const item = after.get(key); return {kind: item.kind, id: item.id, hash: canonicalHash(item.value)};}),
    requiresRevalidation: true}};
}
