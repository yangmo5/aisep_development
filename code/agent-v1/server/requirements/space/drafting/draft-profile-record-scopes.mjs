const asArray = value => Array.isArray(value) ? value : [];

export const SALES_MANAGER_ROLE = 'role.sales_manager';
export const SALES_MANAGER_GROUP = 'sales_team.group_sale_manager';
export const SALES_PERSON_GROUP = 'sales_team.group_sale_salesman';

export function compositeOperations(roles, entityId) {
  return new Set(roles.flatMap(role => asArray(role?.recordRules)
    .filter(rule => rule?.entityId === entityId && rule.scope?.kind === 'allOf')
    .flatMap(rule => asArray(rule.operations))));
}

export function sameCompositeScope(left, right) {
  const clauses = scope => asArray(scope?.clauses).map(clause => JSON.stringify([
    clause.kind, clause.fieldId, clause.rowField?.containerFieldId, clause.rowField?.elementFieldId,
  ])).sort();
  return JSON.stringify(clauses(left)) === JSON.stringify(clauses(right));
}

export function companyScopeOverlaps(draft) {
  const diagnostics = [];
  for (const [roleIndex, role] of asArray(draft.roles).entries()) {
    const rules = asArray(role?.recordRules);
    for (const [index, rule] of rules.entries()) {
      if (!['all', 'own', 'partner'].includes(rule?.scope?.kind)) continue;
      const companyRule = rules.find(other => other?.entityId === rule.entityId && other.scope?.kind === 'allOf'
        && asArray(other.scope.clauses).some(clause => clause?.kind === 'company'));
      if (!companyRule) continue;
      const overlap = asArray(rule.operations).filter(operation => asArray(companyRule.operations).includes(operation));
      if (!overlap.length) continue;
      diagnostics.push({code: 'DRAFT_COMPOSITE_SCOPE_OVERLAP', path: `/roles/${roleIndex}/recordRules/${index}`, objectId: role.id,
        message: `角色 ${role.id} 的实体 ${rule.entityId} 在 ${overlap.join(', ')} 同时声明含 company 的 allOf 与独立 ${rule.scope.kind}。独立规则按 OR 授权，会绕过公司条件。请明确业务范围，使这些操作只使用预期的范围规则。`});
    }
  }
  return diagnostics;
}

