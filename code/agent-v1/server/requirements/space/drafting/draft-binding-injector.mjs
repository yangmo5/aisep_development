// space/drafting/draft-binding-injector.mjs — P5-1（task-40）profile → 真实 Odoo 绑定的确定性注入器。
//
// 背景（task-37 E2E §8 GAP-GLOBAL-1 / task-36 生成报告 §8 未决 9）：
//   p4 生成管线已把 profile 固定事实注入提示词，但合成业务原话没有“请声明 Odoo 绑定”，
//   模型按提示词规则省略了 role.odooGroups / entity.odooModel / presentation.odoo，
//   导致 28/28 生成 draft 无 Odoo 绑定、E2E 语义对照只能停在需求空间模型层。
//
// P5 决策：绑定不做“让模型猜”，而是在 schema→compile→gate 通过后，**由本模块从 pinned
// manifest 的真实事实确定性注入**：
//   - 只使用 templates/odoo-profiles.mjs#profileManifestFacts（profile registry 从 pinned
//     odoo-binding-manifest/1 过滤出的事实；manifestHash 固定、可审计），本文件不出现任何
//     硬编码 Odoo xmlid/模型字面量；
//   - 映射必须**可判定**：draft 实体/角色与 profile 的 entityTemplates/roleBindings 通过
//     稳定词表一一对应；多个候选、无命中、已被模型绑定、或重复组时一律跳过并在 applied.skipped 记账；
//   - 未知 profile fail-closed（PROFILE_UNKNOWN）；profile.general 不注入；
//   - 注入只是 v4.1 契约内的声明（V1 静态 manifest 一致性 + V2 编译/投影），不得声称 live
//     Odoo 已执行（V3 NOT EXECUTED / V4 未运行）；调用方必须在注入后重新跑
//     validateDraft → compileDraft → validateCompiledSpace，失败则整段回退（不交付半注入草稿）。
//
// 确定性：同一 draft + 同 profile 输出逐字节一致；不联网、不读 live Odoo、不读 held-out。
import {
  GENERAL_PROFILE_ID,
  profileManifestFacts,
  resolveProfile,
} from '../templates/odoo-profiles.mjs';
import {PINNED_ODOO_MANIFEST, resolveOdooManifest} from './odoo-binding-manifest.mjs';

export const BINDING_INJECTOR_VERSION = 'draft-binding-injector/1';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');
const norm = value => text(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
const segs = value => text(value).toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean);

// 业务词表（不是 Odoo 事实）：把生成 draft 的实体/角色业务命名映射到 profile 声明的
// entityTemplates/roleBindings 键。只用于“可判定映射”，命中后绑定值仍全部来自 pinned manifest。
const ENTITY_ALIASES = Object.freeze({
  'sale.order': Object.freeze(['salesorder', 'saleorder', '销售订单', '订单', '销售记录', '销售单据', '销售单']),
  'sale.order.line': Object.freeze(['salesorderline', 'orderline', '订单行', '订单明细', '行项目']),
  'stock.picking': Object.freeze(['delivery', 'deliveries', 'picking', 'pickings', 'shipment', 'receipt', 'receipts', 'transfer', 'transfers', '交货', '交货单', '发货单', '收货单', '收货', '调拨', '拣货', '出入库']),
  'product.product': Object.freeze(['product', 'products', '产品', '商品', '物料']),
  'res.partner': Object.freeze(['partner', 'partners', 'contact', 'contacts', '联系人', '客户档案']),
});
const ROLE_ALIASES = Object.freeze({
  'role.sales_user': Object.freeze(['sales', 'salesperson', 'sales_user', 'salesman', '销售员', '销售用户', '销售', '业务员']),
  'role.stock_user': Object.freeze(['stock_user', 'warehouse', 'warehouse_keeper', 'stockkeeper', 'stock', 'inventory', '仓库管理员', '仓库', '库管', '库存管理员']),
  'role.no_group_internal': Object.freeze(['no_group_internal', 'internal_user', 'internal', 'no_group', '没有业务组的内部用户', '内部用户']),
  'role.system_admin': Object.freeze(['system_admin', 'admin', 'administrator', '系统管理员', '管理员']),
  'role.portal_customer': Object.freeze(['portal_customer', 'portal', 'customer', '门户客户', '客户', '门户']),
  'role.sales_manager': Object.freeze(['sales_manager', '销售经理']),
  'role.account_user': Object.freeze(['account_user', 'accountant', '会计', '会计用户']),
  'role.project_user': Object.freeze(['project_user', '项目用户']),
  'role.survey_user': Object.freeze(['survey_user', '调查用户']),
  'role.hr_officer': Object.freeze(['hr_officer', '人事专员', '人事']),
});
/** 业务角色别名表（供 P5-5 ACL 注入器复用；只映射角色语义，不含任何 Odoo xmlid）。 */
export const ROLE_ID_ALIASES = ROLE_ALIASES;

const PRESENTATION_CLASSES = Object.freeze(['menus', 'actions', 'views', 'reports']);
const PRESENTATION_CLASS_LIMIT = 16;
const PRESENTATION_TOTAL_LIMIT = 48;
const MAX_BOUND_ENTITIES = 4;
const MAX_BOUND_ROLES = 4;

const fail = (code, message, extra = {}) => {
  const error = new Error(code + ': ' + message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

function bestAliasScore(value, aliases) {
  let best = 0;
  const tokens = new Set([norm(value), ...segs(value)]);
  for (const alias of aliases) {
    if (!alias) continue;
    const normalized = norm(alias);
    if (!normalized) continue;
    if (tokens.has(normalized)) best = Math.max(best, normalized.length + 2);
    else if (/[\u4e00-\u9fff]/.test(alias) && text(value).includes(alias)) best = Math.max(best, alias.length);
  }
  return best;
}

function entityAliasesFor(boundModel) {
  return [
    boundModel.entityId,
    ...segs(boundModel.entityId),
    ...(ENTITY_ALIASES[boundModel.odooModel] ?? []),
  ];
}

// P5-11（task-51）：draft 实体未命中 profile entityTemplates 别名时的**形状推断**：
// 只看 draft 自己声明的字段形状/实体名，映射到 profile.odooModels ∩ pinned manifest 的**真实模型**，
// 不引入 profile registry 之外的 Odoo 事实。仅在别名匹配完全失败时作为低分候选，且同模型多实体并列时不注入。
const SHAPE_OWNER_FIELDS = Object.freeze(['owner', 'salesperson', 'sales_rep', 'user', 'user_id', '负责人', '归属', '销售员', '创建人', '录入人']);
function shapeModelCandidates(entity, profile) {
  const manifestModels = new Set(PINNED_ODOO_MANIFEST.models);
  const allowed = new Set(asArray(profile.odooModels).filter(model => manifestModels.has(model)));
  const tokens = norm([entity.id, text(entity.name)].join(' '));
  const rowFields = new Set();
  for (const field of asArray(entity.fields)) {
    if (!isPlainObject(field) || field.type !== 'list') continue;
    for (const elementField of asArray(field.element?.fields)) rowFields.add(norm(elementField?.id));
  }
  const out = [];
  const hasToken = (...keys) => keys.some(key => tokens.includes(norm(key)));
  const hasRow = (...keys) => keys.some(key => rowFields.has(norm(key)));
  if (profile.profileId === 'profile.sales') {
    const lineish = tokens.includes('行') || hasRow('lineno', 'lineid', 'line_no');
    if (lineish && (hasRow('orderid', 'orderno', 'order_id') || hasRow('quantity'))) out.push('sale.order.line');
    if (!out.length && (tokens.includes('退货') || tokens.includes('return') || hasRow('returnid'))) out.push('stock.picking');
    if (!out.length && hasRow('orderid', 'orderno') && hasRow('quantity', 'status', 'state')) out.push('sale.order');
  } else if (profile.profileId === 'profile.inventory') {
    // 只从 profile 声明且 pinned manifest 真实存在的模型里挑（profile.inventory 的快照未声明
    // product.product，因此可用量/批次/盘点形态回退到 manifest 内最接近的 stock.quant）。
    const pick = (...models) => models.find(model => allowed.has(model) && manifestModels.has(model));
    const availability = hasRow('sku', 'onhand', 'reserved', 'atp', 'available', 'qtyavailable') || tokens.includes('可用量') || tokens.includes('sku') || tokens.includes('在手');
    // task-70 泛化：批号/批次追踪/结存/余量/库存台账等库存记录形态都属 stock.quant（不猜具体 xmlid 之外的事实）。
    const lotish = tokens.includes('批次') || tokens.includes('批号') || tokens.includes('台账') || tokens.includes('盘点')
      || tokens.includes('追踪') || tokens.includes('结存') || tokens.includes('余量') || tokens.includes('库存')
      || hasRow('lotcode', 'lot', 'quant', 'batch', 'received', 'delivered', 'remaining', 'onhand', 'sku');
    const model = availability ? pick('product.product', 'stock.quant') : lotish ? pick('stock.quant', 'stock.picking') : null;
    if (model) out.push(model);
  }
  return out.filter(model => allowed.has(model) && manifestModels.has(model));
}

function boundEntityCandidates(draft, facts, profile) {
  const entities = asArray(draft?.entities).filter(entity => isPlainObject(entity) && typeof entity.id === 'string');
  const entityScores = [];
  for (const entity of entities) {
    if (typeof entity.odooModel === 'string' && entity.odooModel.length) continue; // 已绑定：不覆盖模型声明
    const value = [entity.id, text(entity.name)].join(' ');
    let aliasScore = 0;
    for (const boundModel of facts.boundModels) {
      const score = bestAliasScore(value, entityAliasesFor(boundModel));
      if (score > 0) { aliasScore += 1; entityScores.push({entityId: entity.id, odooModel: boundModel.odooModel, score}); }
    }
    if (aliasScore === 0) {
      // 形状推断：仅在别名完全不匹配时使用；低分（1）保证不会覆盖任何别名匹配。
      for (const model of shapeModelCandidates(entity, profile)) entityScores.push({entityId: entity.id, odooModel: model, score: 1, source: 'shape-inference'});
    }
  }
  // 实体侧唯一最高分；模型侧唯一最高分；两侧都唯一才绑定。
  const byEntity = new Map();
  for (const item of entityScores) {
    const current = byEntity.get(item.entityId);
    if (!current || item.score > current.score) byEntity.set(item.entityId, {...item, tied: false});
    else if (item.score === current.score) byEntity.set(item.entityId, {...current, tied: true});
  }
  const byModel = new Map();
  for (const item of entityScores) {
    const current = byModel.get(item.odooModel);
    if (!current || item.score > current.score) byModel.set(item.odooModel, {...item, tied: false});
    else if (item.score === current.score && item.entityId !== current.entityId) byModel.set(item.odooModel, {...current, tied: true});
  }
  const applied = [];
  for (const item of byEntity.values()) {
    if (item.tied) continue;
    const winner = byModel.get(item.odooModel);
    if (!winner || winner.tied || winner.entityId !== item.entityId) continue;
    applied.push({entityId: item.entityId, odooModel: item.odooModel, score: item.score});
  }
  return applied;
}

function boundRoleCandidates(draft, facts) {
  const roles = asArray(draft?.roles).filter(role => isPlainObject(role) && typeof role.id === 'string');
  const scores = [];
  for (const role of roles) {
    if (asArray(role.odooGroups).length) continue; // 已有组：不覆盖模型声明
    const value = [role.id, text(role.name)].join(' ');
    const exactBoundRole = facts.boundRoles.find(boundRole => boundRole.roleId === role.id);
    if (exactBoundRole) {
      scores.push({roleId: role.id, targetRoleId: exactBoundRole.roleId, score: 100000 + role.id.length});
      continue;
    }
    // 已知 canonical role id 只允许 profile facts 的 exact role 绑定。这样 profile 未声明
    // manager 组时，role.sales_manager 不会被“sales”通用别名误绑成 salesman。
    if (Object.hasOwn(ROLE_ALIASES, role.id)) continue;
    const managerSemantic = /manager|经理/i.test(value);
    const candidateRoles = managerSemantic
      ? facts.boundRoles.filter(boundRole => /manager|经理/i.test(boundRole.roleId) || (ROLE_ALIASES[boundRole.roleId] ?? []).some(alias => /manager|经理/i.test(alias)))
      : facts.boundRoles;
    // 非 canonical 的经理语义只允许匹配 manager fact。profile 未声明 manager 时保持 fail-closed。
    for (const boundRole of candidateRoles) {
      const aliases = [boundRole.roleId, ...segs(boundRole.roleId), ...(ROLE_ALIASES[boundRole.roleId] ?? [])];
      const score = bestAliasScore(value, aliases);
      if (score > 0) scores.push({roleId: role.id, targetRoleId: boundRole.roleId, score});
    }
  }
  const byRole = new Map();
  for (const item of scores) {
    const current = byRole.get(item.roleId);
    if (!current || item.score > current.score) byRole.set(item.roleId, {...item, tied: false});
    else if (item.score === current.score) byRole.set(item.roleId, {...current, tied: true});
  }
  const byTarget = new Map();
  for (const item of scores) {
    const current = byTarget.get(item.targetRoleId);
    if (!current || item.score > current.score) byTarget.set(item.targetRoleId, {...item, tied: false});
    else if (item.score === current.score && item.roleId !== current.roleId) byTarget.set(item.targetRoleId, {...current, tied: true});
  }
  const applied = [];
  for (const item of byRole.values()) {
    if (item.tied) continue;
    const winner = byTarget.get(item.targetRoleId);
    if (!winner || winner.tied || winner.roleId !== item.roleId) continue;
    applied.push(item);
  }
  return applied;
}

function modelMatches(facts, odooModel) {
  return PRESENTATION_CLASSES.reduce((out, kind) => {
    out[kind] = asArray(facts.presentation[kind]).filter(entry => entry.model === odooModel);
    return out;
  }, {});
}

function buildPresentation(draft, facts, entityBindings, claimedIds) {
  const odoo = isPlainObject(draft?.presentation?.odoo) ? structuredClone(draft.presentation.odoo) : {};
  const existingRefs = new Map(PRESENTATION_CLASSES.map(kind => [kind, new Set(asArray(odoo[kind]).map(entry => entry?.ref).filter(Boolean))]));
  let total = PRESENTATION_CLASSES.reduce((sum, kind) => sum + asArray(odoo[kind]).length, 0);
  const added = {menus: 0, actions: 0, views: 0, reports: 0};
  const nextId = kind => {
    const prefix = 'presentation.' + kind.replace(/s$/, '') + '.auto';
    let index = 1;
    let candidate = prefix + index;
    while (claimedIds.has(candidate)) { index += 1; candidate = prefix + index; }
    claimedIds.add(candidate);
    return candidate;
  };
  for (const binding of entityBindings) {
    const matches = modelMatches(facts, binding.odooModel);
    for (const kind of PRESENTATION_CLASSES) {
      if (!Array.isArray(odoo[kind])) odoo[kind] = [];
      const items = odoo[kind];
      for (const entry of matches[kind]) {
        if (items.length >= PRESENTATION_CLASS_LIMIT || total >= PRESENTATION_TOTAL_LIMIT) break;
        if (existingRefs.get(kind).has(entry.ref)) continue;
        let item = null;
        if (kind === 'menus') {
          item = {id: nextId(kind), ref: entry.ref, entityId: binding.entityId};
          if (typeof entry.boundActionRef === 'string' && entry.boundActionRef === entry.windowActionRef) item.actionRef = entry.boundActionRef;
        } else if (kind === 'actions') {
          item = {id: nextId(kind), ref: entry.ref, entityId: binding.entityId};
        } else if (kind === 'views') {
          item = {id: nextId(kind), ref: entry.ref, entityId: binding.entityId, type: entry.type, primary: true};
        } else {
          item = {id: nextId(kind), ref: entry.ref, entityId: binding.entityId, format: entry.format};
        }
        items.push(item);
        existingRefs.get(kind).add(entry.ref);
        total += 1;
        added[kind] += 1;
      }
    }
  }
  return {odoo, added, total};
}

/**
 * 把 profile 的 pinned-manifest 绑定确定性注入 draft。
 * @param {object} draft 已经过 schema 校验的 draft（函数本身不校验，调用方必须重跑门禁）
 * @param {{profileId:string}} options
 * @returns {{schema:string, profileId:string, changed:boolean, draft:object, applied:object, manifestHash:string|null, skipped:Array}}
 */
export function injectProfileBindings(draft, {profileId} = {}) {
  const profile = resolveProfile(profileId);
  if (!isPlainObject(draft)) throw fail('DRAFT_BINDING_INVALID', 'draft 必须是对象');
  const next = structuredClone(draft);
  if (profile.profileId === GENERAL_PROFILE_ID) {
    return {
      schema: BINDING_INJECTOR_VERSION,
      profileId: profile.profileId,
      changed: false,
      draft: next,
      applied: {entities: [], roles: [], presentation: {menus: 0, actions: 0, views: 0, reports: 0}},
      manifestHash: null,
      skipped: [{kind: 'profile', reason: 'profile.general：应用未判定，不注入任何 Odoo 绑定'}],
    };
  }
  const facts = profileManifestFacts(profile);
  const manifestHash = facts.manifest?.manifestHash ?? null;
  if (!facts.bound) {
    return {
      schema: BINDING_INJECTOR_VERSION,
      profileId: profile.profileId,
      changed: false,
      draft: next,
      applied: {entities: [], roles: [], presentation: {menus: 0, actions: 0, views: 0, reports: 0}},
      manifestHash,
      skipped: [{kind: 'profile', reason: profile.profileId + ' 的模型/组/presentation 均未收录于 pinned manifest；按 fail-closed 省略，不伪造'}],
    };
  }
  const skipped = [];
  const entityBindings = [];
  for (const item of boundEntityCandidates(next, facts, profile)) {
    if (entityBindings.length >= MAX_BOUND_ENTITIES) { skipped.push({kind: 'entity', entityId: item.entityId, reason: '超出注入上限'}); continue; }
    if (entityBindings.some(binding => binding.odooModel === item.odooModel)) { skipped.push({kind: 'entity', entityId: item.entityId, reason: '模型 ' + item.odooModel + ' 已绑定到其它实体'}); continue; }
    entityBindings.push(item);
  }
  const roleBindings = [];
  const boundGroups = new Set(asArray(next.roles).flatMap(role => asArray(role?.odooGroups)));
  for (const item of boundRoleCandidates(next, facts)) {
    if (roleBindings.length >= MAX_BOUND_ROLES) { skipped.push({kind: 'role', roleId: item.roleId, reason: '超出注入上限'}); continue; }
    const boundRole = facts.boundRoles.find(role => role.roleId === item.targetRoleId);
    if (!boundRole) continue;
    if (boundRole.odooGroups.some(group => boundGroups.has(group))) {
      skipped.push({kind: 'role', roleId: item.roleId, reason: 'profile 组已绑定其他角色，保留已有绑定'});
      continue;
    }
    for (const group of boundRole.odooGroups) boundGroups.add(group);
    roleBindings.push({roleId: item.roleId, targetRoleId: item.targetRoleId, boundRole});
  }
  const entityById = new Map(asArray(next.entities).filter(isPlainObject).map(entity => [entity.id, entity]));
  for (const binding of entityBindings) {
    const entity = entityById.get(binding.entityId);
    if (!entity) continue;
    entity.odooModel = binding.odooModel;
  }
  const roleById = new Map(asArray(next.roles).filter(isPlainObject).map(role => [role.id, role]));
  for (const binding of roleBindings) {
    const role = roleById.get(binding.roleId);
    if (!role) continue;
    role.odooGroups = [...binding.boundRole.odooGroups];
    if (binding.boundRole.userType) role.userType = binding.boundRole.userType;
    if (binding.boundRole.privilege) role.privilege = binding.boundRole.privilege;
  }
  const claimedIds = new Set();
  const claim = value => { if (typeof value === 'string' && value.length) claimedIds.add(value); };
  for (const entity of asArray(next.entities)) if (isPlainObject(entity)) claim(entity.id);
  for (const role of asArray(next.roles)) if (isPlainObject(role)) claim(role.id);
  // presentation 绑定：除本次新绑定的实体外，也覆盖 draft 已自行声明且 liveness/presentation 事实匹配的实体
  // （否则“模型已声明 odooModel、只缺 presentation”的 draft 永远补不上 presentation 契约）。
  const presentationBindings = [];
  const seenPresentationModels = new Set();
  for (const binding of entityBindings) {
    if (seenPresentationModels.has(binding.odooModel)) continue;
    presentationBindings.push({entityId: binding.entityId, odooModel: binding.odooModel});
    seenPresentationModels.add(binding.odooModel);
  }
  for (const entity of asArray(next.entities)) {
    if (!isPlainObject(entity) || typeof entity.odooModel !== 'string' || !entity.odooModel.length) continue;
    if (seenPresentationModels.has(entity.odooModel)) continue;
    const matches = modelMatches(facts, entity.odooModel);
    if (!Object.values(matches).some(list => list.length > 0)) continue;
    presentationBindings.push({entityId: entity.id, odooModel: entity.odooModel});
    seenPresentationModels.add(entity.odooModel);
  }
  const {odoo: presentation, added, total} = buildPresentation(next, facts, presentationBindings, claimedIds);
  if (total > 0) {
    if (!isPlainObject(next.presentation)) next.presentation = {};
    next.presentation.odoo = presentation;
  }
  // changed 只看**新增**项（已有 presentation 不算变更）；否则重复注入会误报 changed=true，
  // 影响 DSL-3 generation.bindingSource（model-declared vs injected）判定。
  const addedPresentation = Object.values(added).some(count => count > 0);
  const changed = entityBindings.length > 0 || roleBindings.length > 0 || addedPresentation;
  if (!entityBindings.length) skipped.push({kind: 'entities', reason: 'draft 实体未与 profile.boundModels 形成唯一可判定映射'});
  if (!roleBindings.length) skipped.push({kind: 'roles', reason: 'draft 角色未与 profile.boundRoles 形成唯一可判定映射（或已有组）'});
  if (!addedPresentation) skipped.push({kind: 'presentation', reason: '无匹配模型的 manifest 菜单/动作/视图/报表事实，或已有同 ref'});
  return {
    schema: BINDING_INJECTOR_VERSION,
    profileId: profile.profileId,
    changed,
    draft: next,
    applied: {
      entities: entityBindings.map(item => ({entityId: item.entityId, odooModel: item.odooModel})),
      roles: roleBindings.map(item => ({roleId: item.roleId, targetRoleId: item.targetRoleId, odooGroups: [...item.boundRole.odooGroups], userType: item.boundRole.userType ?? null})),
      presentation: added,
    },
    manifestHash,
    skipped,
  };
}

/**
 * 统计并校验一份 draft 的 Odoo 绑定（供生成报告/verify 使用；不修改 draft）。
 * 只按 pinned manifest 判定引用是否存在：unknownRefs 非空即 fail-closed 证据。
 */
export function summarizeDraftBindings(draft, {manifest = PINNED_ODOO_MANIFEST, manifestIndex = null} = {}) {
  const resolved = manifestIndex ?? (() => {
    const outcome = resolveOdooManifest(manifest);
    return outcome.ok ? outcome.index : null;
  })();
  const index = resolved ?? {models: new Set(), groups: new Map(), menus: new Map(), actions: new Map(), views: new Map(), reports: new Map()};
  const entityModels = [];
  for (const entity of asArray(draft?.entities)) {
    if (isPlainObject(entity) && typeof entity.odooModel === 'string') entityModels.push({entityId: entity.id, odooModel: entity.odooModel});
  }
  const roleGroups = [];
  for (const role of asArray(draft?.roles)) {
    if (isPlainObject(role) && asArray(role.odooGroups).length) roleGroups.push({roleId: role.id, odooGroups: [...role.odooGroups], userType: role.userType ?? null});
  }
  const presentation = {};
  const unknownRefs = [];
  const indexFor = {menus: index.menus, actions: index.actions, views: index.views, reports: index.reports};
  for (const kind of PRESENTATION_CLASSES) {
    presentation[kind] = asArray(draft?.presentation?.odoo?.[kind]).map(entry => {
      const ref = text(entry?.ref);
      const known = Boolean(ref) && indexFor[kind].has(ref);
      if (!known) unknownRefs.push({kind, ref});
      return {ref};
    });
  }
  for (const {odooModel} of entityModels) if (!index.models.has(odooModel)) unknownRefs.push({kind: 'models', ref: odooModel});
  for (const {odooGroups} of roleGroups) for (const xmlid of odooGroups) if (!index.groups.has(xmlid)) unknownRefs.push({kind: 'groups', ref: xmlid});
  const counts = {
    entities: entityModels.length,
    roles: roleGroups.length,
    menus: presentation.menus.length,
    actions: presentation.actions.length,
    views: presentation.views.length,
    reports: presentation.reports.length,
  };
  counts.total = counts.entities + counts.roles + counts.menus + counts.actions + counts.views + counts.reports;
  return {bound: counts.total > 0, counts, entityModels, roleGroups, presentation, unknownRefs, manifestHash: manifest?.manifestHash ?? null, odooVersion: manifest?.odooVersion ?? null, database: manifest?.database ?? null};
}


