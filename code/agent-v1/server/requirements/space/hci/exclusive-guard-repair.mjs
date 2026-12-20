import {canonicalHash} from '../../identity.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {buildCandidates} from '../materialize.mjs';

const same = (left, right) => canonicalHash(left) === canonicalHash(right);
const terms = expression => expression?.op === 'all' ? expression.args.flatMap(terms) : expression ? [expression] : [];
const includes = (expressions, needle) => expressions.some(item => same(item, needle));

/** Move a duplicated equality into its owning exclusive alternative, retaining the shared bound. */
export function relocateExclusiveBound(space, proposed, {holeId, value}) {
  const hole = space.holes.find(item => item.id === holeId);
  const previous = chooseWorkingCandidate(buildCandidates(space), space);
  const priorValue = previous?.assignment[holeId];
  const alternatives = hole?.alternatives ?? [];
  if (!priorValue || priorValue === value || alternatives.length !== 2 || !alternatives.some(item => item.id === value)) return null;
  const fragmentActions = alternatives.map(alternative => (space.fragments ?? [])
    .filter(fragment => alternative.fragmentId === fragment.id).flatMap(fragment => fragment.model?.actions ?? []));
  const selectedFragments = new Set(alternatives.map(item => item.fragmentId));
  if (space.holes.some(other => other.id !== holeId && (other.alternatives ?? []).some(item => selectedFragments.has(item.fragmentId)))) return null;
  const priorActions = fragmentActions[alternatives.findIndex(option => option.id === priorValue)];
  const nextActions = fragmentActions[alternatives.findIndex(option => option.id === value)];
  if (!priorActions || !nextActions) return null;
  const moves = [];
  for (const base of space.base.model.actions) {
    if (space.fragments.some(fragment => !selectedFragments.has(fragment.id) && fragment.model?.actions?.some(item => item.id === base.id))) continue;
    const priorPatches = priorActions.filter(item => item.id === base.id);
    const nextPatches = nextActions.filter(item => item.id === base.id);
    if (priorPatches.length !== 1 || nextPatches.length !== 1 || priorPatches[0].guardMode || nextPatches[0].guardMode) continue;
    const baseTerms = terms(base.guard);
    const priorGuards = terms(priorPatches[0].guard);
    const nextGuards = terms(nextPatches[0].guard);
    const relocatable = baseTerms.filter(term => {
      if (term.op !== 'compare' || term.operator !== 'eq' || term.left?.op !== 'field' ||
        !base.inputFields.some(field => field.id === term.left.id && field.valueType.kind === 'integer') ||
        !includes(priorGuards, term) || includes(nextGuards, term)) return false;
      const bound = {...term, operator: 'lte'};
      return includes(baseTerms, bound) && includes(nextGuards, bound);
    });
    if (relocatable.length === 1) moves.push({actionId: base.id, equality: relocatable[0]});
  }
  if (moves.length !== 1) return null;
  const [move] = moves;
  const revised = structuredClone(proposed);
  const action = revised.base.model.actions.find(item => item.id === move.actionId);
  const remove = expression => {
    if (same(expression, move.equality)) return null;
    if (expression.op !== 'all') return expression;
    const args = expression.args.map(remove).filter(Boolean);
    return args.length === 1 ? args[0] : {...expression, args};
  };
  action.guard = remove(action.guard);
  const domain = buildCandidates(revised);
  const repaired = chooseWorkingCandidate(domain, revised);
  if (!repaired || domain.invalidCandidates.length || repaired.assignment[holeId] !== value) return null;
  return {space: revised, move};
}
