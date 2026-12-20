// Versioned rule feedback composes the existing DSL compiler; it never evaluates rules.
import {canonicalHash} from '../../../requirements/identity.mjs';
import {splitInputClauses} from '../../../requirements/space/drafting/draft-schema.mjs';
import {checkCanonicalNarrative, draftNarrativeEntries, isCanonicalEnglish} from '../../../requirements/space/drafting/draft-language.mjs';
import {workingIdentity} from '../../../requirements/space/hci/governance.mjs';
import {SOURCE_CLAUSE_KINDS} from '../../../requirements/space/schema.mjs';
import {list, plain, hash, same, reject, requireWorking, draftObjects, objectKey, requireTargets, compileGovernedDraft} from './common.mjs';

export const RULE_FEEDBACK_SCHEMA = 'aisep-scoped-rule-feedback/2';
const clone = value => structuredClone(value);
const bodyHash = value => {const {hash: ignored, ...body} = value; return canonicalHash(body);};

export function scopedRuleContext({draft, objectIds}) {
  const selected = requireTargets(draft, objectIds), objects = draftObjects(draft);
  const ids = new Set(selected.map(item => item.id));
  const references = new Set();
  function visit(value) {
    if (typeof value === 'string' && [...objects.values()].some(item => item.id === value)) references.add(value);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (plain(value)) Object.values(value).forEach(visit);
  }
  selected.forEach(item => visit(item.value));
  return {schema: 'aisep-scoped-rule-context/2', objects: selected.map(({kind, id, value}) => ({kind, id, hash: canonicalHash(value),
    propertyHashes: Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id').map(([key, item]) => ['/' + key, canonicalHash(item)])), ast: clone(value)})),
    dependencies: [...objects.values()].filter(item => references.has(item.id) && !ids.has(item.id))
      .map(({kind, id, value}) => ({kind, id, hash: canonicalHash(value), ast: clone(value)})),
    index: [...objects.values()].filter(item => !ids.has(item.id) && !references.has(item.id))
      .map(({kind, id, value}) => ({kind, id, label: value.name ?? value.title ?? id}))};
}

function feedbackClauses(draft, feedback, objectIds) {
  if (!plain(feedback) || typeof feedback.text !== 'string' || !feedback.text.trim() || feedback.text.includes('\0') || feedback.text.length > 20000) {
    reject('RULE_FEEDBACK_SOURCE_INVALID', 'Save the exact nonempty feedback before generating a change.');
  }
  const parts = splitInputClauses(feedback.text);
  if (!parts.length || !Array.isArray(feedback.interpretations) || feedback.interpretations.length !== parts.length
    || feedback.interpretations.some(text => typeof text !== 'string' || !text.trim() || text.length > 300)) {
    reject('RULE_FEEDBACK_MEANING_INCOMPLETE', 'Provide one English interpretation for every exact feedback clause.');
  }
  if ((feedback.requireClauseKinds || feedback.clauseKinds !== undefined) && (!Array.isArray(feedback.clauseKinds) || feedback.clauseKinds.length !== parts.length
    || feedback.clauseKinds.some(kind => !SOURCE_CLAUSE_KINDS.includes(kind)))) {
    reject('RULE_FEEDBACK_CLASSIFICATION_INCOMPLETE', 'Provide one existing language clause kind for every exact feedback clause.');
  }
  const clauses = parts.map((part, index) => ({text: part.text, kind: feedback.clauseKinds?.[index] ?? 'policy', interpretation: feedback.interpretations[index],
    objectRefs: objectIds.map(item => item.id)}));
  const narrative = {title: 'Scoped feedback interpretation', sources: [{text: feedback.text}], clauses};
  for (const key of ['entities', 'actions', 'queries', 'roles', 'invariants', 'qualities', 'capabilities', 'scenarios']) {
    narrative[key] = list(draft[key]).map(item => ({id: item.id, ...(key === 'entities' ? {fields: list(item.fields).map(field => ({id: field.id}))} : {})}));
  }
  if (draft.trajectory) narrative.trajectory = {id: draft.trajectory.id};
  const diagnostics = checkCanonicalNarrative(narrative);
  if (diagnostics.length) reject('RULE_FEEDBACK_MEANING_INCOMPLETE', 'The English interpretation failed source-preservation checks.', {diagnostics});
  return clauses;
}

export function proposeScopedRuleChange({draft, working, objectIds, changes, feedback, generation, now = new Date().toISOString(), trustedSources} = {}) {
  const baseWorking = requireWorking(working), targets = requireTargets(draft, objectIds);
  const allowed = new Set(targets.map(objectKey));
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > targets.length
    || new Set(changes.map(objectKey)).size !== changes.length) reject('RULE_FEEDBACK_CHANGES_INVALID', 'Provide distinct replacements within the selected objects.');
  for (const change of changes) {
    if (!allowed.has(objectKey(change))) reject('RULE_FEEDBACK_SCOPE_OUTSIDE', 'A replacement targets an object outside this feedback scope.', {objectId: change.id});
    if (!plain(change.replacement) || change.replacement.id !== change.id) reject('RULE_FEEDBACK_ID_CHANGED', 'A rule replacement must preserve the selected stable object ID.');
  }
  if (!plain(generation) || generation.schema !== 'aisep-recorded-rule-change/1' || !hash(generation.outputHash)
    || generation.outputHash !== canonicalHash(changes) || !['provider-recording', 'synthetic-test'].includes(generation.origin)
    || ['provider', 'model', 'requestId'].some(key => typeof generation[key] !== 'string' || !generation[key].trim())) {
    reject('RULE_FEEDBACK_GENERATION_MISMATCH', 'The replacements must match their exact recorded model-output hash.');
  }
  const clauses = feedbackClauses(draft, feedback, objectIds), next = clone(draft), before = draftObjects(draft);
  for (const change of changes) {
    const item = before.get(objectKey(change));
    if (item.kind === 'field') {
      const owner = next.entities.find(entity => entity.id === item.parentId);
      owner.fields[owner.fields.findIndex(field => field.id === item.id)] = clone(change.replacement);
    } else if (item.collection === 'trajectory') next.trajectory = clone(change.replacement);
    else next[item.collection][next[item.collection].findIndex(value => value.id === item.id)] = clone(change.replacement);
  }
  const sourceId = 'source.feedback.history';
  const priorSource = next.sources.find(source => source.id === sourceId);
  const feedbackSource = {id: sourceId, kind: 'feedback', text: [priorSource?.text, feedback.text].filter(value => typeof value === 'string').join('\n')};
  if (feedbackSource.text.length > 4000 || !priorSource && next.sources.length >= 8) {
    reject('RULE_FEEDBACK_SOURCE_CAPACITY', 'This draft reached the existing language source capacity; preserve the feedback and create a governed source compaction before another candidate.');
  }
  if (priorSource) next.sources[next.sources.indexOf(priorSource)] = feedbackSource;
  else next.sources.push(feedbackSource);
  next.inputText = [draft.inputText ?? '', feedback.text].filter(Boolean).join('\n');
  next.clauses = [...list(draft.clauses), ...clauses];
  const narrativeIdentity = entry => `${entry.owner.id ?? entry.path}:${entry.key}`;
  const previousNarrative = new Map(draftNarrativeEntries(draft).map(entry => [narrativeIdentity(entry), entry.text]));
  const originalTexts = next.sources.map(source => source.text);
  const narrativeDiagnostics = draftNarrativeEntries(next).filter(entry =>
    previousNarrative.get(narrativeIdentity(entry)) !== entry.text && !isCanonicalEnglish(entry.text, originalTexts))
    .map(entry => ({code: 'RULE_FEEDBACK_NARRATIVE_ENGLISH_REQUIRED', path: entry.path,
      message: 'Use English for newly generated requirement narrative; quote original source literals explicitly.'}));
  if (narrativeDiagnostics.length) reject('RULE_FEEDBACK_NARRATIVE_ENGLISH_REQUIRED',
    'New requirement narrative must be English.', {diagnostics: narrativeDiagnostics});
  const compiled = compileGovernedDraft(next, {now, trustedSources});
  compiled.space.revision = baseWorking.revision + 1;
  const after = draftObjects(next), changedKeys = new Set(changes.map(objectKey));
  const unchanged = [...before].filter(([key]) => !changedKeys.has(key) && key !== objectKey({kind:'source',id:sourceId})).map(([key, item]) => {
    const previousHash = canonicalHash(item.value);
    if (!after.has(key) || canonicalHash(after.get(key).value) !== previousHash) reject('RULE_FEEDBACK_SCOPE_OUTSIDE', 'An unrelated object changed during composition.', {objectId: item.id});
    return {kind: item.kind, id: item.id, hash: previousHash};
  });
  const body = {schema: RULE_FEEDBACK_SCHEMA, status: 'candidate', baseWorking, baseDraftHash: canonicalHash(draft),
    working: workingIdentity(compiled.space), draftHash: canonicalHash(next), objectIds: clone(objectIds), changes: clone(changes),
    source: {id: sourceId, original: feedback.text, interpretations: feedback.interpretations.slice(), reviewStatus: 'pending_review',
      ...(feedback.clauseKinds ? {clauseKinds: feedback.clauseKinds.slice()} : {}),
      appendProof: {previousHash: priorSource ? canonicalHash(priorSource) : null, nextHash: canonicalHash(feedbackSource), previousLength: priorSource?.text.length ?? 0}},
    generation: clone(generation), unchanged, draft: next, requiresRevalidation: true, createdAt: now};
  return {...body, hash: canonicalHash(body), space: compiled.space};
}

export function applyScopedRuleChange({currentDraft, currentWorking, candidate, trustedSources} = {}) {
  requireWorking(currentWorking);
  if (!candidate || candidate.schema !== RULE_FEEDBACK_SCHEMA || !same(candidate.baseWorking, currentWorking)
    || canonicalHash(currentDraft) !== candidate.baseDraftHash) reject('RULE_FEEDBACK_STALE', 'The working version changed after this proposal was prepared.');
  const {space: ignored, ...signed} = candidate;
  if (!hash(candidate.hash) || bodyHash(signed) !== candidate.hash || candidate.draftHash !== canonicalHash(candidate.draft)) {
    reject('RULE_FEEDBACK_CANDIDATE_CHANGED', 'The candidate content differs from its reviewed hash.');
  }
  const replay = proposeScopedRuleChange({draft: currentDraft, working: currentWorking, objectIds: candidate.objectIds, changes: candidate.changes,
    feedback: {text: candidate.source.original, interpretations: candidate.source.interpretations, clauseKinds: candidate.source.clauseKinds}, generation: candidate.generation,
    now: candidate.createdAt, trustedSources});
  if (replay.hash !== candidate.hash) reject('RULE_FEEDBACK_CANDIDATE_CHANGED', 'The scoped replacement cannot be independently reproduced.');
  return {draft: replay.draft, space: replay.space, working: replay.working,
    proof: {schema: 'aisep-scoped-rule-unchanged-proof/2', candidateHash: replay.hash, baseWorking: replay.baseWorking,
      changedObjectIds: replay.objectIds, unchanged: replay.unchanged, generation: replay.generation, requiresRevalidation: true}};
}
