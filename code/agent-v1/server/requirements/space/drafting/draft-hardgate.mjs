// space/drafting/draft-hardgate.mjs — P4 协议 §2.5 D5 版本敏感 hard gate 的确定性检查器（P5-1 / task-40）。
//
// 背景（task-38 held-out 报告 M13 / protocol §2.5）：
//   - "出现 order.complete/done 或 stock.nonnegative 即 hard violation"；
//   - Odoo 20 sale.order 无 done 状态（v5 已删 action.order.complete）；
//   - 负库存政策 = deployment-config（v5 FD-03 已删 onHand>=0 不变量）。
// 生成层（draft-prompt 示例/规则、profile 事实、JSON 修复）必须不再诱导这两类写法；本模块把
// 硬 gate 做成**生成管线的确定性检查**，而不是只靠人读报告：
//   1) 检查模型原始/修复后的 draft（纯函数，不联网、不读 live Odoo）；
//   2) 生成 runner 在 schema/compile/gate 之前调用它；命中即把诊断回喂修复轮，仍命中则记 failed/hardgate；
//   3) 校验/测试也用它证明示例/产物 0 命中。
// 边界：v4.1 schema 本身不内置该检查（旧 v4.1 基线 fixture 仍保留 legacy 语义，见 task-27/28 决策）；
// 本模块只服务生成层与显式调用方，不改变 validateDraft 对旧 draft 的兼容性。
//
// 诚实性：检查器只识别「把 Odoo 版本敏感事实写成通用语义」的文本/结构；未命中 ≠ 语义正确，
// 命中清单必须如实回喂/记账，不得静默丢弃。

export const DRAFT_HARDGATE_SCHEMA = 'aisep-draft-hardgate/1';

export const HARDGATE_CODES = Object.freeze({
  ORDER_DONE: 'DRAFT_HARDGATE_ORDER_DONE',
  STOCK_NONNEGATIVE: 'DRAFT_HARDGATE_STOCK_NONNEGATIVE',
});

const STOCKISH = /(?:库存|在手|现存|现货|库存量|on[ _-]?hand|available|stock)/i;
const NONNEG_PHRASE = /(?:不得|不能|不可|禁止|不允许|必须).{0,8}为负|为负.{0,8}(?:不得|不能|不可|禁止|不允许)|非负|non[ _-]?negative|不小于\s*0|不\s*小于\s*0|>=?\s*0/i;
const ORDER_DONE_ACTION = /(?:^|[._-])(?:sale[._-]?)?order[._-]?(?:complete|completed|done)(?:$|[._-])/i;
const SALE_ORDER_ENTITY = /sale[._-]?order|\bsales?\s+orders?\b|销售订单|销售单|订单/i;
const ORDER_LINE_ENTITY = /line|行/i;
const STATE_FIELD = /state|状态/i;
const STOCK_BALANCE_FIELD = /(?:^|[._])(?:on[_-]?hand|onhand|available|qty[_-]?available|stock)(?:$|[._])|库存|在手|现存|可用量/i;
const STOCK_NONNEG_INVARIANT_ID = /(?:constraint[._-])?(?:physical[._-]?)?stock[._-]?(?:nonneg|non[_-]?negative)|(?:nonneg|non[_-]?negative)[._-]?(?:stock|onhand|on[_-]?hand|available)|constraint\.stock\.nonnegative/i;
const STOCK_NONNEG_POLICY = /(?:physical[._-]?|inventory[._-]?|stock[._-]?)?(?:nonneg|non[_-]?negative).*(?:stock|inventory|onhand|on[_-]?hand)|(?:stock|inventory|onhand).*(?:nonneg|non[_-]?negative)/i;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');

function literalsIn(value, out = []) {
  if (Array.isArray(value)) { for (const item of value) literalsIn(item, out); return out; }
  if (!isPlainObject(value)) return out;
  if (isPlainObject(value.literal) && typeof value.literal.value !== 'undefined') out.push(value.literal);
  for (const child of Object.values(value)) literalsIn(child, out);
  return out;
}

function fieldsIn(value, out = []) {
  if (Array.isArray(value)) { for (const item of value) fieldsIn(item, out); return out; }
  if (!isPlainObject(value)) return out;
  if (typeof value.field === 'string') out.push(value.field);
  for (const child of Object.values(value)) fieldsIn(child, out);
  return out;
}

/** 遍历 draft 的全部表达式上下文：顶层 actions/overlay actions/invariants/trajectory/scenarios/entities。 */
function* expressionContexts(draft) {
  const walkAction = function* (action, basePath) {
    if (!isPlainObject(action)) return;
    yield {kind: 'action', value: action, path: basePath, entityId: action.entityId ?? null};
  };
  for (const [index, action] of asArray(draft?.actions).entries()) yield* walkAction(action, '/actions/' + index);
  for (const [holeIndex, hole] of asArray(draft?.holes).entries()) {
    for (const [optionIndex, option] of asArray(hole?.options).entries()) {
      const overlay = option?.overlay;
      if (!isPlainObject(overlay)) continue;
      for (const [actionIndex, action] of asArray(overlay.actions).entries()) {
        yield* walkAction(action, '/holes/' + holeIndex + '/options/' + optionIndex + '/overlay/actions/' + actionIndex);
      }
    }
  }
  for (const [index, invariant] of asArray(draft?.invariants).entries()) {
    yield {kind: 'invariant', value: invariant, path: '/invariants/' + index, entityId: invariant?.entityId ?? null};
  }
  for (const [index, step] of asArray(draft?.trajectory?.steps).entries()) {
    yield {kind: 'step', value: step, path: '/trajectory/steps/' + index, entityId: null};
  }
  for (const [scenarioIndex, scenario] of asArray(draft?.scenarios).entries()) {
    for (const [stepIndex, step] of asArray(scenario?.steps).entries()) {
      yield {kind: 'step', value: step, path: '/scenarios/' + scenarioIndex + '/steps/' + stepIndex, entityId: null};
    }
  }
}

function allEntities(draft) {
  const entities = [];
  for (const [index, entity] of asArray(draft?.entities).entries()) entities.push({entity, path: '/entities/' + index});
  for (const [holeIndex, hole] of asArray(draft?.holes).entries()) {
    for (const [optionIndex, option] of asArray(hole?.options).entries()) {
      for (const [entityIndex, entity] of asArray(option?.overlay?.entities).entries()) {
        entities.push({entity, path: '/holes/' + holeIndex + '/options/' + optionIndex + '/overlay/entities/' + entityIndex});
      }
    }
  }
  return entities;
}

function allPolicyFacts(draft) {
  const facts = [];
  for (const [index, fact] of asArray(draft?.policyFacts).entries()) facts.push({fact, path: '/policyFacts/' + index});
  for (const [holeIndex, hole] of asArray(draft?.holes).entries()) {
    for (const [optionIndex, option] of asArray(hole?.options).entries()) {
      for (const [factIndex, fact] of asArray(option?.overlay?.policyFacts).entries()) {
        facts.push({fact, path: '/holes/' + holeIndex + '/options/' + optionIndex + '/overlay/policyFacts/' + factIndex});
      }
    }
  }
  return facts;
}

function saleOrderEntityIds(draft) {
  const ids = new Set();
  for (const {entity} of allEntities(draft)) {
    if (!isPlainObject(entity) || typeof entity.id !== 'string') continue;
    const identity = entity.id + ' ' + text(entity.name);
    if (entity.odooModel === 'sale.order' || (SALE_ORDER_ENTITY.test(identity) && !ORDER_LINE_ENTITY.test(entity.id))) ids.add(entity.id);
  }
  return ids;
}

function stateFieldIdsByEntity(draft, saleIds) {
  const map = new Map();
  for (const {entity} of allEntities(draft)) {
    if (!isPlainObject(entity) || !saleIds.has(entity.id)) continue;
    const ids = new Set();
    for (const field of asArray(entity.fields)) {
      if (!isPlainObject(field) || typeof field.id !== 'string') continue;
      if (STATE_FIELD.test(field.id) || STATE_FIELD.test(text(field.name))) ids.add(field.id);
      for (const elementField of asArray(field.element?.fields)) {
        if (isPlainObject(elementField) && typeof elementField.id === 'string' && STATE_FIELD.test(elementField.id)) ids.add(elementField.id);
      }
    }
    map.set(entity.id, ids);
  }
  return map;
}

function hasDoneLiteral(value) {
  return literalsIn(value).some(literal => text(literal.value).toLowerCase() === 'done');
}

function fieldRefsIn(value) {
  const refs = [];
  const walk = node => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isPlainObject(node)) return;
    if (typeof node.field === 'string') refs.push(node.field);
    for (const child of Object.values(node)) walk(child);
  };
  walk(value);
  return refs;
}

function compareWithZero(condition) {
  // 识别 compare: [gte, <field>, literal 0] / [gt, <field>, literal -1]
  const stack = [condition];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) { for (const item of node) stack.push(item); continue; }
    if (!isPlainObject(node)) continue;
    if (Array.isArray(node.compare) && node.compare.length === 3) {
      const [op, left, right] = node.compare;
      const leftFields = fieldRefsIn(left);
      const rightFields = fieldRefsIn(right);
      const leftLiterals = literalsIn(left);
      const rightLiterals = literalsIn(right);
      const zeroish = literals => literals.some(literal => (literal.type === 'integer' || literal.type === 'number') && Number(literal.value) === 0);
      const negativeOne = literals => literals.some(literal => (literal.type === 'integer' || literal.type === 'number') && Number(literal.value) === -1);
      const opText = text(op).toLowerCase();
      if ((opText === 'gte' && leftFields.length && zeroish(rightLiterals)) ||
          (opText === 'lte' && rightFields.length && zeroish(leftLiterals)) ||
          (opText === 'gt' && leftFields.length && negativeOne(rightLiterals)) ||
          (opText === 'lt' && rightFields.length && negativeOne(leftLiterals))) {
        return [...leftFields, ...rightFields];
      }
    }
    for (const child of Object.values(node)) stack.push(child);
  }
  return [];
}

/**
 * 检查一份 draft 是否触发 P4 §2.5 D5 hard gate（order.done / stock.nonnegative）。
 * 纯函数、确定性；只读传入对象，不修改。
 * @param {object} draft
 * @returns {{schema:string, ok:boolean, violations:Array<{code:string,path:string,message:string}>, checked:{entities:number,invariants:number,actions:number,policyFacts:number}}}
 */
export function checkDraftHardGate(draft) {
  const violations = [];
  const push = (code, path, message) => violations.push({code, path, message});
  const saleIds = saleOrderEntityIds(draft);
  const stateFields = stateFieldIdsByEntity(draft, saleIds);

  // ---- HG-1：Odoo 20 sale.order 无 done；禁止 order.complete/order.done 与订单 state=done ----
  const actions = [];
  for (const context of expressionContexts(draft)) if (context.kind === 'action') actions.push(context);
  for (const {value: action, path} of actions) {
    const id = text(action?.id);
    const label = id + ' ' + text(action?.name);
    if (ORDER_DONE_ACTION.test(id) || ORDER_DONE_ACTION.test(text(action?.name))) {
      push(HARDGATE_CODES.ORDER_DONE, path, 'action "' + (id || label.trim()) + '" 使用 Odoo 20 不存在的 order.complete/order.done 语义（sale.order 无 done 状态；见 P4 §2.5 D5）');
    }
  }
  for (const {kind, value, path, entityId} of expressionContexts(draft)) {
    const candidateEntities = [];
    if (entityId && saleIds.has(entityId)) candidateEntities.push(entityId);
    if (kind === 'step') continue;
    if (!candidateEntities.length) continue;
    const fieldIds = new Set();
    for (const id of candidateEntities) for (const fieldId of stateFields.get(id) ?? []) fieldIds.add(fieldId);
    if (!fieldIds.size) continue;
    const fieldText = JSON.stringify(value);
    const usesState = [...fieldIds].some(fieldId => fieldText.includes(JSON.stringify(fieldId)));
    if (usesState && hasDoneLiteral(value)) {
      push(HARDGATE_CODES.ORDER_DONE, path, '销售订单状态被写成字面量 "done"（Odoo 20 sale.order 无 done；见 P4 §2.5 D5）');
    }
  }
  for (const {entity, path} of allEntities(draft)) {
    if (!isPlainObject(entity) || !saleIds.has(entity.id)) continue;
    for (const [fieldIndex, field] of asArray(entity.fields).entries()) {
      if (isPlainObject(field) && text(field.default).toLowerCase() === 'done') {
        push(HARDGATE_CODES.ORDER_DONE, path + '/fields/' + fieldIndex, '销售订单字段 "' + text(field.id) + '" 默认值写成 "done"（Odoo 20 sale.order 无 done）');
      }
    }
  }
  for (const [index, step] of asArray(draft?.trajectory?.steps).entries()) {
    for (const [inputId, inputValue] of Object.entries(isPlainObject(step?.input) ? step.input : {})) {
      if (STATE_FIELD.test(inputId) && text(inputValue).toLowerCase() === 'done') {
        push(HARDGATE_CODES.ORDER_DONE, '/trajectory/steps/' + index + '/input/' + inputId, '轨迹把订单状态输入写成 "done"（Odoo 20 sale.order 无 done）');
      }
    }
  }

  // ---- HG-2：负库存是 deployment-config，不是 DSL 不变量 ----
  for (const [index, invariant] of asArray(draft?.invariants).entries()) {
    if (!isPlainObject(invariant)) continue;
    const id = text(invariant.id);
    const label = id + ' ' + text(invariant.text);
    if (STOCK_NONNEG_INVARIANT_ID.test(id) || (STOCKISH.test(label) && NONNEG_PHRASE.test(text(invariant.text)))) {
      push(HARDGATE_CODES.STOCK_NONNEGATIVE, '/invariants/' + index, '不变量 "' + (id || text(invariant.text).slice(0, 40)) + '" 把库存非负写成 DSL 业务不变量（负库存是 deployment-config，v5 FD-03 已删除；见 P4 §2.5 D5）');
      continue;
    }
    const zeroFields = compareWithZero(invariant.condition).filter(fieldId => STOCK_BALANCE_FIELD.test(fieldId));
    if (zeroFields.length) {
      push(HARDGATE_CODES.STOCK_NONNEGATIVE, '/invariants/' + index + '/condition', '不变量把库存字段 ' + zeroFields.join(',') + ' 约束为 >= 0（负库存是 deployment-config，不是业务不变量）');
    }
  }
  for (const {entity, path} of allEntities(draft)) {
    if (!isPlainObject(entity)) continue;
    for (const [fieldIndex, field] of asArray(entity.fields).entries()) {
      if (!isPlainObject(field)) continue;
      if (!STOCK_BALANCE_FIELD.test(text(field.id)) && !STOCK_BALANCE_FIELD.test(text(field.name))) continue;
      if (typeof field.minimum === 'number' && field.minimum >= 0) {
        push(HARDGATE_CODES.STOCK_NONNEGATIVE, path + '/fields/' + fieldIndex, '库存字段 "' + text(field.id) + '" 用 minimum=' + field.minimum + ' 写死非负（负库存是 deployment-config）');
      }
    }
  }
  for (const {fact, path} of allPolicyFacts(draft)) {
    if (!isPlainObject(fact)) continue;
    if (STOCK_NONNEG_POLICY.test(text(fact.name)) && fact.value === true) {
      push(HARDGATE_CODES.STOCK_NONNEGATIVE, path, 'policyFact "' + text(fact.name) + '=true" 把库存非负写成通用政策（deployment-config 不属于草稿不变量）');
    }
  }

  return {
    schema: DRAFT_HARDGATE_SCHEMA,
    ok: violations.length === 0,
    violations,
    checked: {
      entities: allEntities(draft).length,
      invariants: asArray(draft?.invariants).length,
      actions: actions.length,
      policyFacts: allPolicyFacts(draft).length,
    },
  };
}

/** 把 hard gate 命中转成与 draft-runner 诊断同形状的数组（供修复轮回喂）。 */
export function hardGateDiagnostics(result) {
  return asArray(result?.violations).map(violation => ({
    code: violation.code,
    path: violation.path,
    message: violation.message,
  }));
}

/** 生成/校验报告的简短统计。 */
export function summarizeHardGate(result) {
  const counts = {};
  for (const violation of asArray(result?.violations)) counts[violation.code] = (counts[violation.code] || 0) + 1;
  return {ok: result?.ok !== false, total: asArray(result?.violations).length, counts, checked: result?.checked ?? null};
}
