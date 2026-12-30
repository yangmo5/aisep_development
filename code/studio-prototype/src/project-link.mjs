const remoteIdPattern = /^p_[A-Za-z0-9][A-Za-z0-9_-]*$/u
const defaultViews = ['understanding', 'dsl', 'changes', 'knowledge', 'policy', 'prototype', 'collaboration', 'delivery']

export function readProjectLink(search) {
  const params = new URLSearchParams(search)
  if (!params.has('project')) return { present: false, id: null }
  const values = params.getAll('project')
  const id = values.length === 1 ? values[0] : null
  return { present: true, id: id && remoteIdPattern.test(id) ? id : null }
}

export function isQaSearch(search) {
  return new URLSearchParams(search).has('qa')
}

export function readViewLink(search, validViews = defaultViews) {
  const params = new URLSearchParams(search)
  const views = params.getAll('view')
  if (views.length !== 1 || !validViews.includes(views[0])) return null
  const { id: projectId } = readProjectLink(search)
  if (!projectId) return null
  const view = views[0]
  const runs = view === 'collaboration' ? params.getAll('run') : []
  const requests = view === 'collaboration' ? params.getAll('request') : []
  return {
    projectId,
    view,
    runId: runs.length === 1 ? runs[0] || null : null,
    requestId: requests.length === 1 ? requests[0] || null : null,
  }
}

export function readCollaborationLink(search) {
  const link = readViewLink(search, ['collaboration'])
  return link ? { projectId: link.projectId, runId: link.runId } : null
}

export function withoutProjectParam(href) {
  const url = new URL(href, 'http://studio.invalid')
  const viewLink = readViewLink(url.search)
  const removeView = !!viewLink
  const removeCollaboration = viewLink?.view === 'collaboration'
  const query = url.search
    .slice(1)
    .split('&')
    .filter((part) => {
      if (!part) return false
      const name = part.split('=', 1)[0].replace(/\+/g, ' ')
      try {
        const decoded = decodeURIComponent(name)
        return decoded !== 'project' &&
          !(removeView && decoded === 'view') &&
          !(removeCollaboration && (decoded === 'run' || decoded === 'request'))
      } catch {
        return true
      }
    })
    .join('&')
  url.search = query ? `?${query}` : ''
  return url.pathname + url.search + url.hash
}
