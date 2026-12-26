import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import {
  buildBaselineContextUsage,
  FALLBACK_PROVIDERS,
  formatContextWindow,
  formatTokenCount,
  normalizeContextUsage,
  normalizeProviderCatalog,
} from '../src/provider-catalog.mjs'

const hooks = registerHooks({
  load(url, env, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.jsx')) return next(url, env)
    return {
      format: 'module',
      shortCircuit: true,
      source: transformSync(readFileSync(fileURLToPath(url), 'utf8'), { format: 'esm', loader: 'jsx' }).code,
    }
  },
})
const { ContextMeter } = await import('../src/ContextMeter.jsx')
const { KernelConversation } = await import('../src/KernelConversation.jsx')
hooks.deregister()

const zh = (cn) => cn
const en = (_, english) => english

test('provider-catalog formatting and baseline context usage stay safe offline', () => {
  assert.equal(formatContextWindow(128000), '128K')
  assert.equal(formatContextWindow(200000), '200K')
  assert.equal(formatContextWindow(1000000), '1M')
  assert.equal(formatTokenCount(512), '512')
  assert.equal(formatTokenCount(3200), '3.2k')
  assert.equal(formatTokenCount(18420), '18.4k')

  const normalized = normalizeProviderCatalog(null)
  assert.equal(normalized.source, 'fallback')
  assert.equal(normalized.models.length, 2)
  assert.deepEqual(normalized.models.map((m) => m.id), ['deepseek-flash', 'deepseek-v4-pro'])
  assert.equal(normalized.harnesses.length, 4)
  assert.equal(normalized.activeHarnessId, 'deepseek-harness')

  const live = normalizeProviderCatalog({
    activeModelId: 'deepseek-flash',
    activeHarnessId: 'aisep-kernel-native',
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash', contextWindow: 256000, nativeContextWindow: 1048576, supportsThinking: true, status: 'ready' },
    ],
    harnesses: [
      { id: 'aisep-kernel-native', label: 'Native', status: 'active', capabilities: { supportsSandbox: true } },
    ],
  })
  assert.equal(live.source, 'live')
  assert.equal(live.models[0].status, 'ready')

  const baseline = buildBaselineContextUsage({ contextWindow: 256000 })
  assert.equal(baseline.buckets.length, 5)
  assert.equal(baseline.source, 'estimated')
  assert.equal(baseline.usedTokens, 3200)
  assert.equal(baseline.pct, 1.3)
})

test('ContextMeter renders compact SVG ring pill for baseline and measured usage', () => {
  const baselineHtml = renderToStaticMarkup(React.createElement(ContextMeter, {
    contextUsage: null,
    providers: FALLBACK_PROVIDERS,
    modelId: 'deepseek-flash',
    harnessId: 'aisep-kernel-native',
    t: zh,
    en: false,
  }))
  assert.match(baselineHtml, /data-testid="context-meter-trigger"/)
  assert.match(baselineHtml, /data-tone="normal"/)
  assert.match(baselineHtml, /1\.3%/)
  assert.match(baselineHtml, /<svg[^>]*class="ctx-ring"/)

  const warningUsage = normalizeContextUsage({
    modelId: 'deepseek-flash',
    harnessId: 'aisep-kernel-native',
    contextWindow: 128000,
    usedTokens: 102400,
    pct: 80,
    cachedTokens: 4096,
    source: 'measured',
    buckets: [
      { id: 'system', tokens: 3200 },
      { id: 'contract', tokens: 42000 },
      { id: 'history', tokens: 38000 },
      { id: 'knowledge', tokens: 9200 },
      { id: 'reasoning', tokens: 10000 },
    ],
  })
  const warningHtml = renderToStaticMarkup(React.createElement(ContextMeter, {
    contextUsage: warningUsage,
    providers: FALLBACK_PROVIDERS,
    modelId: 'deepseek-flash',
    harnessId: 'aisep-kernel-native',
    t: en,
    en: true,
  }))
  assert.match(warningHtml, /data-tone="warning"/)
  assert.match(warningHtml, /80%/)
  assert.match(warningHtml, /Context window 80% used/)
})

test('ContextMeter handles danger threshold cleanly when >= 90%', () => {
  const dangerHtml = renderToStaticMarkup(React.createElement(ContextMeter, {
    contextUsage: {
      modelId: 'deepseek-flash',
      contextWindow: 128000,
      usedTokens: 121600,
      pct: 95,
      buckets: [{ id: 'contract', tokens: 121600 }],
    },
    providers: FALLBACK_PROVIDERS,
    t: zh,
  }))
  assert.match(dangerHtml, /data-tone="danger"/)
  assert.match(dangerHtml, /95%/)
})

test('KernelConversation hides Thought card in knowledge mode and renders collapsible trace in engineering mode', () => {
  const baseProps = {
    p: { id: 'p1', drafts: {}, inFlight: null, error: null },
    patch: () => {},
    t: zh,
    en: false,
    developer: false,
    actor: 'a1',
    providers: FALLBACK_PROVIDERS,
    model: {
      kernel: { session: 's1', current: { number: 1, request: 'r1' }, history: [], actors: [] },
      turns: [
        {
          requestId: 'r1',
          status: 'ok',
          text: '做一个留言板',
          result: {
            reply: '已生成 V1 原型。',
            thinking: {
              kind: 'reasoning',
              summary: '确认匿名不可发布与审核流程',
              text: '先梳理角色与状态流转，避免无权限写入。',
              tokens: 420,
              durationMs: 1800,
            },
          },
        },
        {
          requestId: 'r2',
          status: 'ok',
          text: '加上置顶功能',
          result: {
            reply: '已更新预览。',
            thinking: {
              kind: 'structured',
              summary: '评估存量记录影响',
              text: '新增布尔字段默认 false，保持存量记录兼容。',
              tokens: 210,
              durationMs: 900,
            },
          },
        },
      ],
      steps: [],
      loading: false,
      problem: null,
      busy: false,
      send: () => {},
      refresh: () => {},
    },
  }

  const knowledgeHtml = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps,
    settings: { workStyle: 'knowledge', selectedModelId: 'deepseek-flash', selectedHarnessId: 'aisep-kernel-native' },
  }))
  assert.doesNotMatch(knowledgeHtml, /data-testid="turn-thinking-card"/)
  assert.match(knowledgeHtml, /data-testid="composer-model-picker"/)
  assert.match(knowledgeHtml, /data-testid="context-meter-trigger"/)

  // User mode (developer: false) renders quiet plain-language Thought toggle without router/token jargon
  const userTransparentHtml = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps,
    developer: false,
    settings: { workStyle: 'engineering', selectedModelId: 'deepseek-flash', selectedHarnessId: 'aisep-kernel-native' },
  }))
  assert.match(userTransparentHtml, /data-testid="turn-thinking-card"[^>]*data-kind="reasoning"/)
  assert.match(userTransparentHtml, /已思考 2 秒/)
  assert.doesNotMatch(userTransparentHtml, /420 tok/)
  assert.match(userTransparentHtml, /先梳理角色与状态流转/)

  // Developer mode (developer: true) keeps full technical telemetry
  const devEngineeringHtml = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps,
    developer: true,
    settings: { workStyle: 'engineering', selectedModelId: 'deepseek-flash', selectedHarnessId: 'aisep-kernel-native' },
  }))
  assert.match(devEngineeringHtml, /data-testid="turn-thinking-card"[^>]*data-kind="reasoning"/)
  assert.match(devEngineeringHtml, /模型思维链/)
  assert.match(devEngineeringHtml, /确认匿名不可发布与审核流程/)
  assert.match(devEngineeringHtml, /1\.8s · 420 tok/)
  assert.match(devEngineeringHtml, /data-testid="turn-thinking-card"[^>]*data-kind="structured"/)
  assert.match(devEngineeringHtml, /协调者推演/)
  assert.match(devEngineeringHtml, /评估存量记录影响/)
})
