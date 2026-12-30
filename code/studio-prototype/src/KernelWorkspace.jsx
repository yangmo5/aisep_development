import React, { Suspense, lazy, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AppWindow,
  ArrowCounterClockwise,
  Code,
  User,
} from '@phosphor-icons/react'
import { trialPeople } from './trial-people.mjs'
import { KernelConversation } from './KernelConversation.jsx'
import { resolveTurnUnderstandingEntries, selectTrialObservations } from './project-understanding-model.mjs'
import { WorkspaceHeader, WorkspaceRuleReturn } from './KernelNavigation.jsx'
import { buildDecisionTrace, matchCurrentDelivery } from './kernel-developer-evidence.mjs'

// Code-split Developer Mode panels so User Mode stays lean and fast.
const KernelInspector = lazy(() => import('./KernelInspector.jsx').then((m) => ({ default: m.KernelInspector })))
const KernelDsl = lazy(() => import('./KernelRules.jsx').then((m) => ({ default: m.KernelDsl })))
const KernelChanges = lazy(() => import('./KernelRules.jsx').then((m) => ({ default: m.KernelChanges })))
const KernelKnowledge = lazy(() => import('./KernelLibrary.jsx').then((m) => ({ default: m.KernelKnowledge })))
const KernelDelivery = lazy(() => import('./KernelLibrary.jsx').then((m) => ({ default: m.KernelDelivery })))
const KernelCollaboration = lazy(() => import('./KernelCollaboration.jsx').then((m) => ({ default: m.KernelCollaboration })))
const KernelPolicyPanel = lazy(() => import('./KernelPolicyPanel.jsx').then((m) => ({ default: m.KernelPolicyPanel })))
const KernelObservationsLazy = lazy(() => import('./KernelObservations.jsx').then((m) => ({ default: m.KernelObservations })))
const TrialReadbackLazy = lazy(() => import('./KernelObservations.jsx').then((m) => ({ default: m.TrialReadback })))
import { renderCaptureToDataUrl, formatUiElementLabel } from './proto-capture.mjs'
import { contextReferenceStale, makeContextReference, recoverContextView, uiContextReference } from './conversation-reference.mjs'
import { useKernelProject } from './useKernelProject.js'
import { api, assignOpeningDraft, base, blockedChange, currentCard, issue } from './kernel-client.mjs'
import {
  activeRequestId, carryPreviewInputs, groupForView, openWorkspaceView, prototypeTarget,
  returnToRuleView, workspaceGroups, workspaceNavigation, workspaceViews,
} from './kernel-navigation.mjs'
import { observationScope, observationTarget, sameObservationTarget } from './kernel-observations.mjs'
import { renderWorkspaceReview } from './kernel-summary.mjs'
import { trialDrafts } from '../../shared/studio/kernel-drafts.js'
import { mountKernelTrial } from '../../shared/studio/kernel-trial.js'
import { recordLabel } from '../../shared/studio/kernel-understanding.js'
import { reviewKernelExport } from '../../shared/studio/kernel-export.js'
import { relatedRules } from '../../shared/studio/kernel-locate.js'
import '../../shared/studio/kernel-trial.css'
import '../../shared/studio/kernel-export.css'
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
const panels = {
  dsl: KernelDsl, changes: KernelChanges, knowledge: KernelKnowledge, delivery: KernelDelivery,
  collaboration: KernelCollaboration, policy: KernelPolicyPanel,
}

function PreviewActions({ model, card, t, notify }) {
  const { kernel: { preview }, busy, act } = model
  const clears = preview.layoutChanged && preview.preservedRows === undefined
  const diff = preview.diffSummary
  const diffParts = []
  if (diff?.added > 0) diffParts.push(t(`新增 ${diff.added}`, `+${diff.added}`))
  if (diff?.changed > 0) diffParts.push(t(`调整 ${diff.changed}`, `~${diff.changed}`))
  if (diff?.removed > 0) diffParts.push(t(`移除 ${diff.removed}`, `-${diff.removed}`))
  if (diff?.frozenCount > 0) diffParts.push(t(`冻结保护 ${diff.frozenCount}`, `${diff.frozenCount} frozen`))
  async function change(method, fields, message) {
    if (await act(method, fields)) notify(message)
  }
  return (
    <>
      {diffParts.length > 0 && (
        <span className="kw-preview-diff" data-testid="preview-diff-summary" title={t('相对当前版本的规则变化与冻结保护', 'Changes relative to current working version')}>
          {diffParts.join(' · ')}
        </span>
      )}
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
  initialRequestId,
  t,
  en,
  header,
  split,
  expanded,
  expand,
  inputRef,
  notify,
  actions,
  onCanTranslate,
  settings,
  onChangeSettings,
  providers,
  onOpenSettings,
}) {
  const model = useKernelProject(p, patch)
  const { kernel, turns, steps, loading, busy, problem, apply, actor, setActor } = model
  const [references, setReferences] = useState({}),
    [frameState, setFrameState] = useState('idle')
  const [readback, setReadback] = useState(null)
  const [writeState, setWriteState] = useState({ session: null, epoch: 0, lastWriteAt: null })
  const [navigation, setNavigation] = useState(() => {
    const nav = workspaceNavigation(initialView)
    return initialView === 'collaboration' && initialRequestId
      ? openWorkspaceView(nav, 'collaboration', { requestId: initialRequestId })
      : nav
  })
  const [knowledgeVisit, setKnowledgeVisit] = useState(0)
  const [delivery, setDelivery] = useState({ revision: 0, exporting: false })
  const [preferredReleaseId, setPreferredReleaseId] = useState(null)
  const [sourcesSnapshot, setSourcesSnapshot] = useState({ projectId: null, revision: null, releases: [], runningReleases: {} })
  const [traceRuns, setTraceRuns] = useState([])
  const [tracedDecision, setTracedDecision] = useState(null)
  const [understandingTarget, setUnderstandingTarget] = useState(null)
  const [trialObservations, setTrialObservations] = useState([])
  const [locating, setLocating] = useState(null)
  const [previewControls, setPreviewControls] = useState(null)
  const [picking, pick] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [attachments, setAttachments] = useState({})
  const panelId = useId()
  const backButton = useRef()
  const returnFocus = useRef(new Map())
  const developerRound = useRef(null)
  const nextFocus = useRef()
  const more = useRef()
  const trRef = useRef(t)
  trRef.current = t
  const actorNamesRef = useRef(new Map())
  const stallTimer = useRef()
  const showTrialRef = useRef(true)
  const overviewReturnFocus = useRef(null)
  const observationEpoch = useRef(0)
  const observationSequence = useRef(0)
  const root = useRef(),
    bridge = useRef(),
    active = useRef(),
    lastKernel = useRef(),
    dialog = useRef()
  const path = base(p.remoteId)
  const card = currentCard(turns, kernel)
  const clarifying = !!card && !kernel?.current
  const owner = actor || 'start'
  const resume = loading || problem ? null : recoverContextView(kernel, turns, p, actor, p.remoteId)
  const outstanding = blockedChange(kernel, turns)
  const locked = kernel?.preview
    ? t('请先采用或放弃预览', 'Adopt or discard the preview first')
    : card
      ? t('请先回答问题', 'Answer the open questions first')
      : busy || p.error || kernel?.canResumeView
        ? t('请先完成当前操作', 'Finish the current operation first')
        : ''
  const view = developer ? navigation.view ?? (clarifying ? 'understanding' : 'prototype') : 'prototype'
  const activeGroup = groupForView(view)
  const focus = navigation.focuses[view] ?? {}
  const dslFocus = navigation.focuses.dsl
  const showTrial = view === 'prototype'
  showTrialRef.current = showTrial
  useLayoutEffect(() => {
    if (developer && clarifying && !navigation.view) {
      setNavigation((state) => state.view ? state : openWorkspaceView(state, 'understanding'))
    }
  }, [developer, clarifying, navigation.view])
  useLayoutEffect(() => {
    if (!developer || !nextFocus.current) return
    const target = nextFocus.current
    nextFocus.current = null
    if (target === 'back') backButton.current?.focus()
    else {
      const prior = target === 'origin' && returnFocus.current.get(view)
      if (prior?.isConnected) prior.focus()
      if (!prior || document.activeElement !== prior) {
        const panel = activeGroup === 'dsl' ? `view-${view}` : `panel-${view}`
        document.getElementById(`${panelId}-${panel}`)?.focus()
      }
    }
  }, [navigation, developer, view, activeGroup, panelId])
  useEffect(() => {
    if (!showTrial) {
      window.clearTimeout(stallTimer.current)
      setFrameState((current) => current === 'stalled' ? 'loading' : current)
      if (picking) bridge.current?.setPicking(false)
    }
  }, [showTrial, picking])
  useEffect(() => () => dialog.current?.remove(), [])
  useLayoutEffect(() => {
    active.current = { kernel, locked, outstanding }
  }, [kernel, locked, outstanding])
  useEffect(() => {
    setUnderstandingTarget(null)
    setReferences({})
    developerRound.current = null
  }, [p.id])
  useEffect(() => {
    if (developer) setUnderstandingTarget(null)
  }, [developer])
  const liveBlueprintSpec = kernel?.preview ?? kernel?.current ?? null
  const understandingEntries = useMemo(
    () => resolveTurnUnderstandingEntries({ turns, kernel, zh: !en }),
    [turns, kernel, en],
  )
  const activeUnderstandingEntry = useMemo(() => {
    if (developer || !understandingTarget) return null
    if (understandingTarget.mode === 'current') {
      return understandingEntries.find((entry) => entry.isCurrent) ?? understandingEntries.at(-1) ?? null
    }
    if (understandingTarget.key) {
      const exact = understandingEntries.find((entry) => entry.key === understandingTarget.key)
      if (exact) return exact
    }
    if (understandingTarget.requestId) {
      const byReq = understandingEntries.find((entry) => entry.requestId === understandingTarget.requestId)
      if (byReq) return byReq
    }
    return understandingEntries.find((entry) => entry.isCurrent) ?? understandingEntries.at(-1) ?? null
  }, [developer, understandingTarget, understandingEntries])
  const activeBlueprintPayload = useMemo(() => {
    if (!activeUnderstandingEntry) return null
    return {
      entryKey: activeUnderstandingEntry.key,
      requestId: activeUnderstandingEntry.requestId,
      spec: activeUnderstandingEntry.spec,
      previous: activeUnderstandingEntry.previous,
      isPreview: activeUnderstandingEntry.isPreview,
      isHistory: activeUnderstandingEntry.isHistory,
      isCurrent: activeUnderstandingEntry.isCurrent,
      turnUnderstanding: activeUnderstandingEntry.turnUnderstanding,
      userDecisions: activeUnderstandingEntry.userDecisions,
    }
  }, [activeUnderstandingEntry])
  function handleOpenBlueprint(payload) {
    if (!developer) {
      if (!understandingTarget) {
        overviewReturnFocus.current = {
          element: document.activeElement,
          testId: payload?.isCurrent ? 'understanding-pill-current' : (payload?.testId ?? null),
          requestId: payload?.requestId ?? null,
        }
      }
      if (!payload || payload.isCurrent) {
        setUnderstandingTarget({ mode: 'current', key: payload?.entryKey ?? null, requestId: payload?.requestId ?? null })
      } else {
        setUnderstandingTarget({ mode: 'turn', key: payload.entryKey ?? payload.requestId ?? null, requestId: payload.requestId ?? null })
      }
    } else {
      navigate('dsl', { requestId: payload?.requestId ?? payload?.spec?.request })
    }
  }
  function handleSelectUnderstandingEntry(entry) {
    if (!entry) return
    if (entry.isCurrent) {
      setUnderstandingTarget({ mode: 'current', key: entry.key, requestId: entry.requestId })
    } else {
      setUnderstandingTarget({ mode: 'turn', key: entry.key, requestId: entry.requestId })
    }
  }
  function handleCloseBlueprint() {
    setUnderstandingTarget(null)
    const prior = overviewReturnFocus.current
    overviewReturnFocus.current = null
    requestAnimationFrame(() => {
      if (prior?.element?.isConnected && typeof prior.element.focus === 'function') {
        prior.element.focus({ preventScroll: true })
        return
      }
      const selector = prior?.testId
        ? `[data-testid="${prior.testId}"] button.kup-bar`
        : prior?.requestId
          ? `[data-request-id="${prior.requestId}"] button.kup-bar`
          : '[data-testid="understanding-pill-current"] button.kup-bar'
      document.querySelector(selector)?.focus({ preventScroll: true })
    })
  }
  function handleCiteFromBlueprint(item) {
    if (!item?.quote || !item.source) return
    const contextReference = makeContextReference({ projectId:p.remoteId, kernel, actor, kind:'blueprint',
      source:item.source, target:{ kind:item.targetKind, id:item.targetId } })
    if (!contextReference) return
    const removed = item.source.kind === 'history' && !(liveBlueprintSpec?.contract?.commands ?? []).some(command => command.id === item.targetId)
    const quote = removed ? `${item.quote} · ${t('当前已移除', 'removed from current version')}` : item.quote
    setReferences((items) => ({ ...items, [actor]: { ...item, quote, projectId:p.remoteId, contextReference } }))
    setUnderstandingTarget(null)
    overviewReturnFocus.current = null
    notify?.(t(`已引用「${item.quote}」到对话框，直接输入修改需求即可。`, `Cited "${item.quote}" in chat.`))
    setTimeout(() => inputRef?.current?.focus?.(), 20)
  }
  async function handleRevokeDefaultFromOverview(id) {
    if (!model.revokeDefault || busy) return
    handleCloseBlueprint()
    const result = await model.revokeDefault(id, owner)
    if (result?.ok) notify?.(t('已提出关闭请求，请核对预览后决定是否采用。', 'Close requested. Review the preview before applying it.'))
    else if (result?.turn?.status === 'blocked') {
      notify?.(t('未能关闭该默认规则，请查看对话中的原因。', 'Could not disable this default. See the conversation for details.'))
    }
  }
  const canTranslate = !!kernel?.current && !kernel.preview && !busy
  useEffect(() => {
    onCanTranslate?.(canTranslate)
    return () => onCanTranslate?.(false)
  }, [canTranslate, onCanTranslate])
  useImperativeHandle(actions, () => ({
    project: p.id,
    canTranslate,
    translate: model.translate,
  }))
  useLayoutEffect(() => {
    const map = actorNamesRef.current
    map.clear()
    for (const { id, name } of trialPeople(kernel, !en)) map.set(id, name)
  }, [kernel, en])
  useLayoutEffect(() => {
    const el = root.current
    if (!el || !kernel?.current) return
    const firstIdentity = !lastKernel.current || lastKernel.current.project !== p.remoteId
    if (!firstIdentity) continueTrialDrafts(p.remoteId, lastKernel.current.kernel, kernel)
    lastKernel.current = { project: p.remoteId, kernel }
    if (firstIdentity) {
      const params = new URLSearchParams(location.search)
      const requestedActor = params.get('trialWindow') === '1' && params.get('trialActor')
      const storageKey = `aisep.kernel.actor.${p.remoteId}`
      if (requestedActor && kernel.actors.some(({ id }) => id === requestedActor) && !sessionStorage.getItem(storageKey)) {
        sessionStorage.setItem(storageKey, requestedActor)
      }
    }
    const translate = (zhText, enText) => trRef.current(zhText, enText)
    let host
    setFrameState('idle')
    const onFrameState = (next) => {
      window.clearTimeout(stallTimer.current)
      setFrameState(next)
      if (next === 'loading' && showTrialRef.current) {
        stallTimer.current = window.setTimeout(() => {
          if (showTrialRef.current) setFrameState('stalled')
        }, 4000)
      }
    }
    const request = async (url, options) => {
      const requestScope = observationScope(p.remoteId, active.current?.kernel)
      const epochAtRequest = observationEpoch.current
      const sequence = ++observationSequence.current
      try {
        const result = await api(url, options)
        // A trial write can invalidate the server's saved selection and any
        // prior same-record baseline across all actors in this session.
        if (options.body.method === 'command' && result.status === 'ok') {
          observationEpoch.current += 1
          setTrialObservations([])
          const { actor: owner } = options.body
          const writeSession = active.current?.kernel?.session ?? kernel.session
          setWriteState((prev) => ({
            session: writeSession,
            epoch: prev.session === writeSession ? prev.epoch + 1 : 1,
            lastWriteAt: new Date().toISOString(),
          }))
          setReferences((items) => items[owner] ? { ...items, [owner]: { ...items[owner], stale: true } } : items)
          if (active.current?.kernel?.resumeInput?.reference) model.refresh()
        }
        if (options.body.method === 'query' && result.status === 'ok' && Array.isArray(result.rows) &&
            requestScope && epochAtRequest === observationEpoch.current &&
            requestScope === observationScope(p.remoteId, active.current?.kernel)) {
          const activeSpec = active.current?.kernel?.preview ?? active.current?.kernel?.current
          const query = activeSpec?.contract?.queries?.find((entry) => entry.id === options.body.id)
          if (query && options.body.actor) {
            const fields = new Set([...(query.fields ?? []), '_id'])
            const rows = result.rows.slice(0, 20).map((row) => Object.fromEntries(
              Object.entries(row).filter(([key, value]) => fields.has(key) &&
                (value === null || ['string', 'number', 'boolean'].includes(typeof value))),
            ))
            const observation = { scope: requestScope, actor: options.body.actor, query: query.id, rows, sequence }
            setTrialObservations((items) => {
              const existing = items.find((item) => item.scope === requestScope && item.actor === observation.actor && item.query === query.id)
              if (existing && existing.sequence > sequence) return items
              return [...items.filter((item) => item !== existing), observation].sort((a, b) => a.sequence - b.sequence).slice(-24)
            })
          }
        }
        return result
      } catch (error) {
        throw Object.assign(new Error(issue(error.code, translate)), { code: error.code })
      }
    }
    host = mountKernelTrial({
      root: el,
      kernel,
      base: path,
      tr: translate,
      api: request,
      project: p.remoteId,
      actorNames: actorNamesRef.current,
      refresh: apply,
      deferFrame: true,
      onFrameState,
      onPicking: pick,
      onResetClose: () => more.current?.focus(),
      onReference() {
        if (!host) return
        let next = host.reference()
        if (!next) return
        const attachUiContext = next.kind === 'ui' ? next.uiElement : (next.uiElement?.dslTarget ? next.uiElement : null)
        next = { ...next, projectId:p.remoteId,
          ...(attachUiContext && { contextReference:uiContextReference(p.remoteId, kernel, next.actor, attachUiContext) }) }
        setReferences((items) => ({ ...items, [next.actor]: next }))
        if (next.uiElement?.rect?.width >= 4 && next.uiElement?.rect?.height >= 4 && typeof host.capture === 'function') {
          const targetEl = next.uiElement
          const targetActor = next.actor
          host.capture(targetEl.rect)
            .then((payload) => (payload && !payload.error ? renderCaptureToDataUrl(payload, { scale: 1, maxWidth: 420 }) : null))
            .then((rendered) => {
              if (!rendered?.dataUrl) return
              setReferences((items) => {
                const cur = items[targetActor]
                if (!cur || cur.uiElement !== targetEl) return items
                return { ...items, [targetActor]: { ...cur, previewDataUrl: rendered.dataUrl } }
              })
            })
            .catch(() => {})
        }
        if (next.kind === 'ui') {
          inputRef.current?.focus()
          return
        }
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
        setNavigation((state) => {
          const requestId = activeRequestId(active.current?.kernel)
          const chosen = state.focuses.understanding?.requestId
          if (chosen && chosen !== requestId) return state
          return { ...state, focuses: { ...state.focuses, understanding: {
            requestId, kind: 'entities', id: next.entity,
          } } }
        })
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
      window.clearTimeout(stallTimer.current)
      identity.removeEventListener('change', syncActor)
      host.destroy()
      bridge.current = null
    }
  }, [kernel?.session, kernel?.formDraftScope, kernel?.preview?.request, !!kernel?.current, path])
  useLayoutEffect(() => {
    if (showTrial) bridge.current?.showTrial()
  }, [kernel?.session, kernel?.formDraftScope, kernel?.preview?.request, !!kernel?.current, path, showTrial])
  useEffect(() => {
    if (!kernel?.current) return
    bridge.current?.refreshLabels?.((kernel.preview || kernel.current).labels)
    const el = root.current
    if (!el) return
    const frameEl = el.querySelector('iframe[data-kernel-frame]')
    if (frameEl) frameEl.title = t('试用原型', 'Trial prototype')
    const resetPrompt = el.querySelector('.kernel-host > .kernel-actions')
    if (resetPrompt) {
      const span = resetPrompt.querySelector(':scope > span')
      const cancel = resetPrompt.querySelector('[data-testid="kernel-cancel"]')
      const confirm = resetPrompt.querySelector('[data-testid="kernel-confirm-reset"]')
      if (span) span.textContent = t('清空所有身份的试用记录？业务版本会保留。', 'Clear trial data for everyone? Versions will be kept.')
      if (cancel) cancel.textContent = t('取消', 'Cancel')
      if (confirm) confirm.textContent = t('确认重置', 'Confirm reset')
    }
    const impact = el.querySelector('.kernel-impact')
    if (impact && kernel.preview) {
      const { layoutChanged, clearedRows, preservedRows, presentationOnly } = kernel.preview
      const clears = layoutChanged && preservedRows === undefined
      const heading = impact.querySelector(':scope > strong')
      const note = impact.querySelector(':scope > small')
      if (heading) heading.textContent = presentationOnly
        ? t(`界面预览 · 业务仍为 V${kernel.current.number}`, `Design preview · Business rules stay at V${kernel.current.number}`)
        : preservedRows !== undefined ? t(`预览 · 保留 ${preservedRows} 条试用记录`, `Preview · Keep ${preservedRows} trial records`)
        : clears ? t(`结构变化，采用后将清空 ${clearedRows} 条试用记录。`, `Layout changed. Adopting clears ${clearedRows} trial records.`)
        : t(`预览 · 保留 V${kernel.current.number} 的试用记录`, `Preview · Keep records from V${kernel.current.number}`)
      if (note) note.textContent = t('预览中的试填不会带回工作版。', 'Preview entries stay in this copy.')
    }
  }, [kernel, en, t])
  const selectedItem = references[actor]
  const selected = selectedItem?.projectId && selectedItem.projectId !== p.remoteId
    ? null : selectedItem
  const restored = !card && (resume?.reference
    ? { ...resume.reference, ...(resume.contextReference && { contextReference:resume.contextReference }) }
    : resume?.contextReference && { kind:resume.contextReference.kind, quote:resume.contextReference.quote, contextReference:resume.contextReference })
  const rawReference = selected ?? (restored &&
    (!restored.binding || restored.binding !== p.drafts[owner]?.removedBinding) &&
    (!restored.contextReference || restored.contextReference.id !== p.drafts[owner]?.removedContextReferenceId) ? restored : null)
  const activeLabels = (kernel?.preview ?? kernel?.current)?.labels
  const reference = useMemo(() => {
    if (!rawReference) return null
    if (rawReference.kind === 'blueprint') return rawReference
    if (rawReference.kind === 'ui') {
      const quote = formatUiElementLabel(rawReference.uiElement, !en) || rawReference.quote
      return quote === rawReference.quote ? rawReference : { ...rawReference, quote }
    }
    const baseQuote = recordLabel(rawReference, !en, activeLabels) || rawReference.quote
    const uiQuote = rawReference.uiElement ? formatUiElementLabel(rawReference.uiElement, !en) : ''
    const quote = uiQuote ? `${baseQuote} · ${uiQuote}` : baseQuote
    return quote === rawReference.quote ? rawReference : { ...rawReference, quote }
  }, [rawReference, en, activeLabels])
  const referenceStale = !!reference && (((reference.kind === 'ui' || reference.kind === 'blueprint' || (reference.uiElement && !reference.binding)) && !reference.contextReference) ||
    contextReferenceStale(reference.contextReference, p.remoteId, kernel, actor) ||
    (reference.kind !== 'ui' && reference.kind !== 'blueprint' && (reference.session !== kernel?.session || reference.stale)) ||
    (p.error === 'STALE_REFERENCE' && (p.failed?.binding && p.failed.binding === reference.binding ||
      p.failed?.contextReferenceId && p.failed.contextReferenceId === reference.contextReference?.id)))
  const writeEpoch = writeState.session === kernel?.session ? writeState.epoch : 0
  const lastWriteAt = writeState.session === kernel?.session ? writeState.lastWriteAt : null
  const trialRequestId = activeRequestId(kernel)
  const matchedReadback = developer && trialRequestId && readback && readback.actor === actor &&
    readback.scope === observationScope(p.remoteId, kernel) && !!reference?.binding && readback.binding === reference.binding &&
    sameObservationTarget(readback.target, observationTarget(kernel, actor, reference))
    ? readback : null
  const trialReadback = matchedReadback ? <Suspense fallback={null}><TrialReadbackLazy readback={matchedReadback} {...{ kernel, t }} /></Suspense> : null
  useEffect(() => {
    if (!kernel?.session || !selected || selected.kind === 'ui' || selected.kind === 'blueprint' || selected.stale || selected.session === kernel.session) return
    const abort = new AbortController()
    const { entity, id, binding, read } = selected
    api(path + '/kernel', { method: 'POST', signal: abort.signal,
      body: { method: 'select', session: kernel.session, actor, entity, id, ...(read && { read }) } })
      .then((bound) => {
        if (abort.signal.aborted || bound.binding !== binding) return
        setReferences((items) => items[actor] === selected
          ? { ...items, [actor]: {
              ...selected,
              session: kernel.session,
              ...(Number.isSafeInteger(bound.revision) && { revision: bound.revision }),
              ...(Number.isSafeInteger(bound.rev) && { rev: bound.rev }),
            } } : items)
      }).catch(() => {})
    return () => abort.abort()
  }, [actor, kernel?.session, path, selected])
  function clearReference() {
    setReferences((items) => ({ ...items, [actor]: null }))
  }
  const actorAttachments = attachments[actor] ?? []
  useEffect(() => {
    const anyPending = Object.values(attachments).some((list) => Array.isArray(list) && list.length > 0)
    if (Boolean(p.hasDraftAttachments) !== anyPending) {
      patch(p.id, { hasDraftAttachments: anyPending })
    }
  }, [attachments, p.id, p.hasDraftAttachments, patch])
  function addAttachments(nextItems, targetActor = actor) {
    if (!Array.isArray(nextItems) || !nextItems.length) return
    setAttachments((items) => ({
      ...items,
      [targetActor]: [...(items[targetActor] ?? []), ...nextItems].slice(0, 5),
    }))
  }
  function removeAttachment(id) {
    setAttachments((items) => ({
      ...items,
      [actor]: (items[actor] ?? []).filter((shot) => shot.id !== id),
    }))
  }
  function clearAttachments(targetActor = actor) {
    setAttachments((items) => ({ ...items, [targetActor]: [] }))
  }
  function restoreAttachments(targetActor, list) {
    if (!Array.isArray(list) || !list.length) return
    setAttachments((items) => ({ ...items, [targetActor]: [...list, ...(items[targetActor] ?? [])].slice(0, 5) }))
  }
  async function handleCapture() {
    if (capturing || !bridge.current?.capture) return
    setCapturing(true)
    const targetActor = actor
    try {
      const payload = await bridge.current.capture()
      if (!payload || payload.error) {
        notify(t('截图未能生成，请重试。', 'Could not capture screenshot. Try again.'))
        return
      }
      const rendered = await renderCaptureToDataUrl(payload)
      const shot = {
        id: crypto.randomUUID(),
        kind: 'image',
        name: `prototype-capture.${rendered.format === 'svg' ? 'png' : rendered.format}`,
        mimeType: rendered.format === 'svg' ? 'image/svg+xml' : 'image/png',
        dataUrl: rendered.dataUrl,
        format: rendered.format,
        width: rendered.width,
        height: rendered.height,
        label: t(`原型截图 · ${rendered.width}×${rendered.height}`, `Prototype · ${rendered.width}×${rendered.height}`),
        createdAt: Date.now(),
      }
      addAttachments([shot], targetActor)
      notify(t('已将当前原型截图添加到对话输入框', 'Prototype screenshot added to chat'))
      inputRef.current?.focus()
    } catch {
      notify(t('截图未能生成，请重试。', 'Could not capture screenshot. Try again.'))
    } finally {
      setCapturing(false)
    }
  }
  useEffect(() => {
    const rules = reference && reference.kind !== 'ui' && reference.kind !== 'blueprint' && !referenceStale ? relatedRules(kernel, actor, reference.entity) : []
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
  function choose(next) {
    // Before the first version exists, the specification tab needs to return
    // to the open clarification instead of an empty contract view.
    if (next === 'dsl' && clarifying) {
      setNavigation((state) => openWorkspaceView(state, 'understanding'))
      return
    }
    if (activeGroup === 'collaboration' && developerRound.current && (next === 'dsl' || next === 'delivery')) {
      const { requestId, roundStatus, baseRevision, baseHash } = developerRound.current
      const versions = [...(kernel?.history ?? []), kernel?.current, kernel?.preview].filter(Boolean)
      const hasSnapshot = versions.some((spec) => spec.request === requestId || spec.appearances?.includes(requestId))
      const target = next === 'dsl' && !hasSnapshot && turns.some((turn) => turn.requestId === requestId) ? 'understanding' : next
      setNavigation((state) => openWorkspaceView(state, target, {
        requestId: next === 'delivery' && !hasSnapshot ? undefined : requestId,
        roundStatus, baseRevision, baseHash, kind: undefined, id: undefined, path: undefined, file: undefined,
      }))
      return
    }
    if (next === 'collaboration' && activeGroup === 'dsl') {
      setNavigation((state) => openWorkspaceView(state, next, { requestId: focus.requestId || undefined }))
      return
    }
    setNavigation((state) => openWorkspaceView(state, next))
  }
  function navigate(next, selected, role) {
    if (!workspaceViews.includes(next)) return
    const open = next === 'prototype' && selected?.kind && selected?.id
    const target = open && { ...focus, ...selected }
    if (target?.requestId && target.requestId !== activeRequestId(kernel)) {
      notify(t('这条规则属于另一轮。可在理解或 DSL 中查看该轮。', 'This rule belongs to another round. See that round in Understanding or DSL.'))
      return
    }
    if (open) setLocating({ focus: target, role })
    if (!developer && next === 'prototype') return
    if (next !== view) {
      if (activeGroup === 'dsl') returnFocus.current.set(view, document.activeElement)
      if (groupForView(next) === 'dsl' && next !== 'dsl') nextFocus.current = 'back'
      else if (!open) nextFocus.current = 'panel'
    }
    if (next === 'knowledge' && selected?.requestId && selected.requestId === navigation.focuses.knowledge?.requestId) {
      // Reopen the cited round even if the library was left on another round or the practice catalog.
      setKnowledgeVisit((visit) => visit + 1)
    }
    setNavigation((state) => openWorkspaceView(state, next, selected))
  }
  function backToRuleView() {
    nextFocus.current = 'origin'
    setNavigation(returnToRuleView)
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
  const currentAppearanceKey = kernel?.current?.appearances?.at(-1) ?? ''
  const currentPageKey = kernel?.current?.pageHash ?? ''
  useEffect(() => {
    setTracedDecision(null)
    setPreferredReleaseId(null)
    setTraceRuns([])
  }, [p.remoteId])
  useEffect(() => {
    setPreferredReleaseId(null)
  }, [kernel?.current?.number, kernel?.working?.hash, currentAppearanceKey, currentPageKey])
  useEffect(() => {
    if (!p.remoteId || !kernel?.current) {
      setSourcesSnapshot({ projectId: p.remoteId ?? null, revision: null, releases: [], runningReleases: {} })
      return
    }
    const controller = new AbortController()
    setSourcesSnapshot({ projectId: p.remoteId, revision: null, releases: [], runningReleases: {} })
    api(path + '/kernel?view=sources', { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return
        setSourcesSnapshot({
          projectId: p.remoteId,
          revision: res?.revision ?? null,
          releases: Array.isArray(res?.releases) ? res.releases : [],
          runningReleases: res?.runningReleases && typeof res.runningReleases === 'object' ? res.runningReleases : {},
        })
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSourcesSnapshot({ projectId: p.remoteId, revision: null, releases: [], runningReleases: {} })
        }
      })
    return () => controller.abort()
  }, [p.remoteId, kernel?.current?.number, kernel?.working?.hash, currentAppearanceKey, currentPageKey, delivery.revision])
  useEffect(() => {
    if (!p.remoteId || !developer || !tracedDecision) return
    const controller = new AbortController()
    api(path + '/conversation?orchestration=1', { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) setTraceRuns(Array.isArray(res?.runs) ? res.runs : [])
      })
      .catch(() => {
        if (!controller.signal.aborted) setTraceRuns([])
      })
    return () => controller.abort()
  }, [p.remoteId, p.sync, delivery.revision, developer, tracedDecision])
  const currentDeliveryState = useMemo(() => {
    if (sourcesSnapshot.projectId !== p.remoteId || kernel?.preview) {
      return { packaged: null, running: null, accepted: false, exactReleases: [] }
    }
    return matchCurrentDelivery(
      sourcesSnapshot.releases,
      sourcesSnapshot.revision,
      sourcesSnapshot.runningReleases,
      preferredReleaseId,
    )
  }, [sourcesSnapshot, p.remoteId, kernel?.preview, preferredReleaseId])
  function review(e) {
    if (locked || !kernel?.current) return
    const trigger = e.currentTarget
    reviewKernelExport({
      kernel,
      hash: kernel.working.hash,
      tr: t,
      trigger,
      developer,
      harnesses: providers?.harnesses || [],
      renderUnderstanding: renderWorkspaceReview,
      blockedMessage: outstanding ? issue('UNIMPLEMENTED_CHANGE', t) : '',
      blockedQuotes: outstanding ? (kernel.unimplemented ?? []).flatMap((entry) => entry.quotes ?? []) : [],
      requestReview: (body) => api(path + '/kernel', { method: 'POST', body }),
      deliveryAction: async (body) => {
        const res = await api(path + '/delivery', { method: 'POST', body })
        if (body?.action === 'start' && body?.releaseId) setPreferredReleaseId(body.releaseId)
        if (body?.action === 'stop' && body?.releaseId && preferredReleaseId === body.releaseId) setPreferredReleaseId(null)
        setDelivery((previous) => ({ ...previous, revision: previous.revision + 1 }))
        return res
      },
      onAppStarted: (rt) => {
        if (rt?.releaseId) setPreferredReleaseId(rt.releaseId)
        setDelivery((previous) => ({ ...previous, revision: previous.revision + 1 }))
      },
      onExcludeDefault: model.revokeDefault ? async (defaultId) => {
        const result = await model.revokeDefault(defaultId, owner)
        if (result?.ok) notify?.(t('已提出排除请求，请在右侧预览确认后采用，再重新打开审阅。', 'Exclusion requested. Review and adopt the preview, then reopen export review.'))
        else if (result?.turn?.status === 'blocked') {
          notify?.(t('未能排除该项默认规则，请查看对话中的原因。', 'Could not exclude this default. See the conversation for details.'))
        }
      } : undefined,
      active: () => active.current?.kernel?.session === kernel.session &&
        active.current.kernel.current?.number === kernel.current.number &&
        active.current.kernel.working.hash === kernel.working.hash && !active.current.locked && !active.current.outstanding,
      confirm: async (body) => {
        setDelivery((previous) => ({ ...previous, exporting: true }))
        try {
          return await api(path + '/kernel', { method: 'POST', body })
        } catch (error) {
          throw Object.assign(new Error(issue(error.code, t)), { code: error.code })
        } finally {
          setDelivery((previous) => ({ revision: previous.revision + 1, exporting: false }))
        }
      },
    })
    dialog.current = document.querySelector('[data-testid="kernel-export-review"]')
  }
  function renderView(name) {
    if (!navigation.opened.includes(name)) return null
    const focus = navigation.focuses[name] ?? {}
    const Panel = panels[name]
    const fallback = <p className="kw-lazy-fallback" role="status">{t('正在加载视图…', 'Loading view…')}</p>
    return (
      <Suspense fallback={fallback}>
        {Panel ? (
          <Panel key={name === 'knowledge' ? knowledgeVisit : name} {...{ model, t, projectId: p.remoteId, focus, navigate, notify }}
            {...(name === 'dsl' && { onTraceDecision: setTracedDecision, tracedDecision })}
            {...(name === 'delivery' && {
              onDeliveryChange: (releaseId, actionKind) => {
                if (actionKind === 'start' && releaseId) setPreferredReleaseId(releaseId)
                if (actionKind === 'stop' && releaseId) setPreferredReleaseId((cur) => cur === releaseId ? null : cur)
                setDelivery((previous) => ({ ...previous, revision: previous.revision + 1 }))
              },
            })}
            {...(name === 'collaboration' && {
              initialRunId,
              notify,
                onRoundChange: (requestId, details) => { developerRound.current = requestId ? { requestId, ...details } : null },
              visible: developer && view === name,
              flight: p.inFlight?.requestId,
              revision: [p.sync, delivery.revision].join('/'),
              exporting: delivery.exporting,
            })} />
        ) : (
          <>
            <KernelInspector {...{ kernel, turns, steps, t, actor, resume, focus, navigate }}
              trialReadback={!focus.requestId || focus.requestId === trialRequestId ? trialReadback : null}
              trialObservation={!focus.requestId || focus.requestId === trialRequestId ? matchedReadback : null}
              onShowTrial={(requestId) => {
                navigate('prototype', { requestId })
                nextFocus.current = null
                document.getElementById(`${panelId}-tab-prototype`)?.focus()
              }}
              flight={p.inFlight?.owner === owner ? p.inFlight : null}
              submitting={!!p.inFlight || loading}
            />
            {!loading && !turns.length && !kernel?.current && !p.inFlight && !resume && (
              <button type="button" className="kw-library-entry kw-detail-link" onClick={() => navigate('knowledge')}>
                {t('知识库', 'Knowledge library')}
              </button>
            )}
          </>
        )}
      </Suspense>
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
            developer,
            inputRef,
            notify,
            locate,
            actor,
            resume,
            reference,
            referenceStale,
            validateReference: (item) => bridge.current?.validatePickedElement(item?.uiElement?.pickToken),
            clearReference,
            attachments: actorAttachments,
            addAttachments,
            removeAttachment,
            clearAttachments,
            restoreAttachments,
            settings,
            onChangeSettings,
            providers,
            onOpenSettings,
            understandingEntries,
            activeBlueprintPayload,
            liveBlueprintSpec,
            understandingObservations: activeBlueprintPayload
              ? selectTrialObservations({
                observations: trialObservations,
                scope: observationScope(p.remoteId, kernel),
                actor,
                isHistory: activeBlueprintPayload.isHistory || activeBlueprintPayload.spec?.request !== liveBlueprintSpec?.request,
              })
              : [],
            onOpenBlueprint: developer ? undefined : handleOpenBlueprint,
            onCloseBlueprint: handleCloseBlueprint,
            onSelectUnderstandingEntry: handleSelectUnderstandingEntry,
            onCiteFromBlueprint: handleCiteFromBlueprint,
            onRevokeDefaultFromOverview: model.revokeDefault ? handleRevokeDefaultFromOverview : undefined,
          }}
        />
        {split}
      </section>
      <main className="stage k-stage">
        <div className={'kw-workspace' + (developer ? ' kw-developer' : ' kw-user-canvas')}>
          <WorkspaceHeader
            {...{
              developer,
              activeGroup,
              activeView: view,
              id: panelId,
              choose,
              kernel,
              clarifying,
              t,
              expanded,
              expand,
              review,
              locked,
              deliveryState: currentDeliveryState,
              preferredReleaseId,
              projectId: p.remoteId, deliveryRevision: delivery.revision,
              trial: { actor, kernel, bridge, picking, more, frameState, capturing, onCapture: handleCapture,
                onOpenTrialWindow: () => {
                  const url = new URL(location.pathname, location.origin)
                  url.searchParams.set('project', p.remoteId)
                  url.searchParams.set('trialWindow', '1')
                  if (actor) url.searchParams.set('trialActor', actor)
                  window.open(url.href, '_blank', 'noopener,noreferrer')
                }, t },
            }}
          />
          {developer && tracedDecision && (() => {
            const activeSpec = kernel?.preview ?? kernel?.current
            const traceRevision = sourcesSnapshot.projectId === p.remoteId
              ? (kernel?.preview ? { ...(sourcesSnapshot.revision ?? {}), state: 'preview' } : sourcesSnapshot.revision)
              : null
            const trace = buildDecisionTrace({
              decision: tracedDecision,
              spec: activeSpec,
              revision: traceRevision,
              runs: traceRuns,
              releases: sourcesSnapshot.projectId === p.remoteId ? sourcesSnapshot.releases : [],
              runningReleases: sourcesSnapshot.projectId === p.remoteId ? sourcesSnapshot.runningReleases : {},
              turns,
            })
            if (!trace) return null
            const firstRef = trace.specRefs.find((item) => item.present && ['commands', 'queries'].includes(item.group))
            const reqId = trace.decision.requestId || activeRequestId(kernel)
            const execText = trace.execution.status === 'unrecorded'
              ? t('执行未记录', 'Execution unrecorded')
              : trace.execution.status === 'incomplete'
                ? t(`执行未完成（缺 ${trace.execution.incompleteCount} 项产物）`, `Execution incomplete (${trace.execution.incompleteCount} missing)`)
                : t(`执行 ${trace.execution.status}`, `Execution ${trace.execution.status}`)
            const deliveryText = trace.delivery.status === 'not_exported'
              ? t('尚未导出匹配包', 'No matching package')
              : trace.delivery.status === 'incomplete'
                ? t(`交付未完成 · ${trace.delivery.releaseId}`, `Delivery incomplete · ${trace.delivery.releaseId}`)
                : trace.delivery.runningUrl
                  ? t(`已导出且运行中 · ${trace.delivery.releaseId}`, `Exported & running · ${trace.delivery.releaseId}`)
                  : t(`已导出 · ${trace.delivery.releaseId}`, `Exported · ${trace.delivery.releaseId}`)
            return (
              <div className="kw-decision-trace" data-testid="developer-decision-trace" role="region" aria-label={t('决定追踪', 'Decision trace')}>
                <div className="kw-decision-trace-meta">
                  <strong>{trace.decision.label}</strong>
                  <span className="kw-trace-pill" data-status={trace.provenance.status}>
                    {trace.provenance.status === 'unknown' ? t('来源未知', 'Source unknown') : t('来源已追溯', 'Source traced')}
                  </span>
                  <span className="kw-trace-info">
                    {trace.specRefs.length
                      ? trace.specRefs.map((r) => r.present ? r.ref : `${r.ref} (${t('缺失', 'missing')})`).join(', ')
                      : t('无规则关联', 'No rule refs')}
                    {' · '}
                    {trace.prototypeBindings.length
                      ? t(`原型绑定 ${trace.prototypeBindings.length} 处`, `${trace.prototypeBindings.length} prototype bindings`)
                      : t('无原型绑定', 'No prototype bindings')}
                    {' · '}{execText}
                    {' · '}<span data-testid="trace-delivery-status" data-release-id={trace.delivery.releaseId || ''}>{deliveryText}</span>
                  </span>
                </div>
                <div className="kw-decision-trace-actions">
                  <button type="button" onClick={() => navigate('dsl', { requestId: reqId, kind: firstRef?.group, id: firstRef?.id, path: undefined, file: undefined })}>
                    {t('规格', 'Spec')}
                  </button>
                  <button type="button" onClick={() => navigate('changes', { requestId: reqId, kind: firstRef?.group, id: firstRef?.id, path: undefined, file: undefined })}>
                    {t('变更', 'Diff')}
                  </button>
                  <button type="button" onClick={() => firstRef ? locate({ group: firstRef.group, id: firstRef.id }) : choose('prototype')}>
                    {t('原型定位', 'Prototype')}
                  </button>
                  <button type="button" onClick={() => navigate('collaboration', { requestId: reqId })}>
                    {t('执行', 'Execution')}
                  </button>
                  <button type="button" onClick={() => navigate('delivery', { requestId: reqId })}>
                    {t('交付', 'Delivery')}
                  </button>
                  <button type="button" className="kw-trace-clear" onClick={() => setTracedDecision(null)} aria-label={t('清除决定追踪', 'Clear decision trace')}>
                    ×
                  </button>
                </div>
              </div>
            )
          })()}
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
                  {developer && (
                    <Suspense fallback={null}>
                      <KernelObservationsLazy projectId={p.remoteId} {...{ kernel, actor, reference, referenceStale, writeEpoch, lastWriteAt, t }}
                        active={developer && showTrial} onPick={() => bridge.current?.setPicking(true)} onReadback={setReadback}
                        onNavigateRule={(row) => navigate('dsl', { requestId: activeRequestId(kernel), kind: row.group, id: row.id })} />
                    </Suspense>
                  )}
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
                      {p.inFlight && (
                        <div className="k-stage-skeleton" aria-hidden="true">
                          <div className="k-skeleton-line short" />
                          <div className="k-skeleton-line medium" />
                          <div className="k-skeleton-box" />
                          <div className="k-skeleton-line medium" />
                        </div>
                      )}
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
                  {hasDetails ? group.views.map((name) => (
                    <div key={name} className="kw-view" id={`${panelId}-view-${name}`}
                      hidden={view !== name} tabIndex={0}>
                      {name !== 'dsl' && navigation.opened.includes(name) && <WorkspaceRuleReturn
                        t={t} target={navigation.trail.at(-1)?.view} back={backToRuleView}
                        backButton={view === name ? backButton : undefined}
                        openKnowledge={name === 'understanding' && dslFocus?.kind && dslFocus.id &&
                          turns.some(({ requestId }) => requestId === dslFocus.requestId)
                          ? () => navigate('knowledge', { ...dslFocus, file: undefined }) : undefined} />}
                      {renderView(name)}
                    </div>
                  )) : renderView(group.id)}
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
