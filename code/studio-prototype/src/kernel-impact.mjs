import { constraintCondition } from '../../agent-v1/ui/studio/kernel-understanding.js'
import { label, term } from '../../agent-v1/ui/shared/kernel-vocabulary.js'
import { recordedLabel } from './kernel-access-scope.mjs'

const list = (value) => Array.isArray(value) ? value : []
const operationKey = ({ group, id }) => `${group}/${id}`
const roleKey = ({ role, group, id }) => `${role}/${group}/${id}`
const roleOf = (actor) => actor?.roles?.length === 1 ? actor.roles[0] : undefined
const citations = (contract, item) => list(contract?.sources)
  .filter(({ id, text }) => item?.sources?.includes(id) && typeof text === 'string')
  .map(({ text }) => text)

function nameOf(spec, group, id, zh) {
  return id ? term(spec?.labels, group, id, zh, label(id, zh)) : ''
}

// Declarations in contract.scenarios are useful expectations. The verification
// API independently reports observations and must never be joined by case name.
function readExpectation(step, target, entity, contract, allowEmptyList) {
  const query = list(contract.queries).find(({ id }) => id === step.query)
  const rows = step.expect?.rows
  if (query?.entity !== entity || step.expect?.status !== 'ok' || !Array.isArray(rows)) return
  if (query.impl || Object.keys(step.input ?? {}).length) return
  if (step.id != null && step.id !== target) return
  if (rows.some((row) => row?._id === target)) return true
  if (step.id === target && !rows.length || allowEmptyList && rows.every((row) => Number.isSafeInteger(row?._id))) return false
}

function readsOf(steps, { entity, target, creator, contract, allowEmptyList }) {
  const readers = []
  for (const step of steps) {
    if (step.command) break
    const role = roleOf(step.actor)
    if (!role || !step.actor.id || !step.query) continue
    const visible = readExpectation(step, target, entity, contract, allowEmptyList)
    if (visible === undefined) continue
    const owner = step.actor.id === creator
    if (!readers.some((item) => item.id === step.query && item.role === role && item.owner === owner)) {
      readers.push({ id: step.query, role, owner, visible })
    }
  }
  return readers
}

function createdExample(contract, row, entity, preferredSources) {
  const examples = []
  for (const scenario of list(contract?.scenarios)) {
    const index = list(scenario.steps).findIndex((step) =>
      step.command === row.id && roleOf(step.actor) === row.role && step.actor.id &&
      step.expect?.status === 'ok' && Number.isSafeInteger(step.expect.id),
    )
    if (index < 0) continue
    const { actor, expect } = scenario.steps[index]
    const readers = readsOf(scenario.steps.slice(index + 1), { entity, target: expect.id,
      creator: actor.id, contract, allowEmptyList: true })
    if (!readers.some(({ owner }) => !owner)) continue
    examples.push({ scenario, readers, requested: citations(contract, scenario).some((quote) => preferredSources.has(quote)) })
  }
  return examples.find(({ requested }) => requested) ?? examples[0]
}

function readerText(readers, creatorRole, spec, clean, t) {
  return readers.map(({ role, owner, visible }) => {
    const name = clean(nameOf(spec, 'roles', role, t(true, false)))
    const who = owner ? t('作者', 'the author') : role === creatorRole ? t(`另一名${name}`, `another ${name}`) : name
    return visible ? t(`${who}可见`, `Visible to ${who}`) : t(`${who}查不到`, `Hidden from ${who}`)
  }).join(t('，', ', '))
}

function insertEffect(contract, commandId) {
  const command = list(contract.commands).find(({ id }) => id === commandId)
  const effect = command?.effects?.length === 1 && command.effects[0]
  if (effect?.op === 'insert' && !command.impl) return effect
}

function newRecordExpectation(spec, previous, row, entity, source, clean, t) {
  const after = createdExample(spec.contract, row, entity, source)
  if (!after) return
  const before = createdExample(previous?.contract, row, entity, new Set())
  // Compare only readers of the same query and relationship to the created
  // record. Fixture identities may differ between versions.
  const find = (value) => before?.readers.find(({ id, role, owner }) =>
    id === value.id && role === value.role && owner === value.owner,
  )
  const ordered = [...after.readers].sort((a, b) =>
    Number(b.owner) - Number(a.owner) || Number(b.role === row.role) - Number(a.role === row.role),
  )
  const matched = ordered.filter(find)
  return {
    before: matched.length ? readerText(matched.map(find), row.role, previous, clean, t) : '',
    after: readerText(ordered, row.role, spec, clean, t),
    cases: [
      ...(before && matched.length ? [{ stage: 'before', id: clean(before.scenario.id) }] : []),
      { stage: 'after', id: clean(after.scenario.id) },
    ],
  }
}

function sameQuery(before, after) {
  if (!before || !after || before.impl || after.impl) return false
  const { sources: oldSources, ...old } = before
  const { sources, ...next } = after
  const keys = new Set([...Object.keys(old), ...Object.keys(next)])
  return [...keys].every((key) => JSON.stringify(old[key]) === JSON.stringify(next[key]))
}

function roleRenames(spec, previous, rows, clean, t) {
  if (!previous?.contract) return []
  const zh = t(true, false)
  const { contract } = spec
  const oldQueries = new Map(list(previous.contract.queries).map((query) => [query.id, query]))
  return list(contract.roles).flatMap((id) => {
    if (!list(previous.contract.roles).includes(id)) return []
    const original = (version) => recordedLabel(version.labels, 'roles', id, false) || label(id, false)
    const oldName = original(previous), newName = original(spec)
    if (oldName === newName) return []
    const displayed = (version, fallback) => clean(recordedLabel(version.labels, 'roles', id, zh) || fallback)
    const before = displayed(previous, oldName), after = displayed(spec, newName)
    const queries = list(contract.queries).filter((query) =>
      query.roles.includes(id) && sameQuery(oldQueries.get(query.id), query))
    const reads = queries.map((query) => {
      const action = clean(nameOf(spec, 'queries', query.id, zh))
      const condition = rows.find((row) => row.group === 'queries' && row.id === query.id && row.role === id)?.condition
      return { group: 'queries', id: query.id, action, condition: clean(condition) }
    })
    const [query] = queries
    const all = query?.where === true && query.limit == null && !list(query.input).length
    const scope = reads.length > 1 ? t(`${reads.length} 项读取规则保持`, `${reads.length} read rules unchanged`)
      : all ? t(`仍可读取全部${clean(nameOf(spec, 'entities', query.entity, zh))}`, 'All records still readable')
        : reads.length ? t('读取条件保持', 'Read conditions unchanged') : ''
    return [{
      key: `role/${id}`, group: 'roles', id, kind: 'renamed',
      action: t('角色显示名称', 'Role display name'),
      before: before === after ? clean(oldName) : before,
      after: before === after ? clean(newName) : after,
      access: { scope, reads },
      quotes: queries.flatMap((query) => citations(contract, query)).map(clean).filter(Boolean),
    }]
  })
}

// Show only declared state values used by the query. A case caption never
// copies a record title, person name, free-text field or fixture identifier.
function recordScope(query, seed, spec, clean, t) {
  const zh = t(true, false)
  const readFields = (value) => !Array.isArray(value) ? [] : value[0] === 'row' && value.length === 2
    ? [value[1]] : ['exists', 'count', 'sum'].includes(value[0]) ? [] : value.slice(1).flatMap(readFields)
  const fields = new Set(readFields(query.where))
  const { entity } = query
  return list(spec.contract.entities.find(({ id }) => id === entity)?.fields).flatMap((field) => {
    if (!fields.has(field.id)) return []
    const value = seed[field.id]
    const name = clean(term(spec.labels, 'fields', `${entity}.${field.id}`, zh, label(field.id, zh)))
    if (field.type === 'boolean' && typeof value === 'boolean') {
      if (!zh) return [`${name} · ${value ? 'Yes' : 'No'}`]
      const predicate = name.replace(/^是否(?=.)/u, '')
      const completed = predicate.match(/^已([\p{Script=Han}]{2,5})$/u)?.[1] ??
        (/^(审核)?通过$/u.test(predicate) ? predicate : '')
      if (completed) return [value ? `已${completed}` : `未${completed}`]
      return [`${predicate} · ${value ? '是' : '否'}`]
    }
    return field.type === 'enum' && field.values?.includes(value)
      ? [clean(term(spec.labels, 'values', `${entity}.${field.id}.${value}`, zh, label(value, zh)))] : []
  }).join(t('、', ', '))
}

// A comparison alone has read counts, but cannot identify who created the row.
// An archive can supply the exact independent plan and its observed calls.
export function authorReadEvidence(check, issue, { spec, request }, clean, t) {
  const { contract } = spec ?? {}
  const { scenario, step, actor, query: id, expected, actual } = issue
  if (!contract || !scenario || !id || typeof actor?.id !== 'string' || !actor.id || !list(actor.roles).length ||
    !Number.isSafeInteger(step) || step < 2 || expected?.status !== 'ok' || list(expected.rows).length !== 1 ||
    actual?.status !== 'ok' || !Array.isArray(actual.rows) || !request || !list(issue.sources).includes(request)) return
  const target = expected.rows[0]?._id
  if (!Number.isSafeInteger(target) || !actual.rows.every((row) => Number.isSafeInteger(row?._id) && row._id !== target)) return

  const query = list(contract.queries).find((query) => query.id === id)
  if (!query || query.impl || !query.fields?.includes('_id')) return
  const plans = list(check.scenarios).filter((item) => item?.id === scenario)
  const observations = list(check.observations).filter((item) => item?.id === scenario)
  if (plans.length !== 1 || observations.length !== 1) return
  const [plan] = plans, [observed] = observations
  if (!list(check.sources).some((source) => source?.text === request && list(plan.sources).includes(source.id))) return

  const steps = list(plan.steps), observationsOfSteps = list(observed.steps)
  const read = steps[step - 1], readResult = observationsOfSteps[step - 1]
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const sameActor = (other) => other?.id === actor.id && same(other.roles, actor.roles)
  if (read?.query !== id || !sameActor(read.actor) || !same(read.input ?? {}, issue.input ?? {}) ||
    read.id !== issue.id || !same(read.expect, expected) || readResult?.passed !== false || !same(readResult.actual, actual)) return

  const writeIndex = steps.slice(0, step - 1).findLastIndex((item) => !!item?.command)
  const write = steps[writeIndex], writeResult = observationsOfSteps[writeIndex]
  if (!write || !sameActor(write.actor) || write.expect?.id !== target ||
    writeResult?.passed !== true || writeResult.actual?.status !== 'ok' || writeResult.actual.id !== target) return
  const effect = insertEffect(contract, write.command)
  if (!effect || effect.entity !== query.entity) return

  const name = clean(nameOf(spec, 'entities', query.entity, t(true, false)))
  const scope = recordScope(query, effect.set ?? {}, spec, clean, t)
  return {
    title: t(`作者本人查不到刚创建的${name}`, `The author cannot see the ${name} they just created`) +
      (scope ? t(`（${scope}）`, ` (${scope})`) : ''),
    actor: clean(actor.id), record: target, step: writeIndex + 1,
  }
}

function existingRecordExpectations(spec, previous, entities, source, clean, t) {
  if (!previous?.contract || !source.size || !entities.size) return []
  const { contract } = spec
  const rows = new Map()
  for (const scenario of list(contract.scenarios)) {
    const quotes = citations(contract, scenario).filter((quote) => source.has(quote))
    if (!quotes.length) continue
    for (const entity of entities) {
      const seed = list(scenario.initial?.[entity])
      if (seed.length !== 1) continue
      const { _id: target, _createdBy: creator } = seed[0]
      if (!Number.isSafeInteger(target) || typeof creator !== 'string') continue
      const context = { entity, target, creator, contract, allowEmptyList: true }
      const steps = list(scenario.steps)
      const creatorRoles = new Set(steps.filter((step) => step.actor?.id === creator).map((step) => roleOf(step.actor)))
      const creatorRole = creatorRoles.size === 1 && [...creatorRoles][0]
      const readers = readsOf(steps, context).filter(({ owner }) => !owner)
      for (const reader of readers) {
        const query = list(contract.queries).find(({ id }) => id === reader.id)
        const before = list(previous.contract.queries).find(({ id }) => id === reader.id)
        if (!sameQuery(before, query) || !query.roles.includes(reader.role)) continue
        const { id, role } = reader
        const scope = recordScope(query, seed[0], spec, clean, t)
        const key = `${id}/${role}/${creatorRole || ''}/${scope}/${reader.visible}`
        if (rows.has(key)) continue
        const creatorName = clean(nameOf(spec, 'roles', creatorRole, t(true, false)))
        const entityName = clean(nameOf(spec, 'entities', entity, t(true, false)))
        const subject = creatorName ? t(`${creatorName}已有的${entityName}`, `Existing ${entityName} from ${creatorName}`)
          : t(`已有${entityName}`, `Existing ${entityName}`)
        rows.set(key, {
          key: `existing/${key}`,
          group: 'queries', id, entity,
          subject: scope ? subject + t(`（${scope}）`, ` (${scope})`) : t('场景中的既有记录', 'Existing record in this case'),
          action: clean(nameOf(spec, 'queries', id, t(true, false))),
          role: clean(nameOf(spec, 'roles', role, t(true, false))),
          scope,
          before: t('读取条件保持', 'Same access rule'),
          after: readerText([reader], creatorRole, spec, clean, t),
          kind: 'held',
          expectation: { cases: [{ stage: 'after', id: clean(scenario.id) }] },
          quotes: [...new Set([...quotes, ...citations(contract, query)])].map(clean),
        })
      }
    }
  }
  return [...rows.values()]
}

export function roundImpact({ spec, previous, rows, prior, journey, request, answers, onObservation, clean, t }) {
  if (!spec?.contract || journey.appearance) return []
  const { contract } = spec
  const old = new Map(prior.map((row) => [roleKey(row), row]))
  const now = new Map(rows.map((row) => [roleKey(row), row]))
  const changed = new Set(rows.filter((row) => row.changed || !old.has(roleKey(row))).map(operationKey))
  // Previous-rule comparisons need the actual preceding snapshot. Older
  // isolated versions can still show their declared rules.
  for (const row of prior) if (!now.has(roleKey(row))) changed.add(operationKey(row))
  const source = new Set([request, ...answers].filter(Boolean))
  const inherited = new Set(list(previous?.contract?.sources).map(({ text }) => text))
  const currentSources = new Set([...source].filter((quote) => !inherited.has(quote)))
  const touchedEntities = new Set()
  const shared = []
  const edits = []
  const held = []
  for (const row of [...rows, ...prior.filter((item) => !now.has(roleKey(item)))]) {
    const key = roleKey(row)
    const before = old.get(key)
    const after = now.get(key)
    const kind = !previous ? 'rule' : !after ? 'removed' : !before ? 'added' : after.changed ? 'changed' : 'held'
    if (kind === 'held' && !changed.has(operationKey(row))) continue
    const entity = after && row.group === 'commands' ? insertEffect(contract, row.id)?.entity : undefined
    if (entity && kind === 'changed') touchedEntities.add(entity)
    const expectation = entity && newRecordExpectation(spec, previous, row, entity, source, clean, t)
    const operation = list((after ? contract : previous?.contract)?.[row.group]).find(({ id }) => id === row.id)
    const rowEntity = entity ?? operation?.entity ?? operation?.target?.entity ??
      (Array.isArray(operation?.effects) && operation.effects[0]?.entity) ?? undefined
    const rawQuotes = citations(after ? contract : previous.contract, operation)
    const quotes = [...rawQuotes.filter((quote) => source.has(quote)), ...rawQuotes.filter((quote) => !source.has(quote))]
      .map(clean).filter(Boolean)
    const name = entity && clean(nameOf(spec, 'entities', entity, t(true, false)))
    const role = clean(row.roleName)
    const action = entity && clean(term(spec.labels, row.group, row.id, t(true, false), ''))
    const conditionChanged = before && after && before.condition !== after.condition
    const resultChanged = before && after && before.result !== after.result
    const summarize = (value) => clean(conditionChanged && !resultChanged ? value?.condition : value?.result)
    const retained = kind === 'changed' && !conditionChanged && after.briefCondition &&
      after.briefCondition !== t('全部记录', 'All records') ? clean(after.briefCondition) : ''
    const effect = {
      key, kind, group: row.group, id: row.id,
      ...(rowEntity && { entity: rowEntity }),
      action: entity ? action || t(`新增${name}`, `Create ${name}`) : clean(row.action),
      role,
      ...(entity && { subject: t(`${role}新增的${name}`, `New ${name} from ${role}`), caption: action }),
      before: before ? summarize(kind === 'held' ? after : before) : previous ? t('此身份不可用', 'Unavailable to this role') : '',
      after: after ? summarize(after) : t('此身份不可用', 'Unavailable to this role'),
      condition: clean(after?.condition), priorCondition: clean(before?.condition),
      result: clean(after?.result), priorResult: clean(before?.result),
      summary: clean(after?.changeSummary),
      retained,
      quotes,
      expectation,
      evidence: after && onObservation(row),
      priorVersion: !after ? previous?.number : undefined,
      dslRequest: !after ? previous?.request : undefined,
      answers: journey.impacts.find((item) => item.group === row.group && item.id === row.id && item.role === row.roleName)?.answers,
    }
    if (kind === 'held') held.push(effect)
    else edits.push(effect)
  }
  for (const item of journey.impacts.filter(({ shared: limit }) => limit)) {
    const afterRule = list(contract.invariants).find(({ id }) => id === item.id)
    const beforeRule = list(previous?.contract.invariants).find(({ id }) => id === item.id)
    const quotes = citations(afterRule ? contract : previous?.contract, afterRule ?? beforeRule).map(clean).filter(Boolean)
    shared.push({ ...item, key: `shared/${item.id}`,
      before: beforeRule ? clean(constraintCondition(beforeRule, previous, t(true, false))) : '',
      after: afterRule ? clean(constraintCondition(afterRule, spec, t(true, false))) : t('本版已移除', 'Removed'),
      priorVersion: item.kind === 'removed' ? previous?.number : undefined, quotes })
  }
  const existing = existingRecordExpectations(spec, previous, touchedEntities, currentSources, clean, t)
  // Show retained records alongside the creation change, before other role
  // controls. Never expose a supplied record title, content, or scenario value.
  return [...roleRenames(spec, previous, rows, clean, t), ...edits, ...existing, ...held, ...shared]
}
