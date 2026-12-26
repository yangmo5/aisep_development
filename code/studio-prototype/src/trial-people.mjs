import { label, term } from '../../agent-v1/ui/shared/kernel-vocabulary.js'
import { trialAliasNames as names } from './studio-helpers.mjs'

// Display aliases only. The Kernel remains the sole source of identities and permissions.
const palette = ['a', 'b', 'c', 'd', 'e', 't']
const aliases = [
  names.a,
  names.b,
  names.c,
  names.d,
  names.e,
  '徐悦',
  '李然',
  '顾安',
  '方晨',
  '叶青',
]
const english = [
  'Lin Xia',
  'Chen Chen',
  'Zhou Ning',
  'Su Qing',
  'Xu Yan',
  'Xu Yue',
  'Li Ran',
  'Gu An',
  'Fang Chen',
  'Ye Qing',
]
export function trialPeople(kernel, zh) {
  const view = kernel?.preview ?? kernel?.current
  if (!view || !kernel.actors?.length) return []
  // Allocate by first appearance. A preview may add, remove or reorder roles.
  const roles = [
    ...new Set(
      [...(kernel.history ?? []), kernel.current, view].flatMap(
        (revision) => revision?.contract?.roles ?? [],
      ),
    ),
  ]
  return kernel.actors.map(({ id, roles: assigned }, i) => {
    const key = assigned[0]
    const slot = roles.indexOf(key)
    const number = id === `${key}-1` ? 0 : id === `${key}-2` ? 1 : -1
    const index = slot < 0 || number < 0 ? roles.length * 2 + i : 2 * slot + number
    const name =
      (zh ? aliases : english)[index] ?? (zh ? `试用者 ${index + 1}` : `Tester ${index + 1}`)
    const role = assigned
      .map((r) => {
        const val = term(view.labels, 'roles', r, zh, label(r, zh))
        return /^(你|您|我|本人|自己|[我你您]自己|你们|我们|i|me|myself|you|yourself|user)$/i.test(val)
          ? zh
            ? '用户'
            : 'User'
          : val
      })
      .join(zh ? '、' : ', ')
    return {
      id,
      name,
      role,
      initial: index < aliases.length ? name[0] : String(index + 1),
      color: palette[index % palette.length],
    }
  })
}

// Describe only literal, unfiltered reads or an exact creator predicate. The
// menu never inspects other people's data or changes the Kernel's permissions.
export function trialScope(kernel) {
  const queries = (kernel?.preview ?? kernel?.current)?.contract?.queries
  const actors = kernel?.actors
  if (!queries?.length || !actors?.length) return 'unknown'
  const visibleToAll = (q) => actors.every((a) => a.roles.some((role) => q.roles.includes(role)))
  const shared = (q) => !q.impl && !q.input?.length && q.where === true && visibleToAll(q)
  if (queries.every(shared)) return 'shared'
  if (queries.some(shared)) return 'mixed'
  const own = (q) => {
    if (
      q.impl ||
      !visibleToAll(q) ||
      !Array.isArray(q.where) ||
      q.where.length !== 3 ||
      q.where[0] !== 'eq'
    )
      return false
    const [, a, b] = q.where
    const creator = (term) =>
      Array.isArray(term) && term.length === 2 && term[0] === 'row' && term[1] === '_createdBy'
    const self = (term) => Array.isArray(term) && term.length === 1 && term[0] === 'actor.id'
    return (creator(a) && self(b)) || (creator(b) && self(a))
  }
  return queries.every(own) ? 'own' : 'unknown'
}
