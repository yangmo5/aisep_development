// Distribute the design study without the dev server. No trial data is embedded.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'

const root = 'dist/client'
const asset = (file) => readFileSync(join(root, file))
const { outputFiles } = await build({
  entryPoints: ['src/main.jsx'],
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  jsx: 'automatic',
  write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'ignore-css',
      setup(builder) {
        builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }))
      },
    },
  ],
})
const script = outputFiles[0].text.replaceAll(/<\/script/gi, '<\\/script')

let html = asset('index.html').toString()
html = html.replace(/\s*<link [^>]*rel="modulepreload"[^>]*>\s*/g, '\n')
html = html.replace(
  /<script [^>]*src="([^"]+)"[^>]*><\/script>/,
  () => `<script type="module">${script}</script>`,
)
html = html.replace(/<link [^>]*href="([^"]+\.css)"[^>]*>/, (_, file) => {
  const css = asset(file)
    .toString()
    .replace(
      /url\(["']?(\/assets\/[^"')]+\.woff2)["']?\)/g,
      (_, font) => `url('data:font/woff2;base64,${asset(font).toString('base64')}')`,
    )
  return `<style>${css}</style>`
})
const notices = [
  'src/inter/LICENSE.txt',
  'src/noto-sc/LICENSE.txt',
  'node_modules/@phosphor-icons/react/LICENSE',
  'node_modules/react/LICENSE',
  'node_modules/react-dom/LICENSE',
  'node_modules/scheduler/LICENSE',
]
  .map((path) => readFileSync(path, 'utf8'))
  .join('\n')
if (html.includes('/assets/') || !html.includes('data:font/woff2'))
  throw new Error('Offline file contains unresolved assets')
writeFileSync('dist/AISEP.html', html + `\n<!--\n${notices.replaceAll('--', '—')}\n-->`)
