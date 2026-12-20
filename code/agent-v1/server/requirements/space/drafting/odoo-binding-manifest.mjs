// space/drafting/odoo-binding-manifest.mjs — v4 Odoo 绑定 manifest 的**固定只读 fixture**。
//
// 设计依据：docs/requirements-compilation/v4-role-presentation-oracle.md（task-1）与
//   experiments/studio-2026-11-21/v4-oracle.json；事实对齐 task-1 只读导出
//   undefined/temp/aisep-v4-oracle/odoo-oracle-dump.json（Odoo 20.0.1.3 / database=aisep）与
//   live Odoo 20 只读核对（reviewer M1）。
//
// 事实来源与保真边界（M1 修复后）：
// - groups[].allImplied = Odoo all_implied_ids 的传递闭包（含 fixture 未收录的组；闭包在未收录组处自然
//   截断，因为其自身 implied 不在 fixture 内）；groups[].name/privilege 为 dump 实值，仅展示、不参与校验。
// - menus[].parent/groups 取 dump 菜单子树；stock 链为 Inventory → Operations(stock.menu_stock_warehouse_mgmt)
//   → Transfers(stock.menu_stock_transfers) → Receipts(stock.in_picking, groups=stock user+manager)。
// - actions 只保留校验消费的 {xmlid, kind, model|target}；dump.actions 只导出 act_window，未消费的
//   viewMode/primaryViews 不收录（避免无消费的漂移元数据）；wrapper 的 target 由 oracle F8 的 server action
//   语义确定（唯一非 dump 直接导出的 consumed 事实）。
// - views/reports 取 dump 实值（type/model/mode/reportType/groups）；reports 额外记录 Print 绑定事实
//   bindingModel/bindingType（dump binding_model_id/binding_type），未绑定的报表 action 会被 presentation 校验 fail-closed。
//   oracle 5.4 的 access 样本不收录：
//   无稳定 xmlid 且 v4.0 ACL 由草稿命令/查询推导，不由 manifest 授权。
// - 升级 Odoo/模块时必须重新导出 dump、重算 manifestHash；不联网、不读 live Odoo。
//
// 约定：
// - validateDraft 默认使用 PINNED_ODOO_MANIFEST；显式传 odooManifest:null 表示“manifest 不可用”，
//   带引用的草稿 fail-closed（DRAFT_ODOO_MANIFEST_UNAVAILABLE）。
// - manifest 必须有合法 manifestHash 且与内容一致，缺失/篡改均拒绝（M2）。
// - install-draft 不联网、不读 live Odoo。
import {canonicalHash} from '../../identity.mjs';

export const ODOO_MANIFEST_SCHEMA = 'odoo-binding-manifest/1';

/** Odoo xmlid：<module>.<name>，模块名/名称均为小写字母/数字/下划线。 */
export const ODOO_XMLID_PATTERN = /^[a-z0-9_]+\.[a-z0-9_]+$/;

export const ODOO_ACTION_KINDS = Object.freeze(['window', 'report', 'wrapper']);
export const ODOO_VIEW_MODES = Object.freeze(['primary', 'extension']);
export const ODOO_REPORT_TYPES = Object.freeze(['qweb-pdf', 'qweb-html', 'qweb-text']);

const MANIFEST_KEYS = Object.freeze(['schema', 'odooVersion', 'database', 'manifestHash', 'models', 'groups', 'access', 'menus', 'actions', 'views', 'reports']);

const RAW_MANIFEST = {
 "schema": "odoo-binding-manifest/1",
 "odooVersion": "20.0.1.3",
 "database": "aisep",
 "models": [
  "sale.order",
  "sale.order.line",
  "stock.picking",
  "stock.quant",
  "product.product",
  "res.partner"
 ],
 "groups": [
  {
   "xmlid": "base.group_everyone",
   "name": "Role / Everyone",
   "privilege": null,
   "allImplied": [
    "base.group_everyone"
   ]
  },
  {
   "xmlid": "base.group_user",
   "name": "Role / User",
   "privilege": null,
   "allImplied": [
    "base.group_everyone",
    "base.group_multi_currency",
    "base.group_no_one",
    "base.group_user",
    "product.group_product_variant",
    "project.group_project_milestone",
    "project.group_project_recurring_tasks",
    "project.group_project_task_dependencies",
    "stock.group_production_lot"
   ]
  },
  {
   "xmlid": "base.group_portal",
   "name": "Role / Portal",
   "privilege": null,
   "allImplied": [
    "base.group_everyone",
    "base.group_portal",
    "project.group_project_milestone",
    "stock.group_production_lot"
   ]
  },
  {
   "xmlid": "base.group_public",
   "name": "Role / Public",
   "privilege": null,
   "allImplied": [
    "base.group_everyone",
    "base.group_public"
   ]
  },
  {
   "xmlid": "sales_team.group_sale_salesman",
   "name": "User: Own Documents Only",
   "privilege": "Sales",
   "allImplied": [
    "base.group_everyone",
    "base.group_multi_currency",
    "base.group_no_one",
    "base.group_user",
    "base.group_user_regular",
    "product.group_product_variant",
    "project.group_project_milestone",
    "project.group_project_recurring_tasks",
    "project.group_project_task_dependencies",
    "sales_team.group_sale_salesman",
    "stock.group_production_lot"
   ]
  },
  {
   "xmlid": "sales_team.group_sale_salesman_all_leads",
   "name": "User: All Documents",
   "privilege": "Sales",
   "allImplied": [
    "base.group_everyone",
    "base.group_multi_currency",
    "base.group_no_one",
    "base.group_user",
    "base.group_user_regular",
    "product.group_product_variant",
    "project.group_project_milestone",
    "project.group_project_recurring_tasks",
    "project.group_project_task_dependencies",
    "sales_team.group_sale_salesman",
    "sales_team.group_sale_salesman_all_leads",
    "stock.group_production_lot"
   ]
  },
  {
   "xmlid": "sales_team.group_sale_manager",
   "name": "Administrator",
   "privilege": "Sales",
   "allImplied": [
    "base.group_everyone",
    "base.group_multi_currency",
    "base.group_no_one",
    "base.group_user",
    "base.group_user_regular",
    "mail.group_mail_canned_response_admin",
    "product.group_product_variant",
    "project.group_project_milestone",
    "project.group_project_recurring_tasks",
    "project.group_project_task_dependencies",
    "sales_team.group_sale_manager",
    "sales_team.group_sale_salesman",
    "sales_team.group_sale_salesman_all_leads",
    "stock.group_production_lot"
   ]
  },
  {
   "xmlid": "stock.group_stock_user",
   "name": "User",
   "privilege": "Inventory",
   "allImplied": [
    "base.group_everyone",
    "base.group_multi_currency",
    "base.group_no_one",
    "base.group_user",
    "base.group_user_regular",
    "product.group_product_variant",
    "project.group_project_milestone",
    "project.group_project_recurring_tasks",
    "project.group_project_task_dependencies",
    "stock.group_production_lot",
    "stock.group_stock_user"
   ]
  },
  {
   "xmlid": "stock.group_stock_manager",
   "name": "Administrator",
   "privilege": "Inventory",
   "allImplied": [
    "base.group_everyone",
    "base.group_multi_currency",
    "base.group_no_one",
    "base.group_user",
    "base.group_user_regular",
    "product.group_product_variant",
    "project.group_project_milestone",
    "project.group_project_recurring_tasks",
    "project.group_project_task_dependencies",
    "stock.group_production_lot",
    "stock.group_stock_manager",
    "stock.group_stock_user"
   ]
  },
  {
   "xmlid": "sale.group_proforma_sales",
   "name": "Pro Forma Invoices",
   "privilege": null,
   "allImplied": [
    "sale.group_proforma_sales"
   ]
  },
  {
   "xmlid": "stock.group_tracking_lot",
   "name": "Manage Packages",
   "privilege": null,
   "allImplied": [
    "stock.group_tracking_lot"
   ]
  }
 ],
 "menus": [
  {
   "xmlid": "sale.sale_menu_root",
   "parent": null,
   "groups": [],
   "action": null
  },
  {
   "xmlid": "sale.sale_order_menu",
   "parent": "sale.sale_menu_root",
   "groups": [],
   "action": null
  },
  {
   "xmlid": "sale.menu_sale_quotations",
   "parent": "sale.sale_order_menu",
   "groups": [
    "sales_team.group_sale_salesman"
   ],
   "action": {
    "ref": "sale.action_quotations_with_onboarding",
    "kind": "window"
   }
  },
  {
   "xmlid": "stock.menu_stock_root",
   "parent": null,
   "groups": [
    "stock.group_stock_user",
    "stock.group_stock_manager"
   ],
   "action": null
  },
  {
   "xmlid": "stock.menu_stock_warehouse_mgmt",
   "parent": "stock.menu_stock_root",
   "groups": [],
   "action": null
  },
  {
   "xmlid": "stock.menu_stock_transfers",
   "parent": "stock.menu_stock_warehouse_mgmt",
   "groups": [],
   "action": null
  },
  {
   "xmlid": "stock.in_picking",
   "parent": "stock.menu_stock_transfers",
   "groups": [
    "stock.group_stock_user",
    "stock.group_stock_manager"
   ],
   "action": {
    "ref": "stock.method_action_picking_tree_incoming",
    "kind": "wrapper"
   }
  }
 ],
 "actions": [
  {
   "xmlid": "sale.action_quotations_with_onboarding",
   "kind": "window",
   "model": "sale.order"
  },
  {
   "xmlid": "sale.action_orders",
   "kind": "window",
   "model": "sale.order"
  },
  {
   "xmlid": "sale.action_orders_salesteams",
   "kind": "window",
   "model": "sale.order"
  },
  {
   "xmlid": "stock.action_picking_tree_incoming",
   "kind": "window",
   "model": "stock.picking"
  },
  {
   "xmlid": "stock.method_action_picking_tree_incoming",
   "kind": "wrapper",
   "target": "stock.action_picking_tree_incoming"
  }
 ],
 "views": [
  {
   "xmlid": "sale.view_quotation_tree_with_onboarding",
   "type": "list",
   "model": "sale.order",
   "mode": "primary"
  },
  {
   "xmlid": "sale.view_order_form",
   "type": "form",
   "model": "sale.order",
   "mode": "primary"
  },
  {
   "xmlid": "stock.view_picking_form",
   "type": "form",
   "model": "stock.picking",
   "mode": "primary"
  },
  {
   "xmlid": "sale_stock.view_order_form_inherit_sale_stock",
   "type": "form",
   "model": "sale.order",
   "mode": "extension"
  }
 ],
 "reports": [
  {
   "xmlid": "sale.action_report_saleorder",
   "model": "sale.order",
   "reportType": "qweb-pdf",
   "groups": [],
   "bindingModel": null,
   "bindingType": "report"
  },
  {
   "xmlid": "sale.action_report_pro_forma_invoice",
   "model": "sale.order",
   "reportType": "qweb-pdf",
   "groups": [
    "sale.group_proforma_sales"
   ],
   "bindingModel": "sale.order",
   "bindingType": "report"
  },
  {
   "xmlid": "sale_pdf_quote_builder.action_report_saleorder_raw",
   "model": "sale.order",
   "reportType": "qweb-pdf",
   "groups": [],
   "bindingModel": "sale.order",
   "bindingType": "report"
  },
  {
   "xmlid": "stock.action_report_delivery",
   "model": "stock.picking",
   "reportType": "qweb-pdf",
   "groups": [],
   "bindingModel": "stock.picking",
   "bindingType": "report"
  },
  {
   "xmlid": "stock.action_report_picking_packages",
   "model": "stock.picking",
   "reportType": "qweb-pdf",
   "groups": [
    "stock.group_tracking_lot"
   ],
   "bindingModel": "stock.picking",
   "bindingType": "report"
  }
 ]
};

/** manifest 的哈希只覆盖内容（不含 manifestHash 自身），保证 fixture 可审计/可复现。 */
export function odooManifestContent(manifest) {
  const content = {};
  for (const key of MANIFEST_KEYS) if (key !== 'manifestHash' && Object.hasOwn(manifest ?? {}, key)) content[key] = manifest[key];
  return content;
}

export function computeOdooManifestHash(manifest) {
  return canonicalHash(odooManifestContent(manifest));
}

/** 固定只读 manifest：repo fixture，install-draft 默认使用；不联网、不读 live Odoo。 */
export const PINNED_ODOO_MANIFEST = {...RAW_MANIFEST, manifestHash: computeOdooManifestHash(RAW_MANIFEST)};

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const arrayOf = value => (Array.isArray(value) ? value : []);
const stringArray = value => Array.isArray(value) && value.every(item => typeof item === 'string');

function requireEntry(entry, keys) {
  for (const key of keys) if (!Object.hasOwn(entry, key)) return `缺少字段 ${key}`;
  return null;
}

/**
 * 校验并索引一份 manifest。返回 `{ok:true, index}` 或 `{ok:false, reason}`（纯函数、确定性）。
 * 索引只暴露静态事实：groups/models/menus/actions/views/reports + 组闭包/菜单有效组/菜单 action 解析。
 */
export function resolveOdooManifest(manifest) {
  if (!isPlainObject(manifest)) return {ok: false, reason: 'manifest 必须是 JSON 对象'};
  if (manifest.schema !== ODOO_MANIFEST_SCHEMA) return {ok: false, reason: `manifest.schema 必须是 ${ODOO_MANIFEST_SCHEMA}`};
  if (typeof manifest.manifestHash !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.manifestHash)) {
    return {ok: false, reason: 'manifest.manifestHash 缺失或不合法（fail-closed：无法证明 manifest 未被篡改）'};
  }
  if (computeOdooManifestHash(manifest) !== manifest.manifestHash) return {ok: false, reason: 'manifest.manifestHash 与内容不一致'};
  const hash = computeOdooManifestHash(manifest);
  const groups = new Map();
  const models = new Set(arrayOf(manifest.models));
  for (const group of arrayOf(manifest.groups)) {
    const missing = requireEntry(group, ['xmlid', 'name', 'allImplied']);
    if (missing) return {ok: false, reason: `groups: ${missing}`};
    if (typeof group.xmlid !== 'string' || !ODOO_XMLID_PATTERN.test(group.xmlid)) return {ok: false, reason: `group xmlid 不合法：${String(group.xmlid)}`};
    if (!stringArray(group.allImplied)) return {ok: false, reason: `group ${group.xmlid}.allImplied 必须是字符串数组`};
    if (groups.has(group.xmlid)) return {ok: false, reason: `group xmlid 重复：${group.xmlid}`};
    groups.set(group.xmlid, {...group, allImplied: [...group.allImplied]});
  }
  const indexKind = (entries, label, check) => {
    const map = new Map();
    for (const entry of arrayOf(entries)) {
      if (!isPlainObject(entry) || typeof entry.xmlid !== 'string') return {error: `${label}: 每项必须是带 xmlid 的对象`};
      if (map.has(entry.xmlid)) return {error: `${label} xmlid 重复：${entry.xmlid}`};
      const problem = check(entry);
      if (problem) return {error: `${label} ${entry.xmlid}: ${problem}`};
      map.set(entry.xmlid, entry);
    }
    return {map};
  };
  const actions = indexKind(manifest.actions, 'actions', entry => {
    if (!ODOO_ACTION_KINDS.includes(entry.kind)) return `kind 必须是 ${ODOO_ACTION_KINDS.join('|')}`;
    if (entry.kind === 'wrapper') return typeof entry.target === 'string' && entry.target.length ? null : 'wrapper 需要 target';
    if (typeof entry.model !== 'string' || !entry.model.length) return '需要 model';
    if (entry.kind === 'report') return ODOO_REPORT_TYPES.includes(entry.reportType) ? null : `reportType 必须是 ${ODOO_REPORT_TYPES.join('|')}`;
    return null;
  });
  if (actions.error) return {ok: false, reason: actions.error};
  const views = indexKind(manifest.views, 'views', entry => {
    if (!['list', 'form'].includes(entry.type)) return 'type 必须是 list|form';
    if (typeof entry.model !== 'string' || !entry.model.length) return '需要 model';
    return ODOO_VIEW_MODES.includes(entry.mode) ? null : `mode 必须是 ${ODOO_VIEW_MODES.join('|')}`;
  });
  if (views.error) return {ok: false, reason: views.error};
  const reports = indexKind(manifest.reports, 'reports', entry => {
    if (typeof entry.model !== 'string' || !entry.model.length) return '需要 model';
    if (!ODOO_REPORT_TYPES.includes(entry.reportType)) return `reportType 必须是 ${ODOO_REPORT_TYPES.join('|')}`;
    // binding 事实（task-14）：bindingModel 为 null=未绑定；非空必须是模型名，bindingType 只能是 null|report。
    if (Object.hasOwn(entry, 'bindingModel') && entry.bindingModel !== null && (typeof entry.bindingModel !== 'string' || !entry.bindingModel.length)) return 'bindingModel 必须是 null 或模型名';
    if (Object.hasOwn(entry, 'bindingType') && entry.bindingType !== null && entry.bindingType !== 'report') return 'bindingType 必须是 null 或 report';
    return null;
  });
  if (reports.error) return {ok: false, reason: reports.error};
  const menus = indexKind(manifest.menus, 'menus', entry => {
    if (!(entry.parent === null || typeof entry.parent === 'string')) return 'parent 必须是 null 或 xmlid';
    if (!stringArray(entry.groups)) return 'groups 必须是 xmlid 数组';
    if (!(entry.action === null || isPlainObject(entry.action))) return 'action 必须是 null 或 {ref, kind}';
    if (isPlainObject(entry.action) && (typeof entry.action.ref !== 'string' || !entry.action.ref.length)) return 'action.ref 必须是非空字符串';
    return null;
  });
  if (menus.error) return {ok: false, reason: menus.error};
  return {
    ok: true,
    index: {
      manifest,
      hash,
      odooVersion: typeof manifest.odooVersion === 'string' ? manifest.odooVersion : null,
      database: typeof manifest.database === 'string' ? manifest.database : null,
      models,
      groups,
      access: arrayOf(manifest.access),
      menus: menus.map,
      actions: actions.map,
      views: views.map,
      reports: reports.map,
    },
  };
}

/** 组自身 + 全部传递蕴含组（用于 userType / 可见性 / 单调性校验）。 */
export function groupImpliedClosure(index, xmlid) {
  const closure = new Set();
  const stack = [xmlid];
  while (stack.length) {
    const current = stack.pop();
    if (closure.has(current)) continue;
    closure.add(current);
    const group = index.groups.get(current);
    for (const implied of arrayOf(group?.allImplied)) if (!closure.has(implied)) stack.push(implied);
  }
  return closure;
}

/** 一组绑定组的并集闭包。 */
export function groupsImpliedClosure(index, xmlids) {
  const closure = new Set();
  for (const xmlid of arrayOf(xmlids)) for (const implied of groupImpliedClosure(index, xmlid)) closure.add(implied);
  return closure;
}

/** 菜单有效可见组 = 自身 groups ∪ 全部祖先菜单 groups（无组视为所有角色可见，返回空集）。 */
export function menuEffectiveGroups(index, xmlid, chain = new Set()) {
  const effective = new Set();
  let current = xmlid;
  while (typeof current === 'string' && index.menus.has(current) && !chain.has(current)) {
    chain.add(current);
    const menu = index.menus.get(current);
    for (const group of arrayOf(menu.groups)) effective.add(group);
    current = menu.parent;
  }
  return effective;
}

/**
 * 解析菜单 action 引用：允许 wrapper -> window 多跳；返回 `{ok:true, resolved}` 或
 * `{ok:false, code}`（未解析到窗口动作 = DRAFT_PRESENTATION_MENU_ACTION_DANGLING）。
 */
export function resolveMenuAction(index, menu) {
  const ref = menu?.action?.ref;
  if (typeof ref !== 'string' || !ref.length) return {ok: false, code: 'DRAFT_PRESENTATION_MENU_ACTION_DANGLING'};
  let current = index.actions.get(ref);
  if (!current) return {ok: false, code: 'DRAFT_ODOO_REF_UNKNOWN'};
  const seen = new Set();
  while (current && current.kind === 'wrapper') {
    if (seen.has(current.xmlid)) return {ok: false, code: 'DRAFT_PRESENTATION_MENU_ACTION_DANGLING'};
    seen.add(current.xmlid);
    current = typeof current.target === 'string' ? index.actions.get(current.target) : null;
    if (!current) return {ok: false, code: 'DRAFT_PRESENTATION_MENU_ACTION_DANGLING'};
  }
  if (!current || current.kind !== 'window') return {ok: false, code: 'DRAFT_PRESENTATION_MENU_ACTION_DANGLING'};
  return {ok: true, resolved: current};
}

/** Print 绑定事实：manifest 中 bindingModel 非空表示该 report action 已绑定模型（会出现在 Print 菜单）。 */
export const reportIsBound = report => typeof report?.bindingModel === 'string' && report.bindingModel.length > 0;

/** QWeb report_type -> DSL report format。 */
export function reportFormatForType(reportType) {
  if (reportType === 'qweb-pdf') return 'pdf';
  if (reportType === 'qweb-html') return 'html';
  if (reportType === 'qweb-text') return 'text';
  return null;
}
