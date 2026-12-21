import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { replay } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';

const now = '2026-12-21T00:00:00.000Z';
const load = file => JSON.parse(readFileSync(new URL(`./fixtures/${file}.json`, import.meta.url), 'utf8'));
const principal = (id, role) => ({ id, roles: [role] });
const a = principal('a', 'student'), b = principal('b', 'student'), teacher = principal('t', 'teacher');
const outsider = principal('x', 'outside');
const post = (k, actor, body) => k.command('post', actor, { body });
const detail = (k, actor, id) => k.query('feed', actor, {}, { id }).rows;
const list = (k, actor) => k.query('feed', actor).rows.map(row => row.body);
function disk(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rdl-k-board-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'trial.sqlite');
}

for (const name of ['board/L0', 'board/L1', 'board/L2', 'board/L3', 'repair/contract', 'signup/contract']) {
  test(`${name} replays every hand-written scenario without gaps or external implementations`, () => {
    const contract = load(name);
    assert.ok(contract.scenarios.length);
    assert.deepEqual(contract.gaps, []);
    assert.ok([...contract.commands, ...contract.queries].every(rule => !rule.impl));
    const report = replay(contract, contract.scenarios, { now });
    const failures = report.scenarios.flatMap(s => s.steps.filter(step => !step.passed).map(step => [s.id, step]));
    assert.deepEqual(failures, []);
    assert.equal(report.passed, true);
  });
}

test('L0 persists an immediate cross-identity read, but never an empty post', t => {
  const c = load('board/L0'), filename = disk(t), visitor = principal('g', 'guest');
  {
    using k = openKernel(c, { now, filename });
    assert.equal(post(k, visitor, '').code, 'GUARD');
    assert.equal(post(k, visitor, '初次见面').id, 1);
    assert.deepEqual(list(k, principal('g2', 'guest')), ['初次见面']);
  }
  using next = openKernel(c, { now, filename });
  assert.deepEqual(list(next, visitor), ['初次见面']);
});

test('L1 ownership, outsider denial and target identity survive deletion', () => {
  using k = openKernel(load('board/L1'), { now });
  post(k, a, '相同');
  post(k, b, '相同');
  assert.equal(k.command('remove', b, { id: 1 }).code, 'GUARD');
  assert.deepEqual(k.caps(b).commands.find(c => c.id === 'remove').ids, [2]);
  for (const params of [{}, { id: 1 }]) assert.equal(k.query('feed', outsider, {}, params).status, 'denied');
  assert.deepEqual(k.command('remove', a, { id: 1 }), { status: 'ok', id: 1 });
  assert.deepEqual(k.query('feed', b).rows.map(row => row._id), [2]);
  assert.equal(post(k, a, '相同').id, 3);
});

test('vision §2.2 compares all six cells by ID, preserves both controls and checks author access', () => {
  using k = openKernel(load('board/L2'), { now });
  const first = post(k, teacher, '周五班会').id;
  assert.deepEqual(list(k, b), []);
  assert.equal(k.command('approve', teacher, { id: first }).status, 'ok');
  const second = post(k, a, '图书馆见').id, third = post(k, a, '操场见').id;
  const cells = () => [first, second, third].map(id => detail(k, b, id).map(r => r.body));
  assert.deepEqual(cells(), [['周五班会'], [], []]);
  assert.deepEqual(list(k, b), ['周五班会']);
  assert.deepEqual(list(k, a), ['周五班会', '图书馆见', '操场见']);
  assert.deepEqual(k.caps(teacher).commands.find(c => c.id === 'approve').ids, [second, third]);
  assert.equal(k.command('approve', b, { id: second }).code, 'ROLE');
  assert.equal(k.command('approve', teacher, { id: second }).status, 'ok');
  assert.deepEqual(cells(), [['周五班会'], ['图书馆见'], []]);
  assert.deepEqual(list(k, b), ['周五班会', '图书馆见']);
  assert.equal(k.command('remove', b, { id: third }).code, 'TARGET');
});

test('vision §2.3 reopens the same L2 database with L3 rules, preserving both old pending rows', t => {
  const filename = disk(t);
  const old = openKernel(load('board/L2'), { filename, now });
  let before;
  try {
    post(old, teacher, '临时停课');
    post(old, a, '操场见');
    before = old.query('feed', teacher).rows;
    assert.deepEqual(before.map(r => r.status), ['pending', 'pending']);
  } finally { old.close(); }
  using next = openKernel(load('board/L3'), { filename, now });
  assert.deepEqual(next.query('feed', teacher).rows, before);
  assert.equal(post(next, teacher, '明天调课').id, 3);
  assert.equal(post(next, a, '图书馆见').id, 4);
  assert.deepEqual(list(next, b), ['明天调课']);
  for (const id of [1, 2, 4]) assert.deepEqual(detail(next, b, id), []);
  assert.equal(detail(next, a, 4)[0].status, 'pending');
  assert.deepEqual(next.caps(teacher).commands.find(c => c.id === 'approve').ids, [1, 2, 4]);
  assert.equal(next.command('approve', teacher, { id: 1 }).status, 'ok');
  assert.deepEqual(list(next, b), ['临时停课', '明天调课']);
});

test('a closed repair is visible to the actual closer and reporter only, even via detail', () => {
  using k = openKernel(load('repair/contract'), { now });
  const owner = principal('one', 'employee'), other = principal('two', 'employee');
  const r1 = principal('three', 'repairer'), r2 = principal('four', 'repairer');
  k.command('report', owner, { title: '漏水' });
  k.command('report', other, { title: '灯坏了' });
  assert.equal(k.query('tickets', r2).rows.length, 2);
  assert.equal(k.command('close', r1, { id: 1 }).status, 'ok');
  for (const user of [owner, r1]) assert.equal(k.query('tickets', user, {}, { id: 1 }).rows[0].title, '漏水');
  for (const user of [other, r2]) {
    assert.deepEqual(k.query('tickets', user, {}, { id: 1 }).rows, []);
    assert.deepEqual(k.query('tickets', user).rows.map(r => r.title), ['灯坏了']);
  }
  assert.equal(k.command('close', r2, { id: 1 }).code, 'TARGET');
});

test('signup fills the selected event exactly and leaves the other event and all registrations unchanged on overflow', () => {
  using k = openKernel(load('signup/contract'), { now });
  const host = principal('h', 'host'), user = principal('p', 'member');
  for (const capacity of [5, 6]) k.command('open', host, { capacity });
  const join = people => k.command('join', user, { id: 1, people });
  assert.equal(join(2).status, 'ok');
  const view = () => ['events', 'entries'].map(q => k.query(q, user).rows);
  const before = view();
  assert.equal(join(4).code, 'GUARD');
  assert.deepEqual(view(), before);
  assert.equal(join(3).status, 'ok');
  assert.equal(join(1).code, 'GUARD');
  assert.equal(join(0).code, 'TYPE');
  assert.deepEqual(view()[0].map(r => r.used), [5, 0]);
  assert.deepEqual(view()[1].map(r => r.people), [2, 3]);
});
