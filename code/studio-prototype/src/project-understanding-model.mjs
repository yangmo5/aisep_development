import { label, term } from '../../shared/kernel-vocabulary.js'
import { constraintCondition, ruleRows } from '../../shared/studio/kernel-understanding.js'

const list = (value) => Array.isArray(value) ? value : []
const unique = (values) => [...new Set(values.filter(Boolean))]

// Sources describe provenance. They are not themselves business-rule changes.
function comparable(value) {
  if (Array.isArray(value)) return value.map(comparable)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).filter((key) => key !== 'sources').sort()
    .map((key) => [key, comparable(value[key])]))
}

const same = (left, right) => JSON.stringify(comparable(left)) === JSON.stringify(comparable(right))

const displayName = (spec, group, id, zh) => term(spec?.labels, group, id, zh,
  group === 'invariants' ? (zh ? '共同约束（影响待核对）' : 'Shared constraint (impact unconfirmed)') : label(id, zh))

function normalizedSpec(spec) {
  const contract = spec?.contract
  if (!contract) return null
  return {
    ...spec,
    changes: list(spec.changes),
    contract: {
      ...contract,
      roles: list(contract.roles), entities: list(contract.entities), commands: list(contract.commands),
      queries: list(contract.queries), invariants: list(contract.invariants),
      scenarios: list(contract.scenarios), gaps: list(contract.gaps), sources: list(contract.sources),
    },
  }
}

function changesBetween(spec, previous, zh) {
  if (!previous?.contract) return []
  const result = []
  // Acceptance examples are evidence, not independently adopted business rules.
  const groups = ['roles', 'entities', 'commands', 'queries', 'invariants']
  for (const group of groups) {
    const idOf = (item) => typeof item === 'string' ? item : item?.id
    const before = new Map(list(previous.contract[group]).map((item) => [idOf(item), item]).filter(([id]) => id))
    const after = new Map(list(spec.contract[group]).map((item) => [idOf(item), item]).filter(([id]) => id))
    for (const [id, item] of after) {
      const prior = before.get(id)
      if (!prior) {
        result.push({ group, id, kind: 'added', parts: [], label: displayName(spec, group, id, zh) })
      } else if (!same(prior, item)) {
        const keys = typeof item === 'object' && typeof prior === 'object'
          ? unique([...Object.keys(prior), ...Object.keys(item)]).filter((key) => key !== 'sources' && !same(prior[key], item[key]))
          : []
        result.push({ group, id, kind: 'changed', parts: keys, label: displayName(spec, group, id, zh) })
      }
    }
    for (const [id] of before) if (!after.has(id)) {
      result.push({ group, id, kind: 'removed', parts: [], label: displayName(previous, group, id, zh) })
    }
  }
  return result
}

function findReads(expression, scope, known, reads) {
  if (!Array.isArray(expression)) return
  const [op, first] = expression
  if (['exists', 'count', 'sum'].includes(op) && typeof first === 'string') {
    if (known.has(first)) reads.add(first)
    for (const item of expression.slice(2)) findReads(item, { row: first, outer: scope.row }, known, reads)
    return
  }
  const row = expression[2] === 1 ? scope.outer : scope.row
  if (op === 'row' && known.has(row)) reads.add(row)
  for (const item of expression.slice(1)) findReads(item, scope, known, reads)
}

function describeValue(value, { spec, zh, entity, command, rowEntity, outerEntity, writeField }) {
  const name = (group, id, fallback = label(id, zh)) => term(spec.labels, group, id, zh, fallback)
  const field = (id, owner = entity) => name('fields', `${owner}.${id}`, name('fields', id))
  const input = (id) => name('inputs', `${command}.${id}`, name('inputs', id, field(id)))
  if (!Array.isArray(value)) {
    if (typeof value === 'boolean') return zh ? (value ? '是' : '否') : (value ? 'yes' : 'no')
    if (value == null) return zh ? '空' : 'empty'
    return name('values', `${entity}.${writeField}.${value}`,
      name('values', `${writeField}.${value}`, name('values', String(value), String(value))))
  }
  const [op, left, right] = value
  if (op === 'row') return field(left, right === 1 ? outerEntity : rowEntity)
  if (op === 'input') return input(left)
  const context = { spec, zh, entity, command, rowEntity, outerEntity, writeField }
  const symbols = { add: '+', sub: '−', mul: '×', div: '÷' }
  if (symbols[op]) return `${describeValue(left, context)} ${symbols[op]} ${describeValue(right, context)}`
  if (op === 'if') {
    const condition = describeCondition(value[1], context)
    if (condition) return zh
      ? `${condition}时为${describeValue(value[2], context)}，否则为${describeValue(value[3], context)}`
      : `${describeValue(value[2], context)} when ${condition}; otherwise ${describeValue(value[3], context)}`
  }
  return zh ? '按已定义的计算结果' : 'the defined calculation'
}

function describeCondition(expression, context) {
  if (!Array.isArray(expression)) return ''
  const [op, left, right] = expression
  if (op === 'and' || op === 'or') {
    const parts = expression.slice(1).map((part) => describeCondition(part, context))
    return parts.every(Boolean) ? parts.join(context.zh ? (op === 'and' ? '且' : '或') : (op === 'and' ? ' and ' : ' or ')) : ''
  }
  const operators = context.zh ? { eq: '为', ne: '不为', gt: '大于', gte: '至少为', lt: '小于', lte: '不超过' }
    : { eq: 'is', ne: 'is not', gt: 'is greater than', gte: 'is at least', lt: 'is less than', lte: 'is at most' }
  if (!operators[op]) return ''
  return `${describeValue(left, context)}${context.zh ? '' : ' '}${operators[op]}${context.zh ? '' : ' '}${describeValue(right, context)}`
}

function writesFor(command, spec, zh) {
  const result = []
  for (const effect of list(command.effects)) {
    if (!effect?.entity || !['insert', 'update', 'delete'].includes(effect.op)) continue
    const entityLabel = term(spec.labels, 'entities', effect.entity, zh, label(effect.entity, zh))
    const fields = Object.entries(effect.set ?? {})
    if (!fields.length) {
      const verb = effect.op === 'delete' ? (zh ? '删除' : 'Delete ') : effect.op === 'insert' ? (zh ? '新增' : 'Create ') : (zh ? '更新' : 'Update ')
      result.push({ entity: effect.entity, entityLabel, op: effect.op, field: null, description: verb + entityLabel })
    }
    for (const [field, value] of fields) {
      const fieldLabel = term(spec.labels, 'fields', `${effect.entity}.${field}`, zh, term(spec.labels, 'fields', field, zh, label(field, zh)))
      const explicitTarget = Object.hasOwn(effect, 'id')
      const rendered = describeValue(value, { spec, zh, entity: effect.entity, command: command.id, writeField: field,
        rowEntity: explicitTarget ? effect.entity : command.target?.entity, outerEntity: explicitTarget ? command.target?.entity : null })
      const context = { spec, zh, entity: effect.entity, command: command.id, writeField: field,
        rowEntity: explicitTarget ? effect.entity : command.target?.entity, outerEntity: explicitTarget ? command.target?.entity : null }
      const self = Array.isArray(value) && ['add', 'sub'].includes(value[0]) &&
        Array.isArray(value[1]) && value[1][0] === 'row' && value[1][1] === field && value[1].length === 2
      const amount = self ? describeValue(value[2], context) : ''
      const naturalResult = Array.isArray(value) && value[0] === 'input'
        ? (zh ? `填写${fieldLabel}` : `Set ${fieldLabel} from input`)
        : self
        ? (zh ? `${fieldLabel}${value[0] === 'add' ? '增加' : '减少'}${amount}` : `${fieldLabel} ${value[0] === 'add' ? 'increases' : 'decreases'} by ${amount}`)
        : (zh ? `${fieldLabel}变为${rendered}` : `${fieldLabel} becomes ${rendered}`)
      result.push({ entity: effect.entity, entityLabel, op: effect.op, field, fieldLabel,
        description: `${fieldLabel} → ${rendered}`, result: naturalResult, value, target: effect.id ?? null })
    }
  }
  return result
}

function allowedWritesFor(command, spec, zh) {
  if (!command.impl) return []
  return list(command.modifies).flatMap((entry) => {
    if (typeof entry !== 'string') return []
    const [entity, field, extra] = entry.split('.')
    if (!entity || !field || extra || !spec.contract.entities.some((item) => item.id === entity)) return []
    return [{ entity, field,
      entityLabel: term(spec.labels, 'entities', entity, zh, label(entity, zh)),
      fieldLabel: term(spec.labels, 'fields', `${entity}.${field}`, zh, term(spec.labels, 'fields', field, zh, label(field, zh))) }]
  })
}

function getRuleRows(spec, previous, zh) {
  try {
    if (spec.contract.roles.length) return ruleRows(spec, zh, previous)
    // A role-free utility still needs its declared conditions and results shown.
    const addAnonymousRole = (source) => source && ({ ...source, contract: { ...source.contract,
      roles: ['__unassigned__'],
      commands: source.contract.commands.map((item) => ({ ...item, roles: ['__unassigned__'] })),
      queries: source.contract.queries.map((item) => ({ ...item, roles: ['__unassigned__'] })),
    } })
    return ruleRows(addAnonymousRole(spec), zh, addAnonymousRole(previous))
  } catch { return [] }
}

export function actionConditionGroups(action, role = 'all') {
  const rows = list(action?.rows)
  const selected = role === 'all' ? rows : [rows.find((row) => row.role === role) ?? rows[0]].filter(Boolean)
  const grouped = new Map()
  for (const row of selected) {
    const key = JSON.stringify([row.condition, row.briefCondition, row.unavailable])
    const group = grouped.get(key) ?? { condition: row.condition, briefCondition: row.briefCondition, roles: [] }
    if (row.roleName && row.role !== '__unassigned__') group.roles.push(row.roleName)
    grouped.set(key, group)
  }
  return [...grouped.values()]
}

// Query permissions are per declared role and per query. A role omitted from
// one query is not evidence about unrelated queries or multi-role identities.
function queryAccess(query, spec, rows, zh) {
  const roles = spec.contract.roles.filter((role) => typeof role === 'string')
  const entries = roles.length ? roles : [null]
  return entries.map((role) => {
    const roleLabel = role === null ? '' : term(spec.labels, 'roles', role, zh, label(role, zh))
    if (role !== null && !list(query.roles).includes(role)) return { role, roleLabel, status: 'not_granted', condition: '' }
    const row = rows.find((item) => item.group === 'queries' && item.id === query.id &&
      (role === null ? item.role === '__unassigned__' : item.role === role))
    if (!row) return { role, roleLabel, status: 'unknown', condition: '' }
    if (row.unavailable) return { role, roleLabel, status: 'no_matches', condition: '', fullCondition: row.condition }
    return { role, roleLabel, status: 'granted', condition: row.briefCondition || row.condition,
      fullCondition: row.condition }
  })
}

function scopeText(access, zh, full = false) {
  return access.map((item) => {
    const prefix = item.roleLabel
    if (item.status === 'not_granted') return zh ? `${prefix}未获查看权限` : `${prefix} has not been granted this view`
    if (item.status === 'no_matches') return zh ? `${prefix}查询无匹配记录` : `${prefix} has no matching records`
    if (item.status === 'unknown') return zh ? `${prefix}的查看范围待核对` : `${prefix} view scope is unconfirmed`
    const condition = full ? item.fullCondition || item.condition : item.condition
    return zh ? `${prefix}${prefix ? '可查看' : ''}${condition}` : `${prefix}${prefix ? ' can view ' : ''}${condition}`
  }).join(zh ? ' · ' : ' · ')
}

function queryScopeChanges(queries, previous, oldRows, zh) {
  if (!previous) return []
  return queries.flatMap((query) => {
    const old = previous.contract.queries.find((item) => item.id === query.id)
    if (!old) return []
    const beforeAccess = queryAccess(old, previous, oldRows, zh)
    const afterAccess = query.access
    const projection = (items) => items.map(({ role, roleLabel, status, fullCondition }) => [role, roleLabel, status, fullCondition])
    const conditionChanged = !same(old.where ?? true, query.definition.where ?? true)
    if (!conditionChanged && same(projection(beforeAccess), projection(afterAccess))) return []
    let before = scopeText(beforeAccess, zh), after = scopeText(afterAccess, zh)
    if (before === after && !same(projection(beforeAccess), projection(afterAccess))) {
      before = scopeText(beforeAccess, zh, true); after = scopeText(afterAccess, zh, true)
    }
    if (before === after && conditionChanged) {
      before = zh ? '之前的查看范围' : 'Previous view scope'
      after = zh ? '查看范围已调整，请查看文字细则' : 'View scope changed; see detailed rules'
    }
    return [{ kind: 'queryScope', queryId: query.id, queryLabel: query.label,
      before: { text: before, access: beforeAccess }, after: { text: after, access: afterAccess } }]
  })
}

export function selectTrialObservations({ observations, scope, actor, isHistory = false } = {}) {
  if (isHistory || !scope || !actor) return []
  return list(observations).filter((entry) => entry?.scope === scope && entry.actor === actor && Array.isArray(entry.rows))
}

export function pickObservedRow(observation, entity, reference) {
  const rows = list(observation?.rows)
  if (reference?.entity === entity && reference?.id != null) {
    const row = rows.find((item) => item?._id === reference.id)
    return { row: row ?? null, kind: row ? 'selected' : 'selected-missing' }
  }
  return { row: rows[0] ?? null, kind: rows.length ? 'first' : 'empty' }
}

// A query's first result has no implied relationship to another query's first
// result. Join only a selected record's declared ref field and an observed ID.
export function buildTrialReadback({ observations, spec, reference } = {}) {
  if (!reference?.entity || reference.id == null || !spec?.contract) return { kind: 'unselected', entries: [] }
  const queries = new Map(list(spec.contract.queries).map((query) => [query.id, query]))
  const observed = list(observations).flatMap((observation) => {
    const query = queries.get(observation?.query)
    return query?.entity && Array.isArray(observation.rows) ? [{ query, observation }] : []
  })
  const findRow = (entity, id) => {
    for (const { query, observation } of [...observed].reverse()) {
      if (query.entity !== entity) continue
      const row = observation.rows.find((item) => item?._id === id)
      if (row) return { entity, query, row }
    }
    return null
  }
  const selected = findRow(reference.entity, reference.id)
  if (!selected) return { kind: 'selected-missing', entries: [] }
  const entries = [{ ...selected, kind: 'selected' }]
  const source = list(spec.contract.entities).find((entity) => entity.id === reference.entity)
  for (const field of list(source?.fields)) {
    const target = /^ref\(([^)]+)\)$/u.exec(field.type ?? '')?.[1]
    if (!target || !Object.hasOwn(selected.row, field.id) || selected.row[field.id] == null) continue
    const related = findRow(target, selected.row[field.id])
    if (related && !entries.some((entry) => entry.entity === related.entity && entry.row._id === related.row._id)) {
      entries.push({ ...related, kind: 'related', viaField: field.id })
    }
  }
  return { kind: 'selected', entries }
}

// Only draw a continuous lane through an unambiguous, evidenced edge.
// Branches keep their separate prerequisite labels; cycles are not linearized.
export function buildEvidenceLanes(actions, connections) {
  const ids = list(actions).map((action) => action.id)
  const known = new Set(ids)
  const edges = list(connections).filter((edge) => known.has(edge.from) && known.has(edge.to) && edge.from !== edge.to)
  const incoming = (id) => edges.filter((edge) => edge.to === id)
  const outgoing = (id) => edges.filter((edge) => edge.from === id)
  const next = new Map(edges.filter((edge) => outgoing(edge.from).length === 1 && incoming(edge.to).length === 1)
    .map((edge) => [edge.from, edge]))
  for (const id of ids) {
    const path = [], positions = new Map()
    let current = id
    while (next.has(current) && !positions.has(current)) {
      positions.set(current, path.length)
      path.push(current)
      current = next.get(current).to
    }
    if (positions.has(current)) for (const cycleId of path.slice(positions.get(current))) next.delete(cycleId)
  }
  const hasPrevious = new Set([...next.values()].map((edge) => edge.to))
  const visited = new Set(), lanes = []
  for (const id of [...ids.filter((item) => !hasPrevious.has(item)), ...ids]) {
    if (visited.has(id)) continue
    const lane = { actions: [], links: [] }
    let current = id
    while (current && !visited.has(current)) {
      visited.add(current)
      lane.actions.push(current)
      const edge = next.get(current)
      if (!edge || visited.has(edge.to)) break
      lane.links.push(edge)
      current = edge.to
    }
    lanes.push(lane)
  }
  return lanes
}

export function buildBusinessLayout(actions, connections) {
  const lanes = buildEvidenceLanes(actions, connections)
  const known = new Set(list(actions).map((action) => action.id))
  const edges = list(connections).filter((edge) => known.has(edge.from) && known.has(edge.to) && edge.from !== edge.to)
  const laneByStart = new Map(lanes.map((lane) => [lane.actions[0], lane]))
  const consumed = new Set(), groups = new Map()
  for (const root of lanes) {
    const source = root.actions.at(-1)
    const outgoing = edges.filter((edge) => edge.from === source)
    if (outgoing.length < 2) continue
    const children = outgoing.map((edge) => ({ edge, lane: laneByStart.get(edge.to) }))
    if (children.some(({ edge, lane }) => !lane || lane === root || edges.filter((item) => item.to === edge.to).length !== 1) ||
        new Set(children.map((child) => child.lane)).size !== children.length || children.some((child) => groups.has(child.lane))) continue
    if (consumed.has(root)) continue
    groups.set(root, { kind: 'branch', root, children })
    for (const { lane } of children) consumed.add(lane)
  }
  return lanes.flatMap((lane) => consumed.has(lane) ? [] : [groups.get(lane) ?? { kind: 'lane', lane }])
}

function describeDependencies(action, actions, commands, entities, spec, zh) {
  const candidates = actions.filter((candidate) => candidate.id !== action.id)
  const commandById = new Map(commands.map((command) => [command.id, command]))
  const guards = new Map()
  function collect(ast) {
    if (!Array.isArray(ast)) return
    if (ast[0] === 'and') return ast.slice(1).forEach(collect)
    if (ast[0] !== 'eq') return
    const [left, right] = [ast[1], ast[2]]
    const [field, value] = Array.isArray(left) && left[0] === 'row' ? [left, right]
      : Array.isArray(right) && right[0] === 'row' ? [right, left] : []
    if (field?.length === 2 && typeof value === 'string') guards.set(field[1], value)
  }
  collect(commandById.get(action.id)?.guard)
  const entity = entities.find((item) => item.id === action.entity)
  const dependencies = []
  for (const [field, value] of guards) {
    const declaration = list(entity?.fields).find((item) => item.id === field)
    if (declaration?.type !== 'enum' || !list(declaration.values).includes(value)) continue
    const produces = (expression) => expression === value || (Array.isArray(expression) && expression[0] === 'if' &&
      (produces(expression[2]) || produces(expression[3])))
    const setters = candidates.flatMap((candidate) => {
      if (candidate.entity !== action.entity) return []
      const candidateCommand = commandById.get(candidate.id)
      const effects = list(candidateCommand?.effects).filter((item) => item.entity === action.entity &&
        Object.hasOwn(item.set ?? {}, field) && !(item.op === 'update' && Object.hasOwn(item, 'id')))
      if (effects.length !== 1 || !produces(effects[0].set[field])) return []
      const expression = effects[0].set[field]
      let branchCondition = ''
      if (Array.isArray(expression) && expression[0] === 'if' && (produces(expression[2]) !== produces(expression[3]))) {
        const context = { spec, zh, entity: action.entity, command: candidate.id, writeField: field,
          rowEntity: candidateCommand.target?.entity, outerEntity: null }
        const rendered = describeCondition(expression[1], context)
        if (rendered) branchCondition = produces(expression[2]) ? rendered : (zh ? `不满足${rendered}` : `not (${rendered})`)
      }
      return [{ candidate, conditional: Array.isArray(expression), branchCondition }]
    })
    for (const { candidate, conditional, branchCondition } of setters) dependencies.push({ id: candidate.id, label: candidate.label, field, value, conditional, branchCondition, alternative: setters.length > 1,
      fieldLabel: term(spec.labels, 'fields', `${action.entity}.${field}`, zh, term(spec.labels, 'fields', field, zh, label(field, zh))),
      valueLabel: term(spec.labels, 'values', `${action.entity}.${field}.${value}`, zh, term(spec.labels, 'values', String(value), zh, String(value))),
      text: zh ? `${candidate.label}可使状态满足条件` : `${candidate.label} can satisfy this state condition` })
  }
  return dependencies
}

function effectChanges(spec, previous, zh) {
  if (!previous) return []
  const collect = (source) => {
    const entries = new Map()
    for (const command of source.contract.commands) {
      for (const write of writesFor(command, source, zh).filter((item) => ['insert', 'update'].includes(item.op) && item.field)) {
        const key = JSON.stringify([command.id, write.entity, write.field])
        const items = entries.get(key) ?? []
      items.push({ actionId: command.id, actionLabel: term(source.labels, 'commands', command.id, zh, label(command.id, zh)),
          entity: write.entity, entityLabel: write.entityLabel, field: write.field, fieldLabel: write.fieldLabel,
          text: write.result, value: write.value, target: write.target, op: write.op, order: entries.size })
        entries.set(key, items)
      }
    }
    return entries
  }
  const before = collect(previous), after = collect(spec), fields = new Map()
  const beforeCommands = new Set(previous.contract.commands.map((command) => command.id))
  const afterCommands = new Set(spec.contract.commands.map((command) => command.id))
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const oldItems = before.get(key) ?? [], newItems = after.get(key) ?? []
    if (same(oldItems.map(({ value, target, op }) => ({ value, target, op })), newItems.map(({ value, target, op }) => ({ value, target, op })))) continue
    // Ambiguous repeated writes remain in the detailed rule view.
    if (oldItems.length > 1 || newItems.length > 1) continue
    for (const [side, item] of [['before', oldItems[0]], ['after', newItems[0]]]) {
      if (!item) continue
      const fieldKey = JSON.stringify([item.entity, item.field])
      const entry = fields.get(fieldKey) ?? { entity: item.entity, field: item.field, before: [], after: [] }
      entry[side].push(item)
      fields.set(fieldKey, entry)
    }
  }
  return [...fields.values()].flatMap((entry) => {
    // Do not imply a unique transfer when multiple commands changed the field.
    if (entry.before.length > 1 || entry.after.length > 1) return []
    const story = (oldItem, newItem) => {
      const named = newItem ?? oldItem
      return { kind: 'effect', entity: entry.entity, entityLabel: named.entityLabel, field: entry.field, fieldLabel: named.fieldLabel,
        before: oldItem, after: newItem, order: Math.min(oldItem?.order ?? Infinity, newItem?.order ?? Infinity) }
    }
    if (entry.before[0] && entry.after[0] && entry.before[0].actionId !== entry.after[0].actionId) {
      const writers = (map) => [...map.values()].flat().filter((item) => item.op === 'update' && item.entity === entry.entity && item.field === entry.field)
      if (writers(before).length !== 1 || writers(after).length !== 1) return [story(entry.before[0], null), story(null, entry.after[0])]
    }
    // A whole added/removed action already has its own entry and expandable
    // details. Keep a field story only when it also explains a paired change.
    if (entry.before[0] && !entry.after[0] && !afterCommands.has(entry.before[0].actionId)) return []
    if (entry.after[0] && !entry.before[0] && !beforeCommands.has(entry.after[0].actionId)) return []
    return [story(entry.before[0] ?? null, entry.after[0] ?? null)]
  })
}

function changedConditionClauses(before, after, zh) {
  function split(text) {
    const result = []
    let depth = 0, start = 0
    for (let i = 0; i < text.length; i += 1) {
      if ('（('.includes(text[i])) depth += 1
      if ('）)'.includes(text[i])) depth = Math.max(0, depth - 1)
      const separator = !depth && (text[i] === '，' || text[i] === ',' ? 1 : text.startsWith(' 且 ', i) ? 3 : text.startsWith(' and ', i) ? 5 : 0)
      if (separator) { result.push(text.slice(start, i).trim()); i += separator - 1; start = i + 1 }
    }
    result.push(text.slice(start).trim())
    return result
  }
  const left = split(before), right = split(after)
  const withoutCommon = (items, other) => {
    const remaining = [...other]
    return items.filter((item) => {
      const index = remaining.indexOf(item)
      if (index < 0) return true
      remaining.splice(index, 1)
      return false
    })
  }
  const removed = withoutCommon(left, right), added = withoutCommon(right, left)
  if (!removed.length && !added.length) return [before, after]
  const absent = zh ? '未声明该条件' : 'Condition not declared'
  return [removed.join(' · ') || absent, added.join(' · ') || absent]
}

function conditionChanges(actions, previous, zh) {
  if (!previous) return []
  return actions.flatMap((action) => {
    if (!action.diffParts.some((part) => ['guard', 'input'].includes(part))) return []
    const pairs = action.rows.flatMap((row) => {
      const old = action.previousRows.find((item) => item.role === row.role)
      if (!old) return []
      const before = old.condition || (zh ? '没有额外条件' : 'No additional conditions')
      const after = row.condition || (zh ? '没有额外条件' : 'No additional conditions')
      return before === after ? [] : [{ row, before, after }]
    })
    if (!pairs.length) return [{ kind: 'condition', actionId: action.id, actionLabel: action.label, unavailable: true,
      before: { text: zh ? '之前的条件' : 'Previous condition' }, after: { text: zh ? '条件已调整，请查看细则' : 'Condition changed; see detailed rules' } }]
    const groups = new Map()
    for (const { row, before, after } of pairs) {
      const [beforeText, afterText] = changedConditionClauses(before, after, zh)
      const key = JSON.stringify([beforeText, afterText])
      const story = groups.get(key) ?? { kind: 'condition', actionId: action.id, actionLabel: action.label,
        roleLabels: [], before: { text: beforeText }, after: { text: afterText } }
      if (row.roleName && row.role !== '__unassigned__') story.roleLabels.push(row.roleName)
      groups.set(key, story)
    }
    const allRoles = new Set(action.rows.map((row) => row.role))
    const stories = [...groups.values()]
    // A common change across all roles does not need the same role list repeated.
    if (stories.length === 1 && pairs.length === allRoles.size) delete stories[0].roleLabels
    return stories
  })
}

function roleChanges(actions, spec, previous, zh) {
  if (!previous) return []
  const describe = (source, roles) => list(roles).map((id) => term(source.labels, 'roles', id, zh, label(id, zh)))
    .join(zh ? '、' : ', ') || (zh ? '未声明角色' : 'No role declared')
  return actions.flatMap((action) => {
    if (!action.diffParts.includes('roles')) return []
    const old = previous.contract.commands.find((command) => command.id === action.id)
    const current = spec.contract.commands.find((command) => command.id === action.id)
    return [{ kind: 'role', actionId: action.id, actionLabel: action.label,
      before: { text: describe(previous, old?.roles) }, after: { text: describe(spec, current?.roles) } }]
  })
}

// A readable effect story covers only the particular writes it names. Keep a
// separate indication for changes it cannot explain, including deletes,
// repeated writes and postconditions on an otherwise summarised command.
function hasUnrepresentedCommandChange(change, spec, previous, stories, zh) {
  const old = previous.contract.commands.find((command) => command.id === change.id)
  const current = spec.contract.commands.find((command) => command.id === change.id)
  const relevant = stories.filter((story) => story.actionId === change.id ||
    story.before?.actionId === change.id || story.after?.actionId === change.id)
  const writesCovered = (write, side) => relevant.some((story) => story.kind === 'effect' &&
    story[side]?.actionId === change.id && story.entity === write.entity && story.field === write.field &&
    same([story[side].op, story[side].value, story[side].target], [write.op, write.value, write.target]))
  for (const part of change.parts) {
    if (part === 'roles' && relevant.some((story) => story.kind === 'role')) continue
    if (['guard', 'input'].includes(part) && relevant.some((story) => story.kind === 'condition')) continue
    if (part === 'effects') {
      const groupWrites = (command, source) => {
        const groups = new Map()
        for (const write of writesFor(command, source, zh)) {
          const key = JSON.stringify([write.entity, write.field])
          groups.set(key, [...(groups.get(key) ?? []), write])
        }
        return groups
      }
      const before = groupWrites(old, previous), after = groupWrites(current, spec)
      let changedWrite = false
      for (const key of new Set([...before.keys(), ...after.keys()])) {
        const left = before.get(key) ?? [], right = after.get(key) ?? []
        const fact = (write) => [write.op, write.value, write.target]
        if (same(left.map(fact), right.map(fact))) continue
        changedWrite = true
        if (left.length > 1 || right.length > 1 || [...left, ...right].some((write) => !write.field) ||
          left.some((write) => !writesCovered(write, 'before')) || right.some((write) => !writesCovered(write, 'after'))) return true
      }
      // Reordering unchanged effects, or changing an unrecognised effect shape,
      // can have consequences that a field-by-field story does not establish.
      const atoms = (command, source) => writesFor(command, source, zh).map((write) =>
        JSON.stringify(comparable([write.entity, write.field, write.op, write.value, write.target])))
      const oldAtoms = atoms(old, previous), newAtoms = atoms(current, spec)
      const sharedOld = oldAtoms.filter((atom) => newAtoms.includes(atom))
      const sharedNew = newAtoms.filter((atom) => oldAtoms.includes(atom))
      const extraKeys = (command) => list(command.effects).some((effect) =>
        Object.keys(effect ?? {}).some((key) => !['op', 'entity', 'id', 'set'].includes(key)))
      if (!changedWrite || !same(sharedOld, sharedNew) || extraKeys(old) || extraKeys(current)) return true
      continue
    }
    if (part === 'modifies') {
      const before = list(old.modifies), after = list(current.modifies)
      const covered = (entry, side) => relevant.some((story) => story.kind === 'effect' &&
        story[side]?.actionId === change.id && `${story.entity}.${story.field}` === entry)
      if (before.some((entry) => !after.includes(entry) && !covered(entry, 'before')) ||
        after.some((entry) => !before.includes(entry) && !covered(entry, 'after'))) return true
      continue
    }
    return true
  }
  return false
}

function deriveTurnTopic(turn, spec, zh) {
  const saved = turn?.understanding?.topic
  const savedText = typeof saved === 'string' ? saved.trim() : ''
  const original = (typeof turn?.text === 'string' && turn.text.trim()) ||
    list(turn?.answers).find((answer) => typeof answer?.text === 'string' && answer.text.trim())?.text.trim() || ''
  if (savedText && ([...savedText].length > 2 || [...original].length <= [...savedText].length)) return savedText
  const raw = original || savedText || turn?.result?.title || spec?.presentation?.brandTitle || spec?.design?.title || ''
  const cleaned = String(raw).replace(/\s+/gu, ' ').trim()
    .replace(/^(?:我想做一个|想做一个|帮我做一个|做一个|我想做|帮我做|请帮我|请|现在|把)/u, '')
    .replace(/[。！？.!?]+$/u, '')
    .trim()
  if (!cleaned) return zh ? '需求讨论' : 'Discussion'
  return cleaned.length > 26 ? `${cleaned.slice(0, 25)}…` : cleaned
}

// A summary is not necessarily a quotation. Only label it as the user's words
// when it matches the linked input that was already present in this view.
export function userDecisionQuote(decision, turns = [], historyRequestId = null) {
  if (decision?.attribution !== 'recorded' || typeof decision.sourceRef !== 'string' ||
      typeof decision.summary !== 'string' || !decision.summary.trim()) return null
  const match = /^(.*)\/turn$/u.exec(decision.sourceRef)
  if (!match || !match[1] || !Array.isArray(turns)) return null
  const sourceIndex = turns.findIndex((turn) => turn?.requestId === match[1])
  const lastIndex = historyRequestId == null ? turns.length - 1
    : turns.findIndex((turn) => turn?.requestId === historyRequestId)
  if (sourceIndex < 0 || lastIndex < 0 || sourceIndex > lastIndex) return null
  const source = turns[sourceIndex]
  const inputs = [source?.text, ...(Array.isArray(source?.answers) ? source.answers.map((answer) => answer?.text) : [])]
  const quote = decision.summary.trim()
  return inputs.some((input) => typeof input === 'string' && input.trim() === quote) ? quote : null
}

function synthesizeTurnUnderstanding(turn, spec, { isPreview = false, isCurrent = false, zh = true } = {}) {
  const base = turn?.understanding && typeof turn.understanding === 'object' ? turn.understanding : null
  const questions = base?.openQuestions
    ?? (turn?.result?.intake?.questions || turn?.result?.clarification?.questions || [])
      .filter((q) => q && typeof q.text === 'string' && q.text.trim())
      .map((q) => ({ id: q.id, text: q.text.trim(), ...(q.optional === true && { optional: true }) }))
  const facts = Array.isArray(base?.facts) && base.facts.length
    ? base.facts
    : [
      ...(typeof turn?.text === 'string' && turn.text.trim() ? [turn.text.trim()] : []),
      ...(Array.isArray(turn?.answers) ? turn.answers.map((a) => a?.text?.trim()).filter(Boolean) : []),
    ]
  const phase = base?.phase ?? (
    turn?.status === 'clarification' || turn?.status === 'plan_pending'
      ? 'discussion'
      : turn?.status === 'blocked'
        ? 'blocked'
        : isPreview
          ? (spec?.presentationOnly ? 'appearance_preview' : 'preview')
          : turn?.status === 'answered'
            ? 'discussion'
            : spec
              ? (isCurrent ? 'adopted' : 'adopted')
              : 'discussion'
  )
  const summary = base?.summary || (typeof turn?.result?.message === 'string' ? turn.result.message.trim().slice(0, 360) : '')
  const proposedChanges = Array.isArray(base?.proposedChanges) ? base.proposedChanges : []
  const version = base?.version ?? spec?.number ?? null
  const baseVersion = base?.baseVersion ?? spec?.number ?? null
  return {
    requestId: turn?.requestId ?? null,
    baseVersion,
    version,
    phase,
    topic: deriveTurnTopic(turn, spec, zh),
    summary,
    facts,
    openQuestions: questions,
    proposedChanges,
    ...(Array.isArray(base?.userDecisions) && { userDecisions: base.userDecisions }),
    hasSpec: Boolean(spec?.contract),
    missingEvidence: Boolean(!base && !spec?.contract && !facts.length && !questions.length && !summary),
  }
}

/**
 * Resolve one canonical project-understanding entry per AISEP turn (plus a
 * fallback entry only when a seeded project has a working spec with 0 turns).
 * Guarantees at most one pill per turn and exactly one `understanding-pill-current`.
 */
export function resolveTurnUnderstandingEntries({ turns = [], kernel = null, zh = true } = {}) {
  const safeTurns = Array.isArray(turns) ? turns : []
  const activeSpec = kernel?.preview ?? kernel?.current ?? null
  const isPreviewActive = Boolean(kernel?.preview)
  const historyList = Array.isArray(kernel?.history) ? kernel.history : []
  const comparing = Boolean(kernel?.preview && !kernel.preview.presentationOnly)
  const orderedHistory = comparing ? [...historyList, kernel?.current].filter(Boolean) : historyList
  const allSpecs = [...orderedHistory, ...(activeSpec ? [activeSpec] : [])]
  const specByRequest = new Map()
  const prevByRequest = new Map()
  const matchedSpecRequests = new Set()
  orderedHistory.forEach((item, idx) => {
    if (item?.request) {
      specByRequest.set(item.request, item)
      prevByRequest.set(item.request, idx > 0 ? orderedHistory[idx - 1] : null)
      if (safeTurns.some((t) => t?.requestId === item.request)) matchedSpecRequests.add(item.request)
    }
  })
  // Legacy / seeded fixtures may store V1 with a generic request id (e.g. 'initial' or null)
  // while conversation.json's opening turn uses a different requestId.
  if (orderedHistory.length > 0 && safeTurns.length > 0) {
    const firstHist = orderedHistory[0]
    if (!firstHist.request || !matchedSpecRequests.has(firstHist.request)) {
      const openingTurn = safeTurns.find((t) => t?.initial) || safeTurns.find((t) => t && t.status !== 'blocked')
      if (openingTurn?.requestId && !specByRequest.has(openingTurn.requestId)) {
        specByRequest.set(openingTurn.requestId, firstHist)
        prevByRequest.set(openingTurn.requestId, null)
      }
    }
  }
  if (activeSpec?.request) {
    specByRequest.set(activeSpec.request, activeSpec)
    prevByRequest.set(activeSpec.request, isPreviewActive ? (kernel?.current ?? null) : (historyList.at(-1) ?? null))
  }
  const specByVersion = new Map(allSpecs.filter((item) => item?.number != null).map((item) => [item.number, item]))

  if (!safeTurns.length) {
    if (!activeSpec) return []
    const previous = isPreviewActive ? (kernel?.current ?? null) : (historyList.at(-1) ?? null)
    return [{
      key: '__current__',
      requestId: activeSpec.request ?? null,
      turn: null,
      spec: activeSpec,
      previous,
      isPreview: isPreviewActive,
      isHistory: false,
      isCurrent: true,
      phase: isPreviewActive ? (activeSpec.presentationOnly ? 'appearance_preview' : 'preview') : 'adopted',
      version: activeSpec.number ?? null,
      baseVersion: previous?.number ?? activeSpec.number ?? null,
      topic: deriveTurnTopic(null, activeSpec, zh),
      turnUnderstanding: null,
      userDecisions: Array.isArray(activeSpec.userDecisions) ? activeSpec.userDecisions : undefined,
      testId: 'understanding-pill-current',
    }]
  }

  // Pick the single turn that owns `understanding-pill-current`:
  // Always choose the latest non-blocked turn (or activeSpec turn if later),
  // so multiple discussion/Q&A turns on the same version each get their own pill
  // and the latest valid turn stays current.
  const specIdx = activeSpec?.request
    ? safeTurns.findLastIndex((t) => t?.requestId === activeSpec.request)
    : -1
  const appearanceIdx = activeSpec?.appearances?.length
    ? safeTurns.findLastIndex((t) => t?.requestId === activeSpec.appearances.at(-1))
    : -1
  const lastValidIdx = safeTurns.findLastIndex((t) => t && t.status !== 'blocked')
  let currentTurnIndex = Math.max(specIdx, appearanceIdx, lastValidIdx)
  if (currentTurnIndex < 0) currentTurnIndex = safeTurns.length - 1

  // Claim canonical `understanding-pill-v{N}` on the last historical turn of each version
  // (excluding whichever turn owns `understanding-pill-current`).
  const canonicalHistoryTurnByVersion = new Map()
  safeTurns.forEach((turn, idx) => {
    if (idx === currentTurnIndex || turn?.status === 'blocked') return
    const histSpec = specByRequest.get(turn.requestId)
    if (histSpec && histSpec.number != null) {
      canonicalHistoryTurnByVersion.set(histSpec.number, turn.requestId)
    }
  })

  const entries = []
  let lastKnownSpec = null
  let lastKnownPrev = null
  for (let idx = 0; idx < safeTurns.length; idx++) {
    const turn = safeTurns[idx]
    if (!turn?.requestId) continue
    const isCurrent = idx === currentTurnIndex
    const exactSpec = specByRequest.get(turn.requestId) ?? null
    const exactPrev = prevByRequest.get(turn.requestId) ?? null
    if (turn.status === 'blocked' && !isCurrent && !exactSpec) continue
    const savedSpecRev = turn.understanding?.specRevision ?? turn.understanding?.version ?? null
    const resolvedSpec = isCurrent
      ? (activeSpec ?? exactSpec ?? (savedSpecRev != null ? specByVersion.get(savedSpecRev) ?? null : null))
      : (exactSpec ?? (savedSpecRev != null ? specByVersion.get(savedSpecRev) ?? null : lastKnownSpec))
    const resolvedPrev = isCurrent
      ? (isPreviewActive ? (kernel?.current ?? null) : (historyList.at(-1) ?? exactPrev ?? null))
      : (exactSpec ? exactPrev : lastKnownPrev)
    if (exactSpec) {
      lastKnownSpec = exactSpec
      lastKnownPrev = exactPrev
    }
    const hasSubstance = Boolean(
      resolvedSpec?.contract ||
      (turn.status !== 'blocked' && (
        turn.understanding ||
        turn.status === 'clarification' ||
        turn.status === 'plan_pending' ||
        turn.status === 'answered' ||
        turn.status === 'prototype' ||
        turn.status === 'note'
      ))
    )
    if (!hasSubstance) continue
    const isPreview = Boolean(isCurrent && isPreviewActive)
    const isHistory = !isCurrent
    const turnUnderstanding = synthesizeTurnUnderstanding(turn, resolvedSpec, { isPreview, isCurrent, zh })
    const isCanonicalHistory = isHistory && exactSpec &&
      canonicalHistoryTurnByVersion.get(exactSpec.number) === turn.requestId
    const testId = isCurrent
      ? 'understanding-pill-current'
      : isCanonicalHistory
        ? `understanding-pill-v${exactSpec.number}`
        : `understanding-pill-turn-${turn.requestId}`
    entries.push({
      key: turn.requestId,
      requestId: turn.requestId,
      turn,
      spec: resolvedSpec,
      previous: resolvedPrev,
      isPreview,
      isHistory,
      isCurrent,
      phase: isCurrent && isPreviewActive
        ? (activeSpec?.presentationOnly ? 'appearance_preview' : 'preview')
        : turnUnderstanding.phase,
      version: isCurrent ? (activeSpec?.number ?? turnUnderstanding.version) : turnUnderstanding.version,
      baseVersion: isCurrent && isPreviewActive
        ? (kernel?.current?.number ?? turnUnderstanding.baseVersion)
        : turnUnderstanding.baseVersion,
      topic: turnUnderstanding.topic,
      turnUnderstanding,
      userDecisions: isCurrent && activeSpec
        ? (Array.isArray(activeSpec.userDecisions) ? activeSpec.userDecisions : undefined)
        : turnUnderstanding.userDecisions,
      testId,
    })
  }
  return entries
}

export function buildProjectUnderstanding({ spec: input, previous: prior, turnUnderstanding = null, zh = true, isPreview = false, isHistory = false } = {}) {
  const spec = normalizedSpec(input), previous = normalizedSpec(prior)
  if (!spec) {
    if (!turnUnderstanding) return null
    return {
      hasSpec: false,
      version: turnUnderstanding.version ?? null,
      request: turnUnderstanding.requestId ?? null,
      isPreview: false,
      isHistory,
      title: turnUnderstanding.topic || (zh ? '项目理解' : 'Project understanding'),
      goal: turnUnderstanding.summary || '',
      roles: [], groups: [], actions: [], removedActions: [], queries: [], constraints: [],
      references: [], sequences: [], connections: [], changes: [], changeStories: [], gaps: [],
      turnContext: turnUnderstanding,
    }
  }
  const contract = spec.contract
  const names = (group, id) => displayName(spec, group, id, zh)
  const entities = contract.entities.filter((entry) => entry?.id)
  const known = new Set(entities.map((entry) => entry.id))
  const changes = changesBetween(spec, previous, zh)
  const rows = getRuleRows(spec, previous, zh)
  const oldRows = previous ? getRuleRows(previous, null, zh) : []
  const sourceMap = new Map(contract.sources.filter((source) => source?.id && typeof source.text === 'string').map((source) => [source.id, source.text]))
  const commands = contract.commands.filter((entry) => entry?.id)
  const actions = commands.map((command) => {
    const allowedWrites = allowedWritesFor(command, spec, zh)
    const possibleEntities = unique(allowedWrites.map((write) => write.entity))
    const primary = command.target?.entity || list(command.effects).find((effect) => effect?.entity)?.entity ||
      (possibleEntities.length === 1 ? possibleEntities[0] : null)
    const target = command.target?.entity || null
    const readIds = new Set()
    if (known.has(target)) readIds.add(target)
    // Kernel validates a ref(...) input against the referenced entity before
    // evaluating the command guard, even if no guard names that entity.
    for (const field of list(command.input)) {
      const reference = /^ref\(([^)]+)\)$/u.exec(field.type ?? '')
      if (reference && known.has(reference[1])) readIds.add(reference[1])
    }
    findReads(command.guard, { row: target }, known, readIds)
    for (const effect of list(command.effects)) {
      const explicitTarget = Object.hasOwn(effect, 'id')
      if (explicitTarget && known.has(effect.entity)) readIds.add(effect.entity)
      findReads(effect.id, { row: target }, known, readIds)
      const scope = { row: explicitTarget ? effect.entity : target, outer: explicitTarget ? target : null }
      for (const value of Object.values(effect.set ?? {})) findReads(value, scope, known, readIds)
    }
    // A bare postcondition row can be the record just inserted, rather than a
    // prior read. Aggregates still explicitly inspect their referenced entity.
    for (const ensure of list(command.ensures)) findReads(ensure, { row: null }, known, readIds)
    const actionRows = rows.filter((row) => row.group === 'commands' && row.id === command.id)
    const previousRows = oldRows.filter((row) => row.group === 'commands' && row.id === command.id)
    const previousCommand = previous?.contract.commands.find((item) => item.id === command.id)
    const diff = changes.find((change) => change.group === 'commands' && change.id === command.id)
    return {
      id: command.id, label: names('commands', command.id), entity: primary,
      entityLabel: primary ? names('entities', primary) : '', roleIds: list(command.roles),
      roleLabels: list(command.roles).map((id) => names('roles', id)),
      reads: [...readIds].map((entity) => ({ entity, label: names('entities', entity) })),
      writes: writesFor(command, spec, zh),
      allowedWrites,
      previousWrites: previousCommand ? writesFor(previousCommand, previous, zh) : [],
      hasCrossTargetWrites: list(command.effects).some((effect) => Object.hasOwn(effect, 'id')),
      hadCrossTargetWrites: list(previousCommand?.effects).some((effect) => Object.hasOwn(effect, 'id')),
      rows: actionRows, previousRows, diff: diff?.kind ?? 'unchanged', diffParts: diff?.parts ?? [],
      hasGuard: command.guard !== undefined && command.guard !== true,
      hasImplementation: !!command.impl,
      inputs: list(command.input).map((field) => ({ id: field.id, label: term(spec.labels, 'inputs', `${command.id}.${field.id}`, zh, label(field.id, zh)), required: !!field.required })),
      sources: unique(list(command.sources).map((id) => sourceMap.get(id))),
    }
  })
  for (const action of actions) action.dependencies = describeDependencies(action, actions, commands, entities, spec, zh)
  const connections = actions.flatMap((action) => action.dependencies.map((dependency) => ({
    from: dependency.id, to: action.id, field: dependency.field, value: dependency.value,
    fieldLabel: dependency.fieldLabel, valueLabel: dependency.valueLabel, conditional: dependency.conditional,
    branchCondition: dependency.branchCondition, alternative: dependency.alternative,
  })))
  const queries = contract.queries.filter((query) => query?.id).map((query) => ({
    id: query.id, label: names('queries', query.id), entity: query.entity,
    roleIds: list(query.roles), rows: rows.filter((row) => row.group === 'queries' && row.id === query.id),
    access: queryAccess(query, spec, rows, zh), definition: query,
    sources: unique(list(query.sources).map((id) => sourceMap.get(id))),
  }))
  const groups = entities.map((entity) => ({ id: entity.id, label: names('entities', entity.id),
    actions: actions.filter((action) => action.entity === entity.id),
    queries: queries.filter((query) => query.entity === entity.id),
    fields: list(entity.fields).map((field) => ({ id: field.id, label: term(spec.labels, 'fields', `${entity.id}.${field.id}`, zh, term(spec.labels, 'fields', field.id, zh, label(field.id, zh))) })),
  })).filter((group) => group.actions.length || group.queries.length || group.fields.length)
  const ungrouped = actions.filter((action) => !known.has(action.entity))
  if (ungrouped.length) groups.push({ id: 'ungrouped', label: zh ? '其他业务' : 'Other business', actions: ungrouped, queries: [], fields: [] })
  const references = entities.flatMap((entity) => list(entity.fields).flatMap((field) => {
    const match = /^ref\(([^)]+)\)$/u.exec(field.type ?? '')
    return match && known.has(match[1]) ? [{ from: entity.id, to: match[1], field: field.id }] : []
  }))
  const constraints = contract.invariants.filter((rule) => rule?.id).map((rule) => {
    let condition = ''
    try { condition = constraintCondition(rule, spec, zh) } catch { /* Keep the named rule available. */ }
    return { id: rule.id, label: names('invariants', rule.id), condition,
      sources: unique(list(rule.sources).map((id) => sourceMap.get(id))) }
  })
  const removedIds = new Set(changes.filter((change) => change.group === 'commands' && change.kind === 'removed').map((change) => change.id))
  const removedActions = removedIds.size
    ? buildProjectUnderstanding({ spec: previous, zh })?.actions.filter((action) => removedIds.has(action.id)) ?? []
    : []
  const changeStories = [...effectChanges(spec, previous, zh).sort((left, right) => left.order - right.order),
    ...conditionChanges(actions, previous, zh), ...roleChanges(actions, spec, previous, zh),
    ...queryScopeChanges(queries, previous, oldRows, zh)]
  if (previous) for (const change of changes) {
    if (change.group === 'commands' && change.kind === 'changed') {
      change.unrepresented = hasUnrepresentedCommandChange(change, spec, previous, changeStories, zh)
    }
  }
  return {
    hasSpec: true,
    version: spec.number, request: spec.request, isPreview, isHistory,
    title: spec.presentation?.brandTitle || spec.design?.title || '',
    goal: typeof spec.design?.goal === 'string' ? spec.design.goal : '',
    roles: contract.roles.filter((role) => typeof role === 'string').map((id) => ({ id, label: names('roles', id),
      actionLabels: actions.filter((action) => action.roleIds.includes(id)).map((action) => action.label),
      queryLabels: queries.filter((query) => query.roleIds.includes(id)).map((query) => query.label),
    })),
    groups, actions, removedActions, queries, constraints, references, sequences: [], connections, changes,
    changeStories,
    gaps: contract.gaps.map((gap) => typeof gap === 'string' ? { text: gap } : gap).filter((gap) => typeof gap?.text === 'string' && gap.text.trim()),
    ...(turnUnderstanding && { turnContext: turnUnderstanding }),
  }
}
