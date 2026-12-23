import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export async function render(root, src, nodePaths = []) {
  const { outputFiles } = await build({
    absWorkingDir: src,
    nodePaths,
    entryPoints: ['main.jsx'],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: true,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const { title, en } = JSON.parse(await readFile(join(root, 'release.json'), 'utf8'))
  const style = await readFile(join(root, 'src', 'app.css'), 'utf8')
  return `<!doctype html><html lang="${en ? 'en' : 'zh-CN'}"><head><meta charset="utf-8"><title>${title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</title><style>${style}</style></head><body><div id="root"></div><script>${script}</script></body></html>`
}
if (import.meta.main) {
  const root = fileURLToPath(new URL('./', import.meta.url))
  await writeFile(join(root, 'ui/index.html'), await render(root, join(root, 'src')))
}
