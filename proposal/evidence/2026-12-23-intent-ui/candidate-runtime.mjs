import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const projectTransport = Object.freeze({ config: 'project-loadEnvFile', endpoint: 'unknown',
  serverRevision: 'unknown', timeoutMs: 'unknown', maxRetries: 0 });
const modelKeys = ['DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'AISEP_V1_MODEL', 'AISEP_V1_MODEL_TIMEOUT_MS', 'AISEP_V1_MODEL_RETRIES'];

export function withProjectMeter(createMeter, dir, frozenEnv, env) {
  const previous = modelKeys.map(key => [key, process.env[key]]);
  const read = fs.readFileSync;
  // The meter uses the supplied configuration and treats its fallback file as absent.
  fs.readFileSync = (path, ...args) => {
    if (path === frozenEnv) throw Object.assign(new Error('Configuration is supplied by the project loader'), { code: 'ENOENT' });
    return read(path, ...args);
  };
  syncBuiltinESMExports();
  try {
    for (const key of modelKeys) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    return createMeter(dir);
  } finally {
    fs.readFileSync = read;
    syncBuiltinESMExports();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

export async function loadProjectRuntime(workspace, modelRoot, model) {
  const from = file => import(pathToFileURL(join(modelRoot, file)).href);
  const { loadEnvFile, resolveModelConfig } = await from('code/agent-v1/server/model.mjs');
  const { createMeter, responseText } = await from('code/kernel/gen/usage.mjs');
  const env = loadEnvFile(join(workspace, 'code/.env'), { ...process.env });
  const config = resolveModelConfig(env);
  if (!config.apiKey || config.model !== model) throw new Error('The project loader must provide the configured DeepSeek Flash client');
  const frozenEnv = join(modelRoot, 'code/.env');
  return {
    mode: 'live', responseText,
    createMeter: dir => withProjectMeter(createMeter, dir, frozenEnv, env),
    isPrivate: text => text.includes(config.apiKey) ||
      text.replace(/\\u([a-f0-9]{4})/giu, (_, hex) => String.fromCharCode(parseInt(hex, 16))).includes(config.apiKey),
  };
}
