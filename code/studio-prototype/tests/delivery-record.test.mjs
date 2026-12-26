import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { transformSync } from 'esbuild'
import * as library from '../src/kernel-library.mjs'

const hooks = registerHooks({
  load(url, env, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.jsx')) return next(url, env)
    return {
      format: 'module',
      shortCircuit: true,
      source: transformSync(readFileSync(fileURLToPath(url), 'utf8'), { format: 'esm', loader: 'jsx' }).code,
    }
  },
})
const { findingText, measurementText } = await import('../src/ProductDesign.jsx')
hooks.deregister()

test('delivery shows only exact packages for the selected adopted or historic revision', () => {
  const releases = [
    { id:'previous', number:1, hash:'rules-a', pageHash:'page-a', integrity:'verified', matches:false },
    { id:'previous-page', number:2, hash:'rules-b', pageHash:'page-a', integrity:'verified', matches:false },
    { id:'older-bundle', number:2, hash:'rules-b', pageHash:'page-b', integrity:'verified', matches:false },
    { id:'matched', number:2, hash:'rules-b', pageHash:'page-b', integrity:'verified', matches:true },
    { id:'changed', number:2, hash:'rules-b', pageHash:'page-b', integrity:'changed', matches:true },
  ]
  const revision = { state:'current', number:2, hash:'rules-b', pageHash:'page-b' }
  const { exact, other } = library.deliveryPackages(releases, revision)
  assert.deepEqual(exact.map(({id}) => id), ['matched'])
  assert.deepEqual(other.map(({id}) => id), ['previous','previous-page','older-bundle','changed'])
  assert.equal(library.packageRelation(releases[1], revision), 'otherPage')
  assert.equal(library.packageRelation(releases[2], revision), 'otherBundle')
  assert.equal(library.packageRelation(releases[3], revision), 'exact')
  assert.equal(library.packageRelation(releases[4], revision), 'changed')
  assert.equal(library.packageRelation({ ...releases[3], number:1 }, revision), 'otherRevision')
  assert.equal(library.deliveryPackages(releases, { ...revision, state:'preview' }).exact.length, 0)
  assert.equal(library.deliveryPackages(releases, undefined).exact.length, 0)
})

test('shared viewport finding and limitation helpers translate host messages in English mode safely', () => {
  const en = (_, english) => english
  assert.match(findingText('page-horizontal-overflow · 让页面容器和列随可用宽度收缩或换行。宽表格和图形可放在局部横向滚动区。', en),
    /Horizontal overflow · Allow columns and containers to shrink or wrap/)
  assert.match(measurementText('1280×800 在等待上限内未稳定，以下是当时的布局快照。', en),
    /1280×800 The page did not settle in time/)
  assert.equal(findingText(null, en), '')
  assert.equal(measurementText(undefined, en), '')
})
