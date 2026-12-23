import React from 'react'
import { ArrowsInSimple, ArrowsOutSimple, BookOpenText, Cube, Monitor } from '@phosphor-icons/react'
import { IconButton } from './ui.jsx'
import { TrialActions, TrialIdentity } from './TrialToolbar.jsx'
import { workspaceViews } from './kernel-navigation.mjs'

export function WorkspaceHeader({ t, projectTitle, developer, view, id, navigate, expanded, expand,
  kernel, review, locked, trial }) {
  const labels = [t('原型', 'Prototype'), t('理解', 'Understanding'), 'DSL',
    t('变更', 'Changes'), t('知识库', 'Knowledge'), t('代码与交付', 'Code & delivery'), t('协作', 'Collaboration')]
  function keyboard(e, index) {
    const last = workspaceViews.length - 1
    const next = { ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const tab = workspaceViews[next]
    navigate(tab)
    document.getElementById(`${id}-tab-${tab}`)?.focus()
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
  const inTrial = kernel?.current && view === 'prototype'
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
      <div className="kw-tabs" role="tablist" aria-label={t('工作区视图', 'Workspace views')}>
        {workspaceViews.map((name, index) => (
          <button key={name} type="button" id={`${id}-tab-${name}`} role="tab"
            aria-selected={name === view} aria-controls={`${id}-panel-${name}`}
            tabIndex={name === view ? 0 : -1}
            onClick={() => navigate(name)} onKeyDown={(e) => keyboard(e, index)}>
            {labels[index]}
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
