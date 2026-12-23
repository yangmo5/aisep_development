import test from 'node:test'
import assert from 'node:assert/strict'
import { replay } from '../../kernel/runtime/replay.mjs'
import { create, changes } from '../src/model.mjs'
import { snapshot, releaseMatches, quoteTotal } from '../src/release.mjs'
import { contractFor, validateSnapshot } from '../local/contracts.mjs'

test('build input contains the adopted version only, unchanged by trial data or language', () => {
  const p = create('board', true)
  p.rows[0].body = 'private content'
  p.drafts.a = { text: 'private draft' }
  const spec = snapshot(p, false)
  assert.equal(spec.number, 2)
  assert.doesNotMatch(JSON.stringify(spec), /private|drafts|rows|turns/)
  assert.equal(releaseMatches(p, spec), true)
  assert.throws(() => snapshot({ ...p, preview: { rules: { review: false } } }))
  assert.throws(() => snapshot({ ...p, rules: { review: false } }))
  assert.throws(() => validateSnapshot({ ...spec, rules: { review: 1 } }))
  assert.throws(() => validateSnapshot({ ...spec, rows: [] }))
  p.versions.push({ review: false })
  assert.equal(releaseMatches(p, spec), false)
})

test('teacher change is scoped to new teacher posts, never student posts', () => {
  assert.deepEqual(changes('board', '老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。'), {
    review: 'students',
  })
  for (const review of [true, false, 'students']) {
    const contract = contractFor({ kind: 'board', rules: { review } })
    const result = replay(contract)
    assert.ok(result.passed, JSON.stringify(result.scenarios[0].steps.filter((s) => !s.passed)))
  }
})

test('bookings check overlap, duration, daily limits and cancellations with the kernel', () => {
  for (const rules of [
    { hours: 1, daily: 2 },
    { hours: 2, daily: 1 },
    { hours: 14, daily: 14 },
  ]) {
    const result = replay(contractFor({ kind: 'music', rules }))
    assert.ok(result.passed, JSON.stringify(result.scenarios[0].steps.filter((s) => !s.passed)))
  }
})

test('the same calculator evaluates the original total, the exact threshold and rounding', () => {
  const rules = { rate: 15, ...changes('price', '满 100 再减 10，门槛看原价。') }
  assert.deepEqual(rules, { rate: 15, threshold: 100, rebate: 10 })
  const amount = (price, count = 1) => quoteTotal({ price, count, rate: 15 }, rules)?.net
  assert.equal(amount(99.99), 8499)
  assert.equal(amount(50, 2), 7500)
  assert.equal(amount(110), 8350)
  assert.equal(amount(0.1), 9)
  assert.equal(amount(''), undefined)
  assert.equal(amount(1, 0), undefined)
})
