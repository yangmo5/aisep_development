import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, CaretDown, ChatCircleText, X } from '@phosphor-icons/react'
import { label, term } from '../../shared/kernel-vocabulary.js'
import { renderWorkspaceReview } from './kernel-summary.mjs'
import { actionConditionGroups, buildBusinessLayout, buildProjectUnderstanding, buildTrialReadback } from './project-understanding-model.mjs'
import './project-understanding.css'

const join = (items, en) => items.join(en ? ', ' : '、')
const writeSummary = (writes, en) => join(writes.map((write) => `${write.entityLabel} · ${write.description}`), en)
const briefCondition = (text, t) => text === t('本人创建', 'Created by me')
  ? t('仅本人创建的记录', 'Only records created by me') : text

function actionRow(action, role) {
  return action.rows.find((row) => row.role === role) || action.rows[0]
}

function actionOutcome(action, row, t, en) {
  if (row?.transition) return row.transition
  const creation = action.writes.some((write) => write.entity === action.entity && write.op === 'insert')
  if (creation) {
    const values = action.writes.filter((write) => write.entity === action.entity && write.op === 'insert' &&
      write.value != null && !Array.isArray(write.value)).map((write) => write.result)
    return values.length ? [t(`新增${action.entityLabel}`, `Create ${action.entityLabel}`), ...values].join(en ? ', ' : '，')
      : row?.result || t(`新增${action.entityLabel}`, `Create ${action.entityLabel}`)
  }
  const own = action.writes.filter((write) => write.entity === action.entity && write.op === 'update' && write.result)
  if (own.length) return join(own.map((write) => write.result), en)
  return row?.result || action.writes[0]?.result || (action.hasImplementation
    ? t('结果由业务规则决定', 'The result follows the business rule')
    : t('尚未声明业务结果', 'No business result is declared'))
}

function HistoricalActionComparison({ action, current, currentLabel, role, t, en }) {
  const row = current && actionRow(current, role)
  const previousRow = actionRow(action, role)
  const facts = []
  if (current) {
    if (row?.condition && row.condition !== previousRow?.condition) facts.push(row.condition)
    if (join(current.roleLabels, en) !== join(action.roleLabels, en)) facts.push(t(`参与角色改为${join(current.roleLabels, en) || '未指定'}`,
      `Roles changed to ${join(current.roleLabels, en) || 'unspecified'}`))
    const key = (write) => `${write.entity}\u0000${write.field ?? ''}`
    const oldWrites = new Map(action.writes.map((write) => [key(write), write]))
    const newWrites = new Map(current.writes.map((write) => [key(write), write]))
    for (const [id, write] of oldWrites) if (!newWrites.has(id)) facts.push(t(`${write.entityLabel}的${write.fieldLabel || write.entityLabel}不再由此动作更改`,
      `${write.entityLabel} ${write.fieldLabel || ''} is no longer changed by this action`))
    for (const [id, write] of newWrites) {
      const old = oldWrites.get(id)
      if (!old || JSON.stringify([old.op, old.value, old.target]) !== JSON.stringify([write.op, write.value, write.target])) {
        facts.push(`${write.entityLabel} · ${write.result || write.description}`)
      }
    }
    if (!facts.length) facts.push(t('此动作的其他规则有调整，请查看文字细则。', 'Other rules for this action changed; see detailed rules.'))
  }
  return <details className="ku-history-comparison" role="region" aria-label={t('历史与当前动作对比', 'Historical and current action comparison')}>
    <summary>{t('查看当前对应规则', 'View the current rule')} <CaretDown size={14} /></summary>
    <div><b>{currentLabel}</b>{current ? facts.map((fact, index) => <p key={index}>{fact}</p>)
      : <p>{t('此动作已移除', 'This action was removed')}</p>}</div>
  </details>
}

function ActionDetail({ action, role, t, en, onCite, version, history, preview, appearance, historyComparison, citationSource }) {
  const row = actionRow(action, role)
  const conditional = action.hasGuard || action.inputs.length > 0 || !!row?.condition
  const conditions = actionConditionGroups(action, role)
  return <div className="ku-detail" role="region" aria-label={t(`${action.label}详情`, `${action.label} details`)}>
    <div className="ku-detail-main">
      <div className="ku-detail-heading"><strong>{action.label}</strong>
        {action.diff === 'changed' && <span className="ku-diff">{t('本轮调整', 'Changed')}</span>}
        {action.diff === 'added' && <span className="ku-diff">{t('本轮新增', 'Added')}</span>}
      </div>
      {action.dependencies.length > 0 && <p><span>{t('相关动作', 'Related actions')}</span>{join(action.dependencies.map((dependency) => dependency.text), en)}</p>}
      {conditional && (conditions.length > 1 ? conditions.map((item, index) => <p key={index}>
        <span>{join(item.roles, en)}</span>{item.condition}</p>)
        : <p><span>{t('条件', 'Conditions')}</span>{row?.condition || t('已定义操作条件，请查看文字细则。', 'Conditions are defined; see detailed rules.')}</p>)}
      <p><span>{t('结果', 'Result')}</span>{actionOutcome(action, row, t, en)}</p>
      {action.writes.filter((write) => write.entity !== action.entity).map((write, index) =>
        <p key={`${write.entity}:${write.field}:${index}`}><span>{write.entityLabel}</span>{write.result || write.description}</p>)}
      {historyComparison && <HistoricalActionComparison {...{ action, role, version, t, en }} {...historyComparison} />}
      {(action.reads.length > 0 || action.writes.length > 0 || action.allowedWrites.length > 0 || action.sources.length > 0) &&
        <details className="ku-facts"><summary>{t('关联、细则与依据', 'Relationships, details and sources')} <CaretDown size={13} /></summary>
          {action.roleLabels.length > 0 && <p><span>{t('参与角色', 'Roles')}</span>{join(action.roleLabels, en)}</p>}
          {action.reads.length > 0 && <p><span>{t('涉及信息', 'Information used')}</span>{join(action.reads.map((read) => read.label), en)}</p>}
          {action.writes.length > 0 && <p><span>{t('修改内容', 'Changes made')}</span>{writeSummary(action.writes, en)}</p>}
          {action.allowedWrites.length > 0 && <p><span>{t('允许修改', 'May modify')}</span>{join(action.allowedWrites.map((write) => `${write.entityLabel} · ${write.fieldLabel}`), en)}</p>}
          {action.sources.length > 0 && <div className="ku-sources"><span>{t('依据', 'Source')}</span>{action.sources.map((source, index) => <blockquote key={index}>{source}</blockquote>)}</div>}
        </details>}
    </div>
    <button type="button" className="ku-cite" onClick={() => onCite({ kind: 'blueprint',
      targetKind: 'commands', targetId: action.id, source:citationSource,
      quote: `${history ? t('历史 ', 'History ') : preview ? (appearance ? t('外观预览 · 基于 ', 'Appearance preview · from ') : t('业务预览 · 基于 ', 'Business preview · from ')) : ''}V${version ?? '?'} · ${action.label}`,
    })}><ChatCircleText size={16} />{t('引用到对话', 'Cite in chat')} <ArrowUpRight size={13} /></button>
  </div>
}

function TrialStrip({ observations, spec, reference, t, en, onClose }) {
  if (!observations.length && !reference?.entity) return null
  const readback = buildTrialReadback({ observations, spec, reference })
  return <section className="ku-trial-strip" aria-label={t('本次试用读回', 'Trial readback')}>
    <div className="ku-trial-title"><span>{t('本次试用', 'This trial')}</span></div>
    <div className="ku-trial-entries">{readback.entries.map(({ query, entity, row, kind }) => {
      const name = term(spec.labels, 'queries', query.id, !en, label(query.id, !en))
      const fields = Array.isArray(query.fields) ? query.fields : []
      const businessFields = fields.filter((field) => typeof field === 'string' && !field.startsWith('_'))
      const displayFields = businessFields.length ? businessFields : fields.filter((field) => field === '_id')
      const values = row ? displayFields.filter((field) => Object.hasOwn(row, field))
        .filter((field) => ['string', 'number', 'boolean'].includes(typeof row[field]))
        .slice(0, 4).map((field) => {
          const raw = row[field]
          const fieldSpec = spec.contract?.entities?.find((item) => item.id === entity)?.fields?.find((item) => item.id === field)
          const value = typeof raw === 'boolean' ? (raw ? t('是', 'Yes') : t('否', 'No'))
            : fieldSpec?.type === 'enum' && fieldSpec.values?.includes(raw)
              ? term(spec.labels, 'values', `${entity}.${field}.${raw}`, !en,
                term(spec.labels, 'values', `${field}.${raw}`, !en, term(spec.labels, 'values', String(raw), !en, String(raw))))
              : String(raw)
          return { id: field,
            label: term(spec.labels, 'fields', `${entity}.${field}`, !en, term(spec.labels, 'fields', field, !en, label(field, !en))), value }
        }) : []
      return <div className="ku-trial-entry" key={`${entity}:${row._id}`}><strong>{name}</strong>
        <small>{kind === 'selected' ? t('选中记录', 'Selected record') : t('关联记录', 'Related record')}</small>
        <div className="ku-trial-values">{values.map((value) => <span key={value.id}>{value.label} <b>{value.value}</b></span>)}</div>
      </div>
    })}{readback.kind !== 'selected' && <span className="ku-trial-empty">{readback.kind === 'selected-missing'
      ? t('选中记录不在当前试用读回中', 'The selected record is not in the current readback')
      : t('尚未选中记录', 'No record selected')}</span>}</div>
    <button type="button" className="ku-return" onClick={onClose}>{t('继续试用', 'Continue trial')} <ArrowRight size={15} /></button>
  </section>
}

function ChangePanel({ model, title, beforeLabel, afterLabel, removed, setRemoved, t, en, onCite, version, citationSource }) {
  const represented = new Set(model.changeStories.flatMap((story) => [story.actionId, story.before?.actionId, story.after?.actionId]).filter(Boolean))
  const scopes = model.changeStories.filter((story) => story.kind === 'queryScope')
  const other = model.changes.filter((change) => {
    if (change.group === 'commands' && change.kind === 'changed') return !represented.has(change.id) || change.unrepresented
    if (change.group === 'queries' && change.kind === 'changed' && scopes.some((story) => story.queryId === change.id) &&
      change.parts.every((part) => ['where', 'roles'].includes(part))) return false
    const role = change.group === 'roles' && change.kind === 'added' && model.roles.find((item) => item.id === change.id)
    return !(role && !role.actionLabels.length && !role.queryLabels.length && scopes.some((story) =>
      story.after.access.some((item) => item.role === role.id && item.status === 'not_granted')))
  })
  if (!model.changeStories.length && !other.length) return null
  const verbs = { added: t('新增', 'Added'), changed: t('调整', 'Changed'), removed: t('移除', 'Removed') }
  const emptySide = (story, side) => {
    const action = side === 'before' ? story.after : story.before
    if (!action) return t('未声明', 'Not declared')
    return side === 'before'
      ? t(`${action.actionLabel}此前未声明更改${story.fieldLabel}`, `${action.actionLabel} did not previously change ${story.fieldLabel}`)
      : t(`${action.actionLabel}不再声明更改${story.fieldLabel}`, `${action.actionLabel} no longer declares a change to ${story.fieldLabel}`)
  }
  return <section className="ku-changes" aria-label={t('版本变化', 'Version changes')}>
    <strong>{title}</strong>
    <div className="ku-change-list">{model.changeStories.map((story, index) => <div className="ku-story" key={`${story.kind}:${story.actionId || story.queryId || story.entity}:${story.field || index}`}>
      <div className="ku-story-topic">{story.kind === 'effect' ? `${story.entityLabel} · ${story.fieldLabel}`
        : story.kind === 'queryScope' ? `${story.queryLabel} · ${t('查看范围', 'View scope')}`
          : `${story.actionLabel} · ${story.kind === 'role' ? t('参与角色', 'Roles') : t('条件', 'Conditions')}${story.roleLabels?.length ? ` · ${join(story.roleLabels, en)}` : ''}`}</div>
      <div className="ku-story-sides">
        <div><small>{beforeLabel}</small>{story.before?.actionLabel && <b>{story.before.actionLabel}</b>}<span>{story.before?.text || emptySide(story, 'before')}</span></div>
        <ArrowRight size={16} aria-hidden="true" />
        <div><small>{afterLabel}</small>{story.after?.actionLabel && <b>{story.after.actionLabel}</b>}<span>{story.after?.text || emptySide(story, 'after')}</span></div>
      </div>
    </div>)}
      {other.length > 0 && <div className="ku-change-other">{other.map((change) => change.group === 'commands' && change.kind === 'removed'
        ? <button type="button" className="ku-removed" key={`${change.group}:${change.id}`} aria-expanded={removed === change.id}
          onClick={() => setRemoved(removed === change.id ? null : change.id)}><b>{verbs[change.kind]}</b> {change.label} <CaretDown size={12} /></button>
        : <span key={`${change.group}:${change.id}`} data-kind={change.kind}><b>{change.unrepresented && represented.has(change.id)
          ? t('其他调整', 'Other changes') : verbs[change.kind]}</b> {change.label}{change.unrepresented && represented.has(change.id)
            ? t(' · 查看文字细则', ' · see detailed rules') : ''}{(() => {
              if (change.group !== 'commands' || change.kind !== 'added') return ''
              const action = model.actions.find((item) => item.id === change.id)
              const conditions = actionConditionGroups(action)
              return conditions.length > 1 ? ` · ${t('条件因角色而异', 'Conditions vary by role')}`
                : conditions[0]?.briefCondition ? ` · ${briefCondition(conditions[0].briefCondition, t)}` : ''
            })()}</span>)}</div>}
      {removed && model.removedActions.find((action) => action.id === removed) && <div className="ku-removed-detail"><ActionDetail
        action={model.removedActions.find((action) => action.id === removed)} role="all" history {...{ t, en, onCite, version, citationSource }} /></div>}
    </div>
  </section>
}

function BusinessLane({ lane, incoming, model, role, selected, setSelected, changeVerb, t, en }) {
  return <div className={`ku-lane${lane.actions.length > 3 ? ' is-long' : ''}${lane.actions.length === 1 ? ' is-single' : ''}`}>
    {lane.actions.map((id, index) => {
      const action = model.actions.find((item) => item.id === id)
      const highlighted = role === 'all' || action.roleIds.includes(role) || selected === id
      const row = actionRow(action, role)
      const prior = lane.links[index - 1] || (index === 0 ? incoming : null)
      const extraDependencies = model.connections.filter((edge) => edge.to === id && edge.from !== prior?.from)
      const prerequisites = [...new Map(extraDependencies.map((edge) => [`${edge.field}:${edge.value}`, edge])).values()]
      const crossWrites = action.writes.filter((write) => write.entity !== action.entity)
      const targets = [...new Set(crossWrites.map((write) => write.entity))]
      const outcome = actionOutcome(action, row, t, en)
      const conditionGroups = actionConditionGroups(action, role)
      const differentConditions = conditionGroups.length > 1
      const showCondition = !differentConditions && row?.briefCondition && (action.diff === 'added' || row.briefCondition === t('本人创建', 'Created by me'))
      return <React.Fragment key={id}><div className="ku-action-wrap" data-dim={!highlighted || undefined} data-open={selected === id || undefined}>
        {prerequisites.map((edge) => {
          const alternatives = extraDependencies.filter((item) => item.field === edge.field && item.value === edge.value)
            .map((item) => model.actions.find((candidate) => candidate.id === item.from)?.label || item.from)
          return <div className="ku-prerequisite" key={`${edge.field}:${edge.value}`}>
            {t(`${edge.fieldLabel}为${edge.valueLabel}，${join(alternatives, en)}${alternatives.length > 1 ? '可分别使其满足' : '可使其满足'}`,
              `${edge.fieldLabel} is ${edge.valueLabel}; ${join(alternatives, en)} can ${alternatives.length > 1 ? 'each ' : ''}satisfy this`)}</div>
        })}
        <button type="button" className="ku-action" data-action-id={id} aria-pressed={selected === id} onClick={() => setSelected(selected === id ? null : id)}>
          <span className="ku-action-role">{action.roleLabels.length ? join(action.roleLabels, en) : t('业务动作', 'Action')}</span>
          <strong>{action.label}</strong>
          {outcome !== action.label && <small>{outcome}</small>}
          {showCondition && <small className="ku-action-condition">{t('条件', 'When')} · {briefCondition(row.briefCondition, t)}</small>}
          {differentConditions && action.diff === 'added' && <small className="ku-action-condition">{t('条件因角色而异', 'Conditions vary by role')}</small>}
          {targets.map((target) => <span className="ku-shared-result" key={target}><ArrowUpRight size={14} aria-hidden="true" />
            <span><b>{crossWrites.find((write) => write.entity === target)?.entityLabel}</b> {join(crossWrites.filter((write) => write.entity === target).map((write) => write.result || write.description), en)}</span></span>)}
          {action.diff !== 'unchanged' && <em>{changeVerb[action.diff]}</em>}
        </button></div>
        {lane.links[index] && <BusinessLink edge={lane.links[index]} {...{ t }} />}</React.Fragment>
    })}
  </div>
}

function QueryScope({ query, role, t, en }) {
  const access = role === 'all' ? query.access : query.access.filter((item) => item.role === role)
  return <details className="ku-query" data-query-id={query.id}>
    <summary><strong>{query.label}</strong><span className="ku-query-scopes">{access.map((item) => <span key={item.role ?? 'unassigned'}>
      {item.roleLabel && <b>{item.roleLabel}</b>}
      {item.status === 'not_granted' ? t('未获此查询权限', 'View not granted')
        : item.status === 'no_matches' ? t('查询无匹配记录', 'No matching records')
          : item.status === 'unknown' ? t('查看范围待核对', 'View scope unconfirmed') : briefCondition(item.condition, t)}
    </span>)}</span><span className="ku-query-source">{t('依据', 'Source')} <CaretDown size={13} /></span></summary>
    <div className="ku-query-evidence">
      {access.filter((item) => item.status === 'granted' && item.fullCondition && item.fullCondition !== item.condition)
        .map((item) => <p key={item.role ?? 'unassigned'}>{item.roleLabel} · {item.fullCondition}</p>)}
      <p>{t('以上按单一角色查看，多角色身份需结合实际授权。', 'Scopes above are for a single role; combined roles depend on actual authorization.')}</p>
      {query.sources.length ? query.sources.map((source, index) => <blockquote key={index}>{source}</blockquote>)
        : <span>{t('这条查看规则未记录来源。', 'No source was recorded for this view rule.')}</span>}</div>
  </details>
}

function BusinessLink({ edge, t }) {
  const condition = edge.branchCondition || `${edge.valueLabel}${edge.conditional ? t('时', ' branch') : ''}`
  return <div className="ku-link" aria-label={t(`${condition}时可能继续`, `${condition}; this may continue`)}>
    <span>{condition}</span><ArrowRight size={17} aria-hidden="true" />
  </div>
}

function TextRules({ spec, previous, isPreview, isHistory, t }) {
  const [open, setOpen] = useState(false)
  const host = useRef(null)
  useEffect(() => {
    if (!open || !host.current) return
    const element = host.current
    element.replaceChildren()
    const review = renderWorkspaceReview(spec, t, previous, isPreview, { history: isHistory })
    if (review) element.append(review)
    return () => element.replaceChildren()
  }, [open, spec, previous, isPreview, isHistory, t])
  return <details className="ku-text-rules" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('查看文字细则', 'View detailed rules')} <CaretDown size={14} /></summary><div ref={host} />
  </details>
}

export function KernelProjectUnderstanding({ spec, previous, isPreview, isHistory, comparisonSpec, comparisonIsPreview, pending = [], aiDefaults = [], onRevokeDefault, busy, onClose, onCite, observations = [], reference, projectTitle, t, en }) {
  const model = useMemo(() => buildProjectUnderstanding({ spec, previous, isPreview, isHistory, zh: !en }), [spec, previous, isPreview, isHistory, en])
  const comparison = useMemo(() => isHistory && comparisonSpec && comparisonSpec.request !== spec.request
    ? buildProjectUnderstanding({ spec: comparisonSpec, previous: spec, zh: !en }) : null, [isHistory, comparisonSpec, spec, en])
  const [role, setRole] = useState('all')
  const [selected, setSelected] = useState(null)
  const [removed, setRemoved] = useState(null)
  const close = useRef(null)
  useLayoutEffect(() => { close.current?.focus() }, [])
  useEffect(() => { setRole('all'); setSelected(null); setRemoved(null) }, [spec?.request, isHistory])
  if (!model) return null
  const appearance = Boolean(isPreview && spec.presentationOnly)
  const version = isPreview ? (previous?.number ?? model.version) : (model.version ?? previous?.number)
  const versionSuffix = version == null ? '' : ` V${version}`
  const versionLabel = isHistory ? t(`历史版本${versionSuffix} · 只读`, `History${versionSuffix} · read only`)
    : appearance ? t(`外观预览${version == null ? '' : ` · 基于 V${version}`}`, `Appearance preview${version == null ? '' : ` · from V${version}`}`)
      : isPreview ? t(`业务预览${version == null ? '' : ` · 基于 V${version}`}`, `Business preview${version == null ? '' : ` · from V${version}`}`)
        : t(`当前工作版${versionSuffix}`, `Working version${versionSuffix}`)
  const changeVerb = { added: t('新增', 'Added'), changed: t('调整', 'Changed'), removed: t('移除', 'Removed') }
  return <section className="ku-layer" role="dialog" aria-modal="false" aria-labelledby="ku-title" data-testid="project-understanding-view"
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
    <div className="ku-topbar"><div className="ku-brand"><span aria-hidden="true">✳</span><b>AISEP</b><i>/</i><span>{t('项目理解', 'Project understanding')}</span></div>
      <button ref={close} type="button" className="ku-close" onClick={onClose} aria-label={t('返回试用工作台', 'Return to trial workspace')}><X size={17} /></button>
    </div>
    <div className="ku-scroll"><div className="ku-content">
      <header className="ku-intro"><div className="ku-title-line"><h1 id="ku-title">{projectTitle || model.title || t('项目理解', 'Project understanding')}</h1><span className={isHistory ? 'ku-version is-history' : 'ku-version'}>{versionLabel}</span></div>
        {model.goal && <details className="ku-goal"><summary>{t('查看项目设想', 'View project intent')} <CaretDown size={13} /></summary>
          <p>{model.goal}</p><small>{t('设想需要结合下方当前业务核对。', 'Check this intent against the current business below.')}</small></details>}
        {appearance && <p className="ku-appearance">{t('本次只预览外观，业务规则与当前工作版相同。', 'This preview changes appearance; business rules match the working version.')}</p>}
      </header>
      {comparison && !comparison.changes.length && <p className="ku-same-version">{t('与当前版本的业务规则相同', 'Business rules match the current version')}</p>}
      {(comparison || !isHistory) && <ChangePanel model={comparison || model}
        title={comparison ? t('与当前对比', 'Compared with current') : t('本轮变化', 'Changes in this round')}
        beforeLabel={comparison ? t(`历史 V${version ?? '?'}`, `History V${version ?? '?'}`) : t('之前', 'Before')}
        afterLabel={comparison ? (comparisonIsPreview ? t('当前预览', 'Current preview') : t(`当前 V${comparison.version ?? '?'}`, `Current V${comparison.version ?? '?'}`)) : t('现在', 'Now')}
        version={comparison ? version : previous?.number}
        citationSource={{ kind:'history', version:(comparison ? spec : previous)?.number, request:(comparison ? spec : previous)?.request ?? null }}
        {...{ removed, setRemoved, t, en, onCite }} />}
      {model.roles.length > 0 && <div className="ku-roles"><span>{t('按角色查看', 'View by role')}</span><div role="group" aria-label={t('业务角色', 'Business roles')}>
        {[{ id: 'all', label: t('全部', 'All') }, ...model.roles].map((item) => <button key={item.id} type="button" aria-pressed={role === item.id} onClick={() => setRole(item.id)}>{item.label}</button>)}
      </div>{role !== 'all' && model.roles.find((item) => item.id === role) && <span className="ku-role-description">{(() => {
        const active = model.roles.find((item) => item.id === role)
        const actions = active.actionLabels.length ? t(`可操作 ${join(active.actionLabels, en)}`, `Can ${join(active.actionLabels, en)}`) : ''
        const queries = active.queryLabels.length ? t(`可查看 ${join(active.queryLabels, en)}`, `Can view ${join(active.queryLabels, en)}`) : ''
        return [actions, queries].filter(Boolean).join(en ? ' · ' : ' · ') || t('当前版本未声明操作或查看权限', 'No actions or views are declared in this version')
      })()}</span>}</div>}
      <section className="ku-map" aria-label={t('业务关系图', 'Business relationships')}><div className="ku-map-heading"><h2>{t('业务如何运作', 'How the business works')}</h2></div>
        {model.groups.map((group) => {
          const actionById = new Map(group.actions.map((action) => [action.id, action]))
          const layout = buildBusinessLayout(group.actions, model.connections)
          const selectedAction = actionById.get(selected)
          const comparisonChange = selectedAction && comparison?.changes.find((change) => change.group === 'commands' && change.id === selectedAction.id)
          const historyComparison = comparisonChange ? {
            current: comparison.actions.find((item) => item.id === selectedAction.id),
            currentLabel: comparisonIsPreview ? t('当前预览', 'Current preview')
              : t(`当前工作版${comparison.version == null ? '' : ` V${comparison.version}`}`, `Working version${comparison.version == null ? '' : ` V${comparison.version}`}`),
          } : null
          return <section className="ku-group" key={group.id}>
            <div className="ku-group-name"><strong>{group.label}</strong></div>
            <div className="ku-group-body">{group.queries.map((query) => <QueryScope key={query.id} {...{ query, role, t, en }} />)}{layout.map((item) => item.kind === 'lane'
              ? <BusinessLane key={item.lane.actions[0]} lane={item.lane} {...{ model, role, selected, setSelected, changeVerb, t, en }} />
              : <div className="ku-branch" key={item.root.actions[0]}>
                <div className="ku-branch-root"><BusinessLane lane={item.root} {...{ model, role, selected, setSelected, changeVerb, t, en }} /></div>
                <div className="ku-branch-children">{item.children.map(({ edge, lane }) => <div className="ku-branch-child" key={edge.to}>
                  <BusinessLink edge={edge} t={t} /><BusinessLane lane={lane} incoming={edge} {...{ model, role, selected, setSelected, changeVerb, t, en }} />
                </div>)}</div>
              </div>)}
              {!group.actions.length && !group.queries.length && <div className="ku-no-actions">{join(group.fields.map((field) => field.label), en)}</div>}
              {selectedAction && <ActionDetail key={selectedAction.id} action={selectedAction} {...{ role, t, en, version, appearance, historyComparison }}
                citationSource={{ kind:isHistory ? 'history' : isPreview ? 'preview' : 'current', version:spec.number, request:spec.request ?? null }}
                preview={isPreview} history={isHistory} onCite={onCite} />}
            </div>
          </section>
        })}
        {!model.groups.length && <p className="ku-empty">{t('当前版本还没有可展示的业务对象。', 'This version has no business objects to display yet.')}</p>}
      </section>
      {model.gaps.length > 0 && <section className="ku-pending"><strong>{t('仍待决定', 'Still to decide')}</strong><div>{model.gaps.map((gap, index) => <p key={gap.id || index}>{gap.text}</p>)}</div></section>}
      {!isHistory && pending.length > 0 && <section className="ku-pending"><strong>{t('未落实的要求', 'Unimplemented requirements')}</strong><div>{pending.flatMap((item) => Array.isArray(item.quotes) ? item.quotes : []).map((quote, index) => <p key={index}>{quote}</p>)}
        {pending.some((item) => item.unlocated > 0) && <p>{t('另有未定位到原话的要求，请回到对话核对。', 'Some requirements could not be linked to the original text; check the conversation.')}</p>}</div></section>}
      {aiDefaults.some((item) => item?.id) && <details className="ku-defaults"><summary>{t('暂定事项', 'Provisional suggestions')}<CaretDown size={14} /></summary>
        <div>{aiDefaults.filter((item) => item?.id).map((item) => <div className="ku-default" key={item.id}>
          <div><strong>{item.label || item.id}</strong>{item.summary && <p>{item.summary}</p>}
            <p>{item.attribution === 'unknown' ? t('来源待核对', 'Source uncertain') : item.revocationRequested
              ? t('已请求关闭，是否落实待核对', 'Close requested; implementation unconfirmed')
              : item.active === false ? t('记录标为关闭，是否落实待核对', 'Recorded as closed; implementation unconfirmed')
              : t('建议是否落实尚待核对', 'Whether this suggestion was implemented is unconfirmed')}
              {' · '}{t('尚未针对这条建议验证', 'This suggestion has not been verified')}</p>
            {(item.previousSuggestions ?? []).map((prior, index) => <p key={index}>{t('之前的建议', 'Earlier suggestion')} {prior.label}{prior.summary && ` · ${prior.summary}`}{prior.revocationRequested && ` · ${t('曾请求关闭，落实待核对', 'Close requested; implementation unconfirmed')}`}</p>)}
          </div>
          {!isHistory && item.active !== false && !item.revocationRequested && item.reversible !== false && onRevokeDefault && <button type="button" disabled={busy} onClick={() => onRevokeDefault(item.id)}>{t('请求关闭', 'Request removal')}</button>}
        </div>)}</div></details>}
      {model.constraints.length > 0 && <details className="ku-constraints"><summary>{t('共同约束', 'Shared constraints')} · {model.constraints.length}<CaretDown size={14} /></summary><ul>{model.constraints.map((constraint) => <li key={constraint.id}><strong>{constraint.label}</strong>{constraint.condition && <span>{constraint.condition}</span>}</li>)}</ul></details>}
      <TextRules {...{ spec, previous, isPreview, isHistory, t }} />
      {!isHistory && <TrialStrip {...{ observations, spec, reference, t, en, onClose }} />}
    </div></div>
  </section>
}
