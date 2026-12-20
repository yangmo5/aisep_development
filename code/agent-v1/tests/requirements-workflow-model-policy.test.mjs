import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ModelRouter, loadModelProviders} from '../server/model-providers.mjs';
import {createRequirementsWorkflow} from '../server/requirements/space/agents/workflow/coordinator.mjs';
import {createWorkflowWorkers} from '../server/requirements/space/agents/workflow/workers.mjs';
import {createWorkflowStore} from '../server/requirements/space/agents/workflow/store.mjs';
import {createV2Specialists, createV2Transport} from '../server/requirements/space/agents/workflow/v2/specialists.mjs';
import {runDrafting} from '../server/requirements/space/drafting/draft-runner.mjs';

const flash = {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high'};
const messages = [{role: 'user', content: 'Return JSON.'}];
const usage = {prompt_tokens: 10, completion_tokens: 20, total_tokens: 30, prompt_cache_hit_tokens: 7,
  completion_tokens_details: {reasoning_tokens: 12}};
const evidence = {sources: [], clauses: [], interactionContext: []};
const audit = {evidence, obligations: [], compactSpecView: {}, executableSpec: {actions: [], queries: []}, verification: {ok: true}};
const passed = JSON.stringify({ok: true, findings: [], suggestions: []});
function reply(content = '{}', {finish = 'stop', counts = usage, reasoning = ''} = {}) {
  return Response.json({choices: [{finish_reason: finish, message: {role: 'assistant', content, reasoning_content: reasoning}}], usage: counts});
}
// Use the real registry, router, request serializer and response decoder. Only fetch is replaced.
function offline(respond = () => reply()) {
  const wire = [], records = [];
  const registry = loadModelProviders({DEEPSEEK_API_KEY: 'offline', AISEP_V1_API_KEY: 'offline'});
  const modelClient = new ModelRouter(registry, {maxRetries: 2, sleep: async () => {}, fetchImpl: async (_url, init) => {
    wire.push(JSON.parse(init.body));
    return respond(wire.length, init.signal);
  }});
  return {wire, records, modelClient, selection: flash, onCall: record => records.push(record)};
}
function tempProject(t) {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'aisep-policy-'));
  t.after(() => {assert.equal(realpathSync(dir), dir); rmSync(dir, {recursive: true, force: true});});
  return dir;
}
function omitted(body) {
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.reasoning_effort, 'high');
  assert.equal(Object.hasOwn(body, 'max_tokens'), false, `wire included max_tokens=${body.max_tokens}`);
}
const archive = name => readFileSync(new URL(`../../../proposal/evidence/2026-12-15-model-length/forum/${name}`, import.meta.url), 'utf8');
const schemaPacket = JSON.parse(JSON.parse(archive('request.json')).messages.at(-1).content);
const schemaResult = archive('response.txt');
const generation = JSON.parse(archive('generation.json'));
const baseline = JSON.parse(archive('baseline.json'));

test('forum schema replays the 41,055-token answer through validation without sending the former 32,000 cap', async () => {
  const f = offline(() => reply(schemaResult, {counts: generation.usage, reasoning: 'x'.repeat(generation.reasoningChars)}));
  const specialists = createV2Specialists(f);
  const result = await specialists.runSingle('domain.schema', schemaPacket);
  assert.equal(result.units.length, 5);
  assert.equal(result.propertyUnits.length, 3);
  assert.equal(f.wire.length, 1);
  omitted(f.wire[0]);
  assert.deepEqual(f.wire[0].response_format, {type: 'json_object'});
  const [record] = f.records;
  assert.equal(Object.hasOwn(record.request.options, 'maxTokens'), false);
  assert.ok(record.request.options.requestTimeoutMs > generation.elapsedMs);
  assert.equal(record.response.originalReasoningChars, 118414);
  assert.equal(record.usage.completionTokens, 41055);
  assert.equal(record.usage.reasoningTokens, 30126);
  assert.equal(record.usage.cachedTokens, 30336);
  assert.equal(specialists.snapshot().usage.totalTokens, 71634);
  assert.equal(JSON.stringify(record).includes('x'.repeat(100)), false);
});

for (const mode of ['classic', 'coordinator-v2', 'workflow-v3']) {
  test(`${mode} Studio modelClient preserves a local view deadline, JSON format and working fence`, async t => {
    const f = offline();
    const workflow = createRequirementsWorkflow({...f, mode, projectDir: tempProject(t)});
    const controller = new AbortController();
    let checks = 0;
    await workflow.modelClient.chat(messages, [], {responseFormat: 'json_object', temperature: 0, requestTimeoutMs: 240000,
      signal: controller.signal, assertCurrent: () => checks++});
    omitted(f.wire[0]);
    assert.equal(f.wire[0].temperature, 0);
    assert.deepEqual(f.wire[0].response_format, {type: 'json_object'});
    const timeout = f.records[0].request.options.requestTimeoutMs;
    assert.ok(timeout > 230000 && timeout <= 240000);
    assert.ok(checks >= 2);
    controller.abort();
    await assert.rejects(workflow.modelClient.chat(messages, [], {signal: controller.signal}), {code: 'WORKFLOW_ABORTED'});
    assert.equal(f.wire.length, 1);
  });
}

test('complex analysis, implementation, coordination and review transports omit only implicit Flash high caps', async () => {
  const f = offline(), classic = createWorkflowWorkers(f), v2 = createV2Transport(f);
  for (const role of ['analysis', 'analysis.audit', 'modeling', 'modeling.declarations', 'modeling.unit.sales.repair', 'review']) {
    await classic.transport(role).chat(messages);
  }
  for (const role of ['coordinator', 'extractor', 'domain.schema', 'domain.unit', 'property.unit', 'semantic.auditor']) {
    await v2.chat(role, messages);
  }
  assert.equal(f.wire.length, 12);
  f.wire.forEach(omitted);
  await classic.transport('modeling').chat(messages, [], {maxTokens: 65536});
  await v2.chat('coordinator', messages, [], {maxTokens: 4096, requestTimeoutMs: 30000});
  await v2.chat('domain.unit', messages, [], {maxTokens: 32000});
  await createWorkflowWorkers({...f, limits: {maxTokens: 9999}}).transport().chat(messages);
  await createV2Transport({...f, selection: {...flash, reasoningEffort: 'low'}}).chat('domain.schema', messages);
  assert.deepEqual(f.wire.slice(12).map(body => body.max_tokens), [65536, 4096, 32000, 9999, 65536]);
});

test('quick structured intake keeps the actual 4096-token and 75-second request', async t => {
  const f = offline(() => reply('{"unsupported":true}'));
  const workflow = createRequirementsWorkflow({...f, mode: 'workflow-v3', projectDir: tempProject(t)});
  const {withStructuredIntake} = await import('../server/core/collection-intake.mjs');
  const shortcut = withStructuredIntake({...workflow, prepareIntake: () => 'fallback'}, {
    kind: 'fixture', prompt: () => ({instructions: 'Extract fields.', promptVersion: 'fixture/1'}),
    compile() {throw new Error('unsupported');},
  });
  const started=Date.now();
  assert.equal(await shortcut.prepareIntake({text: 'List books.'}), 'fallback');
  assert.deepEqual(f.wire.map(body => body.max_tokens), [4096]);
  // The workflow forwards the time remaining at dispatch, including setup time.
  const sent=f.records[0].request.options.requestTimeoutMs;
  assert.ok(sent<=75000 && sent>=75000-(Date.now()-started),`unexpected timeout ${sent}`);
});

test('native drafting does not reintroduce its implicit limit before the classic transport', async () => {
  const f = offline();
  const workers = createWorkflowWorkers(f);
  await runDrafting({text: 'Track book loans.', selection: flash, modelClient: workers.transport('modeling'), maxAttempts: 1});
  assert.equal(f.wire.length, 1);
  omitted(f.wire[0]);
});

test('specialist cache separates provider default, explicit limits even above 25000, and other selections', async t => {
  const f = offline(() => reply(passed)), store = createWorkflowStore(tempProject(t));
  const run = (limits, selection = flash) => createV2Specialists({...f, store, selection, limits})
    .runSingle('semantic.auditor', audit, {reasoningEffort: selection.reasoningEffort});
  await run({});
  await run({});
  await run({maxTokens: 25000});
  await run({maxTokens: 42000});
  await run({maxTokens: 42000});
  await run({}, {...flash, model: 'deepseek-v4-pro'});
  await run({}, {...flash, reasoningEffort: 'low'});
  assert.deepEqual(f.wire.map(body => body.max_tokens), [undefined, 25000, 42000, 25000, 32000]);
  assert.equal(store.readCalls().length, 5);
});

test('truncated reasoning is counted once, the one low retry is bounded and the next assignment remains high', async () => {
  const f = offline(n => n === 1 ? reply('', {finish: 'length', counts: baseline.usage, reasoning: 'x'.repeat(baseline.reasoningChars)})
    : n === 2 ? reply(schemaResult, {counts: generation.usage}) : reply(passed));
  const specialists = createV2Specialists({...f, limits: {maxCalls: 3}});
  await specialists.runSingle('domain.schema', schemaPacket);
  await specialists.runSingle('semantic.auditor', audit);
  assert.deepEqual(f.wire.map(body => [body.reasoning_effort, body.max_tokens]), [['high', undefined], ['low', 32000], ['high', undefined]]);
  assert.equal(f.records[0].error.code, 'WORKFLOW_RESPONSE_TRUNCATED');
  assert.equal(f.records[0].usage.reasoningTokens, 32000);
  assert.equal(specialists.snapshot().usage.totalTokens, 134243);
  assert.equal(specialists.snapshot().remainingCalls, 0);
});

for (const api of ['classic', 'v2']) {
  function client(f, limits = {}, initialCalls = []) {
    const options = {...f, limits, initialCalls};
    if (api === 'v2') {
      const transport = createV2Transport(options);
      return {snapshot: transport.snapshot, chat: (opts = {}) => transport.chat('domain.schema', messages, [], opts, {signal: opts.signal})};
    }
    const workers = createWorkflowWorkers(options);
    return {snapshot: workers.snapshot, chat: (opts = {}) => workers.transport('modeling').chat(messages, [], opts)};
  }
  test(`${api} cancellation reaches fetch, marks missing usage unknown and cannot start another attempt`, async () => {
    const controller = new AbortController();
    let aborted = false;
    const f = offline((_n, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => {aborted = true; reject(signal.reason);}, {once: true});
      controller.abort();
    }));
    const transport = client(f);
    await assert.rejects(transport.chat({signal: controller.signal}), {code: 'WORKFLOW_ABORTED'});
    assert.equal(aborted, true);
    assert.equal(f.wire.length, 1);
    assert.equal(f.records[0].error.code, 'WORKFLOW_ABORTED');
    assert.equal(f.records[0].transport.attemptsUsed, 1);
    assert.equal(transport.snapshot().usage.totalTokens, null);
    assert.equal(transport.snapshot().usage.unknownCalls, 1);
  });
  test(`${api} local response and reasoning guards retain a numeric receipt on rejection`, async () => {
    const f = offline(n => reply(n === 1 ? '12345' : '{}', {reasoning: 'hidden', counts: {...usage, note: 'provider text'}}));
    const transport = client(f, {maxResponseChars: 4, maxReasoningChars: 5});
    for (let i = 0; i < 2; i++) await assert.rejects(transport.chat(), {code: 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED'});
    assert.equal(f.records[0].response.content, '1234');
    assert.equal(f.records[1].response.originalReasoningChars, 6);
    assert.doesNotMatch(JSON.stringify(f.records), /hidden|provider text/);
    assert.equal(transport.snapshot().usage.totalTokens, 60);
    assert.equal(transport.snapshot().usage.reasoningTokens, 24);
    assert.equal(transport.snapshot().usage.cachedTokens, 14);
  });
  test(`${api} explicit token budget reserves for concurrent output, charges actual usage, and survives reopening`, async () => {
    const {promise, resolve} = Promise.withResolvers();
    const f = offline(() => promise);
    const limits = {maxTotalTokens: 70000};
    const transport = client(f, limits);
    const first = transport.chat();
    try {
      await assert.rejects(transport.chat(), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
    } finally {resolve(reply('{}', {counts: {prompt_tokens: 2000, completion_tokens: 3000, total_tokens: 5000}}));}
    await first;
    assert.equal(transport.snapshot().remainingTokens, 65000);
    await assert.rejects(transport.chat(), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
    const restored = client(f, limits, f.records);
    await assert.rejects(restored.chat(), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
    assert.equal(f.wire.length, 1);
    assert.equal(restored.snapshot().calls, 1);
  });
  test(`${api} a short request deadline actually stops a non-cooperative model and preserves a receipt`, async () => {
    const f = offline(() => new Promise(resolve => setTimeout(() => resolve(reply()), 120)));
    const transport = client(f, {timeoutMs: 2000});
    await assert.rejects(transport.chat({requestTimeoutMs: 20}), {code: 'WORKFLOW_DEADLINE_EXCEEDED'});
    assert.equal(f.records[0].error.code, 'WORKFLOW_DEADLINE_EXCEEDED');
    assert.equal(f.records[0].response, null);
    await assert.rejects(transport.chat({maxTokens: 0}), {code: 'WORKFLOW_PACKET_INVALID'});
    await assert.rejects(transport.chat({requestTimeoutMs: 0}), {code: 'WORKFLOW_PACKET_INVALID'});
    assert.equal(f.wire.length, 1);
  });
}

test('retained forum cost prevents the next long call before HTTP, even with call slots available', async () => {
  const f = offline(() => reply(schemaResult));
  const initialCalls = [{id: 27, role: 'coordinator', startedAt: new Date().toISOString(), usage: {totalTokens: 362470}}];
  const transport = createV2Transport({...f, limits: {maxTotalTokens: 430000, maxCalls: 120}, initialCalls});
  const specialists = createV2Specialists({transport});
  await assert.rejects(specialists.runSingle('domain.schema', schemaPacket), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
  assert.equal(transport.snapshot().calls, 1);
  assert.equal(transport.snapshot().remainingTokens, 67530);
  assert.equal(f.wire.length, 0);
});

test('the output fallback cannot spend reserved review calls or exceed the token budget', async () => {
  for (const [limits, code] of [[{maxCalls: 2}, 'WORKFLOW_CALL_BUDGET_EXCEEDED'],
    [{maxTotalTokens: 85000}, 'WORKFLOW_TOKEN_BUDGET_EXCEEDED']]) {
    const f = offline(() => reply('', {finish: 'length', counts: baseline.usage}));
    const specialists = createV2Specialists({...f, limits});
    await assert.rejects(specialists.runSingle('semantic.auditor', audit, {reserveCalls: 1}), {code});
    assert.equal(f.wire.length, 1);
    assert.equal(specialists.snapshot().usage.totalTokens, 62579);
  }
});

test('one transient retry keeps the same provider-default request and counts unknown usage separately', async () => {
  const f = offline(n => n === 1 ? new Response('', {status: 503}) : reply(passed));
  const specialists = createV2Specialists({...f, limits: {maxCalls: 2}});
  await specialists.runSingle('semantic.auditor', audit, {retryTransientProvider: true});
  assert.equal(f.wire.length, 2);
  f.wire.forEach(omitted);
  assert.deepEqual(f.records.map(r => r.transport.attemptsUsed), [1, 1]);
  assert.equal(specialists.snapshot().usage.unknownCalls, 1);
  assert.equal(specialists.snapshot().usage.totalTokens, 30);
});

test('workflow-v3 structural feedback reaches the same policy at the staged planning boundary', async t => {
  const {compileDraft} = await import('../server/requirements/space/drafting/draft-compiler.mjs');
  const {DRAFT_EXAMPLE} = await import('../server/requirements/space/drafting/draft-prompt.mjs');
  const {createSpaceRecord} = await import('../server/requirements/space/space-store.mjs');
  const projectDir = tempProject(t);
  const {space} = createSpaceRecord(projectDir, compileDraft(structuredClone(DRAFT_EXAMPLE)).space);
  const f = offline(() => reply('{"route":"unsupported","rationale":"No selected object can express this rule."}'));
  const workflow = createRequirementsWorkflow({...f, mode: 'workflow-v3', projectDir});
  const result = await workflow.draft({structuralFeedback: true, text: 'Add a lending restriction.', beforeSpace: space,
    scope: {catalog: {}, target: {kind: 'action', id: DRAFT_EXAMPLE.actions[0].id}}});
  assert.equal(result.unsupported, true);
  assert.equal(JSON.parse(f.wire[0].messages.at(-1).content).stage, 'plan');
  omitted(f.wire[0]);
  assert.equal(result.meta.maxTokens, null);
  assert.ok(f.records[0].request.options.requestTimeoutMs <= 600000);
});

test('an aborted workflow-v3 intake stops before coordination, without a model receipt', async t => {
  const f = offline();
  const workflow = createRequirementsWorkflow({...f, mode: 'workflow-v3', projectDir: tempProject(t)});
  await assert.rejects(workflow.prepareIntake({text: 'Track purchases.', signal: AbortSignal.abort()}), {code: 'WORKFLOW_ABORTED'});
  assert.equal(f.wire.length, 0);
  assert.equal(workflow.snapshot().calls, 0);
});

test('a queued caller loses its slot on cancellation without an HTTP attempt or token charge', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const f = offline(n => {entered.resolve(); return n === 1 ? release.promise : reply();});
  const transport = createV2Transport({...f, maxParallel: 1, limits: {maxTotalTokens: 150000}});
  const first = transport.chat('domain.unit', messages);
  await entered.promise;
  try {
    const controller = new AbortController();
    const second = transport.chat('property.unit', messages, [], {}, {signal: controller.signal});
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await assert.rejects(second, {code: 'WORKFLOW_ABORTED'});
  } finally {release.resolve(reply());}
  await first;
  assert.equal(f.wire.length, 1);
  assert.equal(f.records.find(r => r.role === 'property.unit').transport.attemptsUsed, 0);
  assert.equal(transport.snapshot().usage.unknownCalls, 0);
  assert.equal(transport.snapshot().remainingTokens, 149970);
  assert.equal(transport.snapshot().calls, 1);
  const restored = createV2Transport({...f, initialCalls: f.records, limits: {maxCalls: 2, maxTotalTokens: 150000}});
  assert.equal(restored.snapshot().remainingCalls, 1);
  await restored.chat('coordinator', messages);
  assert.equal(f.records.at(-1).id, 3);
});

for (const mode of ['classic', 'workflow-v3']) {
  test(`${mode} cancellation during intake reaches the outstanding model call and prevents recovery`, async t => {
    const controller = new AbortController();
    let stopped = false;
    const f = offline((_n, signal) => {
      signal.addEventListener('abort', () => {stopped = true;}, {once: true});
      controller.abort();
      return reply();
    });
    const workflow = createRequirementsWorkflow({...f, mode, projectDir: tempProject(t)});
    await assert.rejects(workflow.prepareIntake({text: 'List all loans.', signal: controller.signal}), {code: 'WORKFLOW_ABORTED'});
    assert.equal(stopped, true);
    assert.deepEqual(f.records.map(r => r.error?.code), ['WORKFLOW_ABORTED']);
    assert.equal(f.wire.length, 1);
  });
}

test('explicit audit overrides bind their own cache entries and remain ceilings on retries', async t => {
  const f = offline(n => n === 1 ? reply('', {finish: 'length'}) : reply(passed));
  const store = createWorkflowStore(tempProject(t));
  const specialists = createV2Specialists({...f, store});
  await specialists.runSingle('semantic.auditor', audit, {maxTokens: 12000});
  await specialists.runSingle('semantic.auditor', audit, {maxTokens: 12000});
  await specialists.runSingle('semantic.auditor', audit);
  assert.deepEqual(f.wire.map(body => body.max_tokens), [12000, 12000, undefined]);
  assert.equal(specialists.snapshot().usage.totalTokens, 90);
});

test('other providers with the same model label keep the legacy output cap', async () => {
  const f = offline(() => reply(passed));
  const [official] = f.modelClient.registry.providers.filter(p => p.id === flash.provider);
  f.modelClient.registry.providers.push({...official, id: 'custom'});
  const selection = {...flash, provider: 'custom'};
  const specialists = createV2Specialists({...f, selection});
  await specialists.runSingle('semantic.auditor', audit, {reasoningEffort: 'high'});
  await createWorkflowWorkers({...f, selection}).transport().chat(messages);
  assert.deepEqual(f.wire.map(body => body.max_tokens), [25000, 65536]);
});

test('insufficient budget fails before cache allocation and a later sufficiently funded request can run', async t => {
  const f = offline(() => reply(passed)), store = createWorkflowStore(tempProject(t));
  const low = createV2Specialists({...f, store, requestId: 'narrow', limits: {maxTotalTokens: 3000}});
  await assert.rejects(low.runSingle('semantic.auditor', audit), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
  assert.equal(f.wire.length, 0);
  const full = createV2Specialists({...f, store, requestId: 'funded', limits: {maxTotalTokens: 150000}});
  await full.runSingle('semantic.auditor', audit);
  assert.equal(f.wire.length, 1);
  assert.equal(full.snapshot().remainingTokens, 149970);
  await low.runSingle('semantic.auditor', audit);
  assert.equal(low.snapshot().usage.totalTokens, null);
  assert.equal(low.snapshot().remainingTokens, 3000);
  assert.equal(f.wire.length, 1);
});

test('parallel batch preflights all uncached requests against one token allowance', async () => {
  const f = offline(() => reply(passed));
  const specialists = createV2Specialists({...f, limits: {maxTotalTokens: 100000}});
  await assert.rejects(specialists.runParallelBatch([{role: 'semantic.auditor', packet: audit},
    {role: 'semantic.auditor', packet: {...audit, compactSpecView: {version: 2}}}]), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
  assert.equal(f.wire.length, 0);
  assert.equal(specialists.snapshot().calls, 0);
});

test('reported usage above the estimate blocks the result, retains the receipt and prevents further requests', async () => {
  const f = offline(() => reply('{}', {counts: {prompt_tokens: 250, completion_tokens: 80, total_tokens: 330}}));
  const transport = createV2Transport({...f, limits: {maxTotalTokens: 280, maxTokens: 100}});
  await assert.rejects(transport.chat('domain.unit', messages), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
  assert.equal(f.records[0].usage.totalTokens, 330);
  assert.equal(transport.snapshot().remainingTokens, 0);
  transport.resetAttemptBudget();
  await assert.rejects(transport.chat('semantic.auditor', messages), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
  assert.equal(f.wire.length, 1);
});

test('unknown usage holds its reservation across restart without being counted as actual spend', async () => {
  const f = offline(() => reply('{}', {counts: null}));
  const limits = {maxTotalTokens: 100000};
  const transport = createV2Transport({...f, limits});
  await transport.chat('domain.unit', messages);
  const restored = createV2Transport({...f, limits, initialCalls: f.records});
  assert.equal(transport.snapshot().remainingTokens, restored.snapshot().remainingTokens);
  assert.equal(restored.snapshot().usage.totalTokens, null);
  assert.equal(restored.snapshot().usage.unknownCalls, 1);
  await assert.rejects(restored.chat('domain.unit', messages), {code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED'});
  assert.equal(f.wire.length, 1);
});

test('parallel implementation and full extraction go through specialist preparation with the chosen Flash effort', async () => {
  const {modelingPromptExamples} = await import('../server/requirements/space/agents/workflow/modeling-prompts.mjs');
  const {canonicalHash} = await import('../server/requirements/identity-core.mjs');
  const {collectionDeclarations: base, collectionUnit: unit} = modelingPromptExamples();
  const [{id, actionIds, queryIds, scenarioIds, invariantIds}] = base.units;
  const plan = {id: 'property.case', scenarioIds, invariantIds, clauseIds: []};
  const declarations = {...base, units: [{id, actionIds, queryIds, dependsOn: [], clauseIds: []}], propertyUnits: [plan]};
  const declarationsHash = canonicalHash(declarations);
  const domain = {...unit, declarationsHash, scenarios: [], invariants: [],
    nodes: unit.nodes.filter(node => node.id !== 'one' && !node.id.startsWith('identity.'))};
  const property = {...unit, unitId: plan.id, declarationsHash, actions: [], queries: [],
    nodes: unit.nodes.filter(node => ['rows', 'one', 'empty'].includes(node.id) || node.id.startsWith('identity.'))};
  const actionSignatures = domain.actions.map(({id, entityId, inputFields, allowedRoles}) => ({id, entityId, inputFields, allowedRoles}));
  const source = {...evidence, sources: base.draft.sources};
  const extraction = {obligations: [], gaps: [], knowledgeQuestions: [], decisions: [], clauseStatuses: []};
  const f = offline(n => reply(JSON.stringify([domain, property, extraction][n - 1])));
  const specialists = createV2Specialists(f);
  const result = await specialists.runParallelBatch([
    {role: 'domain.unit', packet: {evidence: source, declarations, unitId: id}},
    {role: 'property.unit', packet: {evidence: source, unitId: plan.id, declarationsHash, plan, actionSignatures,
      entities: base.draft.entities, roles: base.draft.roles, obligations: []}},
    {role: 'extractor', packet: {evidence}},
  ]);
  assert.deepEqual(result, [domain, property, extraction]);
  f.wire.forEach(omitted);
  assert.equal(specialists.snapshot().usage.totalTokens, 90);
});

test('reopening a long run reads per-call usage without a second aggregate request-body cap', () => {
  const f = offline();
  const content = 'x'.repeat(150000);
  const initialCalls = Array.from({length: 70}, (_, index) => ({id: index + 1, role: 'domain.unit',
    startedAt: new Date().toISOString(), request: {messages, tools: [], options: flash}, response: {content},
    rawUsage: {input_tokens: 10, output_tokens: 20, input_tokens_details: {cached_tokens: 5}},
    usage: {promptTokens: null, completionTokens: null, totalTokens: null}}));
  const transport = createV2Transport({...f, initialCalls, limits: {maxCalls: 120}});
  assert.equal(transport.snapshot().remainingCalls, 50);
  assert.equal(transport.snapshot().usage.totalTokens, 2100);
  assert.equal(transport.snapshot().usage.cachedTokens, 350);
  assert.equal(f.wire.length, 0);
});

test('an explicit drafting cap is sent as configured and malformed transport limits never reach HTTP', async () => {
  const f = offline();
  const workers = createWorkflowWorkers(f);
  await runDrafting({text: 'Track book loans.', selection: flash, modelClient: workers.transport(), maxAttempts: 1, maxTokens: 18000});
  assert.deepEqual(f.wire.map(body => body.max_tokens), [18000]);
  for (const limits of [{maxTokens: 0}, {maxTotalTokens: -1}, {maxTotalTokens: 1.5}, {timeoutMs: 2 ** 31}, {unknown: 10}]) {
    for (const create of [createWorkflowWorkers, createV2Transport]) {
      assert.throws(() => create({...f, limits}), {code: 'WORKFLOW_LIMITS_INVALID'});
    }
  }
});
