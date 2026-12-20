import test from 'node:test';
import assert from 'node:assert/strict';
import {browserBusinessService} from '../server/harness/application-scaffold-seeder.mjs';
import {evaluateExpressionV2, validateExpressionV2, dividedIntegerUnit} from '../server/requirements/value-language-v2.mjs';
import {compileExpression} from '../server/requirements/space/drafting/draft-schema.mjs';
import {sheetValues} from '../server/requirements/space/worksheet.mjs';

const intSym = (id, unit = '1') => ({id, kind: 'field', valueType: {kind: 'integer', unit}, nullable: false, nonEmpty: false});
const intLit = (value, unit = '1') => ({op: 'literal', valueType: {kind: 'integer', unit}, value});
const arith = (operator, left, right) => ({op: 'arithmetic', operator, left, right});

// Import the production scaffold interpreter. No expression or user data is code.
const bundle = browserBusinessService({model:{constraints:[{id:'c', text:'limit',condition:{op:'literal',value:false}}],actions:[{id:'a',effects:[]}]}});
const runtime = await import('data:text/javascript;base64,' + Buffer.from(
  `const bundle = {specification:${JSON.stringify(bundle.specification)}};\n${bundle.source}\nexport {evaluate,runCommand};`
).toString('base64'));
const scaffoldArithEval = (op, a, b) => runtime.evaluate(arith(op, intLit(a), intLit(b)), {});

test('value-language-v2 supports divFloor, divCeil, mod, min, max and matches worksheet rational semantics', () => {
  const plan = {
    kind: 'worksheet',
    inputs: [{key: 'm', label: 'Minutes', min: 0, whole: true}],
    outputs: [
      {key: 'up', label: 'Up', formula: 'ceil(m/30)', digits: 0},
      {key: 'down', label: 'Down', formula: 'floor(m/30)', digits: 0},
      {key: 'fee', label: 'Fee', formula: 'ceil(m/30)*20', digits: 0},
      {key: 'lo', label: 'Lo', formula: 'min(m,30)', digits: 0},
      {key: 'hi', label: 'Hi', formula: 'max(m,30)', digits: 0},
    ],
  };

  for (const m of [0, 1, 29, 30, 31, 59, 60, 61]) {
    const expected = sheetValues(plan, {m: m * 1000}).text;
    const up = evaluateExpressionV2(arith('divCeil', intLit(m), intLit(30)));
    const down = evaluateExpressionV2(arith('divFloor', intLit(m), intLit(30)));
    const fee = evaluateExpressionV2(arith('multiply', arith('divCeil', intLit(m), intLit(30)), intLit(20)));
    const lo = evaluateExpressionV2(arith('min', intLit(m), intLit(30)));
    const hi = evaluateExpressionV2(arith('max', intLit(m), intLit(30)));
    assert.equal(up.value.value, Number(expected.up), `divCeil(${m}, 30)`);
    assert.equal(down.value.value, Number(expected.down), `divFloor(${m}, 30)`);
    assert.equal(fee.value.value, Number(expected.fee), `fee(${m})`);
    assert.equal(lo.value.value, Number(expected.lo), `min(${m}, 30)`);
    assert.equal(hi.value.value, Number(expected.hi), `max(${m}, 30)`);
    // Parity with portable scaffold arithmetic
    assert.equal(scaffoldArithEval('divCeil', m, 30), up.value.value);
    assert.equal(scaffoldArithEval('divFloor', m, 30), down.value.value);
    assert.equal(scaffoldArithEval('min', m, 30), lo.value.value);
    assert.equal(scaffoldArithEval('max', m, 30), hi.value.value);
  }
});

test('negative integer division and modulo follow exact mathematical floor/ceil semantics across trial and scaffold', () => {
  const cases = [
    [-1, 30, -1, 0, 29],
    [-30, 30, -1, -1, 0],
    [-31, 30, -2, -1, 29],
    [1, -30, -1, 0, -29],
    [-31, -30, 1, 2, -1],
    [0, 30, 0, 0, 0],
    [31, 30, 1, 2, 1],
  ];
  for (const [a, b, expFloor, expCeil, expMod] of cases) {
    assert.equal(evaluateExpressionV2(arith('divFloor', intLit(a), intLit(b))).value.value, expFloor);
    assert.equal(evaluateExpressionV2(arith('divCeil', intLit(a), intLit(b))).value.value, expCeil);
    assert.equal(evaluateExpressionV2(arith('mod', intLit(a), intLit(b))).value.value, expMod);
    assert.equal(scaffoldArithEval('divFloor', a, b), expFloor);
    assert.equal(scaffoldArithEval('divCeil', a, b), expCeil);
    assert.equal(scaffoldArithEval('mod', a, b), expMod);
  }
});

test('division by zero is blocked cleanly in trial and throws EvalError in portable scaffold', () => {
  for (const op of ['divFloor', 'divCeil', 'mod']) {
    const res = evaluateExpressionV2(arith(op, intLit(30), intLit(0)));
    assert.equal(res.kind, 'blocked');
    assert.equal(res.diagnostics[0].code, 'DIVISION_BY_ZERO');
    assert.throws(() => scaffoldArithEval(op, 30, 0), /division by zero/);
  }
});

test('draft-schema compiles new arithmetic operators and enforces dimensional units', () => {
  assert.equal(dividedIntegerUnit('min', 'min'), '1');
  assert.equal(dividedIntegerUnit('CNY', '1'), 'CNY');
  assert.equal(dividedIntegerUnit('CNY', 'min'), null);

  const fields = new Map([
    ['m', {type: 'integer', unit: 'min'}],
    ['c', {type: 'integer', unit: 'CNY'}],
    ['n', {type: 'integer', unit: '1'}],
  ]);

  const okRatio = compileExpression({divCeil: [{field: 'm'}, {literal: {type: 'integer', unit: 'min', value: 30}}]}, {fields});
  assert.deepEqual(okRatio.diagnostics, []);
  assert.deepEqual(okRatio.type, {kind: 'integer', unit: '1'});
  assert.deepEqual(okRatio.ast.operator, 'divCeil');

  const okPreserved = compileExpression({divFloor: [{field: 'c'}, {field: 'n'}]}, {fields});
  assert.deepEqual(okPreserved.diagnostics, []);
  assert.deepEqual(okPreserved.type, {kind: 'integer', unit: 'CNY'});

  const badDiv = compileExpression({divCeil: [{field: 'c'}, {field: 'm'}]}, {fields});
  assert.equal(badDiv.diagnostics[0].code, 'DRAFT_TYPE_MISMATCH');

  const badMod = compileExpression({mod: [{field: 'c'}, {field: 'm'}]}, {fields});
  assert.equal(badMod.diagnostics[0].code, 'DRAFT_TYPE_MISMATCH');

  const badMin = compileExpression({min: [{field: 'c'}, {field: 'm'}]}, {fields});
  assert.equal(badMin.diagnostics[0].code, 'DRAFT_TYPE_MISMATCH');

  const v2Bad = validateExpressionV2(arith('divCeil', {op: 'field', id: 'c'}, {op: 'field', id: 'm'}), {
    symbols: [intSym('c', 'CNY'), intSym('m', 'min')],
  });
  assert.equal(v2Bad.diagnostics[0].code, 'TYPE_MISMATCH');
});

test('portable interpreter rejects overflow and projects the constraint reason', () => {
  assert.throws(() => scaffoldArithEval('multiply', Number.MAX_SAFE_INTEGER, 2), /overflow/);
  const result = runtime.runCommand('a', {world:{}});
  assert.equal(result.status,'denied');
  assert.deepEqual(result.notices,['limit']);
});
