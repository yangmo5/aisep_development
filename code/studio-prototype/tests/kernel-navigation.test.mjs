import assert from 'node:assert/strict'
import test from 'node:test'
import {
  groupForView, openWorkspaceView, returnToRuleView, workspaceGroups, workspaceNavigation, workspaceViews,
} from '../src/kernel-navigation.mjs'

test('developer navigation groups the eight views by task without hiding a detail view', () => {
  // Developer navigation groups evolved to 6 task groups (prototype, dsl, collaboration, knowledge, policy, delivery)
  assert.deepEqual(workspaceGroups.map((group) => group.id), [
    'prototype', 'dsl', 'collaboration', 'knowledge', 'policy', 'delivery',
  ])
  assert.deepEqual(workspaceViews, [
    'prototype', 'dsl', 'understanding', 'changes', 'collaboration', 'knowledge', 'policy', 'delivery',
  ])
  assert.equal(groupForView('prototype'), 'prototype')
  assert.equal(groupForView('dsl'), 'dsl')
  assert.equal(groupForView('understanding'), 'dsl')
  assert.equal(groupForView('changes'), 'dsl')
  assert.equal(groupForView('collaboration'), 'collaboration')
  assert.equal(groupForView('knowledge'), 'knowledge')
  assert.equal(groupForView('policy'), 'policy')
  assert.equal(groupForView('delivery'), 'delivery')
  assert.equal(groupForView('missing'), 'prototype')
})

test('contextual rule links restore the originating request and rule when stepping back', () => {
  const overview = { requestId: 'earlier', kind: 'commands', id: 'submit' }
  const rule = { ...overview, path: 'commands.submit' }
  const chosen = openWorkspaceView(workspaceNavigation(), 'dsl', overview)
  const understanding = openWorkspaceView(chosen, 'understanding', rule)
  const changes = openWorkspaceView(understanding, 'changes', rule)
  const backToUnderstanding = returnToRuleView(changes)
  assert.equal(backToUnderstanding.view, 'understanding')
  assert.deepEqual(backToUnderstanding.focuses.understanding, rule)
  const backToDsl = returnToRuleView(backToUnderstanding)
  assert.equal(backToDsl.view, 'dsl')
  assert.deepEqual(backToDsl.focuses.dsl, overview)
  assert.deepEqual(backToDsl.trail, [])
})

test('old view IDs still open directly and a view keeps only its own selection', () => {
  for (const view of workspaceViews) assert.equal(workspaceNavigation(view).view, view)
  assert.equal(workspaceNavigation('missing').view, null)
  const run = openWorkspaceView(workspaceNavigation(), 'collaboration', { requestId: 'history' })
  const detail = openWorkspaceView(run, 'understanding', { requestId: 'current' })
  const back = returnToRuleView(detail)
  assert.equal(back.view, 'dsl')
  assert.deepEqual(back.focuses.dsl, { requestId: 'current' })
  assert.deepEqual(back.focuses.collaboration, { requestId: 'history' })
})
