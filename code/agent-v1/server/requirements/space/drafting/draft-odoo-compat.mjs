// space/drafting/draft-odoo-compat.mjs — P10（task-87）Odoo 近似兼容层：结构与打分原语（纯函数）。
//
// 供 compat metric 使用：把 draft 的 semantic atoms 归一到“可近似实现”的原子类型，并按
// exact/alias/parent-child/partial/missing 打分。catalog 数据由调用方传入（pinned manifest +
// Odoo 证据构建的冻结 catalog）；本模块不读 held-out、不修改 M8。
export const APPROXIMATION_KIND_SCORES = Object.freeze({exact: 1.0, alias: 0.9, 'parent-child': 0.8, partial: 0.65, missing: 0.0});

export function odooCompatKindScore(kind, scoring = APPROXIMATION_KIND_SCORES) {
  return Number(scoring?.[kind] ?? 0);
}

const CONCEPT_TERMS = Object.freeze([
  ['create', ['新建', '创建', '登记', '录入', '导入', '添加', '发起', '生成', 'create', 'register', 'appendrecord']],
  ['read', ['查询', '查看', '读取', '检索', '显示', '展示', 'search', 'read', 'observe']],
  ['update', ['更新', '修改', '编辑', '变更', '调整', '转派', 'update', 'edit', 'updatebykey']],
  ['delete', ['删除', '作废', 'delete', 'unlink']],
  ['confirm', ['确认', '审核', '审批', '批准', 'confirm', 'approve']],
  ['deliver', ['交货', '发货', '出库', '交付', 'deliver', 'ship']],
  ['receive', ['收货', '入库', '验收', 'receive']],
  ['cancel', ['取消', '撤销', 'cancel']],
  ['complete', ['完成', '办结', '关闭', 'complete']],
  ['reject', ['拒绝', '驳回', 'reject']],
  ['invoice', ['开票', '发票', '开单', 'invoice']],
  ['pay', ['收款', '付款', '支付', '核销', 'pay', 'reconcile']],
  ['return', ['退货', '退回', 'return']],
  ['move', ['调拨', '移库', 'move', 'transfer']],
  ['adjust', ['盘点', 'adjust']],
  ['restock', ['补货', 'restock']],
  ['assign', ['分配', '指派', '转派', 'owner', 'assign']],
  ['import', ['导入', 'import']],
  ['export', ['导出', 'export']],
  ['publish', ['发布', 'publish']],
  ['submit', ['提交', 'submit']],
]);

/** draft action → AISEP/Odoo 动作概念（只依赖 action 结构，不依赖 case 词表）。 */
export function actionConcept(action) {
  const text = String((action?.id ?? '') + ' ' + (action?.name ?? '')).toLowerCase();
  for (const [concept, terms] of CONCEPT_TERMS) if (terms.some(term => text.includes(term))) return concept;
  const effectKeys = [];
  for (const effect of action?.effects ?? []) for (const key of Object.keys(effect.expr ?? effect.effect ?? {})) effectKeys.push(key);
  const joined = effectKeys.join(',').toLowerCase();
  if (joined.includes('appendrecord')) return 'create';
  if (joined.includes('updatebykey')) return 'update';
  if (joined.includes('observe')) return 'read';
  return null;
}

/** draft entity → 字段类型列表（含 list element 字段）。 */
export function entityFieldTypes(entity) {
  const out = [];
  for (const field of entity?.fields ?? []) {
    out.push(field.type ?? field.kind ?? 'unknown');
    for (const inner of field.element?.fields ?? []) out.push(inner.type ?? inner.kind ?? 'unknown');
  }
  return out;
}

/** draft guard → 近似原子类型（hasKey/not/compare/and/or/...）。 */
export function guardKindList(guard) {
  if (!guard || typeof guard !== 'object') return [];
  const kinds = [];
  for (const key of Object.keys(guard)) {
    if (key === 'and' || key === 'or') {
      kinds.push(key);
      for (const sub of Array.isArray(guard[key]) ? guard[key] : []) kinds.push(...guardKindList(sub));
    } else if (key === 'not') {
      kinds.push('not'); kinds.push(...guardKindList(guard[key]));
    } else if (key === 'hasKey' || key === 'compare') kinds.push(key);
    else kinds.push(key);
  }
  return kinds;
}

/** draft action effects → 近似原子类型（appendRecord/updateByKey/...）。 */
export function effectKindList(action) {
  const kinds = [];
  for (const effect of action?.effects ?? []) {
    if (effect.fieldId && effect.expr) for (const key of Object.keys(effect.expr)) kinds.push(key);
    else if (effect.kind) kinds.push(effect.kind);
    else kinds.push('unknown');
  }
  return kinds;
}

/** draft presentation → catalog 可匹配项（menus/actions/views/reports）。 */
export function presentationEntries(draft) {
  const out = [];
  for (const kind of ['menus', 'actions', 'views', 'reports']) {
    for (const item of draft?.presentation?.odoo?.[kind] ?? []) out.push({kind, ref: item.ref, entityId: item.entityId ?? null});
  }
  return out;
}
