import assert from 'node:assert/strict'
import test from 'node:test'
import { groupForView, workspaceGroups, workspaceViews } from '../src/kernel-navigation.mjs'

test('developer navigation groups the seven views by task without hiding a detail view', () => {
  assert.deepEqual(workspaceGroups.map((group) => group.id), [
    'understanding', 'prototype', 'collaboration', 'delivery',
  ])
  assert.deepEqual(workspaceViews, [
    'understanding', 'dsl', 'changes', 'knowledge', 'prototype', 'collaboration', 'delivery',
  ])
  assert.equal(groupForView('prototype'), 'prototype')
  assert.equal(groupForView('understanding'), 'understanding')
  assert.equal(groupForView('dsl'), 'understanding')
  assert.equal(groupForView('changes'), 'understanding')
  assert.equal(groupForView('knowledge'), 'understanding')
  assert.equal(groupForView('collaboration'), 'collaboration')
  assert.equal(groupForView('delivery'), 'delivery')
  assert.equal(groupForView('missing'), 'prototype')
})
