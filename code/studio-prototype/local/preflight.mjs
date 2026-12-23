import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { quoteTotal } from '../src/calculator.mjs'
import { deliveryPlan } from '../src/delivery-plan.mjs'

// These probes use an empty in-memory runtime and synthetic inputs only. They do not
// read the generated contract's own scenarios or any trial rows, identities or drafts.
const student = { id: 'one', roles: ['student'] }
const peer = { id: 'two', roles: ['student'] }
const teacher = { id: 'reviewer', roles: ['teacher'] }
function readBoard(kernel, rules) {
  const post = (actor, body) => kernel.command('post', actor, { body })
  const approve = ({ id }) => kernel.command('approve', teacher, { id })
  const visible = (actor, msg) => {
    const feed = kernel.query('feed', actor)
    if (feed.status !== 'ok' || msg.status !== 'ok') return 'error'
    return feed.rows.some((row) => row._id === msg.id) ? 'visible' : 'hidden'
  }
  const control = post(student, 'Public control')
  if (rules.review) approve(control)
  const message = post(student, 'New post')
  const observations = {
    control: visible(peer, control),
    author: visible(student, message),
    teacher: visible(teacher, message),
    peer: visible(peer, message),
  }
  if (rules.review)
    observations.approved = approve(message).status === 'ok' ? visible(peer, message) : 'error'
  observations.teacherPost = visible(peer, post(teacher, 'Teacher post'))
  observations.otherDelete = kernel.command('remove', peer, { id: message.id }).status
  observations.retained = visible(student, message)
  return observations
}
function readCalendar(kernel) {
  const reserve = (actor, start) =>
    kernel.command('reserve', actor, { date: '2030-05-20', start, end: start + 1 })
  const first = reserve(student, 9)
  const before = kernel.query('schedule', student)
  const overlap = reserve(peer, 9)
  const after = kernel.query('schedule', student)
  const intact =
    first.status === 'ok' &&
    before.status === 'ok' &&
    before.rows.length === 1 &&
    before.rows[0]._id === first.id &&
    JSON.stringify(before) === JSON.stringify(after)
  return {
    first: first.status,
    overlap: overlap.status,
    unchanged: intact ? 'intact' : 'error',
    adjacent: reserve(peer, 10).status,
  }
}
export function checkBeforeGeneration(spec, contract) {
  const plan = deliveryPlan(spec)
  if (!plan || plan.method !== 'contract') return undefined
  const started = performance.now()
  let observed
  if (plan.reason === 'threshold') {
    observed = Object.fromEntries(
      plan.cases.map(({ id, amount }) => {
        const input = { price: (amount / 100).toFixed(2), count: 1, rate: spec.rules.rate }
        return [id, quoteTotal(input, spec.rules)?.net]
      }),
    )
  } else {
    using kernel = openKernel(contract)
    observed = plan.reason === 'shared' ? readCalendar(kernel) : readBoard(kernel, spec.rules)
  }
  const cases = plan.cases.map((test) => {
    const actual = observed[test.id] ?? 'error'
    return { ...test, actual, passed: test.expected === actual }
  })
  return {
    cases,
    passed: cases.every((c) => c.passed),
    elapsedMs: Math.round(performance.now() - started),
  }
}
