// Zero-dependency, domain-agnostic 5-bucket context window metering and compaction.

export const CONTEXT_BUCKET_META = Object.freeze([
  Object.freeze({ id: 'system', labelZh: '系统规范与指令', labelEn: 'System & Instructions', color: '#64748b' }),
  Object.freeze({ id: 'contract', labelZh: '业务契约 (RDL-K)', labelEn: 'Business Contract', color: '#2563eb' }),
  Object.freeze({ id: 'history', labelZh: '对话历史与原话', labelEn: 'Conversation History', color: '#0d9488' }),
  Object.freeze({ id: 'knowledge', labelZh: '知识与元素引用', labelEn: 'Knowledge & References', color: '#d97706' }),
  Object.freeze({ id: 'reasoning', labelZh: '推理与输出', labelEn: 'Reasoning & Output', color: '#7c3aed' }),
]);

const DEFAULT_SYSTEM_OVERHEAD_TOKENS = 3200;
const KNOWLEDGE_ITEM_TOKENS = 180;
const COMPACTED_TURN_BASE_TOKENS = 36;
const CJK_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/gu;

function safeStringify(value) {
  const seen = new WeakSet();
  try {
    return JSON.stringify(value, (_key, item) => {
      if (typeof item === 'bigint') return item.toString();
      if (item && typeof item === 'object') {
        if (seen.has(item)) return '[circular]';
        seen.add(item);
      }
      return item;
    }) || '';
  } catch {
    return String(value);
  }
}

function isFiniteNonNeg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function firstFiniteNonNeg(...values) {
  for (const value of values) {
    if (isFiniteNonNeg(value)) return value;
  }
  return null;
}

/**
 * Robust token estimate for mixed CJK/ASCII text and JSON payloads.
 * CJK/fullwidth chars: ~1.5 chars/token; other non-ASCII: ~2 chars/token; ASCII: ~4 chars/token.
 */
export function estimateTokens(value) {
  if (value === null || value === undefined) return 0;
  const text = typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : safeStringify(value);
  if (!text) return 0;

  const cjkMatches = text.match(CJK_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  let asciiCount = 0;
  let otherCount = 0;

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) asciiCount += 1;
    else otherCount += 1;
  }
  otherCount = Math.max(0, otherCount - cjkCount);

  const estimate = (cjkCount / 1.5) + (otherCount / 2) + (asciiCount / 4);
  return Math.max(1, Math.ceil(estimate));
}

function extractTurnVisiblePayload(turn) {
  if (!turn || typeof turn !== 'object') return turn;
  const copy = {};
  for (const [key, val] of Object.entries(turn)) {
    if (key === 'result' && val && typeof val === 'object' && !Array.isArray(val)) {
      const resultCopy = {};
      for (const [rKey, rVal] of Object.entries(val)) {
        if (rKey === 'thinking' || rKey === 'reasoningContent') continue;
        resultCopy[rKey] = rVal;
      }
      copy.result = resultCopy;
    } else if (key !== 'thinking' && key !== 'reasoningContent') {
      copy[key] = val;
    }
  }
  return copy;
}

function extractTurnThinkingText(turn) {
  if (!turn || typeof turn !== 'object') return '';
  const chunks = [];
  if (typeof turn.reasoningContent === 'string' && turn.reasoningContent) chunks.push(turn.reasoningContent);
  if (turn.thinking && typeof turn.thinking === 'object') {
    if (typeof turn.thinking.text === 'string' && turn.thinking.text) chunks.push(turn.thinking.text);
    else if (typeof turn.thinking.summary === 'string' && turn.thinking.summary) chunks.push(turn.thinking.summary);
  }
  const result = turn.result;
  if (result && typeof result === 'object') {
    if (typeof result.reasoningContent === 'string' && result.reasoningContent) chunks.push(result.reasoningContent);
    if (result.thinking && typeof result.thinking === 'object') {
      if (typeof result.thinking.text === 'string' && result.thinking.text) chunks.push(result.thinking.text);
      else if (typeof result.thinking.summary === 'string' && result.thinking.summary) chunks.push(result.thinking.summary);
    }
  }
  return chunks.join('\n');
}

function inspectUsageMetrics(runs) {
  let hasMeasured = false;
  let cachedTokens = 0;
  let reasoningTokens = 0;
  let completionTokens = 0;

  if (!Array.isArray(runs)) {
    return { hasMeasured, cachedTokens, reasoningTokens, completionTokens };
  }

  const readUsageObject = (usage) => {
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return false;
    const prompt = firstFiniteNonNeg(usage.prompt_tokens, usage.input_tokens, usage.promptTokens);
    const completion = firstFiniteNonNeg(usage.completion_tokens, usage.output_tokens, usage.completionTokens);
    const total = firstFiniteNonNeg(usage.total_tokens, usage.totalTokens);
    const cached = firstFiniteNonNeg(
      usage.cached_tokens,
      usage.cachedTokens,
      usage.prompt_cache_hit_tokens,
      usage.prompt_tokens_details?.cached_tokens,
      usage.input_tokens_details?.cached_tokens,
    );
    const reasoning = firstFiniteNonNeg(
      usage.reasoning_tokens,
      usage.reasoningTokens,
      usage.completion_tokens_details?.reasoning_tokens,
      usage.output_tokens_details?.reasoning_tokens,
    );
    const found = prompt !== null || completion !== null || total !== null || cached !== null || reasoning !== null;
    if (found) hasMeasured = true;
    if (cached !== null) cachedTokens += cached;
    if (reasoning !== null) reasoningTokens += reasoning;
    if (completion !== null) completionTokens += completion;
    return found;
  };

  for (const run of runs) {
    if (!run || typeof run !== 'object') continue;
    const runUsageFound = readUsageObject(run.usage);
    let runTopLevelFound = runUsageFound;
    if (isFiniteNonNeg(run.cachedTokens)) {
      hasMeasured = true;
      runTopLevelFound = true;
      cachedTokens += run.cachedTokens;
    }
    if (isFiniteNonNeg(run.reasoningTokens)) {
      hasMeasured = true;
      runTopLevelFound = true;
      reasoningTokens += run.reasoningTokens;
    }
    if (isFiniteNonNeg(run.completionTokens)) {
      hasMeasured = true;
      runTopLevelFound = true;
      completionTokens += run.completionTokens;
    }
    if (isFiniteNonNeg(run.tokens)) {
      hasMeasured = true;
    }
    if (!runTopLevelFound && Array.isArray(run.nodes)) {
      for (const node of run.nodes) {
        if (!node || typeof node !== 'object') continue;
        readUsageObject(node.usage);
        if (isFiniteNonNeg(node.cachedTokens)) {
          hasMeasured = true;
          cachedTokens += node.cachedTokens;
        }
        if (isFiniteNonNeg(node.reasoningTokens)) {
          hasMeasured = true;
          reasoningTokens += node.reasoningTokens;
        }
        if (isFiniteNonNeg(node.completionTokens)) {
          hasMeasured = true;
          completionTokens += node.completionTokens;
        }
        if (isFiniteNonNeg(node.tokens)) {
          hasMeasured = true;
        }
      }
    }
  }

  return {
    hasMeasured,
    cachedTokens: Math.round(cachedTokens),
    reasoningTokens: Math.round(reasoningTokens),
    completionTokens: Math.round(completionTokens),
  };
}

/**
 * Inspect current project context usage split across 5 canonical buckets.
 */
export function inspectProjectContext({
  contract = null,
  turns = [],
  runs = [],
  knowledgeCount = 0,
  reference = null,
  compactedTurns = 0,
  modelId = 'deepseek-flash',
  harnessId = 'deepseek-harness',
  contextWindow = 256_000,
} = {}) {
  const safeWindow = isFiniteNonNeg(contextWindow) && contextWindow > 0 ? Math.round(contextWindow) : 256_000;
  const safeTurns = Array.isArray(turns) ? turns : [];
  const safeCompacted = Math.max(0, Math.min(safeTurns.length, Math.floor(Number(compactedTurns) || 0)));
  const safeKnowledgeCount = Math.max(0, Math.floor(Number(knowledgeCount) || 0));

  const systemTokens = DEFAULT_SYSTEM_OVERHEAD_TOKENS;
  const contractTokens = contract ? estimateTokens(contract) : 0;

  let historyTokens = 0;
  let estimatedReasoningTokens = 0;

  safeTurns.forEach((turn, index) => {
    const rawTurnTokens = estimateTokens(extractTurnVisiblePayload(turn));
    if (index < safeCompacted) {
      historyTokens += Math.min(rawTurnTokens, COMPACTED_TURN_BASE_TOKENS);
    } else {
      historyTokens += rawTurnTokens;
    }
    const thinkingText = extractTurnThinkingText(turn);
    if (thinkingText) estimatedReasoningTokens += estimateTokens(thinkingText);
  });

  const knowledgeTokens = (safeKnowledgeCount * KNOWLEDGE_ITEM_TOKENS) + (reference ? estimateTokens(reference) : 0);

  const metrics = inspectUsageMetrics(runs);
  const measuredReasoningBucket = metrics.reasoningTokens > 0
    ? metrics.reasoningTokens
    : metrics.completionTokens > 0
      ? metrics.completionTokens
      : 0;
  const reasoningBucketTokens = measuredReasoningBucket > 0 ? measuredReasoningBucket : estimatedReasoningTokens;

  const bucketValues = {
    system: systemTokens,
    contract: contractTokens,
    history: historyTokens,
    knowledge: knowledgeTokens,
    reasoning: reasoningBucketTokens,
  };

  const buckets = CONTEXT_BUCKET_META.map((meta) => ({
    id: meta.id,
    labelZh: meta.labelZh,
    labelEn: meta.labelEn,
    tokens: bucketValues[meta.id],
    color: meta.color,
  }));

  const usedTokens = buckets.reduce((sum, item) => sum + item.tokens, 0);
  const rawPct = safeWindow > 0 ? (usedTokens / safeWindow) * 100 : 0;
  const pct = Math.min(100, Math.round(rawPct * 10) / 10);

  return {
    modelId: String(modelId || 'deepseek-flash'),
    harnessId: String(harnessId || 'aisep-kernel-native'),
    contextWindow: safeWindow,
    usedTokens,
    pct,
    cachedTokens: metrics.cachedTokens,
    reasoningTokens: metrics.reasoningTokens > 0 ? metrics.reasoningTokens : estimatedReasoningTokens,
    compactedTurns: safeCompacted,
    source: metrics.hasMeasured ? 'measured' : 'estimated',
    buckets,
  };
}

function clipText(value, maxLen = 48) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

function turnVersionTag(turn) {
  if (!turn || typeof turn !== 'object') return null;
  const result = turn.result && typeof turn.result === 'object' ? turn.result : null;
  const version = turn.version
    ?? turn.contractVersion
    ?? result?.version
    ?? result?.contractVersion
    ?? result?.appliedVersion
    ?? result?.versionTag
    ?? null;
  if (version === null || version === undefined || version === '') return null;
  return String(version);
}

/**
 * Compact verbose text in older turns into a milestone summary without touching `contract`.
 */
export function compactConversationHistory(turns, { keepRecent = 4, contract: _contract } = {}) {
  const safeTurns = Array.isArray(turns) ? turns : [];
  const keep = Number.isFinite(Number(keepRecent)) ? Math.max(0, Math.floor(Number(keepRecent))) : 4;
  const compactLimit = Math.max(0, safeTurns.length - keep);

  if (compactLimit === 0) {
    return { compactedCount: 0, savedTokens: 0, summary: '' };
  }

  const olderTurns = safeTurns.slice(0, compactLimit);
  let originalTokens = 0;
  const milestoneLines = [];
  const preservedVersions = [];

  olderTurns.forEach((turn, idx) => {
    originalTokens += estimateTokens(turn);
    const version = turnVersionTag(turn);
    if (version && !preservedVersions.includes(version)) preservedVersions.push(version);
    const intent = turn && typeof turn === 'object' && typeof turn.intent === 'string' ? turn.intent : '';
    const promptText = turn && typeof turn === 'object' ? (turn.text ?? turn.input ?? turn.prompt ?? '') : String(turn || '');
    const replyText = turn && typeof turn === 'object'
      ? (turn.reply ?? turn.result?.reply ?? turn.result?.summary ?? '')
      : '';
    const parts = [`#${idx + 1}`];
    if (version) parts.push(`[${version}]`);
    if (intent) parts.push(`(${intent})`);
    const clippedPrompt = clipText(promptText, 40);
    if (clippedPrompt) parts.push(clippedPrompt);
    const clippedReply = clipText(replyText, 36);
    if (clippedReply) parts.push(`→ ${clippedReply}`);
    milestoneLines.push(parts.join(' '));
  });

  const header = preservedVersions.length > 0
    ? `已整理 ${olderTurns.length} 条较早轮次（保留版本里程碑：${preservedVersions.join('、')}）`
    : `已整理 ${olderTurns.length} 条较早轮次`;
  const summary = [header, ...milestoneLines].join('\n');
  const summaryTokens = estimateTokens(summary);
  const savedTokens = Math.max(0, originalTokens - summaryTokens);

  return {
    compactedCount: olderTurns.length,
    savedTokens,
    summary,
  };
}
