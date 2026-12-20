// 从 DSH 的 ModelSelection 语义移植的轻量目录：
// provider / model / reasoningEffort；思考档位参照 DeepSeek 官方 low/high/max + off。
export const MODEL_PROVIDER = Object.freeze({ id: 'deepseek-official', name: 'DeepSeek' });
export const MODEL_EFFORTS = Object.freeze([
  { id: 'off', name: '关闭思考' },
  { id: 'low', name: '低' },
  { id: 'high', name: '高' },
  { id: 'max', name: '最大' },
]);

function model(id, name, supportsImages, defaultReasoning = 'high') {
  return {
    id,
    name,
    supportsImages: Boolean(supportsImages),
    reasoning: {
      defaultEffort: defaultReasoning,
      efforts: MODEL_EFFORTS.map((item) => ({ ...item })),
    },
  };
}

export const BASE_MODELS = Object.freeze([
  model('deepseek-flash', 'DeepSeek Flash', true),
  model('deepseek-v4-pro', 'DeepSeek V4 Pro', false),
]);

export function getModelCatalog(config = {}, project = null) {
  const models = BASE_MODELS.map((item) => ({ ...item, reasoning: { ...item.reasoning, efforts: item.reasoning.efforts.map((e) => ({ ...e })) } }));
  const configured = String(config.model || '').trim();
  if (configured && !models.some((item) => item.id === configured)) models.push(model(configured, configured, true));
  const selected = resolveModelSelection(project && project.modelSelection, config, models);
  return {
    provider: { ...MODEL_PROVIDER },
    models,
    defaultSelection: selected,
    reasoningEfforts: MODEL_EFFORTS.map((item) => ({ ...item })),
  };
}

export function resolveModelSelection(selection, config = {}, catalogModels = null) {
  const models = catalogModels || BASE_MODELS;
  const fallbackModel = String(config.model || 'deepseek-flash').trim() || 'deepseek-flash';
  const modelEntry = models.find((item) => item.id === fallbackModel) || models[0];
  const fallback = {
    provider: MODEL_PROVIDER.id,
    model: modelEntry ? modelEntry.id : fallbackModel,
    reasoningEffort: modelEntry ? modelEntry.reasoning.defaultEffort : 'high',
  };
  if (!selection || typeof selection !== 'object') return fallback;
  const model = models.find((item) => item.id === String(selection.model || ''));
  if (!model) return fallback;
  const effort = String(selection.reasoningEffort || '');
  const validEffort = model.reasoning.efforts.some((item) => item.id === effort) ? effort : model.reasoning.defaultEffort;
  return { provider: MODEL_PROVIDER.id, model: model.id, reasoningEffort: validEffort };
}

export function modelSupportsImages(selection, config = {}) {
  const catalog = getModelCatalog(config);
  const model = catalog.models.find((item) => item.id === selection.model);
  return Boolean(model && model.supportsImages);
}
