import React from 'react'
import { ArrowsInSimple, ArrowsOutSimple, BookOpenText, Cube, Monitor } from '@phosphor-icons/react'
import { IconButton } from './ui.jsx'
import { TrialActions, TrialIdentity } from './TrialToolbar.jsx'
import { workspaceGroups } from './kernel-navigation.mjs'

const detailLabels = {
  understanding: ['概览', 'Overview'],
  dsl: ['规则与 DSL', 'Rules & DSL'],
  changes: ['变更', 'Changes'],
  knowledge: ['知识库', 'Knowledge'],
}

export function WorkspaceDetailNavigation({ group, view, id, t, navigate }) {
  return (
    <nav className="kw-subtabs" aria-label={t(`${group.label[0]}细分视图`, `${group.label[1]} detail views`)}>
      {group.views.map((name) => (
        <button key={name} type="button" aria-controls={`${id}-view-${name}`}
          aria-current={view === name ? 'true' : undefined} onClick={() => navigate(name)}>
          {t(...detailLabels[name])}
        </button>
      ))}
    </nav>
  )
}

export function WorkspaceHeader({ t, projectTitle, developer, activeGroup, id, navigate, expanded, expand,
  kernel, review, locked, trial }) {
  function keyboard(e, index) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const last = workspaceGroups.length - 1
    const next = { ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const group = workspaceGroups[next]
    navigate(group.id)
    document.getElementById(`${id}-tab-${group.id}`)?.focus()
  }
  const controls = (
    <>
      <IconButton
        as={expanded ? ArrowsInSimple : ArrowsOutSimple}
        label={expanded ? t('退出全屏', 'Exit full screen') : t('展开工作区', 'Expand workspace')}
        onClick={() => expand(!expanded)}
      />
      {kernel?.current && (
        <button className="primary generate" title={locked || undefined} disabled={!!locked}
          aria-haspopup="dialog" onClick={review}>
          <Cube size={16} weight="duotone" />
          {t('生成应用', 'Generate app')}
        </button>
      )}
    </>
  )
  const inTrial = kernel?.current && activeGroup === 'prototype'
  const version = kernel?.current && `V${kernel.current.number}`
  if (!developer) return (
    <header className="bar stage-bar k-toolbar">
      <div className="bar-title">
        <Monitor size={19} weight="duotone" />
        <b>{t('试用原型', 'Prototype')}</b>
      </div>
      {version && <span className="k-rev">{kernel.preview ? t('预览中', 'Preview') : version}</span>}
      {inTrial && <TrialIdentity {...trial} />}
      <div className="tool-right">
        {inTrial && <TrialActions {...trial} />}
        {controls}
      </div>
    </header>
  )
  return (
    <>
      <header className="kw-heading">
        <div className="kw-project-heading">
          <span className="kw-project-icon"><BookOpenText size={19} aria-hidden="true" /></span>
          <div className="kw-project-name">
            <h2 title={projectTitle}>{projectTitle || t('新项目', 'New project')}</h2>
            <small>{t('AISEP 开发者工作区', 'AISEP developer workspace')}</small>
          </div>
        </div>
        <div className="kw-heading-actions">
          {version && <div className="kw-version">
            <span>{t('工作版', 'Working')} {version}</span>
            {kernel.preview && <small>{t('预览未采用', 'Unadopted preview')}</small>}
          </div>}
          <div className="tool-right">{controls}</div>
        </div>
      </header>
      <div className="kw-tabs" role="tablist" aria-label={t('开发者工作区', 'Developer workspace')}>
        {workspaceGroups.map((group, index) => (
          <button key={group.id} type="button" id={`${id}-tab-${group.id}`} role="tab"
            aria-selected={group.id === activeGroup} aria-controls={`${id}-panel-${group.id}`}
            tabIndex={group.id === activeGroup ? 0 : -1}
            onClick={() => navigate(group.id)} onKeyDown={(e) => keyboard(e, index)}>
            {t(group.label[0], group.label[1])}
          </button>
        ))}
      </div>
      {inTrial && (
        <div className="k-toolbar kw-trial-tools">
          <TrialIdentity {...trial} />
          <div className="tool-right"><TrialActions {...trial} /></div>
        </div>
      )}
    </>
  )
}
