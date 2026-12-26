import assert from 'node:assert/strict'
import test from 'node:test'
import {
  groupForView, openWorkspaceView, returnToRuleView, workspaceGroups, workspaceNavigation, workspaceViews,
} from '../src/kernel-navigation.mjs'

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

test('contextual rule links restore the originating request and rule when stepping back', () => {
  const overview = { requestId: 'earlier', kind: 'commands', id: 'submit' }
  const rule = { ...overview, path: 'commands.submit' }
  const chosen = openWorkspaceView(workspaceNavigation(), 'understanding', overview)
  const dsl = openWorkspaceView(chosen, 'dsl', rule)
  const knowledge = openWorkspaceView(dsl, 'knowledge', rule)
  const backToDsl = returnToRuleView(knowledge)
  assert.equal(backToDsl.view, 'dsl')
  assert.deepEqual(backToDsl.focuses.dsl, rule)
  const backToOverview = returnToRuleView(backToDsl)
  assert.equal(backToOverview.view, 'understanding')
  assert.deepEqual(backToOverview.focuses.understanding, overview)
  assert.deepEqual(backToOverview.trail, [])
})

test('old view IDs still open directly and a view keeps only its own selection', () => {
  for (const view of workspaceViews) assert.equal(workspaceNavigation(view).view, view)
  assert.equal(workspaceNavigation('missing').view, null)
  const run = openWorkspaceView(workspaceNavigation(), 'collaboration', { requestId: 'history' })
  const detail = openWorkspaceView(run, 'dsl', { requestId: 'current' })
  const back = returnToRuleView(detail)
  assert.equal(back.view, 'understanding')
  assert.deepEqual(back.focuses.understanding, { requestId: 'current' })
  assert.deepEqual(back.focuses.collaboration, { requestId: 'history' })
})
