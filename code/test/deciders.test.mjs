import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeepSeekDecider, createDemoDecider, SAMPLES } from '../lib/deciders.mjs';

function packetFor(sample, agent = {}, fields = {}) {
  return {
    agent: { id: 'root', parentId: null, role: 'Coordinator', goal: sample.title, depth: 0, ...agent },
    prompt: sample.prompt,
    notes: [],
    archived: [],
    budget: { remainingCalls: 16, depthRemaining: 3, maxParallel: 3, activeChars: 0, softLimitChars: 4_000 },
    ...fields,
  };
}

function assertGroundedCandidate(decision, prompt) {
  assert.equal(decision.action, 'propose');
  assert.ok(decision.reason);
  assert.ok(decision.candidate.title);
  const requirements = decision.candidate.requirements;
  assert.ok(requirements.length);
  assert.equal(new Set(requirements.map(({ id }) => id)).size, requirements.length);
  for (const { id, rule, quote, scenario } of requirements) {
    assert.ok(id && rule && quote && prompt.includes(quote));
    assert.ok(scenario.given && scenario.when && scenario.then);
  }
}

function completion(content, finishReason = 'stop') {
  return Response.json({ choices: [{ finish_reason: finishReason, message: { content, reasoning_content: 'provider private reasoning' } }] });
}

const [simple, complex] = SAMPLES;

test('demo accepts only the offered sample prompts and answers the simple sample directly', async () => {
  assert.deepEqual(SAMPLES.map(({ id }) => id), ['simple', 'complex']);
  assert.throws(() => createDemoDecider('另一个采购需求'), /示例模式/);

  const decide = createDemoDecider(simple.prompt);
  const packet = packetFor(simple);
  const decision = await decide(packet);
  assertGroundedCandidate(decision, simple.prompt);
  assert.deepEqual(await decide(packet), decision);
});

test('the complex sample delegates, compacts one genuine result, restores its ID, and proposes', async () => {
  const decide = createDemoDecider(complex.prompt);
  const root = packetFor(complex);
  const delegation = await decide(root);
  assert.equal(delegation.action, 'delegate');
  assert.equal(delegation.tasks.length, 2);
  assert.equal(new Set(delegation.tasks.map(({ role }) => role)).size, 2);

  const workerPackets = delegation.tasks.map((task, index) => packetFor(complex, {
    ...task, id: `worker-${index}`, parentId: root.agent.id, depth: 1,
  }));
  const responses = await Promise.all(workerPackets.map((packet) => decide(packet)));
  const recursiveIndex = responses.findIndex(({ action }) => action === 'delegate');
  assert.notEqual(recursiveIndex, -1);
  const recursiveWorker = workerPackets[recursiveIndex];
  const nested = responses[recursiveIndex];
  assert.equal(nested.tasks.length, 1);
  const nestedDecision = await decide(packetFor(complex, {
    ...nested.tasks[0], id: 'nested-1', parentId: recursiveWorker.agent.id, depth: 2,
  }));
  assert.equal(nestedDecision.action, 'complete');

  responses[recursiveIndex] = await decide({ ...recursiveWorker, notes: [
    { id: 'runtime-nested-note', role: nested.tasks[0].role, text: nestedDecision.result },
  ] });
  const notes = responses.map((response, index) => {
    assert.equal(response.action, 'complete');
    assert.ok(response.result);
    return { id: `runtime-worker-note-${index}`, role: workerPackets[index].agent.role, text: response.result };
  });
  const compact = await decide({ ...root, notes });
  const original = notes[recursiveIndex];
  assert.equal(compact.action, 'compact');
  assert.deepEqual(compact.ids, [original.id]);
  assert.ok(compact.summary.length < original.text.length);

  const compactNotes = [notes[1 - recursiveIndex], { id: 'runtime-summary', role: 'summary', text: compact.summary }];
  const archived = [{ id: original.id, role: original.role, chars: original.text.length }];
  const restore = await decide({ ...root, notes: compactNotes, archived });
  assert.equal(restore.action, 'restore');
  assert.deepEqual(restore.ids, [original.id]);

  const decision = await decide({ ...root, notes: [...compactNotes, original] });
  assertGroundedCandidate(decision, complex.prompt);
  assert.ok(decision.candidate.requirements.length >= 4);
});

test('the demo adjusts to exhausted delegation capacity and recovers from an orchestration rejection', async () => {
  const decide = createDemoDecider(complex.prompt);
  const root = packetFor(complex);
  const limited = await decide({ ...root, budget: { ...root.budget, depthRemaining: 0, remainingCalls: 0 } });
  assertGroundedCandidate(limited, complex.prompt);

  const delegation = await decide(root);
  const worker = packetFor(complex, { ...delegation.tasks[0], parentId: root.agent.id, depth: 1 }, { feedback: '子任务分派已被拒绝' });
  assert.equal((await decide(worker)).action, 'complete');
  const repaired = await decide({ ...root, feedback: '不能压缩给定笔记' });
  assertGroundedCandidate(repaired, complex.prompt);
});

test('DeepSeek receives the decision packet in JSON mode and returns only the assistant decision', async () => {
  const controller = new AbortController();
  const packet = packetFor(complex, {}, { feedback: '请修复引用' });
  const decision = { action: 'clarify', reason: '审批人未定义', questions: ['谁审批？'] };
  let sent;
  const decide = createDeepSeekDecider({ apiKey: 'local-test-key', fetchImpl: async (url, request) => {
    sent = { url, request };
    return completion(JSON.stringify(decision));
  } });
  assert.deepEqual(await decide(packet, { signal: controller.signal }), decision);

  const { url, request } = sent;
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(request.method, 'POST');
  assert.equal(new Headers(request.headers).get('authorization'), 'Bearer local-test-key');
  assert.equal(new Headers(request.headers).get('content-type'), 'application/json');
  assert.equal(request.signal, controller.signal);
  const body = JSON.parse(request.body);
  assert.equal(body.model, 'deepseek-flash');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.ok(Number.isInteger(body.max_tokens) && body.max_tokens > 0);
  const [system, user] = body.messages;
  assert.equal(system.role, 'system');
  assert.match(system.content, /JSON/);
  assert.match(system.content, /"action":"propose"/);
  assert.match(system.content, /单一职责[^。]+直接交付/);
  assert.match(system.content, /独立核对[^。]+跨域[^。]+并行委派[^。]+汇总/);
  assert.match(system.content, /子级 Agent 只完成 agent\.goal/);
  assert.match(system.content, /后续还有多轮决策[^。]+摘要足以支撑下一步[^。]+compact/);
  assert.match(system.content, /委派任务依赖当前笔记时[^。]+noteIds/);
  assert.match(system.content, /指定长度或范围的简报[^。]+compact[^。]+传入摘要 ID/);
  assert.equal(user.role, 'user');
  assert.deepEqual(JSON.parse(user.content), packet);
});

test('DeepSeek uses a model override and validates the configured API key', async () => {
  assert.throws(() => createDeepSeekDecider({ apiKey: '  ' }), /API 密钥/);
  const decision = { action: 'complete', reason: '已整理库存要求', result: '先查库存。' };
  const decide = createDeepSeekDecider({ apiKey: 'key', model: 'deepseek-v4-pro', fetchImpl: async (_url, request) => {
    assert.equal(JSON.parse(request.body).model, 'deepseek-v4-pro');
    return completion(JSON.stringify(decision));
  } });
  assert.deepEqual(await decide(packetFor(simple)), decision);
});

test('DeepSeek reports HTTP and connection errors without echoing provider bodies or exceptions', async () => {
  const unauthorized = createDeepSeekDecider({ apiKey: 'key', fetchImpl: async () => new Response('private provider diagnostic', { status: 401 }) });
  await assert.rejects(unauthorized(packetFor(simple)), { message: 'DeepSeek 请求失败（HTTP 401）。' });

  const disconnected = createDeepSeekDecider({ apiKey: 'key', fetchImpl: async () => { throw new Error('private endpoint diagnostic'); } });
  await assert.rejects(disconnected(packetFor(simple)), { message: '无法连接 DeepSeek API。' });
});

test('DeepSeek rejects malformed, blank, truncated, and non-object responses', async (t) => {
  const cases = [
    ['malformed envelope', () => new Response('bad response'), /JSON 响应/],
    ['missing choices', () => Response.json({ choices: [] }), /决策内容/],
    ['blank content', () => completion('   '), /决策内容/],
    ['truncated response', () => completion('{"action":', 'length'), /输出长度/],
    ['malformed decision', () => completion('private invalid JSON'), /决策 JSON/],
    ['array decision', () => completion('[]'), /JSON 对象/],
  ];
  for (const [name, response, expected] of cases) {
    await t.test(name, async () => {
      const decide = createDeepSeekDecider({ apiKey: 'key', fetchImpl: async () => response() });
      await assert.rejects(decide(packetFor(simple)), expected);
    });
  }
});

test('DeepSeek observes cancellation before sending and while waiting', async () => {
  let calls = 0;
  const decide = createDeepSeekDecider({ apiKey: 'key', fetchImpl: async (_url, { signal }) => {
    calls += 1;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('private abort details')), { once: true });
    });
  } });
  const preAborted = AbortSignal.abort('private abort reason');
  await assert.rejects(decide(packetFor(simple), { signal: preAborted }), { name: 'AbortError', message: 'DeepSeek 请求已取消。' });
  assert.equal(calls, 0);

  const controller = new AbortController();
  const pending = decide(packetFor(simple), { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError', message: 'DeepSeek 请求已取消。' });
  assert.equal(calls, 1);
});
