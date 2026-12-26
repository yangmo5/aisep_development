import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import * as launcher from './studio-launch.mjs'

class Response extends EventEmitter {
  writableFinished = false
  statusCode = 200
  writeHead(status) { this.statusCode = status; return this }
  end(value) { this.value = value; return this }
}

const conversation = { method: 'POST', url: '/api/projects/p_20261223_000001/requirement-space/conversation' }

test('a disconnected client remains in flight until the handler ends its response', () => {
  const writes = launcher.createWriteTracker()
  const first = new Response(), second = new Response()
  writes.middleware(conversation, first, () => {})
  writes.middleware(conversation, second, () => {})
  first.emit('close')
  assert.deepEqual(writes.status(), { writesInFlight: 2, disconnectedWritesInFlight: 1, closing: false })
  second.end('done')
  second.writableFinished = true
  second.emit('finish')
  second.emit('close')
  assert.deepEqual(writes.status(), { writesInFlight: 1, disconnectedWritesInFlight: 1, closing: false })
  assert.equal(first.end('saved after disconnect'), first)
  first.end()
  assert.deepEqual(writes.status(), { writesInFlight: 0, disconnectedWritesInFlight: 0, closing: false })
})

test('draining lets existing handlers and read probes finish and rejects new writes', () => {
  const writes = launcher.createWriteTracker()
  const active = new Response(), late = new Response()
  writes.middleware(conversation, active, () => {})
  writes.beginClosing()
  writes.middleware(conversation, late, () => assert.fail('write admitted during drain'))
  writes.middleware({ ...conversation, method: 'GET' }, new Response(), () => {})
  assert.equal(late.statusCode, 503)
  assert.deepEqual(writes.status(), { writesInFlight: 1, disconnectedWritesInFlight: 0, closing: true })
  active.end('saved')
  assert.deepEqual(writes.status(), { writesInFlight: 0, disconnectedWritesInFlight: 0, closing: true })
})

test('a release stays in flight after the HTTP acknowledgement until durable terminal status', t => {
  const directory = mkdtempSync(join(realpathSync.native(tmpdir()), 'intent-ui-release-count-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const job = join(directory, '22222222-2222-4222-8222-222222222222')
  mkdirSync(job)
  const file = join(job, 'status.json')
  assert.equal(launcher.pendingReleaseJobs(directory), 1)
  writeFileSync(file, '{"stage":"generate"}')
  assert.equal(launcher.pendingReleaseJobs(directory), 1)
  writeFileSync(file, '{')
  assert.equal(launcher.pendingReleaseJobs(directory), 1)
  writeFileSync(file, '{"stage":"ready"}')
  assert.equal(launcher.pendingReleaseJobs(directory), 0)
})
