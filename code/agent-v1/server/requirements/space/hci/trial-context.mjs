// space/hci/trial-context.mjs — T3：Odoo 试用上下文的服务端人员/身份表（persona context）。
//
// 目的：原型试用（prototype-trials.mjs）里一个「角色」只是 roleId；真实 Odoo 试用需要
// **可重复、可审计的模拟人员身份**（id / partnerId / companyIds / userType），以及「命令
// 输入字段 ← persona 身份」的显式绑定。本模块把这两件事固定为服务端注册表 +
// 不可变上下文文件，客户端永远不能上传 persona 数据。
//
// 边界（诚实性 / fail-closed）：
// - 人员表（ODOO_TRIAL_CASES）是服务端常量；install 只接受**已注册的 caseId**，传入的
//   caseManifest 若带 personas/inputBindings 一律忽略（不信任客户端数据）。
// - 上下文记录 {working:{revision,hash}, candidateId, specificationHash}；任何一方过期即
//   拒绝（TRIAL_CONTEXT_STALE / read 返回 null），不静默复用旧上下文。
// - 角色解析只消费**候选实际声明的角色**：先精确 id 命中，再走 drafting 角色规范化
//   （role canon：candidate 里常见的 role.sales/role.warehouse/role.customer 会映射到
//   role.sales_user/role.stock_user/role.portal_customer）。找不到/多义即 fail-closed：
//   省略该 persona 并记录 gap（绝不发明角色）。
// - 命令输入绑定（inputBindings）是声明式的：actionSelector 显式选择动作，inputFieldIds
//   显式命名输入字段，inputSemanticsAllowlist 按**整词**匹配 id/name（camelCase 拆分、
//   大小写不敏感），绝不按运行时名称猜测。v6 fixture 的 action.order.create 只声明
//   create.orderId/create.invoicePolicy/create.warehouseId，因此销售员绑定解析为零字段 →
//   install 记录 NO_DECLARED_INPUT gap（不失败），但 bindTrialCommandInput 对该 persona 的
//   create 命令 fail-closed（TRIAL_INPUT_BINDING_UNRESOLVED），不会静默创建「无归属」记录。
// - 本模块不执行命令、不写 world、不连接 Odoo、不保存任何凭据；执行侧仍由
//   simulator.executeRequirementAction（actor/recordRules 可选输入）完成。
//
// 存储：`<spaceDir>/trial-context.json`（writeJsonAtomic；临时文件 + rename）。
//
// 存储校验接缝（store-staleness seam）：
//   installOdooTrialContext(projectDir, args, options)
//     options.readSpace: () => spaceRecord | space
//       - 生产默认：() => readSpaceRecord(projectDir)（读真实 space.json）。
//       - 测试/演练可注入假 store（例如把 revision 换成 2）来验证「working 修订变化 →
//         上下文 hash 变化」，而无需真的跑两次空间写事务。
//     options.now: ISO 字符串，仅在不存在可复用上下文时作为 installedAt（测试确定性）。
//   readTrialContext 不读 store：它只把**调用方给出的** working/candidate 与已存上下文
//   逐字段比对（过期即 null），因此不会把旧上下文当成新版本。
import fs from 'node:fs';
import path from 'node:path';

import {nowIso, writeJsonAtomic} from '../../../store.mjs';
import {canonicalHash, HASH_TEXT} from '../../identity.mjs';
import {actorIdentityInfo} from '../../simulator.mjs';
import {isCanonicalRowAppend} from '../../target-row-selector.mjs';
import {buildCandidates} from '../materialize.mjs';
import {candidateSpecification} from '../projectors.mjs';
import {readSpaceRecord, spaceDir} from '../space-store.mjs';
import {matchCatalogRole} from '../drafting/draft-acl-injector.mjs';
import {workingIdentity} from './governance.mjs';
import {chooseWorkingCandidate} from './projection.mjs';

export const TRIAL_CONTEXT_SCHEMA = 'aisep-odoo-trial-context/1';
export const TRIAL_CONTEXT_FILE = 'trial-context.json';

const fail = (code, message, extra = {}) => Object.assign(new Error(message), {code, ...extra});
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const arrayOf = value => (Array.isArray(value) ? value : []);
const clone = value => structuredClone(value);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const isHash = value => typeof value === 'string' && HASH_TEXT.test(value);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// ---------------------------------------------------------------------------
// 1. 服务端人员表（唯一数据源；客户端不可上传）
// ---------------------------------------------------------------------------
function persona(personaId, label, roleIds, actor) {
  return {personaId, label, roleIds: [...roleIds], actor: {...actor}, simulated: true};
}

function inputBinding(binding) {
  return {
    id: binding.id,
    purpose: binding.purpose,
    actionSelector: {...binding.actionSelector},
    inputFieldIds: [...(binding.inputFieldIds ?? [])],
    inputSemanticsAllowlist: [...(binding.inputSemanticsAllowlist ?? [])],
    source: binding.source,
    required: binding.required === true,
  };
}

const SALES_STOCK_V1 = {
  caseId: 'odoo-sales-stock-v1',
  label: "Odoo sales and inventory; single-company, single-warehouse demo configuration",
  profileId: 'profile.sales',
  profileVersion: 'odoo-profile/1',
  manifestSchema: 'odoo-binding-manifest/1',
  odooVersion: '20.0.1.3',
  database: 'aisep',
  manifestHash: 'bf6e30413f6a9066296eb65c778d698e9eab03c6347c973fb61f7abdba46f769',
  deploymentAssumptions: ["Single company", "Single warehouse", "Basic stockable products (no lots or serial numbers)"],
  personas: [
    persona('demo-sales-a', "Salesperson A (simulated)", ['role.sales_user'],
      {id: 'demo-sales-a', partnerId: 'demo-partner-a', companyIds: ['demo-company-main'], userType: 'internal'}),
    persona('demo-sales-b', "Salesperson B (simulated)", ['role.sales_user'],
      {id: 'demo-sales-b', partnerId: 'demo-partner-b', companyIds: ['demo-company-main'], userType: 'internal'}),
    persona('demo-warehouse', "Warehouse administrator (simulated)", ['role.stock_user'],
      {id: 'demo-warehouse', partnerId: 'demo-partner-warehouse', companyIds: ['demo-company-main'], userType: 'internal'}),
    persona('demo-customer-a', "Portal customer A (simulated)", ['role.portal_customer'],
      {id: 'demo-customer-a', partnerId: 'demo-partner-a', companyIds: [], userType: 'portal'}),
    persona('demo-customer-b', "Portal customer B (simulated)", ['role.portal_customer'],
      {id: 'demo-customer-b', partnerId: 'demo-partner-b', companyIds: [], userType: 'portal'}),
    persona('demo-no-group', "Internal user without a business group (simulated)", ['role.no_group_internal'],
      {id: 'demo-no-group', partnerId: 'demo-partner-no-group', companyIds: ['demo-company-main'], userType: 'internal'}),
    persona('demo-manager-or', "Sales manager (simulated)", ['role.sales_user', 'role.sales_manager'],
      {id: 'demo-manager-or', partnerId: 'demo-partner-manager', companyIds: ['demo-company-main'], userType: 'internal'}),
  ],
  inputBindings: [
    inputBinding({
      id: 'binding.salesperson',
      purpose: "Bind the simulated salesperson identity as the order owner when creating an order; always override client-provided values.",
      actionSelector: {entityOdooModel: 'sale.order', effectKind: 'appendRecord'},
      inputFieldIds: [],
      inputSemanticsAllowlist: ['salesperson', 'salespersonId', 'owner', 'ownerId'],
      source: 'persona.actor.id',
      required: true,
    }),
    inputBinding({
      id: 'binding.partner',
      purpose: "If the create action declares a customer or partner input, bind the simulated persona partnerId using portal semantics.",
      actionSelector: {entityOdooModel: 'sale.order', effectKind: 'appendRecord'},
      inputFieldIds: [],
      inputSemanticsAllowlist: ['partner', 'partnerId', 'customer', 'customerId', 'client', 'clientId'],
      source: 'persona.actor.partnerId',
      required: false,
    }),
    inputBinding({
      id: 'binding.company',
      purpose: "If the create action declares a company input, bind the first companyId of the simulated persona for the single-company demo configuration.",
      actionSelector: {entityOdooModel: 'sale.order', effectKind: 'appendRecord'},
      inputFieldIds: [],
      inputSemanticsAllowlist: ['company', 'companyId'],
      source: 'persona.actor.companyIds[0]',
      required: false,
    }),
  ],
  // 系统管理的执行快照输入（库存 / 订单 / 单据）：服务端按**声明的行与列**从当前 world 解析，
  // 客户端只选择业务对象（订单 / 行 / 商品 / 交货单），不能手填库存快照，也不能篡改。
  stateBindings: [
    {id: 'state.product', purpose: "Product inventory snapshot (on hand / reserved / available / forecast)", entityOdooModel: 'product.product',
      keySemantics: ['productId'], columns: {
        onHand: ['onHand', 'on_hand', 'qtyOnHand', 'qty_on_hand'],
        reserved: ['reserved', 'qtyReserved'],
        available: ['available', 'qtyAvailable', 'availableQuantity'],
        forecast: ['forecast'],
      }},
    {id: 'state.order', purpose: "Order header snapshot (invoicing policy)", entityOdooModel: 'sale.order',
      keySemantics: ['orderId'], columns: {
        invoicePolicy: ['invoicePolicy'],
      }},
    {id: 'state.line', purpose: "Order line snapshot (demand / cumulative delivery / ordered quantity)", entityOdooModel: 'sale.order.line',
      keySemantics: ['lineId'], columns: {
        demand: {columns: ['quantity', 'demand'], inputLeaves: ['demand', 'quantity', 'orderedQuantity']},
        previousDelivered: {columns: ['delivered', 'deliveredQuantity'], inputLeaves: ['previousDelivered', 'delivered']},
        orderedQuantity: {columns: ['quantity', 'orderedQuantity'], inputLeaves: ['orderedQuantity']},
      }},
    {id: 'state.delivery', purpose: "Delivery snapshot (quantity reserved for this delivery)", entityOdooModel: 'stock.picking',
      keySemantics: ['deliveryId'], columns: {
        deliveryReserved: {columns: ['reservedQuantity', 'deliveryReserved'], inputLeaves: ['deliveryReserved']},
      }},
  ],
};

/** 冻结的已注册试用 case 表（keyed by caseId）。服务端唯一人员表；绝不接受客户端上传。 */
export const ODOO_TRIAL_CASES = deepFreeze({
  [SALES_STOCK_V1.caseId]: SALES_STOCK_V1,
});

// These are simulated people for the registered Galaxy case, not application
// accounts. Role IDs must resolve to declarations in the actual working model.
const GALAXY_ADMIN_ROLE = 'evolution.change-3307d5691b64eac93d2daddc.role.administrator';
const GALAXY_SENIOR_ROLE = 'evolution.change-3307d5691b64eac93d2daddc.role.seniorAdministrator';
const GALAXY_PHONE_INSPECTION_V1 = {
  caseId: 'galaxy-phone-inspection-v1',
  label: 'Galaxy used phone inspection',
  profileId: null,
  profileVersion: 'galaxy-prototype-personas/1',
  manifestSchema: 'aisep-trial-case/1',
  requiredRoleIds: ['role.intake', 'role.inspector', GALAXY_ADMIN_ROLE, GALAXY_SENIOR_ROLE],
  deploymentAssumptions: ['Simulated prototype identities; separate from delivered application accounts'],
  personas: [
    persona('galaxy-intake', 'Intake clerk', ['role.intake'], {id: 'prototype-galaxy-intake', userType: 'internal'}),
    persona('galaxy-inspector', 'Phone inspector', ['role.inspector'], {id: 'prototype-galaxy-inspector', userType: 'internal'}),
    persona('galaxy-administrator-a', 'Administrator A', [GALAXY_ADMIN_ROLE], {id: 'prototype-galaxy-administrator-a', userType: 'internal'}),
    persona('galaxy-administrator-b', 'Administrator B', [GALAXY_ADMIN_ROLE], {id: 'prototype-galaxy-administrator-b', userType: 'internal'}),
    persona('galaxy-senior-administrator', 'Senior administrator', [GALAXY_SENIOR_ROLE], {id: 'prototype-galaxy-senior-administrator', userType: 'internal'}),
    persona('galaxy-senior-reviewer', 'Senior reviewer', ['role.reviewer'], {id: 'prototype-galaxy-senior-reviewer', userType: 'internal'}),
  ],
  inputBindings: [],
  stateBindings: [],
};

// A separate authored initial-story recipe keeps later administrator policy out
// of the single-reviewer requirements version. These remain simulated identities.
const GALAXY_APPEARANCE_SINGLE_REVIEW_V1 = {
  ...GALAXY_PHONE_INSPECTION_V1,
  caseId: 'galaxy-appearance-single-review-v1',
  label: 'Galaxy iPhone appearance inspection; single human reviewer',
  requiredRoleIds: ['role.intake', 'role.inspector', 'role.reviewer'],
  personas: GALAXY_PHONE_INSPECTION_V1.personas.filter(entry =>
    ['galaxy-intake', 'galaxy-inspector', 'galaxy-senior-reviewer'].includes(entry.personaId)),
};

export const TRIAL_CASES = deepFreeze({...ODOO_TRIAL_CASES,
  [GALAXY_APPEARANCE_SINGLE_REVIEW_V1.caseId]: GALAXY_APPEARANCE_SINGLE_REVIEW_V1,
  [GALAXY_PHONE_INSPECTION_V1.caseId]: GALAXY_PHONE_INSPECTION_V1,
});

// ---------------------------------------------------------------------------
// 2. 角色解析（只消费候选声明的角色；role canon 仅做别名映射）
// ---------------------------------------------------------------------------
/**
 * 在候选角色里解析一个 required（catalog/canonical）角色 id。
 * 规则：先精确 id 命中；否则用 drafting 的 matchCatalogRole（与 finalize 角色规范化同一
 * 来源）把候选角色别名映射为 catalog role。多个候选角色映射到同一 role 视为多义 → fail-closed。
 */
function resolveDeclaredRole(requiredRoleId, candidateRoles) {
  const exact = candidateRoles.filter(role => role?.id === requiredRoleId);
  if (exact.length === 1) return {declaredRoleId: exact[0].id, matchedBy: 'declared-id'};
  if (exact.length > 1) return {ambiguous: true, declaredRoleIds: exact.map(role => role.id)};
  const aliased = candidateRoles.filter(role => isPlainObject(role) && matchCatalogRole(role) === requiredRoleId);
  if (aliased.length === 1) return {declaredRoleId: aliased[0].id, matchedBy: 'catalog-alias'};
  if (aliased.length > 1) return {ambiguous: true, declaredRoleIds: aliased.map(role => role.id)};
  return null;
}

/** 解析 personas；缺失角色 → 省略 + gap（绝不发明角色）。 */
function resolvePersonas(caseEntry, candidate) {
  const roles = arrayOf(candidate?.model?.roles);
  const personas = [];
  const gaps = [];
  for (const declared of caseEntry.personas) {
    const missingRoleIds = [];
    const declaredRoleIds = [];
    let ambiguous = false;
    for (const requiredRoleId of declared.roleIds) {
      const resolved = resolveDeclaredRole(requiredRoleId, roles);
      if (!resolved || resolved.ambiguous) {
        ambiguous ||= Boolean(resolved?.ambiguous);
        missingRoleIds.push(requiredRoleId);
        continue;
      }
      // 记录候选实际声明的角色 id（后续执行/记录范围只认这些 id）。
      declaredRoleIds.push(resolved.declaredRoleId);
    }
    if (missingRoleIds.length) {
      gaps.push({
        personaId: declared.personaId,
        reason: ambiguous ? 'ROLE_AMBIGUOUS' : 'ROLE_NOT_DECLARED',
        roleIds: missingRoleIds,
      });
      continue;
    }
    const actor = actorIdentityInfo(declared.actor);
    if (actor === null) {
      gaps.push({personaId: declared.personaId, reason: 'ACTOR_INVALID', roleIds: []});
      continue;
    }
    personas.push({
      personaId: declared.personaId,
      label: declared.label,
      roleIds: declaredRoleIds,
      actor,
      simulated: true,
    });
  }
  return {personas, gaps};
}

// ---------------------------------------------------------------------------
// 3. 输入绑定解析（声明式 selector + 整词语义匹配；不猜运行时名称）
// ---------------------------------------------------------------------------
/**
 * 把 id/name 拆成整词集合：非字母数字分隔 + camelCase 拆分 + 小写。
 * 例：'create.salespersonId' → ['create','salesperson','id']；'ownerless' → ['ownerless']。
 */
function tokensOf(value) {
  return String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function fieldTokens(field) {
  const tokens = new Set();
  for (const token of tokensOf(field?.id)) tokens.add(token);
  for (const token of tokensOf(field?.name)) tokens.add(token);
  return tokens;
}

/** allowlist 条目（整词拆开）是否整体出现在字段 id/name 的整词集合里。 */
function allowlistEntryMatchesField(entry, field) {
  const needle = tokensOf(entry);
  if (!needle.length) return false;
  const tokens = fieldTokens(field);
  return needle.every(token => tokens.has(token));
}

function entityOdooModelIndex(space) {
  const index = new Map();
  for (const entity of arrayOf(space?.base?.model?.entities)) {
    if (typeof entity?.odooModel === 'string' && entity.odooModel.length) index.set(entity.id, entity.odooModel);
  }
  return index;
}

function modelFieldIndex(model) {
  const index = new Map();
  for (const entity of arrayOf(model?.entities)) for (const field of arrayOf(entity.fields)) index.set(field.id, {entityId: entity.id, field});
  return index;
}

/** 声明动作里「追加一行 record」的效果（复用 simulator 的 canonical row append 判定）。 */
function appendRecordTargets(model, declaration) {
  const fields = modelFieldIndex(model);
  const targets = [];
  for (const effect of arrayOf(declaration?.effects)) {
    const target = fields.get(effect?.fieldId);
    const valueType = target?.field?.valueType;
    if (valueType?.kind !== 'list' || valueType?.elementType?.kind !== 'record') continue;
    if (!isPlainObject(effect?.value)) continue;
    let append = false;
    try {
      append = isCanonicalRowAppend({fieldId: effect.fieldId, value: effect.value});
    } catch {
      append = false;
    }
    if (!append) continue;
    targets.push({containerFieldId: effect.fieldId, elementType: valueType.elementType, entityId: target.entityId});
  }
  return targets;
}

/** actionSelector 匹配：显式给出的条件全部成立才 apply（未给出的条件不参与）。 */
function selectorMatches(selector, {action, entityOdooModel, hasAppendRecord}) {
  if (!isPlainObject(selector)) return false;
  const criteria = [];
  if (typeof selector.entityOdooModel === 'string' && selector.entityOdooModel.length) {
    criteria.push(entityOdooModel === selector.entityOdooModel);
  }
  if (Array.isArray(selector.anyOfActions) && selector.anyOfActions.length) {
    criteria.push(selector.anyOfActions.includes(action.id));
  }
  if (selector.effectKind !== undefined && selector.effectKind !== null) {
    if (selector.effectKind !== 'appendRecord') return false;
    criteria.push(hasAppendRecord);
  }
  return criteria.length > 0 && criteria.every(Boolean);
}

/**
 * 为一个声明动作解析一个 binding 的目标输入字段。
 * 目标 = (显式 inputFieldIds ∩ declaration.inputFields) ∪ (id/name 整词语义命中 allowlist 的输入)。
 * required binding 命中多个「不同语义」的输入 → TRIAL_BINDING_AMBIGUOUS（不静默挑一个）。
 */
function resolveActionInputFields(binding, declaration) {
  const explicitIds = new Set(arrayOf(binding.inputFieldIds));
  const matches = new Map();
  for (const field of arrayOf(declaration.inputFields)) {
    if (explicitIds.has(field.id)) {
      matches.set(field.id, {inputFieldId: field.id, matchedBy: 'explicit', allowlistTokens: []});
      continue;
    }
    const hits = arrayOf(binding.inputSemanticsAllowlist).filter(entry => allowlistEntryMatchesField(entry, field));
    if (hits.length) matches.set(field.id, {inputFieldId: field.id, matchedBy: 'semantic', allowlistTokens: hits});
  }
  const fields = [...matches.values()];
  // 不同语义（显式字段 or 不同 allowlist 词）同时命中才是歧义；同一词命中多个字段视为同语义。
  const distinctSemantics = new Set();
  let explicitCount = 0;
  for (const field of fields) {
    if (field.matchedBy === 'explicit') explicitCount += 1;
    else for (const token of field.allowlistTokens) distinctSemantics.add(token);
  }
  const ambiguous = fields.length > 1 && explicitCount + distinctSemantics.size > 1;
  return {fields, ambiguous};
}

function resolveRowTargets(binding, appendTargets) {
  const targets = [];
  for (const appendTarget of appendTargets) {
    for (const elementField of arrayOf(appendTarget.elementType?.fields)) {
      const hits = arrayOf(binding.inputSemanticsAllowlist)
        .filter(entry => allowlistEntryMatchesField(entry, {id: elementField.id, name: elementField.name ?? elementField.id}));
      if (!hits.length) continue;
      targets.push({containerFieldId: appendTarget.containerFieldId, elementFieldId: elementField.id, allowlistTokens: hits});
    }
  }
  return targets;
}

function resolveInputBinding(binding, {candidate, entityOdooModels}) {
  const comparisons = [];
  for (const action of arrayOf(candidate?.model?.actions)) {
    const entityOdooModel = entityOdooModels.get(action.entityId) ?? null;
    const appendTargets = appendRecordTargets(candidate.model, action);
    if (!selectorMatches(binding.actionSelector, {action, entityOdooModel, hasAppendRecord: appendTargets.length > 0})) continue;
    const {fields, ambiguous} = resolveActionInputFields(binding, action);
    if (ambiguous && binding.required) {
      throw fail('TRIAL_BINDING_AMBIGUOUS', `Trial input binding "${binding.id}" matches action ${action.id} in multiple input fields with different semantics; implicit selection is rejected.`, {
        diagnostics: [{code: 'TRIAL_BINDING_AMBIGUOUS', bindingId: binding.id, actionId: action.id,
          inputFieldIds: fields.map(field => field.inputFieldId)}],
      });
    }
    comparisons.push({action, appendTargets, fields, rowTargets: resolveRowTargets(binding, appendTargets)});
  }
  const resolvedInputFields = [];
  const rowTargets = [];
  let missingRequired = false;
  for (const comparison of comparisons) {
    for (const field of comparison.fields) {
      resolvedInputFields.push({
        actionId: comparison.action.id,
        entityId: comparison.action.entityId,
        inputFieldId: field.inputFieldId,
        matchedBy: field.matchedBy,
        ...(field.allowlistTokens.length ? {allowlistTokens: [...field.allowlistTokens]} : {}),
      });
    }
    for (const row of comparison.rowTargets) {
      rowTargets.push({actionId: comparison.action.id, containerFieldId: row.containerFieldId, elementFieldId: row.elementFieldId});
    }
    if (binding.required && !comparison.fields.length && !comparison.rowTargets.length) missingRequired = true;
  }
  const resolvedInputFieldIds = [...new Set(resolvedInputFields.map(entry => entry.inputFieldId))].sort(compareUnits);
  const status = resolvedInputFields.length ? 'resolved' : rowTargets.length ? 'resolved-row-target' : 'unresolved';
  const resolved = {
    id: binding.id,
    purpose: binding.purpose,
    source: binding.source,
    required: binding.required,
    actionSelector: clone(binding.actionSelector),
    inputFieldIds: [...arrayOf(binding.inputFieldIds)],
    inputSemanticsAllowlist: [...arrayOf(binding.inputSemanticsAllowlist)],
    applicableActionIds: comparisons.map(comparison => comparison.action.id).sort(compareUnits),
    resolvedInputFieldIds,
    resolvedInputFields,
    rowTargets,
    status,
  };
  let gap = null;
  if (binding.required) {
    if (!comparisons.length) gap = {bindingId: binding.id, reason: 'NO_APPLICABLE_ACTION'};
    else if (missingRequired) gap = {bindingId: binding.id, reason: 'NO_DECLARED_INPUT'};
  }
  return {resolved, gap};
}

/** 归一化词元：小写并去掉非字母数字（用于整词语义匹配）。 */
function tokenOf(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '');
}
function leafOf(field) {
  const id = String(field?.id ?? '');
  return tokenOf(id.split('.').at(-1) ?? id);
}
function listFieldsOf(entity) {
  return arrayOf(entity?.fields).filter(field => field?.valueType?.kind === 'list' && field.valueType.elementType?.kind === 'record');
}
function columnsOf(listField) {
  return arrayOf(listField?.valueType?.elementType?.fields);
}
function matchColumn(columns, allowlist) {
  const wanted = new Set(arrayOf(allowlist).map(tokenOf).filter(Boolean));
  const matches = columns.filter(column => wanted.has(tokenOf(column?.id)));
  return matches.length === 1 ? matches[0] : (matches.length > 1 ? null : undefined);
}

/**
 * 解析案例声明的**执行快照绑定**：每个绑定选择一个来源实体（按 odooModel 唯一绑定；商品在未绑定时
 * 按显式库存列形状唯一识别）、一个行列表字段、每类快照的列，以及用于定位行的业务键语义。
 * 任何歧义（多个实体 / 多列命中）都记录 gap，不猜。
 */
function resolveStateBindings(caseEntry, candidate, entityOdooModels) {
  const resolved = [];
  const gaps = [];
  const entities = arrayOf(candidate?.model?.entities);
  const resolveEntity = (odooModel) => {
    const byModel = entities.filter(entity => entityOdooModels.get(entity.id) === odooModel);
    if (byModel.length === 1) return byModel[0];
    if (byModel.length > 1) {
      // 多个实体映射到同一 Odoo 模型（例如退货实体也映射到 sale.order.line）：按**显式形状**
      // 与退货语义惩罚打分，只有唯一最高分才采用；并列即 fail-closed。
      const scored = byModel.map(entity => {
        const lists = listFieldsOf(entity);
        const columns = lists.length ? columnsOf(lists[0]) : [];
        const has = token => columns.some(column => tokenOf(column?.id) === token);
        let score = 0;
        if (odooModel === 'sale.order.line') score += (has('quantity') ? 1 : 0) + (has('orderid') ? 1 : 0) + (has('lineid') ? 1 : 0);
        if (odooModel === 'stock.picking') score += (has('deliveryid') ? 1 : 0) + (has('demand') ? 1 : 0) + (has('quantity') ? 1 : 0);
        if (odooModel === 'sale.order') score += (has('orderid') ? 1 : 0) + (has('state') ? 1 : 0);
        if (odooModel === 'product.product') score += (has('productid') ? 1 : 0) + (has('onhand') ? 1 : 0) + (has('available') ? 1 : 0);
        if (/return|退货/i.test(`${entity.id} ${entity.name ?? ''}`)) score -= 2;
        return {entity, score};
      });
      const max = Math.max(...scored.map(entry => entry.score));
      const winners = scored.filter(entry => entry.score === max);
      return winners.length === 1 ? winners[0].entity : null;
    }
    if (odooModel !== 'product.product') return null;
    // 商品未绑定 Odoo 模型时的显式形状回退：行列表同时含在手与可用列，且唯一。
    const shape = entities.filter(entity => listFieldsOf(entity).some(list => {
      const columns = columnsOf(list);
      const hits = [['onhand', 'on_hand', 'qtyonhand'], ['reserved', 'qtyreserved'], ['available', 'qtyavailable']]
        .filter(allowlist => allowlist.some(token => columns.some(column => tokenOf(column?.id) === token))).length;
      return hits >= 2;
    }));
    return shape.length === 1 ? shape[0] : null;
  };
  for (const binding of arrayOf(caseEntry?.stateBindings)) {
    const entity = resolveEntity(binding.entityOdooModel);
    if (!entity) { gaps.push({bindingId: binding.id, reason: 'STATE_ENTITY_UNRESOLVED', entityOdooModel: binding.entityOdooModel}); continue; }
    const lists = listFieldsOf(entity);
    if (lists.length !== 1) { gaps.push({bindingId: binding.id, reason: 'STATE_ROWS_AMBIGUOUS', entityId: entity.id}); continue; }
    const list = lists[0];
    const columns = columnsOf(list);
    const keyColumns = {};
    let keyOk = true;
    for (const semantic of arrayOf(binding.keySemantics)) {
      const token = tokenOf(semantic);
      const candidates = columns.filter(column => tokenOf(column?.id) === token || tokenOf(column?.id) === token.replace(/id$/, ''));
      if (candidates.length !== 1) { keyOk = false; gaps.push({bindingId: binding.id, reason: 'STATE_KEY_COLUMN_UNRESOLVED', semantic}); }
      else keyColumns[semantic] = candidates[0].id;
    }
    if (!keyOk) continue;
    const columnMap = {};
    for (const [semantic, spec] of Object.entries(binding.columns ?? {})) {
      const allowlist = Array.isArray(spec) ? spec : arrayOf(spec?.columns);
      const match = matchColumn(columns, allowlist);
      if (match === undefined) continue; // 该模型没有这一列：允许（快照输入可能不存在）
      if (match === null) { gaps.push({bindingId: binding.id, reason: 'STATE_COLUMN_AMBIGUOUS', semantic}); continue; }
      const inputLeaves = Array.isArray(spec) ? [semantic, match.id] : [...new Set([...(spec?.inputLeaves ?? [semantic, match.id])])];
      columnMap[semantic] = {columnId: match.id, inputLeaves: inputLeaves.map(tokenOf)};
    }
    if (!Object.keys(columnMap).length) { gaps.push({bindingId: binding.id, reason: 'STATE_COLUMNS_MISSING'}); continue; }
    // 创建这批行的动作不能读取“尚不存在”的行快照：从适用动作里排除。
    const excludeActionIds = arrayOf(candidate?.model?.actions)
      .filter(action => action.entityId === entity.id && appendRecordTargets(candidate.model, action).some(target => target.containerFieldId === list.id))
      .map(action => action.id);
    resolved.push({
      id: binding.id,
      purpose: binding.purpose,
      entityId: entity.id,
      containerFieldId: list.id,
      excludeActionIds,
      keySemantics: [...arrayOf(binding.keySemantics)],
      keyColumns,
      sourceColumns: columnMap,
      status: 'resolved',
    });
  }
  return {stateBindings: resolved, stateGaps: gaps};
}

/**
 * 命令执行前把**系统管理的快照输入**从当前 world 解析进 input：
 * - 只对声明了对应快照输入的动作生效；客户端提供的快照值一律被覆盖；
 * - 业务键（订单/行/商品/交货单 id）由客户端选择，服务端按该键在 world 行里唯一定位；
 * - 行不存在 / 键缺失 / 多行命中 → TRIAL_STATE_INPUT_UNRESOLVED（fail-closed，不猜）。
 */
function stateInputTargets(stateBinding, declaration) {
  if (arrayOf(stateBinding.excludeActionIds).includes(declaration.id)) return [];
  const columns = stateBinding.sourceColumns ?? {};
  return arrayOf(declaration.inputFields).flatMap(field => {
    const leaf = leafOf(field);
    const semantic = Object.keys(columns).find(key => arrayOf(columns[key]?.inputLeaves).includes(leaf));
    return semantic ? [{inputFieldId: field.id, semantic, columnId: columns[semantic].columnId}] : [];
  });
}

export function describeTrialStateInputs({context, declaration}) {
  return arrayOf(context?.stateBindings).flatMap(stateBinding => stateInputTargets(stateBinding, declaration)
    .map(target => ({bindingId: stateBinding.id, inputFieldId: target.inputFieldId,
      source: `state:${stateBinding.containerFieldId}.${target.columnId}`})));
}

function bindStateInputs({context, declaration, input, world}) {
  const bindings = [];
  if (!isPlainObject(world)) return {input, bindings};
  const next = {...input};
  for (const stateBinding of arrayOf(context.stateBindings)) {
    const targets = stateInputTargets(stateBinding, declaration);
    if (!targets.length) continue;
    const keyField = arrayOf(declaration.inputFields).find(field => arrayOf(stateBinding.keySemantics)
      .some(semantic => tokenOf(semantic) === leafOf(field) || tokenOf(semantic).replace(/id$/, '') === leafOf(field)));
    const keyValue = keyField ? next[keyField.id] : undefined;
    if (!keyField || isEmptyValue(keyValue)) {
      throw fail('TRIAL_STATE_INPUT_UNRESOLVED', `Action ${declaration.id} with "${stateBinding.purpose}" has no locatable business key (${arrayOf(stateBinding.keySemantics).join(' / ')}).`, {
        diagnostics: [{code: 'TRIAL_STATE_INPUT_UNRESOLVED', bindingId: stateBinding.id, actionId: declaration.id, reason: 'KEY_INPUT_MISSING'}],
      });
    }
    const rows = arrayOf(world[stateBinding.containerFieldId]).filter(isPlainObject);
    const keyColumn = stateBinding.keyColumns?.[stateBinding.keySemantics[0]];
    const matches = rows.filter(row => String(row?.[keyColumn] ?? '') === String(keyValue));
    if (matches.length !== 1) {
      throw fail('TRIAL_STATE_INPUT_UNRESOLVED', `Action ${declaration.id} with "${stateBinding.purpose}" in ${stateBinding.containerFieldId} cannot uniquely locate ${keyColumn}=${String(keyValue)} (matched ${matches.length} rows).`, {
        diagnostics: [{code: 'TRIAL_STATE_INPUT_UNRESOLVED', bindingId: stateBinding.id, actionId: declaration.id, reason: 'ROW_NOT_UNIQUE', matchCount: matches.length}],
      });
    }
    const row = matches[0];
    for (const target of targets) {
      const value = row[target.columnId];
      if (value === undefined || value === null) {
        throw fail('TRIAL_STATE_INPUT_UNRESOLVED', `Action ${declaration.id} input ${target.inputFieldId} cannot be resolved from current state column ${target.columnId}.`, {
          diagnostics: [{code: 'TRIAL_STATE_INPUT_UNRESOLVED', bindingId: stateBinding.id, actionId: declaration.id, reason: 'VALUE_MISSING', columnId: target.columnId}],
        });
      }
      next[target.inputFieldId] = value;
      bindings.push({bindingId: stateBinding.id, inputFieldId: target.inputFieldId,
        source: `state:${stateBinding.containerFieldId}.${target.columnId}`, value});
    }
  }
  return {input: next, bindings};
}

function candidateActionSummaries(candidate, entityOdooModels) {
  return arrayOf(candidate?.model?.actions).map(action => ({
    id: action.id,
    entityId: action.entityId,
    entityOdooModel: entityOdooModels.get(action.entityId) ?? null,
    allowedRoles: [...arrayOf(action.allowedRoles)].sort(compareUnits),
    inputFieldIds: arrayOf(action.inputFields).map(field => field.id),
    inputFields: arrayOf(action.inputFields).map(field => ({id: field.id, name: field.name ?? null, type: field.valueType?.kind ?? null})),
  })).sort((left, right) => compareUnits(left.id, right.id) || compareUnits(left.entityId, right.entityId));
}

// ---------------------------------------------------------------------------
// 4. case manifest / working / candidate 身份校验
// ---------------------------------------------------------------------------
function caseManifestSubset(caseEntry) {
  return {
    caseId: caseEntry.caseId,
    label: caseEntry.label,
    profileId: caseEntry.profileId,
    profileVersion: caseEntry.profileVersion,
    manifestSchema: caseEntry.manifestSchema,
    odooVersion: caseEntry.odooVersion ?? null,
    database: caseEntry.database ?? null,
    manifestHash: caseEntry.manifestHash ?? null,
    deploymentAssumptions: [...arrayOf(caseEntry.deploymentAssumptions)],
    ...(caseEntry.requiredRoleIds ? {requiredRoleIds: [...caseEntry.requiredRoleIds]} : {}),
    personas: caseEntry.personas.map(entry => ({
      personaId: entry.personaId, label: entry.label, roleIds: [...entry.roleIds], actor: {...entry.actor}, simulated: entry.simulated === true,
    })),
    inputBindings: caseEntry.inputBindings.map(entry => ({
      id: entry.id,
      purpose: entry.purpose,
      actionSelector: {...entry.actionSelector},
      inputFieldIds: [...entry.inputFieldIds],
      inputSemanticsAllowlist: [...entry.inputSemanticsAllowlist],
      source: entry.source,
      required: entry.required === true,
    })),
  };
}

function normalizeWorkingTarget(working) {
  if (!isPlainObject(working)) return null;
  if (Number.isSafeInteger(working.revision) && typeof working.hash === 'string' && working.hash.length) {
    return {revision: working.revision, hash: working.hash};
  }
  if (Number.isSafeInteger(working.workingRevision) && typeof working.workingHash === 'string' && working.workingHash.length) {
    return {revision: working.workingRevision, hash: working.workingHash};
  }
  // 也接受调用方直接传 workingIdentity 之外的完整 space（best-effort）。
  if (typeof working.schema === 'string' && working.base) {
    try {
      const identity = workingIdentity(working);
      return {revision: identity.revision, hash: identity.hash};
    } catch {
      return null;
    }
  }
  return null;
}

function specHashOf(candidate) {
  if (!isPlainObject(candidate)) return null;
  try {
    return candidateSpecification(candidate)?.specIdentity?.specHash ?? candidate.specHash ?? null;
  } catch {
    return typeof candidate.specHash === 'string' && isHash(candidate.specHash) ? candidate.specHash : null;
  }
}

function candidateModelHashOf(candidate) {
  return typeof candidate?.modelHash === 'string' && isHash(candidate.modelHash) ? candidate.modelHash : null;
}

function contextHash(context) {
  const {hash: _hash, ...rest} = context;
  return canonicalHash(rest);
}

function contextFile(projectDir) {
  return path.join(spaceDir(projectDir), TRIAL_CONTEXT_FILE);
}

function readContextFile(projectDir) {
  let raw;
  try {
    raw = fs.readFileSync(contextFile(projectDir), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isValidStoredContext(context) {
  if (!isPlainObject(context) || context.schema !== TRIAL_CONTEXT_SCHEMA) return false;
  if (!isHash(context.hash)) return false;
  if (typeof context.caseId !== 'string' || !context.caseId.length) return false;
  if (!isHash(context.caseManifestHash)) return false;
  if (!isPlainObject(context.working) || !Number.isSafeInteger(context.working.revision) || !isHash(context.working.hash)) return false;
  if (typeof context.candidateId !== 'string' || !context.candidateId.length) return false;
  if (!isHash(context.specificationHash)) return false;
  if (!Array.isArray(context.personas) || !Array.isArray(context.gaps)) return false;
  if (!Array.isArray(context.inputBindings) || !Array.isArray(context.candidateActions)) return false;
  if (typeof context.installedAt !== 'string' || !context.installedAt.length) return false;
  return contextHash(context) === context.hash;
}

function sameContextIdentity(left, right) {
  return left?.schema === right?.schema
    && left?.caseId === right?.caseId
    && left?.caseManifestHash === right?.caseManifestHash
    && left?.candidateId === right?.candidateId
    && left?.specificationHash === right?.specificationHash
    && left?.working?.revision === right?.working?.revision
    && left?.working?.hash === right?.working?.hash;
}

function stale(message, diagnostics = []) {
  return fail('TRIAL_CONTEXT_STALE', message, {diagnostics});
}

// ---------------------------------------------------------------------------
// 5. 安装 / 读取
// ---------------------------------------------------------------------------
/**
 * 安装（或幂等复用）Odoo 试用上下文。
 *
 * 校验链：
 *   1. caseManifest.caseId 必须已注册（否则 TRIAL_CONTEXT_CASE_UNKNOWN）；客户端附带的
 *      personas/inputBindings 一律忽略，只读取服务端 ODOO_TRIAL_CASES。
 *   2. 从 store（可注入）读当前 space：working.revision/hash 必须等于 workingIdentity(space)
 *      （否则 TRIAL_CONTEXT_STALE）。
 *   3. 重新 buildCandidates + chooseWorkingCandidate：候选 id / modelHash / specIdentity.specHash
 *      必须与传入 candidate 一致（否则 TRIAL_CONTEXT_STALE）——不信任传入的候选内容。
 *   4. personas/bindings 在**重算出的候选**上解析；required 绑定无法解析只记 gap，不失败。
 *   5. 原子写 trial-context.json；同一身份再次 install 返回同一 hash（保留 installedAt）。
 *
 * @param {string} projectDir
 * @param {{working: object, candidate: object, caseManifest: {caseId: string}|object}} args
 * @param {{readSpace?: () => ({space: object, revision?: number}|object|null), now?: string}} [options]
 *   readSpace 是存储校验接缝（见文件头注释）；生产默认读真实 space.json。
 * @returns {object} 已安装的 trial context（schema=TRIAL_CONTEXT_SCHEMA）
 */
export function installOdooTrialContext(projectDir, {working, candidate, caseManifest} = {}, options = {}) {
  if (typeof projectDir !== 'string' || !projectDir.length) throw new TypeError('installOdooTrialContext requires a project directory');
  const caseId = typeof caseManifest === 'string' ? caseManifest : caseManifest?.caseId;
  const caseEntry = typeof caseId === 'string' ? TRIAL_CASES[caseId] ?? null : null;
  if (!caseEntry) {
    throw fail('TRIAL_CONTEXT_CASE_UNKNOWN', `Unregistered trial case: ${String(caseId)}`, {caseId: caseId ?? null,
      registeredCaseIds: Object.keys(TRIAL_CASES)});
  }
  if (options.readSpace !== undefined && typeof options.readSpace !== 'function') {
    throw new TypeError('installOdooTrialContext options.readSpace must be a function returning a space record');
  }
  const readSpace = options.readSpace ?? (() => readSpaceRecord(projectDir));
  const record = readSpace();
  const space = isPlainObject(record?.space) ? record.space : (isPlainObject(record) && typeof record.schema === 'string' ? record : null);
  if (!space) throw stale("No verifiable requirements space is available; the trial context cannot be installed.", [{code: 'SPACE_MISSING'}]);
  // store record 的 revision 与 space.revision 在真实 store 中恒等；注入假 store 时以记录级
  // revision 为准，便于测试只改记录不深改 space（semantic hash 不含 revision，故 hash 不变）。
  const storeRevision = Number.isSafeInteger(record?.revision) ? record.revision : space.revision;
  const expectedWorking = {revision: storeRevision, hash: workingIdentity(space).hash};
  const targetWorking = normalizeWorkingTarget(working);
  if (!targetWorking || targetWorking.revision !== expectedWorking.revision || targetWorking.hash !== expectedWorking.hash) {
    throw stale("The working revision or semantic hash does not match the current space; the trial context is stale.", [{
      code: 'WORKING_MISMATCH',
      expected: {revision: expectedWorking.revision, hash: expectedWorking.hash},
      actual: targetWorking ?? null,
    }]);
  }
  const domain = buildCandidates(space);
  const expectedCandidate = chooseWorkingCandidate(domain, space);
  if (!expectedCandidate || expectedCandidate.valid === false) {
    throw stale("The current space cannot materialize a working candidate; the trial context cannot be installed.", [{code: 'NO_WORKING_CANDIDATE'}]);
  }
  const expectedSpecHash = specHashOf(expectedCandidate);
  const givenSpecHash = specHashOf(candidate);
  const givenModelHash = candidateModelHashOf(candidate);
  const expectedModelHash = candidateModelHashOf(expectedCandidate);
  const modelHashMismatch = Boolean(givenModelHash && expectedModelHash && givenModelHash !== expectedModelHash);
  if (candidate?.id !== expectedCandidate.id || !expectedSpecHash || !givenSpecHash || givenSpecHash !== expectedSpecHash || modelHashMismatch) {
    throw stale("The candidate does not match the working candidate recomputed from the current space; the trial context is stale.", [{
      code: 'CANDIDATE_MISMATCH',
      expected: {candidateId: expectedCandidate.id, specificationHash: expectedSpecHash, modelHash: expectedModelHash},
      actual: {candidateId: candidate?.id ?? null, specificationHash: givenSpecHash, modelHash: givenModelHash},
    }]);
  }

  const declaredRoleIds = new Set(arrayOf(expectedCandidate.model?.roles).map(role => role.id));
  const missingRoleIds = arrayOf(caseEntry.requiredRoleIds).filter(id => !declaredRoleIds.has(id));
  if (missingRoleIds.length) {
    throw fail('TRIAL_CONTEXT_CASE_MISMATCH', 'The working model does not declare the roles required by this trial case.',
      {status: 409, caseId, missingRoleIds});
  }

  const entityOdooModels = entityOdooModelIndex(space);
  const {personas, gaps: personaGaps} = resolvePersonas(caseEntry, expectedCandidate);
  const inputBindings = [];
  const bindingGaps = [];
  for (const binding of caseEntry.inputBindings) {
    const {resolved, gap} = resolveInputBinding(binding, {candidate: expectedCandidate, entityOdooModels});
    inputBindings.push(resolved);
    if (gap) bindingGaps.push(gap);
  }
  const {stateBindings, stateGaps} = resolveStateBindings(caseEntry, expectedCandidate, entityOdooModels);

  const installedAt = options.now === undefined
    ? nowIso()
    : (typeof options.now === 'string' && options.now.length ? options.now : nowIso());
  const context = {
    schema: TRIAL_CONTEXT_SCHEMA,
    caseId: caseEntry.caseId,
    caseManifestHash: canonicalHash(caseManifestSubset(caseEntry)),
    working: {revision: expectedWorking.revision, hash: expectedWorking.hash},
    candidateId: expectedCandidate.id,
    specificationHash: expectedSpecHash,
    personas,
    gaps: [...personaGaps, ...bindingGaps, ...stateGaps],
    inputBindings,
    stateBindings,
    candidateActions: candidateActionSummaries(expectedCandidate, entityOdooModels),
    installedAt: null,
  };
  const existing = readContextFile(projectDir);
  if (isValidStoredContext(existing) && sameContextIdentity(existing, context)) context.installedAt = existing.installedAt;
  else context.installedAt = installedAt;
  context.hash = contextHash(context);
  if (isValidStoredContext(existing) && existing.hash === context.hash) return existing;
  fs.mkdirSync(spaceDir(projectDir), {recursive: true});
  writeJsonAtomic(contextFile(projectDir), context);
  return context;
}

// Preserve the original installer export for Odoo callers and stored schemas.
export const installTrialContext = installOdooTrialContext;

/**
 * 读取已安装上下文；只有与**调用方给出的** working/candidate 完全一致才返回，否则 null
 * （过期上下文绝不静默接受；文件缺失/损坏/自校验失败同样返回 null）。
 *
 * @param {string} projectDir
 * @param {{working: object, candidate: object}} args
 * @returns {object|null}
 */
export function readTrialContext(projectDir, {working, candidate} = {}) {
  if (typeof projectDir !== 'string' || !projectDir.length) return null;
  const stored = readContextFile(projectDir);
  if (!isValidStoredContext(stored)) return null;
  const targetWorking = normalizeWorkingTarget(working);
  if (!targetWorking) return null;
  const candidateId = candidate?.id;
  const specificationHash = specHashOf(candidate);
  if (typeof candidateId !== 'string' || !specificationHash) return null;
  if (stored.working.revision !== targetWorking.revision || stored.working.hash !== targetWorking.hash) return null;
  if (stored.candidateId !== candidateId || stored.specificationHash !== specificationHash) return null;
  return stored;
}

// ---------------------------------------------------------------------------
// 6. persona / 命令输入绑定
// ---------------------------------------------------------------------------
/**
 * 从上下文的**服务端人员表**取 persona（未知返回 null）。绝不接受调用方提供的 actor 数据。
 * @returns {{personaId: string, label: string, roleIds: string[], actor: object, simulated: true}|null}
 */
export function resolveTrialPersona(context, personaId) {
  if (!isPlainObject(context) || !Array.isArray(context.personas)) return null;
  if (typeof personaId !== 'string' || !personaId.length) return null;
  return context.personas.find(persona => persona?.personaId === personaId) ?? null;
}

function personaSourceValue(actor, source) {
  switch (source) {
    case 'persona.actor.id': return actor?.id ?? null;
    case 'persona.actor.partnerId': return actor?.partnerId ?? null;
    case 'persona.actor.companyIds[0]': return arrayOf(actor?.companyIds)[0] ?? null;
    default:
      throw fail('TRIAL_BINDING_SOURCE_UNKNOWN', `Unknown trial input binding source: ${String(source)}`, {source: source ?? null});
  }
}

function isEmptyValue(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.length === 0);
}

/**
 * 把 persona 身份绑定进一条命令的 input。
 *
 * - declaration 必须属于上下文的候选动作集（id + entityId 都匹配），否则
 *   TRIAL_BINDING_ACTION_UNKNOWN。
 * - persona 按 personaId 从上下文服务端表重新解析（传入对象里的 actor 字段被忽略），
 *   未知 persona → TRIAL_BINDING_PERSONA_UNKNOWN。
 * - 对每个 applicable binding：用可信 persona 值**覆盖** input 中的目标字段（客户端
 *   提供的同名字段一律不可信）；required binding 无已解析输入且无声明行目标 →
 *   TRIAL_INPUT_BINDING_UNRESOLVED（fail-closed）。
 * - 不修改调用方对象；返回 {input, bindings}。
 *
 * @param {{context: object, persona: object|string, declaration: object, input?: object}} args
 * @returns {{input: object, bindings: Array<{bindingId: string, inputFieldId: string, source: string, value: string}>}}
 */
export function bindTrialCommandInput({context, persona, declaration, input, world = null} = {}) {
  if (!isPlainObject(context) || context.schema !== TRIAL_CONTEXT_SCHEMA || !Array.isArray(context.candidateActions)) {
    throw fail('TRIAL_CONTEXT_INVALID', "bindTrialCommandInput requires an installed trial context.");
  }
  if (!isPlainObject(declaration) || typeof declaration.id !== 'string' || typeof declaration.entityId !== 'string') {
    throw fail('TRIAL_BINDING_ACTION_UNKNOWN', "A trial command must declare an action ID and an entity ID.", {declarationId: declaration?.id ?? null});
  }
  const action = context.candidateActions.find(entry => entry.id === declaration.id);
  if (!action || action.entityId !== declaration.entityId) {
    throw fail('TRIAL_BINDING_ACTION_UNKNOWN', `Action is outside this trial context: ${declaration.id} (entity ${declaration.entityId}).`, {
      declarationId: declaration.id, entityId: declaration.entityId,
    });
  }
  const personaId = typeof persona === 'string' ? persona : persona?.personaId;
  const trustedPersona = resolveTrialPersona(context, personaId);
  if (!trustedPersona) {
    throw fail('TRIAL_BINDING_PERSONA_UNKNOWN', `Persona is not in the server trial registry: ${String(personaId)}`, {personaId: personaId ?? null});
  }
  if (input !== undefined && input !== null && !isPlainObject(input)) {
    throw fail('TRIAL_BINDING_INPUT_INVALID', "Trial command input must be a JSON object.");
  }
  const boundInput = input === undefined || input === null ? {} : clone(input);
  const bindings = [];
  for (const binding of arrayOf(context.inputBindings)) {
    if (!arrayOf(binding.applicableActionIds).includes(action.id)) continue;
    const inputFields = arrayOf(binding.resolvedInputFields).filter(entry => entry.actionId === action.id);
    const rowTargets = arrayOf(binding.rowTargets).filter(entry => entry.actionId === action.id);
    if (!inputFields.length) {
      if (binding.required && !rowTargets.length) {
        throw fail('TRIAL_INPUT_BINDING_UNRESOLVED', `Persona "${trustedPersona.personaId}" requires input binding "${binding.id}", which cannot record ownership in action ${action.id}.`, {
          diagnostics: [{code: 'TRIAL_INPUT_BINDING_UNRESOLVED', bindingId: binding.id, personaId: trustedPersona.personaId,
            actionId: action.id, reason: 'NO_DECLARED_INPUT', required: true}],
        });
      }
      continue;
    }
    const value = personaSourceValue(trustedPersona.actor, binding.source);
    if (isEmptyValue(value)) {
      if (binding.required) {
        throw fail('TRIAL_INPUT_BINDING_UNRESOLVED', `Persona "${trustedPersona.personaId}" lacks the identity value required by binding "${binding.id}".`, {
          diagnostics: [{code: 'TRIAL_INPUT_BINDING_UNRESOLVED', bindingId: binding.id, personaId: trustedPersona.personaId,
            actionId: action.id, reason: 'SOURCE_VALUE_MISSING', source: binding.source, required: true}],
        });
      }
      continue;
    }
    for (const field of inputFields) {
      boundInput[field.inputFieldId] = value;
      bindings.push({bindingId: binding.id, inputFieldId: field.inputFieldId, source: binding.source, value});
    }
  }
  // 系统管理的执行快照输入：从当前 world 按声明的行键 / 列解析；客户端值一律被覆盖。
  const stateResult = bindStateInputs({context, declaration: {id: action.id, entityId: action.entityId, inputFields: arrayOf(action.inputFields)}, input: boundInput, world});
  return {input: stateResult.input, bindings: [...bindings, ...stateResult.bindings]};
}
