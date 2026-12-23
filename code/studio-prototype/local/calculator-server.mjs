import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'

export async function start({ port = 4390 } = {}) {
  const page = readFileSync(new URL('../ui/index.html', import.meta.url))
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/') {
      res.writeHead(404).end()
      return
    }
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      .end(page)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
if (import.meta.main) console.log((await start()).url)
