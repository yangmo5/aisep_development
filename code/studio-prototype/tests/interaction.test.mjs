import test from 'node:test'
import assert from 'node:assert/strict'
import {
  create,
  changes,
  checkBooking,
  activeRules,
  visibleMessages,
  trial,
  records,
  inputKind,
} from '../src/model.mjs'

test('duration, overlap and per-person daily limit, including exact boundary', () => {
  const m = create('music')
  const p = { ...m, rows: [{ owner: 'a', date: '2027-01-01', start: 9, end: 11 }] }
  const c = (actor, start, end) => checkBooking({ ...p, actor }, { date: '2027-01-01', start, end })
  assert.equal(c('a', 11, 12), 'daily')
  assert.equal(c('b', 10, 11), 'overlap')
  assert.equal(c('b', 11, 13), '')
  assert.equal(c('b', 11, 14), 'duration')
  assert.equal(c('t', 11, 12), 'role')
})
test('a preview changes current rules and trial rows without changing the working copy', () => {
  const m = create('music')
  const p = {
    ...m,
    preview: { rules: { ...m.rules, ...changes('music', '每天两次，每次三小时') }, rows: m.rows },
  }
  const next = trial(p, [{ owner: 'b', date: '2027-02-01', start: 10, end: 12 }])
  assert.equal(records(next).length, 1)
  assert.equal(next.rows.length, 0)
  assert.equal(activeRules(next).hours, 3)
  assert.equal(next.rules.hours, 2)
  assert.equal(activeRules(p).daily, 2)
})
test('visibility follows the same post across users before and after approval', () => {
  const p = create('board', true)
  const item = p.rows.find((m) => !m.approved)
  const see = (id) => visibleMessages({ ...p, actor: id }).some((m) => m.id === item.id)
  assert.equal(see('a'), false)
  assert.equal(see('b'), true)
  assert.equal(see('t'), true)
  assert.equal(see('x'), false)
  item.approved = true
  assert.equal(see('a'), true)
  assert.equal(see('x'), false)
})
test('local example vocabulary stays bounded', () => {
  assert.equal(inputKind('做个轻量的留言板'), 'board')
  assert.equal(inputKind('报价审批系统'), '')
  assert.deepEqual(changes('price', '默认打八五折'), { rate: 15 })
  assert.deepEqual(changes('board', '不用审核'), { review: false })
  assert.deepEqual(changes('music', '每次最多 3 小时，每天 2 次'), { hours: 3, daily: 2 })
})
