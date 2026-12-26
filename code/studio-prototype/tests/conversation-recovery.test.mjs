import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as client from '../src/kernel-client.mjs'

const zh = (first) => first
const en = (_, second) => second

test('the independent-check failure has a plain-language message and is a submission failure', () => {
  assert.match(client.issue('UNVERIFIED_CHANGE', zh), /独立核对.*预期/u)
  assert.match(client.issue('UNVERIFIED_CHANGE', en), /independent check.*expected/i)
  assert.ok(!client.issue('UNVERIFIED_CHANGE', zh).includes('UNVERIFIED_CHANGE'))
  for (const code of ['UNVERIFIED_CHANGE','CONTRACT_INVALID','EXPECTATION_INVALID','OUTPUT_TRUNCATED']) {
    assert.equal(client.isGenerationFailure(code), true)
  }
  assert.equal(client.isGenerationFailure('STALE_CARD'), false)
  assert.equal(client.isGenerationFailure('WRONG_BACKEND'), false)
})

test('read-only reconciliation recovers a blocked check outcome for the same submission', () => {
  const flight = { requestId:'sent', owner:'a', detached:true, text:'Keep the existing results.' }
  const draft = { text:'A separate new draft.' }
  const project = { inFlight:flight, drafts:{ a:draft, b:{ text:'Other identity.' } } }
  const blocked = { requestId:'sent', status:'blocked', result:{ unimplemented:{ code:'UNVERIFIED_CHANGE' } } }
  const outcome = client.finishSubmission(project, flight, blocked, null)
  assert.equal(outcome.error, 'UNVERIFIED_CHANGE')
  assert.equal(outcome.inFlight, null)
  assert.deepEqual(outcome.drafts,project.drafts)
  assert.deepEqual(outcome.failed, flight)
  assert.equal(client.finishSubmission(project, flight, { ...blocked, requestId:'unrelated' }, null).error, null)
  assert.equal(client.finishSubmission(project, flight, { ...blocked, result:{ unimplemented:{ code:'OTHER' } } }, null).error, null)
  assert.equal(client.finishSubmission(project, flight, blocked, 'STALE_BASE').error, 'STALE_BASE')
})

test('only the submitting identity can recover the exact card and ordered answers it already sent', () => {
  const questions = [{ id:'one' }, { id:'two' }]
  const answers = [{ questionId:'one', text:'The same day.' }, { questionId:'two', text:'Use the last confirmed result.' }]
  const intake = { requestId:'opening', hash:'original', questions }
  const first = { owner:'start', intakeRequestId:'opening', intakeHash:'original', answers }
  const feedback = { requestId:'follow-up', questionnaireHash:'frozen', previewRequestId:'draft-a', questions }
  const second = { owner:'a', feedbackRequestId:'follow-up', questionnaireHash:'frozen', previewRequestId:'draft-a', answers }
  assert.deepEqual(client.failedCardAnswers(intake, first, 'start'), answers)
  assert.deepEqual(client.failedCardAnswers(feedback, second, 'a'), answers)
  assert.equal(client.failedCardAnswers(feedback, second, 'b'), undefined)
  assert.equal(client.failedCardAnswers(feedback, { ...second, previewRequestId:'draft-b' }, 'a'), undefined)
  assert.equal(client.failedCardAnswers(feedback, { ...second, questionnaireHash:'old' }, 'a'), undefined)
  assert.equal(client.failedCardAnswers(intake, { ...first, intakeHash:'old' }, 'start'), undefined)
  assert.equal(client.failedCardAnswers(intake, { ...first, answers:[answers[1],answers[0]] }, 'start'), undefined)
  assert.equal(client.failedCardAnswers(intake, { ...first, answers:[answers[0],{ ...answers[1], text:' ' }] }, 'start'), undefined)
})

test('BUSINESS_REGRESSION and other generation failures have plain-language messages and preserve drafts/answers', () => {
  for (const code of ['BUSINESS_REGRESSION', 'TURN_INVALID', 'EXPECTATION_MISMATCH', 'MODEL_RESPONSE_EMPTY', 'GAPS']) {
    assert.equal(client.isGenerationFailure(code), true, code)
    assert.ok(!client.issue(code, zh).includes(code), `zh message should not leak ${code}`)
    assert.ok(!client.issue(code, en).includes(code), `en message should not leak ${code}`)
  }
  const flight = { requestId: 'reg', owner: 'a', detached: true, text: '老师以后免审' }
  const project = { inFlight: flight, drafts: { a: { text: '   ' } } }
  const blocked = { requestId: 'reg', status: 'blocked', result: { unimplemented: { code: 'BUSINESS_REGRESSION' } } }
  const outcome = client.finishSubmission(project, flight, blocked, null)
  assert.equal(outcome.error, 'BUSINESS_REGRESSION')
  assert.equal(outcome.drafts.a.text, '老师以后免审')
  assert.deepEqual(outcome.failed, flight)
})

test('optional questions can be skipped cleanly in answerBody and failedCardAnswers without breaking required checks', () => {
  const card = {
    requestId: 'c1', hash: 'h1',
    questions: [
      { id: 'q0', required: true },
      { id: 'q1', optional: true },
      { id: 'q2', required: false },
    ],
  }
  const body = client.answerBody(card, { q0: '仅本班可见', q1: '   ', q2: '' })
  assert.deepEqual(body.answers, [{ questionId: 'q0', text: '仅本班可见' }])
  assert.deepEqual(
    client.failedCardAnswers(card, { owner: 'start', ...body }, 'start'),
    [{ questionId: 'q0', text: '仅本班可见' }],
  )
  // Missing a required question must still be rejected.
  assert.equal(
    client.failedCardAnswers(card, { owner: 'start', ...body, answers: [{ questionId: 'q1', text: '可编辑' }] }, 'start'),
    undefined,
  )
})
