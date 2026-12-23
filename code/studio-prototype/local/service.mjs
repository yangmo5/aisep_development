import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createReadStream, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { validateSnapshot } from './contracts.mjs'
import { buildRelease } from './build.mjs'

const base = fileURLToPath(new URL('../../../tmp/studio-prototype/releases/', import.meta.url))
const fail = (code, status = 400) => {
  throw Object.assign(Error(code), { status })
}
const respond = (res, status, obj) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(obj))
}
async function payload(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail('JSON_REQUIRED')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 8192) fail('TOO_LARGE', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    fail('INVALID')
  }
}
export function releaseService(root = base) {
  const jobs = new Map(),
    running = new Map(),
    changing = new Set()
  const directory = (id) => join(root, id),
    source = (id, ...files) => join(directory(id), 'application', ...files)
  const loadModule = (id, name) => import(pathToFileURL(source(id, 'app', name + '.mjs')).href)
  const save = async (job) => {
    jobs.set(job.id, job)
    await writeFile(join(directory(job.id), 'status.json'), JSON.stringify(job))
  }
  async function load(id) {
    if (!jobs.has(id)) {
      let job
      try {
        job = JSON.parse(await readFile(join(directory(id), 'status.json'), 'utf8'))
      } catch {
        fail('NOT_FOUND', 404)
      }
      if (!['ready', 'failed'].includes(job.stage))
        Object.assign(job, { failedAt: job.stage, stage: 'failed', error: 'INTERRUPTED' })
      jobs.set(id, job)
    }
    return jobs.get(id)
  }
  const view = (job) => ({ ...job, url: running.get(job.id)?.url, hasAccounts: !!job.hasAccounts })
  async function generate(job) {
    const mark = (fields) => {
      const time = Date.now()
      if (job.stage !== fields.stage) job.timings[job.stage] = time - job.updated
      Object.assign(job, fields, { updated: time })
      return save(job)
    }
    try {
      const result = await buildRelease(job.spec, directory(job.id), mark)
      await mark(result)
    } catch (e) {
      let reason
      try {
        const details = JSON.parse(e.stderr)
        reason = [details.scenario, details.step].filter(Boolean).join(' #')
      } catch {}
      console.warn('Local build failed', job.stage, e.code || e.name, reason || '')
      await mark({ stage: 'failed', failedAt: job.stage, error: 'BUILD', reason })
    }
  }
  async function deploy(job, data, operation) {
    const { id, spec } = job
    if (changing.has(id)) fail('BUSY', 409)
    changing.add(id)
    try {
      if (operation === 'stop') {
        await running.get(id)?.close()
        running.delete(id)
        return
      }
      if (operation === 'account' && !running.has(id)) fail('NOT_RUNNING', 409)
      if (spec.kind !== 'price' && (!job.hasAccounts || operation === 'account')) {
        const { login, password, role } = data
        if (
          typeof login !== 'string' ||
          !/^[\p{L}\p{N}_.-]{1,32}$/u.test(login) ||
          typeof password !== 'string' ||
          password.trim().length < 8 ||
          password.length > 128 ||
          !['student', spec.kind === 'board' ? 'teacher' : 'staff'].includes(role)
        )
          fail('ACCOUNT')
        const { initialize, filename } = await loadModule(id, 'local')
        const { addAccount } = await loadModule(id, 'accounts')
        if (!job.hasAccounts) initialize(filename)
        try {
          await addAccount(filename, login, password, { id: login, roles: [role] })
        } catch (e) {
          if (e.errcode === 1555 || e.message.includes('UNIQUE constraint')) fail('DUPLICATE', 409)
          throw e
        }
        job.hasAccounts = true
        await save(job)
      }
      if (!running.has(id)) {
        const { start } = await loadModule(id, 'server')
        running.set(id, await start({ port: 0 }))
      }
    } finally {
      changing.delete(id)
    }
  }
  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    const host = req.headers.host,
      post = req.method === 'POST'
    if (
      !/^(127\.0\.0\.1|localhost):\d+$/.test(host) ||
      (req.headers.origin && req.headers.origin !== `http://${host}`) ||
      (post && !req.headers.origin) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    )
      fail('LOCAL_ONLY', 403)
    const url = new URL(req.url, `http://${host}`)
    if (post && url.pathname === '/') {
      const data = await payload(req)
      if (data?.confirmed !== true) fail('CONFIRMATION_REQUIRED', 409)
      let spec
      try {
        spec = validateSnapshot(data.spec)
      } catch {
        fail('SNAPSHOT')
      }
      const id = randomUUID(),
        now = Date.now(),
        job = { id, spec, stage: 'generate', started: now, updated: now, timings: {} }
      await mkdir(directory(id), { recursive: true })
      await save(job)
      respond(res, 202, view(job))
      void generate(job).catch(() => console.warn('Failed to persist local build status'))
      return
    }
    const parts = url.pathname.match(
      /^\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/(download|source|deploy|stop|account))?$/,
    )
    if (!parts) fail('NOT_FOUND', 404)
    const [, id, op] = parts,
      job = await load(id)
    if (req.method === 'GET' && !op) return respond(res, 200, view(job))
    if (req.method === 'GET' && op === 'source') {
      const file = url.searchParams.get('file')
      if (!job.files?.includes(file)) fail('NOT_FOUND', 404)
      return respond(res, 200, { text: await readFile(source(id, file), 'utf8') })
    }
    if (job.stage !== 'ready') fail('NOT_READY', 409)
    if (req.method === 'GET' && op === 'download') {
      const zip = join(directory(id), 'source.zip')
      if (!existsSync(zip)) fail('NOT_FOUND', 404)
      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${job.spec.kind}-v${job.spec.number}.zip"`,
      })
      createReadStream(zip)
        .on('error', () => res.destroy())
        .pipe(res)
      return
    }
    if (post && ['deploy', 'stop', 'account'].includes(op)) {
      const body = await payload(req)
      if (body?.confirmed !== true) fail('CONFIRMATION_REQUIRED', 409)
      await deploy(job, body, op)
      return respond(res, 200, view(job))
    }
    fail('METHOD', 405)
  }
  return {
    handler: (req, res) =>
      handle(req, res).catch((e) =>
        respond(res, e.status || 500, { error: e.status ? e.message : 'LOCAL_ERROR' }),
      ),
    async close() {
      await Promise.all([...running.values()].map((v) => v.close()))
      running.clear()
    },
  }
}
