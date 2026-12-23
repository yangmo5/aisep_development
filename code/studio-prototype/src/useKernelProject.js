import { useEffect, useState } from 'react'
import { api, base, createRemote, finishSubmission, readProject, root, workingRequest } from './kernel-client.mjs'

// An in-flight POST belongs to the project, not the open panel. Opening a tab,
// changing perspective and remounting a project must never repeat that POST.
const sending = new Set()
const acting = new Set()
const staleTrial = ['STALE_BASE', 'STALE_PREVIEW', 'NO_PREVIEW', 'PREVIEW_ACTIVE']

export function useKernelProject(p, patch) {
  const [data, setData] = useState({ kernel: null, turns: [] })
  const [sync, setSync] = useState('')
  const [steps, setSteps] = useState([])
  const [problem, setProblem] = useState(null)
  const [translating, setTranslating] = useState(false)
  const [loaded, setLoaded] = useState(null)
  const [actor, setActor] = useState('')
  const [trialAction, setTrialAction] = useState(null)
  const [trialError, setTrialError] = useState(null)
  const flight = p.inFlight,
    remote = p.remoteId
  const path = base(remote)
  const loadKey = [remote, p.sync, sync].join('/')
  const loading = !!remote && loaded !== loadKey
  const refresh = () => setSync(crypto.randomUUID())
  const apply = (view) => {
    setData((prev) => ({ ...prev, kernel: view.kernel }))
    patch(p.id, { previewing: !!view.kernel.preview })
  }
  useEffect(() => {
    if (!remote) return
    const abort = new AbortController()
    setProblem(null)
    readProject(remote, abort.signal)
      .then((next) => {
        if (abort.signal.aborted) return
        setData(next)
        patch(p.id, { previewing: !!next.kernel.preview, ...(next.title && { title: next.title }) })
        setLoaded(loadKey)
      })
      .catch((e) => {
        if (!abort.signal.aborted) setProblem(e.code || e.message)
      })
    return () => abort.abort()
  }, [loadKey, p.id, patch])

  useEffect(() => {
    setSteps([])
    if (!flight) return
    let timer,
      alive = true
    async function poll() {
      try {
        if (remote) {
          const progress = await api(
            `${path}/conversation?progress=${encodeURIComponent(flight.requestId)}`,
          )
          if (!alive) return
          if (progress.running) setSteps(progress.steps)
          else if (!sending.has(p.id)) {
            // On page reload, only read the server's outcome. No automatic retry.
            const { turns } = await api(`${path}/conversation`)
            const turn = turns.find((r) => r.requestId === flight.requestId)
            if (alive) patch(p.id, (x) => finishSubmission(x, flight, turn, turn ? null : 'INTERRUPTED'))
            return
          }
        } else if (!sending.has(p.id)) {
          patch(p.id, (x) => finishSubmission(x, flight, null, 'INTERRUPTED'))
          return
        }
      } catch (e) {
        if (!alive) return
        if (!sending.has(p.id)) {
          patch(p.id, (x) => finishSubmission(x, flight, null, e.code || 'INTERRUPTED'))
          return
        }
      }
      if (alive) timer = setTimeout(poll, 850)
    }
    poll()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [p.id, remote, flight?.requestId, patch])

  const busy = !!flight || loading || translating || !!problem || !!trialAction
  async function send(body, owner) {
    if (busy || sending.has(p.id) || acting.has(p.id)) return
    sending.add(p.id)
    const working = data.kernel?.working
    const submission = workingRequest({ ...body, ...(working && { working }) }, data.kernel)
    const requestId = crypto.randomUUID()
    const pending = {
      requestId,
      owner,
      startedAt: Date.now(),
      text: body.answers ? undefined : body.text,
      detached: !body.answers,
      binding: body.reference?.binding,
      previewRequestId: submission.previewRequestId,
      ...(body.answers && {
        answers: body.answers,
        intakeRequestId: body.intakeRequestId,
        intakeHash: body.intakeHash,
        feedbackRequestId: body.feedbackRequestId,
        questionnaireHash: body.questionnaireHash,
      }),
    }
    patch(p.id, (item) => ({
      ...item,
      inFlight: pending,
      error: null,
      drafts: pending.detached
        ? { ...item.drafts, [owner]: { ...item.drafts[owner], text: undefined } }
        : item.drafts,
    }))
    let posted = false
    try {
      let id = remote
      if (!id) {
        const project = await createRemote(p, body.text)
        id = project.id
        patch(p.id, { remoteId: id, title: project.title, updatedAt: project.updatedAt })
      }
      posted = true
      const { turn } = await api(base(id) + '/conversation', {
        method: 'POST',
        body: { ...submission, requestId },
      })
      patch(p.id, (x) => finishSubmission(x, pending, turn, null))
      api(root).then(({ projects }) => {
        const row = projects.find((item) => item.id === id)
        if (row?.updatedAt) patch(p.id, (item) => (
          !item.updatedAt || item.updatedAt < row.updatedAt ? { ...item, updatedAt: row.updatedAt } : item
        ))
      }).catch(() => {})
    } catch (e) {
      // A transport failure can lose the response after the server accepted the request.
      // Leave the ID for the existing read-only poll to reconcile. Never replay a POST.
      if (!posted || (e.code && e.code !== 'OFFLINE'))
        patch(p.id, (x) => finishSubmission(x, pending, null, e.code || 'INTERRUPTED'))
    } finally {
      sending.delete(p.id)
    }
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
  return {
    ...data, actor, setActor, busy, steps, loading, problem, translating, translate,
    apply, send, act, trialAction, trialError, refresh,
  }
}
