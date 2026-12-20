// server/core/requirements-review-checklist.mjs
// 通用需求评审清单：吸收 DSH 规格里常见、但 AISEP 容易漏掉的维度。
// 只做评审提示，不自动把候选需求写进 IR。
function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function haystack(ir) {
  return [
    ...asArray(ir && ir.requirements).flatMap((item) => [item.title, item.statement, ...asArray(item.acceptance).flatMap((acceptance) => [acceptance.then, acceptance.statement])]),
    ...asArray(ir && ir.rules).map((item) => item.statement),
    ...asArray(ir && ir.assumptions).map((item) => item.statement),
  ].join(' ').toLowerCase();
}

function has(textValue, terms) {
  return terms.some((term) => textValue.includes(term));
}

function roleCoverage(ir) {
  const roles = asArray(ir && ir.roles);
  const withPermissions = roles.filter((role) => asArray(role.permissions).length > 0).length;
  if (!roles.length) return { status: 'missing', evidence: '没有角色', question: '系统有哪些角色？每个角色能做什么、不能做什么？' };
  if (withPermissions < roles.length) return { status: 'partial', evidence: `${withPermissions}/${roles.length} 个角色有权限`, question: '缺失权限的角色分别能执行哪些操作？' };
  return { status: 'covered', evidence: `${roles.length} 个角色都有权限`, question: '' };
}

function nfrCoverage(ir) {
  const nfr = asArray(ir && ir.nfr);
  const keys = ['性能', '安全', '兼容性', '可用性'];
  const missing = keys.filter((key) => !nfr.some((item) => `${text(item.dimension)} ${text(item.statement)}`.includes(key)));
  if (!nfr.length) return { status: 'missing', evidence: '没有 NFR', question: '性能、安全、兼容性、可用性有什么要求？' };
  if (missing.length) return { status: 'partial', evidence: `缺少：${missing.join('、')}`, question: `补充 ${missing.join('、')} NFR。` };
  return { status: 'covered', evidence: '四维 NFR 已声明', question: '' };
}

export class RequirementsReviewChecklistService {
  constructor({ store, requirementsService }) {
    if (!store) throw new Error('RequirementsReviewChecklistService 需要 store');
    if (!requirementsService) throw new Error('RequirementsReviewChecklistService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const ir = this.requirementsService.readIR(pid);
    if (!ir) return { schema: 'aisep-requirements-review-checklist/1', projectId: pid, ok: false, items: [], gaps: [{ key: 'ir', label: 'IR', status: 'missing', evidence: '没有 IR' }] };
    const all = haystack(ir);
    const role = roleCoverage(ir);
    const nfr = nfrCoverage(ir);
    const acceptanceCounts = asArray(ir.requirements).filter((item) => item.status === 'active').map((item) => asArray(item.acceptance).length);
    const minAcceptance = acceptanceCounts.length ? Math.min(...acceptanceCounts) : 0;
    const items = [
      { key: 'permissions', label: '角色与权限', ...role, why: '决定操作边界和原型视图。', suggested: '补充角色权限矩阵，并至少写一条越权/不可见验收。' },
      { key: 'authorization', label: '越权与对象级权限', status: has(all, ['越权', '无权', '没有权限', '不可见', '只见本人']) ? 'covered' : 'missing', evidence: has(all, ['越权', '无权', '没有权限']) ? '需求/验收提到权限边界' : '未发现越权验收', why: '隐藏按钮不是安全边界。', question: '普通用户尝试访问/操作不属于自己的数据时，系统应怎样响应？', suggested: '候选 REQ：越权访问被拒绝且不泄露数据。' },
      { key: 'invalid-input', label: '无效输入', status: has(all, ['必填', '无效', '不能为空', '校验', '格式', '提示']) ? 'covered' : 'missing', evidence: has(all, ['必填', '无效', '不能为空', '校验']) ? '有输入校验描述' : '未发现输入校验', why: '异常输入是原型最容易漏的验收。', question: '关键字段为空/格式错误时，页面显示什么、数据是否变化？', suggested: '候选 REQ：无效输入被拒绝并给出明确提示。' },
      { key: 'empty-state', label: '空状态', status: has(all, ['空状态', '暂无', '没有记录', '空列表']) ? 'covered' : 'missing', evidence: has(all, ['空状态', '暂无', '没有记录']) ? '有空状态描述' : '未发现空状态验收', why: '空数据时容易白屏。', question: '没有设备/没有记录时页面显示什么？', suggested: '候选 REQ：空数据显示空状态提示。' },
      { key: 'destructive', label: '破坏性/不可逆操作', status: has(all, ['删除', '取消', '撤销', '归还', '不可逆', '报损', '丢失']) ? 'covered' : 'missing', evidence: has(all, ['删除', '取消', '撤销', '归还', '报损']) ? '有破坏性/归还操作' : '未发现破坏性操作', why: '取消、归还、报损需要确认和状态回滚。', question: '删除/取消/归还/报损是否需要二次确认？失败时怎样恢复？', suggested: '候选 REQ：破坏性操作二次确认并保留可恢复结果。' },
      { key: 'audit', label: '审计与操作日志', status: has(all, ['审计', '日志', '操作记录', '历史记录']) ? 'covered' : 'missing', evidence: has(all, ['审计', '日志', '历史记录']) ? '有审计/日志描述' : '未发现审计要求', why: '谁在什么时候借出/归还是核心追溯信息。', question: '需要记录哪些操作、谁操作、保留多久？', suggested: '候选 REQ：关键操作产生可查询的操作记录。' },
      { key: 'error-recovery', label: '失败与恢复', status: has(all, ['失败', '异常', '重试', '错误', '恢复']) ? 'covered' : 'missing', evidence: has(all, ['失败', '异常', '重试', '错误']) ? '有失败/恢复描述' : '未发现失败路径', why: '只写 happy path 的原型无法验收异常。', question: '提交失败、刷新、重复提交时页面和数据应该怎样？', suggested: '候选 REQ：失败可重试且不产生重复记录。' },
      { key: 'privacy', label: '隐私与数据', status: has(all, ['隐私', '个人信息', '敏感', '脱敏', '保留']) ? 'covered' : 'missing', evidence: has(all, ['隐私', '个人信息', '脱敏']) ? '有隐私/数据描述' : '未发现隐私要求', why: '借用人姓名/工号属于个人信息。', question: '采集哪些个人信息？如何脱敏、保留和清除？', suggested: '候选 REQ：仅采集必要信息，演示数据可清除。' },
      { key: 'accessibility', label: '可访问性', status: has(all, ['键盘', '对比度', '可访问', 'aria', 'label']) ? 'covered' : 'missing', evidence: has(all, ['键盘', '对比度', '可访问']) ? '有可访问性描述' : '未发现可访问性要求', why: '键盘/对比度常被遗漏。', question: '是否需要键盘操作、足够对比度和表单标签？', suggested: '候选 NFR：键盘可完成主流程，正文对比度 ≥4.5:1。' },
      { key: 'nfr', label: 'NFR 四维', ...nfr, why: '非功能要求决定验收边界。', suggested: '补齐性能/安全/兼容性/可用性 NFR。' },
      { key: 'acceptance-depth', label: '验收深度', status: minAcceptance >= 2 ? 'covered' : acceptanceCounts.length ? 'partial' : 'missing', evidence: `每条 REQ 最少验收数 ${minAcceptance}`, why: '至少需要正常和异常两条路径。', question: '每条 REQ 的正常/异常验收分别是什么？', suggested: '把只有 1 条验收的 REQ 补到至少 2 条。' },
      { key: 'out-of-scope', label: '不做范围', status: asArray(ir.project && ir.project.scope).length ? 'covered' : 'partial', evidence: asArray(ir.project && ir.project.scope).length ? '有 scope' : '只有假设', why: '不做范围能防止评审误读。', question: '这一次明确不做什么？', suggested: '在 scope 或 assumptions 里写清不做的范围。' },
    ];
    for (const item of items) {
      if (item.status === 'missing') item.level = 'fail';
      else if (item.status === 'partial') item.level = 'warn';
      else item.level = 'info';
    }
    const gaps = items.filter((item) => item.status !== 'covered');
    return {
      schema: 'aisep-requirements-review-checklist/1',
      projectId: pid,
      ok: gaps.filter((item) => item.level === 'fail').length === 0,
      items,
      gaps,
      summary: {
        total: items.length,
        covered: items.filter((item) => item.status === 'covered').length,
        partial: items.filter((item) => item.status === 'partial').length,
        missing: items.filter((item) => item.status === 'missing').length,
      },
      generatedAt: new Date().toISOString(),
    };
  }
}
