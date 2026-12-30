import { createApp } from '../../server/index.mjs'
import { trialBackend } from '../../server/core/trial-backend-storage.mjs'
import { readStudioConfig } from '../../studio-config.mjs'

// Embed Studio's existing HTTP handler. There is one project store, one trial
// per project and no additional port or translation of the kernel protocol.
const routes = {
  GET: ['workbench', 'conversation', 'kernel-frame', 'kernel', 'delivery'],
  POST: ['conversation', 'kernel', 'dsl-translations', 'context-compact', 'delivery', 'knowledge'],
}
const matchProject =
  /^\/api\/projects\/(p_\d{8}_[a-f0-9]{6})(?:\/(title|archive|attachments(?:\/[^/]+)?|requirement-space\/([a-z-]+)))?$/
const matchKernelApi =
  /^\/api\/kernel\/(p_\d{8}_[a-f0-9]{6})\/(revoke-default|perspective|plan)$/
function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
export function studioKernel({ dataRoot, modelClient, orchestration,
  options = readStudioConfig({ frontend: 'react', overrides: { dataDir: dataRoot } }).options,
} = {}) {
  const app = createApp({ ...options, ...(modelClient !== undefined && { modelClient }),
    ...(orchestration !== undefined && { orchestration }) })
  function handler(req, res, next) {
    const path = req.url.split('?')[0]
    if (!path.startsWith('/api/')) return next()
    const { host, origin } = req.headers
    if (
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
      (origin !== undefined && origin !== `http://${host}`) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      return send(res, 403, { error: 'LOCAL_ONLY' })
    }
    if (path === '/api/health' && req.method === 'GET') {
      return send(res, 200, { ok: true, studioInstanceId: options.studioInstanceId })
    }
    if (path === '/api/providers' && req.method === 'GET') {
      return app.server.emit('request', req, res)
    }
    if (path === '/api/providers/sync' && req.method === 'POST') {
      return app.server.emit('request', req, res)
    }
    if (path === '/api/system-policy' && (req.method === 'GET' || req.method === 'PUT')) {
      return app.server.emit('request', req, res)
    }
    if (!['GET', 'DELETE'].includes(req.method) && req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(res, 415, { error: 'JSON_REQUIRED' })
    }
    if (path === '/api/projects' && req.method === 'GET') {
      const all = app.store
        .listProjects()
        .filter((p) => trialBackend(app.store.projectDir(p.id)) === 'kernel')
        .map((project) => app.displayProjectTitle(project))
        .map(({ id, title, titleSource, updatedAt, archived, archivedAt }) => ({
          id,
          title,
          ...(titleSource ? { titleSource } : {}),
          updatedAt,
          archived: Boolean(archived),
          archivedAt: archivedAt || null,
          trialBackend: 'kernel',
        }))
      return send(res, 200, {
        projects: all.filter((p) => !p.archived),
        archivedProjects: all.filter((p) => p.archived),
      })
    }
    if (path !== '/api/projects' || req.method !== 'POST') {
      const kernelMatch = matchKernelApi.exec(path)
      if (kernelMatch) {
        if (req.method !== 'POST' || trialBackend(app.store.projectDir(kernelMatch[1])) !== 'kernel') {
          return send(res, 404, { error: 'NOT_FOUND' })
        }
        return app.server.emit('request', req, res)
      }
      const match = matchProject.exec(path)
      const pid = match?.[1]
      const sub = match?.[2]
      const spaceEndpoint = match?.[3]
      const allowed =
        match &&
        trialBackend(app.store.projectDir(pid)) === 'kernel' &&
        (spaceEndpoint
          ? routes[req.method]?.includes(spaceEndpoint)
          : sub === 'title' || sub === 'archive'
            ? req.method === 'PUT'
            : sub && sub.startsWith('attachments')
              ? req.method === 'GET' || req.method === 'POST'
              : !sub && req.method === 'DELETE')
      if (!allowed) return send(res, 404, { error: 'NOT_FOUND' })
    }
    app.server.emit('request', req, res)
  }
  return { handler, close: app.close }
}
