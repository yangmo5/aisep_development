import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice } from './example.mjs';

const qty = ['input','qty'];
function sample(guard, limits = {}) {
  const c = example();
  Object.assign(c.commands[0].input[0], limits);
  c.commands[0].guard = guard;
  return c;
}
function projected(guard, limits) {
  using kernel = openKernel(sample(guard, limits));
  return kernel.caps(alice).commands[0].bounds?.qty;
}

test('command bounds intersect integer declarations with unconditional comparisons in either direction', () => {
  assert.deepEqual(projected(['and',['lt',0,qty],['and',['lte',qty,7],['gte',4,qty]]],{min:-8,max:9}), {min:1,max:4});
  assert.deepEqual(projected(['and',['gte',qty,-3],['lt',qty,0]],{min:-2}), {min:-2,max:-1});
  assert.deepEqual(projected(['and',['gt',qty,-3],['gt',0,qty]]), {min:-2,max:-1});
  assert.deepEqual(projected(['lte',2,qty]), {min:2});
  assert.deepEqual(projected(['eq',3,qty]), {min:3,max:3});
  assert.deepEqual(projected(true,{max:0}), {max:0});
});

test('a conditional limit, aggregate, target key or entity storage range cannot become a static user input limit', () => {
  for (const guard of [true, ['or',['lt',qty,0],['gt',qty,5]], ['not',['lt',qty,2]],
    ['lte',qty,['count','item',true]], ['eq',['add',qty,1],4], ['ne',qty,1],
    ['lt',qty,Number.MIN_SAFE_INTEGER], ['gt',qty,Number.MAX_SAFE_INTEGER],
    ['and',['lt',qty,1],['gte',qty,1]]]) assert.deepEqual(projected(guard),{});
  const c = sample(['and',['gt',qty,0],['or',['lt',qty,4],true]]);
  c.commands[1].guard = ['and',['gt',['input','id'],4],['lt',['input','delta'],['row','qty']]];
  using kernel = openKernel(c);
  assert.deepEqual(kernel.caps(alice).commands.map(c => c.bounds), [{qty:{min:1}},{delta:{}}]);
});

test('range hints keep the original guard, type, role, contract and transaction checks intact', () => {
  const c = sample(['lte',qty,4],{min:1,max:10}), before = structuredClone(c);
  using kernel = openKernel(c);
  const op = kernel.caps(alice).commands[0];
  assert.deepEqual(op.input,c.commands[0].input);
  assert.deepEqual(kernel.caps({id:'v',roles:['viewer']}).commands,[]);
  assert.deepEqual(op.bounds,{qty:{min:1,max:4}});
  op.bounds.qty.max = 10;
  assert.equal(kernel.caps(alice).commands[0].bounds.qty.max,4);
  assert.equal(kernel.command('create',alice,{qty:5}).code,'GUARD');
  assert.equal(kernel.command('create',alice,{qty:0}).code,'TYPE');
  assert.deepEqual(kernel.query('own',alice).rows,[]);
  assert.equal(kernel.command('create',alice,{qty:4}).id,1);
  assert.deepEqual(c,before);
});
