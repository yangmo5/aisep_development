// server/core/requirement-render.mjs：Requirement IR → 标准 Markdown / structure 投影。
// Markdown 是派生视图；IR 才是结构化事实源。

import { normalizeRequirementIR } from './requirement-ir.mjs';

function lines(value) {
  return Array.isArray(value) ? value.map((item) => String(item || '').trim()).filter(Boolean) : [];
}

function acceptanceText(acceptance) {
  if (acceptance.statement) return acceptance.statement;
  const parts = [];
  if (acceptance.given) parts.push(`当 ${acceptance.given}`);
  if (acceptance.when) parts.push(acceptance.when);
  if (acceptance.then) parts.push(acceptance.then);
  return parts.join('；');
}

/**
 * IR → 标准 Markdown。requirements.md 由它派生。
 */
export function renderRequirementIR(input) {
  const ir = normalizeRequirementIR(input);
  const out = [];
  out.push(`# ${ir.project.title || '未命名需求'}`, '');
  out.push('## 目标与范围', '');
  out.push(ir.project.goal || '（未声明目标）');
  if (ir.project.scope.length) {
    for (const scope of ir.project.scope) out.push(`- ${scope}`);
  }
  out.push('');

  out.push('## 用户明确要求', '');
  for (const requirement of ir.requirements) {
    out.push(`- ${requirement.id} ${requirement.statement}`);
    for (const acceptance of requirement.acceptance) {
      out.push(`  - 验收：${acceptanceText(acceptance)}`);
    }
  }
  out.push('');

  out.push('## 角色与权限', '');
  out.push('| 角色 | 职责 | 权限 |');
  out.push('| --- | --- | --- |');
  for (const role of ir.roles) {
    const permissions = role.permissions.map((id) => {
      const permission = ir.permissions.find((item) => item.id === id);
      return permission ? `${permission.action}（${permission.id}）` : id;
    });
    out.push(`| ${role.name || role.id} | ${role.description} | ${permissions.join('、') || '无'} |`);
  }
  out.push('');

  out.push('## 主流程与状态', '');
  out.push('### 状态');
  for (const state of ir.states) {
    out.push(`- ${state.id} ${state.name}${state.initial ? '（初始）' : ''}${state.terminal ? '（终态）' : ''}：${state.description}`);
  }
  out.push('', '### 状态转移');
  for (const transition of ir.transitions) {
    const actor = ir.roles.find((role) => role.id === transition.actor);
    out.push(`- ${transition.id}：${transition.from} → ${transition.to}；动作：${transition.action}；执行者：${actor ? actor.name : transition.actor}；前置：${lines(transition.preconditions).join('、') || '无'}；效果：${lines(transition.effects).join('、') || '无'}`);
  }
  out.push('');

  out.push('## 业务规则与校验', '');
  for (const rule of ir.rules) {
    out.push(`- ${rule.id} [${rule.kind}] ${rule.statement}`);
  }
  out.push('');

  out.push('## 数据与字段', '');
  for (const entity of ir.entities) {
    out.push(`### ${entity.name || entity.id}（${entity.id}）`);
    out.push(entity.description);
    for (const field of entity.fields) {
      out.push(`- ${field.id} ${field.name}：${field.type}${field.required ? '，必填' : '，可空'}；${field.description}`);
    }
    out.push('');
  }

  out.push('## 非功能需求', '');
  for (const nfr of ir.nfr) {
    out.push(`- ${nfr.id} [${nfr.dimension}] ${nfr.statement}；验收：${nfr.verification}`);
  }
  out.push('');

  out.push('## 假设与范围', '');
  for (const assumption of ir.assumptions) {
    out.push(`- ${assumption.id} [${assumption.status}] ${assumption.statement}`);
  }
  out.push('');

  out.push('## 验收标准', '');
  for (const requirement of ir.requirements) {
    for (const acceptance of requirement.acceptance) {
      out.push(`- ${requirement.id} ${acceptance.id}：${acceptanceText(acceptance)}`);
    }
  }
  out.push('');
  return out.join('\n');
}

/** IR → requirements-structure.json 投影（角色 + 逐条 criteria）。 */
export function irToStructure(input) {
  const ir = normalizeRequirementIR(input);
  const items = {};
  for (const requirement of ir.requirements) {
    const criteria = requirement.acceptance.map((acceptance) => acceptanceText(acceptance)).filter(Boolean).join('；');
    items[requirement.id] = {
      criteria: criteria || '（无验收标准）',
      status: requirement.status === 'active' ? 'accepted' : 'pending',
      note: '',
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    roles: ir.roles.map((role) => ({
      id: role.id,
      name: role.name,
      description: role.description,
      permissions: role.permissions.map((permissionId) => {
        const permission = ir.permissions.find((item) => item.id === permissionId);
        return permission ? permission.action : permissionId;
      }),
    })),
    items,
  };
}
