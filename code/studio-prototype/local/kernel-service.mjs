import { createApp } from '../../agent-v1/server/index.mjs'
import { trialBackend } from '../../agent-v1/server/core/rdl-v2/storage.mjs'
import { readStudioConfig } from '../../studio-config.mjs'

// Embed Studio's existing HTTP handler. There is one project store, one trial
// per project and no additional port or translation of the kernel protocol.
const routes = {
  GET: ['workbench', 'conversation', 'kernel-frame', 'kernel'],
  POST: ['conversation', 'kernel', 'dsl-translations'],
}
const matchProject =
  /^\/api\/projects\/(p_\d{8}_[a-f0-9]{6})\/(?:title|requirement-space\/([a-z-]+))$/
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
    if (req.method !== 'GET' && req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(res, 415, { error: 'JSON_REQUIRED' })
    }
    if (path === '/api/projects' && req.method === 'GET') {
      const projects = app.store
        .listProjects()
        .filter((p) => trialBackend(app.store.projectDir(p.id)) === 'kernel')
        .map(({ id, title, updatedAt }) => ({ id, title, updatedAt, trialBackend: 'kernel' }))
      return send(res, 200, { projects })
    }
    if (path !== '/api/projects' || req.method !== 'POST') {
      const match = matchProject.exec(path)
      if (
        !match ||
        !(match[2] ? routes[req.method]?.includes(match[2]) : req.method === 'PUT') ||
        trialBackend(app.store.projectDir(match[1])) !== 'kernel'
      )
      return send(res, 404, { error: 'NOT_FOUND' })
    }
    app.server.emit('request', req, res)
  }
  return { handler, close: app.close }
}
