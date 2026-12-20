/**
 * 业务交互 Planner：按验收 Given/When/Then 和实际 anchors 生成真实操作路径。
 * 只做确定性模板，不调用模型。无法安全规划的场景返回 unsupported，由调用方回退 structural-smoke。
 */
const FUTURE = '2026-12-31 18:00';
const PAST = '2020-01-01 09:00';
const BORROW_DEVICE = 'OSC-1002';
const DESTRUCTIVE = /(删除|批量删除|清空全部|清空所有|批量清空|重置全部|强制归还|强制删除|取消借用|作废|回收|移除设备|禁用设备)/;
const REGISTER_ID = 'OSC-9001';
const REGISTER_NAME = '频谱分析仪';

function findAnchor(anchors, name) {
  const item = (anchors || []).find((entry) => entry.anchor === name || entry.id.endsWith(`.${name}`));
  return item ? item.id : null;
}
function findAny(anchors, patterns) {
  const entry = (anchors || []).find((item) => patterns.some((pattern) => pattern.test(`${item.anchor || ''} ${item.id || ''}`)));
  return entry ? entry.id : null;
}
function has(text, words) { return words.some((word) => text.includes(word)); }
function literalFrom(assertion, fallback) {
  const expected = String(assertion && assertion.expected || '');
  const quoted = expected.match(/[「『"]([^」』"]{1,60})[」』"]/);
  if (quoted) return quoted[1].trim();
  const known = ['已存在', '必须晚于当前时间', '维修中', '已归还', '逾期', '借用中', '可借'];
  const found = known.find((word) => expected.includes(word));
  return found || fallback;
}
function fallbackAssertionText(target) {
  const name = String(target || '').split('.').pop();
  if (/role-admin/.test(name)) return '管理员';
  if (/role-employee/.test(name)) return '员工';
  if (/device-grid/.test(name)) return '设备';
  if (/borrow-submit/.test(name)) return '借出';
  if (/borrow-device/.test(name)) return '可借';
  if (/register-submit/.test(name)) return '登记';
  if (/record-list/.test(name)) return '记录';
  if (/return-btn/.test(name)) return '归还';
  if (/empty-state/.test(name)) return '暂无';
  return '';
}

function targetAnchor(assertion, anchors) {
  const target = String(assertion && assertion.target || '');
  const viaGuide = target.match(/data-guide=([^;,\s]+)/);
  const viaAnchor = target.match(/data-guide=["']?([^"'\s]+)/);
  const name = (viaGuide && viaGuide[1]) || (viaAnchor && viaAnchor[1]) || target;
  const found = anchors.find((entry) => entry.id === name || entry.anchor === name || entry.id.endsWith(`.${name}`));
  return found ? found.id : null;
}
function step(n, action, targetNodeId, expected, assert, value = '') {
  return { n, action, targetNodeId, expected, hint: 'planner-business', optional: false, value, assert: assert || null };
}
function roleStep(n, roleAnchor, admin) {
  return step(n, admin ? '点击顶部角色切换中的「管理员」' : '点击顶部角色切换中的「普通员工」', roleAnchor, '角色视角切换成功', { type: 'exists', target: roleAnchor, contains: '', value: '' });
}
function chooseRole(text) {
  const admin = has(text, ['管理员', '登记', '归还', '逾期', '维修', '全部借用', '审批']);
  const employee = has(text, ['员工', '借用', '使用人', '预计归还', '本人']);
  if (admin && !employee) return 'admin';
  if (employee && !admin) return 'employee';
  return null;
}

export function planBusinessUseCases({ requirements, anchors, ir }) {
  const active = (requirements || []).filter((item) => (item.status || 'active') === 'active');
  const irRequirements = new Map(((ir && Array.isArray(ir.requirements) ? ir.requirements : [])).map((item) => [item.id, item]));
  const roleAdmin = findAnchor(anchors, 'role-admin');
  const roleEmployee = findAnchor(anchors, 'role-employee');
  const targets = {
    registerForm: findAnchor(anchors, 'register-form'), registerId: findAnchor(anchors, 'register-id'),
    registerName: findAnchor(anchors, 'register-name'), registerSubmit: findAnchor(anchors, 'register-submit'),
    borrowForm: findAnchor(anchors, 'borrow-form'), borrowDevice: findAnchor(anchors, 'borrow-device'),
    borrowUser: findAnchor(anchors, 'borrow-user'), borrowDue: findAnchor(anchors, 'borrow-due'), borrowSubmit: findAnchor(anchors, 'borrow-submit'),
    deviceGrid: findAnchor(anchors, 'device-grid'), maintenance: findAnchor(anchors, 'maintenance-btn'),
    recordList: findAnchor(anchors, 'record-list'), returnBtn: findAnchor(anchors, 'return-btn'), emptyState: findAnchor(anchors, 'empty-state'),
  };
  const usecases = [];
  const warnings = [];
  for (const req of active) {
    const acceptanceList = (irRequirements.get(req.id) && Array.isArray(irRequirements.get(req.id).acceptance) && irRequirements.get(req.id).acceptance.length) ? irRequirements.get(req.id).acceptance : (Array.isArray(req.acceptance) ? req.acceptance : []);
    for (const ac of acceptanceList) {
      const text = `${ac.when || ''} ${ac.then || ''} ${ac.assertion && ac.assertion.target || ''} ${ac.assertion && ac.assertion.expected || ''} ${ac.when || ac.then ? '' : req.title || ''}`;
      const targetHint = String(ac.assertion && ac.assertion.target || '');
      const role = /role-admin/.test(targetHint) ? 'admin' : /role-employee/.test(targetHint) ? 'employee' : chooseRole(text);
      const roleAnchor = role === 'admin' ? roleAdmin : role === 'employee' ? roleEmployee : null;
      const steps = [];
      let n = 0;
      const push = (action, target, expected, assert, value) => { n += 1; steps.push(step(n, action, target, expected, assert, value)); };
      const needRole = Boolean(roleAnchor) && role;
      const start = () => { if (needRole) { n += 1; steps.push(roleStep(n, roleAnchor, role === 'admin')); } };
      const target = targetAnchor(ac.assertion, anchors);
      const assertionText = literalFrom(ac.assertion, '');
      let planned = true;

      if (DESTRUCTIVE.test(text)) {
        const actionAnchor = findAny(anchors, [/delete-device/, /delete/, /clear-records/, /clear/, /force-return/, /force/]);
        const confirmAnchor = findAny(anchors, [/confirm/]);
        const auditAnchor = findAny(anchors, [/audit-log/, /audit/, /operation-log/]);
        if (!actionAnchor || !confirmAnchor || !auditAnchor) {
          planned = false;
          warnings.push(`${ac.id} 破坏性需求缺少删除/确认/审计锚点，planner 不生成假覆盖`);
        } else {
          if (roleAdmin) { n += 1; steps.push(roleStep(n, roleAdmin, true)); }
          push('查看破坏性操作区域', actionAnchor, '操作入口可见', { type: 'exists', target: actionAnchor, contains: '', value: '' });
          push('执行破坏性操作', actionAnchor, '执行删除/清空/强制操作', null);
          push('二次确认破坏性操作', confirmAnchor, '确认后执行', { type: 'exists', target: confirmAnchor, contains: '', value: '' });
          push('查看操作审计', auditAnchor, '审计记录可见', { type: 'exists', target: auditAnchor, contains: '', value: '' });
        }
      } else if (has(text, ['空状态', '暂无借用记录'])) {
        if (roleAdmin) { n += 1; steps.push(roleStep(n, roleAdmin, true)); }
        push('查看全部借用记录', targets.recordList, '记录可见', targets.recordList ? { type: 'exists', target: targets.recordList, contains: '', value: '' } : null);
        for (let index = 0; index < 6; index += 1) {
          push('归还一条记录', targets.returnBtn, '记录已归还', null);
          steps[steps.length - 1].optional = true;
        }
        if (roleEmployee) push('切换到普通员工视角', roleEmployee, '员工视图可见', { type: 'exists', target: roleEmployee, contains: '', value: '' });
        push('查看员工借用记录空状态', targets.emptyState || targets.recordList, '空状态提示可见', { type: 'text', target: targets.emptyState || targets.recordList, contains: '暂无借用记录', value: '' });
      } else if (has(text, ['角色', '视角', '权限'])) {
        start();
        const form = role === 'admin' ? targets.registerForm : targets.borrowForm;
        push('查看角色对应区域', form || target, '角色区域可见', form ? { type: 'exists', target: form, contains: '', value: '' } : null);
      } else if (has(text, ['已存在', '唯一性', '重复编号', '不新增设备'])) {
        start();
        push('点击设备登记区域', targets.registerForm, '登记表单可见', targets.registerForm ? { type: 'exists', target: targets.registerForm, contains: '', value: '' } : null);
        push('填写已存在设备编号', targets.registerId, '编号输入框可用', null, 'OSC-1001');
        push('填写设备名称', targets.registerName, '名称输入框可用', null, '重复设备');
        push('点击登记设备提交重复编号', targets.registerSubmit, '出现重复编号提示', { type: 'text', target: targets.registerForm, contains: assertionText || '已存在', value: '' });
      } else if (has(text, ['登记设备', '新设备', '登记新设备'])) {
        start();
        push('点击设备登记区域', targets.registerForm, '登记表单可见', targets.registerForm ? { type: 'exists', target: targets.registerForm, contains: '', value: '' } : null);
        push('填写新设备编号', targets.registerId, '编号输入框可用', null, REGISTER_ID);
        push('填写设备名称', targets.registerName, '名称输入框可用', null, REGISTER_NAME);
        push('点击登记设备提交', targets.registerSubmit, '登记成功', { type: 'text', target: targets.deviceGrid || targets.registerForm, contains: REGISTER_ID, value: '' });
      } else if (has(text, ['必须晚于当前时间', '过去', '早于'])) {
        start();
        push('展开借用表单', targets.borrowForm, '借用表单可见', targets.borrowForm ? { type: 'exists', target: targets.borrowForm, contains: '', value: '' } : null);
        push('选择可借设备', targets.borrowDevice, '选择设备', null, BORROW_DEVICE);
        push('填写使用人', targets.borrowUser, '使用人已填', null, '李四');
        push('填写过去归还时间', targets.borrowDue, '过去时间已填', null, PAST);
        push('点击确认借出', targets.borrowSubmit, '出现校验提示', { type: 'text', target: targets.borrowForm, contains: assertionText || '必须晚于当前时间', value: '' });
      } else if (has(text, ['维修'])) {
        start();
        push('查看设备台账', targets.deviceGrid, '设备可见', targets.deviceGrid ? { type: 'exists', target: targets.deviceGrid, contains: '', value: '' } : null);
        push('点击设为维修中', targets.maintenance, '状态切换', { type: 'text', target: targets.deviceGrid, contains: assertionText || '维修中', value: '' });
      } else if (has(text, ['归还']) && /点击.*归还|归还按钮|记录.*归还/.test(text)) {
        start();
        push('查看借用记录', targets.recordList, '记录可见', targets.recordList ? { type: 'exists', target: targets.recordList, contains: '', value: '' } : null);
        push('点击归还按钮', targets.returnBtn, '归还成功', { type: 'text', target: targets.recordList || targets.returnBtn, contains: assertionText || '已归还', value: '' });
      } else if (has(text, ['逾期'])) {
        start();
        push('查看全部借用记录', targets.recordList, '记录可见', targets.recordList ? { type: 'exists', target: targets.recordList, contains: '', value: '' } : null);
        push('查看逾期标记', targets.recordList, '逾期标记可见', { type: 'text', target: targets.recordList, contains: assertionText || '逾期', value: '' });
      } else if (has(text, ['借用', '借出', '下拉', '使用人', '预计归还'])) {
        start();
        push('展开借用表单', targets.borrowForm, '借用表单可见', targets.borrowForm ? { type: 'exists', target: targets.borrowForm, contains: '', value: '' } : null);
        push('选择可借设备', targets.borrowDevice, '选择设备', null, BORROW_DEVICE);
        push('填写使用人', targets.borrowUser, '使用人已填', null, '李四');
        push('填写未来归还时间', targets.borrowDue, '未来时间已填', null, FUTURE);
        push('点击确认借出', targets.borrowSubmit, '借用成功', { type: 'text', target: targets.recordList || targets.borrowForm, contains: '借用中', value: '' });
      } else {
        start();
        push('查看验收对应区域', target, '目标区域可见', target ? { type: 'exists', target, contains: '', value: '' } : null);
      }

      if (!planned) continue;
      let cleaned = steps.filter((item) => item.targetNodeId && item.n);
      if (!cleaned.length) { warnings.push(`${ac.id} 没有可执行步骤，跳过`); continue; }
      const targetBlob = cleaned.map((item) => item.targetNodeId).join(' ');
      const requiredRole = /register|maintenance/.test(targetBlob) ? 'admin' : /borrow|due|record|return|empty/.test(targetBlob) ? 'employee' : null;
      if (requiredRole) {
        const roleTarget = requiredRole === 'admin' ? roleAdmin : roleEmployee;
        const hasRoleStep = cleaned.some((item) => /role-(admin|employee)/.test(item.targetNodeId));
        if (roleTarget && !hasRoleStep) {
          cleaned = [roleStep(1, roleTarget, requiredRole === 'admin'), ...cleaned.map((item, index) => ({ ...item, n: index + 2 }))];
        }
      }
      // 对齐验收 assertion target，runtime 仍执行真实前置动作；最后一步断言落到验收目标。
      if (target && cleaned.length) {
        const last = cleaned[cleaned.length - 1];
        const expectedText = assertionText || fallbackAssertionText(target);
        last.assert = expectedText
          ? { type: 'text', target, contains: expectedText, value: '' }
          : { type: 'exists', target, contains: '', value: '' };
      }
      usecases.push({
        id: `UC-${String(usecases.length + 1).padStart(3, '0')}`,
        title: ac.then || req.title || ac.id,
        actor: role === 'admin' ? '实验室管理员' : role === 'employee' ? '普通员工' : '用户',
        goal: `验证 ${ac.id}：${ac.then || ''}`,
        reqRefs: [req.id],
        preconditions: ['原型已加载'],
        steps: cleaned,
        postconditions: [ac.then || '验收断言通过'],
        acceptanceRefs: [ac.id],
        kind: 'planner-business',
        planner: true,
        confidence: 'heuristic',
      });
    }
  }
  return { ok: usecases.length > 0, usecases, warnings };
}

