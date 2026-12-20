import {canonicalHash} from '../../server/requirements/identity.mjs';

// Test providers use the actual declarations/unit wire protocol. Keep the native
// business fixtures readable without adding a native-response production path.
export function modelingResponses(nativeDraft, {unitId = 'unit.behavior'} = {}) {
  const draft = structuredClone(nativeDraft);
  const sections = ['actions', 'queries', 'scenarios', 'invariants'];
  const owned = Object.fromEntries(sections.map(section => [section, draft[section] ?? []]));
  for (const section of sections) draft[section] = [];
  const declarations = {schema: 'aisep-requirements-modeling-declarations/1', draft,
    units: [{id: unitId, actionIds: owned.actions.map(item => item.id), queryIds: owned.queries.map(item => item.id),
      scenarioIds: owned.scenarios.map(item => item.id), invariantIds: owned.invariants.map(item => item.id)}]};
  const nodes = [];
  const refs = fields => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, expression(value)]));
  function expression(value) {
    const [op] = Object.keys(value);
    const body = value[op], node = {id: `n${nodes.length}`, op};
    nodes.push(node);
    if (op === 'field') node.fieldId = body;
    else if (op === 'input') node.inputFieldId = body;
    else if (op === 'literal') Object.assign(node, body);
    else if (op === 'actorId') { /* No operands. */ }
    else if (op === 'var') node.name = body;
    else if (['add', 'sub', 'mul'].includes(op)) [node.left, node.right] = body.map(expression);
    else if (op === 'compare') [node.operator, node.left, node.right] = [body[0], expression(body[1]), expression(body[2])];
    else if (op === 'and' || op === 'or') node.args = body.map(expression);
    else if (op === 'not') node.arg = expression(body);
    else if (op === 'if') [node.condition, node.then, node.else] = body.map(expression);
    else if (op === 'get') Object.assign(node, {record: expression(body.record), fieldId: body.fieldId});
    else if (op === 'update') Object.assign(node, {record: expression(body.record), fields: refs(body.fields)});
    else if (['some', 'every', 'filter', 'map'].includes(op)) {
      const key = op === 'map' ? 'value' : 'where';
      Object.assign(node, {from: expression(body.from), as: body.as, [key]: expression(body[key])});
    } else if (op === 'only' || op === 'count') node.from = expression(body);
    else if (op === 'appendRecord') node.fields = refs(body);
    else if (['hasKey', 'readByKey', 'updateByKey'].includes(op)) {
      Object.assign(node, {from: expression(body.from), key: refs(body.key)});
      if (op === 'readByKey') node.fieldId = body.fieldId;
      if (op === 'updateByKey') node.fields = refs(body.fields);
    } else throw new Error(`Unsupported native expression in modeling test fixture: ${op}`);
    return node.id;
  }
  for (const action of owned.actions) {
    if (action.guard != null) action.guard = expression(action.guard);
    for (const effect of action.effects ?? []) effect.expr = expression(effect.expr);
    for (const notice of action.notices ?? []) if (notice.condition != null) notice.condition = expression(notice.condition);
  }
  for (const invariant of owned.invariants) invariant.condition = expression(invariant.condition);
  const unit = {schema: 'aisep-requirements-modeling-unit/1', unitId,
    declarationsHash: canonicalHash(declarations), nodes, ...owned};
  return [declarations, unit];
}
