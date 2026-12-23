import test from 'node:test'
import assert from 'node:assert/strict'
import { create } from '../src/model.mjs'
import { snapshot, releaseMatches } from '../src/release.mjs'
import {
  sampleStart,
  samplePatch,
  pendingChanges,
  withdrawChange,
  isInquiry,
} from '../src/intake.mjs'
const requested = '这是给小区用的，只有业主可以发，所有人都能看。'
test('the ordinary board is not a class, even if the user mentions approval', () => {
  assert.equal(sampleStart('我想做一个轻量的留言板软件。'), '')
  assert.equal(sampleStart('Build a message board.'), '')
  assert.equal(sampleStart('我想做一个轻量的班级留言板。'), 'board')
  assert.equal(sampleStart('Build a lightweight class message board.'), 'board')
  assert.equal(sampleStart('我想做一个琴房预约系统。'), 'music')
  assert.equal(sampleStart('Build a discount calculator.'), 'price')
  assert.equal(sampleStart('我想做一个轻量的班级留言板。' + requested), '')
  assert.equal(isInquiry('现在谁可以审核？'), true)
  assert.equal(isInquiry('可以改为只有业主发布吗？'), false)
})
test('keep unknown requirements, even if one phrase matches a supported setting', () => {
  for (const text of [
    requested,
    requested + '不用审核。',
    '不用审核，只对指定人员公开。',
    '所有人立即可发',
    '要审核并通知家长。',
    '要审核，不审核。',
  ])
    assert.equal(samplePatch('board', text), null, text)
  assert.deepEqual(samplePatch('board', '改为需要老师审核。'), { review: true })
  assert.deepEqual(
    samplePatch('board', '老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。'),
    { review: 'students' },
  )
  assert.deepEqual(samplePatch('price', '满 100 再减 15，门槛看原价。'), {
    threshold: 100,
    rebate: 15,
  })
  assert.deepEqual(samplePatch('price', '默认打八五折，原价满100再减15元。'), {
    rate: 15,
    threshold: 100,
    rebate: 15,
  })
  assert.equal(samplePatch('price', '默认打八五折，满100减200。'), null)
  assert.deepEqual(samplePatch('music', '每次最多 3 小时，每天 2 次'), { daily: 2, hours: 3 })
})
test('an open change survives unrelated previews, adoption, reload and breaks both build gates', () => {
  const p = create('board', true),
    old = snapshot(p, true)
  p.turns.push({ text: requested, status: 'pending' })
  assert.equal(releaseMatches(p, old), false)
  assert.throws(() => snapshot(p, false), /PENDING/)
  p.turns.push({ text: '直接发', v: 3 })
  p.versions.push((p.rules = { review: false }))
  const restored = JSON.parse(JSON.stringify(p))
  assert.equal(pendingChanges(restored)[0].text, requested)
  assert.throws(() => snapshot(restored, true), /PENDING/)
  const next = withdrawChange(restored, 2)
  assert.equal(snapshot(next, false).number, 3)
  assert.equal(next.turns[2].text, requested)
  assert.equal(pendingChanges(restored).length, 1)
})
test('retained local projects distinguish unanswered requests from a discarded preview or an inquiry', () => {
  const p = create('board', true)
  p.turns.push(
    {
      text: requested,
      reply: ['这个样例可以改审核方式。试试「立即公开」或「需要老师审核」。', ''],
    },
    { text: '不要审核', reply: ['已放弃预览，原来的规则和记录都保留了。', ''] },
    { text: '什么时候可以看？', reply: ['学生 …', ''] },
  )
  assert.deepEqual(
    pendingChanges(p).map((x) => x.text),
    [requested],
  )
  const legacy = {
    ...p,
    turns: [
      {
        text: '我想做一个轻量的留言板软件。',
        v: 1,
        answers: [['什么时候让全班看到新留言？', '立即公开']],
      },
    ],
  }
  assert.equal(pendingChanges(legacy).length, 1)
})
test('switching from an unsupported first request to a local example requires explicit withdrawal, pure questions do not', () => {
  const p = create('board', true)
  p.turns.unshift(
    { text: '我想做一个轻量的留言板软件。', status: 'unsupported' },
    { text: '谁可以发布？', status: 'unsupported' },
  )
  assert.deepEqual(
    pendingChanges(p).map((x) => x.index),
    [0],
  )
  assert.throws(() => snapshot(p, true), /PENDING/)
  assert.equal(snapshot(withdrawChange(p, 0), false).number, 2)
})
