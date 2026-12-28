import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createMeter } from '../gen/usage.mjs';
import { tempFile } from './database.mjs';

const output = (content = '{}', total = 100) => ({ content, finishReason: 'stop', usage: { total_tokens: total } });
const parallel = { parallel: true };
const auto = { autoEffort: true };
const contract = {
  roles: ['operator'],
  entities: [{ id: 'item', fields: [{ id: 'value', type: 'integer' }] }],
  commands: [
    { id: 'set', roles: ['operator'], input: [{ id: 'value', type: 'integer' }] },
    { id: 'reset', roles: ['operator'], input: [] },
  ],
  queries: [{ id: 'read', roles: ['operator'], entity: 'item', fields: ['_id', 'value'] }],
};
const buttonView = {
  ...contract,
  entities: [{ id: 'item', fields: [
    { id: 'value', type: 'integer' }, { id: 'enabled', type: 'boolean' },
    { id: 'notes', type: 'text' }, { id: 'savedAt', type: 'time' },
  ] }],
  commands: [
    { id: 'initialize', roles: ['operator'], input: [], guard: ['not', ['exists', 'item', true]] },
    ...['apply', 'clear', 'save', 'restore'].map(id => ({ id, roles: ['operator'],
      target: { entity: 'item', by: 'key' }, input: [{ id: 'key', type: 'ref(item)', required: true }],
      ensures: [['<=', ['count', 'item', true], 1]],
    })),
  ],
  queries: [{ ...contract.queries[0], fields: ['_id', 'value', 'enabled', 'notes', 'savedAt'] }],
  invariants: [{ id: 'singleton', check: ['<=', ['count', 'item', true], 1] }],
};
const sharedList = {
  ...contract,
  roles: ['operator', 'reviewer'],
  entities: [{ ...contract.entities[0], fields: [...contract.entities[0].fields, { id: 'label', type: 'text' }] }],
  commands: [contract.commands[0], {
    id: 'flag', roles: ['reviewer'], target: { entity: 'item', by: 'key' },
    input: [{ id: 'key', type: 'ref(item)', required: true }],
  }],
  queries: [{ ...contract.queries[0], roles: ['reviewer', 'operator'], fields: ['_id', 'value', 'label'], where: true }],
};
function setup(t, respond = () => output(), clientOptions = {}) {
  const dir = dirname(tempFile(t));
  const requests = [];
  const meter = createMeter(dir, { ...clientOptions, chat(turns, tools, options) {
    const request = { turns, tools, options };
    requests.push(request);
    return respond(request, requests.length);
  } });
  return {
    meter, requests, dir,
    log: () => readFileSync(join(dir, 'usage.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse),
    raw: call => readFileSync(join(dir, call.output), 'utf8'),
  };
}

function inFlight(promise) {
  // The tests release and observe requests in an order independent of dispatch.
  promise.catch(() => {});
  return promise;
}

test('product draft preserves Markdown and product review uses JSON, with a synchronous effort event for each stage', async t => {
  const markdown = '## 操作草案\n\n- 录入数值。\n';
  const { meter, requests, log, raw } = setup(t, (_, call) => output(call === 1 ? markdown : '{"ready":true}'));
  const effort = [];
  const ask = meter.forLevel('first', (value, stage) => effort.push([value, stage, requests.length]));
  const draft = ask('productDraft', 'draft', { text: '录入数值' }, 0, { ...auto, effort: 'low' });
  // Explicit caller effort ('low') is now respected on productDraft; omitted effort on productReview defaults to 'high'
  assert.deepEqual(effort, [['low', 'productDraft', 0]]);
  assert.equal(await draft, markdown);
  assert.equal(await ask('productReview', 'review', { draft: markdown }), '{"ready":true}');
  assert.deepEqual(effort, [['low', 'productDraft', 0], ['high', 'productReview', 1]]);
  assert.deepEqual(requests.map(r => r.options.responseFormat), [undefined, 'json_object']);
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), ['low', 'high']);
  assert.equal(raw(log()[0]), markdown);
});

test('only equipped first attempts use low automatically and ordinary corrections use high', async t => {
  const { meter, requests } = setup(t, undefined, { timeoutMs: 7000 });
  const ask = meter.forLevel('first');
  const payload = { contract, effort: 'high', text: '需要多角色和跨表关联。'.repeat(400) };
  await ask('ui', 'render', payload);
  await ask('ui', 'render', payload, 0, auto);
  await ask('ui', 'render', { ...payload, request: '重新布局', previousHtml: '<html></html>' }, 0, auto);
  await ask('ui', 'render', { ...payload, failure: { code: 'UI_INVALID' } }, 1, auto);
  await ask('contract', 'compile', { text: '录入数值' }, 0, { ...auto, contract });
  await ask('expectation', 'check', { ...contract, sources: [{ text: '录入数值' }] }, 0, auto);
  await ask('expectation', 'check', contract, 1, auto);
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), ['high', 'low', 'high', 'high', 'low', 'low', 'high']);
  assert.ok(requests.every(r => r.options.requestTimeoutMs === undefined));
  assert.deepEqual(JSON.parse(requests[4].turns[1].content), { text: '录入数值' });
  assert.deepEqual(requests[0].turns, requests[1].turns);
});

test('a five-button page stays low with backend conditions that require high verification effort', async t => {
  const { meter, requests } = setup(t);
  const ask = meter.forLevel('first');
  const { roles, entities, queries, invariants } = buttonView;
  const publicShape = { roles, entities, queries, commands: buttonView.commands.map(({ id, roles, input, target }) => ({ id, roles, input, target })) };
  const fewOperations = { ...contract, invariants };
  await ask('ui', 'render', { contract: buttonView }, 0, auto);
  await ask('ui', 'render', { contract: fewOperations }, 0, auto);
  await ask('contract', 'compile', { text: '处理记录' }, 0, { ...auto, contract: fewOperations });
  await ask('expectation', 'check', publicShape, 0, auto);
  await ask('expectation', 'check', contract, 0, { ...auto, contract: fewOperations });
  await ask('expectation', 'check', { ...contract, queries: [{ ...contract.queries[0], where: ['>', ['count', 'item', true], 1] }] }, 0, auto);
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), ['low', 'low', 'high', 'high', 'high', 'high']);
});

test('the UI effort follows displayed fields, editable controls, read surfaces, roles and relations', async t => {
  const { meter, requests } = setup(t);
  const ask = meter.forLevel('first');
  const columns = Array.from({ length: 8 }, (_, i) => ({ id: `column${i}`, type: 'text' }));
  const wide = { ...contract, entities: [{ ...contract.entities[0], fields: [...contract.entities[0].fields, ...columns] }] };
  const parent = { id: 'parent', type: 'ref(item)' };
  const linked = { ...contract, entities: [{ ...contract.entities[0], fields: [...contract.entities[0].fields, parent] }] };
  const cases = [
    [wide, 'low'],
    [{ ...wide, queries: [{ ...contract.queries[0], fields: ['_id', ...columns.map(f => f.id)] }] }, 'high'],
    [{ ...contract, commands: [] }, 'low'],
    [{ ...buttonView, commands: [...buttonView.commands, contract.commands[0]] }, 'high'],
    [{ ...contract, commands: [{ ...contract.commands[0], input: columns.slice(0, 4) }] }, 'high'],
    [{ ...contract, commands: [{ ...contract.commands[0], input: [parent] }] }, 'high'],
    [{ ...contract, commands: [{ ...contract.commands[0], input: { value: { type: 'integer' } } }] }, 'high'],
    [{ ...contract, queries: [...contract.queries, { ...contract.queries[0], id: 'filtered' }] }, 'high'],
    [{ ...contract, roles: ['operator', 'viewer'] }, 'high'],
    [{ ...contract, entities: [...contract.entities, { id: 'link', fields: [] }] }, 'high'],
    [{ ...linked, queries: [{ ...contract.queries[0], fields: ['_id', 'value', 'parent'] }] }, 'high'],
  ];
  for (const [variant] of cases) await ask('ui', 'render', { contract: variant, text: '简单工具', effort: 'low' }, 0, auto);
  await ask('contract', 'compile', { text: '简单工具', previous: { contract }, effort: 'low' }, 0, auto);
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), [...cases.map(([, effort]) => effort), 'high']);
});

test('two roles with a simple shared list use low only for the initial UI', async t => {
  const { meter, requests } = setup(t);
  const ask = meter.forLevel('first');
  const data = { contract: sharedList };
  await ask('ui', 'render', data);
  await ask('ui', 'render', data, 0, auto);
  await ask('ui', 'render', { ...data, failure: { code: 'UI_INVALID' } }, 1, auto);
  await ask('contract', 'compile', { text: '处理记录' }, 0, { ...auto, contract: sharedList });
  await ask('expectation', 'check', sharedList, 0, auto);
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), ['high', 'low', 'high', 'high', 'high']);
});

test('the UI uses high when a multi-role list exceeds the shared-view limits', async t => {
  const { meter, requests } = setup(t);
  const ask = meter.forLevel('first');
  const [query] = sharedList.queries;
  const [entity] = sharedList.entities;
  const [set, flag] = sharedList.commands;
  const cases = [
    ['separate queries by role', { queries: [
      { ...query, roles: ['operator'] }, { ...query, id: 'otherRead', roles: ['reviewer'] },
    ] }],
    ['one role cannot read', { queries: [{ ...query, roles: ['reviewer'] }] }],
    ['query input', { queries: [{ ...query, input: [{ id: 'filter', type: 'text' }] }] }],
    ['three roles', {
      roles: [...sharedList.roles, 'auditor'], queries: [{ ...query, roles: [...query.roles, 'auditor'] }],
    }],
    ['entity relation', { entities: [{ ...entity, fields: [...entity.fields, { id: 'related', type: 'ref(item)' }] }] }],
    ['six commands', { commands: [...sharedList.commands, ...['add', 'clear', 'copy', 'discard'].map(id => ({ ...set, id }))] }],
    ['four editable inputs', { commands: [{ ...set, input: [
      ...entity.fields, { id: 'active', type: 'boolean' }, { id: 'note', type: 'text' },
    ] }, flag] }],
  ];
  for (const [reason, overrides] of cases) {
    await ask('ui', 'render', { contract: { ...sharedList, ...overrides } }, 0, auto);
    assert.equal(requests.at(-1).options.reasoningEffort, 'high', reason);
  }
});

test('a clipped shared list retries at high after an automatic low UI attempt', async t => {
  const { meter, requests } = setup(t, (_, call) => call === 1
    ? { ...output('<html>partial'), finishReason: 'length' } : output());
  const ask = meter.forLevel('first');
  const data = { contract: { ...sharedList, queries: [{ ...sharedList.queries[0], input: [] }] } };
  const failure = { code: 'OUTPUT_TRUNCATED' };
  await assert.rejects(ask('ui', 'render', data, 0, auto), failure);
  await ask('ui', 'render', { ...data, failure }, 1, auto);
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), ['low', 'high']);
});

test('truncation revises actual automatic low at high and preserves high-to-low for an initially complex view', async t => {
  const { meter, requests } = setup(t, (_, call) => call <= 2 ? { ...output('<html>partial'), finishReason: 'length' } : output());
  const light = meter.forLevel('light');
  const complex = meter.forLevel('complex');
  const heavyView = { ...contract, roles: ['operator', 'viewer'] };
  const clipped = { code: 'OUTPUT_TRUNCATED', previousOutput: '<html>partial' };
  await assert.rejects(light('ui', 'render', { contract }, 0, auto), clipped);
  await assert.rejects(complex('ui', 'render', { contract: heavyView }, 0, auto), clipped);
  const failure = { code: clipped.code };
  // The retry still knows the first effort if a new wrapper supplies no contract or automatic flag.
  await meter.forLevel('light')('ui', 'render', { failure }, 1);
  await complex('ui', 'render', { contract: heavyView, failure }, 1, auto);
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), ['low', 'high', 'high', 'low']);
});

test('fixed low/high effort changes only the transport setting and ignores unsupported off and lookalike payload keys', async t => {
  const { meter, requests, log } = setup(t);
  const ask = meter.forLevel('first');
  const data = { contract, effort: 'low', autoEffort: true };
  await ask('ui', 'render', data);
  await ask('ui', 'render', data, 0, { effort: 'low' });
  await ask('ui', 'render', data, 0, { ...auto, effort: 'high' });
  await ask('ui', 'render', data, 0, { effort: 'off' });
  // 'off' is now a supported effort tier for DeepSeek models (alongside low/medium/high/max); unsupported values still fall back to 'high'
  await ask('ui', 'render', data, 0, { effort: 'unsupported' });
  assert.deepEqual(requests.map(r => r.options.reasoningEffort), ['high', 'low', 'high', 'off', 'high']);
  const baseline = requests[0];
  for (const request of requests.slice(1)) {
    assert.deepEqual({ ...request, options: { ...request.options, reasoningEffort: 'high' } }, baseline);
  }
  assert.deepEqual(log().map(r => r.reasoningEffort), ['high', 'low', 'high', 'off', 'high']);
});

test('parallel responses settled backwards retain their own launch numbers, text, usage and files', async t => {
  const uiReply = Promise.withResolvers();
  const checksReply = Promise.withResolvers();
  const { meter, requests, log, raw } = setup(t, (_, call) => call === 1 ? uiReply.promise : checksReply.promise);
  const render = meter.forLevel('first');
  const checks = meter.forLevel('first');
  const ui = inFlight(render('ui', 'render', {}, 0, parallel));
  const expectation = inFlight(checks('expectation', 'check', {}, 0, parallel));
  assert.equal(requests.length, 2);
  assert.equal(meter.summary().complete, false);
  assert.equal(meter.summary().calls, 2);
  assert.equal(meter.summary().tokens, null);

  checksReply.resolve(output('{"checks":[]}', 20));
  assert.equal(await expectation, '{"checks":[]}');
  assert.equal(meter.summary().knownTokens, 20);
  uiReply.resolve(output('<html>view</html>', 45));
  assert.equal(await ui, '<html>view</html>');

  const calls = log().sort((a, b) => a.call - b.call);
  assert.deepEqual(calls.map(c => [c.call, c.stage, c.tokens, c.output, raw(c)]), [
    [1, 'ui', 45, 'raw/01.txt', '<html>view</html>'],
    [2, 'expectation', 20, 'raw/02.txt', '{"checks":[]}'],
  ]);
  assert.equal(meter.summary().product.tokens, 65);
  assert.equal(meter.summary().complete, true);
});

test('parallel admission requires both branches to opt in at the same level and allows only verification corrections beside UI', async t => {
  const pending = Array.from({ length: 3 }, () => Promise.withResolvers());
  const { meter, requests, log } = setup(t, (_, call) => pending[call - 1].promise);
  const ask = meter.forLevel('first');
  const other = meter.forLevel('second');
  const ui = inFlight(ask('ui', 'render', {}, 0, parallel));
  const reject = (fn, stage, data, retry, options) => assert.rejects(fn(stage, 'p', data, retry, options), { code: 'CONCURRENT_CALL' });
  await reject(ask, 'ui', {}, 0, parallel);
  await reject(ask, 'expectation', {}, 0, {});
  await reject(other, 'expectation', {}, 0, parallel);
  await reject(ask, 'contract', {}, 0, parallel);
  await reject(ask, 'contract', { failure: { code: 'CONTRACT_INVALID' } }, 1, parallel);
  await reject(ask, 'binding', {}, 0, parallel);
  await reject(ask, 'productDraft', { parallel: true }, 0, parallel);
  const checks = inFlight(ask('expectation', 'check', {}, 0, parallel));
  assert.equal(requests.length, 2);
  await reject(ask, 'expectation', {}, 1, parallel);
  pending[1].resolve(output());
  await checks;
  const revision = inFlight(ask('contract', 'revise', { failure: { code: 'EXPECTATION_MISMATCH' } }, 1, parallel));
  assert.equal(requests.length, 3);
  await reject(ask, 'expectation', {}, 0, parallel);
  pending[2].resolve(output());
  pending[0].resolve(output());
  await Promise.all([ui, revision]);
  assert.deepEqual(log().filter(c => c.event === 'call').map(c => c.call).sort(), [1, 2, 3]);
  assert.equal(meter.summary().product.retries, 1);
  assert.equal(meter.summary().stopped, undefined);
});

test('an opted-in call cannot join a historical serial call or reenter from onEffort', async t => {
  const first = Promise.withResolvers();
  const { meter, requests } = setup(t, () => first.promise);
  let nested;
  const ask = meter.forLevel('first', () => {
    nested ??= inFlight(meter.forLevel('first')('expectation', 'check', {}, 0, parallel));
  });
  const ui = inFlight(ask('ui', 'render', {}));
  assert.equal(requests.length, 1);
  await assert.rejects(nested, { code: 'CONCURRENT_CALL' });
  await assert.rejects(ask('expectation', 'check', {}, 0, parallel), { code: 'CONCURRENT_CALL' });
  first.resolve(output());
  await ui;
});

test('the reserved twentieth call prevents sending another branch and is still settled', async t => {
  const final = Promise.withResolvers();
  const { meter, requests, log } = setup(t, (_, call) => call === 20 ? final.promise : output());
  const ask = meter.forLevel('first');
  for (let i = 0; i < 19; i++) await ask('binding', 'bind', {});
  const checks = inFlight(ask('expectation', 'check', {}, 0, parallel));
  await assert.rejects(ask('ui', 'render', {}, 0, parallel), { code: 'CALL_LIMIT' });
  final.resolve(output('{"checks":[]}'));
  assert.equal(await checks, '{"checks":[]}');
  assert.equal(requests.length, 20);
  assert.equal(meter.summary().calls, 20);
  assert.equal(meter.summary().stopped, 'CALL_LIMIT');
  assert.equal(log().filter(c => c.event === 'call').at(-1).call, 20);
});

test('the second branch reserves completion budget after reserving both prompts', async t => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const { meter, requests } = setup(t, (_, call) => [output('{}', 350000), first.promise, second.promise][call - 1]);
  const ask = meter.forLevel('first');
  await ask('contract', 'compile', {});
  const ui = inFlight(ask('ui', 'render', { detail: '细节'.repeat(500) }, 0, parallel));
  const checks = inFlight(ask('expectation', 'check', { detail: '要求'.repeat(500) }, 0, parallel));
  assert.equal(requests.length, 3);
  const [a, b] = requests.slice(1);
  assert.equal(a.options.maxTokens, 32768);
  assert.ok(b.options.maxTokens > 0 && b.options.maxTokens < 11200);
  second.resolve(output());
  first.resolve(output());
  await Promise.all([ui, checks]);
  assert.equal(meter.summary().knownTokens, 350200);
});

test('a branch cannot start when an in-flight reservation already consumes the remaining tokens', async t => {
  const pending = Promise.withResolvers();
  const { meter, requests } = setup(t, (_, call) => call === 1 ? output('{}', 380000) : pending.promise);
  const ask = meter.forLevel('first');
  await ask('contract', 'compile', {});
  const ui = inFlight(ask('ui', 'render', {}, 0, parallel));
  await assert.rejects(ask('expectation', 'check', {}, 0, parallel), { code: 'TOKEN_LIMIT' });
  assert.equal(requests.length, 2);
  pending.resolve(output('<html>view</html>', 2500));
  assert.equal(await ui, '<html>view</html>');
  assert.equal(meter.summary().tokens, 382500);
  assert.equal(meter.summary().stopped, 'TOKEN_LIMIT');
});

test('settlement compares actual concurrent usage with the shared ceiling', async t => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const { meter, requests, log, raw } = setup(t, (_, call) => [output('{}', 350000), first.promise, second.promise][call - 1]);
  const ask = meter.forLevel('first');
  await ask('contract', 'compile', {});
  const checks = inFlight(ask('expectation', 'check', {}, 0, parallel));
  const ui = inFlight(ask('ui', 'render', {}, 0, parallel));
  assert.equal(requests.length, 3);
  second.resolve(output('<html>view</html>', 30000));
  assert.equal(await ui, '<html>view</html>');
  first.resolve(output('{"checks":[]}', 30000));
  await assert.rejects(checks, { code: 'TOKEN_LIMIT' });
  await assert.rejects(ask('binding', 'bind', {}), { code: 'TOKEN_LIMIT' });
  const entry = log().find(c => c.call === 2);
  assert.equal(entry.error, 'TOKEN_LIMIT');
  assert.equal(raw(entry), '{"checks":[]}');
  assert.equal(meter.summary().knownTokens, 410000);
  assert.equal(meter.summary().stopped, 'TOKEN_LIMIT');
});

for (const code of ['MODEL_ERROR', 'USAGE_UNKNOWN']) {
  test(`${code} stops new work and accounts for a response still in flight`, async t => {
    const uiReply = Promise.withResolvers();
    const checksReply = Promise.withResolvers();
    const { meter, requests, log, raw } = setup(t, (_, call) => call === 1 ? uiReply.promise : checksReply.promise);
    const ask = meter.forLevel('first');
    const ui = inFlight(ask('ui', 'render', {}, 0, parallel));
    const checks = inFlight(ask('expectation', 'check', {}, 0, parallel));
    assert.equal(requests.length, 2);
    if (code === 'MODEL_ERROR') checksReply.reject(Object.assign(new Error('private details'), { code: 'timeout' }));
    else checksReply.resolve({ content: '{"checks":[]}', finishReason: 'stop', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 12 } });
    await assert.rejects(checks, { code });
    await assert.rejects(ask('expectation', 'check', {}, 1, parallel), { code });
    uiReply.resolve(output('<html>view</html>', 135));
    assert.equal(await ui, '<html>view</html>');

    const entries = log();
    const [view, failed] = entries.filter(c => c.event === 'call').sort((a, b) => a.call - b.call);
    assert.equal(raw(view), '<html>view</html>');
    assert.equal(failed.error, code);
    assert.equal(failed.tokens, null);
    if (code === 'MODEL_ERROR') assert.equal(failed.transport, 'timeout');
    else assert.equal(raw(failed), '{"checks":[]}');
    assert.doesNotMatch(JSON.stringify(entries), /private details/);
    assert.equal(meter.summary().product.unknown, 1);
    assert.equal(meter.summary().calls, 2);
    assert.equal(meter.summary().knownTokens, 135);
    assert.equal(meter.summary().tokens, null);
    assert.equal(meter.summary().stopped, code);
  });
}

test('a raw file collision preserves the existing artifact and the attempted call accounting', async t => {
  const { meter, dir, requests, log } = setup(t);
  mkdirSync(join(dir, 'raw'));
  writeFileSync(join(dir, 'raw', '01.txt'), 'existing artifact');
  const ask = meter.forLevel('first');
  await assert.rejects(ask('ui', 'render', {}), { code: 'OUTPUT_WRITE_FAILED' });
  await assert.rejects(ask('ui', 'render', {}), { code: 'OUTPUT_WRITE_FAILED' });
  assert.equal(readFileSync(join(dir, 'raw', '01.txt'), 'utf8'), 'existing artifact');
  assert.equal(requests.length, 1);
  assert.equal(log()[0].error, 'OUTPUT_WRITE_FAILED');
  assert.equal(log()[0].output, undefined);
  assert.equal(meter.summary().knownTokens, 100);
});
