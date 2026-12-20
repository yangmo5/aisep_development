/* AISEP 需求空间页：中间需求（洞 / 义务 / 阶段 / 候选差异 / 证据）可视化与操作。
   纯浏览器 ESM；无构建、无第三方依赖、无外部资源。
   安全约定：服务端数据只用 textContent / 文本节点与 DOM 属性写入；不拼接 HTML 字符串。 */

const PROJECT_KEY = 'aisep.p1.project';
const THEME_KEY = 'aisep.workbench.theme';
const TEMPLATES_API = '/api/requirement-space/templates';
const spaceApi = (projectId) => `/api/projects/${encodeURIComponent(projectId)}/requirement-space`;
const AI_DRAFT_MAX_ATTEMPTS = 3;
const AI_REQUEST_TIMEOUT_MS = 240000;

const TABS = [
  { id: 'overview', label: '总览' },
  { id: 'holes', label: '未决项' },
  { id: 'obligations', label: '义务台账' },
  { id: 'stages', label: '阶段' },
  { id: 'candidates', label: '候选与差异' },
  { id: 'change', label: '变更与证据' },
];

const KIND_LABEL = { fragment: '结构洞', value: '取值洞', applicability: '适用性洞' };
const HOLE_STATUS_LABEL = {
  open: '待构造',
  undecided: '未决',
  resolved: '已决',
  deferred: '已延期',
  conflicted: '冲突',
  out_of_scope: '超出范围',
};
const OBLIGATION_KIND_LABEL = {
  decision: '决策',
  structure: '结构',
  observation: '观察',
  behavior: '行为',
  validation: '验证',
  'required-capability': '能力',
};
const OBLIGATION_STATUS_LABEL = { open: '未覆盖', covered: '已覆盖', deferred: '已延期', deactivated: '已由适用性解除' };
const STAGE_STATUS_LABEL = { blocked: '阻塞', ready: '可放行', emitted: '已编译产物' };
const OP_LABEL = { confirm: '确认', defer: '延期', retract: '撤回', replace: '改选', scopeChange: '展示变更', probe: '探测' };
const SOURCE_KIND_LABEL = {
  user_stated: '用户陈述',
  user_answer: '用户回答',
  feedback: '用户反馈',
  imported: '导入材料',
  illustrative_policy: '演示政策',
  environment: '环境事实',
  knowledge: '工程知识',
};
const CONDITION_LABEL = {
  nonEmpty: '非空',
  covered: '覆盖',
  stable: '稳定',
  authorized: '授权',
  evidenceReady: '证据',
  sourceCovered: '来源覆盖',
};
const SOURCE_OBLIGATION_KIND_LABEL = {
  behavior: '行为',
  policy: '政策',
  observation: '观察',
  quality: '质量',
  exception: '例外',
  scope: '范围',
  goal: '目标',
};
const SOURCE_OBLIGATION_STATUS_LABEL = { pending_review: '待审阅', confirmed: '已确认', deferred: '已延期' };
const FEEDBACK_ROUTE_LABEL = { decision: '决策', defer: '延期', presentation: '展示顺序', unsupported: '不支持' };
const FEEDBACK_CONFIDENCE_LABEL = { high: '高', medium: '中', low: '低' };

const state = {
  projectId: '',
  projects: [],
  view: null,
  hasSpace: false,
  templates: [],
  templateId: 'sales-space',
  activeTab: 'overview',
  status: { kind: 'info', text: '正在加载…', code: '' },
  busy: false,
  busyAction: '',
  picks: new Map(),
  notes: new Map(),
  deferTargets: new Map(),
  probeAssignment: new Map(),
  witnessStageId: null,
  witness: null,
  reopenPlan: null,
  focusHoleId: null,
  lastProbeHoleId: null,
  lastProbeEventId: '',
  pendingFocusTestId: '',
  filters: { stageId: '', kind: '', status: '' },
  ai: null,
  lastError: null,
  draft: {
    text: '',
    running: false,
    controller: null,
    startedAt: 0,
    elapsedMs: 0,
    timer: null,
    report: null,
    error: null,
    installError: null,
    installing: false,
  },
  aiAssist: new Map(),
  aiAnswers: new Map(),
  sourceFocusObligation: '',
  feedback: {
    text: '',
    running: false,
    proposal: null,
    proposalHash: null,
    meta: null,
    error: null,
    validation: null,
    applying: false,
    lastApplied: null,
    reopenPlan: null,
  },
  delivery: {
    results: new Map(),
    blobUrls: new Map(),
  },
};

const refs = {};

/* ---------------- 安全 DOM 构建 ---------------- */

function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = String(value);
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
      else if (key === 'on' && typeof value === 'object') {
        for (const [eventName, handler] of Object.entries(value)) node.addEventListener(eventName, handler);
      } else if (key === 'value') node.value = value;
      else if (key === 'selected' || key === 'disabled' || key === 'hidden' || key === 'checked') {
        node[key] = Boolean(value);
      } else node.setAttribute(key, String(value));
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

function chip(text, tone = '') {
  return h('span', { class: `space-chip${tone ? ` is-${tone}` : ''}`, text: text === undefined || text === null ? '—' : text });
}

function kv(label, value) {
  return h(
    'div',
    { class: 'space-kv' },
    h('span', { class: 'space-kv-label', text: label }),
    h('span', { class: 'space-kv-value' }, value === undefined || value === null || value === '' ? '—' : value),
  );
}

function idChips(ids, emptyText = '—') {
  const list = asArray(ids).filter((item) => item !== undefined && item !== null && item !== '');
  if (!list.length) return h('span', { class: 'space-muted', text: emptyText });
  return h('span', { class: 'space-chips' }, ...list.map((id) => chip(String(id), 'muted')));
}

function listSection(label, children) {
  return h('div', { class: 'space-kv-list' }, h('span', { class: 'space-kv-label', text: label }), h('div', { class: 'space-kv-value' }, ...children));
}

function details(summaryText, bodyNode) {
  return h('details', { class: 'space-details' }, h('summary', { text: summaryText }), bodyNode);
}

function preJson(value) {
  return h('pre', { class: 'space-pre', text: jsonPretty(value) });
}

/* ---------------- 格式化工具 ---------------- */

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function jsonPretty(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function canonicalJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function oneLine(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
}

function clip(value, maxLength = 320) {
  const text = oneLine(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function formatValue(value) {
  if (value === undefined) return '—';
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true（是）' : 'false（否）';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return oneLine(JSON.stringify(value));
}

function valueKey(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return oneLine(JSON.stringify(value));
}

function shortHash(hash) {
  if (typeof hash !== 'string' || !hash) return '—';
  return hash.length > 16 ? `${hash.slice(0, 12)}…${hash.slice(-4)}` : hash;
}

function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function stageOrderIndex(stageId) {
  const stages = asArray(state.view && state.view.stages);
  const index = stages.findIndex((stage) => stage.id === stageId);
  if (index < 0) return 9999;
  const order = stages[index] && stages[index].order;
  return typeof order === 'number' ? order : index;
}

function stageById(stageId) {
  return asArray(state.view && state.view.stages).find((stage) => stage.id === stageId) || null;
}

function stageLabel(stageId) {
  const stage = stageById(stageId);
  if (!stage) return stageId || '—';
  return stage.title || stage.id;
}

function findHole(holeId) {
  return asArray(state.view && state.view.holes).find((hole) => hole.id === holeId) || null;
}

function findDecision(decisionId) {
  return asArray(state.view && state.view.decisions).find((decision) => decision.id === decisionId) || null;
}

function authoritativeDecisionForHole(hole) {
  if (!hole) return null;
  if (hole.resolution && hole.resolution.decisionId) {
    const direct = findDecision(hole.resolution.decisionId);
    if (direct) return direct;
  }
  const decisions = asArray(state.view && state.view.decisions).filter((decision) => decision.holeId === hole.id && ['confirm', 'replace'].includes(decision.op));
  return decisions.length ? decisions[decisions.length - 1] : null;
}

function domainOf(hole) {
  return asArray(hole && hole.domain);
}

function currentPick(hole) {
  if (!hole) return null;
  if (state.picks.has(hole.id)) return state.picks.get(hole.id);
  if (hole.resolution && hole.resolution.value !== undefined) return hole.resolution.value;
  if (hole.selection && hole.selection.value !== undefined) return hole.selection.value;
  return null;
}

function pickLabel(hole, value) {
  if (value === undefined || value === null) return '—';
  const entry = domainOf(hole).find((item) => valueKey(item.value) === valueKey(value));
  return entry && entry.label ? entry.label : formatValue(value);
}

function holeIsActive(hole) {
  if (!hole) return false;
  if (typeof hole.active === 'boolean') return hole.active;
  const activeWhen = hole.activeWhen;
  if (!activeWhen || !activeWhen.holeId) return true;
  const dependency = findHole(activeWhen.holeId);
  const value = dependency ? currentPick(dependency) : undefined;
  return value !== undefined && valueKey(value) === valueKey(activeWhen.equals);
}

function holeStatusTone(status) {
  if (status === 'resolved') return 'ok';
  if (status === 'deferred') return 'warn';
  if (status === 'conflicted' || status === 'open') return 'bad';
  return 'muted';
}

function satisfiabilityTone(status) {
  if (status === 'sat') return 'ok';
  if (status === 'unsat') return 'bad';
  return 'warn';
}

function obligationTone(status) {
  if (status === 'covered') return 'ok';
  if (status === 'deferred') return 'warn';
  if (status === 'deactivated') return 'muted';
  return 'bad';
}

function stageTone(status) {
  if (status === 'emitted') return 'ok';
  if (status === 'ready') return 'info';
  return 'warn';
}

function stabilityTone(status) {
  if (status === 'stable') return 'ok';
  if (status === 'unstable') return 'bad';
  return 'warn';
}

function observerStatus(stage, observerId) {
  const stability = asObject(stage && stage.stability);
  if (asArray(stability.unstableObserverIds).includes(observerId)) return 'unstable';
  if (asArray(stability.unknownObserverIds).includes(observerId)) return 'unknown';
  if (stability.status === 'stable') return 'stable';
  return stability.status || 'unknown';
}

/* ---------------- HTTP ---------------- */

class SpaceApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || `HTTP ${status}`);
    this.name = 'SpaceApiError';
    this.status = status;
    this.code = code;
    this.diagnostics = Array.isArray(extra.diagnostics) ? extra.diagnostics : [];
    this.blockers = Array.isArray(extra.blockers) ? extra.blockers : [];
    this.attempts = Array.isArray(extra.attempts) ? extra.attempts : [];
  }
}

async function apiJson(pathname, options = {}) {
  const method = options.method || 'GET';
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 0;
  const externalSignal = options.signal || null;
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;
  const abortFromExternal = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', abortFromExternal, { once: true });
  }
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }
  const init = { method, headers: { Accept: 'application/json' }, signal: controller.signal };
  if (options.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  let response;
  let text = '';
  try {
    response = await fetch(pathname, init);
    text = await response.text();
  } catch (error) {
    if (externalSignal && externalSignal.aborted) {
      throw new SpaceApiError(0, 'REQUEST_ABORTED', '已取消等待 AI 响应（服务端可能仍在运行，本次结果不再采用）');
    }
    if (timedOut) {
      throw new SpaceApiError(0, 'MODEL_TIMEOUT', `等待超过 ${Math.round(timeoutMs / 1000)} 秒，已停止等待（服务端可能仍在运行）`);
    }
    if (error && error.name === 'AbortError') throw new SpaceApiError(0, 'REQUEST_ABORTED', '请求已中止');
    throw new SpaceApiError(0, 'NETWORK_ERROR', `无法连接服务：${error && error.message ? error.message : '未知错误'}`);
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', abortFromExternal);
  }
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!response.ok) {
    const rawError = json && json.error;
    const code = typeof rawError === 'string' ? rawError : (rawError && rawError.code) || (json && json.code) || `HTTP_${response.status}`;
    const message = (json && json.message) || (rawError && rawError.message) || text || `HTTP ${response.status}`;
    const diagnostics = Array.isArray(json && json.diagnostics) ? json.diagnostics : Array.isArray(rawError && rawError.diagnostics) ? rawError.diagnostics : [];
    const blockers = Array.isArray(json && json.blockers) ? json.blockers : Array.isArray(rawError && rawError.blockers) ? rawError.blockers : [];
    const attempts = Array.isArray(json && json.attempts) ? json.attempts : [];
    throw new SpaceApiError(response.status, code, message, { diagnostics, blockers, attempts });
  }
  return json;
}

/* ---------------- 状态区 ---------------- */

function setStatus(kind, text, code = '') {
  state.status = { kind, text: String(text === undefined || text === null ? '' : text), code: String(code || '') };
  paintStatus();
}

function paintStatus() {
  if (!refs.status) return;
  const { kind, text, code } = state.status;
  refs.status.className = `space-status is-${kind}`;
  if (kind === 'error') refs.status.textContent = `操作失败${code ? `〔${code}〕` : ''}：${text}`;
  else refs.status.textContent = text || '—';
  if (code) refs.status.dataset.code = code;
  else delete refs.status.dataset.code;
}

/* ---------------- 主题 ---------------- */

function applyStoredTheme() {
  let saved = 'light';
  try {
    saved = localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    saved = 'light';
  }
  document.documentElement.dataset.theme = saved;
  document.documentElement.style.colorScheme = saved;
  if (refs.themeBtn) refs.themeBtn.textContent = saved === 'dark' ? '浅色' : '深色';
}

function toggleTheme() {
  let next = 'dark';
  try {
    const saved = localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    next = saved === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
  } catch {
    next = 'dark';
  }
  applyStoredTheme();
}

/* ---------------- 状态同步 ---------------- */

function absorbViewResponse(response) {
  if (!response || typeof response !== 'object') return false;
  if (Array.isArray(response.templates)) state.templates = response.templates;
  const view = response.view;
  if (view && view.schema === 'aisep-rdl-space-view-error/1') {
    state.view = null;
    state.hasSpace = false;
    const error = asObject(view.error);
    setStatus('error', error.message || '读取需求空间视图失败', error.code || 'SPACE_VIEW_ERROR');
    return false;
  }
  if (view) {
    state.view = view;
    state.hasSpace = true;
    if (view.ai && typeof view.ai === 'object') state.ai = view.ai;
    if (!state.templates.length && view.templateId) state.templates = [{ id: view.templateId, title: view.templateId }];
  }
  // 顶层 ai 由 route 计算，优先级高于 service 视图内的 ai（configured 更准确）。
  if (response.ai && typeof response.ai === 'object') state.ai = response.ai;
  if (response.hasSpace === false) {
    state.view = null;
    state.hasSpace = false;
  }
  return Boolean(view);
}

async function reloadViewSilently() {
  if (!state.projectId) return;
  try {
    const response = await apiJson(spaceApi(state.projectId));
    absorbViewResponse(response);
  } catch {
    /* 静默失败：保留当前视图与错误提示 */
  }
}

function describeActionResult(action, response) {
  const result = asObject(response && response.result);
  if (action === 'probe') {
    const probe = asObject(result.probe);
    const candidateKey = probe.candidateKey || result.candidateKey;
    return candidateKey ? `（探测候选 ${candidateKey}，未改变业务状态）` : '（探测未改变业务状态）';
  }
  if (action === 'check-stage') {
    const stage = result.stageId ? stageById(result.stageId) : null;
    const readiness = asObject(stage && stage.readiness);
    if (readiness.ready === true) return '（阶段可放行）';
    const blockers = asArray(readiness.blockers);
    return `（阶段仍阻塞：${blockers.length ? `${blockers.length} 个 blocker` : '条件未满足'}）`;
  }
  if (action === 'emit-stage') {
    if (result.emitted === false) return `（未 Ready：返回 ${asArray(result.blockers).length} 个 blocker，未写产物）`;
    const artifact = asObject(result.artifact);
    return artifact.id ? `（产物 ${artifact.id}）` : '';
  }
  if (action === 'record-evidence') {
    const ids = asArray(result.evidenceIds);
    if (ids.length) return `（证据 ${ids.join('、')}，${result.ok === false ? '验证未通过' : '验证通过'}）`;
    const evidence = asObject(result.evidence);
    if (evidence.id) return `（证据 ${evidence.id}）`;
    return '';
  }
  if (action === 'retract' || action === 'replace' || action === 'reset' || action === 'change-presentation') {
    const plan = asObject(result.reopenPlan);
    const reopened = asArray(plan.reopenedStageIds);
    if (reopened.length) return `（重开阶段：${reopened.join('、')}）`;
    if (action === 'change-presentation') return '（仅展示顺序变化，不重开阶段）';
    return '';
  }
  if (action === 'initialize') return '（销售接单示例空间已建立）';
  if (action === 'select') return '（已记录选择，尚未确认）';
  if (action === 'confirm') return '（已写入正式决策）';
  if (action === 'defer') return '（已延期到后续阶段）';
  if (action === 'ai-assist') return '（AI 建议/解释，不是确认；未改洞状态）';
  if (action === 'draft-space') return '（AI 草稿，尚未安装）';
  if (action === 'install-draft') return '（已安装为项目需求空间）';
  if (action === 'review-source') return '（已记录来源审阅事件；阶段来源条件将在下次读取时重算）';
  if (action === 'feedback') return '（AI 反馈提案，未应用；空间未改变）';
  if (action === 'apply-feedback') return '（反馈已应用并重开相关阶段）';
  if (action === 'export-delivery') return '（交付包已生成；可在产物卡下载 JSON）';
  return '';
}

async function performAction(action, body, options = {}) {
  if (state.busy || !state.projectId) return null;
  const label = options.label || action;
  const focusTestId = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.testid || '' : '';
  state.busy = true;
  state.busyAction = action;
  render();
  try {
    const payload = { action, ...asObject(body) };
    if (options.expectedRevision !== undefined) payload.expectedRevision = options.expectedRevision;
    else if (state.view && Number.isInteger(state.view.revision)) payload.expectedRevision = state.view.revision;
    if (payload.expectedRevision === undefined) delete payload.expectedRevision;
    const response = await apiJson(spaceApi(state.projectId), { method: 'POST', body: payload });
    if (response && Array.isArray(response.templates)) state.templates = response.templates;
    if (response && response.view) {
      absorbViewResponse(response);
    } else if (response && response.hasSpace !== undefined) {
      absorbViewResponse(response);
    }
    const result = asObject(response && response.result);
    if (action === 'probe' && typeof result.recordedEventId === 'string' && result.recordedEventId) {
      state.lastProbeEventId = result.recordedEventId;
    }
    if (result.reopenPlan) state.reopenPlan = result.reopenPlan;
    else if (state.view && state.view.reopenPlan) state.reopenPlan = state.view.reopenPlan;
    state.lastError = null;
    setStatus('ok', `${label}成功${describeActionResult(action, response)}`);
    return response;
  } catch (error) {
    const code = error && error.code ? error.code : 'HTTP_ERROR';
    state.lastError = {
      code,
      message: (error && error.message) || '请求失败',
      diagnostics: Array.isArray(error && error.diagnostics) ? error.diagnostics : [],
      blockers: Array.isArray(error && error.blockers) ? error.blockers : [],
    };
    setStatus('error', (error && error.message) || '请求失败', code);
    if (code === 'SPACE_REVISION_CONFLICT' || code === 'SPACE_EXISTS' || code === 'SPACE_NOT_FOUND') {
      await reloadViewSilently();
    }
    return null;
  } finally {
    state.busy = false;
    state.busyAction = '';
    render();
    restoreFocus(focusTestId);
  }
}

function restoreFocus(testId) {
  if (!testId) return;
  const target = findByTestId(testId);
  if (target && typeof target.focus === 'function') {
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* 忽略焦点恢复失败 */
    }
  }
}

function findByTestId(testId) {
  if (!testId) return null;
  const nodes = document.querySelectorAll('[data-testid]');
  for (const node of nodes) if (node.dataset && node.dataset.testid === testId) return node;
  return null;
}

/* ---------------- 项目与模板 ---------------- */

function readStoredProject() {
  try {
    return localStorage.getItem(PROJECT_KEY) || '';
  } catch {
    return '';
  }
}

function persistProject() {
  try {
    if (state.projectId) localStorage.setItem(PROJECT_KEY, state.projectId);
    else localStorage.removeItem(PROJECT_KEY);
  } catch {
    /* localStorage 不可用时忽略 */
  }
}

function readInitialProject() {
  try {
    const query = new URLSearchParams(window.location.search);
    const fromQuery = query.get('project');
    if (fromQuery) return fromQuery;
  } catch {
    /* 忽略 URL 解析失败 */
  }
  return readStoredProject();
}

function syncProjectSelect() {
  if (!refs.projectSelect) return;
  const nodes = state.projects.map((project) => h('option', { value: project.id, text: `${project.title || project.id}（${project.id}）` }));
  const expected = state.projects.length;
  if (Number(refs.projectSelect.dataset.count || -1) !== expected) {
    clearNode(refs.projectSelect);
    refs.projectSelect.appendChild(h('option', { value: '', text: state.projects.length ? '（选择一个项目）' : '（还没有项目）' }));
    for (const node of nodes) refs.projectSelect.appendChild(node);
    refs.projectSelect.dataset.count = String(expected);
  }
  const hasCurrent = state.projects.some((project) => project.id === state.projectId);
  if (state.projectId && !hasCurrent) {
    refs.projectSelect.appendChild(h('option', { value: state.projectId, text: state.projectId }));
  }
  refs.projectSelect.value = state.projectId || '';
}

async function loadProjects(initialProject) {
  try {
    const response = await apiJson('/api/projects');
    state.projects = asArray(response && response.projects).map((project) => ({ id: project.id, title: project.title || project.id }));
  } catch (error) {
    state.projects = [];
    setStatus('error', (error && error.message) || '读取项目列表失败', error && error.code ? error.code : 'PROJECT_LIST_FAILED');
  }
  if (!state.projectId) state.projectId = initialProject || '';
  syncProjectSelect();
}

async function loadTemplates() {
  try {
    const response = await apiJson(TEMPLATES_API);
    const list = Array.isArray(response) ? response : asArray(response && response.templates);
    state.templates = list
      .filter((template) => template && typeof template === 'object' && typeof template.id === 'string')
      .map((template) => ({ id: template.id, title: template.title || template.id, description: template.description || '' }));
  } catch (error) {
    if (!state.templates.length) {
      state.templates = [{ id: 'sales-space', title: '销售接单示例空间', description: '缺货接单与订单回看的贯穿示例；其中“库存非负”仅为 v2 demo 假设，不是现行业务政策，v4.1 语义见 opt-in seed。' }];
      setStatus('info', `模板接口暂不可用（${error && error.code ? error.code : 'TEMPLATES_UNAVAILABLE'}），使用内置示例模板说明。`);
    }
  }
  if (!state.templates.some((template) => template.id === state.templateId)) {
    state.templateId = state.templates.length ? state.templates[0].id : 'sales-space';
  }
}

async function loadSpace(options = {}) {
  if (!state.projectId) {
    state.view = null;
    state.hasSpace = false;
    if (!options.silent) setStatus('info', '请选择项目后读取需求空间。');
    render();
    return;
  }
  if (!options.silent) setStatus('info', `正在读取项目 ${state.projectId} 的需求空间…`);
  try {
    const response = await apiJson(spaceApi(state.projectId));
    const isErrorView = Boolean(response && response.view && response.view.schema === 'aisep-rdl-space-view-error/1');
    const hasSpace = absorbViewResponse(response);
    if (isErrorView) {
      /* absorbViewResponse 已把服务端 code/message 写入状态区，不再覆盖。 */
    } else if (!hasSpace) {
      if (!state.templates.length) await loadTemplates();
      setStatus('info', '该项目还没有需求空间。可以建立示例需求空间（销售接单）开始试用。');
    } else if (state.view) {
      setStatus('ok', `已读取需求空间（revision ${state.view.revision}）：${state.view.space && state.view.space.title ? state.view.space.title : state.view.spaceId}`);
    }
  } catch (error) {
    state.view = null;
    state.hasSpace = false;
    setStatus('error', (error && error.message) || '读取需求空间失败', error && error.code ? error.code : 'SPACE_VIEW_FAILED');
  }
  syncProjectSelect();
  render();
}

async function initializeSpace(templateId) {
  if (!state.projectId) {
    setStatus('error', '请先选择项目，再建立需求空间。', 'PROJECT_REQUIRED');
    render();
    return;
  }
  if (!state.templates.length) await loadTemplates();
  const template = templateId || state.templateId || 'sales-space';
  const response = await performAction('initialize', { templateId: template }, { label: '建立示例需求空间', expectedRevision: undefined });
  if (response) {
    setStatus('ok', '已建立示例需求空间（销售接单）；可以从“未决项”开始试用与确认。');
    state.activeTab = 'holes';
    syncHash();
    render();
  }
}

function resetAiState() {
  stopDraftTimer();
  if (state.draft.controller) {
    try {
      state.draft.controller.abort();
    } catch {
      /* 忽略取消失败 */
    }
  }
  state.ai = null;
  state.aiAssist.clear();
  state.aiAnswers.clear();
  state.draft = {
    text: '',
    running: false,
    controller: null,
    startedAt: 0,
    elapsedMs: 0,
    timer: null,
    report: null,
    error: null,
    installError: null,
    installing: false,
  };
}

function resetP0UiState() {
  state.sourceFocusObligation = '';
  state.feedback = {
    text: '',
    running: false,
    proposal: null,
    proposalHash: null,
    meta: null,
    error: null,
    validation: null,
    applying: false,
    lastApplied: null,
    reopenPlan: null,
  };
  for (const url of state.delivery.blobUrls.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* 忽略 */
    }
  }
  state.delivery = { results: new Map(), blobUrls: new Map() };
}

function selectProject(projectId) {
  state.projectId = projectId || '';
  persistProject();
  state.view = null;
  state.hasSpace = false;
  state.picks.clear();
  state.notes.clear();
  state.deferTargets.clear();
  state.probeAssignment.clear();
  state.reopenPlan = null;
  state.witness = null;
  state.witnessStageId = null;
  state.lastProbeHoleId = null;
  state.lastProbeEventId = '';
  state.filters = { stageId: '', kind: '', status: '' };
  resetAiState();
  resetP0UiState();
  try {
    const url = new URL(window.location.href);
    if (state.projectId) url.searchParams.set('project', state.projectId);
    else url.searchParams.delete('project');
    window.history.replaceState(null, '', url);
  } catch {
    /* 忽略 URL 写入失败 */
  }
  render();
  if (state.projectId) void loadSpace();
}

/* ---------------- Tab 与导航 ---------------- */

function readTabFromHash() {
  const raw = String(window.location.hash || '').replace(/^#/, '');
  return TABS.some((tab) => tab.id === raw) ? raw : 'overview';
}

function syncHash() {
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${state.activeTab}`);
  } catch {
    /* 忽略 URL 写入失败 */
  }
}

function setActiveTab(tabId, options = {}) {
  if (!TABS.some((tab) => tab.id === tabId)) return;
  state.activeTab = tabId;
  syncHash();
  if (options.focusTab !== false) state.pendingFocusTestId = `tab-${tabId}`;
  render();
}

function goToHole(holeId) {
  state.activeTab = 'holes';
  state.focusHoleId = holeId;
  state.pendingFocusTestId = `hole-${holeId}`;
  syncHash();
  render();
}

function goToStage(stageId) {
  state.activeTab = 'stages';
  state.pendingFocusTestId = `stage-card-${stageId}`;
  syncHash();
  render();
}

function goToChangeStage(stageId) {
  state.activeTab = 'change';
  state.pendingFocusTestId = `validation-run-${stageId}`;
  syncHash();
  render();
}

function goToWitness(stageId) {
  state.activeTab = 'candidates';
  state.witnessStageId = stageId;
  state.pendingFocusTestId = `show-witness-${stageId}`;
  syncHash();
  render();
}

/* ---------------- 渲染入口 ---------------- */

function render() {
  if (!refs.panel) return;
  const scrollY = window.scrollY;
  updateTopbar();
  updateTabs();
  updateSummary();
  clearNode(refs.panel);
  try {
    if (!state.projectId) refs.panel.appendChild(renderNoProject());
    else if (!state.hasSpace || !state.view) refs.panel.appendChild(renderNoSpace());
    else refs.panel.appendChild(renderActiveTab());
  } catch (error) {
    refs.panel.appendChild(
      h(
        'div',
        { class: 'space-empty' },
        h('strong', { text: '视图渲染失败' }),
        h('span', { class: 'space-muted', text: error && error.message ? String(error.message) : '未知错误' }),
        h('span', { class: 'space-muted', text: '可点击“重新读取”重试；若持续出现，请检查服务返回的视图字段。' }),
      ),
    );
  }
  if (scrollY > 0) window.scrollTo(0, scrollY);
  flushPendingFocus();
}

function flushPendingFocus() {
  const testId = state.pendingFocusTestId;
  state.pendingFocusTestId = '';
  if (!testId) return;
  const target = findByTestId(testId);
  if (!target) return;
  try {
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
  } catch {
    /* 忽略滚动失败 */
  }
  if (typeof target.focus === 'function') {
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* 忽略焦点失败 */
    }
  }
}

function renderActiveTab() {
  switch (state.activeTab) {
    case 'holes':
      return renderHoles();
    case 'obligations':
      return renderObligations();
    case 'stages':
      return renderStages();
    case 'candidates':
      return renderCandidates();
    case 'change':
      return renderChange();
    case 'overview':
    default:
      return renderOverview();
  }
}

function updateTopbar() {
  if (refs.initBtn) {
    refs.initBtn.hidden = state.hasSpace;
    refs.initBtn.disabled = state.busy || !state.projectId;
  }
  if (refs.refreshBtn) refs.refreshBtn.disabled = state.busy;
  if (refs.projectSelect) refs.projectSelect.disabled = state.busy;
  syncProjectSelect();
}

function updateTabs() {
  for (const tab of TABS) {
    const node = refs.tabButtons ? refs.tabButtons.get(tab.id) : null;
    if (!node) continue;
    const selected = state.activeTab === tab.id;
    node.setAttribute('aria-selected', selected ? 'true' : 'false');
    node.tabIndex = selected ? 0 : -1;
  }
}

function updateSummary() {
  if (!refs.summary) return;
  clearNode(refs.summary);
  const view = state.view;
  if (!view) {
    refs.summary.hidden = true;
    return;
  }
  refs.summary.hidden = false;
  const satisfiability = asObject(view.satisfiability);
  const counts = asObject(view.counts);
  const holesCounts = asObject(counts.holes);
  const stageCounts = asObject(counts.stages);
  const ai = asObject(state.ai);
  appendChildren(refs.summary, [
    chip(`revision ${view.revision}`, 'muted'),
    chip(`可满足性 ${satisfiability.status || 'unknown'}`, satisfiabilityTone(satisfiability.status)),
    chip(`有效候选 ${satisfiability.validCandidateCount === undefined ? '?' : satisfiability.validCandidateCount} / ${satisfiability.candidateCount === undefined ? '?' : satisfiability.candidateCount}`, 'muted'),
    chip(`未决洞 ${holesCounts.undecided === undefined ? '?' : holesCounts.undecided}`, 'warn'),
    chip(`阶段可放行 ${stageCounts.ready === undefined ? 0 : stageCounts.ready}`, 'ok'),
    chip(`已编译产物 ${stageCounts.emitted === undefined ? 0 : stageCounts.emitted}`, 'muted'),
    chip(ai.configured === true ? `AI ${ai.model || '已配置'}` : 'AI 未配置', ai.configured === true ? 'info' : 'warn'),
  ]);
}

/* ---------------- 无项目 / 无空间 ---------------- */

function renderNoProject() {
  const body = [h('p', { class: 'space-muted', text: '请先在顶栏选择项目。页面会从 localStorage 记住上次项目，也可以用 ?project=<pid> 深链打开。' })];
  if (state.projects.length) {
    body.push(
      h(
        'div',
        { class: 'space-chips' },
        ...state.projects.map((project) =>
          h(
            'button',
            {
              type: 'button',
              class: 'btn small',
              'data-testid': `project-${project.id}`,
              on: { click: () => selectProject(project.id) },
            },
            project.title || project.id,
          ),
        ),
      ),
    );
  } else {
    body.push(h('p', { class: 'space-muted', text: '还没有项目。请回到工作台新建一个项目。' }));
    body.push(h('a', { class: 'btn small', href: '/', text: '返回工作台新建项目' }));
  }
  return h('div', { class: 'space-stack' }, h('section', { class: 'space-card' }, h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '选择项目' })), h('div', { class: 'space-card-body' }, ...body)));
}

function renderNoSpace() {
  if (!state.templates.length && !state.busy) {
    void loadTemplates().then(() => {
      if (!state.hasSpace) render();
    });
  }
  const template = state.templates.find((item) => item.id === state.templateId) || state.templates[0] || null;
  const controls = [];
  if (state.templates.length) {
    const select = h(
      'select',
      {
        class: 'space-select',
        'data-testid': 'space-template-select',
        'aria-label': '选择空间模板',
        on: {
          change: (event) => {
            state.templateId = event.target.value;
            render();
          },
        },
      },
      ...state.templates.map((item) => h('option', { value: item.id, selected: item.id === state.templateId, text: item.title || item.id })),
    );
    controls.push(h('label', { class: 'space-field' }, h('span', { text: '模板' }), select));
  }
  controls.push(
    h(
      'button',
      {
        type: 'button',
        class: 'btn primary small',
        'data-testid': 'init-space-inline',
        disabled: state.busy,
        on: { click: () => void initializeSpace(state.templateId) },
      },
      '建立示例需求空间（销售接单）',
    ),
  );
  return h(
    'div',
    { class: 'space-stack' },
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '该项目还没有需求空间' })),
      h(
        'div',
        { class: 'space-card-body' },
        h('p', { class: 'space-muted', text: `项目 ${state.projectId} 的 dsl/requirement-space/ 下还没有空间记录。可以用示例模板建立，或让真实 LLM 从业务原话起草。建立后即可逐洞试用、记录选择、正式确认并检查阶段。` }),
        template && template.description ? h('div', { class: 'space-quote', text: template.description }) : null,
        h('div', { class: 'space-actions' }, ...controls),
        h('p', { class: 'space-small space-muted', text: '建立操作会 POST /api/projects/:pid/requirement-space（action=initialize），之后的写操作都带 expectedRevision，revision 冲突会提示重新读取。' }),
      ),
    ),
    renderAiDraftCard(),
  );
}

/* ---------------- AI 起草（无空间页） ---------------- */

function aiModelLabel() {
  const ai = asObject(state.ai);
  if (ai.configured !== true) return '模型未配置';
  if (!ai.model) return '已配置模型（名称未知）';
  return ai.provider ? `${ai.provider} / ${ai.model}` : ai.model;
}

function formatElapsed(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return '未知';
  const seconds = Math.round(value / 100) / 10;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m${Math.round(seconds % 60)}s`;
  return `${seconds}s`;
}

function draftElapsedSeconds() {
  return Number.isFinite(state.draft.startedAt) && state.draft.startedAt > 0 ? Math.floor((Date.now() - state.draft.startedAt) / 1000) : 0;
}

function startDraftTimer() {
  stopDraftTimer();
  state.draft.timer = window.setInterval(() => {
    const progress = findByTestId('ai-draft-progress');
    if (progress) progress.textContent = draftProgressText();
  }, 500);
}

function stopDraftTimer() {
  if (state.draft.timer) {
    window.clearInterval(state.draft.timer);
    state.draft.timer = null;
  }
}

function draftProgressText() {
  const draft = state.draft;
  const report = draft.report ? asObject(draft.report) : null;
  const meta = asObject(report && report.meta);
  const maxAttempts = Number(meta.maxAttempts) > 0 ? Number(meta.maxAttempts) : AI_DRAFT_MAX_ATTEMPTS;
  if (draft.running) {
    return `AI 起草中：${aiModelLabel()} · 最多 ${maxAttempts} 次尝试（失败时服务端自动带诊断修复），第 1/${maxAttempts} 次进行中 · 已用 ${draftElapsedSeconds()}s · 可取消等待`;
  }
  if (draft.error) return `AI 起草失败〔${draft.error.code}〕：${draft.error.message}`;
  if (report) {
    const attempts = asArray(report.attempts).length;
    if (report.ok === true) return `AI 起草完成：草稿已通过确定性门禁 · 共 ${attempts}/${maxAttempts} 次尝试 · 用时 ${formatElapsed(state.draft.elapsedMs)}`;
    const blockers = asArray(report.blockers);
    const summary = blockers.map((item) => `${item.code ? `[${item.code}] ` : ''}${item.message || ''}`).filter(Boolean).join('；');
    return `AI 起草未通过：${summary || '草稿未通过确定性门禁'} · 共 ${attempts}/${maxAttempts} 次尝试 · 用时 ${formatElapsed(state.draft.elapsedMs)}`;
  }
  return '尚未生成：输入业务原话后点击“生成需求空间草稿（真实 LLM）”。AI 不会自动确认任何决策。';
}

function draftMetaText() {
  const report = state.draft.report ? asObject(state.draft.report) : null;
  const error = state.draft.error;
  const ai = asObject(state.ai);
  if (!report) {
    if (error) return `模型：${aiModelLabel()} · 调用次数：未知 · token 用量：未知 · 耗时：${formatElapsed(state.draft.elapsedMs)}`;
    return `模型：${aiModelLabel()} · 提示词：${ai.draftPromptVersion || 'space-draft-prompt/1'} · 等待生成。`;
  }
  const meta = asObject(report.meta);
  const usage = asObject(meta.usage);
  const usageText =
    usage.totalTokens === undefined || usage.totalTokens === null
      ? '未知'
      : `${usage.totalTokens}（prompt ${usage.promptTokens === undefined ? '未知' : usage.promptTokens} / completion ${usage.completionTokens === undefined ? '未知' : usage.completionTokens}）`;
  const calls = meta.calls === undefined || meta.calls === null ? asArray(report.attempts).length || '未知' : meta.calls;
  return [
    `模型：${meta.model || ai.model || '未知'}`,
    `provider：${meta.provider || ai.provider || '未知'}`,
    `调用次数：${calls}`,
    `尝试：${asArray(report.attempts).length}/${meta.maxAttempts || AI_DRAFT_MAX_ATTEMPTS}`,
    `token 用量：${usageText}`,
    `耗时：${formatElapsed(state.draft.elapsedMs || meta.elapsedMs)}`,
    `提示词：${meta.promptVersion || ai.draftPromptVersion || 'space-draft-prompt/1'}`,
  ].join(' · ');
}

function syncAiDraftControls() {
  const run = findByTestId('ai-draft-run');
  if (run) {
    run.disabled = state.draft.running === true || state.draft.installing === true || !String(state.draft.text || '').trim() || !state.projectId;
  }
}

function renderAiDraftCard() {
  const ai = asObject(state.ai);
  const draft = state.draft;
  const running = draft.running === true;
  const configured = ai.configured === true;
  const textValue = String(draft.text || '');
  const textarea = h('textarea', {
    class: 'space-ai-textarea',
    rows: '5',
    placeholder: '例如：读者可以按书名搜索图书；每本书最多同时借 3 本；没有库存时不能借书……',
    'data-testid': 'ai-draft-text',
    'aria-label': '业务原话（用于 AI 起草需求空间）',
    value: textValue,
    disabled: running || draft.installing === true,
    on: {
      input: (event) => {
        state.draft.text = event.target.value;
        syncAiDraftControls();
      },
    },
  });
  const runControls = [];
  runControls.push(
    actionButton(
      running ? 'AI 起草进行中…' : '生成需求空间草稿（真实 LLM）',
      'ai-draft-run',
      () => void runAiDraft(),
      {
        primary: true,
        disabled: running || draft.installing === true || !textValue.trim() || !state.projectId,
        title: configured ? '调用真实模型生成草稿；最多 3 次尝试，失败自动带诊断修复' : '当前未配置模型，调用会返回 MODEL_NOT_CONFIGURED',
      },
    ),
  );
  if (running) {
    runControls.push(actionButton('取消等待', 'ai-draft-cancel', () => cancelAiDraft(), { danger: true, title: '停止等待（服务端请求可能仍在运行）' }));
  }
  return h(
    'section',
    { class: 'space-card space-ai-card', 'data-testid': 'ai-draft-card' },
    h(
      'header',
      { class: 'space-card-head' },
      h('h2', { class: 'space-card-title', text: '用 AI 从业务原话起草' }),
      chip(configured ? `AI：${ai.model || '已配置'}` : 'AI 未配置', configured ? 'info' : 'warn'),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h('p', { class: 'space-muted space-small', text: 'AI 只提出领域草稿：草稿的类型合法性、候选枚举、义务闭包与阶段门禁全部由确定性引擎判定。AI 不会自动确认任何决策；安装后仍需逐洞记录/确认。' }),
      configured
        ? h('p', { class: 'space-small space-muted', text: `当前模型：${aiModelLabel()} · 提示词版本：${ai.draftPromptVersion || 'space-draft-prompt/1'} · 单次起草最多 ${AI_DRAFT_MAX_ATTEMPTS} 次模型调用、≤180s。` })
        : h('div', { class: 'space-block', text: `尚未配置模型：AI 起草会返回 MODEL_NOT_CONFIGURED（${aiModelLabel()}）。仍可使用上方示例模板建立空间。` }),
      textarea,
      h('div', { class: 'space-actions' }, ...runControls),
      h('div', { class: 'space-ai-progress', 'data-testid': 'ai-draft-progress', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', text: draftProgressText() }),
      renderAiDraftResult(),
      h('div', { class: 'space-small space-muted', 'data-testid': 'ai-draft-meta', text: draftMetaText() }),
    ),
  );
}

function renderAiDraftResult() {
  const draft = state.draft;
  const report = draft.report ? asObject(draft.report) : null;
  const draftingError = draft.error;
  const installError = draft.installError;
  if (!report && !draftingError) return null;
  const ok = Boolean(report && report.ok === true && report.space);
  const draftData = asObject(report && report.draft);
  const validation = asObject(report && report.validation);
  const candidates = asObject(validation.candidates);
  const obligations = asObject(validation.obligations);
  const smoke = asObject(validation.smoke);
  const meta = asObject(report && report.meta);
  const warnings = asArray(validation.warnings);
  const blockers = asArray(report && report.blockers);
  const children = [];
  children.push(
    h(
      'header',
      { class: 'space-card-head' },
      h('div', { class: 'space-title-row' }, h('strong', { text: 'AI 草稿审阅' }), chip(ok ? '通过确定性门禁' : '未通过 / 不可安装', ok ? 'ok' : 'bad')),
      h('span', { class: 'space-small space-muted', text: 'AI 草稿不是用户确认' }),
    ),
  );
  if (draftingError) {
    children.push(
      h('div', { class: 'space-block', text: `请求失败〔${draftingError.code}〕：${draftingError.message}` }),
      blockersList(draftingError.diagnostics || []),
    );
  }
  if (report) {
    const draftEntities = asArray(draftData.entities);
    const draftActions = asArray(draftData.actions);
    const draftHoles = asArray(draftData.holes);
    const draftScenarios = asArray(draftData.scenarios);
    const draftQueries = asArray(draftData.queries);
    const listFieldCount = draftEntities.reduce((count, entity) => count + asArray(entity.fields).filter((field) => field && (field.type === 'list' || asObject(field.valueType).kind === 'list')).length, 0);
    const inputText = typeof draftData.inputText === 'string' ? draftData.inputText : '';
    const draftClauses = asArray(draftData.clauses);
    const sourceDiagnostics = asArray(validation.diagnostics).filter((item) => String(item && item.code ? item.code : '').startsWith('DRAFT_SOURCE'));
    const coverageText = sourceDiagnostics.length
      ? `未通过：${sourceDiagnostics.map((item) => item.code).join('、')}`
      : draftClauses.length
        ? `逐字/分句覆盖校验通过（${draftClauses.length} 个分句）`
        : '旧格式草稿未携带 inputText/clauses';
    children.push(
      h(
        'div',
        { class: 'space-kv', 'data-testid': 'ai-draft-summary' },
        kv('标题', draftData.title || '—'),
        kv('摘要', draftData.summary || '—'),
        kv('领域', draftData.domain || '—'),
        kv('草稿 schema', draftData.schema || '—'),
        kv('输入原文', inputText ? clip(inputText, 160) : '—'),
        kv('分句数', String(draftClauses.length)),
        kv('来源覆盖状态', coverageText),
      ),
    );
    children.push(
      h(
        'div',
        { class: 'space-kv' },
        kv('候选状态', candidates.status || '—'),
        kv('候选总数', candidates.total === undefined ? '—' : String(candidates.total)),
        kv('有效候选', candidates.valid === undefined ? '—' : String(candidates.valid)),
        kv('义务数', obligations.total === undefined ? '—' : String(obligations.total)),
        kv('轨迹冒烟', smoke.ok === true ? '通过' : smoke.ok === false ? '未通过' : '未知'),
        kv('门禁结果', validation.ok === true ? '通过' : validation.ok === false ? '未通过' : '未知'),
        kv('结构能力', `动作 ${draftActions.length} · 列表字段 ${listFieldCount} · 查询 ${draftQueries.length} · 场景 ${draftScenarios.length}`),
      ),
    );
    const sources = asArray(draftData.sources);
    children.push(
      h(
        'div',
        { class: 'space-kv-list' },
        h('span', { class: 'space-kv-label', text: `来源原文（${sources.length}）` }),
        h('div', { class: 'space-basis-list' }, ...sources.map((source) => h('div', { class: 'space-basis-item' }, h('span', { class: 'space-id', text: `${source.id || '—'} · ${SOURCE_KIND_LABEL[source.kind] || source.kind || '来源'}` }), h('span', { text: source.text || '（无原文）' })))),
      ),
    );
    const entities = draftEntities;
    children.push(
      h(
        'div',
        { class: 'space-kv-list' },
        h('span', { class: 'space-kv-label', text: `实体与字段（${entities.length}）` }),
        ...entities.map((entity) =>
          h(
            'div',
            { class: 'space-basis-item' },
            h('span', { class: 'space-id', text: `${entity.id || '—'}${entity.name ? ` · ${entity.name}` : ''}` }),
            h('div', { class: 'space-chips' }, ...asArray(entity.fields).map((field) => chip(`${field.id}: ${field.type}${field.unit ? ` ${field.unit}` : ''}${field.default === undefined ? '' : ` 默认 ${formatValue(field.default)}`}`, 'muted'))),
          ),
        ),
      ),
    );
    const actions = draftActions;
    children.push(
      h(
        'div',
        { class: 'space-kv-list' },
        h('span', { class: 'space-kv-label', text: `动作（${actions.length}）` }),
        ...actions.map((action) =>
          h(
            'div',
            { class: 'space-basis-item' },
            h('span', { class: 'space-id', text: `${action.id || '—'}${action.name ? ` · ${action.name}` : ''} · ${action.entityId || '—'}` }),
            h('span', { class: 'space-small', text: `输入 ${asArray(action.inputFields).length} · 角色 ${asArray(action.allowedRoles).length} · 效果 ${asArray(action.effects).length}` }),
          ),
        ),
      ),
    );
    const holes = draftHoles;
    children.push(
      h(
        'div',
        { class: 'space-kv-list' },
        h('span', { class: 'space-kv-label', text: `洞与选项（${holes.length}）` }),
        ...holes.map((hole) =>
          h(
            'div',
            { class: 'space-basis-item' },
            h('span', { class: 'space-id', text: `${hole.id || '—'} · 目标阶段 ${hole.targetStage || 'behavior'}` }),
            h('strong', { text: hole.title || '' }),
            h('div', { class: 'space-small space-muted', text: hole.question || '' }),
            ...asArray(hole.options).map((option) =>
              h(
                'div',
                { class: 'space-small' },
                h('span', { class: 'space-strong', text: `${option.label || option.id || '—'}：` }),
                h('span', { class: 'space-muted', text: option.consequence || '' }),
              ),
            ),
          ),
        ),
      ),
    );
    children.push(
      h(
        'div',
        { class: 'space-kv-list', 'data-testid': 'ai-draft-scenarios' },
        h('span', { class: 'space-kv-label', text: `场景（${draftScenarios.length}）${draftScenarios.length ? '' : ' · 未使用多场景，使用单条 trajectory'}` }),
        draftScenarios.length
          ? h(
              'div',
              { class: 'space-basis-list' },
              ...draftScenarios.map((scenario) =>
                h(
                  'div',
                  { class: 'space-basis-item' },
                  h('span', { class: 'space-id', text: `${scenario.id || '—'}${scenario.name ? ` · ${scenario.name}` : ''}` }),
                  h('span', { class: 'space-small space-muted', text: `步骤 ${asArray(scenario.steps).length}${scenario.initial ? ` · 初始字段 ${Object.keys(asObject(scenario.initial)).length}` : ''}` }),
                ),
              ),
            )
          : h('span', { class: 'space-muted space-small', text: '草稿未声明 scenarios。' }),
      ),
    );
    children.push(
      h(
        'div',
        { class: 'space-kv-list', 'data-testid': 'ai-draft-queries' },
        h('span', { class: 'space-kv-label', text: `查询（${draftQueries.length}）${draftQueries.length ? '' : ' · 本草稿无查询模块'}` }),
        draftQueries.length
          ? h(
              'div',
              { class: 'space-basis-list' },
              ...draftQueries.map((query) =>
                h(
                  'div',
                  { class: 'space-basis-item' },
                  h('span', { class: 'space-id', text: `${query.id || '—'}${query.name ? ` · ${query.name}` : ''}` }),
                  h('span', { class: 'space-small space-muted', text: `源字段 ${query.sourceFieldId || '—'}${query.orderByFieldId ? ` · 排序 ${query.orderByFieldId}` : ''} · 角色 ${asArray(query.allowedRoles).join('、') || '—'}` }),
                ),
              ),
            )
          : h('span', { class: 'space-muted space-small', text: '草稿未声明 queries。' }),
      ),
    );
    if (warnings.length) {
      children.push(
        h(
          'div',
          { class: 'space-kv-list' },
          h('span', { class: 'space-kv-label', text: `门禁警告（${warnings.length}）` }),
          ...warnings.map((warning) => h('div', { class: 'space-block', text: `${warning.code ? `[${warning.code}] ` : ''}${warning.message || ''}` })),
        ),
      );
    }
    if (!ok) {
      const diagnostics = [...asArray(validation.diagnostics), ...blockers];
      children.push(
        h('div', { class: 'space-kv-list', 'data-testid': 'ai-draft-blockers' },
          h('span', { class: 'space-kv-label', text: '失败诊断（AI 草稿未通过，不能安装）' }),
          ...(diagnostics.length ? diagnostics.map((item) => h('div', { class: 'space-block', text: `〔${item.code || 'DRAFT_INVALID'}〕${item.path ? ` ${item.path}：` : ' '}${item.message || ''}` })) : [h('div', { class: 'space-block', text: '未返回具体诊断。' })]),
        ),
      );
      if (asArray(report.attempts).length) {
        children.push(details('查看每次尝试的诊断', preJson(asArray(report.attempts).map((attempt) => ({ n: attempt.n, ok: attempt.ok, stage: attempt.stage, diagnostics: attempt.diagnostics, elapsedMs: attempt.elapsedMs })))));
      }
    }
    if (installError) {
      children.push(h('div', { class: 'space-block', text: `安装失败〔${installError.code}〕：${installError.message}` }), blockersList(installError.diagnostics || []));
    }
    const footer = [];
    if (ok) {
      footer.push(
        actionButton(
          draft.installing ? '安装中…' : '安装为项目需求空间',
          'ai-draft-install',
          () => void installAiDraft(),
          { primary: true, disabled: draft.installing === true || !ok, title: '重新校验草稿并安装；安装后仍需逐洞确认' },
        ),
      );
    }
    footer.push(actionButton('重新生成', 'ai-draft-regenerate', () => void runAiDraft(), { disabled: draft.running === true || !String(draft.text || '').trim(), title: '用同一段业务原话重新起草' }));
    children.push(h('div', { class: 'space-actions' }, ...footer));
  }
  return h('section', { class: 'space-subcard space-ai-result', 'data-testid': 'ai-draft-result', 'aria-live': 'polite' }, ...children);
}

function blockersList(items) {
  if (!asArray(items).length) return null;
  return h(
    'div',
    { class: 'space-basis-list' },
    ...asArray(items).map((item) => h('div', { class: 'space-block', text: `〔${item.code || 'ERROR'}〕${item.path ? ` ${item.path}：` : ' '}${item.message || ''}` })),
  );
}

async function runAiDraft() {
  if (state.draft.running || !state.projectId) return;
  const text = String(state.draft.text || '').trim();
  if (!text) {
    setStatus('error', '请先输入业务原话，再生成 AI 草稿。', 'AI_DRAFT_TEXT_REQUIRED');
    render();
    return;
  }
  state.draft.running = true;
  state.draft.report = null;
  state.draft.error = null;
  state.draft.installError = null;
  state.draft.startedAt = Date.now();
  state.draft.elapsedMs = 0;
  const controller = new AbortController();
  state.draft.controller = controller;
  startDraftTimer();
  render();
  try {
    const response = await apiJson(spaceApi(state.projectId), {
      method: 'POST',
      body: { action: 'draft-space', text, maxAttempts: AI_DRAFT_MAX_ATTEMPTS },
      signal: controller.signal,
      timeoutMs: AI_REQUEST_TIMEOUT_MS,
    });
    absorbViewResponse(response || {});
    const result = asObject(response && response.result);
    state.draft.report = result;
    if (response && response.ai) state.ai = response.ai;
    if (result.ok === true) {
      setStatus('ok', 'AI 草稿已通过确定性门禁；请审阅来源/洞/候选/门禁结果，再点击“安装为项目需求空间”。');
    } else {
      const blockers = asArray(result.blockers);
      const code = (blockers[0] && blockers[0].code) || 'DRAFT_VALIDATION_FAILED';
      setStatus('error', blockers.map((item) => item.message).filter(Boolean).join('；') || 'AI 草稿未通过确定性门禁，请查看诊断后重新生成。', code);
    }
  } catch (error) {
    if (error && error.code === 'REQUEST_ABORTED') {
      setStatus('info', '已取消等待 AI 起草；服务端请求可能仍在运行，本次结果不再采用。');
    } else {
      state.draft.error = {
        code: (error && error.code) || 'AI_DRAFT_FAILED',
        message: (error && error.message) || 'AI 起草失败',
        diagnostics: asArray(error && error.diagnostics),
      };
      setStatus('error', state.draft.error.message, state.draft.error.code);
    }
  } finally {
    state.draft.running = false;
    state.draft.controller = null;
    state.draft.elapsedMs = state.draft.startedAt ? Date.now() - state.draft.startedAt : state.draft.elapsedMs;
    stopDraftTimer();
    render();
  }
}

function cancelAiDraft() {
  if (!state.draft.running || !state.draft.controller) return;
  try {
    state.draft.controller.abort();
  } catch {
    /* 忽略取消失败 */
  }
}

async function installAiDraft() {
  const report = state.draft.report ? asObject(state.draft.report) : null;
  if (!report || report.ok !== true || !report.space) {
    setStatus('error', '草稿尚未通过确定性门禁，不能安装。', 'DRAFT_NOT_INSTALLABLE');
    render();
    return;
  }
  if (state.draft.installing) return;
  state.draft.installing = true;
  state.draft.installError = null;
  render();
  try {
    const payload = { action: 'install-draft', draft: report.draft };
    const meta = asObject(report.meta);
    if (Object.keys(meta).length) payload.meta = meta;
    const response = await apiJson(spaceApi(state.projectId), { method: 'POST', body: payload, timeoutMs: 120000 });
    absorbViewResponse(response || {});
    if (response && response.ai) state.ai = response.ai;
    const result = asObject(response && response.result);
    if (result.installed === true) {
      setStatus('ok', `AI 草稿已安装为项目需求空间${result.spaceId ? `（${result.spaceId}，revision ${result.revision === undefined ? '—' : result.revision}）` : ''}。请从“未决项”逐洞记录并确认；AI 草稿不是已确认需求。`);
      state.activeTab = 'holes';
      syncHash();
    } else {
      setStatus('info', '安装请求未返回 installed:true，请查看结果诊断。');
    }
  } catch (error) {
    const code = (error && error.code) || 'INSTALL_FAILED';
    state.draft.installError = { code, message: (error && error.message) || '安装 AI 草稿失败', diagnostics: asArray(error && error.diagnostics) };
    setStatus('error', state.draft.installError.message, code);
    if (code === 'SPACE_EXISTS') await reloadViewSilently();
  } finally {
    state.draft.installing = false;
    render();
  }
}

/* ---------------- AI 助手（已安装空间的洞卡片） ---------------- */

function aiAssistState(holeId) {
  if (!state.aiAssist.has(holeId)) state.aiAssist.set(holeId, { explain: null, map: null });
  return state.aiAssist.get(holeId);
}

function renderHoleAiSection(hole) {
  const assist = aiAssistState(hole.id);
  const ai = asObject(state.ai);
  const resolved = hole.status === 'resolved' || hole.status === 'out_of_scope';
  const answerValue = state.aiAnswers.get(hole.id) || '';
  const explainRunning = Boolean(assist.explain && assist.explain.running);
  const mapRunning = Boolean(assist.map && assist.map.running);
  const children = [
    h(
      'div',
      { class: 'space-title-row' },
      h('strong', { class: 'space-small', text: 'AI 助手' }),
      chip('AI 建议/解释，不是确认', 'info'),
      ai.configured === true ? null : chip('AI 未配置', 'warn'),
    ),
    h('p', { class: 'space-small space-muted', text: 'AI 只基于当前确定性事实解释选项差异，或把你的自由回答映射到已声明选项。它不会自动选择或确认；采用建议后仍需点击“确认选择”。' }),
    h(
      'div',
      { class: 'space-actions' },
      actionButton('让 AI 解释选项差异', `ai-explain-${hole.id}`, () => void runAiExplain(hole.id), {
        disabled: state.busy || explainRunning,
        title: '基于洞/选项/来源原文生成 2–5 句业务解释',
      }),
    ),
    renderAiExplainPanel(hole, assist, explainRunning),
  ];
  if (!resolved) {
    const answerInput = h('input', {
      type: 'text',
      class: 'space-note-input',
      placeholder: '自由回答（例如：允许借 3 本，超出的记录超限标记）',
      value: answerValue,
      'data-testid': `ai-answer-${hole.id}`,
      'aria-label': `${hole.title || hole.id} 的自由回答`,
      disabled: mapRunning,
      on: {
        input: (event) => {
          state.aiAnswers.set(hole.id, event.target.value);
        },
      },
    });
    children.push(
      h(
        'div',
        { class: 'space-actions' },
        answerInput,
        actionButton('让 AI 映射到选项', `ai-map-${hole.id}`, () => void runAiMap(hole.id), {
          disabled: state.busy || mapRunning,
          title: 'AI 只给出建议值；采用建议会写入记录选择，仍需你点击确认选择',
        }),
      ),
    );
    children.push(renderAiMapPanel(hole, assist, mapRunning));
  }
  return h('div', { class: 'space-subcard space-ai-assist', 'data-testid': `ai-assist-${hole.id}` }, ...children);
}

function renderAiExplainPanel(hole, assist, running) {
  const panel = h('div', { class: 'space-ai-panel', 'data-testid': `ai-explain-result-${hole.id}`, role: 'status', 'aria-live': 'polite' });
  if (running) {
    panel.appendChild(h('span', { class: 'space-small space-muted', text: 'AI 正在解释选项差异…' }));
    return panel;
  }
  const statePart = assist.explain;
  if (!statePart) {
    panel.appendChild(h('span', { class: 'space-small space-muted', text: '尚未请求 AI 解释。' }));
    return panel;
  }
  if (statePart.error) {
    panel.appendChild(h('span', { class: 'space-small space-hint-bad', text: `解释失败〔${statePart.error.code}〕：${statePart.error.message}` }));
    return panel;
  }
  const result = asObject(statePart.result);
  panel.appendChild(h('div', { class: 'space-ai-text', text: result.text || '（AI 未返回解释文本）' }));
  panel.appendChild(h('div', { class: 'space-small space-muted', text: `AI 解释，不是确认 · 模型：${asObject(result.meta).model || aiModelLabel()} · 用时 ${formatElapsed(asObject(result.meta).elapsedMs)}` }));
  return panel;
}

function renderAiMapPanel(hole, assist, running) {
  const panel = h('div', { class: 'space-ai-panel', 'data-testid': `ai-map-result-${hole.id}`, role: 'status', 'aria-live': 'polite' });
  if (running) {
    panel.appendChild(h('span', { class: 'space-small space-muted', text: 'AI 正在把自由回答映射到已声明选项…' }));
    return panel;
  }
  const statePart = assist.map;
  if (!statePart) {
    panel.appendChild(h('span', { class: 'space-small space-muted', text: '尚未请求 AI 映射；AI 建议不会自动写入或确认。' }));
    return panel;
  }
  if (statePart.error) {
    panel.appendChild(h('span', { class: 'space-small space-hint-bad', text: `映射失败〔${statePart.error.code}〕：${statePart.error.message}` }));
    return panel;
  }
  const result = asObject(statePart.result);
  const hasValue = result.value !== undefined && result.value !== null;
  panel.appendChild(
    h(
      'div',
      { class: 'space-ai-text' },
      hasValue
        ? h('span', {}, h('strong', { text: 'AI 建议值：' }), h('span', { text: pickLabel(hole, result.value) }), h('span', { class: 'space-id', text: `（${formatValue(result.value)}）` }))
        : h('span', { class: 'space-small', text: 'AI 无法把你的回答映射到已声明选项（建议值：null）。' }),
    ),
  );
  if (result.confidence || result.rationale) {
    panel.appendChild(
      h(
        'div',
        { class: 'space-small space-muted' },
        h('span', { text: `置信度：${result.confidence || '未知'} · 理由：${result.rationale || '—'}` }),
      ),
    );
  }
  panel.appendChild(h('div', { class: 'space-small space-muted', text: `AI 建议，不是确认 · 模型：${asObject(result.meta).model || aiModelLabel()} · 用时 ${formatElapsed(asObject(result.meta).elapsedMs)}` }));
  if (hasValue && hole.status !== 'resolved' && hole.status !== 'out_of_scope') {
    panel.appendChild(
      h(
        'div',
        { class: 'space-actions' },
        actionButton('采用建议', `ai-apply-${hole.id}`, () => void applyAiSuggestion(hole.id), {
          disabled: state.busy,
          title: '只写入该洞的“记录选择”；仍需你点击“确认选择”才形成正式决策',
        }),
      ),
    );
  }
  return panel;
}

async function runAiExplain(holeId) {
  if (state.busy || !state.projectId) return;
  const hole = findHole(holeId);
  const assist = aiAssistState(holeId);
  assist.explain = { running: true, result: null, error: null };
  render();
  const response = await performAction('ai-assist', { task: 'explain-hole', holeId }, { label: `AI 解释 ${hole ? hole.title || holeId : holeId}` });
  const result = asObject(response && response.result);
  if (response && result.ok !== false) {
    assist.explain = { running: false, result, error: null };
  } else {
    const blocker = asArray(result.blockers)[0] || {};
    assist.explain = {
      running: false,
      result: null,
      error: {
        code: blocker.code || (state.lastError && state.lastError.code) || 'AI_EXPLAIN_FAILED',
        message: blocker.message || (state.lastError && state.lastError.message) || 'AI 未能解释该洞',
      },
    };
  }
  render();
}

async function runAiMap(holeId) {
  if (state.busy || !state.projectId) return;
  const hole = findHole(holeId);
  const assist = aiAssistState(holeId);
  const answerText = String(state.aiAnswers.get(holeId) || '').trim();
  if (!answerText) {
    assist.map = { running: false, result: null, error: { code: 'AI_ANSWER_REQUIRED', message: '请先写下自由回答，再让 AI 映射到选项。' } };
    setStatus('error', '请先写下自由回答，再让 AI 映射到选项。', 'AI_ANSWER_REQUIRED');
    render();
    return;
  }
  assist.map = { running: true, result: null, error: null };
  render();
  const response = await performAction('ai-assist', { task: 'map-answer', holeId, answerText }, { label: `AI 映射 ${hole ? hole.title || holeId : holeId}` });
  const result = asObject(response && response.result);
  if (response && result.ok !== false) {
    assist.map = { running: false, result, error: null };
  } else {
    const blocker = asArray(result.blockers)[0] || {};
    assist.map = {
      running: false,
      result: null,
      error: {
        code: blocker.code || (state.lastError && state.lastError.code) || 'DRAFT_MAPPING_INVALID',
        message: blocker.message || (state.lastError && state.lastError.message) || 'AI 未能把回答映射到选项',
      },
    };
  }
  render();
}

async function applyAiSuggestion(holeId) {
  const assist = aiAssistState(holeId);
  const hole = findHole(holeId);
  const result = asObject(assist.map && assist.map.result);
  if (!hole || hole.status === 'resolved' || hole.status === 'out_of_scope') return;
  if (result.value === undefined || result.value === null) return;
  const entry = domainOf(hole).find((item) => valueKey(item.value) === valueKey(result.value));
  if (!entry) {
    setStatus('error', 'AI 建议值不在该洞的已声明选项中，未写入记录选择。', 'DRAFT_MAPPING_INVALID');
    render();
    return;
  }
  state.picks.set(holeId, entry.value);
  await performAction(
    'select',
    { holeId, value: entry.value, note: '采用 AI 映射建议；AI 建议不是确认' },
    { label: `采用 AI 建议 ${hole.title || holeId}` },
  );
  render();
}

/* ---------------- 来源台账（P0-1：逐字覆盖与审阅） ---------------- */

function sourceLedgerView() {
  const view = state.view;
  if (!view || !view.sourceLedger || typeof view.sourceLedger !== 'object') return null;
  const ledger = asObject(view.sourceLedger);
  if (ledger.present === false) return null;
  if (!Array.isArray(ledger.clauses) && !Array.isArray(ledger.obligations)) return null;
  return { ledger, clauses: asArray(ledger.clauses), obligations: asArray(ledger.obligations), coverage: asObject(ledger.coverage) };
}

function sourcePendingObligations(obligations) {
  return asArray(obligations).filter((obligation) => obligation && obligation.status === 'pending_review');
}

function renderSourceLedgerCard() {
  const ledgerView = sourceLedgerView();
  if (!ledgerView) return null;
  const { ledger, clauses, obligations, coverage } = ledgerView;
  const pending = sourcePendingObligations(obligations);
  const confirmed = obligations.filter((obligation) => obligation && obligation.status === 'confirmed');
  const deferred = obligations.filter((obligation) => obligation && obligation.status === 'deferred');
  const uncovered = asArray(coverage.uncoveredClauseIds);
  const totalClauses = coverage.totalClauses === undefined ? clauses.length : coverage.totalClauses;
  const coveredClauses = coverage.coveredClauses === undefined ? clauses.length - uncovered.length : coverage.coveredClauses;
  const clauseById = new Map(clauses.map((clause) => [clause.id, clause]));
  const sourceCounts = asObject(asObject(state.view.counts).sourceObligations);
  const summaryText = `覆盖分句 ${coveredClauses} / ${totalClauses}${uncovered.length ? `（未覆盖 ${uncovered.length}）` : ''} · 来源义务 ${confirmed.length} / ${obligations.length} 已确认${deferred.length ? ` · 已延期 ${deferred.length}` : ''}${pending.length ? ` · 待审阅 ${pending.length}` : ''}`;
  const tone = uncovered.length ? 'bad' : pending.length ? 'warn' : 'ok';
  const children = [
    h(
      'header',
      { class: 'space-card-head' },
      h('div', { class: 'space-title-row' }, h('h2', { class: 'space-card-title', text: '来源台账（逐字覆盖与审阅）' }), chip(uncovered.length ? '覆盖不完整' : pending.length ? '待审阅' : '已全部审阅', tone)),
      h('span', { class: 'space-id', text: ledger.schema || 'aisep-rdl-source-ledger/1' }),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h('div', { class: 'space-block', 'data-testid': 'source-coverage-summary' }, h('strong', { text: summaryText }), h('div', { class: 'space-small space-muted', text: `输入原文哈希：${shortHash(ledger.inputTextHash)} · 覆盖哈希：${shortHash(ledger.coverageHash)}${sourceCounts.total === undefined ? '' : ` · 义务总数 ${sourceCounts.total}（confirmed ${sourceCounts.confirmed ?? '?'} / pending ${sourceCounts.pending ?? '?'}）`}` })),
      uncovered.length
        ? h(
            'div',
            { class: 'space-block space-hint-bad' },
            h('strong', { text: `未覆盖分句 ${uncovered.length} 条（阶段来源条件不会通过）` }),
            ...uncovered.map((clauseId) => {
              const clause = clauseById.get(clauseId);
              return h('div', { class: 'space-small', text: `${clauseId}：${clause ? clause.text : ''}` });
            }),
          )
        : null,
      h(
        'div',
        { class: 'space-actions' },
        actionButton(
          pending.length ? `全部确认（逐条确认 ${pending.length} 条）` : '全部已确认',
          'review-source-all',
          () => void reviewAllSources(),
          { primary: true, disabled: state.busy || !pending.length, title: '逐条调用 review-source（不存在批量接口；每次确认都记录为独立审阅）' },
        ),
        h('span', { class: 'space-small space-muted', text: '来源义务由确定性切分生成；AI 只提出解释，用户审阅确认后才满足阶段来源条件。' }),
      ),
      h(
        'div',
        { class: 'space-kv-list' },
        h('span', { class: 'space-kv-label', text: `分句（${clauses.length}）` }),
        clauses.length
          ? h(
              'div',
              { class: 'space-basis-list' },
              ...clauses.map((clause) =>
                h(
                  'div',
                  { class: 'space-basis-item', 'data-testid': `source-clause-${clause.id}`, id: `source-clause-${clause.id}` },
                  h('span', { class: 'space-id', text: `${clause.id} · 字符 ${clause.start}–${clause.end}` }),
                  h('span', { text: clause.text || '（空分句）' }),
                  h(
                    'div',
                    { class: 'space-chips' },
                    ...asArray(clause.sourceIds).map((sourceId) => chip(`来源 ${sourceId}`, 'muted')),
                    ...asArray(clause.obligationIds).map((obligationId) => chip(`义务 ${obligationId}`, 'info')),
                  ),
                ),
              ),
            )
          : h('span', { class: 'space-muted', text: '台账没有分句。' }),
      ),
      h(
        'div',
        { class: 'space-kv-list' },
        h('span', { class: 'space-kv-label', text: `来源义务（${obligations.length}）` }),
        obligations.length
          ? h(
              'div',
              { class: 'space-basis-list' },
              ...obligations.map((obligation) => renderSourceObligationRow(obligation, clauseById)),
            )
          : h('span', { class: 'space-muted', text: '台账没有来源义务。' }),
      ),
    ),
  ];
  return h('section', { class: 'space-card space-source-ledger', 'data-testid': 'source-ledger', id: 'source-ledger', tabindex: '-1' }, ...children);
}

function renderSourceObligationRow(obligation, clauseById) {
  const pending = obligation.status === 'pending_review';
  const statusTone = obligation.status === 'confirmed' ? 'ok' : obligation.status === 'deferred' ? 'warn' : 'bad';
  const clause = clauseById.get(obligation.clauseId);
  const focused = state.sourceFocusObligation === obligation.id;
  return h(
    'div',
    {
      class: `space-basis-item space-source-obligation${focused ? ' is-focus' : ''}`,
      'data-testid': `source-obligation-${obligation.id}`,
      id: `source-obligation-${obligation.id}`,
      tabindex: '-1',
    },
    h(
      'div',
      { class: 'space-title-row' },
      chip(SOURCE_OBLIGATION_KIND_LABEL[obligation.kind] || obligation.kind || '义务', 'muted'),
      chip(SOURCE_OBLIGATION_STATUS_LABEL[obligation.status] || obligation.status || '未知', statusTone),
      obligation.targetStageId ? chip(`目标阶段：${stageLabel(obligation.targetStageId)}`, 'info') : null,
      h('span', { class: 'space-id', text: obligation.id }),
    ),
    h('span', { text: obligation.text || (clause ? clause.text : '（无义务说明）') }),
    h(
      'div',
      { class: 'space-small space-muted' },
      `分句：${obligation.clauseId || '—'}${clause ? `（${clause.text}）` : ''} · 依据：${asArray(obligation.basis).join('、') || '—'}${obligation.reviewedAt ? ` · 审阅：${obligation.reviewer || 'user'} @ ${formatTime(obligation.reviewedAt)}` : ''}`,
    ),
    pending
      ? h(
          'div',
          { class: 'space-actions' },
          actionButton('确认来源义务', `review-source-${obligation.id}`, () => void reviewSourceObligation(obligation.id, 'confirmed'), {
            primary: true,
            disabled: state.busy,
            title: '用户审阅确认；确认后该义务才满足阶段来源覆盖条件',
          }),
          actionButton('延期审阅', `review-source-defer-${obligation.id}`, () => void reviewSourceObligation(obligation.id, 'deferred'), {
            disabled: state.busy,
            title: '标记为延期（不计入已确认，阶段来源条件仍不满足）',
          }),
        )
      : null,
  );
}

async function reviewSourceObligation(obligationId, decision) {
  if (!state.projectId || state.busy) return;
  await performAction(
    'review-source',
    { obligationId, decision, note: decision === 'confirmed' ? '用户在来源台账中审阅确认' : '用户延期审阅' },
    { label: `${decision === 'confirmed' ? '确认' : '延期'}来源义务 ${obligationId}` },
  );
}

async function reviewAllSources() {
  if (!state.projectId || state.busy) return;
  const ledgerView = sourceLedgerView();
  if (!ledgerView) return;
  const pending = sourcePendingObligations(ledgerView.obligations);
  if (!pending.length) return;
  let confirmedCount = 0;
  let failure = null;
  for (const obligation of pending) {
    const response = await performAction(
      'review-source',
      { obligationId: obligation.id, decision: 'confirmed', note: '用户在来源台账点击“全部确认”逐条确认' },
      { label: `确认来源义务 ${obligation.id}` },
    );
    if (!response) {
      failure = state.lastError;
      break;
    }
    confirmedCount += 1;
  }
  if (failure) {
    setStatus('error', `逐条确认中断：已确认 ${confirmedCount}/${pending.length}（${failure.message}）`, failure.code);
  } else {
    setStatus('ok', `已逐条确认 ${confirmedCount}/${pending.length} 条来源义务；来源覆盖条件将在下一次阶段检查时生效。`);
  }
  render();
}

/* ---------------- 总览 ---------------- */

function renderOverview() {
  const view = state.view;
  const space = asObject(view.space);
  const scope = asObject(space.scope);
  const satisfiability = asObject(view.satisfiability);
  const counts = asObject(view.counts);
  const holeCounts = asObject(counts.holes);
  const obligationCounts = asObject(counts.obligations);
  const stageCounts = asObject(counts.stages);
  const cost = asObject(view.cost);
  const checklist = asObject(view.finalDeliveryChecklist);

  const summaryCards = h(
    'div',
    { class: 'space-overview-grid' },
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '可满足性' })),
      h(
        'div',
        { class: 'space-card-body' },
        h('div', { class: 'space-actions' }, chip(satisfiability.status || 'unknown', satisfiabilityTone(satisfiability.status)), chip(`候选 ${satisfiability.candidateCount === undefined ? '?' : satisfiability.candidateCount}`, 'muted'), chip(`有效 ${satisfiability.validCandidateCount === undefined ? '?' : satisfiability.validCandidateCount}`, 'ok')),
        satisfiability.reason ? details('查看不可满足 / 未知原因', preJson(satisfiability.reason)) : h('p', { class: 'space-muted space-small', text: '完整有限候选域枚举状态；sat 表示存在通过类型/执行校验的完整见证。' }),
        kv('宇宙哈希', h('span', { class: 'space-id', text: shortHash(satisfiability.universeHash), title: satisfiability.universeHash || '' })),
        asArray(satisfiability.recovery).length
          ? h(
              'div',
              { class: 'space-actions' },
              ...asArray(satisfiability.recovery).map((recovery) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn ghost small',
                    'data-testid': `recovery-${recovery.kind || 'unknown'}`,
                    on: { click: () => handleRecovery(recovery) },
                  },
                  recovery.label || recovery.kind || '恢复动作',
                ),
              ),
            )
          : null,
      ),
    ),
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '规模与成本' })),
      h(
        'div',
        { class: 'space-card-body' },
        h(
          'div',
          { class: 'space-metric-grid' },
          metric('洞', holeCounts.fragment === undefined && holeCounts.value === undefined ? '?' : asArray(view.holes).length, `结构 ${holeCounts.fragment || 0} · 取值 ${holeCounts.value || 0} · 适用性 ${holeCounts.applicability || 0}`),
          metric('未决洞', holeCounts.undecided || 0, `已决 ${holeCounts.resolved || 0} · 延期 ${holeCounts.deferred || 0}`),
          metric('义务', obligationCounts.total || 0, `覆盖 ${obligationCounts.covered || 0} · 阻断 ${obligationCounts.blocked || 0}`),
          metric('阶段', stageCounts.ready || 0, `可放行 ${stageCounts.ready || 0} · 产物 ${stageCounts.emitted || 0}`),
        ),
        h(
          'div',
          { class: 'space-kv' },
          kv('墙钟', cost.wallMs === undefined ? '—' : `${cost.wallMs} ms`),
          kv('候选物化', cost.candidatesMaterialized === undefined ? '—' : String(cost.candidatesMaterialized)),
          kv('动作执行', cost.actionExecutions === undefined ? '—' : String(cost.actionExecutions)),
          kv('查询执行', cost.queryExecutions === undefined ? '—' : String(cost.queryExecutions)),
          kv('观察投影', cost.projectedObservers === undefined ? '—' : String(cost.projectedObservers)),
        ),
        asObject(view.limits).maxCandidates === undefined
          ? null
          : h('p', { class: 'space-small space-muted', text: `候选预算上限 ${view.limits.maxCandidates}；超出预算返回 unknown（candidateBudgetExceeded=${Boolean(view.limits.candidateBudgetExceeded)}）。` }),
      ),
    ),
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '范围与来源' })),
      h(
        'div',
        { class: 'space-card-body' },
        kv('空间', space.title || view.spaceId),
        kv('范围', scope.description || scope.id || '—'),
        kv('展示列', idChips(asObject(space.presentation).historyColumns, '未声明')),
        h('div', { class: 'space-basis-list' }, ...asArray(space.sources).map(sourceBasisNode)),
      ),
    ),
  );

  const questions = asArray(view.nextQuestions);
  const questionsCard = h(
    'section',
    { class: 'space-card' },
    h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '下一批问题（按优先级）' }), h('span', { class: 'space-card-aside', text: `${questions.length} 项` })),
    h(
      'div',
      { class: 'space-card-body' },
      questions.length
        ? h(
            'div',
            { class: 'space-stack' },
            ...questions.map((question) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'space-question',
                  'data-testid': `next-question-${question.holeId}`,
                  on: { click: () => goToHole(question.holeId) },
                },
                h('span', { class: 'space-question-priority', text: String(question.priority === undefined ? '—' : question.priority) }),
                h('span', { text: question.title || question.holeId }),
                asArray(question.blockingStageIds).length ? chip(`阻塞 ${question.blockingStageIds.length} 个阶段`, 'warn') : null,
                h('span', { class: 'space-small space-muted', text: `选项 ${question.optionCount === undefined ? '?' : question.optionCount}` }),
              ),
            ),
          )
        : h('p', { class: 'space-muted', text: '当前没有待提出的人工问题（所有阻塞项可能都能由工程侧处置）。' }),
    ),
  );

  const stageRows = asArray(view.stages).map((stage) =>
    h(
      'div',
      { class: 'space-timeline-item' },
      chip(`阶段 ${stage.order === undefined ? '?' : stage.order}`, 'muted'),
      h('button', { type: 'button', class: 'btn ghost small', 'data-testid': `overview-stage-${stage.id}`, on: { click: () => goToStage(stage.id) } }, stage.title || stage.id),
      chip(STAGE_STATUS_LABEL[stage.status] || stage.status || '未知', stageTone(stage.status)),
      asObject(stage.readiness).ready === true ? chip('Ready', 'ok') : chip(`blockers ${asArray(asObject(stage.readiness).blockers).length}`, 'warn'),
    ),
  );
  const stagesCard = h(
    'section',
    { class: 'space-card' },
    h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '阶段概览' })),
    h('div', { class: 'space-card-body' }, stageRows.length ? h('div', { class: 'space-timeline' }, ...stageRows) : h('p', { class: 'space-muted', text: '暂无阶段契约。' })),
  );

  const checklistCard = h(
    'section',
    { class: 'space-card' },
    h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '最终交付清单' })),
    h(
      'div',
      { class: 'space-card-body' },
      asArray(checklist.requiredStageIds).length ? kv('必需阶段', idChips(checklist.requiredStageIds)) : null,
      kv('无条件义务', idChips(checklist.unconditionalObligationIds, '无')),
      kv('条件义务', idChips(checklist.conditionalObligationIds, '无')),
      kv('仍余未决洞', idChips(checklist.outstandingHoleIds, '无')),
      kv('仍余义务', idChips(checklist.outstandingObligationIds, '无')),
      checklist.coveragePolicy ? h('div', { class: 'space-quote', text: checklist.coveragePolicy }) : null,
      h('p', { class: 'space-small space-muted', text: '早期阶段通过不解除后续义务；清单跨阶段保留。' }),
    ),
  );

  const overviewSourceCard = renderSourceLedgerCard();
  return h('div', { class: 'space-stack' }, summaryCards, ...(overviewSourceCard ? [overviewSourceCard] : []), questionsCard, stagesCard, checklistCard);
}

function metric(label, value, detail) {
  return h('div', { class: 'space-metric' }, h('div', { class: 'space-metric-value', text: String(value) }), h('div', { class: 'space-metric-label', text: `${label}${detail ? ` · ${detail}` : ''}` }));
}

function sourceBasisNode(source) {
  const safe = asObject(source);
  return h(
    'div',
    { class: 'space-basis-item' },
    h('span', { class: 'space-id', text: `${safe.id || '—'} · ${SOURCE_KIND_LABEL[safe.kind] || safe.kind || '来源'}` }),
    h('span', { text: safe.text || '（无原文）' }),
    asArray(safe.clauseIds).length ? h('span', { class: 'space-muted space-small', text: `条款：${asArray(safe.clauseIds).join('、')}` }) : null,
  );
}

function handleRecovery(recovery) {
  const kind = recovery && recovery.kind ? recovery.kind : 'inspect-diagnostics';
  if (kind === 'inspect-diagnostics') {
    state.activeTab = 'candidates';
    syncHash();
    render();
    setStatus('info', '下面列出了无效候选与诊断信息。');
    return;
  }
  if (kind === 'resolve-conflict') {
    setStatus('info', '冲突处置：先确认相互矛盾的洞或查看阶段见证，再修改决策。');
    return;
  }
  if (kind === 'adjust-budget') {
    setStatus('info', '预算不足：当前空间超出候选枚举预算，需要缩小宇宙或调整预算后再求解。');
    return;
  }
  setStatus('info', `恢复动作：${recovery.label || kind}`);
}

/* ---------------- 未决项 ---------------- */

function renderHoles() {
  const view = state.view;
  const holes = asArray(view.holes);
  if (!holes.length) {
    return h('div', { class: 'space-empty' }, h('strong', { text: '当前空间没有声明洞。' }), h('span', { class: 'space-muted', text: '所有结构、取值与适用性均已确定。' }));
  }
  const groups = [];
  for (const hole of holes) {
    const stageId = hole.targetStageId || '';
    let group = groups.find((item) => item.stageId === stageId);
    if (!group) {
      group = { stageId, holes: [] };
      groups.push(group);
    }
    group.holes.push(hole);
  }
  groups.sort((a, b) => {
    const orderA = a.stageId ? stageOrderIndex(a.stageId) : 9998;
    const orderB = b.stageId ? stageOrderIndex(b.stageId) : 9998;
    return orderA - orderB;
  });

  const children = [];
  const sourceCard = renderSourceLedgerCard();
  if (sourceCard) children.push(sourceCard);
  if (state.reopenPlan) children.push(reopenPlanCard(state.reopenPlan));
  if (state.view.lastProbe) children.push(probeResultCard(state.view.lastProbe, state.lastProbeEventId));
  for (const group of groups) {
    const stage = group.stageId ? stageById(group.stageId) : null;
    children.push(
      h(
        'div',
        { class: 'space-group-head' },
        h('h2', { class: 'space-group-title', text: stage ? `阶段 ${stage.order === undefined ? '' : `${stage.order} · `}${stage.title || stage.id}` : '未指定目标阶段' }),
        h('span', { class: 'space-group-sub', text: `${group.holes.length} 个洞` }),
      ),
    );
    children.push(h('div', { class: 'space-card-grid' }, ...group.holes.map((hole) => renderHoleCard(hole))));
  }
  return h('div', { class: 'space-stack' }, ...children);
}

function renderHoleCard(hole) {
  const resolved = hole.status === 'resolved';
  const inactive = !holeIsActive(hole);
  const domain = domainOf(hole);
  const pick = currentPick(hole);
  const decision = authoritativeDecisionForHole(hole);
  const deferral = asObject(hole.deferral);
  const deferTargets = asArray(deferral.targetStageIds).filter(Boolean);
  if (!state.deferTargets.has(hole.id) && deferTargets.length) state.deferTargets.set(hole.id, deferTargets[0]);
  const deferTarget = state.deferTargets.get(hole.id) || deferTargets[0] || hole.targetStageId || '';
  const noteValue = state.notes.get(hole.id) || '';

  const meta = h(
    'div',
    { class: 'space-hole-meta' },
    h('span', { class: 'space-hole-meta-item', text: `目标阶段：${hole.targetStageId ? stageLabel(hole.targetStageId) : '—'}` }),
    h('span', { class: 'space-hole-meta-item', text: `决策角色：${hole.decisionRole || '—'}` }),
    h('span', { class: 'space-hole-meta-item', text: `影响观察：${asArray(hole.affects).length ? asArray(hole.affects).join('、') : '—'}` }),
    asArray(hole.blockingStageIds).length ? h('span', { class: 'space-hole-meta-item', text: `当前阻塞阶段：${asArray(hole.blockingStageIds).map(stageLabel).join('、')}` }) : null,
    hole.activeWhen ? h('span', { class: 'space-hole-meta-item', text: `激活条件：${hole.activeWhen.holeId} = ${formatValue(hole.activeWhen.equals)}` }) : null,
  );

  const options = domain.length
    ? h(
        'div',
        { class: 'space-options' },
        ...domain.map((entry) => renderOption(hole, entry, pick !== null && valueKey(entry.value) === valueKey(pick))),
      )
    : h('p', { class: 'space-muted space-small', text: '该洞没有声明有限域，无法在页面上枚举选择。' });

  const noteInput = h('input', {
    type: 'text',
    class: 'space-note-input',
    placeholder: '备注（可选，随决策记录）',
    value: noteValue,
    'aria-label': `${hole.title || hole.id} 的决策备注`,
    'data-testid': `note-${hole.id}`,
    on: {
      input: (event) => {
        state.notes.set(hole.id, event.target.value);
      },
    },
  });

  const actions = [];
  actions.push(
    actionButton(
      '试用此选择',
      `probe-${hole.id}`,
      () => {
        state.lastProbeHoleId = hole.id;
        state.lastProbeEventId = '';
        const assignment = pick === null ? {} : { [hole.id]: pick };
        void performAction('probe', { assignment }, { label: `试用 ${hole.title || hole.id}` });
      },
      { disabled: state.busy, title: '运行探测；记录 probe 事件，但不改变空间状态' },
    ),
  );

  if (!resolved && !inactive) {
    actions.push(
      actionButton(
        '记录选择',
        `select-${hole.id}`,
        () => void performAction('select', { holeId: hole.id, value: pick, note: noteValue }, { label: `记录选择 ${hole.title || hole.id}` }),
        { disabled: state.busy || pick === null, title: pick === null ? '先在右侧选择一个分支' : '只记录明确选择（space_selection），不改洞的求解状态' },
      ),
    );
    actions.push(
      actionButton(
        '确认选择',
        `confirm-${hole.id}`,
        () => void performAction('confirm', { holeId: hole.id, value: pick, note: noteValue }, { label: `确认选择 ${hole.title || hole.id}` }),
        { disabled: state.busy || pick === null, primary: true, title: pick === null ? '先选择分支（或先记录选择）' : '写入正式决策并把洞置为已决' },
      ),
    );
  }

  if (resolved) {
    actions.push(
      actionButton(
        '改选为此选择',
        `replace-${hole.id}`,
        () => void performAction('replace', { holeId: hole.id, value: pick, note: noteValue }, { label: `改选 ${hole.title || hole.id}` }),
        { disabled: state.busy || pick === null, title: '对已决洞改选；内部等价于撤回 + 确认，但只记录一条 replace 事件' },
      ),
    );
    if (decision && decision.id) {
      actions.push(
        actionButton(
          '撤回决策',
          `retract-${decision.id}`,
          () => void performAction('retract', { decisionId: decision.id, note: noteValue }, { label: `撤回 ${decision.id}` }),
          { danger: true, disabled: state.busy, title: '撤回后返回重开计划，展示被重开/保留的阶段与证据' },
        ),
      );
    }
  }

  if (!resolved && deferral.allowed === true) {
    if (deferTargets.length > 1) {
      actions.push(
        h(
          'select',
          {
            class: 'space-select',
            'data-testid': `defer-target-${hole.id}`,
            'aria-label': '延期目标阶段',
            on: {
              change: (event) => {
                state.deferTargets.set(hole.id, event.target.value);
                render();
              },
            },
          },
          ...deferTargets.map((targetId) => h('option', { value: targetId, selected: targetId === deferTarget, text: stageLabel(targetId) })),
        ),
      );
    }
    actions.push(
      actionButton(
        '延期到后续阶段',
        `defer-${hole.id}`,
        () => void performAction('defer', { holeId: hole.id, targetStageId: deferTarget }, { label: `延期 ${hole.title || hole.id}` }),
        { disabled: state.busy || inactive || !deferTarget, title: deferTarget ? `延期到 ${stageLabel(deferTarget)}；仅当阶段契约允许时可执行` : '没有可延期到的后续阶段' },
      ),
    );
  }

  if (resolved && hole.resolution) {
    return h(
      'article',
      holeCardAttrs(hole),
      h(
        'header',
        { class: 'space-card-head' },
        h('div', { class: 'space-title-row' }, h('h3', { class: 'space-card-title', text: hole.title || hole.id }), chip(KIND_LABEL[hole.kind] || hole.kind, 'muted'), chip(HOLE_STATUS_LABEL[hole.status] || hole.status, holeStatusTone(hole.status))),
        h('span', { class: 'space-id', text: hole.id }),
      ),
      h(
        'div',
        { class: 'space-card-body' },
        h('p', { class: 'space-muted', text: hole.question || '（无问题文本）' }),
        meta,
        h(
          'div',
          { class: 'space-resolution-banner is-ok' },
          chip(`已决：${pickLabel(hole, hole.resolution.value)}`, 'ok'),
          h('span', { class: 'space-small', text: `价值 ${formatValue(hole.resolution.value)}` }),
          h('span', { class: 'space-small space-muted', text: `决策 ${hole.resolution.decisionId || '—'} · ${formatTime(hole.resolution.recordedAt)}` }),
        ),
        options,
        h('div', { class: 'space-actions' }, noteInput, ...actions),
        hole.note ? h('p', { class: 'space-small space-muted', text: `备注：${hole.note}` }) : null,
        renderHoleAiSection(hole),
        basisSection(hole),
      ),
    );
  }

  return h(
    'article',
    holeCardAttrs(hole, inactive),
    h(
      'header',
      { class: 'space-card-head' },
      h('div', { class: 'space-title-row' }, h('h3', { class: 'space-card-title', text: hole.title || hole.id }), chip(KIND_LABEL[hole.kind] || hole.kind, 'muted'), chip(HOLE_STATUS_LABEL[hole.status] || hole.status, holeStatusTone(hole.status))),
      h('span', { class: 'space-id', text: hole.id }),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h('p', { class: 'space-muted', text: hole.question || '（无问题文本）' }),
      meta,
      inactive ? h('div', { class: 'space-block', text: '当前不适用：该洞的激活条件尚未满足，不参与候选枚举；先处置其依赖的适用性洞。' }) : null,
      hole.status === 'out_of_scope' ? h('div', { class: 'space-block', text: '已确认超出本轮交付范围；保留范围依据与恢复入口。' }) : null,
      hole.selection
        ? h(
            'div',
            { class: 'space-resolution-banner is-warn' },
            chip(`已记录选择：${pickLabel(hole, hole.selection.value)}（未确认）`, 'warn'),
            h('span', { class: 'space-small space-muted', text: `${hole.selection.eventId || '—'} · ${formatTime(hole.selection.recordedAt)}` }),
          )
        : null,
      options,
      asArray(hole.domain).some((entry) => typeof entry.consequence === 'string' && entry.consequence) ? h('p', { class: 'space-small space-muted', text: '选项上方为业务后果；选中后“记录选择”只留痕，“确认选择”才写入正式决策。' }) : null,
      h('div', { class: 'space-actions' }, noteInput, ...actions),
      !resolved && deferral.allowed !== true && deferral.reason ? h('p', { class: 'space-small space-muted', text: `不可延期：${deferral.reason}` }) : null,
      hole.note ? h('p', { class: 'space-small space-muted', text: `备注：${hole.note}` }) : null,
      hole.kind === 'applicability' ? applicabilityBranches(hole) : null,
      renderHoleAiSection(hole),
      basisSection(hole),
    ),
  );
}

function holeCardAttrs(hole, inactive = false) {
  const classes = ['space-card', 'space-hole'];
  if (hole.status === 'resolved') classes.push('is-resolved');
  if (inactive) classes.push('is-inactive');
  if (state.focusHoleId === hole.id) classes.push('is-focus');
  return {
    class: classes.join(' '),
    'data-testid': `hole-${hole.id}`,
    'data-hole-id': hole.id,
    id: `hole-${hole.id}`,
    tabindex: '-1',
  };
}

function renderOption(hole, entry, selected) {
  const key = valueKey(entry.value);
  return h(
    'button',
    {
      type: 'button',
      class: `space-option${selected ? ' is-selected' : ''}`,
      'data-testid': `option-${hole.id}-${key}`,
      'aria-pressed': selected ? 'true' : 'false',
      disabled: state.busy,
      on: {
        click: () => {
          state.picks.set(hole.id, entry.value);
          render();
        },
      },
    },
    h('span', { class: 'space-option-mark', text: selected ? '●' : '○', 'aria-hidden': 'true' }),
    h(
      'span',
      { class: 'space-option-body' },
      h('span', { class: 'space-option-label', text: entry.label || key }),
      entry.consequence ? h('span', { class: 'space-option-consequence', text: entry.consequence }) : null,
      h('span', { class: 'space-option-value', text: key }),
    ),
  );
}

function basisSection(hole) {
  const basis = asArray(hole.basis);
  if (!basis.length) return null;
  return h(
    'div',
    { class: 'space-kv-list' },
    h('span', { class: 'space-kv-label', text: '来源原文依据' }),
    h('div', { class: 'space-basis-list' }, ...basis.map(sourceBasisNode)),
  );
}

function applicabilityBranches(hole) {
  const view = state.view || {};
  const conditionalObligations = asArray(view.obligations).filter((obligation) => {
    const derivation = asObject(obligation.derivation);
    const conditionalOn = asObject(derivation.conditionalOn);
    return conditionalOn.holeId === hole.id;
  });
  return h(
    'div',
    { class: 'space-subcard' },
    h('div', { class: 'space-title-row' }, h('strong', { text: '适用性分支与条件义务' })),
    h(
      'ul',
      { class: 'space-basis-list' },
      ...asArray(hole.domain).map((entry) =>
        h(
          'li',
          { class: 'space-basis-item' },
          h('strong', { text: `${formatValue(entry.value)} 分支` }),
          h('span', { text: entry.consequence || '—' }),
        ),
      ),
    ),
    conditionalObligations.length
      ? h(
          'div',
          { class: 'space-chips' },
          ...conditionalObligations.map((obligation) =>
            h('button', { type: 'button', class: 'btn ghost small', 'data-testid': `conditional-obligation-${obligation.id}`, on: { click: () => goToObligationTarget(obligation) } }, obligation.id),
          ),
        )
      : h('p', { class: 'space-small space-muted', text: '该分支由知识模块产生的条件义务会出现在义务台账（带“条件义务”标记）。' }),
  );
}

function actionButton(label, testId, onClick, options = {}) {
  return h(
    'button',
    {
      type: 'button',
      class: `btn small${options.primary ? ' primary' : ''}${options.danger ? ' danger' : ''}`,
      'data-testid': testId,
      disabled: options.disabled === true || state.busy,
      title: options.title || undefined,
      on: { click: onClick },
    },
    state.busy && state.busyAction && options.busyLabelWhen === state.busyAction ? '执行中…' : label,
  );
}

function probeResultCard(lastProbe, eventId = '') {
  const probe = asObject(lastProbe);
  const steps = asArray(probe.steps);
  const queryResults = normalizeQueryResults(probe.queryResults);
  const recordedEventId = probe.recordedEventId || eventId || '';
  return h(
    'section',
    { class: 'space-card', 'data-testid': 'probe-result' },
    h(
      'header',
      { class: 'space-card-head' },
      h('h2', { class: 'space-card-title', text: '最近一次探测（不改变空间）' }),
      chip(recordedEventId ? '已记录 probe 事件' : 'probe', 'info'),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h(
        'div',
        { class: 'space-kv' },
        kv('候选键', h('span', { class: 'space-id', text: probe.candidateKey || '—' })),
        kv('赋值', probe.assignment ? h('span', { class: 'space-id', text: oneLine(JSON.stringify(probe.assignment)) }) : '—'),
        kv('轨迹', probe.trajectoryId || '—'),
        kv('事件', recordedEventId || '—'),
      ),
      h('p', { class: 'space-small space-muted', text: '探测采用补齐值：未显式赋值的洞取当前已决值或域首值；probe 只记录 space_probe 事件，不改变空间 revision。' }),
      steps.length
        ? h(
            'div',
            { class: 'space-table-wrap' },
            h(
              'table',
              { class: 'space-table' },
              h('thead', {}, h('tr', {}, h('th', { text: '步骤' }), h('th', { text: '状态' }), h('th', { text: '原因码' }), h('th', { text: '通知' }), h('th', { text: '状态量' }))),
              h(
                'tbody',
                {},
                ...steps.map((step) =>
                  h(
                    'tr',
                    { class: 'space-table-row' },
                    h('td', {}, h('span', { class: 'space-small', text: `${step.label || step.stepId || '—'}` }), h('span', { class: 'space-id', text: step.stepId || '' })),
                    h('td', {}, chip(step.status || 'unknown', stepTone(step.status))),
                    h('td', { text: asArray(step.reasonCodes).length ? asArray(step.reasonCodes).join('、') : '—' }),
                    h('td', { text: asArray(step.notices).length ? asArray(step.notices).map((notice) => (typeof notice === 'string' ? notice : oneLine(JSON.stringify(notice)))).join('；') : '—' }),
                    h('td', {}, step.state === undefined ? h('span', { class: 'space-muted', text: '—' }) : details('查看状态量', preJson(step.state))),
                  ),
                ),
              ),
            ),
          )
        : h('p', { class: 'space-muted', text: '探测没有返回步骤。' }),
      queryResults.length
        ? h(
            'div',
            { class: 'space-kv-list' },
            h('span', { class: 'space-kv-label', text: '尾部查询结果' }),
            ...queryResults.map((query) =>
              h(
                'div',
                { class: 'space-subcard' },
                h('div', { class: 'space-title-row' }, h('strong', { text: query.queryId || '—' }), chip(query.status || 'unknown', stepTone(query.status))),
                h('pre', { class: 'space-pre', text: jsonPretty(query.rows === undefined ? query : query.rows) }),
              ),
            ),
          )
        : null,
    ),
  );
}

function normalizeQueryResults(raw) {
  if (Array.isArray(raw)) return raw.map((item) => asObject(item));
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([queryId, value]) => (value && typeof value === 'object' ? { queryId, ...value } : { queryId, rows: value }));
  }
  return [];
}

function stepTone(status) {
  if (status === 'allowed' || status === 'sat' || status === 'resolved' || status === 'stable' || status === 'covered') return 'ok';
  if (status === 'denied' || status === 'blocked' || status === 'unsat' || status === 'unstable') return 'bad';
  return 'warn';
}

/* ---------------- 义务台账 ---------------- */

function renderObligations() {
  const view = state.view;
  const obligations = asArray(view.obligations);
  const stages = asArray(view.stages);
  const kindOptions = [...new Set(obligations.map((obligation) => obligation.kind).filter(Boolean))];
  const statusOptions = [...new Set(obligations.map((obligation) => obligation.status).filter(Boolean))];

  const filters = h(
    'div',
    { class: 'space-filter-row' },
    h(
      'label',
      { class: 'space-field' },
      h('span', { text: '阶段' }),
      h(
        'select',
        {
          class: 'space-select',
          'data-testid': 'obligation-filter-stage',
          on: {
            change: (event) => {
              state.filters.stageId = event.target.value;
              render();
            },
          },
        },
        h('option', { value: '', selected: !state.filters.stageId, text: '全部阶段' }),
        ...stages.map((stage) => h('option', { value: stage.id, selected: state.filters.stageId === stage.id, text: stage.title || stage.id })),
      ),
    ),
    h(
      'label',
      { class: 'space-field' },
      h('span', { text: '种类' }),
      h(
        'select',
        {
          class: 'space-select',
          'data-testid': 'obligation-filter-kind',
          on: {
            change: (event) => {
              state.filters.kind = event.target.value;
              render();
            },
          },
        },
        h('option', { value: '', selected: !state.filters.kind, text: '全部种类' }),
        ...kindOptions.map((kind) => h('option', { value: kind, selected: state.filters.kind === kind, text: OBLIGATION_KIND_LABEL[kind] || kind })),
      ),
    ),
    h(
      'label',
      { class: 'space-field' },
      h('span', { text: '状态' }),
      h(
        'select',
        {
          class: 'space-select',
          'data-testid': 'obligation-filter-status',
          on: {
            change: (event) => {
              state.filters.status = event.target.value;
              render();
            },
          },
        },
        h('option', { value: '', selected: !state.filters.status, text: '全部状态' }),
        ...statusOptions.map((status) => h('option', { value: status, selected: state.filters.status === status, text: OBLIGATION_STATUS_LABEL[status] || status })),
      ),
    ),
  );

  const filtered = obligations.filter((obligation) => {
    if (state.filters.stageId && obligation.targetStageId !== state.filters.stageId) return false;
    if (state.filters.kind && obligation.kind !== state.filters.kind) return false;
    if (state.filters.status && obligation.status !== state.filters.status) return false;
    return true;
  });
  filtered.sort((a, b) => {
    const stageDelta = stageOrderIndex(a.targetStageId) - stageOrderIndex(b.targetStageId);
    if (stageDelta !== 0) return stageDelta;
    const kindDelta = String(a.kind || '').localeCompare(String(b.kind || ''));
    if (kindDelta !== 0) return kindDelta;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  return h(
    'div',
    { class: 'space-stack' },
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '义务台账' }), h('span', { class: 'space-card-aside', text: `${filtered.length} / ${obligations.length} 项` })),
      h('div', { class: 'space-card-body' }, filters, h('p', { class: 'space-small space-muted', text: '来源义务与知识闭包推导义务都在此列出；推导链显示模块/规则/要求/来源。点击“定位目标”跳转到相关洞或观察者。' })),
    ),
    filtered.length
      ? h('div', { class: 'space-card-grid' }, ...filtered.map((obligation) => renderObligationCard(obligation)))
      : h('div', { class: 'space-empty' }, h('strong', { text: '没有匹配的义务' }), h('span', { class: 'space-muted', text: '调整筛选条件，或确认空间闭包是否已计算。' })),
  );
}

function renderObligationCard(obligation) {
  const coverage = asObject(obligation.coverage);
  const derivation = asObject(obligation.derivation);
  const requirements = asArray(derivation.requirements);
  const policyFacts = asArray(derivation.policyFacts);
  const sourceRefs = asArray(derivation.sourceRefs);
  return h(
    'article',
    { class: 'space-card', 'data-testid': `obligation-${obligation.id}` },
    h(
      'header',
      { class: 'space-card-head' },
      h(
        'div',
        { class: 'space-title-row' },
        h('h3', { class: 'space-card-title', text: OBLIGATION_KIND_LABEL[obligation.kind] || obligation.kind || '义务' }),
        chip(OBLIGATION_STATUS_LABEL[obligation.status] || obligation.status || '未知', obligationTone(obligation.status)),
        obligation.conditional ? chip('条件义务', 'warn') : null,
        obligation.deactivatedByApplicability ? chip('已由适用性证明解除', 'muted') : null,
      ),
      h('span', { class: 'space-id', text: obligation.id }),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h(
        'div',
        { class: 'space-kv' },
        kv('目标', `${obligation.targetLabel || obligation.targetId || '—'}${obligation.targetId && obligation.targetLabel ? `（${obligation.targetId}）` : ''}`),
        kv('目标阶段', obligation.targetStageId ? stageLabel(obligation.targetStageId) : '—'),
        kv('解除方式', obligation.discharge || '—'),
        kv('来源', obligation.source === 'knowledge' ? '知识闭包推导' : '来源义务'),
        kv('激活候选', `${asArray(obligation.activeInCandidateIds).length} 个`),
      ),
      coverage.ok === false || coverage.ok === undefined
        ? h('div', { class: 'space-block', text: `覆盖说明：${coverage.code ? `[${coverage.code}] ` : ''}${coverage.message || (coverage.ok === true ? '已覆盖' : '尚未覆盖')}` })
        : h('div', { class: 'space-resolution-banner is-ok' }, chip('已覆盖', 'ok'), h('span', { class: 'space-small', text: coverage.message || '满足覆盖判据' })),
      derivation.moduleId || derivation.ruleId
        ? details(
            '推导链',
            h(
              'div',
              { class: 'space-subcard' },
              h('div', { class: 'space-kv' }, kv('模块实例', derivation.moduleInstanceId || '—'), kv('模块', derivation.moduleId || '—'), kv('规则', derivation.ruleId || '—'), kv('规则标题', derivation.title || '—')),
              requirements.length ? h('div', { class: 'space-kv' }, kv('有效要求', requirements.map((item) => `${item.kind || ''}:${item.detail || ''}`).join('；'))) : null,
              policyFacts.length ? h('div', { class: 'space-kv' }, kv('政策事实', policyFacts.map((fact) => `${fact.name}=${formatValue(fact.value)}`).join('；'))) : null,
              sourceRefs.length ? h('div', { class: 'space-kv' }, kv('来源引用', sourceRefs.join('、'))) : null,
            ),
          )
        : null,
      asArray(obligation.basis).length ? details('来源依据', h('div', { class: 'space-basis-list' }, ...asArray(obligation.basis).map(sourceBasisNode))) : null,
      h(
        'div',
        { class: 'space-actions' },
        actionButton('定位目标', `obligation-goto-${obligation.id}`, () => goToObligationTarget(obligation), { title: '跳转到义务目标对应的洞或阶段' }),
      ),
    ),
  );
}

function goToObligationTarget(obligation) {
  const targetId = obligation && obligation.targetId ? String(obligation.targetId) : '';
  if (findHole(targetId)) {
    goToHole(targetId);
    return;
  }
  const stage = stageById(targetId);
  if (stage) {
    goToStage(stage.id);
    return;
  }
  if (obligation && obligation.targetStageId) {
    goToStage(obligation.targetStageId);
    return;
  }
  setStatus('info', `目标 ${targetId || '（空）'} 不是当前视图中的洞或阶段，可查看观察者与阶段稳定性。`);
}

/* ---------------- 阶段 ---------------- */

function renderStages() {
  const stages = asArray(state.view.stages).slice().sort((a, b) => {
    const orderA = a.order === undefined ? 0 : a.order;
    const orderB = b.order === undefined ? 0 : b.order;
    return orderA - orderB;
  });
  if (!stages.length) {
    return h('div', { class: 'space-empty' }, h('strong', { text: '当前空间没有阶段契约。' }), h('span', { class: 'space-muted', text: '阶段由种子空间声明。' }));
  }
  const artifacts = asArray(state.view.artifacts);
  return h('div', { class: 'space-stack' }, ...stages.map((stage) => renderStageCard(stage, artifacts)));
}

function renderStageCard(stage, artifacts) {
  const readiness = asObject(stage.readiness);
  const conditions = asObject(readiness.conditions);
  const blockers = asArray(readiness.blockers);
  const stability = asObject(stage.stability);
  const contract = asObject(stage.contract);
  const ready = readiness.ready === true;
  const artifact = asObject(stage.artifact) && stage.artifact ? stage.artifact : artifacts.find((item) => item.stageId === stage.id);
  const evidenceIds = artifact ? asArray(artifact.evidenceIds) : [];

  const conditionKeys = ['nonEmpty', 'covered', 'stable', 'authorized', 'evidenceReady', 'sourceCovered'];
  const legacySourceCondition = state.view && state.view.sourceLedger
    ? undefined
    : { ok: true, legacy: true, detail: '旧空间无来源台账（legacy，视为满足）' };
  const conditionList = h(
    'ul',
    { class: 'space-conditions' },
    ...conditionKeys.map((key) => {
      const condition = key === 'sourceCovered' ? conditions.sourceCovered || legacySourceCondition : conditions[key];
      return readinessConditionRow(CONDITION_LABEL[key], condition);
    }),
  );

  const stabilityRows = asArray(contract.observerIds).map((observerId) => {
    const status = observerStatus(stage, observerId);
    return h(
      'div',
      { class: 'space-timeline-item' },
      h('span', { class: 'space-id', text: observerId }),
      chip(status === 'stable' ? '稳定' : status === 'unstable' ? '不稳定' : '未知', stabilityTone(status)),
    );
  });

  const witness = asObject(stability.witness);
  const witnessSummary =
    witness.candidateA || witness.candidateB
      ? h(
          'div',
          { class: 'space-block' },
          h('div', { class: 'space-title-row' }, chip('存在差异见证', 'warn'), h('span', { class: 'space-small', text: `候选 ${asObject(witness.candidateA).id || 'A'} ↔ ${asObject(witness.candidateB).id || 'B'}` })),
          asArray(witness.differingKeys).length ? h('div', { class: 'space-small', text: `差异键：${asArray(witness.differingKeys).join('、')}` }) : null,
          h(
            'button',
            { type: 'button', class: 'btn ghost small', 'data-testid': `witness-jump-${stage.id}`, on: { click: () => goToWitness(stage.id) } },
            '到“候选与差异”查看逐步对比',
          ),
        )
      : null;

  const uniqueBlockers = blockers.filter((blocker, index) => {
    const key = `${blocker.code || ''}|${blocker.message || blocker.id || ''}`;
    return blockers.findIndex(item => `${item.code || ''}|${item.message || item.id || ''}` === key) === index;
  });

  const blockerNodes = uniqueBlockers.map((blocker, index) => {
    const action = asObject(blocker.action);
    return h(
      'div',
      { class: 'space-blocker', 'data-testid': `stage-blocker-${stage.id}-${index}` },
      h('span', { text: `${blocker.code ? `[${blocker.code}] ` : ''}${blocker.message || blocker.id || '未满足条件'}` }),
      h(
        'button',
        { type: 'button', class: 'btn ghost small', 'data-testid': `blocker-action-${stage.id}-${index}`, on: { click: () => handleBlockerAction(stage, blocker) } },
        '去处理',
      ),
    );
  });

  const artifactNode = artifact ? artifactCard(artifact, { stage }) : null;

  return h(
    'article',
    { class: 'space-card', 'data-testid': `stage-card-${stage.id}`, id: `stage-card-${stage.id}`, tabindex: '-1' },
    h(
      'header',
      { class: 'space-card-head' },
      h(
        'div',
        { class: 'space-stage-head' },
        h('span', { class: 'space-stage-order', text: String(stage.order === undefined ? '?' : stage.order) }),
        h('h2', { class: 'space-card-title', text: stage.title || stage.id }),
        chip(STAGE_STATUS_LABEL[stage.status] || stage.status || '未知', stageTone(stage.status)),
        h('span', { class: 'space-stage-ready', 'data-testid': `stage-ready-${stage.id}`, 'data-ready': ready ? 'true' : 'false', text: ready ? '可放行' : '阻塞' }),
      ),
      h('span', { class: 'space-id', text: stage.id }),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h(
        'div',
        { class: 'space-stage-layout' },
        h(
          'div',
          { class: 'space-stage-col' },
          h('div', { class: 'space-small space-muted', text: stage.deliveryTask || '（阶段交付任务未声明）' }),
          h('strong', { class: 'space-small', text: '五条件清单' }),
          conditionList,
          uniqueBlockers.length ? h('div', { class: 'space-kv-list' }, h('span', { class: 'space-kv-label', text: `blockers（${uniqueBlockers.length}）` }), ...blockerNodes) : h('div', { class: 'space-resolution-banner is-ok' }, chip('无 blocker', 'ok'), h('span', { class: 'space-small', text: '五项条件全部通过' })),
        ),
        h(
          'div',
          { class: 'space-stage-col' },
          h(
            'div',
            { class: 'space-kv' },
            kv('观察者', idChips(contract.observerIds, '无')),
            kv('必须义务', idChips(contract.obligationIds, '无')),
            kv('依赖阶段', idChips(contract.requiredStageIds, '无')),
            kv('证据政策', contract.evidencePolicy || '—'),
          ),
          h('strong', { class: 'space-small', text: '观察者稳定性' }),
          h('div', { class: 'space-timeline' }, stabilityRows.length ? stabilityRows : [h('span', { class: 'space-muted space-small', text: '阶段未声明观察者。' })]),
          stability.status ? h('div', { class: 'space-chips' }, chip(`稳定性：${stability.status}`, stabilityTone(stability.status))) : null,
          witnessSummary,
          h(
            'div',
            { class: 'space-actions' },
            actionButton(
              '检查阶段（写稳定性证据）',
              `check-stage-${stage.id}`,
              () => void performAction('check-stage', { stageId: stage.id }, { label: `检查阶段 ${stage.title || stage.id}` }),
              { title: '在完整有限候选域上检查观察稳定性；stable 时写入稳定性证据' },
            ),
            actionButton(
              '编译阶段产物',
              `emit-stage-${stage.id}`,
              () => void performAction('emit-stage', { stageId: stage.id }, { label: `编译阶段产物 ${stage.title || stage.id}` }),
              { primary: true, disabled: !ready, title: ready ? '写入不可变阶段产物' : '仅当 Ready 为 true 时可编译产物' },
            ),
          ),
        ),
      ),
      artifactNode,
      asArray(stage.artifact && stage.artifact.residualHoleIds).length
        ? h('div', { class: 'space-small space-muted', text: `产物残余未决洞：${asArray(stage.artifact.residualHoleIds).join('、')}` })
        : null,
    ),
  );
}

function readinessConditionRow(label, condition) {
  const safe = asObject(condition);
  const ok = safe.ok === true;
  const details = [];
  if (condition === undefined || condition === null) details.push('尚未计算');
  else {
    if (safe.detail) details.push(String(typeof safe.detail === 'string' ? safe.detail : oneLine(JSON.stringify(safe.detail))));
    for (const blocker of asArray(safe.blockers)) details.push(`${blocker.code ? `[${blocker.code}] ` : ''}${blocker.message || blocker.id || blocker.obligationId || ''}`);
    if (asArray(safe.unstableObserverIds).length) details.push(`不稳定观察者：${asArray(safe.unstableObserverIds).join('、')}`);
    if (asArray(safe.unknownObserverIds).length) details.push(`未知观察者：${asArray(safe.unknownObserverIds).join('、')}`);
    if (safe.evidenceId) details.push(`证据：${safe.evidenceId}`);
  }
  return h(
    'li',
    { class: `space-condition${ok ? ' is-ok' : ' is-bad'}` },
    h('span', { class: 'space-condition-mark', text: ok ? '✓' : '✗', 'aria-hidden': 'true' }),
    h('span', { class: 'space-condition-label', text: label }),
    h('span', { class: 'space-condition-detail', text: details.filter(Boolean).join('；') || (ok ? '通过' : '未通过') }),
  );
}

function handleBlockerAction(stage, blocker) {
  const action = asObject(blocker.action);
  const kind = action.kind || '';
  const targetId = action.targetId || blocker.targetId || '';
  if (kind === 'open-hole' || kind === 'defer-hole') {
    if (findHole(targetId)) {
      goToHole(targetId);
      return;
    }
    setStatus('info', `该 blocker 指向的洞 ${targetId || '（未知）'} 不在当前视图中。`);
    return;
  }
  if (kind === 'review-source' || kind === 'open-source') {
    state.activeTab = 'holes';
    const obligationId = String(targetId || '');
    if (obligationId.startsWith('source-obligation.')) {
      state.sourceFocusObligation = obligationId;
      state.pendingFocusTestId = `source-obligation-${obligationId}`;
    } else {
      state.sourceFocusObligation = '';
      state.pendingFocusTestId = 'source-ledger';
    }
    syncHash();
    render();
    setStatus('info', kind === 'review-source' ? `到来源台账确认义务 ${obligationId || '（全部）'}：用户审阅确认后才满足来源条件。` : '来源覆盖不完整：请查看来源台账中的未覆盖分句。');
    return;
  }
  if (kind === 'record-evidence') {
    goToChangeStage(stage.id);
    setStatus('info', `到“变更与证据”页为阶段 ${stage.title || stage.id} 运行系统验证证据。`);
    return;
  }
  if (kind === 'resolve-conflict') {
    state.activeTab = 'candidates';
    state.witnessStageId = stage.id;
    state.pendingFocusTestId = `show-witness-${stage.id}`;
    syncHash();
    render();
    return;
  }
  if (kind === 'adjust-budget') {
    state.activeTab = 'overview';
    syncHash();
    render();
    setStatus('info', '预算不足：当前空间超出候选枚举预算，需要缩小宇宙或调整预算后再求解。');
    return;
  }
  setStatus('info', `blocker 处理入口：${kind || '未声明'}（${targetId || blocker.id || '—'}）`);
}

function artifactCard(artifact, context = {}) {
  const safe = asObject(artifact);
  const stage = context && context.stage ? context.stage : null;
  const hashes = asObject(safe.hashes);
  const hashEntries = Object.entries(hashes);
  const deliveryRecord = state.delivery.results.get(safe.id) || null;
  const eligibility = stage ? deliveryEligibility(stage, safe) : { ok: false, reason: '需要阶段上下文才能导出交付包' };
  const deliverySection = stage
    ? h(
        'div',
        { class: 'space-kv-list' },
        h('strong', { class: 'space-small', text: '交付包（package v4）' }),
        h('p', { class: 'space-small space-muted', text: '从已放行阶段产物生成 package v4：固定来源台账、覆盖率、候选与证据身份；写审计文件并提供 JSON 下载。' }),
        h(
          'div',
          { class: 'space-actions' },
          actionButton(
            '导出交付包（package v4）',
            `export-delivery-${safe.id}`,
            () => void exportDelivery(safe, stage),
            {
              primary: true,
              disabled: state.busy || !eligibility.ok,
              title: eligibility.ok ? '生成 package v4、校验并写审计文件' : `不可导出：${eligibility.reason}`,
            },
          ),
          h('span', { class: `space-small ${eligibility.ok ? 'space-muted' : 'space-hint-bad'}`, text: eligibility.ok ? '前置满足：阶段 Ready + 唯一候选 + 来源已审阅' : `不可导出：${eligibility.reason}` }),
        ),
        renderDeliveryResult(deliveryRecord),
      )
    : null;
  return h(
    'section',
    { class: 'space-subcard', 'data-testid': `artifact-${safe.id}`, 'data-artifact-id': safe.id },
    h(
      'header',
      { class: 'space-card-head' },
      h('div', { class: 'space-title-row' }, h('strong', { text: '阶段产物' }), chip(safe.status || 'stable', safe.status === 'partial' ? 'warn' : 'ok'), h('span', { class: 'space-id', text: safe.id })),
      h('span', { class: 'space-small space-muted', text: formatTime(safe.emittedAt) }),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h(
        'div',
        { class: 'space-kv' },
        kv('编译时间', formatTime(safe.emittedAt)),
        kv('产物身份哈希', hashEntries.length ? h('span', { class: 'space-id', text: hashEntries.map(([key, value]) => `${key}=${shortHash(value)}`).join(' · ') }) : h('span', { class: 'space-id', text: oneLine(JSON.stringify(safe)) })),
        kv('残余未决洞', idChips(safe.residualHoleIds, '无')),
        kv('残余义务', idChips(safe.residualObligationIds, '无')),
        kv('证据', idChips(safe.evidenceIds, '无')),
        kv('决定', idChips(safe.decisionIds, '无')),
      ),
      h(
        'div',
        { class: 'space-actions' },
        h('a', { class: 'btn small', href: jsonDataUrl(safe), download: `${safe.id || 'stage-artifact'}.json`, 'data-testid': `artifact-download-${safe.id}` }, '下载 JSON'),
        details('查看产物 JSON', preJson(safe)),
      ),
      deliverySection,
    ),
  );
}

/* ---------------- 交付包导出（P0-4） ---------------- */

function deliveryEligibility(stage, artifact) {
  if (!artifact) return { ok: false, reason: '该阶段还没有产物（先编译阶段产物）' };
  const readiness = asObject(stage && stage.readiness);
  if (readiness.ready !== true) return { ok: false, reason: '阶段未 Ready（需全部条件满足）' };
  const ledgerView = sourceLedgerView();
  if (ledgerView) {
    const pending = sourcePendingObligations(ledgerView.obligations);
    const uncovered = asArray(ledgerView.coverage.uncoveredClauseIds);
    if (pending.length || uncovered.length) {
      return { ok: false, reason: `来源审阅未完成（待审阅 ${pending.length} 条，未覆盖分句 ${uncovered.length} 条）` };
    }
  }
  const view = state.view || {};
  const activeHoles = asArray(view.holes).filter((hole) => holeIsActive(hole) && hole.status !== 'resolved' && hole.status !== 'out_of_scope');
  if (activeHoles.length) return { ok: false, reason: `仍有 ${activeHoles.length} 个 active 洞未决` };
  const validCount = asObject(view.satisfiability).validCandidateCount;
  if (validCount !== 1) return { ok: false, reason: `需要唯一有效候选（当前 ${validCount === undefined ? '未知' : validCount}）` };
  return { ok: true, reason: '' };
}

function createBundleBlobUrl(bundle) {
  try {
    const text = JSON.stringify(bundle, null, 2);
    if (typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    }
    return `data:application/json;charset=utf-8,${encodeURIComponent(text)}`;
  } catch {
    return '';
  }
}

async function exportDelivery(artifact, stage) {
  const safe = asObject(artifact);
  if (state.busy) return;
  const eligibility = deliveryEligibility(stage, safe);
  if (!eligibility.ok) {
    setStatus('error', `不可导出交付包：${eligibility.reason}`, 'DELIVERY_PREREQUISITE_UNMET');
    render();
    return;
  }
  state.delivery.results.set(safe.id, { status: 'running', ok: false, error: null });
  render();
  const response = await performAction('export-delivery', { stageId: stage.id }, { label: `导出交付包 ${safe.id}` });
  const result = asObject(response && response.result);
  const previousUrl = state.delivery.blobUrls.get(safe.id);
  if (previousUrl) {
    try {
      URL.revokeObjectURL(previousUrl);
    } catch {
      /* 忽略 */
    }
    state.delivery.blobUrls.delete(safe.id);
  }
  if (response && (result.bundle || result.downloadName)) {
    const blobUrl = createBundleBlobUrl(result.bundle);
    if (blobUrl) state.delivery.blobUrls.set(safe.id, blobUrl);
    state.delivery.results.set(safe.id, {
      ok: true,
      bundle: result.bundle,
      file: result.file || '',
      downloadName: result.downloadName || `${safe.id || 'delivery'}.json`,
      checks: asObject(result.checks),
      blobUrl,
      error: null,
    });
    setStatus('ok', `交付包已生成${result.file ? `：${result.file}` : ''}${asObject(result.checks).packageVerified === true ? '（package v4 校验通过）' : ''}`);
  } else {
    const failure = state.lastError || { code: 'DELIVERY_EXPORT_FAILED', message: '交付包导出失败', blockers: [], diagnostics: [] };
    state.delivery.results.set(safe.id, {
      status: 'failed',
      ok: false,
      error: failure,
      blockers: asArray(failure.blockers),
      diagnostics: asArray(failure.diagnostics),
    });
    setStatus('error', failure.message || '交付包导出失败', failure.code || 'DELIVERY_EXPORT_FAILED');
  }
  render();
}

function renderDeliveryResult(record) {
  if (!record) return null;
  if (record.status === 'running') {
    return h('div', { class: 'space-ai-progress', role: 'status', 'aria-live': 'polite', text: '正在生成 package v4 交付包并写审计文件…' });
  }
  if (record.ok !== true) {
    const error = asObject(record.error);
    const blockers = asArray(record.blockers);
    const diagnostics = asArray(record.diagnostics);
    return h(
      'div',
      { class: 'space-block space-hint-bad', 'data-testid': 'delivery-blockers', role: 'status', 'aria-live': 'polite' },
      h('strong', { text: `交付导出失败〔${error.code || 'DELIVERY_EXPORT_FAILED'}〕：${error.message || '未生成交付包'}` }),
      ...blockers.map((blocker) => h('div', { class: 'space-small', text: `〔${blocker.code || 'BLOCKER'}〕${blocker.message || ''}` })),
      ...diagnostics.map((item) => h('div', { class: 'space-small', text: `〔${item.code || 'DIAGNOSTIC'}〕${item.path ? `${item.path}：` : ''}${item.message || ''}` })),
      blockers.length || diagnostics.length ? null : h('div', { class: 'space-small', text: '服务端未返回更细的诊断；请检查前置条件。' }),
    );
  }
  const bundle = asObject(record.bundle);
  const pkg = asObject(bundle.packageV4);
  const checks = asObject(record.checks);
  const checkRows = Object.entries(checks).map(([key, value]) => {
    // sourceCoverageLegacy=true 表示旧空间没有来源台账（合法兼容），不是“失败”。
    if (key === 'sourceCoverageLegacy') {
      return h('div', { class: 'space-timeline-item' }, h('span', { class: 'space-id', text: key }), chip(value === true ? 'legacy（无台账）' : '已审阅', value === true ? 'warn' : 'ok'));
    }
    return h('div', { class: 'space-timeline-item' }, h('span', { class: 'space-id', text: key }), chip(value === true ? '通过' : value === false ? '失败' : formatValue(value), value === true ? 'ok' : value === false ? 'bad' : 'muted'));
  });
  return h(
    'div',
    { class: 'space-subcard', 'data-testid': 'delivery-result', 'aria-live': 'polite' },
    h('div', { class: 'space-title-row' }, h('strong', { text: '交付包已生成（package v4）' }), chip(checks.packageVerified === true ? 'packageVerified' : 'package 未验证', checks.packageVerified === true ? 'ok' : 'bad'), h('span', { class: 'space-id', text: record.file || record.downloadName || '' })),
    h(
      'div',
      { class: 'space-kv' },
      kv('package schema', pkg.schema || '—'),
      kv('package revision', pkg.revision === undefined ? (asObject(bundle.space).revision === undefined ? '—' : String(bundle.space.revision)) : String(pkg.revision)),
      kv('specHash', asObject(bundle.candidate).specHash || pkg.specHash || '—'),
      kv('space revision', asObject(bundle.space).revision === undefined ? '—' : String(bundle.space.revision)),
      kv('文件', record.file || record.downloadName || '—'),
    ),
    checkRows.length ? h('div', { class: 'space-timeline' }, ...checkRows) : null,
    h(
      'div',
      { class: 'space-actions' },
      record.blobUrl
        ? h('a', { class: 'btn small primary', href: record.blobUrl, download: record.downloadName, 'data-testid': 'delivery-download' }, '下载交付包 JSON')
        : h('span', { class: 'space-small space-muted', text: '浏览器未提供 Blob 下载能力；可从服务端审计文件读取。' }),
      details('查看交付包结构', preJson({
        schema: bundle.schema,
        generatedAt: bundle.generatedAt,
        space: bundle.space,
        artifact: bundle.artifact,
        candidate: bundle.candidate,
        checks: bundle.checks,
        sourceLedger: bundle.sourceLedger ? { coverage: bundle.sourceLedger.coverage, coverageHash: bundle.sourceLedger.coverageHash } : null,
      })),
    ),
  );
}

function renderDeliveriesCard() {
  const deliveries = asArray(state.view && state.view.deliveries);
  return h(
    'section',
    { class: 'space-card' },
    h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '交付包导出记录（deliveries）' }), h('span', { class: 'space-card-aside', text: `${deliveries.length} 份` })),
    h(
      'div',
      { class: 'space-card-body' },
      deliveries.length
        ? h(
            'div',
            { class: 'space-timeline' },
            ...deliveries.map((delivery) =>
              h(
                'div',
                { class: 'space-timeline-item' },
                h('span', { class: 'space-id', text: delivery.file || '—' }),
                chip(delivery.artifact && delivery.artifact.id ? delivery.artifact.id : (delivery.artifact || '—'), 'muted'),
                h('span', { class: 'space-small space-muted', text: formatTime(delivery.createdAt) }),
                delivery.checks && delivery.checks.packageVerified === true ? chip('packageVerified', 'ok') : null,
                delivery.hash ? h('span', { class: 'space-id', text: shortHash(delivery.hash) }) : null,
              ),
            ),
          )
        : h('p', { class: 'space-muted', text: '还没有交付包。阶段 Ready 且唯一候选、来源已审阅后，可在阶段产物卡导出 package v4。' }),
    ),
  );
}

function jsonDataUrl(value) {
  return `data:application/json;charset=utf-8,${encodeURIComponent(jsonPretty(value))}`;
}

/* ---------------- 候选与差异 ---------------- */

function renderCandidates() {
  const view = state.view;
  const satisfiability = asObject(view.satisfiability);
  const invalidCandidates = asArray(satisfiability.invalidCandidates);
  const candidateList = asArray(view.candidates);
  const rows = candidateList.length
    ? candidateList.map((candidate) => ({
        id: candidate.id,
        valid: candidate.valid === true,
        assignment: candidate.assignment,
        modelHash: candidate.modelHash,
      }))
    : invalidCandidates.map((candidate) => ({
        id: candidate.id,
        valid: false,
        assignment: candidate.assignment,
        diagnostics: candidate.diagnostics,
      }));

  const candidateTable = rows.length
    ? h(
        'div',
        { class: 'space-table-wrap' },
        h(
          'table',
          { class: 'space-table', 'data-testid': 'candidate-table' },
          h('thead', {}, h('tr', {}, h('th', { text: '候选' }), h('th', { text: '有效' }), h('th', { text: '赋值' }), h('th', { text: '模型哈希 / 诊断' }))),
          h(
            'tbody',
            {},
            ...rows.map((row) =>
              h(
                'tr',
                {},
                h('td', { text: row.id || '—' }),
                h('td', {}, chip(row.valid ? '有效' : '无效', row.valid ? 'ok' : 'bad')),
                h('td', { class: 'space-id', text: row.assignment ? oneLine(JSON.stringify(row.assignment)) : '—' }),
                h('td', {}, row.modelHash ? h('span', { class: 'space-id', text: shortHash(row.modelHash) }) : h('span', { class: 'space-small', text: asArray(row.diagnostics).map((item) => `${item.code || ''} ${item.message || ''}`).join('；') || '—' })),
              ),
            ),
          ),
        ),
      )
    : h('p', { class: 'space-muted', text: '视图只汇总候选域（有效/无效计数）；完整候选赋值可通过“手动选择赋值运行探测”或阶段见证查看。' });

  const stageButtons = asArray(view.stages).map((stage) => {
    const stability = asObject(stage.stability);
    const hasWitness = Boolean(stability.witness);
    return h(
      'div',
      { class: 'space-timeline-item' },
      h('span', { class: 'space-small', text: `阶段 ${stage.order === undefined ? '?' : stage.order} · ${stage.title || stage.id}` }),
      chip(stability.status ? `稳定性 ${stability.status}` : '尚未检查', stabilityTone(stability.status)),
      hasWitness ? chip('有差异见证', 'warn') : null,
      h(
        'button',
        { type: 'button', class: 'btn ghost small', 'data-testid': `show-witness-${stage.id}`, on: { click: () => void showWitness(stage.id) } },
        hasWitness ? '查看见证对比' : '检查并寻找见证',
      ),
    );
  });

  const witnessCard = renderWitnessCard();

  const probeHoles = asArray(view.holes).filter((hole) => domainOf(hole).length && hole.status !== 'out_of_scope');
  const probeControls = probeHoles.map((hole) => {
    const stored = state.probeAssignment.has(hole.id) ? state.probeAssignment.get(hole.id) : '';
    return h(
      'label',
      { class: 'space-field' },
      h('span', { class: 'space-small', text: hole.title || hole.id }),
      h(
        'select',
        {
          class: 'space-select',
          'data-testid': `probe-assignment-${hole.id}`,
          'aria-label': `${hole.title || hole.id} 的探测赋值`,
          on: {
            change: (event) => {
              state.probeAssignment.set(hole.id, event.target.value);
            },
          },
        },
        h('option', { value: '', selected: stored === '', text: hole.resolution ? `使用已决值（${pickLabel(hole, hole.resolution.value)}）` : '补齐默认值' }),
        ...domainOf(hole).map((entry) => h('option', { value: valueKey(entry.value), selected: stored === valueKey(entry.value), text: entry.label || valueKey(entry.value) })),
      ),
    );
  });

  const manualProbeCard = h(
    'section',
    { class: 'space-card' },
    h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '手动选择赋值运行探测' }), h('span', { class: 'space-card-aside', text: '同一初态 + 同一操作序列' })),
    h(
      'div',
      { class: 'space-card-body' },
      h('p', { class: 'space-small space-muted', text: '未显式选择的洞采用补齐值（当前已决值或域首值）；probe 会记录 space_probe 事件但不改变空间 revision。' }),
      h('div', { class: 'space-stack' }, ...probeControls),
      h(
        'div',
        { class: 'space-actions' },
        actionButton('运行探测', 'run-probe', () => void runManualProbe(), { primary: true, title: '用选择的赋值运行共享轨迹' }),
      ),
    ),
  );

  return h(
    'div',
    { class: 'space-stack' },
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '可满足性与候选域' })),
      h(
        'div',
        { class: 'space-card-body' },
        h(
          'div',
          { class: 'space-actions' },
          chip(`状态 ${satisfiability.status || 'unknown'}`, satisfiabilityTone(satisfiability.status)),
          chip(`候选 ${satisfiability.candidateCount === undefined ? '?' : satisfiability.candidateCount}`, 'muted'),
          chip(`有效 ${satisfiability.validCandidateCount === undefined ? '?' : satisfiability.validCandidateCount}`, 'ok'),
          chip(`无效 ${asArray(satisfiability.invalidCandidates).length}`, 'bad'),
        ),
        satisfiability.reason ? details('原因', preJson(satisfiability.reason)) : null,
        candidateTable,
        h('p', { class: 'space-small space-muted', text: '差异见证展示两个合法规格在同一共享轨迹上的逐步结果；差异行高亮。' }),
      ),
    ),
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '阶段观察见证' })),
      h('div', { class: 'space-card-body' }, h('div', { class: 'space-timeline' }, ...stageButtons), witnessCard),
    ),
    manualProbeCard,
    state.view.lastProbe ? probeResultCard(state.view.lastProbe, state.lastProbeEventId) : null,
  );
}

async function runManualProbe() {
  const assignment = {};
  for (const [holeId, valueText] of state.probeAssignment.entries()) {
    if (!valueText) continue;
    const hole = findHole(holeId);
    const entry = domainOf(hole).find((item) => valueKey(item.value) === valueText);
    if (entry) assignment[holeId] = entry.value;
  }
  state.lastProbeHoleId = null;
  state.lastProbeEventId = '';
  await performAction('probe', { assignment }, { label: '运行探测' });
}

async function showWitness(stageId) {
  const stage = stageById(stageId);
  state.witnessStageId = stageId;
  const existing = stage && stage.stability ? asObject(stage.stability).witness : null;
  if (existing) {
    state.witness = existing;
    setStatus('info', `已显示阶段 ${stage.title || stageId} 的差异见证（同一初态 + 同一操作序列）。`);
    render();
    return;
  }
  const response = await performAction('check-stage', { stageId }, { label: `检查阶段 ${stage ? stage.title || stageId : stageId}` });
  if (!response) {
    state.witness = null;
    render();
    return;
  }
  const fresh = stageById(stageId);
  const witness = fresh && fresh.stability ? asObject(fresh.stability).witness : null;
  state.witness = witness || null;
  if (state.witness) setStatus('ok', `已取得阶段 ${stage ? stage.title || stageId : stageId} 的差异见证。`);
  else setStatus('info', `阶段 ${stage ? stage.title || stageId : stageId} 在当前候选域上观察稳定：没有差异见证。`);
  render();
}

function renderWitnessCard() {
  if (!state.witnessStageId) {
    return h('p', { class: 'space-small space-muted', text: '选择上方阶段按钮查看差异见证；若尚未检查，会先运行 check-stage（写稳定性证据）。' });
  }
  const stage = stageById(state.witnessStageId);
  const witness = asObject(state.witness);
  const header = h(
    'header',
    { class: 'space-card-head' },
    h('div', { class: 'space-title-row' }, h('h2', { class: 'space-card-title', text: `见证对比 · ${stage ? stage.title || stage.id : state.witnessStageId}` }), chip('同一初态 + 同一操作序列', 'info')),
    h('span', { class: 'space-id', text: witness.observerId || '' }),
  );
  if (!state.witness) {
    return h('section', { class: 'space-subcard', 'data-testid': 'witness-empty' }, header, h('p', { class: 'space-muted', text: '尚未取得该阶段的差异见证（或该阶段观察稳定）。请点击对应阶段按钮运行检查。' }));
  }
  const candidateA = asObject(witness.candidateA);
  const candidateB = asObject(witness.candidateB);
  const trajectory = asObject(witness.trajectory);
  const differingKeys = asArray(witness.differingKeys);
  const steps = normalizeWitnessSteps(witness);
  const observerReports = asArray(witness.observerReports);

  const candidateSummary = h(
    'div',
    { class: 'space-kv' },
    kv('候选 A', `${candidateA.id || '—'}${candidateA.assignment ? ` · ${oneLine(JSON.stringify(candidateA.assignment))}` : ''}`),
    kv('候选 B', `${candidateB.id || '—'}${candidateB.assignment ? ` · ${oneLine(JSON.stringify(candidateB.assignment))}` : ''}`),
    kv('观察者', witness.observerId || '—'),
    kv('差异键', differingKeys.length ? differingKeys.join('、') : '（见下表）'),
  );

  const table = steps.length
    ? h(
        'div',
        { class: 'space-table-wrap' },
        h(
          'table',
          { class: 'space-table', 'data-testid': 'witness-table', tabindex: '-1' },
          h('thead', {}, h('tr', {}, h('th', { text: '步骤' }), h('th', { text: '候选 A' }), h('th', { text: '候选 B' }), h('th', { text: '差异' }))),
          h(
            'tbody',
            {},
            ...steps.map((step) => {
              const values = asObject(step.values);
              const pairA = pickWitnessValue(values, 'candidateA', 'a', 0);
              const pairB = pickWitnessValue(values, 'candidateB', 'b', 1);
              const statuses = asObject(step.statuses);
              const statusA = pickWitnessValue(statuses, 'candidateA', 'a', 0);
              const statusB = pickWitnessValue(statuses, 'candidateB', 'b', 1);
              const diff = canonicalJson(pairA) !== canonicalJson(pairB) || asArray(step.differingKeys).length > 0;
              return h(
                'tr',
                { class: diff ? 'is-diff' : '', 'data-witness-step': step.stepId || '' },
                h('td', {}, h('span', { class: 'space-small', text: step.label || step.stepId || '—' }), h('span', { class: 'space-id', text: step.stepId || '' })),
                h('td', {}, statusA !== undefined ? chip(formatValue(statusA), stepTone(formatValue(statusA))) : null, h('div', { class: 'space-small', text: clip(compactWitnessValue(pairA), 260) })),
                h('td', {}, statusB !== undefined ? chip(formatValue(statusB), stepTone(formatValue(statusB))) : null, h('div', { class: 'space-small', text: clip(compactWitnessValue(pairB), 260) })),
                h('td', {}, diff ? chip('不同', 'warn') : h('span', { class: 'space-muted space-small', text: '相同' })),
              );
            }),
          ),
        ),
      )
    : h(
        'div',
        { class: 'space-table-wrap' },
        h(
          'table',
          { class: 'space-table', 'data-testid': 'witness-table', tabindex: '-1' },
          h('thead', {}, h('tr', {}, h('th', { text: '观察者' }), h('th', { text: '状态' }), h('th', { text: '候选分组' }))),
          h(
            'tbody',
            {},
            ...observerReports.map((report) =>
              h(
                'tr',
                { class: 'is-diff' },
                h('td', { text: report.observerId || '—' }),
                h('td', {}, chip(report.status || 'unknown', stabilityTone(report.status))),
                h(
                  'td',
                  {},
                  ...asArray(report.groups).map((group) =>
                    h('div', { class: 'space-small' }, chip(`${asArray(group.candidateIds).length} 个候选`, 'muted'), h('span', { class: 'space-id', text: ` ${clip(group.value, 200)}` })),
                  ),
                ),
              ),
            ),
          ),
        ),
      );

  return h(
    'section',
    { class: 'space-subcard' },
    header,
    h(
      'div',
      { class: 'space-card-body' },
      candidateSummary,
      table,
      trajectory.trajectoryId ? h('p', { class: 'space-small space-muted', text: `共享轨迹：${trajectory.trajectoryId}；差异行以高亮标出。` }) : null,
      details('查看见证原文 JSON', preJson(witness)),
    ),
  );
}

function normalizeWitnessSteps(witness) {
  const trajectory = asObject(witness.trajectory);
  const raw = trajectory.steps;
  if (Array.isArray(raw)) return raw.map((step) => asObject(step));
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([stepId, value]) => ({ stepId, ...(value && typeof value === 'object' ? value : { values: value }) }));
  }
  return [];
}

// 见证每步的值是观察摘要对象。表格里只展示业务读者需要的部分（状态/原因/状态量/查询行），
// 完整 JSON 仍可在“查看见证原文 JSON”里展开；避免 [object Object]。
function compactWitnessValue(value) {
  const summary = asObject(value);
  if (!value || typeof value !== 'object') return formatValue(value);
  const parts = [];
  if (summary.status) parts.push(`状态 ${formatValue(summary.status)}`);
  if (asArray(summary.reasonCodes).length) parts.push(`原因 ${asArray(summary.reasonCodes).join('、')}`);
  if (summary.state && typeof summary.state === 'object') {
    const fields = Object.entries(summary.state).map(([fieldId, fieldValue]) => `${shortFieldName(fieldId)}=${formatValue(fieldValue)}`);
    if (fields.length) parts.push(`状态量 ${fields.join('，')}`);
  }
  if (summary.rows !== undefined) parts.push(`查询行 ${oneLine(JSON.stringify(summary.rows))}`);
  if (asArray(summary.notices).length) parts.push(`通知 ${asArray(summary.notices).join('；')}`);
  if (summary.error) parts.push(`错误 ${formatValue(summary.error)}`);
  if (!parts.length) return formatValue(value);
  return parts.join(' · ');
}

function shortFieldName(fieldId) {
  const parts = String(fieldId).split('.');
  return parts.length > 2 ? parts.slice(-2).join('.') : String(fieldId);
}

function pickWitnessValue(values, preferredKey, fallbackKey, index) {
  if (!values || typeof values !== 'object') return values;
  if (Object.prototype.hasOwnProperty.call(values, preferredKey)) return values[preferredKey];
  if (Object.prototype.hasOwnProperty.call(values, fallbackKey)) return values[fallbackKey];
  const keys = Object.keys(values);
  return keys.length > index ? values[keys[index]] : undefined;
}

/* ---------------- 自然语言反馈（P0-3） ---------------- */

function feedbackProposalView() {
  const proposal = state.feedback.proposal ? asObject(state.feedback.proposal) : null;
  if (!proposal) return null;
  const route = typeof proposal.route === 'string' ? proposal.route : '';
  const hole = proposal.holeId ? findHole(proposal.holeId) : null;
  return {
    proposal,
    route,
    hole,
    valueLabel: hole && proposal.value !== undefined && proposal.value !== null ? pickLabel(hole, proposal.value) : null,
    presentationColumns: asArray(asObject(proposal.presentation).historyColumns),
    targetStageId: typeof proposal.targetStageId === 'string' ? proposal.targetStageId : '',
    rationale: typeof proposal.rationale === 'string' ? proposal.rationale : '',
    confidence: typeof proposal.confidence === 'string' ? proposal.confidence : '',
  };
}

function syncFeedbackControls() {
  const run = findByTestId('feedback-run');
  if (run) run.disabled = state.feedback.running === true || !String(state.feedback.text || '').trim() || !state.projectId;
}

function renderFeedbackCard() {
  const feedback = state.feedback;
  const running = feedback.running === true;
  const applying = feedback.applying === true;
  const proposalView = feedbackProposalView();
  const proposalHash = feedback.proposalHash || (feedback.proposal && feedback.proposal.proposalHash) || '';
  const textValue = String(feedback.text || '');
  const textarea = h('textarea', {
    class: 'space-ai-textarea',
    rows: '3',
    placeholder: '例如：把逾期标记列放到数量前面；或者：允许逾期归还并记录逾期标记。',
    'data-testid': 'feedback-text',
    'aria-label': '自然语言反馈',
    value: textValue,
    disabled: running || applying,
    on: {
      input: (event) => {
        state.feedback.text = event.target.value;
        syncFeedbackControls();
      },
    },
  });
  const children = [
    h(
      'header',
      { class: 'space-card-head' },
      h('div', { class: 'space-title-row' }, h('h2', { class: 'space-card-title', text: '自然语言反馈' }), chip('AI 路由提案，不是确认', 'info')),
      h('span', { class: 'space-small space-muted', text: '分析不会改动空间；应用才写入变更' }),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h('p', { class: 'space-small space-muted', text: '把你想要的变更用自然语言写下来。AI 只把它路由为“决策 / 延期 / 展示顺序 / 不支持”的提案，并由确定性校验；你点击“应用此变更”后才真正修改空间并计算重开计划。' }),
      textarea,
      h(
        'div',
        { class: 'space-actions' },
        actionButton(running ? '正在分析反馈…' : '分析反馈（真实 LLM）', 'feedback-run', () => void runFeedback(), {
          primary: true,
          disabled: state.busy || running || !textValue.trim() || !state.projectId,
          title: '调用 LLM 生成变更提案；不修改空间',
        }),
      ),
      h('div', { class: 'space-ai-progress', 'data-testid': 'feedback-progress', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', text: feedbackProgressText() }),
      renderFeedbackProposal(proposalView, proposalHash, running, applying),
      renderFeedbackReopen(),
      renderFeedbackError(),
    ),
  ];
  return h('section', { class: 'space-card space-feedback-card', 'data-testid': 'feedback-card' }, ...children);
}

function feedbackProgressText() {
  const feedback = state.feedback;
  const meta = asObject(feedback.meta);
  if (feedback.running) return '正在调用真实模型分析反馈并生成路由提案（最多约 120s）…';
  if (feedback.error) return `反馈分析失败〔${feedback.error.code}〕：${feedback.error.message}`;
  if (state.feedback.lastApplied === true) return '反馈提案已应用；变更与重开计划见下方。';
  if (feedback.proposal) {
    const route = asObject(feedback.proposal).route;
    return `已生成提案（${FEEDBACK_ROUTE_LABEL[route] || route || '未知路由'}）${meta.model ? ` · 模型：${meta.model}` : ''} · 提案哈希：${shortHash(feedback.proposalHash || '')} · 该提案尚未应用。`;
  }
  return '尚未分析：写下反馈后点击“分析反馈”。AI 提案不会自动应用。';
}

function renderFeedbackProposal(proposalView, proposalHash, running, applying) {
  const feedback = state.feedback;
  if (running) {
    return h('div', { class: 'space-ai-panel', 'data-testid': 'feedback-proposal', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'space-small space-muted', text: 'AI 正在分析反馈，生成变更提案…' }));
  }
  if (!proposalView) {
    return h('div', { class: 'space-ai-panel', 'data-testid': 'feedback-proposal', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'space-small space-muted', text: '尚无提案。' }));
  }
  const { proposal, route, hole, valueLabel, presentationColumns, targetStageId, rationale, confidence } = proposalView;
  const unsupported = route === 'unsupported';
  const validation = asObject(state.feedback.validation);
  const validationInvalid = validation.ok === false;
  const validationDiagnostics = asArray(validation.diagnostics);
  const meta = asObject(state.feedback.meta);
  const children = [
    h(
      'div',
      { class: 'space-title-row' },
      h('strong', { text: `提案：${FEEDBACK_ROUTE_LABEL[route] || route || '未知路由'}` }),
      chip(unsupported ? '不支持自动路由' : '等待用户应用', unsupported ? 'bad' : 'warn'),
      confidence ? chip(`置信度：${FEEDBACK_CONFIDENCE_LABEL[confidence] || confidence}`, 'muted') : null,
    ),
    h(
      'div',
      { class: 'space-kv' },
      route === 'decision' ? kv('目标洞', hole ? `${hole.title || hole.id}（${hole.id}）` : proposal.holeId || '—') : null,
      route === 'decision' ? kv('建议选项', valueLabel ? `${valueLabel}（${formatValue(proposal.value)}）` : proposal.value === undefined ? '—' : formatValue(proposal.value)) : null,
      route === 'defer' ? kv('目标洞', hole ? `${hole.title || hole.id}（${hole.id}）` : proposal.holeId || '—') : null,
      route === 'defer' ? kv('延期到', targetStageId ? stageLabel(targetStageId) : '—') : null,
      route === 'presentation' ? kv('展示列顺序', presentationColumns.length ? idChips(presentationColumns) : '—') : null,
      rationale ? kv('理由', rationale) : null,
      proposalHash ? kv('提案哈希', h('span', { class: 'space-id', text: shortHash(proposalHash), title: proposalHash })) : null,
      meta.model ? kv('模型', `${meta.provider ? `${meta.provider} / ` : ''}${meta.model}${meta.elapsedMs === undefined ? '' : ` · 用时 ${formatElapsed(meta.elapsedMs)}`}`) : null,
    ),
  ];
  if (unsupported) {
    children.push(
      h('div', { class: 'space-block space-hint-bad', 'data-testid': 'feedback-unsupported' }, h('strong', { text: '该反馈无法安全地自动路由' }), h('div', { class: 'space-small', text: rationale || 'AI 判断该反馈不能映射到已声明选项/后续阶段/展示列；请换一种表达，或使用页面上的手动操作。' })),
    );
  }
  if (validationInvalid) {
    children.push(
      h(
        'div',
        { class: 'space-block space-hint-bad', 'data-testid': 'feedback-validation' },
        h('strong', { text: '提案未通过确定性校验，不能应用' }),
        ...validationDiagnostics.map((item) => h('div', { class: 'space-small', text: `〔${item.code || 'DIAGNOSTIC'}〕${item.path ? `${item.path}：` : ''}${item.message || ''}` })),
        validationDiagnostics.length ? null : h('div', { class: 'space-small', text: '服务端未返回更细诊断。' }),
      ),
    );
  }
  if (!unsupported && !validationInvalid) {
    children.push(
      h(
        'div',
        { class: 'space-actions' },
        actionButton(
          applying ? '正在应用…' : '应用此变更',
          'feedback-apply',
          () => void applyFeedback(),
          { primary: true, disabled: state.busy || applying || !proposalHash, title: '重新校验提案哈希后应用；应用会写决策/延期/展示顺序并计算 reopenPlan' },
        ),
        h('span', { class: 'space-small space-muted', text: '应用前不会修改空间。' }),
      ),
    );
  }
  return h('div', { class: 'space-ai-panel', 'data-testid': 'feedback-proposal', role: 'status', 'aria-live': 'polite' }, ...children);
}

function renderFeedbackReopen() {
  const plan = state.feedback.reopenPlan ? asObject(state.feedback.reopenPlan) : null;
  if (!plan) {
    if (state.feedback.lastApplied !== true) return null;
    return h(
      'div',
      { class: 'space-subcard', 'data-testid': 'feedback-reopen', 'aria-live': 'polite' },
      h('div', { class: 'space-title-row' }, h('strong', { text: '反馈应用后的重开计划' }), chip('未返回 reopenPlan', 'warn')),
      h('p', { class: 'space-small space-muted', text: '服务端未返回重开计划：决策类变更在没有既有产物时可能无需重开；展示顺序变更预期不重开阶段。可到“阶段”页检查受影响阶段。' }),
      h('div', { class: 'space-actions' }, actionButton('查看阶段状态', 'feedback-reopen-stages', () => { state.activeTab = 'stages'; syncHash(); render(); }, {})),
    );
  }
  const reopened = asArray(plan.reopenedStageIds);
  return h(
    'div',
    { class: 'space-subcard', 'data-testid': 'feedback-reopen', 'aria-live': 'polite' },
    h('div', { class: 'space-title-row' }, h('strong', { text: '反馈应用后的重开计划' }), chip(reopened.length ? `重开 ${reopened.length} 个阶段` : '无阶段重开', reopened.length ? 'warn' : 'ok')),
    h(
      'div',
      { class: 'space-kv' },
      kv('重开阶段', idChips(plan.reopenedStageIds, '无')),
      kv('保留阶段', idChips(plan.preservedStageIds, '无')),
      kv('失效产物', idChips(plan.invalidatedArtifactIds, '无')),
      kv('失效证据', idChips(plan.invalidatedEvidenceIds, '无')),
      kv('继承证据', idChips(plan.inheritedEvidenceIds, '无')),
      kv('受影响洞', idChips(plan.affectedHoleIds, '无')),
    ),
    asArray(plan.notes).length ? h('div', { class: 'space-quote', text: asArray(plan.notes).join('；') }) : null,
  );
}

function renderFeedbackError() {
  const feedback = state.feedback;
  if (!feedback.error) return null;
  const blockers = asArray(feedback.error.blockers);
  const diagnostics = asArray(feedback.error.diagnostics);
  return h(
    'div',
    { class: 'space-block space-hint-bad', 'data-testid': 'feedback-blockers', role: 'status', 'aria-live': 'polite' },
    h('strong', { text: `反馈处理失败〔${feedback.error.code || 'FEEDBACK_FAILED'}〕：${feedback.error.message || ''}` }),
    ...blockers.map((blocker) => h('div', { class: 'space-small', text: `〔${blocker.code || 'BLOCKER'}〕${blocker.message || ''}` })),
    ...diagnostics.map((item) => h('div', { class: 'space-small', text: `〔${item.code || 'DIAGNOSTIC'}〕${item.path ? `${item.path}：` : ''}${item.message || ''}` })),
  );
}

async function runFeedback() {
  if (state.busy || !state.projectId) return;
  const text = String(state.feedback.text || '').trim();
  if (!text) {
    setStatus('error', '请先写下反馈内容，再分析。', 'FEEDBACK_TEXT_REQUIRED');
    render();
    return;
  }
  state.feedback.running = true;
  state.feedback.proposal = null;
  state.feedback.proposalHash = null;
  state.feedback.meta = null;
  state.feedback.error = null;
  state.feedback.validation = null;
  state.feedback.lastApplied = null;
  state.feedback.reopenPlan = null;
  render();
  const response = await performAction('feedback', { text }, { label: '分析自然语言反馈' });
  const result = asObject(response && response.result);
  state.feedback.meta = asObject(result.meta);
  const validation = asObject(result.validation);
  state.feedback.validation = validation;
  const validationOk = validation.ok !== false;
  if (response) {
    const proposal = asObject(result.proposal);
    state.feedback.proposal = Object.keys(proposal).length ? proposal : null;
    state.feedback.proposalHash = typeof result.proposalHash === 'string' ? result.proposalHash : '';
    const route = typeof proposal.route === 'string' ? proposal.route : '';
    const blockers = asArray(result.blockers);
    const diagnostics = asArray(validation.diagnostics);
    if (result.ok === false || !validationOk || blockers.length) {
      const first = blockers[0] || diagnostics[0] || {};
      state.feedback.error = {
        code: first.code || 'FEEDBACK_PROPOSAL_INVALID',
        message: first.message || 'AI 提案未通过确定性校验，不会应用任何变更',
        blockers,
        diagnostics,
      };
      setStatus('error', state.feedback.error.message, state.feedback.error.code);
    } else if (route === 'unsupported') {
      setStatus('info', 'AI 判断该反馈无法自动路由（unsupported）；不会应用任何变更。');
    } else {
      setStatus('info', `已生成反馈提案（${FEEDBACK_ROUTE_LABEL[route] || route}）；请审阅并点击“应用此变更”，提案本身不改空间。`);
    }
  } else {
    const failure = state.lastError || { code: 'FEEDBACK_FAILED', message: '反馈分析失败' };
    state.feedback.proposal = null;
    state.feedback.proposalHash = '';
    state.feedback.error = {
      code: failure.code || 'FEEDBACK_FAILED',
      message: failure.message || '反馈分析失败',
      blockers: asArray(failure.blockers),
      diagnostics: asArray(failure.diagnostics),
    };
    setStatus('error', state.feedback.error.message, state.feedback.error.code);
  }
  state.feedback.running = false;
  render();
}

async function applyFeedback() {
  const proposal = state.feedback.proposal ? asObject(state.feedback.proposal) : null;
  const proposalHash = state.feedback.proposalHash || '';
  if (!proposal || !proposalHash || state.busy) return;
  const validation = asObject(state.feedback.validation);
  if (validation.ok === false) {
    setStatus('error', '该提案未通过确定性校验，不能应用。', 'FEEDBACK_PROPOSAL_INVALID');
    render();
    return;
  }
  if (proposal.route === 'unsupported') {
    setStatus('error', '该提案为“不支持自动路由”，不能应用。', 'FEEDBACK_UNSUPPORTED');
    render();
    return;
  }
  state.feedback.applying = true;
  render();
  const response = await performAction(
    'apply-feedback',
    { proposal, proposalHash, note: '用户点击应用反馈提案' },
    { label: '应用反馈提案' },
  );
  const result = asObject(response && response.result);
  if (response) {
    state.feedback.lastApplied = result.applied === undefined ? true : result.applied === true;
    state.feedback.reopenPlan = result.reopenPlan || (state.view && state.view.reopenPlan) || null;
    if (state.feedback.reopenPlan) state.reopenPlan = state.feedback.reopenPlan;
    state.feedback.error = null;
    const route = asObject(state.feedback.proposal).route;
    setStatus('ok', `反馈提案已应用（${FEEDBACK_ROUTE_LABEL[route] || route || '变更'}）${state.feedback.reopenPlan && asArray(state.feedback.reopenPlan.reopenedStageIds).length ? `；重开阶段：${asArray(state.feedback.reopenPlan.reopenedStageIds).join('、')}` : '；无阶段重开'}。`);
  } else {
    const failure = state.lastError || { code: 'FEEDBACK_APPLY_FAILED', message: '应用反馈提案失败' };
    state.feedback.error = {
      code: failure.code || 'FEEDBACK_APPLY_FAILED',
      message: failure.message || '应用反馈提案失败',
      blockers: asArray(failure.blockers),
      diagnostics: asArray(failure.diagnostics),
    };
    setStatus('error', state.feedback.error.message, state.feedback.error.code);
  }
  state.feedback.applying = false;
  render();
}

/* ---------------- 变更与证据 ---------------- */

function renderChange() {
  const view = state.view;
  const decisions = asArray(view.decisions).slice().sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')));
  const evidence = asArray(view.evidence);
  const artifacts = asArray(view.artifacts);
  const stages = asArray(view.stages);
  const reopenPlan = state.reopenPlan || view.reopenPlan || null;
  const lastProbe = asObject(view.lastProbe);
  const presentation = asObject(asObject(view.space).presentation);
  const columns = asArray(presentation.historyColumns);
  const feedbackCard = renderFeedbackCard();
  const deliveriesCard = renderDeliveriesCard();

  const decisionTimeline = decisions.map((decision) =>
    h(
      'div',
      { class: 'space-timeline-item', 'data-testid': `decision-${decision.id}` },
      chip(OP_LABEL[decision.op] || decision.op || '事件', decision.op === 'confirm' || decision.op === 'replace' ? 'ok' : decision.op === 'retract' ? 'bad' : 'warn'),
      h('span', { class: 'space-id', text: decision.id }),
      h('span', { text: decision.holeId || '—' }),
      decision.value === undefined ? null : h('span', { class: 'space-small', text: `值：${formatValue(decision.value)}` }),
      asObject(decision.authority).role ? h('span', { class: 'space-small space-muted', text: `授权：${decision.authority.role} · ${decision.authority.source || ''} · scope ${decision.authority.scopeId || ''}` }) : null,
      decision.note ? h('span', { class: 'space-small space-muted', text: `备注：${decision.note}` }) : null,
      h('span', { class: 'space-small space-muted', text: `${formatTime(decision.recordedAt)} · atRevision ${decision.atRevision === undefined ? '—' : decision.atRevision}` }),
    ),
  );
  if (lastProbe.recordedEventId) {
    decisionTimeline.push(
      h(
        'div',
        { class: 'space-timeline-item', 'data-testid': 'probe-event' },
        chip('探测', 'info'),
        h('span', { class: 'space-id', text: lastProbe.recordedEventId }),
        h('span', { class: 'space-small', text: `候选 ${lastProbe.candidateKey || '—'}；只记录 space_probe 事件，不改空间` }),
      ),
    );
  }

  const evidenceCards = evidence.length
    ? evidence.map((item) => evidenceCard(item))
    : [h('p', { class: 'space-muted', text: '还没有证据记录。检查阶段（stable 时写稳定性证据）与运行系统验证后会出现在这里。' })];

  const validationButtons = stages.map((stage) =>
    h(
      'div',
      { class: 'space-timeline-item' },
      h('span', { class: 'space-small', text: `阶段 ${stage.order === undefined ? '?' : stage.order} · ${stage.title || stage.id}` }),
      chip(stage.status || 'blocked', stageTone(stage.status)),
      actionButton('运行系统验证证据', `validation-run-${stage.id}`, () => void performAction('record-evidence', { stageId: stage.id }, { label: `记录系统验证证据 ${stage.title || stage.id}` }), { title: '运行独立子进程回读与角色拒绝检查，并写入验证证据' }),
    ),
  );

  const presentationTarget = columns.length > 1 ? [...columns.slice(1), columns[0]] : columns.length ? ['orderId', 'quantity', 'marker', ...columns] : ['orderId', 'quantity', 'marker'];
  const presentationCard = h(
    'section',
    { class: 'space-card' },
    h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '展示顺序变更（只改展示语义）' })),
    h(
      'div',
      { class: 'space-card-body' },
      h('div', { class: 'space-kv' }, kv('当前展示列', idChips(columns, '未声明')), kv('下一次尝试', idChips(presentationTarget))),
      h('p', { class: 'space-small space-muted', text: '仅调整 presentation.historyColumns，不改业务语义；预期重开计划为空并继承证据。' }),
      h(
        'div',
        { class: 'space-actions' },
        actionButton(
          '只改展示顺序',
          'presentation-change',
          () => {
            state.reopenPlan = null;
            void performAction('change-presentation', { presentation: { historyColumns: presentationTarget } }, { label: '只改展示顺序' });
          },
          { title: 'POST change-presentation；不重开阶段' },
        ),
      ),
    ),
  );

  const reopenCard = reopenPlanCard(reopenPlan);

  const resetCard = h(
    'section',
    { class: 'space-card' },
    h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '重置空间（演示用）' })),
    h(
      'div',
      { class: 'space-card-body' },
      h('p', { class: 'space-small space-muted', text: '把空间重写为初始种子（保留新 revision 并记录 reset 事件）。仅用于试用页的重复演示。' }),
      h(
        'div',
        { class: 'space-actions' },
        actionButton(
          '重置空间',
          'reset-space',
          () => {
            state.reopenPlan = null;
            state.picks.clear();
            state.probeAssignment.clear();
            state.lastProbeEventId = '';
            void performAction('reset', {}, { label: '重置空间' });
          },
          { danger: true, title: '重写为初始种子空间' },
        ),
      ),
    ),
  );

  return h(
    'div',
    { class: 'space-stack' },
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '决策事件台账' }), h('span', { class: 'space-card-aside', text: `${decisions.length} 条决策` })),
      h('div', { class: 'space-card-body' }, decisionTimeline.length ? h('div', { class: 'space-timeline' }, ...decisionTimeline) : h('p', { class: 'space-muted', text: '还没有决策事件。' }), h('p', { class: 'space-small space-muted', text: '探测（probe）、明确选择（select）、正式确认（confirm）分别记录为不同事件，不会互相替代。' })),
    ),
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '证据列表' }), h('span', { class: 'space-card-aside', text: `${evidence.length} 条` })),
      h('div', { class: 'space-card-body' }, ...evidenceCards),
    ),
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '系统验证' })),
      h('div', { class: 'space-card-body' }, h('div', { class: 'space-timeline' }, ...validationButtons), h('p', { class: 'space-small space-muted', text: '验证证据来自独立 Node 子进程的 JSON 回读与确定性角色拒绝检查；失败/超时会如实返回 ok:false。' })),
    ),
    feedbackCard,
    reopenCard,
    presentationCard,
    deliveriesCard,
    h(
      'section',
      { class: 'space-card' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '阶段产物' }), h('span', { class: 'space-card-aside', text: `${artifacts.length} 份` })),
      h('div', { class: 'space-card-body' }, ...(artifacts.length ? artifacts.map((artifact) => artifactCard(artifact, { stage: stageById(artifact.stageId) })) : [h('p', { class: 'space-muted', text: '还没有阶段产物。阶段 Ready 后可“编译阶段产物”。' })])),
    ),
    resetCard,
  );
}

function evidenceCard(evidence) {
  const safe = asObject(evidence);
  const checks = asArray(safe.checks);
  const isValidation = String(safe.schema || '').includes('validation') || checks.length > 0;
  return h(
    'div',
    { class: 'space-subcard', 'data-testid': `evidence-${safe.id}`, 'data-evidence-id': safe.id },
    h(
      'header',
      { class: 'space-card-head' },
      h('div', { class: 'space-title-row' }, h('strong', { text: isValidation ? '验证证据' : '稳定性证据' }), chip(safe.status || 'recorded', safe.status === 'stable' || safe.ok === true ? 'ok' : 'warn'), h('span', { class: 'space-id', text: safe.id })),
      h('span', { class: 'space-small space-muted', text: formatTime(safe.recordedAt) }),
    ),
    h(
      'div',
      { class: 'space-card-body space-evidence-body' },
      h(
        'div',
        { class: 'space-kv' },
        kv('阶段', safe.stageId ? stageLabel(safe.stageId) : '—'),
        kv('schema', safe.schema || '—'),
        kv('方法', safe.method || '—'),
        kv('观察者', idChips(safe.observerIds, '无')),
        kv('候选', safe.candidateId || '—'),
        kv('继承自', safe.inheritedFrom || '无'),
      ),
      checks.length
        ? h(
            'div',
            { class: 'space-timeline' },
            ...checks.map((check) =>
              h(
                'div',
                { class: 'space-timeline-item' },
                h('span', { class: 'space-small', text: check.label || check.id || '检查' }),
                chip(check.ok === true ? '通过' : check.ok === false ? '失败' : '未知', check.ok === true ? 'ok' : check.ok === false ? 'bad' : 'warn'),
                check.observed === undefined ? null : h('span', { class: 'space-small space-muted', text: clip(check.observed, 200) }),
              ),
            ),
          )
        : null,
      h('p', { class: 'space-small space-muted', text: isValidation ? '执行范围：独立进程回读与确定性拒绝；无数据库/并发/真实持久化介质。' : '稳定性证据绑定 universeHash / projectionHash；撤回或扩展后会按依赖失效或继承。' }),
    ),
  );
}

function reopenPlanCard(plan) {
  const safe = asObject(plan);
  if (!plan) {
    return h(
      'section',
      { class: 'space-card', 'data-testid': 'reopen-plan-empty' },
      h('header', { class: 'space-card-head' }, h('h2', { class: 'space-card-title', text: '最近一次重开计划' })),
      h('div', { class: 'space-card-body' }, h('p', { class: 'space-muted', text: '还没有重开计划。撤回/改选/展示顺序变更后会显示返回的 reopenPlan。' })),
    );
  }
  return h(
    'section',
    { class: 'space-card', 'data-testid': 'reopen-plan' },
    h(
      'header',
      { class: 'space-card-head' },
      h('h2', { class: 'space-card-title', text: '最近一次重开计划' }),
      chip(asObject(safe.trigger).kind || 'change', 'warn'),
    ),
    h(
      'div',
      { class: 'space-card-body' },
      h(
        'div',
        { class: 'space-kv' },
        kv('触发', asObject(safe.trigger).holeId ? `${asObject(safe.trigger).kind || 'change'} · ${asObject(safe.trigger).holeId}` : asObject(safe.trigger).kind || '—'),
        kv('重开阶段', idChips(safe.reopenedStageIds, '无')),
        kv('保留阶段', idChips(safe.preservedStageIds, '无')),
        kv('失效产物', idChips(safe.invalidatedArtifactIds, '无')),
        kv('失效证据', idChips(safe.invalidatedEvidenceIds, '无')),
        kv('保留证据', idChips(safe.preservedEvidenceIds, '无')),
        kv('继承证据', idChips(safe.inheritedEvidenceIds, '无')),
        kv('重开义务', idChips(safe.reopenedObligationIds, '无')),
        kv('残余义务', idChips(safe.residualObligationIds, '无')),
        kv('受影响洞', idChips(safe.affectedHoleIds, '无')),
      ),
      asArray(safe.notes).length ? h('div', { class: 'space-quote', text: asArray(safe.notes).join('；') }) : null,
    ),
  );
}

/* ---------------- 启动 ---------------- */

function bindStaticControls() {
  refs.status = document.querySelector('[data-testid="status-live"]');
  refs.summary = document.getElementById('space-summary');
  refs.panel = document.getElementById('space-panel');
  refs.projectSelect = document.querySelector('[data-testid="space-project-select"]');
  refs.refreshBtn = document.querySelector('[data-testid="refresh-space"]');
  refs.initBtn = document.querySelector('[data-testid="init-space"]');
  refs.themeBtn = document.getElementById('space-theme');
  refs.tabButtons = new Map();
  for (const tab of TABS) {
    const node = document.querySelector(`[data-testid="tab-${tab.id}"]`);
    if (!node) continue;
    refs.tabButtons.set(tab.id, node);
    node.addEventListener('click', () => {
      state.activeTab = tab.id;
      syncHash();
      render();
    });
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      const index = TABS.findIndex((item) => item.id === tab.id);
      let nextIndex = index;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
      if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = TABS.length - 1;
      const nextTab = TABS[nextIndex];
      state.activeTab = nextTab.id;
      syncHash();
      render();
      const target = refs.tabButtons.get(nextTab.id);
      if (target) target.focus();
    });
  }
  if (refs.projectSelect) refs.projectSelect.addEventListener('change', () => selectProject(refs.projectSelect.value));
  if (refs.refreshBtn) refs.refreshBtn.addEventListener('click', () => void loadSpace());
  if (refs.initBtn) refs.initBtn.addEventListener('click', () => void initializeSpace(state.templateId));
  if (refs.themeBtn) refs.themeBtn.addEventListener('click', () => toggleTheme());
  window.addEventListener('storage', (event) => {
    if (!event || !event.key || event.key === THEME_KEY) applyStoredTheme();
  });
  window.addEventListener('hashchange', () => {
    const tab = readTabFromHash();
    if (tab !== state.activeTab) {
      state.activeTab = tab;
      render();
    }
  });
}

function boot() {
  bindStaticControls();
  state.activeTab = readTabFromHash();
  applyStoredTheme();
  const initialProject = readInitialProject();
  setStatus('info', '正在读取项目列表与需求空间…');
  render();
  void (async () => {
    await loadProjects(initialProject);
    if (state.projectId) {
      await loadSpace();
    } else {
      if (!state.templates.length) await loadTemplates();
      setStatus('info', '请选择项目；若项目还没有空间，可建立示例需求空间（销售接单）。');
      render();
    }
  })();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
