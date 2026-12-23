import React, { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AppWindow,
  ArrowCounterClockwise,
  Code,
  User,
  ArrowUpRight,
} from '@phosphor-icons/react'
import { trialPeople } from './trial-people.mjs'
import { KernelConversation } from './KernelConversation.jsx'
import { KernelInspector } from './KernelInspector.jsx'
import { KernelDsl, KernelChanges } from './KernelRules.jsx'
import { KernelKnowledge, KernelDelivery } from './KernelLibrary.jsx'
import { KernelCollaboration } from './KernelCollaboration.jsx'
import { WorkspaceDetailNavigation, WorkspaceHeader } from './KernelNavigation.jsx'
import { useKernelProject } from './useKernelProject.js'
import { api, assignOpeningDraft, base, blockedChange, currentCard, issue } from './kernel-client.mjs'
import { activeRequestId, carryPreviewInputs, groupForView, prototypeTarget, workspaceGroups, workspaceViews } from './kernel-navigation.mjs'
import { recoverView } from './kernel-resume.mjs'
import { renderWorkspaceReview } from './kernel-summary.mjs'
import { trialDrafts } from '../../agent-v1/ui/studio/kernel-drafts.js'
import { mountKernelTrial } from '../../agent-v1/ui/studio/kernel-trial.js'
import { reviewKernelExport } from '../../agent-v1/ui/studio/kernel-export.js'
import { relatedRules } from '../../agent-v1/ui/studio/kernel-locate.js'
import '../../agent-v1/ui/studio/kernel-trial.css'
import './kernel-workspace.css'
import './kernel-navigation.css'

function continueTrialDrafts(project, previous, kernel) {
  const before = previous?.preview, next = kernel.preview
  if (!before?.request || !next?.request || before.request === next.request || next.trialConflict ||
      (before.request !== next.parentRequestId && next.request !== before.parentRequestId)) return
  const prior = trialDrafts(project, previous, sessionStorage)
  const current = trialDrafts(project, kernel, sessionStorage)
  carryPreviewInputs(project, previous, kernel, sessionStorage)
  // A compatible input moves with the current preview. An older copy must
  // never recover the same edit after it was submitted from a later step.
  for (const { id } of kernel.actors) {
    const moved = new Set(current.entries(id).map(({ editId }) => editId))
    for (const entry of prior.entries(id)) if (moved.has(entry.editId)) prior.edit(id, entry.key)
  }
}

export function Perspective({ t, developer, choose }) {
  return (
    <div role="group" className="k-perspective" aria-label={t('工作区视图', 'Workspace view')}>
      <button type="button" aria-pressed={!developer} onClick={() => choose(false)}>
        <User size={16} weight={developer ? 'regular' : 'fill'} />
        {t('用户版', 'User')}
      </button>
      <button type="button" aria-pressed={developer} onClick={() => choose(true)}>
        <Code size={17} weight={developer ? 'bold' : 'regular'} />
        {t('开发者版', 'Developer')}
      </button>
    </div>
  )
}
export function SampleDetails({ p, t, start }) {
  const source = p.turns[0]?.text || ''
  return (
    <div className="k-sample-info">
      <details>
        <summary>
          <Code size={16} />
          {t('本地样例 · 查看参数', 'Local example · Parameters')}
        </summary>
        <p>
          {t(
            '这个样例只在浏览器里运行，没有内核工作版。可以把第一条需求带到新项目里，编辑后发送。',
            'This sample has no Kernel version. Start a new project with the original request and edit it before sending.',
          )}
        </p>
        <pre>{JSON.stringify(p.preview?.rules || p.rules, null, 2)}</pre>
      </details>
      <button className="outline" onClick={() => start(source)}>
        {t('用原话新建', 'Use request')}
        <ArrowUpRight size={14} />
      </button>
    </div>
  )
}
const panels = {
  dsl: KernelDsl, changes: KernelChanges, knowledge: KernelKnowledge, delivery: KernelDelivery,
  collaboration: KernelCollaboration,
}

function PreviewActions({ model, card, t, notify }) {
  const { kernel: { preview }, busy, act } = model
  const clears = preview.layoutChanged && preview.preservedRows === undefined
  async function change(method, fields, message) {
    if (await act(method, fields)) notify(message)
  }
  return (
    <>
      {Number.isInteger(preview.stepCount) && preview.stepCount > 0 && (
        <span className="kw-preview-steps">{t(`${preview.stepCount} 步`, `${preview.stepCount} ${preview.stepCount === 1 ? 'step' : 'steps'}`)}</span>
      )}
      {preview.canUndo === true && (
        <button type="button" data-testid="kernel-undo" disabled={busy}
          onClick={() => change('undo', {}, t('已撤回上一步', 'Last step undone'))}>
          <ArrowCounterClockwise size={15} />{t('撤回一步', 'Undo last step')}
        </button>
      )}
      <button type="button" data-testid="kernel-discard" disabled={busy}
        onClick={() => change('discard', {}, t('已放弃预览', 'Preview discarded'))}>
        {t('放弃', 'Discard')}
      </button>
      <button type="button" className="primary" data-testid="kernel-adopt" disabled={busy || !!card}
        title={card ? t('请先完成这轮问答', 'Finish answering this round first') : undefined}
        onClick={() => change('adopt', { confirmed: clears }, t('已采用预览', 'Preview adopted'))}>
        {clears ? t('清空并采用', 'Clear and adopt') : t('采用', 'Adopt')}
      </button>
    </>
  )
}

export function KernelWorkspace({
  p,
  patch,
  developer,
  initialView,
  initialRunId,
  t,
  en,
  header,
  split,
  expanded,
  expand,
  inputRef,
  notify,
  actions,
}) {
  const model = useKernelProject(p, patch)
  const { kernel, turns, steps, loading, busy, problem, apply, actor, setActor } = model
  const [references, setReferences] = useState({}),
    [frameState, setFrameState] = useState('idle')
  const [navigation, setNavigation] = useState(() => ({
    view: initialView ?? 'prototype', focus: {}, opened: initialView ? [initialView] : [],
  }))
  const [delivery, setDelivery] = useState({ revision: 0, exporting: false })
  const [locating, setLocating] = useState(null)
  const [previewControls, setPreviewControls] = useState(null)
  const [picking, pick] = useState(false)
  const panelId = useId()
  const more = useRef()
  const root = useRef(),
    bridge = useRef(),
    active = useRef(),
    lastKernel = useRef(),
    dialog = useRef()
  const path = base(p.remoteId)
  const card = currentCard(turns, kernel)
  const owner = actor || 'start'
  const resume = loading || problem ? null : recoverView(kernel, turns, p, actor)
  const outstanding = blockedChange(kernel, turns)
  const locked = kernel?.preview
    ? t('请先采用或放弃预览', 'Adopt or discard the preview first')
    : card
      ? t('请先回答问题', 'Answer the open questions first')
      : busy || p.error || kernel?.canResumeView
        ? t('请先完成当前操作', 'Finish the current operation first')
        : ''
  const view = developer ? navigation.view : 'prototype'
  const activeGroup = groupForView(view)
  const { focus } = navigation
  const showTrial = view === 'prototype'
  useEffect(() => {
    if (!showTrial && picking) bridge.current?.setPicking(false)
  }, [showTrial, picking])
  useEffect(() => () => dialog.current?.remove(), [])
  useLayoutEffect(() => {
    active.current = { kernel, locked, outstanding }
  }, [kernel, locked, outstanding])
  useImperativeHandle(actions, () => ({
    project: p.id,
    canTranslate: !!kernel?.current && !kernel.preview && !busy,
    translate: model.translate,
  }))
  useLayoutEffect(() => {
    const el = root.current
    if (!el || !kernel?.current) return
    const firstIdentity = !lastKernel.current || lastKernel.current.project !== p.remoteId
    if (!firstIdentity) continueTrialDrafts(p.remoteId, lastKernel.current.kernel, kernel)
    lastKernel.current = { project: p.remoteId, kernel }
    let host, timer
    setFrameState('idle')
    const onFrameState = (next) => {
      window.clearTimeout(timer)
      setFrameState(next)
      if (next === 'loading') timer = window.setTimeout(() => setFrameState('stalled'), 4000)
    }
    const request = async (url, options) => {
      try {
        const result = await api(url, options)
        // A trial write can invalidate the server's saved selection, even if
        // the working contract hasn't changed. Read its current eligibility.
        if (options.body.method === 'command' && result.status === 'ok') {
          const { actor: owner } = options.body
          setReferences((items) => items[owner] ? { ...items, [owner]: { ...items[owner], stale: true } } : items)
          if (active.current?.kernel?.resumeInput?.reference) model.refresh()
        }
        return result
      } catch (error) {
        throw Object.assign(new Error(issue(error.code, t)), { code: error.code })
      }
    }
    host = mountKernelTrial({
      root: el,
      kernel,
      base: path,
      tr: t,
      api: request,
      project: p.remoteId,
      actorNames: new Map(trialPeople(kernel, t(true, false)).map(({ id, name }) => [id, name])),
      refresh: apply,
      deferFrame: true,
      onFrameState,
      onPicking: pick,
      onResetClose: () => more.current?.focus(),
      onReference() {
        if (!host) return
        const next = host.reference()
        if (!next) return
        setReferences((items) => ({ ...items, [next.actor]: next }))
        const saved = active.current?.kernel?.resumeInput?.reference
        patch(p.id, (pr) => ({
          ...pr,
          error: pr.error === 'STALE_REFERENCE' ? null : pr.error,
          drafts: saved?.actor !== next.actor ? pr.drafts : {
            ...pr.drafts, [next.actor]: {
                ...pr.drafts[next.actor],
                removedBinding: next.binding === saved.binding ? undefined : saved.binding,
            },
          },
        }))
        setNavigation((state) => ({ ...state, focus: {
          requestId: activeRequestId(active.current?.kernel), kind: 'entities', id: next.entity,
        } }))
        inputRef.current?.focus()
      },
    })
    bridge.current = host
    const identity = el.querySelector('[data-testid="kernel-actor"]')
    const syncActor = () => setActor(identity.value)
    syncActor()
    if (firstIdentity) patch(p.id, (project) => assignOpeningDraft(project, identity.value))
    identity.addEventListener('change', syncActor)
    const controls = el.querySelector('.kernel-impact .kernel-actions')
    controls?.replaceChildren()
    setPreviewControls(controls)
    return () => {
      window.clearTimeout(timer)
      identity.removeEventListener('change', syncActor)
      host.destroy()
      bridge.current = null
    }
  }, [kernel?.session, kernel?.formDraftScope, kernel?.preview?.request, !!kernel?.current, path, en])
  useLayoutEffect(() => {
    if (showTrial) bridge.current?.showTrial()
  }, [kernel?.session, kernel?.formDraftScope, kernel?.preview?.request, !!kernel?.current, path, en, showTrial])
  useEffect(() => {
    if (kernel?.current) bridge.current?.refreshLabels?.((kernel.preview || kernel.current).labels)
  }, [kernel])
  const selected = references[actor]
  const restored = !card && resume?.reference
  const reference = selected ?? (restored && restored.binding !== p.drafts[owner]?.removedBinding ? restored : null)
  const referenceStale = !!reference && (reference.session !== kernel?.session || reference.stale ||
    p.error === 'STALE_REFERENCE' && p.failed?.binding === reference.binding)
  useEffect(() => {
    if (!kernel?.session || !selected || selected.stale || selected.session === kernel.session) return
    const abort = new AbortController()
    const { entity, id, binding, read } = selected
    api(path + '/kernel', { method: 'POST', signal: abort.signal,
      body: { method: 'select', session: kernel.session, actor, entity, id, ...(read && { read }) } })
      .then((bound) => {
        if (abort.signal.aborted || bound.binding !== binding) return
        setReferences((items) => items[actor] === selected
          ? { ...items, [actor]: { ...selected, session: kernel.session } } : items)
      }).catch(() => {})
    return () => abort.abort()
  }, [actor, kernel?.session, path, selected])
  function clearReference() {
    setReferences((items) => ({ ...items, [actor]: null }))
  }
  useEffect(() => {
    const rules = reference && !referenceStale ? relatedRules(kernel, actor, reference.entity) : []
    for (const el of document.querySelectorAll('[data-kernel-current] [data-kernel-locate]')) {
      const line = el.closest('.kernel-rule')
      const sameRole = kernel?.actors
        ?.find((a) => a.id === actor)
        ?.roles.includes(el.dataset.kernelLocateRole)
      line?.toggleAttribute(
        'data-kernel-related',
        !!sameRole && rules.includes(el.dataset.kernelLocate),
      )
    }
  }, [reference, referenceStale, kernel, actor, en])
  function navigate(next, selected, role) {
    if (!workspaceViews.includes(next)) return
    const open = next === 'prototype' && selected?.kind && selected?.id
    const target = open && { ...focus, ...selected }
    if (target?.requestId && target.requestId !== activeRequestId(kernel)) {
      notify(t('这条规则属于另一轮。可在理解或 DSL 中查看该轮。', 'This rule belongs to another round. See that round in Understanding or DSL.'))
      return
    }
    if (open) setLocating({ focus: target, role })
    setNavigation((state) => ({
      view: next,
      focus: selected ? { ...state.focus, ...selected } : state.focus,
      opened: state.opened.includes(next) ? state.opened : [...state.opened, next],
    }))
  }
  function locate(ref) {
    navigate('prototype', { requestId: activeRequestId(kernel), kind: ref.group, id: ref.id,
      path: undefined, file: undefined }, ref.role)
  }
  useLayoutEffect(() => {
    if (!showTrial || !locating) return
    setLocating(null)
    const { target, reason } = prototypeTarget(kernel, actor, locating.focus, locating.role)
    if (target) bridge.current?.locate(target)
    else notify({
      history: t('这条规则属于另一轮。可在理解或 DSL 中查看该轮。', 'This rule belongs to another round. See that round in Understanding or DSL.'),
      unbound: t('当前原型没有这项绑定。', 'This item has no binding in the active prototype.'),
      identity: t('当前试用身份没有这项操作。', 'This operation is unavailable to the current trial identity.'),
    }[reason])
  }, [showTrial, locating])
  function review(e) {
    if (locked || !kernel?.current) return
    const trigger = e.currentTarget
    reviewKernelExport({
      kernel,
      hash: kernel.working.hash,
      tr: t,
      trigger,
      developer,
      renderUnderstanding: renderWorkspaceReview,
      active: () => active.current?.kernel?.session === kernel.session &&
        active.current.kernel.working.hash === kernel.working.hash && !active.current.locked && !active.current.outstanding,
      confirm: async (body) => {
        setDelivery((previous) => ({ ...previous, exporting: true }))
        try {
          return await api(path + '/kernel', { method: 'POST', body })
        } catch (error) {
          throw new Error(issue(error.code, t))
        } finally {
          setDelivery((previous) => ({ revision: previous.revision + 1, exporting: false }))
        }
      },
    })
    dialog.current = document.querySelector('[data-testid="kernel-export-review"]')
    if (outstanding && dialog.current) {
      const section = document.createElement('div')
      section.id = `${panelId}-export-blocker`
      section.className = 'kw-review-blocker'
      section.textContent = issue('UNIMPLEMENTED_CHANGE', t)
      for (const quote of (kernel.unimplemented ?? []).flatMap((entry) => entry.quotes ?? [])) {
        const line = document.createElement('p')
        line.textContent = quote
        section.append(line)
      }
      const review = dialog.current
      review.querySelector('.kernel-export-contents').before(section)
      review.setAttribute('aria-describedby', [section.id, review.getAttribute('aria-describedby')].filter(Boolean).join(' '))
      review.querySelector('[data-testid="kernel-export-confirm"]').disabled = true
    }
  }
  function renderView(name) {
    if (!navigation.opened.includes(name)) return null
    const Panel = panels[name]
    return Panel ? (
      <Panel {...{ model, t, projectId: p.remoteId, focus, navigate }}
        {...(name === 'collaboration' && {
          initialRunId,
          notify,
          visible: developer && view === name,
          flight: p.inFlight?.requestId,
          revision: [p.sync, delivery.revision].join('/'),
          exporting: delivery.exporting,
        })} />
    ) : (
      <KernelInspector {...{ kernel, turns, steps, t, actor, resume, focus, navigate }}
        onShowTrial={(requestId) => {
          navigate('prototype', { requestId })
          document.getElementById(`${panelId}-tab-prototype`)?.focus()
        }}
        flight={p.inFlight?.owner === owner ? p.inFlight : null}
        submitting={!!p.inFlight || loading}
      />
    )
  }
  const message = problem
    ? t('暂时无法载入项目', 'Project unavailable')
    : p.inFlight
      ? t('正在准备原型', 'Preparing prototype')
      : loading
        ? t('正在载入项目', 'Loading project')
        : resume
          ? t('原型页面尚未完成', 'The prototype page is unfinished')
          : card
            ? t('提交回答后生成原型', 'Submit your answers to generate a prototype')
            : t('原型会出现在这里', 'Your prototype will appear here')
  return (
    <>
      <section className="chat-panel">
        {header}
        <KernelConversation
          {...{
            p,
            patch,
            t,
            en,
            model,
            inputRef,
            notify,
            locate,
            actor,
            resume,
            reference,
            referenceStale,
            clearReference,
          }}
        />
        {split}
      </section>
      <main className="stage k-stage">
        <div className={'kw-workspace' + (developer ? ' kw-developer' : '')}>
          <WorkspaceHeader
            {...{
              developer,
              activeGroup,
              id: panelId,
              navigate,
              kernel,
              projectTitle: p.title,
              t,
              expanded,
              expand,
              review,
              locked,
              trial: { actor, kernel, bridge, picking, more, t },
            }}
          />
          <div className={'k-panes' + (kernel?.preview ? ' preview' : '')}>
            <div className="k-trial" hidden={!showTrial}
              id={`${panelId}-panel-prototype`} role={developer ? 'tabpanel' : undefined}
              aria-labelledby={developer ? `${panelId}-tab-prototype` : undefined}
              tabIndex={developer ? 0 : undefined}>
              {kernel?.current ? (
                <>
                  {frameState === 'stalled' && (
                    <div className="k-frame-fallback" role="status">
                      <span>
                        {t(
                          '还在等原型响应，重新载入会保留试用数据。',
                          'Still waiting for the prototype. Reloading keeps trial data.',
                        )}
                      </span>
                      <button type="button" onClick={() => bridge.current?.reloadTrial()}>
                        {t('重新载入试用原型', 'Reload trial prototype')}
                      </button>
                    </div>
                  )}
                  {kernel.preview?.trialConflict && <div className="kw-trial-error" role="status">
                    {kernel.preview.trialConflict === 'PREVIEW_DATA_MISSING'
                      ? t('上一份预览的试填副本已缺失，当前预览已从工作版重建。', 'The saved trial copy is missing. This preview was rebuilt from the working version.')
                      : t('部分试填记录与这一稿不兼容。可以继续试用，或撤回一步恢复上一稿的试填。', 'Some trial entries are incompatible with this draft. Keep trying it or undo the last step to recover the previous trial entries.')}
                  </div>}
                  {kernel.previewError && <div className="kw-trial-error" role="status">
                    {kernel.previewError === 'STALE_BASE'
                      ? t('试用数据已更新，现已打开工作版。', 'Trial data changed. The working version is open.')
                      : t('上一份预览无法恢复，已打开工作版。', 'The previous preview could not be restored. The working version is open.')}
                  </div>}
                  <div
                    ref={root}
                    className="k-frame-host"
                    aria-busy={frameState === 'loading' || frameState === 'stalled'}
                  />
                  {kernel.preview && previewControls && createPortal(<PreviewActions {...{ model, card, t, notify }} />, previewControls)}
                </>
              ) : (
                <div className="stage-inner">
                  <div className="surface">
                    <div className="blank-stage">
                      <AppWindow size={44} weight="duotone" />
                      <b>{message}</b>
                      {problem && (
                        <button className="outline" onClick={model.refresh}>
                          {t('重试', 'Retry')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
            {workspaceGroups.filter((group) => group.id !== 'prototype').map((group) => {
              const hasDetails = group.views.length > 1
              return (
                <section key={group.id} className={hasDetails ? 'kw-group' : 'kw-view'}
                  id={`${panelId}-panel-${group.id}`} hidden={activeGroup !== group.id}
                  role={developer ? 'tabpanel' : undefined}
                  aria-labelledby={developer ? `${panelId}-tab-${group.id}` : undefined}
                  tabIndex={hasDetails ? undefined : 0}>
                  {hasDetails ? (
                    <>
                      <WorkspaceDetailNavigation {...{ group, view, id: panelId, t, navigate }} />
                      {group.views.map((name) => (
                        <div key={name} className="kw-view" id={`${panelId}-view-${name}`}
                          hidden={view !== name} tabIndex={0}>
                          {renderView(name)}
                        </div>
                      ))}
                    </>
                  ) : renderView(group.id)}
                </section>
              )
            })}
          </div>
          {model.trialError && <div className="kw-trial-error" role="alert">{issue(model.trialError, t)}</div>}
          {model.translating && (
            <div role="status" className="k-banner">
              {t('正在补充项目译文…', 'Translating project terms…')}
            </div>
          )}
        </div>
      </main>
    </>
  )
}
