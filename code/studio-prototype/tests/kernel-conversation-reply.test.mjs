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
  // Live preview receipt uses friendly Track B UX prompt wording in zh/en
  assert.equal(replyForTurn(style, pending, zh), note + '\n\n你可以在右侧试一下，满意后点「采用」即可生效。')
  assert.equal(replyForTurn(style, pending, en), note + '\n\nTry it on the right, and click Adopt whenever it looks good.')
  assert.equal(replyForTurn(style, working, zh), note + '\n\n这次界面调整未采用。')
  assert.equal(replyForTurn(style, {
    ...working, current: { ...working.current, appearances: [style.requestId] },
  }, zh), note + '\n\n界面已更新，业务仍为 V1。')
  const business = { ...style, result: { message: 'Show open requests first.\n\nKeep the same filters.\r\n\r\n' + footer } }
  assert.equal(replyForTurn(business, {
    current: { number: 3 }, history: [{ number: 2, request: style.requestId }],
  }, en), 'Show open requests first.\n\nKeep the same filters.\n\nChanges adopted as V2.')
})

test('a presentation-only turn adopts by exact version request even when it followed a business change', () => {
  const mixed = { ...style, requestId: 'style-after-business' }
  const kernel = {
    current: { number: 2, request: mixed.requestId },
    history: [{ number: 1, request: 'business-change' }],
  }
  assert.equal(
    replyForTurn(mixed, kernel, zh),
    note + '\n\n界面调整已纳入工作版 V2。',
  )
  assert.equal(
    replyForTurn(mixed, kernel, en),
    note + '\n\nDesign change included in working version V2.',
  )
  assert.doesNotMatch(replyForTurn(mixed, kernel, zh), /业务规则保持不变/u)
})

test('appearance attachments and replaced preview steps keep distinct receipts', () => {
  const attached = { ...style, requestId: 'attached-style' }
  const attachedKernel = {
    current: { number: 4, request: 'business-version', appearances: [attached.requestId] },
    history: [],
  }
  assert.equal(replyForTurn(attached, attachedKernel, zh), note + '\n\n界面已更新，业务仍为 V4。')

  const later = { ...style, requestId: 'later-style' }
  const replaced = { ...style, requestId: 'earlier-style' }
  const laterTurn = { ...later, result: { ...later.result, preview: { steps: [replaced.requestId, later.requestId] } } }
  const previewKernel = {
    current: { number: 1, request: 'initial' },
    history: [],
    preview: { request: later.requestId },
  }
  assert.equal(
    replyForTurn(replaced, previewKernel, en, [replaced, laterTurn]),
    note + '\n\nThis preview step was replaced by a later preview.',
  )
})

test('a style turn keeps the accumulated business preview visible in both languages', () => {
  const business = {
    requestId: 'business-change',
    status: 'note',
    result: {
      message: '把审批范围改为本人。\n\n' + footer,
      preview: { steps: ['business-change'] },
    },
  }
  const mixed = {
    ...style,
    requestId: 'style-after-business',
    result: {
      ...style.result,
      preview: { steps: [business.requestId, 'style-after-business'] },
    },
  }
  const kernel = {
    current: { number: 1, request: 'initial' },
    history: [],
    preview: {
      request: mixed.requestId,
      presentationOnly: false,
      changes: [{ group: 'queries', id: 'list', kind: 'changed' }],
    },
  }
  const turns = [business, mixed]
  assert.match(replyForTurn(business, kernel, zh, turns), /后续预览替代/u)
  assert.match(replyForTurn(mixed, kernel, zh, turns), /前面未采用的业务改动/u)
  assert.match(replyForTurn(mixed, kernel, en, turns), /earlier unadopted business changes/u)
  assert.doesNotMatch(replyForTurn(mixed, kernel, zh, turns), /业务规则保持不变/u)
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
  // The recorded business answer remains visible alongside the actual current version.
  assert.equal(replyForTurn(initial, working, en), 'The V1 prototype is ready to try on the right.\n\n' + answer)
  assert.equal(replyForTurn(initial, working, en, [], { developer: true }), answer)
  assert.match(replyForTurn({ ...initial, result: {} }, working, zh), /V1.*原型.*右侧.*试用/u)
  assert.equal(replyForTurn({ status: 'answered', result: { message: answer } }, working, en), answer)
})

test('blocked turns and failed verification keep their factual feedback', () => {
  const failed = { requestId: 'failed', status: 'blocked', result: {
    message: '已确认，已成功应用。',
    unimplemented: { quotes: ['允许其他人查看'], revision: 1 },
  } }
  const reply = replyForTurn(failed, pending, zh)
  assert.match(reply, /未落实.*未生效/u)
  assert.match(reply, /保留 V1 和试用记录/u)
  assert.doesNotMatch(reply, /允许其他人查看/u) // The outstanding-change disclosure retains the exact text.
  assert.doesNotMatch(reply, /已确认|已成功/u)
  assert.doesNotMatch(replyForTurn({ ...failed, result: { message: failed.result.message } }, working, zh), /已确认|已成功/u)
  const unverified = { status: 'prototype', result: { message: '所有检查均已通过。', verification: { aligned: false } } }
  assert.match(replyForTurn(unverified, working, zh), /尚未通过核对/u)
  assert.doesNotMatch(replyForTurn(unverified, working, zh), /所有检查均已通过/u)
})
