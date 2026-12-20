import assert from 'node:assert/strict';
import test from 'node:test';
import {expandStructuralActionExpressions, reorderAcyclicActionExpressions, STRUCTURAL_ACTION_EXPRESSION_GUIDANCE} from '../server/requirements/space/hci/structural-action-expressions.mjs';

const ref = (index) => ({$expr: index});
const bool = (value) => ({op: 'literal', valueType: {kind: 'bool'}, value});
const text = (value) => ({op: 'literal', valueType: {kind: 'text'}, value});
const field = (id) => ({op: 'field', id});
const action = (fields = {}) => ({id: 'action.test', name: 'Test action', entityId: 'entity.test',
  sourceRefs: ['source.original'], inputFields: [], allowedRoles: ['role.clerk'], guard: null, effects: [], ...fields});

function invalid(value, definitions, path, message) {
  assert.throws(() => expandStructuralActionExpressions(value, definitions), error => {
    assert.equal(error.code, 'EVOLUTION_MODEL_PROPOSAL_INVALID');
    assert.equal(error.diagnostics[0].path, path);
    assert.match(error.message, message);
    return true;
  });
}

test('native action expands shared references without rewriting identifiers, lexical names or native values', () => {
  const rowType = {kind: 'record', fields: [{id: 'row.amount', valueType: {kind: 'integer', unit: '1'}, nullable: false, nonEmpty: false}]};
  const units = [{op: 'variable', name: 'same.row'}, {op: 'get', record: ref(0), fieldId: 'row.amount'},
    {op: 'record', valueType: rowType, fields: {'row.amount': ref(1)}}, field('field.test.rows'),
    {op: 'map', collection: ref(3), as: 'same.row', value: ref(2)}, bool(true), text('Saved.')];
  const author = action({guard: ref(5), effects: [{fieldId: 'field.test.rows', value: ref(4)}, {fieldId: 'field.saved', value: ref(5)}],
    notices: [{status: 'allowed', condition: ref(5), message: ref(6)}]});
  const before = structuredClone({author, units});
  const result = expandStructuralActionExpressions(author, units);
  const mapped = {op: 'map', collection: field('field.test.rows'), as: 'same.row', value: {op: 'record', valueType: rowType,
    fields: {'row.amount': {op: 'get', record: {op: 'variable', name: 'same.row'}, fieldId: 'row.amount'}}}};
  assert.deepEqual(result, action({guard: bool(true), effects: [{fieldId: 'field.test.rows', value: mapped},
    {fieldId: 'field.saved', value: bool(true)}], notices: [{status: 'allowed', condition: bool(true), message: text('Saved.')}] }));
  assert.deepEqual({author, units}, before);
  assert.notEqual(result.guard, result.effects[1].value);
  assert.notEqual(result.effects[0].value.value.valueType, rowType);
  assert.match(STRUCTURAL_ACTION_EXPRESSION_GUIDANCE, /expressionDefinitions/u);
});

test('legacy inline AST and nested native expressions can coexist with exact references', () => {
  const legacy = action({guard: {op: 'not', arg: bool(false)}});
  assert.deepEqual(expandStructuralActionExpressions(legacy), legacy);
  const expected = {op: 'in', arg: field('field.status'), options: [text('pending'), text('approved')]};
  const mixed = action({guard: {op: 'in', arg: field('field.status'), options: [text('pending'), ref(0)]}});
  assert.deepEqual(expandStructuralActionExpressions(mixed, [text('approved')]).guard, expected);
  const shallow = [{...text('pending')}, field('field.status'), {op: 'in', arg: ref(1), options: [ref(0)]}];
  assert.deepEqual(expandStructuralActionExpressions(action({guard: ref(2)}), shallow).guard,
    {...expected, options: [text('pending')]});
  invalid(action({guard: {op: 'in', arg: field('field.status'), options: [ref(0)]}}), [field('field.status')],
    '/expressionDefinitions/0', /literal/u);
});

test('action definitions accept inline native children while preserving the definition reference boundary', () => {
  const row = {op: 'variable', name: 'receiptRow'};
  const status = {op: 'get', record: row, fieldId: 'receipt.status'};
  const definitions = [text('accepted'), {op: 'in', arg: status, options: [text('pending'), ref(0)]}];
  assert.deepEqual(expandStructuralActionExpressions(action({guard: ref(1)}), definitions).guard, {
    op: 'in', arg: status, options: [text('pending'), text('accepted')],
  });

  const condition = {...definitions[1], arg: {...status, record: ref(2)}};
  invalid(action({guard: ref(1)}), [text('accepted'), condition, row],
    '/expressionDefinitions/1/arg/record', /earlier/u);
  invalid(action({guard: ref(0)}), [{op: 'in', arg: status, options: [row]}],
    '/expressionDefinitions/0/options/0', /literal/u);
});

test('undefined, forward, self and malformed references reject the action', () => {
  invalid(action({guard: ref(0)}), undefined, '/value/guard', /index/u);
  invalid(action({guard: ref(1)}), [bool(true)], '/value/guard', /index 1.+range for 1 action-local definitions.+zero-based/u);
  invalid(action({guard: ref(0)}), [{op: 'not', arg: ref(1)}, bool(false)], '/expressionDefinitions/0/arg', /earlier/u);
  invalid(action({guard: ref(0)}), [{op: 'not', arg: ref(0)}], '/expressionDefinitions/0/arg', /earlier/u);
  invalid(action({guard: ref('0')}), [bool(true)], '/value/guard', /integer/u);
  invalid(action({guard: {...ref(0), op: 'actorId'}}), [bool(true)], '/value/guard', /only/u);
  invalid(action({guard: ref(0)}), [ref(0)], '/expressionDefinitions/0', /alias/u);
});

test('cyclic and out-of-range action references report the exact definition and operand', () => {
  const definitions = [text('transfer-1'), {op: 'variable', name: 'row'}, {op: 'get', record: ref(3), fieldId: 'transferId'},
    {op: 'compare', operator: 'eq', left: ref(2), right: ref(0)}];
  invalid(action({guard: ref(2)}), definitions, '/expressionDefinitions/2/record',
    /Definition 2 \(get\) references index 3 \(compare\).+earlier expression index.+0: literal.+1: variable/u);
  const outOfRange = [...definitions];
  outOfRange[2] = {...outOfRange[2], record: ref(4)};
  invalid(action({guard: ref(2)}), outOfRange, '/expressionDefinitions/2/record',
    /index 4 is out of range for 4 action-local definitions/u);
});

test('unreferenced definitions are discarded without changing the action', () => {
  const output = expandStructuralActionExpressions(action({guard: ref(1)}), [bool(false), bool(true)]);
  assert.deepEqual(output, action({guard: bool(true)}));
});

test('reference markers outside native expression slots and unknown native keys are rejected', () => {
  invalid(action({allowedRoles: [ref(0)]}), [bool(true)], '/value/allowedRoles/0', /expression position/u);
  invalid(action({guard: {op: 'literal', valueType: {kind: 'text'}, value: ref(0)}}), [text('x')],
    '/value/guard/value', /expression position/u);
  invalid(action({effects: [{fieldId: ref(0), value: bool(true)}]}), [text('x')], '/value/effects/0/fieldId', /expression position/u);
  invalid(action({guard: ref(0)}), [{op: 'literal', valueType: {kind: 'bool'}, value: true, extra: 'value'}],
    '/expressionDefinitions/0/extra', /Unknown/u);
  invalid(action({guard: ref(0)}), [{op: 'input', id: 'input.undeclared'}], '/expressionDefinitions/0/op', /native/u);
  invalid(action({notices: [{status: 'allowed', condition: null, message: ref(0), extra: true}]}), [text('x')],
    '/value/notices/0/extra', /Unknown/u);
});

test('reference expansion enforces depth, node and byte budgets before returning native data', () => {
  const chain = [bool(true), ...Array.from({length: 32}, (_, index) => ({op: 'not', arg: ref(index)}))];
  assert.throws(() => expandStructuralActionExpressions(action({guard: ref(chain.length - 1)}), chain), /depth/u);
  const fanout = [bool(true), ...Array.from({length: 12}, (_, index) => ({op: 'all', args: [ref(index), ref(index)]}))];
  assert.throws(() => expandStructuralActionExpressions(action({guard: ref(fanout.length - 1)}), fanout), /node/u);
  const longText = text('x'.repeat(600_000));
  assert.throws(() => expandStructuralActionExpressions(action({guard: ref(1)}), [longText,
    {op: 'compare', operator: 'eq', left: ref(0), right: ref(0)}]), /byte/u);
});

test('reorderAcyclicActionExpressions deterministically orders acyclic forward references without mutating input', () => {
  const rowType = {kind: 'record', fields: [{id: 'id', valueType: {kind: 'text'}, nullable: false, nonEmpty: false}]};
  const definitions = [
    {op: 'list', elementType: rowType, items: [ref(1)]},
    {op: 'record', valueType: rowType, fields: {id: ref(2)}},
    text('T-1'),
  ];
  const value = action({effects: [{fieldId: 'field.test.rows', value: ref(0)}]});
  const snapshot = structuredClone({value, definitions});
  const ordered = reorderAcyclicActionExpressions(value, definitions);
  assert.deepEqual({value, definitions}, snapshot);
  const expanded = expandStructuralActionExpressions(ordered.value, ordered.definitions);
  assert.deepEqual(expanded, action({
    effects: [{fieldId: 'field.test.rows', value: {op: 'list', elementType: rowType, items: [{op: 'record', valueType: rowType, fields: {id: text('T-1')}}]}}],
  }));
});

test('reorderAcyclicActionExpressions leaves cyclic and self-referential definitions untouched so strict expansion rejects them', () => {
  const cyclic = [{op: 'not', arg: ref(1)}, {op: 'not', arg: ref(0)}];
  const orderedCycle = reorderAcyclicActionExpressions(action({guard: ref(0)}), cyclic);
  invalid(orderedCycle.value, orderedCycle.definitions, '/expressionDefinitions/0/arg', /earlier/u);

  const selfRef = [{op: 'not', arg: ref(0)}];
  const orderedSelf = reorderAcyclicActionExpressions(action({guard: ref(0)}), selfRef);
  invalid(orderedSelf.value, orderedSelf.definitions, '/expressionDefinitions/0/arg', /earlier/u);
});