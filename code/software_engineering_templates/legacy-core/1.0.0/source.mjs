// server/core/requirement-templates.mjs
// 轻量需求模板：不是领域知识库，只提供检查表和缺口提示。
export const REQUIREMENT_TEMPLATES = [
  {
    id: 'meeting-booking',
    version: '1.0.0',
    name: '会议室预约',
    keywords: ['会议室', '预约', '会议', '时间段', '审批'],
    roles: ['员工', '主管'],
    entities: ['会议室', '预约'],
    questions: [
      '员工和主管分别能做什么？',
      '哪些会议室/时段不可预约？冲突如何提示？',
      '预约后是否需要审批？驳回要不要理由？',
      '我的预约要显示哪些字段和状态？',
    ],
    rules: ['同一会议室同一时段不重复预约', '维修中会议室不可预约', '预约需要审批'],
  },
  {
    id: 'approval-flow',
    version: '1.0.0',
    name: '审批流',
    keywords: ['审批', '批准', '驳回', '申请', '流程'],
    roles: ['申请人', '审批人'],
    entities: ['申请单', '审批记录'],
    questions: [
      '谁发起、谁审批？能否多级审批？',
      '批准/驳回后状态怎么变？',
      '驳回是否必须填理由？',
      '审批记录要保留多久、显示什么？',
    ],
    rules: ['申请人不能审批自己的申请', '驳回必须填写理由', '审批后状态不可回退'],
  },
  {
    id: 'task-board',
    version: '1.0.0',
    name: '任务看板',
    keywords: ['任务', '看板', '卡片', '拖拽', '状态'],
    roles: ['成员', '管理员'],
    entities: ['任务', '看板列'],
    questions: [
      '任务有哪些状态/列？哪些转换允许？',
      '谁能创建、移动、删除任务？',
      '任务卡片要显示哪些字段？',
      '拖拽或状态变更失败如何提示？',
    ],
    rules: ['任务必须属于某一列', '已完成任务不能直接删除'],
  },

  {
    id: 'destructive-operations',
    version: '1.0.0',
    name: '删除/清空/强制操作',
    keywords: ['删除', '清空', '批量', '强制', '审计', '撤销', '并发', '恢复', '越权'],
    roles: ['管理员', '普通员工'],
    entities: ['业务记录', '审计日志'],
    questions: [
      '谁能执行删除/清空/批量/强制归还？普通员工直接调用也必须拒绝吗？',
      '已借出、已锁定或有关联数据的记录允许删除吗？拒绝时提示什么？',
      '操作前如何二次确认？确认框是否说明对象、影响和不可逆性？',
      '删除是硬删除还是软删除？能否恢复？恢复由谁操作？',
      '每次破坏性操作记录哪些审计字段：操作者、时间、对象、结果？',
      '并发修改同一记录时如何检测冲突：版本号、409、刷新/合并？',
    ],
    rules: [
      '破坏性操作仅授权角色可执行，直接调用同样校验权限',
      '有关联/未归还数据时默认拒绝，并说明原因',
      '执行前必须二次确认，说明对象、影响和不可逆性',
      '删除/清空/强制归还必须写审计日志',
      '并发修改必须检测冲突，不能静默覆盖',
      '审计日志只追加，不可由普通用户修改',
    ],
    patterns: [
      {
        id: 'guarded-delete',
        title: '受保护的删除',
        statement: '仅管理员可删除记录；存在未归还借用或关联数据时必须拒绝并说明原因；删除前二次确认对象与影响；删除后写审计日志。',
        acceptance: [
          { when: '存在关联/未归还数据时点击删除', then: '拒绝删除，原记录仍存在，提示具体原因' },
          { when: '无关联数据时确认删除', then: '记录被删除，审计新增操作者/时间/对象/结果' },
        ],
      },
      {
        id: 'bulk-clear',
        title: '批量清空',
        statement: '仅管理员可批量清空记录；必须二次确认并显示影响数量；清空不可撤销；清空后写审计日志。',
        acceptance: [
          { when: '管理员确认批量清空', then: '记录被清空，审计新增批量清空记录，普通用户不能执行' },
          { when: '普通员工直接调用清空', then: '拒绝执行，数据不变' },
        ],
      },
      {
        id: 'force-return',
        title: '强制归还',
        statement: '仅管理员可强制归还他人借用；必须二次确认并说明影响；归还后写审计日志；并发修改需检测版本冲突。',
        acceptance: [
          { when: '管理员确认强制归还', then: '借用状态更新，审计新增操作者/时间/对象，逾期统计同步更新' },
          { when: '记录的版本已过期', then: '拒绝覆盖并提示冲突，要求刷新后重试' },
        ],
      },
      {
        id: 'audit-log',
        title: '破坏性操作审计',
        statement: '删除、清空、强制归还等操作必须追加审计日志，包含操作者、可信时间、对象、结果和原因；日志不可由普通用户修改。',
        acceptance: [
          { when: '执行任意破坏性操作成功或失败', then: '审计新增一条含操作者/可信时间/对象/结果/原因的记录' },
          { when: '普通员工尝试修改审计记录', then: '拒绝修改，审计数据不变' },
        ],
      },
      {
        id: 'concurrency-conflict',
        title: '并发修改冲突',
        statement: '两个用户同时修改同一记录时，必须使用版本号或等价机制检测冲突；过期版本不得覆盖最新数据，冲突提示刷新/合并。',
        acceptance: [
          { when: '两个会话同时提交同一记录的修改', then: '仅一个成功，另一个收到冲突提示，数据只保留一次修改' },
          { when: '使用过期版本提交', then: '返回冲突，不静默覆盖最新数据' },
        ],
      },
      {
        id: 'unauthorized-destructive',
        title: '越权破坏性操作',
        statement: '普通员工不能删除、清空、登记或强制归还；界面上不显示入口，直接调用同样拒绝并提示无权限。',
        acceptance: [
          { when: '员工视图查看破坏性操作入口', then: '入口不可见或不可用' },
          { when: '员工直接调用删除接口', then: '拒绝执行，提示无权限，数据不变' },
        ],
      },
      {
        id: 'invalid-input',
        title: '非法输入防护',
        statement: '重复编号、超长字段、脚本内容等非法输入必须拒绝，保持原数据，错误提示说明具体原因。',
        acceptance: [
          { when: '提交重复编号或超长/脚本内容', then: '拒绝保存，原数据不变，提示具体字段和原因' },
        ],
      },
    ],
    sources: [
      'https://www.nngroup.com/articles/confirmation-dialog/',
      'https://owasp.org/www-project-application-security-verification-standard/',
      'https://github.com/adobe/skills/blob/4ed20a979f6912ffaac8dfc9cd6729e6964d7b9a/plugins/aem/project-management/skills/ops/resources/security.md',
    ],
  },
  {
    id: 'generic-crud',
    version: '1.0.0',
    name: '通用管理页',
    keywords: [],
    roles: ['用户', '管理员'],
    entities: ['记录'],
    questions: [
      '核心业务对象是什么？',
      '有哪些角色和权限边界？',
      '列表/详情/创建/修改/删除分别怎么验收？',
      '失败、空数据和边界条件怎么处理？',
    ],
    rules: ['关键操作需要确认', '删除/修改后列表要反映最新状态'],
  },
];

export function getTemplate(id) {
  return REQUIREMENT_TEMPLATES.find((item) => item.id === id) || null;
}
