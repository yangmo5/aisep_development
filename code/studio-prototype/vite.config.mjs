import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

async function localGeneration(server) {
  const { releaseService } = await import(
    pathToFileURL(resolve(server.config.root, 'local/service.mjs')).href
  )
  const { studioKernel } = await import(
    pathToFileURL(resolve(server.config.root, 'local/kernel-service.mjs')).href
  )
  const kernel = studioKernel()
  server.middlewares.use(kernel.handler)
  server.httpServer?.once('close', () => void kernel.close())
  const service = releaseService()
  server.middlewares.use('/__build', service.handler)
  server.httpServer?.once('close', () => void service.close())
}
export default defineConfig({
  build: {
    outDir: 'dist/client',
  },
  optimizeDeps: {
    include: ['react', 'react-dom/client'],
  },
  server: {
    host: '127.0.0.1',
    port: 4327,
    fs: { allow: [import.meta.dirname, resolve(import.meta.dirname, '../agent-v1/ui')] },
    strictPort: true,
    warmup: {
      clientFiles: ['./src/main.jsx'],
    },
  },
  plugins: [
    react(),
    {
      name: 'local-studio',
      configureServer: localGeneration,
      configurePreviewServer: localGeneration,
    },
  ],
})
