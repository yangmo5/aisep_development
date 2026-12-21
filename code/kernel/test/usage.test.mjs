import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { tempFile } from './database.mjs';
import { createMeter } from '../gen/usage.mjs';

const reply = (prompt = 100, completion = 12) => ({ content: '{}', finishReason: 'stop',
  usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion } });
function measure(t, respond) {
  const dir = dirname(tempFile(t));
  let sent = 0;
  const meter = createMeter(dir, { chat(turns, tools, options) {
    sent++;
    assert.ok(options.maxTokens > 0 && options.maxTokens < 400000);
    return respond(sent, options);
  } });
  return { dir, meter, sent: () => sent, ask: meter.forLevel('L0'),
    log: () => readFileSync(join(dir, 'usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) };
}

test('one run shares the 20-call ceiling across levels, revisions and the independent evaluator', async t => {
  const { meter, ask, log, sent } = measure(t, () => reply());
  await ask('contract', 'a', {});
  await ask('contract', 'a', {}, 1);
  const bind = meter.forLevel('L1');
  for (let i = 0; i < 18; i++) await bind('binding', 'b', {});
  await assert.rejects(bind('binding', 'b', {}), { code: 'CALL_LIMIT' });
  assert.equal(sent(), 20);
  const usage = meter.summary();
  assert.equal(usage.product.calls, 2);
  assert.equal(usage.binding.calls, 18);
  assert.equal(usage.product.tokens, 224);
  assert.equal(usage.binding.tokens, 2016);
  assert.equal(usage.calls, 20);
  assert.equal(usage.tokens, 2240);
  assert.equal(log()[1].retry, 1);
  assert.ok(log()[1].ms >= 0);
  assert.equal(log()[2].level, 'L1');
  assert.equal(log().at(-1).stop, 'CALL_LIMIT');
});

for (const total of [399999, 400000, 400001]) {
  test(`stop at ${total} reported tokens without sending another request`, async t => {
    const { ask, log, sent } = measure(t, () => reply(total - 1, 1));
    const first = ask('contract', 'a', {});
    if (total > 400000) await assert.rejects(first, { code: 'TOKEN_LIMIT' });
    else await first;
    await assert.rejects(ask('binding', 'b', {}), { code: 'TOKEN_LIMIT' });
    assert.equal(sent(), 1);
    assert.equal(log()[0].tokens, total);
    assert.equal(log().at(-1).stop, 'TOKEN_LIMIT');
  });
}

test('output reservation shrinks with remaining tokens and oversized prompts stop before sending', async t => {
  const { ask, sent } = measure(t, (n, options) => {
    if (n === 1) return reply(389900, 100);
    assert.ok(options.maxTokens < 10000);
    return reply();
  });
  await ask('contract', 'a', {});
  await ask('ui', 'a', {});
  await assert.rejects(ask('ui', 'a', { text: 'x'.repeat(12000) }), { code: 'TOKEN_LIMIT' });
  assert.equal(sent(), 2);
});

for (const [code, respond] of [['USAGE_UNKNOWN', () => ({ content: '{}' })],
  ['MODEL_ERROR', () => { throw new Error('do not persist transport details'); }]]) {
  test(`${code} is accounted for once, never counted as zero tokens or silently retried`, async t => {
    const { ask, meter, log, sent } = measure(t, respond);
    await assert.rejects(ask('ui', 'a', {}), { code });
    await assert.rejects(ask('ui', 'a', {}, 1), { code });
    assert.equal(sent(), 1);
    assert.equal(log()[0].tokens, null);
    assert.equal(meter.summary().complete, false);
    assert.equal(meter.summary().tokens, null);
    assert.equal(meter.summary().product.tokens, null);
    assert.doesNotMatch(JSON.stringify(log()), /do not persist/);
  });
}

test('only UI requests plain text at low effort and reasoning is a subset of completion tokens', async t => {
  const options = [];
  const { ask, meter, log } = measure(t, (n, request) => {
    options.push(request);
    const result = reply();
    if (n === 1) result.usage.completion_tokens_details = { reasoning_tokens: 9 };
    if (n === 2) result.usage.reasoning_tokens = 0;
    if (n === 3) result.usage.output_tokens_details = { reasoning_tokens: 6 };
    return result;
  });
  for (const stage of ['contract', 'question', 'ui', 'binding']) await ask(stage, 'a', {});
  const json = { responseFormat: 'json_object', maxTokens: 32768 };
  assert.deepEqual(options, [json, json, { maxTokens: 32768, reasoningEffort: 'low' }, json]);
  assert.deepEqual(log().map(c => c.reasoningTokens), [9, 0, 6, null]);
  assert.equal(meter.summary().tokens, 4 * 112);
});

test('length raises a specific diagnostic without discarding the prefix or stopping the meter', async t => {
  const prefix = '  <!doctype html>\n<head>一';
  const { dir, ask, meter, log } = measure(t, () => ({ ...reply(), content: prefix, finishReason: 'length' }));
  await assert.rejects(ask('ui', 'a', {}), { code: 'OUTPUT_TRUNCATED', previousOutput: prefix });
  assert.equal(log()[0].finish, 'length');
  assert.equal(readFileSync(join(dir, log()[0].output), 'utf8'), prefix);
  assert.equal(meter.summary().stopped, undefined);
  await assert.rejects(ask('binding', 'b', {}), { code: 'OUTPUT_TRUNCATED' });
  assert.equal(meter.summary().calls, 2);
});
