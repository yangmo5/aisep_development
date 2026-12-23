import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readStudioConfig } from '../../studio-config.mjs'

async function canReuse({ host, port, studioInstanceId }) {
  try {
    const response = await fetch(`http://${host}:${port}/api/health`, {
      redirect: 'error', signal: AbortSignal.timeout(2000),
    })
    const health = response.ok && await response.json()
    if (health?.ok === true && health.studioInstanceId === studioInstanceId) return true
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return false
  }
  throw new Error(`Port ${port} is busy or runs a different configuration. Choose another port or stop that instance first.`)
}

async function loadVite() {
  try {
    const [{ createServer }, { studioViteConfig }] = await Promise.all([
      import('vite'),
      import('../vite.config.mjs'),
    ])
    return { createServer, studioViteConfig }
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
    throw new Error('Local React Studio dependencies are missing. Run npm ci in code/studio-prototype, then retry.')
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    port: { type: 'string' }, 'data-dir': { type: 'string' }, workflow: { type: 'string' },
    'check-config': { type: 'boolean' }, reuse: { type: 'boolean' },
  } })
  const { options, summary } = readStudioConfig({
    frontend: 'react', overrides: { ...values, dataDir: values['data-dir'] },
  })
  if (values['check-config']) {
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  const { host, port } = options
  if (values.reuse && port && await canReuse(options)) {
    console.log(`AISEP Studio http://${host}:${port} · already running`)
    return
  }

  const { createServer, studioViteConfig } = await loadVite()
  let vite, closeServices
  const http = createHttpServer((req, res) => {
    if (vite) vite.middlewares(req, res)
    else res.writeHead(503).end()
  })
  function close() {
    const stopListening = http.listening && new Promise((resolve, reject) => {
      http.close((error) => error ? reject(error) : resolve())
      http.closeAllConnections()
    })
    return Promise.all([stopListening, vite?.close(), closeServices?.()])
  }

  let actualPort
  try {
    // Reserve the port before Vite opens the project store. The HMR socket uses the same listener.
    await once(http.listen(port, host), 'listening')
    actualPort = http.address().port
    const config = studioViteConfig({
      kernelOptions: options,
      registerClose: (close) => { closeServices = close },
    })
    vite = await createServer({
      ...config,
      configFile: false,
      envFile: false,
      root: fileURLToPath(new URL('../', import.meta.url)),
      server: { ...config.server, host, port: actualPort, middlewareMode: true, hmr: { server: http }, watch: null },
    })
  } catch (error) {
    await close()
    throw error
  }

  const shutdown = () => {
    process.off('SIGINT', shutdown)
    process.off('SIGTERM', shutdown)
    void close().catch((error) => {
      console.error(`Studio shutdown failed. ${error.message}`)
      process.exitCode = 1
    })
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  console.log(`AISEP Studio http://${host}:${actualPort} · requirements workflow ${summary.workflow} · narrative gate ${summary.narrativeGate}`)
}

main().catch((error) => {
  console.error(`Studio startup failed. ${error.message}`)
  process.exitCode = 1
})
