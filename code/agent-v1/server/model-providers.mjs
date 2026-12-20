// 多 provider 模型适配层：DeepSeek / OpenAI / Moonshot(Kimi) / 自定义 OpenAI-compatible。
// provider 内部保留 apiKey 供 router 使用；对 API/UI 输出时剥离。
import { ModelConfigError, OpenAIChatClient } from './model.mjs';

export const REASONING_SETS = Object.freeze({
  deepseek: [
    { id: 'off', name: "Thinking off" },
    { id: 'low', name: "Low" },
    { id: 'high', name: "High" },
    { id: 'max', name: "Maximum" },
  ],
  openai: [
    { id: 'low', name: "Low" },
    { id: 'medium', name: "Medium" },
    { id: 'high', name: "High" },
  ],
});

function model(id, name, supportsImages, efforts = [], defaultEffort = '', mode = 'effort') {
  return { id, name, capabilities: { images: Boolean(supportsImages), text: true }, reasoning: { efforts: efforts.map((item) => ({ ...item })), defaultEffort, mode } };
}

const KIMI_TOGGLE = [
  { id: 'off', name: "Thinking off" },
  { id: 'on', name: "Thinking on" },
];

function deepseekModels(env) {
  const models = [
    model('deepseek-flash', 'DeepSeek Flash', true, REASONING_SETS.deepseek, 'high'),
    model('deepseek-v4-pro', 'DeepSeek V4 Pro', false, REASONING_SETS.deepseek, 'high'),
  ];
  const configured = String(env.AISEP_V1_MODEL || '').trim();
  if (configured && !models.some((item) => item.id === configured)) models.push(model(configured, configured, true, REASONING_SETS.deepseek, 'high'));
  return models;
}

function parseCustomProviders(env) {
  if (!env.AISEP_MODEL_PROVIDERS) return [];
  try {
    const parsed = JSON.parse(env.AISEP_MODEL_PROVIDERS);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string').map((item) => ({
      id: String(item.id),
      name: String(item.name || item.id),
      baseUrl: String(item.baseUrl || 'https://api.openai.com/v1'),
      apiKey: item.apiKeyEnv ? String(env[item.apiKeyEnv] || '') : String(env[item.apiKey] || ''),
      configured: Boolean(item.apiKeyEnv ? env[item.apiKeyEnv] : env[item.apiKey]),
      models: (Array.isArray(item.models) ? item.models : []).map((m) => model(String(m.id), String(m.name || m.id), m.supportsImages === true, (m.efforts || []).map((id) => ({ id, name: id })), String(m.defaultEffort || (m.efforts && m.efforts[0]) || ''), String(m.reasoningMode || 'effort'))),
    }));
  } catch {
    return [];
  }
}

function preset(env, { id, name, baseUrlEnv, defaultBaseUrl, keyEnv, models, kind = 'openai' }) {
  const apiKey = String(env[keyEnv] || '').trim();
  return {
    id, name, kind,
    baseUrl: String(env[baseUrlEnv] || defaultBaseUrl).replace(/\/+$/, ''),
    apiKey, configured: Boolean(apiKey),
    models: models.map((item) => model(item.id, item.name || item.id, item.images === true, item.efforts || [], item.defaultEffort || '', item.mode || 'effort')),
  };
}

export function loadModelProviders(env = process.env, storedSettings = {}) {
  const deepseekKey = String(env.DEEPSEEK_API_KEY || '').trim();
  const openaiKey = String(env.OPENAI_API_KEY || '').trim();
  const moonshotKey = String(env.MOONSHOT_API_KEY || '').trim();
  const providers = [
    {
      id: 'deepseek-official', name: 'DeepSeek', kind: 'deepseek',
      baseUrl: String(env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
      apiKey: deepseekKey, configured: Boolean(deepseekKey),
      models: deepseekModels(env),
    },
    {
      id: 'openai', name: 'OpenAI', kind: 'openai',
      baseUrl: String(env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      apiKey: openaiKey, configured: Boolean(openaiKey),
      models: [
        model('gpt-4o', 'GPT-4o', true, []),
        model('gpt-4o-mini', 'GPT-4o mini', true, []),
        model('o3-mini', 'o3-mini', false, REASONING_SETS.openai, 'medium'),
      ],
    },
    {
      id: 'moonshot', name: 'Moonshot / Kimi', kind: 'openai',
      baseUrl: String(env.MOONSHOT_BASE_URL || 'https://api.moonshot.cn/v1').replace(/\/+$/, ''),
      apiKey: moonshotKey, configured: Boolean(moonshotKey),
      models: [
        model('kimi-k3.1-pro', 'Kimi K3.1 Pro', false, [
          { id: 'low', name: "Low" },
          { id: 'high', name: "High" },
          { id: 'max', name: "Maximum" },
        ], 'max'),
        model('kimi-k3.1-pro-highspeed', 'Kimi K3.1 Pro Highspeed', false, [
          { id: 'low', name: "Low" },
          { id: 'high', name: "High" },
          { id: 'max', name: "Maximum" },
        ], 'max'),
        model('kimi-k2.6', 'Kimi K2.6', false, KIMI_TOGGLE, 'on', 'toggle'),
        model('moonshot-v1-8k-vision-preview', "Kimi Vision 8K", true, []),
        model('kimi-k2-0711-preview', 'Kimi K2', false, []),
      ],
    },
    preset(env, {
      id: 'dashscope', name: "Alibaba Cloud Bailian / Qwen", keyEnv: 'DASHSCOPE_API_KEY',
      baseUrlEnv: 'DASHSCOPE_BASE_URL', defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      models: [
        { id: 'qwen-vl-max', name: 'Qwen VL Max', images: true },
        { id: 'qwen-max', name: 'Qwen Max' },
        { id: 'qwen-plus', name: 'Qwen Plus' },
        { id: 'qwen3-coder-plus', name: 'Qwen3 Coder Plus' },
      ],
    }),
    preset(env, {
      id: 'zhipu', name: "Zhipu GLM", keyEnv: 'ZHIPU_API_KEY',
      baseUrlEnv: 'ZHIPU_BASE_URL', defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      models: [
        { id: 'glm-4.5v', name: 'GLM-4.5V', images: true },
        { id: 'glm-4.5', name: 'GLM-4.5' },
        { id: 'glm-4-plus', name: 'GLM-4 Plus' },
      ],
    }),
    preset(env, {
      id: 'minimax', name: 'MiniMax', keyEnv: 'MINIMAX_API_KEY',
      baseUrlEnv: 'MINIMAX_BASE_URL', defaultBaseUrl: 'https://api.minimax.chat/v1',
      models: [
        { id: 'MiniMax-VL-01', name: 'MiniMax VL', images: true },
        { id: 'MiniMax-M2', name: 'MiniMax M2' },
      ],
    }),
    preset(env, {
      id: 'openrouter', name: 'OpenRouter', keyEnv: 'OPENROUTER_API_KEY',
      baseUrlEnv: 'OPENROUTER_BASE_URL', defaultBaseUrl: 'https://openrouter.ai/api/v1',
      models: [
        { id: 'openai/gpt-4o', name: 'GPT-4o', images: true },
        { id: 'anthropic/claude-3.7-sonnet', name: 'Claude 3.7 Sonnet', images: true },
        { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', images: true },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat' },
        { id: 'qwen/qwen3-235b-a22b', name: 'Qwen3 235B' },
      ],
    }),
    preset(env, {
      id: 'groq', name: 'Groq', keyEnv: 'GROQ_API_KEY',
      baseUrlEnv: 'GROQ_BASE_URL', defaultBaseUrl: 'https://api.groq.com/openai/v1',
      models: [
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B' },
        { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B' },
        { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B' },
      ],
    }),
    preset(env, {
      id: 'mistral', name: 'Mistral', keyEnv: 'MISTRAL_API_KEY',
      baseUrlEnv: 'MISTRAL_BASE_URL', defaultBaseUrl: 'https://api.mistral.ai/v1',
      models: [
        { id: 'pixtral-large-latest', name: 'Pixtral Large', images: true },
        { id: 'mistral-large-latest', name: 'Mistral Large' },
        { id: 'codestral-latest', name: 'Codestral' },
      ],
    }),
    preset(env, {
      id: 'xai', name: 'xAI Grok', keyEnv: 'XAI_API_KEY',
      baseUrlEnv: 'XAI_BASE_URL', defaultBaseUrl: 'https://api.x.ai/v1',
      models: [
        { id: 'grok-2-vision-1212', name: 'Grok 2 Vision', images: true },
        { id: 'grok-2-1212', name: 'Grok 2' },
      ],
    }),
    preset(env, {
      id: 'siliconflow', name: 'SiliconFlow', keyEnv: 'SILICONFLOW_API_KEY',
      baseUrlEnv: 'SILICONFLOW_BASE_URL', defaultBaseUrl: 'https://api.siliconflow.cn/v1',
      models: [
        { id: 'Qwen/Qwen2.5-VL-72B-Instruct', name: 'Qwen2.5 VL 72B', images: true },
        { id: 'deepseek-ai/DeepSeek-V3', name: 'DeepSeek V3' },
      ],
    }),
    preset(env, {
      id: 'together', name: 'Together AI', keyEnv: 'TOGETHER_API_KEY',
      baseUrlEnv: 'TOGETHER_BASE_URL', defaultBaseUrl: 'https://api.together.xyz/v1',
      models: [
        { id: 'meta-llama/Llama-Vision-Free', name: 'Llama Vision', images: true },
        { id: 'deepseek-ai/DeepSeek-R1', name: 'DeepSeek R1' },
      ],
    }),
    ...parseCustomProviders(env),
  ];
  for (const saved of Array.isArray(storedSettings.providers) ? storedSettings.providers : []) {
    const id = String(saved && saved.id || '');
    if (!id) continue;
    const savedModels = Array.isArray(saved.models) ? saved.models.map((item) => model(String(item.id), String(item.name || item.id), item.supportsImages === true, Array.isArray(item.efforts) ? item.efforts.map((effort) => ({ id: String(effort.id || effort), name: String(effort.name || effort.id || effort) })) : [], String(item.defaultEffort || ''), item.mode === 'toggle' ? 'toggle' : 'effort')) : [];
    const existing = providers.find((item) => item.id === id);
    if (existing) {
      existing.name = String(saved.name || existing.name);
      existing.baseUrl = String(saved.baseUrl || existing.baseUrl).replace(/\/+$/, '');
      existing.apiKey = String(saved.apiKey || existing.apiKey || '');
      existing.configured = Boolean(existing.apiKey);
      if (savedModels.length) existing.models = savedModels;
    } else {
      providers.push({
        id, name: String(saved.name || id), kind: 'openai',
        baseUrl: String(saved.baseUrl || '').replace(/\/+$/, ''),
        apiKey: String(saved.apiKey || ''), configured: Boolean(saved.apiKey),
        models: savedModels,
      });
    }
  }
  const defaultProvider = String(env.AISEP_V1_PROVIDER || 'deepseek-official');
  const defaultModel = String(env.AISEP_V1_MODEL || 'deepseek-flash');
  return { providers, defaultProvider, defaultModel };
}

export function publicProviders(providers) {
  return providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    configured: Boolean(provider.configured),
    models: provider.models.map((item) => ({
      id: item.id,
      name: item.name,
      capabilities: { ...item.capabilities },
      reasoning: { efforts: item.reasoning.efforts.map((effort) => ({ ...effort })), defaultEffort: item.reasoning.defaultEffort, mode: item.reasoning.mode || 'effort' },
    })),
  }));
}

export function resolveSelection(selection, registry, config = {}) {
  const { providers, defaultProvider, defaultModel } = registry;
  const fallbackProvider = providers.find((item) => item.id === defaultProvider && item.configured)
    || providers.find((item) => item.configured)
    || providers.find((item) => item.id === defaultProvider)
    || providers[0];
  const fallbackModel = fallbackProvider && ((fallbackProvider.id === defaultProvider && fallbackProvider.models.find((item) => item.id === defaultModel)) || fallbackProvider.models[0]);
  const fallback = fallbackModel
    ? { provider: fallbackProvider.id, model: fallbackModel.id, reasoningEffort: fallbackModel.reasoning.defaultEffort || '' }
    : { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' };
  if (!selection || typeof selection !== 'object') return fallback;
  const provider = providers.find((item) => item.id === String(selection.provider || ''));
  if (!provider) return fallback;
  const modelEntry = provider.models.find((item) => item.id === String(selection.model || ''));
  if (!modelEntry) return fallback;
  const effort = String(selection.reasoningEffort || '');
  const valid = modelEntry.reasoning.efforts.some((item) => item.id === effort) ? effort : modelEntry.reasoning.defaultEffort || '';
  return { provider: provider.id, model: modelEntry.id, reasoningEffort: valid };
}

export function modelSupportsImages(selection, registry) {
  const provider = registry.providers.find((item) => item.id === selection.provider);
  const model = provider && provider.models.find((item) => item.id === selection.model);
  return Boolean(model && model.capabilities.images);
}

export async function providerModels(registry, selection) {
  const provider = registry.providers.find((item) => item.id === selection.provider);
  return provider ? provider.models : [];
}

export class ModelRouter {
  constructor(registry, config = {}) {
    this.registry = registry;
    this.config = config;
    this.clients = new Map();
    const defaultSelection = resolveSelection(null, registry, config);
    this.model = defaultSelection.model;
    this.defaultSelection = defaultSelection;
    this.configured = registry.providers.some((provider) => provider.configured);
  }

  #client(provider) {
    if (!provider.apiKey) throw new ModelConfigError(`provider ${provider.name} has no API key configured`);
    if (!this.clients.has(provider.id)) {
      this.clients.set(provider.id, new OpenAIChatClient({
        apiKey: provider.apiKey,
        baseUrl: provider.baseUrl,
        model: (provider.models[0] && provider.models[0].id) || this.model,
        timeoutMs: this.config.timeoutMs,
        maxRetries: this.config.maxRetries,
        fetchImpl: this.config.fetchImpl,
        sleep: this.config.sleep,
      }));
    }
    return this.clients.get(provider.id);
  }

  async chat(messages, tools, options = {}) {
    const requested = { provider: options.provider, model: options.model, reasoningEffort: options.reasoningEffort };
    const selection = resolveSelection(requested, this.registry, this.config);
    const provider = this.registry.providers.find((item) => item.id === selection.provider);
    if (!provider) throw new ModelConfigError(`Unknown provider: ${selection.provider || ''}`);
    const client = this.#client(provider);
    const modelEntry = provider.models.find((item) => item.id === selection.model);
    return client.chat(messages, tools, { ...options, model: selection.model, reasoningEffort: selection.reasoningEffort, reasoningMode: (modelEntry && modelEntry.reasoning.mode) || 'effort' });
  }

  async chatStream(messages, tools, options = {}, onDelta = () => {}) {
    const requested = { provider: options.provider, model: options.model, reasoningEffort: options.reasoningEffort };
    const selection = resolveSelection(requested, this.registry, this.config);
    const provider = this.registry.providers.find((item) => item.id === selection.provider);
    if (!provider) throw new ModelConfigError(`Unknown provider: ${selection.provider || ''}`);
    const client = this.#client(provider);
    const modelEntry = provider.models.find((item) => item.id === selection.model);
    if (typeof client.chatStream !== 'function') return client.chat(messages, tools, { ...options, model: selection.model, reasoningEffort: selection.reasoningEffort, reasoningMode: (modelEntry && modelEntry.reasoning.mode) || 'effort' });
    return client.chatStream(messages, tools, { ...options, model: selection.model, reasoningEffort: selection.reasoningEffort, reasoningMode: (modelEntry && modelEntry.reasoning.mode) || 'effort' }, onDelta);
  }

  async listModels(selection) {
    return providerModels(this.registry, selection || this.defaultSelection);
  }
}

export function createModelRouter(registry, config = {}) {
  return new ModelRouter(registry, config);
}
