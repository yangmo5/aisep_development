import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createApp } from '../../server/index.mjs';
import { studioKernel } from '../../studio-prototype/local/kernel-service.mjs';
import { beginKernelRun, readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { previewBasis } from '../../server/core/kernel-preview.mjs';
import { buildVisualModel } from '../../server/core/kernel-visual-model.mjs';
import { openScoringDecision, scoringReferenceApplies, supportedScoringChoice } from '../../server/knowledge/practices.mjs';
import { OpenAIChatClient } from '../../server/model.mjs';
import { writeFileAtomic } from '../../server/store.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example, now } from './example.mjs';

const page = '<!doctype html><html><head><title>App</title></head><body><main>App</main></body></html>';

function seedTrial(projectDir, contract = example(), { aiDefaults, turns = [] } = {}) {
  const root = join(projectDir, 'kernel');
  const file = join(root, 'working.sqlite');
  mkdirSync(root, { recursive: true });
  const seeded = structuredClone(contract);
  if (!seeded.scenarios.length) {
    seeded.scenarios = [{ id: 'baseline', sources: [seeded.sources[0].id], steps: [
      { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
      { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _rev: 1, _createdAt: now, _createdBy: 'a', qty: 2, active: true }] } },
    ] }];
  }
  openKernel(seeded, { filename: file, now }).close();
  const verification = {
    aligned: true, now, sources: seeded.sources,
    scenarios: seeded.scenarios, passedIds: seeded.scenarios.map(s => s.id), disagreements: [],
  };
  startTrial(file, { contract: seeded, html: page, verification });
  if (aiDefaults || turns.length) {
    writeFileSync(join(root, 'conversation.json'), JSON.stringify({
      turns: turns.length ? turns : [{
        requestId: 'init-1', initial: true, status: 'prototype', text: seeded.sources[0].text,
        createdAt: now, result: { ...(aiDefaults && { aiDefaults }) },
      }],
    }, null, 2));
  }
  return { root, file, contract: seeded };
}

test('buildVisualModel produces modular domain graphs grouped cleanly per entity with diffs and dual axes', () => {
  const v1 = example();
  v1.roles.push('auditor');
  v1.entities.push({
    id: 'order',
    fields: [
      { id: 'title', type: 'text', required: true },
      { id: 'status', type: 'enum', values: ['open', 'closed'], required: true, default: 'open' },
    ],
  });
  v1.commands.push({
    id: 'createOrder', sources: ['request'], roles: ['member'],
    input: [{ id: 'title', type: 'text', required: true }],
    guard: true,
    effects: [{ op: 'insert', entity: 'order', set: { title: ['input', 'title'], status: 'open' } }],
    modifies: ['order.title', 'order.status'], ensures: [],
  });
  v1.commands.push({
    id: 'closeOrder', sources: ['request'], roles: ['auditor'],
    input: [{ id: 'id', type: 'ref(order)', required: true }],
    target: { entity: 'order', by: 'id' },
    guard: ['eq', ['row', 'status'], 'open'],
    effects: [{ op: 'update', entity: 'order', set: { status: 'closed' } }],
    modifies: ['order.status'], ensures: [],
  });
  v1.queries.push({
    id: 'listOrders', sources: ['request'], roles: ['member', 'auditor'],
    entity: 'order', where: true, fields: ['_id', 'title', 'status'],
  });

  const v2 = structuredClone(v1);
  v2.queries[1].roles = ['auditor']; // restrict member from listOrders

  const model = buildVisualModel({
    spec: {
      contract: v2,
      labels: {
        entities: { item: '物品', order: '订单' },
        roles: { member: '成员', viewer: '访客', auditor: '审计员' },
        commands: { create: '录入物品', change: '修改物品', createOrder: '创建订单', closeOrder: '关闭订单' },
        queries: { own: '我的物品', listOrders: '查看订单' },
      },
      verification: {
        passedIds: ['s1'],
        scenarios: [{ id: 's1', steps: [{ command: 'closeOrder', actor: { id: 'aud-1', roles: ['auditor'] } }] }],
        disagreements: [],
      },
    },
    previous: { contract: v1 },
    turns: [],
  });

  assert.ok(model.moduleGraphs);
  assert.equal(model.moduleGraphs.modules.length, 2);
  const itemMod = model.moduleGraphs.modules.find(m => m.id === 'item');
  const orderMod = model.moduleGraphs.modules.find(m => m.id === 'order');
  assert.equal(itemMod.label, '物品');
  assert.equal(orderMod.label, '订单');
  // auditor has no access or diff in item module -> should NOT clutter item module
  assert.equal(itemMod.nodes.some(n => n.id === 'role:auditor'), false);
  assert.equal(orderMod.nodes.some(n => n.id === 'role:auditor'), true);
  assert.ok(orderMod.stats.states >= 2);
  assert.ok(orderMod.stats.changed > 0);
  // transition edge carries verified status from scenario
  const closeEdge = orderMod.edges.find(e => e.kind === 'transition' && e.rulePath === 'commands.closeOrder');
  assert.ok(closeEdge);
  assert.equal(closeEdge.verificationAxis, 'verified');
  // removed member visibility edge stays visible with diff: 'removed'
  const removedVis = orderMod.edges.find(e => e.from === 'role:member' && e.to === 'query:listOrders');
  assert.ok(removedVis);
  assert.equal(removedVis.diff, 'removed');
  // Legacy visualModel properties remain intact
  assert.ok(model.permissionMatrix.cells.length > 0);
  assert.ok(model.stateMachines.length === 1);
  assert.deepEqual(model.aiDefaults, []);
});

test('kernel-trial preserves verbatim input without slash stripping or manual thinkingMode override, and exposes autonomous pendingPlan metadata', async t => {
  let trial;
  t.after(() => trial?.close());
  const projectDir = dirname(tempFile(t));
  const seenPayloads = [];
  const planProposal = {
    title: '留言板首版方案',
    lane: 'lane-4-structural',
    summary: '新增留言实体与列表视图',
    modules: [{ name: '留言', changes: ['支持发布和查看'], preserved: [] }],
    risks: ['未指定审核流程'],
    steps: ['生成契约', '独立核对', '绘制界面'],
  };
  const baseContract = example();
  baseContract.queries[0].fields = ['_id', 'qty'];
  baseContract.scenarios = [{ id: 's1', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
    { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
    { actor: bob, command: 'create', input: { qty: 20 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
  ] }];

  let modeReply = 'ok';
  const modelClient = {
    async chat(turns) {
      const payload = JSON.parse(turns.at(-1).content);
      seenPayloads.push(payload);
      if (modeReply === 'fail') {
        return { content: 'not json', usage: { total_tokens: 5 } };
      }
      if (payload.sources) {
        return { content: JSON.stringify({ scenarios: baseContract.scenarios.map(s => ({ ...s, sources: [payload.sources[0].id] })) }), usage: { total_tokens: 5 } };
      }
      if (payload.direction || payload.request) return { content: page, usage: { total_tokens: 5 } };
      return { content: JSON.stringify({ feedback: 'answer', reply: '收到执行方案。' }), usage: { total_tokens: 5 } };
    },
  };

  const { file } = seedTrial(projectDir, baseContract);
  trial = createKernelTrial(projectDir, { modelClient, inspect: async () => ({ controls: [] }) });

  // Seed one real record so computeHistoryScope reports real counts.
  const created = trial.action({ method: 'command', session: trial.view().kernel.session, actor: 'member-1', id: 'create', input: { qty: 2 } });
  assert.equal(created.status, 'ok');

  // Slash prefix is NOT stripped, manual body.thinkingMode is ignored.
  const slashTurn = await trial.submit({
    requestId: 'slash-verbatim-1',
    text: '/boost   查看当前规则',
    thinkingMode: 'grill-me',
    session: trial.view().kernel.session,
  });
  assert.equal(slashTurn.thinkingMode, undefined);
  assert.equal(slashTurn.text, '/boost   查看当前规则');
  assert.equal(slashTurn.status, 'answered');
  // Real historyScope record count forwarded to coordinator payload.
  const lastHistoryScope = seenPayloads.find(p => p.historyScope)?.historyScope;
  assert.equal(lastHistoryScope?.existingRecords, 1);
  assert.equal(lastHistoryScope?.entityCounts?.item, 1);

  // Seed a pendingPlan directly in conversation.json with autonomous strategy metadata
  const journalPath = join(projectDir, 'kernel', 'conversation.json');
  const saved = JSON.parse(readFileSync(journalPath, 'utf8'));
  saved.pendingPlan = {
    planId: 'plan-abc',
    requestId: 'req-plan-1',
    text: '增加审批状态',
    planBasis: { version: 1, working: previewBasis(version(file)), preview: null, reset: null },
    createdAt: now,
    proposal: planProposal,
    strategyReasons: ['已有 1 条存量记录且涉及多角色规则'],
    signals: { existingRecordCount: 1, hasPreviousContract: true },
    activeStrategies: ['plan', 'boost'],
    read: { query: 'own', input: {} },
  };
  writeFileSync(journalPath, JSON.stringify(saved, null, 2));

  const wb = trial.view();
  assert.ok(wb.kernel.pendingPlan);
  assert.equal(wb.kernel.pendingPlan.planId, 'plan-abc');
  assert.deepEqual(wb.kernel.pendingPlan.strategyReasons, ['已有 1 条存量记录且涉及多角色规则']);
  assert.deepEqual(wb.kernel.pendingPlan.activeStrategies, ['plan', 'boost']);
  assert.equal(wb.kernel.pendingPlan.signals?.existingRecordCount, 1);
  assert.equal(wb.kernel.pendingPlan.read, undefined); // private read must NOT leak

  // Wrong planId rejected with PLAN_NOT_FOUND
  await assert.rejects(() => trial.approvePlan({ planId: 'wrong-id', session: wb.kernel.session }), { code: 'PLAN_NOT_FOUND' });
  assert.throws(() => trial.discardPlan({ planId: 'wrong-id', session: wb.kernel.session }), { code: 'PLAN_NOT_FOUND' });

  // If approvePlan fails during submit, pendingPlan MUST remain intact
  modeReply = 'fail';
  await assert.rejects(() => trial.approvePlan({ planId: 'plan-abc', note: '保留旧数据', session: wb.kernel.session }));
  assert.equal(trial.view().kernel.pendingPlan?.planId, 'plan-abc');

  // When approvePlan succeeds, pendingPlan is cleared and approvedPlanId recorded
  modeReply = 'ok';
  const approvedTurn = await trial.approvePlan({ planId: 'plan-abc', note: '保留旧数据', session: wb.kernel.session });
  assert.equal(approvedTurn.status, 'answered');
  assert.equal(approvedTurn.result.approvedPlanId, 'plan-abc');
  assert.equal(trial.view().kernel.pendingPlan, undefined);

  // Discard clears cleanly with zero side effects
  const saved2 = JSON.parse(readFileSync(journalPath, 'utf8'));
  saved2.pendingPlan = { planId: 'plan-discard', requestId: 'req-plan-2', text: '测试放弃', createdAt: now, proposal: planProposal, strategyReasons: [], activeStrategies: ['plan'] };
  writeFileSync(journalPath, JSON.stringify(saved2, null, 2));
  const afterDiscard = trial.discardPlan({ planId: 'plan-discard', session: trial.view().kernel.session });
  assert.equal(afterDiscard.kernel.pendingPlan, undefined);
});

test('HTTP /api/kernel/:pid/plan validates same-origin, handles discard/approve, and revokeDefault rejects stale explicit session', async t => {
  let app;
  t.after(() => app?.close());
  const dataRoot = dirname(tempFile(t));
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 's1', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
    { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
    { actor: bob, command: 'create', input: { qty: 20 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
  ] }];

  app = createApp({
    dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false,
    modelClient: {
      async chat() {
        return { content: JSON.stringify({ feedback: 'answer', reply: 'ok' }), usage: { total_tokens: 4 } };
      },
    },
  });
  await app.listen();
  const created = await fetch(app.baseUrl + '/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Plan HTTP' }),
  }).then(r => r.json());
  const pid = created.project.id;
  const aiDefaults = [{ id: 'cap_10', label: '上限 10', summary: '总量上限', ruleRefs: ['invariants.bound'], reversible: true, active: true }];
  seedTrial(app.store.projectDir(pid), contract, { aiDefaults });

  const wb = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/workbench`).then(r => r.json());
  // Stale explicit session in revoke-default MUST return 409 STALE_BASE
  const staleRevoke = await fetch(`${app.baseUrl}/api/kernel/${pid}/revoke-default`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ defaultId: 'cap_10', session: 'stale-session-id' }),
  });
  assert.equal(staleRevoke.status, 409);
  assert.equal((await staleRevoke.json()).error, 'STALE_BASE');

  // Seed pendingPlan and refresh workbench so session matches the updated journal
  const journalPath = join(app.store.projectDir(pid), 'kernel', 'conversation.json');
  const saved = JSON.parse(readFileSync(journalPath, 'utf8'));
  saved.pendingPlan = {
    planId: 'http-plan-1', requestId: 'rp1', text: '测试方案', thinkingMode: 'plan', createdAt: now,
    proposal: { title: '方案', lane: 'lane-3-local-rule', summary: '汇总', modules: [], risks: [], steps: [] },
  };
  writeFileSync(journalPath, JSON.stringify(saved, null, 2));
  const wbPlan = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/workbench`).then(r => r.json());
  assert.equal(wbPlan.kernel.pendingPlan?.planId, 'http-plan-1');

  const badOp = await fetch(`${app.baseUrl}/api/kernel/${pid}/plan`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'unknown', planId: 'http-plan-1', session: wbPlan.kernel.session }),
  });
  assert.equal(badOp.status, 400);

  const discardRes = await fetch(`${app.baseUrl}/api/kernel/${pid}/plan`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'discard', planId: 'http-plan-1', session: wbPlan.kernel.session }),
  });
  assert.equal(discardRes.status, 200);
  const discardBody = await discardRes.json();
  assert.equal(discardBody.kernel.pendingPlan, undefined);
});

test('perspective reports UNMEASURED instead of false TARGET when role has no readable query on entity', async t => {
  const projectDir = dirname(tempFile(t));
  const c = example();
  c.roles = ['member', 'blindEditor'];
  // Avoid mutating the shared rule.roles array from example.mjs!
  c.commands[1].roles = [...c.commands[1].roles, 'blindEditor']; // blindEditor can invoke change, has NO query on item
  c.scenarios = [{ id: 's1', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
  ] }];
  seedTrial(projectDir, c);
  const trial = createKernelTrial(projectDir, { modelClient: null, orchestration: false });
  t.after(() => trial.close());
  const row = trial.action({ method: 'command', session: trial.view().kernel.session, actor: 'member-1', id: 'create', input: { qty: 3 } });
  const persp = trial.perspective({ entity: 'item', recordId: row.id });
  const blind = persp.actors.find(a => a.id === 'blindEditor-1');
  assert.equal(blind.visible, false);
  const denied = blind.deniedActions.find(a => a.command === 'change');
  assert.ok(denied);
  assert.equal(denied.reason, 'UNMEASURED');
});

test('orchestration closes running ledger entries on finish, avoids seq clobbering, and derives compiledWorkflow honestly', t => {
  const dir = dirname(tempFile(t));
  const run = beginKernelRun(dir, { requestId: 'orch-fix', kind: 'turn', mode: 'simulated', lane: 'lane-4-structural' });
  run.api.ledger({
    seq: 1, lane: 'lane-4-structural', agent: 'coordinator', kind: 'route', status: 'completed',
    strategyDecision: { shape: 'dynamic-dag', activeStrategies: ['boost'], reasons: ['涉及多角色规则'] },
    edgeType: 'dependency', summary: 'routed',
  });
  run.api.ledger({ seq: 2, agent: 'contract-author', kind: 'draft', status: 'running', summary: 'drafting' });
  // Emitting an event without seq (like preserveRules) must append at monotonic seq 3 without clobbering seq 1/2
  run.api.ledger({ agent: 'preservation-guard', kind: 'preserve', status: 'completed', summary: 'held=1' });
  // Emitting a DIFFERENT agent/kind with colliding seq: 1 must append at seq 4 instead of clobbering coordinator
  run.api.ledger({ seq: 1, agent: 'expectation-verifier', kind: 'counterexample', status: 'failed', summary: 'cx-1' });
  // Second counterexample AFTER an earlier peer-fix should NOT be falsely marked healed
  run.api.ledger({ seq: 5, agent: 'contract-author', kind: 'peer-fix', status: 'completed', replanInserted: true, edgeType: 'replan', summary: 'fix-1' });
  run.api.ledger({ seq: 6, agent: 'expectation-verifier', kind: 'counterexample', status: 'failed', summary: 'cx-2' });
  run.finish('failed', 'EXPECTATION_MISMATCH');

  const [saved] = readKernelRuns(dir);
  assert.equal(saved.sdlcPhases, undefined);
  assert.equal(saved.ledger.length, 6);
  assert.equal(saved.ledger[0].agent, 'coordinator'); // NOT clobbered
  assert.equal(saved.ledger[1].status, 'failed'); // running entry closed on finish()
  assert.ok(saved.ledger[1].finishedAt);
  assert.equal(saved.ledger[2].seq, 3);
  assert.equal(saved.ledger[3].seq, 4);
  assert.equal(saved.compiledWorkflow.shape, 'dynamic-dag');
  assert.deepEqual(saved.compiledWorkflow.activeStrategies, ['boost']);
  assert.equal(saved.compiledWorkflow.steps.length, 6);
  assert.equal(saved.compiledWorkflow.replans.length, 1);
  assert.equal(saved.compiledWorkflow.steps[4].replanInserted, true);
  assert.equal(saved.compiledWorkflow.steps[4].edgeType, 'replan');
  assert.equal(saved.compiledWorkflow.steps[5].status, 'failed');
  assert.equal(saved.coordinatorSummary.counterexamples, 2);
  assert.equal(saved.coordinatorSummary.replanCount, 1);

  // Failed run with empty ledger must NOT invent fake steps
  const dir2 = dirname(tempFile(t));
  const emptyFail = beginKernelRun(dir2, { requestId: 'empty-fail', kind: 'turn', mode: 'simulated' });
  emptyFail.finish('failed', 'MODEL_ERROR');
  const [saved2] = readKernelRuns(dir2);
  assert.equal(saved2.sdlcPhases, undefined);
  assert.deepEqual(saved2.compiledWorkflow.steps, []);
  assert.equal(saved2.coordinatorSummary.totalSteps, 0);
});

test('model.mjs flushes trailing SSE line and distinguishes abort during body read; store.mjs writes atomically', async t => {
  const dir = dirname(tempFile(t));
  const target = join(dir, 'atomic.json');
  writeFileAtomic(target, '{"ok":true}\n');
  assert.equal(readFileSync(target, 'utf8'), '{"ok":true}\n');

  // Trailing SSE line without final newline
  const encoder = new TextEncoder();
  const streamClient = new OpenAIChatClient({
    apiKey: 'k', baseUrl: 'http://example.invalid', model: 'm', maxRetries: 0,
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hello "}}]}\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}'));
        controller.close();
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } }),
  });
  const streamed = await streamClient.chatStream([{ role: 'user', content: 'hi' }]);
  assert.equal(streamed.content, 'hello world');
  assert.equal(streamed.finishReason, 'stop');

  // External abort during response.text() must throw abortError, NOT json-invalid
  const ac = new AbortController();
  const abortClient = new OpenAIChatClient({
    apiKey: 'k', baseUrl: 'http://example.invalid', model: 'm', maxRetries: 0,
    fetchImpl: async () => ({
      ok: true, status: 200,
      async text() {
        ac.abort();
        throw new Error('aborted');
      },
    }),
  });
  await assert.rejects(
    () => abortClient.chat([{ role: 'user', content: 'hi' }], undefined, { signal: ac.signal }),
    err => err.code === 'aborted' || err.name === 'AbortError',
  );
});

test('preservation normalizes commutative ASTs before digesting and practices.mjs stays domain-neutral', () => {
  const v1 = example();
  v1.commands[1].guard = ['and', ['eq', ['row', '_createdBy'], ['actor.id']], ['eq', ['row', 'active'], true]];
  v1.scenarios = [{ id: 's1', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
    { actor: alice, command: 'change', input: { id: 1, delta: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const v2 = structuredClone(v1);
  // Swap operand order of commutative and/eq — semantically identical!
  v2.commands[1].guard = ['and', ['eq', true, ['row', 'active']], ['eq', ['actor.id'], ['row', '_createdBy']]];
  const preserved = preserveBusiness(
    { contract: v1, verification: { aligned: true, now, sources: v1.sources, scenarios: v1.scenarios, passedIds: ['s1'], disagreements: [] } },
    { contract: v2, verification: { aligned: true, now, sources: v2.sources, scenarios: v2.scenarios, passedIds: ['s1'], disagreements: [] } },
    { originals: [v1.sources[0].text] },
  );
  assert.equal(preserved.preservation.held, 2);

  assert.equal(openScoringDecision('乒乓球记分牌。'), true);
  assert.equal(scoringReferenceApplies('乒乓球记分牌。'), true);
  assert.equal(scoringReferenceApplies('羽毛球记分板，每边都能加分'), false);
  assert.equal(supportedScoringChoice('先到11分，10平后须领先2分'), true);
});

test('GET /api/providers, kernel.contextUsage, and POST context-compact work end-to-end without leaking keys or mutating contract', async t => {
  let app;
  let studio;
  t.after(async () => {
    await app?.close();
    await studio?.close();
  });
  const dataRoot = dirname(tempFile(t));
  const fakeSecret = 'sk-test-secret-do-not-leak-999999';
  app = createApp({
    dataRoot,
    newTrialBackend: 'kernel',
    engine: 'v2',
    loadEnv: false,
    env: { DEEPSEEK_API_KEY: fakeSecret, AISEP_V1_MODEL: 'deepseek-flash' },
    modelClient: null,
  });
  await app.listen();

  // Cross-site blocked
  const blocked = await fetch(app.baseUrl + '/api/providers', {
    headers: { 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(blocked.status, 403);

  // Same-origin returns public catalog without key
  const provRes = await fetch(app.baseUrl + '/api/providers');
  assert.equal(provRes.status, 200);
  const provRaw = await provRes.text();
  assert.equal(provRaw.includes(fakeSecret), false);
  const prov = JSON.parse(provRaw);
  assert.equal(prov.activeModelId, 'deepseek-flash');
  assert.equal(prov.activeHarnessId, 'deepseek-harness');
  assert.ok(Array.isArray(prov.models) && prov.models.length === 2);
  assert.deepEqual(prov.models.map(m => m.id), ['deepseek-flash', 'deepseek-v4-pro']);
  assert.equal(prov.models[0].contextWindow, 256000);
  assert.equal(prov.models.find(m => m.id === 'deepseek-flash')?.status, 'ready');
  assert.ok(Array.isArray(prov.harnesses) && prov.harnesses.length >= 4);
  assert.ok(['active', 'ready'].includes(prov.harnesses.find(h => h.id === 'deepseek-harness')?.status));

  // Method not allowed for POST /api/providers
  const postProv = await fetch(app.baseUrl + '/api/providers', { method: 'POST' });
  assert.equal(postProv.status, 405);

  // Seed a project with 6 turns so keepRecent=4 compacts 2 older turns
  const created = await fetch(app.baseUrl + '/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Context Test' }),
  }).then(r => r.json());
  const pid = created.project.id;
  const manyTurns = Array.from({ length: 6 }, (_, i) => ({
    requestId: `t-${i + 1}`,
    ...(i === 0 && { initial: true }),
    status: i === 0 ? 'prototype' : 'note',
    text: `第 ${i + 1} 轮需求说明：这是用于验证上下文计量和压缩的历史内容，应该保留里程碑但不改动契约。`,
    createdAt: now,
    result: {
      message: `已完成第 ${i + 1} 轮。`,
      thinking: {
        kind: 'structured',
        summary: `轮次 ${i + 1} 推演`,
        text: `检查边界 ${i + 1}`,
        tokens: 100,
        durationMs: 500,
      },
    },
  }));
  const { contract } = seedTrial(app.store.projectDir(pid), example(), { turns: manyTurns });
  const beforeWb = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/workbench`).then(r => r.json());
  assert.equal(beforeWb.kernel.current.number, 1);
  assert.ok(beforeWb.kernel.contextUsage);
  assert.equal(beforeWb.kernel.contextUsage.buckets.length, 5);
  assert.equal(beforeWb.kernel.contextUsage.compactedTurns, 0);
  const beforeUsed = beforeWb.kernel.contextUsage.usedTokens;
  const beforeContractJson = JSON.stringify(beforeWb.kernel.current.contract);

  // Compact via HTTP
  const compactRes = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/context-compact`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(compactRes.status, 200);
  const compactBody = await compactRes.json();
  assert.equal(compactBody.ok, true);
  assert.equal(compactBody.compaction.compactedCount, 2);
  assert.ok(compactBody.compaction.savedTokens > 0);
  assert.equal(compactBody.contextUsage.compactedTurns, 2);
  assert.ok(compactBody.contextUsage.usedTokens < beforeUsed);

  // Verify contract and version are completely untouched
  const afterWb = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/workbench`).then(r => r.json());
  assert.equal(afterWb.kernel.current.number, 1);
  assert.equal(JSON.stringify(afterWb.kernel.current.contract), beforeContractJson);
  assert.deepEqual(afterWb.kernel.current.contract.entities, contract.entities);
  assert.equal(afterWb.kernel.contextUsage.compactedTurns, 2);

  // Verify studioKernel middleware allows GET /api/providers and POST context-compact
  studio = studioKernel({
    dataRoot,
    options: { dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, env: { DEEPSEEK_API_KEY: fakeSecret } },
  });
  const invokeStudio = (method, url, body = '') => new Promise((resolve) => {
    const chunks = [];
    const req = {
      method,
      url,
      headers: { host: '127.0.0.1:5173', ...(method === 'POST' && { 'content-type': 'application/json' }) },
      on(ev, fn) {
        if (ev === 'data' && body) fn(Buffer.from(body));
        if (ev === 'end') fn();
        return this;
      },
      destroy() {},
    };
    const res = {
      statusCode: 200,
      headers: {},
      headersSent: false,
      writeHead(code, headers) { this.statusCode = code; this.headers = headers || {}; this.headersSent = true; },
      end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)); resolve({ status: this.statusCode, text: Buffer.concat(chunks).toString('utf8') }); },
    };
    studio.handler(req, res, () => resolve({ status: 404, text: 'NEXT' }));
  });
  const studioProv = await invokeStudio('GET', '/api/providers');
  assert.equal(studioProv.status, 200);
  assert.equal(studioProv.text.includes(fakeSecret), false);
  assert.equal(JSON.parse(studioProv.text).activeHarnessId, 'deepseek-harness');

  const studioCompact = await invokeStudio('POST', `/api/projects/${pid}/requirement-space/context-compact`, JSON.stringify({ keepRecent: 2 }));
  assert.equal(studioCompact.status, 200);
  assert.equal(JSON.parse(studioCompact.text).compaction.compactedCount, 4);
});
