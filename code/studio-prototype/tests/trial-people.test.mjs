import test from 'node:test'
import assert from 'node:assert/strict'
import { trialPeople, trialScope } from '../src/trial-people.mjs'

const version = (roles) => ({
  contract: { roles },
  labels: { roles: { guest: '访问者', approver: '确认人', user: '你' } },
})
const roster = (roles) =>
  roles.flatMap((role) => [1, 2].map((i) => ({ id: `${role}-${i}`, roles: [role] })))
test('trial aliases match the original design, preserve real ids and stay stable when a new role is inserted', () => {
  const roles = ['guest', 'approver'],
    current = version(roles)
  const kernel = { current, actors: roster(roles) }
  const original = trialPeople(kernel, true)
  assert.deepEqual(
    original.map((p) => [p.name, p.role, p.id]),
    [
      ['林夏', '访问者', 'guest-1'],
      ['陈晨', '访问者', 'guest-2'],
      ['周宁', '确认人', 'approver-1'],
      ['苏晴', '确认人', 'approver-2'],
    ],
  )
  const next = ['user', 'approver', 'guest']
  const people = trialPeople({ ...kernel, preview: version(next), actors: roster(next) }, true)
  for (const p of original)
    assert.deepEqual(
      people.find((x) => x.id === p.id),
      p,
    )
  assert.equal(people[0].role, '用户')
  assert.equal(new Set(people.map((p) => p.name)).size, people.length)
  assert.deepEqual(
    trialPeople({ current: version(next), history: [current], actors: roster(next) }, true),
    people,
  )
})
test('the menu lists only server identities and localizes display without changing keys', () => {
  const roles = Array.from({ length: 18 }, (_, i) => 'agent' + i)
  const kernel = { current: version(roles), actors: roster(roles).slice(1) }
  const zh = trialPeople(kernel, true),
    en = trialPeople(kernel, false)
  assert.deepEqual(
    zh.map((p) => p.id),
    kernel.actors.map((p) => p.id),
  )
  assert.deepEqual(
    zh.map((p) => p.id),
    en.map((p) => p.id),
  )
  assert.equal(new Set(zh.map((p) => p.name)).size, zh.length)
  assert.equal(new Set(en.map((p) => p.name)).size, en.length)
  assert.equal(zh[0].name, '陈晨')
  assert.deepEqual(trialPeople(null, true), [])
})

test('the identity picker only claims shared or private reads proven by the current queries', () => {
  const kernel = { current: version(['user']), actors: roster(['user']) }
  const all = { roles: ['user'], where: true, input: [] }
  const own = { ...all, where: ['eq', ['row', '_createdBy'], ['actor.id']] }
  assert.equal(trialScope(kernel), 'unknown')
  kernel.current.contract.queries = [all]
  assert.equal(trialScope(kernel), 'shared')
  kernel.preview = version(['user'])
  kernel.preview.contract.queries = [own]
  assert.equal(trialScope(kernel), 'own')
  kernel.preview.contract.queries = [own, all]
  assert.equal(trialScope(kernel), 'mixed')
  for (const q of [
    { ...all, roles: ['manager'] },
    { ...all, impl: { extern: 'choose' } },
    { ...all, input: [{ id: 'key' }] },
    { ...own, where: ['or', own.where, true] },
  ]) {
    kernel.preview.contract.queries = [q]
    assert.equal(trialScope(kernel), 'unknown')
  }
  delete kernel.preview
  kernel.actors = roster(['user', 'manager'])
  assert.equal(trialScope(kernel), 'unknown')
})

test('first-person labels never identify two different trial actors as the same person', () => {
  const current = version(['player'])
  current.labels.roles.player = '我自己'
  const people = trialPeople({current,actors:roster(['player'])}, true)
  assert.deepEqual(people.map(p=>[p.name,p.role]),[['林夏','用户'],['陈晨','用户']])
  current.labels.roles.player = '记分员'
  assert.equal(trialPeople({current,actors:roster(['player'])},true)[0].role,'记分员')
})
