import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { replyForTurn } from '../src/kernel-conversation-reply.mjs'

const zh = (cn) => cn
const en = (_cn, english) => english
const version = {
  number: 1, request: 'first', labels: { queries: { history: '我的历史' } },
  contract: { roles: ['user'], entities: [{ id: 'Entry' }], commands: [],
    queries: [{ id: 'history', roles: ['user'] }] },
  design: { flow: [{ query: 'history', role: 'user' }] },
}
const turn = { requestId: 'first', status: 'prototype', result: {
  message: '已按实际输入计算，超出范围会被拒绝。接下来会核验结果，并据此生成首屏页面。注意，试用记录不会自动迁入正式应用。',
} }

test('a live prototype uses the actual version, keeps business constraints and does not invent a first button', () => {
  const result = replyForTurn(turn, { current: version, history: [] }, zh)
  assert.match(result, /V1.*右侧.*试用/u)
  assert.match(result, /超出范围会被拒绝/u)
  assert.match(result, /试用记录不会自动迁入正式应用/u)
  assert.doesNotMatch(result, /参与角色|核心台账|建议首步|点击「我的历史」|接下来|生成首屏页面/u)
})

test('historical and unassociated prototype turns never claim their version is on the right', () => {
  const historical = replyForTurn(turn, { current: { number: 2, request: 'second' }, history: [version] }, zh)
  assert.match(historical, /V1/u)
  assert.doesNotMatch(historical, /右侧.*试用/u)
  const preview = replyForTurn(turn, { current: version, history: [], preview: { request: 'preview' } }, en)
  assert.doesNotMatch(preview, /ready to try on the right/i)
  const unknown = replyForTurn({ ...turn, result: {} }, { current: { number: 2, request: 'other' }, history: [] }, zh)
  assert.doesNotMatch(unknown, /第一版|右侧.*试用/u)
})

test('a caution after an obsolete build plan is retained', () => {
  const recorded = { ...turn, result: { message: '接下来会生成页面，如果保存失败会保留输入。' } }
  const result = replyForTurn(recorded, { current: version, history: [] }, zh)
  assert.match(result, /如果保存失败会保留输入/u)
  assert.doesNotMatch(result, /接下来会生成页面/u)
  const before = { ...turn, result: { message: '注意，提交后不能撤销。接下来会生成页面。' } }
  for (const developer of [false, true]) {
    const reply = replyForTurn(before, { current: version, history: [] }, zh, [], { developer })
    assert.match(reply, /提交后不能撤销/u)
    assert.doesNotMatch(reply, /接下来会生成页面/u)
  }
  const clause = { ...turn, result: { message: '接下来，未经批准的操作会被拒绝，再生成页面。' } }
  const preserved = replyForTurn(clause, { current: version, history: [] }, zh)
  assert.match(preserved, /未经批准的操作会被拒绝/u)
})

test('only an existing or live-preview note loses an obsolete page plan', () => {
  const note = { requestId: 'edit', status: 'note', result: {
    message: '按钮已经调整。接下来会生成页面。注意，旧记录保持原样。',
  } }
  const preview = { current: version, history: [], preview: { request: 'edit' } }
  const ready = replyForTurn(note, preview, zh)
  assert.match(ready, /按钮已经调整/u)
  assert.match(ready, /旧记录保持原样/u)
  assert.doesNotMatch(ready, /接下来会生成页面/u)
  assert.match(replyForTurn(note, { current: version, history: [] }, zh), /接下来会生成页面/u)
})

test('archived preview advice never directs the user to adopt an old candidate', () => {
  const candidate = { requestId: 'candidate', status: 'note', result: {
    message: '以下候选变化的范围尚未核实，请在右侧查看后决定是否采用：\n- 调整页面布局\n\n改动已生成，可在右侧试用并决定是否采用。',
  } }
  const live = replyForTurn(candidate, { current: version, history: [], preview: { request: 'candidate' } }, zh)
  assert.match(live, /范围尚未核实/u)
  assert.match(live, /调整页面布局/u)
  assert.equal((live.match(/右侧/gu) ?? []).length, 1)
  const discarded = replyForTurn(candidate, { current: version, history: [] }, zh)
  assert.match(discarded, /范围.*尚未核实/u)
  assert.match(discarded, /未采用/u)
  assert.doesNotMatch(discarded, /请在右侧查看后决定是否采用/u)
  const withCurrentPill = replyForTurn({ ...candidate, result: { ...candidate.result, presentationOnly: true,
    preview: { steps: ['candidate'] } } }, { current: version, history: [] }, zh, [], { hasVersionFootnote: true })
  assert.match(withCurrentPill, /未采用/u, 'a current-version pill must not hide the outcome of an older candidate')
  const alreadyReported = { ...candidate, result: { presentationOnly: true, message: '界面已更新，业务仍为 V1。' } }
  const once = replyForTurn(alreadyReported, { current: { ...version, appearances: ['candidate'] }, history: [] }, zh, [], { hasVersionFootnote: true })
  assert.equal((once.match(/界面已更新/gu) ?? []).length, 1)
  const adopted = replyForTurn(candidate, { current: { ...version, appearances: ['candidate'] }, history: [] }, zh)
  assert.match(adopted, /范围.*尚未核实/u)
  assert.doesNotMatch(adopted, /请在右侧查看后决定是否采用/u)
  const english = { ...candidate, result: { message: 'The scope of these changes has not been verified. Review the preview on the right before deciding whether to adopt it.' } }
  const englishHistory = replyForTurn(english, { current: version, history: [] }, en)
  assert.match(englishHistory, /scope.*not been verified/i)
  assert.match(englishHistory, /not adopted/i)
  assert.doesNotMatch(englishHistory, /review the preview on the right/i)
})

test('user chat keeps the scope warning but hides mechanically generated visual identifiers', () => {
  const candidate = { requestId: 'visual-edit', status: 'note', result: { message:
    '以下候选变化的范围尚未核实，请在右侧查看后决定是否采用：\n' +
    '- 调整页面 view_TapeSplice\n- 调整页面外壳 app:shell-theme：theme 具体内容 → 具体内容\n' +
    '- 调整控件 card_form_calculate：位置 1 → 3\n- 仍只允许本人查看记录。\n\n' +
    '改动已生成，可在右侧试用并决定是否采用。' } }
  const kernel = { current: version, history: [] }
  const user = replyForTurn(candidate, kernel, zh)
  assert.match(user, /范围.*尚未核实/u)
  assert.match(user, /仍只允许本人查看记录/u)
  assert.doesNotMatch(user, /view_TapeSplice|app:shell-theme|card_form_calculate/u)
  const developer = replyForTurn(candidate, kernel, zh, [], { developer: true })
  assert.match(developer, /view_TapeSplice/u)
  assert.match(developer, /仍只允许本人查看记录/u)
})

test('archived generated JSON diffs stay out of user chat without hiding business warnings or changing developer evidence', () => {
  const candidate = { requestId: 'old-change', status: 'note', result: { message:
    '作者只能删除自己的记录。删除前请注意不可撤销。\n\n' +
    '以下候选变化的范围尚未核实，请在右侧查看后决定是否采用：\n' +
    '- 移除场景 oldRead：{"id":"oldRead","steps":[{"expect":{"status":"ok"}}]} → 无\n' +
    '- 新增动作 remove：无 → {"id":"remove","guard":["eq",1,1]}\n' +
    '- 新增角色 outsider：无 → true\n' +
    '- 本人之外仍不能删除。\n\n' +
    '改动已生成，可在右侧试用并决定是否采用。' } }
  const kernel = { current: { ...version, number: 2, request: 'old-change' }, history: [] }
  const user = replyForTurn(candidate, kernel, zh)
  assert.match(user, /作者只能删除自己的记录/u)
  assert.match(user, /删除前请注意不可撤销/u)
  assert.match(user, /范围.*尚未核实/u)
  assert.match(user, /本人之外仍不能删除/u)
  assert.doesNotMatch(user, /oldRead|"guard"|outsider/u)
  const developer = replyForTurn(candidate, kernel, zh, [], { developer: true })
  assert.match(developer, /oldRead.*"expect"/u)
  assert.match(developer, /"guard"/u)
  const ordinary = { requestId: 'question', status: 'note', result: { message: '示例数据是 {"status":"ok"}。' } }
  assert.match(replyForTurn(ordinary, { current: version, history: [] }, zh), /"status":"ok"/u)
})

test('unverified and unimplemented changes are different failures without repeating the request or asking to rewrite it', () => {
  const words = '批准后按实收增加库存。'
  const blocked = { requestId: 'failed', status: 'blocked', result: { unimplemented: {
    code: 'UNVERIFIED_CHANGE', quotes: [words], revision: 1,
  } } }
  const failedCheck = replyForTurn(blocked, { current: version }, zh)
  assert.match(failedCheck, /未.*核对|核对.*未/u)
  assert.match(failedCheck, /未生效/u)
  assert.doesNotMatch(failedCheck, /没能实现|修改原话|再发送/u)
  assert.ok(!failedCheck.includes(words))
  const missing = replyForTurn({ ...blocked, result: { unimplemented: { quotes: [words], revision: 1 } } }, { current: version }, zh)
  assert.match(missing, /未落实|没能落实/u)
  assert.ok(!missing.includes(words))
})

test('failed first-operation evidence and unresolved checks remain visible without claiming success', () => {
  const unreachable = { ...version, startEvidence: { unreachable: ['first-operation'] } }
  assert.match(replyForTurn(turn, { current: unreachable }, zh), /首次操作|第一条记录/u)
  const unresolved = { ...turn, result: { message: '所有检查均已通过。', verification: { aligned: false } } }
  const result = replyForTurn(unresolved, { current: version }, zh)
  assert.match(result, /尚未通过核对/u)
  assert.doesNotMatch(result, /实测结果和预期不同/u)
  assert.doesNotMatch(result, /所有检查均已通过/u)
  const mismatch = { ...turn, result: { verification: { aligned: false, disagreements: [
    { expected: { rows: [] }, actual: { rows: [{ id: 1 }] } },
  ] } } }
  assert.match(replyForTurn(mismatch, { current: version }, zh), /实测结果和预期不同/u)
  const lackingDetail = { ...turn, result: { verification: { aligned: false, disagreements: [
    { scenario: 'missing evidence' },
  ] } } }
  assert.doesNotMatch(replyForTurn(lackingDetail, { current: version }, zh), /实测结果和预期不同/u)
  assert.match(replyForTurn(lackingDetail, { current: version }, en), /not yet passed/i)
})

test('recorded visibility uncertainty stays specific to its version without exposing technical identifiers', () => {
  const archive = JSON.parse(readFileSync(new URL('./fixtures/frame-access-scope.json', import.meta.url), 'utf8'))
  const historical = { ...archive.current, request: 'frame' }
  const current = { ...historical, number: 2, request: 'newer', verification: archive.archivedVerification }
  const historicalTurn = { requestId: 'frame', status: 'prototype', result: {} }
  for (const [t, peer] of [[zh, /同角色的另一人.*待确认/u], [en, /another person in the same role.*unconfirmed/i]]) {
    const reply = replyForTurn(historicalTurn, { current, history: [historical] }, t)
    assert.match(reply, /2\/3/u)
    assert.match(reply, /查看最新结果/u)
    assert.match(reply, peer)
    assert.doesNotMatch(reply, /latestResult|ACCESS_SCOPE|m2/u)
    const newer = replyForTurn({ ...historicalTurn, requestId: 'newer' }, { current, history: [historical] }, t)
    assert.doesNotMatch(newer, /2\/3|同角色|another person in the same role/u)
  }
})
