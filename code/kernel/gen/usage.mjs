import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MODEL_RESPONSE_FAILURE_CATEGORIES, createModelClient, loadEnvFile, normalizeUsageDetail, resolveModelConfig } from '../../server/model.mjs';
import { resolveModelEffort } from '../../server/model-registry.mjs';
import { systemFields } from '../runtime/expression.mjs';

export const limits = Object.freeze({ calls: 20, tokens: 400000 });
const failure = code => Object.assign(new Error(code), { code });
const empty = () => ({ calls: 0, tokens: 0, retries: 0, ms: 0, unknown: 0 });
const automaticStages = new Set(['ui', 'contract', 'expectation']);
const longStages = new Set(['intake', 'ui', 'contract', 'expectation', 'semanticMap']);
const sharedScope = new Set(['count', 'exists', 'sum', 'actor.attr']);

function notifyCall(callback, facts) {
  if (!callback) return;
  try { callback(facts); }
  catch { process.emitWarning('Could not observe a Kernel model call.', { code: 'KERNEL_CALL_OBSERVER' }); }
}

const usesSharedScope = expr => Array.isArray(expr) &&
  (sharedScope.has(expr[0]) || expr.slice(1).some(usesSharedScope));
const fieldList = fields => Array.isArray(fields) &&
  fields.every(field => typeof field?.id === 'string' && typeof field.type === 'string');
const isReference = field => field.type.startsWith('ref(');

function simpleView(roles, entity, commands, queries) {
  if (roles.length > 2 || commands.length > 5 || queries.length !== 1) return false;
  const query = queries[0];
  if (query?.entity !== entity.id || !Array.isArray(query.fields) || !query.fields.length) return false;
  const columns = new Map([...entity.fields, ...systemFields].map(field => [field.id, field]));
  const displayed = query.fields.filter(id => id !== '_id').map(id => columns.get(id));
  const filters = query.input ?? [];
  if (displayed.length > 6 || !fieldList(displayed) || displayed.some(isReference) ||
      !fieldList(filters) || filters.length > 2 || filters.some(isReference)) return false;
  if (roles.length === 2 && (filters.length || entity.fields.some(isReference) ||
      !Array.isArray(query.roles) || !roles.every(role => query.roles.includes(role)))) return false;

  let controls = filters.length;
  for (const command of commands) {
    const { input, target, id } = command ?? {};
    if (!id || !fieldList(input)) return false;
    if (target && (target.entity !== entity.id || !input.some(field => field.id === target.by &&
        ['integer', `ref(${entity.id})`].includes(field.type)))) return false;
    // The row selected by the user supplies the key. Only editable inputs add controls.
    const editable = input.filter(field => field.id !== target?.by);
    if (editable.length > 3 || editable.some(isReference)) return false;
    controls += editable.length;
  }
  return controls <= 8;
}

// Accept either the checked view contract or the independent verifier's public projection.
// Unstructured requirements and a previous version alone cannot establish a simple current shape.
function simpleForStage(stage, contract) {
  const { roles, entities, commands, queries, invariants, gaps, relations } = contract ?? {};
  if (!Array.isArray(roles) || !roles.length || roles.some(role => typeof role !== 'string') ||
      !Array.isArray(entities) || entities.length !== 1 || !Array.isArray(commands) || !Array.isArray(queries) ||
      !commands.length && !queries.length || gaps?.length || relations?.length) return false;
  const [entity] = entities;
  if (!entity?.id || !fieldList(entity.fields)) return false;
  if (stage === 'ui') return simpleView(roles, entity, commands, queries);

  if (roles.length !== 1 || commands.length > 3 || queries.length > 2 || invariants?.length || entity.fields.some(isReference)) return false;
  return [...commands, ...queries].every(operation => {
    if (!operation?.id || operation.impl) return false;
    const { input = [], effects = [], ensures = [] } = operation;
    if (!fieldList(input) || input.some(isReference) || !Array.isArray(effects) || effects.length > 1 || !Array.isArray(ensures)) return false;
    if (operation.target && operation.target.entity !== entity.id || operation.entity && operation.entity !== entity.id) return false;
    return ![operation.guard, operation.where, ...ensures].some(usesSharedScope) &&
      effects.every(effect => effect?.entity === entity.id && !Object.values(effect.set ?? {}).some(usesSharedScope));
  });
}

function parallelLane(stage, retry, data, options) {
  if (options.parallel !== true) return;
  if (stage === 'ui') return 'ui';
  const failure = data?.failure;
  const verificationRevision = stage === 'contract' && retry > 0 && (
    failure?.code === 'EXPECTATION_MISMATCH' ||
    failure?.code === 'ROLE_CONTINUITY_REVIEW_REQUIRED' && failure?.diagnostic?.reason === 'ROLE_CONTINUITY_CONFLICT'
  );
  if (stage === 'expectation' || verificationRevision) {
    return 'expectation';
  }
}

// One meter per empty run. Disable hidden transport retries. A revision consumes a fresh call.
export function createMeter(dir, simulatedClient) {
  const env = simulatedClient ? undefined : loadEnvFile(resolve(import.meta.dirname, '../../.env'), { ...process.env });
  const config = env && resolveModelConfig(env);
  const customDeadline = simulatedClient ? simulatedClient.timeoutMs : Number(env.AISEP_V1_MODEL_TIMEOUT_MS) > 0;
  const client = simulatedClient ?? createModelClient(config, { maxRetries: 0 });
  const isPrivate = text => Boolean(config?.apiKey && text.includes(config.apiKey));
  const mode = simulatedClient ? 'simulated' : 'live';
  const file = join(dir, 'usage.jsonl');
  writeFileSync(file, '', { flag: 'wx' });
  const record = entry => appendFileSync(file, JSON.stringify({ mode, ...entry }) + '\n');
  const totals = { product: empty(), binding: empty() };
  const active = new Set();
  const clippedAutoViews = new Set();
  const observedTokens = () => totals.product.tokens + totals.binding.tokens;
  let stopped, starting = false, launched = 0;
  function summary() {
    const { product, binding } = structuredClone(totals);
    const complete = !active.size && !product.unknown && !binding.unknown;
    const knownTokens = observedTokens();
    for (const [group, bucket] of Object.entries({ product, binding })) {
      bucket.knownTokens = bucket.tokens;
      if (bucket.unknown || [...active].some(call => call.group === group)) bucket.tokens = null;
    }
    return { mode, limits, product, binding, calls: product.calls + binding.calls,
      tokens: complete ? knownTokens : null, knownTokens, complete, stopped };
  }
  const forLevel = (level, onEffort) => async (stage, instruction, data, retry = 0, options = {}) => {
    if (stopped) throw failure(stopped);
    if (starting) throw failure('CONCURRENT_CALL');
    const group = stage === 'binding' ? 'binding' : 'product';
    const meta = { level, stage, group, retry };
    const bucket = totals[group];
    function stop(code) {
      stopped ??= code;
      record({ ...meta, event: 'stop', stop: code });
      throw failure(code);
    }
    let turns, request, reservation, call, autoLowView, effortFacts;
    // Keep admission atomic even if serialization or the synchronous effort hook reenters the meter.
    starting = true;
    try {
      const lane = parallelLane(stage, retry, data, options);
      if (active.size && (active.size !== 1 || !lane ||
          [...active].some(other => other.level !== level || !other.lane || other.lane === lane))) {
        throw failure('CONCURRENT_CALL');
      }
      if (!client) stop('MODEL_NOT_CONFIGURED');
      if (launched >= limits.calls) stop('CALL_LIMIT');
      const images = Array.isArray(options.images) ? options.images.filter((img) => img && typeof img.url === 'string' && img.url) : [];
      const userText = JSON.stringify(data);
      const userContent = images.length
        ? [
            { type: 'text', text: userText },
            ...images.map((img) => ({ type: 'image_url', image_url: { url: img.url } })),
          ]
        : userText;
      turns = [{ role: 'system', content: instruction }, { role: 'user', content: userContent }];
      // Reserve the input allowance and the whole requested completion until settlement.
      // Charge fixed visual token estimate per image rather than raw base64 bytes.
      const inputBytes = Buffer.byteLength(instruction) + Buffer.byteLength(userText);
      const inputTokens = inputBytes + images.length * 1024 + 256;
      const reservedTokens = [...active].reduce((sum, other) => sum + other.tokens, 0);
      const remaining = limits.tokens - observedTokens() - reservedTokens - inputTokens;
      if (remaining < 1) stop('TOKEN_LIMIT');
      const maxTokens = Math.min(remaining, 32768);

      // A length stop on a rendering request gets a compact page revision.
      // A binding or implementation error keeps the ordinary high-effort correction.
      const smallEdit = stage === 'ui' && data?.cosmetic === true && data.previousHtml && data.request;
      const clipped = stage === 'ui' && retry && data?.failure?.code === 'OUTPUT_TRUNCATED';
      const resumed = stage === 'ui' && options.resumeView;
      const light = clipped ? !(smallEdit || resumed) : !retry && (smallEdit || resumed || stage === 'translation');
      const productWriting = stage === 'productDraft' || stage === 'productReview';
      const automatic = options.autoEffort === true && automaticStages.has(stage);
      const fixed = ['off', 'low', 'medium', 'high', 'max'].includes(options.effort) ? options.effort : undefined;
      const initial = !retry && !data?.failure && (stage !== 'ui' || !data?.previousHtml && !data?.request);
      const simple = automatic && initial && !fixed && simpleForStage(stage, data?.contract ?? options.contract ?? data);
      autoLowView = stage === 'ui' && simple && !light;
      const retryAutoClipped = stage === 'ui' && retry > 0 && clippedAutoViews.has(level);
      const wantsJson = options.responseFormat === 'json_object' || (stage !== 'ui' && stage !== 'productDraft');
      const liveOrDeepSeek = !simulatedClient || client.model === 'deepseek-flash' || client.model === 'deepseek-v4-pro';
      request = { maxTokens, ...(wantsJson && { responseFormat: 'json_object' }) };
      if (Number.isSafeInteger(options.seed)) request.seed = options.seed;
      else if ((wantsJson || stage === 'productDraft') && options.seed !== null && liveOrDeepSeek) request.seed = 42;
      if (stage === 'productDraft' && options.temperature === undefined) request.temperature = 0;
      else if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) request.temperature = options.temperature;
      if (productWriting || fixed || automatic || stage === 'ui' || stage === 'translation' ||
          client.model === 'deepseek-flash' || client.model === 'deepseek-v4-pro') {
        const lockEffort = options.lockEffort === true && Boolean(fixed);
        const routeReason = ['explicit-boost', 'clarified', 'structural', 'prior-failure', 'risk'].includes(options.effortDecision?.reason)
          && options.effortDecision?.source === 'strategy' ? options.effortDecision.reason : undefined;
        const strategySource = routeReason && ['model', 'heuristic'].includes(options.effortDecision?.strategySource)
          ? options.effortDecision.strategySource : undefined;
        const strategyReasons = routeReason && Array.isArray(options.effortDecision?.strategyReasons)
          ? options.effortDecision.strategyReasons.filter(reason => typeof reason === 'string' && reason.trim() &&
              !/[<>\p{Cc}]/u.test(reason) && !isPrivate(reason)).slice(0, 4).map(reason => [...reason.trim()].slice(0, 200).join(''))
          : [];
        const taskDecision = options.effortDecision?.source === 'task' && options.effortDecision?.reason === 'task-choice'
          ? options.effortDecision : undefined;
        const effortSource = lockEffort ? 'locked' : routeReason === 'explicit-boost' ? 'explicit'
          : routeReason ? 'strategy' : taskDecision ? 'task'
          : fixed && options.lockEffort === false ? 'adaptive' : fixed ? 'caller' : 'automatic';
        const isJsonSyntaxRetry = retry > 0 && typeof data?.failure === 'string' && /SyntaxError|JSON/iu.test(data.failure);
        const truncated = retry > 0 && data?.failure?.code === 'OUTPUT_TRUNCATED';
        const retryReason = retry > 0 ? (truncated ? 'output-truncated' : isJsonSyntaxRetry ? 'json-syntax'
          : data?.failure ? 'semantic-failure' : 'retry') : undefined;
        const fastFlashFirstPass = client.model === 'deepseek-flash' && !retry && !retryAutoClipped && stage !== 'ui' &&
          !fixed;
        const flashRetryEscalate = client.model === 'deepseek-flash' && retry > 0 && stage !== 'ui' &&
          !lockEffort && !isJsonSyntaxRetry && !truncated &&
          (!fixed || fixed === 'low' && options.lockEffort === false);
        // A routed high is an automatic preference, unlike a locked caller choice.
        // If the remaining completion allowance is tight, leave room for the output.
        const budgetLimited = routeReason && routeReason !== 'explicit-boost' && !lockEffort && fixed === 'high' && maxTokens < 16384;
        const outputBudgetRisk = routeReason === 'clarified' && !lockEffort && fixed === 'high' && stage === 'contract' &&
          inputTokens >= 24000 && maxTokens <= 32768;
        const effortReason = lockEffort ? 'locked-choice' : budgetLimited ? 'budget-limited'
          : outputBudgetRisk ? 'output-budget-risk'
          : flashRetryEscalate ? (retryReason === 'semantic-failure' ? 'semantic-retry' : 'retry')
          : truncated && fixed === 'low' ? 'output-truncated'
          : fixed ? (routeReason ? 'route-choice' : taskDecision ? 'task-choice' : 'caller-choice')
          : retryAutoClipped ? 'clipped-light-view' : fastFlashFirstPass ? 'fast-first-pass'
          : light ? (clipped ? 'output-truncated' : 'small-scope') : simple ? 'simple-shape'
          : retry ? 'retry' : 'default';
        request.reasoningEffort = lockEffort ? fixed : budgetLimited || outputBudgetRisk ? 'low' : flashRetryEscalate ? 'high'
          : fixed ?? (retryAutoClipped ? 'high' : fastFlashFirstPass ? 'low'
            : productWriting ? 'high' : (light || simple ? 'low' : 'high'));
        const resolved = resolveModelEffort(client.model, request.reasoningEffort);
        effortFacts = { requestedEffort:fixed ?? null, effectiveEffort:resolved.apiLevel ?? resolved.canonical,
          effortSource, effortReason, ...(routeReason && { routeEffortReason:routeReason }),
          ...(strategySource && { routeStrategySource:strategySource }),
          ...(strategyReasons.length && { routeStrategyReasons:strategyReasons }),
          ...(['off','low','medium','high','max'].includes(taskDecision?.overriddenEffort) &&
            { overriddenEffort:taskDecision.overriddenEffort }),
          ...(retryReason && { retryReason }), inputBytes, estimatedInputAllowance:inputTokens, estimatedBudgetRemaining:remaining };
        onEffort?.(effortFacts.effectiveEffort ?? request.reasoningEffort, stage);
      }
      // Keep the deadline policy independent of the experimental effort switch.
      if (!customDeadline && (!light || clipped || resumed) && longStages.has(stage)) request.requestTimeoutMs = 300000;
      reservation = { level, group, lane, tokens: inputTokens + maxTokens };
      active.add(reservation);
      if (stage === 'ui') clippedAutoViews.delete(level);
      call = ++launched;
      bucket.calls++;
      if (retry > 0) bucket.retries += 1;
    } finally {
      starting = false;
    }
    const model = typeof client.model === 'string' && !isPrivate(client.model) ? client.model : undefined;
    notifyCall(options.onCallStart, { model, effort: effortFacts?.effectiveEffort ?? request.reasoningEffort });
    const start = performance.now();
    let result, error, transport, status, responseFailure;
    const observed = { tokens: null };
    try {
      try { result = await client.chat(turns, [], request); }
      catch (cause) {
        error = 'MODEL_ERROR';
        if (['timeout', 'network', 'http-error', 'bad-response', 'aborted'].includes(cause?.code)) transport = cause.code;
        if (MODEL_RESPONSE_FAILURE_CATEGORIES.includes(cause?.responseFailure)) responseFailure = cause.responseFailure;
        if (Number.isInteger(cause?.status)) status = cause.status;
      }
      const ms = Math.round(performance.now() - start);
      observed.ms = ms;
      const detail = normalizeUsageDetail(result?.usage);
      const { promptTokens, completionTokens, reasoningTokens, totalTokens } = detail;
      const sum = detail.complete ? promptTokens + completionTokens : null;
      const reported = totalTokens ?? sum;
      const credible = Number.isSafeInteger(reported) && (sum === null ||
        Number.isSafeInteger(promptTokens) && Number.isSafeInteger(completionTokens) && sum === reported);
      const tokens = credible ? reported : null;
      observed.tokens = tokens;
      bucket.ms += ms;
      bucket.tokens += tokens ?? 0;
      if (tokens === null) {
        bucket.unknown++;
        error ??= 'USAGE_UNKNOWN';
      }
      if (observedTokens() > limits.tokens) {
        stopped = 'TOKEN_LIMIT';
        error ??= 'TOKEN_LIMIT';
      }
      // Persist only the assistant's original text, using its reserved launch number.
      let output;
      if (typeof result?.content === 'string') {
        const raw = result.content;
        if (isPrivate(raw) || isPrivate(raw.replace(/\\u([0-9a-f]{4})/giu, (_, hex) => String.fromCharCode(parseInt(hex, 16))))) {
          error ??= 'PRIVATE_OUTPUT';
        } else {
          const name = `raw/${String(call).padStart(2, '0')}.txt`;
          try {
            mkdirSync(join(dir, 'raw'), { recursive: true });
            writeFileSync(join(dir, name), raw, { flag: 'wx' });
            output = name;
          } catch { error ??= 'OUTPUT_WRITE_FAILED'; }
        }
      }
      const finish = ['stop', 'length', 'content_filter', 'tool_calls'].includes(result?.finishReason) ? result.finishReason : undefined;
      record({ ...meta, event: 'call', call, model, ms, maxTokens: request.maxTokens, reasoningEffort: request.reasoningEffort, ...effortFacts,
        promptTokens, completionTokens, reasoningTokens, tokens, ...(tokens === null && totalTokens !== null && { reportedTokens: totalTokens }),
        finish, error, transport, responseFailure, status, output });
      if (error) stop(error);
      if (autoLowView && finish === 'length') clippedAutoViews.add(level);
      const content = responseText(result);
      if (!content) observed.code = 'MODEL_RESPONSE_EMPTY';
      return content;
    } catch (failure) {
      observed.code = failure?.code ?? 'RUN_FAILED';
      throw failure;
    } finally {
      active.delete(reservation);
      notifyCall(options.onCallEnd, { ...observed, status: observed.code ? 'failed' : 'completed' });
    }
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
