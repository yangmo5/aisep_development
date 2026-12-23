// Distribute the design study without the dev server. No trial data is embedded.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const root = 'dist/client'
const asset = (file) => readFileSync(join(root, file))
let html = asset('index.html').toString()
html = html.replace(
  /<script [^>]*src="([^"]+)"[^>]*><\/script>/,
  (_, file) =>
    `<script type="module">${asset(file)
      .toString()
      .replaceAll(/<\/script/gi, '<\\/script')}</script>`,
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
