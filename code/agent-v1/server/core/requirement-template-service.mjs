// server/core/requirement-template-service.mjs
// 模板匹配 + 缺口检查；只读建议，不自动改 IR。
import { REQUIREMENT_TEMPLATES, getTemplate } from './requirement-templates.mjs';
import { buildNfrChecklist } from './nfr-checklist.mjs';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function includesAny(textValue, terms) {
  const value = String(textValue || '').toLowerCase();
  return asArray(terms).some((term) => value.includes(String(term).toLowerCase()));
}

export class RequirementTemplateService {
  constructor({ store, requirementsService }) {
    if (!store) throw new Error('RequirementTemplateService 需要 store');
    if (!requirementsService) throw new Error('RequirementTemplateService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
  }

  list() {
    return REQUIREMENT_TEMPLATES.map((template) => ({
      id: template.id,
      version: template.version || '1.0.0',
      name: template.name,
      roles: [...template.roles],
      entities: [...template.entities],
      questions: [...template.questions],
      patterns: [...(template.patterns || [])],
      sources: [...(template.sources || [])],
    }));
  }

  /** 根据用户输入/标题选模板，用于首次生成前注入 patterns。 */
  matchText(value) {
    const context = String(value || '');
    let best = null;
    for (const template of REQUIREMENT_TEMPLATES) {
      const matchedKeywords = asArray(template.keywords).filter((keyword) => context.includes(keyword));
      const score = matchedKeywords.length;
      if (!best || score > best.score) best = { template, score, matchedKeywords };
    }
    const template = best && best.score > 0 ? best.template : getTemplate('generic-crud');
    return {
      template,
      matchedKeywords: best && best.score > 0 ? best.matchedKeywords : [],
    };
  }

  /** 生成给 agent 的模板参考文本；不把模板当作用户已确认需求。 */
  buildGuidance(value, limit = 4) {
    const matched = this.matchText(value);
    const template = matched.template;
    const patterns = asArray(template.patterns);
    if (!patterns.length) return '';
    const lines = [
      '【需求模板参考（不是用户确认，只是生成提示）】',
      `匹配模板：${template.name}`,
      '参考以下模式补齐授权/确认/审计/拒绝/并发边界；写入 IR 时 source.kind 用 template，并让用户确认后再当成需求。',
      `模板引用：templateId=${template.id} templateVersion=${template.version || '1.0.0'} patternId=<命中的 pattern id>`,
    ];
    for (const pattern of patterns.slice(0, limit)) {
      lines.push(`- ${pattern.title || pattern.id}：${pattern.statement}`);
      for (const acceptance of asArray(pattern.acceptance).slice(0, 2)) {
        lines.push(`  验收：当${acceptance.when}，应${acceptance.then}`);
      }
    }
    lines.push('只选取与当前用户输入相关的模式；不要虚构用户未提到的业务对象。');
    return lines.join('\n');
  }

  match(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const ir = this.requirementsService.readIR(pid);
    const context = [
      project.title,
      ir && ir.project && ir.project.title,
      ir && ir.project && ir.project.goal,
      ...asArray(ir && ir.roles).map((item) => item.name),
      ...asArray(ir && ir.entities).map((item) => item.name),
      ...asArray(ir && ir.requirements).map((item) => item.statement),
    ].join(' ');
    let best = null;
    for (const template of REQUIREMENT_TEMPLATES) {
      const matchedKeywords = asArray(template.keywords).filter((keyword) => context.includes(keyword));
      const score = matchedKeywords.length * 10 + (template.id === 'generic-crud' ? 0 : 0);
      if (!best || score > best.score) best = { template, score, matchedKeywords };
    }
    const template = best && best.score > 0 ? best.template : getTemplate('generic-crud');
    const matchedKeywords = best && best.score > 0 ? best.matchedKeywords : [];
    const roles = asArray(ir && ir.roles).map((item) => `${item.name || ''} ${item.id || ''}`);
    const entities = asArray(ir && ir.entities).map((item) => `${item.name || ''} ${item.id || ''}`);
    const nfr = buildNfrChecklist(ir);
    const coverage = [
      {
        key: 'roles',
        label: '角色',
        present: template.roles.every((role) => roles.some((value) => includesAny(value, [role]))),
        expected: template.roles,
        missing: template.roles.filter((role) => !roles.some((value) => includesAny(value, [role]))),
      },
      {
        key: 'entities',
        label: '实体',
        present: template.entities.every((entity) => entities.some((value) => includesAny(value, [entity]))),
        expected: template.entities,
        missing: template.entities.filter((entity) => !entities.some((value) => includesAny(value, [entity]))),
      },
      {
        key: 'rules',
        label: '规则',
        present: asArray(ir && ir.rules).length > 0,
        expected: template.rules,
        missing: asArray(ir && ir.rules).length ? [] : template.rules,
      },
      {
        key: 'nfr',
        label: 'NFR',
        present: nfr.every((item) => item.present && item.verified),
        expected: nfr.filter((item) => !item.present || !item.verified).map((item) => item.label),
        missing: nfr.filter((item) => !item.present || !item.verified).map((item) => item.label),
      },
    ];
    const missing = coverage.filter((item) => !item.present);
    const questions = [
      ...missing.flatMap((item) => {
        if (item.key === 'roles') return [`模板 ${template.name} 还需要角色：${item.missing.join('、')}`];
        if (item.key === 'entities') return [`模板 ${template.name} 还需要实体：${item.missing.join('、')}`];
        if (item.key === 'rules') return ['模板建议补充的业务规则：', ...item.missing];
        return [];
      }),
      ...nfr.filter((item) => !item.present).map((item) => `[${item.label}] ${item.question}`),
      ...asArray(template.questions),
    ].filter(Boolean).slice(0, 10);
    return {
      schema: 'aisep-requirement-template-match/1',
      projectId: pid,
      template: {
        id: template.id,
        version: template.version || '1.0.0',
        name: template.name,
        roles: [...template.roles],
        entities: [...template.entities],
        rules: [...(template.rules || [])],
        patterns: [...(template.patterns || [])],
        sources: [...(template.sources || [])],
      },
      matchedKeywords,
      coverage,
      missing: missing.map((item) => ({ key: item.key, label: item.label, items: item.missing })),
      nfr,
      questions,
      generatedAt: new Date().toISOString(),
    };
  }
}
