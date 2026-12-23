import { useEffect, useState, useRef } from 'react'
import { releaseMatches, snapshot } from './release.mjs'
export const endpoint = '/__build/'
export const building = (job) => !!job && !['ready', 'failed'].includes(job.stage)
export async function request(path, body) {
  const res = await fetch(
    endpoint + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  )
  if (!res.headers.get('content-type')?.includes('application/json')) throw Error('UNAVAILABLE')
  const data = await res.json()
  if (!res.ok) throw Error(data.error || 'LOCAL_ERROR')
  return data
}
function historyFor(project) {
  try {
    return JSON.parse(localStorage.getItem('aisep.releases.' + project)) || []
  } catch {
    return []
  }
}
export function linkedProject(projects) {
  const id = location.hash.split('/')[1]
  return (
    location.hash.startsWith('#build/') &&
    projects.find((p) => historyFor(p.id).some((h) => h.id === id))
  )
}
export function useReleases(p, en) {
  const project = p.id,
    number = p.versions.length
  const [, linkedId, linkedTab] = location.hash.split('/')
  const [history, setHistory] = useState(() => historyFor(project)),
    [loaded, setLoaded] = useState(null),
    [selected, select] = useState(linkedId || ''),
    [panel, show] = useState(() =>
      linkedProject([p]) ? (['source', 'checks'].includes(linkedTab) ? linkedTab : 'overview') : '',
    ),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const lock = useRef(false),
    active = useRef(project)
  active.current = project
  const versions = history.filter((h) => h.project === project),
    current = versions.find((v) => v.number === number)
  const id = versions.find((v) => v.id === selected)?.id || current?.id || ''
  const job = loaded?.id === id ? loaded : null
  const matches = releaseMatches(p, job?.spec)
  const open = !!panel && !p.preview && !!p.kind && !!id
  function back() {
    show('')
    select('')
  }
  useEffect(() => {
    const list = historyFor(project),
      [, build, tab] = location.hash.split('/')
    setError('')
    setHistory(list)
    if (!p.preview && location.hash.startsWith('#build/') && list.some((item) => item.id === build)) {
      select(build)
      show(['source', 'checks'].includes(tab) ? tab : 'overview')
    } else back()
  }, [project, number, !!p.preview])
  useEffect(() => {
    const fragment = open ? '#build/' + id + '/' + panel : ''
    if (open || location.hash.startsWith('#build/'))
      window.history.replaceState(null, '', location.pathname + location.search + fragment)
  }, [open, id, panel])
  useEffect(() => {
    if (!id) return
    let stale = false,
      timer,
      fetching = false
    async function refresh() {
      if (fetching) return
      fetching = true
      try {
        const data = await request(id)
        if (stale) return
        setLoaded(data)
        setError('')
        if (building(data)) timer = setTimeout(refresh, 400)
      } catch (e) {
        if (stale) return
        setError(e.message)
        if (e.message !== 'NOT_FOUND') timer = setTimeout(refresh, 3000)
      } finally {
        fetching = false
      }
    }
    refresh()
    const focus = () => {
      clearTimeout(timer)
      refresh()
    }
    window.addEventListener('focus', focus)
    return () => {
      stale = true
      clearTimeout(timer)
      window.removeEventListener('focus', focus)
    }
  }, [id])
  async function act(op, data) {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    try {
      const next =
        op === 'build'
          ? await request('', { confirmed: true, spec: snapshot(p, en) })
          : await request(id + '/' + op, { ...data, confirmed: true })
      if (op === 'build') {
        const list = [
          { id: next.id, number, project },
          ...historyFor(project).filter((h) => h.number !== number),
        ]
        try {
          localStorage.setItem('aisep.releases.' + project, JSON.stringify(list))
        } catch {
          setError('STORAGE')
        }
        if (active.current === project) {
          setHistory(list)
          select(next.id)
          show('overview')
        }
      }
      if (active.current === project) setLoaded(next)
      return true
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return {
    open,
    show,
    panel,
    back,
    job,
    id,
    versions,
    current,
    matches,
    act,
    busy,
    error,
    choose(value) {
      select(value)
      show('overview')
      setError('')
    },
  }
}
