// space/templates/profile-draft-gate.mjs — P7S-03（task-75）profile 模板静态 hard gate。
//
// 背景：P7 静态审计 P7S-03 发现 profile 通用模板在**已绑定 Odoo 模型的主实体**上固定
// 生成 {recordId, done:boolean} 列表元素 + action.<app>.register / action.<app>.complete
// （“登记/完成”）。该形状没有 Odoo 依据（sale.order 无 done；res.partner 无完成动作），
// 却因字段名不是 state/action 名不是 order.complete 而绕过 P4 §2.5 D5 hard gate
// （drafting/draft-hardgate.mjs 只识别 order.complete/done 字面量），并已污染 P6 公开生成
// 草稿（PUB-T-STK-02 / PUB-D-CON-02）。本模块把该盲区做成**模板层确定性 gate**：
//
//   1) NO_BOUND_DONE_FIELD：entity.odooModel 存在时，其字段/列表元素不得出现
//      bool 型 done / 已完成 / 完成 字段（真实状态只能用 state 字段 + 状态字面量）；
//   2) NO_BOUND_COMPLETE_ACTION：绑定实体上的动作 id/name 不得是 complete/完成语义
//      （delivery/invoice/发货/开票/交付/验证 等真实业务动作除外）；
//   3) NO_BOUND_REGISTER_ACTION：绑定实体上的动作 id/name 不得是 register/登记
//      （应使用真实动作/CRUD）；
//   4) STOCK_NONNEGATIVE：库存非负是 deployment-config（P4 §2.5 D5 / v5 FD-03），
//      不得写成 invariant/字段 minimum/policyFact。
//
// 边界：纯函数、确定性、不联网、不依赖生成管线；只读传入对象。只对**绑定 odooModel**
// 的实体生效（旧 demo/fixture 的业务语义 done 保持 legacy 兼容，不在此 gate 判定范围；
// 由显式调用方决定是否对某 draft 运行）。gate 命中 ≠ 业务语义一定正确，未命中也不是
// 语义正确的证明；模板工厂在生成时 fail-closed 调用本 gate，测试另加结构与提示词回归。

export const PROFILE_DRAFT_GATE_SCHEMA = 'aisep-profile-draft-gate/1';

export const PROFILE_DRAFT_GATE_CODES = Object.freeze({
  BOUND_DONE_FIELD: 'PROFILE_DRAFT_BOUND_DONE_FIELD',
  BOUND_COMPLETE_ACTION: 'PROFILE_DRAFT_BOUND_COMPLETE_ACTION',
  BOUND_REGISTER_ACTION: 'PROFILE_DRAFT_BOUND_REGISTER_ACTION',
  STOCK_NONNEGATIVE: 'PROFILE_DRAFT_STOCK_NONNEGATIVE',
});

const DONE_FIELD_ID = /(?:^|[._-])done$/i;
const DONE_FIELD_NAME = /^(?:done|已完成|完成)$/i;
const COMPLETE_ACTION_ID = /(?:^|[._-])(?:complete|completed)(?:$|[._-])/i;
const COMPLETE_ACTION_NAME = /完成/i;
const REGISTER_ACTION_ID = /(?:^|[._-])register(?:$|[._-])/i;
const REGISTER_ACTION_NAME = /登记/i;
// 真实业务动作白名单：交付/开票/验证等动作本身的“完成/交付”语义（不是伪造的通用完成）。
const DOMAIN_ACTION_SEMANTICS = /delivery|invoice|发货|出库|开票|交付|验证|validate/i;
const STOCKISH = /(?:库存|在手|现存|现货|库存量|on[ _-]?hand|available|stock)/i;
const NONNEG_PHRASE = /(?:不得|不能|不可|禁止|不允许|必须).{0,8}为负|为负.{0,8}(?:不得|不能|不可|禁止|不允许)|非负|non[ _-]?negative|不小于\s*0|不\s*小于\s*0|>=?\s*0/i;
const STOCK_NONNEG_INVARIANT_ID = /(?:constraint[._-])?(?:physical[._-]?)?stock[._-]?(?:nonneg|non[_-]?negative)|(?:nonneg|non[_-]?negative)[._-]?(?:stock|onhand|on[_-]?hand|available)|constraint\.stock\.nonnegative/i;
const STOCK_NONNEG_POLICY = /(?:physical[._-]?|inventory[._-]?|stock[._-]?)?(?:nonneg|non[_-]?negative).*(?:stock|inventory|onhand|on[_-]?hand)|(?:stock|inventory|onhand).*(?:nonneg|non[_-]?negative)/i;
const STOCK_BALANCE_FIELD = /(?:^|[._])(?:on[_-]?hand|onhand|available|qty[_-]?available|stock)(?:$|[._])|库存|在手|现存|可用量/i;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');

/** 收集顶层 + hole overlay 的实体/动作（与生成管线的 draft 形状一致）。 */
function collect(draft) {
  const entities = [];
  const actions = [];
  for (const entity of asArray(draft?.entities)) entities.push(entity);
  for (const action of asArray(draft?.actions)) actions.push(action);
  for (const hole of asArray(draft?.holes)) {
    for (const option of asArray(hole?.options)) {
      const overlay = option?.overlay;
      if (!isPlainObject(overlay)) continue;
      for (const entity of asArray(overlay.entities)) entities.push(entity);
      for (const action of asArray(overlay.actions)) actions.push(action);
    }
  }
  return {entities, actions};
}

function isBoundEntity(entity) {
  return isPlainObject(entity) && typeof entity.odooModel === 'string' && entity.odooModel.length > 0;
}

function doneFieldViolations(entity, path, push) {
  for (const field of asArray(entity.fields)) {
    if (!isPlainObject(field)) continue;
    if (field.type === 'bool' && (DONE_FIELD_ID.test(text(field.id)) || DONE_FIELD_NAME.test(text(field.name)))) {
      push(PROFILE_DRAFT_GATE_CODES.BOUND_DONE_FIELD, path + '/fields/' + text(field.id), '绑定 Odoo 实体 ' + entity.id + ' 的布尔字段 "' + (text(field.id) || text(field.name)) + '" 是伪造 done/完成语义；真实状态请用 state 字段与 Odoo 状态字面量（P7S-03）');
    }
    if (!isPlainObject(field.element) || field.type !== 'list') continue;
    for (const elementField of asArray(field.element.fields)) {
      if (!isPlainObject(elementField)) continue;
      if (elementField.type === 'bool' && (DONE_FIELD_ID.test(text(elementField.id)) || DONE_FIELD_NAME.test(text(elementField.name)))) {
        push(PROFILE_DRAFT_GATE_CODES.BOUND_DONE_FIELD, path + '/fields/' + text(field.id) + '/element/fields/' + text(elementField.id), '绑定 Odoo 实体 ' + entity.id + ' 的列表元素含布尔 done/完成字段 "' + (text(elementField.id) || text(elementField.name)) + '"，是把模板示例当成真实 Odoo 映射（P7S-03/§2.5 D5）');
      }
    }
  }
}

function actionViolations(action, path, boundIds, push) {
  if (!isPlainObject(action)) return;
  if (!boundIds.has(action.entityId)) return;
  const id = text(action.id);
  const name = text(action.name);
  const label = (id + ' ' + name).trim();
  if ((COMPLETE_ACTION_ID.test(id) || COMPLETE_ACTION_NAME.test(name)) && !DOMAIN_ACTION_SEMANTICS.test(label)) {
    push(PROFILE_DRAFT_GATE_CODES.BOUND_COMPLETE_ACTION, path, '绑定 Odoo 实体 ' + action.entityId + ' 上的动作 "' + (id || label) + '" 使用通用 complete/完成 语义（无 Odoo 依据；delivery/invoice/验证 等真实业务动作才允许）；改用 Odoo 真实状态/动作（P7S-03）');
    return;
  }
  if (REGISTER_ACTION_ID.test(id) || REGISTER_ACTION_NAME.test(name)) {
    push(PROFILE_DRAFT_GATE_CODES.BOUND_REGISTER_ACTION, path, '绑定 Odoo 实体 ' + action.entityId + ' 上的动作 "' + (id || label) + '" 是通用 register/登记 形状（模板重造语义）；改用真实动作/标准 CRUD（P7S-03）');
  }
}

function compareWithZero(condition) {
  const found = [];
  const stack = [condition];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) { for (const item of node) stack.push(item); continue; }
    if (!isPlainObject(node)) continue;
    if (Array.isArray(node.compare) && node.compare.length === 3) {
      const [op, left, right] = node.compare;
      const refs = value => {
        const ids = [];
        const walk = current => {
          if (Array.isArray(current)) { current.forEach(walk); return; }
          if (!isPlainObject(current)) return;
          if (typeof current.field === 'string') ids.push(current.field);
          for (const child of Object.values(current)) walk(child);
        };
        walk(value);
        return ids;
      };
      const literals = value => {
        const values = [];
        const walk = current => {
          if (Array.isArray(current)) { current.forEach(walk); return; }
          if (!isPlainObject(current)) return;
          if (isPlainObject(current.literal) && typeof current.literal.value !== 'undefined') values.push(current.literal);
          for (const child of Object.values(current)) walk(child);
        };
        walk(value);
        return values;
      };
      const leftRefs = refs(left);
      const rightRefs = refs(right);
      const zeroish = literals(right).some(literal => (literal.type === 'integer' || literal.type === 'number') && Number(literal.value) === 0);
      const opText = text(op).toLowerCase();
      if ((opText === 'gte' && leftRefs.length && zeroish) || (opText === 'lte' && rightRefs.length && literals(left).some(literal => Number(literal.value) === 0))) {
        found.push(...leftRefs, ...rightRefs);
      }
    }
    for (const child of Object.values(node)) stack.push(child);
  }
  return found;
}

/**
 * 检查一份 profile draft 是否触发 P7S-03 模板层 hard gate。
 * 纯函数、确定性；只读传入对象，不修改。
 * @param {object} draft
 * @returns {{schema:string, ok:boolean, violations:Array<{code:string,path:string,message:string}>, checked:{entities:number,boundEntities:number,actions:number,invariants:number,policyFacts:number}}}
 */
export function checkProfileDraftSemantics(draft) {
  const violations = [];
  const push = (code, path, message) => violations.push({code, path, message});
  const {entities, actions} = collect(draft);
  const boundIds = new Set();
  for (const entity of entities) if (isBoundEntity(entity) && typeof entity.id === 'string') boundIds.add(entity.id);
  for (const [index, entity] of entities.entries()) {
    if (!isBoundEntity(entity)) continue;
    doneFieldViolations(entity, '/entities/' + index, push);
  }
  for (const [index, action] of actions.entries()) actionViolations(action, '/actions/' + index, boundIds, push);

  const invariants = asArray(draft?.invariants);
  for (const [index, invariant] of invariants.entries()) {
    if (!isPlainObject(invariant)) continue;
    const id = text(invariant.id);
    if (STOCK_NONNEG_INVARIANT_ID.test(id) || (STOCKISH.test(id + ' ' + text(invariant.text)) && NONNEG_PHRASE.test(text(invariant.text)))) {
      push(PROFILE_DRAFT_GATE_CODES.STOCK_NONNEGATIVE, '/invariants/' + index, '不变量 "' + (id || text(invariant.text).slice(0, 40)) + '" 把库存非负写成 DSL 业务不变量（负库存是 deployment-config；v5 FD-03 已删；P4 §2.5 D5）');
      continue;
    }
    const zeroFields = compareWithZero(invariant.condition).filter(fieldId => STOCK_BALANCE_FIELD.test(fieldId));
    if (zeroFields.length) push(PROFILE_DRAFT_GATE_CODES.STOCK_NONNEGATIVE, '/invariants/' + index + '/condition', '不变量把库存字段 ' + zeroFields.join(',') + ' 约束为 >= 0（负库存是 deployment-config，不是业务不变量）');
  }
  for (const entity of entities) {
    if (!isPlainObject(entity)) continue;
    for (const field of asArray(entity.fields)) {
      if (!isPlainObject(field)) continue;
      if (!STOCK_BALANCE_FIELD.test(text(field.id)) && !STOCK_BALANCE_FIELD.test(text(field.name))) continue;
      if (typeof field.minimum === 'number' && field.minimum >= 0) {
        push(PROFILE_DRAFT_GATE_CODES.STOCK_NONNEGATIVE, '/entities/' + text(entity.id) + '/fields/' + text(field.id), '库存字段 "' + (text(field.id) || text(field.name)) + '" 用 minimum=' + field.minimum + ' 写死非负（负库存是 deployment-config）');
      }
      for (const elementField of asArray(field.element?.fields)) {
        if (!isPlainObject(elementField)) continue;
        if (!STOCK_BALANCE_FIELD.test(text(elementField.id)) && !STOCK_BALANCE_FIELD.test(text(elementField.name))) continue;
        if (typeof elementField.minimum === 'number' && elementField.minimum >= 0) {
          push(PROFILE_DRAFT_GATE_CODES.STOCK_NONNEGATIVE, '/entities/' + text(entity.id) + '/fields/' + text(field.id) + '/element/fields/' + text(elementField.id), '库存元素字段 "' + (text(elementField.id) || text(elementField.name)) + '" 用 minimum=' + elementField.minimum + ' 写死非负（负库存是 deployment-config）');
        }
      }
    }
  }
  const policyFacts = asArray(draft?.policyFacts);
  for (const [index, fact] of policyFacts.entries()) {
    if (!isPlainObject(fact)) continue;
    if (STOCK_NONNEG_POLICY.test(text(fact.name)) && fact.value === true) {
      push(PROFILE_DRAFT_GATE_CODES.STOCK_NONNEGATIVE, '/policyFacts/' + index, 'policyFact "' + text(fact.name) + '=true" 把库存非负写成通用政策（deployment-config 不属于草稿不变量）');
    }
  }

  return {
    schema: PROFILE_DRAFT_GATE_SCHEMA,
    ok: violations.length === 0,
    violations,
    checked: {
      entities: entities.length,
      boundEntities: boundIds.size,
      actions: actions.length,
      invariants: invariants.length,
      policyFacts: policyFacts.length,
    },
  };
}

/** 生成/校验报告的简短统计。 */
export function summarizeProfileDraftGate(result) {
  const counts = {};
  for (const violation of asArray(result?.violations)) counts[violation.code] = (counts[violation.code] || 0) + 1;
  return {ok: result?.ok !== false, total: asArray(result?.violations).length, counts, checked: result?.checked ?? null};
}
