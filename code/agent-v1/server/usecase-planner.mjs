/**
 * 确定性 UseCase Planner（不依赖模型自由生成）。
 * 从 REQ、实际 nodeIndex、模块 anchors 生成结构上可执行的冒烟 UseCase：
 * 切角色 -> 查看相关 UI 区域 -> exists 断言。
 */
const ROLE_ADMIN = /管理员|登记|台账|维修|全部记录|逾期|审批|后台/;
const ROLE_EMPLOYEE = /员工|借用|归还|使用人|预计归还|我的|本人/;
const ANCHOR_GROUPS = [
  { test: /登记|新设备|设备编号|设备名称|类别|唯一性/, anchors: ['register-form', 'register-id', 'register-name', 'register-category', 'register-submit'] },
  { test: /借用|借出|使用人|预计归还|下拉/, anchors: ['borrow-form', 'borrow-device', 'borrow-user', 'borrow-due', 'borrow-submit'] },
  { test: /逾期|全部借用|归还|历史/, anchors: ['record-list', 'history-list', 'return-btn'] },
  { test: /设备台账|设备卡片|维修中|维修状态|状态/, anchors: ['device-grid', 'maintenance-btn'] },
  { test: /空状态|暂无|没有记录/, anchors: [] },
];
const ROLE_ANCHORS = ['role-admin', 'role-employee'];
const DESTRUCTIVE = /(删除|批量删除|清空全部|清空所有|批量清空|重置全部|强制归还|强制删除|取消借用|作废|回收|移除设备|禁用设备)/;

function pickAnchors(text, anchors) {
  const picked = [];
  for (const group of ANCHOR_GROUPS) {
    if (!group.test.test(text)) continue;
    for (const hint of group.anchors) {
      const found = anchors.find((item) => item.anchor === hint || item.id.endsWith(`.${hint}`));
      if (found && !picked.includes(found.id)) picked.push(found.id);
    }
  }
  return picked.slice(0, 3);
}

function pickRoleAnchor(text, anchors) {
  const admin = ROLE_ADMIN.test(text);
  const employee = ROLE_EMPLOYEE.test(text);
  const wanted = admin && !employee ? 'role-admin' : employee && !admin ? 'role-employee' : null;
  if (!wanted) return null;
  const found = anchors.find((item) => item.anchor === wanted || item.id.endsWith(`.${wanted}`));
  return found ? found.id : null;
}

export function planUseCases({ requirements, nodeIndex, anchors, ir }) {
  const active = (requirements || []).filter((item) => (item.status || 'active') === 'active');
  const acceptanceByReq = new Map();
  for (const req of (ir && Array.isArray(ir.requirements) ? ir.requirements : [])) {
    const list = Array.isArray(req.acceptance) ? req.acceptance : [];
    for (const item of list) {
      if (!item || !item.id) continue;
      if (!acceptanceByReq.has(req.id)) acceptanceByReq.set(req.id, []);
      acceptanceByReq.get(req.id).push(item.id);
    }
  }
  const nodes = Object.values(nodeIndex || {});
  const anchorList = Array.isArray(anchors) ? anchors : [];
  const usecases = [];
  const warnings = [];
  for (const req of active) {
    const text = String(req.text || req.title || req.id);
    if (DESTRUCTIVE.test(text)) { warnings.push(`${req.id} 是破坏性需求，structural planner 不生成假覆盖`); continue; }
    let targets = pickAnchors(text, anchorList);
    let roleAnchor = pickRoleAnchor(text, anchorList);
    if (!roleAnchor) {
      if (targets.some((target) => /register|maintenance/.test(target))) roleAnchor = anchorList.find((item) => item.anchor === 'role-admin' || item.id.endsWith('.role-admin'))?.id || null;
      else if (targets.some((target) => /borrow|due|record|empty-state/.test(target))) roleAnchor = anchorList.find((item) => item.anchor === 'role-employee' || item.id.endsWith('.role-employee'))?.id || null;
    }
    if (!targets.length) {
      const refs = nodes.filter((node) => Array.isArray(node.refs) && node.refs.includes(req.id)).map((node) => node.id);
      targets = refs.length ? refs.slice(0, 2) : nodes.filter((node) => node.type === 'ui.page' || node.type === 'ui.section').map((node) => node.id).slice(0, 1);
    }
    if (!targets.length) continue;
    const steps = [];
    let n = 0;
    if (roleAnchor) {
      n += 1;
      steps.push({
        n,
        action: n === 1 && roleAnchor.endsWith('role-admin') ? '点击顶部角色切换中的「管理员」' : '点击顶部角色切换中的「普通员工」',
        targetNodeId: roleAnchor,
        expected: '角色视角切换成功，相关区域可见',
        hint: 'role 前置',
        optional: false,
        value: '',
        assert: { type: 'exists', target: roleAnchor, contains: '', value: '' },
      });
    }
    for (const target of targets) {
      n += 1;
      steps.push({
        n,
        action: '查看需求相关区域',
        targetNodeId: target,
        expected: `页面展示 ${req.id} 相关区域`,
        hint: '确定性 plannersmoke',
        optional: false,
        value: '',
        assert: { type: 'exists', target, contains: '', value: '' },
      });
    }
    const refs = Array.isArray(req.refs) && req.refs.length ? req.refs : [req.id];
    usecases.push({
      id: `UC-${String(usecases.length + 1).padStart(3, '0')}`,
      title: req.title || req.id,
      actor: roleAnchor && roleAnchor.endsWith('role-admin') ? '实验室管理员' : roleAnchor ? '普通员工' : '用户',
      goal: `验证 ${req.id} 对应 UI 区域可见`,
      reqRefs: refs,
      preconditions: ['原型已加载'],
      steps,
      postconditions: ['相关 UI 区域可见'],
      acceptanceRefs: acceptanceByReq.get(req.id) || [],
      planner: true,
      kind: 'structural-smoke',
    });
  }
  const ids = new Set();
  for (const usecase of usecases) for (const step of usecase.steps) ids.add(step.targetNodeId);
  return {
    ok: usecases.length > 0,
    usecases,
    errors: usecases.length ? [] : ['没有可规划的 active REQ'],
    warnings: warnings.length ? warnings : ['planner 只验证 UI 区域可达，不替代完整业务验收'],
  };
}
