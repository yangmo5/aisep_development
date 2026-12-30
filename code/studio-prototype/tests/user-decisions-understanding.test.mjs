import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveTurnUnderstandingEntries, userDecisionQuote } from '../src/project-understanding-model.mjs'
import { purchasing } from './project-understanding-fixture.mjs'

const rejected = {
  id: 'user-reminders', origin: 'user', label: '提醒功能', summary: '暂时不要提醒功能。',
  active: false, decisionStatus: 'rejected', attribution: 'recorded', sourceRef: 'reject/turn',
}

test('same-version history keeps each turn’s own user-decision snapshot', () => {
  const turns = [
    { requestId: 'first', initial: true, status: 'prototype', text: '做一个库存登记', understanding: { version: 1, userDecisions: [] } },
    { requestId: 'reject', status: 'answered', text: rejected.summary, understanding: { version: 1, userDecisions: [rejected] } },
    { requestId: 'legacy', status: 'answered', text: '旧归档的另一次对话', understanding: { version: 1 } },
    { requestId: 'last', status: 'answered', text: '继续整理', understanding: { version: 1, userDecisions: [] } },
  ]
  const entries = resolveTurnUnderstandingEntries({ turns, kernel: { current: { ...purchasing, number: 1, request: 'first', userDecisions: [] }, history: [] } })
  const byId = Object.fromEntries(entries.map(entry => [entry.requestId, entry.turnUnderstanding.userDecisions]))
  assert.deepEqual(byId.first, [])
  assert.deepEqual(byId.reject, [rejected])
  assert.equal(byId.legacy, undefined, 'missing historical evidence must not borrow the current state')
  assert.deepEqual(byId.last, [])
})

test('current display follows the active preview or adopted state instead of a stale turn snapshot', () => {
  const current = { ...purchasing, number: 1, request: 'first', userDecisions: [rejected] }
  const preview = { ...purchasing, number: 1, request: 'restore', userDecisions: [{ ...rejected, active: true, decisionStatus: 'accepted' }] }
  const turns = [
    { requestId: 'first', initial: true, status: 'prototype', understanding: { version: 1, userDecisions: [] } },
    { requestId: 'reject', status: 'answered', text: rejected.summary, understanding: { version: 1, userDecisions: [rejected] } },
    { requestId: 'restore', status: 'note', text: '恢复提醒功能', understanding: { version: 1, userDecisions: preview.userDecisions } },
  ]
  const activePreview = resolveTurnUnderstandingEntries({ turns, kernel: { current, preview, history: [] } }).find(entry => entry.isCurrent)
  assert.deepEqual(activePreview.userDecisions, preview.userDecisions)
  const discarded = resolveTurnUnderstandingEntries({ turns, kernel: { current, history: [] } }).find(entry => entry.isCurrent)
  assert.deepEqual(discarded.userDecisions, current.userDecisions)
  const adopted = resolveTurnUnderstandingEntries({ turns, kernel: { current: preview, history: [] } }).find(entry => entry.isCurrent)
  assert.deepEqual(adopted.userDecisions, preview.userDecisions)
})

test('a legacy active specification cannot borrow a decision from an unrelated turn snapshot', () => {
  const turns = [{ requestId: 'last', status: 'answered', text: rejected.summary,
    understanding: { version: 1, userDecisions: [rejected] } }]
  const current = { ...purchasing, number: 1, request: 'first' }
  const entry = resolveTurnUnderstandingEntries({ turns, kernel: { current, history: [] } }).find(item => item.isCurrent)
  assert.equal(entry.userDecisions, undefined)
})

test('a decision summary is called the user’s words only when the recorded source matches', () => {
  const turns = [
    { requestId: 'first', text: '记录库存' },
    { requestId: 'reject', text: rejected.summary },
    { requestId: 'later', text: '后续再说', answers: [{ text: '以后再考虑提醒。' }] },
  ]
  assert.equal(userDecisionQuote(rejected, turns), rejected.summary)
  assert.equal(userDecisionQuote({ ...rejected, summary: '用户不想要提醒' }, turns), null)
  assert.equal(userDecisionQuote({ ...rejected, sourceRef: 'missing/turn' }, turns), null)
  assert.equal(userDecisionQuote({ ...rejected, attribution: 'unknown' }, turns), null)
  assert.equal(userDecisionQuote({ ...rejected, sourceRef: 'later/turn', summary: '以后再考虑提醒。' }, turns), '以后再考虑提醒。')
  assert.equal(userDecisionQuote({ ...rejected, sourceRef: 'later/turn', summary: '以后再考虑提醒。' }, turns, 'reject'), null)
  assert.equal(userDecisionQuote(rejected, turns, 'missing'), null)
})
