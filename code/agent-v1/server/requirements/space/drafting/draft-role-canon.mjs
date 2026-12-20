// space/drafting/draft-role-canon.mjs — DSL-P0B（task-59）：角色规范化 + required-role 覆盖 + 可执行组绑定。
//
// 依据 gap plan P0-3（Role canonicalization / required-role coverage / role enforcement）与 task-55
// V4 真实 Odoo 发现：
//   - 生成 draft 的角色 id 常是业务别名（role.sales/role.warehouse/role.manager），与 roleCatalog
//     canonical id（role.sales_user/role.stock_user/role.sales_manager）不一致 → M6 draft_roles/M8 role
//     相似度差；本模块在 finalize 内把 id 回写为 canonical id，并同步改写所有角色引用；
//   - profile.boundRoles 非空而 draft 缺该业务角色时确定性补齐（只补 profile 已声明角色，不伪造组绑定）；
//   - role.sales_manager（manager）此前无 odooGroups → V4 不可执行；若其 catalog 组在 pinned manifest
//     中真实存在，则补组（evidenceStatus=inferred，明确标注非登录实测）；并在 O-R3 组单调性要求下
//     **补齐 manager 的授权面**：把 manager 加进 sales_user 已出现的 action/query allowedRoles，
//     经理继承组合规则的完整范围和已声明操作；其余操作保留既有公开事实的推导；
//   - 未知/不可映射一律 skip（fail-closed），不编造组；组必须同时属于 ROLE_CATALOG 与 pinned manifest。
//
// 不联网、不读 live Odoo、不读 held-out；纯确定性投影；调用方必须重跑 validateDraft→compile→gate。
import {PINNED_ODOO_MANIFEST} from './odoo-binding-manifest.mjs';
import {matchCatalogRole} from './draft-acl-injector.mjs';
import {ROLE_ID_ALIASES} from './draft-binding-injector.mjs';
import {compositeOperations, sameCompositeScope, SALES_MANAGER_GROUP, SALES_MANAGER_ROLE, SALES_PERSON_GROUP} from './draft-profile-record-scopes.mjs';
import {
  GENERAL_PROFILE_ID,
  ODOO_ACL_MATRIX,
  ROLE_CATALOG,
  aclDomainForProfile,
  aclFactFor,
  profileManifestFacts,
  resolveProfile,
} from '../templates/odoo-profiles.mjs';

export const ROLE_CANON_VERSION = 'draft-role-canon/1';
export const HUMAN_ROLE_NAMES = Object.freeze({
  'role.sales_user': '销售员', 'role.stock_user': '仓库管理员', 'role.no_group_internal': '没有业务组的内部用户',
  'role.system_admin': '系统管理员', 'role.portal_customer': '门户客户', [SALES_MANAGER_ROLE]: '销售经理',
  'role.account_user': '会计用户', 'role.project_user': '项目用户', 'role.survey_user': '调查用户', 'role.hr_officer': '人事专员',
});
const ENGLISH_ROLE_NAMES = Object.freeze({
  'role.sales_user': 'Salesperson', 'role.stock_user': 'Warehouse administrator', 'role.no_group_internal': 'Internal user without a business group',
  'role.system_admin': 'System administrator', 'role.portal_customer': 'Portal customer', [SALES_MANAGER_ROLE]: 'Sales manager',
  'role.account_user': 'Accounting user', 'role.project_user': 'Project user', 'role.survey_user': 'Survey user', 'role.hr_officer': 'HR officer',
});
const DERIVED_OPS = Object.freeze(['read', 'create', 'update']);
const MANIFEST_GROUP_IDS = new Set(PINNED_ODOO_MANIFEST.groups.map(group => group.xmlid));
const CATALOG_BY_ID = new Map(ROLE_CATALOG.map(role => [role.roleId, role]));
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');

function userTypeForGroups(groups) {
  if (groups.includes('base.group_portal')) return 'portal';
  if (groups.includes('base.group_public')) return 'public';
  return 'internal';
}

/** 深层改写 draft 中所有角色引用（allowedRoles / presentation roles）。 */
function rewriteRoleReferences(draft, idMap) {
  const rewrite = node => {
    if (Array.isArray(node)) { for (let index = 0; index < node.length; index += 1) node[index] = rewrite(node[index]); return node; }
    if (!isPlainObject(node)) return node;
    for (const key of Object.keys(node)) {
      if ((key === 'allowedRoles' || key === 'roles' || key === 'objectRefs') && Array.isArray(node[key])) {
        node[key] = node[key].map(value => (typeof value === 'string' && idMap.has(value) ? idMap.get(value) : value));
      } else {
        node[key] = rewrite(node[key]);
      }
    }
    return node;
  };
  rewrite(draft);
  return draft;
}

/** roleCatalog canonical id 回写 + 引用同步（同 canonical 多角色并列时整体跳过，fail-closed）。 */
function canonicalizeRoleIds(draft, applied) {
  const byCanonical = new Map();
  for (const role of asArray(draft.roles)) {
    if (!isPlainObject(role) || typeof role.id !== 'string') continue;
    const canonical = matchCatalogRole(role);
    if (!canonical) { applied.skipped.push({kind: 'role', roleId: role.id, reason: '无法唯一映射到 roleCatalog（保留原 id，不猜）'}); continue; }
    const bucket = byCanonical.get(canonical) ?? [];
    bucket.push(role.id);
    byCanonical.set(canonical, bucket);
  }
  const idMap = new Map();
  for (const [canonical, roleIds] of byCanonical.entries()) {
    if (roleIds.length !== 1) {
      applied.skipped.push({kind: 'role', canonicalRoleId: canonical, reason: '多个 draft 角色映射到同一 canonical role（不合并，fail-closed）', roleIds});
      continue;
    }
    if (roleIds[0] !== canonical) idMap.set(roleIds[0], canonical);
  }
  for (const role of asArray(draft.roles)) {
    const target = idMap.get(role.id);
    if (!target) continue;
    applied.renamed.push({from: role.id, to: target});
    role.id = target;
  }
  return rewriteRoleReferences(draft, idMap);
}

function ensureRole(draft, roleId, name) {
  const existing = asArray(draft.roles).find(role => isPlainObject(role) && role.id === roleId);
  if (existing) return existing;
  const role = {id: roleId, name: name ?? HUMAN_ROLE_NAMES[roleId] ?? roleId};
  draft.roles.push(role);
  return role;
}

function addRoleToQueries(draft, roleId, applied) {
  for (const query of asArray(draft.queries)) {
    if (!isPlainObject(query) || !Array.isArray(query.allowedRoles)) continue;
    if (query.allowedRoles.includes(roleId)) continue;
    query.allowedRoles.push(roleId);
    applied.roleEnforcement.push({kind: 'queryAllowedRoles', queryId: query.id ?? null, roleId, reason: 'required-role coverage：profile 已声明该业务角色，补 read 授权（O-R5 允许）'});
  }
}

function roleDeniedInActions(draft, roleId) {
  const denied = [];
  for (const action of asArray(draft.actions)) {
    if (isPlainObject(action) && Array.isArray(action.allowedRoles) && !action.allowedRoles.includes(roleId)) denied.push(action.id);
  }
  return denied;
}

function bindCatalogGroups(draft, profileId, facts, applied) {
  const requiredRoleIds = new Set(asArray(facts.boundRoles).map(role => role.roleId));
  const domain = aclDomainForProfile(profileId);
  for (const role of asArray(draft.roles)) {
    if (!isPlainObject(role) || typeof role.id !== 'string' || asArray(role.odooGroups).length) continue;
    const catalog = CATALOG_BY_ID.get(role.id);
    if (!catalog) continue;
    const groups = asArray(catalog.odooGroups);
    if (!groups.length || !groups.every(group => MANIFEST_GROUP_IDS.has(group))) {
      applied.skipped.push({kind: 'roleGroups', roleId: role.id, reason: 'catalog 组不在 pinned manifest（fail-closed，不伪造）'});
      continue;
    }
    const isVerified = requiredRoleIds.has(role.id);
    const isManager = role.id === SALES_MANAGER_ROLE;
    // P0-2（task-77）：verified 角色 + 该 profile ACL 域存在 live 事实（例如 portal_customer 的
    // base.group_portal + sale.order portal r / account.move filtered-zero）也允许绑定真实组；
    // 未实测/无事实的角色仍 fail-closed（不伪造组绑定）。
    const aclFact = domain ? aclFactFor(domain, role.id) : null;
    const isAclVerified = text(catalog.evidenceStatus) === 'verified' && aclFact !== null && facts.bound === true;
    if (!isVerified && !isManager && !isAclVerified) {
      applied.skipped.push({kind: 'roleGroups', roleId: role.id, reason: 'profile 绑定决策未授权该角色组（evidence=' + text(catalog.evidenceStatus) + '；不伪造组绑定）'});
      continue;
    }
    if (asArray(draft.roles).some(other => other !== role && groups.some(group => asArray(other?.odooGroups).includes(group)))) {
      applied.skipped.push({kind: 'roleGroups', roleId: role.id, reason: 'catalog 组已绑定其他角色，保留已有绑定'});
      continue;
    }
    role.odooGroups = groups;
    role.userType = userTypeForGroups(groups);
    applied.groupsBound.push({roleId: role.id, odooGroups: groups, evidenceStatus: text(catalog.evidenceStatus),
      source: isVerified ? 'profile.boundRoles(verified)' : isAclVerified ? 'catalog(verified)+acl-domain-fact+manifest' : 'catalog(inferred)+manifest'});
  }
}

/** O-R3：manager 组蕴含 sales 组时，manager 必须覆盖 sales 的全部授权面（否则 schema 拒绝）。 */
function enforceManagerHierarchy(draft, facts, applied) {
  const manager = asArray(draft.roles).find(role => isPlainObject(role) && asArray(role.odooGroups).includes(SALES_MANAGER_GROUP));
  if (!manager) return;
  const subordinates = asArray(draft.roles).filter(role => isPlainObject(role) && role !== manager
    && asArray(role.odooGroups).some(group => group === SALES_PERSON_GROUP));
  if (!subordinates.length) return;
  const domain = aclDomainForProfile(resolveProfile(facts.profileId));
  const matrix = domain ? ODOO_ACL_MATRIX.domains?.[domain] ?? null : null;
  const managerFact = matrix?.[SALES_MANAGER_ROLE] ?? null;
  const managerIndex = draft.roles.indexOf(manager);
  const hierarchyRoles = [manager, ...subordinates];
  for (const subordinate of subordinates) {
    for (const action of asArray(draft.actions)) {
      if (!isPlainObject(action) || !Array.isArray(action.allowedRoles)) continue;
      if (action.allowedRoles.includes(subordinate.id) && !action.allowedRoles.includes(manager.id)) {
        action.allowedRoles.push(manager.id);
        applied.roleEnforcement.push({kind: 'actionAllowedRoles', actionId: action.id ?? null, roleId: manager.id, reason: 'O-R3：manager 组蕴含 ' + subordinate.id + ' 组，补齐授权面'});
      }
    }
    for (const query of asArray(draft.queries)) {
      if (!isPlainObject(query) || !Array.isArray(query.allowedRoles)) continue;
      if (query.allowedRoles.includes(subordinate.id) && !query.allowedRoles.includes(manager.id)) {
        query.allowedRoles.push(manager.id);
        applied.roleEnforcement.push({kind: 'queryAllowedRoles', queryId: query.id ?? null, roleId: manager.id, reason: 'O-R3 授权面覆盖'});
      }
    }
    const rules = asArray(subordinate.recordRules);
    if (!rules.length) continue;
    const managerRules = asArray(manager.recordRules);
    for (const rule of rules) {
      const subordinateOps = asArray(rule.operations).filter(operation => DERIVED_OPS.includes(operation));
      if (rule.scope?.kind === 'allOf') {
        if (!subordinateOps.length) continue;
        const existing = managerRules.find(entry => entry?.entityId === rule.entityId && entry?.scope?.kind === 'allOf');
        if (existing && !sameCompositeScope(existing.scope, rule.scope)) {
          applied.skipped.push({kind: 'recordRule', code: 'DRAFT_COMPOSITE_SCOPE_INHERITANCE_CONFLICT',
            path: `/roles/${managerIndex}/recordRules/${managerRules.indexOf(existing)}`, objectId: manager.id,
            message: `角色 ${manager.id} 的实体 ${rule.entityId} 已有不同的 allOf，无法继承 ${subordinate.id} 的 ${subordinateOps.join(', ')} 操作。请明确经理和下属的共同组合范围，核对每个子句、根字段及 rowField 映射。`});
          continue;
        }
        const operations = DERIVED_OPS.filter(operation => subordinateOps.includes(operation) || asArray(existing?.operations).includes(operation));
        if (existing && operations.length === existing.operations.length) continue;
        if (existing) existing.operations = operations;
        else managerRules.push({entityId: rule.entityId, operations, scope: structuredClone(rule.scope)});
        applied.roleEnforcement.push({kind: 'recordRuleSuperset', entityId: rule.entityId, roleId: manager.id,
          operations, reason: 'O-R3：继承 ' + subordinate.id + ' 的 allOf 范围和已声明操作'});
        continue;
      }
      if (managerRules.some(existing => existing?.entityId === rule.entityId && existing?.scope?.kind === 'all')) continue;
      const covered = compositeOperations(hierarchyRoles, rule.entityId);
      if (covered.size) continue;
      const liveOps = managerFact ? DERIVED_OPS.filter(op => op === 'read' ? managerFact.read === true : op === 'create' ? managerFact.create === true : managerFact.write === true) : DERIVED_OPS;
      const operations = DERIVED_OPS.filter(operation => !covered.has(operation) && (subordinateOps.includes(operation) || liveOps.includes(operation)));
      if (!operations.length) continue;
      managerRules.push({entityId: rule.entityId, operations, scope: {kind: 'all'}});
      applied.roleEnforcement.push({kind: 'recordRuleSuperset', entityId: rule.entityId, roleId: manager.id, operations, reason: 'O-R3：manager all-scope 覆盖 ' + subordinate.id + ' 的独立规则；ops=live∪DSL（delete 不派生）'});
    }
    if (managerRules.length) manager.recordRules = managerRules;
  }
}

/**
 * 角色规范化 + required-role 覆盖 + 可执行组绑定（纯函数、确定性、不修改入参）。
 * @param {object} draft
 * @param {{profileId:string}} options
 * @returns {{schema:string, profileId:string, changed:boolean, draft:object,
 *   applied:{renamed:Array, groupsBound:Array, requiredRolesInjected:Array, roleEnforcement:Array, skipped:Array}}}
 */
export function canonicalizeDraftRoles(draft, {profileId, canonicalNarrative = false} = {}) {
  const profile = resolveProfile(profileId);
  const facts = profileManifestFacts(profile);
  const result = {
    schema: ROLE_CANON_VERSION,
    profileId: profile.profileId,
    changed: false,
    draft: JSON.parse(JSON.stringify(draft)),
    applied: {renamed: [], groupsBound: [], requiredRolesInjected: [], roleEnforcement: [], skipped: []},
  };
  if (profile.profileId === GENERAL_PROFILE_ID) {
    result.applied.skipped.push({kind: 'profile', reason: 'profile.general：应用未判定，不做角色规范化/组绑定'});
    return result;
  }
  const next = result.draft;
  if (!isPlainObject(next) || !asArray(next.roles).length) { result.applied.skipped.push({kind: 'draft', reason: 'draft 缺少 roles'}); return result; }
  canonicalizeRoleIds(next, result.applied);
  // required-role coverage：profile 已声明但 draft 未声明、且**业务原话/来源确实提及**该角色时，
  // 补业务角色 + query read 授权（不伪造组）。用户原话未提及的角色不注入（honesty：不为绑定而绑定）。
  const haystack = [text(next.inputText), ...asArray(next.sources).map(source => text(source?.text))].join('\n').toLowerCase();
  for (const boundRole of asArray(facts.boundRoles)) {
    const missing = !asArray(next.roles).some(role => role.id === boundRole.roleId);
    if (!missing) continue;
    const aliases = [...asArray(ROLE_ID_ALIASES[boundRole.roleId]), HUMAN_ROLE_NAMES[boundRole.roleId]].filter(alias => typeof alias === 'string' && alias.length);
    const mentioned = aliases.some(alias => haystack.includes(alias.toLowerCase()));
    if (!mentioned) {
      result.applied.skipped.push({kind: 'requiredRole', roleId: boundRole.roleId, reason: '用户原话/来源未提及该角色（不注入，避免为绑定而绑定）'});
      continue;
    }
    if (asArray(next.roles).some(role => matchCatalogRole(role) === boundRole.roleId)) {
      result.applied.skipped.push({kind: 'requiredRole', roleId: boundRole.roleId, reason: '已有多个角色映射到该 canonical role，保留各自声明'});
      continue;
    }
    ensureRole(next, boundRole.roleId, canonicalNarrative ? ENGLISH_ROLE_NAMES[boundRole.roleId] ?? boundRole.roleId : undefined);
    addRoleToQueries(next, boundRole.roleId, result.applied);
    result.applied.requiredRolesInjected.push({roleId: boundRole.roleId, reason: 'profile.boundRoles 已声明、用户原话提及但 draft 缺失；补业务角色并加入 query read 授权（组绑定由 catalog+profile 事实另行校验）'});
  }
  bindCatalogGroups(next, profile.profileId, facts, result.applied);
  enforceManagerHierarchy(next, facts, result.applied);
  result.changed = result.applied.renamed.length > 0 || result.applied.groupsBound.length > 0
    || result.applied.requiredRolesInjected.length > 0 || result.applied.roleEnforcement.length > 0;
  return result;
}

/** 报告统计：canonical 角色覆盖 + manager 可执行性。 */
export function summarizeDraftRoles(draft) {
  const roles = asArray(draft?.roles).map(role => ({id: role?.id ?? null, canonical: matchCatalogRole(role) ?? null,
    odooGroups: asArray(role?.odooGroups), recordRuleCount: asArray(role?.recordRules).length}));
  return {
    roles,
    roleCount: roles.length,
    canonicalCount: roles.filter(role => role.canonical === role.id).length,
    boundCount: roles.filter(role => role.odooGroups.length > 0).length,
    managerExecutable: roles.some(role => role.canonical === SALES_MANAGER_ROLE && role.odooGroups.includes(SALES_MANAGER_GROUP)),
  };
}


