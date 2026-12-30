import { label, term } from '../../shared/kernel-vocabulary.js'

const list = (v) => (Array.isArray(v) ? v : [])
const identity = (v) => (typeof v === 'string' ? v : '')

function nameOf(spec, group, id, zh, clean = identity) {
  return id ? clean(term(spec?.labels, group, id, zh, label(id, zh))) : ''
}

function exprContains(expr, predicate) {
  if (!Array.isArray(expr)) return false
  if (predicate(expr)) return true
  return expr.slice(1).some((child) => exprContains(child, predicate))
}

function isOwnerScoped(expr) {
  return exprContains(expr, (node) =>
    node[0] === 'eq' &&
    node.length === 3 &&
    ((Array.isArray(node[1]) && node[1][0] === 'row' && node[1][1] === '_createdBy' &&
      Array.isArray(node[2]) && node[2][0] === 'actor.id') ||
     (Array.isArray(node[2]) && node[2][0] === 'row' && node[2][1] === '_createdBy' &&
      Array.isArray(node[1]) && node[1][0] === 'actor.id')),
  )
}

function isRoleBypassed(expr, roleId) {
  return Array.isArray(expr) && expr[0] === 'or' && expr.slice(1).some((branch) =>
    Array.isArray(branch) && branch[0] === 'actor.hasRole' && branch[1] === roleId,
  )
}

function accessLevel(op, kind, roleId) {
  if (!list(op?.roles).includes(roleId)) return 'deny'
  const expr = kind === 'query' ? op.where : op.guard
  if (expr === false) return 'deny'
  if ((expr === undefined || expr === true) && !op.target) return 'allow'
  if (isRoleBypassed(expr, roleId)) return 'allow'
  if (isOwnerScoped(expr)) return 'owner'
  return 'guarded'
}

function conciseSnippet(op, kind) {
  if (!op) return ''
  const compact = {}
  if (op.roles) compact.roles = op.roles
  if (kind === 'query') {
    if (op.entity) compact.entity = op.entity
    if (op.where !== undefined) compact.where = op.where
    if (op.limit != null) compact.limit = op.limit
  } else {
    if (op.target) compact.target = op.target
    if (op.guard !== undefined) compact.guard = op.guard
    if (op.effects?.length) compact.effects = op.effects
  }
  const lines = JSON.stringify(compact, null, 2).split('\n')
  return lines.length > 7 ? [...lines.slice(0, 6), '  …', '}'].join('\n') : lines.join('\n')
}

function sameOp(before, after) {
  if (!before || !after) return false
  const { sources: _s1, ...a } = before
  const { sources: _s2, ...b } = after
  return JSON.stringify(a) === JSON.stringify(b)
}

function diffForCell(beforeOp, afterOp, roleId, kind) {
  const hadBefore = !!beforeOp && list(beforeOp.roles).includes(roleId)
  const hasAfter = !!afterOp && list(afterOp.roles).includes(roleId)
  if (!hadBefore && !hasAfter) return 'same'
  if (!hadBefore && hasAfter) return 'added'
  if (hadBefore && !hasAfter) return 'removed'
  return sameOp(beforeOp, afterOp) ? 'same' : 'changed'
}

function resolveSources(contract, op) {
  const byId = new Map(list(contract?.sources).map((s) => [s.id, s.text]))
  return [...new Set(list(op?.sources).map((id) => byId.get(id)).filter((value) => typeof value === 'string' && value))]
}

function collectAiDefaults(kernel, spec, entry, clean = identity) {
  const raw = spec?.aiDefaults ??
    (spec === (kernel?.preview ?? kernel?.current) ? kernel?.visualModel?.aiDefaults : null) ?? []
  return list(raw)
    .filter((item) => item && typeof item.id === 'string')
    .map((item) => ({
      ...item,
      id: clean(item.id),
      label: clean(item.label || item.id),
      summary: clean(item.summary || ''),
      ruleRefs: list(item.ruleRefs).map(clean),
      reversible: item.reversible !== false,
      active: item.active !== false,
    }))
}

function derivePermissionMatrix({ spec, previous, entry, aiDefaults, clean = identity, zh }) {
  const contract = spec?.contract
  if (!contract) return { roles: [], columns: [], cells: [] }
  const prevContract = previous?.contract
  const roleIds = [...new Set([...list(contract.roles), ...list(prevContract?.roles)])]
  const roles = roleIds.map((id) => ({
    id,
    label: nameOf(spec, 'roles', id, zh, clean) || nameOf(previous, 'roles', id, zh, clean) || clean(id),
    removed: !list(contract.roles).includes(id),
  }))

  const columns = []
  const opMap = new Map()
  const addGroup = (group, kind) => {
    const afterList = list(contract[group])
    const beforeList = list(prevContract?.[group])
    const afterById = new Map(afterList.map((op) => [op.id, op]))
    const beforeById = new Map(beforeList.map((op) => [op.id, op]))
    for (const id of new Set([...afterById.keys(), ...beforeById.keys()])) {
      const afterOp = afterById.get(id), beforeOp = beforeById.get(id)
      const colId = `${group}.${id}`
      columns.push({
        id: colId,
        opId: id,
        group,
        kind,
        label: nameOf(afterOp ? spec : previous, group, id, zh, clean) || clean(id),
        entity: afterOp?.entity ?? afterOp?.target?.entity ?? afterOp?.effects?.[0]?.entity ??
          beforeOp?.entity ?? beforeOp?.target?.entity ?? '',
        removed: !afterOp,
      })
      opMap.set(colId, { afterOp, beforeOp, group, kind, id })
    }
  }
  addGroup('commands', 'command')
  addGroup('queries', 'query')

  const defaultRefs = new Set(aiDefaults.filter((d) => d.active && d.ruleOriginVerified === true).flatMap((d) => d.ruleRefs))
  // Contract source text is only a lead. Match it to recorded user input before
  // calling it wording or an answer, just as the server projection does.
  const originByText = new Map()
  for (const turn of [entry?.owner, entry?.turn]) {
    if (!turn || turn.status === 'blocked') continue
    const answers = list(turn.answers)
    if (!answers.length && typeof turn.text === 'string' && turn.text.trim()) originByText.set(turn.text.trim(), 'wording')
    for (const answer of answers) {
      if (typeof answer?.text === 'string' && answer.text.trim()) originByText.set(answer.text.trim(), 'answer')
    }
    if (answers.length > 1) {
      const joined = answers.map((answer) => answer.text).join('\n').trim()
      if (joined) originByText.set(joined, 'answer')
    }
  }
  const verification = spec?.verification
  const actions = list(verification?.actions)
  const disagreements = list(verification?.disagreements)
  const scenarioOps = new Set(
    list(contract.scenarios).flatMap((sc) => list(sc.steps).map((st) =>
      st.command ? `commands.${st.command}:${st.actor?.roles?.[0] ?? ''}`
        : st.query ? `queries.${st.query}:${st.actor?.roles?.[0] ?? ''}` : '',
    )),
  )

  const cells = []
  for (const role of roles) {
    for (const col of columns) {
      const { afterOp, beforeOp, group, kind, id } = opMap.get(col.id)
      const op = afterOp ?? beforeOp
      const access = afterOp ? accessLevel(afterOp, kind, role.id) : 'deny'
      const diff = prevContract ? diffForCell(beforeOp, afterOp, role.id, kind) : 'same'
      const activeContract = afterOp ? contract : prevContract
      const sourceTexts = resolveSources(activeContract, op)
      const quotes = sourceTexts.map(clean).filter(Boolean)
      const rulePath = `${group}.${id}`

      let decisionAxis = 'inferred'
      if (defaultRefs.has(rulePath)) decisionAxis = 'ai_default'
      else if (list(activeContract?.gaps).some((gap) => list(gap?.sources).some((source) => list(op?.sources).includes(source)))) decisionAxis = 'pending'
      else if (sourceTexts.some((source) => originByText.get(source.trim()) === 'answer')) decisionAxis = 'answer'
      else if (sourceTexts.some((source) => originByText.get(source.trim()) === 'wording')) decisionAxis = 'wording'

      const violated = disagreements.some((d) =>
        (kind === 'command' ? d.command === id : d.query === id) &&
        (!d.actor?.roles?.length || d.actor.roles.includes(role.id)),
      )
      const actionLog = actions.find((a) => a.group === group && a.id === id && a.role === role.id)
      const hasAction = actionLog && ['success', 'visible', 'empty', 'denied'].some((k) => (actionLog[k] ?? 0) > 0)
      const inScenario = scenarioOps.has(`${rulePath}:${role.id}`)
      const verificationAxis = violated ? 'violated' : hasAction ? 'verified' : inScenario ? 'expected' : 'untested'

      cells.push({
        roleId: role.id,
        columnId: col.id,
        group,
        opId: id,
        access,
        diff,
        decisionAxis,
        verificationAxis,
        rulePath,
        dslSnippet: clean(conciseSnippet(op, kind)),
        sourceQuotes: quotes,
        evidence: hasAction ? actionLog : null,
      })
    }
  }
  return { roles, columns, cells }
}

function literalValue(expr) {
  if (typeof expr === 'string' || typeof expr === 'boolean') return String(expr)
  return null
}

function collectValues(expr, out = []) {
  const lit = literalValue(expr)
  if (lit !== null) {
    out.push(lit)
    return out
  }
  if (Array.isArray(expr) && expr[0] === 'if') {
    collectValues(expr[2], out)
    collectValues(expr[3], out)
  }
  return out
}

function guardRequiresValue(guard, fieldId) {
  const found = []
  function walk(node) {
    if (!Array.isArray(node)) return
    if (node[0] === 'eq' && node.length === 3) {
      const [, a, b] = node
      if (Array.isArray(a) && a[0] === 'row' && a[1] === fieldId) {
        const v = literalValue(b)
        if (v !== null) found.push(v)
      } else if (Array.isArray(b) && b[0] === 'row' && b[1] === fieldId) {
        const v = literalValue(a)
        if (v !== null) found.push(v)
      }
      return
    }
    if (node[0] === 'and' || node[0] === 'or') node.slice(1).forEach(walk)
  }
  walk(guard)
  return [...new Set(found)]
}

function deriveStateMachines({ spec, previous, clean = identity, zh }) {
  const contract = spec?.contract
  if (!contract) return []
  const prevCommands = new Map(list(previous?.contract?.commands).map((c) => [c.id, c]))
  const machines = []

  for (const entity of list(contract.entities)) {
    const entityLabel = nameOf(spec, 'entities', entity.id, zh, clean) || clean(entity.id)
    const commands = list(contract.commands).filter((cmd) =>
      cmd.target?.entity === entity.id || list(cmd.effects).some((eff) => eff.entity === entity.id),
    )
    for (const field of list(entity.fields)) {
      const isEnum = field.type === 'enum' && list(field.values).length >= 2
      const isBool = field.type === 'boolean'
      if (!isEnum && !isBool) continue
      const touchesField = commands.some((cmd) =>
        list(cmd.effects).some((eff) => eff.entity === entity.id && eff.set && Object.hasOwn(eff.set, field.id)),
      )
      if (!touchesField) continue

      const rawStates = isEnum ? list(field.values).map(String) : ['false', 'true']
      const initialValues = new Set()
      const transitions = []

      for (const cmd of commands) {
        const cmdLabel = nameOf(spec, 'commands', cmd.id, zh, clean) || clean(cmd.id)
        const prevCmd = prevCommands.get(cmd.id)
        const diff = !previous?.contract ? 'same' : !prevCmd ? 'added' : sameOp(prevCmd, cmd) ? 'same' : 'changed'
        const roles = list(cmd.roles).map((r) => nameOf(spec, 'roles', r, zh, clean) || clean(r))
        const sourceQuotes = resolveSources(contract, cmd).map(clean).filter(Boolean)
        const dslSnippet = clean(conciseSnippet(cmd, 'command'))

        for (const eff of list(cmd.effects)) {
          if (eff.entity !== entity.id || !eff.set || !Object.hasOwn(eff.set, field.id)) continue
          const targets = [...new Set(collectValues(eff.set[field.id]))].filter((v) => rawStates.includes(v))
          if (eff.op === 'insert') {
            for (const to of targets) {
              initialValues.add(to)
              transitions.push({
                id: `${cmd.id}:init:${to}`,
                from: '__start__',
                to,
                command: cmd.id,
                label: cmdLabel,
                roles,
                guarded: cmd.guard !== undefined && cmd.guard !== true,
                diff,
                dslSnippet,
                sourceQuotes,
              })
            }
          } else if (eff.op === 'update') {
            const requiredFrom = guardRequiresValue(cmd.guard, field.id).filter((v) => rawStates.includes(v))
            const fromList = requiredFrom.length ? requiredFrom : rawStates.filter((s) => !targets.includes(s))
            for (const from of fromList) {
              for (const to of targets) {
                if (from === to) continue
                transitions.push({
                  id: `${cmd.id}:${from}:${to}`,
                  from,
                  to,
                  command: cmd.id,
                  label: cmdLabel,
                  roles,
                  guarded: cmd.guard !== undefined && cmd.guard !== true,
                  diff,
                  dslSnippet,
                  sourceQuotes,
                })
              }
            }
          }
        }
      }

      if (!transitions.length) continue
      const states = rawStates.map((id) => ({
        id,
        label: isEnum
          ? term(spec.labels, 'values', `${entity.id}.${field.id}.${id}`, zh, label(id, zh))
          : (id === 'true' ? (zh ? '是' : 'Yes') : (zh ? '否' : 'No')),
        initial: initialValues.has(id) || String(field.default) === id,
        kind: 'primary',
      }))
      machines.push({
        entity: entity.id,
        label: entityLabel,
        field: field.id,
        fieldLabel: term(spec.labels, 'fields', `${entity.id}.${field.id}`, zh, label(field.id, zh)),
        states,
        transitions,
      })
    }
  }
  return machines
}

function deriveModuleGraphs({ permissionMatrix, stateMachines, spec, clean = identity, zh }) {
  const contract = spec?.contract
  const entities = list(contract?.entities)
  const roles = list(permissionMatrix?.roles)
  const columns = list(permissionMatrix?.columns)
  const cells = list(permissionMatrix?.cells)
  const entityIds = entities.length
    ? entities.map((e) => e.id)
    : [...new Set(columns.map((c) => c.entity).filter(Boolean))]
  const fallbackIds = entityIds.length ? entityIds : (columns.length ? ['default'] : [])

  const modules = fallbackIds.map((entityId) => {
    const entityLabel = entityId === 'default'
      ? (zh ? '业务模块' : 'Module')
      : (nameOf(spec, 'entities', entityId, zh, clean) || clean(entityId))
    const modCols = columns.filter((c) => (c.entity || 'default') === entityId || (entityIds.length === 1 && !c.entity))
    const modMachines = list(stateMachines).filter((sm) => sm.entity === entityId)
    const nodes = []
    const edges = []
    const nodeSeen = new Set()
    const addNode = (node) => {
      if (nodeSeen.has(node.id)) return
      nodeSeen.add(node.id)
      nodes.push(node)
    }

    const usedRoles = new Set()
    let changed = 0
    for (const col of modCols) {
      const colCells = cells.filter((c) => c.columnId === col.id)
      const activeCells = colCells.filter((c) => c.access !== 'deny' || c.diff !== 'same')
      if (!activeCells.length && !colCells.length) continue
      const sampleCell = activeCells[0] ?? colCells[0]
      const nodeId = `${col.kind}:${col.opId}`
      addNode({
        id: nodeId,
        kind: col.kind === 'command' ? 'command' : 'query',
        label: col.label,
        sublabel: col.kind === 'command' ? (zh ? '动作' : 'Action') : (zh ? '查询' : 'Query'),
        diff: activeCells.some((c) => c.diff !== 'same') ? 'changed' : 'same',
        access: sampleCell?.access,
        rulePath: `${col.group}.${col.opId}`,
        dslSnippet: sampleCell?.dslSnippet,
        sourceQuotes: sampleCell?.sourceQuotes ?? [],
      })
      for (const cell of activeCells) {
        const role = roles.find((r) => r.id === cell.roleId)
        if (!role) continue
        const roleNodeId = `role:${role.id}`
        usedRoles.add(role.id)
        addNode({
          id: roleNodeId,
          kind: 'role',
          label: role.label,
          sublabel: role.id,
          diff: role.removed ? 'removed' : 'same',
        })
        if (cell.diff !== 'same') changed += 1
        edges.push({
          id: `${roleNodeId}->${nodeId}`,
          from: roleNodeId,
          to: nodeId,
          kind: col.kind === 'command' ? 'action' : 'visibility',
          label: col.label,
          access: cell.access,
          diff: cell.diff,
          rulePath: cell.rulePath,
          dslSnippet: cell.dslSnippet,
          sourceQuotes: cell.sourceQuotes ?? [],
          decisionAxis: cell.decisionAxis,
          verificationAxis: cell.verificationAxis,
        })
      }
    }

    let stateCount = 0
    for (const sm of modMachines) {
      for (const st of list(sm.states)) {
        stateCount += 1
        addNode({
          id: `state:${sm.field}.${st.id}`,
          kind: 'state',
          label: st.label,
          sublabel: `${sm.fieldLabel || sm.field}`,
          diff: 'same',
        })
      }
      for (const tr of list(sm.transitions)) {
        const cmdNodeId = `command:${tr.command}`
        const targetStateId = `state:${sm.field}.${tr.to}`
        if (!nodeSeen.has(cmdNodeId) || !nodeSeen.has(targetStateId)) continue
        edges.push({
          id: `tr:${tr.id}`,
          from: cmdNodeId,
          to: targetStateId,
          kind: 'transition',
          label: tr.label,
          access: tr.guarded ? 'guarded' : 'allow',
          diff: tr.diff ?? 'same',
          rulePath: `commands.${tr.command}`,
          dslSnippet: tr.dslSnippet,
          sourceQuotes: tr.sourceQuotes ?? [],
        })
      }
    }

    return {
      id: entityId,
      label: entityLabel,
      summary: zh
        ? `${usedRoles.size} 个角色 · ${modCols.filter((c) => c.kind === 'command').length} 项动作 · ${modCols.filter((c) => c.kind === 'query').length} 项查询`
        : `${usedRoles.size} roles · ${modCols.filter((c) => c.kind === 'command').length} actions · ${modCols.filter((c) => c.kind === 'query').length} queries`,
      stats: {
        roles: usedRoles.size,
        commands: modCols.filter((c) => c.kind === 'command').length,
        queries: modCols.filter((c) => c.kind === 'query').length,
        states: stateCount,
        changed,
      },
      nodes,
      edges,
    }
  }).filter((m) => m.nodes.length > 0)

  return { modules }
}

function normalizeServerVisualModel(vm, { spec, clean = identity, zh }) {
  const pm = vm.permissionMatrix
  const roles = list(pm?.roles).map((r) => ({
    ...r,
    label: clean(term(spec?.labels, 'roles', r.id, zh, r.label || label(r.id, zh))),
  }))
  const columns = list(pm?.columns).map((c) => {
    const group = c.group ?? (c.kind === 'query' ? 'queries' : 'commands')
    const opId = c.opId ?? c.id.replace(/^(?:commands|queries)\./, '')
    return {
      ...c,
      group,
      opId,
      label: clean(term(spec?.labels, group, opId, zh, c.label || label(opId, zh))),
    }
  })
  const cells = list(pm?.cells).map((cell) => {
    const group = cell.group ?? (cell.rulePath?.startsWith('queries.') ? 'queries' : 'commands')
    const opId = cell.opId ?? cell.rulePath?.split('.')[1] ?? cell.columnId
    return {
      ...cell,
      group,
      opId,
      ...(cell.dslSnippet && { dslSnippet: clean(cell.dslSnippet) }),
      sourceQuotes: list(cell.sourceQuotes).map(clean).filter(Boolean),
    }
  })
  const stateMachines = list(vm.stateMachines).map((sm) => ({
    ...sm,
    label: clean(term(spec?.labels, 'entities', sm.entity, zh, sm.label || label(sm.entity, zh))),
    fieldLabel: clean(term(spec?.labels, 'fields', `${sm.entity}.${sm.field}`, zh, sm.fieldLabel || label(sm.field, zh))),
    states: list(sm.states).map((st) => ({
      ...st,
      label: clean(term(spec?.labels, 'values', `${sm.entity}.${sm.field}.${st.id}`, zh, st.label || label(st.id, zh))),
    })),
    transitions: list(sm.transitions).map((tr) => ({
      ...tr,
      label: clean(term(spec?.labels, 'commands', tr.command, zh, tr.label || label(tr.command, zh))),
      roles: list(tr.roles).map((r) => clean(term(spec?.labels, 'roles', r, zh, label(r, zh)))),
      ...(tr.dslSnippet && { dslSnippet: clean(tr.dslSnippet) }),
      sourceQuotes: list(tr.sourceQuotes).map(clean).filter(Boolean),
    })),
  }))
  const permissionMatrix = { roles, columns, cells }
  const moduleGraphs = vm.moduleGraphs?.modules?.length
    ? {
        modules: list(vm.moduleGraphs.modules).map((mod) => ({
          ...mod,
          label: clean(mod.label || nameOf(spec, 'entities', mod.id, zh, clean) || mod.id),
          summary: clean(mod.summary || ''),
          nodes: list(mod.nodes).map((n) => ({
            ...n,
            label: clean(n.label || n.id),
            sublabel: clean(n.sublabel || ''),
            ...(n.dslSnippet && { dslSnippet: clean(n.dslSnippet) }),
            sourceQuotes: list(n.sourceQuotes).map(clean).filter(Boolean),
          })),
          edges: list(mod.edges).map((e) => ({
            ...e,
            label: clean(e.label || ''),
            ...(e.dslSnippet && { dslSnippet: clean(e.dslSnippet) }),
            sourceQuotes: list(e.sourceQuotes).map(clean).filter(Boolean),
          })),
        })),
      }
    : deriveModuleGraphs({ permissionMatrix, stateMachines, spec, clean, zh })
  return {
    permissionMatrix,
    stateMachines,
    moduleGraphs,
    aiDefaults: list(vm.aiDefaults).map((d) => ({
      ...d,
      label: clean(d.label || d.id),
      summary: clean(d.summary || ''),
    })),
  }
}

export function resolveVisualModel({ kernel, spec, previous, entry, clean = identity, zh }) {
  if (!spec?.contract) {
    return {
      permissionMatrix: { roles: [], columns: [], cells: [] },
      stateMachines: [],
      moduleGraphs: { modules: [] },
      aiDefaults: [],
    }
  }
  const activeSpec = kernel?.preview ?? kernel?.current
  const isLive = spec === activeSpec || (!!spec.number && spec.number === activeSpec?.number && spec.request === activeSpec?.request)
  const serverVm = isLive ? (spec.visualModel ?? kernel?.visualModel) : spec.visualModel
  if (serverVm?.permissionMatrix?.roles?.length || serverVm?.moduleGraphs?.modules?.length) {
    return normalizeServerVisualModel(serverVm, { spec, clean, zh })
  }
  const aiDefaults = collectAiDefaults(kernel, spec, entry, clean)
  const permissionMatrix = derivePermissionMatrix({ spec, previous, entry, aiDefaults, clean, zh })
  const stateMachines = deriveStateMachines({ spec, previous, clean, zh })
  return {
    permissionMatrix,
    stateMachines,
    moduleGraphs: deriveModuleGraphs({ permissionMatrix, stateMachines, spec, clean, zh }),
    aiDefaults,
  }
}
