const intakeId = 'expense-intake'
const installedId = 'expense-installed'

const questions = [
  { id: 'q0', text: '超过 200 元的报销由谁点头？', options: [
    { id: 'o0', text: '只有部门指定的负责人能点头' },
    { id: 'o1', text: '由任一具备负责人身份的人员处理，先对该笔点头者即生效' },
  ] },
  { id: 'q1', text: '负责人点头后，是否还能继续查看该同事的这笔报销？', options: [
    { id: 'o0', text: '不能，负责人只在待点头时看到该笔记录及其提交内容' },
    { id: 'o1', text: '能，负责人保留自己处理过的记录' },
  ] },
  { id: 'q2', text: '负责人本人是否也用这个报销本提交自己的报销？', options: [
    { id: 'o0', text: '不提交，负责人只处理同事超过 200 元的审批' },
    { id: 'o1', text: '也提交，超过 200 元的单据也走负责人审批' },
  ] },
]

export const expenseTurns = [
  {
    requestId: intakeId,
    intent: 'requirements',
    status: 'clarification',
    text: '部门要个报销本，同事自己填事由和金额，只能看自己的。200 元以内提交就过，超过 200 元才要负责人点头。',
    workSteps: [{ key: 'received', at: '2026-01-01T09:00:00Z' }],
    result: { intake: { requestId: intakeId, questions, confirmedByRequestId: installedId } },
  },
  {
    requestId: installedId,
    intent: 'confirm-intake',
    status: 'prototype',
    initial: true,
    intakeRequestId: intakeId,
    answers: [
      { questionId: 'q0', text: '由任一具备负责人身份的人员处理，先对该笔点头者即生效' },
      { questionId: 'q1', text: '不能，负责人只在待点头时看到该笔记录及其提交内容' },
      { questionId: 'q2', text: '不提交，负责人只处理同事超过 200 元的审批' },
    ],
    workSteps: [{ key: 'install', at: '2026-01-01T09:01:00Z' }],
    result: { title: '部门报销本' },
  },
]

export const expenseLabels = {
  roles: { colleague: '同事', manager: '负责人' },
  entities: { claim: '报销单' },
  commands: { submitClaim: '提交报销', approveClaim: '点头通过' },
  queries: { myClaims: '我的报销', pendingApprovals: '待点头报销' },
  fields: { 'claim.reason': '事由', 'claim.amount': '金额（元）', 'claim.status': '状态' },
  inputs: { 'submitClaim.reason': '事由', 'submitClaim.amount': '金额（元）', 'approveClaim.claimId': '报销编号' },
  values: { 'claim.status.pending': '待负责人点头', 'claim.status.approved': '已通过' },
}

export const expenseDesign = {
  goal: '让同事登记报销，让负责人处理待点头的单据。',
  tasks: [
    { role: 'colleague', task: '填写事由和金额，查看自己的报销。', commands: ['submitClaim'], queries: ['myClaims'] },
    { role: 'manager', task: '查看并处理待点头的单据。', commands: ['approveClaim'], queries: ['pendingApprovals'] },
  ],
  flow: [
    { role: 'colleague', step: '填写事由和金额并提交。', command: 'submitClaim' },
    { role: 'colleague', step: '查看本人的报销结果。', query: 'myClaims' },
    { role: 'manager', step: '查看待点头的报销。', query: 'pendingApprovals' },
    { role: 'manager', step: '对待点头的报销确认通过。', command: 'approveClaim' },
  ],
  layout: '同事在表单旁查看自己的报销，负责人在待办列表逐笔处理。',
  visual: '对齐事由、金额和状态，突出待处理与已通过的区别。',
}

const submit = (actor, input, expect) => ({ actor, command: 'submitClaim', input, expect })
const approve = (actor, input, expect) => ({ actor, command: 'approveClaim', input, expect })
const myClaims = (actor, expect, id) => ({ actor, query: 'myClaims', id, expect })
const pendingApprovals = (actor, expect, id) => ({ actor, query: 'pendingApprovals', id, expect })

const boundaryClaim = { _id: 1, reason: '市内交通', amount: 200, status: 'approved' }
const minimumClaim = { _id: 1, reason: '地铁', amount: 1, status: 'approved' }
const seededClaim = { _id: 1, reason: '会议住宿', amount: 250, status: 'pending' }
const seededPending = { ...seededClaim, _createdBy: 'a' }
const firstClaim = { _id: 1, reason: '会议住宿', amount: 201, status: 'pending' }
const secondClaim = { _id: 2, reason: '高铁票', amount: 300, status: 'pending' }
const firstPending = { ...firstClaim, _createdBy: 'a' }
const secondPending = { ...secondClaim, _createdBy: 'b' }
const firstApproved = { ...firstClaim, status: 'approved' }
const secondApproved = { ...secondClaim, status: 'approved' }

// Independent expectations for the recorded request and three submitted answers.
// The public source list interleaves questions and answers after the request (s1).
export const expenseChecks = {
  actors: {
    a: { roles: ['colleague'] },
    b: { roles: ['colleague'] },
    m1: { roles: ['manager'] },
    m2: { roles: ['manager'] },
  },
  scenarios: [
    {
      id: 'threshold_200', sources: ['s1'],
      steps: [
        submit('a', { reason: '市内交通', amount: 200 }, { id: 1 }),
        myClaims('a', { rows: [boundaryClaim] }),
        pendingApprovals('m1', { rows: [], hiddenIds: [1] }),
        approve('m1', { claimId: 1 }, { reject: 'TARGET' }),
        myClaims('a', { rows: [boundaryClaim] }, 1),
      ],
    },
    {
      id: 'min_and_zero', sources: ['s1'],
      steps: [
        submit('a', { reason: '地铁', amount: 1 }, { id: 1 }),
        myClaims('a', { rows: [minimumClaim] }),
        submit('a', { reason: '地铁', amount: 0 }, { reject: 'GUARD' }),
        myClaims('a', { rows: [minimumClaim] }),
      ],
    },
    {
      id: 'type_validation', sources: ['s1'],
      steps: [
        submit('a', { reason: '出租车' }, { reject: 'TYPE' }),
        submit('a', { amount: 150 }, { reject: 'TYPE' }),
        submit('a', { reason: '出租车', amount: '150' }, { reject: 'TYPE' }),
        myClaims('a', { rows: [] }),
      ],
    },
    {
      id: 'role_permissions', sources: ['s1', 's3', 's5', 's7'], initial: [seededPending],
      steps: [
        myClaims('a', { rows: [seededClaim] }, 1),
        approve('a', { claimId: 1 }, { reject: 'ROLE' }),
        pendingApprovals('m1', { rows: [seededPending] }),
        pendingApprovals('a', { reject: 'ROLE' }),
        pendingApprovals('m1', { rows: [seededPending] }),
        myClaims('m1', { reject: 'ROLE' }),
        myClaims('a', { rows: [seededClaim] }, 1),
        approve('m1', {}, { reject: 'TYPE' }),
        pendingApprovals('m1', { rows: [seededPending] }),
        submit('m1', { reason: '经理差旅', amount: 201 }, { reject: 'ROLE' }),
        pendingApprovals('m1', { rows: [seededPending] }),
      ],
    },
    {
      id: 'multi_manager_flow', sources: ['s1', 's3', 's5'],
      steps: [
        submit('a', { reason: '会议住宿', amount: 201 }, { id: 1 }),
        submit('b', { reason: '高铁票', amount: 300 }, { id: 2 }),
        myClaims('a', { rows: [firstClaim], hiddenIds: [2] }),
        myClaims('a', { rows: [firstClaim] }, 1),
        myClaims('a', { rows: [] }, 2),
        myClaims('b', { rows: [secondClaim], hiddenIds: [1] }),
        myClaims('b', { rows: [] }, 1),
        pendingApprovals('m1', { rows: [firstPending, secondPending] }),
        pendingApprovals('m1', { rows: [firstPending] }, 1),
        pendingApprovals('m2', { rows: [firstPending, secondPending] }),
        approve('m1', { claimId: 1 }, { id: 1 }),
        myClaims('a', { rows: [firstApproved] }, 1),
        pendingApprovals('m1', { rows: [secondPending], hiddenIds: [1] }),
        pendingApprovals('m1', { rows: [] }, 1),
        pendingApprovals('m2', { rows: [secondPending], hiddenIds: [1] }),
        approve('m2', { claimId: 1 }, { reject: 'TARGET' }),
        myClaims('a', { rows: [firstApproved] }, 1),
        approve('m2', { claimId: 2 }, { id: 2 }),
        myClaims('b', { rows: [secondApproved] }, 2),
        pendingApprovals('m2', { rows: [], hiddenIds: [1, 2] }),
        myClaims('a', { rows: [firstApproved], hiddenIds: [2] }),
        myClaims('b', { rows: [secondApproved], hiddenIds: [1] }),
      ],
    },
  ],
}
