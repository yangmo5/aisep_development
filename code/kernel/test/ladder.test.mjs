import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runLadder, assess } from '../ladder/run.mjs';
import { tempFile } from './database.mjs';
import { levels, simulation } from './ladder-simulation.mjs';

const options = (t, transform) => ({ out: join(dirname(tempFile(t)), 'trial'),
  client: simulation(transform), inspect: async () => ({ controls: ['提交'], queries: ['browse'], commands: [], records: 1 }),
  smoke: async () => ({ passed: true, simulated: true }) });
const read = (out, name) => JSON.parse(readFileSync(join(out, name), 'utf8'));

test('one project evolves across L0–L2, preserving the previous contract but isolating future input and checks', async t => {
  const opts = options(t);
  const summary = await runLadder(opts);
  assert.equal(summary.highest, 'L2', JSON.stringify(summary));
  assert.equal(summary.mode, 'simulated');
  assert.deepEqual(summary.levels.map(l => l.questions), [1,0,0]);
  assert.deepEqual(summary.levels.map(l => l.checks.passed), [6,9,17]);
  assert.deepEqual(summary.levels.map(l => l.contractAccepted), [true,true,true]);
  assert.equal(summary.usage.product.calls, 10);
  assert.equal(summary.usage.binding.calls, 3);
  assert.equal(summary.usage.tokens, 1300);
  assert.equal(read(opts.out, 'summary.json').highest, 'L2');
  assert.equal(read(opts.out, 'L2/bindings.json').query.id, 'browse');
  assert.equal(read(opts.out, 'L2/checks.json').filter(c => c.step.by === 'b' && c.step.detail && c.passed).length, 7);
  assert.equal(readFileSync(join(opts.out, 'usage.jsonl'), 'utf8').trim().split('\n').length, 13);
  const calls = opts.client.calls;
  assert.deepEqual(calls[0].data, { text: levels[0].say });
  assert.equal(calls[1].data.answer, levels[0].answer);
  assert.deepEqual(calls[5].data.previous.contract, read(opts.out, 'L0/contract.json'));
  assert.deepEqual(calls[9].data.previous.contract, read(opts.out, 'L1/contract.json'));
  for (const {stage, data} of calls) {
    if (stage === 'binding') {
      assert.ok(data.caps && data.checks);
      assert.deepEqual(data.controls, ['提交']);
      assert.doesNotMatch(JSON.stringify(data), /"(?:effects|guard|where|scenarios)":/);
    } else assert.equal(data.checks, undefined);
  }
  await assert.rejects(runLadder(opts), /empty|exist/i);
});

test('a card revision consumes the shared product budget and never counts as a contract sample', async t => {
  for (const corrected of [true, false]) {
    const opts = options(t, (v, stage, id, data) => {
      if (!v.decisions || (corrected && data.failure)) return v;
      return { decisions: [{ ...v.decisions[0], options: ['duplicate', ' duplicate '] }] };
    });
    const report = await runLadder({ ...opts, to: 'L0' });
    const log = readFileSync(join(opts.out, 'usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(log[1].stage, 'question');
    assert.equal(log[1].group, 'product');
    assert.equal(log[1].retry, 1);
    assert.equal(report.usage.product.retries, 1);
    assert.equal(report.usage.product.calls, corrected ? 5 : 2);
    assert.equal(report.usage.product.tokens, corrected ? 500 : 200);
    assert.equal(report.usage.binding.calls, corrected ? 1 : 0);
    assert.equal(report.levels[0].contractAccepted, corrected ? true : null);
    assert.equal(assess([report]).attempted, corrected ? 1 : 0);
    assert.equal(report.stop, corrected ? undefined : 'QUESTION_INVALID');
    if (corrected) {
      const saved = read(opts.out, 'L0/questions.json');
      assert.equal(saved[0].source, levels[0].say);
      assert.equal(saved[0].quote, '留言板');
      assert.deepEqual(opts.client.calls.at(-1).data.decisions, saved.map(({text,options})=>({text,options})));
      assert.ok(saved[0].reason);
    }
  }
});

for (const mistake of ['ambiguous', 'missing', 'unknown', 'wrong-input', 'unrelated-question']) {
  test(`binding ${mistake} fails the level and cannot be revised or advance`, async t => {
    const opts = options(t, (v, stage) => {
      if (stage === 'binding') {
        if (mistake === 'ambiguous') v.ambiguous = ['发布'];
        if (mistake === 'missing') delete v.actions.发布;
        if (mistake === 'unknown') v.query.id = 'bad';
        if (mistake === 'wrong-input') v.actions.发布.input = 'absent';
        if (mistake === 'unrelated-question') v.topics = ['不存在','不存在'];
      }
      return v;
    });
    const result = await runLadder(opts);
    assert.equal(result.levels[0].error, 'BINDING_INVALID');
    assert.equal(result.usage.binding.calls, 1);
    assert.equal(result.highest, null);
    assert.equal(existsSync(join(opts.out, 'L1')), false);
    assert.ok(existsSync(join(opts.out, 'L0/bindings.json')));
  });
}

test('independent checks reject a contract whose own scenarios miss the author exception', async t => {
  const opts = options(t, (v, stage, id) => {
    if (stage === 'contract' && id === 'L2') {
      v.queries[0].where.splice(2, 1);
      v.scenarios[0].steps = v.scenarios[0].steps.slice(0, 1);
    }
    return v;
  });
  const result = await runLadder(opts);
  assert.equal(result.highest, 'L1');
  assert.equal(result.levels[2].contractAccepted, true);
  assert.equal(result.levels[2].error, 'CHECK_FAILED');
  assert.ok(read(opts.out, 'L2/checks.json').some(c => !c.passed && c.step.by === 'a'));
});

test('a transport failure during the only revision is counted as a failed first contract, not a fresh level', async t => {
  const opts = options(t, (v, stage, id, data) => {
    if (stage === 'contract' && v.version) {
      if (data.failure) throw new Error('unavailable');
      return {};
    }
    return v;
  });
  const result = await runLadder(opts);
  assert.equal(result.stop, 'MODEL_ERROR');
  assert.equal(result.usage.complete, false);
  assert.equal(result.levels[0].contractAccepted, false);
  assert.equal(result.levels[0].product.tokens, null);
  assert.equal(assess([result]).attempted, 1);
});

test('a gap, second invalid contract or failed desktop smoke cannot be reported as success', async t => {
  for (const reason of ['GAPS', 'CONTRACT_INVALID', 'BROWSER_FAILED']) {
    const opts = options(t, (v, stage) => {
      if (stage === 'contract' && v.version) {
        if (reason === 'GAPS') v.gaps.push({text: levels[0].say, sources: ['public']});
        if (reason === 'CONTRACT_INVALID') return {};
      }
      return v;
    });
    opts.smoke = async () => ({passed:false});
    const result = await runLadder(opts);
    assert.equal(result.levels[0].error, reason);
    assert.equal(result.levels[0].contractAccepted, reason !== 'CONTRACT_INVALID');
    assert.equal(result.highest, null);
  }
});

test('K4 requires two complete real runs, complete usage, and at least 80 percent accepted contracts', () => {
  const run = (passed, cases, mode = 'live') => ({ mode, highest: passed ? 'L2' : null,
    levels: cases.map(contractAccepted => ({contractAccepted})), usage: { complete: true } });
  const yes = run(true,[true,true,true]), bad = run(false,[false]);
  assert.equal(assess([yes,yes,bad]).accepted, true);
  assert.equal(assess([yes,bad,bad]).stop, 'CONTRACT_RATE_LOW');
  assert.equal(assess([yes,yes,{...bad,usage:{complete:false}}]).accepted, false);
  assert.equal(assess([yes,yes]).accepted, false);
  assert.equal(assess([yes,yes,{...yes,mode:'simulated'}]).accepted, false);
  assert.equal(assess([]).rate, null);
  assert.equal(assess([yes,yes,{...bad,stop:'TOKEN_LIMIT'}]).stop, 'TOKEN_LIMIT');
  assert.equal(assess([yes,yes,{...bad,stop:'TOKEN_LIMIT'}]).accepted, false);
});

test('CLI reports unconfigured live runs with zero calls and no invented contract denominator', t => {
  const out = join(dirname(tempFile(t)), 'offline');
  const cli = fileURLToPath(new URL('../ladder/run.mjs', import.meta.url));
  const result = spawnSync(process.execPath,[cli,'--suite','board','--to','L2','--out',out,'--runs','3'],
    { env: { SystemRoot: process.env.SystemRoot ?? '', DEEPSEEK_API_KEY: '' }, encoding: 'utf8' });
  assert.equal(result.status, 1);
  const report = read(out,'summary.json');
  assert.equal(report.stop,'MODEL_NOT_CONFIGURED');
  assert.equal(report.rate,null);
  assert.equal(report.runs.length,1);
  assert.equal(report.runs[0].usage.calls,0);
  assert.equal(report.accepted,false);
});

test('outside read denials by an unprivileged role or null are expected, with all unrelated ambiguity preserved', async t => {
  for (const [role, ambiguous, success] of [
    ['outside', ['x:list', 'x:detail'], true], [null, ['x:list', 'x:detail'], true],
    ['outside', ['x:list', 'x:detail', 'other'], false], ['outside', ['x:write'], false],
    ['student', ['x:list'], false], ['outside', ['a:list'], false], ['absent', ['x:detail'], false],
  ]) {
    const opts = options(t, (value, stage, level) => {
      if (stage === 'binding' && level === 'L1') { value.roles.x = role; value.ambiguous = ambiguous; }
      return value;
    });
    const report = await runLadder({ ...opts, to: 'L1' });
    assert.equal(report.stop, success ? undefined : 'BINDING_INVALID', JSON.stringify({role, ambiguous}));
    if (success) {
      assert.equal(report.levels[1].checks.passed, 9);
      assert.deepEqual(read(opts.out, 'L1/bindings.json').ambiguous, []);
      assert.deepEqual(read(opts.out, 'L1/bindings.json').roles.x, role);
    }
  }
});

test('binding sees only rendered control names, and a missing name cannot be guessed', async t => {
  const opts = options(t);
  opts.inspect = async () => ({ controls: ['另一个按钮'], queries: ['browse'], commands: [], records: 1 });
  const result = await runLadder({ ...opts, to: 'L0' });
  assert.deepEqual(opts.client.calls.at(-1).data.controls, ['另一个按钮']);
  assert.equal(result.stop, 'BINDING_INVALID');
  await assert.rejects(runLadder({ out: opts.out, inspect: opts.inspect }), /desktop validation/);
});


test('L3 uses the selected V1 record, reuses UI, discards on the copy and adopts the same candidate once', async t => {
  const opts = options(t);
  const result = await runLadder({ ...opts, to: 'L3' });
  assert.equal(result.highest, 'L3', JSON.stringify(result.levels.at(-1)));
  assert.deepEqual(result.levels.map(l => l.checks.passed), [6,9,17,41]);
  assert.equal(result.levels[3].uiAttempts, 0);
  assert.equal(result.usage.product.calls, 12);
  assert.equal(result.usage.binding.calls, 4);
  const calls = opts.client.calls.filter(c => c.level === 'L3');
  assert.deepEqual(calls.map(c => c.stage), ['contract', 'expectation', 'binding']);
  assert.deepEqual(calls[1].data.sources.map(s=>s.text),[levels[0].say, '谁能发，谁能看？', levels[0].answer, ...levels.slice(1).map(l=>l.say)]);
  assert.equal(result.levels[3].verification.aligned,true);
  assert.deepEqual(calls[0].data.selection, { entity: 'message', id: 4 });
  assert.equal(calls[0].data.text, levels[3].say);
  assert.equal(calls[0].data.checks, undefined);
  assert.equal(calls[0].data.answer, undefined);
  assert.deepEqual(calls[0].data.previous.contract, read(opts.out, 'L2/contract.json'));
  assert.deepEqual(read(opts.out, 'L3/checks.json').map(r => r.step), levels[3].checks);
  const change = read(opts.out, 'L3/change.json');
  assert.deepEqual(change.versions, [1,2]);
  assert.deepEqual(change.previews.map(p => p.outcome), ['discard', 'adopt']);
  assert.ok(change.previews.every(p => p.before === p.after && p.impact.length === 3));
  assert.deepEqual(readFileSync(join(opts.out, 'L3/ui/index.html')), readFileSync(join(opts.out, 'L2/ui/index.html')));
});

test('an L3 candidate that exposes old rows fails the frozen impact and cannot advance the working version', async t => {
  const opts = options(t, (v, stage, level) => {
    if (stage === 'contract' && level === 'L3') {
      v.queries[0].where = true;
      v.scenarios = [{id:'trivial', sources:['change'], steps:[{ actor:{id:'a',roles:['student']}, query:'browse', expect:{status:'ok', rows:[]} }]}];
    }
    return v;
  });
  const result = await runLadder({ ...opts, to: 'L3' });
  assert.equal(result.highest, 'L2');
  assert.equal(result.stop, 'CHECK_FAILED');
  assert.equal(read(opts.out,'L3/checks.json')[6].passed, false);
  assert.deepEqual(read(opts.out,'L3/change.json').versions, [1]);
});

test('L3 adds a UI call when a query is added', async t => {
  const opts = options(t, (v, stage, level) => {
    if (stage === 'contract' && level === 'L3') v.queries.push({ ...v.queries[0], id: 'another' });
    return v;
  });
  const result = await runLadder({ ...opts, to: 'L3' });
  assert.equal(result.highest, 'L3');
  assert.equal(result.levels[3].uiAttempts, 1);
  assert.equal(result.usage.product.calls, 13);
});
