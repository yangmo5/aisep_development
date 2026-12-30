import { useEffect, useRef, useState } from 'react'
import { api, base, conversationScope, createRemote, finishSubmission, readProject, requestStatusPath, root, workingRequest } from './kernel-client.mjs'

// An in-flight POST belongs to the project, not the open panel. Opening a tab,
// changing perspective and remounting a project must never repeat that POST.
const sending = new Map()
const acting = new Set()
const activeControllers = new Map()
const staleTrial = ['STALE_BASE', 'STALE_PREVIEW', 'NO_PREVIEW', 'PREVIEW_ACTIVE']

export function useKernelProject(p, patch) {
  const [data, setData] = useState({ kernel: null, turns: [] })
  const [sync, setSync] = useState('')
  const [steps, setSteps] = useState([])
  const [interimUnderstanding, setInterimUnderstanding] = useState(null)
  const [problem, setProblem] = useState(null)
  const [translating, setTranslating] = useState(false)
  const [loaded, setLoaded] = useState(null)
  const [actor, setActor] = useState('')
  const [trialAction, setTrialAction] = useState(null)
  const [trialError, setTrialError] = useState(null)
  const flightRef = useRef(p.inFlight)
  flightRef.current = p.inFlight
  const flight = p.inFlight,
    remote = p.remoteId
  const path = base(remote)
  const loadKey = [remote, p.sync, sync].join('/')
  const loading = !!remote && loaded !== loadKey
  const refresh = () => setSync(crypto.randomUUID())
  const updateFlight = (requestId, fields) => patch(p.id, (item) => {
    if (item.inFlight?.requestId !== requestId || Object.entries(fields).every(([key, value]) => item.inFlight[key] === value)) return item
    return { ...item, inFlight: { ...item.inFlight, ...fields } }
  })
  const settleFlight = (pending, turn, error) => {
    const entry = activeControllers.get(p.id)
    if (entry?.requestId === pending.requestId) {
      activeControllers.delete(p.id)
      entry.controller.abort()
    }
    if (sending.get(p.id) === pending.requestId) sending.delete(p.id)
    setInterimUnderstanding(null)
    patch(p.id, (item) => finishSubmission(item, pending, turn, error))
  }
  const apply = (view) => {
    setData((prev) => ({ ...prev, kernel: view.kernel }))
    patch(p.id, { previewing: !!view.kernel.preview })
  }

  useEffect(() => {
    if (!remote) return
    const abort = new AbortController()
    setProblem(null)
    setTrialError(null)
    readProject(remote, abort.signal)
      .then((next) => {
        if (abort.signal.aborted) return
        setData(next)
        patch(p.id, (item) => ({
          ...item,
          previewing: !!next.kernel.preview,
          ...(item.title === p.title && item.titleSource === p.titleSource && next.title && { title: next.title }),
          ...(item.title === p.title && item.titleSource === p.titleSource && next.titleSource && { titleSource: next.titleSource }),
          ...(next.openingTitle && { openingTitle: next.openingTitle }),
        }))
        setLoaded(loadKey)
      })
      .catch((e) => {
        if (!abort.signal.aborted) setProblem(e.code || e.message)
      })
    return () => abort.abort()
  }, [loadKey, p.id, patch])

  useEffect(() => {
    setSteps([])
    setInterimUnderstanding(null)
    if (!flight) return
    let timer,
      alive = true
    async function poll() {
      try {
        if (remote && flight.requestScope) {
          const status = await api(requestStatusPath(path, flight))
          if (!alive || flightRef.current?.requestId !== flight.requestId) return
          if (Array.isArray(status.steps)) setSteps(status.steps)
          if (status.interimUnderstanding?.requestId === flight.requestId) {
            setInterimUnderstanding(status.interimUnderstanding)
          }
          if (status.status === 'running' && flightRef.current?.stopRequested) {
            try {
              await api(`${path}/conversation`, { method:'POST', body:{ method:'stop', requestId:flight.requestId, requestScope:flight.requestScope } })
            } catch { /* Recheck the same request after the connection returns. */ }
          }
          if (status.status === 'committed' || status.status === 'failed') {
            const { turns } = await api(`${path}/conversation`)
            const turn = turns.find((r) => r.requestId === flight.requestId)
            if (!alive) return
            if (turn || status.status === 'failed') {
              settleFlight(flight, turn, turn ? null : status.error || 'INTERRUPTED')
              return
            }
          } else if (status.status === 'stopped') {
            settleFlight(flight, null, 'REQUEST_STOPPED')
            return
          }
          if (status.status !== 'unknown' || !sending.has(p.id)) updateFlight(flight.requestId, {
            serverStatus:status.status, localClosed:status.localClosed === true,
          })
        } else if (remote) {
          const progress = await api(
            `${path}/conversation?progress=${encodeURIComponent(flight.requestId)}`,
          )
          if (!alive || flightRef.current?.requestId !== flight.requestId) return
          if (progress.running) {
            setSteps(progress.steps)
            if (progress.interimUnderstanding?.requestId === flight.requestId) {
              setInterimUnderstanding(progress.interimUnderstanding)
            }
          } else if (!sending.has(p.id)) {
            // On page reload, only read the server's outcome. No automatic retry.
            const { turns } = await api(`${path}/conversation`)
            const turn = turns.find((r) => r.requestId === flight.requestId)
            if (alive) {
              setInterimUnderstanding(null)
              patch(p.id, (x) => finishSubmission(x, flight, turn, turn ? null : 'INTERRUPTED'))
            }
            return
          }
        } else if (!sending.has(p.id)) {
          setInterimUnderstanding(null)
          patch(p.id, (x) => finishSubmission(x, flight, null, 'INTERRUPTED'))
          return
        }
      } catch (e) {
        if (!alive) return
        if (flight.requestScope) {
          updateFlight(flight.requestId, { serverStatus:'unknown' })
        } else if (!sending.has(p.id)) {
          setInterimUnderstanding(null)
          patch(p.id, (x) => finishSubmission(x, flight, null, e.code || 'INTERRUPTED'))
          return
        }
      }
      if (alive) timer = setTimeout(poll, 350)
    }
    poll()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [p.id, remote, flight?.requestId, flight?.requestScope?.session, patch])

  const busy = !!flight || loading || translating || !!problem || !!trialAction

  async function abortRequest() {
    const activeFlight = flightRef.current
    if (!activeFlight) return
    const entry = activeControllers.get(p.id)
    if (activeFlight.actionKind) {
      updateFlight(activeFlight.requestId, { waitPaused:true })
      return
    }
    if (!activeFlight.actionKind && entry?.requestId === activeFlight.requestId && !entry.posted) {
      activeControllers.delete(p.id)
      entry.controller.abort()
      if (sending.get(p.id) === activeFlight.requestId) sending.delete(p.id)
      patch(p.id, (item) => finishSubmission(item, activeFlight, null, 'REQUEST_STOPPED'))
      return
    }
    if (activeFlight.requestScope && remote) {
      updateFlight(activeFlight.requestId, { stopRequested:true, serverStatus:'stop_requested' })
      try {
        const result = await api(`${path}/conversation`, { method:'POST', body:{ method:'stop',
          requestId:activeFlight.requestId, requestScope:activeFlight.requestScope } })
        if (result.status === 'stopped') settleFlight(activeFlight, null, 'REQUEST_STOPPED')
        else if (result.status === 'committed') {
          const { turns } = await api(`${path}/conversation`)
          const turn = turns.find(item => item.requestId === activeFlight.requestId)
          if (turn) settleFlight(activeFlight, turn, null)
          else updateFlight(activeFlight.requestId, { serverStatus:'unknown' })
        } else updateFlight(activeFlight.requestId, { serverStatus:result.status, localClosed:result.localClosed === true })
      } catch {
        updateFlight(activeFlight.requestId, { serverStatus:'unknown' })
      }
      return
    }
    if (entry?.posted) {
      updateFlight(activeFlight.requestId, { stopRequested:true, serverStatus:'unknown' })
      return
    }
    if (entry?.requestId === activeFlight.requestId) {
      activeControllers.delete(p.id)
      entry.controller.abort()
    }
    if (sending.get(p.id) === activeFlight.requestId) sending.delete(p.id)
    acting.delete(p.id)
    setTrialAction(null)
    patch(p.id, (x) => finishSubmission(x, activeFlight, null, 'REQUEST_STOPPED'))
  }

  async function runFlight({ owner, text, detached = false, binding, extraFlight = {}, execute }) {
    const requestId = crypto.randomUUID()
    const pending = {
      requestId,
      owner,
      startedAt: Date.now(),
      ...(text !== undefined && { text }),
      detached,
      ...(binding !== undefined && { binding }),
      ...extraFlight,
    }
    const controller = new AbortController()
    const entry = { requestId, controller, posted:false }
    activeControllers.set(p.id, entry)
    sending.set(p.id, requestId)
    setTrialError(null)
    patch(p.id, (item) => ({
      ...item,
      inFlight: pending,
      error: null,
      requestNotice: null,
      drafts: detached && text !== undefined
        ? { ...item.drafts, [owner]: { ...item.drafts[owner], text: undefined } }
        : item.drafts,
    }))
    let posted = false
    try {
      const outcome = await execute({ requestId, signal: controller.signal,
        updatePending: fields => updateFlight(requestId, fields),
        markPosted: () => { posted = true; entry.posted = true } })
      if (controller.signal.aborted || sending.get(p.id) !== requestId) return null
      if (outcome?.kernel) apply(outcome)
      const turn = outcome?.turn ?? null
      patch(p.id, (x) => ({
        ...finishSubmission(x, pending, turn, null),
        ...(outcome?.projectTitle && { title: outcome.projectTitle }),
        ...(outcome?.titleSource && { titleSource: outcome.titleSource }),
        ...(outcome?.projectUpdatedAt && { updatedAt: outcome.projectUpdatedAt }),
      }))
      return outcome
    } catch (e) {
      if (controller.signal.aborted || e.name === 'AbortError') return null
      // A transport failure can lose the response after the server accepted the request.
      // Leave the ID for the existing read-only poll to reconcile. Never replay a POST.
      if (!posted || (e.code && e.code !== 'OFFLINE')) {
        patch(p.id, (x) => finishSubmission(x, pending, null, e.code || 'INTERRUPTED'))
      }
      return null
    } finally {
      if (activeControllers.get(p.id) === entry) activeControllers.delete(p.id)
      if (sending.get(p.id) === requestId) sending.delete(p.id)
    }
  }

  async function send(body, owner) {
    if (busy || sending.has(p.id) || acting.has(p.id)) return
    const working = data.kernel?.working
    const { pendingAttachments, ...restBody } = body
    const submission = workingRequest({ ...restBody, ...(working && { working }) }, data.kernel)
    const initialScope = data.kernel?.session ? conversationScope(data.kernel, owner) : undefined
    const outcome = await runFlight({
      owner,
      text: restBody.answers ? undefined : restBody.text,
      detached: !restBody.answers,
      binding: restBody.reference?.binding,
      extraFlight: {
        previewRequestId: submission.previewRequestId,
        ...(restBody.contextReference?.id && { contextReferenceId:restBody.contextReference.id }),
        ...(initialScope && { requestScope:initialScope }),
        ...(restBody.answers && {
          answers: restBody.answers,
          intakeRequestId: restBody.intakeRequestId,
          intakeHash: restBody.intakeHash,
          feedbackRequestId: restBody.feedbackRequestId,
          questionnaireHash: restBody.questionnaireHash,
        }),
      },
      execute: async ({ requestId, signal, markPosted, updatePending }) => {
        const checkCancelled = () => { if (signal.aborted) throw new DOMException('Aborted', 'AbortError') }
        let id = remote
        let kernel = data.kernel
        if (!id) {
          const project = await createRemote(p, restBody.text, signal)
          checkCancelled()
          id = project.id
          patch(p.id, {
            remoteId: id,
            hasDraftAttachments: false,
            title: project.title,
            ...(project.titleSource && { titleSource: project.titleSource }),
            updatedAt: project.updatedAt,
          })
        }
        if (!kernel?.session) kernel = (await api(base(id) + '/workbench', { signal })).kernel
        checkCancelled()
        const requestScope = conversationScope(kernel, owner)
        updatePending({ requestScope })
        let uploadedRefs = []
        if (Array.isArray(pendingAttachments) && pendingAttachments.length > 0) {
          for (const item of pendingAttachments) {
            const up = await api(`/api/projects/${encodeURIComponent(id)}/attachments`, {
              method: 'POST',
              signal,
              body: {
                name: item.name || item.label || 'attachment.png',
                mimeType: item.mimeType || (item.format === 'png' ? 'image/png' : ''),
                dataUrl: item.dataUrl,
              },
            })
            checkCancelled()
            if (up?.attachment?.id) uploadedRefs.push({ id: up.attachment.id, name: up.attachment.name })
          }
        }
        checkCancelled()
        markPosted()
        const result = await api(base(id) + '/conversation', {
          method: 'POST',
          signal,
          body: {
            ...submission,
            ...(uploadedRefs.length > 0 && { attachments: uploadedRefs }),
            requestId, session:requestScope.session, actor:owner, requestScope,
          },
        })
        api(root).then(({ projects }) => {
          const row = projects.find((item) => item.id === id)
          if (!row) return
          patch(p.id, (item) => ({
            ...item,
            ...(row.title && { title: row.title }),
            ...(row.titleSource && { titleSource: row.titleSource }),
            ...(!item.updatedAt || (row.updatedAt && item.updatedAt < row.updatedAt) ? { updatedAt: row.updatedAt } : {}),
          }))
        }).catch(() => {})
        return result
      },
    })
    return outcome
  }

  async function act(method, fields = {}) {
    const { kernel } = data
    if (!kernel?.current || busy || sending.has(p.id) || acting.has(p.id)) return
    acting.add(p.id)
    setTrialAction(method)
    setTrialError(null)
    try {
      const result = await api(path + '/kernel', {
        method: 'POST',
        body: { ...workingRequest(fields, kernel), method, actor },
      })
      apply(result)
      return result
    } catch (e) {
      setTrialError(e.code || 'INTERRUPTED')
      if (staleTrial.includes(e.code)) refresh()
    } finally {
      acting.delete(p.id)
      setTrialAction(null)
    }
  }

  async function translate() {
    if (busy || !data.kernel?.current || data.kernel.preview) return
    setTranslating(true)
    try {
      const result = await api(path + '/dsl-translations', {
        method: 'POST',
        body: { working: data.kernel.working },
      })
      refresh()
      return result
    } finally {
      setTranslating(false)
    }
  }

  // Revoke AI default executes a real kernel turn (can take 30-180s), so route it
  // through the same inFlight progress & finishSubmission pipeline as send().
  async function revokeDefault(defaultId, owner = actor || 'start') {
    const { kernel } = data
    if (!remote || !kernel?.current || !defaultId || busy || sending.has(p.id) || acting.has(p.id)) return null
    const body = { ...workingRequest({ defaultId }, kernel), actor }
    const result = await runFlight({
      owner,
      extraFlight: { actionKind: 'revokeDefault', defaultId },
      execute: async ({ requestId, signal, markPosted }) => {
        markPosted()
        try {
          return await api(`/api/kernel/${encodeURIComponent(remote)}/revoke-default`, {
            method: 'POST',
            signal,
            body: { ...body, requestId },
          })
        } catch (err) {
          if (err.code !== 'NOT_FOUND') throw err
          return api(path + '/kernel', {
            method: 'POST',
            signal,
            body: { ...body, requestId, method: 'revokeDefault' },
          })
        }
      },
    })
    if (!result) return { ok: false, turn: null }
    const ok = result.turn ? result.turn.status !== 'blocked' : !!result.kernel
    return { ...result, ok }
  }

  async function approvePlan(planId, note = '', owner = actor || 'start') {
    const { kernel } = data
    if (!remote || !planId || busy || sending.has(p.id) || acting.has(p.id)) return null
    const payload = {
      ...workingRequest({ action: 'approve', planId, ...(note.trim() && { note: note.trim() }) }, kernel),
      actor,
    }
    const result = await runFlight({
      owner,
      extraFlight: { actionKind: 'approvePlan', planId },
      execute: async ({ requestId, signal, markPosted }) => {
        markPosted()
        try {
          return await api(`/api/kernel/${encodeURIComponent(remote)}/plan`, {
            method: 'POST',
            signal,
            body: { ...payload, requestId },
          })
        } catch (err) {
          if (err.code !== 'NOT_FOUND') throw err
          return api(path + '/kernel', {
            method: 'POST',
            signal,
            body: { ...payload, requestId, method: 'approvePlan' },
          })
        }
      },
    })
    if (!result) return { ok: false, turn: null }
    const ok = result.turn ? result.turn.status !== 'blocked' : !!result.kernel
    return { ...result, ok }
  }

  async function discardPlan(planId) {
    const { kernel } = data
    if (!remote || !planId || busy || sending.has(p.id) || acting.has(p.id)) return null
    acting.add(p.id)
    setTrialAction('discardPlan')
    setTrialError(null)
    const payload = {
      ...workingRequest({ action: 'discard', planId }, kernel),
      actor,
    }
    try {
      let result
      try {
        result = await api(`/api/kernel/${encodeURIComponent(remote)}/plan`, {
          method: 'POST',
          body: payload,
        })
      } catch (err) {
        if (err.code !== 'NOT_FOUND') throw err
        result = await api(path + '/kernel', {
          method: 'POST',
          body: { ...payload, method: 'discardPlan' },
        })
      }
      if (result?.kernel) apply(result)
      else refresh()
      return result
    } catch (e) {
      setTrialError(e.code || 'INTERRUPTED')
      return null
    } finally {
      acting.delete(p.id)
      setTrialAction(null)
    }
  }

  async function compactContext() {
    if (!remote || busy || sending.has(p.id) || acting.has(p.id)) return null
    acting.add(p.id)
    setTrialAction('compactContext')
    setTrialError(null)
    try {
      const result = await api(path + '/context-compact', {
        method: 'POST',
        body: {
          ...(data.kernel?.session && { session: data.kernel.session }),
        },
      })
      if (result?.contextUsage) {
        setData((prev) => ({
          ...prev,
          kernel: prev.kernel ? { ...prev.kernel, contextUsage: result.contextUsage } : prev.kernel,
        }))
      }
      return { ok: true, ...result }
    } catch (e) {
      return { ok: false, error: e.code || 'INTERRUPTED' }
    } finally {
      acting.delete(p.id)
      setTrialAction(null)
    }
  }

  async function undoToTurn(targetRequestId) {
    if (!p.remoteId || !targetRequestId || acting.has(p.id)) return { ok: false, error: 'BUSY' }
    acting.add(p.id)
    setTrialAction('undoToTurn')
    try {
      const result = await api(path + '/kernel', {
        method: 'POST',
        body: {
          method: 'undoToTurn',
          targetRequestId,
          ...(data.kernel?.session && { session: data.kernel.session }),
        },
      })
      await refresh()
      return { ok: true, ...result }
    } catch (e) {
      return { ok: false, error: e.code || 'INTERRUPTED' }
    } finally {
      acting.delete(p.id)
      setTrialAction(null)
    }
  }

  return {
    ...data, actor, setActor, busy, steps, interimUnderstanding, loading, problem, translating, translate,
    apply, send, act, revokeDefault, approvePlan, discardPlan, compactContext, undoToTurn, abortRequest,
    trialAction, trialError, refresh,
  }
}
