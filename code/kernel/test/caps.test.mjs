import { example, alice, bob } from './example.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { actors, contract, seed } from './l2-data.mjs';

test('L2 caps takes less than 200 ms on 1,000 rows', t => {
  const filename = tempFile(t);
  seed(filename, 1000);
  using k = openKernel(contract, { filename });
  const start = performance.now();
  const results = k.caps(actors[1]);
  const ms = performance.now() - start;
  assert.deepEqual(results.commands.find(c => c.id === 'approve').ids, Array.from({ length: 200 }, (_, i) => i + 801));
  assert.ok(ms < 200, `caps took ${ms.toFixed(3)} ms`);
});


test('input-dependent row actions offer only visible candidates passing known guards', () => {
  const c = example();
  c.queries[0].where = ['row','active'];
  c.commands[1].guard = ['and', ['gt',['input','delta'],0], ['eq',['row','_createdBy'],['actor.id']]];
  using k = openKernel(c);
  k.command('create', alice, {qty:1});
  k.command('create', bob, {qty:1});
  const change = k.caps(alice).commands[1];
  assert.equal(change.availability, 'needs-input');
  assert.deepEqual(change.ids,[1]);
  assert.deepEqual(k.caps(bob).commands[1].ids,[2]);
  assert.deepEqual(k.caps(alice,{ids:[2]}).commands[1].ids,[]);
  assert.equal(k.command('change',alice,{id:1,delta:0}).code,'GUARD');
  assert.equal(k.command('change',alice,{id:2,delta:1}).code,'GUARD');
  assert.equal(k.command('change',alice,{id:1,delta:1}).status,'ok');
});

test('unknown inputs under negation cannot hide valid targets or reveal invisible ones', () => {
  const c=example();
  c.commands[1].guard=['not',['or',['eq',['input','delta'],0],['gt',['row','qty'],4]]];
  using k=openKernel(c);
  for (const [actor,qty] of [[alice,4],[alice,5],[bob,4]]) k.command('create',actor,{qty});
  assert.deepEqual(k.caps(alice).commands[1].ids,[1]);
  assert.deepEqual(k.caps(alice).commands[0].availability,'needs-input');
});
