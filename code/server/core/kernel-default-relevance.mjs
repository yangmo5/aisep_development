// A changed adopted operation can contradict a historical provisional suggestion.
// This is structural evidence, not an inference that the user accepted a suggestion.
import { canonicalizeRuleRef } from '../../kernel/gen/product-review.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value.trim() : '';
const groups = ['commands', 'queries', 'invariants', 'entities', 'roles'];
const ids = (contract, group) => list(contract?.[group]).map(row => group === 'roles' ? row : row?.id).filter(Boolean);

// A bare legacy ID is useful only when it identifies exactly one rule in the
// relevant contract. Ambiguity must never be guessed away.
export function resolveCanonicalRuleRef(contract, raw) {
  const canonical = canonicalizeRuleRef(raw);
  if (canonical) {
    const dot = canonical.indexOf('.'), group = canonical.slice(0, dot), id = canonical.slice(dot + 1);
    return ids(contract, group).filter(candidate => candidate === id).length === 1 ? canonical : null;
  }
  const id = text(raw);
  if (!id) return null;
  const matches = groups.flatMap(group => ids(contract, group).filter(candidate => candidate === id).map(() => `${group}.${id}`));
  return matches.length === 1 ? matches[0] : null;
}

export function possibleExecutableRuleRefs(contract, raw) {
  const resolved = resolveCanonicalRuleRef(contract, raw);
  if (resolved) return /^(?:commands|queries)\./u.test(resolved) ? [resolved] : [];
  if (canonicalizeRuleRef(raw)) return [];
  const id = text(raw);
  return ['commands', 'queries'].flatMap(group => ids(contract, group).filter(value => value === id).map(() => `${group}.${id}`));
}

function operation(contract, ref) {
  const dot = ref.indexOf('.'), group = ref.slice(0, dot), id = ref.slice(dot + 1);
  return ['commands', 'queries'].includes(group) ? list(contract?.[group]).find(row => row?.id === id) : undefined;
}

function linkedUserTexts(snapshot, byId, first) {
  const found = new Set(), visited = new Set();
  function visit(turn) {
    if (!turn || turn.status === 'blocked' || visited.has(turn.requestId)) return;
    visited.add(turn.requestId);
    if (turn.intent !== 'revoke-default' && text(turn.text)) found.add(text(turn.text));
    for (const answer of list(turn.answers)) if (text(answer?.text)) found.add(text(answer.text));
    visit(byId.get(turn.intakeRequestId ?? turn.feedbackRequestId ?? turn.result?.preview?.parentRequestId));
    for (const id of list(turn.result?.preview?.steps)) if (id !== turn.requestId) visit(byId.get(id));
  }
  visit(snapshot.request ? byId.get(snapshot.request) : snapshot.number === 1 ? first : null);
  return found;
}

function exactAliasInClause(clause, alias) {
  if (!alias) return false;
  if (/^[a-z0-9_-]+$/iu.test(alias)) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9_])${escaped}(?=$|[^a-z0-9_])`, 'iu').test(clause);
  }
  return clause.includes(alias);
}

function roleGranted(item, original, role) {
  const alias = text(original.labels?.roles?.[role]) || role;
  // An overlapping role label cannot be resolved reliably by substring.
  if (list(original.contract?.roles).some(other => other !== role &&
    [text(original.labels?.roles?.[other]), other].some(value => value && value !== alias && value.includes(alias)))) return false;
  const clauses = `${text(item.label)}。${text(item.summary)}`.split(/[,，;；。.!?！？\n]+/u);
  const relevant = clauses.filter(clause => exactAliasInClause(clause, alias));
  const negative = /不|无|未|禁止|不得|排除|除了|除外|仅|只有|\b(?:no|not|cannot|can't|never|deny|denied|except|unless|only)\b/iu;
  if (relevant.some(clause => negative.test(clause))) return false;
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const boundary = /^[a-z0-9_-]+$/iu.test(alias) ? '(?:^|[^a-z0-9_])' : '';
  const suffix = /^[a-z0-9_-]+$/iu.test(alias) ? '(?![a-z0-9_])' : '';
  // Require the alias itself to occupy a granting subject position. Merely
  // mentioning a role elsewhere in an affirmative sentence proves nothing.
  const subjectGrant = new RegExp(`${boundary}${escaped}${suffix}\\s*(?:角色|身份|人员|用户|们)?\\s*(?:(?:都|均|也|皆)\\s*)?(?:可以|能够|有权|允许|能|可|\\b(?:can|may)\\b)`, 'iu');
  return relevant.some(clause => subjectGrant.test(clause));
}

function targetEntities(op) {
  return [...new Set([op?.entity, op?.target?.entity, ...list(op?.effects).map(effect => effect?.entity)].filter(Boolean))].sort();
}

function alternatives(contract, ref, role, entities) {
  const group = ref.slice(0, ref.indexOf('.'));
  return list(contract?.[group]).some(op => `${group}.${op?.id}` !== ref && list(op?.roles).includes(role) &&
    targetEntities(op).some(entity => entities.includes(entity)) && op?.guard !== false && op?.where !== false);
}

function newOperationSources(snapshot, previous, op, byId, first) {
  const known = linkedUserTexts(snapshot, byId, first);
  const previousTexts = new Set(list(previous.contract?.sources).map(source => text(source?.text)).filter(Boolean));
  const bySource = new Map(list(snapshot.contract?.sources).filter(source => source?.kind !== 'question').map(source => [source?.id, source]));
  return list(op?.sources).filter(id => {
    const value = text(bySource.get(id)?.text);
    return value && known.has(value) && !previousTexts.has(value);
  });
}

export function defaultRelevance(item, { spec, versions, turns }) {
  if (!item || item.origin === 'user' || item.active === false || item.revocationRequested ||
      !['provisional', 'accepted'].includes(item.decisionStatus) || item.attribution !== 'recorded' || !text(item.sourceRef)) return undefined;
  const snapshots = list(versions).filter(v => Number.isFinite(v?.number) && v.number <= spec?.number && v.contract)
    .sort((a, b) => a.number - b.number);
  if (!snapshots.length || snapshots.at(-1).number !== spec.number || digest(snapshots.at(-1).contract) !== digest(spec.contract)) return undefined;
  const byId = new Map(list(turns).filter(turn => turn?.requestId).map(turn => [turn.requestId, turn]));
  const first = list(turns).find(turn => turn?.initial && turn.status !== 'blocked');
  const sourceId = text(item.sourceRef).replace(/\/turn$/u, '');
  if (!byId.has(sourceId)) return undefined;
  const originIndex = snapshots.findIndex(snapshot => {
    const owner = snapshot.request ? byId.get(snapshot.request) : snapshot.number === 1 ? first : null;
    const linked = linkedUserTexts(snapshot, byId, first);
    const source = byId.get(sourceId);
    if (!owner || (!linked.has(text(source?.text)) && owner.requestId !== sourceId)) return false;
    return list(snapshot.aiDefaults).some(entry => entry?.id === item.id && text(entry.summary) === text(item.summary) &&
      text(entry.label) === text(item.label) && (!entry.sourceRef || entry.sourceRef === item.sourceRef));
  });
  if (originIndex < 0 || originIndex === snapshots.length - 1) return undefined;
  const origin = snapshots[originIndex];
  const rawRefs = list(item.ruleRefs);
  if (rawRefs.length !== 1) return undefined;
  const ref = resolveCanonicalRuleRef(origin.contract, rawRefs[0]);
  if (!ref || resolveCanonicalRuleRef(spec.contract, rawRefs[0]) !== ref) return undefined;
  const old = operation(origin.contract, ref), current = operation(spec.contract, ref);
  if (!old || !current) return undefined;
  const entities = targetEntities(old);
  if (!entities.length || JSON.stringify(entities) !== JSON.stringify(targetEntities(current))) return undefined;
  const role = list(old.roles).find(value => list(spec.contract.roles).includes(value) && roleGranted(item, origin, value) &&
    (!list(current.roles).includes(value) || (current.guard === false && old.guard !== false) || (current.where === false && old.where === true)) &&
    !alternatives(spec.contract, ref, value, entities));
  if (!role) return undefined;
  const basis = !list(current.roles).includes(role) ? 'role_removed' : 'condition_denied';
  const wasContradicted = op => basis === 'role_removed' ? !list(op?.roles).includes(role)
    : op?.guard === false || op?.where === false;
  // Find the last transition into the currently contradictory state, so a
  // later restoration is never hidden by an earlier removal.
  let transition;
  for (let i = originIndex + 1; i < snapshots.length; i++) {
    const before = operation(snapshots[i - 1].contract, ref), after = operation(snapshots[i].contract, ref);
    if (!before || !after || wasContradicted(before) || !wasContradicted(after)) continue;
    const sourceRefs = newOperationSources(snapshots[i], snapshots[i - 1], after, byId, first);
    transition = sourceRefs.length ? { changedVersion: snapshots[i].number, sourceRefs } : undefined;
  }
  if (!transition) return undefined;
  return { status: 'historical_conflict', basis, originalVersion: origin.number, changedVersion: transition.changedVersion,
    ruleRef: ref, role, roleLabel: text(origin.labels?.roles?.[role]) || role, sourceRefs: transition.sourceRefs };
}
