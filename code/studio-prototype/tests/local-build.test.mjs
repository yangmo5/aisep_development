import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempDisposableSync, readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { releaseService } from '../local/service.mjs'
import { create } from '../src/model.mjs'
import { snapshot } from '../src/release.mjs'

async function useServer(root, fn) {
  const service = releaseService(root),
    server = createServer(service.handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  async function api(path = '', body, status = 200) {
    const r = await fetch(
      origin + '/' + path,
      body
        ? {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin },
            body: JSON.stringify(body),
          }
        : {},
    )
    const json = await r.json()
    assert.equal(r.status, status, json.error)
    return json
  }
  try {
    await fn(api, origin)
  } finally {
    await service.close()
    await new Promise((r) => server.close(r))
  }
}
async function session(site, login, password) {
  const r = await fetch(site + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login, password }),
  })
  assert.equal(r.status, 200)
  const cookie = r.headers.get('set-cookie').split(';')[0]
  return async (path, data) => {
    const resp = await fetch(site + path, {
      headers: { cookie, 'content-type': 'application/json' },
      ...(data && { method: 'POST', body: JSON.stringify(data) }),
    })
    return path === '/' ? resp.text() : resp.json()
  }
}
const confirmed = { confirmed: true }
for (const kind of ['price', 'board', 'music'])
  test(`local ${kind} build, clean archive, application and restart`, { timeout: 100000 }, async () => {
    using scratch = mkdtempDisposableSync(join(tmpdir(), 'studio-build-'))
    const p = create(kind, true)
    p.drafts.a = { text: 'private test draft' }
    p.rows.push({ body: 'do not export this row' })
    if (kind !== 'music') {
      p.rules = kind === 'board' ? { review: 'students' } : { rate: 15, threshold: 100, rebate: 10 }
      p.versions.push({ ...p.rules })
    }
    const spec = snapshot(p, kind === 'music'),
      password = crypto.randomUUID()
    let id
    await useServer(scratch.path, async (api, origin) => {
      await api('', { spec }, 409)
      await api('', { ...confirmed, spec: { ...spec, rows: p.rows } }, 400)
      assert.equal(readdirSync(scratch.path).length, 0)
      const initial = await api('', { spec, ...confirmed }, 202)
      id = initial.id
      let job = initial
      for (let i = 0; i < 500 && !['ready', 'failed'].includes(job.stage); i++) {
        await pause(150)
        job = await api(id)
      }
      assert.equal(job.stage, 'ready', JSON.stringify(job))
      assert.equal(job.report.passed, true)
      assert.ok(!job.url)
      const { text } = await api(id + '/source?file=src/rules.mjs')
      assert.match(text, /export const rules/)
      assert.doesNotMatch(
        (await api(id + '/source?file=release.json')).text,
        /do not export|private test draft|turns|actor/,
      )
      const folder = join(scratch.path, id),
        archive = join(folder, 'source.zip')
      const listing = execFileSync(
        process.platform === 'win32' ? 'tar.exe' : 'unzip',
        process.platform === 'win32' ? ['-tf', archive] : ['-Z1', archive],
        { encoding: 'utf8' },
      )
      assert.doesNotMatch(listing, /\.sqlite|node_modules|\.env|data\//)
      assert.match(listing, /ui\/index.html/)
      assert.match(listing, /app\/server.mjs/)
      assert.doesNotMatch(
        readFileSync(join(folder, 'application/ui/index.html'), 'utf8'),
        /do not export|private test draft|合奏排练/,
      )
      await api(id + '/deploy', {}, 409)
      if (kind !== 'price') await api(id + '/deploy', confirmed, 400)
      const student = { ...confirmed, login: 'learner', password, role: 'student' }
      const { url } = await api(id + '/deploy', kind === 'price' ? confirmed : student)
      assert.ok(url.startsWith('http://127.0.0.1:'))
      if (kind === 'price') assert.match(await (await fetch(url)).text(), /折扣计算器/)
      else {
        const first = await session(url, 'learner', password)
        assert.match(await first('/'), /id="root"/)
        if (kind === 'board') {
          const add = (login, role) => api(id + '/account', { ...student, login, role })
          await add('reader', 'student')
          await add('reviewer', 'teacher')
          const reader = await session(url, 'reader', password),
            teacher = await session(url, 'reviewer', password)
          assert.deepEqual((await reader('/api/q/feed')).rows, [])
          assert.equal((await first('/api/cmd/post', { body: 'Question' })).status, 'ok')
          assert.deepEqual((await reader('/api/q/feed')).rows, [])
          assert.equal((await teacher('/api/cmd/post', { body: 'Announcement' })).status, 'ok')
          assert.deepEqual(
            (await reader('/api/q/feed')).rows.map((r) => r.body),
            ['Announcement'],
          )
          assert.equal((await teacher('/api/cmd/approve', { id: 1 })).status, 'ok')
          assert.deepEqual(
            (await reader('/api/q/feed')).rows.map((r) => r.body),
            ['Announcement', 'Question'],
          )
        } else {
          assert.match(await (await fetch(url)).text(), /Sign in/)
          assert.equal(
            (await first('/api/cmd/reserve', { date: '2030-04-05', start: 9, end: 10 })).status,
            'ok',
          )
          assert.equal(
            (await first('/api/cmd/reserve', { date: '2030-04-05', start: 12, end: 13 })).status,
            'denied',
          )
          assert.equal((await first('/api/q/schedule')).rows.length, 1)
        }
      }
      const zip = await fetch(origin + '/' + id + '/download')
      assert.equal(zip.status, 200)
      assert.deepEqual(Buffer.from(await zip.arrayBuffer()), readFileSync(archive))
      assert.ok(!readFileSync(join(folder, 'status.json'), 'utf8').includes(password))
      assert.equal((await api(id + '/stop', confirmed)).url, undefined)
    })
    await useServer(scratch.path, async (api) => {
      assert.equal((await api(id)).stage, 'ready')
      const { url } = await api(id + '/deploy', confirmed)
      if (kind !== 'price') {
        const user = await session(url, 'learner', password)
        const rows = (await user('/api/q/' + (kind === 'board' ? 'feed' : 'schedule'))).rows
        assert.equal(rows.length, kind === 'board' ? 2 : 1)
      } else assert.equal((await fetch(url)).status, 200)
    })
  })
