import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createModelClient, normalizeUsageDetail, resolveModelConfig } from '../../agent-v1/server/model.mjs';

export const limits = Object.freeze({ calls: 20, tokens: 400000 });
const failure = code => Object.assign(new Error(code), { code });
const empty = () => ({ calls: 0, tokens: 0, retries: 0, ms: 0, unknown: 0 });

// One meter per empty run. Disable hidden transport retries. A revision consumes a fresh call.
export function createMeter(dir, simulatedClient) {
  const client = simulatedClient ?? createModelClient(resolveModelConfig(), { maxRetries: 0 });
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
  const forLevel = level => async (stage, instruction, data, retry = 0) => {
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
    const maxTokens = Math.min(remaining, 16384);
    const start = performance.now();
    active = true;
    let result, error;
    try { result = await client.chat(turns, [], { responseFormat: 'json_object', maxTokens }); }
    catch { error = 'MODEL_ERROR'; }
    finally { active = false; }
    const ms = Math.round(performance.now() - start);
    const detail = normalizeUsageDetail(result?.usage);
    const { promptTokens, completionTokens, totalTokens } = detail;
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
    record({ ...meta, event: 'call', call: used.calls + 1, model: client.model, ms, maxTokens,
      promptTokens, completionTokens, tokens, finish: result?.finishReason, error });
    if (error) stop(error);
    if (result.toolCalls?.length || (result.finishReason && result.finishReason !== 'stop')) return '';
    return result.content ?? '';
  };
  return { forLevel, summary };
}
