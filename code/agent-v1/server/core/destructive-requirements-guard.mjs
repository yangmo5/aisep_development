/**
 * 破坏性需求门禁：删除/清空/重置/批量/强制/取消类需求必须显式具备
 * 授权、二次确认、审计、拒绝路径。缺任何一项都阻断，而不是只给 warning。
 */
const DESTRUCTIVE = /(删除|批量删除|清空全部|清空所有|批量清空|重置全部|强制归还|强制删除|取消借用|作废|回收|移除设备|禁用设备)/;
const AUTHORIZATION = /管理员|角色|权限|仅.*(管理员|本人|所有者|创建者)|无权限|越权|禁止|不得/;
const CONFIRMATION = /二次确认|再次确认|确认框|确认弹窗|弹出确认|确认后|确认删除/;
const AUDIT = /审计|日志|操作者|操作人|时间|对象|不可篡改|留痕/;
const DENIAL = /拒绝|禁止|不可|不能|无权限|仍|不变|失败|冲突|提示/;

function text(value) { return String(value || '').trim(); }

export function checkDestructiveRequirements(ir) {
  const checks = [];
  for (const requirement of Array.isArray(ir && ir.requirements) ? ir.requirements : []) {
    const id = text(requirement.id);
    const title = text(requirement.title);
    const reqText = `${title} ${text(requirement.statement)}`;
    const acceptance = Array.isArray(requirement.acceptance) ? requirement.acceptance : [];
    const acceptanceText = acceptance.map((item) => `${text(item.when)} ${text(item.then)} ${text(item.assertion && item.assertion.expected)}`).join(' ');
    const allText = `${reqText} ${acceptanceText}`;
    if (!DESTRUCTIVE.test(`${reqText} ${acceptance.map((item) => text(item.then)).join(' ')}`)) continue;
    // 越权保护/审计类需求本身不是“执行破坏性操作”，不应要求它二次确认。
    const protectionOnly = /不能|禁止|不得|无权限|越权/.test(reqText) && !/可|允许|支持/.test(reqText);
    const auditOnly = /审计|日志|留痕/.test(title) && !DESTRUCTIVE.test(title);
    if (protectionOnly || auditOnly) continue;
    const add = (suffix, level, message) => checks.push({
      id: `destructive-${id}-${suffix}`,
      level,
      scope: 'requirement',
      reqId: id,
      message: `${id} 破坏性需求缺少${message}`,
      evidence: reqText.slice(0, 300),
      suggestion: '删除/清空/批量/强制操作必须写明授权、二次确认、审计和拒绝路径，并各有一条可执行验收。',
      source: 'destructive-guard',
    });
    if (!AUTHORIZATION.test(allText)) add('authorization', 'fail', '授权/权限边界');
    if (!CONFIRMATION.test(allText)) add('confirmation', 'fail', '二次确认');
    if (!AUDIT.test(allText)) add('audit', 'fail', '审计留痕');
    if (!DENIAL.test(allText)) add('denial', 'fail', '拒绝/失败路径');
  }
  return checks;
}
