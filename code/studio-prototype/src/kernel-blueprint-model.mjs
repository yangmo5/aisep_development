// Deterministic 4A x C4 Project Blueprint Model derived purely from AISEP 8-Tuple DSL
// (R, E, C, Q, I, S, G, P). Zero extra LLM calls, zero domain hardcoding.

import { label as fallbackLabel, term } from '../../shared/kernel-vocabulary.js'

const list = (v) => (Array.isArray(v) ? v : [])

function stripSources(item) {
  if (!item || typeof item !== 'object') return item
  const { sources: _s, ...rest } = item
  return rest
}

function sameDef(a, b) {
  return JSON.stringify(stripSources(a)) === JSON.stringify(stripSources(b))
}

function parseRefTarget(typeStr) {
  if (typeof typeStr !== 'string') return null
  const m = /^ref\(([A-Za-z][A-Za-z0-9_]*)\)$/u.exec(typeStr.trim())
  return m ? m[1] : null
}

function collectReferencedEntities(expr, out = new Set()) {
  if (!Array.isArray(expr) || !expr.length) return out
  const [op, arg1] = expr
  if ((op === 'exists' || op === 'count' || op === 'sum') && typeof arg1 === 'string') {
    out.add(arg1)
  }
  for (let i = 1; i < expr.length; i++) {
    collectReferencedEntities(expr[i], out)
  }
  return out
}

function hasOp(expr, targetOp) {
  if (!Array.isArray(expr) || !expr.length) return false
  if (expr[0] === targetOp) return true
  for (let i = 1; i < expr.length; i++) {
    if (hasOp(expr[i], targetOp)) return true
  }
  return false
}

function summarizeGuardChips(cmd, ownEntityId, labelFor, zh) {
  const chips = []
  const guard = cmd?.guard
  if (guard === undefined || guard === true) return chips

  const refEnts = collectReferencedEntities(guard)
  for (const refEnt of refEnts) {
    const entLabel = labelFor('entities', refEnt)
    if (refEnt === ownEntityId) {
      if (hasOp(guard, 'not')) {
        chips.push({ kind: 'unique', text: zh ? `防重复（${entLabel}）` : `Uniqueness (${entLabel})` })
      } else {
        chips.push({ kind: 'check', text: zh ? `关联核验（${entLabel}）` : `Check (${entLabel})` })
      }
    } else if (hasOp(guard, 'sum')) {
      chips.push({ kind: 'quota', targetEntity: refEnt, text: zh ? `累计额度校验 → ${entLabel}` : `Quota check → ${entLabel}` })
    } else {
      chips.push({ kind: 'cross', targetEntity: refEnt, text: zh ? `跨模块校验 → ${entLabel}` : `Cross-check → ${entLabel}` })
    }
  }
  if (hasOp(guard, 'actor.attr')) {
    chips.push({ kind: 'scope', text: zh ? '归属组织隔离' : 'Org-scoped' })
  }
  if (JSON.stringify(guard).includes('"_createdBy"')) {
    chips.push({ kind: 'owner', text: zh ? '仅限创建人' : 'Creator only' })
  }
  if (!chips.length) {
    chips.push({ kind: 'rule', text: zh ? '业务条件护栏' : 'Rule guard' })
  }
  return chips
}

function inferReadScope(queries, roleId) {
  const allowed = queries.filter((q) => list(q.roles).includes(roleId))
  if (!allowed.length) return 'none'
  const hasFull = allowed.some((q) => q.where === true || q.where === undefined ||
    (Array.isArray(q.where) && q.where[0] === 'or' && q.where.slice(1).some((b) => Array.isArray(b) && b[0] === 'actor.hasRole' && b[1] === roleId)) ||
    (Array.isArray(q.where) && q.where[0] === 'if' && Array.isArray(q.where[1]) && q.where[1][0] === 'actor.hasRole' && q.where[1][1] === roleId && q.where[2] === true))
  if (hasFull) return 'all'
  const hasOwner = allowed.some((q) => JSON.stringify(q.where ?? null).includes('"_createdBy"'))
  if (hasOwner) return 'owner'
  return 'scoped'
}

function commandEntity(cmd, entities) {
  if (cmd.target?.entity) return cmd.target.entity
  const eff = list(cmd.effects).find((e) => e?.entity)
  if (eff?.entity) return eff.entity
  return entities[0]?.id ?? null
}

function commandKind(cmd) {
  const ops = list(cmd.effects).map((e) => e?.op)
  if (ops.includes('delete')) return 'delete'
  if (ops.includes('insert') && !cmd.target) return 'create'
  if (ops.includes('update')) return 'update'
  return cmd.target ? 'update' : 'create'
}

function resolveSourcesMap(contract) {
  const map = new Map()
  for (const s of list(contract?.sources)) {
    if (s?.id && typeof s.text === 'string') map.set(s.id, s.text)
  }
  return map
}

function quotesFor(sourceIds, sourcesMap) {
  return [...new Set(list(sourceIds).map((id) => sourcesMap.get(id)).filter(Boolean))]
}

function collectLabelsFromPresentation(presentation, queryToEntity, commandToEntity) {
  const scoped = new Map() // `${entityId}.${fieldId}` -> label
  const global = new Map() // `${fieldId}` -> label
  const commands = new Map() // `${commandId}` -> label
  const recordField = (entityId, fieldId, lbl) => {
    if (typeof fieldId !== 'string' || !fieldId || typeof lbl !== 'string') return
    const clean = lbl.trim()
    if (!clean || clean === fieldId) return
    if (entityId && !scoped.has(`${entityId}.${fieldId}`)) scoped.set(`${entityId}.${fieldId}`, clean)
    if (!global.has(fieldId)) global.set(fieldId, clean)
  }
  const recordCmd = (cmdId, lbl) => {
    if (typeof cmdId !== 'string' || !cmdId || typeof lbl !== 'string') return
    const clean = lbl.trim()
    if (!clean || clean === cmdId) return
    if (!commands.has(cmdId)) commands.set(cmdId, clean)
  }
  const walk = (node, ctxEntity) => {
    if (!node || typeof node !== 'object') return
    let ent = ctxEntity
    if (typeof node.query === 'string' && queryToEntity.has(node.query)) ent = queryToEntity.get(node.query)
    if (typeof node.command === 'string' && commandToEntity.has(node.command)) ent = commandToEntity.get(node.command)
    if (node.type === 'button' && node.command && node.label) recordCmd(node.command, node.label)
    if (node.type === 'form' && node.command && node.submitLabel) recordCmd(node.command, node.submitLabel)
    if ((node.type === 'modal' || node.type === 'drawer') && node.content?.command) {
      recordCmd(node.content.command, node.triggerLabel || node.title)
    }
    if (Array.isArray(node.columns)) {
      for (const col of node.columns) recordField(ent, col?.field, col?.label)
    }
    if (Array.isArray(node.fields)) {
      for (const f of node.fields) recordField(ent, f?.name || f?.id || f?.field, f?.label)
    }
    if (node.type === 'metric' && node.field && node.label && !node.aggregate) {
      recordField(ent, node.field, node.label)
    }
    for (const k of ['children', 'headerActions', 'rowActions']) {
      if (Array.isArray(node[k])) node[k].forEach((c) => walk(c, ent))
    }
    if (node.content) walk(node.content, ent)
    if (node.item) walk(node.item, ent)
    if (Array.isArray(node.items)) node.items.forEach((t) => walk(t?.content, ent))
    if (Array.isArray(node.steps)) node.steps.forEach((s) => walk(s?.content, ent))
  }
  for (const v of list(presentation?.views)) walk(v?.root, null)
  return { scoped, global, commands }
}

function describeInvariant(inv, fieldLabelFor, entityLabelFor, rawLabel, zh) {
  // Prefer explicit localized caption from labels.invariants when available
  if (zh && /[\u4e00-\u9fff]/u.test(rawLabel)) return rawLabel
  const check = inv?.check
  if (Array.isArray(check) && check[0] === 'not' && Array.isArray(check[1]) && check[1][0] === 'exists') {
    const [, entId, cond] = check[1]
    if (Array.isArray(cond)) {
      const cmpNeg = { lt: '≥', lte: '>', gt: '≤', gte: '<' }
      if (Object.hasOwn(cmpNeg, cond[0]) && Array.isArray(cond[1]) && cond[1][0] === 'row' && typeof cond[1][1] === 'string' && (typeof cond[2] === 'number' || typeof cond[2] === 'string')) {
        const fLabel = fieldLabelFor(entId, cond[1][1])
        return `${fLabel} ${cmpNeg[cond[0]]} ${cond[2]}`
      }
      // FK validity: ["and", ["ne", ["row", fk], null], ["not", ["exists", targetEnt, ...]]]
      if (cond[0] === 'and' && cond.length >= 3) {
        const nePart = cond.find((c) => Array.isArray(c) && c[0] === 'ne' && Array.isArray(c[1]) && c[1][0] === 'row')
        const notExPart = cond.find((c) => Array.isArray(c) && c[0] === 'not' && Array.isArray(c[1]) && c[1][0] === 'exists')
        if (nePart && notExPart) {
          const fLabel = fieldLabelFor(entId, nePart[1][1])
          const tgtLabel = entityLabelFor(notExPart[1][1])
          return zh ? `${fLabel}须指向有效${tgtLabel}` : `${fLabel} must reference valid ${tgtLabel}`
        }
      }
      if (cond[0] === 'not' && Array.isArray(cond[1]) && cond[1][0] === 'exists') {
        const tgtLabel = entityLabelFor(cond[1][1])
        return zh ? `必须关联有效${tgtLabel}` : `Must reference valid ${tgtLabel}`
      }
    }
  }
  return rawLabel
}

function collectQueriesInNode(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out
  if (typeof node.query === 'string') out.add(node.query)
  for (const k of ['children', 'headerActions', 'rowActions']) {
    if (Array.isArray(node[k])) node[k].forEach((c) => collectQueriesInNode(c, out))
  }
  if (node.content) collectQueriesInNode(node.content, out)
  if (node.item) collectQueriesInNode(node.item, out)
  if (Array.isArray(node.items)) node.items.forEach((t) => collectQueriesInNode(t?.content, out))
  if (Array.isArray(node.steps)) node.steps.forEach((s) => collectQueriesInNode(s?.content, out))
  return out
}

function extractLifecycle(entity, entCommands, labelFor, zh) {
  const fields = list(entity.fields)
  // Prefer enum status-like field, fallback to boolean state toggle
  const enumField = fields.find((f) => f.type === 'enum' && list(f.values).length >= 2)
  if (enumField) {
    const initialVal = enumField.default ?? enumField.values[0]
    const states = enumField.values.map((val, idx) => ({
      id: String(val),
      label: labelFor('values', String(val)) || String(val),
      initial: val === initialVal || idx === 0,
    }))
    const transitions = []
    for (const cmd of entCommands) {
      const cmdLbl = labelFor('commands', cmd.id)
      for (const eff of list(cmd.effects)) {
        if (eff?.entity !== entity.id || !eff.set) continue
        if (Object.hasOwn(eff.set, enumField.id)) {
          const valExpr = eff.set[enumField.id]
          if (typeof valExpr === 'string' && enumField.values.includes(valExpr)) {
            transitions.push({ cmdId: cmd.id, label: cmdLbl, to: valExpr, roles: list(cmd.roles) })
          } else {
            transitions.push({ cmdId: cmd.id, label: cmdLbl, to: null, roles: list(cmd.roles) })
          }
        }
      }
    }
    return {
      fieldId: enumField.id,
      fieldLabel: labelFor('fields', enumField.id),
      states,
      transitions,
    }
  }

  const boolField = fields.find((f) => f.type === 'boolean')
  if (boolField) {
    const fLabel = labelFor('fields', boolField.id)
    const def = boolField.default === true
    return {
      fieldId: boolField.id,
      fieldLabel: fLabel,
      states: [
        { id: 'false', label: zh ? `正常（未${fLabel.replace(/^是否/, '')}）` : `Active`, initial: !def },
        { id: 'true', label: zh ? `已${fLabel.replace(/^是否/, '')}` : fLabel, initial: def },
      ],
      transitions: entCommands
        .filter((c) => list(c.effects).some((e) => e?.entity === entity.id && e.set && Object.hasOwn(e.set, boolField.id)))
        .map((c) => ({ cmdId: c.id, label: labelFor('commands', c.id), to: 'true', roles: list(c.roles) })),
    }
  }
  return null
}

/**
 * Builds the complete deterministic 4A x C4 Blueprint model for a contract/presentation revision.
 */
export function buildBlueprintModel({ spec, previous = null, zh = true } = {}) {
  const contract = spec?.contract
  if (!contract) return null

  const labelFor = (group, id) => {
    const resolved = term(spec.labels, group, id, zh, fallbackLabel(id, zh))
    return resolved || id
  }
  const prevContract = previous?.contract ?? null
  const sourcesMap = resolveSourcesMap(contract)

  const prevRoles = new Set(list(prevContract?.roles))
  const prevEntities = new Map(list(prevContract?.entities).map((e) => [e.id, e]))
  const prevCommands = new Map(list(prevContract?.commands).map((c) => [c.id, c]))
  const prevQueries = new Map(list(prevContract?.queries).map((q) => [q.id, q]))
  const prevInvariants = new Map(list(prevContract?.invariants).map((i) => [i.id, i]))

  const entitiesRaw = list(contract.entities)
  const commandsRaw = list(contract.commands)
  const queriesRaw = list(contract.queries)
  const invariantsRaw = list(contract.invariants)
  const rolesRaw = list(contract.roles)

  // Map each entity -> subsystemId using Presentation (P) subsystems + views
  const queryToEntity = new Map(queriesRaw.map((q) => [q.id, q.entity]))
  const commandToEntity = new Map(commandsRaw.map((c) => [c.id, commandEntity(c, entitiesRaw)]))
  const presLabels = collectLabelsFromPresentation(spec.presentation, queryToEntity, commandToEntity)

  const labelForWithPres = (group, id) => {
    const fromDict = term(spec.labels, group, id, zh, '')
    if (fromDict) return fromDict
    if (group === 'commands' && zh && presLabels.commands.has(id)) return presLabels.commands.get(id)
    return labelFor(group, id)
  }

  const fieldLabelFor = (entityId, fieldId, refTarget = null) => {
    const fromScoped = term(spec.labels, 'fields', `${entityId}.${fieldId}`, zh, '')
    if (fromScoped) return fromScoped
    const fromLabels = term(spec.labels, 'fields', fieldId, zh, '')
    if (fromLabels) return fromLabels
    if (zh) {
      const fromPresScoped = presLabels.scoped.get(`${entityId}.${fieldId}`)
      if (fromPresScoped) return fromPresScoped
      const fromPresGlobal = presLabels.global.get(fieldId)
      if (fromPresGlobal) return fromPresGlobal
      if (refTarget) return `关联${labelFor('entities', refTarget)}`
    }
    return fallbackLabel(fieldId, zh)
  }

  const entityToSubsystem = new Map()
  const presSubsystems = list(spec.presentation?.subsystems)
  const presViews = list(spec.presentation?.views)

  if (presSubsystems.length >= 2) {
    for (const v of presViews) {
      if (!v?.group) continue
      const qs = collectQueriesInNode(v.root)
      for (const qId of qs) {
        const eid = queryToEntity.get(qId)
        if (eid && !entityToSubsystem.has(eid)) entityToSubsystem.set(eid, v.group)
      }
    }
  }

  const subsystemMap = new Map()
  if (presSubsystems.length >= 2) {
    for (const s of presSubsystems) {
      if (s?.id) subsystemMap.set(s.id, { id: s.id, title: s.title || s.label || s.id, entityIds: [] })
    }
    const fallbackSubId = presSubsystems[0].id
    for (const ent of entitiesRaw) {
      const sid = entityToSubsystem.get(ent.id) || fallbackSubId
      if (!subsystemMap.has(sid)) subsystemMap.set(sid, { id: sid, title: sid, entityIds: [] })
      subsystemMap.get(sid).entityIds.push(ent.id)
    }
  } else {
    const coreTitle = spec.presentation?.brandTitle || (zh ? '核心业务域' : 'Core Domain')
    subsystemMap.set('core', {
      id: 'core',
      title: coreTitle,
      entityIds: entitiesRaw.map((e) => e.id),
    })
    for (const ent of entitiesRaw) entityToSubsystem.set(ent.id, 'core')
  }

  // Build Entities with full 4A metadata + diff status
  const entities = entitiesRaw.map((ent) => {
    const entCmds = commandsRaw.filter((c) => commandEntity(c, entitiesRaw) === ent.id)
    const entQueries = queriesRaw.filter((q) => q.entity === ent.id)
    const entInvs = invariantsRaw.filter((inv) => {
      const refs = collectReferencedEntities(inv.check)
      return refs.has(ent.id) || (entitiesRaw.length === 1)
    })

    const prevEnt = prevEntities.get(ent.id)
    const entChanged = !prevEnt
      ? (prevContract ? 'added' : 'frozen')
      : (!sameDef(prevEnt, ent) ||
        entCmds.some((c) => !prevCommands.has(c.id) || !sameDef(prevCommands.get(c.id), c)) ||
        entQueries.some((q) => !prevQueries.has(q.id) || !sameDef(prevQueries.get(q.id), q)) ||
        entInvs.some((i) => !prevInvariants.has(i.id) || !sameDef(prevInvariants.get(i.id), i)))
        ? 'changed'
        : 'frozen'

    const fields = list(ent.fields).map((f) => {
      const refTarget = parseRefTarget(f.type)
      const prevField = prevEnt ? list(prevEnt.fields).find((pf) => pf.id === f.id) : null
      const fDiff = !prevContract ? 'frozen' : !prevEnt || !prevField ? 'added' : sameDef(prevField, f) ? 'frozen' : 'changed'
      return {
        id: f.id,
        label: fieldLabelFor(ent.id, f.id, refTarget),
        type: f.type,
        required: Boolean(f.required),
        refTarget,
        refTargetLabel: refTarget ? labelFor('entities', refTarget) : null,
        enumValues: list(f.values),
        diff: fDiff,
      }
    })

    const participatingRoles = rolesRaw.filter((r) =>
      entCmds.some((c) => list(c.roles).includes(r)) || entQueries.some((q) => list(q.roles).includes(r)),
    )

    const allSourceIds = [...new Set([
      ...entCmds.flatMap((c) => list(c.sources)),
      ...entQueries.flatMap((q) => list(q.sources)),
      ...entInvs.flatMap((i) => list(i.sources)),
    ])]

    return {
      id: ent.id,
      label: labelFor('entities', ent.id),
      subsystemId: entityToSubsystem.get(ent.id) || [...subsystemMap.keys()][0],
      diff: entChanged,
      fields,
      commandCount: entCmds.length,
      queryCount: entQueries.length,
      invariantCount: entInvs.length,
      roles: participatingRoles.map((r) => ({ id: r, label: labelFor('roles', r) })),
      invariants: entInvs.map((inv) => ({
        id: inv.id,
        label: describeInvariant(inv, fieldLabelFor, (eid) => labelFor('entities', eid), labelFor('invariants', inv.id), zh),
        diff: !prevContract ? 'frozen' : !prevInvariants.has(inv.id) ? 'added' : sameDef(prevInvariants.get(inv.id), inv) ? 'frozen' : 'changed',
        quotes: quotesFor(inv.sources, sourcesMap),
      })),
      quotes: quotesFor(allSourceIds, sourcesMap),
    }
  })

  const entityById = new Map(entities.map((e) => [e.id, e]))

  // Build REAL cross-entity relations (DA foreign keys + BA cross-entity rules/quotas)
  const relations = []
  const seenRel = new Set()

  // 1) Structural FK relations: ref(target)
  for (const ent of entities) {
    for (const f of ent.fields) {
      if (!f.refTarget || !entityById.has(f.refTarget)) continue
      const key = `ref:${ent.id}->${f.refTarget}:${f.id}`
      if (seenRel.has(key)) continue
      seenRel.add(key)
      relations.push({
        id: key,
        kind: 'ref',
        from: ent.id,
        fromLabel: ent.label,
        to: f.refTarget,
        toLabel: entityById.get(f.refTarget).label,
        label: f.label,
        detail: zh
          ? `「${ent.label}」通过字段「${f.label}」关联到「${entityById.get(f.refTarget).label}」（${f.required ? '必填引用' : '可选兼容引用'}）。`
          : `${ent.label} references ${entityById.get(f.refTarget).label} via ${f.label} (${f.required ? 'required' : 'optional'}).`,
        diff: f.diff,
        quotes: ent.quotes.slice(0, 3),
      })
    }
  }

  // 2) Cross-entity business guard / quota / invariant / atomic cross-write rules
  const crossBucket = new Map()
  for (const cmd of commandsRaw) {
    const srcEnt = commandEntity(cmd, entitiesRaw)
    if (!srcEnt || !entityById.has(srcEnt)) continue
    const touched = collectReferencedEntities(cmd.guard)
    for (const ens of list(cmd.ensures)) collectReferencedEntities(ens, touched)
    const writeTargets = new Set()
    for (const eff of list(cmd.effects)) {
      if (eff?.entity && eff.entity !== srcEnt && entityById.has(eff.entity)) {
        touched.add(eff.entity)
        writeTargets.add(eff.entity)
      }
    }
    for (const tgtEnt of touched) {
      if (tgtEnt === srcEnt || !entityById.has(tgtEnt)) continue
      const pairKey = `rule:${srcEnt}->${tgtEnt}`
      const isQuota = hasOp(cmd.guard, 'sum')
      const isWrite = writeTargets.has(tgtEnt)
      const cmdDiff = !prevContract ? 'frozen' : !prevCommands.has(cmd.id) ? 'added' : sameDef(prevCommands.get(cmd.id), cmd) ? 'frozen' : 'changed'
      if (!crossBucket.has(pairKey)) {
        crossBucket.set(pairKey, {
          id: pairKey,
          kind: 'rule',
          from: srcEnt,
          fromLabel: entityById.get(srcEnt).label,
          to: tgtEnt,
          toLabel: entityById.get(tgtEnt).label,
          isQuota,
          isWrite,
          rules: [],
          diff: cmdDiff,
          quotes: new Set(),
        })
      }
      const entry = crossBucket.get(pairKey)
      entry.isQuota = entry.isQuota || isQuota
      entry.isWrite = entry.isWrite || isWrite
      if (cmdDiff === 'added' || (cmdDiff === 'changed' && entry.diff === 'frozen')) entry.diff = cmdDiff
      entry.rules.push({ id: cmd.id, kind: 'command', label: labelForWithPres('commands', cmd.id) })
      for (const q of quotesFor(cmd.sources, sourcesMap)) entry.quotes.add(q)
    }
  }
  for (const entry of crossBucket.values()) {
    const ruleNames = entry.rules.map((r) => r.label)
    const primaryName = ruleNames[0]
    const hasCjk = primaryName && /[\u4e00-\u9fff]/u.test(primaryName)
    relations.push({
      id: entry.id,
      kind: 'rule',
      from: entry.from,
      fromLabel: entry.fromLabel,
      to: entry.to,
      toLabel: entry.toLabel,
      label: entry.isQuota
        ? (zh ? '额度/状态校验' : 'Quota & state guard')
        : entry.isWrite
          ? (zh ? (hasCjk ? primaryName : '跨表原子联动') : (primaryName || 'Cross-entity write'))
          : (hasCjk ? primaryName : (zh ? '业务规则校验' : (primaryName || 'Business rule check'))),
      detail: entry.isWrite
        ? (zh
            ? `执行「${ruleNames.join('、')}」时，在同一事务中联动读写「${entry.toLabel}」并执行业务守卫校验。`
            : `Executing ${ruleNames.join(', ')} atomically updates or inserts into ${entry.toLabel}.`)
        : (zh
            ? `执行「${ruleNames.join('、')}」时，实时校验「${entry.toLabel}」的业务状态或额度约束。`
            : `Executing ${ruleNames.join(', ')} validates business constraints on ${entry.toLabel}.`),
      rules: entry.rules,
      diff: entry.diff,
      quotes: [...entry.quotes].slice(0, 4),
    })
  }

  // Finalize subsystems with rolled-up stats & diff
  const subsystems = [...subsystemMap.values()]
    .filter((s) => s.entityIds.length > 0)
    .map((s) => {
      const ents = s.entityIds.map((id) => entityById.get(id)).filter(Boolean)
      const allAdded = ents.every((e) => e.diff === 'added')
      const anyChanged = ents.some((e) => e.diff === 'added' || e.diff === 'changed')
      const subDiff = !prevContract ? 'frozen' : allAdded ? 'added' : anyChanged ? 'changed' : 'frozen'
      const roleSet = new Map()
      for (const e of ents) for (const r of e.roles) roleSet.set(r.id, r)
      return {
        id: s.id,
        title: s.title,
        diff: subDiff,
        entities: ents,
        roleCount: roleSet.size,
        roles: [...roleSet.values()],
        commandCount: ents.reduce((acc, e) => acc + e.commandCount, 0),
        invariantCount: ents.reduce((acc, e) => acc + e.invariantCount, 0),
      }
    })

  // Build 4A BA Layer: Role Swimlane & Workflow per Entity
  const swimlanesByEntity = {}
  for (const ent of entities) {
    const rawEnt = entitiesRaw.find((e) => e.id === ent.id)
    const entCmds = commandsRaw.filter((c) => commandEntity(c, entitiesRaw) === ent.id)
    const entQueries = queriesRaw.filter((q) => q.entity === ent.id)
    const lifecycle = extractLifecycle(rawEnt, entCmds, labelFor, zh)

    const lanes = []
    const deniedRoles = []
    for (const roleId of rolesRaw) {
      const roleLabel = labelFor('roles', roleId)
      const readScope = inferReadScope(entQueries, roleId)
      const roleCmds = entCmds
        .filter((c) => list(c.roles).includes(roleId))
        .map((c) => {
          const kind = commandKind(c)
          const diff = !prevContract ? 'frozen' : !prevCommands.has(c.id) ? 'added' : sameDef(prevCommands.get(c.id), c) ? 'frozen' : 'changed'
          return {
            id: c.id,
            label: labelFor('commands', c.id),
            kind,
            diff,
            guards: summarizeGuardChips(c, ent.id, labelFor, zh),
            inputs: list(c.input).map((f) => ({ id: f.id, label: fieldLabelFor(ent.id, f.id, parseRefTarget(f.type)), required: Boolean(f.required) })),
            quotes: quotesFor(c.sources, sourcesMap),
          }
        })
        .sort((a, b) => {
          const rank = { create: 0, update: 1, delete: 2 }
          return (rank[a.kind] ?? 1) - (rank[b.kind] ?? 1)
        })

      if (readScope === 'none' && !roleCmds.length) {
        deniedRoles.push({ id: roleId, label: roleLabel })
        continue
      }

      const readLabel = readScope === 'all'
        ? (zh ? '全部可见' : 'Full read')
        : readScope === 'owner'
          ? (zh ? '仅本人记录' : 'Own records')
          : readScope === 'scoped'
            ? (zh ? '按权限范围可见' : 'Scoped read')
            : (zh ? '无查看入口' : 'Write only')

      lanes.push({
        id: roleId,
        label: roleLabel,
        isAdded: Boolean(prevContract && !prevRoles.has(roleId)),
        readScope,
        readLabel,
        actions: roleCmds,
      })
    }

    // Related cross-entity rules touching this entity (outbound or inbound)
    const relatedEdges = relations.filter((r) => r.from === ent.id || r.to === ent.id)

    swimlanesByEntity[ent.id] = {
      entity: ent,
      lifecycle,
      lanes,
      deniedRoles,
      invariants: ent.invariants,
      relatedEdges,
    }
  }

  // Verification badge
  const v = spec.verification
  let verificationOk = null
  let verificationText = ''
  if (v?.independent?.total > 0) {
    verificationOk = v.independent.passed === v.independent.total && !v.independent.failed
    verificationText = zh
      ? `独立核验 ${v.independent.passed ?? 0}/${v.independent.total}`
      : `Verified ${v.independent.passed ?? 0}/${v.independent.total}`
  } else if (v?.replay?.total > 0) {
    verificationOk = v.replay.passed === v.replay.total
    verificationText = zh
      ? `场景核验 ${v.replay.passed ?? 0}/${v.replay.total}`
      : `Scenarios ${v.replay.passed ?? 0}/${v.replay.total}`
  }

  return {
    brandTitle: spec.presentation?.brandTitle || (zh ? '项目蓝图' : 'Project Blueprint'),
    version: spec.number ?? 1,
    hasDiff: Boolean(prevContract),
    roles: rolesRaw.map((r) => ({
      id: r,
      label: labelFor('roles', r),
      diff: !prevContract ? 'frozen' : !prevRoles.has(r) ? 'added' : 'frozen',
    })),
    subsystems,
    entities,
    relations,
    swimlanesByEntity,
    summary: {
      subsystemCount: subsystems.length,
      entityCount: entities.length,
      roleCount: rolesRaw.length,
      commandCount: commandsRaw.length,
      relationCount: relations.length,
      addedCount: entities.filter((e) => e.diff === 'added').length,
      changedCount: entities.filter((e) => e.diff === 'changed').length,
      frozenCount: entities.filter((e) => e.diff === 'frozen').length,
      verificationOk,
      verificationText,
    },
  }
}
