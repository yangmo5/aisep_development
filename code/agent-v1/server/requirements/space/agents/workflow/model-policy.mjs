import {MAX_REQUEST_TIMEOUT_MS, normalizeUsageDetail} from '../../../../model.mjs';
import {jsonClone, plainWorkflowObject as plain, workflowError} from './contracts.mjs';

export const WORKFLOW_TRANSPORT_DEFAULTS = Object.freeze({
  maxCalls: 12, timeoutMs: 600_000, maxPacketChars: 160_000, maxRequestChars: 240_000,
  maxResponseChars: 160_000, maxReasoningChars: 160_000, maxTokens: 65_536,
});

export function workflowLimits(limits) {
  if (!plain(limits) || Object.keys(limits).some(key => key !== 'maxTotalTokens' && !Object.hasOwn(WORKFLOW_TRANSPORT_DEFAULTS, key))) {
    throw workflowError('WORKFLOW_LIMITS_INVALID', 'Use supported explicit workflow transport limits.');
  }
  const config = {...WORKFLOW_TRANSPORT_DEFAULTS, ...limits};
  if (!Object.values(config).every(value => Number.isSafeInteger(value) && value > 0) || config.timeoutMs > 2_147_483_647) {
    throw workflowError('WORKFLOW_LIMITS_INVALID', 'Workflow transport limits must be positive supported integers.');
  }
  return config;
}

const longOutputRoles = new Set(['analysis', 'analysis.audit', 'review', 'modeling', 'modeling.declarations',
  'modeling.declarations.repair', 'native-feedback', 'coordinator', 'extractor', 'domain.schema', 'domain.unit',
  'property.unit', 'semantic.auditor']);
export const isFlashHigh = selection => selection.provider === 'deepseek-official'
  && selection.model === 'deepseek-flash' && selection.reasoningEffort === 'high';

// Keep configured ceilings distinct from inherited defaults, even when their numbers match.
// The provider default is represented by an absent option all the way to the HTTP serializer.
export function outputOptions(role, selection, configured, requested, fallback = configured ?? WORKFLOW_TRANSPORT_DEFAULTS.maxTokens) {
  if (requested != null && (!Number.isSafeInteger(requested) || requested <= 0)) {
    throw workflowError('WORKFLOW_PACKET_INVALID', 'Specify a positive integer completion allowance.');
  }
  if (isFlashHigh(selection) && (longOutputRoles.has(role) || role.startsWith('modeling.unit.'))) {
    if (configured == null) return requested == null ? {} : {maxTokens: requested};
    return {maxTokens: Math.min(configured, requested ?? configured)};
  }
  return {maxTokens: Math.min(configured ?? WORKFLOW_TRANSPORT_DEFAULTS.maxTokens, requested ?? fallback)};
}

export function checkCancellation(signal) {
  if (signal?.aborted) throw workflowError('WORKFLOW_ABORTED', 'The requirements workflow was cancelled.');
}

export function requestTimeout(requested, deadline) {
  if (requested !== undefined && (!Number.isSafeInteger(requested) || requested <= 0)) {
    throw workflowError('WORKFLOW_PACKET_INVALID', 'Specify a positive integer request timeout.');
  }
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw workflowError('WORKFLOW_DEADLINE_EXCEEDED', 'The shared workflow deadline has elapsed.');
  return Math.min(MAX_REQUEST_TIMEOUT_MS, requested ?? remaining, remaining);
}

const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export function numericUsage(value, depth = 0) {
  if (!plain(value) || depth > 12) return null;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (numeric(item)) return [[key, item]];
    const nested = numericUsage(item, depth + 1);
    return nested && Object.keys(nested).length ? [[key, nested]] : [];
  }));
}

const tokenFields = ['promptTokens', 'completionTokens', 'totalTokens', 'cachedTokens', 'reasoningTokens'];
export function callUsage(raw, retained) {
  const detail = normalizeUsageDetail(raw);
  const usage = Object.fromEntries(tokenFields.map(key => [key, numeric(retained?.[key]) ? retained[key] : detail[key]]));
  if (usage.totalTokens === null && usage.promptTokens !== null && usage.completionTokens !== null) {
    usage.totalTokens = usage.promptTokens + usage.completionTokens;
  }
  return usage;
}

// A preflight estimate, never a wire parameter or a measured total. Reserve the serialized
// UTF-8 input plus the full completion allowance. Cached and reasoning tokens are subsets.
function estimate({messages, tools = [], options}) {
  const completion = Number.isSafeInteger(options.maxTokens) && options.maxTokens > 0
    ? options.maxTokens : WORKFLOW_TRANSPORT_DEFAULTS.maxTokens;
  return Buffer.byteLength(JSON.stringify({messages, tools})) + completion;
}

// Validate one persisted call at a time. Reopening a long run needs its ledger, not a
// second serialized copy of all earlier messages and answers in a single JSON value.
export function retainedCalls(records) {
  const code = 'WORKFLOW_EVIDENCE_INVALID';
  if (!Array.isArray(records)) throw workflowError(code, 'Supply a list of prior calls.');
  return Array.from(records, record => {
    const row = jsonClone(record, code, 10_000_000);
    if (!plain(row)) throw workflowError(code, 'Each retained call requires a record.');
    const {id, role, startedAt, modelStarted, rawUsage, request} = row;
    const usage = callUsage(rawUsage, row.usage);
    const tokenReservation = numeric(row.tokenReservation) ? row.tokenReservation
      : usage.totalTokens === null && request?.options ? estimate(request) : null;
    return {id, role, startedAt, modelStarted, usage, tokenReservation};
  });
}

export function createUsageMeter(maxTotalTokens, prior) {
  const usage = {...callUsage(null), knownCalls: 0, unknownCalls: 0};
  let outstanding = 0, unreported = 0;
  const remaining = () => maxTotalTokens - (usage.totalTokens ?? 0) - outstanding - unreported;
  function charge(record, reservation) {
    const values = record.usage;
    for (const key of tokenFields) {
      if (numeric(values[key])) usage[key] = (usage[key] ?? 0) + values[key];
    }
    if (numeric(values.totalTokens)) usage.knownCalls++;
    else {
      usage.unknownCalls++;
      // A missing receipt must not silently restore capacity on retry or restart.
      if (maxTotalTokens != null) unreported += reservation ?? maxTotalTokens;
    }
  }
  for (const record of prior) if (record.modelStarted !== false) charge(record, record.tokenReservation);
  function preflight(requests) {
    if (maxTotalTokens == null) return null;
    const tokens = requests.reduce((total, request) => total + estimate(request), 0);
    if (tokens > remaining()) throw workflowError('WORKFLOW_TOKEN_BUDGET_EXCEEDED',
      'The remaining workflow token allowance cannot cover the estimated input and completion.',
      [{code: 'WORKFLOW_TOKEN_BUDGET_EXCEEDED', estimatedTokens: tokens, remainingTokens: Math.max(0, remaining())}]);
    return tokens;
  }
  return {
    preflight,
    reserve(request) {
      const tokens = preflight([request]);
      if (tokens == null) return null;
      outstanding += tokens;
      return tokens;
    },
    settle(record, reservation) {
      if (reservation !== null) {
        outstanding -= reservation;
        record.tokenReservation = reservation;
      }
      if (record.modelStarted !== false) charge(record, reservation);
      if (maxTotalTokens != null && usage.totalTokens > maxTotalTokens) {
        return workflowError('WORKFLOW_TOKEN_BUDGET_EXCEEDED', 'Reported usage exceeded the shared workflow token allowance.');
      }
    },
    snapshot: () => ({usage: {...usage}, ...(maxTotalTokens == null ? {} : {maxTotalTokens,
      remainingTokens: Math.max(0, remaining()), reservedTokens: outstanding, unreportedTokens: unreported})}),
  };
}
