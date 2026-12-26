// Shared fallback catalog and formatting utilities for Model Providers & Coding Harnesses.
// Live statuses always come from GET /api/providers; this module only supplies safe offline defaults.

export const DEFAULT_CONTEXT_WINDOW = 256000

const DEFAULT_DEEPSEEK_EFFORT = Object.freeze({
  supportedLevels: Object.freeze(['off', 'low', 'high', 'max']),
  apiSupportedLevels: Object.freeze(['low', 'high', 'max']),
  defaultLevel: 'high',
  wireFormat: 'reasoning_effort',
})

export const FALLBACK_MODELS = Object.freeze([
  Object.freeze({
    id: 'deepseek-flash',
    provider: 'DeepSeek',
    name: 'DeepSeek-V4.1-Flash',
    label: 'DeepSeek Flash',
    labelEn: 'DeepSeek Flash',
    isDefault: true,
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    nativeContextWindow: 1048576,
    maxOutputTokens: 393216,
    inputModalities: Object.freeze(['text', 'image']),
    supportsThinking: true,
    effort: DEFAULT_DEEPSEEK_EFFORT,
    status: 'unconfigured',
    noteZh: '默认模型 · 256K 工作预算（原生 1M）',
    noteEn: 'Default model · 256K working budget (native 1M)',
  }),
  Object.freeze({
    id: 'deepseek-v4-pro',
    provider: 'DeepSeek',
    name: 'DeepSeek-V4-Pro',
    label: 'DeepSeek V4 Pro',
    labelEn: 'DeepSeek V4 Pro',
    isDefault: false,
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    nativeContextWindow: 1048576,
    maxOutputTokens: 393216,
    inputModalities: Object.freeze(['text']),
    supportsThinking: true,
    effort: DEFAULT_DEEPSEEK_EFFORT,
    status: 'unconfigured',
    noteZh: '旗舰推理模型 · 256K 工作预算（原生 1M）',
    noteEn: 'Flagship reasoning model · 256K working budget (native 1M)',
  }),
])

export const FALLBACK_HARNESSES = Object.freeze([
  Object.freeze({
    id: 'deepseek-harness',
    label: 'DeepSeek Harness',
    labelEn: 'DeepSeek Harness',
    status: 'active',
    description: '主力编码执行器（基于 DeepSeek Harness 协议适配，不自造轮子）。',
    descriptionEn: 'Primary coding harness (adapts DeepSeek Harness protocol directly).',
    capabilities: Object.freeze({
      canEditFiles: true,
      canRunChecks: true,
      canStreamThinking: true,
      supportsSandbox: true,
      supportsInterrupt: true,
    }),
  }),
  Object.freeze({
    id: 'codex-cli',
    label: 'Codex CLI',
    labelEn: 'Codex CLI',
    status: 'planned',
    description: 'Codex 命令行编码代理适配器（接口已预留，待接入）。',
    descriptionEn: 'Codex CLI coding agent adapter (interface reserved).',
    capabilities: Object.freeze({
      canEditFiles: true,
      canRunChecks: true,
      canStreamThinking: true,
      supportsSandbox: true,
      supportsInterrupt: true,
    }),
  }),
  Object.freeze({
    id: 'claude-code',
    label: 'Claude Code',
    labelEn: 'Claude Code',
    status: 'planned',
    description: 'Claude Code 编码代理适配器（接口已预留，待接入）。',
    descriptionEn: 'Claude Code coding agent adapter (interface reserved).',
    capabilities: Object.freeze({
      canEditFiles: true,
      canRunChecks: true,
      canStreamThinking: true,
      supportsSandbox: true,
      supportsInterrupt: true,
    }),
  }),
  Object.freeze({
    id: 'antigravity-agent',
    label: 'Antigravity',
    labelEn: 'Antigravity',
    status: 'planned',
    description: 'Antigravity 编码代理适配器（接口已预留，待接入）。',
    descriptionEn: 'Antigravity coding agent adapter (interface reserved).',
    capabilities: Object.freeze({
      canEditFiles: true,
      canRunChecks: true,
      canStreamThinking: true,
      supportsSandbox: true,
      supportsInterrupt: true,
    }),
  }),
])

export const FALLBACK_PROVIDERS = Object.freeze({
  activeModelId: 'deepseek-flash',
  activeHarnessId: 'deepseek-harness',
  models: FALLBACK_MODELS,
  harnesses: FALLBACK_HARNESSES,
  source: 'fallback',
})

function normalizeModel(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null
  const label = raw.label || raw.name || raw.id
  const contextWindow = Number.isFinite(Number(raw.contextWindow)) && Number(raw.contextWindow) > 0
    ? Number(raw.contextWindow)
    : DEFAULT_CONTEXT_WINDOW
  const nativeContextWindow = Number.isFinite(Number(raw.nativeContextWindow)) && Number(raw.nativeContextWindow) > 0
    ? Number(raw.nativeContextWindow)
    : undefined
  const maxOutputTokens = Number.isFinite(Number(raw.maxOutputTokens)) && Number(raw.maxOutputTokens) > 0
    ? Number(raw.maxOutputTokens)
    : undefined
  const inputModalities = Array.isArray(raw.inputModalities) && raw.inputModalities.length
    ? raw.inputModalities.filter((m) => typeof m === 'string' && m.trim())
    : ['text']
  const effort = raw.effort && typeof raw.effort === 'object' && Array.isArray(raw.effort.supportedLevels)
    ? {
        supportedLevels: raw.effort.supportedLevels.filter((v) => typeof v === 'string' && v.trim()),
        apiSupportedLevels: Array.isArray(raw.effort.apiSupportedLevels)
          ? raw.effort.apiSupportedLevels.filter((v) => typeof v === 'string' && v.trim())
          : [],
        defaultLevel: typeof raw.effort.defaultLevel === 'string' ? raw.effort.defaultLevel : 'high',
        wireFormat: typeof raw.effort.wireFormat === 'string' ? raw.effort.wireFormat : 'reasoning_effort',
      }
    : null
  const status = ['active', 'ready', 'unconfigured', 'planned'].includes(raw.status)
    ? raw.status
    : 'planned'
  return {
    id: String(raw.id),
    provider: String(raw.providerLabel || raw.provider || ''),
    baseUrlHost: typeof raw.baseUrlHost === 'string' ? raw.baseUrlHost : '',
    name: String(raw.name || label),
    label: String(label),
    labelEn: String(raw.labelEn || label),
    isDefault: Boolean(raw.isDefault),
    contextWindow,
    ...(nativeContextWindow ? { nativeContextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    inputModalities,
    supportsThinking: raw.supportsThinking !== false && Boolean(raw.supportsThinking ?? raw.reasoning),
    effort,
    status,
    noteZh: raw.noteZh || raw.description || '',
    noteEn: raw.noteEn || raw.descriptionEn || '',
  }
}

function normalizeHarness(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null
  const label = raw.label || raw.name || raw.id
  const status = ['active', 'ready', 'planned'].includes(raw.status) ? raw.status : 'planned'
  const caps = raw.capabilities && typeof raw.capabilities === 'object' ? raw.capabilities : {}
  return {
    id: String(raw.id),
    label: String(label),
    labelEn: String(raw.labelEn || label),
    status,
    description: String(raw.description || ''),
    descriptionEn: String(raw.descriptionEn || raw.description || ''),
    capabilities: {
      canEditFiles: Boolean(caps.canEditFiles),
      canRunChecks: Boolean(caps.canRunChecks),
      canStreamThinking: Boolean(caps.canStreamThinking),
      supportsSandbox: Boolean(caps.supportsSandbox),
      supportsInterrupt: Boolean(caps.supportsInterrupt),
    },
  }
}

export function normalizeProviderCatalog(raw) {
  if (!raw || typeof raw !== 'object') return FALLBACK_PROVIDERS
  const models = Array.isArray(raw.models)
    ? raw.models.map(normalizeModel).filter(Boolean)
    : []
  const harnesses = Array.isArray(raw.harnesses)
    ? raw.harnesses.map(normalizeHarness).filter(Boolean)
    : []
  return {
    activeModelId: typeof raw.activeModelId === 'string' && raw.activeModelId.trim()
      ? raw.activeModelId.trim()
      : FALLBACK_PROVIDERS.activeModelId,
    activeHarnessId: typeof raw.activeHarnessId === 'string' && raw.activeHarnessId.trim()
      ? raw.activeHarnessId.trim()
      : FALLBACK_PROVIDERS.activeHarnessId,
    capabilitiesUpdatedAt: typeof raw.capabilitiesUpdatedAt === 'string' ? raw.capabilitiesUpdatedAt : null,
    models: models.length ? models : FALLBACK_MODELS,
    harnesses: harnesses.length ? harnesses : FALLBACK_HARNESSES,
    source: 'live',
  }
}

export function formatEffortLevel(level) {
  return String(level || '').trim().toLowerCase()
}

export function isModelSelectable(model) {
  return Boolean(model && (model.status === 'active' || model.status === 'ready'))
}

export function resolveModelMeta(catalog, modelId) {
  const list = catalog?.models?.length ? catalog.models : FALLBACK_MODELS
  return list.find((m) => m.id === modelId)
    || list.find((m) => m.id === catalog?.activeModelId)
    || list[0]
}

export function resolveHarnessMeta(catalog, harnessId) {
  const list = catalog?.harnesses?.length ? catalog.harnesses : FALLBACK_HARNESSES
  return list.find((h) => h.id === harnessId)
    || list.find((h) => h.id === catalog?.activeHarnessId)
    || list[0]
}

export function formatContextWindow(tokens) {
  const n = Number(tokens)
  if (!Number.isFinite(n) || n <= 0) return '256K'
  if (n >= 1000000) {
    const m = Math.round((n / 1000000) * 10) / 10
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`
  }
  const k = Math.round(n / 1000)
  return `${k}K`
}

export function formatTokenCount(tokens) {
  const n = Math.max(0, Math.round(Number(tokens) || 0))
  if (n >= 1000000) return `${(n / 1000000).toFixed(2)}m`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

export const CONTEXT_BUCKET_DEFS = Object.freeze([
  { id: 'system', labelZh: '系统规范与指令', labelEn: 'System & Instructions', color: '#64748b' },
  { id: 'contract', labelZh: '业务契约 (RDL-K)', labelEn: 'Business Contract', color: '#2563eb' },
  { id: 'history', labelZh: '对话历史与原话', labelEn: 'Conversation History', color: '#0d9488' },
  { id: 'knowledge', labelZh: '知识与元素引用', labelEn: 'Knowledge & References', color: '#d97706' },
  { id: 'reasoning', labelZh: '推理与输出', labelEn: 'Reasoning & Output', color: '#7c3aed' },
])

export function estimateTextTokens(text) {
  const str = typeof text === 'string' ? text : text ? JSON.stringify(text) : ''
  if (!str) return 0
  let cjk = 0
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code >= 0x4e00 && code <= 0x9fff) cjk++
  }
  const ascii = str.length - cjk
  return Math.max(1, Math.round(cjk / 1.5 + ascii / 4))
}

export function buildBaselineContextUsage({
  kernel = null,
  turns = [],
  modelId = 'deepseek-flash',
  harnessId = 'deepseek-harness',
  contextWindow = DEFAULT_CONTEXT_WINDOW,
} = {}) {
  const safeWindow = Number.isFinite(Number(contextWindow)) && Number(contextWindow) > 0
    ? Number(contextWindow)
    : DEFAULT_CONTEXT_WINDOW
  const systemTokens = 3200
  const contractTokens = kernel?.current ? estimateTextTokens(kernel.current) : 0
  const historyTokens = Array.isArray(turns) && turns.length
    ? turns.reduce((sum, turn) => sum + estimateTextTokens(turn?.text || '') + estimateTextTokens(turn?.answers || ''), 0)
    : 0
  const knowledgeTokens = kernel?.current ? 420 : 0
  const reasoningTokens = Array.isArray(turns)
    ? turns.reduce((sum, turn) => sum + (Number(turn?.result?.thinking?.tokens) || estimateTextTokens(turn?.result?.thinking?.text || '')), 0)
    : 0
  const buckets = [
    { ...CONTEXT_BUCKET_DEFS[0], tokens: systemTokens },
    { ...CONTEXT_BUCKET_DEFS[1], tokens: contractTokens },
    { ...CONTEXT_BUCKET_DEFS[2], tokens: historyTokens },
    { ...CONTEXT_BUCKET_DEFS[3], tokens: knowledgeTokens },
    { ...CONTEXT_BUCKET_DEFS[4], tokens: reasoningTokens },
  ]
  const usedTokens = buckets.reduce((sum, b) => sum + b.tokens, 0)
  const pct = Math.min(100, Math.round((usedTokens / safeWindow) * 1000) / 10)
  return {
    modelId,
    harnessId,
    contextWindow: safeWindow,
    usedTokens,
    pct,
    cachedTokens: 0,
    reasoningTokens,
    compactedTurns: 0,
    source: 'estimated',
    buckets,
  }
}

export function normalizeContextUsage(usage, fallbackMeta = {}) {
  const base = buildBaselineContextUsage(fallbackMeta)
  if (!usage || typeof usage !== 'object') return base
  const contextWindow = Number.isFinite(Number(usage.contextWindow)) && Number(usage.contextWindow) > 0
    ? Number(usage.contextWindow)
    : base.contextWindow
  const byId = new Map(
    (Array.isArray(usage.buckets) ? usage.buckets : []).map((b) => [b?.id, b]),
  )
  const buckets = CONTEXT_BUCKET_DEFS.map((def) => {
    const raw = byId.get(def.id)
    const tokens = Number.isFinite(Number(raw?.tokens)) && Number(raw.tokens) >= 0
      ? Math.round(Number(raw.tokens))
      : 0
    return {
      id: def.id,
      labelZh: raw?.labelZh || def.labelZh,
      labelEn: raw?.labelEn || def.labelEn,
      color: raw?.color || def.color,
      tokens,
    }
  })
  const bucketSum = buckets.reduce((sum, b) => sum + b.tokens, 0)
  const usedTokens = Number.isFinite(Number(usage.usedTokens)) && Number(usage.usedTokens) >= 0
    ? Math.round(Number(usage.usedTokens))
    : bucketSum
  const pct = Number.isFinite(Number(usage.pct))
    ? Math.max(0, Math.min(100, Math.round(Number(usage.pct) * 10) / 10))
    : Math.min(100, Math.round((usedTokens / contextWindow) * 1000) / 10)
  return {
    modelId: usage.modelId || base.modelId,
    harnessId: usage.harnessId || base.harnessId,
    contextWindow,
    usedTokens,
    pct,
    cachedTokens: Math.max(0, Math.round(Number(usage.cachedTokens) || 0)),
    reasoningTokens: Math.max(0, Math.round(Number(usage.reasoningTokens) || 0)),
    compactedTurns: Math.max(0, Math.round(Number(usage.compactedTurns) || 0)),
    source: usage.source === 'measured' ? 'measured' : 'estimated',
    buckets,
  }
}
