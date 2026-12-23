import { descriptions, tr } from '../src/model.mjs'

const exact = (o, keys) =>
  o &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k))
const integer = (x, min, max) => Number.isInteger(x) && x >= min && x <= max
export function validateSnapshot(s) {
  const bad = () => {
    throw new Error('Invalid adopted version')
  }
  if (
    !exact(s, ['project', 'kind', 'number', 'title', 'rules', 'en']) ||
    typeof s.project !== 'string' ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s.project) ||
    !integer(s.number, 1, 999999) ||
    typeof s.title !== 'string' ||
    !s.title.trim() ||
    s.title.length > 128 ||
    typeof s.en !== 'boolean'
  )
    bad()
  const r = s.rules
  if (
    s.kind === 'music' &&
    exact(r, ['daily', 'hours']) &&
    [r.daily, r.hours].every((n) => integer(n, 1, 14))
  )
    return s
  if (s.kind === 'board' && exact(r, ['review']) && [true, false, 'students'].includes(r.review))
    return s
  if (
    s.kind === 'price' &&
    integer(r?.rate, 0, 100) &&
    (exact(r, ['rate']) ||
      (exact(r, ['rate', 'threshold', 'rebate']) &&
        integer(r.threshold, 0, 1000000) &&
        integer(r.rebate, r.threshold ? 1 : 0, r.threshold)))
  )
    return s
  bad()
}
const sources = ['business'],
  own = ['eq', ['row', '_createdBy'], ['actor.id']]
const input = (key) => ['input', key],
  row = (key) => ['row', key]
const field = (id, type = 'integer') => ({ id, type, required: true })
const actor = (id, role = 'student') => ({ id, roles: [role] })
const a = actor('alice'),
  b = actor('bob'),
  teacher = actor('teacher', 'teacher'),
  staff = actor('staff', 'staff')
const write = (actor, command, input, result) => ({
  actor,
  command,
  input,
  expect:
    typeof result === 'number'
      ? { status: 'ok', id: result }
      : { status: 'denied', code: result, ruleId: command },
})
const read = (actor, query, rows) => ({ actor, query, expect: { status: 'ok', rows } })
const scenario = (id, steps) => ({ id, sources, steps })
function operations(entity, fields, roles) {
  const command = (id, roles, op, inputs, guard, set) => ({
    id,
    roles,
    sources,
    input: inputs,
    guard,
    ...(op !== 'insert' && { target: { entity, by: 'id' } }),
    effects: [{ op, entity, ...(set && { set }) }],
    modifies: (set ? Object.keys(set) : fields.map((f) => f.id)).map((key) => entity + '.' + key),
    ensures: [],
  })
  const query = (id, where) => ({
    id,
    roles,
    sources,
    entity,
    where,
    fields: ['_id', '_createdBy', ...fields.map((f) => f.id)],
    order: [{ field: '_id', direction: 'desc' }],
  })
  return { command, query, entities: [{ id: entity, fields }] }
}
function board({ review }) {
  const roles = ['student', 'teacher'],
    body = field('body', 'text'),
    isTeacher = ['actor.hasRole', 'teacher']
  const { entities, command, query } = operations('message', [body, field('approved', 'boolean')], roles)
  const studentPost = { _id: 1, _createdBy: a.id, body: 'Question', approved: !review }
  const teacherPost = { _id: 1, _createdBy: teacher.id, body: 'Note', approved: review !== true }
  return {
    roles: [...roles, 'outside'],
    entities,
    commands: [
      command(
        'post',
        roles,
        'insert',
        [body],
        ['and', ['gt', ['len', input('body')], 0], ['lte', ['len', input('body')], 500]],
        { body: input('body'), approved: review === 'students' ? isTeacher : !review },
      ),
      command('approve', ['teacher'], 'update', [field('id')], ['not', row('approved')], {
        approved: true,
      }),
      command('remove', roles, 'delete', [field('id')], own),
    ],
    queries: [query('feed', ['or', row('approved'), own, isTeacher])],
    scenarios: [
      scenario('student_post', [
        write(a, 'post', { body: 'Question' }, 1),
        read(a, 'feed', [studentPost]),
        read(b, 'feed', review ? [] : [studentPost]),
        write(b, 'approve', { id: 1 }, 'ROLE'),
        ...(review ? [write(teacher, 'approve', { id: 1 }, 1)] : []),
        read(b, 'feed', [{ ...studentPost, approved: true }]),
        write(b, 'remove', { id: 1 }, 'GUARD'),
        write(a, 'remove', { id: 1 }, 1),
        read(b, 'feed', []),
      ]),
      scenario('teacher_post', [
        write(teacher, 'post', { body: 'Note' }, 1),
        read(b, 'feed', teacherPost.approved ? [teacherPost] : []),
        read(teacher, 'feed', [teacherPost]),
      ]),
      scenario('class_only', [write(actor('visitor', 'outside'), 'post', { body: 'Note' }, 'ROLE')]),
    ],
  }
}
function music({ daily, hours }) {
  const roles = ['student', 'staff'],
    fields = [field('date', 'text'), field('start'), field('end')]
  const { entities, command, query } = operations('booking', fields, roles)
  const day = ['eq', row('date'), input('date')],
    start = input('start'),
    end = input('end')
  const reserve = (actor, start, end, result) =>
    write(actor, 'reserve', { date: '2030-05-20', start, end }, result)
  const limits = []
  for (let i = 0; i < daily; i++) limits.push(reserve(a, 8 + i, 9 + i, i + 1))
  if (daily < 14) limits.push(reserve(a, 8 + daily, 9 + daily, 'GUARD'))
  return {
    roles,
    entities,
    commands: [
      command(
        'reserve',
        ['student'],
        'insert',
        fields,
        [
          'and',
          ['eq', ['len', input('date')], 10],
          ['gte', start, 8],
          ['lte', end, 22],
          ['lt', start, end],
          ['lte', ['sub', end, start], hours],
          [
            'not',
            ['exists', 'booking', ['and', day, ['lt', row('start'), end], ['gt', row('end'), start]]],
          ],
          ['lt', ['count', 'booking', ['and', day, own]], daily],
        ],
        { date: input('date'), start, end },
      ),
      command('cancel', roles, 'delete', [field('id')], ['or', ['actor.hasRole', 'staff'], own]),
    ],
    queries: [query('schedule', true)],
    scenarios: [
      scenario('shared_schedule', [
        reserve(a, 9, 10, 1),
        reserve(b, 9, 10, 'GUARD'),
        read(b, 'schedule', [{ _id: 1, _createdBy: a.id, date: '2030-05-20', start: 9, end: 10 }]),
        write(b, 'cancel', { id: 1 }, 'GUARD'),
        write(staff, 'cancel', { id: 1 }, 1),
        read(a, 'schedule', []),
      ]),
      scenario('duration_limit', [
        reserve(a, 8, 9 + hours, 'GUARD'),
        reserve(a, 8, 8 + hours, 1),
        write(a, 'cancel', { id: 1 }, 1),
      ]),
      scenario('daily_limit', limits),
    ],
  }
}
export function contractFor({ kind, rules }) {
  if (!['board', 'music'].includes(kind)) throw Error('No data model for this project')
  return {
    version: 'rdl-k/1',
    sources: [{ id: 'business', text: descriptions(kind, rules, tr(false)).flat().join(' ') }],
    invariants: [],
    gaps: [],
    ...(kind === 'board' ? board : music)(rules),
  }
}
