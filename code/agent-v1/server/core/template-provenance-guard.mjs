// 模板 provenance 校验：source.kind=template 时必须能追溯到模板/pattern/版本。
// 破坏性需求不能只靠 AI 假设；使用模板必须给完整引用。
import { getTemplate } from './requirement-templates.mjs';

const DESTRUCTIVE = /(删除|批量删除|清空全部|清空所有|批量清空|重置全部|强制归还|强制删除|取消借用|作废|回收|移除设备|禁用设备)/;

function text(value) { return String(value || '').trim(); }

export function checkTemplateProvenance(ir) {
  const checks = [];
  for (const requirement of Array.isArray(ir && ir.requirements) ? ir.requirements : []) {
    if (requirement.status && requirement.status !== 'active') continue;
    const id = text(requirement.id);
    const source = requirement.source && typeof requirement.source === 'object' ? requirement.source : {};
    const kind = text(source.kind);
    const destructive = DESTRUCTIVE.test(`${text(requirement.title)} ${text(requirement.statement)}`);
    if (kind === 'template') {
      const templateId = text(source.templateId);
      const patternId = text(source.patternId);
      const templateVersion = text(source.templateVersion);
      if (!templateId || !patternId || !templateVersion) {
        checks.push(fail(id, 'template-ref-fields', '使用 template 来源但缺少 templateId/patternId/templateVersion'));
        continue;
      }
      const template = getTemplate(templateId);
      if (!template) {
        checks.push(fail(id, 'template-id-unknown', `模板不存在：${templateId}`));
        continue;
      }
      if (text(template.version || '1.0.0') !== templateVersion) {
        checks.push(fail(id, 'template-version-mismatch', `模板版本不匹配：${templateId}@${templateVersion}，当前 ${template.version || '1.0.0'}`));
      }
      const pattern = Array.isArray(template.patterns) ? template.patterns.find((item) => item.id === patternId) : null;
      if (!pattern) checks.push(fail(id, 'template-pattern-unknown', `模板 pattern 不存在：${templateId}/${patternId}`));
    } else if (destructive && ['ai-assumed', 'unspecified', 'derived'].includes(kind)) {
      checks.push(fail(id, 'destructive-source-unconfirmed', `破坏性需求不能只靠 ${kind} 来源，必须来自用户确认或模板`));
    }
  }
  return checks;
}

function fail(reqId, suffix, message) {
  return {
    id: `template-${reqId}-${suffix}`,
    level: 'fail',
    scope: 'requirement',
    reqId,
    message: `${reqId} ${message}`,
    evidence: '',
    suggestion: '使用模板时填 source.templateId/templateVersion/source.patternId，并与当前模板版本一致。',
    source: 'template-provenance-guard',
  };
}
