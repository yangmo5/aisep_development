export const LANES = Object.freeze([
  'lane-0-qa',
  'lane-1-presentation',
  'lane-2-clarify',
  'lane-3-local-rule',
  'lane-4-structural',
]);

export const AGENTS = Object.freeze([
  'coordinator',
  'product-analyst',
  'contract-author',
  'expectation-verifier',
  'preservation-guard',
  'ui-builder',
  'visual-critic',
]);

export const KINDS = Object.freeze([
  'route',
  'scope-freeze',
  'analysis',
  'clarify',
  'draft',
  'verify',
  'counterexample',
  'peer-fix',
  'preserve',
  'ui',
  'escalation',
  'answer',
]);

export const EDGE_TYPES = Object.freeze([
  'artifact',
  'gate',
  'guard',
  'ambiguity',
  'replan',
  'dependency',
]);

const VALID_SHAPES = new Set(['direct', 'single-hop', 'clarify-gate', 'plan-gate', 'dynamic-dag']);
const VALID_TOPOLOGIES = new Set(['direct', 'focused', 'boost_goal', 'teamwork']);
const VALID_STRATEGIES = new Set(['grill-me', 'plan', 'boost']);
const STATUSES = new Set(['running', 'completed', 'failed', 'blocked', 'superseded', 'reused', 'clarifying', 'escalated', 'healed']);

function cleanText(value, limit = 240) {
  if (typeof value !== 'string') return '';
  const trimmed = value.replace(/\s+/gu, ' ').trim();
  return [...trimmed].length > limit ? [...trimmed].slice(0, limit).join('') : trimmed;
}

function cleanRefs(refs) {
  if (!Array.isArray(refs)) return [];
  return [...new Set(refs.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim()).slice(0, 16))];
}

function cleanArtifacts(artifacts) {
  if (!Array.isArray(artifacts)) return [];
  return [...new Set(artifacts
    .filter(item => typeof item === 'string' && item.trim())
    .map(item => cleanText(item.trim(), 120))
    .filter(Boolean))].slice(0, 16);
}

function cleanValue(value) {
  if (value === undefined) return null;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return cleanText(value, 160);
  try {
    return cleanText(JSON.stringify(value), 200);
  } catch {
    return null;
  }
}

function cleanMismatch(mismatch) {
  if (!mismatch || typeof mismatch !== 'object' || Array.isArray(mismatch)) return null;
  const ruleRef = typeof mismatch.ruleRef === 'string' && mismatch.ruleRef.trim() ? mismatch.ruleRef.trim() : null;
  return {
    expected: cleanValue(mismatch.expected),
    actual: cleanValue(mismatch.actual),
    ruleRef,
  };
}

function cleanStrategyDecision(decision) {
  if (!decision || typeof decision !== 'object' || Array.isArray(decision)) return null;
  const shape = typeof decision.shape === 'string' && VALID_SHAPES.has(decision.shape) ? decision.shape : null;
  const topology = typeof decision.topology === 'string' && VALID_TOPOLOGIES.has(decision.topology) ? decision.topology : null;
  const activeStrategies = Array.isArray(decision.activeStrategies)
    ? [...new Set(decision.activeStrategies.filter(item => typeof item === 'string' && VALID_STRATEGIES.has(item)))]
    : [];
  const reasons = Array.isArray(decision.reasons)
    ? [...new Set(decision.reasons.map(item => cleanText(item, 160)).filter(Boolean))].slice(0, 8)
    : [];
  if (!shape && !topology && !activeStrategies.length && !reasons.length) return null;
  const source = ['model', 'heuristic', 'kernel'].includes(decision.source) ? decision.source : undefined;
  const semanticRoute = ['direct', 'clarify', 'plan', 'rule', 'structure'].includes(decision.semanticRoute) ? decision.semanticRoute : undefined;
  const previousShape = VALID_SHAPES.has(decision.previousShape) ? decision.previousShape : undefined;
  return { shape, ...(topology && { topology }), ...(source && { source }), ...(semanticRoute && { semanticRoute }), ...(previousShape && { previousShape }), activeStrategies, reasons };
}

function cleanEdgeType(edgeType) {
  return typeof edgeType === 'string' && EDGE_TYPES.includes(edgeType) ? edgeType : null;
}

function validLane(lane) {
  return LANES.includes(lane) ? lane : 'lane-4-structural';
}

function validAgent(agent) {
  return AGENTS.includes(agent) ? agent : 'coordinator';
}

function validKind(kind) {
  return KINDS.includes(kind) ? kind : 'route';
}

function validStatus(status) {
  return STATUSES.has(status) ? status : 'completed';
}

export function classifyLane({ initial, localRuleEdit = false, escalated = false } = {}) {
  if (initial?.reply && !initial?.contract) return 'lane-0-qa';
  if (initial?.presentationOnly) return 'lane-1-presentation';
  if (!initial?.contract && !initial?.presentationOnly) return 'lane-2-clarify';
  if (localRuleEdit && !escalated) return 'lane-3-local-rule';
  return 'lane-4-structural';
}

// Append-only structured coordination ledger. Never logs raw model reasoning/CoT.
export function createCoordLedger({ onEvent } = {}) {
  const entries = [];
  function emit(entry) {
    if (typeof onEvent !== 'function') return;
    try { onEvent(structuredClone(entry)); } catch { /* Observer failures never abort generation. */ }
  }

  function makeEntry({
    lane, agent, kind, status = 'completed', refs = [],
    startedAt = new Date().toISOString(), finishedAt = null, durationMs = null,
    tokens = null, summary = '', escalatedFrom = null, mismatch = null,
    strategyDecision = null, edgeType = null, replanInserted, reusedArtifacts = [],
  }) {
    const seq = entries.length + 1;
    const safeLane = validLane(lane);
    const safeAgent = validAgent(agent);
    const safeKind = validKind(kind);
    const safeFrom = LANES.includes(escalatedFrom) ? escalatedFrom : null;
    const isReplanKind = safeKind === 'peer-fix' || safeKind === 'escalation';
    const computedMs = Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs)
      : finishedAt ? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)) : null;
    return {
      seq,
      lane: safeLane,
      agent: safeAgent,
      kind: safeKind,
      status: validStatus(status),
      refs: cleanRefs(refs),
      startedAt,
      finishedAt,
      durationMs: computedMs,
      tokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null,
      summary: cleanText(summary),
      escalatedFrom: safeFrom,
      mismatch: cleanMismatch(mismatch),
      strategyDecision: cleanStrategyDecision(strategyDecision),
      edgeType: cleanEdgeType(edgeType) ?? (isReplanKind ? 'replan' : null),
      replanInserted: replanInserted !== undefined ? Boolean(replanInserted) : isReplanKind,
      reusedArtifacts: cleanArtifacts(reusedArtifacts),
    };
  }

  function record(spec) {
    const nowIso = new Date().toISOString();
    const entry = makeEntry({
      ...spec,
      startedAt: spec.startedAt ?? nowIso,
      finishedAt: spec.finishedAt ?? nowIso,
    });
    entries.push(entry);
    emit(entry);
    return structuredClone(entry);
  }

  function begin(spec) {
    const startedAt = spec.startedAt ?? new Date().toISOString();
    const entry = makeEntry({ ...spec, status: 'running', startedAt, finishedAt: null, durationMs: null });
    entries.push(entry);
    emit(entry);
    let closed = false;
    let seenTokens = false;
    let unknownTokens = false;
    let sumTokens = 0;
    let sumMs = 0;
    let seenMs = false;
    return {
      seq: entry.seq,
      addUsage({ tokens, ms, durationMs } = {}) {
        if (tokens === null) {
          unknownTokens = true;
        } else if (Number.isSafeInteger(tokens) && tokens >= 0) {
          seenTokens = true;
          sumTokens += tokens;
        }
        const elapsed = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : (Number.isFinite(ms) && ms >= 0 ? ms : undefined);
        if (elapsed !== undefined) {
          seenMs = true;
          sumMs += Math.round(elapsed);
        }
      },
      finish({
        status = 'completed', tokens, durationMs, summary, refs, mismatch, lane, escalatedFrom,
        strategyDecision, edgeType, replanInserted, reusedArtifacts,
      } = {}) {
        if (closed) return structuredClone(entry);
        closed = true;
        const finishedAt = new Date().toISOString();
        entry.status = validStatus(status);
        entry.finishedAt = finishedAt;
        if (Number.isFinite(durationMs) && durationMs >= 0) entry.durationMs = Math.round(durationMs);
        else if (seenMs) entry.durationMs = sumMs;
        else entry.durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(entry.startedAt));
        if (Number.isSafeInteger(tokens) && tokens >= 0) entry.tokens = tokens;
        else if (seenTokens && !unknownTokens) entry.tokens = sumTokens;
        if (summary !== undefined) entry.summary = cleanText(summary);
        if (refs !== undefined) entry.refs = cleanRefs([...entry.refs, ...refs]);
        if (mismatch !== undefined) entry.mismatch = cleanMismatch(mismatch);
        if (lane && LANES.includes(lane)) entry.lane = lane;
        if (escalatedFrom && LANES.includes(escalatedFrom)) entry.escalatedFrom = escalatedFrom;
        if (strategyDecision !== undefined) entry.strategyDecision = cleanStrategyDecision(strategyDecision);
        if (edgeType !== undefined) entry.edgeType = cleanEdgeType(edgeType);
        if (replanInserted !== undefined) entry.replanInserted = Boolean(replanInserted);
        if (reusedArtifacts !== undefined) entry.reusedArtifacts = cleanArtifacts([...entry.reusedArtifacts, ...reusedArtifacts]);
        emit(entry);
        return structuredClone(entry);
      },
    };
  }

  function snapshot() {
    return structuredClone(entries);
  }

  function latestLane() {
    return entries.at(-1)?.lane ?? null;
  }

  function formatRefs(seqs) {
    const wanted = new Set(seqs);
    return entries
      .filter(entry => wanted.has(entry.seq))
      .map(entry => {
        const parts = [`#${entry.seq}`, `[${entry.agent}:${entry.kind}]`];
        if (entry.mismatch?.ruleRef) parts.push(`rule=${entry.mismatch.ruleRef}`);
        if (entry.mismatch?.expected != null) parts.push(`expected=${entry.mismatch.expected}`);
        if (entry.mismatch?.actual != null) parts.push(`actual=${entry.mismatch.actual}`);
        if (entry.summary) parts.push(entry.summary);
        return parts.join(' ');
      })
      .join('\n');
  }

  return { record, begin, snapshot, latestLane, formatRefs };
}
