const remoteIdPattern = /^p_[A-Za-z0-9][A-Za-z0-9_-]*$/u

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

export function readCollaborationLink(search) {
  const params = new URLSearchParams(search)
  const views = params.getAll('view')
  if (views.length !== 1 || views[0] !== 'collaboration') return null
  const { id: projectId } = readProjectLink(search)
  if (!projectId) return null
  const runs = params.getAll('run')
  return { projectId, runId: runs.length === 1 ? runs[0] || null : null }
}

export function withoutProjectParam(href) {
  const url = new URL(href, 'http://studio.invalid')
  const removeCollaboration = !!readCollaborationLink(url.search)
  const query = url.search
    .slice(1)
    .split('&')
    .filter((part) => {
      if (!part) return false
      const name = part.split('=', 1)[0].replace(/\+/g, ' ')
      try {
        const decoded = decodeURIComponent(name)
        return decoded !== 'project' && !(removeCollaboration && (decoded === 'view' || decoded === 'run'))
      } catch {
        return true
      }
    })
    .join('&')
  url.search = query ? `?${query}` : ''
  return url.pathname + url.search + url.hash
}
