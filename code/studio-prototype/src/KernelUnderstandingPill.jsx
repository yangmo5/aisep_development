import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  CaretDown,
  CaretUp,
  Check,
  CheckCircle,
  GitBranch,
  Prohibit,
  ShieldCheck,
  Sparkle,
  Stack,
  WarningCircle,
} from '@phosphor-icons/react'
import { label, term } from '../../shared/kernel-vocabulary.js'
import { renderWorkspaceReview, renderWorkspaceSummary } from './kernel-summary.mjs'
import { releaseKernelSummary } from '../../shared/studio/kernel-understanding.js'
import { resolveVisualModel } from './kernel-visual-model.mjs'
import { stabilityReceiptView } from './kernel-stability-receipt.mjs'
import './kernel-understanding-pill.css'

const list = (v) => (Array.isArray(v) ? v : [])

function stripSources(item) {
  if (!item || typeof item !== 'object') return item
  const { sources: _s, ...rest } = item
  return rest
}

function sameDef(a, b) {
  return JSON.stringify(stripSources(a)) === JSON.stringify(stripSources(b))
}

function summarizeChanges(spec, previous, zh, t) {
  const cur = spec?.contract
  const prev = previous?.contract
  if (!cur) return []
  const items = []
  const labelFor = (group, id) => term(spec.labels, group, id, zh, label(id, zh))

  if (!prev) {
    const roles = list(cur.roles).map((r) => labelFor('roles', r))
    const entities = list(cur.entities).map((e) => labelFor('entities', e.id))
    if (roles.length || entities.length) {
      items.push({
        kind: 'added',
        label: t('首版范围', 'Initial scope'),
        text: [
          entities.length ? t(`对象：${entities.join('、')}`, `Modules: ${entities.join(', ')}`) : '',
          roles.length ? t(`角色：${roles.join('、')}`, `Roles: ${roles.join(', ')}`) : '',
        ].filter(Boolean).join(' · '),
      })
    }
    return items
  }

  const prevRoles = new Set(list(prev.roles))
  const curRoles = new Set(list(cur.roles))
  const addedRoles = [...curRoles].filter((r) => !prevRoles.has(r)).map((r) => labelFor('roles', r))
  const removedRoles = [...prevRoles].filter((r) => !curRoles.has(r)).map((r) => term(previous.labels, 'roles', r, zh, label(r, zh)))
  if (addedRoles.length) items.push({ kind: 'added', label: t('新增角色', 'Added roles'), text: addedRoles.join(zh ? '、' : ', ') })
  if (removedRoles.length) items.push({ kind: 'removed', label: t('移除角色', 'Removed roles'), text: removedRoles.join(zh ? '、' : ', ') })

  const diffGroup = (group, addedZh, addedEn, changedZh, changedEn) => {
    const prevMap = new Map(list(prev[group]).map((x) => [x.id, x]))
    const added = []
    const changed = []
    for (const item of list(cur[group])) {
      const before = prevMap.get(item.id)
      if (!before) added.push(labelFor(group, item.id))
      else if (!sameDef(before, item)) changed.push(labelFor(group, item.id))
    }
    if (added.length) items.push({ kind: 'added', label: t(addedZh, addedEn), text: added.join(zh ? '、' : ', ') })
    if (changed.length) items.push({ kind: 'changed', label: t(changedZh, changedEn), text: changed.join(zh ? '、' : ', ') })
  }

  diffGroup('commands', '新增动作', 'Added actions', '调整动作', 'Updated actions')
  diffGroup('queries', '新增视图', 'Added views', '调整可见范围', 'Updated visibility')
  diffGroup('invariants', '新增约束', 'Added constraints', '调整约束', 'Updated constraints')
  return items
}

function buildModules(spec, previous, visualModel, zh, t) {
  const contract = spec?.contract
  if (!contract) return []
  const labelFor = (group, id) => term(spec.labels, group, id, zh, label(id, zh))
  const entities = list(contract.entities)
  const commands = list(contract.commands)
  const queries = list(contract.queries)
  const invariants = list(contract.invariants)
  const prevCommands = new Map(list(previous?.contract?.commands).map((x) => [x.id, x]))
  const prevQueries = new Map(list(previous?.contract?.queries).map((x) => [x.id, x]))

  const matrix = visualModel?.permissionMatrix ?? { roles: [], columns: [], cells: [] }
  const cellsByKey = new Map()
  for (const c of list(matrix.cells)) {
    const r = c.roleId ?? c.role
    const col = c.columnId ?? c.column
    if (r && col) cellsByKey.set(`${r}:${col}`, c)
    if (r && c.group && c.opId) cellsByKey.set(`${r}:${c.group}.${c.opId}`, c)
  }
  const hasOwnerCheck = (expr) => JSON.stringify(expr ?? null).includes('"_createdBy"')
  const hasRoleBypass = (expr, roleId) =>
    Array.isArray(expr) && expr[0] === 'or' &&
    expr.slice(1).some((b) => Array.isArray(b) && b[0] === 'actor.hasRole' && b[1] === roleId)
  const inferAccess = (op, expr, roleId) => {
    if (!list(op?.roles).includes(roleId)) return 'deny'
    if (expr === false) return 'deny'
    if ((expr === undefined || expr === true) && !op?.target) return 'allow'
    if (hasRoleBypass(expr, roleId)) return 'allow'
    if (hasOwnerCheck(expr)) return 'owner'
    return expr !== undefined && expr !== true ? 'guarded' : 'allow'
  }
  const stateMachines = list(visualModel?.stateMachines)

  const commandEntity = (cmd) => {
    if (cmd.target?.entity) return cmd.target.entity
    const eff = list(cmd.effects).find((e) => e?.entity)
    if (eff?.entity) return eff.entity
    return entities[0]?.id ?? 'core'
  }

  const rawEntities = entities.length ? entities : [{ id: 'core' }]
  return rawEntities.map((ent) => {
    const eid = ent.id
    const modCommands = commands.filter((c) => commandEntity(c) === eid || rawEntities.length === 1)
    const modQueries = queries.filter((q) => q.entity === eid || rawEntities.length === 1)
    const modMachines = stateMachines.filter((sm) => sm.entity === eid || rawEntities.length === 1)

    const changedCount =
      modCommands.filter((c) => !prevCommands.has(c.id) || !sameDef(prevCommands.get(c.id), c)).length +
      modQueries.filter((q) => !prevQueries.has(q.id) || !sameDef(prevQueries.get(q.id), q)).length

    const roleIds = list(contract.roles)
    const roleViews = roleIds.map((roleId) => {
      const roleLabel = labelFor('roles', roleId)
      const allowedActions = []
      const deniedActions = []
      for (const cmd of modCommands) {
        const cell = cellsByKey.get(`${roleId}:commands.${cmd.id}`) ?? cellsByKey.get(`${roleId}:cmd:${cmd.id}`)
        const access = cell?.access ?? inferAccess(cmd, cmd.guard, roleId)
        const cmdLabel = labelFor('commands', cmd.id)
        if (access === 'deny') {
          deniedActions.push(cmdLabel)
        } else {
          const scope =
            access === 'owner'
              ? t('仅本人', 'Own only')
              : access === 'guarded'
                ? t('按条件', 'Conditional')
                : t('允许', 'Allowed')
          allowedActions.push({ id: cmd.id, label: cmdLabel, access, scope })
        }
      }
      const allowedViews = []
      for (const q of modQueries) {
        const cell = cellsByKey.get(`${roleId}:queries.${q.id}`) ?? cellsByKey.get(`${roleId}:q:${q.id}`)
        const access = cell?.access ?? inferAccess(q, q.where, roleId)
        if (access !== 'deny') {
          allowedViews.push({
            id: q.id,
            label: labelFor('queries', q.id),
            scope: access === 'owner' ? t('仅本人', 'Own only') : access === 'guarded' ? t('按权限范围', 'Scoped') : t('全部可见', 'All'),
          })
        }
      }
      const noAccess = allowedActions.length === 0 && allowedViews.length === 0
      return { id: roleId, label: roleLabel, allowedActions, deniedActions, allowedViews, noAccess }
    })

    const modInvariants = invariants
      .filter((inv) => rawEntities.length === 1 || JSON.stringify(inv).includes(`"${eid}"`))
      .map((inv) => ({
        id: inv.id,
        label: labelFor('invariants', inv.id),
      }))

    return {
      id: eid,
      label: eid === 'core' ? t('核心业务', 'Core') : labelFor('entities', eid),
      changedCount,
      machines: modMachines,
      roleViews,
      invariants: modInvariants,
    }
  })
}

function verificationSummary(spec, t) {
  const v = spec?.verification
  if (!v) return null
  const ind = v.independent
  if (ind && Number.isFinite(ind.total) && ind.total > 0) {
    const passed = Number.isFinite(ind.passed) ? ind.passed : 0
    const ok = passed === ind.total && !ind.failed
    return {
      ok,
      text: ok
        ? t(`已核验 ${passed}/${ind.total}`, `Verified ${passed}/${ind.total}`)
        : t(`待核对 ${passed}/${ind.total}`, `Checks ${passed}/${ind.total}`),
    }
  }
  const replay = v.replay
  if (replay && Number.isFinite(replay.total) && replay.total > 0) {
    const passed = Number.isFinite(replay.passed) ? replay.passed : 0
    return {
      ok: passed === replay.total,
      text: t(`已核验 ${passed}/${replay.total}`, `Verified ${passed}/${replay.total}`),
    }
  }
  return null
}

function StateFlowStrip({ machines, t }) {
  const valid = list(machines).filter((m) => list(m.states).length > 0)
  if (!valid.length) return null
  return (
    <div className="kup-section">
      <h4>{t('业务流程', 'Workflow lifecycle')}</h4>
      <div className="kup-flows">
        {valid.map((sm) => {
          const states = list(sm.states)
          const transitions = list(sm.transitions)
          const edgeBetween = (fromId, toId) =>
            transitions.find((tr) => tr.from === fromId && tr.to === toId)
          return (
            <div key={sm.id || `${sm.entity}.${sm.field}`} className="kup-flow-card">
              <div className="kup-flow-track" role="list" aria-label={sm.label || t('状态流转', 'State flow')}>
                {states.map((st, idx) => {
                  const next = states[idx + 1]
                  const tr = next ? edgeBetween(st.id, next.id) : null
                  return (
                    <React.Fragment key={st.id}>
                      <span
                        className="kup-flow-node"
                        role="listitem"
                        data-initial={st.initial ? 'true' : undefined}
                      >
                        {st.label || st.id}
                      </span>
                      {next && (
                        <span className="kup-flow-edge" aria-hidden="true">
                          {tr?.label && <small>{tr.label}</small>}
                          <ArrowRight size={13} weight="bold" />
                        </span>
                      )}
                    </React.Fragment>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function RawRulesDetails({ kernel, spec, previous, isPreview, isHistory, onLocate, t }) {
  const hostRef = useRef(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const host = hostRef.current
    if (!open || !host || !spec) return
    releaseKernelSummary(host)
    host.replaceChildren()
    if (!isHistory && kernel && typeof onLocate === 'function') {
      renderWorkspaceSummary(host, { ...kernel, history: [] }, t, onLocate)
      return () => {
        releaseKernelSummary(host)
        host.replaceChildren()
      }
    }
    const node = renderWorkspaceReview(spec, t, previous, isPreview)
    if (node) host.append(node)
    return () => { host.replaceChildren() }
  }, [open, kernel, spec, previous, isPreview, isHistory, onLocate, t])

  const ruleCount =
    list(spec?.contract?.commands).length +
    list(spec?.contract?.queries).length +
    list(spec?.contract?.invariants).length

  return (
    <details
      className="kup-raw-details"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {t(`查看全部文字细则（${ruleCount} 条）`, `View detailed text rules (${ruleCount})`)}
      </summary>
      <div className="kup-raw-host" ref={hostRef} />
    </details>
  )
}

export function KernelUnderstandingPill({
  kernel,
  spec,
  previous = null,
  isPreview = false,
  isHistory = false,
  turnEntry = null,
  testId = null,
  activeRoleId = null,
  aiDefaults,
  onRevokeDefault,
  busy = false,
  onLocate,
  onOpenBlueprint,
  isBlueprintActive = false,
  t,
  en = false,
}) {
  const [expanded, setExpanded] = useState(false)
  const zh = !en

  const visualModel = useMemo(
    () => resolveVisualModel({ kernel, spec, previous, zh }),
    [kernel, spec, previous, zh],
  )
  const changes = useMemo(() => summarizeChanges(spec, previous, zh, t), [spec, previous, zh, t])
  const modules = useMemo(
    () => buildModules(spec, previous, visualModel, zh, t),
    [spec, previous, visualModel, zh, t],
  )
  const check = useMemo(() => verificationSummary(spec, t), [spec, t])
  const stability = stabilityReceiptView(spec?.stabilityReceipt, t)
  const activeDefaults = useMemo(
    () => (Array.isArray(aiDefaults ?? spec?.aiDefaults) ? (aiDefaults ?? spec.aiDefaults).filter((item) => item && item.id) : []),
    [aiDefaults, spec],
  )

  const defaultModuleId = useMemo(
    () => modules.find((m) => m.changedCount > 0)?.id ?? modules[0]?.id ?? null,
    [modules],
  )
  const [selectedModuleId, setSelectedModuleId] = useState(defaultModuleId)
  useEffect(() => {
    setSelectedModuleId((cur) => (modules.some((m) => m.id === cur) ? cur : defaultModuleId))
  }, [defaultModuleId, modules])

  const activeModule = modules.find((m) => m.id === selectedModuleId) ?? modules[0] ?? null
  const roleViews = activeModule?.roleViews ?? []

  const defaultRoleId = useMemo(() => {
    if (activeRoleId && roleViews.some((r) => r.id === activeRoleId)) return activeRoleId
    return roleViews[0]?.id ?? null
  }, [activeRoleId, roleViews])

  const [selectedRoleId, setSelectedRoleId] = useState(defaultRoleId)
  useEffect(() => {
    setSelectedRoleId((cur) => (roleViews.some((r) => r.id === cur) ? cur : defaultRoleId))
  }, [defaultRoleId, roleViews])

  const activeRole = roleViews.find((r) => r.id === selectedRoleId) ?? roleViews[0] ?? null

  const turnInfo = turnEntry?.turnUnderstanding ?? null
  if (!spec?.contract && !turnInfo) return null

  const rolesCount = list(spec?.contract?.roles).length
  const modulesCount = modules.length
  const phase = turnEntry?.phase ?? (isPreview ? (spec?.presentationOnly ? 'appearance_preview' : 'preview') : (spec ? 'adopted' : 'discussion'))
  const displayVersion = isPreview
    ? (previous?.number ?? spec?.number ?? turnEntry?.baseVersion ?? null)
    : (spec?.number ?? turnEntry?.version ?? null)
  const topicText = turnEntry?.topic || turnInfo?.topic || ''
  const versionLabel = isPreview
    ? t(`预览中 · 基于 V${displayVersion ?? '?'}`, `Preview · from V${displayVersion ?? '?'}`)
    : !spec?.contract
      ? t(`项目理解 · 讨论中${topicText ? ` · ${topicText}` : ''}`, `Project understanding · Discussing${topicText ? ` · ${topicText}` : ''}`)
      : displayVersion != null
        ? (isHistory ? `V${displayVersion}` : t(`V${displayVersion} 已生效`, `V${displayVersion} active`))
        : t('当前理解', 'Current understanding')

  const leadChange = !spec?.contract
    ? (turnInfo?.openQuestions?.length
      ? t(`待确认 ${turnInfo.openQuestions.length} 题`, `${turnInfo.openQuestions.length} open question(s)`)
      : turnInfo?.summary || t('讨论中', 'Discussing'))
    : changes[0]
      ? `${changes[0].label}：${changes[0].text}`
      : t(`${modulesCount} 模块 · ${rolesCount} 角色`, `${modulesCount} modules · ${rolesCount} roles`)

  const handleBarClick = () => {
    if (typeof onOpenBlueprint === 'function') {
      onOpenBlueprint({
        spec,
        previous,
        isPreview,
        isHistory,
        requestId: turnEntry?.requestId ?? spec?.request ?? null,
        isCurrent: Boolean(turnEntry ? turnEntry.isCurrent : !isHistory),
        turnUnderstanding: turnInfo,
        entryKey: turnEntry?.key ?? null,
      })
      return
    }
    setExpanded((v) => !v)
  }

  const pillTestId = testId || (isHistory ? `understanding-pill-v${displayVersion ?? 'turn'}` : 'understanding-pill-current')
  const blueprintHeading = (() => {
    if (!spec?.contract) {
      return t('项目理解 · 讨论中', 'Project understanding · Discussing')
    }
    if (isPreview && displayVersion != null) {
      return t(`项目理解 · 基于 V${displayVersion}`, `Project understanding · from V${displayVersion}`)
    }
    const verPart = displayVersion == null ? '' : ` V${displayVersion}`
    if (phase === 'discussion' && turnInfo) {
      return t(`项目理解${verPart} · 讨论中`, `Project understanding${verPart} · Discussing`)
    }
    return t(`项目理解${verPart}`, `Project understanding${verPart}`)
  })()
  const blueprintMeta = (() => {
    if (!spec?.contract) return topicText || t('尚未生成版本', 'Before V1')
    if (phase === 'discussion' && turnInfo) return topicText || (isHistory ? t('历史讨论 · 只读', 'Past discussion · read only') : t('讨论中', 'Discussing'))
    if (isHistory) return t('历史版本 · 只读', 'History · read only')
    if (isPreview) return spec.presentationOnly ? t('外观预览', 'Appearance preview') : t('业务预览', 'Business preview')
    return t('当前工作版', 'Working version')
  })()

  return (
    <section
      className={`kup-shell ${isHistory ? 'kup-history' : 'kup-current'} ${expanded || isBlueprintActive ? 'kup-open' : ''}`}
      data-testid={pillTestId}
      data-request-id={turnEntry?.requestId || undefined}
      data-expanded={expanded || isBlueprintActive ? 'true' : 'false'}
      aria-label={t('项目理解摘要', 'Project understanding summary')}
    >
      <button
        type="button"
        className="kup-bar"
        aria-expanded={onOpenBlueprint ? isBlueprintActive : expanded}
        onClick={handleBarClick}
      >
        <span className="kup-bar-left">
          <span className="kup-icon" aria-hidden="true">
            {isPreview ? <GitBranch size={14} weight="bold" /> : isHistory ? <Stack size={13} /> : <Sparkle size={14} weight="fill" />}
          </span>
          <strong className="kup-version">{onOpenBlueprint ? blueprintHeading : versionLabel}</strong>
          <span className="kup-meta" title={onOpenBlueprint ? (topicText || undefined) : leadChange}>{onOpenBlueprint ? blueprintMeta : leadChange}</span>
        </span>
        <span className="kup-bar-right">
          {check && (
            <span className="kup-check" data-ok={check.ok ? 'true' : 'false'}>
              {check.ok ? <CheckCircle size={12} weight="fill" aria-hidden="true" /> : <WarningCircle size={12} weight="fill" aria-hidden="true" />}
              {check.text}
            </span>
          )}
          <span className="kup-toggle-label">
            {onOpenBlueprint
              ? (isBlueprintActive ? t('已打开', 'Open') : isHistory ? t('看对比 ↗', 'Compare ↗') : t('看全貌 ↗', 'View overview ↗'))
              : (expanded ? t('收起', 'Hide') : t('查看理解', 'Inspect'))}
            {!onOpenBlueprint && (expanded ? <CaretUp size={13} aria-hidden="true" /> : <CaretDown size={13} aria-hidden="true" />)}
          </span>
        </span>
      </button>

      {expanded && spec?.contract && (
        <div className="kup-body" data-testid="understanding-pill-body">
          {/* Layer 1A: Round changes */}
          {changes.length > 0 && (
            <div className="kup-section">
              <h4>{previous ? t('本轮变化', 'What changed this round') : t('当前业务范围', 'Business scope')}</h4>
              <ul className="kup-changes">
                {changes.map((c, idx) => (
                  <li key={idx} data-kind={c.kind}>
                    <span className="kup-change-tag">{c.label}</span>
                    <span>{c.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Layer 1B: Module switcher (auto-shown for multi-module ERPs, hidden for 1-module apps) */}
          {modules.length > 1 && (
            <div className="kup-section">
              <h4>{t(`业务模块（${modules.length} 个，点选聚焦）`, `Business modules (${modules.length})`)}</h4>
              <div className="kup-tab-strip" role="tablist" aria-label={t('业务模块切换', 'Switch business module')}>
                {modules.map((mod) => (
                  <button
                    key={mod.id}
                    type="button"
                    role="tab"
                    className="kup-tab-chip"
                    aria-selected={activeModule?.id === mod.id}
                    onClick={() => setSelectedModuleId(mod.id)}
                  >
                    <span>{mod.label}</span>
                    {mod.changedCount > 0 && <i className="kup-tab-dot" aria-label={t('本轮有变更', 'Changed')} />}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Layer 2A: Clean horizontal workflow strip */}
          {activeModule && <StateFlowStrip machines={activeModule.machines} t={t} />}

          {/* Layer 2B: Single-select role switcher + Focused can/cannot list */}
          {activeModule && roleViews.length > 0 && (
            <div className="kup-section">
              <h4>{t('角色与权限（按角色查看）', 'Roles & permissions')}</h4>
              <div className="kup-tab-strip" role="tablist" aria-label={t('选择角色查看权限', 'Select role')}>
                {roleViews.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    role="tab"
                    className="kup-tab-chip"
                    data-role-tab={role.id}
                    aria-selected={activeRole?.id === role.id}
                    onClick={() => setSelectedRoleId(role.id)}
                  >
                    <span>{role.label}</span>
                    {role.noAccess && <small className="kup-tab-muted">{t('禁入', 'No access')}</small>}
                  </button>
                ))}
              </div>

              {activeRole && (
                <div className="kup-role-card" role="tabpanel" data-testid="kup-role-panel">
                  {activeRole.noAccess ? (
                    <div className="kup-role-empty">
                      <Prohibit size={15} weight="bold" aria-hidden="true" />
                      <span>{t(`${activeRole.label}无权查看或操作此模块。`, `${activeRole.label} cannot view or act on this module.`)}</span>
                    </div>
                  ) : (
                    <>
                      {activeRole.allowedActions.length > 0 && (
                        <div className="kup-perm-group">
                          <span className="kup-perm-label" data-kind="allow">
                            <Check size={12} weight="bold" aria-hidden="true" />
                            {t('可以操作', 'Can do')}
                          </span>
                          <div className="kup-perm-chips">
                            {activeRole.allowedActions.map((act) => (
                              <span key={act.id} className="kup-perm-item" data-access={act.access}>
                                <strong>{act.label}</strong>
                                <em>{act.scope}</em>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {activeRole.allowedViews.length > 0 && (
                        <div className="kup-perm-group">
                          <span className="kup-perm-label" data-kind="view">
                            <ShieldCheck size={12} weight="bold" aria-hidden="true" />
                            {t('可见内容', 'Can view')}
                          </span>
                          <div className="kup-perm-chips">
                            {activeRole.allowedViews.map((vw) => (
                              <span key={vw.id} className="kup-perm-item" data-access="view">
                                <strong>{vw.label}</strong>
                                <em>{vw.scope}</em>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {activeRole.deniedActions.length > 0 && (
                        <div className="kup-perm-group">
                          <span className="kup-perm-label" data-kind="deny">
                            <Prohibit size={12} weight="bold" aria-hidden="true" />
                            {t('不可操作', 'Cannot do')}
                          </span>
                          <span className="kup-deny-list">
                            {activeRole.deniedActions.join(zh ? ' · ' : ' · ')}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Layer 2C: Module invariants + reversible AI defaults */}
          {activeModule?.invariants?.length > 0 && (
            <div className="kup-section">
              <h4>{t('硬性约束', 'Hard constraints')}</h4>
              <ul className="kup-invariants">
                {activeModule.invariants.map((inv) => (
                  <li key={inv.id}>{inv.label}</li>
                ))}
              </ul>
            </div>
          )}

          {activeDefaults.length > 0 && (
            <div className="kup-section kup-defaults" aria-label={t('AI 默认补充', 'AI defaults')}>
              <h4>{t('暂定建议，是否落实待核对', 'Provisional suggestions; implementation unconfirmed')}</h4>
              <ul className="kup-default-list">
                {activeDefaults.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.label || item.id}</strong>
                      {item.summary && <small>{item.summary}</small>}
                      <small>{item.revocationRequested ? t('已请求关闭，是否落实待核对', 'Close requested; implementation unconfirmed') : t('尚未针对这条建议验证', 'This suggestion has not been verified')}</small>
                      {(item.previousSuggestions ?? []).map((prior, index) => <small key={index}>{t('之前的建议', 'Earlier suggestion')} {prior.label}{prior.summary && ` · ${prior.summary}`}{prior.revocationRequested && ` · ${t('曾请求关闭，落实待核对', 'Close requested; implementation unconfirmed')}`}</small>)}
                    </div>
                    {!isHistory && item.active !== false && !item.revocationRequested && item.reversible !== false && onRevokeDefault && (
                      <button
                        type="button"
                        className="outline k-ai-revoke"
                        disabled={busy}
                        onClick={() => onRevokeDefault(item.id)}
                      >
                        {t('请求关闭', 'Request removal')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Layer 2D: Deterministic Change Stability Receipt (when present) */}
          {stability && (
            <div
              className="kup-section kup-stability"
              data-testid="kup-stability-receipt"
              data-verdict={stability.verdict}
            >
              <h4>{stability.label}</h4>
              {(stability.frozenText || stability.styleText) && <div className="kup-stab-summary">
                {stability.frozenText && <span>{stability.frozenText}</span>}
                {stability.styleText && <span>{stability.styleText}</span>}
              </div>}
            </div>
          )}

          <RawRulesDetails
            kernel={kernel}
            spec={spec}
            previous={previous}
            isPreview={isPreview}
            isHistory={isHistory}
            onLocate={onLocate}
            t={t}
          />
        </div>
      )}
    </section>
  )
}
