import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  compactConversationHistory,
  estimateTokens,
  inspectProjectContext,
} from '../context/context-engine.mjs';
import {
  HARNESS_STATUS,
  createHarnessRegistry,
  createPlannedHarnessAdapter,
} from '../adapters/harness-adapter.mjs';
import {
  createModelRegistry,
  loadModelCapabilities,
  publicModelCatalog,
  renderModelCapabilitiesMarkdown,
  resolveModelEffort,
  resolveProviderAdapter,
  syncModelCapabilitiesFromApi,
} from '../../server/model-registry.mjs';
import { OpenAIChatClient, parseChatResponse } from '../../server/model.mjs';

test('context-engine: estimateTokens handles empty, ASCII, CJK, mixed, JSON, and circular values', () => {
  assert.equal(estimateTokens(null), 0);
  assert.equal(estimateTokens(undefined), 0);
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('hello world'), 3);
  assert.equal(estimateTokens('你好世界'), 3);
  assert.ok(estimateTokens('中英混合 mixed tokens 12345') > estimateTokens('mixed tokens 12345'));
  assert.ok(estimateTokens({ a: 1, b: '测试文本' }) >= 4);

  const circular = { name: 'loop' };
  circular.self = circular;
  assert.ok(estimateTokens(circular) > 0);
});

test('context-engine: inspectProjectContext returns unified 5-bucket structure and tracks measured usage', () => {
  const contract = { version: 2, entities: [{ id: 'Item', fields: [{ name: 'title', type: 'string' }] }] };
  const turns = [
    { intent: 'create', text: '需要一个记录工具', result: { reply: '已创建初版', version: 'v1', thinking: { text: '先建模实体与主键字段' } } },
    { intent: 'modify', text: '补充状态字段和校验规则，要求拒绝空值写入并且保留历史变更记录。', result: { reply: '已升级到 v2', version: 'v2' } },
  ];

  const estimated = inspectProjectContext({
    contract,
    turns,
    knowledgeCount: 3,
    reference: { tag: 'button', label: 'Save' },
    modelId: 'deepseek-flash',
    harnessId: 'aisep-kernel-native',
    contextWindow: 128000,
  });

  assert.equal(estimated.modelId, 'deepseek-flash');
  assert.equal(estimated.harnessId, 'aisep-kernel-native');
  assert.equal(estimated.contextWindow, 128000);
  assert.equal(estimated.source, 'estimated');
  assert.equal(estimated.buckets.length, 5);
  assert.deepEqual(
    estimated.buckets.map((b) => [b.id, b.labelZh, b.labelEn, b.color]),
    [
      ['system', '系统规范与指令', 'System & Instructions', '#64748b'],
      ['contract', '业务契约 (RDL-K)', 'Business Contract', '#2563eb'],
      ['history', '对话历史与原话', 'Conversation History', '#0d9488'],
      ['knowledge', '知识与元素引用', 'Knowledge & References', '#d97706'],
      ['reasoning', '推理与输出', 'Reasoning & Output', '#7c3aed'],
    ],
  );
  assert.equal(estimated.usedTokens, estimated.buckets.reduce((s, b) => s + b.tokens, 0));
  assert.ok(estimated.pct >= 0 && estimated.pct <= 100);
  assert.equal(Math.round(estimated.pct * 10), estimated.pct * 10);
  assert.ok(estimated.reasoningTokens > 0);

  // Nested usage subsets must NOT be double-counted, and run.usage must suppress run.nodes double-counting.
  const measured = inspectProjectContext({
    contract,
    turns,
    runs: [
      {
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 400,
          total_tokens: 1400,
          cached_tokens: 250,
          prompt_tokens_details: { cached_tokens: 250 },
          reasoning_tokens: 180,
          completion_tokens_details: { reasoning_tokens: 180 },
        },
        nodes: [
          { usage: { prompt_tokens: 1000, completion_tokens: 400, cached_tokens: 250, reasoning_tokens: 180 } },
        ],
      },
      {
        nodes: [
          { cachedTokens: 50, reasoningTokens: 70, tokens: 120 },
        ],
      },
    ],
    compactedTurns: 1,
  });

  assert.equal(measured.source, 'measured');
  assert.equal(measured.cachedTokens, 300);
  assert.equal(measured.reasoningTokens, 250);
  assert.equal(measured.compactedTurns, 1);
  assert.ok(measured.buckets.find((b) => b.id === 'history').tokens <= estimated.buckets.find((b) => b.id === 'history').tokens);

  // Percentage is clamped to 100.
  const clamped = inspectProjectContext({ contract, turns, contextWindow: 10 });
  assert.equal(clamped.pct, 100);
});

test('context-engine: compactConversationHistory preserves version milestones without mutating contract or turns', () => {
  const contract = Object.freeze({ version: 'v5', entities: Object.freeze(['Alpha']) });
  const turns = Array.from({ length: 6 }, (_, i) => ({
    intent: 'update',
    version: `v${i + 1}`,
    text: `第 ${i + 1} 轮需求补充：`.repeat(12) + `细节 ${i + 1}`,
    result: { reply: `已完成第 ${i + 1} 轮更新并核对全部字段边界和写入拒绝条件。`.repeat(4) },
  }));
  const snapshot = JSON.stringify(turns);

  const unchanged = compactConversationHistory(turns.slice(0, 3), { keepRecent: 4, contract });
  assert.deepEqual(unchanged, { compactedCount: 0, savedTokens: 0, summary: '' });

  const result = compactConversationHistory(turns, { keepRecent: 4, contract });
  assert.equal(result.compactedCount, 2);
  assert.ok(result.savedTokens > 0);
  assert.match(result.summary, /v1/);
  assert.match(result.summary, /v2/);
  assert.equal(JSON.stringify(turns), snapshot);
  assert.equal(contract.version, 'v5');
});

test('harness-adapter: registers DeepSeek Harness as primary plus reserved adapters, supports health/execute/abort/register', async (t) => {
  assert.deepEqual(HARNESS_STATUS, { ACTIVE: 'active', READY: 'ready', PLANNED: 'planned' });

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-harness-health-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { LOCALAPPDATA: home, USERPROFILE: home, DEEPSEEK_API_KEY: 'sk-test-ready',
    AISEP_DSH_COMMAND: process.execPath, AISEP_DSH_ENTRY: fileURLToPath(import.meta.url) };
  // Registry now includes Track A kernel-native + Track B deepseek-harness (active when configured) + 3 planned slots
  const registry = createHarnessRegistry({ deepseekDetected: true, env });
  assert.equal(registry.getDefaultId(), 'deepseek-harness');
  const listed = registry.list();
  assert.deepEqual(
    listed.map((item) => [item.id, item.status]),
    [
      ['kernel-native', 'active'],
      ['deepseek-harness', 'active'],
      ['codex-cli', 'planned'],
      ['claude-code', 'planned'],
      ['antigravity-agent', 'planned'],
    ],
  );
  // Public metadata must be JSON-serializable without leaking functions.
  assert.deepEqual(JSON.parse(JSON.stringify(listed)), listed);

  const primary = registry.get('deepseek-harness');
  assert.equal(primary.label, 'DeepSeek Harness');
  assert.equal(primary.capabilities.canEditFiles, true);
  assert.equal((await primary.checkHealth()).ok, true);
  assert.equal((await primary.execute({ step: 1 })).mode, 'runtime-ready');
  assert.equal((await primary.execute({ step: 2 }, { runner: async (t) => t.step * 10 })).output, 20);
  const missing = createHarnessRegistry({ deepseekDetected: true, env: { ...env, AISEP_DSH_ENTRY: path.join(home, 'missing.js') } });
  assert.equal((await missing.get('deepseek-harness').checkHealth()).ok, false);
  assert.equal((await missing.get('deepseek-harness').checkHealth()).detected, false);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => primary.execute({}, { signal: controller.signal }), { code: 'HARNESS_ABORTED' });

  for (const id of ['codex-cli', 'claude-code', 'antigravity-agent']) {
    const adapter = registry.get(id);
    assert.ok(adapter);
    assert.equal(adapter.status, 'planned');
    assert.equal(typeof adapter.capabilities.supportsSandbox, 'boolean');
    await assert.rejects(() => adapter.execute({}), { code: 'HARNESS_NOT_IMPLEMENTED', harnessId: id });
    assert.equal((await adapter.checkHealth()).ok, false);
  }

  const custom = createPlannedHarnessAdapter({ id: 'custom-runner', label: 'Custom Runner' });
  registry.register(custom);
  assert.equal(registry.has('custom-runner'), true);
  assert.equal(registry.list().length, 6);
});

test('model-registry: catalogs live DeepSeek slots with 256K budget and zero secret leakage', async () => {
  const secret = 'sk-test-super-secret-value-9999';
  const unconfigured = publicModelCatalog({});
  assert.deepEqual(
    unconfigured.map((m) => [m.id, m.contextLabel, m.nativeContextWindow, m.status, m.supportsThinking]),
    [
      ['deepseek-flash', '256K', 1_048_576, 'unconfigured', true],
      ['deepseek-v4-pro', '256K', 1_048_576, 'unconfigured', true],
    ],
  );

  const env = { DEEPSEEK_API_KEY: secret, DEEPSEEK_BASE_URL: 'https://api.example.test', AISEP_V1_MODEL: 'deepseek-v4-pro' };
  const registry = createModelRegistry(env);
  assert.equal(registry.activeModelId, 'deepseek-v4-pro');
  const catalog = registry.list();
  assert.equal(catalog.find((m) => m.id === 'deepseek-flash').status, 'ready');
  assert.equal(catalog.find((m) => m.id === 'deepseek-v4-pro').status, 'ready');
  assert.equal(JSON.stringify(catalog).includes(secret), false);

  const defaultRegistry = createModelRegistry({ DEEPSEEK_API_KEY: secret });
  assert.equal(defaultRegistry.activeModelId, 'deepseek-flash');

  const resolved = resolveProviderAdapter('deepseek-flash', env);
  assert.equal(resolved.configured, true);
  assert.equal(resolved.info.baseUrlHost, 'api.example.test');
  assert.equal(JSON.stringify(resolved).includes(secret), false);
  const client = resolved.createClient({ fetchImpl: async () => Response.json({ choices: [{ message: { content: 'ok' } }] }) });
  assert.ok(client instanceof OpenAIChatClient);

  assert.throws(() => resolveProviderAdapter('missing-model', env), { code: 'MODEL_NOT_FOUND' });
});

test('model-capabilities: resolves effort tiers, syncs from official /models API, and renders docs cleanly', async (t) => {
  const manifest = loadModelCapabilities();
  assert.equal(manifest.workingContextBudget, 256_000);
  const flash = manifest.models.find((m) => m.id === 'deepseek-flash');
  assert.deepEqual(flash.effort.supportedLevels, ['off', 'low', 'high', 'max']);
  assert.equal(flash.effort.defaultLevel, 'high');
  assert.deepEqual(flash.inputModalities, ['text', 'image']);

  // Effort alias & wire mapping
  assert.deepEqual(resolveModelEffort('deepseek-flash', undefined), {
    canonical: 'high',
    apiLevel: 'high',
    wireBody: { reasoning_effort: 'high' },
  });
  assert.deepEqual(resolveModelEffort('deepseek-v4-pro', 'auto'), {
    canonical: 'high',
    apiLevel: 'high',
    wireBody: { reasoning_effort: 'high' },
  });
  assert.deepEqual(resolveModelEffort('deepseek-flash', 'none'), {
    canonical: 'off',
    apiLevel: null,
    wireBody: { thinking: { type: 'disabled' } },
  });
  assert.deepEqual(resolveModelEffort('deepseek-flash', 'minimal'), {
    canonical: 'low',
    apiLevel: 'low',
    wireBody: { reasoning_effort: 'low' },
  });
  assert.deepEqual(resolveModelEffort('deepseek-flash', 'medium'), {
    canonical: 'high',
    apiLevel: 'high',
    wireBody: { reasoning_effort: 'high' },
  });
  assert.deepEqual(resolveModelEffort('deepseek-v4-pro', 'ultra'), {
    canonical: 'max',
    apiLevel: 'max',
    wireBody: { reasoning_effort: 'max' },
  });

  // Verify OpenAIChatClient uses adapter effort resolution directly in outgoing body
  const sentBodies = [];
  const client = new OpenAIChatClient({
    apiKey: 'sk-mock-effort',
    model: 'deepseek-v4-pro',
    fetchImpl: async (_url, init) => {
      sentBodies.push(JSON.parse(init.body));
      return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
    },
  });
  await client.chat([{ role: 'user', content: 'hi' }], []);
  await client.chat([{ role: 'user', content: 'hi' }], [], { reasoningEffort: 'off' });
  await client.chat([{ role: 'user', content: 'hi' }], [], { reasoningEffort: 'max' });
  assert.equal(sentBodies[0].reasoning_effort, 'high');
  assert.deepEqual(sentBodies[1].thinking, { type: 'disabled' });
  assert.equal(sentBodies[1].reasoning_effort, undefined);
  assert.equal(sentBodies[2].reasoning_effort, 'max');

  // Official /models API sync + isolated persistence of JSON & Markdown doc
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-cap-sync-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const tmpManifest = path.join(tmpDir, 'model-capabilities.json');
  const tmpDoc = path.join(tmpDir, 'model-capabilities.md');
  const secret = 'sk-secret-sync-token-999';
  const synced = await syncModelCapabilitiesFromApi(
    { DEEPSEEK_API_KEY: secret, DEEPSEEK_BASE_URL: 'https://api.example.test' },
    {
      manifestPath: tmpManifest,
      docPath: tmpDoc,
      persist: true,
      fetchImpl: async (url) => {
        assert.equal(url, 'https://api.example.test/models');
        return Response.json({
          object: 'list',
          data: [
            {
              id: 'deepseek-flash',
              owned_by: 'deepseek',
              name: 'DeepSeek-V4.1-Flash',
              context_window: 1048576,
              max_output_tokens: 393216,
              input_modalities: ['text', 'image'],
              output_modalities: ['text'],
              effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' },
            },
            {
              id: 'deepseek-v4-pro',
              owned_by: 'deepseek',
              name: 'DeepSeek-V4-Pro',
              context_window: 1048576,
              max_output_tokens: 393216,
              input_modalities: ['text'],
              output_modalities: ['text'],
              effort: { supported_levels: ['low', 'high', 'max'], default_level: 'max' },
            },
          ],
        });
      },
    },
  );
  assert.equal(synced.models.length, 2);
  assert.equal(synced.models[1].effort.defaultLevel, 'max');
  const writtenJson = fs.readFileSync(tmpManifest, 'utf8');
  const writtenDoc = fs.readFileSync(tmpDoc, 'utf8');
  assert.equal(writtenJson.includes(secret), false);
  assert.equal(writtenDoc.includes(secret), false);
  assert.match(writtenDoc, /deepseek-flash/);
  assert.match(writtenDoc, /deepseek-v4-pro/);
  assert.match(writtenDoc, /`off`, `low`, `high`, `max`/);
  assert.ok(renderModelCapabilitiesMarkdown(synced.manifest).includes('256K'));
});

test('model.mjs: extracts reasoningContent in both non-streaming and SSE streaming responses', async () => {
  const parsed = parseChatResponse({
    id: 'req-1',
    choices: [{ message: { content: 'final answer', reasoning_content: 'step 1 -> step 2' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  });
  assert.equal(parsed.content, 'final answer');
  assert.equal(parsed.reasoningContent, 'step 1 -> step 2');
  assert.equal(parsed.finishReason, 'stop');
  assert.equal(parsed.requestId, 'req-1');

  const fallbackParsed = parseChatResponse({
    choices: [{ message: { content: 'ok', reasoning_content: '', reasoning: 'alt thought' }, finish_reason: 'stop' }],
  });
  assert.equal(fallbackParsed.reasoningContent, 'alt thought');

  const sseLines = [
    'data: {"id":"req-sse","choices":[{"delta":{"reasoning_content":"Think A. "}}]}',
    'data: {"id":"req-sse","choices":[{"delta":{"reasoning":"Think B."}}]}',
    'data: {"id":"req-sse","choices":[{"delta":{"content":"Hello "}}]}',
    'data: {"id":"req-sse","choices":[{"delta":{"content":"world"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":8,"total_tokens":13}}',
    'data: [DONE]',
  ].join('\n');

  const events = [];
  const client = new OpenAIChatClient({
    apiKey: 'sk-mock',
    fetchImpl: async () => new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sseLines));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    ),
  });

  const streamed = await client.chatStream([], [], {}, (chunk, full, kind) => {
    events.push({ chunk, full, kind });
  });
  assert.equal(streamed.content, 'Hello world');
  assert.equal(streamed.reasoningContent, 'Think A. Think B.');
  assert.equal(streamed.requestId, 'req-sse');
  assert.deepEqual(
    events.map((e) => [e.kind, e.chunk]),
    [
      ['reasoning', 'Think A. '],
      ['reasoning', 'Think B.'],
      ['content', 'Hello '],
      ['content', 'world'],
    ],
  );
});

test('new kernel modules contain zero banned domain vocabulary', () => {
  const development = /健身|千卡|储物箱|收纳物品|零星采购|调休|羽毛球|耗材|申领单|甜品|泡芙|咖啡|积分|兑换单|卤肉饭|晚餐预订|琴房|展位|恒温箱|机时/u;
  const domain = /留言|公告|班级|老师|学生|维修|报修|工单|报名|board|message|teacher|student|repair|ticket|signup|enrollment/iu;
  for (const rel of ['../context/context-engine.mjs', '../adapters/harness-adapter.mjs']) {
    let source = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    // Exempt only the technical harness acceptance-retry field/label identifiers (not fixture domain vocabulary).
    if (rel === '../adapters/harness-adapter.mjs') {
      source = source.replace(/\b(?:maxRepairs|repairs)\b|\bREPAIR ROUND\b|\bRepair round\b/gu, '');
    }
    assert.doesNotMatch(source, development, rel);
    assert.doesNotMatch(source, domain, rel);
  }
});
