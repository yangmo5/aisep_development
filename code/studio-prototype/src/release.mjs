import { pendingChanges } from './intake.mjs'
import { title, tr } from './model.mjs'
export { quoteTotal } from './calculator.mjs'

const sameRules = (a, b) =>
  a &&
  b &&
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([k, v]) => b[k] === v)
export function snapshot(p, en) {
  if (pendingChanges(p).length) throw Error('PENDING')
  if (!p.kind || p.preview || p.question || !sameRules(p.rules, p.versions.at(-1)))
    throw Error('No adopted version')
  return {
    project: p.id,
    kind: p.kind,
    number: p.versions.length,
    title: title(p, tr(en)),
    rules: { ...p.rules },
    en: !!en,
  }
}
export function releaseMatches(p, spec) {
  return (
    !!spec &&
    !pendingChanges(p).length &&
    !p.preview &&
    spec.project === p.id &&
    p.kind === spec.kind &&
    spec.number === p.versions.length &&
    sameRules(spec.rules, p.rules) &&
    sameRules(p.rules, p.versions.at(-1))
  )
}
