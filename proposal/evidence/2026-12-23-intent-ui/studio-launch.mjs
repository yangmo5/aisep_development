import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync,
  renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { resolveModelConfig } from '../../../code/agent-v1/server/model.mjs'
import { readStudioConfig } from '../../../code/studio-config.mjs'

export const root = resolve(import.meta.dirname, '../../..')
export const dataRoot = 'E:/AISEP_New/tmp/intent-ui/studio'
export const host = '127.0.0.1'
export const port = 4385
export const origin = 'http://' + host + ':' + port
const identityRoute = '/__intent-ui-instance'
const processFile = join(import.meta.dirname, 'studio-process.json')
const logFile = join(import.meta.dirname, 'studio-launch.jsonl')
const legacyProcessFile = join(root, 'tmp/intent-ui/studio-process.json')
const readyFile = join(dataRoot, 'launcher-ready.json')
const stopFile = join(dataRoot, 'launcher-stop.json')
const schema = 'aisep-intent-ui-studio/1'
const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase()
const now = () => new Date().toISOString()
const currentRecord = () => {
  const records = [readJson(processFile), readJson(legacyProcessFile)].filter(Boolean)
  return records.find(record => alive(record?.pid)) ?? records[0]
}
export const fail = code => Object.assign(new Error(code), { code })
export const safeCode = ({ code } = {}) => /^[A-Z][A-Z0-9_-]{0,63}$/.test(code) ? code : 'IO_ERROR'
export const readJson = file => {
  try { return JSON.parse(readFileSync(assertLocalPath(file), 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

export function assertLocalPath(file) {
  const absolute = resolve(file)
  let existing = absolute
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing)
  if (!samePath(realpathSync.native(existing), existing)) throw fail('PATH_REDIRECTED')
  return absolute
}

export function saveJson(file, value, { exclusive = false } = {}) {
  assertLocalPath(file)
  mkdirSync(dirname(file), { recursive: true })
  const bytes = JSON.stringify(value, null, 2) + '\n'
  if (exclusive) {
    writeFileSync(file, bytes, { flag: 'wx', flush: true })
    return
  }
  const temp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, bytes, { flag: 'wx', flush: true })
  try { renameSync(temp, file) } finally { if (existsSync(temp)) unlinkSync(temp) }
}

export function log(file, details) {
  const target = assertLocalPath(file)
  mkdirSync(dirname(target), { recursive: true })
  appendFileSync(target, JSON.stringify({ at: now(), ...details }) + '\n', { flush: true })
}

export function buildLaunchPlan() {
  if (!samePath(join(root, 'tmp/intent-ui/studio'), dataRoot)) throw fail('DATA_ROOT_MISMATCH')
  return {
    cwd: join(root, 'code/studio-prototype'), dataRoot, host, port,
    environment: {
      AISEP_STUDIO_DATA_DIR: dataRoot,
      AISEP_STUDIO_TRIAL_BACKEND: 'kernel',
      AISEP_STUDIO_PORT: String(port),
    },
    windowsHide: true, detached: true,
  }
}

export function prepareDataRoot(directory, { create = true } = {}) {
  directory = assertLocalPath(directory)
  const file = join(directory, 'studio-root.json')
  const marker = readJson(file)
  if (marker?.schema === schema && marker.dataRoot === directory && marker.origin === origin) {
    for (const child of ['projects', 'releases', 'vite-cache']) assertLocalPath(join(directory, child))
    return
  }
  if (!create || (existsSync(directory) && readdirSync(directory).length)) throw fail('DATA_ROOT_UNOWNED')
  saveJson(file, { schema, dataRoot: directory, origin, createdAt: now() }, { exclusive: true })
}

export function isolatedViteConfig(original, plan, plugin) {
  const plugins = original.plugins.filter(item => item?.name !== 'local-studio')
  if (plugins.length !== original.plugins.length - 1) throw fail('LOCAL_STUDIO_PLUGIN_CHANGED')
  return {
    ...original, root: plan.cwd, configFile: false,
    cacheDir: join(plan.dataRoot, 'vite-cache'),
    server: { ...original.server, host, port, strictPort: true, watch: null, hmr: false },
    plugins: [...plugins, plugin],
  }
}

function sourceSummary() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
  const paths = [
    'code/studio-config.mjs', 'code/package.json', 'code/package-lock.json',
    'code/studio-prototype/index.html', 'code/studio-prototype/vite.config.mjs', 'code/studio-prototype/package*.json',
    'code/studio-prototype/src', 'code/studio-prototype/local', 'code/agent-v1/server', 'code/agent-v1/ui',
    'code/kernel', 'code/lib', 'code/software_engineering_templates',
  ]
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths)
    .split('\0').filter(name => name && !/(?:^|\/)(?:\.[^/]+|node_modules|test)(?:\/|$)/.test(name))
  const hash = createHash('sha256')
  for (const file of [...new Set(files)].sort()) {
    const target = assertLocalPath(join(root, file))
    if (!existsSync(target)) continue
    hash.update(file + '\0' + createHash('sha256').update(readFileSync(target)).digest('hex') + '\n')
  }
  return { head: git('rev-parse', 'HEAD').trim(), sha256: hash.digest('hex'), filesConsidered: files.length, node: process.version }
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true }
  catch (error) { if (error.code !== 'ESRCH') throw error; return false }
}

function sameInstance(a, b) {
  return a?.schema === schema && b?.schema === schema && a.id === b.id && a.pid === b.pid
}

export async function liveStudio() {
  prepareDataRoot(dataRoot, { create: false })
  const record = currentRecord()
  if (!alive(record?.pid) || !sameInstance(record, readJson(readyFile))) throw fail('STUDIO_NOT_READY')
  const response = await fetch(origin + identityRoute, { redirect: 'error', signal: AbortSignal.timeout(2000) })
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) throw fail('STUDIO_IDENTITY_MISMATCH')
  const instance = await response.json()
  if (!sameInstance(record, instance)) throw fail('STUDIO_IDENTITY_MISMATCH')
  return { ...record, ...instance }
}

export async function loadStudioModules(plan) {
  const load = file => import(pathToFileURL(join(plan.cwd, file)).href)
  const [{ createServer }, { default: original }, { studioKernel }, { releaseService }] = await Promise.all([
    load('node_modules/vite/dist/node/index.js'), load('vite.config.mjs'),
    load('local/kernel-service.mjs'), load('local/service.mjs'),
  ])
  return { createServer, original, studioKernel, releaseService }
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export function studioFingerprints() {
  const files = [
    'code/kernel/gen/prompts.mjs', 'code/kernel/gen/thin-prompt.mjs', 'code/kernel/gen/design.mjs',
    'code/kernel/gen/view-design.mjs', 'code/kernel/gen/product-review.mjs', 'code/kernel/gen/semantic-draft.mjs',
    'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/usage.mjs', 'code/kernel/ui-check.mjs',
    'code/agent-v1/server/core/kernel-trial.mjs', 'code/agent-v1/server/knowledge/product-review-retrieval.mjs',
    'code/studio-prototype/src/kernel-resume.mjs', 'code/studio-prototype/src/KernelConversation.jsx',
  ]
  return Object.fromEntries(files.map(file => [file, sha256(readFileSync(assertLocalPath(join(root, file))))]))
}

export async function promptFingerprints() {
  const prompts = await import('../../../code/kernel/gen/prompts.mjs')
  return Object.fromEntries(Object.entries(prompts).filter(([, value]) => typeof value === 'string')
    .map(([name, value]) => [name, sha256(value)]))
}

export function createWriteTracker() {
  const active = new Set()
  let closing = false
  return {
    beginClosing() { closing = true },
    status() {
      return {
        writesInFlight: active.size,
        disconnectedWritesInFlight: [...active].filter(write => write.disconnected).length,
        closing,
      }
    },
    middleware(req, res, next) {
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
          !/^\/(?:api\/|__build(?:[/?]|$))/.test(req.url)) return next()
      if (closing) return res.writeHead(503).end()
      const write = { disconnected: false }
      active.add(write)
      res.once('close', () => { write.disconnected = !res.writableFinished })
      const settled = () => active.delete(write)
      res.once('finish', settled)
      // Studio ends these responses after the handler settles its writes, even
      // when the disconnected socket will never emit a response finish event.
      const end = res.end
      res.end = function (...args) {
        try { return end.apply(this, args) }
        finally { settled() }
      }
      next()
    },
  }
}

export function pendingReleaseJobs(directory) {
  let entries
  try { entries = readdirSync(assertLocalPath(directory), { withFileTypes: true }) }
  catch (error) { return error.code === 'ENOENT' ? 0 : 1 }
  return entries.filter(entry => {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(entry.name)) return false
    try { return !['ready', 'failed'].includes(readJson(join(directory, entry.name, 'status.json'))?.stage) }
    catch { return true }
  }).length
}

async function serve(id) {
  const plan = buildLaunchPlan()
  const record = readJson(processFile)
  if (record?.id !== id || Object.entries(plan.environment).some(([key, value]) => process.env[key] !== value)) {
    throw fail('STUDIO_LAUNCH_CONTEXT')
  }
  prepareDataRoot(dataRoot, { create: false })
  const { options } = readStudioConfig()
  if (!samePath(options.dataRoot, dataRoot) || options.newTrialBackend !== 'kernel' || options.port !== port) {
    throw fail('DATA_ROOT_MISMATCH')
  }
  const model = resolveModelConfig(options.env)
  if (!model.apiKey || model.model !== 'deepseek-flash') throw fail('DEEPSEEK_FLASH_UNAVAILABLE')
  const { createServer, original, studioKernel, releaseService } = await loadStudioModules(plan)
  const fingerprints = { files: studioFingerprints(), prompts: await promptFingerprints() }
  if (JSON.stringify(record.source.fingerprints) !== JSON.stringify(fingerprints)) throw fail('STUDIO_SOURCE_CHANGED')
  const identity = { schema, id, pid: process.pid, readyAt: now(), fingerprintSha256: sha256(JSON.stringify(fingerprints)) }
  const writes = createWriteTracker()
  const releasesDir = join(dataRoot, 'releases')
  const status = () => ({ ...writes.status(), releaseJobsInFlight: pendingReleaseJobs(releasesDir) })
  let kernel, releases
  const plugin = {
    name: 'intent-ui-isolated-studio',
    configureServer(server) {
      kernel = studioKernel({ dataRoot })
      releases = releaseService(releasesDir)
      server.middlewares.use((req, res, next) => {
        if (req.method === 'GET' && req.url === identityRoute && req.headers.host === host + ':' + port) {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          return res.end(JSON.stringify({ ...identity, ...status() }))
        }
        writes.middleware(req, res, next)
      })
      server.middlewares.use(kernel.handler)
      server.middlewares.use('/__build', releases.handler)
    },
  }
  let server, timer
  try {
    server = await createServer(isolatedViteConfig(original, plan, plugin))
    await server.listen()
    const address = server.httpServer.address()
    if (address.address !== host || address.port !== port) throw fail('LISTENER_MISMATCH')
    saveJson(readyFile, identity)
    log(logFile, { event: 'ready', ...identity })
    await new Promise(resolveStop => {
      timer = setInterval(() => {
        if (readJson(stopFile)?.id !== id) return
        writes.beginClosing()
        const { writesInFlight, releaseJobsInFlight } = status()
        if (!writesInFlight && !releaseJobsInFlight) resolveStop()
      }, 250)
    })
  } finally {
    clearInterval(timer)
    await server?.close()
    await kernel?.close()
    await releases?.close()
  }
  log(logFile, { event: 'stopped', id, pid: process.pid })
}

async function waitUntil(check, code) {
  for (let n = 0; n < 120; n++) {
    const result = await check()
    if (result) return result
    await delay(250)
  }
  throw fail(code)
}

async function start() {
  const previous = currentRecord()
  if (alive(previous?.pid)) return liveStudio()
  prepareDataRoot(dataRoot)
  const plan = buildLaunchPlan()
  const id = randomUUID()
  const fingerprints = { files: studioFingerprints(), prompts: await promptFingerprints() }
  const record = { schema, id, startedAt: now(), origin, dataRoot, source: { ...sourceSummary(), fingerprints } }
  saveJson(processFile, record)
  const child = spawn(process.execPath, [import.meta.filename, 'serve', id], {
    cwd: plan.cwd, env: { ...process.env, ...plan.environment },
    windowsHide: plan.windowsHide, detached: plan.detached, stdio: 'ignore',
  })
  let spawnError
  child.once('error', error => { spawnError = error })
  if (!child.pid) {
    await delay(100)
    throw spawnError ?? fail('STUDIO_SPAWN_FAILED')
  }
  const running = { ...record, pid: child.pid }
  saveJson(processFile, running)
  log(logFile, { event: 'spawned', ...running })
  child.unref()
  return waitUntil(() => {
    if (spawnError) throw spawnError
    if (!alive(running.pid)) throw fail('STUDIO_START_EXITED')
    if (sameInstance(running, readJson(readyFile))) return liveStudio()
  }, 'STUDIO_START_TIMEOUT')
}

async function stop() {
  const running = await liveStudio()
  if (running.writesInFlight || running.releaseJobsInFlight) throw fail('STUDIO_WRITES_IN_PROGRESS')
  saveJson(stopFile, { id: running.id, at: now() })
  await waitUntil(() => !alive(running.pid), 'STUDIO_STOP_TIMEOUT')
  return { id: running.id, pid: running.pid, stopped: true }
}

async function main([command, id]) {
  if (command === 'prepare') return buildLaunchPlan()
  if (command === 'serve') {
    try { return await serve(id) }
    catch (error) {
      log(logFile, { event: 'launch-error', id, pid: process.pid, code: safeCode(error) })
      throw error
    }
  }
  if (command === 'status') return liveStudio()
  if (!['start', 'stop', 'restart'].includes(command)) throw fail('USE_PREPARE_START_STATUS_STOP_OR_RESTART')
  const lease = join(import.meta.dirname, 'studio-launch.lock')
  saveJson(lease, { pid: process.pid, at: now() }, { exclusive: true })
  try {
    if (command === 'stop') return await stop()
    if (command === 'restart' && alive(currentRecord()?.pid)) await stop()
    return await start()
  } finally { unlinkSync(lease) }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).then(value => {
    if (value) console.log(JSON.stringify(value, null, 2))
  }).catch(error => {
    console.error(safeCode(error))
    process.exitCode = 1
  })
}
