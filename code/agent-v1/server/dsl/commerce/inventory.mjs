export const INVENTORY_COMMANDS = Object.freeze(['inventory.receive', 'inventory.adjust', 'inventory.outbound.create', 'inventory.reserve', 'inventory.deliver', 'inventory.cancel']);

const own = (value, key) => value !== null && typeof value === 'object' && Object.hasOwn(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
function fail(code, message = code, details) { const error = new Error(message); error.code = code; if (details) error.details = details; throw error; }
function exact(value, required, optional = [], code = 'INPUT_INVALID') { if (!object(value) || required.some(key => !own(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) fail(code); }
function integer(value, minimum = 0, code = 'QUANTITY_INVALID') { if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum) fail(code); return value; }
function add(left, right) { const result = left + right; if (!Number.isSafeInteger(result)) fail('QUANTITY_OVERFLOW'); return result; }
const stockKey = (productId, lotId) => JSON.stringify([productId, lotId ?? null]);
const sum = values => values.reduce((total, value) => add(total, integer(value)), 0);

function productFor(state, productId) {
  if (!id(productId) || !own(state.products, productId)) fail('PRODUCT_NOT_FOUND');
  const product = state.products[productId];
  if (!object(product) || product.id !== productId || !['none', 'lot', 'serial'].includes(product.tracking) || !text(product.uom)) fail('PRODUCT_INVALID');
  return product;
}
function quantityLine(state, policy, line, {allowMissingLot = false, existingLot = false, quantityField = 'quantityTicks', allowZero = false} = {}) {
  const product = productFor(state, line.productId);
  if (line.uom !== product.uom) fail('UOM_MISMATCH');
  if (!Number.isSafeInteger(policy.quantityScale) || policy.quantityScale <= 0 || product.quantityScale !== policy.quantityScale || line.quantityScale !== product.quantityScale) fail('QUANTITY_SCALE_MISMATCH');
  integer(line[quantityField], allowZero ? 0 : 1);
  const lotId = line.lotId ?? null;
  if (product.tracking === 'none' && lotId !== null) fail('LOT_NOT_APPLICABLE');
  if (lotId !== null && !id(lotId)) fail('LOT_INVALID');
  if (product.tracking !== 'none' && lotId === null && !allowMissingLot) fail('LOT_REQUIRED');
  if (product.tracking === 'serial' && line[quantityField] !== 0 && line[quantityField] !== product.quantityScale) fail('SERIAL_QUANTITY_INVALID');
  if (existingLot && product.tracking !== 'none' && lotId !== null && !own(state.stock, stockKey(product.id, lotId))) fail('LOT_NOT_FOUND');
  return {...line, lotId};
}
function validateStock(row, product, lotId) {
  if (!object(row) || row.productId !== product.id || row.lotId !== lotId || row.uom !== product.uom || row.quantityScale !== product.quantityScale || !Number.isSafeInteger(row.onHandTicks) || !object(row.reservations)) fail('STOCK_INVALID');
  sum(Object.values(row.reservations));
  return row;
}
function getStock(state, productId, lotId, create = false) {
  const product = productFor(state, productId), key = stockKey(productId, lotId);
  if (!own(state.stock, key)) {
    if (!create) return null;
    state.stock[key] = {productId, lotId, uom: product.uom, quantityScale: product.quantityScale, onHandTicks: 0, reservations: {}, provenance: []};
  }
  return validateStock(state.stock[key], product, lotId);
}
function movement(line, quantityTicks, from, to) { return {productId: line.productId, lotId: line.lotId, quantityTicks, uom: line.uom, quantityScale: line.quantityScale, from, to}; }
function newOutbound(state, {orderId = null, ownerId, customerId, lines, parentOutboundId = null, now, scheduledAt}) {
  integer(state.sequence.outbound, 0, 'STATE_INVALID');
  const sequence = add(state.sequence.outbound, 1), id = 'outbound.' + sequence;
  if (own(state.outbounds, id)) fail('OUTBOUND_EXISTS');
  state.sequence.outbound = sequence;
  return state.outbounds[id] = {id, number: 'WH/OUT/' + String(sequence).padStart(5, '0'), orderId, ownerId, customerId, status: 'draft', sourceLocation: 'WH/Stock', destinationLocation: 'Customers', lines, backorderId: null, parentOutboundId, createdAt: now, ...(scheduledAt === undefined ? {} : {scheduledAt})};
}
function outboundFor(state, outboundId) {
  if (!id(outboundId) || !own(state.outbounds, outboundId)) fail('OUTBOUND_NOT_FOUND');
  const outbound = state.outbounds[outboundId];
  if (outbound.status === 'done') fail('OUTBOUND_DONE');
  if (outbound.status === 'cancelled') fail('OUTBOUND_CANCELLED');
  if (!['draft', 'ready', 'partial', 'waiting'].includes(outbound.status) || !Array.isArray(outbound.lines) || !outbound.lines.length || new Set(outbound.lines.map(line => line.productId)).size !== outbound.lines.length) fail('OUTBOUND_INVALID');
  return outbound;
}
function reservationStatus(lines) { return lines.every(line => line.reservedTicks === line.quantityTicks) ? 'ready' : lines.some(line => line.reservedTicks > 0) ? 'partial' : 'waiting'; }
function release(state, outbound) {
  for (const row of Object.values(state.stock)) if (own(row.reservations, outbound.id)) delete row.reservations[outbound.id];
  for (const line of outbound.lines) line.reservedTicks = 0;
}

function receive(state, input, actor, policy, now) {
  exact(input, ['receiptId', 'sourceRef', 'lines']);
  if (!id(input.receiptId) || !text(input.sourceRef) || !Array.isArray(input.lines) || !input.lines.length) fail('INPUT_INVALID');
  if (own(state.receipts, input.receiptId)) fail('RECEIPT_EXISTS');
  const seen = new Set();
  const lines = input.lines.map(line => {
    exact(line, ['productId', 'quantityTicks', 'uom', 'quantityScale', 'lotId']);
    const normalized = quantityLine(state, policy, line), key = stockKey(normalized.productId, normalized.lotId);
    if (seen.has(key)) fail('DUPLICATE_STOCK_LINE'); seen.add(key);
    return normalized;
  });
  const movements = [];
  for (const line of lines) {
    const product = productFor(state, line.productId);
    const existing = getStock(state, line.productId, line.lotId);
    if (product.tracking === 'serial' && existing) fail('SERIAL_ALREADY_EXISTS');
    const row = existing ?? getStock(state, line.productId, line.lotId, true);
    row.onHandTicks = add(row.onHandTicks, line.quantityTicks);
    row.provenance ??= [];
    row.provenance.push({receiptId: input.receiptId, sourceRef: input.sourceRef, actorId: actor.id, receivedAt: now, quantityTicks: line.quantityTicks});
    movements.push(movement(line, line.quantityTicks, 'Vendors', 'WH/Stock'));
  }
  state.receipts[input.receiptId] = {id: input.receiptId, sourceRef: input.sourceRef, status: 'done', actorId: actor.id, receivedAt: now, lines};
  return {receiptId: input.receiptId, status: 'done', movements};
}
function adjust(state, input, actor, policy, now) {
  exact(input, ['productId', 'lotId', 'countedTicks', 'uom', 'quantityScale', 'reason']);
  if (!text(input.reason)) fail('ADJUSTMENT_REASON_REQUIRED');
  const line = quantityLine(state, policy, input, {quantityField: 'countedTicks', allowZero: true, existingLot: true});
  const row = getStock(state, line.productId, line.lotId, true), beforeTicks = row.onHandTicks;
  if (input.countedTicks < sum(Object.values(row.reservations))) fail('RESERVATION_CONFLICT');
  const differenceTicks = add(input.countedTicks, -beforeTicks);
  row.onHandTicks = input.countedTicks;
  row.adjustments ??= [];
  row.adjustments.push({countedTicks: input.countedTicks, beforeTicks, differenceTicks, reason: input.reason, actorId: actor.id, adjustedAt: now});
  return {productId: line.productId, lotId: line.lotId, beforeTicks, countedTicks: input.countedTicks, differenceTicks, reason: input.reason, movements: differenceTicks ? [movement(line, Math.abs(differenceTicks), differenceTicks > 0 ? 'Inventory adjustment' : 'WH/Stock', differenceTicks > 0 ? 'WH/Stock' : 'Inventory adjustment')] : []};
}
function create(state, input, actor, policy, now) {
  exact(input, ['customerId', 'lines'], ['scheduledAt']);
  if (!id(input.customerId) || !own(state.customers, input.customerId)) fail('CUSTOMER_NOT_FOUND');
  if (input.scheduledAt !== undefined && (!text(input.scheduledAt) || !Number.isFinite(Date.parse(input.scheduledAt)))) fail('SCHEDULE_INVALID');
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100) fail('INPUT_INVALID');
  const seen = new Set();
  const lines = input.lines.map(line => {
    exact(line, ['productId', 'quantityTicks', 'uom', 'quantityScale', 'lotId']);
    const normalized = quantityLine(state, policy, line, {allowMissingLot: true, existingLot: true});
    if (seen.has(line.productId)) fail('DUPLICATE_PRODUCT'); seen.add(line.productId);
    return {...normalized, reservedTicks: 0, deliveredTicks: 0};
  });
  const outbound = newOutbound(state, {ownerId: actor.id, customerId: input.customerId, lines, now, scheduledAt: input.scheduledAt});
  return {outboundId: outbound.id, number: outbound.number, status: outbound.status};
}
function reserve(state, input, policy) {
  exact(input, ['outboundId'], ['lotSelections']);
  const outbound = outboundFor(state, input.outboundId);
  const selections = input.lotSelections ?? [];
  if (!Array.isArray(selections) || selections.some(line => !object(line)) || new Set(selections.map(line => line.productId)).size !== selections.length) fail('INPUT_INVALID');
  for (const selection of selections) {
    exact(selection, ['productId', 'lotId']);
    const line = outbound.lines.find(line => line.productId === selection.productId);
    if (!line) fail('DELIVERY_LINES_INVALID');
    if (line.reservedTicks > 0 && line.lotId !== selection.lotId) fail('RESERVATION_CONFLICT');
    line.lotId = selection.lotId;
  }
  for (const line of outbound.lines) {
    quantityLine(state, policy, line, {existingLot: true});
    const row = getStock(state, line.productId, line.lotId);
    if (!row) { line.reservedTicks = 0; continue; }
    const other = sum(Object.entries(row.reservations).filter(([owner]) => owner !== outbound.id).map(([, ticks]) => ticks));
    const available = Math.max(0, add(row.onHandTicks, -other));
    const reserved = Math.min(line.quantityTicks, available);
    if (reserved > 0) row.reservations[outbound.id] = reserved; else delete row.reservations[outbound.id];
    line.reservedTicks = reserved;
  }
  outbound.status = reservationStatus(outbound.lines);
  return {outboundId: outbound.id, status: outbound.status, lines: structuredClone(outbound.lines)};
}

function deliver(state, input, actor, policy, now) {
  exact(input, ['outboundId', 'lines', 'backorder', 'overPhysicalConfirmed']);
  if (!['create', 'cancel'].includes(input.backorder) || typeof input.overPhysicalConfirmed !== 'boolean') fail('INPUT_INVALID');
  const outbound = outboundFor(state, input.outboundId);
  if (outbound.status === 'draft') fail('OUTBOUND_NOT_CONFIRMED');
  if (!Array.isArray(input.lines) || input.lines.some(line => !object(line)) || input.lines.length !== outbound.lines.length || new Set(input.lines.map(line => line.productId)).size !== input.lines.length) fail('DELIVERY_LINES_INVALID');
  const actual = new Map();
  const warnings = [];
  for (const inputLine of input.lines) {
    exact(inputLine, ['productId', 'actualTicks', 'lotId'], [], 'DELIVERY_LINES_INVALID');
    const line = outbound.lines.find(line => line.productId === inputLine.productId);
    if (!line || line.lotId !== inputLine.lotId) fail('DELIVERY_LINES_INVALID');
    quantityLine(state, policy, line, {existingLot: true});
    integer(inputLine.actualTicks);
    const product = productFor(state, line.productId);
    if (product.tracking === 'serial' && inputLine.actualTicks !== 0 && inputLine.actualTicks !== product.quantityScale) fail('SERIAL_QUANTITY_INVALID');
    if (!policy.allowOverDemand && inputLine.actualTicks > line.quantityTicks) fail('DELIVERY_EXCEEDS_DEMAND');
    const row = getStock(state, line.productId, line.lotId);
    const other = row ? sum(Object.entries(row.reservations).filter(([owner]) => owner !== outbound.id).map(([, ticks]) => ticks)) : 0;
    const physical = row?.onHandTicks ?? 0;
    if (inputLine.actualTicks > Math.max(0, add(physical, -other)) && other > 0) fail('RESERVATION_CONFLICT', 'Another outbound owns the unavailable stock.', {productId: line.productId, reservedByOthersTicks: other});
    if (inputLine.actualTicks > Math.max(physical, 0)) warnings.push({productId: line.productId, lotId: line.lotId, location: 'WH/Stock', availableTicks: physical, requestedTicks: inputLine.actualTicks, uom: line.uom, quantityScale: line.quantityScale});
    actual.set(line.productId, inputLine.actualTicks);
  }
  if (warnings.length && !input.overPhysicalConfirmed) fail('OVER_PHYSICAL_CONFIRMATION_REQUIRED', 'Explicit insufficient-stock confirmation is required.', {warning: warnings[0], warnings});
  if (warnings.length && (!(Array.isArray(actor.roles) || actor.roles instanceof Set) || ![...actor.roles].includes(policy.overDeliveryRole))) fail('OVER_PHYSICAL_NOT_AUTHORIZED');
  if (input.lines.every(line => line.actualTicks === 0)) fail('DELIVERY_QUANTITY_REQUIRED');
  const remainder = [], movements = [], cancelledRemainderTicks = {};
  for (const line of outbound.lines) {
    const delivered = actual.get(line.productId), remaining = Math.max(0, line.quantityTicks - delivered);
    const row = getStock(state, line.productId, line.lotId, true);
    const reserved = row.reservations[outbound.id] ?? 0;
    row.onHandTicks = add(row.onHandTicks, -delivered);
    delete row.reservations[outbound.id];
    line.reservedTicks = 0; line.deliveredTicks = delivered;
    if (delivered) movements.push(movement(line, delivered, 'WH/Stock', 'Customers'));
    if (remaining > 0) {
      if (input.backorder === 'create') remainder.push({...line, quantityTicks: remaining, deliveredTicks: 0, reservedTicks: Math.min(remaining, Math.max(0, reserved - delivered))});
      else cancelledRemainderTicks[line.productId] = remaining;
    }
  }
  let backorder = null;
  if (remainder.length) {
    backorder = newOutbound(state, {orderId: outbound.orderId, ownerId: outbound.ownerId, customerId: outbound.customerId, lines: remainder, parentOutboundId: outbound.id, now});
    backorder.status = reservationStatus(remainder);
    for (const line of remainder) if (line.reservedTicks) getStock(state, line.productId, line.lotId).reservations[backorder.id] = line.reservedTicks;
    outbound.backorderId = backorder.id;
  }
  Object.assign(outbound, {status: 'done', completedAt: now, backorderChoice: input.backorder, cancelledRemainderTicks, overPhysicalConfirmed: warnings.length > 0 && input.overPhysicalConfirmed});
  if (outbound.orderId !== null && outbound.orderId !== undefined) {
    if (!own(state.orders, outbound.orderId)) fail('ORDER_NOT_FOUND');
    const order = state.orders[outbound.orderId];
    order.deliveredTicks ??= {};
    for (const line of outbound.lines) order.deliveredTicks[line.productId] = add(order.deliveredTicks[line.productId] ?? 0, line.deliveredTicks);
    order.deliveryStatus = order.lines.every(line => (order.deliveredTicks[line.productId] ?? 0) >= line.quantityTicks) ? 'full' : Object.values(order.deliveredTicks).some(ticks => ticks > 0) ? 'partial' : 'unshipped';
  }
  return {outboundId: outbound.id, status: 'done', backorderId: backorder?.id ?? null, cancelledRemainderTicks, movements, ...(warnings.length ? {confirmedWarning: warnings} : {})};
}
function cancel(state, input, now) {
  exact(input, ['outboundId', 'reason']);
  if (!text(input.reason)) fail('CANCEL_REASON_REQUIRED');
  const outbound = outboundFor(state, input.outboundId);
  release(state, outbound);
  Object.assign(outbound, {status: 'cancelled', cancelledAt: now, cancelReason: input.reason});
  return {outboundId: outbound.id, status: 'cancelled'};
}

/** Mutates only the caller's transaction draft, and only after the whole reducer succeeds. */
export function applyInventory(commandId, {state, input, actor, policy, now}) {
  if (!INVENTORY_COMMANDS.includes(commandId)) fail('COMMAND_UNSUPPORTED');
  if (!object(state) || !object(policy) || !id(actor?.id) || !text(now) || !Number.isFinite(Date.parse(now))) fail('TRUSTED_CONTEXT_INVALID');
  if (typeof policy.allowOverDemand !== 'boolean' || !id(policy.overDeliveryRole)) fail('POLICY_INVALID');
  for (const field of ['products', 'customers', 'stock', 'outbounds', 'orders', 'receipts', 'sequence']) if (!object(state[field])) fail('STATE_INVALID');
  const next = structuredClone(state);
  let result;
  switch (commandId) {
    case 'inventory.receive': result = receive(next, input, actor, policy, now); break;
    case 'inventory.adjust': result = adjust(next, input, actor, policy, now); break;
    case 'inventory.outbound.create': result = create(next, input, actor, policy, now); break;
    case 'inventory.reserve': result = reserve(next, input, policy); break;
    case 'inventory.deliver': result = deliver(next, input, actor, policy, now); break;
    case 'inventory.cancel': result = cancel(next, input, now); break;
  }
  Object.assign(state, next);
  return {result};
}
