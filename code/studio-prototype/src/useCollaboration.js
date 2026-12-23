import { useEffect, useRef, useState } from 'react'
import { api, base } from './kernel-client.mjs'
import { activeRun, collaborationResponse } from './kernel-collaboration.mjs'

export function useCollaboration(projectId, visible, flight, revision, exporting) {
  const [record, setRecord] = useState(null)
  const [error, setError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const cache = useRef(null)
  useEffect(() => {
    if (!projectId || !visible) return
    const key = JSON.stringify([projectId, flight, revision, exporting, refresh])
    const cached = cache.current
    if (cached?.key === key && (cached.runs === null ||
      (!flight && !exporting && !cached.runs.some(activeRun)))) return
    const abort = new AbortController()
    let timer, reading = false
    setError(false)
    async function read() {
      if (reading || document.visibilityState === 'hidden') return
      reading = true
      try {
        const payload = await api(base(projectId) + '/conversation?orchestration=1', { signal: abort.signal })
        if (abort.signal.aborted) return
        const runs = collaborationResponse(payload)
        const active = runs !== null && (flight || exporting || runs.some(activeRun))
        const next = { projectId, key, runs, active }
        cache.current = next
        setRecord(next)
        setError(false)
        if (active) timer = setTimeout(read, 2000)
      } catch {
        if (!abort.signal.aborted) setError(true)
      } finally {
        reading = false
      }
    }
    function foreground() {
      if (document.visibilityState !== 'visible') return
      clearTimeout(timer)
      if (cache.current?.key !== key || cache.current?.active) read()
    }
    document.addEventListener('visibilitychange', foreground)
    timer = setTimeout(read, 0)
    return () => {
      abort.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', foreground)
    }
  }, [projectId, visible, flight, revision, exporting, refresh])
  const current = record?.projectId === projectId ? record : null
  return {
    runs: current?.runs ?? [],
    loading: !!projectId && !current && !error,
    error,
    reload: () => setRefresh((value) => value + 1),
  }
}
