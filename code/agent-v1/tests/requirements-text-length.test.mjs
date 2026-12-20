import assert from 'node:assert/strict';
import {test} from 'node:test';
import {evaluateExpressionV2, validateExpressionV2} from '../server/requirements/value-language-v2.mjs';
import {compileExpression} from '../server/requirements/space/drafting/draft-schema.mjs';
import {directTextLimits} from '../server/requirements/text-limits.mjs';
import {textLimitHint} from '../ui/shared/trial-text.js';

const id = 'shipping.note';
const expr = {op:'textLength',arg:{op:'field',id}};
const symbol = {id,kind:'field',valueType:{kind:'text'},nullable:false,nonEmpty:false};
const symbols = [symbol];
const evaluate = (value,budget) => evaluateExpressionV2(expr, {symbols,values:{[id]:{kind:'known',value}},budget});

test('input hints combine direct constraints only, never a conditional, disjunction, negation or stored field', () => {
  const compare = (operator,n,left = expr) => ({op:'compare',operator,left,right:{op:'literal',value:n,valueType:{kind:'integer',unit:'1'}}});
  const guarded = compare('lte',3);
  const reversed = {op:'compare',operator:'lt',left:guarded.right,right:expr};
  const inputFields = [symbol];
  const guard = {op:'all',args:[{op:'nonBlank',arg:expr.arg},reversed,{op:'all',args:[compare('lte',50),compare('lt',11)]},
    {op:'any',args:[guarded,compare('eq',3)]}, {op:'not',arg:guarded}, {op:'if',condition:guarded,then:guarded,else:guarded},
    compare('lte',2,{op:'textLength',arg:{op:'field',id:'other'}})]};
  assert.deepEqual(directTextLimits({inputFields,guard}),{[id]:{min:4,max:10}});
  assert.deepEqual(directTextLimits({inputFields,guard:{op:'any',args:[guarded,reversed]}}),{});
  assert.deepEqual(directTextLimits({inputFields,guard:compare('eq',6)}),{[id]:{min:6,max:6}});
});

test('textLength counts trimmed Unicode code points without normalizing combining marks', () => {
  assert.deepEqual(validateExpressionV2(expr,{symbols}).type,{baseType:{kind:'integer',unit:'1'},nullable:false});
  for (const [value,size] of [['',0],['\u3000\t \n',0],['  货 🚲  ',3],['e\u0301',2],['é',1],['🚲',1]]) {
    assert.deepEqual(evaluate(value),{kind:'value',value:{kind:'known',value:size}});
    const hint = textLimitHint({min:1,max:2},value,'zh-CN');
    assert.equal(hint.outside, size < 1 || size > 2);
    assert.ok(hint.text.includes(`已输入 ${size} · 要求 1–2`));
  }
});

test('textLength rejects nullable, unavailable, and non-text operands and charges the full input', () => {
  for (const override of [{nullable:true},{valueType:{kind:'bool'}}]) {
    const {diagnostics} = validateExpressionV2(expr,{symbols:[{...symbol,...override}]});
    assert.equal(diagnostics[0].code,'TYPE_MISMATCH');
  }
  assert.equal(evaluateExpressionV2(expr,{symbols}).diagnostics[0].code,'DATA_UNAVAILABLE');
  assert.equal(evaluate(123).diagnostics[0].code,'TYPE_MISMATCH');
  let units;
  const limited = evaluate(' 🚲 ',{spendTextUnits(n) { units = n; return {code:'RESOURCE_LIMIT'}; }});
  assert.equal(units,4);
  assert.equal(limited.diagnostics[0].code,'RESOURCE_LIMIT');
});

test('a draft length guard uses a dimensionless integer and rejects a quantity in kilograms', () => {
  const compile = unit => compileExpression({compare:['lte',{textLength:{input:id}},{literal:{type:'integer',unit,value:2}}]},
    {inputs:new Map([[id,{type:'text'}]])});
  const guard = compile('1');
  assert.deepEqual(guard.diagnostics,[]);
  assert.deepEqual(guard.ast.left,expr);
  assert.equal(compile('kg').diagnostics[0].code,'DRAFT_TYPE_MISMATCH');
});
