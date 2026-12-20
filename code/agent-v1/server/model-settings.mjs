// 本地模型配置：provider/baseUrl/apiKey/model。文件位于 data/model-settings.json。
// 只用于本地服务；API 永远不返回 apiKey。
import fs from 'node:fs';
import path from 'node:path';

function text(value, max = 500) { return String(value === undefined || value === null ? '' : value).trim().slice(0, max); }
function isHttpUrl(value) { try { const url = new URL(value); return url.protocol === 'http:' || url.protocol === 'https:'; } catch { return false; } }

export function modelSettingsPath(dataRoot) {
  return path.join(dataRoot, 'model-settings.json');
}

export function readModelSettings(dataRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(modelSettingsPath(dataRoot), 'utf8'));
    return { providers: Array.isArray(parsed.providers) ? parsed.providers : [] };
  } catch {
    return { providers: [] };
  }
}

export function writeModelSettings(dataRoot, settings) {
  fs.mkdirSync(dataRoot, { recursive: true });
  const target = modelSettingsPath(dataRoot);
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ providers: settings.providers || [] }, null, 2), 'utf8');
  fs.renameSync(temp, target);
}

export function upsertProviderSettings(dataRoot, input = {}) {
  const settings = readModelSettings(dataRoot);
  const id = text(input.id, 80).toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  if (!/^[a-z][a-z0-9_-]{0,60}$/.test(id)) throw Object.assign(new Error('provider id 非法'), { code: 'invalid-provider' });
  const baseUrl = text(input.baseUrl, 500).replace(/\/+$/, '');
  if (!isHttpUrl(baseUrl)) throw Object.assign(new Error('baseUrl 必须是 HTTP(S) URL'), { code: 'invalid-base-url' });
  const existing = settings.providers.find((item) => item.id === id);
  const apiKey = text(input.apiKey, 1000) || (existing && existing.apiKey) || '';
  const models = Array.isArray(input.models) ? input.models : (existing && existing.models) || [];
  const normalizedModels = models.map((model) => {
    const modelId = text(model && model.id, 200);
    if (!modelId) return null;
    return {
      id: modelId,
      name: text(model.name, 200) || modelId,
      supportsImages: Boolean(model.supportsImages),
      efforts: Array.isArray(model.efforts) ? model.efforts.map((effort) => ({ id: text(effort && effort.id || effort, 40), name: text(effort && effort.name || effort, 80) || text(effort && effort.id || effort, 40) })) : [],
      defaultEffort: text(model.defaultEffort, 40),
      mode: ['effort', 'toggle'].includes(model.mode) ? model.mode : 'effort',
    };
  }).filter(Boolean);
  const provider = {
    id,
    name: text(input.name, 120) || existing && existing.name || id,
    baseUrl,
    apiKey,
    models: normalizedModels.length ? normalizedModels : (existing && existing.models) || [],
  };
  settings.providers = [...settings.providers.filter((item) => item.id !== id), provider];
  writeModelSettings(dataRoot, settings);
  return { id, name: provider.name, baseUrl, models: provider.models, hasKey: Boolean(provider.apiKey) };
}

export async function discoverProviderModels({ baseUrl, apiKey, fetchImpl = fetch } = {}) {
  const root = text(baseUrl, 500).replace(/\/+$/, '');
  if (!isHttpUrl(root)) throw Object.assign(new Error('baseUrl 必须是 HTTP(S) URL'), { code: 'invalid-base-url' });
  const response = await fetchImpl(`${root}/models`, {
    headers: apiKey ? { Authorization: `Bearer ${text(apiKey, 1000)}` } : {},
    signal: AbortSignal.timeout(15000),
  });
  let body = null;
  try { body = typeof response.json === 'function' ? await response.json() : null; } catch { body = null; }
  if (!response.ok) throw Object.assign(new Error(`获取模型列表失败：HTTP ${response.status}`), { code: 'discover-failed', status: response.status });
  const list = body && (Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : null);
  if (!list) throw Object.assign(new Error('返回里没有模型列表'), { code: 'discover-invalid' });
  return list.slice(0, 300).map((item) => ({
    id: text(item && (item.id || item.model || item.name), 200),
    name: text(item && (item.display_name || item.name || item.id), 200),
    ownedBy: text(item && item.owned_by, 120),
  })).filter((item) => item.id);
}
