import { simulate } from './sister-simulation.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { version } from '../gen/change.mjs';
import { checkOperation } from '../ladder/checks.mjs';
import { runLadder } from '../ladder/run.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
function options(t, suite, mutate) {
  return { out: join(dirname(tempFile(t)), 'run'), suite, to: 'L1', client: simulate(suite, mutate),
    inspect: async () => ({ controls: ['提交'] }), smoke: async () => ({ passed: true, simulated: true }) };
}

for (const suite of ['repair', 'signup']) {
  test(`${suite} carries V1 rows into two previews and starts the browser from the frozen V2 state`, async t => {
    const opts = options(t, suite);
    const levels = read(new URL(`../ladder/${suite}/levels.json`, import.meta.url));
    const result = await runLadder({ ...opts, smoke: async ({ level, trial, contract, binding }) => {
      if (level.id === 'L1') {
        assert.equal(version(trial).number, 2);
        using kernel = openKernel(contract, { filename: trial });
        const rows = kernel.query(binding.queries[0].id, binding.actors[level.browser.by]).rows;
        assert.deepEqual(rows.map(r => r.title), suite === 'repair' ? ['门锁松动'] : ['陈晨', '吴桐']);
        assert.ok(checkOperation({ kernel, filename: trial, binding, saved: new Map() }, level.browser).passed);
      }
      return { passed: true, simulated: true };
    } });
    assert.equal(result.highest, 'L1', JSON.stringify(result.levels));
    assert.deepEqual(result.levels.map(l => l.checks.passed), suite === 'repair' ? [19, 35] : [10, 30]);
    assert.deepEqual(result.levels.map(l => l.uiAttempts), [1, 0]);
    const calls = opts.client.calls.filter(d => !d.caps && !d.sources);
    assert.deepEqual(calls[0], { text: levels[0].say });
    assert.ok(calls.every(d => !d.checks && !d.answer));
    assert.equal(calls[2].selection.id, suite === 'repair' ? 1 : 2);
    assert.deepEqual(read(join(opts.out, 'L1/change.json')).versions, [1, 2]);
    const checks = read(join(opts.out, 'L1/checks.json'));
    assert.deepEqual(checks.map(r => r.step), levels[1].checks);
    if (suite === 'repair') assert.deepEqual(checks[5].actual, { a: [], b: [], p: [2], q: [1] });
    else assert.ok(checks.filter(r => r.step.reject).every(r => r.unchanged && r.actual.code === 'GUARD'));
  });
}

test('exposing closed records to unrelated employees fails the impact before adoption', async t => {
  const opts = options(t, 'repair', (spec, data) => { if (data.previous) spec.queries[0].where = true; });
  const result = await runLadder(opts);
  assert.equal(result.stop, 'CHECK_FAILED');
  assert.equal(result.levels[1].checks.passed, 5);
  assert.deepEqual(read(join(opts.out, 'L1/change.json')).versions, [1]);
});

test('a type error cannot masquerade as a quota refusal', t => {
  const filename = tempFile(t);
  const spec = read(new URL('../gen/library.json', import.meta.url));
  using kernel = openKernel(spec, { filename });
  const binding = { actors: { a: { id: 'a', roles: ['reader'] } }, actions: { add: { id: 'borrow', inputs: { name:'title' } } } };
  const result = checkOperation({ kernel, filename, binding }, { by: 'a', do: 'add', input:{name:7}, reject:'rule', codes:['GUARD','INVARIANT','ENSURES'] });
  assert.equal(result.actual.code, 'TYPE');
  assert.equal(result.unchanged, true);
  assert.equal(result.passed, false);
});
