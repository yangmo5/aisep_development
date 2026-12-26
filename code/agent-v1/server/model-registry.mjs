// server/model-registry.mjs：多模型 Provider 适配器目录、思考档位归一化与官方能力同步。
// 严格安全边界：绝不打印、记录或向外部返回任何 API Key 原文，只暴露配置布尔态与 host。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_MODEL,
  createModelClient,
  modelInfo,
  resolveModelConfig,
} from './model.mjs';
import { writeFileAtomic, writeJsonAtomic } from './store.mjs';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const MODEL_CAPABILITIES_PATH = path.join(SERVER_DIR, 'model-capabilities.json');
export const MODEL_CAPABILITIES_DOC_PATH = path.resolve(SERVER_DIR, '../../docs/model-capabilities.md');
export const DEFAULT_CONTEXT_WINDOW = 256_000;
export const CAPABILITIES_SCHEMA = 'aisep-model-capabilities/1';

const DEFAULT_EFFORT_SPEC = Object.freeze({
  supportedLevels: Object.freeze(['off', 'low', 'high', 'max']),
  apiSupportedLevels: Object.freeze(['low', 'high', 'max']),
  defaultLevel: 'high',
  wireFormat: 'reasoning_effort',
  offWire: Object.freeze({ thinking: Object.freeze({ type: 'disabled' }) }),
  aliases: Object.freeze({
    none: 'off',
    disabled: 'off',
    minimal: 'low',
    medium: 'high',
    xhigh: 'high',
    ultra: 'max',
  }),
});

const FALLBACK_MANIFEST = Object.freeze({
  schema: CAPABILITIES_SCHEMA,
  updatedAt: '2026-12-26T04:02:00.000Z',
  workingContextBudget: DEFAULT_CONTEXT_WINDOW,
  models: Object.freeze([
    Object.freeze({
      id: 'deepseek-flash',
      provider: 'deepseek',
      providerLabel: 'DeepSeek',
      name: 'DeepSeek-V4.1-Flash',
      label: 'DeepSeek Flash',
      isDefault: true,
      implemented: true,
      envKeyName: 'DEEPSEEK_API_KEY',
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      nativeContextWindow: 1_048_576,
      maxOutputTokens: 393_216,
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      supportsThinking: true,
      supportsTools: true,
      supportsJsonMode: true,
      effort: DEFAULT_EFFORT_SPEC,
      source: 'official-models-api',
    }),
    Object.freeze({
      id: 'deepseek-v4-pro',
      provider: 'deepseek',
      providerLabel: 'DeepSeek',
      name: 'DeepSeek-V4-Pro',
      label: 'DeepSeek V4 Pro',
      isDefault: false,
      implemented: true,
      envKeyName: 'DEEPSEEK_API_KEY',
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      nativeContextWindow: 1_048_576,
      maxOutputTokens: 393_216,
      inputModalities: ['text'],
      outputModalities: ['text'],
      supportsThinking: true,
      supportsTools: true,
      supportsJsonMode: true,
      effort: DEFAULT_EFFORT_SPEC,
      source: 'official-models-api',
    }),
  ]),
});

function formatContextLabel(tokens) {
  const n = Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '256K';
  if (n >= 1_000_000) {
    const m = Math.round((n / 1_000_000) * 10) / 10;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return `${Math.round(n / 1000)}K`;
}

function formatOutputLabel(tokens) {
  const n = Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '-';
  if (n >= 1_000_000) {
    const m = Math.round((n / 1_000_000) * 10) / 10;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return `${Math.round(n / 1024)}K`;
}

function normalizeEffortSpec(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      supportedLevels: [...DEFAULT_EFFORT_SPEC.supportedLevels],
      apiSupportedLevels: [...DEFAULT_EFFORT_SPEC.apiSupportedLevels],
      defaultLevel: DEFAULT_EFFORT_SPEC.defaultLevel,
      wireFormat: DEFAULT_EFFORT_SPEC.wireFormat,
      offWire: { thinking: { type: 'disabled' } },
      aliases: { ...DEFAULT_EFFORT_SPEC.aliases },
    };
  }
  const apiLevels = Array.isArray(raw.apiSupportedLevels)
    ? [...new Set(raw.apiSupportedLevels.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim().toLowerCase()))]
    : Array.isArray(raw.supported_levels)
      ? [...new Set(raw.supported_levels.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim().toLowerCase()))]
      : [...DEFAULT_EFFORT_SPEC.apiSupportedLevels];
  const rawSupported = Array.isArray(raw.supportedLevels)
    ? [...new Set(raw.supportedLevels.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim().toLowerCase()))]
    : ['off', ...apiLevels.filter((lvl) => lvl !== 'off' && lvl !== 'none')];
  const supportedLevels = rawSupported.length ? rawSupported : ['off', ...apiLevels];
  const defaultRaw = typeof raw.defaultLevel === 'string'
    ? raw.defaultLevel.trim().toLowerCase()
    : typeof raw.default_level === 'string'
      ? raw.default_level.trim().toLowerCase()
      : 'high';
  const defaultLevel = supportedLevels.includes(defaultRaw)
    ? defaultRaw
    : (apiLevels[0] || supportedLevels[0] || 'high');
  const wireFormat = typeof raw.wireFormat === 'string' && raw.wireFormat.trim()
    ? raw.wireFormat.trim()
    : 'reasoning_effort';
  const offWire = raw.offWire && typeof raw.offWire === 'object'
    ? structuredClone(raw.offWire)
    : { thinking: { type: 'disabled' } };
  const aliases = {
    ...DEFAULT_EFFORT_SPEC.aliases,
    ...(raw.aliases && typeof raw.aliases === 'object' ? raw.aliases : {}),
  };
  return {
    supportedLevels,
    apiSupportedLevels: apiLevels,
    defaultLevel,
    wireFormat,
    offWire,
    aliases,
  };
}

function normalizeManifestModel(raw, workingBudget = DEFAULT_CONTEXT_WINDOW) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) return null;
  const id = raw.id.trim();
  const contextWindow = Number.isFinite(Number(raw.contextWindow)) && Number(raw.contextWindow) > 0
    ? Math.round(Number(raw.contextWindow))
    : workingBudget;
  const nativeContextWindow = Number.isFinite(Number(raw.nativeContextWindow)) && Number(raw.nativeContextWindow) > 0
    ? Math.round(Number(raw.nativeContextWindow))
    : undefined;
  const maxOutputTokens = Number.isFinite(Number(raw.maxOutputTokens)) && Number(raw.maxOutputTokens) > 0
    ? Math.round(Number(raw.maxOutputTokens))
    : undefined;
  const inputModalities = Array.isArray(raw.inputModalities) && raw.inputModalities.length
    ? [...new Set(raw.inputModalities.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()))]
    : ['text'];
  const outputModalities = Array.isArray(raw.outputModalities) && raw.outputModalities.length
    ? [...new Set(raw.outputModalities.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()))]
    : ['text'];
  const supportsThinking = raw.supportsThinking !== false;
  return {
    id,
    provider: typeof raw.provider === 'string' && raw.provider.trim() ? raw.provider.trim() : 'deepseek',
    providerLabel: typeof raw.providerLabel === 'string' && raw.providerLabel.trim() ? raw.providerLabel.trim() : 'DeepSeek',
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : id,
    isDefault: Boolean(raw.isDefault),
    implemented: raw.implemented !== false,
    envKeyName: typeof raw.envKeyName === 'string' && raw.envKeyName.trim() ? raw.envKeyName.trim() : 'DEEPSEEK_API_KEY',
    contextWindow,
    contextLabel: formatContextLabel(contextWindow),
    ...(nativeContextWindow ? { nativeContextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    inputModalities,
    outputModalities,
    supportsThinking,
    supportsTools: raw.supportsTools !== false,
    supportsJsonMode: raw.supportsJsonMode !== false,
    effort: supportsThinking ? normalizeEffortSpec(raw.effort) : null,
    source: typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : 'manifest',
  };
}

/** 读取并归一化模型能力清单（优先读 model-capabilities.json，异常时安全回退内置清单）。 */
export function loadModelCapabilities(manifestPath = MODEL_CAPABILITIES_PATH) {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    raw = null;
  }
  const workingContextBudget = Number.isFinite(Number(raw?.workingContextBudget)) && Number(raw.workingContextBudget) > 0
    ? Math.round(Number(raw.workingContextBudget))
    : DEFAULT_CONTEXT_WINDOW;
  const parsedModels = Array.isArray(raw?.models)
    ? raw.models.map((item) => normalizeManifestModel(item, workingContextBudget)).filter(Boolean)
    : [];
  const models = parsedModels.length
    ? parsedModels
    : FALLBACK_MANIFEST.models.map((item) => normalizeManifestModel(item, workingContextBudget));
  return {
    schema: CAPABILITIES_SCHEMA,
    updatedAt: typeof raw?.updatedAt === 'string' && raw.updatedAt.trim()
      ? raw.updatedAt.trim()
      : FALLBACK_MANIFEST.updatedAt,
    workingContextBudget,
    models,
  };
}

let cachedCapabilities = null;

function activeCapabilities(override = null) {
  if (override && Array.isArray(override.models)) return override;
  if (!cachedCapabilities) cachedCapabilities = loadModelCapabilities();
  return cachedCapabilities;
}

/**
 * 将请求的思考档位归一化为目标模型的官方线缆参数。
 * 融合于模型适配器，调用方无需硬编码任何模型名或参数格式。
 */
export function resolveModelEffort(modelId, requestedEffort, { capabilities = null, reasoningMode = 'effort' } = {}) {
  const manifest = activeCapabilities(capabilities);
  const id = typeof modelId === 'string' ? modelId.trim() : '';
  const model = manifest.models.find((item) => item.id === id) || null;
  const effort = model?.effort || null;

  const rawRequested = typeof requestedEffort === 'string' ? requestedEffort.trim().toLowerCase() : '';
  const isAuto = !rawRequested || rawRequested === 'auto';

  if (!effort) {
    if (isAuto) return { canonical: null, apiLevel: null, wireBody: {} };
    if (rawRequested === 'off' || rawRequested === 'none' || rawRequested === 'disabled') {
      return { canonical: 'off', apiLevel: null, wireBody: { thinking: { type: 'disabled' } } };
    }
    if (reasoningMode === 'toggle') {
      return { canonical: rawRequested, apiLevel: rawRequested, wireBody: { thinking: { type: 'enabled' } } };
    }
    return { canonical: rawRequested, apiLevel: rawRequested, wireBody: { reasoning_effort: rawRequested } };
  }

  let canonical = isAuto ? effort.defaultLevel : rawRequested;
  if (effort.aliases && Object.prototype.hasOwnProperty.call(effort.aliases, canonical)) {
    canonical = effort.aliases[canonical];
  }
  if (!effort.supportedLevels.includes(canonical)) {
    canonical = effort.defaultLevel;
  }

  if (canonical === 'off') {
    return {
      canonical: 'off',
      apiLevel: null,
      wireBody: structuredClone(effort.offWire || { thinking: { type: 'disabled' } }),
    };
  }

  if (reasoningMode === 'toggle') {
    return {
      canonical,
      apiLevel: canonical,
      wireBody: { thinking: { type: 'enabled' } },
    };
  }

  const apiLevel = effort.apiSupportedLevels.includes(canonical)
    ? canonical
    : (effort.apiSupportedLevels.includes(effort.defaultLevel) ? effort.defaultLevel : effort.apiSupportedLevels[0] || canonical);
  const wireKey = effort.wireFormat || 'reasoning_effort';
  return {
    canonical,
    apiLevel,
    wireBody: { [wireKey]: apiLevel },
  };
}

function prettyModelLabel(id, name) {
  if (id === 'deepseek-flash') return 'DeepSeek Flash';
  if (id === 'deepseek-v4-pro') return 'DeepSeek V4 Pro';
  if (typeof name === 'string' && name.trim()) return name.trim().replace(/-/g, ' ');
  return id.split('-').map((seg) => (seg ? seg[0].toUpperCase() + seg.slice(1) : seg)).join(' ');
}

/** 根据能力清单生成可维护的 Markdown 文档，确保文档与代码事实源严格一致。 */
export function renderModelCapabilitiesMarkdown(manifest) {
  const safe = activeCapabilities(manifest);
  const rows = safe.models.map((m) => {
    const idCol = m.isDefault ? `\`${m.id}\` *(默认)*` : `\`${m.id}\``;
    const budgetCol = `${formatContextLabel(m.contextWindow)}${m.nativeContextWindow ? ` / 原生 ${formatContextLabel(m.nativeContextWindow)}` : ''}`;
    const outCol = formatOutputLabel(m.maxOutputTokens);
    const modCol = (m.inputModalities || ['text']).join(', ');
    const levelsCol = m.effort?.supportedLevels?.length
      ? m.effort.supportedLevels.map((lvl) => `\`${lvl}\``).join(', ')
      : '-';
    const defaultCol = m.effort?.defaultLevel ? `\`${m.effort.defaultLevel}\`` : '-';
    const wireCol = m.effort
      ? `\`${m.effort.wireFormat || 'reasoning_effort'}\`（\`off\` → \`thinking.type=disabled\`）`
      : '-';
    return `| ${idCol} | ${m.label} | ${m.name} | ${budgetCol} | ${outCol} | ${modCol} | ${levelsCol} | ${defaultCol} | ${wireCol} |`;
  });

  return `# AISEP 模型能力与思考档位清单

> 本文件由 [model-capabilities.json](../agent-v1/server/model-capabilities.json) 与模型适配器 [model-registry.mjs](../agent-v1/server/model-registry.mjs) 联动维护，可通过设置页「同步官方能力」或 \`POST /api/providers/sync\` 直接向官方 \`/models\` 接口拉取最新能力字段并自动刷新。
>
> **最后同步时间**：\`${safe.updatedAt}\` · **AISEP 通用工作预算**：\`${formatContextLabel(safe.workingContextBudget)}\`

## 已接入模型与思考档位

| 模型 ID | 展示名称 | 版本名 | 工作预算 / 原生上限 | 最大输出 | 输入模态 | 支持的思考档位 | 默认档位 | 协议映射 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
${rows.join('\n')}

## 档位语义与别名归一化

模型适配器（\`resolveModelEffort\`）在构造请求体前，会按清单中的规则把逻辑思考档位统一映射到目标模型的官方参数，业务管线无需硬编码模型名称：

- **\`off\`**：关闭思考模式（如标题总结、纯轻量任务），下发 \`thinking: { type: "disabled" }\`；别名 \`none\` / \`disabled\`。
- **\`low\`**：轻度思考（如简单页面样式微调、轻度结构修改）；别名 \`minimal\`。
- **\`high\`**：深度思考（官方默认档位，用于常规需求理解、契约生成与验证）；别名 \`medium\` / \`xhigh\`。
- **\`max\`**：极限推理（用于复杂多模块架构、反例排查与疑难修复）；别名 \`ultra\`。

## 与适配器融合方式

1. **单一事实源**：[model-registry.mjs](../agent-v1/server/model-registry.mjs) 启动时加载 [model-capabilities.json](../agent-v1/server/model-capabilities.json)，[model.mjs](../agent-v1/server/model.mjs) 构造请求体时调用 \`resolveModelEffort()\` 决定 \`reasoning_effort\` / \`thinking\` 字段。
2. **官方接口动态同步**：调用 \`syncModelCapabilitiesFromApi()\`（或 HTTP \`POST /api/providers/sync\`）向已配置 Provider 的 \`/models\` 端点请求最新元数据，自动合并 \`context_window\`、\`max_output_tokens\`、\`input_modalities\`、\`effort.supported_levels\` 与 \`effort.default_level\`，同时保留本地 \`workingContextBudget\`（${formatContextLabel(safe.workingContextBudget)}）与安全边界（绝不暴露 API Key）。
`;
}

/**
 * 向官方 Provider `/models` 接口拉取最新模型列表与思考档位，合并到本地能力清单。
 * 可选 persist=true 时原子写回 model-capabilities.json 并刷新 docs/model-capabilities.md。
 */
export async function syncModelCapabilitiesFromApi(env = {}, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
  manifestPath = MODEL_CAPABILITIES_PATH,
  docPath = MODEL_CAPABILITIES_DOC_PATH,
  persist = false,
  capabilities = null,
} = {}) {
  const config = resolveModelConfig(env);
  if (!config.apiKey) {
    const err = new Error('Model provider API key is not configured.');
    err.code = 'MODEL_NOT_CONFIGURED';
    throw err;
  }
  if (typeof fetchImpl !== 'function') {
    const err = new Error('fetch is unavailable.');
    err.code = 'FETCH_UNAVAILABLE';
    throw err;
  }

  const base = activeCapabilities(capabilities || loadModelCapabilities(manifestPath));
  const url = `${config.baseUrl.replace(/\/+$/u, '')}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let payload;
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      const err = new Error(`Official /models endpoint returned HTTP ${response.status}.`);
      err.code = 'MODELS_SYNC_HTTP_ERROR';
      err.status = response.status;
      throw err;
    }
    payload = await response.json();
  } catch (err) {
    if (err?.code) throw err;
    const wrapped = new Error(`Failed to fetch official /models endpoint: ${err?.message || err}`);
    wrapped.code = 'MODELS_SYNC_FAILED';
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }

  const remoteList = Array.isArray(payload?.data) ? payload.data : [];
  if (!remoteList.length) {
    const err = new Error('Official /models endpoint returned an empty model list.');
    err.code = 'MODELS_SYNC_EMPTY';
    throw err;
  }

  const existingById = new Map(base.models.map((item) => [item.id, item]));
  const syncedAt = new Date().toISOString();
  const mergedModels = [];
  const added = [];
  const updated = [];

  for (const remote of remoteList) {
    if (!remote || typeof remote.id !== 'string' || !remote.id.trim()) continue;
    const id = remote.id.trim();
    const prev = existingById.get(id);
    const remoteNativeCtx = Number(remote.context_window ?? remote.context_length ?? remote.max_context_length);
    const remoteMaxOut = Number(remote.max_output_tokens ?? remote.max_tokens);
    const remoteEffort = remote.effort && typeof remote.effort === 'object' ? remote.effort : null;
    const effort = remoteEffort
      ? normalizeEffortSpec({
        ...(prev?.effort || DEFAULT_EFFORT_SPEC),
        apiSupportedLevels: Array.isArray(remoteEffort.supported_levels) ? remoteEffort.supported_levels : undefined,
        supportedLevels: Array.isArray(remoteEffort.supported_levels)
          ? ['off', ...remoteEffort.supported_levels.map((v) => String(v).trim().toLowerCase()).filter((v) => v && v !== 'off' && v !== 'none')]
          : undefined,
        defaultLevel: remoteEffort.default_level,
      })
      : (prev?.effort || normalizeEffortSpec(null));

    const merged = normalizeManifestModel({
      ...(prev || {}),
      id,
      provider: typeof remote.owned_by === 'string' && remote.owned_by.trim() ? remote.owned_by.trim().toLowerCase() : (prev?.provider || 'deepseek'),
      providerLabel: prev?.providerLabel || 'DeepSeek',
      name: typeof remote.name === 'string' && remote.name.trim() ? remote.name.trim() : (prev?.name || id),
      label: prev?.label || prettyModelLabel(id, remote.name),
      isDefault: prev ? prev.isDefault : id === DEFAULT_MODEL,
      implemented: true,
      envKeyName: prev?.envKeyName || 'DEEPSEEK_API_KEY',
      contextWindow: prev?.contextWindow || base.workingContextBudget,
      nativeContextWindow: Number.isFinite(remoteNativeCtx) && remoteNativeCtx > 0 ? Math.round(remoteNativeCtx) : prev?.nativeContextWindow,
      maxOutputTokens: Number.isFinite(remoteMaxOut) && remoteMaxOut > 0 ? Math.round(remoteMaxOut) : prev?.maxOutputTokens,
      inputModalities: Array.isArray(remote.input_modalities) && remote.input_modalities.length ? remote.input_modalities : (prev?.inputModalities || ['text']),
      outputModalities: Array.isArray(remote.output_modalities) && remote.output_modalities.length ? remote.output_modalities : (prev?.outputModalities || ['text']),
      supportsThinking: Boolean(effort),
      supportsTools: prev?.supportsTools !== false,
      supportsJsonMode: prev?.supportsJsonMode !== false,
      effort,
      source: 'official-models-api',
    }, base.workingContextBudget);

    if (merged) {
      mergedModels.push(merged);
      if (prev) updated.push(id);
      else added.push(id);
    }
  }

  if (!mergedModels.some((m) => m.isDefault) && mergedModels.length) {
    const def = mergedModels.find((m) => m.id === DEFAULT_MODEL) || mergedModels[0];
    def.isDefault = true;
  }

  const nextManifest = {
    schema: CAPABILITIES_SCHEMA,
    updatedAt: syncedAt,
    workingContextBudget: base.workingContextBudget,
    models: mergedModels,
  };

  if (persist) {
    const serializable = {
      schema: nextManifest.schema,
      updatedAt: nextManifest.updatedAt,
      workingContextBudget: nextManifest.workingContextBudget,
      models: nextManifest.models.map(({ contextLabel: _omit, ...rest }) => rest),
    };
    writeJsonAtomic(manifestPath, serializable);
    if (docPath) {
      writeFileAtomic(docPath, renderModelCapabilitiesMarkdown(nextManifest));
    }
    if (manifestPath === MODEL_CAPABILITIES_PATH) {
      cachedCapabilities = nextManifest;
    }
  } else if (manifestPath === MODEL_CAPABILITIES_PATH && !capabilities) {
    cachedCapabilities = nextManifest;
  }

  return {
    manifest: nextManifest,
    syncedAt,
    added,
    updated,
    models: publicModelCatalog(env, nextManifest),
  };
}

function hasEnvValue(env, name) {
  return typeof env?.[name] === 'string' && env[name].trim().length > 0;
}

function buildPublicEntry(preset, env) {
  const deepseekConfig = preset.provider === 'deepseek' ? resolveModelConfig(env) : null;
  const configured = preset.implemented ? hasEnvValue(env, preset.envKeyName) : false;
  const status = !preset.implemented
    ? 'planned'
    : configured
      ? 'ready'
      : 'unconfigured';
  const entry = {
    id: preset.id,
    provider: preset.provider,
    providerLabel: preset.providerLabel,
    name: preset.name,
    label: preset.label,
    isDefault: Boolean(preset.isDefault),
    contextWindow: preset.contextWindow,
    contextLabel: preset.contextLabel || formatContextLabel(preset.contextWindow),
    ...(preset.nativeContextWindow ? { nativeContextWindow: preset.nativeContextWindow } : {}),
    ...(preset.maxOutputTokens ? { maxOutputTokens: preset.maxOutputTokens } : {}),
    inputModalities: [...(preset.inputModalities || ['text'])],
    outputModalities: [...(preset.outputModalities || ['text'])],
    supportsThinking: preset.supportsThinking,
    supportsTools: preset.supportsTools,
    supportsJsonMode: preset.supportsJsonMode,
    effort: preset.effort
      ? {
        supportedLevels: [...preset.effort.supportedLevels],
        apiSupportedLevels: [...preset.effort.apiSupportedLevels],
        defaultLevel: preset.effort.defaultLevel,
        wireFormat: preset.effort.wireFormat,
      }
      : null,
    status,
    configured,
    implemented: preset.implemented,
    source: preset.source || 'manifest',
  };
  if (deepseekConfig) {
    entry.baseUrlHost = modelInfo({ ...deepseekConfig, model: preset.id }).baseUrlHost;
  }
  return entry;
}

/** 返回可安全公开给前端的模型目录（不含任何 API Key 或敏感配置）。 */
export function publicModelCatalog(env = {}, capabilities = null) {
  const manifest = activeCapabilities(capabilities);
  return manifest.models.map((preset) => buildPublicEntry(preset, env));
}

/** 创建多模型注册表。 */
export function createModelRegistry(env = {}, { capabilities = null } = {}) {
  let manifest = activeCapabilities(capabilities);
  const envModel = typeof env?.AISEP_V1_MODEL === 'string' ? env.AISEP_V1_MODEL.trim() : '';

  function currentCatalog() {
    return publicModelCatalog(env, manifest);
  }

  return {
    get activeModelId() {
      const cat = currentCatalog();
      return cat.some((m) => m.id === envModel) ? envModel : (cat.find((m) => m.isDefault)?.id || DEFAULT_MODEL);
    },
    get updatedAt() {
      return manifest.updatedAt;
    },
    list() {
      return currentCatalog().map((entry) => ({ ...entry }));
    },
    get(modelId) {
      if (typeof modelId !== 'string') return null;
      const found = currentCatalog().find((m) => m.id === modelId.trim());
      return found ? { ...found } : null;
    },
    has(modelId) {
      return typeof modelId === 'string' && currentCatalog().some((m) => m.id === modelId.trim());
    },
    resolveEffort(modelId, requestedEffort, options = {}) {
      return resolveModelEffort(modelId || this.activeModelId, requestedEffort, { ...options, capabilities: manifest });
    },
    async syncFromOfficial(options = {}) {
      const result = await syncModelCapabilitiesFromApi(env, { ...options, capabilities: manifest });
      manifest = result.manifest;
      return result;
    },
    resolve(modelId = this.activeModelId) {
      return resolveProviderAdapter(modelId, env, { capabilities: manifest });
    },
  };
}

/**
 * 解析指定模型的 Provider 适配器。
 * - 未实现的提供商抛出 `code: 'MODEL_PROVIDER_NOT_IMPLEMENTED'`
 * - 未知模型抛出 `code: 'MODEL_NOT_FOUND'`
 * - 返回对象绝不携带原始 API Key
 */
export function resolveProviderAdapter(modelId, env = {}, { capabilities = null } = {}) {
  const manifest = activeCapabilities(capabilities);
  const id = typeof modelId === 'string' && modelId.trim() ? modelId.trim() : DEFAULT_MODEL;
  const preset = manifest.models.find((item) => item.id === id);
  if (!preset) {
    const err = new Error(`Unknown model id: "${id}".`);
    err.code = 'MODEL_NOT_FOUND';
    err.modelId = id;
    throw err;
  }
  if (!preset.implemented) {
    const err = new Error(`Model provider "${preset.provider}" (${preset.label}) is not implemented yet.`);
    err.code = 'MODEL_PROVIDER_NOT_IMPLEMENTED';
    err.provider = preset.provider;
    err.modelId = preset.id;
    throw err;
  }

  const config = { ...resolveModelConfig(env), model: preset.id };
  const entry = buildPublicEntry(preset, env);
  return {
    model: entry,
    configured: entry.configured,
    info: modelInfo(config),
    resolveEffort(requestedEffort, options = {}) {
      return resolveModelEffort(preset.id, requestedEffort, { ...options, capabilities: manifest });
    },
    createClient(options = {}) {
      return createModelClient(config, options);
    },
  };
}
