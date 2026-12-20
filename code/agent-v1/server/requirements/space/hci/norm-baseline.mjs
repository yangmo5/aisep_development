import {operationClauses} from '../../../knowledge/operation-topics.mjs';
import {templateTopicScore,topicIds,positiveText} from '../../knowledge/template-aliases.mjs';
const SCHEMA = 'aisep-norm-baseline/1';

const TEMPLATE_RULES = [
  [/报销|差旅费|reimburse|expense/i, 'expense_reimbursement'],
  [/采购|procurement|purchase order/i, 'procurement_approval'],
  [/接单|销售|订单|审批|流程|workflow|sales|order|approval/i, 'enterprise_workflow_app'],
  [/补货|库存|发货|仓储|物流|shipment|inventory|stock|warehouse/i, 'inventory_management'],
  [/应收|财务|对账|发票|financial|receivable|invoice|reconcil/i, 'financial_reporting'],
  [/查询|历史|台账|报表|统计|history|query|report|ledger/i, 'data_model'],
  [/权限|角色|审计|授权|安全|role|audit|security|auth/i, 'security_review'],
  [/质量|合规|封签|证据|compliance|quality|evidence/i, 'compliance_evidence'],
  [/客户|会员|crm|customer/i, 'crm_workflow'],
];

function templateFor(capability) {
  for (const value of [capability.name, capability.description, capability.summary]) {
    if (!value) continue;
    const text = positiveText(value);
    let match, best = 0;
    for (const id of topicIds) {
      if (id === 'mobile_app') continue;
      const score = templateTopicScore(id, id.replaceAll('_', ' '), text);
      if (score > best) { match = id; best = score; }
    }
    if (match) return match;
    for (const [pattern, template] of TEMPLATE_RULES) if (pattern.test(text)) return template;
  }
  return 'requirement_engineering';
}

function pickClauses(source, limit, operations) {
  const clauses = Array.isArray(source?.clauses) ? source.clauses : [];
  const priority = ['decision rules', 'boundary check', 'ambiguities / gap checks', 'change review'];
  const rank = clause => operations.has(clause.id) ? -1 : priority.indexOf(String(clause.title).toLowerCase());
  const selected = clauses.filter(clause => operations.has(clause.id) || rank(clause) >= 0).sort((a,b) => rank(a) - rank(b));
  return (selected.length ? selected : clauses).slice(0,limit);
}

export function buildNormBaseline({workbench, sourceDetail, limitPerCapability = 2} = {}) {
  const capabilities = Array.isArray(workbench?.capabilities) ? workbench.capabilities : [];
  const requirements = Array.isArray(workbench?.requirements) ? workbench.requirements : [];
  const capabilityRows = [];
  const norms = [];
  for (const capability of capabilities) {
    const operations = operationClauses(positiveText([capability.name,capability.description,capability.summary].filter(Boolean).join(' ')));
    const [first] = operations;
    const templateId = first?.split(':')[0] ?? templateFor(capability);
    let source = null;
    try { source = sourceDetail ? sourceDetail(templateId) : null; } catch { source = null; }
    const clauses = pickClauses(source, limitPerCapability, operations);
    const requirementCount = requirements.filter(item => item.capabilityId === capability.id).length;
    const status = !clauses.length ? 'no-template' : requirementCount ? 'candidate' : 'gap';
    const row = {
      id: capability.id,
      name: capability.name || capability.id,
      status,
      requirementCount,
      template: clauses.length ? {id: templateId, title: source?.title || templateId} : null,
      norms: clauses.map(clause => ({
        id: clause.id,
        title: clause.title,
        text: clause.text,
      })),
    };
    capabilityRows.push(row);
    for (const clause of row.norms) {
      norms.push({
        capabilityId: row.id,
        capability: row.name,
        templateId,
        templateTitle: row.template?.title || templateId,
        clauseId: clause.id,
        title: clause.title,
        text: clause.text,
        status,
      });
    }
  }
  const gaps = capabilityRows.filter(item => item.status === 'gap');
  const counts = {
    capabilities: capabilityRows.length,
    withTemplate: capabilityRows.filter(item => item.template).length,
    withRequirements: capabilityRows.filter(item => item.requirementCount > 0).length,
    gaps: gaps.length,
    norms: norms.length,
  };
  const material = norms.length ? materialFor(capabilityRows, 'baseline') : null;
  return {schema: SCHEMA, counts, capabilities: capabilityRows, norms, material, prompt: material?.text ?? ''};
}

function materialFor(rows, label) {
  const lines = [
    '# Suggested engineering defaults', '',
    'Keep template guidance separate from source.user.1. Cite the clause ID when suggesting a default.',
    'Explicit requests and confirmed decisions take priority. Flag conflicts. A missing requirement does not authorize a new capability.',
    'Propose reversible details within the requested scope. Leave unresolved business decisions open for review.', '',
  ];
  const omitted = [];
  // Keep the existing material budget, including only complete source clauses.
  for (const row of rows) {
    let heading = `## ${row.name} (${row.status})`;
    for (const norm of row.norms) {
      const block = [heading, `### ${norm.title} [${norm.id}]`, norm.text, ''];
      if ([...lines, ...block].join('\n').length > 3200) { omitted.push(norm.id); continue; }
      lines.push(...block);
      heading = '';
    }
  }
  return {name:`template-norms-${label}.md`, text:lines.join('\n'), omitted};
}

export function focusNormMaterial(baseline, text) {
  const content = String(text ?? '').toLowerCase();
  const rows = (baseline?.capabilities ?? []).filter(row => row.norms?.length);
  const matching = rows.filter(row => {
    const topic = String(row.name ?? '').toLowerCase().replace(/明细|查询|历史|登记|记录|管理|申请|办理/g, '').trim();
    return topic.length >= 2 && content.includes(topic);
  });
  const gaps = rows.filter(row => row.status === 'gap');
  const selected = (matching.length ? matching : gaps.length ? gaps : rows).slice(0,2);
  if (!selected.length) return null;
  const material = materialFor(selected,'focus');
  return {capabilities:selected.map(row => row.id), material, prompt:material.text};
}
