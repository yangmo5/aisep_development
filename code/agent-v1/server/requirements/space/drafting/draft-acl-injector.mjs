// space/drafting/draft-acl-injector.mjs — P5-5（task-44）生成层 ACL：真实 recordRules 注入 + 角色授权收紧。
//
// 背景（task-42 E2E + task-41 ACL）：
//   - 26/26 生成 draft 声明 0 条 role.recordRules → V3 数据层记录范围一律未触发；false allow 7 中
//     ACL-01（own scope 未执行）、ACC-03（stock/no-group 可读 account.move、sales 可建发票）为权限类；
//     当时的草稿未声明公司范围，CFG-02（多公司可见性）没有生成证据。
//   - task-41 已让 V3 真正执行 role.recordRules（query 行过滤 / action 范围拒绝，fail-closed）。
//
// P5-5 决策（生成层，不改 simulator/record-rules）：
//   1) **真实 recordRules**：只对有公开 live Odoo 证据的 (profile domain, 角色事实, scope) 注入：
//        - sale.order × sales_user read=own 且实体有 owner/salesperson 归属字段 → own read 规则；
//        - sale.order × stock_user read=true → all read 规则（Odoo Stock User Orders 无记录限制）；
//        - sale.order × portal_customer read=own-partner 且实体有 partner 字段 → partner read 规则（需组绑定）；
//      规则全部来自 templates/odoo-profiles.mjs#ODOO_ACL_MATRIX（公开 live probe 快照；非 held-out、非运行时读取）。
//      只声明 read（V3 query 过滤）；**不声明 create/update 范围**——生成草稿的归属字段未由动作写成
//      actor id，update/create 范围会 undecidable，本任务不伪造（明确 gap）。
//   2) **allowedRoles 收紧**：仅对 account.move 矩阵（有完整 live 矩阵事实的域）执行：read/create/write
//      按角色事实过滤；若某动作无可允许角色，则用 profile 已声明的业务角色（如 role.account_user，
//      证据为 live account 组 crud=true；**不**伪造 pinned manifest 未收录的 odooGroups）承接写动作。
//      其它域（sale.order/res.partner/project/...）不改 allowedRoles，避免无证据的过度收紧。
//   3) **fail-closed**：unknown profile/domain/角色/事实/owner 字段一律跳过并记入 skipped；不伪造组、
//      不伪造 Odoo domain、不猜 company 范围。
//
// 口径：注入结果是 v4.1 声明 + V3 可执行记录范围；V4（Odoo 装 ir.access/登录用户）仍 NOT EXECUTED。
import {
  ACL_MATRIX_SOURCE,
  ACL_MATRIX_VERSION,
  GENERAL_PROFILE_ID,
  ODOO_ACL_MATRIX,
  ROLE_CATALOG,
  aclDomainForProfile,
  aclFactFor,
  profileManifestFacts,
  resolveProfile,
} from '../templates/odoo-profiles.mjs';
import {PINNED_ODOO_MANIFEST} from './odoo-binding-manifest.mjs';
import {ROLE_ID_ALIASES} from './draft-binding-injector.mjs';
import {compositeOperations, SALES_MANAGER_GROUP, SALES_MANAGER_ROLE, SALES_PERSON_GROUP} from './draft-profile-record-scopes.mjs';

export const ACL_INJECTOR_VERSION = 'draft-acl-injector/2';
// P0-2（task-77）：允许按 live ACL 矩阵收紧的域（有公开 live 事实矩阵即纳入；未知域不动）。
export const ACL_TIGHTEN_DOMAINS = Object.freeze(['account.move', 'sale.order', 'res.partner']);
export const ACL_OWNER_LEAF = 'owner';
export const ACL_PARTNER_LEAF = 'partner';
export const ACL_OWNER_ACTOR_DEFAULT = 'AISEP-SALES-1';
export const ACL_PARTNER_ACTOR_DEFAULT = 'AISEP-PARTNER-1';
const MANIFEST_GROUP_IDS = new Set(PINNED_ODOO_MANIFEST.groups.map(group => group.xmlid));
const CATALOG_BY_ROLE_ID = new Map(ROLE_CATALOG.map(role => [role.roleId, role]));

const OWNER_LEAVES = Object.freeze(['owner', 'salesperson', 'sales_rep', 'salesrep', 'user', 'user_id', 'assignedto', 'assigned_to', '负责人', '归属', '销售员', '销售', '创建人', '录入人']);
const PARTNER_LEAVES = Object.freeze(['partner', 'partner_id', 'customer', 'client', '客户', '客户档案', '联系人']);
const HUMAN_ROLE_NAMES = Object.freeze({
  'role.sales_user': '销售员', 'role.stock_user': '仓库管理员', 'role.no_group_internal': '没有业务组的内部用户',
  'role.system_admin': '系统管理员', 'role.portal_customer': '门户客户', 'role.sales_manager': '销售经理',
  'role.account_user': '会计用户', 'role.project_user': '项目用户', 'role.survey_user': '调查用户', 'role.hr_officer': '人事专员',
});
const ROLE_ID_PATTERN = /^role\.[A-Za-z][A-Za-z0-9._:-]*$/;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');
const norm = value => text(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
const segs = value => text(value).toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean);
const clone = value => JSON.parse(JSON.stringify(value));

function bestAliasScore(value, aliases) {
  let best = 0;
  const tokens = new Set([norm(value), ...segs(value)]);
  for (const alias of aliases) {
    const normalized = norm(alias);
    if (!normalized) continue;
    if (tokens.has(normalized)) best = Math.max(best, normalized.length + 2);
    else if (/[\u4e00-\u9fff]/.test(alias) && text(value).includes(alias)) best = Math.max(best, alias.length);
  }
  return best;
}

/** draft 角色 → roleCatalog roleId（唯一最高分别名匹配；不可判定返回 null，不猜）。 */
export function matchCatalogRole(role) {
  if (!isPlainObject(role)) return null;
  // 已是 canonical id 时直接命中（避免 role.sales_manager 被 role.sales_user 的通用别名 'sales' 抢走）。
  if (typeof role.id === 'string' && ROLE_ID_ALIASES[role.id]) return role.id;
  const value = [role.id, role.name].join(' ');
  const scores = [];
  for (const [roleId, aliases] of Object.entries(ROLE_ID_ALIASES)) {
    // 不把 roleId 的通用段（sales/manager/user/...）当别名，否则 role.sales 会同时命中
    // sales_user 与 sales_manager；只用完整 roleId + curated 别名（含中文业务称谓）。
    const score = bestAliasScore(value, [roleId, ...aliases]);
    if (score > 0) scores.push({roleId, score});
  }
  if (!scores.length) return null;
  const top = Math.max(...scores.map(entry => entry.score));
  const winners = scores.filter(entry => entry.score === top);
  return winners.length === 1 ? winners[0].roleId : null;
}

function fieldLeaf(fieldId) {
  return text(fieldId).split('.').at(-1);
}

function fieldMap(draft) {
  const map = new Map();
  for (const entity of asArray(draft?.entities)) {
    if (!isPlainObject(entity) || typeof entity.id !== 'string') continue;
    for (const field of asArray(entity.fields)) if (isPlainObject(field) && typeof field.id === 'string') map.set(field.id, {entityId: entity.id, field});
  }
  return map;
}

function roleHasReadOnEntity(draft, roleIds, entityId) {
  const fields = fieldMap(draft);
  for (const query of asArray(draft?.queries)) {
    if (!isPlainObject(query) || !asArray(query.allowedRoles).some(roleId => roleIds.includes(roleId))) continue;
    const field = fields.get(query.sourceFieldId);
    if (field?.entityId === entityId) return true;
  }
  return false;
}

/** 角色对某实体的命令可推导操作（appendRecord=create，其余写效果=update）。 */
function roleDerivedOperations(draft, roleIds, entityId) {
  const fields = fieldMap(draft);
  const operations = new Set();
  for (const action of asArray(draft?.actions)) {
    if (!isPlainObject(action) || action.entityId !== entityId || !asArray(action.allowedRoles).some(roleId => roleIds.includes(roleId))) continue;
    for (const effect of asArray(action.effects)) {
      const field = fields.get(effect?.fieldId);
      if (!field || field.entityId !== entityId) continue;
      operations.add(isPlainObject(effect.expr) && Object.hasOwn(effect.expr, 'appendRecord') ? 'create' : 'update');
    }
  }
  return operations;
}

/** 实体级 owner 字段是否由 create 动作的标量效果写入（V3 create 范围按效果后 state[fieldId] 判定）。 */
function fieldWrittenByCreateAction(draft, entityId, fieldId) {
  const fields = fieldMap(draft);
  for (const action of asArray(draft?.actions)) {
    if (!isPlainObject(action) || action.entityId !== entityId) continue;
    const creates = asArray(action.effects).some(effect => isPlainObject(effect?.expr) && Object.hasOwn(effect.expr, 'appendRecord'));
    if (!creates) continue;
    for (const effect of asArray(action.effects)) {
      const field = fields.get(effect?.fieldId);
      if (field?.entityId === entityId && effect.fieldId === fieldId && field.field.type === 'text') return true;
    }
  }
  return false;
}

function findScopeLeaf(entity, leaves, {entityLevel, rowLevel}) {
  for (const field of asArray(entity.fields)) {
    if (!isPlainObject(field)) continue;
    const leaf = fieldLeaf(field.id);
    if (entityLevel && field.type === 'text' && leaves.includes(leaf)) return {kind: 'entity', field, leaf};
    if (rowLevel && field.type === 'list') {
      for (const elementField of asArray(field.element?.fields)) {
        if (isPlainObject(elementField) && elementField.type === 'text' && leaves.includes(elementField.id)) {
          return {kind: 'row', rowField: field, elementField, leaf: elementField.id};
        }
      }
    }
  }
  return null;
}

function ensureScopeField(next, entity, found) {
  if (found.kind === 'entity') return found.field.id;
  const token = text(entity.id).replace(/^entity\./i, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'record';
  const fieldId = 'field.' + token + '.' + found.leaf;
  const existing = asArray(entity.fields).find(field => isPlainObject(field) && field.id === fieldId);
  if (existing) return existing.type === 'text' ? fieldId : null;
  if (asArray(entity.fields).length >= 12) return null;
  entity.fields.push({id: fieldId, name: found.elementField.name ?? found.leaf, type: 'text'});
  return fieldId;
}

/** 行级 owner 的写入表达式：appendRecord 的 owner 叶 / updateByKey.fields.owner。 */
function rowOwnerWriteExpression(effect, rowFieldId, ownerLeaf) {
  if (!isPlainObject(effect) || effect.fieldId !== rowFieldId) return null;
  const expr = effect.expr;
  if (!isPlainObject(expr)) return null;
  if (isPlainObject(expr.appendRecord) && isPlainObject(expr.appendRecord[ownerLeaf])) return {expr: expr.appendRecord[ownerLeaf], kind: 'create'};
  if (isPlainObject(expr.updateByKey) && isPlainObject(expr.updateByKey.fields) && isPlainObject(expr.updateByKey.fields[ownerLeaf])) return {expr: expr.updateByKey.fields[ownerLeaf], kind: 'update'};
  return null;
}

/**
 * R3-01 修复（task-62）：把行级 owner 与实体级 owner 语义对齐。
 *
 * recordRules.scope.fieldId 只能是实体级 text 字段（v4.1 schema 收紧），而生成 draft 的 create/update
 * 动作只写行级 owner（appendRecord/updateByKey）。V3 对 create 的 own 判定读**效果后**的
 * state[scope.fieldId]：若实体级字段从未写入 → owner actor 也 RECORD_SCOPE_DENIED（false deny）。
 * 因此在写行级 owner 的动作上确定性追加实体级 owner 镜像效果（同一表达式）：
 *   - create（appendRecord）：效果后写 entityOwner := 行级 owner 输入 → V3 create own 可执行；
 *   - update（updateByKey）：效果后同步 entityOwner（V3 update 前置范围检查仍读 before 初值）；
 * 已显式写实体级 owner 的动作不重复镜像；非行级 owner（实体级 own）不做镜像。
 */
function alignEntityOwnerWithRowOwner(draft, entity, owner, entityOwnerFieldId, applied, skipped) {
  const result = {createAligned: 0, updateAligned: 0, actions: []};
  if (owner?.kind !== 'row') return result;
  const rowFieldId = owner.rowField.id;
  const ownerLeaf = owner.elementField.id;
  for (const action of asArray(draft.actions)) {
    if (!isPlainObject(action) || action.entityId !== entity.id) continue;
    const existingEffects = asArray(action.effects);
    const entityOwnerEffect = existingEffects.find(effect => isPlainObject(effect) && effect.fieldId === entityOwnerFieldId);
    // 只镜像 create（appendRecord）：V3 对 create 的效果后判定读实体级字段，可执行。
    // update own 在 V3 是**效果前**判定，需要 actor 绑定的实体级 owner 初值；同一实体级字段无法在
    // 创建动作之外表达“行 owner = actor”，本任务选择不声明 update own（fail-closed，不降级为 all），
    // 因此也不镜像 update（避免无规则可检的额外写效果）。
    let mirror = null;
    for (const effect of existingEffects) {
      const found = rowOwnerWriteExpression(effect, rowFieldId, ownerLeaf);
      if (found?.kind === 'create') { mirror = found; break; }
    }
    if (!mirror) continue;
    if (entityOwnerEffect) {
      // 幂等：已有实体级 owner 写效果（先前注入或模型自写）→ 视为已对齐，不重复追加。
      result.createAligned += 1;
      result.actions.push({actionId: action.id, kind: 'create', fieldId: entityOwnerFieldId, rowFieldId, ownerLeaf, existing: true});
      continue;
    }
    action.effects = [...existingEffects, {fieldId: entityOwnerFieldId, expr: JSON.parse(JSON.stringify(mirror.expr))}];
    result.createAligned += 1;
    result.actions.push({actionId: action.id, kind: mirror.kind, fieldId: entityOwnerFieldId, rowFieldId, ownerLeaf});
    applied.ownerAlignment.push({entityId: entity.id, actionId: action.id, kind: mirror.kind, fieldId: entityOwnerFieldId, rowFieldId,
      reason: 'R3-01：行级 owner → 实体级 owner 镜像（V3 create 效果后 own 判定读实体级字段；同表达式，不伪造 actor）'});
  }
  if (!result.actions.length) skipped.push({kind: 'ownerAlignment', entityId: entity.id, reason: '行级 owner 无可镜像的 create 写入动作；own scope 仅读不变'});
  return result;
}

/** 实体级 own：create 动作是否显式写实体级 owner 字段（V3 create 效果后判定可执行）。 */
function createActionWritesEntityOwner(draft, entityId, ownerFieldId) {
  const listFieldIds = new Set();
  const entity = asArray(draft.entities).find(entry => entry?.id === entityId);
  for (const field of asArray(entity?.fields)) if (field?.type === 'list') listFieldIds.add(field.id);
  for (const action of asArray(draft.actions)) {
    if (!isPlainObject(action) || action.entityId !== entityId) continue;
    const effects = asArray(action.effects);
    const creates = effects.some(effect => isPlainObject(effect?.expr) && Object.hasOwn(effect.expr, 'appendRecord') && listFieldIds.has(effect.fieldId));
    if (!creates) continue;
    if (effects.some(effect => isPlainObject(effect) && effect.fieldId === ownerFieldId)) return true;
  }
  return false;
}

function opOfAction(action) {
  const hasCreate = asArray(action?.effects).some(effect => isPlainObject(effect?.expr) && Object.hasOwn(effect.expr, 'appendRecord'));
  return hasCreate ? 'create' : 'write';
}

/**
 * 当某域已有权威 live ACL 矩阵时，**纯 ACL 策略洞**（各 option overlay 仅用 allowedRoles 表达授权差异）
 * 不再是用户决策，而是 Odoo 事实：删除该洞，并由 allowedRoles 收紧统一表达。只删除严格满足
 * “overlay 只含 actions、每个 action 只含 id/allowedRoles、至少一个 option 有 allowedRoles” 的洞；
 * 其它洞（guard/effects/policyFacts 差异）保留，不猜。
 */
function dropAclPolicyHoles(next, {applied, skipped}) {
  const kept = [];
  for (const [index, hole] of asArray(next.holes).entries()) {
    const options = asArray(hole?.options);
    const aclOnly = options.length >= 2 && options.every(option => {
      const overlay = option?.overlay;
      if (!isPlainObject(overlay)) return false;
      if (Object.keys(overlay).some(key => key !== 'actions')) return false;
      const actions = asArray(overlay.actions);
      if (!actions.length) return false;
      return actions.every(action => isPlainObject(action) && Object.keys(action).every(key => key === 'id' || key === 'allowedRoles'));
    }) && options.some(option => asArray(option?.overlay?.actions).some(action => Array.isArray(action?.allowedRoles)));
    if (aclOnly) {
      applied.droppedHoles.push({holeId: hole.id ?? null, path: '/holes/' + index, reason: '纯 ACL 策略洞：授权差异由 Odoo live ACL 矩阵事实决定，不保留为用户选择'});
    } else {
      kept.push(hole);
    }
  }
  if (kept.length !== asArray(next.holes).length) next.holes = kept;
  if (asArray(next.holes).length > 8) skipped.push({kind: 'holes', reason: '洞数量超过 8'});
}

function tightenAllowedRoles(next, {matrix, mappedRoles, applied, skipped}) {
  const fallbackRole = roleId => {
    if (next.roles.some(role => role?.id === roleId)) return roleId;
    const mappedExisting = next.roles.filter(role => mappedRoles.get(role?.id) === roleId);
    if (mappedExisting.length) return mappedExisting.length === 1 ? mappedExisting[0].id : null;
    if (!ROLE_ID_PATTERN.test(roleId)) return null;
    next.roles.push({id: roleId, name: HUMAN_ROLE_NAMES[roleId] ?? roleId});
    mappedRoles.set(roleId, roleId);
    applied.addedRoles.push({roleId, name: HUMAN_ROLE_NAMES[roleId] ?? roleId, reason: 'ACL 收紧后写动作无可允许的既有角色；按 profile 声明补业务角色（不伪造 odooGroups）'});
    return roleId;
  };
  const factAllows = (fact, op) => (op === 'read'
    ? (fact?.read === true || fact?.read === 'own' || fact?.read === 'own-partner')
    : fact?.[op] === true);
  const pickFallback = op => {
    const preferred = ['role.account_user', 'role.sales_manager', 'role.system_admin'];
    for (const roleId of preferred) if (factAllows(matrix[roleId], op)) return roleId;
    for (const [roleId, fact] of Object.entries(matrix)) if (factAllows(fact, op)) return roleId;
    return null;
  };
  const tightenEntry = (entry, kind, path) => {
    if (!isPlainObject(entry) || !Array.isArray(entry.allowedRoles) || !entry.allowedRoles.length) return;
    const op = kind === 'query' ? 'read' : opOfAction(entry);
    const before = [...entry.allowedRoles];
    const kept = [];
    const removed = [];
    for (const draftRoleId of before) {
      const catalogRoleId = mappedRoles.get(draftRoleId) ?? null;
      const fact = catalogRoleId ? (matrix[catalogRoleId] ?? null) : null;
      if (!fact) { kept.push(draftRoleId); continue; } // unknown 角色：不据此收紧（fail-closed 不等于乱删）
      // P0-2：read 的 live 事实可能是 own / own-partner（允许但带记录范围），不能当成 deny 删角色。
      const allowed = op === 'read'
        ? (fact.read === true || fact.read === 'own' || fact.read === 'own-partner')
        : fact[op] === true;
      if (allowed) kept.push(draftRoleId);
      else removed.push({roleId: draftRoleId, catalogRoleId, op, fact: fact[op] ?? null});
    }
    if (!removed.length) return;
    let nextRoles = kept;
    if (!nextRoles.length) {
      const fallback = pickFallback(op);
      const roleId = fallback ? fallbackRole(fallback) : null;
      if (roleId) nextRoles = [roleId];
      else {
        skipped.push({kind: 'allowedRoles', path, reason: '该动作按 Odoo 事实无任何可允许角色且无可用 profile 业务角色；保持原声明（不伪造）', removed});
        return;
      }
    }
    entry.allowedRoles = nextRoles;
    applied.allowedRoles.push({path, kind, op, before, after: [...nextRoles], removed});
  };
  for (const [index, action] of asArray(next.actions).entries()) tightenEntry(action, 'action', '/actions/' + index);
  for (const [index, query] of asArray(next.queries).entries()) tightenEntry(query, 'query', '/queries/' + index);
  // overlay：只做“移除无事实角色”的保守过滤（不补 fallback，避免把不同 option 收紧成同一形状而
  // 触发 DRAFT_HOLE_NO_OVERLAY）；若过滤后该 overlay action 只剩 id（失去差异），恢复原声明并记录。
  for (const [holeIndex, hole] of asArray(next.holes).entries()) {
    for (const [optionIndex, option] of asArray(hole?.options).entries()) {
      for (const [actionIndex, action] of asArray(option?.overlay?.actions).entries()) {
        if (!isPlainObject(action) || !Array.isArray(action.allowedRoles)) continue;
        const path = '/holes/' + holeIndex + '/options/' + optionIndex + '/overlay/actions/' + actionIndex;
        const before = [...action.allowedRoles];
        const kept = before.filter(draftRoleId => {
          const catalogRoleId = mappedRoles.get(draftRoleId) ?? null;
          if (!catalogRoleId) return true;
          const fact = matrix[catalogRoleId] ?? null;
          if (!fact) return true;
          const op = opOfAction(action);
          return op === 'read' ? (fact.read === true || fact.read === 'own' || fact.read === 'own-partner') : fact[op] === true;
        });
        if (kept.length === before.length) continue;
        if (!kept.length) {
          skipped.push({kind: 'overlayAllowedRoles', path, reason: 'overlay 仅剩授权差异；清空会使 option 与基础动作无差异，保持原声明（不伪造 ACL 策略）', before});
          continue;
        }
        action.allowedRoles = kept;
        applied.allowedRoles.push({path, kind: 'overlayAction', op: opOfAction(action), before, after: [...kept], removed: before.filter(roleId => !kept.includes(roleId))});
      }
    }
  }
}

// ---------------------------------------------------------------------------
// P0-2（task-77）：把 own/partner 记录范围所需的归属字段确定性补进生成 draft 形状。
//
// 生成的 plan 实体只有 recordId/quantity/status/confirmed，行里没有 owner/partner 归属列，
// 而 live ACL 事实（sale.order Personal Orders=own、portal=own-partner）要求记录范围可表达、
// 可执行。本函数只做**形状扩展**（不改业务动作语义、不伪造 Odoo 事实）：
//   - 行元素加 text 列 owner（own 需要）/ partner（partner 需要）；
//   - create 动作 appendRecord 写该列（输入 create.owner / create.partner）并补 input 字段；
//   - 轨迹对应 create 步骤补确定性占位值（AISEP-SALES-1 / AISEP-PARTNER-1）；
//   - 实体级 text 归属字段由既有 ensureScopeField 按行 leaf 派生，create 镜像由 R3-01 对齐。
// 已存在同名非 text 列 => fail-closed 跳过（不猜类型）。
function listRowField(entity) {
  return asArray(entity?.fields).find(field => isPlainObject(field) && field.type === 'list' && isPlainObject(field.element));
}

function appendEffectOf(action, rowFieldId) {
  return asArray(action?.effects).find(effect => isPlainObject(effect) && effect.fieldId === rowFieldId
    && isPlainObject(effect.expr) && isPlainObject(effect.expr.appendRecord));
}

function ensureAclOwnershipShape(next, entity, domain, mappedRoles, coveredByRole, applied, skipped) {
  const roles = asArray(next.roles);
  const hasUncoveredScope = (role, scope) => {
    const fact = aclFactFor(domain, mappedRoles.get(role?.id));
    if (fact?.read !== scope) return false;
    const covered = coveredByRole.get(role.id);
    if (!covered.has('read')) return true;
    if (scope !== 'own' || !roleHasReadOnEntity(next, [role.id], entity.id)) return false;
    const ops = roleDerivedOperations(next, [role.id], entity.id);
    return (fact.create === true && ops.has('create') && !covered.has('create'))
      || (fact.write === true && ops.has('update') && !covered.has('update'));
  };
  const ownNeeded = roles.some(role => hasUncoveredScope(role, 'own'));
  const partnerNeeded = roles.some(role => hasUncoveredScope(role, 'own-partner'));
  if (!ownNeeded && !partnerNeeded) return;
  const rowField = listRowField(entity);
  if (!rowField) {
    skipped.push({kind: 'aclShape', entityId: entity.id, reason: '实体没有 list(record) 行字段，无法承载 owner/partner 归属（own/partner 不声明）'});
    return;
  }
  const plan = [
    {leaf: ACL_OWNER_LEAF, needed: ownNeeded, label: '归属销售员', defaultActor: ACL_OWNER_ACTOR_DEFAULT},
    {leaf: ACL_PARTNER_LEAF, needed: partnerNeeded, label: '客户', defaultActor: ACL_PARTNER_ACTOR_DEFAULT},
  ];
  for (const entry of plan) {
    if (!entry.needed) continue;
    const elementFields = asArray(rowField.element.fields);
    let elementField = elementFields.find(field => isPlainObject(field) && field.id === entry.leaf);
    if (elementField && elementField.type !== 'text') {
      skipped.push({kind: 'aclShape', entityId: entity.id, fieldId: entry.leaf, reason: '同名归属列已存在但类型不是 text（fail-closed，不猜）'});
      continue;
    }
    if (!elementField) {
      elementField = {id: entry.leaf, name: entry.label, type: 'text'};
      rowField.element.fields.push(elementField);
      applied.addedFields.push({entityId: entity.id, fieldId: rowField.id + '.' + entry.leaf, kind: 'elementField',
        reason: 'P0-2 ACL 形状扩展：live 记录范围（own/partner）需要行级归属列；类型 text 与 actor id 对齐'});
    }
    const inputId = 'create.' + entry.leaf;
    for (const action of asArray(next.actions)) {
      if (!isPlainObject(action) || action.entityId !== entity.id) continue;
      const append = appendEffectOf(action, rowField.id);
      if (!append) continue;
      if (!Object.hasOwn(append.expr.appendRecord, entry.leaf)) {
        append.expr.appendRecord[entry.leaf] = {input: inputId};
        if (!asArray(action.inputFields).some(field => field?.id === inputId)) {
          action.inputFields = [...asArray(action.inputFields), {id: inputId, name: entry.label, type: 'text'}];
        }
        applied.aclShape.push({actionId: action.id, entityId: entity.id, fieldId: entry.leaf, inputId,
          reason: 'P0-2 ACL 形状扩展：create 动作写入归属列（appendRecord 输入 → 行级 owner/partner，actor id 为 text）'});
      }
    }
    for (const step of asArray(next.trajectory?.steps)) {
      if (!isPlainObject(step) || !isPlainObject(step.input)) continue;
      const action = asArray(next.actions).find(candidate => candidate?.id === step.actionId);
      if (!appendEffectOf(action, rowField.id)) continue;
      if (!asArray(action?.inputFields).some(field => field?.id === inputId)) continue;
      if (!Object.hasOwn(step.input, inputId)) step.input[inputId] = entry.defaultActor;
    }
    // v4.1 生成草稿可以改用 scenarios[] 声明轨迹（v6 夹具即如此）。冒烟门禁要求每个使用该动作的
    // 场景步骤都为新增输入提供取值，否则 profile 最终化后完整草稿会因缺输入而无法编译。
    for (const scenario of asArray(next.scenarios)) {
      if (!isPlainObject(scenario)) continue;
      for (const step of asArray(scenario.steps)) {
        if (!isPlainObject(step) || !isPlainObject(step.input)) continue;
        const action = asArray(next.actions).find(candidate => candidate?.id === step.actionId);
        if (!appendEffectOf(action, rowField.id)) continue;
        if (!asArray(action?.inputFields).some(field => field?.id === inputId)) continue;
        if (!Object.hasOwn(step.input, inputId)) step.input[inputId] = entry.defaultActor;
      }
    }
  }
}

/**
 * 按 profile 的公开 Odoo ACL 事实注入 recordRules 并收紧 allowedRoles。
 * 纯函数、确定性；不修改入参；调用方必须重新 validateDraft → compileDraft → validateCompiledSpace。
 * @returns {{schema:string, profileId:string, domain:string|null, changed:boolean, draft:object,
 *   applied:{recordRules:Array, allowedRoles:Array, addedRoles:Array, addedFields:Array},
 *   skipped:Array, matrixVersion:string|null, matrixSource:string|null, manifestHash:string|null}}
 */
export function injectProfileAcl(draft, {profileId} = {}) {
  const profile = resolveProfile(profileId);
  const result = {
    schema: ACL_INJECTOR_VERSION,
    profileId: profile.profileId,
    domain: null,
    changed: false,
    draft: clone(draft),
    applied: {recordRules: [], allowedRoles: [], addedRoles: [], addedFields: [], droppedHoles: [], unavailableOperations: [], ownerAlignment: [], aclShape: [], roleGroups: []},
    skipped: [],
    matrixVersion: null,
    matrixSource: null,
    manifestHash: null,
  };
  if (profile.profileId === GENERAL_PROFILE_ID) {
    result.skipped.push({kind: 'profile', reason: 'profile.general：应用未判定，不注入任何 ACL 声明'});
    return result;
  }
  const domain = aclDomainForProfile(profile);
  result.domain = domain;
  if (!domain) {
    result.skipped.push({kind: 'domain', reason: profile.profileId + ' 无可引用的公开 ACL 事实域（fail-closed，不猜）'});
    return result;
  }
  result.matrixVersion = ACL_MATRIX_VERSION;
  result.matrixSource = ACL_MATRIX_SOURCE;
  const facts = profileManifestFacts(profile);
  result.manifestHash = facts.manifest?.manifestHash ?? null;
  const next = result.draft;
  if (!isPlainObject(next) || !asArray(next.roles).length) {
    result.skipped.push({kind: 'draft', reason: 'draft 缺少 roles，无法做 ACL 映射'});
    return result;
  }
  // 角色映射：draft role → roleCatalog roleId；只对已经绑定真实 odooGroups（且与 catalog 组一致的）角色注入 recordRules。
  const mappedRoles = new Map();
  for (const role of asArray(next.roles)) {
    const catalogRoleId = matchCatalogRole(role);
    if (catalogRoleId) mappedRoles.set(role.id, catalogRoleId);
    else result.skipped.push({kind: 'role', roleId: role?.id ?? null, reason: '角色无法唯一映射到 roleCatalog（不猜）'});
  }
  // ---- 1) allowedRoles 收紧（仅拿得到完整 live 矩阵的域）----
  if (ACL_TIGHTEN_DOMAINS.includes(domain)) {
    const matrix = ODOO_ACL_MATRIX.domains?.[domain] ?? null;
    if (isPlainObject(matrix)) {
      dropAclPolicyHoles(next, {applied: result.applied, skipped: result.skipped});
      tightenAllowedRoles(next, {matrix, mappedRoles, applied: result.applied, skipped: result.skipped});
    } else result.skipped.push({kind: 'allowedRoles', reason: domain + ' 缺少 live ACL 矩阵事实，不收紧'});
  }
  // ---- 2) recordRules（live 事实 + 实体字段可映射的 read/create/update 范围）----
  // P0-2：不再只限 profile.boundRoles——角色若能在 pinned manifest + roleCatalog 中取得真实组
  //（verified evidence）即可参与 ACL 投影；manager 由 role-canon O-R3 superset 补齐；未绑定/不存在的组 fail-closed。
  // ACL runs before role canonicalization. Protect the operations that the manager will inherit.
  const possibleManagers = asArray(next.roles).filter(role => mappedRoles.get(role.id) === SALES_MANAGER_ROLE);
  const manager = possibleManagers.find(role => asArray(role.odooGroups).includes(SALES_MANAGER_GROUP))
    ?? possibleManagers.find(role => role.id === SALES_MANAGER_ROLE)
    ?? (possibleManagers.length === 1 ? possibleManagers[0] : null);
  const managerGroups = asArray(manager?.odooGroups);
  const hasGroupOwner = group => asArray(next.roles).some(role => asArray(role?.odooGroups).includes(group));
  const managerCanInherit = manager && (managerGroups.includes(SALES_MANAGER_GROUP)
    || (!managerGroups.length && !hasGroupOwner(SALES_MANAGER_GROUP) && MANIFEST_GROUP_IDS.has(SALES_MANAGER_GROUP)));
  const salesRoles = managerCanInherit
    ? asArray(next.roles).filter(role => role !== manager && (asArray(role.odooGroups).includes(SALES_PERSON_GROUP)
      || (!asArray(role.odooGroups).length && !hasGroupOwner(SALES_PERSON_GROUP) && mappedRoles.get(role.id) === 'role.sales_user')))
    : [];
  const entitiesTouched = new Set(asArray(next.actions).map(action => action?.entityId).filter(Boolean));
  for (const entity of asArray(next.entities)) {
    if (!isPlainObject(entity) || typeof entity.id !== 'string' || !entitiesTouched.has(entity.id)) continue;
    const model = entity.odooModel ?? null;
    const domainBound = model === domain;
    const coveredByRole = new Map(asArray(next.roles).map(role => [role.id,
      compositeOperations(role === manager ? [role, ...salesRoles] : [role], entity.id)]));
    // P0-2 形状扩展：own/partner 归属列 + create 写入 + 轨迹占位（只在实体模型 === live ACL 域时）。
    if (domainBound) ensureAclOwnershipShape(next, entity, domain, mappedRoles, coveredByRole, result.applied, result.skipped);
    const owner = findScopeLeaf(entity, OWNER_LEAVES, {entityLevel: true, rowLevel: true});
    const partner = findScopeLeaf(entity, PARTNER_LEAVES, {entityLevel: true, rowLevel: true});
    for (const role of asArray(next.roles)) {
      const catalogRoleId = mappedRoles.get(role.id) ?? null;
      if (!catalogRoleId) continue;
      const fact = aclFactFor(domain, catalogRoleId);
      if (!fact) continue;
      const catalog = CATALOG_BY_ROLE_ID.get(catalogRoleId) ?? null;
      const expectedGroups = asArray(catalog?.odooGroups);
      const declaredGroups = asArray(role.odooGroups);
      // P0-2：verified catalog 组在 pinned manifest 中存在时，为已 canonical 映射的角色补真实组
      //（例如 portal_customer→base.group_portal：O-USERS 实测 verified + live portal 记录规则）。
      if (domainBound && !declaredGroups.length && expectedGroups.length && text(catalog?.evidenceStatus) === 'verified'
        && expectedGroups.every(group => MANIFEST_GROUP_IDS.has(group) && !hasGroupOwner(group))) {
        role.odooGroups = [...expectedGroups];
        role.userType = catalog.userType;
        result.applied.roleGroups.push({roleId: role.id, catalogRoleId, odooGroups: [...expectedGroups],
          evidenceStatus: catalog.evidenceStatus, reason: 'verified roleCatalog 组在 pinned manifest 中存在；ACL 投影需要真实组（不伪造）'});
      }
      const effectiveGroups = asArray(role.odooGroups);
      const managerRole = role === manager;
      if (!(managerRole && managerCanInherit)
        && (!expectedGroups.length || !expectedGroups.every(group => effectiveGroups.includes(group)))) {
        result.skipped.push({kind: 'recordRule', roleId: role.id, entityId: entity.id, reason: '角色 odooGroups 与 catalog/live 事实组不一致（fail-closed）'});
        continue;
      }
      // O-R3 adds subordinate grants after ACL projection. Include them now so a second
      // finalization cannot add broader rules merely because the inherited grants are present.
      const accessRoleIds = managerRole ? [role.id, ...salesRoles.map(salesRole => salesRole.id)] : [role.id];
      if (!roleHasReadOnEntity(next, accessRoleIds, entity.id)) {
        result.skipped.push({kind: 'recordRule', roleId: role.id, entityId: entity.id, reason: '该角色没有对实体的 query read 推导，recordRule read 无法通过 schema 推导校验'});
        continue;
      }
      const existing = asArray(role.recordRules);
      const covered = coveredByRole.get(role.id);
      const hasRule = kind => existing.some(rule => rule?.entityId === entity.id && rule?.scope?.kind === kind);
      const mergeRuleOps = (kind, operations, reason) => {
        const rule = existing.find(entry => entry?.entityId === entity.id && entry?.scope?.kind === kind);
        if (!rule || !Array.isArray(rule.operations) || rule.operations.some(operation => covered.has(operation))) return;
        const merged = [...new Set([...rule.operations, ...operations])].sort((left, right) => ['read', 'create', 'update', 'delete'].indexOf(left) - ['read', 'create', 'update', 'delete'].indexOf(right));
        if (merged.length === rule.operations.length) return;
        const before = [...rule.operations];
        rule.operations = merged;
        result.applied.recordRules.push({roleId: role.id, catalogRoleId, entityId: entity.id, odooModel: model,
          scope: rule.scope, operations: merged, reason: 'P0B live∪DSL：升级已有规则的 operations（' + before.join(',') + ' → ' + merged.join(',') + '；' + reason + '）'});
      };
      const roleOps = roleDerivedOperations(next, accessRoleIds, entity.id);
      const pushRule = (scopeKind, fieldId, reason, operations, rowField = null) => {
        if (!operations.length) return;
        const scope = scopeKind === 'all' ? {kind: 'all'}
          : {kind: scopeKind, fieldId, ...(rowField ? {rowField: {...rowField}} : {})};
        existing.push({entityId: entity.id, operations, scope});
        role.recordRules = existing;
        result.applied.recordRules.push({roleId: role.id, catalogRoleId, entityId: entity.id, odooModel: model,
          scope, operations, reason});
      };
      // 单一 own/partner scope 的显式行映射：行内归属列存在时按目标行判定，
      // 避免用共享实体级字段把“最后写入者”当成所有记录的归属。
      const rowMappingOf = found => (found?.kind === 'row' && found.rowField?.id && found.elementField?.id)
        ? {containerFieldId: found.rowField.id, elementFieldId: found.elementField.id} : null;
      // P0B（task-59）live ACL ops ∪ DSL 可派生 ops；task-62（R3-01/R3-02）可执行子集；P8-2（task-81）
      // 恢复 own update 的**两阶段**语义：
      //   阶段 1（create）：create 动作把行级 owner 镜像到实体级 owner（create.owner 输入 = actor id）；
      //   阶段 2（update）：V3 在效果前读实体级 owner，此时 owner==actor → update own 可执行；
      //   非 owner / 缺 actor 仍 RECORD_SCOPE_DENIED / UNDECIDABLE（fail-closed）。
      //   仅当 create 镜像真实存在（createAligned>0）才声明 own update；否则不声明而非降级为 all。
      // delete 在 v4.1 schema 无法派生（fail-closed）→ 永不写入，记入 unavailableOperations。
      const writeOpsFor = (scopeKind, fieldId, alignment = {createAligned: 0, updateAligned: 0}, derivedOps = roleOps) => {
        const ops = covered.has('read') ? [] : ['read'];
        const skipped = [];
        if (!covered.has('create') && fact.create === true) {
          if (!derivedOps.has('create')) skipped.push({operation: 'create', reason: '角色无 create 命令推导（schema O-R5）；live create 无法声明'});
          else if (scopeKind === 'all') ops.push('create');
          else if (scopeKind === 'own' && Number(alignment.createAligned) > 0) ops.push('create');
          else skipped.push({operation: 'create', reason: 'R3-01：own create 需要实体级 owner 由 create 动作真实写入（行级 owner 镜像）；当前形状不可执行 → 不声明，避免 owner actor false deny'});
        } else if (!covered.has('create')) skipped.push({operation: 'create', reason: 'live ACL 事实 create=false'});
        if (!covered.has('update') && fact.write === true) {
          if (!derivedOps.has('update')) skipped.push({operation: 'update', reason: '角色无 update 命令推导（schema O-R5）；live update 无法声明'});
          else if (scopeKind === 'all') ops.push('update');
          else if (scopeKind === 'own' && Number(alignment.createAligned) > 0) ops.push('update');
          else skipped.push({operation: 'update', reason: 'P8-2 两阶段 own update 需要 create 阶段把实体级 owner 写成 actor id（行级 owner 镜像）；当前形状不满足 → 不声明 update own（fail-closed，不降级为 all）'});
        } else if (!covered.has('update')) skipped.push({operation: 'update', reason: 'live ACL 事实 write=false'});
        skipped.push({operation: 'delete', reason: 'v4.1 schema 无法派生 delete（DRAFT_ACCESS_DERIVATION_FAILED；V3 delete 仅有授权判定原语），不伪造'});
        for (const entry of skipped) {
          result.applied.unavailableOperations.push({roleId: role.id, catalogRoleId, entityId: entity.id, scopeKind, fieldId: fieldId ?? null, ...entry});
        }
        return ops;
      };
      const canDeriveOwn = managerRole ? false : (!covered.has('read')
        || (fact.create === true && roleOps.has('create') && !covered.has('create'))
        || (fact.write === true && roleOps.has('update') && !covered.has('update')));
      // Preserve authored standalone operations on entities with a composition. Finalization diagnoses any overlap.
      if (!managerRole && fact.read === 'own' && domainBound && owner && hasRule('own') && canDeriveOwn) {
        const ownRule = existing.find(entry => entry?.entityId === entity.id && entry?.scope?.kind === 'own');
        const ownFieldId = ownRule?.scope?.fieldId ?? null;
        if (ownFieldId && !asArray(ownRule.operations).some(operation => covered.has(operation))) {
          const rowMapping = rowMappingOf(owner);
          if (rowMapping && !ownRule.scope.rowField) {
            ownRule.scope.rowField = rowMapping;
            result.applied.recordRules.push({roleId: role.id, catalogRoleId, entityId: entity.id, odooModel: model,
              scope: {...ownRule.scope}, operations: [...asArray(ownRule.operations)],
              reason: 'P0-2 行映射：own 规则按行内归属列判定（不再把共享实体级字段当作全部记录归属）'});
          }
          const alignment = owner.kind === 'row'
            ? alignEntityOwnerWithRowOwner(next, entity, owner, ownFieldId, result.applied, result.skipped)
            : {createAligned: createActionWritesEntityOwner(next, entity.id, ownFieldId) ? 1 : 0, updateAligned: 0, actions: []};
          // P8-2：owner 镜像本身是 create 动作里的 update 类效果 → 镜像后 update 可派生；用它参与 ops 派生，
          // 保证首次注入即声明 two-phase own update（幂等，不依赖二次注入升级）。
          const wanted = writeOpsFor('own', ownFieldId, alignment, roleDerivedOperations(next, [role.id], entity.id));
          const before = asArray(ownRule.operations);
          if (covered.size) {
            mergeRuleOps('own', wanted, 'own/live∪DSL（组合范围以外的操作）');
          } else if (before.join(',') !== wanted.join(',')) {
            ownRule.operations = wanted;
            result.applied.recordRules.push({roleId: role.id, catalogRoleId, entityId: entity.id, odooModel: model,
              scope: ownRule.scope, operations: wanted, reason: 'R3 修复：own 规则改为可执行子集（' + before.join(',') + ' → ' + wanted.join(',') + '；镜像 create=' + alignment.createAligned + '/update=' + alignment.updateAligned + '）'});
          }
        }
      }
      if (fact.read === true && domainBound && hasRule('all')) {
        mergeRuleOps('all', writeOpsFor('all', null), 'all/live∪DSL（可执行子集）');
      }
      if (!managerRole && fact.read === 'own' && domainBound && owner && !hasRule('own') && canDeriveOwn) {
        const ownerFieldId = ensureScopeField(next, entity, owner);
        if (ownerFieldId) {
          if (owner.kind === 'row') result.applied.addedFields.push({entityId: entity.id, fieldId: ownerFieldId, reason: 'row-level own: 实体级 text 字段用于 recordRules.scope.fieldId（V3 查询按行 leaf 过滤）'});
          const alignment = owner.kind === 'row'
            ? alignEntityOwnerWithRowOwner(next, entity, owner, ownerFieldId, result.applied, result.skipped)
            : {createAligned: createActionWritesEntityOwner(next, entity.id, ownerFieldId) ? 1 : 0, updateAligned: 0, actions: []};
          const operations = writeOpsFor('own', ownerFieldId, alignment, roleDerivedOperations(next, [role.id], entity.id));
          pushRule('own', ownerFieldId, domain + ' × ' + catalogRoleId + ' read=own（live personal rule；R3 可执行 ops=' + operations.join(',') + '）', operations, rowMappingOf(owner));
        } else {
          result.skipped.push({kind: 'recordRule', roleId: role.id, entityId: entity.id, reason: '无法创建实体级 text owner 字段'});
        }
      } else if (!managerRole && fact.read === 'own-partner' && domainBound && partner && hasRule('partner')) {
        // 门户客户既有 partner 规则：补行映射，使客户只看自己归属的单据。
        const partnerRule = existing.find(entry => entry?.entityId === entity.id && entry?.scope?.kind === 'partner');
        const rowMapping = rowMappingOf(partner);
        if (partnerRule?.scope && rowMapping && !partnerRule.scope.rowField) {
          partnerRule.scope.rowField = rowMapping;
          result.applied.recordRules.push({roleId: role.id, catalogRoleId, entityId: entity.id, odooModel: model,
            scope: {...partnerRule.scope}, operations: [...asArray(partnerRule.operations)],
            reason: 'P0-2 行映射：partner 规则按行内客户列判定（门户只看自己归属记录）'});
        }
      } else if (!managerRole && fact.read === 'own-partner' && domainBound && partner && !hasRule('partner') && !covered.has('read')) {
        const fieldId = ensureScopeField(next, entity, partner);
        if (fieldId) pushRule('partner', fieldId, domain + ' × ' + catalogRoleId + ' read=own-partner（live portal rule）', ['read'], rowMappingOf(partner));
        else result.skipped.push({kind: 'recordRule', roleId: role.id, entityId: entity.id, reason: '无法创建实体级 text partner 字段'});
      } else if (fact.read === true && domainBound && !hasRule('own') && !hasRule('partner') && !hasRule('all')) {
        const operations = writeOpsFor('all', null);
        pushRule('all', null, domain + ' × ' + catalogRoleId + ' read=true（live 记录规则无限制）', operations);
      }
    }
  }
  result.changed = result.applied.recordRules.length > 0 || result.applied.allowedRoles.length > 0
    || result.applied.addedRoles.length > 0 || result.applied.addedFields.length > 0 || result.applied.droppedHoles.length > 0
    || result.applied.ownerAlignment.length > 0 || result.applied.aclShape.length > 0 || result.applied.roleGroups.length > 0;
  if (!result.changed) result.skipped.push({kind: 'result', reason: '无可注入项（profile/entity/role 未形成有证据的可映射组合）'});
  return result;
}

/** 统计 draft 的 ACL 声明（报告/校验用，不修改）。 */
export function summarizeDraftAcl(draft) {
  const recordRules = [];
  for (const role of asArray(draft?.roles)) {
    for (const rule of asArray(role?.recordRules)) {
      recordRules.push({roleId: role.id, entityId: rule.entityId, operations: [...asArray(rule.operations)], scope: isPlainObject(rule.scope) ? {...rule.scope} : null});
    }
  }
  const scopeKinds = {};
  const operationCounts = {};
  for (const rule of recordRules) {
    scopeKinds[rule.scope?.kind ?? 'unknown'] = (scopeKinds[rule.scope?.kind ?? 'unknown'] ?? 0) + 1;
    for (const operation of rule.operations) operationCounts[operation] = (operationCounts[operation] ?? 0) + 1;
  }
  return {
    operationCounts,
    recordRules,
    recordRuleCount: recordRules.length,
    rolesWithRecordRules: [...new Set(recordRules.map(rule => rule.roleId))],
    scopeKinds,
    roles: asArray(draft?.roles).length,
    boundRoles: asArray(draft?.roles).filter(role => asArray(role?.odooGroups).length > 0).length,
    actions: asArray(draft?.actions).length,
    queries: asArray(draft?.queries).length,
    pinnedManifestHash: PINNED_ODOO_MANIFEST.manifestHash,
  };
}


