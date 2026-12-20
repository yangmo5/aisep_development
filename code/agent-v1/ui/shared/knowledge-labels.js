// Exact translations for known system-authored legacy knowledge labels.
// Display callers retain originals; draft conversion remains an explicit unsaved edit.
const legacyLabels = new Map([
  ['持久化事实与授权回看', 'Persistent facts and authorized readback'],
  ['持久数据需要保存路径', 'Persistent data requires a save path'],
  ['持久事实不得只存在内存', 'Persistent facts must survive beyond memory'],
  ['授权回看与拒绝场景', 'Authorized readback and denial scenarios'],
  ['保存并回看的事实需要连续历史检查', 'Persisted facts require continuous history checks'],
  ['已确定关联事实需要跨对象回看', 'Declared related facts require cross-object readback'],
  ['明确要求历史连续性时保留事件时事实', 'Retain event-time facts when history continuity is required'],
  ['数据建模的持久实体与迁移输入解释为已有写操作及字段关系，业务动作由项目绑定。',
    'Persistent entities and migration inputs map to existing write operations and field relationships. The project binds the business actions.'],
  ['R3 的独立验证依据同样要求可定位保存路径。',
    'The independent R3 checks also require an identifiable persistence path.'],
  ['综合角色/范围门禁、持久化和项目已承诺的可见性。保存本身不赋予任意角色查询权。',
    'Combine role and scope gates, persistence, and the visibility promised by the project. Persistence alone does not grant query access to any role.'],
  ['将 R6 生命周期重建与 R3 连续性解释为同对象的历史轨迹验证。',
    'R6 lifecycle reconstruction and R3 continuity require validation of the history trace for the same object.'],
  ['对项目明确关联的事实验证可追踪性，例如发货与应收。关联未知时留下待绑定要求。',
    'Verify traceability for facts explicitly related by the project, such as shipment and receivables. Unknown relationships remain requirements awaiting binding.'],
  ['历史连续性已成为项目前提时，仅允许回看事件时事实。新增限制通过迁移评审处理。',
    'When history continuity is a project prerequisite, readback must use event-time facts. New restrictions require migration review.'],
]);

export function knowledgeDisplayText(value) {
  return typeof value === 'string' ? legacyLabels.get(value) ?? value : value;
}

export function knowledgeDraftForEditing(original) {
  let changed = false;
  const translate = value => {
    const result = knowledgeDisplayText(value);
    if (result !== value) changed = true;
    return result;
  };
  const descriptions = (record, fields) => {
    if (!record || typeof record !== 'object') return record;
    const result = {...record};
    for (const field of fields) if (Object.hasOwn(record, field)) result[field] = translate(record[field]);
    return result;
  };
  const draft = {...original, title: translate(original.title),
    rules: Array.isArray(original.rules) ? original.rules.map(rule => descriptions(rule, ['title', 'explanation'])) : original.rules,
    checks: Array.isArray(original.checks) ? original.checks.map(check => descriptions(check, ['label', 'title', 'expectation', 'explanation'])) : original.checks};
  return {draft, changed};
}
