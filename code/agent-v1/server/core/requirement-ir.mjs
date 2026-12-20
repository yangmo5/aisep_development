// server/core/requirement-ir.mjs：需求 AST/IR 的结构定义与确定性校验。
// 目标：把需求从“自然语言行”提升为可引用、可遍历、可验证的图；不调用模型、不读写文件。

export const REQUIREMENT_IR_SCHEMA = 'aisep-requirement-ir/1';
export const REQUIREMENT_IR_VERSION = 1;

const ID_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
const REQUIREMENT_ID_RE = /^REQ-\d{3,}$/;
const LEVELS = new Set(['fail', 'warn']);

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function obj(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function issue(id, level, message, evidence = '', suggestion = '') {
  return { id, level: LEVELS.has(level) ? level : 'warn', message, evidence: String(evidence || ''), suggestion: String(suggestion || '') };
}

/** 规范化 IR：只处理结构，不判断语义；未知字段保留。 */
export function normalizeRequirementIR(input = {}) {
  const source = obj(input);
  const project = obj(source.project);
  const roles = list(source.roles).map((role, index) => ({
    ...role,
    id: text(role && role.id) || `ROLE_${index + 1}`,
    name: text(role && role.name),
    description: text(role && role.description),
    permissions: list(role && role.permissions).map(text).filter(Boolean),
  }));
  const permissions = list(source.permissions).map((permission, index) => ({
    ...permission,
    id: text(permission && permission.id) || `PERM_${index + 1}`,
    action: text(permission && permission.action),
    description: text(permission && permission.description),
  }));
  const entities = list(source.entities).map((entity, index) => ({
    ...entity,
    id: text(entity && entity.id) || `ENTITY_${index + 1}`,
    name: text(entity && entity.name),
    description: text(entity && entity.description),
    fields: list(entity && entity.fields).map((field, fieldIndex) => ({
      ...field,
      id: text(field && field.id) || `FIELD_${fieldIndex + 1}`,
      name: text(field && field.name),
      type: text(field && field.type) || 'string',
      required: Boolean(field && field.required),
      description: text(field && field.description),
    })),
  }));
  const states = list(source.states).map((state, index) => ({
    ...state,
    id: text(state && state.id) || `STATE_${index + 1}`,
    name: text(state && state.name),
    description: text(state && state.description),
    initial: Boolean(state && state.initial),
    terminal: Boolean(state && state.terminal),
  }));
  const transitions = list(source.transitions).map((transition, index) => ({
    ...transition,
    id: text(transition && transition.id) || `TRANSITION_${index + 1}`,
    from: text(transition && transition.from),
    to: text(transition && transition.to),
    action: text(transition && transition.action),
    actor: text(transition && transition.actor),
    permission: text(transition && transition.permission),
    preconditions: list(transition && transition.preconditions).map(text).filter(Boolean),
    effects: list(transition && transition.effects).map(text).filter(Boolean),
    description: text(transition && transition.description),
  }));
  const rules = list(source.rules).map((rule, index) => ({
    ...rule,
    id: text(rule && rule.id) || `RULE_${index + 1}`,
    kind: text(rule && rule.kind) || 'invariant',
    statement: text(rule && rule.statement),
    refs: list(rule && rule.refs).map(text).filter(Boolean),
  }));
  const requirements = list(source.requirements).map((requirement, index) => ({
    ...requirement,
    id: text(requirement && requirement.id) || `REQ-${String(index + 1).padStart(3, '0')}`,
    title: text(requirement && requirement.title),
    statement: text(requirement && requirement.statement),
    actors: list(requirement && requirement.actors).map(text).filter(Boolean),
    entity: text(requirement && requirement.entity),
    transitions: list(requirement && requirement.transitions).map(text).filter(Boolean),
    rules: list(requirement && requirement.rules).map(text).filter(Boolean),
    status: text(requirement && requirement.status) || 'active',
    acceptance: list(requirement && requirement.acceptance).map((acceptance, acceptanceIndex) => ({
      ...acceptance,
      id: text(acceptance && acceptance.id) || `${text(requirement && requirement.id) || `REQ-${index + 1}`}-AC-${acceptanceIndex + 1}`,
      given: text(acceptance && acceptance.given),
      when: text(acceptance && acceptance.when),
      then: text(acceptance && acceptance.then),
      statement: text(acceptance && acceptance.statement),
    })),
  }));
  const nfr = list(source.nfr).map((item, index) => ({
    ...item,
    id: text(item && item.id) || `NFR_${index + 1}`,
    dimension: text(item && item.dimension) || 'other',
    statement: text(item && item.statement),
    verification: text(item && item.verification),
  }));
  const assumptions = list(source.assumptions).map((assumption, index) => ({
    ...assumption,
    id: text(assumption && assumption.id) || `ASSUMPTION_${index + 1}`,
    statement: text(assumption && assumption.statement),
    status: text(assumption && assumption.status) || 'declared',
  }));
  return {
    schema: REQUIREMENT_IR_SCHEMA,
    version: REQUIREMENT_IR_VERSION,
    project: {
      id: text(project.id),
      title: text(project.title),
      goal: text(project.goal),
      scope: list(project.scope).map(text).filter(Boolean),
    },
    permissions,
    roles,
    entities,
    states,
    transitions,
    rules,
    requirements,
    nfr,
    assumptions,
  };
}

function collectUnique(items, field, issues, label) {
  const seen = new Map();
  for (const item of items) {
    const id = text(item && item[field]);
    if (!id) {
      issues.push(issue(`${label}-missing-id`, 'fail', `${label} 存在缺少 ${field} 的节点。`));
      continue;
    }
    if (seen.has(id)) {
      issues.push(issue(`${label}-duplicate-id`, 'fail', `${label} ID 重复：${id}`, id));
    } else {
      seen.set(id, item);
    }
  }
  return seen;
}

/**
 * 确定性校验需求 IR。
 * @returns {{ok:boolean, issues:Array, summary:object}}
 */
export function validateRequirementIR(input) {
  const ir = normalizeRequirementIR(input);
  const issues = [];
  const project = ir.project;
  if (!project.title) issues.push(issue('project-title', 'fail', '缺少项目标题。'));
  if (!project.goal) issues.push(issue('project-goal', 'fail', '缺少项目目标。'));
  if (project.scope.length === 0) issues.push(issue('project-scope', 'warn', '没有声明范围/不做什么。', '', '补充 scope 或 assumptions。'));

  const permissionMap = collectUnique(ir.permissions, 'id', issues, 'permission');
  const roleMap = collectUnique(ir.roles, 'id', issues, 'role');
  const entityMap = collectUnique(ir.entities, 'id', issues, 'entity');
  const stateMap = collectUnique(ir.states, 'id', issues, 'state');
  const transitionMap = collectUnique(ir.transitions, 'id', issues, 'transition');
  const ruleMap = collectUnique(ir.rules, 'id', issues, 'rule');
  const requirementMap = collectUnique(ir.requirements, 'id', issues, 'requirement');
  const nfrMap = collectUnique(ir.nfr, 'id', issues, 'nfr');
  const assumptionMap = collectUnique(ir.assumptions, 'id', issues, 'assumption');

  const allRefs = new Set([
    ...permissionMap.keys(), ...roleMap.keys(), ...entityMap.keys(), ...stateMap.keys(),
    ...transitionMap.keys(), ...ruleMap.keys(), ...requirementMap.keys(), ...nfrMap.keys(),
    ...assumptionMap.keys(),
  ]);

  for (const permission of permissionMap.values()) {
    if (!permission.action) issues.push(issue('permission-action', 'fail', `权限 ${permission.id} 缺少 action。`, permission.id));
  }
  for (const role of roleMap.values()) {
    if (!role.name) issues.push(issue('role-name', 'fail', `角色 ${role.id} 缺少名称。`, role.id));
    for (const permissionId of role.permissions) {
      if (!permissionMap.has(permissionId)) {
        issues.push(issue('role-permission-missing', 'fail', `角色 ${role.id} 引用了不存在的权限 ${permissionId}。`, permissionId));
      }
    }
    if (role.permissions.length === 0) issues.push(issue('role-permissions-empty', 'fail', `角色 ${role.id} 没有权限。`, role.id));
  }

  for (const entity of entityMap.values()) {
    if (!entity.name) issues.push(issue('entity-name', 'fail', `实体 ${entity.id} 缺少名称。`, entity.id));
    const fieldMap = collectUnique(entity.fields, 'id', issues, `entity-${entity.id}-field`);
    if (fieldMap.size === 0) issues.push(issue('entity-fields-empty', 'fail', `实体 ${entity.id} 没有字段。`, entity.id));
    for (const field of fieldMap.values()) {
      if (!field.name) issues.push(issue('field-name', 'fail', `字段 ${entity.id}.${field.id} 缺少名称。`, field.id));
    }
  }

  const initialStates = [...stateMap.values()].filter((state) => state.initial);
  if (initialStates.length !== 1) {
    issues.push(issue('state-initial', 'fail', `必须恰好有一个初始状态，当前 ${initialStates.length} 个。`, initialStates.map((s) => s.id).join('、')));
  }
  const terminalStates = [...stateMap.values()].filter((state) => state.terminal);
  const outgoingStates = new Set([...transitionMap.values()].map((transition) => transition.from));
  const cyclicStateMachine = stateMap.size > 0 && [...stateMap.values()].every((state) => outgoingStates.has(state.id));
  if (terminalStates.length === 0 && !cyclicStateMachine) issues.push(issue('state-terminal', 'warn', '没有终态。'));
  for (const transition of transitionMap.values()) {
    if (!stateMap.has(transition.from)) issues.push(issue('transition-from', 'fail', `转移 ${transition.id} 的 from 不存在：${transition.from}`, transition.id));
    if (!stateMap.has(transition.to)) issues.push(issue('transition-to', 'fail', `转移 ${transition.id} 的 to 不存在：${transition.to}`, transition.id));
    if (!transition.action) issues.push(issue('transition-action', 'fail', `转移 ${transition.id} 缺少 action。`, transition.id));
    if (!roleMap.has(transition.actor)) issues.push(issue('transition-actor', 'fail', `转移 ${transition.id} 的 actor 不存在：${transition.actor}`, transition.id));
    if (transition.permission && !permissionMap.has(transition.permission)) {
      issues.push(issue('transition-permission', 'fail', `转移 ${transition.id} 的 permission 不存在：${transition.permission}`, transition.id));
    }
    if (transition.actor && roleMap.has(transition.actor) && transition.permission && permissionMap.has(transition.permission)) {
      const role = roleMap.get(transition.actor);
      if (!role.permissions.includes(transition.permission)) {
        issues.push(issue('transition-permission-role', 'fail', `角色 ${transition.actor} 没有权限 ${transition.permission}，但转移 ${transition.id} 需要它。`, transition.id));
      }
    }
  }
  // 状态可达性
  const initial = initialStates[0];
  if (initial) {
    const reachable = new Set([initial.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const transition of transitionMap.values()) {
        if (reachable.has(transition.from) && !reachable.has(transition.to)) {
          reachable.add(transition.to);
          changed = true;
        }
      }
    }
    for (const state of stateMap.values()) {
      if (!reachable.has(state.id)) issues.push(issue('state-unreachable', 'fail', `状态 ${state.id} 不可达。`, state.id));
    }
  }

  for (const rule of ruleMap.values()) {
    if (!rule.statement) issues.push(issue('rule-statement', 'fail', `规则 ${rule.id} 缺少 statement。`, rule.id));
    for (const ref of rule.refs) {
      if (!allRefs.has(ref)) issues.push(issue('rule-ref', 'fail', `规则 ${rule.id} 引用不存在：${ref}`, ref));
    }
  }

  let acceptanceCount = 0;
  for (const requirement of requirementMap.values()) {
    if (!REQUIREMENT_ID_RE.test(requirement.id)) issues.push(issue('requirement-id', 'fail', `需求 ID 不符合 REQ-xxx：${requirement.id}`, requirement.id));
    if (!['active', 'deferred', 'out'].includes(requirement.status)) issues.push(issue('requirement-status', 'fail', `需求 ${requirement.id} 状态非法：${requirement.status}`, requirement.status));
    if (!requirement.statement) issues.push(issue('requirement-statement', 'fail', `需求 ${requirement.id} 缺少 statement。`, requirement.id));
    for (const actor of requirement.actors) {
      if (!roleMap.has(actor)) issues.push(issue('requirement-actor', 'fail', `需求 ${requirement.id} 引用不存在角色：${actor}`, requirement.id));
    }
    if (requirement.entity && !entityMap.has(requirement.entity)) issues.push(issue('requirement-entity', 'fail', `需求 ${requirement.id} 引用不存在实体：${requirement.entity}`, requirement.id));
    const transitionIds = new Set();
    for (const transitionId of requirement.transitions) {
      if (!transitionMap.has(transitionId)) issues.push(issue('requirement-transition', 'fail', `需求 ${requirement.id} 引用不存在转移：${transitionId}`, requirement.id));
      else transitionIds.add(transitionId);
    }
    for (const ruleId of requirement.rules) {
      if (!ruleMap.has(ruleId)) issues.push(issue('requirement-rule', 'fail', `需求 ${requirement.id} 引用不存在规则：${ruleId}`, requirement.id));
    }
    const acceptanceMap = new Map();
    for (const acceptance of requirement.acceptance) {
      acceptanceCount += 1;
      if (acceptanceMap.has(acceptance.id)) issues.push(issue('acceptance-duplicate', 'fail', `需求 ${requirement.id} 验收 ID 重复：${acceptance.id}`, acceptance.id));
      acceptanceMap.set(acceptance.id, acceptance);
      if (!acceptance.then && !acceptance.statement) issues.push(issue('acceptance-empty', 'fail', `验收 ${acceptance.id} 没有 then/statement。`, acceptance.id));
    }
    if (requirement.status === 'active' && acceptanceMap.size === 0) {
      issues.push(issue('acceptance-missing', 'fail', `active 需求 ${requirement.id} 没有验收标准。`, requirement.id));
    }
    if (requirement.transitions.length > 0 && transitionIds.size !== requirement.transitions.length) {
      issues.push(issue('requirement-transition-coverage', 'warn', `需求 ${requirement.id} 有转移引用不完整。`, requirement.id));
    }
  }

  for (const nfr of nfrMap.values()) {
    if (!nfr.statement) issues.push(issue('nfr-statement', 'fail', `NFR ${nfr.id} 缺少 statement。`, nfr.id));
    if (!nfr.verification) issues.push(issue('nfr-verification', 'fail', `NFR ${nfr.id} 缺少 verification。`, nfr.id));
  }
  for (const assumption of assumptionMap.values()) {
    if (!assumption.statement) issues.push(issue('assumption-statement', 'fail', `假设 ${assumption.id} 缺少 statement。`, assumption.id));
  }

  const failCount = issues.filter((item) => item.level === 'fail').length;
  const warnCount = issues.filter((item) => item.level === 'warn').length;
  return {
    ok: failCount === 0,
    issues,
    summary: {
      roles: roleMap.size,
      permissions: permissionMap.size,
      entities: entityMap.size,
      states: stateMap.size,
      transitions: transitionMap.size,
      rules: ruleMap.size,
      requirements: requirementMap.size,
      acceptance: acceptanceCount,
      nfr: nfrMap.size,
      assumptions: assumptionMap.size,
      failCount,
      warnCount,
    },
  };
}
