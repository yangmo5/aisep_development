// server/model.mjs：OpenAI-compatible chat completions 客户端。
// env：DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / AISEP_V1_MODEL（可选超时/重试）。
// 特性：240s 超时、失败重试（网络 / 429 / 5xx）、usage 与 tool_calls 解析、可注入 fetchImpl 供测试。
// 不打印、不返回 API key；健康检查只暴露 baseUrl 的 host。

import fs from 'node:fs';
import { resolveModelEffort } from './model-registry.mjs';

export const DEFAULT_MODEL = 'deepseek-flash';
export const DEFAULT_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_TIMEOUT_MS = 240_000;
export const DEFAULT_MAX_RETRIES = 3;
export const MAX_REQUEST_TIMEOUT_MS = 600_000;
// Safe local response-processing categories, never provider text or body excerpts.
export const MODEL_RESPONSE_FAILURE_CATEGORIES = Object.freeze([
  'body-read-failed', 'body-read-timeout', 'body-read-aborted',
  'body-empty', 'json-invalid', 'json-not-object',
]);

export class ModelConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ModelConfigError';
    this.code = 'model-config';
  }
}

export class ModelRequestError extends Error {
  constructor(message, { code = 'model-request', status = null, retryable = false, cause = null, responseFailure = null } = {}) {
    super(message);
    this.name = 'ModelRequestError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    if (MODEL_RESPONSE_FAILURE_CATEGORIES.includes(responseFailure)) this.responseFailure = responseFailure;
    if (cause) this.cause = cause;
  }
}

// ---------------------------------------------------------------------------
// T12 shared transport budget. The model, tools, context, deadline, transport
// retry and JSON repair all draw from one bounded session budget. Every network
// attempt (not every logical chat) must reserve before it is sent and settle
// afterwards, so a retry can never silently create an unbudgeted call.
// ---------------------------------------------------------------------------
export const TRANSPORT_BUDGET_SCHEMA = 'aisep-requirements-transport-budget/1';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonNegativeNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
function firstFinite(...values) {
  for (const value of values) if (isNonNegativeNumber(value)) return value;
  return null;
}

/**
 * Canonical provider-usage detail. Aliases and nested cache/reasoning subsets
 * are normalised once (never summed together), so a caller cannot double-count
 * `cached_tokens` against `prompt_tokens_details.cached_tokens`, or
 * `reasoning_tokens` against its nested copy. Unknown stays null, never zero.
 */
export function normalizeUsageDetail(usage) {
  if (!isPlainObject(usage)) {
    return { known: false, complete: false, promptTokens: null, completionTokens: null, totalTokens: null, cachedTokens: null, reasoningTokens: null, raw: null };
  }
  const prompt = firstFinite(usage.prompt_tokens, usage.input_tokens);
  const completion = firstFinite(usage.completion_tokens, usage.output_tokens);
  const total = firstFinite(usage.total_tokens);
  const cached = firstFinite(
    usage.cached_tokens,
    usage.prompt_cache_hit_tokens,
    isPlainObject(usage.prompt_tokens_details) ? usage.prompt_tokens_details.cached_tokens : undefined,
    isPlainObject(usage.input_tokens_details) ? usage.input_tokens_details.cached_tokens : undefined,
  );
  const reasoning = firstFinite(
    usage.reasoning_tokens,
    isPlainObject(usage.completion_tokens_details) ? usage.completion_tokens_details.reasoning_tokens : undefined,
    isPlainObject(usage.output_tokens_details) ? usage.output_tokens_details.reasoning_tokens : undefined,
  );
  const known = [prompt, completion, total, cached, reasoning].some((value) => value !== null);
  return { known, complete: prompt !== null && completion !== null, promptTokens: prompt, completionTokens: completion, totalTokens: total, cachedTokens: cached, reasoningTokens: reasoning, raw: usage };
}

/** Aggregate transport attempts without ever converting an unknown usage into 0. */
export function summarizeTransportAttempts(attempts = []) {
  const summary = { knownAttempts: 0, unknownAttempts: 0, completeAttempts: 0, unsettledAttempts: 0, cancelledAttempts: 0, lateAttempts: 0, failedAttempts: 0, promptTokens: null, completionTokens: null, totalTokens: null, cachedTokens: null, reasoningTokens: null };
  const add = (key, value) => { if (value !== null) summary[key] = (summary[key] ?? 0) + value; };
  for (const attempt of attempts) {
    if (!attempt || attempt.settled !== true) { summary.unsettledAttempts += 1; continue; }
    const detail = attempt.usageDetail;
    if (detail && detail.known) {
      summary.knownAttempts += 1;
      if (detail.complete) summary.completeAttempts += 1;
      add('promptTokens', detail.promptTokens); add('completionTokens', detail.completionTokens); add('totalTokens', detail.totalTokens);
      add('cachedTokens', detail.cachedTokens); add('reasoningTokens', detail.reasoningTokens);
    } else summary.unknownAttempts += 1;
    if (attempt.outcome === 'cancelled') summary.cancelledAttempts += 1;
    if (attempt.late === true) summary.lateAttempts += 1;
    if (attempt.outcome === 'failure') summary.failedAttempts += 1;
  }
  return summary;
}

function parseDeadlineMs(deadlineAt) {
  if (deadlineAt === undefined || deadlineAt === null) return null;
  const ms = deadlineAt instanceof Date ? deadlineAt.getTime() : typeof deadlineAt === 'number' ? deadlineAt : Date.parse(deadlineAt);
  if (!Number.isFinite(ms)) throw new ModelConfigError('transport budget deadlineAt is not a valid instant');
  return ms;
}

/**
 * Create a shared, bounded transport-attempt budget for one compilation session.
 * @param {object} options
 * @param {number} options.maxAttempts hard total attempt cap (reservation fails past it)
 * @param {string|number|Date|null} [options.deadlineAt] shared session deadline
 * @param {() => number} [options.now] fake clock for deadline checks
 * @param {number} [options.minRemainingMs=0] deny a new attempt below this remaining time
 */
export function createTransportBudget({ maxAttempts = 1, deadlineAt = null, now = () => Date.now(), minRemainingMs = 0 } = {}) {
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 120) throw new ModelConfigError('transport budget maxAttempts must be an integer in 1..120');
  if (!isNonNegativeNumber(minRemainingMs)) throw new ModelConfigError('transport budget minRemainingMs must be a nonnegative number');
  const deadlineMs = parseDeadlineMs(deadlineAt);
  const attempts = [];
  let used = 0;
  const clock = () => (typeof now === 'function' ? now() : now);
  const budget = {
    schema: TRANSPORT_BUDGET_SCHEMA,
    maxAttempts,
    deadlineAt: deadlineMs === null ? null : new Date(deadlineMs).toISOString(),
    minRemainingMs,
    now,
    get attemptsUsed() { return used; },
    get attempts() { return attempts; },
    remainingAttempts() { return Math.max(0, maxAttempts - used); },
    remainingMs() { return deadlineMs === null ? null : Math.max(0, deadlineMs - clock()); },
    reserveAttempt({ logicalCallId = null, attempt = 1, model = null, requestChars = null, requestBytes = null, requestHash = null } = {}) {
      const nowMs = clock();
      const remainingMs = deadlineMs === null ? null : Math.max(0, deadlineMs - nowMs);
      if (used >= maxAttempts) return { allowed: false, reason: 'attempt_budget_exhausted', remainingAttempts: 0, remainingMs };
      if (remainingMs !== null && remainingMs < minRemainingMs) return { allowed: false, reason: 'deadline_reserve', remainingAttempts: Math.max(0, maxAttempts - used), remainingMs };
      used += 1;
      const reservation = { id: `attempt:${used}`, n: used, logicalCallId, attempt, model, requestChars, requestBytes, requestHash, reservedAt: nowMs, outcome: 'reserved', settled: false };
      attempts.push(reservation);
      return { allowed: true, reservation, remainingAttempts: Math.max(0, maxAttempts - used), remainingMs };
    },
    settleAttempt(id, { outcome = 'failure', usage = null, late = false, errorCode = null, status = null, responseChars = null, responseBytes = null, requestId = null } = {}) {
      const attempt = attempts.find((item) => item.id === id);
      if (!attempt) return null;
      const detail = normalizeUsageDetail(usage);
      attempt.outcome = String(outcome);
      attempt.settled = true;
      attempt.late = late === true;
      attempt.usage = detail.known ? usage : null;
      attempt.usageDetail = detail;
      attempt.usageKnown = detail.known;
      attempt.usageComplete = detail.complete;
      attempt.usageUnknown = !detail.known;
      attempt.errorCode = errorCode;
      attempt.status = status;
      attempt.responseChars = responseChars;
      attempt.responseBytes = responseBytes;
      attempt.requestId = requestId;
      return attempt;
    },
    report() {
      const usage = summarizeTransportAttempts(attempts);
      return {
        schema: TRANSPORT_BUDGET_SCHEMA,
        maxAttempts,
        attemptsUsed: used,
        remainingAttempts: Math.max(0, maxAttempts - used),
        terminal: used >= maxAttempts,
        deadlineAt: budget.deadlineAt,
        remainingMs: budget.remainingMs(),
        minRemainingMs,
        usage,
        attempts,
        note: 'One record per transport attempt (not per logical chat). Unknown usage is counted as unknown, never as 0; cached/reasoning subsets are normalised once.',
      };
    },
  };
  return budget;
}

/** 简单 .env 解析：KEY=VALUE、支持 # 注释与引号；不覆盖已存在的 env */
export function loadEnvFile(filePath, target = process.env) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return target;
    throw err;
  }
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (target[key] === undefined) target[key] = value;
  }
  return target;
}

/** 从环境变量解析模型配置（不对 key 做任何输出） */
export function resolveModelConfig(env = process.env) {
  const apiKey = typeof env.DEEPSEEK_API_KEY === 'string' ? env.DEEPSEEK_API_KEY.trim() : '';
  const baseUrl = String(env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = String(env.AISEP_V1_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const timeoutMs = toPositiveInt(env.AISEP_V1_MODEL_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const maxRetries = toNonNegativeInt(env.AISEP_V1_MODEL_RETRIES, DEFAULT_MAX_RETRIES);
  return { apiKey, baseUrl, model, timeoutMs, maxRetries };
}

function toPositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function toNonNegativeInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
}

/** 健康检查用的模型信息（绝不包含 key） */
export function modelInfo(config, { configured = null } = {}) {
  let baseUrlHost = '';
  try {
    baseUrlHost = new URL(config.baseUrl).host;
  } catch {
    baseUrlHost = '';
  }
  return {
    configured: configured === null ? Boolean(config.apiKey) : Boolean(configured),
    model: config.model,
    baseUrlHost,
  };
}

function abortError() {
  const error = new Error("Model call was cancelled");
  error.name = 'AbortError';
  error.code = 'aborted';
  return error;
}

function defaultSleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

/** 安全提取兼容接口返回的思维链文本（reasoning_content 优先，其次 reasoning）。 */
function extractReasoningContent(container) {
  if (!container || typeof container !== 'object') return '';
  if (typeof container.reasoning_content === 'string' && container.reasoning_content) return container.reasoning_content;
  if (typeof container.reasoning === 'string' && container.reasoning) return container.reasoning;
  return '';
}

/** 解析 OpenAI-compatible 响应（兼容 tool_calls.function.arguments 为字符串或对象） */
export function parseChatResponse(json) {
  if (!json || typeof json !== 'object') {
    throw new ModelRequestError("Model response is not a JSON object", { code: 'bad-response' });
  }
  const choice = Array.isArray(json.choices) ? json.choices[0] : null;
  if (!choice) {
    throw new ModelRequestError("Model response is missing choices[0]", { code: 'bad-response' });
  }
  const message = choice.message || {};
  const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const toolCalls = rawToolCalls
    .filter((call) => call && call.function && typeof call.function.name === 'string' && call.function.name)
    .map((call, index) => ({
      id: typeof call.id === 'string' && call.id ? call.id : `call_${index + 1}`,
      name: call.function.name,
      arguments:
        typeof call.function.arguments === 'string'
          ? call.function.arguments
          : JSON.stringify(call.function.arguments === undefined ? {} : call.function.arguments),
    }));
  return {
    content: typeof message.content === 'string' ? message.content : '',
    reasoningContent: extractReasoningContent(message),
    toolCalls,
    finishReason: choice.finish_reason === undefined ? null : choice.finish_reason,
    usage: json.usage && typeof json.usage === 'object' ? json.usage : null,
    requestId: typeof json.id === 'string' ? json.id : null,
  };
}

export class OpenAIChatClient {
  #apiKey;

  constructor({
    apiKey,
    baseUrl = DEFAULT_BASE_URL,
    model = DEFAULT_MODEL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    fetchImpl = globalThis.fetch,
    sleep = defaultSleep,
  }) {
    if (!apiKey) throw new ModelConfigError("Missing DEEPSEEK_API_KEY");
    if (typeof fetchImpl !== 'function') throw new ModelConfigError("fetch is unavailable in the current Node environment");
    this.#apiKey = apiKey;
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.fetchImpl = fetchImpl;
    this.sleep = sleep;
  }

  #requestBody(messages, tools, options = {}, stream = false) {
    const defaultTemp = options.responseFormat === 'json_object' ? 0 : 0.2;
    const body = {
      model: options.model || this.model,
      messages,
      stream: Boolean(stream),
      temperature: options.temperature === undefined ? defaultTemp : options.temperature,
    };
    const reasoningMode = options.reasoningMode === 'toggle' ? 'toggle' : 'effort';
    const resolvedEffort = resolveModelEffort(body.model, options.reasoningEffort, { reasoningMode });
    if (resolvedEffort?.wireBody && typeof resolvedEffort.wireBody === 'object') {
      Object.assign(body, resolvedEffort.wireBody);
    }
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }
    // 可选 JSON 输出模式：仅在调用方显式请求时添加，旧调用与请求体保持不变。
    // 需求空间起草等结构化任务使用它提高 JSON 稳定性；普通对话不设置。
    if (options.responseFormat === 'json_object') {
      body.response_format = { type: 'json_object' };
    }
    if (Number.isSafeInteger(options.seed)) {
      body.seed = options.seed;
    } else if (options.responseFormat === 'json_object' && options.seed !== null) {
      body.seed = 42;
    }

    if (Number.isSafeInteger(options.maxTokens) && options.maxTokens > 0) body.max_tokens = options.maxTokens;

    return body;
  }

  chatUrl() {
    return `${this.baseUrl}/chat/completions`;
  }

  #requestTimeout(options) {
    if(options.requestTimeoutMs===undefined)return this.timeoutMs;
    if(!Number.isSafeInteger(options.requestTimeoutMs)||options.requestTimeoutMs<1||options.requestTimeoutMs>MAX_REQUEST_TIMEOUT_MS){
      throw new ModelConfigError(`requestTimeoutMs must be an integer from 1 to ${MAX_REQUEST_TIMEOUT_MS}.`);
    }
    return options.requestTimeoutMs;
  }

  /** @returns {Promise<{content:string,reasoningContent:string,toolCalls:Array,finishReason:*,usage:*,requestId:*}>} */
  async chat(messages, tools, options = {}) {
    const externalSignal = options.signal || null;
    const requestTimeoutMs=this.#requestTimeout(options);
    const body = this.#requestBody(messages, tools, options, false);
    // A shared budget turns every transport attempt into an explicitly reserved
    // and settled unit. Without one the historical maxRetries loop is unchanged.
    const budget = options.transportBudget && typeof options.transportBudget.reserveAttempt === 'function' ? options.transportBudget : null;
    const requestChars = JSON.stringify(messages).length + JSON.stringify(Array.isArray(tools) ? tools : []).length;
    const requestBytes = Buffer.byteLength(JSON.stringify(body));
    let lastError = null;
    const maxAttempts = this.maxRetries + 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (externalSignal && externalSignal.aborted) throw abortError();
      let reservation = null;
      if (budget) {
        reservation = budget.reserveAttempt({ logicalCallId: options.logicalCallId ?? null, attempt: attempt + 1, model: body.model, requestChars, requestBytes, requestHash: options.logicalCallId ?? null });
        if (!reservation.allowed) {
          throw new ModelRequestError(
            reservation.reason === 'deadline_reserve' ? "Insufficient time remains; the next model transport attempt was not started" : "Total model transport attempt budget is exhausted",
            { code: reservation.reason, retryable: false },
          );
        }
      }
      let result;
      try {
        result = await this.#attempt(body, externalSignal,requestTimeoutMs);
      } catch (error) {
        if (budget && reservation) budget.settleAttempt(reservation.reservation.id, { outcome: error && (error.name === 'AbortError' || error.code === 'aborted') ? 'cancelled' : 'failure', usage: null, late: Boolean(externalSignal && externalSignal.aborted), errorCode: (error && error.code) || null });
        throw error;
      }
      if (budget && reservation) {
        const late = Boolean(externalSignal && externalSignal.aborted);
        budget.settleAttempt(reservation.reservation.id, {
          outcome: result.ok ? (late ? 'late' : 'success') : 'failure',
          usage: result.ok ? result.response.usage : null,
          late,
          errorCode: result.ok ? null : ((result.error && result.error.code) || null),
          status: result.ok ? null : ((result.error && result.error.status) ?? null),
          responseChars: result.ok ? JSON.stringify(result.response).length : null,
          requestId: result.ok ? (result.response.requestId ?? null) : null,
        });
      }
      if (result.ok) return result.response;
      lastError = result.error;
      const canRetry = attempt < maxAttempts - 1 && result.retryable;
      if (!canRetry) throw lastError;
      const backoffMs = result.retryAfterMs ?? Math.min(10_000, 1500 * (2 ** attempt));
      await this.sleep(backoffMs);
    }
    throw lastError || new ModelRequestError("Model request failed", { code: 'unknown' });
  }

  /** 流式 chat：onDelta(chunk, fullText, kind)；kind=content|reasoning。 */
  async chatStream(messages, tools, options = {}, onDelta = () => {}) {
    const externalSignal = options.signal || null;
    const requestTimeoutMs=this.#requestTimeout(options);
    const body = this.#requestBody(messages, tools, options, true);
    body.stream_options = { include_usage: true };
    if (externalSignal && externalSignal.aborted) throw abortError();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, requestTimeoutMs);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    try {
      let response;
      try {
        response = await this.fetchImpl(this.chatUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.#apiKey}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        if (externalSignal && externalSignal.aborted) throw abortError();
        if (timedOut) throw new ModelRequestError(`Model call timed out (${Math.round(requestTimeoutMs / 1000)}s)`, { code: 'timeout', retryable: true, cause: err });
        throw new ModelRequestError(`Model request failed: ${err && err.message ? err.message : err}`, { code: 'network', retryable: true, cause: err });
      }
      if (!response || !response.body) throw new ModelRequestError("Model streaming response is unavailable", { code: 'bad-response' });
      if (!response.ok) {
        let detail = ''; try { detail = await response.text(); } catch { detail = ''; }
        throw new ModelRequestError(`Model endpoint HTTP ${response.status}: ${detail.slice(0, 300)}`, { code: response.status === 429 ? 'rate-limit' : 'http', retryable: response.status === 429 || response.status >= 500 });
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let reasoning = '';
      let finishReason = null;
      let usage = null;
      let requestId = null;
      const toolMap = new Map();
      const processLine = (rawLine) => {
        if (!rawLine.startsWith('data:')) return;
        const payload = rawLine.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        let json = null;
        try { json = JSON.parse(payload); } catch { return; }
        if (typeof json.id === 'string') requestId = json.id;
        if (json.usage && typeof json.usage === 'object') usage = json.usage;
        const choice = Array.isArray(json.choices) ? json.choices[0] : null;
        if (!choice) return;
        const delta = choice.delta || {};
        if (typeof delta.content === 'string' && delta.content) {
          content += delta.content;
          try { onDelta(delta.content, content, 'content'); } catch { /* ignore */ }
        }
        const reasoningDelta = extractReasoningContent(delta);
        if (reasoningDelta) {
          reasoning += reasoningDelta;
          try { onDelta(reasoningDelta, reasoning, 'reasoning'); } catch { /* ignore */ }
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const item of delta.tool_calls) {
            const index = Number.isInteger(item.index) ? item.index : 0;
            const current = toolMap.get(index) || { id: '', name: '', arguments: '' };
            if (typeof item.id === 'string' && item.id) current.id = item.id;
            if (item.function && typeof item.function.name === 'string' && item.function.name) current.name = item.function.name;
            if (item.function && typeof item.function.arguments === 'string') current.arguments += item.function.arguments;
            toolMap.set(index, current);
          }
        }
        if (choice.finish_reason !== undefined && choice.finish_reason !== null) finishReason = choice.finish_reason;
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const rawLine = buffer.slice(0, newline).replace(/\r$/, '').trim();
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf('\n');
            processLine(rawLine);
          }
        }
        // Flush any remaining UTF-8 bytes and trailing SSE line without a final newline.
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const line of buffer.split('\n')) {
            processLine(line.replace(/\r$/, '').trim());
          }
          buffer = '';
        }
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
      const toolCalls = [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([index, call]) => ({ id: call.id || `call_${index + 1}`, name: call.name, arguments: call.arguments || '{}' })).filter((call) => call.name);
      return { content, reasoningContent: reasoning, toolCalls, finishReason, usage, requestId };
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  async #attempt(body, externalSignal,requestTimeoutMs=this.timeoutMs) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, requestTimeoutMs);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort, { once: true });

    try {
      let response;
      try {
        response = await this.fetchImpl(this.chatUrl(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.#apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        if (externalSignal && externalSignal.aborted) throw abortError();
        if (timedOut) {
          return {
            ok: false,
            retryable: true,
            error: new ModelRequestError(`Model call timed out (${Math.round(requestTimeoutMs / 1000)}s)`, {
              code: 'timeout',
              retryable: true,
              cause: err,
            }),
          };
        }
        return {
          ok: false,
          retryable: true,
          error: new ModelRequestError(`Model request failed: ${err && err.message ? err.message : err}`, {
            code: 'network',
            retryable: true,
            cause: err,
          }),
        };
      }

      if (!response || typeof response !== 'object') {
        return {
          ok: false,
          retryable: true,
          error: new ModelRequestError("Model endpoint returned an invalid response", { code: 'bad-response', retryable: true }),
        };
      }
      const status = Number(response.status);
      if (!response.ok) {
        const retryable = status === 429 || (status >= 500 && status <= 599);
        let retryAfterMs = null;
        if (status === 429 || status === 503) {
          const rawRetryAfter = typeof response.headers?.get === 'function'
            ? response.headers.get('retry-after')
            : (response.headers?.['retry-after'] ?? response.headers?.['Retry-After'] ?? null);
          if (rawRetryAfter !== null && rawRetryAfter !== undefined) {
            const trimmed = String(rawRetryAfter).trim();
            if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
              const sec = Number(trimmed);
              if (Number.isFinite(sec) && sec >= 0) {
                retryAfterMs = Math.min(10_000, Math.round(sec * 1000));
              }
            }
          }
        }
        let detail = '';
        try {
          const text = await response.text();
          detail = text ? `: ${String(text).slice(0, 200)}` : '';
        } catch {
          detail = '';
        }
        return {
          ok: false,
          retryable,
          ...(retryAfterMs !== null && { retryAfterMs }),
          error: new ModelRequestError(`Model endpoint error (HTTP ${status})${detail}`, {
            code: 'http-error',
            status,
            retryable,
          }),
        };
      }

      // 2xx 但响应体不是合法 JSON（网关错误页 / 传输截断等）属于瞬时故障，必须重试；
      // 旧实现直接 failed，真实 run 已经因为一次非法响应整个 run 失败（S76 对照实验）。
      let rawText = '';
      let responseFailure = null;
      try {
        rawText = await response.text();
      } catch (err) {
        if (externalSignal && externalSignal.aborted) throw abortError();
        if (timedOut) {
          return {
            ok: false,
            retryable: true,
            error: new ModelRequestError(`Model call timed out (${Math.round(requestTimeoutMs / 1000)}s)`, {
              code: 'timeout',
              retryable: true,
              cause: err,
              responseFailure: 'body-read-timeout',
            }),
          };
        }
        rawText = '';
        responseFailure = 'body-read-failed';
      }
      let json = null;
      try {
        responseFailure ??= rawText ? 'json-invalid' : 'body-empty';
        json = rawText ? JSON.parse(rawText) : null;
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
          if (rawText) responseFailure = 'json-not-object';
          throw new Error("Response is not a JSON object");
        }
      } catch (err) {
        return {
          ok: false,
          retryable: true,
          error: new ModelRequestError(
            `Model response is not valid JSON (HTTP ${status}): ${String(rawText).slice(0, 120)}`,
            { code: 'bad-response', status, retryable: true, cause: err, responseFailure },
          ),
        };
      }
      try {
        const parsed = parseChatResponse(json);
        return { ok: true, response: parsed };
      } catch (err) {
        // 缺 choices[0] / message 等结构问题同样可能是瞬时响应，交给重试；重试耗尽后仍会抛出原始错误。
        const retryable = err && err.code === 'bad-response';
        return { ok: false, retryable, error: err };
      }
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/** 有 key 时创建客户端，否则返回 null（由 loop 产生明确的「未配置模型」失败） */
export function createModelClient(config, options = {}) {
  if (!config || !config.apiKey) return null;
  return new OpenAIChatClient({ ...config, ...options });
}
