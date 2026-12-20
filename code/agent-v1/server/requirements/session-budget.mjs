// session-budget.mjs — N09/N10：把一次编译会话的预算收成**单一快照**。
//
// 背景：编译器的账本分散在三个地方 —— `result.calls`（逻辑调用）、`result.toolCalls`（工具）、
// `result.transport.report()`（传输尝试 + usage）。实验侧的 `evaluation/budget-ledger.mjs`
// 又有一套自己的六层记录。两边各自算，就可能出现"编译器说 3 次、实验台账说 4 次"。
//
// 本模块只做一件事：从**真实的编译结果**派生一份规范化快照，六层口径写死在这里；
// 实验侧与报告侧都读这一份，不再各自解释字段。它不改变编译器的任何行为，也不伪造 usage。
//
// 六层口径：
//   logicalCalls      —— 编译器发起的逻辑调用数（result.calls）
//   httpRequests      —— 传输尝试数（本实现里一次尝试 = 一次 HTTP 请求）
//   transportAttempts —— 同上的原始计数（保留两层以便与旧报告对齐）
//   toolCalls         —— 编译器执行的工具调用数（result.toolCalls）
//   wallClockMs       —— 传输尝试的累计耗时（缺失时为 null，绝不写 0 冒充）
//   tokens            —— 传输 usage 的总 token（usage 未知时为 null，绝不写 0）

export const SESSION_BUDGET_SCHEMA = 'aisep-rdl-session-budget/1';
export const SESSION_BUDGET_LAYERS = Object.freeze(['logicalCalls', 'httpRequests', 'transportAttempts', 'toolCalls', 'wallClockMs', 'tokens']);

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = value => (Number.isFinite(value) ? value : null);

/** Sum a per-attempt numeric field, returning null when nothing measurable was recorded. */
function sumField(attempts, keys) {
  let total = null;
  for (const attempt of attempts) {
    if (!isObject(attempt)) continue;
    for (const key of keys) {
      const value = attempt[key];
      if (Number.isFinite(value)) {
        total = (total ?? 0) + value;
        break;
      }
    }
  }
  return total;
}

/**
 * Derive the single budget snapshot from a real compilation result.
 * @param {object} result the value returned by runRequirementCompilation
 */
export function sessionBudgetSnapshot(result) {
  if (!isObject(result)) throw new TypeError('sessionBudgetSnapshot requires a compilation result');
  const transport = isObject(result.transport) ? result.transport : {};
  const attempts = Array.isArray(transport.attempts) ? transport.attempts : [];
  const usage = isObject(transport.usage) ? transport.usage : (isObject(result.usage) ? result.usage : null);
  const tokens = finite(usage?.totalTokens ?? usage?.tokens ?? null);
  const wallClockMs = finite(sumField(attempts, ['durationMs', 'elapsedMs', 'ms']));
  const snapshot = {
    schema: SESSION_BUDGET_SCHEMA,
    policy: result.policy ?? null,
    status: result.status ?? null,
    revision: result.revision ?? null,
    used: {
      logicalCalls: Number.isSafeInteger(result.calls) ? result.calls : 0,
      httpRequests: Number.isSafeInteger(transport.attemptsUsed) ? transport.attemptsUsed : attempts.length,
      transportAttempts: Number.isSafeInteger(transport.attemptsUsed) ? transport.attemptsUsed : attempts.length,
      toolCalls: Number.isSafeInteger(result.toolCalls) ? result.toolCalls : 0,
      wallClockMs,
      tokens,
    },
    limits: {
      maxAttempts: Number.isSafeInteger(transport.maxAttempts) ? transport.maxAttempts : null,
      maxCalls: Number.isSafeInteger(result.maxCalls) ? result.maxCalls : null,
    },
    remaining: {
      transportAttempts: Number.isSafeInteger(transport.remainingAttempts) ? transport.remainingAttempts : null,
    },
    usageKnown: result.usageKnown === true,
    // An unknown measurement stays unknown: never coerce it to 0.
    measured: {
      wallClockMs: wallClockMs !== null,
      tokens: tokens !== null,
    },
  };
  return snapshot;
}

/** Merge several session snapshots (e.g. the two experimental arms) into one total. */
export function mergeSessionBudgets(snapshots) {
  const list = Array.isArray(snapshots) ? snapshots.filter(isObject) : [];
  const total = { schema: SESSION_BUDGET_SCHEMA, sessions: list.length, used: {}, measured: { wallClockMs: true, tokens: true } };
  for (const layer of SESSION_BUDGET_LAYERS) {
    let sum = 0;
    let any = false;
    for (const snapshot of list) {
      const value = snapshot.used?.[layer];
      if (Number.isFinite(value)) { sum += value; any = true; }
    }
    total.used[layer] = any ? sum : null;
    if (!any) total.measured[layer === 'wallClockMs' ? 'wallClockMs' : layer] = false;
  }
  return total;
}
