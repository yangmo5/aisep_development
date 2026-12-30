import assert from 'node:assert/strict'
import test from 'node:test'
import { replyForTurn } from '../src/kernel-conversation-reply.mjs'
import { projectTitle } from '../src/studio-helpers.mjs'
import { mergeProjectOpenings, mergeProjects, readShortProjectOpenings } from '../src/kernel-client.mjs'
import * as helpers from '../src/studio-helpers.mjs'
import { buildProjectUnderstanding, resolveTurnUnderstandingEntries } from '../src/project-understanding-model.mjs'
import * as navigation from '../src/kernel-navigation.mjs'

const zh = (chinese) => chinese
const en = (_chinese, english) => english
const footer = '改动已生成，可在右侧试用并决定是否采用。'
const previous = {
  number: 4, request: 'v4',
  labels: {
    roles: { member: '本班师生', teacher: '老师' },
    entities: { Message: '留言' },
    commands: { postMessage: '发布留言' },
    queries: { listMessages: '查看留言' },
  },
  contract: {
    roles: ['member'], entities: [{ id: 'Message', fields: [{ id: 'text', type: 'text' }] }],
    commands: [{ id: 'postMessage', roles: ['member'], input: [], guard: true, effects: [] }],
    queries: [{ id: 'listMessages', entity: 'Message', roles: ['member'], fields: ['text'], where: true }],
    invariants: [], scenarios: [], sources: [], gaps: [],
  },
}
const current = structuredClone(previous)
current.number = 5
current.request = 'v5'
current.contract.roles.push('teacher')
current.contract.commands[0].roles.push('teacher')
current.contract.commands[0].effects = [{ op: 'insert', entity: 'Message', set: {
  reviewStatus: ['if', ['actor.hasRole', 'teacher'], 'approved', 'pending'],
} }]
current.contract.entities[0].fields.push({ id: 'reviewStatus', type: 'enum', values: ['approved', 'pending'] })
current.labels.fields = { 'Message.reviewStatus': '审核状态' }
current.labels.values = { 'Message.reviewStatus.approved': '已通过', 'Message.reviewStatus.pending': '待审核' }
current.contract.queries[0].roles.push('teacher')
const turn = {
  requestId: 'v5', status: 'note',
  result: { message: `以下候选变化的范围尚未核实，请在右侧查看后决定是否采用：\n- 调整查询 listMessages：sources 5 项 → 6 项，roles 1 项 → 2 项\n- 新增页面 view_TeacherMessages\n- 新增控件 root_TeacherMessages\n- 新增约束 uniqueProfileOwner\n- 另有 7 项变化，请继续查看预览。\n\n${footer}` },
}
const adopted = { history: [previous], current }

test('historical user replies show recorded business effects without exposing technical diffs', () => {
  const result = replyForTurn(turn, adopted, zh)
  assert.doesNotMatch(result, /listMessages|sources|roles|view_TeacherMessages|root_TeacherMessages|uniqueProfileOwner|另有 7 项/u)
  assert.match(result, /发布留言/u)
  assert.match(result, /本班师生/u)
  assert.match(result, /老师/u)
  assert.match(result, /老师.*审核状态为已通过/u)
  assert.match(result, /本班师生.*审核状态为待审核/u)
  assert.doesNotMatch(result, /查看范围按单一角色展示|本轮变化的范围当时尚未核实/u)
  assert.match(result, /当时范围尚未核实/u)
  assert.match(result, /已采用.*V5/u)
  assert.doesNotMatch(result, /真人批准|独立验收已通过/u)
  const developer = replyForTurn(turn, adopted, zh, [], { developer: true })
  assert.match(developer, /root_TeacherMessages/u)
})

test('preview uncertainty and ordinary business wording remain distinct from adoption', () => {
  const live = { current: previous, history: [], preview: current }
  const result = replyForTurn(turn, live, zh)
  assert.doesNotMatch(result, /root_TeacherMessages|sources|roles/u)
  assert.match(result, /尚未核实/u)
  assert.match(result, /右侧.*采用/u)
  assert.doesNotMatch(result, /已采用|真人批准/u)
  const ordinary = { status: 'answered', result: { message: '只有发布者本人和老师能看。' } }
  assert.equal(replyForTurn(ordinary, live, en), ordinary.result.message)
})

test('short automatic titles use the recorded opening while explicit names stay unchanged', () => {
  assert.equal(projectTitle({ title: '留言', titleSource: 'prototype', openingText: '我想做一个轻量的留言板软件' }, zh), '轻量的留言板软件')
  assert.equal(projectTitle({ title: '对局', titleSource: 'prototype', openingText: '我想做一个乒乓球计分器' }, zh), '乒乓球计分器')
  assert.equal(projectTitle({ title: '留言', titleSource: 'user', openingText: '我想做一个轻量的留言板软件' }, zh), '留言')
  assert.equal(projectTitle({ title: '留言', openingText: '我想做一个轻量的留言板软件' }, zh), '留言')
  assert.equal(projectTitle({ title: '留言', titleSource: 'prototype' }, zh), '留言')
  assert.equal(projectTitle({}, zh), '新项目')
})

test('opening context comes from the actual first input and is kept short', () => {
  assert.equal(helpers.openingTitleFromTurns([
    { text: '另一轮内容' },
    { initial: true, text: '我想做一个轻量的留言板软件。需要方便班里使用。' },
  ]), '轻量的留言板软件')
  assert.equal(helpers.openingTitleFromTurns([{ text: '帮我做一个乒乓球计分器' }]), '乒乓球计分器')
  assert.equal(helpers.openingTitleFromTurns([{ text: '' }]), '')
})

test('historical rounds use their own words when the saved topic is too generic', () => {
  const turns = [
    { requestId: 'one', initial: true, status: 'answered', text: '我想做一个轻量的留言板软件', understanding: { topic: '留言', phase: 'discussion' } },
    { requestId: 'two', status: 'answered', text: '学生新发的留言要老师审核', understanding: { topic: '留言', phase: 'discussion' } },
    { requestId: 'three', status: 'answered', text: '刚才那条没审核的谁能看？', understanding: { topic: '留言', phase: 'discussion' } },
    { requestId: 'four', status: 'answered', text: '这里有原话', understanding: { topic: '历史记录可见范围', phase: 'discussion' } },
    { requestId: 'five', status: 'answered', text: '', answers: [{ text: '旧留言也只对本班师生可见' }], understanding: { topic: '留言', phase: 'discussion' } },
    { requestId: 'six', status: 'answered', text: '', understanding: { topic: '留言', phase: 'discussion' } },
  ]
  const entries = resolveTurnUnderstandingEntries({ turns })
  assert.deepEqual(entries.map((entry) => entry.turnUnderstanding.topic), [
    '轻量的留言板软件', '学生新发的留言要老师审核', '刚才那条没审核的谁能看', '历史记录可见范围', '旧留言也只对本班师生可见', '留言',
  ])
})

test('only ambiguous auto titles read conversations, and late responses cannot overwrite a rename', async () => {
  const rows = [
    { id: 'one', title: '留言', titleSource: 'prototype', trialBackend: 'kernel' },
    { id: 'two', title: '对局', titleSource: 'ai', trialBackend: 'kernel' },
    { id: 'custom', title: '手记', titleSource: 'user', trialBackend: 'kernel' },
    { id: 'unknown', title: '记录', trialBackend: 'kernel' },
    { id: 'long', title: '采购登记项目', titleSource: 'prototype', trialBackend: 'kernel' },
  ]
  const calls = []
  const results = await readShortProjectOpenings(rows, null, async (path) => {
    calls.push(path)
    return path.includes('/one/')
      ? { titleSource: 'prototype', projectTitle: '留言', turns: [{ initial: true, text: '我想做一个轻量的留言板软件' }] }
      : { titleSource: 'ai', projectTitle: '对局', turns: [{ initial: true, text: '我想做一个乒乓球计分器' }] }
  })
  assert.equal(calls.length, 2)
  const state = { projects: [
    { remoteId: 'one', title: '班级板', titleSource: 'user' },
    { remoteId: 'two', title: '对局', titleSource: 'ai' },
  ] }
  const merged = mergeProjectOpenings(state, results)
  assert.equal(projectTitle(merged.projects[0], zh), '班级板')
  assert.equal(projectTitle(merged.projects[1], zh), '乒乓球计分器')
  assert.equal(Object.hasOwn(merged.projects[1], 'openingText'), false)
})

test('an unnamed constraint is not presented as an internal identifier', () => {
  const before = structuredClone(previous), after = structuredClone(current)
  after.contract.invariants = [{ id: 'uniqueProfileOwner', check: true }]
  const model = buildProjectUnderstanding({ spec: after, previous: before })
  assert.equal(model.changes.find((item) => item.group === 'invariants').label, '共同约束（影响待核对）')
  assert.equal(model.constraints[0].label, '共同约束（影响待核对）')
  after.labels.invariants = { uniqueProfileOwner: '每人最多一份资料' }
  const named = buildProjectUnderstanding({ spec: after, previous: before })
  assert.equal(named.changes.find((item) => item.group === 'invariants').label, '每人最多一份资料')
})

test('delivery header describes the package check without claiming acceptance', () => {
  assert.equal(navigation.deliveryHeaderLabel(5, true, zh), '随包检查通过 V5')
  assert.equal(navigation.deliveryHeaderLabel(5, false, zh), '已打包 V5')
  assert.equal(navigation.deliveryHeaderLabel(5, true, en), 'Package checks passed V5')
})

test('refreshing the project list keeps the opening already loaded for that project', () => {
  const state = { current: 'one', projects: [{ id: 'one', remoteId: 'one', title: '留言', titleSource: 'prototype', openingText: '轻量留言板', drafts: {} }] }
  const merged = mergeProjects(state, [{ id: 'one', title: '留言', titleSource: 'prototype', trialBackend: 'kernel' }])
  assert.equal(merged.projects[0].openingText, '轻量留言板')
})
