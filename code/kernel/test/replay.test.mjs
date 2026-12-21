import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replay } from '../runtime/replay.mjs';
import { example, alice, now } from './example.mjs';

const row = { _id: 1, _rev: 1, _createdBy: 'a', _createdAt: now, qty: 3, active: true };
const read = { actor: alice, query: 'own', expect: { status: 'ok', rows: [row] } };
const scenarios = [
  { id: 'newRow', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } }, read,
  ] },
  { id: 'seeded', sources: ['request'], initial: { item: [row] }, steps: [read] },
  { id: 'empty', sources: ['request'], steps: [{ actor: alice, query: 'own', expect: { status: 'ok', rows: [] } }] },
];

test('replay uses isolated memory databases, an injected clock and unchanged expected observations', () => {
  const c = example();
  c.scenarios = scenarios;
  const before = structuredClone(c);
  const report = replay(c, c.scenarios, { now });
  assert.equal(report.passed, true);
  assert.deepEqual(report.scenarios.map(s => s.steps.length), [2, 1, 1]);
  assert.deepEqual(report.scenarios[0].steps[1].actual.rows, [row]);
  assert.deepEqual(c, before);
});

test('replay exposes a wrong expectation as a mismatch instead of editing it or hiding later steps', () => {
  const independent = structuredClone(scenarios);
  independent[0].steps[0].expect.id = 73;
  const report = replay(example(), independent, { now });
  assert.equal(report.passed, false);
  const [first, second] = report.scenarios[0].steps;
  assert.deepEqual(first, { expected: { status: 'ok', id: 73 }, actual: { status: 'ok', id: 1 }, passed: false });
  assert.equal(second.passed, true);
  assert.equal(report.scenarios[2].passed, true);
});

test('replay rejects unbound operations and invalid initial rows before drawing conclusions', () => {
  for (const mutate of [s => s.steps[0].query = 'unknown', s => s.initial.item[0].qty = '3',
    s => s.initial.item[0].qty = 11, s => s.initial.item[0].extra = 1, s => delete s.initial.item[0]._id]) {
    const seeded = structuredClone(scenarios[1]);
    mutate(seeded);
    assert.throws(() => replay(example(), [seeded], { now }));
  }
});

test('a rejected step is backed by an unchanged full replay state and never exposes that state',()=>{
  const denied={actor:alice,command:'create',input:{qty:11},expect:{status:'denied',code:'INVARIANT',ruleId:'bound'}};
  const invalid={actor:alice,command:'create',input:{qty:'3'},expect:{status:'invalid',code:'TYPE',ruleId:'create'}};
  const spec=example();
  const scenario={id:'rollback',sources:['request'],steps:[denied,invalid,...scenarios[0].steps]};
  const out=replay(spec,[scenario],{now});
  assert.ok(out.passed);
  const [rollback,bad,create,query]=out.scenarios[0].steps;
  assert.equal(rollback.unchanged,true);assert.equal(bad.unchanged,true);
  assert.ok(!('unchanged' in create) && !('unchanged' in query));
  assert.deepEqual(Object.keys(rollback).sort(),['actual','expected','passed','unchanged']);
  const wrong={...denied,input:{qty:3}};
  const result=replay(spec,[{...scenario,steps:[wrong]}],{now});
  assert.equal(result.scenarios[0].steps[0].unchanged,false);
  assert.equal(result.passed,false);
});
