import React from 'react'
import { ArrowLeft, ArrowsInSimple, ArrowsOutSimple, Cube, Monitor, SquaresFour } from '@phosphor-icons/react'
import { IconButton } from './ui.jsx'
import { TrialActions, TrialIdentity } from './TrialToolbar.jsx'
import { workspaceGroups } from './kernel-navigation.mjs'

const detailLabels = {
  dsl: ['可执行契约', 'Executable contract'],
  changes: ['变更对照', 'Compare changes'],
  knowledge: ['知识库', 'Knowledge library'],
}

export function WorkspaceRuleReturn({ t, target, back, backButton, openKnowledge }) {
  const [zh, en] = detailLabels[target] ?? workspaceGroups[0].label
  return (
    <div className="kw-rule-return">
      <button type="button" ref={backButton} className="kw-detail-link" onClick={back}>
        <ArrowLeft size={15} aria-hidden="true" />{t(`返回${zh}`, `Back to ${en}`)}
      </button>
      {openKnowledge && <button type="button" className="kw-detail-link" onClick={openKnowledge}>
        {t('查看本轮知识', 'Knowledge for this round')}
      </button>}
    </div>
  )
}

export function WorkspaceHeader({ t, developer, activeGroup, id, choose, expanded, expand,
  kernel, review, locked, trial, clarifying, liveApp, rightMode = 'prototype', onChangeRightMode }) {
  function keyboard(e, index) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const last = workspaceGroups.length - 1
    const next = { ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const group = workspaceGroups[next]
    choose(group.id)
    document.getElementById(`${id}-tab-${group.id}`)?.focus()
  }
  const controls = (
    <>
      <IconButton
        as={expanded ? ArrowsInSimple : ArrowsOutSimple}
        label={expanded ? t('退出全屏', 'Exit full screen') : t('展开工作区', 'Expand workspace')}
        onClick={() => expand(!expanded)}
      />
      {liveApp?.url && (
        <a
          className="outline generate"
          href={liveApp.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-live-app"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            height: 34,
            padding: '0 11px',
            borderRadius: 9,
            border: '1px solid #86efac',
            fontSize: 13,
            fontWeight: 560,
            whiteSpace: 'nowrap',
            flexShrink: 0,
            textDecoration: 'none',
            color: '#15803d',
            background: '#f0fdf4',
          }}
          title={liveApp.url}
        >
          {t('打开应用', 'Open app')} ↗
        </a>
      )}
      {kernel?.current && (
        <button className="primary generate" title={locked || undefined} disabled={!!locked}
          aria-haspopup="dialog" onClick={review}>
          <Cube size={16} weight="duotone" />
          {t('生成应用', 'Generate app')}
        </button>
      )}
    </>
  )
  const inTrial = kernel?.current && activeGroup === 'prototype' && (developer || rightMode === 'prototype')
  const version = kernel?.current && `V${kernel.current.number}`
  const hasModeSwitch = Boolean(kernel?.current && onChangeRightMode)
  if (!developer) return (
    <header className="bar stage-bar k-toolbar">
      <div className={`bar-title${hasModeSwitch ? ' has-mode-switch' : ''}`} style={{ gap: 6 }}>
        {hasModeSwitch ? (
          <div className="kbp-header-seg" role="tablist" aria-label={t('切换工作区视角', 'Switch workspace canvas')}>
            <button
              type="button"
              role="tab"
              data-testid="right-tab-prototype"
              aria-selected={rightMode === 'prototype'}
              className={rightMode === 'prototype' ? 'active' : ''}
              onClick={() => onChangeRightMode('prototype')}
            >
              <Monitor size={15} weight="duotone" />
              <span>{t('试用原型', 'Prototype')}</span>
            </button>
            <button
              type="button"
              role="tab"
              data-testid="right-tab-blueprint"
              aria-selected={rightMode === 'blueprint'}
              className={rightMode === 'blueprint' ? 'active' : ''}
              onClick={() => onChangeRightMode('blueprint')}
            >
              <SquaresFour size={15} weight="duotone" />
              <span>{t('项目蓝图', 'Blueprint')}</span>
            </button>
          </div>
        ) : (
          <>
            <Monitor size={19} weight="duotone" />
            <b>{t('试用原型', 'Prototype')}</b>
          </>
        )}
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
        <div className="kw-version">
          {version ? <span>{t('工作版', 'Working')} {version}</span>
            : clarifying ? <small>{t('等待澄清回答', 'Awaiting answers')}</small>
              : <span>{t('暂无工作版', 'No working version yet')}</span>}
          {kernel?.preview && <small>{t('预览未采用', 'Unadopted preview')}</small>}
        </div>
        <div className="tool-right">{controls}</div>
      </header>
      <div className="kw-navigation">
        <div className="kw-tabs" role="tablist" aria-label={t('开发者工作区', 'Developer workspace')}>
          {workspaceGroups.map((group, index) => (
            <button key={group.id} type="button" id={`${id}-tab-${group.id}`} role="tab"
              aria-selected={group.id === activeGroup} aria-controls={`${id}-panel-${group.id}`}
              tabIndex={group.id === activeGroup ? 0 : -1}
              onClick={() => choose(group.id)} onKeyDown={(e) => keyboard(e, index)}>
              {t(...group.label)}
            </button>
          ))}
        </div>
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
