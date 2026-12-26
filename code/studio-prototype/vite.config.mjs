import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export function studioViteConfig({ kernelOptions, registerClose } = {}) {
  async function localGeneration(server) {
    const { studioKernel } = await import(
      pathToFileURL(resolve(server.config.root, 'local/kernel-service.mjs')).href
    )
    const kernel = studioKernel({ options: kernelOptions })
    server.middlewares.use(kernel.handler)
    const close = () => kernel.close()
    if (registerClose) registerClose(close)
    else server.httpServer?.once('close', () => void close())
  }
  return defineConfig({
    build: {
      outDir: 'dist/client',
      cssCodeSplit: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replaceAll('\\', '/')
            if (normalized.includes('/node_modules/@phosphor-icons/react/')) return 'icons'
            if (normalized.includes('/node_modules/react/') ||
                normalized.includes('/node_modules/react-dom/') ||
                normalized.includes('/node_modules/scheduler/')) return 'react-vendor'
          },
        },
      },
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
}

export default defineConfig(() => studioViteConfig())
