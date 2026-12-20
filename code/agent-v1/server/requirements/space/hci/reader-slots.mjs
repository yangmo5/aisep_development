import {assertedSources} from './source-conditions.mjs';
import {stageAccessFacts} from './source-stage-access.mjs';

// Resolve named people without collapsing them into a role. “评委甲、乙”
// can be compiled as two roles or two participants of one role, not a mix.
export function readerSlots(names, roles) {
  const matches = name => roles.filter(role => role.name === name);
  const exact = names.map(matches);
  if (exact.every(group => group.length === 1)) return exact.map(([role]) => ({roleId: role.id, number: 1}));
  const stem = names[0].slice(0, -1);
  if (exact.some(group => group.length) || !stem || names.length < 2 ||
      !names.every((name, i) => name === stem + '甲乙丙丁'[i])) return;
  const common = matches(stem);
  if (common.length === 1) return names.map((_, i) => ({roleId: common[0].id, number: i + 1}));
}

// The caller preserves extra actors explicitly used in examples.
// Otherwise use the named participants. An automatically generated “can read this row” guard alone is not
// a reason to turn two individually named handlers into four people.
export function handoffPeople(space, roles) {
  const counts = new Map();
  if (space.id !== 'space.llm.rules') return counts;
  const [claim] = stageAccessFacts(assertedSources(space.sources ?? []));
  if (!claim || claim.uncertain) return counts;
  const {author, readers} = claim.condition;
  const owner = roles.find(role => role.name === author);
  if (owner) counts.set(owner.id, 2);
  for (const person of readerSlots(readers, roles) ?? []) {
    counts.set(person.roleId, Math.max(counts.get(person.roleId) ?? 0, person.number));
  }
  return counts;
}
