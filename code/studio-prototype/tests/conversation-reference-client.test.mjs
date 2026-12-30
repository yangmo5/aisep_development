import assert from 'node:assert/strict'
import test from 'node:test'
import * as references from '../src/conversation-reference.mjs'

test('page-only recovery restores only the server-held reference for the same project and actor', () => {
  const contextReference = { id:'r1', kind:'ui',
    scope:{ projectId:'p1', session:'new', actor:'a', working:{ revision:1, hash:'h' }, previewRequestId:null },
    source:{ kind:'current', version:1, request:null }, target:{ kind:'element', id:'dsl:title' }, quote:'V1 · title' }
  const kernel = { session:'new', current:{ number:1 }, working:{ revision:1, hash:'h' },
    actors:[{ id:'a' }, { id:'b' }], canResumeView:true, viewError:{ code:'UI_INVALID' },
    resumeInput:{ intent:'requirements', text:'把它改成蓝色。', contextReference } }
  assert.equal(typeof references.recoverContextView, 'function')
  const recover = (projectId, actor, state = kernel) => references.recoverContextView(state, [], {}, actor, projectId)
  assert.deepEqual(recover('p1', 'a').contextReference, contextReference)
  assert.equal(recover('p1', 'b'), null)
  assert.equal(recover('p2', 'a'), null)
  assert.equal(recover('p1', 'a', { ...kernel, session:'other' }), null)
  assert.equal(recover('p1', 'a', { ...kernel, working:{ revision:2, hash:'other' } }), null)
})
