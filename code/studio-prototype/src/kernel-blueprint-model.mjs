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

function cleanValueCaption(rawVal, text, zh) {
  if (typeof text !== 'string') return ''
  const trimmed = text.trim()
  if (!zh || !trimmed || !/[\u4e00-\u9fff]/u.test(trimmed)) return trimmed
  const valStr = String(rawVal ?? '').trim()
  if (!valStr) return trimmed
  const escaped = valStr.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const stripped = trimmed.replace(new RegExp(`\\s*[（(]\\s*${escaped}\\s*[)）]\\s*$`, 'iu'), '').trim()
  return stripped || trimmed
}

function collectRowFields(expr, entId, out = []) {
  if (!Array.isArray(expr) || !expr.length) return out
  if (expr[0] === 'row' && typeof expr[1] === 'string' && !expr[1].startsWith('_')) {
    if (!out.includes(expr[1])) out.push(expr[1])
    return out
  }
  for (let i = 1; i < expr.length; i++) collectRowFields(expr[i], entId, out)
  return out
}

function extractUniqueFieldsFromCond(expr) {
  if (!Array.isArray(expr) || !expr.length) return []
  const op = expr[0]
  if ((op === 'eq' || op === '==') && Array.isArray(expr[1]) && Array.isArray(expr[2])) {
    const [a, b] = [expr[1], expr[2]]
    if (a[0] === 'row' && b[0] === 'row' && typeof a[1] === 'string' && a[1] === b[1] && !a[1].startsWith('_')) {
      return [a[1]]
    }
  }
  if (op === 'and') {
    const out = []
    for (let i = 1; i < expr.length; i++) {
      for (const f of extractUniqueFieldsFromCond(expr[i])) {
        if (!out.includes(f)) out.push(f)
      }
    }
    return out
  }
  return []
}

function formatEntityField(entLabel, fLabel, zh) {
  if (!zh) return `${entLabel} ${fLabel}`.trim()
  if (!entLabel) return fLabel
  if (!fLabel) return entLabel
  if (fLabel.includes(entLabel)) return fLabel
  return `${entLabel}${fLabel}`
}

function normalizeCmpOp(op) {
  if (op === '<') return 'lt'
  if (op === '<=') return 'lte'
  if (op === '>') return 'gt'
  if (op === '>=') return 'gte'
  if (op === '==') return 'eq'
  if (op === '!=') return 'ne'
  return op
}

function formatComparison(op, lhsField, rhs, entId, fieldLabelFor, valueLabelFor, negate, zh) {
  const normOp = normalizeCmpOp(op)
  const cmpSym = negate
    ? { lt: '≥', lte: '>', gt: '≤', gte: '<' }
    : { lt: '<', lte: '≤', gt: '>', gte: '≥' }
  const fLabel = fieldLabelFor(entId, lhsField)

  if (Array.isArray(rhs) && rhs[0] === 'row' && typeof rhs[1] === 'string') {
    const rhsLabel = fieldLabelFor(entId, rhs[1])
    if (Object.hasOwn(cmpSym, normOp)) return `${fLabel} ${cmpSym[normOp]} ${rhsLabel}`
    if (normOp === 'eq') return zh ? (negate ? `${fLabel}不可等于${rhsLabel}` : `${fLabel}须等于${rhsLabel}`) : `${fLabel} ${negate ? '≠' : '='} ${rhsLabel}`
    if (normOp === 'ne') return zh ? (negate ? `${fLabel}须等于${rhsLabel}` : `${fLabel}不可等于${rhsLabel}`) : `${fLabel} ${negate ? '=' : '≠'} ${rhsLabel}`
    return null
  }

  if (typeof rhs === 'number' || typeof rhs === 'string' || typeof rhs === 'boolean' || rhs === null) {
    if (Object.hasOwn(cmpSym, normOp)) {
      return `${fLabel} ${cmpSym[normOp]} ${rhs}`
    }
    if (normOp === 'eq' || normOp === 'ne') {
      const mustEqual = (normOp === 'eq' && !negate) || (normOp === 'ne' && negate)
      if (rhs === null || rhs === '') {
        return zh
          ? (mustEqual ? `${fLabel}须为空` : `${fLabel}不可为空`)
          : (mustEqual ? `${fLabel} must be empty` : `${fLabel} is required`)
      }
      const vLabel = typeof rhs === 'string' ? valueLabelFor(entId, lhsField, rhs) : String(rhs)
      return zh
        ? (mustEqual ? `${fLabel}须为「${vLabel}」` : `${fLabel}不可为「${vLabel}」`)
        : (mustEqual ? `${fLabel} must be ${vLabel}` : `${fLabel} cannot be ${vLabel}`)
    }
  }
  return null
}

function describeRefJoinCondition(subCond, targetEnt, fieldLabelFor, valueLabelFor, zh) {
  if (!Array.isArray(subCond)) return { fkField: null, extraText: '' }
  const clauses = subCond[0] === 'and' ? subCond.slice(1) : [subCond]
  let fkField = null
  const extras = []
  for (const c of clauses) {
    if (!Array.isArray(c)) continue
    const op = normalizeCmpOp(c[0])
    if (op === 'eq' && Array.isArray(c[1]) && Array.isArray(c[2])) {
      const [a, b] = [c[1], c[2]]
      if (a[0] === 'row' && a[1] === '_id' && b[0] === 'row' && typeof b[1] === 'string') {
        fkField = b[1]
        continue
      }
      if (b[0] === 'row' && b[1] === '_id' && a[0] === 'row' && typeof a[1] === 'string') {
        fkField = a[1]
        continue
      }
    }
    if (op === 'eq' && Array.isArray(c[1]) && c[1][0] === 'row' && typeof c[1][1] === 'string' && typeof c[2] === 'string') {
      const vLabel = valueLabelFor(targetEnt, c[1][1], c[2])
      extras.push(vLabel)
      continue
    }
    if (op === 'not' && Array.isArray(c[1]) && c[1][0] === 'row' && typeof c[1][1] === 'string') {
      const fl = fieldLabelFor(targetEnt, c[1][1])
      extras.push(zh ? `未${fl.replace(/^是否/u, '')}` : `not ${fl}`)
    }
  }
  return { fkField, extraText: extras.join(zh ? '且' : ' & ') }
}

function describeInvariant(inv, { ownerEntityId, fieldLabelFor, entityLabelFor, valueLabelFor, rawLabel, zh }) {
  // Prefer explicit localized caption from labels.invariants when available
  if (zh && /[\u4e00-\u9fff]/u.test(rawLabel)) return rawLabel
  const check = inv?.check
  if (Array.isArray(check) && check[0] === 'not' && Array.isArray(check[1]) && check[1][0] === 'exists') {
    const [, entId, cond] = check[1]
    const entLabel = entityLabelFor(entId)
    if (Array.isArray(cond)) {
      const normOp = normalizeCmpOp(cond[0])

      // 1) Uniqueness via count > 1 or count >= 2
      if ((normOp === 'gt' && cond[2] === 1 || normOp === 'gte' && cond[2] === 2) &&
          Array.isArray(cond[1]) && cond[1][0] === 'count' && cond[1][1] === entId) {
        const uFields = extractUniqueFieldsFromCond(cond[1][2])
        if (uFields.length === 1) {
          const fLabel = fieldLabelFor(entId, uFields[0])
          return zh ? `${formatEntityField(entLabel, fLabel, zh)}不可重复` : `${entLabel} ${fLabel} must be unique`
        }
        if (uFields.length > 1) {
          const fNames = uFields.map((f) => fieldLabelFor(entId, f)).join(zh ? '与' : ' + ')
          return zh ? `${entLabel}${fNames}组合不可重复` : `${entLabel} (${fNames}) must be unique`
        }
      }

      // 2) Uniqueness via self-exists with ne(_id, _id@1) and eq(f, f@1)
      if (normOp === 'exists' && cond[1] === entId && Array.isArray(cond[2])) {
        const uFields = extractUniqueFieldsFromCond(cond[2])
        if (uFields.length === 1) {
          const fLabel = fieldLabelFor(entId, uFields[0])
          return zh ? `${formatEntityField(entLabel, fLabel, zh)}不可重复` : `${entLabel} ${fLabel} must be unique`
        }
        if (uFields.length > 1) {
          const fNames = uFields.map((f) => fieldLabelFor(entId, f)).join(zh ? '与' : ' + ')
          return zh ? `${entLabel}${fNames}组合不可重复` : `${entLabel} (${fNames}) must be unique`
        }
      }

      // 3) Direct uniqueness eq(row.f, row.f@1)
      const directUnique = extractUniqueFieldsFromCond(cond)
      if (directUnique.length === 1) {
        const fLabel = fieldLabelFor(entId, directUnique[0])
        return zh ? `${formatEntityField(entLabel, fLabel, zh)}不可重复` : `${entLabel} ${fLabel} must be unique`
      }

      // 4) Direct comparison bound: [lt|lte|gt|gte|eq|ne, ["row", field], valueOrRow]
      if (Array.isArray(cond[1]) && cond[1][0] === 'row' && typeof cond[1][1] === 'string') {
        const cmpText = formatComparison(normOp, cond[1][1], cond[2], entId, fieldLabelFor, valueLabelFor, true, zh)
        if (cmpText) return cmpText
      }

      // 5) Sum / quota bound: gt(sum(...), row.limit) or lt(row.limit, sum(...))
      if ((normOp === 'gt' || normOp === 'gte') && Array.isArray(cond[1]) && cond[1][0] === 'sum' && Array.isArray(cond[2]) && cond[2][0] === 'row') {
        const limitLabel = fieldLabelFor(entId, cond[2][1])
        return zh ? `${formatEntityField(entLabel, limitLabel, zh)}不可被累计超额占用` : `Sum must not exceed ${limitLabel}`
      }
      if ((normOp === 'lt' || normOp === 'lte') && Array.isArray(cond[1]) && cond[1][0] === 'row' && Array.isArray(cond[2]) && cond[2][0] === 'sum') {
        const limitLabel = fieldLabelFor(entId, cond[1][1])
        return zh ? `${formatEntityField(entLabel, limitLabel, zh)}不可被累计超额占用` : `Sum must not exceed ${limitLabel}`
      }

      // 6) FK validity: ["and", ["ne", ["row", fk], null], ["not", ["exists", targetEnt, subCond]]]
      if (normOp === 'and' && cond.length >= 3) {
        const nePart = cond.find((c) => Array.isArray(c) && normalizeCmpOp(c[0]) === 'ne' && Array.isArray(c[1]) && c[1][0] === 'row')
        const notExPart = cond.find((c) => Array.isArray(c) && c[0] === 'not' && Array.isArray(c[1]) && c[1][0] === 'exists')
        if (nePart && notExPart) {
          const fLabel = fieldLabelFor(entId, nePart[1][1])
          const tgtEnt = notExPart[1][1]
          const tgtLabel = entityLabelFor(tgtEnt)
          const { extraText } = describeRefJoinCondition(notExPart[1][2], tgtEnt, fieldLabelFor, valueLabelFor, zh)
          const subjectPrefix = ownerEntityId && ownerEntityId !== entId ? entLabel : ''
          if (zh) {
            return extraText
              ? `${subjectPrefix}${fLabel}须指向${extraText}的${tgtLabel}`
              : `${subjectPrefix}${fLabel}须指向有效${tgtLabel}`
          }
          return `${subjectPrefix ? `${subjectPrefix} ` : ''}${fLabel} must reference valid ${tgtLabel}`
        }

        // Conditional violation: ["and", condA, violationB]
        const parts = cond.slice(1)
        if (parts.length === 2) {
          const [pA, pB] = parts
          if (Array.isArray(pA) && Array.isArray(pA[1]) && pA[1][0] === 'row' &&
              Array.isArray(pB) && Array.isArray(pB[1]) && pB[1][0] === 'row') {
            const condText = formatComparison(pA[0], pA[1][1], pA[2], entId, fieldLabelFor, valueLabelFor, false, zh)
            const reqText = formatComparison(pB[0], pB[1][1], pB[2], entId, fieldLabelFor, valueLabelFor, true, zh)
            if (condText && reqText) {
              return zh ? `当${condText}时，须满足${reqText}` : `When ${condText}, require ${reqText}`
            }
          }
        }
      }

      // 7) Mandatory FK / cross-entity existence: ["not", ["exists", targetEnt, subCond]]
      if (normOp === 'not' && Array.isArray(cond[1]) && cond[1][0] === 'exists') {
        const tgtEnt = cond[1][1]
        const tgtLabel = entityLabelFor(tgtEnt)
        const { extraText } = describeRefJoinCondition(cond[1][2], tgtEnt, fieldLabelFor, valueLabelFor, zh)
        const subjectPrefix = ownerEntityId && ownerEntityId !== entId ? entLabel : ''
        if (zh) {
          return extraText
            ? `${subjectPrefix}须关联「${extraText}」的${tgtLabel}`
            : `${subjectPrefix ? `${subjectPrefix}须` : '必须'}关联有效${tgtLabel}`
        }
        return `${subjectPrefix ? `${subjectPrefix} must` : 'Must'} reference valid ${tgtLabel}`
      }
    }
  }

  // Direct top-level invariant expressions without not(exists(...))
  if (Array.isArray(check) && check[0] === 'forall' && typeof check[1] === 'string' && Array.isArray(check[2])) {
    const [, entId, cond] = check
    if (Array.isArray(cond[1]) && cond[1][0] === 'row' && typeof cond[1][1] === 'string') {
      const cmpText = formatComparison(cond[0], cond[1][1], cond[2], entId, fieldLabelFor, valueLabelFor, false, zh)
      if (cmpText) return cmpText
    }
  }
  if (Array.isArray(check) && check.length >= 3) {
    const normOp = normalizeCmpOp(check[0])
    if (Array.isArray(check[1]) && check[1][0] === 'row' && typeof check[1][1] === 'string') {
      const cmpText = formatComparison(normOp, check[1][1], check[2], ownerEntityId, fieldLabelFor, valueLabelFor, false, zh)
      if (cmpText) return cmpText
    }
    if ((normOp === 'lte' || normOp === 'lt') && Array.isArray(check[1]) && check[1][0] === 'count' && typeof check[1][1] === 'string' && typeof check[2] === 'number') {
      const entLabel = entityLabelFor(check[1][1])
      const sym = normOp === 'lte' ? '≤' : '<'
      return zh ? `${entLabel}数量 ${sym} ${check[2]}` : `${entLabel} count ${sym} ${check[2]}`
    }
    if ((normOp === 'lte' || normOp === 'lt') && Array.isArray(check[1]) && check[1][0] === 'sum' && typeof check[1][1] === 'string' && typeof check[2] === 'number') {
      const entLabel = entityLabelFor(check[1][1])
      const sym = normOp === 'lte' ? '≤' : '<'
      return zh ? `${entLabel}累计汇总 ${sym} ${check[2]}` : `${entLabel} sum ${sym} ${check[2]}`
    }
  }

  // Zero-domain safe Chinese fallback: never expose raw English inv_... identifiers in zh mode
  if (zh && !/[\u4e00-\u9fff]/u.test(rawLabel)) {
    const refs = [...collectReferencedEntities(check)]
    const mainEntId = refs[0] || ownerEntityId
    const entLabel = mainEntId ? entityLabelFor(mainEntId) : ''
    const rowFields = collectRowFields(check, mainEntId).slice(0, 2).map((f) => fieldLabelFor(mainEntId, f))
    if (entLabel && rowFields.length) return `${entLabel}（${rowFields.join('、')}）数据一致性约束`
    if (entLabel) return `${entLabel}数据一致性约束`
    return '全局业务一致性约束'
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

function extractLifecycle(entity, entCommands, { labelFor, fieldLabelFor, valueLabelFor }, zh) {
  const fields = list(entity.fields)
  // Prefer enum status-like field, fallback to boolean state toggle
  const enumField = fields.find((f) => f.type === 'enum' && list(f.values).length >= 2)
  if (enumField) {
    const initialVal = enumField.default ?? enumField.values[0]
    const states = enumField.values.map((val, idx) => ({
      id: String(val),
      label: valueLabelFor(entity.id, enumField.id, String(val)) || String(val),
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
      fieldLabel: fieldLabelFor(entity.id, enumField.id),
      states,
      transitions,
    }
  }

  const boolField = fields.find((f) => f.type === 'boolean')
  if (boolField) {
    const fLabel = fieldLabelFor(entity.id, boolField.id)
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

  const valueLabelFor = (entityId, fieldId, val) => {
    const v = String(val)
    const scoped = entityId && fieldId ? term(spec.labels, 'values', `${entityId}.${fieldId}.${v}`, zh, '') : ''
    if (scoped) return cleanValueCaption(v, scoped, zh)
    const fieldScoped = fieldId ? term(spec.labels, 'values', `${fieldId}.${v}`, zh, '') : ''
    if (fieldScoped) return cleanValueCaption(v, fieldScoped, zh)
    const globalVal = term(spec.labels, 'values', v, zh, '')
    if (globalVal) return cleanValueCaption(v, globalVal, zh)
    return fallbackLabel(v, zh)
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
    const entFieldIds = new Set(list(ent.fields).map((f) => f.id))
    const entInvs = invariantsRaw.filter((inv) => {
      if (inv.entity === ent.id) return true
      const refs = collectReferencedEntities(inv.check)
      if (refs.size > 0) return refs.has(ent.id)
      if (entitiesRaw.length === 1) return true
      const rowFields = collectRowFields(inv.check, ent.id)
      return rowFields.some((fid) => entFieldIds.has(fid))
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
        label: describeInvariant(inv, {
          ownerEntityId: ent.id,
          fieldLabelFor,
          entityLabelFor: (eid) => labelFor('entities', eid),
          valueLabelFor,
          rawLabel: labelFor('invariants', inv.id),
          zh,
        }),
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
      // Commands with the same endpoints can have different consequences.
      // Keep each command's read/write facts separate even when drawn together.
      const pairKey = `rule:${srcEnt}->${tgtEnt}:${cmd.id}`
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
      isWrite: entry.isWrite,
      isQuota: entry.isQuota,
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
            ? `执行「${ruleNames.join('、')}」时会写入「${entry.toLabel}」。`
            : `Executing ${ruleNames.join(', ')} writes to ${entry.toLabel}.`)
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
    const lifecycle = extractLifecycle(rawEnt, entCmds, { labelFor, fieldLabelFor, valueLabelFor }, zh)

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
      ? `自动检查 ${v.independent.passed ?? 0}/${v.independent.total}`
      : `Automated checks ${v.independent.passed ?? 0}/${v.independent.total}`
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

// ============================================================================
// Deterministic 4A x C4 Edge Aggregation, Channel Routing & Pill Avoidance
// ============================================================================

const EDGE_MARGIN = 10
const CARD_CLEARANCE = 5
const PILL_CLEARANCE = 5
const PILL_HEIGHT = 22

export function truncatePillLabel(text, maxUnits = 10) {
  const s = String(text || '').trim()
  if (!s) return ''
  let units = 0
  let out = ''
  for (const ch of s) {
    const u = /[\u3000-\u9fff\uff00-\uffef]/u.test(ch) ? 1 : 0.62
    if (units + u > maxUnits) return `${out.trimEnd()}…`
    units += u
    out += ch
  }
  return out
}

export function estimatePillSize(text) {
  const s = String(text || '')
  const cjk = (s.match(/[\u3000-\u9fff\uff00-\uffef]/gu) || []).length
  const other = s.length - cjk
  const width = Math.max(54, Math.ceil(cjk * 11.4 + other * 6.8 + 20))
  return { width, height: PILL_HEIGHT }
}

function mergeDiffStatus(items) {
  if (!items.length) return 'frozen'
  if (items.every((r) => r.diff === 'added')) return 'added'
  if (items.some((r) => r.diff === 'added' || r.diff === 'changed')) return 'changed'
  return 'frozen'
}

function summarizeCollapsedBucket(kind, items, fromKey, toKey, fromLabel, toLabel, zh) {
  const count = items.length
  const anyWrite = items.some((r) => r.isWrite)
  const allWrite = items.every((r) => r.isWrite)
  const anyQuota = items.some((r) => r.isQuota)
  const label = kind === 'ref'
    ? (zh ? `关联 · ${count}` : `Refs · ${count}`)
    : anyWrite && !allWrite
      ? (zh ? `业务关系 · ${count}` : `Business links · ${count}`)
    : anyWrite
      ? (zh ? `跨表写 · ${count}` : `Cross-write · ${count}`)
      : anyQuota
        ? (zh ? `额度校验 · ${count}` : `Quota · ${count}`)
        : (zh ? `规则校验 · ${count}` : `Rules · ${count}`)
  const summaryLines = items.map((r) => `${r.fromLabel} → ${r.toLabel}（${r.label}）`)
  const detail = zh
    ? `「${fromLabel}」到「${toLabel}」共聚合 ${count} 条${kind === 'ref' ? '数据关联' : '跨模块业务规则'}：${summaryLines.join('；')}。`
    : `${count} aggregated ${kind === 'ref' ? 'data references' : 'cross-module rules'} from ${fromLabel} to ${toLabel}: ${summaryLines.join('; ')}.`
  return {
    id: `agg:${kind}:${fromKey}->${toKey}`,
    kind,
    isWrite: anyWrite,
    isQuota: anyQuota,
    isAggregated: true,
    count,
    from: items[0].from,
    to: items[0].to,
    fromKey,
    toKey,
    fromLabel,
    toLabel,
    label,
    detail,
    aggregatedItems: items,
    diff: mergeDiffStatus(items),
    quotes: [...new Set(items.flatMap((r) => list(r.quotes)))].slice(0, 4),
  }
}

/**
 * Computes displayed relations for System Map.
 * - Expanded subsystems keep individual entity-to-entity edges.
 * - Any edge touching a collapsed subsystem aggregates parallel edges per (direction, kind).
 * - Between any pair of collapsed subsystems, guarantees at most 2 cleanly separated tracks.
 */
export function buildDisplayedRelations(model, collapsedSubs = new Set(), zh = true) {
  if (!model) return []
  const collapsed = collapsedSubs instanceof Set ? collapsedSubs : new Set(collapsedSubs)
  const entToSub = new Map(model.entities.map((e) => [e.id, e.subsystemId]))
  const subById = new Map(model.subsystems.map((s) => [s.id, s]))

  const directOut = []
  const directSeen = new Set()
  const collapsedBuckets = new Map()

  for (const rel of model.relations) {
    const fromSub = entToSub.get(rel.from)
    const toSub = entToSub.get(rel.to)
    const fromCol = collapsed.has(fromSub)
    const toCol = collapsed.has(toSub)
    const fromKey = fromCol ? `sub:${fromSub}` : `ent:${rel.from}`
    const toKey = toCol ? `sub:${toSub}` : `ent:${rel.to}`
    if (fromKey === toKey) continue

    if (!fromCol && !toCol) {
      const dedupKey = rel.kind === 'rule' ? rel.id : `${rel.kind}:${fromKey}->${toKey}:${rel.label}`
      if (directSeen.has(dedupKey)) continue
      directSeen.add(dedupKey)
      directOut.push({ ...rel, fromKey, toKey })
      continue
    }

    const fromLabel = fromCol ? (subById.get(fromSub)?.title || rel.fromLabel) : rel.fromLabel
    const toLabel = toCol ? (subById.get(toSub)?.title || rel.toLabel) : rel.toLabel
    const bKey = `${rel.kind}:${fromKey}->${toKey}`
    if (!collapsedBuckets.has(bKey)) {
      collapsedBuckets.set(bKey, { kind: rel.kind, fromKey, toKey, fromLabel, toLabel, items: [] })
    }
    collapsedBuckets.get(bKey).items.push(rel)
  }

  let collapsedOut = []
  for (const bucket of collapsedBuckets.values()) {
    if (bucket.items.length === 1) {
      const only = bucket.items[0]
      collapsedOut.push({
        ...only,
        fromKey: bucket.fromKey,
        toKey: bucket.toKey,
        fromLabel: bucket.fromLabel,
        toLabel: bucket.toLabel,
      })
    } else {
      collapsedOut.push(
        summarizeCollapsedBucket(
          bucket.kind,
          bucket.items,
          bucket.fromKey,
          bucket.toKey,
          bucket.fromLabel,
          bucket.toLabel,
          zh,
        ),
      )
    }
  }

  // Cap any collapsed-subsystem pair to at most 2 tracks (merging ref+rule per direction only if > 2)
  const pairGroups = new Map()
  for (const edge of collapsedOut) {
    if (edge.fromKey.startsWith('sub:') && edge.toKey.startsWith('sub:')) {
      const pk = [edge.fromKey, edge.toKey].sort().join('||')
      if (!pairGroups.has(pk)) pairGroups.set(pk, [])
      pairGroups.get(pk).push(edge)
    }
  }
  const mergedDropIds = new Set()
  const mergedAdditions = []
  for (const edges of pairGroups.values()) {
    if (edges.length <= 2) continue
    const byDir = new Map()
    for (const e of edges) {
      const dk = `${e.fromKey}->${e.toKey}`
      if (!byDir.has(dk)) byDir.set(dk, [])
      byDir.get(dk).push(e)
    }
    for (const dirEdges of byDir.values()) {
      if (dirEdges.length <= 1) continue
      const rawItems = dirEdges.flatMap((e) => (e.aggregatedItems ? e.aggregatedItems : [e]))
      for (const e of dirEdges) mergedDropIds.add(e.id)
      const first = dirEdges[0]
      const hasRule = dirEdges.some((e) => e.kind === 'rule')
      const summaryLines = rawItems.map((r) => `${r.fromLabel} → ${r.toLabel}（${r.label}）`)
      mergedAdditions.push({
        id: `agg:dir:${first.fromKey}->${first.toKey}`,
        kind: hasRule ? 'rule' : 'ref',
        isAggregated: true,
        count: rawItems.length,
        from: first.from,
        to: first.to,
        fromKey: first.fromKey,
        toKey: first.toKey,
        fromLabel: first.fromLabel,
        toLabel: first.toLabel,
        label: zh ? `关联/联动 · ${rawItems.length}` : `Links · ${rawItems.length}`,
        detail: zh
          ? `「${first.fromLabel}」到「${first.toLabel}」共聚合 ${rawItems.length} 条跨子系统关系：${summaryLines.join('；')}。`
          : `${rawItems.length} cross-subsystem links from ${first.fromLabel} to ${first.toLabel}: ${summaryLines.join('; ')}.`,
        aggregatedItems: rawItems,
        diff: mergeDiffStatus(rawItems),
        quotes: [...new Set(rawItems.flatMap((r) => list(r.quotes)))].slice(0, 4),
      })
    }
  }
  if (mergedDropIds.size > 0) {
    collapsedOut = collapsedOut.filter((e) => !mergedDropIds.has(e.id)).concat(mergedAdditions)
  }

  return [...directOut, ...collapsedOut]
}

/**
 * Predicts whether the stage needs wider left/right outer corridors for same-column skip edges.
 */
export function detectOuterCorridorNeeds(model, collapsedSubs = new Set()) {
  if (!model) return { left: false, right: false }
  const collapsed = collapsedSubs instanceof Set ? collapsedSubs : new Set(collapsedSubs)
  const cols = model.subsystems.length >= 2 ? 2 : 1
  const subCol = new Map()
  const entPos = new Map()
  model.subsystems.forEach((sub, sIdx) => {
    const col = sIdx % cols
    subCol.set(sub.id, col)
    sub.entities.forEach((ent, eIdx) => {
      entPos.set(ent.id, { subId: sub.id, col, row: Math.floor(sIdx / cols), idx: eIdx })
    })
  })

  let left = false
  let right = false
  for (const rel of model.relations) {
    const a = entPos.get(rel.from)
    const b = entPos.get(rel.to)
    if (!a || !b) continue
    if (collapsed.has(a.subId) || collapsed.has(b.subId)) continue
    if (a.col !== b.col) continue
    const isSkip = a.subId !== b.subId || Math.abs(a.idx - b.idx) >= 2
    if (!isSkip) continue
    if (a.col === 0) left = true
    else right = true
  }
  return { left, right }
}

function getBox(mapOrObj, key) {
  if (!mapOrObj) return null
  if (mapOrObj instanceof Map) return mapOrObj.get(key) || null
  return mapOrObj[key] || null
}

function allEntries(mapOrObj) {
  if (!mapOrObj) return []
  if (mapOrObj instanceof Map) return [...mapOrObj.entries()]
  return Object.entries(mapOrObj)
}

function rectsOverlap(a, b, pad = 0) {
  return (
    a.x < b.x + b.w + pad &&
    a.x + a.w + pad > b.x &&
    a.y < b.y + b.h + pad &&
    a.y + a.h + pad > b.y
  )
}

function detectColumns(subsystemBoxes, nodeBoxes) {
  const entries = allEntries(subsystemBoxes).length > 0
    ? allEntries(subsystemBoxes)
    : allEntries(nodeBoxes)
  const boxes = entries.map(([id, b]) => ({ id, ...b })).filter((b) => b && b.w > 0 && b.h > 0)
  boxes.sort((a, b) => a.x - b.x)

  const columns = []
  for (const box of boxes) {
    const match = columns.find((col) => Math.min(col.right, box.x + box.w) - Math.max(col.left, box.x) > -16)
    if (match) {
      match.left = Math.min(match.left, box.x)
      match.right = Math.max(match.right, box.x + box.w)
      match.top = Math.min(match.top, box.y)
      match.bottom = Math.max(match.bottom, box.y + box.h)
      match.ids.push(box.id)
    } else {
      columns.push({ left: box.x, right: box.x + box.w, top: box.y, bottom: box.y + box.h, ids: [box.id] })
    }
  }
  columns.sort((a, b) => a.left - b.left)
  return columns
}

function findColumnIndex(columns, box) {
  if (!columns.length) return 0
  const cx = box.x + box.w / 2
  let bestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i]
    if (cx >= col.left - 8 && cx <= col.right + 8) return i
    const d = Math.abs(cx - (col.left + col.right) / 2)
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  }
  return bestIdx
}

function hasInterveningObstacle(a, b, obstacles, fromKey, toKey) {
  const topY = Math.min(a.y + a.h, b.y + b.h) + 2
  const botY = Math.max(a.y, b.y) - 2
  if (botY <= topY + 6) return false
  const minX = Math.min(a.x, b.x) + 4
  const maxX = Math.max(a.x + a.w, b.x + b.w) - 4
  for (const obs of obstacles) {
    if (obs.id === fromKey || obs.id === toKey) continue
    if (obs.kind === 'legend') continue
    const xOverlap = Math.min(obs.x + obs.w, maxX) - Math.max(obs.x, minX)
    const yOverlap = Math.min(obs.y + obs.h, botY) - Math.max(obs.y, topY)
    if (xOverlap > 12 && yOverlap > 8) return true
  }
  return false
}

function buildRoundedOrthoPath(points, radius = 10) {
  const pts = []
  for (const p of points) {
    const prev = pts[pts.length - 1]
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) pts.push(p)
  }
  if (pts.length < 2) return ''
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const v1x = p0.x - p1.x
    const v1y = p0.y - p1.y
    const v2x = p2.x - p1.x
    const v2y = p2.y - p1.y
    const len1 = Math.hypot(v1x, v1y)
    const len2 = Math.hypot(v2x, v2y)
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45)
    if (r < 1) {
      d += ` L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
      continue
    }
    const ax = p1.x + (v1x / len1) * r
    const ay = p1.y + (v1y / len1) * r
    const bx = p1.x + (v2x / len2) * r
    const by = p1.y + (v2y / len2) * r
    d += ` L ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}, ${bx.toFixed(1)} ${by.toFixed(1)}`
  }
  const last = pts[pts.length - 1]
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`
  return d
}

function nearestPointOnPolyline(pts, x, y) {
  let best = { x: pts[0]?.x ?? x, y: pts[0]?.y ?? y, dist: Infinity }
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lenSq)) : 0
    const px = a.x + t * dx
    const py = a.y + t * dy
    const dist = Math.hypot(x - px, y - py)
    if (dist < best.dist) best = { x: px, y: py, dist }
  }
  return best
}

function samplePolylinePoints(pts, count = 9) {
  if (pts.length < 2) return pts.slice()
  const segLens = []
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
    segLens.push(l)
    total += l
  }
  if (total < 1) return [pts[0]]
  const out = []
  for (let k = 1; k <= count; k++) {
    const target = (total * k) / (count + 1)
    let acc = 0
    for (let i = 0; i < segLens.length; i++) {
      if (acc + segLens[i] >= target || i === segLens.length - 1) {
        const localT = segLens[i] > 0 ? (target - acc) / segLens[i] : 0
        out.push({
          x: pts[i].x + (pts[i + 1].x - pts[i].x) * localT,
          y: pts[i].y + (pts[i + 1].y - pts[i].y) * localT,
        })
        break
      }
      acc += segLens[i]
    }
  }
  return out
}

function isRectFree(rect, obstacles, placedPills) {
  if (rect.x < EDGE_MARGIN || rect.y < EDGE_MARGIN) return false
  for (const obs of obstacles) {
    if (rectsOverlap(rect, obs, CARD_CLEARANCE)) return false
  }
  for (const p of placedPills) {
    if (rectsOverlap(rect, p, PILL_CLEARANCE)) return false
  }
  return true
}

/**
 * Deterministic channel-aware edge router + zero-overlap pill placement solver.
 * Guarantees 0 pill-pill collisions, 0 pill-card/header collisions, and 0 top/left clipping.
 */
export function computeBlueprintEdgeLayout({
  relations = [],
  nodeBoxes = {},
  subsystemBoxes = {},
  obstacles = [],
  stageWidth = 800,
  stageHeight = 600,
} = {}) {
  const columns = detectColumns(subsystemBoxes, nodeBoxes)
  const validObstacles = list(obstacles).filter((o) => o && o.w > 0 && o.h > 0)

  // Step 1: Classify every relation and register side ports
  const entries = []
  const portBuckets = new Map()
  const addPort = (nodeKey, side, entryIdx, sortCoord, kind, relId) => {
    const pk = `${nodeKey}:${side}`
    if (!portBuckets.has(pk)) portBuckets.set(pk, [])
    portBuckets.get(pk).push({ entryIdx, sortCoord, kind, relId })
  }

  for (const rel of relations) {
    const a = getBox(nodeBoxes, rel.fromKey)
    const b = getBox(nodeBoxes, rel.toKey)
    if (!a || !b) continue
    const acx = a.x + a.w / 2
    const acy = a.y + a.h / 2
    const bcx = b.x + b.w / 2
    const bcy = b.y + b.h / 2
    const colA = findColumnIndex(columns, a)
    const colB = findColumnIndex(columns, b)

    let mode
    let fromSide
    let toSide
    let gutterIdx = -1
    let outerSide = null

    if (colA === colB) {
      const skip = hasInterveningObstacle(a, b, validObstacles, rel.fromKey, rel.toKey)
      if (!skip) {
        mode = 'same-col-adjacent'
        const down = bcy >= acy
        fromSide = down ? 'bottom' : 'top'
        toSide = down ? 'top' : 'bottom'
      } else {
        mode = 'same-col-skip'
        outerSide = colA === 0 ? 'left' : 'right'
        fromSide = outerSide
        toSide = outerSide
      }
    } else if (Math.abs(colA - colB) === 1) {
      mode = 'cross-col'
      gutterIdx = Math.min(colA, colB)
      const right = colB > colA
      fromSide = right ? 'right' : 'left'
      toSide = right ? 'left' : 'right'
    } else {
      mode = 'cross-col-skip'
      const right = colB > colA
      fromSide = right ? 'right' : 'left'
      toSide = right ? 'left' : 'right'
    }

    const idx = entries.length
    entries.push({
      rel,
      a,
      b,
      acx,
      acy,
      bcx,
      bcy,
      colA,
      colB,
      mode,
      fromSide,
      toSide,
      gutterIdx,
      outerSide,
    })

    const fromSort = (fromSide === 'left' || fromSide === 'right') ? bcy : bcx
    const toSort = (toSide === 'left' || toSide === 'right') ? acy : acx
    addPort(rel.fromKey, fromSide, idx, fromSort, rel.kind, rel.id)
    addPort(rel.toKey, toSide, idx, toSort, rel.kind, rel.id)
  }

  // Step 2: Assign staggered port coordinates along each card side
  const fromPortPos = new Array(entries.length)
  const toPortPos = new Array(entries.length)

  for (const [pk, ports] of portBuckets.entries()) {
    const colon = pk.lastIndexOf(':')
    const nodeKey = pk.slice(0, colon)
    const side = pk.slice(colon + 1)
    const box = getBox(nodeBoxes, nodeKey)
    if (!box) continue

    ports.sort((p1, p2) => (
      p1.sortCoord - p2.sortCoord ||
      (p1.kind === 'ref' ? 0 : 1) - (p2.kind === 'ref' ? 0 : 1) ||
      p1.relId.localeCompare(p2.relId)
    ))

    const n = ports.length
    ports.forEach((p, rank) => {
      const frac = n === 1 ? 0.5 : (rank + 0.5) / n
      let x
      let y
      if (side === 'left' || side === 'right') {
        const inset = Math.min(18, box.h * 0.22)
        y = box.y + inset + (box.h - inset * 2) * frac
        const isTo = entries[p.entryIdx].rel.toKey === nodeKey && entries[p.entryIdx].toSide === side
        x = side === 'left'
          ? (isTo ? box.x - 4 : box.x)
          : (isTo ? box.x + box.w + 4 : box.x + box.w)
      } else {
        const inset = Math.min(34, box.w * 0.24)
        x = box.x + inset + (box.w - inset * 2) * frac
        const isTo = entries[p.entryIdx].rel.toKey === nodeKey && entries[p.entryIdx].toSide === side
        y = side === 'top'
          ? (isTo ? box.y - 4 : box.y)
          : (isTo ? box.y + box.h + 4 : box.y + box.h)
      }
      const entry = entries[p.entryIdx]
      if (entry.rel.fromKey === nodeKey && entry.fromSide === side && !fromPortPos[p.entryIdx]) {
        fromPortPos[p.entryIdx] = { x, y }
      } else {
        toPortPos[p.entryIdx] = { x, y }
      }
    })
  }

  // Step 3: Assign channel lanes for cross-col gutters and outer corridors
  const gutterGroups = new Map()
  const outerGroups = new Map()
  entries.forEach((e, idx) => {
    const p1 = fromPortPos[idx] || { x: e.acx, y: e.acy }
    const p2 = toPortPos[idx] || { x: e.bcx, y: e.bcy }
    e.x1 = p1.x
    e.y1 = p1.y
    e.x2 = p2.x
    e.y2 = p2.y

    if (e.mode === 'cross-col') {
      if (!gutterGroups.has(e.gutterIdx)) gutterGroups.set(e.gutterIdx, [])
      gutterGroups.get(e.gutterIdx).push(idx)
    } else if (e.mode === 'same-col-skip') {
      const ok = `${e.colA}:${e.outerSide}`
      if (!outerGroups.has(ok)) outerGroups.set(ok, [])
      outerGroups.get(ok).push(idx)
    }
  })

  for (const [gIdx, idxs] of gutterGroups.entries()) {
    const leftCol = columns[gIdx]
    const rightCol = columns[gIdx + 1]
    const gLeft = leftCol ? leftCol.right : 0
    const gRight = rightCol ? rightCol.left : gLeft + 120
    const gWidth = Math.max(24, gRight - gLeft)
    const pad = Math.min(18, gWidth * 0.16)
    const span = Math.max(8, gWidth - pad * 2)

    idxs.sort((i1, i2) => {
      const a = entries[i1]
      const b = entries[i2]
      return (
        Math.min(a.y1, a.y2) - Math.min(b.y1, b.y2) ||
        Math.max(a.y1, a.y2) - Math.max(b.y1, b.y2) ||
        a.rel.id.localeCompare(b.rel.id)
      )
    })

    const n = idxs.length
    idxs.forEach((entryIdx, rank) => {
      const e = entries[entryIdx]
      const frac = n === 1 ? 0.5 : (rank + 0.5) / n
      e.gutterLeft = gLeft
      e.gutterRight = gRight
      e.gutterMidX = (gLeft + gRight) / 2
      e.channelX = gLeft + pad + span * frac
    })
  }

  for (const [ok, idxs] of outerGroups.entries()) {
    const [colStr, side] = ok.split(':')
    const col = columns[Number(colStr)]
    idxs.sort((i1, i2) => {
      const a = entries[i1]
      const b = entries[i2]
      return (
        Math.abs(a.y1 - a.y2) - Math.abs(b.y1 - b.y2) ||
        a.rel.id.localeCompare(b.rel.id)
      )
    })
    const n = idxs.length
    idxs.forEach((entryIdx, rank) => {
      const e = entries[entryIdx]
      if (side === 'left') {
        const colLeft = col?.left ?? 116
        const outerRight = Math.max(30, colLeft - 42)
        const outerLeft = Math.max(20, outerRight - Math.min(24, (n - 1) * 14))
        e.channelX = n === 1 ? (outerLeft + outerRight) / 2 : outerRight - ((outerRight - outerLeft) * rank) / (n - 1)
        e.corridorCenterX = Math.max(EDGE_MARGIN + 36, (colLeft - 12) / 2)
      } else {
        const colRight = col?.right ?? stageWidth - 116
        const base = colRight + 42
        e.channelX = base + rank * 14
        e.corridorCenterX = colRight + 56
      }
    })
  }

  // Step 4: Construct SVG path + waypoints for each edge
  const routed = entries.map((e, idx) => {
    let d
    let waypoints
    let idealX
    let idealY

    if (e.mode === 'same-col-adjacent') {
      const midY = (e.y1 + e.y2) / 2
      d = `M ${e.x1.toFixed(1)} ${e.y1.toFixed(1)} C ${e.x1.toFixed(1)} ${midY.toFixed(1)}, ${e.x2.toFixed(1)} ${midY.toFixed(1)}, ${e.x2.toFixed(1)} ${e.y2.toFixed(1)}`
      waypoints = [
        { x: e.x1, y: e.y1 },
        { x: (e.x1 + e.x2) / 2, y: midY },
        { x: e.x2, y: e.y2 },
      ]
      idealX = (e.x1 + e.x2) / 2
      idealY = midY
    } else if (e.mode === 'same-col-skip') {
      waypoints = [
        { x: e.x1, y: e.y1 },
        { x: e.channelX, y: e.y1 },
        { x: e.channelX, y: e.y2 },
        { x: e.x2, y: e.y2 },
      ]
      d = buildRoundedOrthoPath(waypoints, 12)
      idealX = e.corridorCenterX ?? e.channelX
      idealY = (e.y1 + e.y2) / 2
    } else if (e.mode === 'cross-col') {
      if (Math.abs(e.y1 - e.y2) <= 4) {
        const avgY = (e.y1 + e.y2) / 2
        waypoints = [
          { x: e.x1, y: avgY },
          { x: e.x2, y: avgY },
        ]
        d = buildRoundedOrthoPath(waypoints, 8)
        idealX = e.gutterMidX
        idealY = avgY
      } else {
        waypoints = [
          { x: e.x1, y: e.y1 },
          { x: e.channelX, y: e.y1 },
          { x: e.channelX, y: e.y2 },
          { x: e.x2, y: e.y2 },
        ]
        d = buildRoundedOrthoPath(waypoints, 10)
        idealX = e.gutterMidX
        idealY = (e.y1 + e.y2) / 2
      }
    } else {
      // cross-col-skip (3+ columns skipping middle column): route above top row
      const topY = Math.max(EDGE_MARGIN + 14, (columns[0]?.top ?? 56) - 24 - (idx % 3) * 14)
      waypoints = [
        { x: e.x1, y: e.y1 },
        { x: e.x1 + (e.x2 >= e.x1 ? 18 : -18), y: e.y1 },
        { x: e.x1 + (e.x2 >= e.x1 ? 18 : -18), y: topY },
        { x: e.x2 + (e.x2 >= e.x1 ? -18 : 18), y: topY },
        { x: e.x2 + (e.x2 >= e.x1 ? -18 : 18), y: e.y2 },
        { x: e.x2, y: e.y2 },
      ]
      d = buildRoundedOrthoPath(waypoints, 10)
      idealX = (e.x1 + e.x2) / 2
      idealY = topY
    }

    const displayLabel = truncatePillLabel(e.rel.label, 10)
    const { width: pillW, height: pillH } = estimatePillSize(displayLabel)
    return {
      ...e,
      idx,
      d,
      waypoints,
      idealX,
      idealY,
      displayLabel,
      pillW,
      pillH,
    }
  })

  // Step 5: Deterministic Pill Placement & Collision-Avoidance Solver
  const modePriority = { 'same-col-adjacent': 0, 'same-col-skip': 1, 'cross-col': 2, 'cross-col-skip': 3 }
  const placementOrder = [...routed].sort((a, b) => (
    (modePriority[a.mode] ?? 2) - (modePriority[b.mode] ?? 2) ||
    a.idealY - b.idealY ||
    (a.rel.kind === 'ref' ? 0 : 1) - (b.rel.kind === 'ref' ? 0 : 1) ||
    a.rel.id.localeCompare(b.rel.id)
  ))

  const placedPills = []
  const placedByIdx = new Map()

  const maxObsRight = validObstacles.reduce((m, o) => Math.max(m, o.x + o.w), stageWidth)
  const maxObsBottom = validObstacles.reduce((m, o) => Math.max(m, o.y + o.h), stageHeight)
  const subBoxList = allEntries(subsystemBoxes).map(([, b]) => b).filter((b) => b && b.w > 0 && b.h > 0)
  const gutters = []
  for (let i = 0; i < columns.length - 1; i++) {
    gutters.push({
      left: columns[i].right,
      right: columns[i + 1].left,
      mid: (columns[i].right + columns[i + 1].left) / 2,
    })
  }

  for (const item of placementOrder) {
    const { pillW, pillH, idealX, idealY, waypoints } = item
    const spanMinY = Math.min(item.y1, item.y2)
    const spanMaxY = Math.max(item.y1, item.y2)

    const scoreCandidate = (cx, cy, rect) => {
      const nearest = nearestPointOnPolyline(waypoints, cx, cy)
      const distIdeal = Math.hypot(cx - idealX, cy - idealY)
      const outsideSpan = cy < spanMinY - 12
        ? (spanMinY - 12 - cy) * 1.2
        : cy > spanMaxY + 12
          ? (cy - (spanMaxY + 12)) * 1.2
          : 0
      // Softly prefer keeping corridor pills clear of expanded subsystem outer border frames
      let borderPenalty = 0
      if (item.mode === 'cross-col' || item.mode === 'same-col-skip') {
        for (const sb of subBoxList) {
          if (rectsOverlap(rect, sb, 3)) {
            borderPenalty += 36
            break
          }
        }
      }
      return nearest.dist * 1.35 + distIdeal * 0.55 + outsideSpan + borderPenalty
    }

    let best = null
    const tryCandidate = (cx, cy) => {
      const rect = { x: cx - pillW / 2, y: cy - pillH / 2, w: pillW, h: pillH }
      if (!isRectFree(rect, validObstacles, placedPills)) return
      const score = scoreCandidate(cx, cy, rect)
      if (!best || score < best.score) {
        best = { cx, cy, rect, score }
      }
    }

    // Pool A: On-path & primary corridor candidates
    for (const pt of samplePolylinePoints(waypoints, 11)) {
      tryCandidate(pt.x, pt.y)
    }

    if (item.mode === 'cross-col') {
      const xs = [item.gutterMidX, item.channelX, item.gutterMidX - 10, item.gutterMidX + 10, item.gutterMidX - 20, item.gutterMidX + 20]
      for (let step = 0; step <= 36; step++) {
        const dy = step === 0 ? 0 : (step % 2 === 1 ? Math.ceil(step / 2) * 16 : -Math.ceil(step / 2) * 16)
        const cy = idealY + dy
        if (cy < EDGE_MARGIN + pillH / 2) continue
        for (const cx of xs) tryCandidate(cx, cy)
        if (best && step >= 10) break
      }
    } else if (item.mode === 'same-col-skip') {
      const col = columns[item.colA]
      const baseX = item.outerSide === 'left'
        ? Math.max(EDGE_MARGIN + pillW / 2, (col?.left ?? 100) - CARD_CLEARANCE - pillW / 2 - 4)
        : (col?.right ?? stageWidth - 100) + CARD_CLEARANCE + pillW / 2 + 4
      const xs = [baseX, item.corridorCenterX ?? baseX, item.channelX]
      for (let step = 0; step <= 36; step++) {
        const dy = step === 0 ? 0 : (step % 2 === 1 ? Math.ceil(step / 2) * 16 : -Math.ceil(step / 2) * 16)
        const cy = idealY + dy
        if (cy < EDGE_MARGIN + pillH / 2) continue
        for (const cx of xs) tryCandidate(cx, cy)
        if (best && step >= 10) break
      }
    } else if (item.mode === 'same-col-adjacent') {
      for (const dy of [0, -8, 8, -16, 16]) {
        for (const dx of [0, -28, 28, -56, 56, -88, 88, -120, 120]) {
          tryCandidate(idealX + dx, idealY + dy)
        }
      }
    }

    // Pool B: Global open-corridor sweep (guarantees 0 overlaps even in ultra-dense graphs)
    if (!best) {
      const scanMaxY = Math.max(stageHeight, maxObsBottom) + 120
      const scanMaxX = Math.max(stageWidth, maxObsRight) + 40

      // 1) Sweep all vertical gutters cleanly
      for (const g of gutters) {
        for (let cy = EDGE_MARGIN + pillH / 2; cy <= scanMaxY; cy += 14) {
          tryCandidate(g.mid, cy)
          if (g.right - g.left > pillW + 24) {
            tryCandidate(g.mid - 16, cy)
            tryCandidate(g.mid + 16, cy)
          }
        }
      }

      // 2) Sweep top corridor & open grid space (e.g. empty Row 2 Col 1 quadrant, inter-row gutters)
      if (!best) {
        const topY = EDGE_MARGIN + pillH / 2 + 4
        for (let cx = EDGE_MARGIN + pillW / 2; cx <= scanMaxX; cx += 24) {
          tryCandidate(cx, topY)
        }
        for (let cy = EDGE_MARGIN + pillH / 2; cy <= scanMaxY; cy += 18) {
          for (let cx = EDGE_MARGIN + pillW / 2; cx <= scanMaxX; cx += 28) {
            tryCandidate(cx, cy)
          }
        }
      }

      // 3) Guaranteed infinite fallback to the right of all obstacles
      if (!best) {
        let fallbackX = maxObsRight + CARD_CLEARANCE + pillW / 2 + 12
        let fallbackY = Math.max(EDGE_MARGIN + pillH / 2, idealY)
        while (!isRectFree({ x: fallbackX - pillW / 2, y: fallbackY - pillH / 2, w: pillW, h: pillH }, validObstacles, placedPills)) {
          fallbackY += pillH + PILL_CLEARANCE + 2
        }
        best = {
          cx: fallbackX,
          cy: fallbackY,
          rect: { x: fallbackX - pillW / 2, y: fallbackY - pillH / 2, w: pillW, h: pillH },
          score: Infinity,
        }
      }
    }

    placedPills.push(best.rect)
    const nearest = nearestPointOnPolyline(waypoints, best.cx, best.cy)
    const tether = nearest.dist > pillH * 0.9
      ? { x1: best.cx, y1: best.cy, x2: nearest.x, y2: nearest.y }
      : null

    placedByIdx.set(item.idx, {
      rel: item.rel,
      d: item.d,
      waypoints,
      lx: best.cx,
      ly: best.cy,
      pillW,
      pillH,
      pillRect: best.rect,
      displayLabel: item.displayLabel,
      tether,
    })
  }

  // Preserve original relation order in SVG output
  const paths = routed.map((r) => placedByIdx.get(r.idx)).filter(Boolean)

  // Step 6: Compute dynamic bounding box & ensure zero clipping
  let minX = 0
  let minY = 0
  let maxX = stageWidth
  let maxY = stageHeight
  for (const p of paths) {
    for (const pt of p.waypoints) {
      if (pt.x - 8 < minX) minX = pt.x - 8
      if (pt.y - 8 < minY) minY = pt.y - 8
      if (pt.x + 12 > maxX) maxX = pt.x + 12
      if (pt.y + 12 > maxY) maxY = pt.y + 12
    }
    const r = p.pillRect
    if (r.x - EDGE_MARGIN < minX) minX = r.x - EDGE_MARGIN
    if (r.y - EDGE_MARGIN < minY) minY = r.y - EDGE_MARGIN
    if (r.x + r.w + EDGE_MARGIN > maxX) maxX = r.x + r.w + EDGE_MARGIN
    if (r.y + r.h + EDGE_MARGIN > maxY) maxY = r.y + r.h + EDGE_MARGIN
  }

  return {
    width: Math.max(Math.ceil(stageWidth), Math.ceil(maxX)),
    height: Math.max(Math.ceil(stageHeight), Math.ceil(maxY)),
    minX,
    minY,
    requiredPadTop: minY < 0 ? Math.ceil(-minY + EDGE_MARGIN) : 0,
    requiredPadLeft: minX < 0 ? Math.ceil(-minX + EDGE_MARGIN) : 0,
    paths,
  }
}

/**
 * Verifies a computed edge layout against obstacle rects and canvas bounds.
 */
export function inspectEdgeLayoutCollisions(layout, obstacles = []) {
  const paths = list(layout?.paths)
  const obsList = list(obstacles).filter((o) => o && o.w > 0 && o.h > 0)
  let pillPillCollisions = 0
  let pillObstacleCollisions = 0
  let clippedCount = 0

  for (let i = 0; i < paths.length; i++) {
    const a = paths[i].pillRect
    if (a.x < 0 || a.y < 0 || a.x + a.w > layout.width || a.y + a.h > layout.height) {
      clippedCount++
    }
    for (let j = i + 1; j < paths.length; j++) {
      if (rectsOverlap(a, paths[j].pillRect, 0)) pillPillCollisions++
    }
    for (const obs of obsList) {
      if (rectsOverlap(a, obs, 0)) pillObstacleCollisions++
    }
  }
  return { pillPillCollisions, pillObstacleCollisions, clippedCount }
}
