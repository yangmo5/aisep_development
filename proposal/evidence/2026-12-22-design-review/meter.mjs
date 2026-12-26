// Archived experiment only. Derived from the usage.mjs hash recorded in baseline.json.
// Only paths, free text for direct/draft and the controlled effort switch differ.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MODEL_RESPONSE_FAILURE_CATEGORIES, createModelClient, loadEnvFile, normalizeUsageDetail, resolveModelConfig } from '../../../code/agent-v1/server/model.mjs';

export const limits = Object.freeze({ calls: 20, tokens: 400000 });
const failure = code => Object.assign(new Error(code), { code });
const empty = () => ({ calls: 0, tokens: 0, retries: 0, ms: 0, unknown: 0 });

// One meter per empty run. Disable hidden transport retries. A revision consumes a fresh call.
export function createMeter(dir, simulatedClient) {
  const env = simulatedClient ? undefined : loadEnvFile(resolve(import.meta.dirname, '../../../code/.env'), { ...process.env });
  const config = env && resolveModelConfig(env);
  const customDeadline = simulatedClient ? simulatedClient.timeoutMs : Number(env.AISEP_V1_MODEL_TIMEOUT_MS) > 0;
  const client = simulatedClient ?? createModelClient(config, { maxRetries: 0 });
  const isPrivate = text => Boolean(config?.apiKey && text.includes(config.apiKey));
  const mode = simulatedClient ? 'simulated' : 'live';
  const file = join(dir, 'usage.jsonl');
  writeFileSync(file, '', { flag: 'wx' });
  const record = entry => appendFileSync(file, JSON.stringify({ mode, ...entry }) + '\n');
  const totals = { product: empty(), binding: empty() };
  let stopped, active = false;
  function summary() {
    const { product, binding } = structuredClone(totals);
    const complete = !product.unknown && !binding.unknown;
    const knownTokens = product.tokens + binding.tokens;
    for (const group of [product, binding]) {
      group.knownTokens = group.tokens;
      if (group.unknown) group.tokens = null;
    }
    return { mode, limits, product, binding, calls: product.calls + binding.calls,
      tokens: complete ? knownTokens : null, knownTokens, complete, stopped };
  }
  const forLevel = (level, onEffort) => async (stage, instruction, data, retry = 0, {resumeView=false,effort}={}) => {
    if (stopped) throw failure(stopped);
    if (active) throw failure('CONCURRENT_CALL');
    const group = stage === 'binding' ? 'binding' : 'product';
    const meta = { level, stage, group, retry };
    function stop(code) {
      stopped = code;
      record({ ...meta, event: 'stop', stop: code });
      throw failure(code);
    }
    if (!client) stop('MODEL_NOT_CONFIGURED');
    const used = summary();
    if (used.calls >= limits.calls) stop('CALL_LIMIT');
    const turns = [{ role: 'system', content: instruction }, { role: 'user', content: JSON.stringify(data) }];
    // Conservative UTF-8 allowance for input and chat framing. Charge actual provider counts below.
    const remaining = limits.tokens - used.tokens - Buffer.byteLength(JSON.stringify(turns)) - 256;
    if (remaining < 1) stop('TOKEN_LIMIT');
    const maxTokens = Math.min(remaining, 32768);
    // A clipped high-effort completion can spend its entire allowance before the first
    // HTML token. Spend the existing revision on rendering. Other fixes keep high effort.
    const smallEdit = stage === 'ui' && data?.cosmetic === true && data.previousHtml && data.request;
    const clipped = stage === 'ui' && retry && data?.failure?.code === 'OUTPUT_TRUNCATED';
    // An explicit resume after a transport failure has a checked contract. The
    // host supplies this flag out of band, never through the model's payload.
    const resumed = stage === 'ui' && resumeView;
    const light = clipped ? !(smallEdit || resumed) : !retry && (smallEdit || resumed || stage === 'translation');
    const options = { maxTokens, ...(!['ui','direct','productDraft'].includes(stage) && { responseFormat: 'json_object' }) };
    if (stage === 'ui' || stage === 'translation' || client.model === 'deepseek-flash') {
      options.reasoningEffort = effort || (light ? 'low' : 'high');
      onEffort?.(options.reasoningEffort);
    }
    // Large structured drafts and complete pages can outlive the default response-body deadline.
    // Keep explicit client/operator settings, and never start another request on timeout.
    if (!customDeadline && (!light || clipped || resumed) && ['contract','semanticMap','expectation','ui'].includes(stage)) options.requestTimeoutMs = 300000;
    const start = performance.now();
    active = true;
    let result, error, transport, status, responseFailure;
    try { result = await client.chat(turns, [], options); }
    catch (cause) {
      error = 'MODEL_ERROR';
      if (['timeout', 'network', 'http-error', 'bad-response', 'aborted'].includes(cause?.code)) transport = cause.code;
      if (MODEL_RESPONSE_FAILURE_CATEGORIES.includes(cause?.responseFailure)) responseFailure = cause.responseFailure;
      if (Number.isInteger(cause?.status)) status = cause.status;
    }
    finally { active = false; }
    const ms = Math.round(performance.now() - start);
    const detail = normalizeUsageDetail(result?.usage);
    const { promptTokens, completionTokens, reasoningTokens, totalTokens } = detail;
    const sum = detail.complete ? promptTokens + completionTokens : null;
    const tokens = totalTokens ?? sum;
    const bucket = totals[group];
    bucket.calls++;
    bucket.retries += retry;
    bucket.ms += ms;
    bucket.tokens += tokens ?? 0;
    if (!Number.isSafeInteger(tokens) || (sum !== null && sum !== tokens)) {
      bucket.unknown++;
      error ??= 'USAGE_UNKNOWN';
    }
    if (used.tokens + tokens > limits.tokens) error = 'TOKEN_LIMIT';
    // Persist only the assistant's original text, never the envelope, headers, error body or client.
    const call = used.calls + 1;
    let output;
    if (typeof result?.content === 'string') {
      const raw = result.content;
      if (isPrivate(raw) || isPrivate(raw.replace(/\\u([0-9a-f]{4})/giu, (_, hex) => String.fromCharCode(parseInt(hex, 16))))) {
        error = 'PRIVATE_OUTPUT';
      } else {
        mkdirSync(join(dir, 'raw'), { recursive: true });
        output = `raw/${String(call).padStart(2, '0')}.txt`;
        writeFileSync(join(dir, output), raw, { flag: 'wx' });
      }
    }
    const model = typeof client.model === 'string' && !isPrivate(client.model) ? client.model : undefined;
    const finish = ['stop', 'length', 'content_filter', 'tool_calls'].includes(result?.finishReason) ? result.finishReason : undefined;
    record({ ...meta, event: 'call', call, model, ms, maxTokens, reasoningEffort:options.reasoningEffort, promptTokens, completionTokens, reasoningTokens, tokens,
      finish, error, transport, responseFailure, status, output });
    if (error) stop(error);
    return responseText(result);
  };
  return { forLevel, summary };
}

// Replays preserve the original finish reason, including an empty clipped response.
export function responseText(result) {
  if (result.finishReason === 'length') {
    const code = 'OUTPUT_TRUNCATED';
    throw Object.assign(failure(code), { previousOutput: result.content ?? '',
      diagnostic: { code, reason: '上次输出因达到长度上限被截断。请大幅精简输出长度，保留全部要求并重新输出完整结果。' } });
  }
  if (result.toolCalls?.length || (result.finishReason && result.finishReason !== 'stop')) return '';
  return result.content ?? '';
}
