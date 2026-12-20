// Budgeted model client injected into the isolated AISEP server.
// It is the only outbound model transport for the A group, so every call is
// counted, capped and recorded (provider/model/reasoningEffort included).
import {sha256, nowIso} from './util.mjs';
import {estimateTokens, BudgetError} from './budget.mjs';

export function createBudgetedModelClient({router, budgetFor, events, requireEffort = 'low', logBodies = false}) {
  const client = {
    name: 'tier0-budgeted-router',
    model: router.model,
    defaultSelection: router.defaultSelection,
    calls: 0,
    attempts: [],
    async chat(messages, tools, options = {}) {
      const budget = budgetFor();
      const provider = options.provider ?? router.defaultSelection?.provider ?? null;
      const model = options.model ?? router.defaultSelection?.model ?? null;
      const reasoningEffort = options.reasoningEffort ?? router.defaultSelection?.reasoningEffort ?? null;
      // Per-segment sequence: a segment must be charged only for its own calls, not for
      // a global call index (that would over-count every stage after the first).
      const stageCall = (budget.calls ?? 0) + 1;
      const estimate = estimateTokens({messages, tools});
      budget.assertCanCall({estimate, model, provider, reasoningEffort});
      if (requireEffort && reasoningEffort !== requireEffort) {
        budget.cutOff('reasoning_effort_mismatch', {expected: requireEffort, actual: reasoningEffort, call: stageCall});
        throw new BudgetError(budget.stage, 'reasoning_effort_mismatch', {expected: requireEffort, actual: reasoningEffort});
      }
      budget.reserve({estimate, callIndex: stageCall});
      client.calls += 1;
      const index = client.calls;
      const startedAt = Date.now();
      const entry = {at: nowIso(), call: index, stageCall, stage: budget.stage, provider, model, reasoningEffort,
        messageCount: Array.isArray(messages) ? messages.length : null, toolCount: Array.isArray(tools) ? tools.length : 0,
        estimateTokens: estimate, messagesHash: sha256(JSON.stringify(messages ?? [])),
        ...(logBodies ? {request: {messages, tools}} : {})};
      events?.record('model_call_start', entry);
      try {
        const response = await router.chat(messages, tools, {...options, maxRetries: 0});
        const elapsedMs = Date.now() - startedAt;
        const settleRecord = budget.settle({usage: response?.usage, estimate, model: response?.model ?? model,
          provider: response?.provider ?? provider, reasoningEffort: response?.reasoningEffort ?? reasoningEffort,
          elapsedMs, outcome: 'ok'});
        client.attempts.push({...entry, elapsedMs, usage: response?.usage ?? null, chargedTokens: settleRecord.chargedTokens});
        events?.record('model_call_end', {...entry, elapsedMs, usage: response?.usage ?? null,
          chargedTokens: settleRecord.chargedTokens, contentHash: sha256(String(response?.content ?? ''))});
        return response;
      } catch (error) {
        const elapsedMs = Date.now() - startedAt;
        const settleRecord = budget.settle({usage: null, estimate, model, provider, reasoningEffort, elapsedMs,
          outcome: error?.code ?? 'error'});
        client.attempts.push({...entry, elapsedMs, error: {code: error?.code ?? null, message: String(error?.message ?? error)},
          chargedTokens: settleRecord.chargedTokens});
        events?.record('model_call_error', {...entry, elapsedMs, code: error?.code ?? null,
          message: String(error?.message ?? error)});
        throw error;
      }
    },
  };
  return client;
}
