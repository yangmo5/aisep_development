import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareFiles, jsonSourceRange, pageObservation } from '../src/kernel-rules-sources.mjs'
import {
  compareRules, comparisonBase, pickRule, revisionChoices, revisionFor, sourceRequest,
} from '../src/kernel-rules.mjs'

const spec = (number, request, commands = [], appearances) => ({ number, request, appearances, contract: {
  commands, roles: ['member'], entities: [], queries: [], invariants: [],
} })

test('exact version selection keeps business snapshots, page revisions and preview separate', () => {
  const kernel = {
    history: [spec(1, 'first', [], ['restyle-one', 'restyle-two'])],
    current: spec(2, 'business', [], ['restyle-current']),
    preview: spec(3, 'preview'),
  }
  const revisions = revisionChoices(kernel, [{ requestId: 'blocked', status: 'blocked' }], true)
  const resolve = (id) => revisionFor(revisions, id)
  assert.equal(resolve('missing'), undefined)
  assert.equal(resolve('blocked').spec, undefined)
  assert.equal(comparisonBase(resolve('preview'), revisions).requestId, 'restyle-current')
  assert.equal(comparisonBase(resolve('business'), revisions).requestId, 'restyle-two')
  assert.equal(comparisonBase(resolve('restyle-two'), revisions).requestId, 'restyle-one')
  assert.equal(sourceRequest(resolve('preview')), 'preview')
  assert.equal(sourceRequest(resolve('restyle-two')), 'restyle-two')
  assert.equal(sourceRequest(resolve('business')), 'business')
  assert.equal(sourceRequest(resolve('restyle-current')), undefined)
  assert.equal(sourceRequest(resolve('blocked')), null)
})

test('stable IDs drive meaningful differences and a stale array index never selects another rule', () => {
  const command = { id: 'start', roles: ['member'], guard: ['lte', ['input', 'amount'], 200], sources: ['first'] }
  const other = { id: 'cancel', roles: ['member'], guard: true, sources: ['other'] }
  const old = spec(1, 'first', [command, other])
  const current = spec(2, 'next', [{ ...other, sources: ['different'] }, { ...command, guard: ['lte', ['input', 'amount'], 500] }])
  const delta = compareRules(old, current)
  assert.deepEqual(delta.unchanged.map(({ id }) => id).sort(), ['cancel', 'member'])
  assert.deepEqual(delta.changed.map(({ id, fields }) => ({ id, fields })), [
    { id: 'start', fields: [{ suffix: '/guard/2', before: 200, after: 500 }] },
  ])
  assert.equal(delta.changed[0].old.path, '/commands/0')
  assert.equal(delta.changed[0].current.path, '/commands/1')
  const stale = pickRule(current.contract, { kind: 'commands', id: 'start', path: '/commands/0/guard' })
  assert.equal(stale.pathMissing, true)
  assert.equal(stale.sourcePath, '/commands/1')
  const named = pickRule(current.contract, { path: 'commands.start.guard[2]' })
  assert.equal(named.sourcePath, '/commands/1/guard/2')
})

test('JSON source locations follow exact paths through repeated values and escaped keys', () => {
  const text = [
    '{', '  "first": { "cost": 500 },', '  "commands": [', '    {"id":"first", "guard": 500},',
    '    {"id":"next",', '     "guard":["lte",', '       ["input", "a~/b"],', '       500', '     ]}', '  ],',
    '  "a~/b": 500', '}',
  ].join('\n')
  assert.deepEqual(jsonSourceRange(text, '/commands/1/guard/2'), [8, 8])
  assert.deepEqual(jsonSourceRange(text, '/commands/1/guard'), [6, 9])
  assert.deepEqual(jsonSourceRange(text, '/a~0~1b'), [11, 11])
  assert.equal(jsonSourceRange(text, '/commands/2'), null)
  assert.equal(jsonSourceRange('<source>', '/commands/1/guard'), null)
})

test('file evidence ignores planned and tombstone entries and binds page checks to request and page hash', () => {
  const before = [{ path: 'ui/index.html', hash: 'old' }, { path: 'contract.json', hash: 'a' }, { path: 'extern/out.mjs', hash: 'x' }]
  const after = [{ path: 'ui/index.html', hash: 'new' }, { path: 'contract.json', hash: 'a' },
    { path: 'extern/out.mjs', change: 'removed', previousHash: 'x' }, { path: 'runtime/runtime.mjs', hash: 'r', available: 'expected' }]
  assert.deepEqual(compareFiles(before, after).map(({ path, status }) => [path, status]), [
    ['extern/out.mjs', 'removed'], ['ui/index.html', 'changed'], ['contract.json', 'unchanged'],
  ])
  const revision = { requestId: 'appearance', pageHash: 'new' }
  const pageCheck = { requestId: 'appearance', pageHash: 'new', sizes: [] }
  assert.equal(pageObservation({ pageCheck, revision }), pageCheck)
  assert.equal(pageObservation({ pageCheck: { ...pageCheck, pageHash: 'old' }, revision }), null)
  assert.equal(pageObservation({ pageCheck: { ...pageCheck, requestId: 'original' }, revision }), null)
})
