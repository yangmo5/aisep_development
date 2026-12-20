import {SCENARIO_V2_SCHEMA} from '../../requirements/scenario-v2.mjs';
import {IDS, SOURCE} from './model.mjs';

const empty = {[IDS.orders]: [], [IDS.stock]: 6, [IDS.shipments]: [], [IDS.receivables]: []};
const order = {orderId: 'O1', quantity: 10, delivered: 0, unitPrice: 10000};
const opened = {...empty, [IDS.orders]: [{...order, currentContact: null}]};
const first = {requestId: 'S1', orderId: 'O1', quantity: 6, contact: '林宁'};
const last = {requestId: 'S2', orderId: 'O1', quantity: 4, contact: '周岚'};
const receivableA = {requestId: 'S1', orderId: 'O1', quantity: 6, amount: 60000};
const receivableB = {requestId: 'S2', orderId: 'O1', quantity: 4, amount: 40000};
const shipped = {[IDS.orders]: [{...order, delivered: 6, currentContact: null}], [IDS.stock]: 0,
  [IDS.shipments]: [first], [IDS.receivables]: [receivableA]};
const stocked = {...shipped, [IDS.stock]: 4};
const finished = {[IDS.orders]: [{...order, delivered: 10, currentContact: null}], [IDS.stock]: 0,
  [IDS.shipments]: [first, last], [IDS.receivables]: [receivableA, receivableB]};
const acceptInput = {'accept.orderId': 'O1', 'accept.quantity': 10, 'accept.unitPrice': 10000};
const shipInput = ({requestId, orderId, quantity, contact}) => ({'ship.requestId': requestId, 'ship.orderId': orderId, 'ship.quantity': quantity,
  ...(contact ? {'ship.contact': contact} : {})});
const cmd = (id, actionId, role, input, status, state, reasonCodes = [], notices) => ({id, kind: 'command', actionId, actorRoles: [role], input,
  expect: {status, state, reasonCodes, ...(notices ? {notices} : {})}});
const query = (id, queryId, role, rows) => ({id, kind: 'query', queryId, actorRoles: [role], actorId: null, input: {},
  expect: {status: rows === null ? 'denied' : 'allowed', rows, reasonCodes: rows === null ? ['ROLE_DENIED'] : [], worldUnchanged: true}});
const scenario = (id, name, sourceRefs, initialWorld, steps) => ({schema: SCENARIO_V2_SCHEMA, id: `scenario.demo.${id}`, name, sourceRefs,
  acceptanceIds: [`acceptance.demo.${id}`], initialWorld, steps: steps.map(step => ({...step, id: `step.${id}.${step.id}`}))});

export const CASES = {
  historical: scenario('whole', '首版整单 · 有 6 件库存时拒绝部分发货', [SOURCE.assumptions], empty, [
    cmd('accept', IDS.accept, IDS.sales, acceptInput, 'allowed', {...empty, [IDS.orders]: [order]}),
    cmd('ship', IDS.ship, IDS.warehouse, shipInput({...first, contact: null}), 'denied', {...empty, [IDS.orders]: [order]}, ['GUARD_DENIED']),
  ]),
  partial: scenario('partial', '接单 10 件并先发 6 件，产生 600 元应收', [SOURCE.start, SOURCE.partial, SOURCE.contact], empty, [
    cmd('accept', IDS.accept, IDS.sales, acceptInput, 'allowed', opened),
    cmd('ship', IDS.ship, IDS.warehouse, shipInput(first), 'allowed', shipped),
    query('orders', IDS.ordersQuery, IDS.sales, shipped[IDS.orders]),
    query('receivables', IDS.receivableQuery, IDS.finance, [receivableA]),
  ]),
  stock: scenario('stock', '库存不足拒绝且完整世界保持', [SOURCE.partial], opened, [
    cmd('too-much', IDS.ship, IDS.warehouse, shipInput({...first, quantity: 7}), 'denied', opened, ['GUARD_DENIED'], ['库存不足。']),
    cmd('zero', IDS.ship, IDS.warehouse, shipInput({...first, quantity: 0}), 'denied', opened, ['GUARD_DENIED'], ['本批数量必须大于零。']),
  ]),
  complete: scenario('complete', '补货后续发 4 件，累计交付 10 件、应收 1,000 元', [SOURCE.partial, SOURCE.contact], shipped, [
    cmd('replenish', IDS.replenish, IDS.warehouse, {'replenish.quantity': 4}, 'allowed', stocked),
    cmd('ship', IDS.ship, IDS.warehouse, shipInput(last), 'allowed', finished),
    query('history', IDS.shipmentsQuery, IDS.warehouse, [first, last]),
    query('receivables', IDS.receivableQuery, IDS.finance, [receivableA, receivableB]),
  ]),
  replay: scenario('replay', '同标识同载荷重试，库存和记录都不重复写入', [SOURCE.retry], shipped, [
    cmd('same', IDS.ship, IDS.warehouse, shipInput(first), 'allowed', shipped, [], ['同载荷重试，使用已处理结果。']),
  ]),
  quantity: scenario('quantity', '同标识修改数量或订单，拒绝且完整世界保持', [SOURCE.retry], shipped, [
    cmd('quantity', IDS.ship, IDS.warehouse, shipInput({...first, quantity: 5}), 'denied', shipped, ['GUARD_DENIED'], ['请求冲突：同一请求的订单或数量不同。']),
    cmd('order', IDS.ship, IDS.warehouse, shipInput({...first, orderId: 'O2'}), 'denied', shipped, ['GUARD_DENIED'], ['请求冲突：同一请求的订单或数量不同。']),
  ]),
  conflict: scenario('conflict', '同标识只修改联系人也发生冲突', [SOURCE.retry, SOURCE.contact], shipped, [
    cmd('contact', IDS.ship, IDS.warehouse, shipInput({...first, contact: '周岚'}), 'denied', shipped, ['GUARD_DENIED'], ['请求冲突：同一请求的联系人不同。']),
  ]),
};
const oldShipment = {requestId: 'S0', orderId: 'O0', quantity: 2, contact: null};
const oldOrder = {orderId: 'O0', quantity: 2, delivered: 2, unitPrice: 5000, currentContact: null};
const beforeContact = {...opened, [IDS.orders]: [oldOrder, ...opened[IDS.orders]], [IDS.shipments]: [oldShipment],
  [IDS.receivables]: [{requestId: 'S0', orderId: 'O0', quantity: 2, amount: 10000}]};
const afterContact = {...shipped, [IDS.orders]: [oldOrder, ...shipped[IDS.orders]], [IDS.shipments]: [oldShipment, first],
  [IDS.receivables]: [...beforeContact[IDS.receivables], receivableA]};
const editedContact = {...afterContact, [IDS.orders]: [oldOrder, {...shipped[IDS.orders][0], currentContact: '周岚'}]};
CASES.history = scenario('history', '改当前联系人，回读事件时联系人和旧记录空值', [SOURCE.clarify, SOURCE.contact], beforeContact, [
  cmd('write', IDS.ship, IDS.warehouse, shipInput(first), 'allowed', afterContact),
  query('before-edit', IDS.shipmentsQuery, IDS.sales, [oldShipment, first]),
  cmd('edit', IDS.update, IDS.sales, {'contact.orderId': 'O1', 'contact.name': '周岚'}, 'allowed', editedContact),
  query('after-edit', IDS.shipmentsQuery, IDS.warehouse, [oldShipment, first]),
  query('unauthorized', IDS.shipmentsQuery, IDS.finance, null),
]);
CASES.access = scenario('access', '角色门禁在查询执行时生效，查询保持完整世界', [SOURCE.contact], finished, [
  query('orders-sales', IDS.ordersQuery, IDS.sales, finished[IDS.orders]),
  query('orders-warehouse', IDS.ordersQuery, IDS.warehouse, finished[IDS.orders]),
  query('orders-finance', IDS.ordersQuery, IDS.finance, null),
  query('shipments-sales', IDS.shipmentsQuery, IDS.sales, [first, last]),
  query('shipments-warehouse', IDS.shipmentsQuery, IDS.warehouse, [first, last]),
  query('shipments-finance', IDS.shipmentsQuery, IDS.finance, null),
  query('receivable-finance', IDS.receivableQuery, IDS.finance, [receivableA, receivableB]),
  query('receivable-sales', IDS.receivableQuery, IDS.sales, null),
  query('receivable-warehouse', IDS.receivableQuery, IDS.warehouse, null),
]);

export const FINAL_CASES = Object.entries(CASES).filter(([key]) => key !== 'historical').map(([, value]) => value);
export function declareCases(space, scenarios) {
  space.base.model.acceptance = scenarios.map(({name, acceptanceIds: [acceptanceId], sourceRefs}) => ({id: acceptanceId, text: name, scenarioIds: [], sourceRefs}));
  return space;
}
export function scenariosFor(space) {
  const criterion = new Set((space.base.model.acceptance ?? []).map(({id}) => id));
  return Object.values(CASES).filter(scenario => criterion.has(scenario.acceptanceIds[0]));
}
