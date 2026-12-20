// agent-v1/ui/requirements-demo.js
//
// 图书馆离线示例的任务工作台：五项用户任务、一个主行动、操作处反馈、可回看依据。
//
// 纪律：
//   * 任务状态、主行动与阻塞原因全部来自服务端 `session.journey`；页面不自己把步骤涂绿。
//   * 主层只用业务词；revision / specHash / CAS / validation/2 / JSON 收进“技术详情”。
//   * 访问过页面、校验通过、进入下一项都不代表用户已经阅读、试用或确认。
//   * 主行动只导航或调用闭合的 /api/rdl-demo/... 动作；`approve` 只能由表单 submit 发起。
//   * 重绘优先替换列表/结果区域，不整页 clear；焦点与 live region 在 shell 建立后保持稳定。

import { el, clear } from './dom.js';
import { api as defaultApi } from './api.js';
import {
  loadDemoDraft,
  saveDemoDraft,
  rebaseDemoDraft,
  draftHasUnsentWork,
} from './requirements-demo-state.js';

/** 兼容旧导出：五/六阶段的固定顺序仍可用于测试与调试，但界面按 journey 组织。 */
export const DEMO_STAGES = Object.freeze([
  { id: 'source', title: '了解业务', hint: '读合成业务说明，知道能力边界' },
  { id: 'trial', title: '核对与试用', hint: '亲手借还，看额度与拒绝原因' },
  { id: 'confirm', title: '确认规则', hint: '对照原话与规则，自己写说明再确认' },
  { id: 'handoff', title: '交给开发', hint: '导出并采纳当前版本，不需要先改规则' },
  { id: 'delivery', title: '试用交付', hint: '打开独立程序复核，再确认工程交付' },
]);

const NOT_EXECUTED_NOTE = '离线示例：固定解析 + 模板实现。不读取生产 .env、不装载 provider、不发起模型请求；也不代表客户验收。';

const TASK_COPY = Object.freeze({
  source: {
    title: '了解业务与示例边界',
    lead: '先读这份合成业务说明。它是示例材料，不是客户原文；你不需要懂 DSL。',
  },
  trial: {
    title: '核对规则并亲自试用',
    lead: '用演示身份自己借还、查询。这里执行的是正式组合规格；系统只记录事实，不会替你判定“已试用完成”。',
  },
  confirm: {
    title: '确认当前规则',
    lead: '把业务原话和当前规则并排看。要确认，必须由你自己选依据、写说明并勾选——系统不会替你同意。',
  },
  handoff: {
    title: '交给开发',
    lead: '规则没问题就直接交接：导出当前规格并采纳。修改上限是可选的另一条分支，不是交接前提。',
  },
  delivery: {
    title: '试用交付程序',
    lead: '独立程序有自己的数据区，和上面的规格预演是两套。请打开它复核，再确认工程交付。',
  },
});

const ACTION_LABELS = Object.freeze({
  'load-interpretation': '载入示例说明',
  validate: '检查当前规则',
  approve: '确认当前规则',
  'review-expectation': '审阅期望变更',
  'preview-limit-change': '预览“上限改为 4 本”',
  'discard-change-preview': '取消预览',
  'commit-limit-change': '记录并应用修改',
  'propose-limit-change': '提出“上限改为 4 本”',
  'apply-limit-change': '应用受限修订',
  'run-verification': '运行正式验证',
  export: '导出当前规格',
  adopt: '交给开发（采纳当前版本）',
  build: '生成独立程序',
  'check-and-publish': '检查并发布程序',
  'confirm-delivery': '确认演示交付',
  'open-trial': '去试用业务规则',
  'open-review': '去确认当前规则',
  'open-delivery': '打开独立程序',
  'view-operation': '查看进行中的操作',
});

const STATUS_COPY = Object.freeze({
  available: '可以做',
  blocked: '还不能做',
  in_progress: '进行中',
  completed: '系统事实已完成',
  needs_review: '需要你处理',
});

const PHASE_COPY = Object.freeze({
  queued: '排队中',
  'hard-checks': '正在做硬检查',
  publish: '正在发布',
  'post-checks': '发布后复核',
  finished: '收尾',
  reconcile: '核对事实',
  feedback: '保存来源',
  'model-patch': '修改规则',
  'spec-patch': '修改边界期望',
  obligations: '重算来源义务',
});

/** 原生 append 会把 null/false 变成文本节点；所有条件块都必须经过这里。 */
function add(node, ...children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

function actionLabel(id) {
  return ACTION_LABELS[id] ?? id;
}

/** 业务层错误文案：优先服务端的中文 message，其次才是内部 code。 */
function businessError(error) {
  const message = error?.payload?.message;
  if (typeof message === 'string' && message.trim()) return message.trim();
  return String(error?.message ?? error);
}

function opId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', { hour12: false });
}

function shortHash(value) {
  return typeof value === 'string' && value.length > 14 ? `${value.slice(0, 12)}…` : (value ?? '—');
}

/** 判断某个字段是否属于“业务可读”层的依据；技术身份一律进技术详情。 */
function quoteOf(rule) {
  return rule?.basis?.quote ?? rule?.basis?.refs?.find((ref) => ref.quote)?.quote ?? null;
}

/** 空入口：说明能演什么，并给出“开始/继续”。 */
export function renderDemoEntry(container, { api = defaultApi, toast = () => {}, onStarted } = {}) {
  clear(container);
  let busy = false;
  const status = el('p', { class: 'rdl-demo-status', role: 'status', 'aria-live': 'polite' });
  const startButton = el('button', { type: 'button', class: 'btn primary rdl-demo-primary', dataset: { demoAction: 'start-demo' }, text: '开始图书馆试用' });
  const history = el('div', { class: 'rdl-demo-history-list', dataset: { demoHistory: 'entry' } });

  async function start() {
    if (busy) return;
    busy = true;
    startButton.disabled = true;
    status.textContent = '正在准备隔离的试用会话…';
    status.classList.remove('is-error');
    try {
      const session = await api.postJson('/api/rdl-demo/sessions', {});
      container.dispatchEvent(new CustomEvent('aisep:demo-started', { bubbles: true, detail: { session } }));
      if (typeof onStarted === 'function') onStarted(session);
    } catch (error) {
      status.textContent = `启动失败：${error.message}。请确认试用服务还在运行。`;
      status.classList.add('is-error');
    } finally {
      busy = false;
      startButton.disabled = false;
    }
  }
  startButton.addEventListener('click', () => void start());

  async function loadHistory() {
    try {
      const list = await api.getJson('/api/rdl-demo/sessions');
      const sessions = (list?.sessions ?? []).filter((item) => item.sessionId);
      if (!sessions.length) {
        history.append(el('p', { class: 'rdl-demo-muted', text: '还没有历史试用。开始后会自动保存在本机。' }));
        return;
      }
      history.append(
        el('h3', { text: '继续上次试用' }),
        el('ul', { class: 'rdl-demo-session-list' },
          sessions.slice(0, 8).map((item) => el('li', { dataset: { demoSessionRow: item.sessionId } },
            el('div', { class: 'rdl-demo-session-meta' },
              el('strong', { text: taskTitle(item.journeyTask) }),
              el('span', { class: 'rdl-demo-muted', text: `上次活动 ${formatTime(item.updatedAt) || '未记录'}` }),
              item.operationStatus === 'interrupted' || item.operationStatus === 'failed'
                ? el('span', { class: 'rdl-demo-pill is-warn', text: '上次操作没有正常结束' })
                : null,
              item.limit ? el('span', { class: 'rdl-demo-muted', text: `当前上限 ${item.limit} 本` }) : null,
            ),
            el('button', {
              type: 'button', class: 'btn small', dataset: { demoContinue: item.sessionId }, text: '继续这个试用',
              on: { click: async () => {
                try {
                  const session = await api.getJson(`/api/rdl-demo/sessions/${encodeURIComponent(item.sessionId)}`);
                  if (typeof onStarted === 'function') onStarted(session);
                } catch (error) {
                  status.textContent = `这个会话在此服务里找不到了（${error.message}）。请选择历史会话或开始新的试用。`;
                  status.classList.add('is-error');
                }
              } },
            }),
          )),
        ),
      );
    } catch {
      history.append(el('p', { class: 'rdl-demo-muted', text: '读取历史试用失败；仍然可以开始新的试用。' }));
    }
  }

  container.append(el('section', { class: 'rdl-demo-entry', 'aria-labelledby': 'rdl-demo-entry-title' },
    el('div', { class: 'rdl-demo-entry-head' },
      el('h2', { id: 'rdl-demo-entry-title', text: '图书馆试用 · 离线示例' }),
      el('span', { class: 'rdl-demo-badge', text: '合成业务说明 · 固定解析 · 模板实现' }),
    ),
    el('p', { class: 'rdl-demo-lead', text: '你会看到一份图书馆业务说明，可以亲手借还、核对规则、确认当前版本，并把同一份规格交给一个独立的小程序试用。全部数据在本机，示例数据由系统重建。' }),
    el('ul', { class: 'rdl-demo-points' },
      el('li', { text: '五个业务任务：了解业务 → 核对与试用 → 确认规则 → 交给开发 → 试用交付' }),
      el('li', { text: '不用懂 DSL，也不用读源码、JSON 或控制台' }),
      el('li', { text: '修改“同时借阅上限 3→4”是可选的另一条分支，不修也能直接交接' }),
    ),
    el('p', { class: 'rdl-demo-note', text: NOT_EXECUTED_NOTE }),
    el('div', { class: 'rdl-demo-entry-actions' }, startButton),
    status,
    history,
  ));
  void loadHistory();
}

function taskTitle(id) {
  const stage = DEMO_STAGES.find((item) => item.id === id);
  return stage ? stage.title : '图书馆试用';
}

/** 任务工作台。 */
export function renderRequirementsDemo(container, { api = defaultApi, toast = () => {}, session: initialSession = null, onSessionChanged = null, focusOnStart = false } = {}) {
  clear(container);
  let session = initialSession;
  let busy = false;
  let errorText = '';
  let draft = null;
  let persistence = { ok: true, reason: null };
  const ui = {
    task: session?.journey?.activeTask ?? 'source',
    keyword: '',
    search: { rows: null, seq: 0, revision: null, actorKey: null, applied: null },
    day: null,
    feedback: null,
    fieldErrors: {},
    showTechnical: false,
    previewOpen: false,
    notice: null,
  };

  function storage() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // 稳定 shell：只在会话切换时重建；任务内容与列表区域替换
  // ---------------------------------------------------------------------------
  const root = el('section', { class: 'rdl-demo-root', 'aria-labelledby': 'rdl-demo-title' });
  const headerHost = el('header', { class: 'rdl-demo-header', dataset: { demoHeader: 'true' } });
  const navHost = el('nav', { class: 'rdl-demo-nav', 'aria-label': '试用任务' });
  const liveRegion = el('p', { class: 'rdl-demo-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', dataset: { demoLive: 'true' } });
  const errorHost = el('div', { class: 'rdl-demo-error-summary', dataset: { demoErrorSummary: 'true' }, hidden: true });
  const taskHost = el('section', { class: 'rdl-demo-task', dataset: { demoTaskHost: 'true' } });
  const actionHost = el('div', { class: 'rdl-demo-actionbar', dataset: { demoActionbar: 'true' } });
  const techHost = el('div', { class: 'rdl-demo-tech-host' });
  root.append(headerHost, navHost, liveRegion, errorHost, actionHost, taskHost, techHost);
  container.append(root);

  function setSession(next, { note = null, keepTask = false } = {}) {
    if (!next || typeof next !== 'object') return;
    const previousSessionId = session?.sessionId ?? null;
    const sessionChanged = previousSessionId !== next.sessionId;
    session = next;
    if (previousSessionId !== session.sessionId || !keepTask) {
      ui.task = session.journey?.activeTask ?? 'source';
    }
    if (sessionChanged) {
      loadDraft();
    } else if (draft) {
      // 同一会话：保留内存里的输入，只按新基准清掉“同意状态”。
      const rebased = rebaseDemoDraft(draft, session);
      if (rebased.stale && !draft.stale) {
        ui.notice = '规则或来源已经变化：此前的勾选与依据已失效，请重新核对后确认。';
      }
      draft = rebased;
    }
    if (typeof onSessionChanged === 'function') onSessionChanged(session);
    if (note) announce(note);
    render();
    if (sessionChanged) {
      // 会话被替换（开始新试用/恢复另一会话）时，把焦点交给新页面的任务标题。
      focusTaskTitle();
    }
  }

  function loadDraft() {
    const loaded = loadDemoDraft(storage(), session);
    draft = loaded.draft;
    persistence = loaded.persistence;
    if (!draft.srcDraftLoaded) {
      ui.task = session.journey?.activeTask ?? ui.task;
      ui.keyword = draft.keyword ?? '';
      ui.task = draft.task && DEMO_STAGES.some((stage) => stage.id === draft.task) ? draft.task : ui.task;
      draft.srcDraftLoaded = true;
    }
    if (loaded.persistence.reason === 'draft_base_changed') {
      ui.notice = '规则或来源已经变化：此前的勾选与依据已失效，文字保留为草稿，请重新核对后确认。';
    } else if (loaded.persistence.reason === 'draft_corrupt') {
      ui.notice = '本机草稿读取失败，已重新开始；这不影响正式事实。';
    } else if (!persistence.ok) {
      announce('本机无法保存草稿：刷新后未提交的文字会丢失。请保留本页直到提交。');
    }
  }

  function persist() {
    if (!draft || !session) return;
    draft.task = ui.task;
    draft.keyword = ui.keyword;
    const saved = saveDemoDraft(storage(), session, draft);
    draft = saved.draft;
    persistence = saved.persistence;
    if (!saved.persistence.ok && !ui.persistenceWarned) {
      ui.persistenceWarned = true;
      announce('未能保存本机草稿，请保留本页；刷新会丢失未提交的文字。');
    }
  }

  function announce(text, tone = 'info') {
    liveRegion.textContent = text;
    liveRegion.className = `rdl-demo-live${tone === 'error' ? ' is-error' : tone === 'ok' ? ' is-ok' : ''}`;
  }

  function setFeedback(text, tone = 'info') {
    ui.feedback = text ? { text, tone, at: new Date().toISOString() } : null;
  }

  // ---------------------------------------------------------------------------
  // 焦点：重绘后把焦点放回同一个逻辑控件
  // ---------------------------------------------------------------------------
  function captureFocus() {
    const active = document.activeElement;
    if (!active || !root.contains(active)) return null;
    const key = active.dataset?.focusKey;
    if (!key) return null;
    return { key, start: active.selectionStart, end: active.selectionEnd };
  }
  function restoreFocus(captured) {
    if (!captured) return;
    const target = root.querySelector(`[data-focus-key="${captured.key}"]`);
    const usable = target && !target.disabled && target.isConnected;
    if (usable) {
      target.focus();
      if (Number.isSafeInteger(captured.start) && typeof target.setSelectionRange === 'function') {
        try { target.setSelectionRange(captured.start, captured.end); } catch { /* 非文本控件 */ }
      }
      return;
    }
    // 按钮因为业务成功而消失/禁用时，焦点必须落到结果或相邻可用控件，
    // 不能掉回 body（否则键盘用户要从页头重新 Tab 一遍）。
    const fallback = root.querySelector('[data-demo-feedback="true"]') ?? root.querySelector('[data-task-title]');
    if (fallback) {
      fallback.setAttribute('tabindex', '-1');
      fallback.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // 服务调用
  // ---------------------------------------------------------------------------
  async function act(action, payload = {}, { note = null, focusAfter = null } = {}) {
    if (!session || busy) return null;
    const captured = captureFocus();
    busy = true;
    errorText = '';
    ui.fieldErrors = {};
    render();
    const request = {
      operationId: opId(action),
      action,
      expectedRevision: session.revision,
      expectedIdentity: session.identity ?? undefined,
      payload,
    };
    // 发请求前保存 operationId 与原始请求：断网/刷新后先按 ID 查询，再决定展示还是重发。
    draft.pendingOperation = {
      operationId: request.operationId,
      action,
      request: {
        action,
        payload,
        expectedRevision: request.expectedRevision,
        expectedIdentity: request.expectedIdentity ?? null,
      },
      startedAt: new Date().toISOString(),
    };
    persist();
    try {
      const next = await api.postJson(`/api/rdl-demo/sessions/${encodeURIComponent(session.sessionId)}/actions`, request);
      draft.pendingOperation = null;
      if (action === 'approve' && next?.facts?.approvalCurrent === true) {
        // 已经提交为当前版本的确认：本地草稿不再保留为“待确认”，避免把旧文字当成新确认。
        draft.reviewText = '';
        draft.reviewChecks = { coverage: false, obligations: false };
        draft.debtDrafts = {};
      }
      setSession(next, { note: note ?? next.result?.note ?? `${actionLabel(action)}完成`, keepTask: true });
      if (focusAfter) focusAfterKey = focusAfter;
      return next;
    } catch (error) {
      errorText = `操作没有完成：${businessError(error)}`;
      if (error.status === 409) await refresh();
      announce(errorText, 'error');
      render();
      return null;
    } finally {
      busy = false;
      render();
      restoreFocus(captured);
    }
  }

  let focusAfterKey = null;

  async function runPrototype(kind, payload = {}) {
    if (!session || busy) return null;
    const captured = captureFocus();
    busy = true;
    errorText = '';
    render();
    try {
      const next = await api.postJson(`/api/rdl-demo/sessions/${encodeURIComponent(session.sessionId)}/prototype`, {
        operationId: opId(kind),
        kind,
        expectedRevision: session.revision,
        payload,
      });
      session = next;
      if (kind === 'select-actor') ui.keyword = '';
      // 任何命令/身份变化后都按“当前世界”重新查询；旧查询结果一律作废。
      await refreshSearch({ reason: 'after-change' });
      render();
      restoreFocus(captured);
      return next;
    } catch (error) {
      errorText = `执行没有完成：${businessError(error)}`;
      announce(errorText, 'error');
      return null;
    } finally {
      // busy 结束后必须重绘，否则按钮会停留在“处理中”的禁用状态。
      busy = false;
      render();
    }
  }

  async function refreshSearch({ reason = 'manual', keyword = null } = {}) {
    if (!session || !session.facts?.interpretationLoaded) return;
    const seq = ui.search.seq + 1;
    ui.search.seq = seq;
    const actorKey = session.prototype?.actorKey ?? null;
    const revision = session.revision;
    const specHash = session.identity?.specHash ?? null;
    // 手工触发时以输入框当前值为准（用户刚输入、还没保存草稿）。
    const typed = root.querySelector('[data-demo-input="keyword"]')?.value;
    const text = keyword !== null ? keyword : (typeof typed === 'string' ? typed.trim() : ui.keyword);
    ui.keyword = text;
    try {
      const next = await api.postJson(`/api/rdl-demo/sessions/${encodeURIComponent(session.sessionId)}/prototype`, {
        operationId: opId('search'),
        kind: 'query',
        expectedRevision: revision,
        payload: { queryId: 'query.library.search', keyword: text },
      });
      // 旧响应晚到：只有 seq 最新、且 session/identity/actor/revision 未变才采用。
      if (seq !== ui.search.seq) return;
      if (next.sessionId !== session.sessionId) return;
      // 规格身份变了说明世界换了版本：旧查询结果一律丢弃。
      if ((next.identity?.specHash ?? null) !== specHash) return;
      // 操作会推进 revision（保存轨迹），所以按身份与身份键判陈旧，而不是要求 revision 相等。
      if (next.revision < revision) return;
      if ((next.prototype?.actorKey ?? null) !== (session.prototype?.actorKey ?? null)) return;
      session = next;
      const rows = next.result?.observation?.rows ?? null;
      ui.search = { seq, rows, revision, actorKey, applied: text };
      if (reason !== 'manual') setFeedback(null);
      render();
    } catch (error) {
      if (seq !== ui.search.seq) return;
      errorText = `搜索没有完成：${error.message}`;
      render();
    }
  }

  async function refresh() {
    if (!session) return;
    try {
      const next = await api.getJson(`/api/rdl-demo/sessions/${encodeURIComponent(session.sessionId)}`);
      setSession(next, { keepTask: true });
    } catch (error) {
      errorText = `刷新失败：${businessError(error)}。原会话可能已不在此服务中，请从历史试用里选择或开始新的试用。`;
      render();
    }
  }

  async function readPendingOperation() {
    const pending = draft?.pendingOperation;
    if (!pending?.operationId) return;
    try {
      const saved = await api.getJson(`/api/rdl-demo/sessions/${encodeURIComponent(session.sessionId)}/operations/${encodeURIComponent(pending.operationId)}`);
      const status = saved?.operation?.status;
      if (status === 'done') {
        draft.pendingOperation = null;
        persist();
        await refresh();
        announce('上一次操作其实已经完成；页面已显示服务端结果。', 'ok');
        return;
      }
      if (status === 'running') {
        announce('上一次操作还在服务端进行；页面停止等待不等于取消。', 'info');
        return;
      }
      announce(`上一次操作没有正常结束（已完成阶段：${(saved?.operation?.completedPhases ?? []).map((phase) => PHASE_COPY[phase] ?? phase).join('、') || '无'}）。请先看结果再决定是否重发。`, 'error');
    } catch (error) {
      if (error.status === 404) {
        // 服务端明确没有这条记录：才可以按原请求重发（同 ID、同 payload、同 base）。
        if (typeof api.postJson === 'function') {
          try {
            const next = await api.postJson(`/api/rdl-demo/sessions/${encodeURIComponent(session.sessionId)}/actions`, {
              operationId: pending.operationId,
              action: pending.action,
              expectedRevision: pending.request?.expectedRevision,
              expectedIdentity: pending.request?.expectedIdentity ?? undefined,
              payload: pending.request?.payload ?? {},
            });
            draft.pendingOperation = null;
            persist();
            setSession(next, { keepTask: true, note: '按原请求重发后已恢复。' });
          } catch (retryError) {
            announce(`重发失败：${retryError.message}`, 'error');
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 渲染：头部 / 导航 / 主行动 / 任务
  // ---------------------------------------------------------------------------
  function renderHeader() {
    clear(headerHost);
    const journey = session?.journey;
    const limit = session?.requirements?.limit;
    const approvalCurrent = session?.facts?.approvalCurrent === true;
    const draftPending = draftHasUnsentWork(draft) || Boolean(draft?.pendingOperation);
    headerHost.append(
      el('div', { class: 'rdl-demo-title-row' },
        el('h2', { id: 'rdl-demo-title', text: '图书馆试用' }),
        el('span', { class: 'rdl-demo-badge', dataset: { demoBadge: 'offline' }, text: session?.modeLabel ?? '离线示例：固定解析与模板实现' }),
      ),
      el('div', { class: 'rdl-demo-facts-row', dataset: { demoFacts: 'true' } },
        fact('示例身份', session?.provenance?.sourceAuthority === 'synthetic_demo' ? '合成示例（不是客户原文）' : '未标注'),
        fact('当前上限', Number.isSafeInteger(limit) ? `${limit} 本` : '尚未载入'),
        fact('规则是否已确认', approvalCurrent ? '当前版本已确认' : (session?.requirements?.approval ? '此前确认已失效' : '还没有确认')),
        fact('未提交草稿', draftPending ? '本机有未提交内容' : '无'),
        fact('数据位置', '本机隔离演示目录'),
      ),
      el('p', { class: 'rdl-demo-note', text: NOT_EXECUTED_NOTE }),
    );
    if (journey?.operation?.status === 'running') {
      headerHost.append(el('p', { class: 'rdl-demo-pill is-warn', dataset: { demoOperation: 'running' }, text: `有一个操作正在进行：${PHASE_COPY[journey.operation.phase] ?? '处理中'}。页面停止等待不等于取消服务端操作。` }));
    }
  }

  function fact(label, value) {
    return el('div', { class: 'rdl-demo-fact' }, el('dt', { text: label }), el('dd', { text: value }));
  }

  function renderNav() {
    clear(navHost);
    const journey = session?.journey;
    const tasks = journey?.tasks ?? DEMO_STAGES.map((stage) => ({ id: stage.id, status: 'available', label: stage.title, evidence: [], hint: stage.hint }));
    navHost.append(el('ol', { class: 'rdl-demo-nav-list' },
      tasks.map((task, index) => {
        const isCurrent = task.id === ui.task;
        const stage = DEMO_STAGES.find((item) => item.id === task.id);
        return el('li', { class: `rdl-demo-nav-item is-${task.status}${isCurrent ? ' is-current' : ''}`, dataset: { demoNav: task.id, navStatus: task.status } },
          el('button', {
            type: 'button',
            class: `rdl-demo-nav-button${isCurrent ? ' is-current' : ''}`,
            'aria-current': isCurrent ? 'step' : null,
            'aria-describedby': `rdl-demo-nav-status-${task.id}`,
            dataset: { focusKey: `nav-${task.id}`, demoTab: task.id },
            on: { click: () => { ui.task = task.id; persist(); render(); focusTaskTitle(); } },
          },
            el('span', { class: 'rdl-demo-nav-index', text: String(index + 1) }),
            el('span', { class: 'rdl-demo-nav-body' },
              el('strong', { text: stage?.title ?? taskTitle(task.id) }),
              el('span', { class: 'rdl-demo-nav-status', id: `rdl-demo-nav-status-${task.id}`, text: navStatusText(task) }),
            ),
          ),
        );
      }),
    ));
  }

  function navStatusText(task) {
    const status = STATUS_COPY[task.status] ?? task.status;
    const blocker = (session?.journey?.blockers ?? []).find((item) => item.task === task.id);
    if (task.status === 'blocked' && blocker) return `${status}：${blocker.message}`;
    if (task.status === 'needs_review' && blocker) return `${status}：${blocker.message}`;
    return status;
  }

  function focusTaskTitle() {
    const title = taskHost.querySelector('[data-task-title]');
    if (title) {
      title.setAttribute('tabindex', '-1');
      title.focus();
    }
  }

  function renderActionBar() {
    clear(actionHost);
    const journey = session?.journey;
    const primary = journey?.primaryAction ?? null;
    const secondary = (journey?.secondaryActions ?? []).filter((item) => item.id !== 'open-delivery' || session?.development?.preview?.url);
    actionHost.append(
      el('div', { class: 'rdl-demo-actionbar-inner' },
        el('div', { class: 'rdl-demo-actionbar-main' },
          el('span', { class: 'rdl-demo-actionbar-label', text: '建议下一步' }),
          primary
            ? el('button', {
                type: 'button', class: 'btn primary rdl-demo-primary', dataset: { demoPrimary: primary.id, focusKey: 'primary' },
                disabled: busy,
                text: busy ? '处理中…' : actionLabel(primary.id),
                title: primary.reason ?? '',
                on: { click: () => void runJourneyAction(primary) },
              })
            : el('span', { class: 'rdl-demo-muted', text: '没有需要你立刻执行的动作。' }),
        ),
        secondary.length
          ? el('div', { class: 'rdl-demo-actionbar-secondary' },
              el('span', { class: 'rdl-demo-muted', text: '也可以：' }),
              secondary.map((item) => el('button', {
                type: 'button', class: 'btn small ghost', dataset: { demoSecondary: item.id, focusKey: `secondary-${item.id}` },
                disabled: busy || item.enabled === false,
                title: item.reason ?? '',
                text: actionLabel(item.id),
                on: { click: () => void runJourneyAction(item) },
              })),
            )
          : null,
      ),
    );
  }

  async function runJourneyAction(item) {
    if (!item) return;
    if (item.id === 'open-trial' || item.id === 'open-review' || item.id === 'open-delivery') {
      if (item.id === 'open-delivery') {
        const url = session?.development?.preview?.url;
        if (url) window.open(url, '_blank', 'noopener');
        return;
      }
      ui.task = item.id === 'open-trial' ? 'trial' : 'confirm';
      persist();
      render();
      if (item.id === 'open-review') focusReviewForm();
      else focusTaskTitle();
      return;
    }
    if (item.id === 'view-operation') { ui.showTechnical = true; render(); return; }
    if (item.id === 'export') return formalExport();
    if (item.id === 'adopt') return adoptPackage();
    if (item.id === 'confirm-delivery') return confirmDelivery();
    if (item.id === 'preview-limit-change') return act('preview-limit-change', { text: '每位读者最多同时借 4 本', limit: 4 }, { note: '已生成预览：正式事实没有任何变化。' });
    if (item.id === 'discard-change-preview') return act('discard-change-preview', { previewId: session.requirements.changePreview?.previewId });
    if (item.id === 'commit-limit-change') {
      const preview = session.requirements.changePreview;
      if (!preview) return;
      return act('commit-limit-change', { previewId: preview.previewId });
    }
    if (item.id === 'approve') { focusReviewForm(); return; }
    return act(item.id, {});
  }

  function focusReviewForm() {
    const first = taskHost.querySelector('[data-review-text]');
    if (first) {
      first.focus();
      first.scrollIntoView?.({ block: 'center' });
    }
  }

  // ---------------------------------------------------------------------------
  // 任务 1：了解业务
  // ---------------------------------------------------------------------------
  function renderSourceTask() {
    const example = session?.sourceExample;
    const loaded = session?.facts?.interpretationLoaded === true;
    const wrapper = el('div', { class: 'rdl-demo-task-body' });
    add(wrapper, 
      el('h3', { class: 'rdl-demo-task-title', dataset: { taskTitle: 'source' }, text: TASK_COPY.source.title }),
      el('p', { class: 'rdl-demo-lead', text: TASK_COPY.source.lead }),
      !loaded
        ? el('p', { class: 'rdl-demo-pill is-warn', dataset: { demoSourcePending: 'true' }, text: '以下是即将载入的示例说明原文；还没进入正式规格。' })
        : el('p', { class: 'rdl-demo-pill is-ok', text: '这份说明已经载入为当前正式来源。' }),
    );
    if (example) {
      add(wrapper, 
        el('article', { class: 'rdl-demo-source', dataset: { demoSource: 'text' } },
          el('h4', { text: example.title }),
          el('p', { class: 'rdl-demo-muted', text: example.notice }),
          el('ol', { class: 'rdl-demo-clauses' },
            example.clauses.map((clause) => el('li', { dataset: { demoClause: clause.id } },
              el('span', { class: 'rdl-demo-clause-id', text: `[${clause.id}]` }),
              el('span', { text: clause.text }),
              el('span', { class: 'rdl-demo-muted', text: `（${clause.basis}）` }),
            )),
          ),
        ),
        el('div', { class: 'rdl-demo-card' },
          el('h4', { text: '这个示例能做什么、不能做什么' }),
          el('ul', { class: 'rdl-demo-points' },
            el('li', { text: `可以用演示身份搜索、借阅、归还、查看记录与逾期提醒；数据是合成的 ${example.seed.bookCount} 本书、${example.seed.memberCount} 位读者。` }),
            el('li', { text: '可以修改“每位读者最多同时借”的上限（固定示例只有 3 → 4 这一条）。' }),
            el('li', { text: '不能：输入任意业务需求、连接真实数据库、做生产鉴权、调用真实模型。' }),
            el('li', { text: '规格预演和后面交付的独立程序是**两个数据区**，不会共享借阅记录。' }),
          ),
        ),
      );
      if (example.ratifications?.length) {
        add(wrapper, el('details', { class: 'rdl-demo-card' },
          el('summary', { text: '示例政策说明（3 条）' }),
          el('ul', { class: 'rdl-demo-points' }, example.ratifications.map((item) => el('li', { text: item.decision }))),
        ));
      }
    }
    add(wrapper, el('div', { class: 'rdl-demo-inline-action' },
      loaded
        ? el('button', { type: 'button', class: 'btn', dataset: { demoTab: 'trial' }, text: '我已经读完，去核对规则', on: { click: () => { ui.task = 'trial'; persist(); render(); focusTaskTitle(); } } })
        : el('button', { type: 'button', class: 'btn primary', dataset: { demoLoad: 'true', focusKey: 'load' }, disabled: busy, text: busy ? '载入中…' : '载入这份示例说明', on: { click: () => void act('load-interpretation') } }),
    ));
    return wrapper;
  }

  // ---------------------------------------------------------------------------
  // 任务 2：核对与试用
  // ---------------------------------------------------------------------------
  function renderTrialTask() {
    const proto = session?.prototype;
    const loaded = session?.facts?.interpretationLoaded === true;
    const wrapper = el('div', { class: 'rdl-demo-task-body' });
    add(wrapper, 
      el('h3', { class: 'rdl-demo-task-title', dataset: { taskTitle: 'trial' }, text: TASK_COPY.trial.title }),
      el('p', { class: 'rdl-demo-lead', text: TASK_COPY.trial.lead }),
    );
    const trialTask = session?.journey?.tasks?.find((task) => task.id === 'trial');
    add(wrapper, el('ul', { class: 'rdl-demo-evidence' }, (trialTask?.evidence ?? []).map((line) => el('li', { text: line }))));
    if (!loaded) {
      add(wrapper, el('p', { class: 'rdl-demo-empty', text: '先在上面“了解业务”里载入示例说明，才能执行借还。' }));
      return wrapper;
    }

    const actor = proto.actor ?? null;
    const isReader = (actor?.roles ?? []).includes('role.reader');
    const isAdmin = (actor?.roles ?? []).includes('role.admin');
    const books = ui.search.rows ?? proto.rows.books ?? [];
    const myLoans = proto.rows.myLoans ?? [];
    const allLoans = proto.rows.allLoans ?? [];
    const activeCount = myLoans.filter((row) => !row.returned).length;
    const limit = session.requirements.limit;
    const day = proto.world['library.simulatedNowDay'];

    const actorSelect = el('select', {
      id: 'rdl-demo-actor', dataset: { demoInput: 'actor', focusKey: 'actor' }, disabled: busy,
      on: { change: (event) => void runPrototype('select-actor', { actorKey: event.target.value }) },
    }, (proto.actors ?? []).map((item) => el('option', { value: item.key, text: item.label ?? item.name, selected: item.key === proto.actorKey })));

    const searchInput = el('input', {
      id: 'rdl-demo-search', type: 'search', placeholder: '例如：算法、陈立', dataset: { demoInput: 'keyword', focusKey: 'keyword' },
      value: ui.keyword, disabled: busy,
      on: { keydown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void refreshSearch({ reason: 'manual' }); } } },
    });

    add(wrapper, 
      el('div', { class: 'rdl-demo-card' },
        el('div', { class: 'rdl-demo-row' },
          el('label', { for: 'rdl-demo-actor', text: '当前演示身份' }), actorSelect,
          el('span', { class: 'rdl-demo-muted', text: actor?.description ?? '' }),
        ),
        el('div', { class: 'rdl-demo-row' },
          el('label', { for: 'rdl-demo-search', text: '按书名或作者搜索' }), searchInput,
          el('button', { type: 'button', class: 'btn small', dataset: { demoPrototype: 'search', focusKey: 'search' }, disabled: busy, text: '搜索', on: { click: () => void refreshSearch({ reason: 'manual' }) } }),
          el('button', { type: 'button', class: 'btn small ghost', dataset: { demoPrototype: 'search-reset', focusKey: 'search-reset' }, disabled: busy, text: '显示全部', on: { click: () => { ui.keyword = ''; ui.search = { ...ui.search, rows: proto.rows.books ?? [] }; persist(); render(); document.querySelector('[data-focus-key="search-reset"]')?.focus(); } } }),
          el('span', { class: 'rdl-demo-muted', dataset: { demoSearchScope: 'true' }, text: ui.search.applied !== null ? `当前列表：${ui.search.applied ? `关键词“${ui.search.applied}”` : '全部书目'}` : '当前列表：全部书目' }),
        ),
        el('div', { class: 'rdl-demo-row' },
          el('label', { for: 'rdl-demo-day', text: '模拟当前天' }),
          el('input', { id: 'rdl-demo-day', type: 'number', min: '0', max: '3650', step: '1', value: String(day), dataset: { demoInput: 'day', focusKey: 'day' }, disabled: busy }),
          el('button', { type: 'button', class: 'btn small', dataset: { demoPrototype: 'set-day' }, disabled: busy, text: '设为该天', on: { click: () => {
            const input = root.querySelector('[data-demo-input="day"]');
            const value = Number(input?.value);
            if (!Number.isSafeInteger(value) || value < 0) { setFeedback('请输入 0 或更大的整数天。', 'error'); render(); return; }
            void runPrototype('command', { actionId: 'library.set-simulated-current-day', value }).then(() => setFeedback(`已把模拟当前天设为第 ${value} 天。`, 'ok'));
          } } }),
          el('button', { type: 'button', class: 'btn small ghost', dataset: { demoPrototype: 'day-30' }, disabled: busy, text: '第 30 天', on: { click: () => void runPrototype('command', { actionId: 'library.set-simulated-current-day', value: 30 }).then(() => setFeedback('已设为第 30 天：借出满 30 天还不提醒。', 'ok')) } }),
          el('button', { type: 'button', class: 'btn small ghost', dataset: { demoPrototype: 'day-31' }, disabled: busy, text: '第 31 天', on: { click: () => void runPrototype('command', { actionId: 'library.set-simulated-current-day', value: 31 }).then(() => setFeedback('已设为第 31 天：借出满 31 天起显示逾期提醒。', 'ok')) } }),
        ),
        isReader
          ? el('p', { class: 'rdl-demo-quota', tabindex: '-1', dataset: { demoQuota: 'true', focusKey: 'quota' }, text: `${actor.name} 当前未归还 ${activeCount} 本 / 上限 ${limit} 本` })
          : el('p', { class: 'rdl-demo-muted', text: '当前身份是管理员：可以查看全部借阅记录，但不能借书或代读者归还。' }),
      ),
      el('div', { class: 'rdl-demo-card' },
        el('h4', { text: '书目' }),
        el('ul', { class: 'rdl-demo-books', dataset: { demoList: 'books' } },
          books.length
            ? books.map((book) => {
                const borrowable = book.availability === '可借' && isReader && activeCount < limit;
                const blockedReason = !isReader ? '当前身份不能借书' : book.availability !== '可借' ? '这本书已经借出' : activeCount >= limit ? `已达上限 ${limit} 本` : null;
                return el('li', { class: 'rdl-demo-book', dataset: { demoBook: book.id } },
                  el('div', {},
                    el('strong', { text: book.title }),
                    el('span', { class: 'rdl-demo-muted', text: ` · ${book.author}` }),
                  ),
                  el('div', { class: 'rdl-demo-book-foot' },
                    el('span', { class: `rdl-demo-pill ${book.availability === '可借' ? 'is-ok' : 'is-warn'}`, text: book.availability }),
                    el('button', {
                      type: 'button', class: 'btn small', dataset: { demoPrototype: 'borrow', bookId: book.id, focusKey: `borrow-${book.id}` },
                      disabled: busy || !borrowable,
                      title: blockedReason ?? `借阅《${book.title}》`,
                      text: '借阅',
                      on: { click: () => void borrow(book) },
                    }),
                  ),
                );
              })
            : el('li', { class: 'rdl-demo-empty', text: ui.search.applied ? '没有匹配的书目，换一个关键词试试。' : '当前没有书目。' }),
        ),
      ),
      el('div', { class: 'rdl-demo-card' },
        el('div', { class: 'rdl-demo-row rdl-demo-row-between' },
          el('h4', { text: '我的借阅' }),
          isReader ? el('span', { class: 'rdl-demo-muted', text: `当前未归还 ${activeCount} 本 / 上限 ${limit} 本` }) : null,
        ),
        isReader
          ? (myLoans.length
              ? el('table', { class: 'rdl-demo-table' },
                  el('thead', {}, el('tr', {}, el('th', { text: '书名' }), el('th', { text: '借阅日' }), el('th', { text: '状态' }), el('th', { text: '操作' }))),
                  el('tbody', { dataset: { demoList: 'my-loans' } }, myLoans.map((row) => {
                    const overdue = proto.overdue?.[row.id];
                    return el('tr', { dataset: { demoLoan: row.id } },
                      el('td', { text: row.title ?? row.bookTitle }),
                      el('td', { text: `第 ${row.borrowedAtDay} 天` }),
                      el('td', {},
                        el('span', { class: row.returned ? 'rdl-demo-muted' : 'rdl-demo-ok', text: row.returned ? '已归还' : '未归还' }),
                        !row.returned && overdue?.overdueReminderVisible ? el('span', { class: 'rdl-demo-danger', text: ' · 逾期提醒' }) : null,
                      ),
                      el('td', {}, row.returned
                        ? el('span', { class: 'rdl-demo-muted', text: '—' })
                        : el('button', {
                            type: 'button', class: 'btn small ghost', dataset: { demoPrototype: 'return', bookId: row.bookId, recordId: row.id, focusKey: `return-${row.id}` },
                            disabled: busy || !isReader, title: `归还《${row.title ?? row.bookTitle}》`, text: '归还',
                            on: { click: () => void giveBack(row) },
                          })),
                    );
                  })),
                )
              : el('p', { class: 'rdl-demo-empty', text: '当前身份还没有借阅记录。' }))
          : el('p', { class: 'rdl-demo-muted', text: '管理员没有读者借阅记录。' }),
      ),
      isAdmin
        ? el('div', { class: 'rdl-demo-card' },
            el('h4', { text: '全部借阅记录（管理员）' }),
            allLoans.length
              ? el('table', { class: 'rdl-demo-table' },
                  el('thead', {}, el('tr', {}, el('th', { text: '记录' }), el('th', { text: '书名' }), el('th', { text: '借阅人' }), el('th', { text: '借阅日' }), el('th', { text: '状态' }))),
                  el('tbody', { dataset: { demoList: 'all-loans' } }, allLoans.map((row) => el('tr', {},
                    el('td', { text: row.id }),
                    el('td', { text: row.title ?? row.bookTitle }),
                    el('td', { text: row.borrowerId }),
                    el('td', { text: `第 ${row.borrowedAtDay} 天` }),
                    el('td', { text: row.returned ? '已归还' : '未归还' }),
                  ))),
                )
              : el('p', { class: 'rdl-demo-empty', text: '还没有任何借阅记录。' }),
          )
        : null,
    );
    return wrapper;
  }

  async function borrow(book) {
    const before = (session.prototype.rows.myLoans ?? []).filter((row) => !row.returned).length;
    const limit = session.requirements.limit;
    const next = await runPrototype('command', { actionId: 'library.borrow', bookId: book.id });
    const observation = next?.result?.observation;
    if (!observation) return;
    if (observation.status === 'allowed') {
      setFeedback(`已借阅《${book.title}》，现在已借 ${before + 1}/${limit} 本。`, 'ok');
    } else if (observation.status === 'denied') {
      const notices = (observation.notices ?? []).join(' ');
      setFeedback(`《${book.title}》没有借成：当前已借 ${before}/${limit} 本上限，${notices || '这本书当前不可借'} 归还后可再借。`, 'error');
    } else {
      setFeedback(`《${book.title}》没有借成：${(observation.notices ?? []).join(' ') || '规格阻止了这次操作'}。`, 'error');
    }
    render();
    restoreFocusToBook(book.id, 'borrow');
  }

  async function giveBack(row) {
    const limit = session.requirements.limit;
    const before = (session.prototype.rows.myLoans ?? []).filter((item) => !item.returned).length;
    const next = await runPrototype('command', { actionId: 'library.return', bookId: row.bookId });
    const observation = next?.result?.observation;
    if (!observation) return;
    const title = row.title ?? row.bookTitle;
    if (observation.status === 'allowed') {
      setFeedback(`已归还《${title}》，现在已借 ${Math.max(0, before - 1)}/${limit} 本，这本可以再借。`, 'ok');
    } else {
      setFeedback(`《${title}》没有归还成功：${(observation.notices ?? []).join(' ') || '只能归还自己名下未归还的记录'}。`, 'error');
    }
    render();
    // 归还后那一行的按钮消失：焦点落到额度行（展示最新本数）。
    root.querySelector('[data-focus-key="quota"]')?.focus?.();
  }

  function restoreFocusToBook(bookId, action) {
    // 借阅成功后按钮会变成禁用/消失：焦点落到显示结果的额度行，保证键盘用户不丢位置。
    const quota = root.querySelector('[data-focus-key="quota"]');
    const feedbackEl = root.querySelector('[data-demo-feedback="true"]');
    (quota ?? feedbackEl)?.focus?.();
  }

  // ---------------------------------------------------------------------------
  // 任务 3：确认规则
  // ---------------------------------------------------------------------------
  function renderConfirmTask() {
    const requirements = session?.requirements ?? {};
    const rules = requirements.rules ?? [];
    const debts = requirements.debts ?? [];
    const validation = requirements.validation;
    const approval = requirements.approval;
    const run = requirements.run;
    const wrapper = el('div', { class: 'rdl-demo-task-body' });
    add(wrapper, 
      el('h3', { class: 'rdl-demo-task-title', dataset: { taskTitle: 'confirm', tabindex: '-1' }, text: TASK_COPY.confirm.title }),
      el('p', { class: 'rdl-demo-lead', text: TASK_COPY.confirm.lead }),
      el('div', { class: 'rdl-demo-facts-row', dataset: { demoReviewState: 'true' } },
        fact('当前规则', requirements.limit ? `每位读者最多同时借 ${requirements.limit} 本` : '尚未载入'),
        fact('检查', validation ? (validation.publishable ? '当前候选已通过检查' : '当前候选没通过检查') : '还没有检查'),
        fact('确认', approval?.current ? `当前版本已确认（${formatTime(approval.recordedAt)}）` : approval ? '此前的确认已失效' : '还没有确认'),
        fact('正式运行', run ? (run.passed ? `通过 · ${run.scenarioCount} 个场景${run.current ? '' : '（历史）'}` : '未通过') : '还没有运行'),
      ),
    );

    // 业务原话 / 当前规则 / 边界例子 并排
    add(wrapper, el('div', { class: 'rdl-demo-card' },
      el('h4', { text: '业务原话对照当前规则' }),
      rules.length
        ? el('ul', { class: 'rdl-demo-rules' }, rules.map((rule) => el('li', { class: 'rdl-demo-rule', dataset: { demoRule: rule.id } },
            el('div', { class: 'rdl-demo-rule-current' },
              el('span', { class: 'rdl-demo-muted', text: '当前规则' }),
              el('p', { class: 'rdl-demo-rule-sentence', text: rule.sentence }),
            ),
            el('div', { class: 'rdl-demo-rule-basis' },
              el('span', { class: 'rdl-demo-muted', text: '业务原话' }),
              rule.basis?.gap
                ? el('p', { class: 'rdl-demo-danger', dataset: { demoBasisGap: rule.id }, text: rule.basis.gap })
                : el('blockquote', { class: 'rdl-demo-quote', text: quoteOf(rule) ?? '（这条规则在当前来源里没有可显示的原话）' }),
              (rule.basis?.refs ?? []).length > 1
                ? el('ul', { class: 'rdl-demo-basis-refs' }, rule.basis.refs.map((ref) => el('li', { class: ref.historical ? 'rdl-demo-muted' : '' },
                    el('span', { text: `${ref.historical ? '历史依据' : '当前依据'}：${ref.quote ?? '（找不到对应原话）'}` }),
                  )))
                : null,
            ),
            rule.boundaryCases?.length
              ? el('details', { class: 'rdl-demo-basis' },
                  el('summary', { text: `${rule.boundaryCases.length} 条边界例子` }),
                  el('ul', { class: 'rdl-demo-cases' }, rule.boundaryCases.map((item) => el('li', { text: `${item.id}（${(item.versions ?? []).join(' / ')}）${item.note ? `：${item.note}` : ''}` }))),
                )
              : null,
          )))
        : el('p', { class: 'rdl-demo-empty', text: '还没有载入规则。请先在“了解业务”里载入示例说明。' }),
    ));

    // 待审期望变更：before → after，依据，决定
    if (debts.length) {
      add(wrapper, el('div', { class: 'rdl-demo-card', dataset: { demoDebts: String(debts.length) } },
        el('h4', { text: `还没有确认的部分（${debts.length} 项）` }),
        el('p', { class: 'rdl-demo-muted', text: '系统不会替你同意。接受或拒绝都要写一句你的判断，并选择你依据的当前来源。' }),
        debts.map((debt) => renderDebt(debt)),
      ));
    }

    // 确认表单：所有入口最终都调用同一个 submitReview
    add(wrapper, renderReviewForm());
    return wrapper;
  }

  function renderDebt(debt) {
    const draftEntry = draft.debtDrafts[`${debt.debtId}\u0000${debt.afterHash}`] ?? { decision: null, reviewText: '', basisSourceIds: [] };
    const key = `${debt.debtId}\u0000${debt.afterHash}`;
    const fieldId = `debt-${debt.debtId.slice(0, 8)}`;
    const error = ui.fieldErrors[`debt:${debt.debtId}`];
    const card = el('div', { class: 'rdl-demo-debt', dataset: { demoDebt: debt.debtId } },
      el('p', { class: 'rdl-demo-debt-reason', text: debt.reasonZh ?? debt.reason }),
      el('div', { class: 'rdl-demo-expectation' },
        el('div', { class: 'rdl-demo-expectation-col' },
          el('span', { class: 'rdl-demo-muted', text: '之前的期望' }),
          debt.expectation?.beforeAvailable === false
            ? el('p', { class: 'rdl-demo-warn', dataset: { demoBeforeMissing: debt.debtId }, text: debt.expectation.note })
            : el('pre', { class: 'rdl-demo-expectation-value', dataset: { demoBefore: debt.debtId }, text: summarizeExpect(debt.expectation?.before) }),
        ),
        el('div', { class: 'rdl-demo-expectation-col' },
          el('span', { class: 'rdl-demo-muted', text: '现在的期望（观察值，不是结论）' }),
          el('pre', { class: 'rdl-demo-expectation-value', dataset: { demoAfter: debt.debtId }, text: summarizeExpect(debt.expectation?.after) }),
        ),
      ),
      debt.sourceRefs?.length
        ? el('div', { class: 'rdl-demo-card' },
            el('span', { class: 'rdl-demo-muted', text: '这次变更依据的当前来源' }),
            el('ul', { class: 'rdl-demo-basis-refs' }, debt.sourceRefs.map((ref) => el('li', { text: `${ref.quote ?? ''}（${ref.sourceId}，第 ${ref.span?.start ?? '?'}–${ref.span?.end ?? '?'} 字符）` }))),
          )
        : el('p', { class: 'rdl-demo-warn', text: '这条变更缺少可显示的依据来源；请先核对来源，再决定接受或拒绝。' }),
      el('fieldset', { class: 'rdl-demo-fieldset' },
        el('legend', { text: '我依据的当前来源（至少一条）' }),
        (debt.basisCandidates ?? []).map((candidate) => el('label', { class: 'rdl-demo-check' },
          el('input', {
            type: 'checkbox', value: candidate.sourceId, dataset: { demoBasis: `${debt.debtId}:${candidate.sourceId}`, focusKey: `basis-${debt.debtId}-${candidate.sourceId}` },
            checked: (draftEntry.basisSourceIds ?? []).includes(candidate.sourceId),
            'aria-invalid': error?.basis ? 'true' : null,
            'aria-describedby': error?.basis ? `${fieldId}-basis-error` : null,
            on: { change: (event) => {
              const set = new Set(draftEntry.basisSourceIds ?? []);
              if (event.target.checked) set.add(candidate.sourceId);
              else set.delete(candidate.sourceId);
              draftEntry.basisSourceIds = [...set];
              draft.debtDrafts[key] = draftEntry;
              persist();
            } },
          }),
          el('span', { text: `${candidate.isFeedback ? '新反馈' : candidate.kind === 'feedback' ? '反馈来源' : '原始说明'}：${candidate.excerpt.slice(0, 90)}…` }),
        )),
        error?.basis ? el('p', { class: 'rdl-demo-error', id: `${fieldId}-basis-error`, role: 'alert', text: error.basis }) : null,
      ),
      el('label', { class: 'rdl-demo-field' }, el('span', { text: '你的判断（会保存成审阅依据）' }),
        el('textarea', {
          rows: '2', dataset: { demoDebtText: debt.debtId, focusKey: `debt-text-${debt.debtId}` },
          'aria-invalid': error?.text ? 'true' : null,
          'aria-describedby': error?.text ? `${fieldId}-text-error` : null,
          on: { input: (event) => { draftEntry.reviewText = event.target.value; draft.debtDrafts[key] = draftEntry; persist(); } },
        }, draftEntry.reviewText ?? ''),
        error?.text ? el('p', { class: 'rdl-demo-error', id: `${fieldId}-text-error`, role: 'alert', text: error.text }) : null,
      ),
      el('div', { class: 'rdl-demo-row' },
        el('button', {
          type: 'button', class: 'btn small', dataset: { demoDebtAccept: debt.debtId },
          disabled: busy,
          text: '接受这条期望变更',
          on: { click: () => void submitDebtDecision(debt, 'accepted') },
        }),
        el('button', {
          type: 'button', class: 'btn small ghost', dataset: { demoDebtReject: debt.debtId },
          disabled: busy,
          text: '不同意这条期望变更',
          on: { click: () => void submitDebtDecision(debt, 'rejected') },
        }),
      ),
      debt.decision
        ? el('p', { class: `rdl-demo-pill ${debt.decision.decision === 'accepted' ? 'is-ok' : 'is-warn'}`, text: `你已经记录过意见：${debt.decision.decision === 'accepted' ? '接受' : '不同意'} · ${debt.decision.reviewText}` })
        : null,
    );
    return card;
  }

  function summarizeExpect(expect) {
    if (!expect) return '（没有可显示的内容）';
    const lines = [];
    if (expect.status) lines.push(`结果：${expect.status === 'allowed' ? '允许' : expect.status === 'denied' ? '拒绝' : '被阻止'}`);
    if (Array.isArray(expect.notices) && expect.notices.length) lines.push(`说明：${expect.notices.join(' ')}`);
    const records = expect.state?.['library.records'];
    if (Array.isArray(records)) {
      const active = records.filter((row) => row.returned !== true);
      lines.push(`未归还：${active.length} 条（${active.map((row) => row.bookTitle ?? row.bookId).join('、') || '无'}）`);
      const books = expect.state?.['library.books'] ?? [];
      const borrowed = books.filter((row) => row.availability !== '可借').map((row) => row.title);
      if (borrowed.length) lines.push(`已借出：${borrowed.join('、')}`);
    }
    return lines.join('\n');
  }

  async function submitDebtDecision(debt, decision) {
    const key = `${debt.debtId}\u0000${debt.afterHash}`;
    const entry = draft.debtDrafts[key] ?? { decision: null, reviewText: '', basisSourceIds: [] };
    ui.fieldErrors = {};
    if (!(entry.basisSourceIds ?? []).length) {
      ui.fieldErrors[`debt:${debt.debtId}`] = { ...(ui.fieldErrors[`debt:${debt.debtId}`] ?? {}), basis: '请至少选择一条你依据的当前来源。' };
    }
    if (!String(entry.reviewText ?? '').trim()) {
      ui.fieldErrors[`debt:${debt.debtId}`] = { ...(ui.fieldErrors[`debt:${debt.debtId}`] ?? {}), text: '请用一句话写下你的判断（为什么接受或不同意）。' };
    }
    if (Object.keys(ui.fieldErrors).length) {
      announce('这条审阅还缺少必要内容：请看字段旁的说明。', 'error');
      render();
      root.querySelector(`[data-demo-debt="${debt.debtId}"] input[aria-invalid="true"], [data-demo-debt="${debt.debtId}"] textarea[aria-invalid="true"]`)?.focus();
      return;
    }
    const next = await act('review-expectation', {
      debtId: debt.debtId,
      decision,
      reviewText: entry.reviewText,
      basisSourceIds: entry.basisSourceIds,
    }, { note: decision === 'accepted' ? '已记录你的接受意见。' : '已记录你的不同意；这条变更仍然待处理。' });
    if (next) {
      delete draft.debtDrafts[key];
      persist();
    }
  }

  function renderReviewForm() {
    const approveAction = session.actions.find((item) => item.id === 'approve');
    const enabled = approveAction?.enabled === true;
    const errors = ui.fieldErrors;
    const hasErrors = Object.keys(errors).length > 0;
    return el('div', {
      class: 'rdl-demo-card rdl-demo-review',
      'aria-labelledby': 'rdl-demo-review-title',
      dataset: { demoReviewForm: 'true' },
    },
      el('h4', { id: 'rdl-demo-review-title', text: '由你确认当前版本' }),
      el('p', { class: 'rdl-demo-muted', text: '这是演示者自己的业务动作，不是客户验收。缺说明或缺勾选时不会提交任何批准。' }),
      hasErrors
        ? el('div', { class: 'rdl-demo-error-summary is-error', role: 'alert', dataset: { demoFormErrors: 'true' } },
            el('p', { text: '提交前还需要处理：' }),
            el('ul', {}, Object.entries(errors).map(([field, message]) => el('li', {}, el('a', { href: `#${fieldAnchor(field)}`, text: message })))),
          )
        : null,
      el('label', { class: 'rdl-demo-field' }, el('span', { text: '这次你核对到什么（必填）' }),
        el('textarea', {
          rows: '2', id: 'rdl-demo-review-text', dataset: { demoReviewText: 'true', focusKey: 'review-text' },
          placeholder: '例如：逐条对照了业务说明与当前规则，额度、归还与逾期都与原话一致。',
          'aria-invalid': errors.reviewText ? 'true' : null,
          'aria-describedby': errors.reviewText ? 'rdl-demo-review-text-error' : null,
          on: { input: (event) => { draft.reviewText = event.target.value; persist(); } },
        }, draft.reviewText ?? ''),
        errors.reviewText ? el('p', { class: 'rdl-demo-error', id: 'rdl-demo-review-text-error', role: 'alert', text: errors.reviewText }) : null,
      ),
      el('label', { class: 'rdl-demo-check' },
        el('input', {
          type: 'checkbox', dataset: { demoReviewCoverage: 'true', focusKey: 'review-coverage' },
          checked: draft.reviewChecks?.coverage === true,
          'aria-invalid': errors.reviewChecks ? 'true' : null,
          'aria-describedby': errors.reviewChecks ? 'rdl-demo-review-checks-error' : null,
          on: { change: (event) => { draft.reviewChecks = { ...(draft.reviewChecks ?? {}), coverage: event.target.checked }; persist(); } },
        }),
        el('span', { text: `我核对了当前来源是否覆盖每条规则（${session.requirements.sources.length} 个来源）` }),
      ),
      el('label', { class: 'rdl-demo-check' },
        el('input', {
          type: 'checkbox', dataset: { demoReviewObligations: 'true', focusKey: 'review-obligations' },
          checked: draft.reviewChecks?.obligations === true,
          'aria-invalid': errors.reviewChecks ? 'true' : null,
          on: { change: (event) => { draft.reviewChecks = { ...(draft.reviewChecks ?? {}), obligations: event.target.checked }; persist(); } },
        }),
        el('span', { text: '我核对了当前来源义务（每句话都有对应规则）' }),
      ),
      errors.reviewChecks ? el('p', { class: 'rdl-demo-error', id: 'rdl-demo-review-checks-error', role: 'alert', text: errors.reviewChecks }) : null,
      el('div', { class: 'rdl-demo-row' },
        el('button', {
          type: 'button', class: 'btn primary', dataset: { demoApprove: 'true', focusKey: 'approve' },
          disabled: busy || !enabled,
          title: approveAction?.enabled ? '' : (approveAction?.reason ?? '当前还不能确认'),
          text: enabled ? '确认当前规则' : `还不能确认：${approveAction?.reason ?? '先完成前面的步骤'}`,
          on: { click: () => void submitReview() },
        }),
        el('button', {
          type: 'button', class: 'btn ghost', dataset: { demoReviewSave: 'true' },
          disabled: busy,
          text: '先保存草稿，我还不确定',
          on: { click: () => { persist(); announce(persistence.ok ? '草稿已保存在本机；保存草稿不会产生任何批准。' : '草稿未能保存到本机，请保留本页。', persistence.ok ? 'ok' : 'error'); } },
        }),
      ),
      el('p', { class: 'rdl-demo-muted', text: persistence.ok ? '草稿会自动保存在本机；换版本后需要重新核对。' : '本机草稿保存不可用：刷新会丢失未提交内容。' }),
    );
  }

  function fieldAnchor(field) {
    if (field === 'reviewText') return 'rdl-demo-review-text';
    return 'rdl-demo-review-checks-error';
  }

  /** 所有批准入口的唯一实现：本地字段校验 → 焦点错误汇总 → 提交。 */
  async function submitReview() {
    ui.fieldErrors = {};
    const reviewText = String(draft.reviewText ?? '').trim();
    const checks = draft.reviewChecks ?? {};
    if (!reviewText) ui.fieldErrors.reviewText = '先用一句话写下你核对到了什么（不能是空的）。';
    if (!checks.coverage || !checks.obligations) ui.fieldErrors.reviewChecks = '请分别勾选“来源覆盖”和“来源义务”，缺一项都不能确认。';
    if (Object.keys(ui.fieldErrors).length) {
      announce('还没有提交：请先补齐审阅说明与两项确认。', 'error');
      render();
      const summary = root.querySelector('[data-demo-form-errors="true"]');
      if (summary) summary.setAttribute('tabindex', '-1');
      (summary ?? root.querySelector('[data-demo-review-text]'))?.focus?.();
      return;
    }
    await act('approve', {
      reviewText,
      confirmCoverage: checks.coverage === true,
      confirmObligations: checks.obligations === true,
    }, { note: '已记录你对当前版本的确认。' });
  }

  // ---------------------------------------------------------------------------
  // 任务 4：交给开发
  // ---------------------------------------------------------------------------
  function renderHandoffTask() {
    const development = session?.development ?? {};
    const preview = session?.requirements?.changePreview ?? null;
    const change = session?.requirements?.change;
    const wrapper = el('div', { class: 'rdl-demo-task-body' });
    add(wrapper, 
      el('h3', { class: 'rdl-demo-task-title', dataset: { taskTitle: 'handoff', tabindex: '-1' }, text: TASK_COPY.handoff.title }),
      el('p', { class: 'rdl-demo-lead', text: TASK_COPY.handoff.lead }),
      el('div', { class: 'rdl-demo-facts-row', dataset: { demoHandoffState: 'true' } },
        fact('当前版本', session?.requirements?.limit ? `每位读者最多同时借 ${session.requirements.limit} 本` : '尚未载入'),
        fact('规格包', development.package?.exported ? (development.package.current ? '已导出，且是当前版本' : '曾导出过，但不是当前版本') : '还没导出'),
        fact('交给开发', development.adoptedSameSpec ? '已采纳当前版本' : development.adopted ? '采纳过但不是当前版本' : '还没采纳'),
      ),
      el('div', { class: 'rdl-demo-row' },
        el('button', { type: 'button', class: 'btn', dataset: { demoFormal: 'export', focusKey: 'export' }, disabled: busy, text: '导出当前规格', on: { click: () => void formalExport() } }),
        el('button', { type: 'button', class: 'btn', dataset: { demoFormal: 'download' }, disabled: busy || !development.package?.exported, text: '下载规格（复算 SHA-256）', on: { click: () => void downloadPackage() } }),
        el('button', {
          type: 'button', class: 'btn primary', dataset: { demoFormal: 'adopt', focusKey: 'adopt' },
          disabled: busy || development.adoptedSameSpec || !(session?.facts?.approvalCurrent && session?.facts?.runCurrent),
          title: session?.facts?.approvalCurrent && session?.facts?.runCurrent ? '' : '先确认并运行当前版本',
          text: '交给开发（采纳当前版本）',
          on: { click: () => void adoptPackage() },
        }),
      ),
      el('p', { class: 'rdl-demo-muted', text: '采纳只是“决定按这个版本开发”，不等于客户验收，也不等于交付完成。' }),
    );

    // 可选分支：上限 3→4
    add(wrapper, el('div', { class: 'rdl-demo-card rdl-demo-optional', dataset: { demoOptionalBranch: 'true' } },
      el('h4', { text: '可选：把上限改成 4 本' }),
      el('p', { class: 'rdl-demo-muted', text: '不修改也可以交接。修改会保存一条新的业务来源，并使此前的确认与运行结果失效。' }),
      change
        ? el('p', { class: 'rdl-demo-pill is-warn', text: `已应用：${change.summary}。旧确认已失效，需要重新核对、检查、确认和运行。` })
        : null,
      preview
        ? renderPreview(preview)
        : el('button', {
            type: 'button', class: 'btn small', dataset: { demoPreviewStart: 'true', focusKey: 'preview-start' },
            disabled: busy || !(session.actions.find((item) => item.id === 'preview-limit-change')?.enabled),
            title: session.actions.find((item) => item.id === 'preview-limit-change')?.reason ?? '',
            text: '先看看影响（不会改动任何东西）',
            on: { click: () => void act('preview-limit-change', { text: '每位读者最多同时借 4 本', limit: 4 }, { note: '已生成预览：正式事实没有任何变化。' }) },
          }),
    ));
    return wrapper;
  }

  function renderPreview(preview) {
    if (preview.status === 'committed') {
      return el('div', { class: 'rdl-demo-diff', dataset: { demoPreview: preview.previewId } },
        el('p', { text: `已应用：上限 ${preview.fromLimit} → ${preview.toLimit} 本。` }),
        el('p', { class: 'rdl-demo-muted', text: '这条修改已经写入正式来源；不能通过删除历史冒充“没发生过”。' }),
      );
    }
    return el('div', { class: 'rdl-demo-diff', dataset: { demoPreview: preview.previewId } },
      el('p', { class: 'rdl-demo-diff-title', text: `预览：上限 ${preview.fromLimit} → ${preview.toLimit} 本` }),
      el('p', { class: 'rdl-demo-muted', text: '预览只在本机草稿里：正式来源、规则、确认与运行结果都还没有改变。' }),
      el('ul', { class: 'rdl-demo-points' },
        el('li', { text: '会保存一条新来源：“每位读者最多同时借 4 本”。' }),
        el('li', { text: `会改动：上限规则、借阅拒绝提示、上限边界例子（${preview.affectedExamples.filter((item) => item.kind === 'scenario').length} 个场景）。` }),
        el('li', { text: '会让此前的确认与正式运行结果失效，需要重新核对、检查、确认、运行。' }),
        el('li', { text: '不会改动：搜索、归还、读者隔离、逾期提醒。' }),
      ),
      preview.status === 'partial'
        ? el('p', { class: 'rdl-demo-danger', dataset: { demoPreviewPartial: 'true' }, text: `上次提交只完成了一部分（${(preview.completedPhases ?? []).map((phase) => PHASE_COPY[phase] ?? phase).join('、')}）。已保存的来源不会回滚；请核对后从失败阶段继续。` })
        : null,
      el('div', { class: 'rdl-demo-row' },
        el('button', {
          type: 'button', class: 'btn small ghost', dataset: { demoPreviewDiscard: 'true', focusKey: 'preview-discard' },
          disabled: busy,
          text: '取消预览（保持原样）',
          on: { click: () => void act('discard-change-preview', { previewId: preview.previewId }, { note: '已取消预览：正式事实保持原样。' }) },
        }),
        el('button', {
          type: 'button', class: 'btn primary', dataset: { demoPreviewCommit: 'true', focusKey: 'preview-commit' },
          disabled: busy,
          text: preview.status === 'partial' ? '从失败阶段继续应用' : '记录并应用这条修改',
          on: { click: () => void commitPreview(preview) },
        }),
      ),
    );
  }

  async function commitPreview(preview) {
    const payload = { previewId: preview.previewId };
    if (preview.status === 'partial' && session?.operation?.status && ['failed', 'interrupted', 'partial'].includes(session.operation.status)) {
      payload.resumeOf = session.operation.operationId;
    }
    await act('commit-limit-change', payload, { note: '已按阶段提交；请继续审阅、检查、确认并运行。' });
  }

  async function formalExport() {
    if (busy) return;
    const captured = captureFocus();
    busy = true;
    render();
    try {
      const view = await api.postJson(`/api/projects/${encodeURIComponent(session.projectId)}/requirements-model`, {
        action: 'export',
        expectedRevision: session.revision,
      });
      const file = view?.result?.packageV4FileEvidence;
      toast(file ? `已导出当前规格包（${file.fileName}）` : '已导出当前规格包', 'ok');
      setFeedback(file ? `已导出当前规格包；字节证据 ${shortHash(file.sha256)}。` : '已导出当前规格包。', 'ok');
      await refresh();
    } catch (error) {
      setFeedback(`导出没有完成：${businessError(error)}`, 'error');
    } finally {
      busy = false;
      render();
      restoreFocus(captured);
    }
  }

  async function downloadPackage() {
    if (busy) return;
    busy = true;
    render();
    try {
      const base = `/api/projects/${encodeURIComponent(session.projectId)}/requirements-model/package/download`;
      const response = await fetch(base, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const sidecar = await (await fetch(`${base}.sha256`, { cache: 'no-store' })).json();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      if (sidecar?.sha256 && hex !== sidecar.sha256) throw new Error('下载的字节与随包摘要不一致，请重新导出');
      const blob = new Blob([bytes], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = el('a', { href: url, download: sidecar?.fileName ?? 'requirements-package-v4.json' });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setFeedback(`已下载原字节并在浏览器里复算 SHA-256：${shortHash(hex)}。`, 'ok');
    } catch (error) {
      setFeedback(`下载没有完成：${businessError(error)}`, 'error');
    } finally {
      busy = false;
      render();
    }
  }

  async function adoptPackage() {
    if (busy) return;
    const captured = captureFocus();
    busy = true;
    render();
    try {
      const specHash = session.development.package.specHash ?? session.identity?.specHash;
      const result = await api.postJson(`/api/projects/${encodeURIComponent(session.projectId)}/requirements-model/adopt`, {
        expectedRevision: session.revision,
        expectedPins: { specHash },
        note: '演示会话：按当前已确认并运行通过的版本交给开发。',
      });
      setFeedback(`已采纳当前版本（开发输入 ${shortHash(result?.developmentInputHash)}）。这一步不等于客户验收。`, 'ok');
      await refresh();
    } catch (error) {
      setFeedback(`采纳没有完成：${businessError(error)}`, 'error');
    } finally {
      busy = false;
      render();
      restoreFocus(captured);
    }
  }

  // ---------------------------------------------------------------------------
  // 任务 5：试用交付
  // ---------------------------------------------------------------------------
  function renderDeliveryTask() {
    const development = session?.development ?? {};
    const implementation = development.implementation ?? {};
    const checks = development.checks ?? {};
    const preview = development.preview ?? {};
    const delivered = development.delivered ?? {};
    const wrapper = el('div', { class: 'rdl-demo-task-body' });
    add(wrapper, 
      el('h3', { class: 'rdl-demo-task-title', dataset: { taskTitle: 'delivery', tabindex: '-1' }, text: TASK_COPY.delivery.title }),
      el('p', { class: 'rdl-demo-lead', text: TASK_COPY.delivery.lead }),
      el('div', { class: 'rdl-demo-facts-row', dataset: { demoDeliveryState: 'true' } },
        fact('实现', implementation.built ? `已生成（${implementation.implementationMode}）` : '还没生成'),
        fact('业务配置', implementation.config ? `上限 ${implementation.config.maxActiveLoans} 本 · 逾期 ${implementation.config.overdueAfterDays} 天` : '—'),
        fact('硬检查', checks.present ? `${checks.ok ? '通过' : '未通过'} · ${checks.total} 项` : '还没运行'),
        fact('发布的不可变版本', preview.revision ?? '还没发布'),
        fact('工程交付', delivered.current ? `已确认（${formatTime(delivered.confirmedAt)}）` : delivered.verified ? '旧版本的确认，已不适用' : '还没确认'),
      ),
      el('p', { class: 'rdl-demo-warn', text: '独立程序从自己的空数据开始，和上面的规格预演不共享借阅记录。' }),
      el('div', { class: 'rdl-demo-row' },
        el('button', { type: 'button', class: 'btn', dataset: { demoAction: 'build', focusKey: 'build' }, disabled: busy || !(session.actions.find((item) => item.id === 'build')?.enabled), title: session.actions.find((item) => item.id === 'build')?.reason ?? '', text: '生成独立程序', on: { click: () => void act('build') } }),
        el('button', { type: 'button', class: 'btn', dataset: { demoAction: 'check-and-publish', focusKey: 'publish' }, disabled: busy || !(session.actions.find((item) => item.id === 'check-and-publish')?.enabled), title: session.actions.find((item) => item.id === 'check-and-publish')?.reason ?? '', text: '检查并发布程序', on: { click: () => void act('check-and-publish') } }),
        preview.url
          ? el('a', { class: 'btn', href: preview.url, target: '_blank', rel: 'noopener', dataset: { demoPreview: 'link', focusKey: 'open-program' }, text: '打开独立程序' })
          : el('span', { class: 'rdl-demo-muted', text: '发布之后这里会出现“打开独立程序”。' }),
        el('button', {
          type: 'button', class: 'btn primary', dataset: { demoFormal: 'deliver', focusKey: 'deliver' },
          disabled: busy || delivered.current || !preview.url,
          title: preview.url ? '' : '先发布程序',
          text: '确认演示交付',
          on: { click: () => void confirmDelivery() },
        }),
      ),
      el('p', { class: 'rdl-demo-muted', text: '“确认演示交付”是本地工程动作：说明这版程序已经做出来并检查过。它不是客户验收，也不代表有人已经在业务上接受了它。' }),
      renderTrialOpinion(),
    );
    return wrapper;
  }

  /** 业务试用意见：只保存在本机，明确标为试用者意见。 */
  function renderTrialOpinion() {
    const key = `aisep.rdlDemo.trialOpinion.${session.sessionId}`;
    const read = () => {
      try { return JSON.parse(window.localStorage.getItem(key) ?? 'null') ?? { verdict: null, note: '' }; } catch { return { verdict: null, note: '' }; }
    };
    const opinion = read();
    const write = (next) => {
      try {
        window.localStorage.setItem(key, JSON.stringify({ ...next, at: new Date().toISOString() }));
        setFeedback('已在本机记录你的试用意见（不是客户验收）。', 'ok');
      } catch {
        setFeedback('你的试用意见没能保存在本机（本地存储不可用）。', 'error');
      }
      render();
    };
    return el('div', { class: 'rdl-demo-card', dataset: { demoTrialOpinion: 'true' } },
      el('h4', { text: '你自己的试用意见（本机记录，不是客户验收）' }),
      el('div', { class: 'rdl-demo-row' },
        ['符合', '不符合', '没试完'].map((label) => el('button', {
          type: 'button', class: `btn small${opinion.verdict === label ? ' primary' : ' ghost'}`, dataset: { demoOpinion: label }, disabled: busy,
          text: label,
          on: { click: () => write({ verdict: label, note: opinion.note ?? '' }) },
        })),
      ),
      el('label', { class: 'rdl-demo-field' }, el('span', { text: '想补充的话' }),
        el('textarea', {
          rows: '2', dataset: { demoOpinionNote: 'true', focusKey: 'opinion-note' }, value: opinion.note ?? '',
          on: { change: (event) => write({ verdict: opinion.verdict ?? null, note: event.target.value }) },
        }, opinion.note ?? ''),
      ),
      opinion.verdict ? el('p', { class: 'rdl-demo-muted', text: `本机记录：${opinion.verdict}${opinion.at ? ` · ${formatTime(opinion.at)}` : ''}` }) : el('p', { class: 'rdl-demo-muted', text: '还没有记录意见。' }),
    );
  }

  async function confirmDelivery() {
    if (busy) return;
    const captured = captureFocus();
    busy = true;
    render();
    try {
      const result = await api.postJson(`/api/projects/${encodeURIComponent(session.projectId)}/deliver-confirm`, {});
      setFeedback(`演示交付已确认：${result?.delivery?.status ?? 'verified'}。这是工程交付状态，不是客户验收。`, 'ok');
      await refresh();
    } catch (error) {
      setFeedback(`交付确认没有完成：${businessError(error)}`, 'error');
    } finally {
      busy = false;
      render();
      restoreFocus(captured);
    }
  }

  // ---------------------------------------------------------------------------
  // 技术详情
  // ---------------------------------------------------------------------------
  function renderTechnical() {
    clear(techHost);
    const operation = session?.operation;
    techHost.append(el('details', {
      class: 'rdl-demo-card rdl-demo-card-tech',
      open: ui.showTechnical,
      on: { toggle: (event) => { ui.showTechnical = event.target.open; } },
    },
      el('summary', { text: '技术详情（会话、身份、哈希、运行阶段、事件）' }),
      el('dl', { class: 'rdl-demo-kv' },
        el('dt', { text: '会话' }), el('dd', { text: session.sessionId }),
        el('dt', { text: '项目' }), el('dd', { text: session.projectId }),
        el('dt', { text: '需求版本' }), el('dd', { text: String(session.revision) }),
        el('dt', { text: '规格哈希' }), el('dd', { text: session.identity?.specHash ?? '—' }),
        el('dt', { text: '来源集哈希' }), el('dd', { text: session.identity?.sourceSetHash ?? '—' }),
        el('dt', { text: '义务台账哈希' }), el('dd', { text: session.requirements.reviewContext?.ledgerHash ?? '—' }),
        el('dt', { text: 'provenance' }), el('dd', { text: JSON.stringify(session.provenance) }),
      ),
      operation
        ? el('div', { class: 'rdl-demo-operation', dataset: { demoOperationDetail: operation.operationId } },
            el('h4', { text: `最近一次操作：${operation.action}` }),
            el('p', { text: `状态 ${operation.status} · 阶段 ${PHASE_COPY[operation.phase] ?? operation.phase} · 已完成 ${(operation.completedPhases ?? []).map((phase) => PHASE_COPY[phase] ?? phase).join('、') || '无'}` }),
            operation.error ? el('p', { class: 'rdl-demo-danger', text: `${operation.error.code}：${operation.error.message}` }) : null,
          )
        : null,
      el('h4', { text: '动作历史' }),
      el('ul', { class: 'rdl-demo-history' },
        (session.history ?? []).slice(-12).reverse().map((entry) => el('li', { text: `${formatTime(entry.at)} · ${entry.action} · rev ${entry.revisionBefore} · ${entry.note}` })),
      ),
    ));
  }

  // ---------------------------------------------------------------------------
  // 总渲染
  // ---------------------------------------------------------------------------
  function render() {
    if (!session) {
      clear(root);
      root.append(el('p', { class: 'rdl-demo-empty', text: '没有可用的试用会话。' }));
      return;
    }
    if (ui.notice) {
      errorHost.hidden = false;
      clear(errorHost);
      errorHost.className = 'rdl-demo-notice';
      errorHost.append(el('p', { dataset: { demoNotice: 'true' }, text: ui.notice }));
    } else if (!errorText) {
      errorHost.hidden = true;
      errorHost.className = 'rdl-demo-error-summary';
      clear(errorHost);
    }
    const renderers = {
      source: renderSourceTask,
      trial: renderTrialTask,
      confirm: renderConfirmTask,
      handoff: renderHandoffTask,
      delivery: renderDeliveryTask,
    };
    if (!renderers[ui.task]) ui.task = session.journey?.activeTask ?? 'source';
    renderHeader();
    renderNav();
    renderActionBar();
    clear(taskHost);
    taskHost.dataset.demoTask = ui.task;
    taskHost.append((renderers[ui.task] ?? renderers.source)());
    if (ui.feedback) {
      taskHost.append(el('p', {
        class: `rdl-demo-feedback ${ui.feedback.tone === 'error' ? 'is-error' : ui.feedback.tone === 'ok' ? 'is-ok' : ''}`,
        role: 'status', 'aria-live': 'polite', tabindex: '-1',
        dataset: { demoFeedback: 'true', tone: ui.feedback.tone ?? 'info', focusKey: 'feedback' },
        text: ui.feedback.text,
      }));
    }
    if (errorText) {
      taskHost.append(el('p', { class: 'rdl-demo-status is-error', role: 'alert', dataset: { demoStatus: 'error' }, text: errorText }));
    }
    const blockers = session.journey?.blockers ?? [];
    if (blockers.length) {
      taskHost.append(el('div', { class: 'rdl-demo-blockers', dataset: { demoBlockers: String(blockers.length) } },
        el('h4', { text: '现在还缺什么' }),
        el('ul', {}, blockers.map((blocker) => el('li', { text: blocker.message }))),
      ));
    }
    renderTechnical();
    if (focusAfterKey) {
      const target = root.querySelector(`[data-focus-key="${focusAfterKey}"]`);
      focusAfterKey = null;
      target?.focus?.();
    }
  }

  // 初始化：读草稿（含基准变化判断与页面内提示）、修主行动、处理未完成请求
  loadDraft();
  ui.task = draft.task && DEMO_STAGES.some((stage) => stage.id === draft.task) ? draft.task : (session?.journey?.activeTask ?? 'source');
  ui.keyword = draft.keyword ?? '';
  if (session?.facts?.interpretationLoaded) {
    // 首屏沿用服务端的当前书目列表；搜索只在用户输入或世界变化后重新查询。
    ui.search.rows = session.prototype?.rows?.books ?? null;
  }
  render();
  // 由用户动作进入（开始/继续试用）时，把键盘焦点交给任务标题；直接打开页面则不抢焦点。
  if (focusOnStart) focusTaskTitle();
  if (draft.pendingOperation) void readPendingOperation();

  window.addEventListener('beforeunload', (event) => {
    persist();
    // 草稿已经自动保存在本机时，离开页面没有“真实未保存风险”，不应该弹确认框。
    if (persistence.ok) return undefined;
    if (draftHasUnsentWork(draft) || draft.pendingOperation) {
      event.preventDefault();
      event.returnValue = '';
      return '';
    }
    return undefined;
  });

  return {
    update(next) { setSession(next, { keepTask: true }); },
    refresh() { return refresh(); },
    destroy() { clear(container); },
    get session() { return session; },
    get task() { return ui.task; },
  };
}
