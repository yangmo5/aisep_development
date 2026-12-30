import test from 'node:test'
import assert from 'node:assert/strict'

async function projectLinkModule() {
  try {
    return await import('../src/project-link.mjs')
  } catch (error) {
    assert.fail(`project-link module is missing: ${error.message}`)
  }
}

test('project links accept one remoteId and keep QA mode separate from project data', async () => {
  const { readProjectLink, isQaSearch } = await projectLinkModule()

  assert.deepEqual(readProjectLink('?qa&project=p_20261223_a1b2c3'), {
    present: true,
    id: 'p_20261223_a1b2c3',
  })
  assert.equal(isQaSearch('?qa&project=p_20261223_a1b2c3'), true)
  assert.deepEqual(readProjectLink('?project=expense-text'), { present: true, id: null })
  assert.deepEqual(readProjectLink('?project=p_a&project=p_b'), { present: true, id: null })
  assert.deepEqual(readProjectLink('?qa'), { present: false, id: null })
  assert.equal(isQaSearch('?project=p_20261223_a1b2c3'), false)
})

test('removing a project link preserves unrelated query state, pathname, and release hash', async () => {
  const { withoutProjectParam } = await projectLinkModule()

  assert.equal(
    withoutProjectParam(
      'https://studio.invalid/workbench?qa=1&project=p_20261223_a1b2c3&view=developer#build/r7/source',
    ),
    '/workbench?qa=1&view=developer#build/r7/source',
  )
  assert.equal(withoutProjectParam('https://studio.invalid/?qa&project=p_20261223_a1b2c3'), '/?qa')
  assert.equal(withoutProjectParam('https://studio.invalid/?project=p_20261223_a1b2c3'), '/')
})

test('the collaboration entry applies only to a single valid project and exact view', async () => {
  const { readCollaborationLink, withoutProjectParam } = await projectLinkModule()
  const link = '?project=p_one&view=collaboration'
  const runId = '094518b8-e6d6-4790-af6d-2889cb9f80f4'
  assert.deepEqual(readCollaborationLink(link), { projectId: 'p_one', runId: null })
  assert.deepEqual(readCollaborationLink(link + '&run=' + runId), { projectId: 'p_one', runId })
  assert.deepEqual(readCollaborationLink(link + '&run=first&run=second'), { projectId: 'p_one', runId: null })
  assert.deepEqual(readCollaborationLink(link + '&run='), { projectId: 'p_one', runId: null })
  assert.equal(readCollaborationLink('?view=collaboration&run=' + runId), null)
  assert.equal(readCollaborationLink('?project=one&view=collaboration'), null)
  assert.equal(readCollaborationLink(link + '&view=prototype'), null)
  assert.equal(readCollaborationLink('?project=p_one&run=' + runId), null)
  assert.equal(withoutProjectParam('/?qa=1&project=p_one&view=collaboration&run=' + runId + '#build'), '/?qa=1#build')
  assert.equal(withoutProjectParam('/?project=p_one&run=build-7'), '/?run=build-7')
})

test('readViewLink supports all developer workspace views and strips valid view params cleanly', async () => {
  const { readViewLink, withoutProjectParam } = await projectLinkModule()
  assert.deepEqual(readViewLink('?project=p_20261223_b7f6c5&view=understanding'), {
    projectId: 'p_20261223_b7f6c5', view: 'understanding', runId: null, requestId: null,
  })
  assert.deepEqual(readViewLink('?project=p_20261223_b7f6c5&view=delivery'), {
    projectId: 'p_20261223_b7f6c5', view: 'delivery', runId: null, requestId: null,
  })
  assert.deepEqual(readViewLink('?project=p_20261223_b7f6c5&view=policy'), {
    projectId: 'p_20261223_b7f6c5', view: 'policy', runId: null, requestId: null,
  })
  assert.deepEqual(readViewLink('?project=p_20261223_b7f6c5&view=collaboration&request=req-2'), {
    projectId: 'p_20261223_b7f6c5', view: 'collaboration', runId: null, requestId: 'req-2',
  })
  assert.equal(readViewLink('?project=p_20261223_b7f6c5&view=developer'), null)
  assert.equal(withoutProjectParam('/?qa=1&project=p_20261223_b7f6c5&view=understanding'), '/?qa=1')
  assert.equal(withoutProjectParam('/?project=p_20261223_b7f6c5&view=collaboration&request=req-2'), '/')
})
