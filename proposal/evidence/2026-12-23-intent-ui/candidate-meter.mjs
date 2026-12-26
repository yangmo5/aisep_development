import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { knownCount, requestProfile, sha256, writeJson } from './candidate-evidence.mjs';

const positive = number => knownCount(number) && number > 0;
const problem = code => Object.assign(new Error(code), { code });

export function requestSpec(input) {
  const turns = [{ role: 'system', content: input.instruction }, { role: 'user', content: JSON.stringify(input.data) }];
  const options = { maxTokens: requestProfile.maxTokens, reasoningEffort: requestProfile.effort,
    ...(input.stage !== 'productDraft' && { responseFormat: 'json_object' }) };
  // Use the same conservative input allowance as the product meter. Preserve
  // the fixed completion limit or decline admission before a provider call.
  const reservation = Buffer.byteLength(JSON.stringify(turns)) + 256 + options.maxTokens;
  return { turns, options, reservation, fingerprint: sha256(JSON.stringify([turns, options])) };
}

export function batchBudget(maxCalls, maxTokens) {
  if (!positive(maxCalls) || !positive(maxTokens)) throw new Error('Explicit positive integer request and token caps are required');
  let calls = 0;
  let knownTokens = 0;
  let unknown = 0;
  let stopped;
  const sent = new Set();
  return {
    stop(code) { stopped ??= code; return problem(stopped); },
    admit({ fingerprint, reservation }) {
      if (stopped) throw problem(stopped);
      if (sent.has(fingerprint)) throw this.stop('DUPLICATE_REQUEST');
      if (calls >= maxCalls) throw this.stop('CALL_LIMIT');
      if (reservation > maxTokens - knownTokens) throw this.stop('TOKEN_LIMIT');
      sent.add(fingerprint);
      calls++;
    },
    settle(tokens, reservation) {
      if (knownCount(tokens)) {
        knownTokens += tokens;
        if (knownTokens > maxTokens || tokens > reservation) return this.stop('TOKEN_RESERVATION_EXCEEDED');
      } else {
        unknown++;
        return this.stop('USAGE_UNKNOWN');
      }
    },
    summary() { return { maxCalls, maxTokens, calls, knownTokens, unknown, tokens: unknown ? null : knownTokens, stopped }; },
  };
}

export function caseMeter({ dir, id, budget, runtime }) {
  const meter = runtime.createMeter(dir);
  const request = meter.forLevel(id);
  let stopped;
  function fail(call, meta, error) {
    stopped = error.code;
    writeJson(join(dir, `meter-stop-${call}.json`), { ...meta, event: 'stop', stop: stopped });
    throw error;
  }
  return {
    async send(input) {
      const spec = requestSpec(input);
      const before = meter.summary();
      const call = before.calls + 1;
      const meta = { level: id, stage: input.stage, retry: input.retry, inputSha256: sha256(JSON.stringify(input)) };
      try {
        if (before.knownTokens + spec.reservation > before.limits.tokens) throw budget.stop('REQUEST_LIMIT_CHANGED');
        budget.admit(spec);
      } catch (error) {
        fail(call, meta, error);
      }
      // The original meter owns usage.jsonl and raw responses. The reservation
      // records possible spend if the process exits before it writes a call row.
      writeJson(join(dir, `launch-${call}.json`), { ...meta, event: 'start', call });
      try {
        return await request(input.stage, input.instruction, input.data, input.retry, { effort: requestProfile.effort });
      } finally {
        const after = meter.summary();
        const tokens = after.complete && after.calls === call ? after.knownTokens - before.knownTokens : null;
        if (after.stopped) budget.stop(after.stopped);
        const error = budget.settle(tokens, spec.reservation);
        if (error && !after.stopped) fail(call, meta, error);
      }
    },
    summary() { const total = meter.summary(); return { ...total, stopped: total.stopped ?? stopped }; },
  };
}

export function reservePhase(dir, phase, source, caps) {
  mkdirSync(dir, { recursive: true });
  writeJson(join(dir, `${phase}-started.json`), { ...source, ...caps, startedAt: new Date().toISOString() });
}
