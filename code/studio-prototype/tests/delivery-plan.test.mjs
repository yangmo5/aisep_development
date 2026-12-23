import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempDisposableSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deliveryPlan } from '../src/delivery-plan.mjs'
import { checkBeforeGeneration } from '../local/preflight.mjs'
import { contractFor } from '../local/contracts.mjs'
import { buildRelease } from '../local/build.mjs'
import { create } from '../src/model.mjs'
import { snapshot } from '../src/release.mjs'

const spec = (kind, rules) => ({ ...snapshot(create(kind, true), false), rules })
const stacked = spec('price', { rate: 15, threshold: 100, rebate: 15 })

test('the same calculator takes a different path only when a threshold applies', () => {
  const simple = spec('price', { rate: 15 })
  assert.deepEqual(deliveryPlan(simple).steps, ['generate', 'verify', 'package'])
  assert.equal(
    deliveryPlan({ ...simple, rules: { rate: 15, threshold: 0, rebate: 0 } }).method,
    'direct',
  )
  assert.deepEqual(deliveryPlan(stacked).steps, ['preflight', ...deliveryPlan(simple).steps])
  assert.equal(deliveryPlan(stacked).method, 'contract')
  assert.equal(deliveryPlan({ kind: 'unknown', rules: {} }), null)
})

test('fixed cases compare amounts in cents to independent expectations', () => {
  const { cases, passed } = checkBeforeGeneration(stacked)
  assert.equal(passed, true)
  assert.deepEqual(
    cases.slice(0, 3).map((c) => [c.amount, c.actual]),
    [
      [9999, 8499],
      [10000, 7000],
      [11000, 7850],
    ],
  )
  for (const rate of [0, 5, 50, 99, 100]) {
    assert.ok(checkBeforeGeneration(spec('price', { rate, threshold: 1, rebate: 1 })).passed)
  }
})

test('check the very same message before and after review, with a public control', () => {
  for (const review of [false, true, 'students']) {
    const version = spec('board', { review })
    const { cases, passed } = checkBeforeGeneration(version, contractFor(version))
    assert.equal(passed, true, JSON.stringify(cases))
    assert.equal(cases.find((c) => c.id === 'peer').actual, review ? 'hidden' : 'visible')
    assert.equal(cases.find((c) => c.id === 'control').actual, 'visible')
    assert.equal(
      cases.some((c) => c.id === 'approved'),
      !!review,
    )
  }
})

test('independent expectations catch a missing author exception even if the self checks are removed', () => {
  const version = spec('board', { review: true })
  const wrong = contractFor(version)
  wrong.scenarios = []
  wrong.queries[0].where = ['or', ['row', 'approved'], ['actor.hasRole', 'teacher']]
  const result = checkBeforeGeneration(version, wrong)
  assert.equal(result.passed, false)
  assert.deepEqual(
    result.cases.filter((c) => !c.passed).map((c) => c.id),
    ['author'],
  )
})

test('an overlap must leave the original intact and a touching slot available', () => {
  const version = spec('music', { hours: 1, daily: 1 })
  const result = checkBeforeGeneration(version, contractFor(version))
  assert.equal(result.passed, true, JSON.stringify(result.cases))
  assert.equal(result.cases.find((c) => c.id === 'overlap').actual, 'denied')
  assert.equal(result.cases.find((c) => c.id === 'adjacent').actual, 'ok')
})

test('build records a real preflight before source creation and preserves the normal package checks', async () => {
  for (const version of [stacked, spec('price', { rate: 15 })]) {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'aisep-method-'))
    const events = []
    const result = await buildRelease(version, dir.path, (e) => {
      events.push(e)
      if (e.stage === 'generate') assert.equal(existsSync(join(dir.path, 'source')), false)
    })
    assert.deepEqual(result.plan, deliveryPlan(version))
    assert.equal(events[0].preflight?.passed, version === stacked ? true : undefined)
    assert.deepEqual(
      events.map((e) => e.stage),
      ['generate', 'verify', 'package'],
    )
    assert.equal(result.report.passed, true)
  }
})

test('a faulty implementation cannot create sources, a package, or a successful receipt', async () => {
  // Substitute a broken calculator only inside a fresh Node process. This leaves the actual
  // files, running studio and module cache of concurrent tests untouched.
  using dir = mkdtempDisposableSync(join(tmpdir(), 'aisep-broken-'))
  const { execFileSync } = await import('node:child_process')
  const script = `
    import { registerHooks } from 'node:module'
    registerHooks({load(url,context,load) {
      if (url === new URL('../src/calculator.mjs', ${JSON.stringify(import.meta.url)}).href)
        return {format:'module', source:'export function quoteTotal(){ return {net: 1} }', shortCircuit:true}
      return load(url,context)
    }})
    const {buildRelease} = await import(${JSON.stringify(new URL('../local/build.mjs', import.meta.url).href)})
    const events = []
    try {
      await buildRelease(${JSON.stringify(stacked)}, ${JSON.stringify(dir.path)}, event => events.push(event))
      throw Error('Missed a broken calculator')
    } catch (e) {
      if (e.message !== 'Preflight failed') throw e
    }
    process.stdout.write(JSON.stringify(events))
  `
  const events = JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      windowsHide: true,
    }),
  )
  assert.equal(events.length, 1)
  assert.equal(events[0].preflight.passed, false)
  assert.deepEqual(
    events[0].preflight.cases.map((c) => [c.expected, c.actual]),
    [
      [8499, 1],
      [7000, 1],
      [7850, 1],
    ],
  )
  for (const path of ['source', 'application', 'source.zip'])
    assert.equal(existsSync(join(dir.path, path)), false)
})
