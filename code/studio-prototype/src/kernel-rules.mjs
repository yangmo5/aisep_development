import { label, term } from '../../agent-v1/ui/shared/kernel-vocabulary.js'
import { independentStatus } from '../../agent-v1/ui/shared/independent-status.js'

export const list = (value) => Array.isArray(value) ? value : []
export const groups = ['commands', 'queries', 'entities', 'invariants', 'roles']
const captions = {
  commands: ['命令', 'Commands'], queries: ['查询', 'Queries'], entities: ['数据对象', 'Entities'],
  invariants: ['整体约束', 'Invariants'], roles: ['角色', 'Roles'], extern: ['扩展', 'Extensions'],
}
export const groupTitle = (kind, t) => captions[kind] ? t(...captions[kind]) : kind
export const ruleTitle = (spec, kind, id, t) => term(spec?.labels, kind, id, t(true, false), label(id, t(true, false)))

export function revisionChoices(kernel, turns = [], attempts = false) {
  const versions = [...list(kernel?.history), kernel?.current].filter((spec) => spec?.contract)
  const revisions = versions.flatMap((spec) => {
    const requestId = spec.request ?? (spec.number === 1 ? turns.find((turn) => turn.initial)?.requestId : undefined)
    const current = spec === kernel.current
    const appearances = list(spec.appearances)
    const original = {
      key: requestId ?? `version-${spec.number}`, requestId, spec,
      state: current ? 'current' : 'history', active: current && !appearances.length,
    }
    const pages = appearances.map((id, index) => ({
      key: id, requestId: id, spec, page: index + 1, state: 'appearance',
      active: current && index === appearances.length - 1,
    }))
    return [original, ...pages]
  }).reverse()
  if (attempts) {
    for (const [index, turn] of turns.entries()) {
      if (!turn.requestId || revisions.some((item) => item.requestId === turn.requestId)) continue
      if (turn.requestId === kernel?.preview?.request) continue
      const blocked = turn.status === 'blocked'
      if (!blocked && turn.status !== 'note') continue
      const position = revisions.findIndex((item) => turns.findIndex((entry) => entry.requestId === item.requestId) < index)
      const entry = { key: turn.requestId, requestId: turn.requestId, turn, state: blocked ? 'blocked' : 'inactive' }
      revisions.splice(position < 0 ? revisions.length : position, 0, entry)
    }
  }
  const candidate = kernel?.preview
  if (candidate?.contract) revisions.unshift({
    key: candidate.request ?? 'preview', requestId: candidate.request, spec: candidate, state: 'preview',
    baseNumber: kernel.current?.number,
  })
  return revisions
}

export function revisionFor(revisions, requestId) {
  return requestId ? revisions.find((item) => item.requestId === requestId || item.key === requestId) : revisions[0]
}

export function revisionTitle(item, t) {
  const number = item.baseNumber ?? item.spec?.number
  const version = Number.isSafeInteger(number) ? `V${number}` : ''
  switch (item.state) {
    case 'preview': return item.spec.presentationOnly
      ? t(`${version} · 页面预览`, `${version} · Page preview`)
      : t(`${version} 基础上的预览`, `Preview of changes to ${version}`)
    case 'appearance': return t(`${version} · 页面修订 ${item.page}`, `${version} · Page revision ${item.page}`)
    case 'current': return item.active ? t(`${version} · 已采用`, `${version} · Adopted`)
      : t(`${version} · 初始页面`, `${version} · Original page`)
    case 'blocked': return t('未落实的改动', 'Blocked change')
    case 'inactive': return t('无可用快照的轮次', 'Request without a snapshot')
    default: return t(`${version} · 历史`, `${version} · History`)
  }
}

export function comparisonBase(revision, revisions) {
  if (revision.state === 'preview') return revisions.find((item) => item.active)
  if (revision.state === 'appearance') {
    return revisions.find((item) => item.spec === revision.spec && (item.page ?? 0) === revision.page - 1)
  }
  if (!revision.spec) return
  // Versions are listed with the last adopted page first. Skip unavailable versions.
  return revisions.find((item) => item.spec?.number === revision.spec.number - 1)
}

export function sourceRequest(revision) {
  if (!revision?.spec) return null
  if (revision.active) return undefined
  return revision.requestId ?? null
}

const pointer = (parts) => '/' + parts.map((part) => String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('/')
const pathParts = (path) => typeof path !== 'string' ? [] : path.startsWith('/')
  ? path.slice(1).split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
  : path.replace(/^\$\.?/, '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)

export function rulesOf(contract, kind) {
  return list(contract?.[kind]).map((value, index) => ({
    kind, id: kind === 'roles' ? value : value.id, value, path: pointer([kind, index]),
  }))
}

export function atPath(value, path) {
  for (const key of pathParts(path)) {
    if (value == null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined
    value = value[key]
  }
  return value
}

export function pickRule(contract, focus = {}) {
  const parts = pathParts(focus.path)
  const kind = focus.kind ?? (groups.includes(parts[0]) ? parts[0] : undefined)
  if (kind && !groups.includes(kind)) return null
  const entries = kind ? rulesOf(contract, kind) : groups.flatMap((group) => rulesOf(contract, group))
  // An incoming path may use an index or a stable ID. An explicit ID always wins.
  const entry = focus.id || parts[1]
    ? entries.find((item) => focus.id ? item.id === focus.id
      : item.id === parts[1] || item.path === pointer(parts.slice(0, 2)))
    : entries[0]
  if (!entry) return null
  const matches = parts[0] === entry.kind && (parts[1] === entry.id || pointer(parts.slice(0, 2)) === entry.path)
  const path = matches ? entry.path + (parts.length > 2 ? pointer(parts.slice(2)) : '') : entry.path
  return { ...entry, sourcePath: atPath(contract, path) !== undefined ? path : entry.path,
    pathMissing: !!focus.path && (!matches || atPath(contract, path) === undefined) }
}

export function ruleFocus(revision, entry, path = entry.path, file) {
  return { requestId: revision.requestId ?? (revision.active ? undefined : revision.key), kind: entry.kind,
    id: entry.id, path, file }
}

function equal(left, right) {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && equal(left[key], right[key]))
}

function difference(before, after, suffix = '') {
  if (equal(before, after)) return []
  const arrays = Array.isArray(before) && Array.isArray(after)
  const objects = before && after && typeof before === 'object' && typeof after === 'object'
    && !Array.isArray(before) && !Array.isArray(after)
  if (objects || (arrays && before.length === after.length)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      difference(before[key], after[key], suffix + pointer([key])))
  }
  return [{ suffix, before, after }]
}

export function compareRules(base, next) {
  const changed = [], unchanged = []
  if (!base?.contract || !next?.contract) return { changed, unchanged }
  for (const kind of groups) {
    const before = new Map(rulesOf(base.contract, kind).map((entry) => [entry.id, entry]))
    const after = new Map(rulesOf(next.contract, kind).map((entry) => [entry.id, entry]))
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(id), current = after.get(id)
      if (!old || !current) {
        changed.push({ kind, id, status: old ? 'removed' : 'added', old, current,
          fields: [{ suffix: '', before: old?.value, after: current?.value }] })
        continue
      }
      if (kind === 'roles') { unchanged.push(current); continue }
      // Use the same business boundary as diffRules. Citations are available in the source files.
      const { id: oldId, sources: oldSources, ...previous } = old.value
      const { id: newId, sources: newSources, ...candidate } = current.value
      const fields = difference(previous, candidate)
      if (fields.length) changed.push({ kind, id, status: 'changed', old, current, fields })
      else unchanged.push(current)
    }
  }
  for (const change of list(base === next ? [] : next.changes).filter((entry) => entry.group === 'extern')) {
    changed.push({ kind: 'extern', id: change.id, status: change.kind, fields: [] })
  }
  return { changed, unchanged }
}

const comparisons = { eq: '=', ne: '≠', lt: '<', lte: '≤', gt: '>', gte: '≥', add: '+', sub: '−', mul: '×', div: '÷', mod: '%' }
export function expressionText(value, t, depth = 0) {
  if (!Array.isArray(value)) return JSON.stringify(value) ?? '—'
  const [op, a, b] = value
  if (depth >= 4) return JSON.stringify(value)
  const child = (part) => expressionText(part, t, depth + 1)
  if (op === 'row' || op === 'input') {
    const prefix = op === 'input' ? t('输入', 'input') : b === 1 ? t('外层行', 'outer row') : t('记录', 'row')
    return `${prefix}.${a}`
  }
  if (op === 'actor.id') return t('当前身份 ID', 'current actor ID')
  if (op === 'actor.attr') return `${t('身份属性', 'actor attribute')}.${a}`
  if (op === 'now') return t('执行时间', 'execution time')
  if (op === 'not') return `${t('不满足', 'NOT')} (${child(a)})`
  if (op === 'and' || op === 'or') {
    const join = op === 'and' ? t(' 且 ', ' AND ') : t(' 或 ', ' OR ')
    return value.slice(1).map((part) => `(${child(part)})`).join(join)
  }
  if (op === 'if') return t(`若 ${child(a)}，则 ${child(b)}，否则 ${child(value[3])}`, `If ${child(a)}, then ${child(b)}, else ${child(value[3])}`)
  if (Object.hasOwn(comparisons, op)) {
    const infix = `${child(a)} ${comparisons[op]} ${child(b)}`
    return depth ? `(${infix})` : infix
  }
  return `${op}(${value.slice(1).map(child).join(', ')})`
}

export function commandBranches(entry) {
  return list(entry.value.effects).flatMap((effect, index) => Object.entries(effect.set ?? {})
    .flatMap(([field, value]) => Array.isArray(value) && value[0] === 'if' ? [{
      entity: effect.entity, field, condition: value[1], yes: value[2], no: value[3],
      path: entry.path + pointer(['effects', index, 'set', field]),
    }] : []))
}

export const refEntity = (type) => /^ref\(([A-Za-z][A-Za-z0-9_]*)\)$/.exec(type)?.[1]

export function dataRelations(contract) {
  return rulesOf(contract, 'entities').flatMap((entry) => list(entry.value.fields).flatMap((field, index) => {
    const target = refEntity(field.type)
    return target ? [{ from: entry.id, target, field: field.id, path: `${entry.path}/fields/${index}` }] : []
  }))
}

export function ruleEntities(entry) {
  const entities = new Set()
  const rule = entry.value
  if (entry.kind === 'queries') entities.add(rule.entity)
  if (entry.kind === 'commands') {
    if (rule.target) entities.add(rule.target.entity)
    for (const field of list(rule.modifies)) entities.add(field.split('.')[0])
    for (const effect of list(rule.effects)) entities.add(effect.entity)
  }
  for (const field of list(rule.input)) {
    const target = refEntity(field.type)
    if (target) entities.add(target)
  }
  function read(expression) {
    if (!Array.isArray(expression)) return
    if (['exists', 'count', 'sum'].includes(expression[0])) entities.add(expression[1])
    expression.slice(1).forEach(read)
  }
  read(rule.guard)
  read(rule.where)
  read(rule.check)
  for (const expression of list(rule.ensures)) read(expression)
  for (const effect of list(rule.effects)) Object.values(effect.set ?? {}).forEach(read)
  return [...entities]
}

export function checkEvidence(revision, turn) {
  const pageOnly = revision.state === 'appearance' || revision.spec?.presentationOnly === true
  const check = revision.spec?.verification ?? (!pageOnly ? turn?.result?.verification : undefined)
  const facts = independentStatus(check)
  const failures = list(turn?.result?.viewFailures).map(({ error }) => error?.code)
    .filter((code) => code === 'UI_INVALID' || code === 'VIEW_INTERRUPTED')
  const status = facts.unresolved || check?.revisionError || check?.accessScope ? 'failed'
    : facts.reasonsDiffer ? 'different' : facts.passed ? 'passed' : 'unmeasured'
  return { status, count: facts.count, pageOnly, failures }
}
