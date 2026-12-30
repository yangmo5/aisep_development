import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as understanding from '../src/project-understanding-model.mjs'
const { buildProjectUnderstanding } = understanding

// A different domain from the archived board. These are synthetic specifications,
// not observed runtime permissions or user decisions.
function accounting() {
  return { number: 2, changes: [], labels: {
    roles: { owner: '报销人', guest: '访客' },
    entities: { Claim: '报销单' },
    commands: { remove: '撤销报销单' },
    queries: { list: '查看报销单' },
    originals: { 'roles.owner': 'Claimant', 'roles.guest': 'Guest', 'entities.Claim': 'Claim',
      'commands.remove': 'Remove claim', 'queries.list': 'View claims' },
  }, contract: {
    roles: ['owner', 'guest'],
    entities: [{ id: 'Claim', fields: [{ id: 'amount', type: 'integer' }] }],
    commands: [{ id: 'remove', roles: ['owner'], input: [{ id: 'id', type: 'integer' }],
      target: { entity: 'Claim', by: 'id' }, guard: ['eq', ['row', '_createdBy'], ['actor.id']],
      effects: [{ op: 'delete', entity: 'Claim' }], modifies: ['Claim.amount'], sources: ['source-delete'] }],
    queries: [{ id: 'list', roles: ['owner'], entity: 'Claim', input: [],
      where: ['eq', ['row', '_createdBy'], ['actor.id']], fields: ['_id', 'amount'], sources: ['source-view'] }],
    invariants: [], scenarios: [], gaps: [], sources: [
      { id: 'source-view', text: '查看范围的记录依据' },
      { id: 'source-delete', text: '撤销条件的记录依据' },
    ],
  } }
}

test('role-specific query scopes and added action conditions come from the actual specification and its sources', () => {
  const current = accounting(), previous = structuredClone(current)
  previous.contract.roles = ['owner']
  previous.contract.queries[0].where = true
  previous.contract.commands = []
  const model = buildProjectUnderstanding({ spec: current, previous })
  const query = model.queries.find(item => item.id === 'list')
  assert.deepEqual(query.access.map(item => [item.role, item.status, item.condition]), [
    ['owner', 'granted', '本人创建'], ['guest', 'not_granted', ''],
  ])
  assert.deepEqual(query.sources, ['查看范围的记录依据'])
  const change = model.changeStories.find(item => item.kind === 'queryScope' && item.queryId === 'list')
  assert.match(change.before.text, /全部记录/u)
  assert.match(change.after.text, /本人创建/u)
  assert.match(change.after.text, /访客.*未获/u)
  assert.deepEqual(model.actions.find(item => item.id === 'remove').sources, ['撤销条件的记录依据'])
  assert.match(model.actions.find(item => item.id === 'remove').rows[0].briefCondition, /本人创建/u)
})

test('a false query condition means no matching records, not missing role permission', () => {
  const spec = accounting()
  spec.contract.queries[0].where = false
  const query = buildProjectUnderstanding({ spec }).queries[0]
  assert.equal(query.access.find(item => item.role === 'owner').status, 'no_matches')
  assert.equal(query.access.find(item => item.role === 'guest').status, 'not_granted')
})

test('a role-specific OR is not simplified into owner-only access and English retains the rule', () => {
  const spec = accounting()
  spec.contract.queries[0].where = ['or', ['eq', ['row', '_createdBy'], ['actor.id']], ['gt', ['row', 'amount'], 500]]
  const zh = buildProjectUnderstanding({ spec }).queries[0].access.find(item => item.role === 'owner')
  const en = buildProjectUnderstanding({ spec, zh: false }).queries[0].access.find(item => item.role === 'owner')
  assert.match(zh.condition, /本人创建.*或/u)
  assert.match(en.condition, /Created by me.*or/i)
  assert.notEqual(zh.condition, '本人创建')
})

test('a changed query projection does not invent a visibility change', () => {
  const previous = accounting(), current = structuredClone(previous)
  current.contract.queries[0].fields = ['_id']
  const model = buildProjectUnderstanding({ spec: current, previous })
  assert.ok(!model.changeStories.some(item => item.kind === 'queryScope'))
  assert.ok(model.changes.some(item => item.group === 'queries' && item.id === 'list'))
})

test('a new action with different role conditions does not present one role’s condition as universal', () => {
  const current = accounting()
  const action = current.contract.commands[0]
  action.roles = ['owner', 'guest']
  action.guard = ['or', ['actor.hasRole', 'guest'], ['eq', ['row', '_createdBy'], ['actor.id']]]
  const projected = buildProjectUnderstanding({ spec: current }).actions[0]
  const groups = understanding.actionConditionGroups(projected, 'all')
  assert.equal(groups.length, 2)
  assert.match(groups.find(item => item.roles.includes('报销人')).condition, /本人创建/u)
  assert.doesNotMatch(groups.find(item => item.roles.includes('访客')).condition, /本人创建/u)
  assert.equal(understanding.actionConditionGroups(projected, 'owner').length, 1)
  assert.match(understanding.actionConditionGroups(projected, 'owner')[0].condition, /本人创建/u)
})

test('a changed action condition is compared for each affected role rather than projected from the first role', () => {
  const current = accounting(), previous = structuredClone(current)
  const after = current.contract.commands[0], before = previous.contract.commands[0]
  after.roles = before.roles = ['owner', 'guest']
  before.guard = true
  after.guard = ['or', ['actor.hasRole', 'guest'], ['eq', ['row', '_createdBy'], ['actor.id']]]
  const stories = buildProjectUnderstanding({ spec: current, previous }).changeStories.filter(item => item.kind === 'condition')
  assert.equal(stories.length, 1)
  assert.deepEqual(stories[0].roleLabels, ['报销人'])
  assert.match(stories[0].after.text, /本人创建/u)
})

test('pre-V1 clarification turn resolves a discussion-only understanding entry without fabricating a spec', () => {
  const turns = [{
    requestId: 'r1-clarify',
    initial: true,
    status: 'clarification',
    text: '我想做一个轻量的留言板软件',
    result: {
      intake: {
        questions: [
          { id: 'q1', text: '谁可以看到留言？', options: [{ id: 'a', text: '仅本班师生' }] },
        ],
      },
    },
    understanding: {
      requestId: 'r1-clarify',
      baseVersion: null,
      version: null,
      phase: 'discussion',
      topic: '轻量的留言板软件',
      summary: '等待确认留言可见范围与删除权限。',
      facts: ['我想做一个轻量的留言板软件'],
      openQuestions: [{ id: 'q1', text: '谁可以看到留言？' }],
      proposedChanges: [],
      hasSpec: false,
    },
  }]
  const entries = understanding.resolveTurnUnderstandingEntries({ turns, kernel: { history: [], current: null, preview: null } })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].testId, 'understanding-pill-current')
  assert.equal(entries[0].isCurrent, true)
  assert.equal(entries[0].spec, null)
  assert.equal(entries[0].phase, 'discussion')
  const model = buildProjectUnderstanding({ spec: null, turnUnderstanding: entries[0].turnUnderstanding })
  assert.equal(model.hasSpec, false)
  assert.equal(model.groups.length, 0)
  assert.deepEqual(model.turnContext.facts, ['我想做一个轻量的留言板软件'])
  assert.equal(model.turnContext.openQuestions[0].text, '谁可以看到留言？')
})

test('three distinct turns on the same business version V2 stay separate and only the latest owns current', () => {
  const v1 = accounting()
  v1.number = 1; v1.request = 'r1-v1'
  const v2 = accounting()
  v2.number = 2; v2.request = 'r2-v2'
  const turns = [
    { requestId: 'r1-v1', initial: true, status: 'prototype', text: '建立报销本', understanding: { requestId: 'r1-v1', version: 1, phase: 'adopted', topic: '首版报销本', summary: 'V1 已生效。', facts: ['建立报销本'], hasSpec: true, specRevision: 1 } },
    { requestId: 'r2-v2', status: 'prototype', text: '增加访客隔离', understanding: { requestId: 'r2-v2', version: 2, phase: 'adopted', topic: '访客隔离', summary: 'V2 已生效，访客不可查看。', facts: ['增加访客隔离'], hasSpec: true, specRevision: 2 } },
    { requestId: 'r3-disc-a', status: 'answered', text: '报销人和主管提交都要审核吗？', understanding: { requestId: 'r3-disc-a', version: 2, baseVersion: 2, phase: 'discussion', topic: '全员审核讨论', summary: '讨论全员提交都需要审核。', facts: ['报销人和主管提交都要审核吗？'], hasSpec: true, specRevision: 2 } },
    { requestId: 'r4-disc-b', status: 'answered', text: '主管发的不用审核，只审普通成员。', understanding: { requestId: 'r4-disc-b', version: 2, baseVersion: 2, phase: 'discussion', topic: '仅审普通成员', summary: '主管直发，仅普通成员需审核。', facts: ['主管发的不用审核，只审普通成员。'], hasSpec: true, specRevision: 2 } },
  ]
  const entries = understanding.resolveTurnUnderstandingEntries({ turns, kernel: { history: [v1], current: v2, preview: null } })
  assert.equal(entries.length, 4)
  assert.equal(entries.filter((e) => e.testId === 'understanding-pill-current').length, 1)
  assert.equal(entries[0].testId, 'understanding-pill-v1')
  assert.equal(entries[1].testId, 'understanding-pill-v2')
  assert.equal(entries[2].testId, 'understanding-pill-turn-r3-disc-a')
  assert.equal(entries[3].testId, 'understanding-pill-current')
  assert.equal(entries[1].turnUnderstanding.topic, '访客隔离')
  assert.equal(entries[2].turnUnderstanding.topic, '全员审核讨论')
  assert.equal(entries[3].turnUnderstanding.topic, '仅审普通成员')
  assert.notEqual(entries[2].turnUnderstanding.summary, entries[3].turnUnderstanding.summary)
  assert.equal(entries[2].isHistory, true)
  assert.equal(entries[3].isCurrent, true)
})

test('legacy turn without recorded understanding or spec discloses missingEvidence instead of inventing facts', () => {
  const turns = [{ requestId: 'legacy-empty', status: 'answered', text: '', result: {} }]
  const entries = understanding.resolveTurnUnderstandingEntries({ turns, kernel: { history: [], current: null, preview: null } })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].turnUnderstanding.missingEvidence, true)
  assert.deepEqual(entries[0].turnUnderstanding.facts, [])
})

test('blocked failure turn does not steal current understanding from the previous valid turn', () => {
  const v1 = accounting()
  v1.number = 1; v1.request = 'r1'
  const turns = [
    { requestId: 'r1', initial: true, status: 'prototype', text: '首版', result: { title: '报销' } },
    { requestId: 'r2-fail', status: 'blocked', text: '触发失败的修改', result: { unimplemented: { code: 'MODEL_ERROR' } } },
  ]
  const entries = understanding.resolveTurnUnderstandingEntries({ turns, kernel: { history: [], current: v1, preview: null } })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].requestId, 'r1')
  assert.equal(entries[0].testId, 'understanding-pill-current')
})
