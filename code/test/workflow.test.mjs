import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runWorkflow } from '../lib/workflow.mjs';

const prompt = '  仓库 A 发往 B。\r\n收货后才增加库存。  ';
const candidate = {
  title: '仓库调拨',
  requirements: [{
    id: 'R1',
    rule: '收货后增加库存',
    quote: '收货后才增加库存。',
    scenario: { given: '发出调拨单', when: '收货', then: '增加库存' },
  }],
};

const propose = (value = candidate) => ({ action: 'propose', reason: '用户已提供库存规则。', candidate: value });
const complete = (result) => ({ action: 'complete', reason: '分析已完成。', result });
const delegate = (...roles) => ({
  action: 'delegate',
  reason: '需要核对不同的流程。',
  tasks: roles.map((role) => ({ role, goal: `核对 ${role}` })),
});

async function run(decide, limits, inputPrompt = prompt) {
  const events = [];
  const result = await runWorkflow({ prompt: inputPrompt, decide, limits, emit: (event) => events.push(event) });
  return { result, events };
}

function assertClosedTrace(events) {
  const startedCalls = events.filter((event) => event.type === 'model.started');
  const finishedCalls = events.filter((event) => event.type === 'model.finished');
  assert.equal(finishedCalls.length, startedCalls.length);
  for (const [index, event] of startedCalls.entries()) {
    assert.equal(event.data.call, index + 1);
    const finished = finishedCalls.find((entry) => entry.data.call === event.data.call);
    assert.equal(finished.agentId, event.agentId);
    assert.ok(events.indexOf(event) < events.indexOf(finished));
  }
  const agentStarts = events.filter((event) => event.type === 'agent.started');
  const agentFinishes = events.filter((event) => event.type === 'agent.finished');
  assert.equal(agentFinishes.length, agentStarts.length);
  for (const event of agentStarts) {
    const end = agentFinishes.find((entry) => entry.agentId === event.agentId);
    assert.ok(events.indexOf(event) < events.indexOf(end));
  }
  assert.equal(events.at(-1).type, 'agent.finished');
  assert.equal(events.at(-1).depth, 0);
}

test('a simple prompt can produce a candidate in one model call', async () => {
  const { result, events } = await run((packet, { signal }) => {
    assert.equal(packet.prompt, prompt);
    assert.equal(packet.agent.depth, 0);
    assert.equal(packet.agent.parentId, null);
    assert.equal(packet.agent.role, 'Coordinator');
    assert.ok(packet.agent.id && packet.agent.goal);
    assert.deepEqual(packet.notes, []);
    assert.deepEqual(packet.archived, []);
    assert.deepEqual(packet.budget, {
      remainingCalls: 0,
      depthRemaining: 3,
      maxParallel: 3,
      activeChars: prompt.length,
      softLimitChars: 12_000,
    });
    assert.ok(signal instanceof AbortSignal);
    assert.equal(signal.aborted, false);
    assert.equal(packet.feedback, undefined);
    return propose();
  }, { calls: 1 });

  assert.deepEqual(result, { status: 'candidate', candidate });
  assert.deepEqual(events.map(({ type }) => type), [
    'agent.started', 'model.started', 'model.finished', 'decision.made',
    'candidate.validated', 'agent.finished',
  ]);
  assert.deepEqual(events.at(-2).data, { ok: true });
  assert.equal(events.at(-1).data.status, 'candidate');
  assertClosedTrace(events);
});

test('recursive agents share a model concurrency limit and pass results only to their parent', async () => {
  const auditStarted = Promise.withResolvers();
  const leafStarted = Promise.withResolvers();
  let active = 0;
  let maxActive = 0;
  const { result, events } = await run(async (packet, { signal }) => {
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      assert.equal(packet.prompt, prompt);
      const { role, depth } = packet.agent;
      if (depth === 0) {
        if (!packet.notes.length) return delegate('inventory', 'audit', 'shipping');
        assert.deepEqual(packet.notes.map(({ role: noteRole, text }) => [noteRole, text]), [
          ['inventory', 'inventory reviewed'], ['audit', 'audit reviewed'], ['shipping', 'shipping reviewed'],
        ]);
        return propose();
      }
      if (role === 'inventory') {
        if (!packet.notes.length) {
          await auditStarted.promise;
          return delegate('stock', 'location');
        }
        assert.deepEqual(packet.notes.map(({ text }) => text), ['stock reviewed', 'location reviewed']);
        return complete('inventory reviewed');
      }
      assert.deepEqual(packet.notes, []);
      if (role === 'audit') {
        auditStarted.resolve();
        await leafStarted.promise;
      }
      if (role === 'stock') leafStarted.resolve();
      await delay(2, undefined, { signal });
      return complete(`${role} reviewed`);
    } finally {
      active--;
    }
  }, { calls: 10, parallel: 2, depth: 2, timeMs: 1_000 });

  assert.equal(result.status, 'candidate');
  assert.equal(maxActive, 2);
  const starts = events.filter(({ type }) => type === 'agent.started');
  assert.equal(starts.length, 6);
  const inventory = starts.find(({ role }) => role === 'inventory');
  for (const leaf of starts.filter(({ depth }) => depth === 2)) {
    assert.equal(leaf.parentId, inventory.agentId);
  }
  const delegations = events.filter(({ type }) => type === 'agent.delegated');
  assert.equal(delegations.length, 5);
  for (const child of starts.slice(1)) {
    const event = delegations.find(({ data }) => data.childId === child.agentId);
    assert.equal(event.agentId, child.parentId);
    assert.equal(event.data.childRole, child.role);
    assert.equal(event.data.goal, child.data.goal);
    assert.ok(events.indexOf(event) < events.indexOf(child));
  }
  assertClosedTrace(events);
});

test('model compaction archives selected notes and restores the exact original text by ID', async () => {
  const original = '  待核实的库存 e\u0301。\r\n保留全部原文。  ';
  let savedId;
  let rootRound = 0;
  const { result, events } = await run((packet) => {
    assert.equal(packet.prompt, prompt);
    if (packet.agent.role === 'stock') return complete(original);
    if (packet.agent.role === 'audit') return complete('审计笔记');
    rootRound++;
    if (rootRound === 1) return delegate('stock', 'audit');
    if (rootRound === 2) {
      savedId = packet.notes[0].id;
      assert.equal(packet.notes[0].text, original);
      return { action: 'compact', reason: '保留简短的待核实提示。', ids: [savedId], summary: '待核实' };
    }
    if (rootRound === 3) {
      assert.equal(packet.budget.activeChars, prompt.length + '审计笔记待核实'.length);
      assert.deepEqual(packet.notes.map(({ text }) => text), ['审计笔记', '待核实']);
      assert.deepEqual(packet.archived, [{ id: savedId, role: 'stock', chars: original.length }]);
      return { action: 'restore', reason: '重新核对库存原文。', ids: [savedId] };
    }
    assert.equal(packet.notes[0].id, savedId);
    assert.deepEqual(Buffer.from(packet.notes[0].text), Buffer.from(original));
    assert.deepEqual(packet.archived, []);
    return propose();
  });

  assert.equal(result.status, 'candidate');
  const compacted = events.find(({ type }) => type === 'context.compacted');
  assert.deepEqual(compacted.data.ids, [savedId]);
  assert.equal(compacted.data.summary, '待核实');
  assert.equal(compacted.data.trigger, 'model');
  assert.equal(compacted.data.beforeChars - compacted.data.afterChars, original.length - '待核实'.length);
  const restored = events.find(({ type }) => type === 'context.restored');
  assert.deepEqual(restored.data.ids, [savedId]);
  assert.equal(restored.data.afterChars - restored.data.beforeChars, original.length);
  assertClosedTrace(events);
});

test('budget compaction preserves a restorable index and one model turn sees a large restored note', async () => {
  const original = '收货后才增加库存。\r\n'.repeat(100);
  const softLimitChars = prompt.length + 50;
  let rootRound = 0;
  let savedId;
  const { result, events } = await run((packet) => {
    assert.equal(packet.prompt, prompt);
    if (packet.agent.depth) return complete(original);
    rootRound++;
    if (rootRound === 1) return delegate('stock');
    if (rootRound === 2) {
      assert.ok(packet.budget.activeChars <= softLimitChars);
      assert.equal(packet.archived.length, 1);
      assert.equal(packet.archived[0].chars, original.length);
      savedId = packet.archived[0].id;
      return { action: 'restore', reason: '查看库存笔记。', ids: [savedId] };
    }
    assert.equal(packet.notes.find(({ id }) => id === savedId).text, original);
    assert.ok(packet.budget.activeChars > softLimitChars);
    assert.ok(!packet.archived.some(({ id }) => id === savedId));
    return propose();
  }, { softLimitChars });

  assert.equal(result.status, 'candidate');
  const fallback = events.filter(({ type, data }) => type === 'context.compacted' && data.ids.includes(savedId));
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].data.trigger, 'budget');
  assert.ok(fallback[0].data.afterChars < fallback[0].data.beforeChars);
  assertClosedTrace(events);
});

test('an immutable prompt larger than the soft limit still reaches the model unchanged', async () => {
  const longPrompt = `${'A'.repeat(10_000 - prompt.length)}${prompt}`;
  const { result, events } = await run((packet) => {
    assert.equal(packet.prompt, longPrompt);
    assert.equal(packet.budget.activeChars, longPrompt.length);
    return propose();
  }, { softLimitChars: 5, calls: 1 }, longPrompt);
  assert.equal(result.status, 'candidate');
  assert.ok(!events.some(({ type }) => type === 'context.compacted'));
});

test('invalid quotes, repeated IDs, and incomplete scenarios give field-level feedback and can be corrected', async () => {
  let round = 0;
  const faulty = structuredClone(candidate);
  faulty.requirements[0].quote = '收货后立即增加库存。';
  faulty.requirements[0].scenario.when = ' ';
  faulty.requirements.push(structuredClone(candidate.requirements[0]));
  const { result, events } = await run((packet) => {
    if (++round === 1) return propose(faulty);
    assert.match(packet.feedback, /\.quote/);
    assert.match(packet.feedback, /\.scenario\.when/);
    assert.match(packet.feedback, /\.id/);
    return propose();
  }, { calls: 2 });

  assert.deepEqual(result, { status: 'candidate', candidate });
  const validations = events.filter(({ type }) => type === 'candidate.validated');
  assert.equal(validations.length, 2);
  assert.equal(validations[0].data.ok, false);
  assert.equal(validations[0].data.violations.length, 3);
  assert.deepEqual(validations[1].data, { ok: true });
});

test('invalid JSON shape and invalid root action use feedback before asking for clarification', async () => {
  let round = 0;
  const { result, events } = await run((packet) => {
    round++;
    if (round === 1) return ['clarify'];
    assert.ok(packet.feedback);
    if (round === 2) return complete('only a specialist can return this');
    assert.match(packet.feedback, /complete/);
    return { action: 'clarify', reason: '缺少库存确认步骤。', questions: ['何时确认库存？'] };
  }, { calls: 3 });
  assert.deepEqual(result, { status: 'needs_clarification', questions: ['何时确认库存？'] });
  assert.equal(events.at(-1).data.status, 'needs_clarification');
  assertClosedTrace(events);
});

test('delegation past the maximum depth gives a specialist feedback without spawning more agents', async () => {
  let rejected = false;
  const { result, events } = await run((packet) => {
    if (!packet.agent.depth) return packet.notes.length ? propose() : delegate('inventory');
    assert.equal(packet.budget.depthRemaining, 0);
    if (!packet.feedback) return delegate('leaf');
    assert.match(packet.feedback, /depth/i);
    rejected = true;
    return complete('inventory reviewed');
  }, { depth: 1 });
  assert.equal(result.status, 'candidate');
  assert.equal(rejected, true);
  assert.equal(events.filter(({ type }) => type === 'agent.started').length, 2);
  assertClosedTrace(events);
});

test('rejected compaction and restoration leave note states intact', async () => {
  let round = 0;
  let savedId;
  const { result, events } = await run((packet) => {
    if (packet.agent.depth) return complete('exact original');
    round++;
    if (round === 1) return delegate('inventory');
    if (round === 2) {
      savedId = packet.notes[0].id;
      return { action: 'compact', reason: '压缩。', ids: [savedId], summary: 'exact original' };
    }
    if (round === 3) {
      assert.match(packet.feedback, /shorter/i);
      assert.deepEqual(packet.archived, []);
      assert.equal(packet.notes[0].text, 'exact original');
      return { action: 'compact', reason: '压缩。', ids: [savedId], summary: 'original' };
    }
    if (round === 4) return { action: 'restore', reason: '恢复。', ids: [savedId, 'missing'] };
    assert.match(packet.feedback, /archived/i);
    assert.equal(packet.archived[0].id, savedId);
    assert.equal(packet.notes[0].text, 'original');
    return propose();
  });
  assert.equal(result.status, 'candidate');
  assert.equal(events.filter(({ type }) => type === 'context.compacted').length, 1);
  assert.equal(events.filter(({ type }) => type === 'context.restored').length, 0);
});

test('all branches share the call budget and terminal events close every started agent', async () => {
  const { result, events } = await run((packet) => {
    if (packet.agent.depth === 0) return delegate('inventory', 'audit');
    return complete(`${packet.agent.role} reviewed`);
  }, { calls: 3, parallel: 1 });
  assert.equal(result.status, 'blocked');
  assert.match(result.message, /call limit/i);
  assert.equal(events.filter(({ type }) => type === 'model.started').length, 3);
  assert.equal(events.filter(({ type }) => type === 'agent.started').length, 3);
  assertClosedTrace(events);
});

test('an invalid candidate cannot be returned when the call budget is exhausted', async () => {
  const { result, events } = await run(() => propose({ title: 'empty', requirements: [] }), { calls: 1 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.candidate, undefined);
  assert.match(result.message, /requirements/);
  assert.equal(events.find(({ type }) => type === 'candidate.validated').data.ok, false);
  assertClosedTrace(events);
});

test('the run deadline aborts model calls and closes queued agents before returning', async () => {
  let signal;
  let finishLate;
  const late = Promise.withResolvers();
  const { result, events } = await run((packet, options) => {
    if (!packet.agent.depth) return delegate('inventory', 'audit');
    signal = options.signal;
    if (packet.agent.role === 'inventory') {
      finishLate = () => late.resolve(complete('late result'));
      return late.promise;
    }
    assert.fail('a queued model call started after the deadline');
  }, { calls: 8, parallel: 1, timeMs: 40 });

  assert.equal(result.status, 'blocked');
  assert.match(result.message, /time limit/i);
  assert.equal(signal.aborted, true);
  assert.ok(events.some(({ type, data }) => type === 'model.finished' && data.status === 'timed_out'));
  assertClosedTrace(events);
  const eventCount = events.length;
  finishLate();
  await delay(0);
  assert.equal(events.length, eventCount);
});

test('model exceptions produce a safe failure and a closed trace', async () => {
  const { result, events } = await run(() => {
    throw new Error('credential-value');
  });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /model/i);
  assert.ok(!JSON.stringify({ result, events }).includes('credential-value'));
  assertClosedTrace(events);
});

test('an invalid limit is rejected before any event or model call', async () => {
  await assert.rejects(runWorkflow({
    prompt,
    decide: () => assert.fail('started a model call'),
    emit: () => assert.fail('emitted an event'),
    limits: { calls: 0 },
  }), /calls.*positive integer/i);
});

test('a non-JSON candidate cannot pass strict fields and lose its requirements when copied', async () => {
  const malformed = { title: candidate.title, extra: 'unexpected' };
  Object.defineProperty(malformed, 'requirements', { value: candidate.requirements });
  let round = 0;
  const { result, events } = await run((packet) => {
    if (++round === 1) return propose(malformed);
    assert.match(packet.feedback, /title and requirements/);
    return propose();
  }, { calls: 2 });

  assert.deepEqual(result, { status: 'candidate', candidate });
  assert.deepEqual(events.filter(({ type }) => type === 'candidate.validated').map(({ data }) => data.ok), [false, true]);
});

test('a specialist model failure waits for an active sibling before finishing the coordinator', async () => {
  const { result, events } = await run(async (packet) => {
    if (!packet.agent.depth) return delegate('inventory', 'audit');
    if (packet.agent.role === 'inventory') throw new Error('credential-value');
    await delay(10);
    return complete('audit reviewed');
  }, { parallel: 2 });

  assert.equal(result.status, 'failed');
  assert.ok(events.some(({ type, role, data }) => type === 'agent.finished' && role === 'audit' && data.result === 'audit reviewed'));
  assertClosedTrace(events);
});

test('a follow-up specialist can receive only the compacted summary and manage an isolated copy', async () => {
  let round = 0;
  let summaryId;
  let sourceId;
  let specialistSummaryId;
  const summary = '收货后才增加库存。';
  const { result, events } = await run((packet) => {
    assert.equal(packet.prompt, prompt);
    const { role } = packet.agent;
    if (role === 'stock') return complete('调拨出库时目标仓库的库存不变，收货后才增加库存。');
    if (role === 'audit') return complete('核对收货记录。');
    if (role === 'observer') {
      assert.deepEqual(packet.notes, []);
      assert.deepEqual(packet.archived, []);
      return complete('独立分析。');
    }
    if (role === 'validator') {
      if (!packet.archived.length) {
        assert.deepEqual(packet.notes, [{ id: summaryId, role: 'summary', text: summary }]);
        return { action: 'compact', reason: '提取验收要点。', ids: [summaryId], summary: '收货后入库' };
      }
      assert.deepEqual(packet.archived, [{ id: summaryId, role: 'summary', chars: summary.length }]);
      assert.equal(packet.notes[0].text, '收货后入库');
      specialistSummaryId = packet.notes[0].id;
      return complete('库存条件已核对。');
    }
    round++;
    if (round === 1) return delegate('stock', 'audit');
    if (round === 2) {
      sourceId = packet.notes.find(({ role: noteRole }) => noteRole === 'stock').id;
      return { action: 'compact', reason: '提炼已明确的库存条件。', ids: [sourceId], summary };
    }
    if (round === 3) {
      summaryId = packet.notes.find(({ role: noteRole }) => noteRole === 'summary').id;
      assert.ok(packet.archived.some(({ id }) => id === sourceId));
      return {
        action: 'delegate', reason: '用库存摘要复核验收场景。', tasks: [
          { role: 'validator', goal: '复核收货时的库存变化', noteIds: [summaryId] },
          { role: 'observer', goal: '独立复核流程', noteIds: [] },
        ],
      };
    }
    assert.deepEqual(packet.notes.map(({ text }) => text), [
      '核对收货记录。', summary, '库存条件已核对。', '独立分析。',
    ]);
    assert.deepEqual(packet.archived.map(({ id }) => id), [sourceId]);
    assert.ok(!packet.notes.some(({ id }) => id === specialistSummaryId));
    return propose();
  });

  assert.deepEqual(result, { status: 'candidate', candidate });
  const compacted = events.filter(({ type }) => type === 'context.compacted');
  assert.equal(compacted[0].data.summaryId, summaryId);
  assert.equal(compacted[1].data.summaryId, specialistSummaryId);
  assert.notEqual(specialistSummaryId, summaryId);
  const delegations = events.filter(({ type }) => type === 'agent.delegated');
  assert.deepEqual(delegations.find(({ data }) => data.childRole === 'validator').data.noteIds, [summaryId]);
  assert.ok(delegations.filter(({ data }) => data.childRole !== 'validator').every(({ data }) => !('noteIds' in data)));
  assertClosedTrace(events);
});

test('invalid handoff IDs reject the entire delegation and give actionable feedback', async () => {
  let round = 0;
  let archivedId;
  const { result, events } = await run((packet) => {
    if (packet.agent.depth) return complete('原始笔记保存在当前上下文。');
    round++;
    if (round === 1) return delegate('stock');
    if (round === 2) {
      archivedId = packet.notes[0].id;
      return { action: 'compact', reason: '缩短笔记。', ids: [archivedId], summary: '摘要' };
    }
    const activeId = packet.notes[0].id;
    if (round > 3) {
      assert.match(packet.feedback, /tasks\[1\]\.noteIds/);
      assert.match(packet.feedback, /distinct active note IDs/);
    }
    const badSelections = [[archivedId], ['unknown'], [activeId, activeId], activeId];
    if (round <= 6) {
      return {
        action: 'delegate', reason: '核对笔记。', tasks: [
          { role: 'valid', goal: '核对摘要', noteIds: [activeId] },
          { role: 'invalid', goal: '核对其他内容', noteIds: badSelections[round - 3] },
        ],
      };
    }
    return propose();
  });

  assert.deepEqual(result, { status: 'candidate', candidate });
  assert.deepEqual(events.filter(({ type }) => type === 'agent.delegated').map(({ data }) => data.childRole), ['stock']);
  assertClosedTrace(events);
});

test('the first specialist decision sees every handed-off note even above the soft context limit', async () => {
  let round = 0;
  let handedId;
  const original = '收货后才增加库存。\r\n'.repeat(100);
  const softLimitChars = prompt.length + 20;
  const { result, events } = await run((packet) => {
    if (packet.agent.role === 'stock') return complete(original);
    if (packet.agent.role === 'validation') {
      assert.deepEqual(packet.notes, [{ id: handedId, role: 'stock', text: original }]);
      assert.deepEqual(packet.archived, []);
      assert.ok(packet.budget.activeChars > softLimitChars);
      return complete('已核对。');
    }
    round++;
    if (round === 1) return delegate('stock');
    if (round === 2) {
      handedId = packet.archived[0].id;
      return { action: 'restore', reason: '恢复库存条件原文。', ids: [handedId] };
    }
    if (round === 3) {
      return {
        action: 'delegate', reason: '复核恢复的原文。',
        tasks: [{ role: 'validation', goal: '核对库存', noteIds: [handedId] }],
      };
    }
    return propose();
  }, { softLimitChars });

  assert.equal(result.status, 'candidate');
  assert.ok(!events.some(({ role, type }) => role === 'validation' && type === 'context.compacted'));
  assertClosedTrace(events);
});
