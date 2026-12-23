import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import { Store } from '../../agent-v1/server/store.mjs'

const exec = promisify(execFile)
const entry = fileURLToPath(new URL('../local/start.mjs', import.meta.url))
const legacyEntry = fileURLToPath(new URL('../../studio.mjs', import.meta.url))

test('the default launcher serves React and Kernel on one port and only reuses matching Studio instances', { timeout: 60000 }, async (t) => {
  const scratch = await mkdtemp(resolve(tmpdir(), 'aisep-studio-start-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))

  const dataDir = join(scratch, '本地 项目')
  const otherDir = join(scratch, 'other')
  const env = { ...process.env, AISEP_STUDIO_TRIAL_BACKEND: 'legacy', AISEP_GENERATION_EXECUTOR: 'internal', DEEPSEEK_API_KEY: '' }
  const options = { env, cwd: scratch, windowsHide: true, timeout: 15000 }
  const args = [`--data-dir=${dataDir}`, '--workflow=classic']
  const run = (...values) => exec(process.execPath, values, options)

  const { stdout } = await run(entry, ...args, '--port=0', '--check-config')
  const summary = JSON.parse(stdout)
  assert.equal(summary.frontend, 'react')
  assert.equal(summary.newTrialBackend, 'kernel')
  assert.equal(summary.port, 0)
  assert.equal(summary.dataRoot, dataDir)
  await assert.rejects(stat(dataDir), { code: 'ENOENT' })

  const store = new Store({ dataRoot: dataDir })
  const existing = store.createProject({ title: 'Existing project' })
  // IPC reaches the launcher shutdown handler on Windows, where child.kill() terminates it.
  const signalBridge = 'data:text/javascript,' + encodeURIComponent(`
    process.once('message', () => {
      process.disconnect()
      process.emit('SIGTERM')
    })
  `)
  const child = spawn(process.execPath, ['--import', signalBridge, entry, ...args, '--port=0', '--reuse'], {
    ...options, timeout: 50000, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const done = once(child, 'close')
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
  const lines = createInterface({ input: child.stdout })

  let port
  try {
    let base
    for await (const line of lines) {
      base = line.match(/^AISEP Studio (http:\/\/127\.0\.0\.1:\d+)\s/u)?.[1]
      if (base) break
    }
    assert.ok(base, stderr || 'Studio exited before it was ready')
    port = Number(new URL(base).port)
    const request = (path, init) => fetch(base + path, { signal: AbortSignal.timeout(10000), ...init })
    const landing = await request('/', { headers: { accept: 'text/html' } })
    assert.equal(landing.status, 200)
    assert.match(await landing.text(), /<title>AISEP · Studio<\/title>/u)
    const health = await (await request('/api/health')).json()
    assert.deepEqual(Object.keys(health).sort(), ['ok', 'studioInstanceId'])
    assert.equal(health.ok, true)
    assert.match(health.studioInstanceId, /^[0-9a-f]{64}$/u)
    assert.equal((await request('/api/health', { headers: { origin: 'https://example.invalid' } })).status, 403)

    const occupied = `--port=${port}`
    const match = await run(entry, ...args, occupied, '--reuse')
    assert.match(match.stdout, /already running/u)
    for (const change of ['--workflow=workflow-v3', `--data-dir=${otherDir}`]) {
      await assert.rejects(run(entry, ...args, occupied, '--reuse', change), /busy or runs a different configuration/u)
    }
    await assert.rejects(exec(process.execPath, [legacyEntry, ...args, occupied, '--reuse'], {
      ...options, env: { ...env, AISEP_STUDIO_TRIAL_BACKEND: 'kernel' },
    }), /busy or runs a different configuration/u)
    await assert.rejects(run(entry, `--data-dir=${otherDir}`, occupied), /EADDRINUSE/u)
    await assert.rejects(stat(otherDir), { code: 'ENOENT' })

    assert.deepEqual((await (await request('/api/projects')).json()).projects, [])
    const workbench = (id) => `/api/projects/${id}/requirement-space/workbench`
    assert.equal((await request(workbench(existing.id))).status, 404)
    assert.deepEqual(store.readProject(existing.id), existing)
    const response = await request('/api/projects', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ title: 'Launch smoke' }),
    })
    assert.equal(response.status, 200)
    const { project } = await response.json()
    assert.equal(project.trialBackend, 'kernel')
    assert.equal((await request(workbench(project.id))).status, 200)
    const unconfirmed = await request('/__build', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: '{}',
    })
    assert.equal(unconfirmed.status, 409)
    assert.equal((await unconfirmed.json()).error, 'CONFIRMATION_REQUIRED')
  } finally {
    lines.close()
    if (child.connected) child.send('shutdown')
    assert.deepEqual(await done, [0, null], stderr)
  }

  const released = createServer()
  await once(released.listen(port, '127.0.0.1'), 'listening')
  released.close()
  await once(released, 'close')
})
