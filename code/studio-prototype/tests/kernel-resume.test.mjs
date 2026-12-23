import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerBody } from '../src/kernel-client.mjs'
import { inspectKernel } from '../src/kernel-inspector.mjs'
import { questionState, answerValues, recoverView, sameReplies, viewFailure } from '../src/kernel-resume.mjs'

const zh = (s) => s
const en = (_, s) => s
function example(feedback = false) {
  const requestId = 'card'
  const text = '帮大家登记积分。'
  const working = { revision: 2, hash: 'v2' }
  const card = {
    requestId,
    ...(feedback ? { working, revision: 2, questionnaireHash: 'later' } : { hash: 'first' }),
    questions: ['积分何时入账？', '上限是多少？'].map((text, i) => ({
      id: `q${i}`, text, options: [{ id: 'o0', text: '当天' }, { id: 'o1', text: '次日' }],
    })),
  }
  const result = feedback ? { clarification: card } : { intake: card }
  const turns = [{ requestId, text, status: 'clarification', result }]
  const reply = answerBody(card, { q0: '次日', q1: '每天 20 分' })
  const kernel = {
    session: 'new', canResumeView: true, resumeInput: { ...reply, text },
    viewError: { code: 'UI_INVALID', attempts: 2, cause: 'UI_RECORD_BINDING' },
    ...(feedback && { current: { number: 2 }, working, actors: [{ id: 'a' }, { id: 'b' }] }),
  }
  const project = feedback ? { failed: { owner: 'a', ...reply } } : {}
  return { kernel, turns, card, project, actor: feedback ? 'a' : '' }
}
const recover = ({ kernel, turns, project, actor }) => recoverView(kernel, turns, project, actor)

test('recover only an exact live intake or feedback card and a complete ordered submission', () => {
  for (const feedback of [false, true]) {
    const data = example(feedback)
    assert.deepEqual(recover(data), data.kernel.resumeInput)
    for (const invalidate of [
      d => delete d.kernel.canResumeView,
      d => delete d.kernel.resumeInput,
      d => { d.kernel.preview = {} },
      d => { d.project.error = 'STALE_VIEW' },
      d => { d.kernel.viewError.code = 'RULES_INVALID' },
      d => { d.turns[0].text += '变更' },
      d => { d.turns.push({ requestId: 'new', status: 'note' }) },
      d => { d.card.confirmedByRequestId = 'done' },
      d => { d.card.requestId = 'other' },
      d => { d.card[feedback ? 'questionnaireHash' : 'hash'] += 'changed' },
      d => { d.kernel.resumeInput.answers.reverse() },
      d => { d.kernel.resumeInput.answers.pop() },
      d => { d.kernel.resumeInput.answers[0].text = ' ' },
      d => { d.kernel.resumeInput.intent = 'requirements' },
    ]) {
      const copy = structuredClone(data)
      invalidate(copy)
      assert.equal(recover(copy), null, String(invalidate))
    }
  }
})

test('feedback is scoped to current revision, working hash and actual submitter', () => {
  const data = example(true)
  assert.equal(recover({ ...data, actor: 'b' }), null)
  assert.equal(recover({ ...data, project: {} }), null)
  data.project.failed.answers = [{ questionId: 'q0', text: '当天' }]
  assert.equal(recover(data), null)
  const changed = example(true)
  changed.kernel.working = { ...changed.kernel.working, hash: 'other' }
  assert.equal(recover(changed), null)
  const later = example(true)
  later.kernel.current.number++
  assert.equal(recover(later), null)
})

test('only a revalidated selection may cross iframe sessions, never across actors or versions', () => {
  const data = example(true)
  const ref = { actor: 'a', session: 'new', revision: 2, entity: 'task', id: 7, binding: 'stamp', quote: '任务 7' }
  data.kernel.resumeInput.reference = ref
  data.turns[0].reference = { ...ref, session: 'old' }
  data.project = {}
  assert.deepEqual(recover(data).reference, ref)
  assert.equal(recover({ ...data, actor: 'b' }), null)
  for (const [key, value] of Object.entries({ actor: 'b', session: 'old', revision: 1, binding: 'other', id: 8 })) {
    const copy = structuredClone(data)
    copy.kernel.resumeInput.reference[key] = value
    assert.equal(recover(copy), null, key)
  }
  delete data.kernel.resumeInput.reference
  assert.equal(recover(data), null)
})

test('restore submitted option and free text without replacing an edited or intentionally empty draft', () => {
  const { kernel: { resumeInput }, card } = example()
  const restored = questionState(card, null, resumeInput)
  assert.deepEqual(restored.values, { q0: 'o1', q1: 'custom' })
  const body = () => answerBody(card, answerValues(card, restored))
  assert.equal(sameReplies(resumeInput, body()), true)
  restored.custom.q1 = ''
  assert.equal(questionState(card, restored, resumeInput).custom.q1, '')
  assert.equal(sameReplies(resumeInput, body()), false)
  assert.deepEqual(questionState({ ...card, hash: 'new' }, restored).values, {})
  card.questions[0].options.push({ id: 'o2', text: '次日' })
  assert.equal(questionState(card, null, resumeInput).values.q0, 'custom')
})

test('unpublished replies belong only to the interrupted round, not to prior versions or later edits', () => {
  const data = example()
  data.turns.unshift({ requestId: 'past', status: 'note', text: '原有要求', result: {} })
  const resume = recover(data)
  const view = inspectKernel({ ...data, resume }, zh)
  assert.equal(view.rounds.length, 2)
  assert.equal(view.journey.state, 'interrupted')
  assert.equal(view.journey.questions[1].answer, '每天 20 分')
  assert.equal(view.version, undefined)
  assert.equal(view.journey.page, 'unknown')
  const prior = inspectKernel({ ...data, resume, round: 0 }, zh)
  assert.equal(prior.interrupted, false)
  assert.deepEqual(prior.origin.answers, [])
  const other = inspectKernel({ ...data, resume: null }, zh)
  assert.equal(other.interrupted, false)
  assert.deepEqual(other.origin.answers, [])
})

test('a stopped plain request has its own round, no leaked diagnostics or invented attempts', () => {
  const data = example()
  data.turns = []
  data.kernel.resumeInput = { text: '记积分', intent: 'requirements', private: 'internal' }
  data.kernel.viewError = { code: 'VIEW_INTERRUPTED', cause: 'internal' }
  const resume = recover(data)
  assert.deepEqual(resume, { text: '记积分', intent: 'requirements' })
  assert.equal(inspectKernel({ ...data, resume }, zh).origin.text, '记积分')
  assert.doesNotMatch(viewFailure(data.kernel.viewError, en), /internal|attempts/)
  assert.match(viewFailure(example().kernel.viewError, zh), /2 次/)
  assert.match(viewFailure(example().kernel.viewError, en), /2 attempts/)
})
