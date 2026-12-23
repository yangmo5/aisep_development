import assert from 'node:assert/strict'
import test from 'node:test'
import { replyForTurn } from '../src/kernel-conversation-reply.mjs'

const zh = (chinese) => chinese
const en = (_chinese, english) => english
const footer = '改动已生成，可在右侧试用并决定是否采用。'
const note = '保存按钮改为绿色；查看范围仍只显示自己写的内容。'
const style = {
  requestId: 'green-button',
  status: 'note',
  result: { presentationOnly: true, message: note + '\n\n' + footer },
}
const working = { current: { number: 1, request: 'initial' }, history: [] }
const pending = { ...working, preview: { request: style.requestId } }

test('a saved preview reply keeps its business text and uses one live status in either language', () => {
  assert.equal(replyForTurn(style, pending, zh), note + '\n\n可在右侧试用，之后可采用或放弃。')
  assert.equal(replyForTurn(style, pending, en), note + '\n\nTry the change on the right, then adopt or discard it.')
  assert.equal(replyForTurn(style, working, zh), note + '\n\n这次界面调整未采用。')
  assert.equal(replyForTurn(style, {
    ...working, current: { ...working.current, appearances: [style.requestId] },
  }, zh), note + '\n\n界面已更新，业务仍为 V1。')
  const business = { ...style, result: { message: 'Show open requests first.\n\nKeep the same filters.\r\n\r\n' + footer } }
  assert.equal(replyForTurn(business, {
    current: { number: 3 }, history: [{ number: 2, request: style.requestId }],
  }, en), 'Show open requests first.\n\nKeep the same filters.\n\nChanges adopted as V2.')
})

test('old preview replies only use the localized fallback associated with their recorded status', () => {
  const legacy = { ...style, result: { presentationOnly: true, message: footer } }
  assert.equal(replyForTurn(legacy, pending, en), 'Try the new design on the right. The business rules are unchanged.')
  assert.equal(replyForTurn(legacy, working, zh), '这次界面调整未采用。')
  assert.equal(replyForTurn({ ...legacy, result: { presentationOnly: true } }, working, en), 'The design change was not applied.')
})

test('a recorded reply can accompany a question or an initial version, and ordinary answers stay verbatim', () => {
  const answer = '只有本人可以查看。'
  const card = { status: 'clarification', result: { message: answer, clarification: { questions: [{}] } } }
  assert.equal(replyForTurn(card, working, en), answer)
  assert.equal(replyForTurn({ ...card, result: { ...card.result, message: '' } }, working, zh), '有一条规则想和你确认。')
  const initial = { requestId: 'initial', status: 'prototype', result: { message: answer } }
  assert.equal(replyForTurn(initial, working, en), answer)
  assert.match(replyForTurn({ ...initial, result: {} }, working, zh), /第一版可以试了/u)
  assert.equal(replyForTurn({ status: 'answered', result: { message: answer } }, working, en), answer)
})

test('blocked turns and failed verification keep their factual feedback', () => {
  const failed = { requestId: 'failed', status: 'blocked', result: {
    message: '已确认，已成功应用。',
    unimplemented: { quotes: ['允许其他人查看'], revision: 1 },
  } }
  const reply = replyForTurn(failed, pending, zh)
  assert.match(reply, /还没能实现「允许其他人查看」/u)
  assert.doesNotMatch(reply, /已确认|已成功/u)
  assert.doesNotMatch(replyForTurn({ ...failed, result: { message: failed.result.message } }, working, zh), /已确认|已成功/u)
  const unverified = { status: 'prototype', result: { message: '所有检查均已通过。', verification: { aligned: false } } }
  assert.match(replyForTurn(unverified, working, zh), /实测结果和预期不同/u)
  assert.doesNotMatch(replyForTurn(unverified, working, zh), /所有检查均已通过/u)
})
