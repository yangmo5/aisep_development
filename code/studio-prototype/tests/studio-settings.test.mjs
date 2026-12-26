import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import {
  applyTheme,
  DEFAULT_HARNESS_ID,
  DEFAULT_MODEL_ID,
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
} from '../src/studio-settings.mjs'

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
const { SettingsModal } = await import('../src/SettingsModal.jsx')
hooks.deregister()

const zh = (cn) => cn
const en = (_, english) => english

function memoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    dump: () => map,
  }
}

const sampleProviders = {
  activeModelId: 'deepseek-flash',
  activeHarnessId: 'deepseek-harness',
  models: [
    {
      id: 'deepseek-flash',
      provider: 'DeepSeek',
      baseUrlHost: 'api.deepseek.com',
      name: 'DeepSeek-V4.1-Flash',
      label: 'DeepSeek Flash',
      labelEn: 'DeepSeek Flash',
      contextWindow: 256000,
      nativeContextWindow: 1048576,
      inputModalities: ['text', 'image'],
      supportsThinking: true,
      effort: { supportedLevels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' },
      status: 'ready',
    },
    {
      id: 'deepseek-v4-pro',
      provider: 'DeepSeek',
      baseUrlHost: 'api.deepseek.com',
      name: 'DeepSeek-V4-Pro',
      label: 'DeepSeek V4 Pro',
      labelEn: 'DeepSeek V4 Pro',
      contextWindow: 256000,
      nativeContextWindow: 1048576,
      inputModalities: ['text'],
      supportsThinking: true,
      effort: { supportedLevels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' },
      status: 'unconfigured',
    },
  ],
  harnesses: [
    { id: 'deepseek-harness', label: 'DeepSeek Harness', labelEn: 'DeepSeek Harness', status: 'active', description: '主力编码执行器', descriptionEn: 'Primary coding harness', capabilities: { canEditFiles: true, supportsSandbox: true, canRunChecks: true, canStreamThinking: true, supportsInterrupt: true } },
    { id: 'codex-cli', label: 'Codex CLI', labelEn: 'Codex CLI', status: 'planned', description: '待实现', descriptionEn: 'Planned', capabilities: { canEditFiles: true, supportsSandbox: true } },
  ],
}

test('studio-settings defaults workStyle/model/harness cleanly and persists under aisep.studio.settings.v1', () => {
  assert.equal(SETTINGS_STORAGE_KEY, 'aisep.studio.settings.v1')
  assert.equal(DEFAULT_MODEL_ID, 'deepseek-flash')
  assert.equal(DEFAULT_HARNESS_ID, 'deepseek-harness')
  assert.deepEqual(DEFAULT_SETTINGS, {
    planAutoContinue: false,
    planCountdownSec: 5,
    showStrategyHintInChat: false,
    theme: 'system',
    workStyle: 'knowledge',
    selectedModelId: 'deepseek-flash',
    selectedHarnessId: 'deepseek-harness',
  })

  const storage = memoryStorage()
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS)

  saveSettings({
    planAutoContinue: true,
    planCountdownSec: 15,
    showStrategyHintInChat: true,
    theme: 'dark',
    workStyle: 'engineering',
    selectedModelId: 'deepseek-v4-pro',
    selectedHarnessId: 'deepseek-harness',
  }, storage)

  const parsed = JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY))
  assert.deepEqual(parsed, {
    planAutoContinue: true,
    planCountdownSec: 15,
    showStrategyHintInChat: true,
    theme: 'dark',
    workStyle: 'engineering',
    selectedModelId: 'deepseek-v4-pro',
    selectedHarnessId: 'deepseek-harness',
  })
  assert.deepEqual(loadSettings(storage), parsed)

  // Invalid values safely fall back to defaults.
  assert.deepEqual(normalizeSettings({
    planAutoContinue: 'yes',
    planCountdownSec: 99,
    showStrategyHintInChat: 1,
    theme: 'purple',
    workStyle: 'verbose',
    selectedModelId: 'bad id!',
    selectedHarnessId: '',
  }), DEFAULT_SETTINGS)

  // applyTheme updates dataset.theme cleanly.
  const doc = { documentElement: { dataset: {} } }
  applyTheme('dark', doc)
  assert.equal(doc.documentElement.dataset.theme, 'dark')
  applyTheme('light', doc)
  assert.equal(doc.documentElement.dataset.theme, 'light')
  applyTheme('system', doc)
  assert.equal(doc.documentElement.dataset.theme, 'system')
  applyTheme('invalid', doc)
  assert.equal(doc.documentElement.dataset.theme, 'system')
})

test('SettingsModal renders 5 Antigravity-style categories including role/workStyle and models/harnesses', () => {
  const profileHtml = renderToStaticMarkup(React.createElement(SettingsModal, {
    open: true,
    initialSection: 'profile',
    settings: DEFAULT_SETTINGS,
    providers: sampleProviders,
    en: false,
    developer: false,
    canTranslate: true,
    t: zh,
  }))
  assert.match(profileHtml, /角色与工作模式.*模型与执行引擎.*执行与确认.*外观与语言.*已归档项目/s)
  assert.match(profileHtml, /aria-checked="true"[^>]*data-testid="work-style-knowledge"[^>]*>.*Knowledge Work（简洁结果）/s)
  assert.match(profileHtml, /Software Engineering（透明过程）/s)
  assert.match(profileHtml, /data-role-choice="user"[^>]*aria-pressed="true"/s)

  const modelsHtml = renderToStaticMarkup(React.createElement(SettingsModal, {
    open: true,
    initialSection: 'models',
    settings: { ...DEFAULT_SETTINGS, selectedModelId: 'deepseek-flash' },
    providers: sampleProviders,
    en: false,
    developer: false,
    t: zh,
  }))
  assert.match(modelsHtml, /data-provider="DeepSeek".*api\.deepseek\.com/s)
  assert.match(modelsHtml, /DeepSeek Flash.*256K.*原生 1M.*off.*low.*high.*default.*max.*已激活/s)
  assert.match(modelsHtml, /DeepSeek V4 Pro.*256K.*原生 1M.*未配置/s)
  assert.match(modelsHtml, /DeepSeek Harness.*已启用/s)
  assert.match(modelsHtml, /Codex CLI.*接口已预留 · 待实现/s)

  const execHtml = renderToStaticMarkup(React.createElement(SettingsModal, {
    open: true,
    initialSection: 'execution',
    settings: DEFAULT_SETTINGS,
    en: false,
    developer: false,
    t: zh,
  }))
  assert.match(execHtml, /复杂方案确认倒计时自动继续.*aria-checked="false"/s)
  assert.match(execHtml, /data-countdown-sec="5".*disabled/s)
  assert.match(execHtml, /协调者自主编排说明.*Grill-Me.*Plan.*Boost/s)

  const appearanceHtml = renderToStaticMarkup(React.createElement(SettingsModal, {
    open: true,
    initialSection: 'appearance',
    settings: { ...DEFAULT_SETTINGS, theme: 'dark' },
    en: false,
    developer: false,
    canTranslate: true,
    t: zh,
  }))
  assert.match(appearanceHtml, /界面语言.*翻译此项目为中文.*外观主题.*跟随系统.*浅色.*深色/s)
  assert.match(appearanceHtml, /data-theme-choice="dark"[^>]*aria-pressed="true"/s)

  const profileEnHtml = renderToStaticMarkup(React.createElement(SettingsModal, {
    open: true,
    initialSection: 'profile',
    settings: { ...DEFAULT_SETTINGS, workStyle: 'engineering', showStrategyHintInChat: true },
    providers: sampleProviders,
    en: true,
    developer: true,
    t: en,
  }))
  assert.match(profileEnHtml, /Role &amp; Work Mode.*Models &amp; Harnesses.*Execution &amp; Approval.*Appearance &amp; Language.*Archived/s)
  assert.match(profileEnHtml, /Show strategy summary in chat.*aria-checked="true"/s)
  assert.doesNotMatch(profileEnHtml, /角色与工作模式|模型与执行引擎|执行与确认/)
})
