// Hard budget guard for the Tier 0 experiment. Designed to stop (never extend)
// the moment a stage cap is reached: no retries, no manual budget additions.
//
// A `StageBudget` is one measured segment (A1a/A1b/A1c/A1d/A2). A `BudgetEnvelope`
// is an aggregate hard cap that spans several segments (the A1 chain: 20 calls /
// 350,000 tokens / 12 minutes). Both are enforced before every outbound model
// request and on every guarded HTTP poll, so a stage cannot spend past its own cap
// or past the chain cap.
import {nowIso} from './util.mjs';

export class BudgetError extends Error {
  constructor(stage, reason, detail = {}) {
    super(`Budget cut-off for ${stage}: ${reason}`);
    this.name = 'BudgetError';
    this.code = 'BUDGET_EXCEEDED';
    this.stage = stage;
    this.reason = reason;
    Object.assign(this, detail);
  }
}

/** Conservative token estimate for an outbound request body when no usage is known yet. */
export function estimateTokens(payload) {
  let text;
  try { text = JSON.stringify(payload); } catch { text = String(payload ?? ''); }
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3.2) + 2048;
}

export function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return {input: null, output: null, total: null, cacheHit: null, raw: null};
  const number = (...values) => {
    for (const value of values) if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    return null;
  };
  const input = number(usage.prompt_tokens, usage.input_tokens, usage.promptTokens, usage.inputTokens);
  const output = number(usage.completion_tokens, usage.output_tokens, usage.completionTokens, usage.outputTokens);
  const total = number(usage.total_tokens, usage.totalTokens) ?? (input !== null && output !== null ? input + output : null);
  const cacheHit = number(usage.prompt_cache_hit_tokens, usage.cache_hit_tokens, usage.prompt_cache_hit,
    usage.cacheReadTokens);
  return {input, output, total, cacheHit, raw: usage};
}

const finite = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const sum = (values) => values.reduce((total, value) => total + (Number.isFinite(value) ? value : 0), 0);

/**
 * Aggregate hard cap across sibling segments. Enforcement is derived from the
 * members' own ledgers, so the reported total is always the sum of what each
 * segment actually recorded (never a re-estimate).
 */
export class BudgetEnvelope {
  constructor({stage, wallMs, maxCalls = Infinity, maxTokens = Infinity, label = '', events = null}) {
    this.stage = stage;
    this.label = label || stage;
    this.wallMs = wallMs;
    this.maxCalls = maxCalls;
    this.maxTokens = maxTokens;
    this.events = events;
    this.members = [];
    this.cut = null;
    this.finishedAt = null;
  }

  attach(budget) {
    this.members.push(budget);
    return budget;
  }

  get startedAt() { return this.members.length ? Math.min(...this.members.map(member => member.startedAt)) : Date.now(); }
  get elapsedMs() { return Math.max(0, (this.finishedAt ?? Date.now()) - this.startedAt); }
  get remainingMs() { return Math.max(0, this.wallMs - this.elapsedMs); }
  get calls() { return sum(this.members.map(member => member.calls)); }
  get reservedTokens() { return sum(this.members.map(member => member.reservedTokens)); }
  get settledTokens() { return sum(this.members.map(member => member.settledTokens)); }
  get inputTokens() { return sum(this.members.map(member => member.inputTokens)); }
  get outputTokens() { return sum(this.members.map(member => member.outputTokens)); }
  get cacheHitTokens() { return sum(this.members.map(member => member.cacheHitTokens)); }
  get httpCalls() { return sum(this.members.map(member => member.httpCalls)); }
  get exhausted() { return this.cut !== null; }

  finish() {
    if (this.finishedAt === null) this.finishedAt = Date.now();
    return this.summary();
  }

  cutOff(reason, detail = {}) {
    if (this.cut) return this.cut;
    this.cut = {at: nowIso(), stage: this.stage, reason, detail, elapsedMs: this.elapsedMs, calls: this.calls,
      settledTokens: this.settledTokens, members: this.members.map(member => member.stage)};
    this.events?.record('budget_cutoff', this.cut);
    return this.cut;
  }

  assertCanCall({estimate = 0} = {}) {
    if (this.cut) throw new BudgetError(this.stage, this.cut.reason, {cut: this.cut});
    if (this.elapsedMs > this.wallMs) {
      const cut = this.cutOff('wall_clock_limit', {limitMs: this.wallMs});
      throw new BudgetError(this.stage, 'wall_clock_limit', {cut});
    }
    if (this.calls + 1 > this.maxCalls) {
      const cut = this.cutOff('call_limit', {maxCalls: this.maxCalls});
      throw new BudgetError(this.stage, 'call_limit', {cut});
    }
    if (this.settledTokens + this.reservedTokens + estimate > this.maxTokens) {
      const cut = this.cutOff('token_limit', {maxTokens: this.maxTokens, settledTokens: this.settledTokens,
        reservedTokens: this.reservedTokens, estimate});
      throw new BudgetError(this.stage, 'token_limit', {cut});
    }
    return true;
  }

  summary() {
    return {
      stage: this.stage,
      label: this.label,
      wallMs: this.wallMs,
      wallLimitMs: this.wallMs,
      maxCalls: finite(this.maxCalls),
      maxTokens: finite(this.maxTokens),
      members: this.members.map(member => member.stage),
      startedAt: new Date(this.startedAt).toISOString(),
      finishedAt: this.finishedAt === null ? null : new Date(this.finishedAt).toISOString(),
      elapsedMs: this.elapsedMs,
      calls: this.calls,
      httpCalls: this.httpCalls,
      settledTokens: this.settledTokens,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      cacheHitTokens: this.cacheHitTokens,
      models: [...new Set(this.members.flatMap(member => [...member.models]))],
      reasoningEfforts: [...new Set(this.members.flatMap(member => [...member.reasoningEfforts]))],
      cut: this.cut,
      segments: this.members.map(member => member.summary()),
    };
  }
}

export class StageBudget {
  constructor({stage, wallMs, maxCalls = Infinity, maxTokens = Infinity, label = '', events = null, envelope = null}) {
    this.stage = stage;
    this.label = label || stage;
    this.wallMs = wallMs;
    this.maxCalls = maxCalls;
    this.maxTokens = maxTokens;
    this.events = events;
    this.envelope = envelope ?? null;
    this.envelope?.attach(this);
    this.startedAt = Date.now();
    this.finishedAt = null;
    this.calls = 0;
    this.httpCalls = 0;
    this.harnessSessions = 0;
    this.reservedTokens = 0;
    this.settledTokens = 0;
    this.inputTokens = 0;
    this.outputTokens = 0;
    this.cacheHitTokens = 0;
    this.usageReported = 0;
    this.models = new Set();
    this.reasoningEfforts = new Set();
    this.status = 'running';
    this.cut = null;
    this.records = [];
  }

  get elapsedMs() { return (this.finishedAt ?? Date.now()) - this.startedAt; }
  get remainingMs() { return Math.max(0, this.wallMs - this.elapsedMs); }
  get exhausted() { return this.cut !== null; }
  /** Exact number of model calls this segment settled (external harness usage excluded). */
  get modelCalls() { return this.records.filter(record => record.outcome !== 'external').length; }

  finish(status = null) {
    if (status) this.status = status;
    if (this.finishedAt === null) this.finishedAt = Date.now();
    if (this.status === 'running') this.status = this.cut ? 'cut' : 'completed';
    return this.summary();
  }

  cutOff(reason, detail = {}) {
    if (this.cut) return this.cut;
    this.cut = {at: nowIso(), stage: this.stage, reason, detail, elapsedMs: this.elapsedMs, calls: this.calls,
      settledTokens: this.settledTokens};
    this.status = 'cut';
    this.events?.record('budget_cutoff', this.cut);
    return this.cut;
  }

  /** Wall-clock guard for non-model work (HTTP polling inside a stage). */
  assertCanContinue({what = 'stage'} = {}) {
    if (this.cut) throw new BudgetError(this.stage, this.cut.reason, {cut: this.cut});
    if (this.elapsedMs > this.wallMs) {
      const cut = this.cutOff('wall_clock_limit', {limitMs: this.wallMs, what});
      throw new BudgetError(this.stage, 'wall_clock_limit', {cut});
    }
    const envelope = this.envelope;
    if (envelope) {
      if (envelope.cut) throw new BudgetError(envelope.stage, envelope.cut.reason, {cut: envelope.cut});
      if (envelope.elapsedMs > envelope.wallMs) {
        const cut = envelope.cutOff('wall_clock_limit', {limitMs: envelope.wallMs, what});
        this.status = 'cut';
        throw new BudgetError(envelope.stage, 'wall_clock_limit', {cut});
      }
    }
    return true;
  }

  /** Must be called immediately before every outbound model request. */
  assertCanCall({estimate = 0, model = null, provider = null, reasoningEffort = null} = {}) {
    if (this.cut) throw new BudgetError(this.stage, this.cut.reason, {cut: this.cut});
    if (Date.now() - this.startedAt > this.wallMs) {
      const cut = this.cutOff('wall_clock_limit', {limitMs: this.wallMs});
      throw new BudgetError(this.stage, 'wall_clock_limit', {cut});
    }
    if (this.calls + 1 > this.maxCalls) {
      const cut = this.cutOff('call_limit', {maxCalls: this.maxCalls});
      throw new BudgetError(this.stage, 'call_limit', {cut});
    }
    if (this.settledTokens + this.reservedTokens + estimate > this.maxTokens) {
      const cut = this.cutOff('token_limit', {maxTokens: this.maxTokens, settledTokens: this.settledTokens,
        reservedTokens: this.reservedTokens, estimate});
      throw new BudgetError(this.stage, 'token_limit', {cut});
    }
    try {
      this.envelope?.assertCanCall({estimate});
    } catch (error) {
      // A chain-level cut stops every remaining segment; mark this one cut as well.
      if (error instanceof BudgetError) this.status = 'cut';
      throw error;
    }
    return true;
  }

  reserve({estimate, callIndex}) {
    this.reservedTokens += estimate;
    this.calls = Math.max(this.calls, callIndex);
  }

  noteHttp({method = 'GET', pathname = null, status = null, elapsedMs = null, action = null} = {}) {
    this.httpCalls += 1;
    return {at: nowIso(), stage: this.stage, method, pathname, status, elapsedMs, action};
  }

  noteHarnessSession({detail = null} = {}) {
    this.harnessSessions += 1;
    return {at: nowIso(), stage: this.stage, detail};
  }

  settle({usage, estimate = 0, model = null, provider = null, reasoningEffort = null, elapsedMs = null, outcome = 'ok'}) {
    this.reservedTokens = Math.max(0, this.reservedTokens - estimate);
    const normalized = normalizeUsage(usage);
    if (model) this.models.add(model);
    if (reasoningEffort) this.reasoningEfforts.add(reasoningEffort);
    let charged = normalized.total;
    if (charged === null) {
      // Transparent fallback: keep a reservation-based charge so the ledger is conservative.
      charged = Math.max(0, estimate);
    } else {
      this.usageReported += 1;
      this.inputTokens += normalized.input ?? 0;
      this.outputTokens += normalized.output ?? 0;
      this.cacheHitTokens += normalized.cacheHit ?? 0;
    }
    this.settledTokens += charged;
    const record = {at: nowIso(), call: this.calls, model, provider, reasoningEffort, outcome, elapsedMs,
      usage: normalized.total === null ? null : {input: normalized.input, output: normalized.output, total: normalized.total,
        cacheHit: normalized.cacheHit}, chargedTokens: charged, estimate};
    this.records.push(record);
    return record;
  }

  noteExternalUsage({usage, source}) {
    const normalized = normalizeUsage(usage);
    if (normalized.total === null) return null;
    this.usageReported += 1;
    this.inputTokens += normalized.input ?? 0;
    this.outputTokens += normalized.output ?? 0;
    this.cacheHitTokens += normalized.cacheHit ?? 0;
    this.settledTokens += normalized.total;
    if (source?.model) this.models.add(source.model);
    if (source?.reasoningEffort) this.reasoningEfforts.add(source.reasoningEffort);
    const record = {at: nowIso(), model: source?.model ?? null, provider: source?.provider ?? null,
      reasoningEffort: source?.reasoningEffort ?? null, outcome: 'external', usage: {input: normalized.input,
        output: normalized.output, total: normalized.total, cacheHit: normalized.cacheHit}, chargedTokens: normalized.total};
    this.records.push(record);
    return record;
  }

  summary() {
    return {
      stage: this.stage,
      label: this.label,
      status: this.status,
      wallMs: this.wallMs,
      wallLimitMs: this.wallMs,
      maxCalls: finite(this.maxCalls),
      maxTokens: finite(this.maxTokens),
      startedAt: new Date(this.startedAt).toISOString(),
      finishedAt: this.finishedAt === null ? null : new Date(this.finishedAt).toISOString(),
      elapsedMs: this.elapsedMs,
      calls: this.calls,
      modelCalls: this.modelCalls,
      httpCalls: this.httpCalls,
      harnessSessions: this.harnessSessions,
      settledTokens: this.settledTokens,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      cacheHitTokens: this.cacheHitTokens,
      usageReported: this.usageReported,
      models: [...this.models],
      reasoningEfforts: [...this.reasoningEfforts],
      cut: this.cut,
    };
  }
}
