// agent-v1/ui/requirements-demo-state.js
//
// 浏览器本地草稿：只保存**用户输入**与它的基准身份，不保存任何正式业务事实。
//
// 纪律：
//   * 草稿绝不是批准：勾选/来源依据绑定 revision + specHash + sourceSetHash + ledgerHash/modelHash，
//     任一基准变化都必须让同意状态失效；正文可以按历史草稿恢复，但必须标明“待重新确认”。
//   * 不存 key、不存完整规格包、不把本地值当成服务端事实；正式上限/批准永远从服务端读。
//   * storage 抛错（隐私模式、配额满）时返回 persistence.ok=false，让界面明确告知用户风险，
//     但会话内仍然可以正常操作。
//   * 纯函数 + 显式 storage，可在 node 里用内存 storage 直接测试。

export const DRAFT_SCHEMA = 'aisep-rdl-demo-draft/1';
export const DRAFT_KEY_PREFIX = 'aisep.rdlDemo.draft.v1.';

export function draftKey(sessionId) {
  return `${DRAFT_KEY_PREFIX}${sessionId}`;
}

/** 空草稿：所有字段显式、可预测。 */
export function emptyDraft(session) {
  return {
    schema: DRAFT_SCHEMA,
    sessionId: session?.sessionId ?? null,
    task: 'source',
    keyword: '',
    reviewText: '',
    reviewChecks: { coverage: false, obligations: false },
    debtDrafts: {},
    changePreviewId: null,
    pendingOperation: null,
    stale: false,
    updatedAt: null,
    base: baseOf(session),
  };
}

/** 草稿基准：只取正式身份与摘要，不含任何可被冒充成“当前”的本地判断。 */
export function baseOf(session) {
  return {
    revision: Number.isSafeInteger(session?.revision) ? session.revision : null,
    specHash: session?.identity?.specHash ?? null,
    sourceSetHash: session?.identity?.sourceSetHash ?? null,
    ledgerHash: session?.requirements?.reviewContext?.ledgerHash ?? null,
    modelHash: session?.requirements?.reviewContext?.modelHash ?? null,
  };
}

export function sameBase(left, right) {
  const a = left ?? {};
  const b = right ?? {};
  return a.revision === b.revision
    && a.specHash === b.specHash
    && a.sourceSetHash === b.sourceSetHash
    && a.ledgerHash === b.ledgerHash
    && a.modelHash === b.modelHash;
}

function cleanDebtDrafts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof key !== 'string' || !key) continue;
    out[key] = {
      decision: entry.decision === 'rejected' ? 'rejected' : (entry.decision === 'accepted' ? 'accepted' : null),
      reviewText: typeof entry.reviewText === 'string' ? entry.reviewText.slice(0, 2000) : '',
      basisSourceIds: Array.isArray(entry.basisSourceIds) ? entry.basisSourceIds.filter((id) => typeof id === 'string').slice(0, 32) : [],
      at: typeof entry.at === 'string' ? entry.at : null,
    };
  }
  return out;
}

function cleanPending(value) {
  if (!value || typeof value !== 'object') return null;
  const request = value.request && typeof value.request === 'object' ? value.request : null;
  if (!request || typeof request.action !== 'string') return null;
  return {
    operationId: typeof value.operationId === 'string' ? value.operationId : null,
    action: typeof value.action === 'string' ? value.action : request.action,
    fingerprint: typeof value.fingerprint === 'string' ? value.fingerprint : null,
    request: {
      action: request.action,
      payload: request.payload && typeof request.payload === 'object' ? request.payload : {},
      expectedRevision: Number.isSafeInteger(request.expectedRevision) ? request.expectedRevision : null,
      expectedIdentity: request.expectedIdentity && typeof request.expectedIdentity === 'object'
        ? { specHash: request.expectedIdentity.specHash ?? null, sourceSetHash: request.expectedIdentity.sourceSetHash ?? null }
        : null,
    },
    startedAt: typeof value.startedAt === 'string' ? value.startedAt : null,
  };
}

/** 只保留已知字段，避免把任意内容写回本地。 */
export function normalizeDraft(raw, session) {
  const fallback = emptyDraft(session);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  if (raw.schema !== DRAFT_SCHEMA) return fallback;
  if (raw.sessionId && session?.sessionId && raw.sessionId !== session.sessionId) return fallback;
  return {
    schema: DRAFT_SCHEMA,
    sessionId: session?.sessionId ?? raw.sessionId ?? null,
    task: typeof raw.task === 'string' && raw.task ? raw.task : fallback.task,
    keyword: typeof raw.keyword === 'string' ? raw.keyword.slice(0, 400) : '',
    reviewText: typeof raw.reviewText === 'string' ? raw.reviewText.slice(0, 4000) : '',
    reviewChecks: {
      coverage: raw.reviewChecks?.coverage === true,
      obligations: raw.reviewChecks?.obligations === true,
    },
    debtDrafts: cleanDebtDrafts(raw.debtDrafts),
    changePreviewId: typeof raw.changePreviewId === 'string' ? raw.changePreviewId : null,
    pendingOperation: cleanPending(raw.pendingOperation),
    stale: raw.stale === true,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    base: raw.base && typeof raw.base === 'object' ? { ...fallback.base, ...raw.base } : fallback.base,
  };
}

/**
 * 新基准上的草稿：保留文字，清空同意状态（勾选、期望依据、待审决定），
 * 不改写 pendingOperation 的原请求（恢复时先按原 ID 查询结果）。
 */
export function rebaseDemoDraft(draft, session) {
  const normalized = normalizeDraft(draft, session);
  const base = baseOf(session);
  if (sameBase(normalized.base, base)) return { ...normalized, base };
  return {
    ...normalized,
    base,
    stale: true,
    reviewChecks: { coverage: false, obligations: false },
    debtDrafts: {},
  };
}

/**
 * 读取草稿。永不抛错。
 * @returns {{draft: object, persistence: {ok: boolean, reason: string|null}}}
 */
export function loadDemoDraft(storage, session) {
  const fallback = emptyDraft(session);
  if (!storage || typeof storage.getItem !== 'function') {
    return { draft: fallback, persistence: { ok: false, reason: 'storage_unavailable' } };
  }
  let raw = null;
  try {
    raw = storage.getItem(draftKey(session?.sessionId));
  } catch (error) {
    return { draft: fallback, persistence: { ok: false, reason: `read_failed:${error?.name ?? 'error'}` } };
  }
  if (raw === null || raw === undefined) {
    return { draft: fallback, persistence: { ok: true, reason: null } };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { draft: fallback, persistence: { ok: true, reason: 'draft_corrupt' } };
  }
  const normalized = normalizeDraft(parsed, session);
  if (!normalized.sessionId || (session?.sessionId && normalized.sessionId !== session.sessionId)) {
    return { draft: fallback, persistence: { ok: true, reason: 'draft_other_session' } };
  }
  const rebased = rebaseDemoDraft(normalized, session);
  return { draft: rebased, persistence: { ok: true, reason: rebased.stale ? 'draft_base_changed' : null } };
}

/**
 * 保存草稿。永不抛错；写失败必须让调用方看得见。
 * @returns {{draft: object, persistence: {ok: boolean, reason: string|null}}}
 */
export function saveDemoDraft(storage, session, draft) {
  // 写入方是可信调用方：允许传入未带 schema/sessionId 的草稿对象，但只持久化已知字段。
  const normalized = normalizeDraft({
    ...(draft && typeof draft === 'object' ? draft : {}),
    schema: DRAFT_SCHEMA,
    sessionId: session?.sessionId ?? draft?.sessionId ?? null,
  }, session);
  const payload = {
    ...normalized,
    base: baseOf(session),
    updatedAt: new Date().toISOString(),
  };
  if (!payload.sessionId) return { draft: payload, persistence: { ok: false, reason: 'no_session' } };
  if (!storage || typeof storage.setItem !== 'function') {
    return { draft: payload, persistence: { ok: false, reason: 'storage_unavailable' } };
  }
  try {
    storage.setItem(draftKey(payload.sessionId), JSON.stringify(payload));
  } catch (error) {
    return { draft: payload, persistence: { ok: false, reason: `write_failed:${error?.name ?? 'error'}` } };
  }
  return { draft: payload, persistence: { ok: true, reason: null } };
}

/** 草稿里是否有用户还没提交的内容（用于“离开前提示”）。 */
export function draftHasUnsentWork(draft) {
  if (!draft) return false;
  if (typeof draft.reviewText === 'string' && draft.reviewText.trim()) return true;
  if (draft.reviewChecks?.coverage || draft.reviewChecks?.obligations) return true;
  return Object.values(draft.debtDrafts ?? {}).some((entry) => entry && (entry.reviewText?.trim() || entry.decision));
}
