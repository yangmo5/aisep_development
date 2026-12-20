/**
 * 破坏性需求的 prototype 锚点校验：gate 通过后，还要确认原型里真的存在
 * 破坏性动作、二次确认、审计入口。纯函数，供 pipeline compile stage 使用。
 */
const DESTRUCTIVE = /(删除|批量删除|清空全部|清空所有|批量清空|重置全部|强制归还|强制删除|取消借用|作废|回收|移除设备|禁用设备)/;

function asArray(value) { return Array.isArray(value) ? value : []; }
function text(value) { return String(value || '').trim(); }

function protectionOnly(reqText) {
  return /不能|禁止|不得|无权限|越权/.test(reqText) && !/可|允许|支持/.test(reqText);
}
function auditOnly(title) {
  return /审计|日志|留痕/.test(title) && !/删除|清空|批量|强制|取消|作废|回收|移除|禁用/.test(title);
}

export function checkDestructivePrototype({ ir, anchors }) {
  const anchorList = asArray(anchors);
  const anchorNames = anchorList.map((item) => `${text(item.anchor)} ${text(item.id)}`.toLowerCase());
  const hasAnchor = (pattern) => anchorNames.some((name) => pattern.test(name));
  const checks = [];
  for (const requirement of asArray(ir && ir.requirements)) {
    const title = text(requirement.title);
    const reqText = `${title} ${text(requirement.statement)}`;
    if (!DESTRUCTIVE.test(reqText)) continue;
    if (protectionOnly(reqText) || auditOnly(title)) continue;
    const id = text(requirement.id);
    const add = (suffix, message) => checks.push({
      id: `prototype-destructive-${id}-${suffix}`,
      level: 'fail',
      scope: 'requirement',
      reqId: id,
      message: `${id} 破坏性需求缺少${message}`,
      evidence: reqText.slice(0, 300),
      suggestion: '在 prototype 中提供破坏性动作、二次确认和审计入口，并加 data-guide 锚点。',
      source: 'destructive-prototype-guard',
    });
    if (!hasAnchor(/delete|remove|clear|reset|force|disable/)) add('action', '破坏性动作入口');
    if (!hasAnchor(/confirm/)) add('confirmation', '二次确认入口');
    if (!hasAnchor(/audit|log|history/)) add('audit', '审计入口');
  }
  return checks;
}
