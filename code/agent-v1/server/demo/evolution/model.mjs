import {createHash} from 'node:crypto';
import {canonicalHash} from '../../requirements/identity.mjs';
import {SPACE_KERNEL, SPACE_SCHEMA} from '../../requirements/space/schema.mjs';
import {splitInputClauses} from '../../requirements/space/drafting/draft-schema.mjs';

export const MODE = '离线演示来源 · 实时 RDL 执行';
export const TITLE = '销售需求演化';
export const SCOPE = '本期覆盖单商品、单仓库、整数件数的接单、补货、发货与应收明细，人民币精确至分。应收为发货计价明细。范围外包括退货、收款核销、税费和真实总账。';
export const GUIDE = {
  start: {round: 1, title: '从一句话开始', text: '我想做一个销售管理系统。',
    answer: '我先给你一个可操作的销售切片：接单、库存、发货和应收明细。单仓、单商品、整单发货及首版角色权限是暂定方案。示例库存是 6 件。'},
  partial: {round: 2, title: '允许分批发货', text: '我们经常缺货，允许先发一部分，每次只记这次发货的应收。',
    answer: '候选采用分批片段，数量仍须为正，且受库存与待交付数量限制。可以在旧版和候选各接 10 件，再各试发 6 件。'},
  clarify: {round: 3, title: '澄清如何回看', text: '发货记录要留着，之后能查是谁收的货。',
    answer: '固定工程知识建议补齐写入、授权查询与写后回读。你希望查看发货当时的联系人，还是查询时的当前联系人？谁可以查发货和应收？'},
  contact: {round: 3, title: '保留事件时联系人', text: '看发货当时的。发货记录销售和仓库能看，应收只有财务能看。订单同样由销售和仓库查看。',
    answer: '发货记录保存当时的联系人，已有批次的联系人显示为空。联系人当前信息可另行更新。发货和应收在查询 DSL 中分别授权。'},
  retry: {round: 4, title: '明确重复请求边界', text: '同一请求同样的订单、数量和联系人可以重试，但只生效一次。改订单、数量或联系人都算冲突，业务数据保持原状。',
    answer: '同标识同载荷走无副作用的重放分支，载荷变化走拒绝分支。两条路径都会保留完整世界。'},
  scenarios: {round: 5, title: '保存验收场景', text: '请把这些约定保存为验收场景，再逐个验证。',
    answer: '预期已保存。可以检查场景的角色、输入和完整预期，再开始隔离执行。'},
  scope: {round: 6, title: '确认本期需求'},
};
export const IDS = {
  sales: 'role.sales', warehouse: 'role.warehouse', finance: 'role.finance',
  orders: 'field.order.rows', stock: 'field.stock.onHand', shipments: 'field.shipment.rows', receivables: 'field.receivable.rows',
  accept: 'action.order.accept', replenish: 'action.stock.replenish', ship: 'action.shipment.ship', update: 'action.order.contact',
  ordersQuery: 'query.order.history', shipmentsQuery: 'query.shipment.history', receivableQuery: 'query.receivable.history',
  partialHole: 'hole.shipment.partial', contactHole: 'hole.shipment.contact', retryHole: 'hole.shipment.retry',
  full: 'alternative.shipment.full', partial: 'alternative.shipment.partial',
};
export const SOURCE = Object.fromEntries(['start', 'assumptions', 'partial', 'clarify', 'contact', 'retry', 'scenarios'].map(id => [id, `source.demo.${id}`]));
export const STAGE = 'stage.behavior';
const SCOPE_ID = 'scope.demo.sales';
const ASSUMPTIONS = '暂定范围为单商品、单仓库、人民币和整数件数，示例库存 6 件。缺货可接单，首版整单发货，按发货数量计价。暂定销售接单、仓库补货和发货，销售和仓库查订单及发货，财务查应收。保留生产持久化、并发、性能和会计集成验证。';
const behaviorBasis = [SOURCE.assumptions];
const TEXT = {kind: 'text'};
const BOOL = {kind: 'bool'};
const integer = unit => ({kind: 'integer', unit});
const ITEM = integer('item');
const CENT = integer('CNY-cent');
const RATE = integer('CNY-cent/item');
const literal = (valueType, value) => ({op: 'literal', valueType, value});
const bool = value => literal(BOOL, value);
const items = value => literal(ITEM, value);
const read = id => ({op: 'field', id});
const variable = name => ({op: 'variable', name});
const get = (record, fieldId) => ({op: 'get', record, fieldId});
const compare = (operator, left, right) => ({op: 'compare', operator, left, right});
const eq = (left, right) => compare('eq', left, right);
const all = (...args) => ({op: 'all', args});
const not = arg => ({op: 'not', arg});
const choose = (condition, yes, no) => ({op: 'if', condition, then: yes, else: no});
const slot = name => ({op: 'slot', name});
const calc = (operator, left, right) => ({op: 'arithmetic', operator, left, right});
const column = (id, valueType, nullable = false, nonEmpty = false) => ({id, valueType, nullable, nonEmpty});
const field = (id, name, valueType, sourceRefs = behaviorBasis, nonEmpty = false) => ({...column(id, valueType, false, nonEmpty), name, sourceRefs});
const recordType = fields => ({kind: 'record', fields});
const listType = elementType => ({kind: 'list', elementType});
const record = (valueType, fields) => ({op: 'record', valueType, fields});
const values = (type, row, overrides = {}) => Object.fromEntries(type.fields.map(({id}) => [id, overrides[id] ?? get(row, id)]));
const collection = (op, fieldId, predicate) => ({op, collection: read(fieldId), as: 'entry', predicate});
const by = (fieldId, key, argument) => collection('filter', fieldId, eq(get(variable('entry'), key), argument));
const has = (fieldId, key, argument) => ({...by(fieldId, key, argument), op: 'some'});
const only = collection => ({op: 'only', collection});
const append = (fieldId, type, row) => ({op: 'concat', left: read(fieldId), right: {op: 'list', elementType: type, items: [record(type, row)]}});
const effect = (fieldId, value) => ({fieldId, value});
const mapOrder = (id, type, overrides) => ({op: 'map', collection: read(IDS.orders), as: 'row',
  value: choose(eq(get(variable('row'), 'orderId'), id), record(type, values(type, variable('row'), overrides)), variable('row'))});
const source = (id, kind, text) => ({id, kind, text, clauseIds: []});
const roleList = [IDS.sales, IDS.warehouse];
const stock = read(IDS.stock);
const quantity = read('ship.quantity');
const requestId = read('ship.requestId');
const shippingOrder = read('ship.orderId');
const requestExists = has(IDS.shipments, 'requestId', requestId);
const orderExists = has(IDS.orders, 'orderId', shippingOrder);
const order = only(by(IDS.orders, 'orderId', shippingOrder));
const remaining = calc('subtract', get(order, 'quantity'), get(order, 'delivered'));
const always = bool(true);
const deny = message => ({status: 'denied', condition: always, message});
const allow = (condition, message) => ({status: 'allowed', condition, message: literal(TEXT, message)});
const commonGuard = all(compare('gt', quantity, items(0)), choose(orderExists, compare('lte', quantity, remaining), bool(false)), compare('lte', quantity, stock));
const fullOnly = choose(requestExists, always, choose(orderExists, eq(quantity, remaining), bool(false)));

function query(id, name, entityId, fieldId, type, roles, basis, key, overrides = {}) {
  const row = variable('row');
  return {id, name, sourceRefs: basis, inputFields: [], allowedRoles: roles, source: read(fieldId), rowVariable: 'row',
    visibility: always, predicate: always, projection: record(type, values(type, row, overrides)), resultType: listType(type),
    orderBy: [], window: {offsetInputId: null, limitInputId: null}, businessKey: {scope: entityId, columns: [key]}};
}

function salesModel(keys) {
  const contact = keys.has('contact');
  const retry = keys.has('retry');
  const partial = keys.has('partial');
  const orders = recordType([column('orderId', TEXT), column('quantity', ITEM), column('unitPrice', RATE), column('delivered', ITEM),
    ...(contact ? [column('currentContact', TEXT, true)] : [])]);
  const shipments = recordType([column('requestId', TEXT), column('orderId', TEXT), column('quantity', ITEM),
    ...(contact ? [column('contact', TEXT, true)] : [])]);
  const receivables = recordType([column('requestId', TEXT), column('orderId', TEXT), column('quantity', ITEM), column('amount', CENT)]);
  const acceptId = read('accept.orderId');
  const acceptQuantity = read('accept.quantity');
  const unitPrice = read('accept.unitPrice');
  const replenish = read('replenish.quantity');
  const updateId = read('contact.orderId');
  const recipient = read('ship.contact');
  const prior = only(by(IDS.shipments, 'requestId', requestId));
  const sameOrderQuantity = all(eq(get(prior, 'orderId'), shippingOrder), eq(get(prior, 'quantity'), quantity));
  const samePayload = contact ? all(sameOrderQuantity, eq(get(prior, 'contact'), recipient)) : sameOrderQuantity;
  const shipmentBasis = [...behaviorBasis, ...(partial ? [SOURCE.partial] : []), ...(contact ? [SOURCE.clarify, SOURCE.contact] : []), ...(retry ? [SOURCE.retry] : [])];
  const contactBasis = contact ? [SOURCE.clarify, SOURCE.contact] : behaviorBasis;
  const queryBasis = contact ? [SOURCE.contact, ...behaviorBasis] : behaviorBasis;
  const shipmentData = {requestId, orderId: shippingOrder, quantity, ...(contact ? {contact: recipient} : {})};
  const appliedGuard = choose(requestExists, retry ? all(slot('retry.enabled'), samePayload) : bool(false), commonGuard);
  const explanation = choose(requestExists,
    retry ? choose(slot('retry.enabled'), choose(sameOrderQuantity,
      literal(TEXT, '请求冲突：同一请求的联系人不同。'), literal(TEXT, '请求冲突：同一请求的订单或数量不同。')), literal(TEXT, '该请求已处理。')) : literal(TEXT, '该请求已处理。'),
    choose(not(orderExists), literal(TEXT, '找不到该订单。'),
      choose(compare('lte', quantity, items(0)), literal(TEXT, '本批数量必须大于零。'),
        choose(compare('gt', quantity, stock), literal(TEXT, '库存不足。'),
          choose(compare('gt', quantity, remaining), literal(TEXT, '本批数量超过待交付数量。'), literal(TEXT, '整单发货需一次发完该单的待交付数量。'))))));
  const shipEffects = [effect(IDS.stock, calc('subtract', stock, quantity)),
    effect(IDS.orders, mapOrder(shippingOrder, orders, {delivered: calc('add', get(variable('row'), 'delivered'), quantity)})),
    effect(IDS.shipments, append(IDS.shipments, shipments, shipmentData)),
    effect(IDS.receivables, append(IDS.receivables, receivables, {requestId, orderId: shippingOrder, quantity,
      amount: calc('multiply', get(order, 'unitPrice'), quantity)}))];
  return {
    goals: [{id: 'goal.sales.demo', text: GUIDE.start.text, sourceRefs: [SOURCE.start]}],
    roles: [[IDS.sales, '销售'], [IDS.warehouse, '仓库'], [IDS.finance, '财务']].map(([id, name]) => ({id, name, sourceRefs: queryBasis})),
    entities: [
      {id: 'entity.order', name: '销售订单', fields: [field(IDS.orders, '订单记录', listType(orders), contactBasis)], sourceRefs: behaviorBasis},
      {id: 'entity.stock', name: '实物库存', fields: [field(IDS.stock, '现有库存', ITEM)], sourceRefs: behaviorBasis},
      {id: 'entity.shipment', name: '发货记录', fields: [field(IDS.shipments, '发货批次', listType(shipments), contactBasis)], sourceRefs: behaviorBasis},
      {id: 'entity.receivable', name: '应收明细', fields: [field(IDS.receivables, '发货计价记录', listType(receivables), partial ? [SOURCE.partial, ...behaviorBasis] : behaviorBasis)], sourceRefs: behaviorBasis},
    ],
    actions: [
      {id: IDS.accept, name: '接单', entityId: 'entity.order', allowedRoles: [IDS.sales], sourceRefs: [SOURCE.start, ...behaviorBasis],
        inputFields: [field('accept.orderId', '订单号', TEXT, behaviorBasis, true), field('accept.quantity', '订单数量', ITEM), field('accept.unitPrice', '单价', RATE)],
        guard: all(not(has(IDS.orders, 'orderId', acceptId)), compare('gt', acceptQuantity, items(0)), compare('gte', unitPrice, literal(RATE, 0))),
        effects: [effect(IDS.orders, append(IDS.orders, orders, {orderId: acceptId, quantity: acceptQuantity, unitPrice, delivered: items(0),
          ...(contact ? {currentContact: literal(TEXT, null)} : {})}))],
        notices: [allow(always, '订单已保存，库存保持。'), deny(literal(TEXT, '订单号已存在，或数量、单价无效。'))]},
      {id: IDS.replenish, name: '补货', entityId: 'entity.stock', allowedRoles: [IDS.warehouse], sourceRefs: behaviorBasis,
        inputFields: [field('replenish.quantity', '补货数量', ITEM)], guard: compare('gt', replenish, items(0)),
        effects: [effect(IDS.stock, calc('add', stock, replenish))], notices: [allow(always, '补货完成。')]},
      {id: IDS.ship, name: '登记发货', entityId: 'entity.shipment', allowedRoles: [IDS.warehouse], sourceRefs: shipmentBasis,
        inputFields: [field('ship.requestId', '请求编号', TEXT, retry ? [SOURCE.retry] : behaviorBasis, true), field('ship.orderId', '订单号', TEXT, behaviorBasis, true),
          field('ship.quantity', '本批数量', ITEM), ...(contact ? [field('ship.contact', '收货联系人', TEXT, contactBasis, true)] : [])],
        guard: all(appliedGuard), effects: retry ? shipEffects.map(({fieldId, value}) => effect(fieldId, choose(requestExists, read(fieldId), value))) : shipEffects,
        notices: [...(retry ? [allow(requestExists, '同载荷重试，使用已处理结果。')] : []), allow(not(requestExists), '发货已登记，本批应收已生成。'), deny(explanation)]},
      ...(contact ? [{id: IDS.update, name: '更新当前联系人', entityId: 'entity.order', allowedRoles: [IDS.sales], sourceRefs: contactBasis,
        inputFields: [field('contact.orderId', '订单号', TEXT, contactBasis, true), field('contact.name', '当前联系人', TEXT, contactBasis, true)],
        guard: has(IDS.orders, 'orderId', updateId), effects: [effect(IDS.orders, mapOrder(updateId, orders, {currentContact: read('contact.name')}))],
        notices: [allow(always, '当前联系人已更新。')]}] : []),
    ],
    queries: [query(IDS.ordersQuery, '订单查询', 'entity.order', IDS.orders, orders, roleList, queryBasis, 'orderId'),
      query(IDS.shipmentsQuery, '发货记录', 'entity.shipment', IDS.shipments, shipments, roleList, [...new Set([...queryBasis, ...contactBasis])], 'requestId',
        contact ? {contact: slot('readback.contact')} : {}),
      query(IDS.receivableQuery, '应收明细', 'entity.receivable', IDS.receivables, receivables, [IDS.finance], queryBasis, 'requestId')],
    constraints: [
      {id: 'constraint.stock.nonnegative', entityId: 'entity.stock', text: '实物库存不得为负', sourceRefs: behaviorBasis, condition: compare('gte', stock, items(0))},
      {id: 'constraint.order.delivered', entityId: 'entity.order', text: '每张订单的累计交付量介于零与接单数量之间', sourceRefs: behaviorBasis,
        condition: {op: 'every', collection: read(IDS.orders), as: 'row', predicate: all(compare('gte', get(variable('row'), 'delivered'), items(0)),
          compare('lte', get(variable('row'), 'delivered'), get(variable('row'), 'quantity')))}},
    ],
  };
}

function fragment(id, nonterminal, label, consequence, model = {}, slots = {}) {
  return {id: `fragment.${id}`, nonterminal, productionId: `production.${id}`, label, consequence, introducedObjectIds: [],
    model, defaults: {}, slots, capabilities: [], policyFacts: []};
}
const whole = fragment('shipment.full', 'ShipmentPolicy', '整单发货', '本批数量等于订单待交付数量。', {actions: [{id: IDS.ship, guard: fullOnly}]});
const split = fragment('shipment.partial', 'ShipmentPolicy', '允许分批', '使用共享的正数、库存和待交付约束。');
const recorded = fragment('contact.recorded', 'ContactPolicy', '回看发货当时的值', '从发货记录读出事件时联系人。', {},
  {'readback.contact': get(variable('row'), 'contact')});
const current = fragment('contact.current', 'ContactPolicy', '回看当前的值', '按订单读取当前联系人。', {},
  {'readback.contact': get(only(by(IDS.orders, 'orderId', get(variable('row'), 'orderId'))), 'currentContact')});
const idempotent = fragment('retry.idempotent', 'RetryPolicy', '允许同载荷重放', '同载荷保持原状态，变化载荷拒绝。', {}, {'retry.enabled': always});
const rejectRepeat = fragment('retry.reject', 'RetryPolicy', '拒绝重复标识', '重复标识均被拒绝。', {}, {'retry.enabled': bool(false)});
const alternatives = patches => patches.map(patch => ({id: patch.id.replace('fragment.', 'alternative.'), fragmentId: patch.id, label: patch.label, consequence: patch.consequence}));
function hole(id, title, question, basis, fragments) {
  return {id, kind: 'fragment', nonterminal: fragments[0].nonterminal, status: 'undecided', title, question,
    alternatives: alternatives(fragments), basis, affects: [], decisionRole: 'business_owner', targetStageId: STAGE};
}
function propose(space, id, value, sources, rationale) {
  const quote = space.sources.find(entry => entry.id === sources[0] && entry.kind === 'user_stated')?.text;
  space.proposedAssignment.values[id] = value;
  space.proposedAssignment.basis[id] = {kind: quote ? 'explicit_source' : 'model_assumption', sourceRefs: sources, rationale, ...(quote ? {quote} : {})};
}
function addSource(space, entry, inScope = true) {
  space.sources.push(entry);
  if (inScope) space.scope.sourceIds.push(entry.id);
}
export function sourceTranscript(space) {
  return space.sources.filter(entry => entry.kind === 'user_stated').map(entry => entry.text).join('\n');
}
function ledgerFor(space) {
  const clauses = [];
  const obligations = [];
  let offset = 0;
  for (const entry of space.sources.filter(entry => entry.kind === 'user_stated')) {
    entry.clauseIds = [];
    for (const [index, part] of splitInputClauses(entry.text).entries()) {
      const clauseId = `clause.${entry.id.slice(12)}.${index + 1}`;
      const obligationId = `obligation.${clauseId.slice(7)}`;
      entry.clauseIds.push(clauseId);
      clauses.push({id: clauseId, text: part.text, start: offset + part.start, end: offset + part.end, sourceIds: [entry.id], obligationIds: [obligationId]});
      const kind = entry.id === SOURCE.start ? 'goal' : entry.id === SOURCE.scenarios ? 'interaction_request' : 'policy';
      obligations.push({id: obligationId, clauseId, kind, text: part.text, targetStageId: STAGE, basis: [entry.id],
        status: 'pending_review', reviewedAt: null, reviewer: null, note: ''});
    }
    offset += entry.text.length + 1;
  }
  const inputTextHash = createHash('sha256').update(sourceTranscript(space)).digest('hex');
  return {schema: 'aisep-rdl-source-ledger/1', inputTextHash, clauses, obligations, coverageHash: canonicalHash({inputTextHash, clauses, obligations}),
    coverage: {totalClauses: clauses.length, coveredClauses: clauses.length, uncoveredClauseIds: []}};
}
const capability = (id, targetId) => ({id: `capability.${id}`, kind: 'fact.persist', targetId, basis: behaviorBasis});
export function buildSalesDemoSpace(id, at, text) {
  const space = {
    schema: SPACE_SCHEMA, id, title: TITLE, revision: 1, createdAt: at, updatedAt: at, kernel: SPACE_KERNEL,
    scope: {id: SCOPE_ID, description: SCOPE, sourceIds: [SOURCE.start, SOURCE.assumptions], deliveryCapabilityIds: ['capability.order', 'capability.stock', 'capability.shipment', 'capability.receivable'], environmentSourceIds: []},
    sources: [source(SOURCE.start, 'user_stated', text), source(SOURCE.assumptions, 'illustrative_policy', ASSUMPTIONS)],
    universe: {id: 'universe.evolution.sales', grammarVersion: 'sales-evolution/1', maxCandidates: 16, productions: []},
    base: {model: salesModel(new Set()), defaults: {[IDS.orders]: [], [IDS.stock]: 6, [IDS.shipments]: [], [IDS.receivables]: []}, slots: {},
      capabilities: [capability('order', 'entity.order'), capability('stock', 'entity.stock'), capability('shipment', 'entity.shipment'), capability('receivable', 'entity.receivable')],
      policyFacts: [], knowledgeModuleInstances: []},
    fragments: structuredClone([whole, split]), holes: [hole(IDS.partialHole, '发货批次政策', '允许缺货时先发一部分吗？', behaviorBasis, [whole, split])],
    proposedAssignment: {values: {}, basis: {}}, constraints: [], seeds: {obligations: []}, observers: [], trajectories: [],
    stageContracts: [{id: STAGE, title: '销售切片业务语义', order: 1, deliveryTask: '检查业务、权限与本期验收场景。', scopeId: SCOPE_ID,
      requiredStageIds: [], observerIds: [], mandatoryObligationIds: [], deferrableObligationIds: [],
      evidencePolicy: 'nonempty-plus-complete-domain-projection-check-plus-source-review', decisionAuthorityRole: 'business_owner', deliveryOutputs: []}],
    finalDeliveryChecklist: {scopeId: SCOPE_ID, requiredStageIds: [STAGE], unconditionalObligationIds: [], conditionalObligationIds: [],
      coveragePolicy: '独立保存预期并运行，显式审阅本期来源及范围。'},
    presentation: {historyColumns: ['orderId', 'quantity', 'unitPrice', 'delivered'], queryLabels: {}},
    decisions: [], evidence: [], artifacts: [], events: [],
  };
  propose(space, IDS.partialHole, IDS.full, behaviorBasis, '首版用整单规则启动可试用原型，待业务方澄清。');
  refresh(space);
  return space;
}
function addChoice(space, nextHole, patches, sources, reason) {
  space.fragments.push(...structuredClone(patches));
  space.holes.push(nextHole);
  propose(space, nextHole.id, nextHole.alternatives[0].id, sources, reason);
}
function refresh(space) {
  space.sourceLedger = ledgerFor(space);
  space.universe.productions = space.fragments.map(({productionId, nonterminal, id}) => ({id: productionId, nonterminal, fragmentId: id}));
}
export function evolveSalesDemoSpace(base, key, text, at, clarification = GUIDE.clarify.text) {
  const space = {...structuredClone(base), revision: base.revision + 1, updatedAt: at};
  if (key === 'contact') addSource(space, source(SOURCE.clarify, 'user_stated', clarification));
  addSource(space, source(SOURCE[key], 'user_stated', text));
  const keys = new Set(space.sources.map(entry => entry.id.slice(12)));
  if (key !== 'scenarios') space.base.model = salesModel(keys);
  if (key === 'partial') {
    const choice = space.holes.find(item => item.id === IDS.partialHole);
    choice.basis = [...choice.basis, SOURCE.partial];
    propose(space, IDS.partialHole, IDS.partial, [SOURCE.partial], '用户明确要求缺货时允许先发，并按批计价。');
  }
  if (key === 'contact') {
    const choice = hole(IDS.contactHole, '回看联系人的时间口径', '查看发货当时还是当前联系人？', [SOURCE.clarify, SOURCE.contact], [recorded, current]);
    const {nonterminal, alternatives, ...metadata} = choice;
    space.holes.push({...metadata, kind: 'value', valueType: 'enum', domain: alternatives.map(({fragmentId, label, consequence}, index) => ({
      value: ['recorded-value', 'current-value'][index], fragmentId, label, consequence,
    }))});
    space.fragments.push(...structuredClone([recorded, current]));
    propose(space, IDS.contactHole, 'recorded-value', [SOURCE.contact, SOURCE.clarify], '用户选择发货当时的联系人。');
    space.base.capabilities.push(
      {id: 'capability.shipment.rows.persist', kind: 'fact.persist', fact: IDS.shipments, targetId: 'entity.shipment', basis: [SOURCE.clarify]},
      {id: 'capability.shipment.rows.readback', kind: 'fact.promised-later-observation', fact: IDS.shipments, audience: 'audience.shipment',
        targetId: 'entity.shipment', basis: [SOURCE.clarify, SOURCE.contact]},
    );
  }
  if (key === 'retry') addChoice(space, hole(IDS.retryHole, '重复请求政策', '同载荷是否允许无副作用重试？',
    [SOURCE.retry], [idempotent, rejectRepeat]), [idempotent, rejectRepeat], [SOURCE.retry], '用户确认相同载荷重试、不同载荷冲突。');
  refresh(space);
  return space;
}
const holeFor = {partial: IDS.partialHole, contact: IDS.contactHole, retry: IDS.retryHole};
export function adoptSalesDemoDecision(candidateSpace, key, at) {
  const space = structuredClone(candidateSpace);
  const item = space.holes.find(hole => hole.id === holeFor[key]);
  if (!item) return space;
  const value = space.proposedAssignment.values[item.id];
  const id = `decision.demo.${key}.${space.revision}`;
  const basisSourceIds = space.proposedAssignment.basis[item.id].sourceRefs;
  item.status = 'resolved';
  item.resolution = {value, decisionId: id, recordedAt: at};
  space.decisions.push({id, op: 'confirm', holeId: item.id, value, basisSourceIds, note: `采用本轮修改 · ${GUIDE[key].title}`,
    authority: {source: 'user', role: 'business_owner', scopeId: space.scope.id}, atRevision: space.revision - 1, recordedAt: at});
  space.updatedAt = at;
  return space;
}
