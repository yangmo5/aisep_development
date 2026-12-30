import React, { useEffect, useState } from 'react'
import { ArrowLeft, ArrowsInSimple, ArrowsOutSimple, CheckCircle, Cube, GearSix, Monitor } from '@phosphor-icons/react'
import { IconButton } from './ui.jsx'
import { TrialActions, TrialIdentity } from './TrialToolbar.jsx'
import { deliveryHeaderLabel, workspaceGroups } from './kernel-navigation.mjs'
import { api, base } from './kernel-client.mjs'
import { deliveryPackages } from './kernel-library.mjs'
import { findAvailableRelease, matchCurrentDelivery } from './kernel-developer-evidence.mjs'

export function findVerifiedRelease(releases, revision, current, working) {
  if (!current || !Array.isArray(releases) || !releases.length) return null
  const isPassing = (item) =>
    item &&
    ['verified', 'legacy'].includes(item.integrity) &&
    item.checks?.acceptance?.passed === true &&
    item.checks?.acceptance?.strictAligned !== false
  if (revision && revision.state !== 'preview') {
    const { exact } = deliveryPackages(releases, revision)
    const match = exact.find(isPassing)
    if (match) return match
  }
  return releases.find((item) =>
    item &&
    item.number === current.number &&
    (!working?.hash || item.hash === working.hash) &&
    isPassing(item),
  ) || null
}

const detailLabels = {
  dsl: ['可执行契约', 'Executable contract'],
  understanding: ['需求理解', 'Requirement understanding'],
  changes: ['变更对照', 'Compare changes'],
  knowledge: ['知识库', 'Knowledge library'],
}

export function WorkspaceRuleReturn({ t, target, back, backButton, openKnowledge }) {
  const [zh, en] = detailLabels[target] ?? detailLabels.dsl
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

export function WorkspaceHeader({ t, developer, activeGroup, activeView, id, choose, expanded, expand,
  kernel, review, locked, trial, clarifying, deliveryState = null, projectId, deliveryRevision = 0,
  preferredReleaseId = null, rightMode = 'prototype', onChangeRightMode }) {
  const [fetchedState, setFetchedState] = useState({ packaged: null, running: null, accepted: false })
  const appearanceKey = kernel?.current?.appearances?.at(-1) ?? ''
  const pageKey = kernel?.current?.pageHash ?? ''
  useEffect(() => {
    if (deliveryState) return
    if (!projectId || !kernel?.current) {
      setFetchedState({ packaged: null, running: null, accepted: false })
      return
    }
    const controller = new AbortController()
    setFetchedState({ packaged: null, running: null, accepted: false })
    api(`${base(projectId)}/kernel?view=sources`, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return
        const matched = matchCurrentDelivery(res?.releases, res?.revision, res?.runningReleases, preferredReleaseId)
        setFetchedState({ packaged: matched.packaged, running: matched.running, accepted: matched.accepted })
      })
      .catch(() => {
        if (!controller.signal.aborted) setFetchedState({ packaged: null, running: null, accepted: false })
      })
    return () => controller.abort()
  }, [deliveryState, projectId, kernel?.current?.number, kernel?.working?.hash, appearanceKey, pageKey, deliveryRevision, preferredReleaseId])

  const effective = deliveryState ?? fetchedState
  const activeLiveApp = !kernel?.preview && effective.running?.url ? effective.running : null
  const packagedRelease = !kernel?.preview ? effective.packaged : null
  const checkedRelease = !kernel?.preview && Boolean(effective.accepted)
  const currentNum = kernel?.current?.number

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
  const exportedBadgeStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 32,
    padding: '0 8px',
    marginInlineStart: 2,
    borderRadius: 8,
    border: '1px solid #86efac',
    fontSize: 12.5,
    fontWeight: 560,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    textDecoration: 'none',
    color: '#15803d',
    background: '#f0fdf4',
  }
  const controls = (
    <>
      <IconButton
        as={expanded ? ArrowsInSimple : ArrowsOutSimple}
        label={expanded ? t('退出全屏', 'Exit full screen') : t('展开工作区', 'Expand workspace')}
        onClick={() => expand(!expanded)}
      />
      {activeLiveApp?.url && (
        <a
          className="outline generate"
          href={activeLiveApp.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-live-app"
          data-release-id={activeLiveApp.releaseId || undefined}
          style={exportedBadgeStyle}
          title={activeLiveApp.url}
        >
          {t('打开本机应用', 'Open local app')} ↗
        </a>
      )}
      {kernel?.current && packagedRelease ? (
        <>
          {developer && !activeLiveApp?.url && (
            <button
              type="button"
              className="outline generate"
              data-testid="exported-view-delivery"
              data-release-id={packagedRelease.id || undefined}
              data-acceptance-state={checkedRelease ? 'passed' : 'unverified'}
              style={exportedBadgeStyle}
              onClick={() => choose('delivery')}
              title={checkedRelease
                ? t(`V${currentNum} 已通过随包自动检查；独立验收和真人批准需另看证据。`, `V${currentNum} passed automated package checks; independent acceptance and user approval require separate evidence.`)
                : t(`V${currentNum} 已打包（尚未通过自动检查），查看交付包`, `V${currentNum} packaged (not yet passed checks). View delivery.`)}
            >
              <CheckCircle size={15} weight="duotone" />
              {deliveryHeaderLabel(currentNum, checkedRelease, t)} · {t('查看交付', 'Delivery')}
            </button>
          )}
          <button
            type="button"
            className="outline generate"
            data-testid="reexport-app"
            data-export-state="exported"
            data-release-id={packagedRelease.id || undefined}
            style={!developer && !activeLiveApp?.url ? exportedBadgeStyle : { padding: '0 8px', gap: 4, height: 32, fontSize: 12.5, marginInlineStart: 2 }}
            title={locked || (checkedRelease
              ? t(`V${currentNum} 已通过随包自动检查；独立验收和真人批准需另看证据。点击审阅或重新生成。`, `V${currentNum} passed automated package checks; independent acceptance and user approval require separate evidence. Review or generate again.`)
              : t(`V${currentNum} 已打包，点击审阅或重新生成`, `V${currentNum} packaged. Review or generate again.`))}
            disabled={!!locked}
            aria-haspopup="dialog"
            onClick={review}
          >
            {!developer && !activeLiveApp?.url ? <CheckCircle size={14} weight="duotone" /> : <Cube size={14} weight="duotone" />}
            {activeLiveApp?.url || developer
              ? t('重新生成', 'Generate again')
              : deliveryHeaderLabel(currentNum, checkedRelease, t)}
          </button>
        </>
      ) : kernel?.current ? (
        <button className="primary generate" title={locked || undefined} disabled={!!locked}
          aria-haspopup="dialog" onClick={review}>
          <Cube size={16} weight="duotone" />
          {t('生成应用', 'Generate app')}
        </button>
      ) : null}
    </>
  )
  const inTrial = kernel?.current && activeGroup === 'prototype'
  const version = kernel?.current && `V${kernel.current.number}`
  if (!developer) return (
    <header className="bar stage-bar k-toolbar">
      <div className="bar-title" style={{ gap: 6 }}>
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
        <details className="kw-developer-settings"
          data-active={['knowledge', 'policy'].includes(activeView) || undefined}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.stopPropagation()
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }
          }}>
          <summary aria-label={t('开发者配置', 'Developer configuration')} title={t('开发者配置', 'Developer configuration')}>
            <GearSix size={17} aria-hidden="true" />
            <span>{t('配置', 'Configure')}</span>
          </summary>
          <div className="kw-developer-settings-menu">
            <button type="button" onClick={(event) => { event.currentTarget.closest('details').open = false; choose('knowledge') }}>
              {t('知识与技能', 'Knowledge & skills')}
            </button>
            <button type="button" onClick={(event) => { event.currentTarget.closest('details').open = false; choose('policy') }}>
              {t('系统策略', 'System policy')}
            </button>
          </div>
        </details>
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
