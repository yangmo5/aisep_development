import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finishSubmission } from '../src/kernel-client.mjs'

test('a stop racing with a committed result reports completion and keeps the next draft', () => {
  const flight = { requestId:'sent', owner:'a', detached:true, text:'Earlier request', stopRequested:true }
  const project = { inFlight:flight, drafts:{ a:{ text:'Next draft' } } }
  const completed = { requestId:'sent', status:'answered', result:{ message:'Done' } }
  const outcome = finishSubmission(project, flight, completed, null)
  assert.equal(outcome.requestNotice, 'committed')
  assert.equal(outcome.error, null)
  assert.equal(outcome.drafts.a.text, 'Next draft')
})
