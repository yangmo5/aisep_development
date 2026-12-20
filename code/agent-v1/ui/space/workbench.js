/* AISEP HCI 需求工作台：业务能力 / 要求与关系 / 试用与采用 / 版本与交接。
   纯浏览器 ESM；无构建、无第三方依赖、无外部资源。
   安全约定：服务端数据只用 textContent / 文本节点与 DOM 属性写入，不拼接 HTML 字符串。 */

import {mountRequirementsConversation} from './conversation.js';
import {mountPrototypeTrials} from './prototype-trials.js';
import {mountRequirementsRelease} from './requirements-release.js';
import {mountRequirementDependencies} from './dependency-panel.js';
import {mountKnowledgePanel} from './knowledge-panel.js';
import {mountDslView} from './dsl-view.js';

const PROJECT_KEY = 'aisep.p1.project';
const THEME_KEY = 'aisep.workbench.theme';
const workbenchApi = (projectId) => `/api/projects/${encodeURIComponent(projectId)}/requirement-space/workbench`;
const spaceApi = (projectId) => `/api/projects/${encodeURIComponent(projectId)}/requirement-space`;
const WORKBENCH_SCHEMA = 'aisep-hci-workbench/1';

const VIEWS = [
  { id: 'spec', label: '业务规格', testid: 'hci-view-spec' },
  { id: 'trial', label: '试用流程', testid: 'hci-view-trial' },
  { id: 'handoff', label: '本期规格', testid: 'hci-view-handoff' },
  { id: 'dsl', label: 'DSL', testid: 'hci-view-dsl' },
  { id: 'dependencies', label: '依赖', testid: 'hci-view-dependencies' },
  { id: 'knowledge', label: '知识库', testid: 'hci-view-knowledge' },
];

const AXIS_LABEL = { explanation: '解释', decision: '决定', implementation: '实现' };
const AXIS_VALUE_LABEL = {
  'pending': '待核对',
  'confirmed': '已确认',
  'conflict': '存在分歧',
  'needs-recheck': '待重新核对',
  'undecided': '未决定',
  'adopted': '已采用',
  'deferred': '已延期',
  'replaced': '已被替换',
  'missing': '缺失',
  'passed': '通过',
  'failed': '发现反例',
  'stale': '已过期',
  'unknown': '未知',
};
const AXIS_TONE = { 'pending': 'warn', 'confirmed': 'ok', 'conflict': 'bad', 'needs-recheck': 'warn', 'undecided': 'warn', 'adopted': 'ok', 'deferred': 'warn', 'replaced': 'muted', 'missing': 'bad', 'passed': 'ok', 'failed': 'bad', 'stale': 'warn', 'unknown': 'muted' };

function axisValueLabel(axis, value) {
  if (value === undefined || value === null) return '未知';
  if (axis === 'implementation') {
    if (value === 'pending') return '待检查';
    if (value === 'passed') return '通过';
    if (value === 'failed') return '发现反例';
    if (value === 'stale') return '已过期';
    if (value === 'missing') return '缺失';
    return AXIS_VALUE_LABEL[value] || value;
  }
  if (axis === 'decision') {
    if (value === 'adopted') return '已采用';
    if (value === 'undecided') return '未决定';
    return AXIS_VALUE_LABEL[value] || value;
  }
  return AXIS_VALUE_LABEL[value] || value;
}
const GATE_LABEL = {
  nonEmpty: '非空',
  covered: '覆盖',
  stable: '稳定',
  authorized: '授权',
  evidenceReady: '证据',
  sourceCovered: '来源覆盖',
};
const GATE_BUSINESS_TEXT = {
  nonEmpty: '当前规则至少有一种可成立的方案。',
  covered: '本阶段必须处理的结构、决定、观察和验证事项已处置。',
  stable: '剩余选择不会改变当前承诺的结果。',
  authorized: '相关业务决定已有有效确认。',
  evidenceReady: '当前阶段要求的检查已完成并绑定当前版本。',
  sourceCovered: '原文可追踪，所需解释审阅已完成。',
};
const RELATION_TYPE_LABEL = {
  'source-requirement': '原话→要求',
  'requirement-rule': '要求→规则',
  'persist-readback': '保存→回看',
  'rule-scenario': '规则→场景',
  'rule-prototype': '规则→原型',
  'result-commitment': '结果→承诺',
};
const RELATION_STATUS_LABEL = { declared: '已声明', bound: '已连接', checked: '已检查', broken: '断链', unknown: '未知', missing: '缺失', pending: '待检查' };
const RELATION_STATUS_TONE = { bound: 'ok', checked: 'ok', declared: 'info', broken: 'bad', missing: 'bad', unknown: 'warn', pending: 'warn' };
const TASK_KIND_LABEL = {
  'review-interpretation': '核对解释',
  'decide': '业务决定',
  'system-fix': '系统修复',
  'verify': '系统验证',
  'accept': '接受规格',
  'review-change': '查看修改',
};

const state = {
  projectId: '',
  projectContext: 0,
  loadingProject: false,
  projects: [],
  view: null,
  requirementsRelease: null,
  activeView: 'trial',
  comparisonId: null,
  activeCapabilityId: '',
  status: { kind: 'info', text: '正在加载…', code: '' },
  busy: false,
  presentation: null,
  lastError: null,
  expandedRequirementId: '',
  highlightClauseId: '',
  highlightSourceIds: [],
  interpretationEdit: new Map(),
  trialChoice: new Map(),
  sandboxOpen: new Map(),
  prototype: { mode: 'trial', selectedBindingId: '', inputs: new Map(), result: null, queryId: '', session: null },
  selectedOrderRow: null,
  selectedOrderRequirementId: '',
  repair: { loading: false, proposal: null, error: null, applying: false, policyChoice: new Map(), result: null },
  feedback: { text: '', running: false, result: null, preview: null, error: null, applying: false, stale: false, applied: null },
  accept: { running: false, error: null, accepted: null },
  dsl: { loading: false, error: null, view: null, projectId: '', projectContext: -1 },
  pendingFocusTestId: '',
};

const refs = {};
let workbenchRead = 0;

/* ---------------- DOM 工具 ---------------- */

function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = String(value);
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'on' && typeof value === 'object') for (const [name, handler] of Object.entries(value)) node.addEventListener(name, handler);
      else if (key === 'value') node.value = value;
      else if (key === 'disabled' || key === 'hidden' || key === 'checked' || key === 'selected' || key === 'open') node[key] = Boolean(value);
      else node.setAttribute(key, String(value));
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

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function oneLine(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
}

function clip(value, max = 220) {
  const text = oneLine(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function shortHash(value) {
  if (typeof value !== 'string' || !value) return '—';
  return value.length > 16 ? `${value.slice(0, 10)}…${value.slice(-4)}` : value;
}

function formatValue(value) {
  if (value === undefined) return '—';
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true（是）' : 'false（否）';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return oneLine(JSON.stringify(value));
}

function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function chip(text, tone = '') {
  return h('span', { class: `hci-chip${tone ? ` is-${tone}` : ''}`, text: text === undefined || text === null ? '—' : text });
}

function kv(label, value) {
  return h('div', { class: 'hci-kv' }, h('span', { class: 'hci-kv-label', text: label }), h('span', { class: 'hci-kv-value' }, value === undefined || value === null || value === '' ? '—' : value));
}

function idChips(ids, empty = '无') {
  const list = asArray(ids).filter((item) => item !== undefined && item !== null && item !== '');
  if (!list.length) return h('span', { class: 'hci-muted', text: empty });
  return h('span', { class: 'hci-chips' }, ...list.map((id) => chip(String(id), 'muted')));
}

function actionButton(label, testid, onClick, options = {}) {
  return h(
    'button',
    {
      type: 'button',
      class: `btn small${options.primary ? ' primary' : ''}${options.danger ? ' danger' : ''}${options.ghost === false ? '' : ' ghost'}${options.active ? ' is-active' : ''}`,
      'data-testid': testid,
      disabled: options.disabled === true || state.busy,
      title: options.title || undefined,
      on: { click: onClick },
    },
    label,
  );
}

function details(summaryText, body) {
  return h('details', { class: 'hci-details' }, h('summary', { text: summaryText }), body);
}

function preJson(value) {
  return h('pre', { class: 'hci-pre', text: (() => { try { return JSON.stringify(value, null, 2); } catch { return String(value); } })() });
}

/* ---------------- API ---------------- */

class WorkbenchApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || `HTTP ${status}`);
    this.name = 'WorkbenchApiError';
    this.status = status;
    this.code = code;
    this.diagnostics = Array.isArray(extra.diagnostics) ? extra.diagnostics : [];
    this.blockers = Array.isArray(extra.blockers) ? extra.blockers : [];
  }
}

async function apiJson(url, options = {}) {
  const method = options.method || 'GET';
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 0;
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;
  if (timeoutMs) {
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
    response = await fetch(url, init);
    text = await response.text();
  } catch (error) {
    if (timedOut) throw new WorkbenchApiError(0, 'MODEL_TIMEOUT', '等待服务响应超时，请稍后重试');
    throw new WorkbenchApiError(0, 'NETWORK_ERROR', `无法连接服务：${error && error.message ? error.message : '未知错误'}`);
  } finally {
    if (timer) clearTimeout(timer);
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
    const diagnostics = asArray(json && json.diagnostics).concat(asArray(rawError && rawError.diagnostics));
    const blockers = asArray(json && json.blockers).concat(asArray(rawError && rawError.blockers));
    throw new WorkbenchApiError(response.status, code, message, { diagnostics, blockers });
  }
  return json;
}

function setStatus(kind, text, code = '') {
  state.status = { kind, text: String(text || ''), code: String(code || '') };
  paintStatus();
}

function paintStatus() {
  if (!refs.status) return;
  const { kind, text, code } = state.status;
  refs.status.className = `hci-status is-${kind}`;
  refs.status.textContent = kind === 'error' ? `操作失败${code ? `〔${code}〕` : ''}：${text}` : text || '—';
}

function describeError(error) {
  const blockers = asArray(error && error.blockers);
  const diagnostics = asArray(error && error.diagnostics);
  const parts = [];
  for (const item of blockers) parts.push(`${item.code ? `[${item.code}] ` : ''}${item.message || ''}`);
  for (const item of diagnostics) parts.push(`${item.code ? `[${item.code}] ` : ''}${item.path ? `${item.path}：` : ''}${item.message || ''}`);
  return parts.filter(Boolean).join('；') || (error && error.message) || '未知错误';
}

/* ---------------- 数据加载 ---------------- */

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
  } catch {
    /* 忽略 */
  }
}

function persistView(viewId) {
  try {
    const url = new URL(window.location.href);
    if (viewId && VIEWS.some(view => view.id === viewId)) url.searchParams.set('view', viewId);
    else url.searchParams.delete('view');
    url.searchParams.delete('target');
    url.searchParams.delete('action');
    history.replaceState(null, '', url);
  } catch {
    /* 忽略 */
  }
}

function explicitView() {
  try {
    const value = new URLSearchParams(window.location.search).get('view') || '';
    return VIEWS.some(view => view.id === value) ? value : '';
  } catch {
    return '';
  }
}

function locateLinkedTask() {
  const params = new URLSearchParams(window.location.search);
  const target = params.get('target');
  if (!target || params.get('project') !== state.projectId) return;
  const action = params.get('action');
  const task = asArray(state.view?.tasks).find(item => item.target?.id === target &&
    (!action || asArray(item.actions).some(entry => (entry.action || entry.id || item.kind) === action)));
  if (!task) return;
  const name = action || asArray(task.actions)[0]?.action;
  if (task.capabilityId && asArray(state.view.capabilities).some(item => item.id === task.capabilityId)) {
    state.activeCapabilityId = task.capabilityId;
  }
  state.activeView = 'spec';
  state.pendingFocusTestId = `hci-task-${task.id}`;
  if (name === 'view-observation' && asArray(state.view.observationContracts).some(item => item.id === target)) {
    state.pendingFocusTestId = `hci-observation-contract-${target}`;
  } else if (name === 'open-change-preview' && asArray(state.view.baselines).some(item => item.id === target)) {
    state.activeView = 'handoff';
    state.pendingFocusTestId = `hci-baseline-${target}`;
  }
}

async function loadProjects(initial) {
  const context = state.projectContext;
  try {
    const response = await apiJson('/api/projects');
    if (context !== state.projectContext) return;
    state.projects = asArray(response && response.projects).map((project) => ({ id: project.id, title: project.title || project.id }));
  } catch (error) {
    if (context !== state.projectContext) return;
    state.projects = [];
    setStatus('error', error.message, error.code);
  }
  const preferred = initial || readStoredProject();
  try {
    const query = new URLSearchParams(window.location.search);
    state.projectId = query.get('project') || preferred || (state.projects[0] ? state.projects[0].id : '');
  } catch {
    state.projectId = preferred;
  }
  renderProjectSelect();
}

function renderProjectSelect() {
  if (!refs.projectSelect) return;
  clearNode(refs.projectSelect);
  refs.projectSelect.appendChild(h('option', { value: '', text: '（选择项目）' }));
  const known = state.projects.some((project) => project.id === state.projectId);
  if (state.projectId && !known) state.projects = [...state.projects, { id: state.projectId, title: state.projectId }];
  for (const project of state.projects) refs.projectSelect.appendChild(h('option', { value: project.id, selected: project.id === state.projectId, text: `${project.title}（${project.id}）` }));
  refs.projectSelect.value = state.projectId;
}

async function loadWorkbench(options = {}) {
  if (!state.projectId) {
    state.view = null;
    setStatus('warn', '请选择项目后打开工作台。');
    render();
    return;
  }
  if (!options.silent) setStatus('info', '正在读取工作台视图…');
  const project = state.projectId;
  const context = state.projectContext;
  const read = ++workbenchRead;
  const isCurrent = () => context === state.projectContext && read === workbenchRead;
  try {
    const view = await apiJson(workbenchApi(project));
    if (!isCurrent()) return;
    state.loadingProject = false;
    if (!view || view.schema !== WORKBENCH_SCHEMA) {
      state.view = null;
      setStatus('error', '工作台视图 schema 不符合预期（需要 aisep-hci-workbench/1）。', 'HCI_VIEW_INVALID');
      render();
      return;
    }
    state.view = view;
    // 工作草稿变化后，DSL 视图的缓存（含相对上一版本的差异）必须失效。
    if (state.dsl.view && view.workingDraft?.hash && state.dsl.view.working?.hash !== view.workingDraft.hash) {
      state.dsl = {loading: false, error: null, view: null, projectId: '', projectContext: -1};
    }
    void refreshReleaseStatus(project, context);
    if (!state.activeCapabilityId || !asArray(view.capabilities).some((item) => item.id === state.activeCapabilityId)) {
      state.activeCapabilityId = chooseInitialCapability(view);
    }
    if (options.locateTarget) locateLinkedTask();
    if (!options.silent) setStatus('ok', `已读取工作台 · ${asArray(view.capabilities).length} 个业务能力`);
    render();
  } catch (error) {
    if (!isCurrent()) return;
    state.loadingProject = false;
    state.view = null;
    if (error.code === 'SPACE_NOT_FOUND' || error.status === 404) {
      setStatus('info', '在需求对话中描述第一条业务流程。');
    } else {
      setStatus('error', error.message, error.code);
    }
    render();
  }
}

function updateReleaseStatus(project, working, release) {
  const draft = state.view?.workingDraft;
  if (project !== state.projectId || draft?.revision !== working.revision || draft?.hash !== working.hash) return;
  state.requirementsRelease = release ? {project, confirmation: release.confirmation} : null;
  renderTopbar();
}

async function refreshReleaseStatus(project, context) {
  try {
    const {working, versions} = await apiJson(`/api/projects/${encodeURIComponent(project)}/requirement-space/releases`);
    if (context !== state.projectContext) return;
    const release = versions.find(item => item.confirmation.workingRevision === working.revision && item.confirmation.workingHash === working.hash);
    updateReleaseStatus(project, working, release ?? null);
  } catch {
    // Workbench views remain available when release history cannot be read.
  }
}

async function refreshWorkbenchHeader() {
  const project = state.projectId;
  if (!project || !state.view) return;
  const context = state.projectContext;
  const read = workbenchRead;
  try {
    const updated = await apiJson(workbenchApi(project));
    if (context !== state.projectContext || read !== workbenchRead || updated?.schema !== WORKBENCH_SCHEMA ||
        updated.workingDraft?.revision < state.view?.workingDraft?.revision) return;
    state.view = updated;
    if (state.dsl.view && updated.workingDraft?.hash && state.dsl.view.working?.hash !== updated.workingDraft.hash) {
      state.dsl = {loading: false, error: null, view: null, projectId: '', projectContext: -1};
      if (state.activeView === 'dsl') {
        render();
        void refreshReleaseStatus(project, context);
        return;
      }
    }
    renderTopbar();
    void refreshReleaseStatus(project, context);
  } catch {
    // The active action still uses the endpoint's own working identity and CAS.
  }
}

function chooseInitialCapability(view) {
  const capabilities = asArray(view.capabilities);
  if (!capabilities.length) return '';
  const priority = ['needs-review', 'needs-decision', 'system-working', 'blocked', 'recheck', 'can-try', 'can-review'];
  // 先找“需要用户处理且确实关联了业务要求”的能力；其次才退化为无要求的能力（UI 有关系兜底）。
  for (const status of priority) {
    const withRequirements = capabilities.find((capability) => capability.status === status && asArray(capability.requirementIds).length > 0);
    if (withRequirements) return withRequirements.id;
  }
  for (const status of priority) {
    const match = capabilities.find((capability) => capability.status === status);
    if (match) return match.id;
  }
  const richest = capabilities.find((capability) => asArray(capability.requirementIds).length > 0);
  return (richest || capabilities[0]).id;
}

function currentCapability() {
  const view = state.view;
  if (!view) return null;
  return asArray(view.capabilities).find((capability) => capability.id === state.activeCapabilityId) || asArray(view.capabilities)[0] || null;
}

function requirementsForCapability(capability) {
  const view = state.view;
  const requirements = asArray(view && view.requirements);
  if (!capability) return requirements;
  return requirements.filter(requirement => requirement.capabilityId === capability.id ||
    asArray(capability.requirementIds).includes(requirement.id) ||
    asArray(requirement.ruleRefs).some(ref => ['action', 'query'].includes(ref.kind) && ref.label === capability.name));
}

function currentRequirements() {
  return requirementsForCapability(currentCapability());
}

function currentTasks() {
  const capability = currentCapability();
  const tasks = asArray(state.view && state.view.tasks);
  if (!capability) return tasks;
  return tasks.filter((task) => task.capabilityId === capability.id || (task.kind === 'accept' && (!task.capabilityId || task.capabilityId === capability.id)));
}

function otherCapabilityTasks() {
  const capability = currentCapability();
  if (!capability) return [];
  const shown = new Set(currentTasks().map((task) => task.id));
  return asArray(state.view && state.view.tasks).filter((task) => !shown.has(task.id));
}

function currentDecisions() {
  const capability = currentCapability();
  const requirements = currentRequirements();
  const requirementIds = new Set(requirements.map((requirement) => requirement.id));
  const decisions = asArray(state.view && state.view.decisions);
  const scoped = decisions.filter((decision) => {
    if (!capability) return true;
    if (decision.capabilityId && decision.capabilityId === capability.id) return true;
    return asArray(decision.relatedRequirementIds).some((id) => requirementIds.has(id));
  });
  return scoped.length ? scoped : decisions;
}

/* ---------------- 渲染入口 ---------------- */

function render() {
  if (!refs.main) return;
  const scrollY = window.scrollY;
  refs.layout.dataset.ready = String(Boolean(state.view));
  refs.layout.dataset.view = state.activeView;
  refs.dslView?.destroy();
  refs.dslView = null;
  paintStatus();
  renderTopbar();
  renderTabs();
  renderCapabilityList();
  clearNode(refs.main);
  clearNode(refs.side);
  try {
    if (state.loadingProject) {
      refs.knowledgePanel?.destroy();
      refs.knowledgePanel = null;
    } else if (state.activeView === 'knowledge') {
      renderMain();
      if (state.view) renderSide();
    } else if (!state.projectId) {
      refs.main.appendChild(h('div', { class: 'hci-empty' }, h('strong', { text: '请选择项目' }), h('span', { class: 'hci-muted', text: '需求工作台读取项目需求空间的工作草稿、业务能力与交接状态。' })));
    } else if (!state.view) {
      refs.main.appendChild(
        h(
          'div',
          { class: 'hci-empty' },
          h('strong', { text: '该项目的需求空间还没有准备好' }),
          h('span', { class: 'hci-muted', text: '工作台需要已安装的需求空间。可先打开工程视图建立示例空间，或联系工程侧安装草稿。' }),
          h('div', { class: 'hci-actions' }, h('a', { class: 'btn small', href: `/ui/space/index.html?project=${encodeURIComponent(state.projectId)}`, target: '_blank', rel: 'noopener' }, '打开工程视图'), actionButton('重新读取', 'hci-retry', () => void loadWorkbench(), {})),
        ),
      );
      renderSideFallback();
    } else {
      renderMain();
      renderSide();
    }
  } catch (error) {
    refs.main.appendChild(h('div', { class: 'hci-empty' }, h('strong', { text: '视图渲染失败' }), h('span', { class: 'hci-muted', text: error && error.message ? String(error.message) : '未知错误' })));
  }
  if (scrollY > 0) window.scrollTo(0, scrollY);
  flushFocus();
}

function renderTopbar() {
  const view = state.view;
  const draft = asObject(view && view.workingDraft);
  const chatToggle = document.getElementById('hci-chat-toggle');
  if (chatToggle) chatToggle.hidden = state.activeView === 'dsl';
  refs.conversation?.syncWorking();
  const baseline = asObject(asArray(view && view.baselines).slice(-1)[0]);
  if (refs.workingChip) {
    refs.workingChip.textContent = draft.revision === undefined ? '工作草稿 —' : `工作草稿 r${draft.revision}${draft.hash ? ` · ${shortHash(draft.hash)}` : ''}`;
    refs.workingChip.className = `hci-chip${draft.aheadOfBaseline === true ? ' is-warn' : ' is-ok'}`;
    refs.workingChip.title = draft.hash || '';
  }
  if (refs.releaseChip) {
    const confirmation = state.requirementsRelease?.confirmation;
    const released = state.requirementsRelease?.project === state.projectId && confirmation?.workingRevision === draft.revision && confirmation?.workingHash === draft.hash;
    refs.releaseChip.hidden = !released;
    refs.releaseChip.textContent = released ? `本期规格已确认 · r${confirmation.workingRevision}` : '';
    refs.releaseChip.className = 'hci-chip is-ok';
    refs.releaseChip.title = released ? confirmation.id : '';
  }
  if (refs.baselineChip) {
    refs.baselineChip.hidden = !baseline.id;
    refs.baselineChip.textContent = baseline.id ? `工程基线 ${baseline.id}` : '';
    refs.baselineChip.className = 'hci-chip is-ok';
    refs.baselineChip.title = baseline.hash || '';
  }
  if (refs.engineeringLink) refs.engineeringLink.href = state.projectId ? `/ui/space/index.html?project=${encodeURIComponent(state.projectId)}` : '/ui/space/index.html';
  const primary = primaryTask();
  if (refs.primaryBtn) {
    refs.primaryBtn.disabled = state.busy || !primary;
    refs.primaryBtn.textContent = primary ? primaryActionLabel(primary) : '暂无下一步';
    refs.primaryBtn.title = primary ? primary.reason || primary.title : '当前没有需要处理的任务';
  }
}

function renderTabs() {
  for (const view of VIEWS) {
    const button = refs.viewButtons && refs.viewButtons.get(view.id);
    if (!button) continue;
    button.setAttribute('aria-selected', state.activeView === view.id ? 'true' : 'false');
  }
}

function renderCapabilityList() {
  const list = refs.capabilityList;
  if (!list) return;
  clearNode(list);
  const capabilities = asArray(state.view && state.view.capabilities);
  if (refs.capCount) refs.capCount.textContent = `${capabilities.length} 项`;
  if (!capabilities.length) {
    list.appendChild(h('p', { class: 'hci-muted', text: '暂无业务能力投影。' }));
    return;
  }
  for (const capability of capabilities) {
    const active = capability.id === state.activeCapabilityId;
    const button = h(
      'button',
      {
        type: 'button',
        class: `hci-capability${active ? ' is-active' : ''}`,
        'data-testid': `hci-capability-${capability.id}`,
        'data-capability-id': capability.id,
        'aria-pressed': active ? 'true' : 'false',
        on: {
          click: () => {
            state.activeCapabilityId = capability.id;
            state.expandedRequirementId = '';
            state.highlightClauseId = '';
            state.highlightSourceIds = [];
            render();
            setStatus('info', `已切换到业务能力：${capability.name || capability.id}`);
          },
        },
      },
      h('span', { class: 'hci-capability-name', text: capability.name || capability.id }),

    );
    list.appendChild(button);
  }
}

function primaryTask() {
  const capability = currentCapability();
  const tasks = asArray(state.view && state.view.tasks);
  if (capability && capability.primaryTaskId) {
    const configured = tasks.find((task) => task.id === capability.primaryTaskId);
    if (configured) return configured;
  }
  const scoped = currentTasks();
  const scopedPrimary = scoped.find((task) => task.primary === true);
  if (scopedPrimary) return scopedPrimary;
  if (scoped.length) return scoped.slice().sort((a, b) => (a.order === undefined ? 99 : a.order) - (b.order === undefined ? 99 : b.order))[0];
  const globalPrimary = tasks.find((task) => task.primary === true);
  if (globalPrimary) return globalPrimary;
  return tasks[0] || null;
}

function primaryActionLabel(task) {
  const kind = task.kind;
  if (kind === 'review-interpretation') return '去核对解释';
  if (kind === 'decide') return '去处理业务决定';
  if (kind === 'system-fix') return '查看修复预览';
  if (kind === 'verify') return '让系统继续检查';
  if (kind === 'accept') return '审视并接受规格';
  if (kind === 'review-change') return '查看这次修改';
  return task.title || '下一步';
}

function renderMain() {
  refs.knowledgePanel?.destroy();
  refs.knowledgePanel = null;
  if (state.activeView === 'knowledge') {
    const root = h('div');
    refs.main.append(root);
    const project = state.projectId;
    const knowledgeApi = async (url, options) => {
      const result = await apiJson(url, options);
      if (project !== state.projectId || !root.isConnected) return result;
      const action = options?.body?.action;
      if (['confirm-readback-review', 'confirm-relation-review'].includes(action) && result.decision) {
        await refreshWorkbenchHeader();
      }
      if (action === 'preview-migration' && result.scope?.description) {
        const adopted = asArray(state.view?.decisions).filter(item => item.status === 'adopted' && item.current?.label)
          .map(item => item.current.label);
        const label = `${adopted.length ? `当前采用 · ${adopted.join('、')}。` : ''}原始范围说明 · ${result.scope.description}`;
        return {...result, scope: {...result.scope, label}};
      }
      return result;
    };
    refs.knowledgePanel = mountKnowledgePanel({root, project, api: knowledgeApi, onAdopted: refreshWorkbenchHeader});
    return;
  }
  if (state.activeView === 'dsl') {
    renderDslView();
    return;
  }
  if (state.activeView === 'dependencies') {
    const root = h('div', {text: '正在读取依赖…'});
    const project = state.projectId;
    refs.main.append(root);
    void apiJson(`${spaceApi(project)}/dependencies`).then(snapshot => {
      if (!root.isConnected || project !== state.projectId) return;
      root.replaceChildren();
      mountRequirementDependencies({root, index: snapshot.dependencyIndex, selection: {objectId: currentCapability()?.id},
        onInspect: ({id, node, edge}) => {
          const target = node ?? snapshot.dependencyIndex.nodes.find(item => item.id === (edge?.to ?? id));
          if (!target) return;
          if (['query', 'action'].includes(target.kind)) {
            state.activeView = 'trial';
            state.comparisonId = null;
            state.trialOperationId = target.id;
            render();
            return;
          }
          if (target.kind === 'knowledge-instance') {
            state.activeView = 'knowledge';
            render();
            return;
          }
          if (target.kind === 'capability') {
            state.activeView = 'spec';
            state.activeCapabilityId = target.id;
            render();
            return;
          }
          refs.chat.hidden = false;
          refs.layout.classList.remove('conversation-closed');
          if (target.sourceExcerpt && refs.conversation.focusSource(target.sourceExcerpt)) return;
          refs.conversation.setReference({objectId: target.id, quote: target.label ?? target.id, workingHash: snapshot.working?.hash ?? ''});
        }});
    }).catch(error => { root.textContent = error.message; });
    return;
  }
  if (state.activeView === 'trial') renderTrialView();
  else if (state.activeView === 'handoff') renderHandoffView();
  else renderSpecView();
}

/* ---------------- RDL 语义视图 ---------------- */

function dslCacheMatches(project) {
  return state.dsl.projectId === project && state.dsl.projectContext === state.projectContext;
}

async function loadDsl({force = false} = {}) {
  const project = state.projectId;
  if (!project) return;
  if (!force && dslCacheMatches(project) && (state.dsl.view || state.dsl.loading)) return;
  const context = state.projectContext;
  state.dsl = {loading: true, error: null, view: force ? null : state.dsl.view, projectId: project, projectContext: context};
  if (state.activeView === 'dsl') render();
  try {
    const view = await apiJson(spaceApi(project) + '/dsl');
    if (context !== state.projectContext || project !== state.projectId) return;
    state.dsl = {loading: false, error: null, view, projectId: project, projectContext: context};
    if (state.activeView === 'dsl') render();
  } catch (error) {
    if (context !== state.projectContext || project !== state.projectId) return;
    state.dsl = {loading: false, error: {message: describeError(error), code: error.code || ''}, view: null, projectId: project, projectContext: context};
    if (state.activeView === 'dsl') render();
  }
}

function renderDslView() {
  const root = h('div', {class: 'dsl-root'});
  refs.main.append(root);
  const project = state.projectId;
  if (!dslCacheMatches(project)) {
    void loadDsl();
    root.append(h('p', {class: 'hci-muted', text: '正在读取 RDL 语义视图…'}));
    return;
  }
  if (state.dsl.loading) {
    root.append(h('p', {class: 'hci-muted', text: '正在读取 RDL 语义视图…'}));
    return;
  }
  if (state.dsl.error) {
    root.append(h('div', {class: 'dsl-empty'},
      h('strong', {text: 'RDL 语义视图读取失败'}),
      h('p', {class: 'hci-muted', text: state.dsl.error.message || '未知错误'}),
      actionButton('重新读取', 'hci-dsl-retry', () => void loadDsl({force: true}), {}),
    ));
    return;
  }
  if (!state.dsl.view) {
    root.append(h('p', {class: 'hci-muted', text: '当前项目没有可展示的 DSL 视图。'}));
    return;
  }
  refs.dslView = mountDslView({
    root,
    view: state.dsl.view,
    getHead: () => apiJson(spaceApi(project) + '/dsl?head=1'),
    onRefresh: () => {
      // 外部语义变化：先刷新工作台头（工作草稿 chip 与缓存失效），由其触发 DSL 重新读取。
      if (project === state.projectId && state.activeView === 'dsl') void refreshWorkbenchHeader();
    },
  });
}

function renderSide() {
  clearNode(refs.side);
  if (state.activeView !== 'spec') return;
  const details = h('details', {class: 'hci-card'}, h('summary', {text: '工作台工程任务'}));
  details.appendChild(renderTasksPanel());
  const repairPanel = renderRepairPanel();
  if (repairPanel) details.appendChild(repairPanel);
  details.append(renderDecisionsPanel(), renderFeedbackPanel());
  refs.side.appendChild(details);
}

/* ---------------- 同项目局部修复（迭代2 批次 B） ---------------- */

async function loadRepairPreview(requirementId, policyChoice = null, options = {}) {
  if (state.repair.loading) return;
  if (!requirementId) {
    setStatus('warn', '该修复任务缺少 requirementId，无法生成修复预览。', 'REPAIR_PREVIEW_INVALID');
    render();
    return;
  }
  state.repair.loading = true;
  state.repair.error = null;
  if (!options.keepProposal) state.repair.proposal = null;
  state.repair.result = null;
  state.repair.requirementId = requirementId;
  render();
  const response = await postSpaceAction('repair-readback', policyChoice ? { requirementId, policyChoice: repairPolicyPayload(policyChoice) } : { requirementId });
  const result = asObject(response && response.result);
  state.repair.loading = false;
  if (response && result.proposal) {
    const proposal = asObject(result.proposal);
    state.repair.proposal = proposal;
    state.repair.proposalHash = result.proposalHash || proposal.proposalHash || '';
    const policyChoiceMap = new Map();
    for (const dependency of asArray(proposal.policyDependencies)) {
      const depId = dependency.id || dependency.key || '';
      const optionsList = asArray(dependency.options);
      const requestedValue = policyChoice && typeof policyChoice[depId] === 'string' ? policyChoice[depId] : null;
      const selected = (requestedValue ? optionsList.find((option) => option.value === requestedValue) : null)
        || optionsList.find((option) => option.value === dependency.selected && option.supported !== false)
        || optionsList.find((option) => option.supported !== false)
        || optionsList[0];
      if (depId) policyChoiceMap.set(depId, selected ? selected.value : '');
    }
    state.repair.policyChoice = policyChoiceMap;
    const needsPolicy = asArray(proposal.policyDependencies).length > 0 && proposal.applyable === false && asArray(proposal.blockers).some((blocker) => blocker.code === 'POLICY_CHOICE_REQUIRED');
    if (needsPolicy && !policyChoice) {
      // 首次预览只得到政策依赖；用默认受支持选项再预览一次，得到可核对的 expectedAfter 与 apply 门槛。
      state.repair.loading = false;
      const defaults = Object.fromEntries(policyChoiceMap.entries());
      await loadRepairPreview(requirementId, defaults, { keepProposal: false, autoPolicy: true });
      return;
    }
    setStatus('info', options.autoPolicy
      ? '已按默认政策生成修复预览：同一冻结案例的 expectedAfter 与业务 diff 已可核对；可改选政策后重新生成预览。'
      : '已生成局部修复预览：这是类型化结构修订（不自动改业务事实）；核对业务 diff、政策选择与影响后再应用。');
  } else {
    state.repair.error = state.lastError || { code: 'REPAIR_PREVIEW_FAILED', message: '未能生成修复预览' };
    setStatus('error', state.repair.error.message, state.repair.error.code);
  }
  render();
}

// 修复动作的 policyChoice 使用业务分组形状：{marker:{timeMeaning:'accept-time'}}。
function repairPolicyPayload(policyChoiceMap) {
  const source = policyChoiceMap instanceof Map ? Object.fromEntries(policyChoiceMap.entries()) : asObject(policyChoiceMap);
  const payload = {};
  for (const [key, value] of Object.entries(source)) {
    const parts = String(key).split('.');
    if (parts.length >= 2) {
      const group = parts[0];
      payload[group] = { ...(asObject(payload[group])), [parts.slice(1).join('.')]: value };
    } else {
      payload[key] = value;
    }
  }
  return payload;
}

function renderRepairPanel() {
  const repair = state.repair;
  if (!repair.loading && !repair.proposal && !repair.error && !repair.result) return null;
  const proposal = repair.proposal ? asObject(repair.proposal) : null;
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-repair' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '保存/回看局部修复（同项目）' }), chip(repair.result ? '已应用' : proposal ? '待应用' : '预览', repair.result ? 'ok' : 'warn')),
    h(
      'div',
      { class: 'hci-card-body' },
      repair.loading ? h('div', { class: 'hci-ai-progress', role: 'status', 'aria-live': 'polite', text: '正在生成修复预览…' }) : null,
      repair.error ? h('div', { class: 'hci-block is-bad', role: 'status', 'aria-live': 'polite', text: `修复预览失败〔${repair.error.code}〕：${repair.error.message}` }) : null,
      proposal ? renderRepairProposal(proposal) : null,
      repair.result ? renderRepairResult(repair.result) : null,
    ),
  );
}

function renderRepairProposal(proposal) {
  const repair = state.repair;
  const dependencies = asArray(proposal.policyDependencies);
  const blockers = asArray(proposal.blockers);
  const diff = asArray(proposal.diff);
  const affected = asObject(proposal.affected);
  const expectedAfter = asObject(proposal.expectedAfter);
  const proposalHash = repair.proposalHash || proposal.proposalHash || '';
  const unsupportedChoice = dependencies.some((dependency) => {
    const selected = repair.policyChoice.get(dependency.id || '');
    const option = asArray(dependency.options).find((item) => item.value === selected);
    return selected && option && option.supported === false;
  });
  const applyable = proposal.applyable !== false && !blockers.length && !unsupportedChoice && Boolean(proposalHash);
  return h(
    'div',
    { class: 'hci-subcard', 'data-testid': 'hci-repair-preview' },
    h('div', { class: 'hci-small hci-muted', text: `修复对象：${businessLabel('requirement', proposal.requirementId)} · 依据：同一冻结案例重放 · 生成版本 ${shortHash(asObject(proposal.generation).workingHash)}` }),
    dependencies.length
      ? h(
          'div',
          { class: 'hci-list' },
          ...dependencies.map((dependency) =>
            h(
              'label',
              { class: 'hci-field' },
              h('span', { text: dependency.required ? `${dependency.label}（必须选择）` : dependency.label || dependency.id }),
              h(
                'select',
                {
                  class: 'hci-select',
                  'data-testid': `hci-repair-policy-${dependency.id || 'policy'}`,
                  on: {
                    change: (event) => {
                      state.repair.policyChoice.set(dependency.id || '', event.target.value);
                      void loadRepairPreview(state.repair.requirementId, Object.fromEntries(state.repair.policyChoice.entries()));
                    },
                  },
                },
                ...asArray(dependency.options).map((option) => h('option', { value: option.value, selected: repair.policyChoice.get(dependency.id || '') === option.value, text: option.supported === false ? `${option.label}（暂不支持：${option.reason || '本轮能力限制'}）` : option.label })),
              ),
            ),
          ),
        )
      : null,
    h(
      'div',
      { class: 'hci-kv-list' },
      h('span', { class: 'hci-kv-label', text: `业务 diff（${diff.length}）` }),
      ...diff.map((item) =>
        h(
          'div',
          { class: 'hci-row', 'data-testid': 'hci-repair-diff' },
          chip(item.op || 'change', 'muted'),
          h('span', { class: 'hci-small', text: item.businessText || item.label || item.objectId || '' }),
          h('span', { class: 'hci-mono', text: String(item.objectId || '') }),
        ),
      ),
    ),
    h('div', { class: 'hci-kv' }, kv('影响能力', businessLabelChips('capability', affected.capabilityIds)), kv('影响要求', businessLabelChips('requirement', affected.requirementIds)), kv('影响阶段', businessLabelChips('stage', affected.stageIds)), kv('影响证据', idChips(affected.evidenceIds))),
    h(
      'div',
      { class: 'hci-block is-ok', 'data-testid': 'hci-repair-expected-after' },
      h('strong', { class: 'hci-small', text: `修复后预期：${(expectedAfter.status || expectedAfter.contractStatus) === 'passed' ? '同一冻结案例通过' : expectedAfter.status || expectedAfter.contractStatus || '见检查'}` }),
      ...asArray(expectedAfter.checks).map((check) => h('div', { class: 'hci-small', text: `${check.id || ''}：${check.status || ''}` })),
      h('div', { class: 'hci-small hci-muted', text: expectedAfter.note || '同一冻结案例重放；原话/解释/来源不变，旧基线保留。' }),
    ),
    blockers.length ? h('div', { class: 'hci-block is-bad', 'data-testid': 'hci-repair-blockers' }, h('strong', { class: 'hci-small', text: '修复预览阻塞' }), ...blockers.map((blocker) => h('div', { class: 'hci-small', text: `〔${blocker.code || 'BLOCKED'}〕${blocker.message || ''}` }))) : null,
    unsupportedChoice ? h('div', { class: 'hci-block is-warn', text: '所选政策暂不支持：请选择受支持的选项；不会伪装已应用。' }) : null,
    h(
      'div',
      { class: 'hci-actions' },
      actionButton(
        state.repair.applying ? '正在应用…' : '应用这次修复',
        'hci-repair-apply',
        () => void applyRepair(),
        { primary: true, disabled: !applyable || state.repair.applying, title: applyable ? '校验哈希与工作版本后应用最小结构修复' : '预览有阻塞/政策未选/不支持，不能应用' },
      ),
      details('查看修复 proposal JSON（工程）', preJson(proposal)),
    ),
  );
}

async function applyRepair() {
  const proposal = state.repair.proposal ? asObject(state.repair.proposal) : null;
  if (!proposal || state.repair.applying) return;
  const proposalHash = state.repair.proposalHash || proposal.proposalHash || '';
  const generation = asObject(proposal.generation);
  const policyChoice = repairPolicyPayload(state.repair.policyChoice);
  state.repair.applying = true;
  render();
  const response = await postSpaceAction('apply-repair', {
    proposal,
    proposalHash,
    baseWorkingRevision: generation.workingRevision,
    baseWorkingHash: generation.workingHash,
    policyChoice,
    note: '工作台应用同项目局部修复',
  });
  const result = asObject(response && response.result);
  state.repair.applying = false;
  if (response) {
    state.repair.result = result;
    state.repair.proposal = null;
    setStatus('ok', `修复已应用：合同 ${asObject(result.before).status || 'failed'} → ${asObject(result.after).status || 'passed'}；工作规格前进，旧基线保留；原话/解释不变。`);
    await loadWorkbench({ silent: true });
    render();
  } else {
    const failure = state.lastError || { code: 'REPAIR_APPLY_FAILED', message: '应用修复失败' };
    state.repair.error = failure;
    if (failure.code === 'REPAIR_WORKING_STALE' || failure.status === 409) {
      setStatus('warn', '修复预览已过期：工作规格已变化，请重新生成修复预览。', failure.code);
      await loadWorkbench({ silent: true });
    } else {
      setStatus('error', failure.message, failure.code);
    }
    render();
  }
}

function renderRepairResult(result) {
  return h(
    'div',
    { class: 'hci-subcard', 'data-testid': 'hci-repair-result', 'aria-live': 'polite' },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: '修复已应用（同项目）' }), chip('工作规格前进', 'ok')),
    h(
      'div',
      { class: 'hci-kv' },
      kv('修复前契约', `观察契约 ${asObject(result.before).status || 'failed'}`),
      kv('修复后契约', `观察契约 ${asObject(result.after).status || asObject(result.contractAfter).status || 'passed'}`),
      kv('原话/解释', '保持不变（不需要重新确认原解释）'),
      kv('旧基线', '保留在 governance 中；接受新基线需另行操作'),
      kv('技术事件', asObject(result).eventId || '—'),
    ),
    details('查看修复前后契约 JSON', preJson({ before: asObject(result).before, after: asObject(result).after, contractAfter: asObject(result).contractAfter })),
  );
}

function renderSideFallback() {
  clearNode(refs.side);
  refs.side.appendChild(h('div', { class: 'hci-card' }, h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '提示' })), h('div', { class: 'hci-card-body' }, h('p', { class: 'hci-muted hci-small', text: '工作台需要已安装的需求空间。工程视图仍可用于洞、义务、阶段与证据操作。' }))));
}

function flushFocus() {
  const testid = state.pendingFocusTestId;
  state.pendingFocusTestId = '';
  if (!testid) return;
  const target = findByTestid(testid);
  if (!target) return;
  for (let parent = target.closest('details'); parent; parent = parent.parentElement?.closest('details')) parent.open = true;
  try {
    target.scrollIntoView({ block: 'center' });
  } catch {
    /* 忽略 */
  }
  if (typeof target.focus === 'function') {
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* 忽略 */
    }
  }
}

function findByTestid(testid) {
  if (!testid) return null;
  for (const node of document.querySelectorAll('[data-testid]')) if (node.dataset.testid === testid) return node;
  return null;
}

/* ---------------- 业务规格视图 ---------------- */

function renderSpecView() {
  const capability = currentCapability();
  if (!capability) {
    refs.main.appendChild(h('div', {class: 'hci-empty', text: '当前工作版没有可显示的业务能力。'}));
    return;
  }
  const requirements = currentRequirements();
  const source = asObject(state.view.source);
  const clauses = asArray(source.clauses);
  const rules = [...new Set(requirements.flatMap(requirement => asArray(requirement.ruleRefs))
    .filter(ref => ref.kind === 'constraint' || ref.label === capability.name).map(ref => ref.label).filter(Boolean))];
  const capabilityOperation = requirements.flatMap(requirement => asArray(requirement.ruleRefs))
    .find(ref => ['action', 'query'].includes(ref.kind) && ref.label === capability.name);
  const effectiveDecisions = new Map(requirements.flatMap(requirement => asArray(requirement.decisionRefs))
    .filter(ref => ref.status === 'adopted' && ref.valueLabel).map(ref => [ref.holeId, ref.valueLabel]));
  const overview = h('section', {class: 'hci-card'},
    h('div', {class: 'hci-card-head'}, h('h2', {class: 'hci-card-title', text: capability.name || capability.id})),
    h('div', {class: 'hci-card-body'}, capability.description ? h('p', {text: capability.description}) : null,
      ...[...effectiveDecisions.values()].map(value => h('p', {text: `当前采用：${value}`})),
      rules.length ? h('p', {class: 'hci-small', text: rules.join(' · ')}) : null,
      actionButton('在试用流程查看', 'hci-spec-to-trial', () => {
        state.activeView = 'trial';
        state.comparisonId = null;
        state.trialOperationId = capabilityOperation?.id ?? null;
        render();
      })));
  refs.main.appendChild(overview);
  const businessRequirements = requirements.filter(requirement => requirement.kind !== 'interaction_request');
  if (businessRequirements.length) {
    const entries = [];
    const decisionGroups = new Map();
    for (const requirement of businessRequirements) {
      const open = asArray(requirement.sourceRefs).some(ref => ref.clauseId && ref.clauseId === state.highlightClauseId) ||
        state.expandedRequirementId === requirement.id;
      const decision = asArray(requirement.decisionRefs).find(ref => ref.status === 'adopted' && ref.valueLabel);
      const title = requirement.title || requirement.businessText || requirement.statement;
      const entry = h('details', {open}, h('summary', {text: title}), renderRequirementCard(requirement));
      if (!decision?.holeId || !decision.title) {
        entries.push(entry);
        continue;
      }
      let group = decisionGroups.get(decision.holeId);
      if (!group) {
        group = h('details', {}, h('summary', {text: `${decision.title} · 原始来源与当前决定`}));
        decisionGroups.set(decision.holeId, group);
        entries.push(group);
      }
      if (open) group.open = true;
      group.append(entry);
    }
    refs.main.appendChild(h('section', {class: 'hci-card'},
      h('div', {class: 'hci-card-head'}, h('h2', {class: 'hci-card-title', text: '相关业务要求'})),
      h('div', {class: 'hci-card-body hci-list'}, ...entries)));
  } else {
    refs.main.appendChild(h('p', {class: 'hci-small hci-muted', 'data-testid': 'hci-requirement-scope-note', text: '当前能力还没有已关联的业务要求。'}));
  }
  const engineering = h('details', {class: 'hci-card', open: Boolean(state.highlightClauseId)}, h('summary', {text: '来源台账与工程详情'}));
  if (clauses.length) engineering.appendChild(h('section', {class: 'hci-card'},
    h('div', {class: 'hci-card-head'}, h('h2', {class: 'hci-card-title', text: '来源原话'})),
    h('div', {class: 'hci-card-body hci-list'}, ...clauses.map(clause => h('button', {
      type: 'button', class: `hci-row hci-source-line${state.highlightClauseId === clause.id ? ' is-focus' : ''}`,
      'data-testid': `hci-source-clause-${clause.id}`,
      on: {click: () => locateSourceClause({clauseId: clause.id, text: clause.text})},
    }, h('span', {text: clause.text}))))));
  appendChildren(engineering, [renderObservationContractsSection(), renderOrderTable()]);
  if (state.selectedOrderRow !== null) {
    const chain = renderCausalChain();
    if (chain) engineering.appendChild(chain);
  }
  refs.main.appendChild(engineering);
}

function renderRequirementCard(requirement) {
  const view = state.view || {};
  const focused = state.expandedRequirementId === requirement.id;
  const axisCards = h(
    'div',
    { class: 'hci-axes', 'data-testid': `hci-req-axes-${requirement.id}` },
    ...['explanation', 'decision', 'implementation'].map((axis) => {
      const value = asObject(requirement.axes)[axis];
      const tone = AXIS_TONE[value] || 'muted';
      return h('div', { class: 'hci-axis' }, h('div', { class: 'hci-axis-label', text: AXIS_LABEL[axis] }), h('div', { class: `hci-axis-value is-${tone}`, text: axisValueLabel(axis, value) }));
    }),
  );
  const sourceRefs = asArray(requirement.sourceRefs);
  const sourceBlock = h(
    'div',
    { class: 'hci-subcard', 'data-testid': `hci-req-source-${requirement.id}` },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: '原话依据' }), h('span', { class: 'hci-small hci-muted', text: '点击可定位到来源分句' })),
    sourceRefs.length
      ? h(
          'div',
          { class: 'hci-list' },
          ...sourceRefs.map((ref) =>
            h(
              'button',
              {
                type: 'button',
                class: 'hci-row hci-source-line',
                'data-testid': `hci-req-source-ref-${requirement.id}-${ref.clauseId || ref.sourceId}`,
                on: {
                  click: () => locateSourceClause(ref),
                },
              },
              h('span', { class: 'hci-mono', text: ref.clauseId || ref.sourceId }),
              h('span', { text: ref.text || '（来源文本不可用）' }),
              chip(ref.status || 'reviewed', ref.status === 'confirmed' ? 'ok' : 'muted'),
            ),
          ),
        )
      : h('div', { class: 'hci-block is-warn', text: '该要求没有可定位的原话来源。' }),
  );
  const interpretation = asObject(requirement.interpretation);
  const editing = state.interpretationEdit.has(requirement.id);
  const interpretationBlock = h(
    'div',
    { class: 'hci-subcard', 'data-testid': `hci-req-interpretation-${requirement.id}` },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: '系统解释（不是对实现的验证）' }), chip(AXIS_VALUE_LABEL[interpretation.status] || interpretation.status || '待核对', AXIS_TONE[interpretation.status] || 'warn')),
    h('div', { class: 'hci-quote', text: interpretation.text || requirement.statement || '（无解释文本）' }),
    h('div', { class: 'hci-small hci-muted', text: `依据：${interpretation.basis || '—'}${interpretation.reviewedAt ? ` · 核对于 ${formatTime(interpretation.reviewedAt)}` : ''}` }),
    editing
      ? h(
          'div',
          { class: 'hci-list' },
          h('textarea', {
            class: 'hci-textarea',
            'data-testid': `hci-edit-input-${requirement.id}`,
            'aria-label': `编辑 ${requirement.id} 的解释`,
            value: state.interpretationEdit.get(requirement.id) || '',
            on: {
              input: (event) => {
                state.interpretationEdit.set(requirement.id, event.target.value);
              },
            },
          }),
          h(
            'div',
            { class: 'hci-actions' },
            actionButton('保存解释并进入待核对', `hci-edit-save-${requirement.id}`, () => void saveInterpretation(requirement), { primary: true }),
            actionButton('取消', `hci-edit-cancel-${requirement.id}`, () => {
              state.interpretationEdit.delete(requirement.id);
              render();
            }),
          ),
        )
      : h(
          'div',
          { class: 'hci-actions' },
          actionButton('这就是我的意思（仅确认解释）', `hci-confirm-interpretation-${requirement.id}`, () => void confirmInterpretation(requirement), {
            primary: true,
            disabled: !obligationIdOf(requirement),
            title: obligationIdOf(requirement) ? '确认解释不解除实现验证或系统修复任务' : '该要求没有可审阅的来源义务',
          }),
          actionButton('解释有误，修改说明', `hci-edit-interpretation-${requirement.id}`, () => {
            state.interpretationEdit.set(requirement.id, interpretation.text || requirement.statement || '');
            render();
          }),
        ),
  );
  const ruleRefs = asArray(requirement.ruleRefs);
  const ruleBlock = h(
    'div',
    { class: 'hci-subcard' },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: '规则与观察映射' }), h('span', { class: 'hci-small hci-muted', text: '点击定位关系面板' })),
    ruleRefs.length
      ? h(
          'div',
          { class: 'hci-chips' },
          ...ruleRefs.map((ref) =>
            h(
              'button',
              {
                type: 'button',
                class: 'hci-chip is-muted hci-rule-chip',
                'data-testid': `hci-rule-ref-${requirement.id}-${ref.id}`,
                on: {
                  click: () => {
                    state.expandedRequirementId = requirement.id;
                    render();
                    setStatus('info', `已定位规则 ${ref.kind || ''} ${ref.id}；关系面板显示它与原话/要求的连接。`);
                    state.pendingFocusTestId = `hci-relation-panel-${requirement.id}`;
                  },
                },
              },
              `${ref.kind || 'rule'} ${ref.label || ref.id} · ${RELATION_STATUS_LABEL[ref.relationStatus] || ref.relationStatus || '未知'}`,
            ),
          ),
        )
      : h('span', { class: 'hci-small hci-muted', text: '当前工作候选未匹配到规则对象。' }),
    asArray(requirement.observationRefs).length
      ? h(
          'div',
          { class: 'hci-list' },
          ...asArray(requirement.observationRefs).map((ref) =>
            h(
              'button',
              {
                type: 'button',
                class: 'hci-row hci-step-row',
                'data-testid': `hci-observation-ref-${requirement.id}-${ref.checkId || ref.scenarioId}`,
                on: {
                  click: () => {
                    state.activeView = 'trial';
                    state.pendingFocusTestId = `hci-checkpoint-${ref.checkId}`;
                    state.highlightClauseId = '';
                    render();
                    setStatus('info', `已定位实际观察 ${ref.checkId || ''}：${ref.status || 'unknown'}（失败/未知不冒充通过）。`);
                  },
                },
              },
              chip(ref.status || 'unknown', ref.status === 'passed' ? 'ok' : ref.status === 'failed' ? 'bad' : 'warn'),
              h('span', { text: ref.expected || '（期望）' }),
              h('span', { class: 'hci-small hci-muted', text: `实际：${clip(ref.actual, 120)}` }),
            ),
          ),
        )
      : null,
  );
  const decisionRefs = asArray(requirement.decisionRefs);
  const decisionBlock = decisionRefs.length
    ? h(
        'div',
        { class: 'hci-chips' },
        ...decisionRefs.map((ref) =>
          h(
            'button',
            {
              type: 'button',
              class: 'hci-chip is-warn',
              'data-testid': `hci-decision-ref-${requirement.id}-${ref.decisionId || ref.holeId}`,
              on: {
                click: () => {
                  state.pendingFocusTestId = `hci-decision-${ref.holeId}`;
                  render();
                  setStatus('info', `已定位业务决定 ${ref.title || ref.holeId}：${AXIS_VALUE_LABEL[ref.status] || ref.status || '未知'}。`);
                },
              },
            },
            `${ref.title || ref.holeId} · ${AXIS_VALUE_LABEL[ref.status] || ref.status || '未决定'}`,
          ),
        ),
      )
    : null;
  const relationPanel = focused ? renderRelationPanel(requirement) : null;
  const observationContract = observationContractFor(requirement);
  const contractStatus = requirement.observationContractStatus || (observationContract ? observationContract.status : '');
  const contractBlock = observationContract ? renderObservationContractCard(observationContract) : null;
  return h(
    'article',
    { class: 'hci-card hci-requirement', 'data-testid': `hci-requirement-${requirement.id}`, id: `hci-requirement-${requirement.id}`, tabindex: '-1' },
    h(
      'div',
      { class: 'hci-card-head' },
      h('div', { class: 'hci-title-row' }, h('h2', { class: 'hci-card-title', text: requirement.title || requirement.id }), chip(requirement.statement ? '业务要求' : '要求', 'muted'), contractStatus ? chip(`观察契约 ${CONTRACT_STATUS_LABEL[contractStatus] || contractStatus}`, contractStatus === 'passed' ? 'ok' : contractStatus === 'failed' || contractStatus === 'blocked' ? 'bad' : 'warn') : null),
      h('span', { class: 'hci-mono', text: requirement.id }),
    ),
    h(
      'div',
      { class: 'hci-card-body' },
      h('p', { class: 'hci-small hci-muted', text: requirement.statement || '' }),
      axisCards,
      h('div', { class: 'hci-title-row' }, h('strong', { class: 'hci-small', text: '解释状态' }), chip(`解释：${AXIS_VALUE_LABEL[asObject(requirement.axes).explanation] || '待核对'}`, AXIS_TONE[asObject(requirement.axes).explanation] || 'warn'), chip(`实现：${axisValueLabel('implementation', asObject(requirement.axes).implementation)}`, AXIS_TONE[asObject(requirement.axes).implementation] || 'warn')),
      contractBlock,
      sourceBlock,
      interpretationBlock,
      ruleBlock,
      decisionBlock,
      requirement.nextAction
        ? h(
            'div',
            { class: 'hci-block is-warn', 'data-testid': `hci-req-next-${requirement.id}` },
            h('strong', { text: `下一步（${requirement.nextAction.owner === 'system' ? '系统' : '你'}负责）：` }),
            h('span', { text: requirement.nextAction.label || requirement.nextAction.kind || '' }),
            requirement.nextAction.action
              ? actionButton('执行', `hci-req-next-action-${requirement.id}`, () => void dispatchActionPayload(requirement.nextAction.action, requirement.nextAction.payload))
              : actionButton('去处理', `hci-req-next-action-${requirement.id}`, () => nextActionDispatch(requirement.nextAction)),
          )
        : null,
      h(
        'div',
        { class: 'hci-actions' },
        actionButton(focused ? '收起关系面板' : '查看对应关系', `hci-relation-toggle-${requirement.id}`, () => {
          state.expandedRequirementId = focused ? '' : requirement.id;
          render();
        }),
      ),
      relationPanel,
    ),
  );
}

function locateSourceClause(ref) {
  state.highlightClauseId = ref.clauseId || state.highlightClauseId;
  state.activeView = 'spec';
  state.pendingFocusTestId = ref.clauseId ? `hci-source-clause-${ref.clauseId}` : 'hci-main';
  render();
  setStatus('info', `已定位原话：${clip(ref.text, 80)}`);
}

function obligationsByRequirement() {
  const map = new Map();
  for (const requirement of asArray(state.view && state.view.requirements)) {
    const obligationId = obligationIdOf(requirement);
    if (obligationId) map.set(requirement.id, obligationId);
  }
  return map;
}

function obligationIdOf(requirement) {
  const id = requirement && requirement.id ? String(requirement.id) : '';
  if (id.startsWith('requirement.source-obligation.')) return id.slice('requirement.'.length);
  if (id.startsWith('requirement.source.')) return id.slice('requirement.'.length);
  return '';
}

function renderRelationPanel(requirement) {
  const relations = asArray(state.view && state.view.relations).filter((relation) => {
    const from = asObject(relation.from);
    const to = asObject(relation.to);
    if (asArray(requirement.relationIds).includes(relation.id)) return true;
    return from.id === requirement.id || to.id === requirement.id || from.id === requirement.capabilityId || to.id === requirement.capabilityId;
  });
  return h(
    'div',
    { class: 'hci-subcard', 'data-testid': `hci-relation-panel-${requirement.id}`, id: `hci-relation-panel-${requirement.id}` },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: '对应关系（局部链）' }), h('span', { class: 'hci-small hci-muted', text: `${relations.length} 条` })),
    relations.length
      ? h(
          'div',
          { class: 'hci-list' },
          ...relations.map((relation) => {
            const from = asObject(relation.from);
            const to = asObject(relation.to);
            const diagnostics = asArray(relation.diagnostics);
            return h(
              'div',
              { class: `hci-row${relation.status === 'broken' || relation.status === 'missing' ? ' is-bad' : relation.status === 'checked' || relation.status === 'bound' ? ' is-ok' : ''}`, 'data-testid': `hci-relation-${relation.id}` },
              chip(RELATION_TYPE_LABEL[relation.type] || relation.type || '关系', 'muted'),
              chip(RELATION_STATUS_LABEL[relation.status] || relation.status || '未知', RELATION_STATUS_TONE[relation.status] || 'muted'),
              h('button', { type: 'button', class: 'btn ghost small', on: { click: () => locateRelationNode(from) } }, `${from.kind || '?'}：${from.label || from.id || '—'}`),
              h('span', { class: 'hci-muted', text: '→' }),
              h('button', { type: 'button', class: 'btn ghost small', on: { click: () => locateRelationNode(to) } }, `${to.kind || '?'}：${to.label || to.id || '—'}`),
              diagnostics.length
                ? h(
                    'div',
                    { class: 'hci-small' },
                    ...diagnostics.map((diagnostic) =>
                      h('div', { class: 'hci-block is-bad', 'data-testid': `hci-relation-diagnostic-${relation.id}`, text: `${diagnostic.code ? `[${diagnostic.code}] ` : ''}${diagnostic.message || ''}` }),
                    ),
                  )
                : null,
            );
          }),
        )
      : h('span', { class: 'hci-small hci-muted', text: '当前没有可显示的关系；工作候选可能缺少映射，系统任务会保留。' }),
  );
}

function locateRelationNode(node) {  const kind = node && node.kind ? String(node.kind) : '';
  const id = node && node.id ? String(node.id) : '';
  if (kind.includes('requirement') || id.startsWith('requirement.')) {
    const requirement = asArray(state.view.requirements).find((item) => item.id === id);
    if (requirement) {
      state.activeView = 'spec';
      state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
      state.pendingFocusTestId = `hci-requirement-${requirement.id}`;
      render();
      setStatus('info', `已定位到业务要求 ${requirement.title || requirement.id}。`);
      return;
    }
  }
  if (kind.includes('scenario') || id.startsWith('scenario.') || id.startsWith('sandbox.')) {
    state.activeView = 'trial';
    render();
    setStatus('info', `已切换到试用流程以查看 ${id}。`);
    return;
  }
  if (kind.includes('prototype') || id.startsWith('bind.')) {
    state.activeView = 'trial';
    state.pendingFocusTestId = 'hci-prototype';
    render();
    setStatus('info', `已定位到原型绑定 ${id}。`);
    return;
  }
  setStatus('info', `已选中关系节点 ${kind} ${id}；可在原话、要求、规则与观察之间继续定位。`);
}

function nextActionDispatch(nextAction) {
  const kind = nextAction && nextAction.kind ? String(nextAction.kind) : '';
  const targetId = nextAction && nextAction.targetId ? String(nextAction.targetId) : '';
  if (kind === 'review-interpretation') {
    state.activeView = 'handoff';
    state.pendingFocusTestId = 'hci-release-review';
    render();
    setStatus('info', '请在本期规格核对原话、验收预期和业务访问授权。');
    return;
  }
  if (kind === 'decide') {
    const decision = asArray(state.view && state.view.decisions).find((item) => item.id === targetId || item.holeId === targetId)
      || asArray(state.view && state.view.decisions).find((item) => asArray(item.relatedRequirementIds).includes(targetId));
    state.activeView = 'spec';
    state.pendingFocusTestId = decision ? `hci-decision-${decision.id}` : 'hci-decisions';
    render();
    setStatus('info', '已定位到决策面板：先“试试看”比较业务后果，再“采用此规则”。');
    return;
  }
  if (kind === 'system-fix') {
    void dispatchActionPayload({ action: 'open-relation-panel', payload: { requirementId: targetId } }, {});
    return;
  }
  if (kind === 'verify') {
    void runAdvance([]);
    return;
  }
  if (kind === 'accept') {
    state.activeView = 'handoff';
    render();
    setStatus('info', '已切换到版本与交接：先看六门槛与阻塞，再决定是否接受。');
    return;
  }
  if (kind === 'review-change') {
    focusFeedback();
    return;
  }
  state.activeView = 'spec';
  render();
  setStatus('info', `已回到业务规格视图（下一步：${nextAction && nextAction.label ? nextAction.label : kind || '待处理'}）。`);
}

/* ---------------- 业务名称映射（迭代2：预览/契约用 label 不用 id） ---------------- */

function businessLabel(kind, id) {
  const view = state.view || {};
  const key = String(id || '');
  if (kind === 'capability' || key.startsWith('capability.')) {
    const item = asArray(view.capabilities).find((entry) => entry.id === key);
    return item ? item.name || item.label || item.id : `未映射（${key || '未知能力'}）`;
  }
  if (kind === 'requirement' || key.startsWith('requirement.')) {
    const item = asArray(view.requirements).find((entry) => entry.id === key);
    return item ? item.title || item.statement || item.id : `未映射（${key || '未知要求'}）`;
  }
  if (kind === 'stage' || key.startsWith('stage.')) {
    for (const stage of asArray(asObject(view.readiness).stages)) if (stage.id === key) return stage.title || stage.id;
    const scenario = asArray(view.scenarios).find((entry) => entry.id === key);
    return scenario ? scenario.title || scenario.id : `未映射（${key || '未知阶段'}）`;
  }
  if (kind === 'decision' || key.startsWith('decision.') || key.startsWith('hole.')) {
    const decision = asArray(view.decisions).find((entry) => entry.id === key || entry.holeId === key);
    return decision ? decision.title || decision.holeId || decision.id : `未映射（${key || '未知决策'}）`;
  }
  if (kind === 'evidence' || key.startsWith('evidence.')) {
    return `证据 ${shortHash(key)}`;
  }
  if (kind === 'relation' || key.startsWith('rel.')) {
    const relation = asArray(view.relations).find((entry) => entry.id === key);
    return relation ? RELATION_TYPE_LABEL[relation.type] || relation.type || key : `未映射（${key || '未知关系'}）`;
  }
  return key || '未映射';
}

function businessLabelChips(kind, ids, testid = '') {
  const list = asArray(ids);
  if (!list.length) return h('span', { class: 'hci-small hci-muted', text: '无' });
  return h(
    'span',
    { class: 'hci-chips', ...(testid ? { 'data-testid': testid } : {}) },
    ...list.map((id) => {
      const label = businessLabel(kind, id);
      const unmapped = label.startsWith('未映射');
      return h('span', { class: `hci-chip ${unmapped ? 'is-warn' : 'is-muted'}`, title: String(id), text: unmapped ? label : label });
    }),
  );
}

function unmappedAffectedIds(preview) {
  const affected = asObject(preview && preview.affected);
  const ids = [
    ...asArray(affected.capabilityIds).map((id) => ['capability', id]),
    ...asArray(affected.requirementIds).map((id) => ['requirement', id]),
    ...asArray(affected.stageIds).map((id) => ['stage', id]),
    ...asArray(affected.decisionIds).map((id) => ['decision', id]),
  ];
  return ids.filter(([kind, id]) => businessLabel(kind, id).startsWith('未映射'));
}

/* ---------------- 观察契约（迭代2 批次 A/C） ---------------- */

const CONTRACT_STATUS_LABEL = { passed: '通过', failed: '未通过', blocked: '阻塞', unchecked: '未检查' };
const CHECK_STATUS_TONE = { passed: 'ok', failed: 'bad', blocked: 'bad', unchecked: 'warn', skipped: 'muted' };
const CHECK_KIND_LABEL = {
  'structure': '结构/绑定',
  'dataflow': '数据流',
  'identity': '订单身份',
  'fact': '保存事实',
  'cardinality': '行数/基数',
  'audience': '角色受众',
  'time': '时间语义',
};

function renderObservationContractsSection() {
  const contracts = allObservationContracts();
  if (!contracts.length) return null;
  const ordered = [...contracts].sort((a, b) => (a.status === 'passed' ? 1 : 0) - (b.status === 'passed' ? 1 : 0));
  const failed = contracts.filter((contract) => contract.status !== 'passed');
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-observation-contracts' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: `观察契约（${contracts.length - failed.length}/${contracts.length} 通过）` }), failed.length ? chip(`${failed.length} 个未通过`, 'bad') : chip('全部通过', 'ok')),
    h(
      'div',
      { class: 'hci-card-body' },
      h('p', { class: 'hci-small hci-muted', text: '独立业务观察契约：身份/基数/事实与时间/写入/读取/冻结案例；接受门槛由服务端用同一契约重算，UI 只展示结论。' }),
      failed.length ? h('div', { class: 'hci-small hci-muted', text: `未通过契约必须先通过或修复：${failed.map((contract) => contract.requirementId ? businessLabel('requirement', contract.requirementId) : contract.id).join('；')}` }) : null,
      h('div', { class: 'hci-list' }, ...ordered.map((contract) => renderObservationContractCard(contract))),
    ),
  );
}

function allObservationContracts() {
  return asArray(state.view && state.view.observationContracts);
}

function observationContractFor(requirement) {
  const view = state.view;
  if (!view || !requirement) return null;
  const contractId = requirement.observationContractId || (requirement.id ? `contract.${requirement.id}` : '');
  const contracts = allObservationContracts();
  return contracts.find((contract) => contract.id === contractId || (contract.requirementId && contract.requirementId === requirement.id)) || null;
}

function contractChecks(contract) {
  return asArray(contract && contract.checks);
}

function renderObservationContractCard(contract, options = {}) {
  const safe = asObject(contract);
  const status = safe.status || 'unchecked';
  const checks = contractChecks(safe);
  const blockers = asArray(safe.blockers);
  const failedChecks = checks.filter((check) => check.status === 'failed' || check.status === 'blocked');
  const orderedChecks = [...failedChecks, ...checks.filter((check) => !failedChecks.includes(check))];
  return h(
    'div',
    { class: 'hci-subcard hci-contract', tabindex: '-1', 'data-testid': `hci-observation-contract-${safe.id || 'unknown'}` },
    h(
      'div',
      { class: 'hci-panel-head' },
      h('div', { class: 'hci-title-row' }, h('strong', { class: 'hci-small', text: `观察契约：${safe.object && safe.object.label ? safe.object.label : (safe.requirementId ? businessLabel('requirement', safe.requirementId) : '业务观察')}` }), h('span', { class: `hci-chip is-${status === 'passed' ? 'ok' : status === 'failed' || status === 'blocked' ? 'bad' : 'warn'}`, 'data-testid': `hci-contract-status-${safe.id || 'unknown'}`, text: CONTRACT_STATUS_LABEL[status] || status })),
      h('span', { class: 'hci-small hci-muted', text: `${checks.filter((check) => check.status === 'passed').length}/${checks.length} 项检查通过` }),
    ),
    h('div', { class: 'hci-small hci-muted', text: `对象：${safe.object && safe.object.label ? safe.object.label : '未映射'} · 身份：${asObject(safe.object && safe.object.identity).role || '未映射'} · 事实：${asObject(safe.object && safe.object.fact).label || '未映射'} · 基数：每对象 ${asObject(safe.object && safe.object.cardinality).rowsPerObject === undefined ? '?' : safe.object.cardinality.rowsPerObject} 行` }),
    h(
      'div',
      { class: 'hci-list' },
      ...orderedChecks.map((check) =>
        h(
          'div',
          { class: 'hci-row', 'data-testid': `hci-contract-check-${safe.id || 'unknown'}-${check.id || check.kind || 'check'}` },
          chip(CHECK_KIND_LABEL[check.kind] || check.kind || '检查', 'muted'),
          chip(CONTRACT_STATUS_LABEL[check.status] || check.status || '未检查', CHECK_STATUS_TONE[check.status] || 'muted'),
          h('span', { class: 'hci-small hci-muted', text: check.expected ? `期望：${clip(check.expected, 160)}` : '' }),
          h('span', { class: 'hci-small', text: check.actual !== undefined && check.actual !== null ? `实际：${clip(oneLine(typeof check.actual === 'string' ? check.actual : JSON.stringify(check.actual)), 180)}` : '' }),
          asArray(check.diagnostics).length
            ? h(
                'div',
                { class: 'hci-small', 'data-testid': `hci-contract-diagnostic-${safe.id || 'unknown'}-${check.id || 'check'}` },
                ...asArray(check.diagnostics).map((diagnostic) => h('div', { class: 'hci-block is-bad', text: `${diagnostic.code ? `[${diagnostic.code}] ` : ''}${diagnostic.message || ''}` })),
              )
            : null,
        ),
      ),
    ),
    blockers.length
      ? h(
          'div',
          { class: 'hci-block is-bad', 'data-testid': `hci-contract-blockers-${safe.id || 'unknown'}` },
          h('strong', { class: 'hci-small', text: '契约阻塞（接受前必须解决）' }),
          ...blockers.map((blocker) => h('div', { class: 'hci-small', text: `〔${blocker.code || 'BLOCKED'}〕${blocker.message || ''}` })),
        )
      : null,
    h(
      'div',
      { class: 'hci-actions' },
      actionButton('查看对应关系', `hci-contract-relations-${safe.id || 'unknown'}`, () => {
        const requirement = asArray(state.view && state.view.requirements).find((item) => item.id === safe.requirementId);
        if (requirement) {
          state.activeView = 'spec';
          state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
          state.expandedRequirementId = requirement.id;
          state.pendingFocusTestId = `hci-relation-panel-${requirement.id}`;
        }
        render();
        setStatus('info', '已打开该观察契约对应的要求关系面板；技术 JSON 在“版本与交接”的工程详情中。');
      }),
      options.showRaw === false ? null : details('查看契约 JSON（工程详情）', preJson(safe)),
    ),
  );
}

/* ---------------- 订单表 + 因果链（迭代2 批次 C） ---------------- */

function orderTableModel() {
  const view = state.view || {};
  const session = state.prototype.session;
  if (session && session.query && asArray(session.query.rows).length) {
    return { columns: asArray(session.query.columns), rows: asArray(session.query.rows), contract: orderTableContract(), source: 'session-query' };
  }
  if (Array.isArray(view.orderTable) && view.orderTable.length) {
    const first = asObject(view.orderTable[0]);
    return { columns: Array.isArray(asObject(first).columns) ? first.columns : null, rows: view.orderTable, contract: null };
  }
  const contracts = allObservationContracts();
  const contract = contracts.find((item) => item && item.status !== 'blocked' && contractChecks(item).some((check) => asObject(check.actual).rows)) || contracts.find((item) => contractChecks(item).some((check) => asObject(check.actual).rows)) || contracts[0] || null;
  if (!contract) return { columns: null, rows: [], contract: null };
  const checks = contractChecks(contract);
  const rowCheck = checks.find((check) => Array.isArray(asObject(check.actual).rows) && asObject(check.actual).rows.length) || null;
  const rows = rowCheck ? asArray(asObject(rowCheck.actual).rows) : [];
  if (!rows.length) {
    // 冻结案例的真实执行结果分散在 identity/fact 检查中；把它们组合成订单表，避免默认空白。
    const identityCheck = checks.find((check) => check.id === 'identity.distinct' && Array.isArray(asObject(check.actual).identityValues));
    const factCheck = checks.find((check) => check.id === 'fact.saved' && Array.isArray(asObject(check.actual).markers));
    const identityValues = asArray(asObject(identityCheck?.actual).identityValues);
    const markers = asArray(asObject(factCheck?.actual).markers);
    if (identityValues.length && identityValues.length === markers.length) {
      const identityKey = asObject(asObject(contract.object).identity).recordFieldId || 'orderSeq';
      const factKey = asObject(asObject(contract.object).fact).recordFieldId || 'marker';
      const quantities = asArray(asObject(contract.frozenCase).operations).map((operation) => {
        const input = asObject(asObject(operation).input);
        return Object.values(input)[0];
      });
      const contractRows = identityValues.map((identity, index) => ({
        [identityKey]: identity,
        quantity: quantities[index],
        [factKey]: markers[index],
      }));
      return {columns: [identityKey, 'quantity', factKey], rows: contractRows, contract, source: 'contract-actual'};
    }
  }
  return { columns: rowCheck ? asArray(asObject(rowCheck.actual).columns) : null, rows, contract, source: 'contract' };
}

function orderTableContract() {
  const contracts = allObservationContracts();
  return contracts.find((item) => item.status !== 'passed') || contracts[0] || null;
}

function orderIdentityKeys(contract, rows) {
  const object = asObject(contract && contract.object);
  const identity = asObject(object.identity);
  const keys = [];
  if (identity.recordFieldId) keys.push(identity.recordFieldId);
  for (const candidate of ['orderSeq', 'orderId', 'id', 'identity', 'orderNo']) if (!keys.includes(candidate)) keys.push(candidate);
  const row = asObject(asArray(rows)[0]);
  return { configured: identity.recordFieldId || null, key: keys.find((key) => Object.prototype.hasOwnProperty.call(row, key)) || null };
}

function orderFactKey(contract, rows) {
  const fact = asObject(asObject(contract && contract.object).fact);
  const candidates = [fact.recordFieldId, 'marker', 'oversold', 'flag'].filter(Boolean);
  const row = asObject(asArray(rows)[0]);
  return candidates.find((key) => Object.prototype.hasOwnProperty.call(row, key)) || null;
}

function orderQuantityKey(rows) {
  const row = asObject(asArray(rows)[0]);
  return ['quantity', 'requestedQuantity', 'qty'].find((key) => Object.prototype.hasOwnProperty.call(row, key)) || null;
}

function orderRemainingKey(rows) {
  const row = asObject(asArray(rows)[0]);
  return ['remaining', 'remainingQuantity', 'backlog', 'unfulfilled'].find((key) => Object.prototype.hasOwnProperty.call(row, key)) || null;
}

function renderOrderTable() {
  const model = orderTableModel();
  if (!model.rows.length) {
    return h(
      'section',
      { class: 'hci-card', 'data-testid': 'hci-order-table' },
      h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '订单表（实际行）' }), chip('尚无实际行', 'warn')),
      h(
        'div',
        { class: 'hci-card-body' },
        h('p', { class: 'hci-small hci-muted', text: '当前观察契约没有返回实际订单行：可能尚未执行冻结案例，或列表读取仍缺身份/保存标记。缺失环节显示在因果链中；工程详情保留原始诊断。' }),
        model.contract ? h('div', { class: 'hci-actions' }, actionButton('查看缺失环节因果链', 'hci-causal-chain-toggle', () => {
          state.selectedOrderRow = 0;
          state.selectedOrderRequirementId = model.contract.requirementId || '';
          state.pendingFocusTestId = 'hci-causal-chain';
          render();
        })) : null,
      ),
    );
  }
  const index = orderIdentityKeys(model.contract, model.rows);
  const factKey = orderFactKey(model.contract, model.rows);
  const quantityKey = orderQuantityKey(model.rows);
  const remainingKey = orderRemainingKey(model.rows);
  const headers = ['订单身份', '数量', '保存标记', '待发'];
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-order-table' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '订单表（实际行）' }), h('span', { class: 'hci-chips' }, chip(`契约 ${CONTRACT_STATUS_LABEL[asObject(model.contract).status] || '未检查'}`, asObject(model.contract).status === 'passed' ? 'ok' : 'warn'), chip(`行数 ${model.rows.length}`, 'muted'))),
    h(
      'div',
      { class: 'hci-card-body' },
      h('div', { class: 'hci-table-wrap' },
        h(
          'table',
          { class: 'hci-table' },
          h('thead', {}, h('tr', {}, ...headers.map((label) => h('th', { text: label })))),
          h(
            'tbody',
            {},
            ...model.rows.map((row, rowIndex) => {
              const safeRow = asObject(row);
              const selected = state.selectedOrderRow === rowIndex;
              return h(
                'tr',
                {
                  class: selected ? 'is-selected' : '',
                  'data-testid': `hci-order-row-${rowIndex}`,
                  tabindex: '0',
                  on: {
                    click: () => selectOrderRow(rowIndex, model.contract),
                    keydown: (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        selectOrderRow(rowIndex, model.contract);
                      }
                    },
                  },
                },
                h('td', {}, orderCellButton(`hci-order-cell-${rowIndex}-identity`, safeRow, index.key, '订单身份', () => selectOrderRow(rowIndex, model.contract))),
                h('td', {}, orderCellButton(`hci-order-cell-${rowIndex}-quantity`, safeRow, quantityKey, '数量', () => selectOrderRow(rowIndex, model.contract))),
                h('td', {}, orderCellButton(`hci-order-cell-${rowIndex}-marker`, safeRow, factKey, '保存标记', () => selectOrderCell(rowIndex, model.contract, 'fact'))),
                h('td', {}, orderCellButton(`hci-order-cell-${rowIndex}-remaining`, safeRow, remainingKey, '待发', () => selectOrderCell(rowIndex, model.contract, 'observation'))),
              );
            }),
          ),
        ),
      ),
      h('p', { class: 'hci-small hci-muted', text: '点击行/单元格可反查对应要求、规则与观察；世界状态只来自本次会话执行结果，不伪造。' }),
      h('div', { class: 'hci-actions' }, actionButton(state.selectedOrderRow === null ? '查看因果链' : '收起因果链', 'hci-causal-chain-toggle', () => {
        state.selectedOrderRow = state.selectedOrderRow === null ? 0 : null;
        state.pendingFocusTestId = 'hci-causal-chain';
        render();
      })),
    ),
  );
}

function orderCellButton(testid, row, key, fallbackLabel, onClick) {
  const value = key && Object.prototype.hasOwnProperty.call(row, key) ? row[key] : undefined;
  return h(
    'button',
    { type: 'button', class: 'hci-cell-button', 'data-testid': testid, on: { click: (event) => { event.stopPropagation(); onClick(); } } },
    value === undefined ? (key ? '缺失' : '—') : typeof value === 'boolean' ? (value ? '是' : '否') : String(value),
    h('span', { class: 'hci-cell-hint', text: ` ${fallbackLabel}` }),
  );
}

function selectOrderRow(rowIndex, contract) {
  state.selectedOrderRow = rowIndex;
  state.selectedOrderRequirementId = contract && contract.requirementId ? contract.requirementId : '';
  const requirement = contract ? asArray(state.view.requirements).find((item) => item.id === contract.requirementId) : null;
  if (requirement) {
    state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
    state.expandedRequirementId = requirement.id;
    state.pendingFocusTestId = `hci-observation-contract-${contract.id}`;
  } else {
    state.pendingFocusTestId = 'hci-causal-chain';
  }
  render();
  setStatus('info', `已选中第 ${rowIndex + 1} 行订单：右侧因果链显示原话→订单事实→写入与保存→列表读取→实际行的缺口与依据。`);
}

function selectOrderCell(rowIndex, contract, kind) {
  state.selectedOrderRow = rowIndex;
  state.selectedOrderRequirementId = contract && contract.requirementId ? contract.requirementId : '';
  const requirement = contract ? asArray(state.view.requirements).find((item) => item.id === contract.requirementId) : null;
  if (requirement) {
    state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
    state.expandedRequirementId = requirement.id;
    state.pendingFocusTestId = `hci-requirement-${requirement.id}`;
  }
  render();
  setStatus('info', kind === 'fact' ? '已定位到保存标记对应要求：核对写入动作与读取列是否绑定同一记录的事实。' : '已定位到待发/列表读取对应的观察要求：查看实际行是否缺少身份或标记。');
}

function causalNodes(contract) {
  const safe = asObject(contract);
  const object = asObject(safe.object);
  const checks = contractChecks(safe);
  const checkByKind = (kind, idPrefix) => checks.find((check) => check.kind === kind || String(check.id || '').startsWith(idPrefix)) || null;
  const statusOf = (check) => (check ? check.status : 'unchecked');
  const write = asObject(object.write);
  const read = asObject(object.read);
  const identity = asObject(object.identity);
  const fact = asObject(object.fact);
  const actualRows = checks.map((check) => asObject(check.actual)).find((actual) => Array.isArray(actual.rows) && actual.rows.length) || null;
  const rowText = actualRows ? `实际行 ${actualRows.rows.length} 条：${asArray(actualRows.rows).slice(0, 2).map((row) => oneLine(JSON.stringify(row))).join('；')}` : '没有实际行结果';
  return [
    { key: 'source', label: '原话', status: statusOf(checkByKind(null, 'structure')) === 'passed' ? 'passed' : 'unchecked', text: safe.requirementId ? `要求「${businessLabel('requirement', safe.requirementId)}」来自用户原话与有效政策。` : '缺少来源要求映射。' },
    { key: 'fact', label: '订单事实', status: identity.recordFieldId && fact.recordFieldId ? 'passed' : 'failed', text: `对象「${object.label || '未映射'}」的身份 ${identity.recordFieldId || '缺失'}、保存事实 ${fact.recordFieldId || '缺失'}。` },
    { key: 'write', label: '写入与保存', status: statusOf(checkByKind('dataflow', 'dataflow')), text: write.actionId ? `写入动作 ${write.actionId}：${write.trigger || ''}；记录 ${write.recordFieldId || '缺失'}，身份表达式 ${write.identityExprPresent ? '有' : '缺失'}，事实表达式 ${write.factExprPresent ? '有' : '缺失'}。` : '缺少写入动作绑定。' },
    { key: 'read', label: '列表读取', status: statusOf(checkByKind('dataflow', 'dataflow')) === 'passed' ? 'passed' : 'unchecked', text: read.queryId ? `查询 ${read.queryId} 列：${asArray(read.columns).join('、') || '未声明'}；受众 ${asArray(read.audienceRoles).join('、') || '未声明'}。` : '缺少列表读取查询绑定。' },
    { key: 'row', label: '实际行', status: statusOf(checkByKind('identity', 'identity.distinct')) === 'passed' && statusOf(checkByKind('fact', 'fact.saved')) === 'passed' ? 'passed' : 'failed', text: rowText },
  ];
}

function missingCausalText(node) {
  if (node.key === 'row') return '列表行缺少每笔订单的身份/保存标记（或尚未返回实际行）。';
  if (node.key === 'write') return '写入与保存没有绑定同一记录元素：保存动作可能只写聚合状态。';
  if (node.key === 'read') return '列表读取没有投影同一记录的身份与保存标记。';
  if (node.key === 'fact') return '订单记录元素缺少可识别的身份或事实字段。';
  return node.text;
}

function renderCausalChain() {
  const contracts = allObservationContracts();
  const selectedContract = contracts.find((contract) => contract.requirementId && contract.requirementId === (state.selectedOrderRequirementId || '')) || contracts[0] || null;
  if (!selectedContract) return null;
  const nodes = causalNodes(selectedContract);
  const missing = nodes.filter((node) => node.status !== 'passed');
  const ordered = [...missing, ...nodes.filter((node) => node.status === 'passed')];
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-causal-chain', id: 'hci-causal-chain' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '因果链：原话 → 订单事实 → 写入与保存 → 列表读取 → 实际行' }), chip(missing.length ? `${missing.length} 个环节缺失` : '全部环节已连接', missing.length ? 'bad' : 'ok')),
    h(
      'div',
      { class: 'hci-card-body' },
      h('p', { class: 'hci-small hci-muted', text: '缺失环节优先显示；点击可定位到对应要求/契约。技术关系边与原始 JSON 收在“版本与交接”的工程详情中。' }),
      h(
        'div',
        { class: 'hci-causal-nodes' },
        ...ordered.map((node, index) =>
          h(
            'div',
            { class: `hci-causal-node is-${node.status === 'passed' ? 'ok' : node.status === 'failed' || node.status === 'blocked' ? 'bad' : 'warn'}`, 'data-testid': `hci-causal-node-${node.key}` },
            h('span', { class: 'hci-causal-index', text: String(index + 1) }),
            h('div', { class: 'hci-causal-body' }, h('strong', { class: 'hci-small', text: node.label }), h('div', { class: 'hci-small', text: node.status === 'passed' ? node.text : missingCausalText(node) })),
            chip(node.status === 'passed' ? '已连接' : node.status === 'unchecked' ? '未检查' : '缺失', node.status === 'passed' ? 'ok' : node.status === 'unchecked' ? 'warn' : 'bad'),
          ),
        ),
      ),
      h('div', { class: 'hci-actions' }, ...(asArray(nodes).length ? [actionButton('查看契约与诊断', 'hci-causal-contract', () => {
        const requirement = asArray(state.view.requirements).find((item) => item.id === selectedContract.requirementId);
        if (requirement) {
          state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
          state.expandedRequirementId = requirement.id;
          state.pendingFocusTestId = `hci-observation-contract-${selectedContract.id}`;
          state.activeView = 'spec';
        }
        render();
      })] : [])),
    ),
  );
}

/* ---------------- 业务规格：解释与审阅动作 ---------------- */

async function postSpaceAction(action, body = {}) {
  if (state.busy) return null;
  const focusTestId = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.testid || '' : '';
  state.busy = true;
  state.lastError = null;
  const payload = { action, ...asObject(body) };
  if (payload.expectedRevision === undefined && state.view && state.view.space && Number.isInteger(state.view.space.revision)) payload.expectedRevision = state.view.space.revision;
  render();
  try {
    const response = await apiJson(spaceApi(state.projectId), { method: 'POST', body: payload, timeoutMs: 240000 });
    state.lastError = null;
    return response;
  } catch (error) {
    state.lastError = { code: error.code, message: error.message, blockers: error.blockers, diagnostics: error.diagnostics, status: error.status };
    setStatus('error', describeError(error), error.code);
    return null;
  } finally {
    state.busy = false;
    render();
    if (focusTestId && findByTestid(focusTestId)) {
      try {
        findByTestid(focusTestId).focus({ preventScroll: true });
      } catch {
        /* 忽略 */
      }
    }
  }
}

async function confirmInterpretation(requirement) {
  const obligationId = obligationIdOf(requirement);
  if (!obligationId) {
    setStatus('warn', '该要求没有可审阅的来源义务（可能来自旧空间）；解释确认不适用。', 'NO_OBLIGATION');
    render();
    return;
  }
  const response = await postSpaceAction('review-source', { obligationId, decision: 'confirmed', note: '用户在工作台确认解释（仅确认来源解释）' });
  if (response) {
    setStatus('ok', '已确认该解释。注意：这只确认“系统理解正确”，不会解除实现验证或系统修复任务。');
    await loadWorkbench({ silent: true });
  }
}

async function saveInterpretation(requirement) {
  const obligationId = obligationIdOf(requirement);
  const text = String(state.interpretationEdit.get(requirement.id) || '').trim();
  if (!obligationId) {
    setStatus('warn', '该要求没有可修改的来源义务。', 'NO_OBLIGATION');
    render();
    return;
  }
  if (!text) {
    setStatus('warn', '请先填写修正后的解释文本。', 'INTERPRETATION_EMPTY');
    render();
    return;
  }
  const response = await postSpaceAction('update-interpretation', { obligationId, text, note: '用户在要求卡中修正系统解释' });
  if (response) {
    state.interpretationEdit.delete(requirement.id);
    setStatus('ok', '解释已修改并回到“待核对”；相关工作版本 hash 已变化。');
    await loadWorkbench({ silent: true });
  }
}

/* ---------------- 任务与决策 ---------------- */

function renderTasksPanel() {
  const tasks = currentTasks().slice().sort((a, b) => (a.order === undefined ? 99 : a.order) - (b.order === undefined ? 99 : b.order));
  const others = otherCapabilityTasks();
  const primary = primaryTask();
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-tasks' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '任务' }), h('span', { class: 'hci-small hci-muted', text: `${tasks.length} 项当前能力的任务` })),
    h(
      'div',
      { class: 'hci-card-body' },
      tasks.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...tasks.map((task) => renderTaskRow(task, primary && task.id === primary.id)),
          )
        : h('span', { class: 'hci-small hci-muted', text: '当前能力没有到期任务。' }),
      others.length
        ? details(
            `其他能力任务 ${others.length} 项（展开查看，不干扰当前能力）`,
            h(
              'div',
              { class: 'hci-list', 'data-testid': 'hci-other-tasks' },
              ...others.map((task) => renderTaskRow(task, false)),
            ),
          )
        : null,
    ),
  );
}

function renderTaskRow(task, isPrimary) {
  const actions = asArray(task.actions);
  return h(
    'div',
    { class: `hci-task${isPrimary ? ' is-primary' : ''}`, tabindex: '-1', 'data-testid': `hci-task-${task.id}` },
    h('div', { class: 'hci-panel-head' }, h('span', { class: 'hci-task-title', text: task.title || TASK_KIND_LABEL[task.kind] || task.kind }), h('span', { class: 'hci-chips' }, isPrimary ? h('span', { class: 'hci-chip is-info', 'data-testid': 'hci-task-primary', text: '主要任务' }) : null, chip(task.owner === 'system' ? '系统' : '你', task.owner === 'system' ? 'muted' : 'warn'))),
    task.reason ? h('div', { class: 'hci-small hci-muted', text: task.reason }) : null,
    h(
      'div',
      { class: 'hci-actions' },
      ...(task.owner === 'system' && !actions.length
        ? [actionButton('让系统继续检查/验证', `hci-system-advance-${task.id}`, () => void dispatchActionPayload({ action: 'advance', payload: {} }, task), { primary: isPrimary })]
        : actions.map((action, index) => {
            if (task.owner === 'system') {
              return actionButton(action.label || '让系统继续', `hci-system-advance-${task.id}`, () => void dispatchActionPayload(action, task), { disabled: !action });
            }
            const testid = index === 0 ? `hci-task-action-${task.id}` : `hci-task-action-${task.id}-${index}`;
            return actionButton(action.label || '处理', testid, () => void dispatchActionPayload(action, task), { primary: isPrimary });
          })),
    ),
    task.blockedBy && asArray(task.blockedBy).length ? h('div', { class: 'hci-small hci-muted', text: `依赖：${asArray(task.blockedBy).join('、')}` }) : null,
  );
}

async function dispatchActionPayload(action, task) {
  const payload = asObject(action && action.payload);
  const name = (action && action.action) || '';
  if (name === 'advance') {
    const stageIds = asArray(payload.stageIds).length ? payload.stageIds : task && task.target && task.target.kind === 'stage' ? [task.target.id] : [];
    await runAdvance(stageIds);
    return;
  }
  if (name === 'accept-baseline') {
    acceptBaseline();
    return;
  }
  if (name === 'review-source') {
    const targetId = payload.requirementId || task?.requirementId || task?.target?.id;
    nextActionDispatch({kind: 'review-interpretation', targetId});
    return;
  }
  if (name === 'open-relation-panel') {
    const relationId = payload.relationId || (task && task.target && task.target.id) || '';
    const relation = asArray(state.view && state.view.relations).find((item) => item.id === relationId);
    let requirement = null;
    if (relation) {
      const from = asObject(relation.from);
      const to = asObject(relation.to);
      requirement = asArray(state.view.requirements).find((item) => item.id === from.id || item.id === to.id || asArray(item.relationIds).includes(relationId));
    }
    if (!requirement) requirement = asArray(state.view.requirements).find((item) => asArray(item.relationIds).includes(relationId));
    if (requirement) {
      state.activeView = 'spec';
      state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
      state.expandedRequirementId = requirement.id;
      state.pendingFocusTestId = `hci-relation-panel-${requirement.id}`;
      render();
      setStatus('info', '已打开关系面板：这是系统修复预览（第一版不自动改模型）；断链诊断与后续任务保留。');
    } else {
      state.activeView = 'spec';
      render();
      setStatus('info', `已定位关系 ${relationId || '（未提供）'}；若未显示，可在要求卡的“查看对应关系”中展开。`);
    }
    return;
  }
  if (name === 'update-interpretation') {
    const requirement = asArray(state.view && state.view.requirements).find((item) => item.id === payload.requirementId || item.id === task.requirementId);
    if (requirement) {
      state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
      state.pendingFocusTestId = `hci-req-interpretation-${requirement.id}`;
      state.activeView = 'spec';
      render();
      setStatus('info', '已定位到解释卡，请修改后保存。');
    }
    return;
  }
  if (name === 'repair-readback') {
    const requirementId = payload.requirementId || (task && (task.requirementId || (task.target && task.target.kind === 'requirement' ? task.target.id : ''))) || '';
    await loadRepairPreview(requirementId);
    return;
  }
  if (name === 'verify-observation') {
    state.activeView = 'trial';
    state.pendingFocusTestId = 'hci-sandbox-A';
    render();
    setStatus('info', '已定位到沙盒 A：观察契约已绑定但执行语义仍有差异，请核对冻结案例的实际行与诊断。');
    return;
  }
  if (name === 'view-fix') {
    const requirement = asArray(state.view && state.view.requirements).find((item) => item.id === payload.requirementId || item.id === task.requirementId);
    if (requirement) {
      state.expandedRequirementId = requirement.id;
      state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
      state.activeView = 'spec';
      state.pendingFocusTestId = `hci-relation-panel-${requirement.id}`;
      render();
      setStatus('info', '已打开关系面板：断链由系统修复，第一版不自动改模型；请查看诊断与任务。');
    }
    return;
  }
  if (name === 'open-decision') {
    const holeId = payload.holeId || payload.decisionId || (task && task.target && task.target.kind === 'hole' ? task.target.id : '');
    let decision = asArray(state.view && state.view.decisions).find((item) => item.holeId === holeId || item.id === holeId);
    if (!decision) {
      const requirement = asArray(state.view && state.view.requirements).find((item) => item.id === (payload.requirementId || (task && task.requirementId)));
      const decisionRef = requirement ? asArray(requirement.decisionRefs)[0] : null;
      if (decisionRef) decision = asArray(state.view.decisions).find((item) => item.holeId === decisionRef.holeId || item.id === decisionRef.decisionId);
    }
    state.activeView = 'spec';
    state.pendingFocusTestId = decision ? `hci-decision-${decision.id}` : 'hci-decisions';
    render();
    setStatus('info', '已定位到决策面板：先“试试看”比较业务后果，再“采用此规则”。');
    return;
  }
  if (name === 'review-change') {
    focusFeedback();
    return;
  }
  if (name === 'open-engineering') {
    window.open(`/ui/space/index.html?project=${encodeURIComponent(state.projectId)}`, '_blank', 'noopener');
    return;
  }
  setStatus('warn', `未知任务动作：${name || '（空）'}；请使用工程视图处理。`, 'TASK_ACTION_UNKNOWN');
  render();
}

async function runAdvance(stageIds) {
  const response = await postSpaceAction('advance', { stageIds: asArray(stageIds) });
  if (response) {
    const steps = asArray(asObject(response.result).steps);
    setStatus('ok', `系统已推进 ${steps.length} 步${steps.some((step) => step.ok === false) ? '（存在未完成步骤，详见工程视图与轨迹）' : '。'}`);
    await loadWorkbench({ silent: true });
  }
}

function primaryDispatch() {
  const task = primaryTask();
  if (!task) return;
  if (task.kind === 'review-interpretation') {
    nextActionDispatch({kind: task.kind, targetId: task.requirementId || task.target?.id});
    return;
  }
  const action = asArray(task.actions)[0];
  if (action) void dispatchActionPayload(action, task);
  else void dispatchActionPayload({ action: task.kind === 'accept' ? 'accept-baseline' : task.kind === 'verify' ? 'advance' : 'open-decision', payload: {} }, task);
}

function renderDecisionsPanel() {
  const decisions = currentDecisions();
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-decisions' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '业务决定' }), h('span', { class: 'hci-small hci-muted', text: `${decisions.length} 项` })),
    h(
      'div',
      { class: 'hci-card-body' },
      asArray(state.lastAppliedDecision).length ? null : null,
      decisions.length ? h('div', { class: 'hci-list' }, ...decisions.map((decision) => renderDecisionCard(decision))) : h('span', { class: 'hci-small hci-muted', text: '当前能力没有业务决定异常。' }),
    ),
  );
}

function renderDecisionCard(decision) {
  const current = asObject(decision.current);
  const hasCurrent = Boolean(current && current.value !== undefined);
  const selected = state.trialChoice.get(decision.id) || (hasCurrent ? current.value : (asArray(decision.options)[0] || {}).value);
  const scopeSelection = state.trialChoice.get(`${decision.id}::scope`) || 'all';
  const scopeOptions = asArray(decision.scopeOptions);
  const selectedScope = scopeOptions.find((option) => option.value === scopeSelection) || asObject(scopeOptions[0]);
  const trial = state.trialChoice.get(`${decision.id}::trial`) === true;
  const applied = state.lastAppliedDecision && state.lastAppliedDecision.holeId === decision.holeId ? state.lastAppliedDecision : null;
  const options = asArray(decision.options);
  const selectedOption = options.find((option) => option.value === selected) || asObject(options[0]);
  return h(
    'div',
    { class: `hci-decision${hasCurrent ? '' : ' is-active'}`, 'data-testid': `hci-decision-${decision.id}`, id: `hci-decision-${decision.id}` },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: decision.title || decision.holeId || decision.id }), chip(AXIS_VALUE_LABEL[decision.status] || decision.status || '未决定', AXIS_TONE[decision.status] || 'warn')),
    decision.question ? h('div', { class: 'hci-small hci-muted', text: decision.question }) : null,
    hasCurrent ? h('div', { class: 'hci-block is-ok', text: `当前已采用：${current.label || formatValue(current.value)}${current.scope ? `（范围：${current.scope}）` : ''}` }) : null,
    h(
      'div',
      { class: 'hci-list', style: { display: 'grid', gap: '4px' } },
      ...options.map((option) =>
        h(
          'button',
          {
            type: 'button',
            class: `hci-option${option.value === selected ? ' is-selected' : ''}${trial && option.value === selected ? ' is-trial' : ''}`,
            'data-testid': `hci-option-${decision.id}-${option.value}`,
            'aria-pressed': option.value === selected ? 'true' : 'false',
            on: {
              click: () => {
                state.trialChoice.set(decision.id, option.value);
                render();
              },
            },
          },
          h('span', { class: 'hci-option-label', text: option.label || formatValue(option.value) }),
          h('span', { class: 'hci-option-consequence', text: option.consequence || '' }),
        ),
      ),
    ),
    scopeOptions.length
      ? h(
          'label',
          { class: 'hci-field' },
          h('span', { text: '适用范围' }),
          h(
            'select',
            {
              class: 'hci-select',
              'data-testid': `hci-scope-${decision.id}`,
              'aria-label': `${decision.title || decision.id} 的适用范围`,
              on: {
                change: (event) => {
                  state.trialChoice.set(`${decision.id}::scope`, event.target.value);
                  render();
                },
              },
            },
            ...scopeOptions.map((option) => h('option', { value: option.value, selected: option.value === scopeSelection, text: option.supported === false ? `${option.label}（暂不支持）` : option.label })),
          ),
        )
      : null,
    selectedScope && selectedScope.supported === false
      ? h('div', { class: 'hci-block is-warn', 'data-testid': `hci-scope-unsupported-${decision.id}`, text: `“${selectedScope.label}”暂不支持：${selectedScope.unsupportedReason || '当前规格未建模新旧订单双政策；需要结构修订任务。'}` })
      : null,
    trial
      ? h(
          'div',
          { class: 'hci-subcard', 'data-testid': `hci-trial-preview-${decision.id}` },
          h('strong', { class: 'hci-small', text: '试试看（仅预览，不写决策）' }),
          h('div', { class: 'hci-small', text: `${selectedOption.label || formatValue(selectedOption.value)}：${selectedOption.consequence || ''}` }),
          h('div', { class: 'hci-small hci-muted', text: '试用只改变本地预览；它不会形成业务决定。到“试用流程”查看共享轨迹与沙盒结果。' }),
        )
      : null,
    h(
      'div',
      { class: 'hci-actions' },
      actionButton(trial ? '结束试看' : '试试看', `hci-try-${decision.id}`, () => {
        state.trialChoice.set(`${decision.id}::trial`, !trial);
        render();
        setStatus('info', trial ? '已结束试看；试用没有写决策。' : '正在试看所选分支：只预览业务后果，不写决策。');
      }),
      actionButton(
        hasCurrent ? '应用这次修改' : '采用此规则',
        `hci-adopt-${decision.id}`,
        () => {
          if (hasCurrent) {
            focusFeedback(`请把「${decision.title || decision.holeId}」从“${current.label || formatValue(current.value)}”改为“${selectedOption.label || formatValue(selected)}”`);
            return;
          }
          void adoptDecision(decision, selected);
        },
        { primary: true, disabled: selectedScope && selectedScope.supported === false, title: selectedScope && selectedScope.supported === false ? selectedScope.unsupportedReason : hasCurrent ? '已有政策：进入修改预览（diff/影响），预览后才能应用' : '首次采用规则：写入业务决定' },
      ),
    ),
    hasCurrent ? h('div', { class: 'hci-small hci-muted', text: '已有政策的变化会走“修改预览”：先看 diff、范围与影响，再“应用这次修改”。' }) : null,
    applied
      ? h('div', { class: 'hci-block is-ok', 'data-testid': `hci-decision-applied-${decision.id}`, text: `已采用：${applied.label || formatValue(applied.value)}（决策 ${applied.decisionId || ''}）` })
      : null,
  );
}

async function adoptDecision(decision, value) {
  const response = await postSpaceAction('confirm', { holeId: decision.holeId || decision.id, value, note: '工作台采用业务规则' });
  if (response) {
    const option = asArray(decision.options).find((item) => item.value === value) || {};
    state.lastAppliedDecision = { holeId: decision.holeId || decision.id, value, label: option.label || formatValue(value), decisionId: asObject(response.result).decisionId || (asObject(response.result).decision || {}).id || '' };
    state.trialChoice.set(`${decision.id}::trial`, false);
    setStatus('ok', `已采用业务规则：${option.label || formatValue(value)}。后续系统会自动检查受影响的阶段与观察。`);
    await loadWorkbench({ silent: true });
  }
}

/* ---------------- 试用流程视图 ---------------- */

function renderTrialView() {
  const scenarios = asArray(state.view && state.view.scenarios);
  const root = h('div', {id: 'hci-prototype'});
  if (state.comparisonId) {
    refs.main.appendChild(h('button', {type: 'button', class: 'btn small', text: '返回当前工作版', on: {click: () => { state.comparisonId = null; render(); }}}));
  }
  refs.main.appendChild(root);
  if (state.projectId && state.view) mountPrototypeTrials({root, project: state.projectId, comparison: state.comparisonId,
    api: apiJson, presentation: state.presentation, initialOperationId: state.trialOperationId, onReference: value => refs.conversation.setReference(value)});
  const scenarioDetails = h('details', { class: 'hci-card', open: Boolean(state.presentation?.details?.showScenarioChecksByDefault) }, h('summary', {text: '试用场景与检查'}));
  refs.main.appendChild(scenarioDetails);
  if (!scenarios.length) {
    refs.main.appendChild(h('div', { class: 'hci-empty' }, h('strong', { text: '当前没有试用场景' }), h('span', { class: 'hci-muted', text: '沙盒由确定性投影生成；如缺失请查看工程视图或联系工程侧。' })));
  }
  for (const scenario of scenarios) scenarioDetails.appendChild(renderSandbox(scenario));
  scenarioDetails.appendChild(renderOrderTable());
  if (state.selectedOrderRow !== null) {
    const chain = renderCausalChain();
    if (chain) scenarioDetails.appendChild(chain);
  }
}

function renderSandbox(scenario) {
  const opened = state.sandboxOpen.get(scenario.id) === true;
  const candidates = asArray(scenario.candidates);
  const primary = asObject(candidates[0]);
  const steps = asArray(primary.steps);
  const checkpoints = asArray(scenario.checkpoints);
  const sandboxId = scenario.sandbox || 'A';
  return h(
    'section',
    { class: `hci-card hci-sandbox`, 'data-testid': `hci-sandbox-${sandboxId}`, id: `hci-sandbox-${sandboxId}` },
    h('div', { class: 'hci-card-head' }, h('div', { class: 'hci-title-row' }, h('h2', { class: 'hci-card-title', text: `沙盒 ${sandboxId}：${scenario.title || ''}` }), chip(scenario.available === false ? '当前不可用' : '可执行', scenario.available === false ? 'warn' : 'ok')), h('span', { class: 'hci-small hci-muted', text: scenario.subtitle || '' })),
    h(
      'div',
      { class: 'hci-card-body' },
      scenario.available === false ? h('div', { class: 'hci-block is-warn', text: scenario.blockedReason || '当前沙盒不可用。' }) : null,
      scenario.sandboxNote ? h('div', { class: 'hci-block', text: scenario.sandboxNote }) : null,
      h('div', { class: 'hci-small hci-muted', text: `初态：${oneLine(JSON.stringify(scenario.initial || {}))} · 角色：${asArray(scenario.roleChoices).join('、') || '—'}` }),
      candidates.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...candidates.map((candidate, index) =>
              h(
                'div',
                { class: 'hci-subcard' },
                h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: `候选 ${candidate.label || candidate.id || index + 1}` }), h('span', { class: 'hci-mono', text: candidate.id || '' })),
                asArray(candidate.steps).map((step, stepIndex) =>
                  h(
                    'div',
                    {
                      class: 'hci-row hci-step-row',
                      ...(index === 0 && stepIndex === 0 ? { 'data-testid': `hci-scenario-row-${step.id}` } : {}),
                    },
                    h('span', { class: 'hci-mono', text: step.id || '' }),
                    h('span', { text: step.label || step.actionId || '' }),
                    chip(step.status || 'unknown', step.status === 'allowed' ? 'ok' : step.status === 'denied' ? 'warn' : step.status === 'blocked' ? 'bad' : 'muted'),
                    asArray(step.reasonCodes).length ? h('span', { class: 'hci-small hci-muted', text: asArray(step.reasonCodes).join('、') }) : null,
                    opened && step.state ? h('pre', { class: 'hci-pre', text: oneLine(JSON.stringify(step.state)) }) : null,
                  ),
                ),
                opened ? details('查看候选执行细节', preJson({ summary: candidate.summary, steps: candidate.steps })) : null,
              ),
            ),
          )
        : h('span', { class: 'hci-small hci-muted', text: '该沙盒没有可执行候选。' }),
      checkpoints.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...checkpoints.map((checkpoint) =>
              h(
                'div',
                { class: `hci-row${checkpoint.passed === true ? ' is-ok' : checkpoint.passed === false ? ' is-bad' : ''}`, 'data-testid': `hci-checkpoint-${checkpoint.id}` },
                chip(checkpoint.passed === true ? '通过' : checkpoint.passed === false ? '失败' : '未知', checkpoint.passed === true ? 'ok' : checkpoint.passed === false ? 'bad' : 'warn'),
                h('span', { text: checkpoint.label || checkpoint.id }),
                h('span', { class: 'hci-small hci-muted', text: `期望：${clip(formatValue(checkpoint.expected), 120)} · 实际：${clip(formatValue(checkpoint.actual), 120)}` }),
              ),
            ),
          )
        : null,
      h(
        'div',
        { class: 'hci-actions' },
        actionButton(opened ? '收起执行结果' : '查看实际执行结果', `hci-scenario-run-${scenario.id}`, () => {
          state.sandboxOpen.set(scenario.id, !opened);
          render();
          if (!opened) setStatus('info', `已展开沙盒 ${sandboxId} 的实际执行步骤与状态；通过/失败来自确定性执行，不伪造完成。`);
        }),
      ),
    ),
  );
}

function sessionWorkingHash() {
  return asObject(state.view && state.view.workingDraft).hash || '';
}

function ensureSession() {
  const prototype = asObject(state.view && state.view.prototype);
  const workingHash = sessionWorkingHash();
  const current = state.prototype.session;
  if (!current) {
    const initialWorld = asObject(prototype.initialWorld);
    state.prototype.session = {
      id: `session.${Date.now().toString(36)}`,
      initialWorld,
      world: initialWorld,
      steps: [],
      workingHash,
      worldHash: '',
      candidateId: prototype.candidateId || '',
      stale: false,
      query: null,
      autoExtended: false,
    };
    return state.prototype.session;
  }
  if (current.workingHash !== workingHash) current.stale = true;
  return current;
}

function sessionIsStale(session) {
  return Boolean(session && (session.stale === true || (session.workingHash && session.workingHash !== sessionWorkingHash())));
}

function resetSession(notice = '已重置连续试用会话：世界回到初始状态，操作序列清空。') {
  state.prototype.session = null;
  state.prototype.result = null;
  state.prototype.lastQuery = null;
  ensureSession();
  render();
  setStatus('info', notice);
}

function renderSessionPanel() {
  const session = ensureSession();
  const stale = sessionIsStale(session);
  return h(
    'div',
    { class: 'hci-subcard hci-session' },
    h(
      'div',
      { class: 'hci-panel-head' },
      h('div', { class: 'hci-title-row' }, h('strong', { class: 'hci-small', text: '连续试用会话' }), chip(`第 ${session.steps.length + 1} 步`, 'muted'), stale ? chip('会话已失效', 'bad') : chip('可继续', 'ok')),
      actionButton('重置会话', 'hci-session-reset', () => resetSession(), { title: '世界回到初始状态；不会修改工作规格或决策' }),
    ),
    h(
      'div',
      { class: 'hci-chips' },
      h('span', { class: 'hci-chip is-muted', 'data-testid': 'hci-session-version', title: session.workingHash || '', text: `规格版本 ${shortHash(session.workingHash)}` }),
      h('span', { class: 'hci-chip is-info', 'data-testid': 'hci-session-world', title: session.worldHash || '', text: `世界状态 ${session.worldHash ? shortHash(session.worldHash) : '初始世界'}` }),
      h('span', { class: 'hci-chip is-muted', title: session.id, text: `会话 ${shortHash(session.id)}` }),
      h('span', { class: 'hci-chip is-muted', title: session.candidateId || '', text: `候选 ${shortHash(session.candidateId || '')}` }),
    ),
    stale
      ? h('div', { class: 'hci-block is-bad', 'data-testid': 'hci-session-stale' }, h('strong', { text: '会话已失效：工作规格已变化' }), h('div', { class: 'hci-small', text: '上一次执行基于旧规格；旧世界状态不能与新政策混用。请点击“重置会话”后重新开始，之后的操作才会使用当前工作规格。' }))
      : h('div', { class: 'hci-small hci-muted', text: '每次操作使用上一步返回的 world；列表查询读取当前会话 world。世界状态哈希与规格版本分别标注，不混用。' }),
    session.autoExtended ? h('div', { class: 'hci-block is-warn', 'data-testid': 'hci-session-auto-extended' }, h('strong', { text: '本次轨迹包含自动扩展操作' }), h('div', { class: 'hci-small', text: '自动扩展的步骤单独标注来源，不静默追加为手工操作；可在下方步骤中查看。' })) : null,
    session.steps.length
      ? h(
          'div',
          { class: 'hci-list', 'data-testid': 'hci-session-steps' },
          ...session.steps.map((step, index) =>
            h(
              'div',
              { class: 'hci-row', 'data-testid': `hci-session-step-${index}` },
              chip(step.kind === 'query' ? '查询' : step.auto ? '自动扩展' : '操作', step.auto ? 'warn' : step.kind === 'query' ? 'info' : 'muted'),
              h('span', { class: 'hci-small', text: `${step.label || step.actionId || step.queryId || ''}` }),
              chip(step.status || 'unknown', step.status === 'allowed' ? 'ok' : step.status === 'denied' || step.status === 'blocked' ? 'bad' : 'muted'),
              h('span', { class: 'hci-mono', text: `world ${shortHash(step.worldHash || '')}` }),
              asArray(step.reasonCodes).length ? h('span', { class: 'hci-small hci-muted', text: asArray(step.reasonCodes).join('、') }) : null,
              step.auto ? h('span', { class: 'hci-chip is-warn', text: '来源：自动扩展' }) : null,
            ),
          ),
        )
      : h('div', { class: 'hci-small hci-muted', text: '会话尚未执行操作；初始世界已绑定当前工作规格与候选。' }),
    session.query
      ? h(
          'div',
          { class: 'hci-subcard', 'data-testid': 'hci-session-query' },
          h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: `当前 world 列表查询：${session.query.label || session.query.queryId || ''}` }), chip(session.query.status || 'allowed', 'ok')),
          renderSessionQueryTable(session.query),
        )
      : null,
  );
}

function renderSessionQueryTable(query) {
  const rows = asArray(query && query.rows);
  const columns = asArray(query && query.columns);
  if (!rows.length) return h('div', { class: 'hci-small hci-muted', text: '当前 world 查询没有返回行。' });
  return h(
    'div',
    { class: 'hci-table-wrap' },
    h(
      'table',
      { class: 'hci-table' },
      h('thead', {}, h('tr', {}, ...(columns.length ? columns.map((column) => h('th', { text: column.label || column.id || String(column) })) : [h('th', { text: '行' })]))),
      h(
        'tbody',
        {},
        ...rows.map((row) =>
          h(
            'tr',
            {},
            ...(columns.length
              ? columns.map((column) => h('td', { text: formatValue(asObject(row)[column.id || String(column)]) }))
              : [h('td', { text: oneLine(JSON.stringify(row)) })]),
          ),
        ),
      ),
    ),
  );
}

function renderPrototype() {
  const prototype = asObject(state.view && state.view.prototype);
  const actions = asArray(prototype.actions);
  const lists = asArray(prototype.lists);
  const fields = asArray(prototype.fields);
  const mode = state.prototype.mode === 'link' ? 'link' : 'trial';
  if (!actions.length && !lists.length && !fields.length) {
    return h('section', { class: 'hci-card', 'data-testid': 'hci-prototype' }, h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '最小原型' })), h('div', { class: 'hci-card-body' }, h('span', { class: 'hci-small hci-muted', text: '当前工作候选没有可绑定原型的动作/查询/字段。' })));
  }
  const selectedAction = actions.find((action) => action.bindingId === state.prototype.selectedBindingId) || null;
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-prototype', id: 'hci-prototype' },
    h(
      'div',
      { class: 'hci-card-head' },
      h('div', { class: 'hci-title-row' }, h('h2', { class: 'hci-card-title', text: '最小原型（工作草稿）' }), chip(mode === 'link' ? '查看对应需求模式' : '试用模式', mode === 'link' ? 'info' : 'muted')),
      actionButton(mode === 'link' ? '退出查看对应需求' : '查看对应需求模式', 'hci-link-mode', () => {
        state.prototype.mode = mode === 'link' ? 'trial' : 'link';
        render();
        setStatus('info', mode === 'link' ? '已回到试用模式：原型操作会真实执行。' : '已进入查看对应需求模式：点击原型元素只定位要求，不执行操作。');
      }, { active: mode === 'link', ghost: false }),
    ),
    h(
      'div',
      { class: 'hci-card-body' },
      h('p', { class: 'hci-small hci-muted', text: `绑定工作版本：${shortHash(prototype.workingHash)}${prototype.assumption ? ` · 假设：${prototype.assumption}` : ''}` }),
      renderSessionPanel(),
      actions.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...actions.map((action) =>
              h(
                'div',
                { class: 'hci-subcard' },
                h(
                  'div',
                  { class: 'hci-actions' },
                  actionButton(action.label || action.actionId, `hci-proto-action-${action.bindingId}`, () => {
                    if (mode === 'link') {
                      focusRelatedRequirements(action.relatedRequirementIds, `原型动作 ${action.label || action.actionId}`);
                      return;
                    }
                    state.prototype.selectedBindingId = action.bindingId;
                    render();
                  }, { active: state.prototype.selectedBindingId === action.bindingId }),
                  action.allowedRoles ? h('span', { class: 'hci-small hci-muted', text: `角色：${asArray(action.allowedRoles).join('、') || '—'}` }) : null,
                ),
                selectedAction && selectedAction.bindingId === action.bindingId && mode === 'trial'
                  ? h(
                      'div',
                      { class: 'hci-list' },
                      ...asArray(action.inputs).map((input) =>
                        h(
                          'label',
                          { class: 'hci-field' },
                          h('span', { text: `${input.label || input.fieldId}${input.type ? `（${input.type}）` : ''}` }),
                          h('input', {
                            class: 'hci-input',
                            type: 'text',
                            'data-testid': `hci-proto-input-${input.bindingId}`,
                            value: state.prototype.inputs.get(input.bindingId) || '',
                            on: {
                              input: (event) => {
                                state.prototype.inputs.set(input.bindingId, event.target.value);
                              },
                            },
                          }),
                        ),
                      ),
                      h('div', { class: 'hci-actions' }, actionButton('执行这次操作', 'hci-proto-run', () => void runPrototype(action), { primary: true })),
                    )
                  : null,
              ),
            ),
          )
        : null,
      lists.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...lists.map((list) =>
              h(
                'div',
                { class: 'hci-subcard', 'data-testid': `hci-proto-list-${list.queryId}` },
                h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: list.label || list.queryId || '列表' }), h('span', { class: 'hci-mono', text: list.queryId || '' })),
                h(
                  'div',
                  { class: 'hci-chips' },
                  ...asArray(list.columns).map((column) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        class: 'hci-chip is-muted',
                        'data-testid': `hci-proto-column-${column.bindingId}`,
                        on: {
                          click: () => {
                            if (mode === 'link') focusRelatedRequirements(column.relatedRequirementIds, `原型列 ${column.label || column.fieldId}`);
                            else setStatus('info', `列 ${column.label || column.fieldId} 来自规则投影；切换到“查看对应需求”模式可定位要求。`);
                          },
                        },
                      },
                      column.label || column.fieldId,
                    ),
                  ),
                ),
                h(
                  'div',
                  { class: 'hci-actions' },
                  actionButton(
                    '查询当前会话 world',
                    `hci-session-query-${list.queryId || list.bindingId}`,
                    () => void runPrototypeQuery(list),
                    { disabled: mode === 'link', title: mode === 'link' ? '查看对应需求模式下不执行查询' : '读取会话当前 world 的列表行；不改变世界状态' },
                  ),
                  h('button', { type: 'button', class: 'hci-chip is-muted', 'data-testid': 'hci-proto-query', on: { click: () => void runPrototypeQuery(list) } }, '查询'),
                ),
              ),
            ),
          )
        : null,
      fields.length ? h('div', { class: 'hci-chips' }, ...fields.map((field) => h('button', { type: 'button', class: 'hci-chip is-muted', on: { click: () => focusRelatedRequirements(field.relatedRequirementIds, `字段 ${field.label || field.fieldId}`) } }, `${field.label || field.fieldId}${field.type ? ` · ${field.type}` : ''}`))) : null,
      state.prototype.result ? renderPrototypeResult(state.prototype.result) : h('div', { class: 'hci-small hci-muted', 'data-testid': 'hci-proto-result', text: '尚未执行原型操作。' }),
    ),
  );
}

function renderPrototypeResult(result) {
  const safe = asObject(result);
  const queries = Object.entries(asObject(safe.queries));
  return h(
    'div',
    { class: 'hci-subcard', 'data-testid': 'hci-proto-result', 'aria-live': 'polite' },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: `执行结果：${safe.status || 'unknown'}` }), chip(safe.status || 'unknown', safe.status === 'allowed' ? 'ok' : safe.status === 'denied' ? 'warn' : safe.status === 'blocked' ? 'bad' : 'muted')),
    asArray(safe.reasonCodes).length ? h('div', { class: 'hci-small hci-muted', text: `原因：${asArray(safe.reasonCodes).join('、')}` }) : null,
    asArray(safe.notices).length ? h('div', { class: 'hci-small hci-muted', text: `通知：${asArray(safe.notices).map((notice) => oneLine(typeof notice === 'string' ? notice : JSON.stringify(notice))).join('；')}` }) : null,
    h('div', { class: 'hci-kv' }, kv('工作版本', shortHash(safe.worldHash)), kv('执行后状态', h('span', { class: 'hci-mono', text: clip(oneLine(JSON.stringify(safe.state || {})), 240) }))),
    queries.length ? details('查看查询结果', preJson(Object.fromEntries(queries))) : null,
  );
}

async function runPrototype(action) {
  const session = ensureSession();
  if (sessionIsStale(session)) {
    setStatus('warn', '会话已失效：工作规格已变化，请先重置会话再执行。', 'SESSION_STALE');
    render();
    return;
  }
  const inputs = {};
  for (const input of asArray(action.inputs)) {
    const raw = state.prototype.inputs.get(input.bindingId);
    if (raw === undefined || raw === '') continue;
    const value = Number.isFinite(Number(raw)) && String(Number(raw)) === String(raw).trim() ? Number(raw) : raw === 'true' ? true : raw === 'false' ? false : raw;
    inputs[input.fieldId || input.bindingId] = value;
  }
  const operation = {
    actionId: action.actionId,
    entityId: action.entityId,
    actorRoles: asArray(action.allowedRoles).slice(0, 1),
    input: inputs,
    world: session.world,
  };
  const response = await postSpaceAction('prototype-execute', {
    operation,
    session: { id: session.id, world: session.world, workingHash: session.workingHash, steps: session.steps.length },
  });
  if (response) {
    const result = asObject(response.result);
    state.prototype.result = result;
    const nextWorld = result.state && typeof result.state === 'object' ? result.state : result.world;
    const worldHash = result.worldHash || result.stateHash || session.worldHash;
    const autoExtended = result.autoExtended === true || result.extended === true || asArray(result.autoSteps).length > 0;
    session.steps = [
      ...session.steps,
      {
        kind: 'operation',
        actionId: action.actionId,
        label: action.label || action.actionId,
        input: inputs,
        status: result.status || 'unknown',
        reasonCodes: asArray(result.reasonCodes),
        worldHash,
        stateHash: result.stateHash || result.worldHash || '',
        auto: autoExtended,
        queries: result.queries || null,
      },
    ];
    if (nextWorld && typeof nextWorld === 'object') session.world = nextWorld;
    session.worldHash = worldHash || '';
    session.autoExtended = autoExtended;
    setStatus('ok', `原型操作已真实执行：${result.status || '已完成'}。世界状态已推进，可继续下一步或查询当前 world；试用不改变业务决定。`);
    await loadWorkbench({ silent: true });
    render();
  }
}

async function runPrototypeQuery(list) {
  const session = ensureSession();
  if (sessionIsStale(session)) {
    setStatus('warn', '会话已失效：工作规格已变化，请先重置会话再查询。', 'SESSION_STALE');
    render();
    return;
  }
  const queryId = list.queryId || list.bindingId;
  const response = await postSpaceAction('prototype-execute', {
    queryId,
    operation: { world: session.world },
    session: { id: session.id, workingHash: session.workingHash, world: session.world },
  });
  if (response) {
    const result = asObject(response.result);
    const queryResults = asObject(result.queries);
    const entry = Object.values(queryResults).find((value) => value && typeof value === 'object') || {};
    const rows = asArray(entry.rows !== undefined ? entry.rows : result.rows);
    const columns = asArray(entry.columns !== undefined ? entry.columns : result.columns);
    session.query = { queryId, label: list.label || queryId, status: entry.status || result.status || 'allowed', rows, columns };
    session.steps = [...session.steps, { kind: 'query', queryId, label: list.label || queryId, status: entry.status || result.status || 'allowed', worldHash: session.worldHash, auto: false }];
    setStatus('ok', `已读取当前会话 world 的列表（${rows.length} 行）；世界状态未改变。`);
    render();
  }
}

function focusRelatedRequirements(requirementIds, label) {
  const ids = asArray(requirementIds);
  if (!ids.length) {
    setStatus('warn', `${label} 在当前投影中没有关联的业务要求；相关系统修复任务会显示在右侧。`, 'NO_RELATED_REQUIREMENT');
    render();
    return;
  }
  const requirement = asArray(state.view.requirements).find((item) => item.id === ids[0]);
  if (requirement) {
    state.activeCapabilityId = requirement.capabilityId || state.activeCapabilityId;
    state.activeView = 'spec';
    state.pendingFocusTestId = `hci-requirement-${requirement.id}`;
    render();
    setStatus('info', `已从${label}定位到要求：${requirement.title || requirement.id}。`);
  }
}

/* ---------------- 版本与交接视图 ---------------- */

function renderHandoffView() {
  const view = state.view;
  const draft = asObject(view.workingDraft);
  const baselines = asArray(view.baselines);
  const readiness = asObject(view.readiness);
  const handoff = asObject(readiness.handoff);
  const pkg = asObject(readiness.package);
  const root = h('div', {'data-testid': 'hci-release-review', tabindex: '-1'});
  refs.main.append(root);
  const capabilityLabels = Object.fromEntries(asArray(state.view?.capabilities).map(item => [item.id, item.title ?? item.label ?? item.name]));
  const activeDecisions = asArray(view.decisions).filter(item => item.status === 'adopted' && item.current?.label);
  const project = state.projectId;
  mountRequirementsRelease({root, project, api: apiJson, capabilityLabels, activeDecisions, onRestored: loadWorkbench,
    onReleaseChanged: (working, release) => updateReleaseStatus(project, working, release),
    onWorkingChanged: working => {
      if (state.view?.workingDraft?.revision !== working.revision || state.view?.workingDraft?.hash !== working.hash) {
        void refreshWorkbenchHeader();
      }
    }});
  const diagnostics = h('details', {class: 'hci-card'}, h('summary', {text: '阶段与工程详情'}));
  refs.main.append(diagnostics);
  diagnostics.appendChild(
    h(
      'section',
      { class: 'hci-card', 'data-testid': 'hci-working-draft' },
      h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '工作草稿 vs 已接受基线' }), chip(draft.aheadOfBaseline ? '工作草稿领先于基线' : '与基线一致', draft.aheadOfBaseline ? 'warn' : 'ok')),
      h(
        'div',
        { class: 'hci-card-body' },
        h('div', { class: 'hci-kv' }, kv('工作 revision', draft.revision === undefined ? '—' : String(draft.revision)), kv('工作 hash', shortHash(draft.hash)), kv('最近工程基线', draft.baselineId || (baselines.length ? baselines[baselines.length - 1].id : '尚无工程基线'))),
        h('p', { class: 'hci-small hci-muted', text: '只有“接受”会推进不可变基线；试用、解释确认、AI 建议都不推进基线。接受后工作草稿继续前进，旧基线保留。' }),
      ),
    ),
  );
  diagnostics.appendChild(renderStageGates(readiness));
  diagnostics.appendChild(renderPackageStatus(pkg, handoff));
  diagnostics.appendChild(renderBaselinesCard(baselines));
  diagnostics.appendChild(renderDeliveries(readiness));
  diagnostics.appendChild(renderResidual(handoff));
  diagnostics.appendChild(renderEngineeringDetail());
}

function renderStageGates(readiness) {
  const stages = asArray(readiness.stages);
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-stage-gates' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '阶段与六门槛（业务表达）' }), h('span', { class: 'hci-small hci-muted', text: '工程详情见页面底部折叠区' })),
    h(
      'div',
      { class: 'hci-card-body' },
      stages.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...stages.map((stage) =>
              h(
                'div',
                { class: 'hci-subcard' },
                h('div', { class: 'hci-panel-head' }, h('strong', { text: `${stage.order === undefined ? '' : `${stage.order}. `}${stage.title || stage.id}` }), h('span', { class: 'hci-chips' }, chip(stage.status || 'blocked', stage.ready ? 'ok' : 'warn'), stage.artifact ? chip(`产物 ${stage.artifact.id}`, 'ok') : null)),
                h(
                  'div',
                  { class: 'hci-gates' },
                  ...asArray(stage.gates).map((gate) => {
                    const key = gate.key || 'unknown';
                    const tone = gate.ok === true ? 'ok' : 'bad';
                    return h(
                      'div',
                      { class: `hci-gate is-${tone}`, 'data-testid': `hci-stage-gate-${stage.id}-${key}` },
                      h('div', { class: 'hci-gate-label', text: `${GATE_LABEL[key] || key}：${gate.ok === true ? '满足' : '未满足'}` }),
                      h('div', { class: 'hci-gate-text', text: gate.businessText || GATE_BUSINESS_TEXT[key] || '' }),
                      gate.ok === true ? null : h('div', { class: 'hci-small', text: `原因：${gate.reason || '见工程详情'}` }),
                    );
                  }),
                ),
                asArray(stage.blockers).length ? h('div', { class: 'hci-small hci-muted', text: `阻塞：${asArray(stage.blockers).map((blocker) => `${blocker.key ? `[${blocker.key}] ` : ''}${blocker.message || blocker.code || ''}`).join('；')}` }) : null,
              ),
            ),
          )
        : h('span', { class: 'hci-small hci-muted', text: '没有阶段交接信息。' }),
    ),
  );
}

function renderPackageStatus(pkg, handoff) {
  const outer = asObject(pkg.outerChecks);
  const nested = asObject(pkg.nested);
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-package-status' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: 'Package 状态（格式/外层/内层分开）' }), pkg.available === false ? chip('包不可用', 'warn') : chip(pkg.verified === true ? '包校验通过' : '包未通过', pkg.verified === true ? 'ok' : 'bad')),
    h(
      'div',
      { class: 'hci-card-body' },
      h('div', { class: 'hci-kv' }, kv('包格式', pkg.available === false ? '不可用' : '可用'), kv('外层校验', pkg.verified === true ? '通过' : pkg.verified === false ? '未通过' : '—'), kv('内层-来源评估', nested.sourceAssessmentReady === true ? '就绪' : nested.sourceAssessmentReady === false ? '未就绪' : '—'), kv('内层-规则审计', nested.ruleAuditReady === true ? '就绪' : nested.ruleAuditReady === false ? '未就绪' : '—'), kv('内层-审阅当前', nested.reviewCurrent === true ? '当前' : nested.reviewCurrent === false ? '需复查' : '—'), kv('一致性', pkg.consistent === null || pkg.consistent === undefined ? '未知' : pkg.consistent === true ? '一致' : '不一致')),
      h('p', { class: 'hci-small hci-muted', text: '包校验通过不等同于业务要求全部满足。外层/内层状态分开显示；接受前仍以“交接就绪”与阻塞为准。' }),
      pkg.note ? h('div', { class: 'hci-block', text: pkg.note }) : null,
      h('div', { class: 'hci-kv' }, kv('外层 checks', h('span', { class: 'hci-mono', text: clip(oneLine(JSON.stringify(outer)), 300) }))),
      h('div', { class: 'hci-actions' }, actionButton('查看工程包状态', 'hci-open-package-engineering', () => {
        window.open(`/ui/space/index.html?project=${encodeURIComponent(state.projectId)}`, '_blank', 'noopener');
      })),
    ),
  );
}

function renderAcceptCard(handoff) {
  const blockers = asArray(handoff.blockers);
  const canAccept = handoff.canAccept === true && !state.accept.running;
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-accept-card' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '接受这份规格' }), chip(handoff.ready === true ? '可接受' : '尚不可接受', handoff.ready === true ? 'ok' : 'warn')),
    h(
      'div',
      { class: 'hci-card-body' },
      h('div', { class: 'hci-kv' }, kv('接受范围', idChips(asObject(handoff.scope).capabilityIds, '当前能力')), kv('阶段', idChips(asObject(handoff.scope).stageIds, '全部必需阶段'))),
      h(
        'div',
        { class: 'hci-block is-bad', 'data-testid': 'hci-accept-blockers' },
        blockers.length
          ? h('strong', { text: `接受前仍有 ${blockers.length} 项阻塞：` })
          : h('strong', { text: '接受前阻塞：无' }),
        ...blockers.map((blocker) => h('div', { class: 'hci-small', text: `〔${blocker.code || 'BLOCKED'}〕${blocker.message || ''}` })),
      ),
      (() => {
        const contracts = allObservationContracts();
        if (!contracts.length) return null;
        return h(
          'div',
          { class: 'hci-kv-list', 'data-testid': 'hci-accept-contracts' },
          h('span', { class: 'hci-kv-label', text: `观察契约（${contracts.filter((contract) => contract.status === 'passed').length}/${contracts.length} 通过）` }),
          ...contracts.map((contract) =>
            h(
              'div',
              { class: `hci-row${contract.status === 'passed' ? ' is-ok' : ' is-bad'}`, 'data-testid': `hci-accept-contract-${contract.id}` },
              chip(`契约 ${contract.id}`, contract.status === 'passed' ? 'ok' : 'bad'),
              h('span', { class: 'hci-small', text: contract.requirementId ? businessLabel('requirement', contract.requirementId) : '' }),
              h('span', { class: 'hci-small hci-muted', text: `${contractChecks(contract).filter((check) => check.status === 'failed').length} 项失败检查` }),
            ),
          ),
          contracts.some((contract) => contract.status !== 'passed') ? h('span', { class: 'hci-small hci-muted', text: '任一到期观察契约未通过时，接受会被服务端重算拒绝（UI 与直接 API 同一结论）。' }) : null,
        );
      })(),
      blockers.length === 0 && handoff.canAccept === true ? h('div', { class: 'hci-block is-ok', text: '当前到期要求均已满足；接受后生成不可变基线（未来事项与残余义务随基线保留）。' }) : null,
      blockers.length === 0 && handoff.canAccept !== true ? h('div', { class: 'hci-block is-warn', text: '交接尚未就绪：请先处理阶段门槛、未决来源/决定或系统任务；接受按钮暂不可用。' }) : null,
      state.accept.error ? h('div', { class: 'hci-block is-bad', role: 'status', 'aria-live': 'polite', text: `接受失败〔${state.accept.error.code}〕：${state.accept.error.message}` }) : null,
      state.accept.accepted
        ? h('div', { class: 'hci-block is-ok', 'data-testid': `hci-accepted-${state.accept.accepted.id}`, text: `已接受基线：${state.accept.accepted.id} · ${formatTime(state.accept.accepted.createdAt)} · package ${asObject(state.accept.accepted.package).specHash ? shortHash(state.accept.accepted.package.specHash) : '—'}` })
        : null,
      h(
        'div',
        { class: 'hci-actions' },
        actionButton(state.accept.running ? '正在接受…' : '接受这份规格（不可变基线）', 'hci-accept', () => void acceptBaseline(), {
          primary: true,
          disabled: !canAccept,
          title: canAccept ? '原子接受：固定来源、决定、验证与包身份' : blockers.length ? `有 ${blockers.length} 项阻塞` : '交接尚未就绪',
        }),
      ),
    ),
  );
}

async function acceptBaseline() {
  if (state.accept.running) return;
  const handoff = asObject(asObject(state.view && state.view.readiness).handoff);
  if (handoff.canAccept !== true) {
    const blockers = asArray(handoff.blockers);
    setStatus('warn', `当前不能接受：${blockers.map((blocker) => blocker.message || blocker.code).join('；') || '交接尚未就绪'}`, 'BASELINE_NOT_READY');
    render();
    return;
  }
  state.accept.running = true;
  state.accept.error = null;
  render();
  const response = await postSpaceAction('accept-baseline', {
    capabilityIds: asArray(state.activeCapabilityId).length ? [state.activeCapabilityId] : [],
    note: '用户在 HCI 工作台接受规格',
    expectedWorkingHash: asObject(state.view.workingDraft).hash,
  });
  const result = asObject(response && response.result);
  if (response) {
    state.accept.accepted = asObject(result.baseline);
    setStatus('ok', `已接受不可变基线 ${state.accept.accepted.id || ''}；工作草稿会继续前进，旧基线保留。`);
    await loadWorkbench({ silent: true });
  } else {
    state.accept.error = state.lastError || { code: 'BASELINE_NOT_READY', message: '接受失败' };
    if (state.accept.error.code === 'BASELINE_WORKING_STALE' || state.accept.error.code === 'CHANGE_WORKING_STALE') {
      setStatus('warn', '规格已变化：请刷新后重新审阅再接受。', state.accept.error.code);
      await loadWorkbench({ silent: true });
    }
  }
  state.accept.running = false;
  render();
}

function renderBaselinesCard(baselines) {
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-baselines' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '已接受基线' }), h('span', { class: 'hci-small hci-muted', text: `${baselines.length} 份` })),
    h(
      'div',
      { class: 'hci-card-body' },
      baselines.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...baselines.slice().reverse().map((baseline) =>
              h(
                'div',
                { class: 'hci-baseline', tabindex: '-1', 'data-testid': `hci-baseline-${baseline.id}` },
                h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: baseline.id }), h('span', { class: 'hci-chips' }, chip('已接受', 'ok'), baseline.package && baseline.package.verified ? chip('package 已验证', 'ok') : chip('package 未验证', 'warn'))),
                h('div', { class: 'hci-small hci-muted', text: `${formatTime(baseline.createdAt)} · 接受人 ${baseline.acceptedBy || 'user'} · 工作 revision ${baseline.workingRevision === undefined ? '—' : baseline.workingRevision} · hash ${shortHash(baseline.workingHash)}` }),
                h('div', { class: 'hci-small hci-muted', text: `范围：能力 ${asArray(asObject(baseline.scope).capabilityIds).join('、') || '全部'} · 阶段 ${asArray(asObject(baseline.scope).stageIds).join('、') || '全部'}` }),
                baseline.id ? h('span', { class: 'hci-chip is-ok', 'data-testid': `hci-accepted-${baseline.id}`, text: '不可变已接受基线' }) : null,
                asArray(asObject(baseline.summary).residual).length ? h('div', { class: 'hci-small hci-muted', text: `残余：${asArray(asObject(baseline.summary).residual).map((item) => item.label || item.id).join('、')}` }) : null,
              ),
            ),
          )
        : h('span', { class: 'hci-small hci-muted', text: '还没有已接受基线。接受会固定当前版本；之后的修改不会改写已接受基线。' }),
    ),
  );
}

function renderDeliveries(readiness) {
  const view = state.view;
  const deliveries = asArray(view && view.deliveries);
  const packageInfo = asObject(asObject(readiness).package);
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-deliveries' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '交付包记录' }), h('span', { class: 'hci-small hci-muted', text: `${deliveries.length} 份` })),
    h(
      'div',
      { class: 'hci-card-body' },
      deliveries.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...deliveries.map((delivery) =>
              h(
                'div',
                { class: 'hci-row' },
                h('span', { class: 'hci-mono', text: delivery.file || delivery.downloadName || '—' }),
                chip(delivery.artifact || '—', 'muted'),
                h('span', { class: 'hci-small hci-muted', text: formatTime(delivery.createdAt) }),
                delivery.checks && delivery.checks.packageVerified === true ? chip('packageVerified', 'ok') : null,
                h('a', { class: 'btn small ghost', href: `/ui/space/index.html?project=${encodeURIComponent(state.projectId)}`, target: '_blank', rel: 'noopener' }, '打开工程视图处理'),
              ),
            ),
          )
        : h('span', { class: 'hci-small hci-muted', text: '还没有交付包记录。包校验与业务接受分开：接受基线不等于导出交付包。' }),
      packageInfo.available === false ? h('div', { class: 'hci-small hci-muted', text: '当前没有可用包；导出与包状态由工程视图负责（外层/内层分开显示在上方 package 状态卡）。' }) : null,
    ),
  );
}

function renderResidual(handoff) {
  const residual = asArray(handoff.residual);
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-residual' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '残余事项' }), h('span', { class: 'hci-small hci-muted', text: `${residual.length} 项` })),
    h(
      'div',
      { class: 'hci-card-body' },
      residual.length
        ? h(
            'div',
            { class: 'hci-list' },
            ...residual.map((item) =>
              h('div', { class: 'hci-row' }, chip(item.kind || 'residual', 'muted'), h('span', { text: item.label || item.id }), h('span', { class: 'hci-small hci-muted', text: item.targetStageId ? `目标阶段：${item.targetStageId}` : '' })),
            ),
          )
        : h('span', { class: 'hci-small hci-muted', text: '没有残余事项。' }),
    ),
  );
}

function renderEngineeringDetail() {
  const view = asObject(state.view);
  const readiness = asObject(view.readiness);
  const stages = asArray(readiness.stages);
  return h(
    'section',
    { class: 'hci-card' },
    details(
      '工程详情（原始 blocker / 哈希 / 诊断，供工程审阅）',
      h(
        'div',
        { class: 'hci-card-body', 'data-testid': 'hci-engineering-detail' },
        h('div', { class: 'hci-kv' }, kv('工作 hash', shortHash(asObject(view.space).workingHash || asObject(view.workingDraft).hash)), kv('space id', asObject(view.space).id || '—'), kv('schema', view.schema || '—')),
        ...stages.map((stage) => h('div', { class: 'hci-subcard' }, h('strong', { class: 'hci-small', text: `${stage.id} 原始 blockers` }), preJson(asArray(stage.blockers)), h('span', { class: 'hci-small hci-muted', text: `原始 gates：${oneLine(JSON.stringify(asArray(stage.gates).map((gate) => ({ key: gate.key, ok: gate.ok, reason: gate.reason }))))}` }))),
        (() => {
          const contracts = allObservationContracts();
          if (!contracts.length) return null;
          return h(
            'div',
            { class: 'hci-subcard', 'data-testid': 'hci-engineering-contracts' },
            h('strong', { class: 'hci-small', text: `观察契约原始检查（${contracts.length}）` }),
            details('展开契约 checks / actual / diagnostics', preJson(contracts.map((contract) => ({ id: contract.id, requirementId: contract.requirementId, status: contract.status, checks: contractChecks(contract).map((check) => ({ id: check.id, kind: check.kind, status: check.status, expected: check.expected, actual: check.actual, diagnostics: check.diagnostics })), blockers: contract.blockers })))),
          );
        })(),
        (() => {
          const model = orderTableModel();
          return model.rows.length
            ? h('div', { class: 'hci-subcard', 'data-testid': 'hci-engineering-order-table' }, h('strong', { class: 'hci-small', text: `订单表原始行（${model.rows.length}）` }), details('展开原始行 JSON', preJson(model.rows)))
            : null;
        })(),
        details('查看连续试用会话原始步骤与世界状态（工程）', preJson({ sessionId: asObject(state.prototype.session).id, workingHash: asObject(state.prototype.session).workingHash, worldHash: asObject(state.prototype.session).worldHash, stale: sessionIsStale(state.prototype.session), steps: asArray(asObject(state.prototype.session).steps), world: asObject(state.prototype.session).world })),
        details('查看关系技术边 JSON', preJson(asArray(view.relations).map((relation) => ({ id: relation.id, type: relation.type, status: relation.status, from: relation.from, to: relation.to, diagnostics: relation.diagnostics })))),
        details('查看完整工作台 JSON 摘要', preJson({
          space: view.space,
          workingDraft: view.workingDraft,
          source: view.source ? { coverage: view.source.coverage } : null,
          readiness: { package: readiness.package, handoff: readiness.handoff },
          relationDiagnostics: asArray(view.relations).filter((relation) => asArray(relation.diagnostics).length).map((relation) => ({ id: relation.id, status: relation.status, diagnostics: relation.diagnostics })),
        })),
      ),
    ),
  );
}

/* ---------------- 自然语言修改预览 ---------------- */

function syncFeedbackControls() {
  const analyze = findByTestid('hci-feedback-analyze');
  if (analyze) analyze.disabled = state.feedback.running === true || !String(state.feedback.text || '').trim() || !state.projectId;
}

function renderFeedbackPanel() {
  const feedback = state.feedback;
  const preview = feedback.preview ? asObject(feedback.preview) : null;
  const generation = asObject(preview && preview.generation);
  return h(
    'section',
    { class: 'hci-card', 'data-testid': 'hci-feedback' },
    h('div', { class: 'hci-card-head' }, h('h2', { class: 'hci-card-title', text: '用自然语言修改' }), chip('先预览，后应用', 'info')),
    h(
      'div',
      { class: 'hci-card-body' },
      h('textarea', {
        class: 'hci-textarea',
        rows: '3',
        'data-testid': 'hci-feedback-text',
        'aria-label': '自然语言修改反馈',
        placeholder: '例如：把超卖列放到数量后面；或：以后整单齐了再发。',
        value: feedback.text || '',
        on: {
          input: (event) => {
            state.feedback.text = event.target.value;
            syncFeedbackControls();
          },
        },
      }),
      h(
        'div',
        { class: 'hci-actions' },
        actionButton(feedback.running ? '正在生成预览…' : '生成修改预览', 'hci-feedback-analyze', () => void analyzeFeedback(), {
          primary: true,
          disabled: state.busy || feedback.running || !String(feedback.text || '').trim(),
        }),
        feedback.preview ? actionButton('清空预览', 'hci-feedback-clear', () => {
          state.feedback.preview = null;
          state.feedback.applied = null;
          state.feedback.error = null;
          render();
        }) : null,
      ),
      feedback.error ? h('div', { class: 'hci-block is-bad', role: 'status', 'aria-live': 'polite', text: `预览失败〔${feedback.error.code}〕：${feedback.error.message}` }) : null,
      feedback.stale ? h('div', { class: 'hci-block is-warn', role: 'status', 'aria-live': 'polite', text: '规格已变化：当前预览基于旧工作版本，不能应用。请重新生成修改预览。' }) : null,
      preview ? renderPreview(preview, generation, feedback) : null,
      feedback.applied ? h('div', { class: 'hci-block is-ok', 'data-testid': 'hci-preview-applied', role: 'status', 'aria-live': 'polite', text: `修改已应用：${feedback.applied.label || feedback.applied.route || ''}${asArray(asObject(feedback.applied.reopenPlan).reopenedStageIds).length ? ` · 重开阶段：${asArray(asObject(feedback.applied.reopenPlan).reopenedStageIds).join('、')}` : ' · 无阶段重开'}` }) : null,
    ),
  );
}

function renderPreview(preview, generation, feedback) {
  const diff = asArray(preview.diff);
  const scope = asObject(preview.scope);
  const affected = asObject(preview.affected);
  const unresolved = asArray(preview.unresolved);
  const blockers = asArray(preview.blockers);
  const applyable = preview.applyable === true && !blockers.length;
  return h(
    'div',
    { class: 'hci-subcard', 'data-testid': 'hci-preview', 'aria-live': 'polite' },
    h('div', { class: 'hci-panel-head' }, h('strong', { class: 'hci-small', text: `修改预览：${preview.route || 'unknown'}` }), h('span', { class: 'hci-chips' }, chip(applyable ? '可应用' : '不可应用', applyable ? 'ok' : 'warn'), generation.workingHash ? chip(`基于 ${shortHash(generation.workingHash)}`, 'muted') : null)),
    h(
      'div',
      { class: 'hci-list' },
      h('div', { class: 'hci-subcard', 'data-testid': 'hci-preview-diff' }, h('strong', { class: 'hci-small', text: '变化（diff）' }), ...diff.map((item) => h('div', { class: 'hci-small' }, h('span', { class: 'hci-muted', text: `${item.label || ''}：` }), h('span', { text: `${item.before || '（无）'} → ${item.after || '（无）'}` }))), diff.length ? null : h('div', { class: 'hci-small hci-muted', text: '无差异。' })),
      h('div', { class: 'hci-subcard', 'data-testid': 'hci-preview-scope' }, h('strong', { class: 'hci-small', text: '适用范围' }), h('div', { class: 'hci-small', text: `${scope.label || scope.type || '全部'}` }), scope.supported === false ? h('div', { class: 'hci-block is-warn', text: scope.unsupportedReason || '该范围暂不支持' }) : null),
      h(
        'div',
        { class: 'hci-subcard', 'data-testid': 'hci-preview-affected' },
        h('strong', { class: 'hci-small', text: '会影响（业务名称）' }),
        asArray(affected.capabilityIds).length || asArray(affected.requirementIds).length || asArray(affected.stageIds).length || asArray(affected.decisionIds).length
          ? h('div', { class: 'hci-kv' }, kv('能力', businessLabelChips('capability', affected.capabilityIds)), kv('要求', businessLabelChips('requirement', affected.requirementIds)), kv('阶段', businessLabelChips('stage', affected.stageIds)), kv('决定', businessLabelChips('decision', affected.decisionIds)))
          : h('div', { class: 'hci-small hci-muted', text: preview.route === 'presentation' ? '本次修改只改变展示列顺序，不改变业务能力、要求、阶段或决定。' : '当前提案没有声明业务能力、要求、阶段或决定影响；工程详情保留原始 id。' }),
        unmappedAffectedIds(preview).length
          ? h('div', { class: 'hci-block is-warn' }, h('strong', { class: 'hci-small', text: `${unmappedAffectedIds(preview).length} 个影响对象未映射业务名称` }), h('div', { class: 'hci-small', text: '这是投影缺口，不是无解释的空能力名；请让工程侧检查关系投影，或在工程视图中查看原始 id。' }), actionButton('查看工程视图', 'hci-preview-unmapped-engineering', () => { window.open(`/ui/space/index.html?project=${encodeURIComponent(state.projectId)}`, '_blank', 'noopener'); }))
          : null,
      ),
      h('div', { class: 'hci-subcard', 'data-testid': 'hci-preview-inherit' }, h('strong', { class: 'hci-small', text: '证据继承与重开' }), h('div', { class: 'hci-small', text: `可继承证据：${asArray(preview.inheritableEvidenceIds).join('、') || '无'}；重开阶段：${asArray(preview.reopenedStageIds).join('、') || '无'}` })),
      unresolved.length ? h('div', { class: 'hci-subcard' }, h('strong', { class: 'hci-small', text: '未解决事项' }), ...unresolved.map((item) => h('div', { class: 'hci-small' }, chip(item.kind === 'business' ? '业务' : '系统', item.kind === 'business' ? 'warn' : 'muted'), ` ${item.message || item.code || ''}`))) : null,
      h('div', { class: 'hci-subcard', 'data-testid': 'hci-preview-blockers' }, h('strong', { class: 'hci-small', text: '应用前阻塞' }), blockers.length ? asArray(blockers).map((blocker) => h('div', { class: 'hci-block is-bad', text: `〔${blocker.code || 'BLOCKER'}〕${blocker.message || ''}` })) : h('div', { class: 'hci-small hci-muted', text: '无阻塞。' })),
    ),
    h(
      'div',
      { class: 'hci-actions' },
      actionButton(feedback.applying ? '正在应用…' : '应用这次修改', 'hci-preview-apply', () => void applyPreview(), {
        primary: true,
        disabled: !applyable || feedback.applying || feedback.stale,
        title: applyable ? '重新校验提案哈希与工作版本后原子应用' : '预览存在阻塞或不可应用，不能应用',
      }),
      !applyable && scope.supported === false ? chip('仅新订单等范围能力暂未实现', 'warn') : null,
    ),
  );
}

function focusFeedback(prefill) {
  if (typeof prefill === 'string' && prefill) state.feedback.text = prefill;
  state.activeView = state.activeView || 'spec';
  render();
  state.pendingFocusTestId = 'hci-feedback-text';
  render();
  setStatus('info', '已定位到“用自然语言修改”：生成预览并核对 diff/范围/影响后再应用。');
}

async function analyzeFeedback() {
  const text = String(state.feedback.text || '').trim();
  if (!text) {
    setStatus('warn', '请先输入修改反馈。', 'FEEDBACK_TEXT_REQUIRED');
    render();
    return;
  }
  state.feedback.running = true;
  state.feedback.preview = null;
  state.feedback.result = null;
  state.feedback.error = null;
  state.feedback.applied = null;
  state.feedback.stale = false;
  render();
  const response = await postSpaceAction('feedback', { text, context: { capabilityId: state.activeCapabilityId || null } });
  const result = asObject(response && response.result);
  if (response) {
    state.feedback.result = result;
    const preview = asObject(result.preview);
    if (Object.keys(preview).length) {
      state.feedback.preview = preview;
      if (preview.applyable !== true) {
        setStatus('warn', `已生成修改预览但不允许应用：${asArray(preview.blockers).map((blocker) => blocker.message || blocker.code).join('；') || '范围/结构能力暂不支持，已保留为任务。'}`, (asArray(preview.blockers)[0] || {}).code || '');
      } else {
        setStatus('info', '已生成修改预览：请核对 diff、适用范围、影响与残余事项，再“应用这次修改”。预览阶段不改空间。');
      }
    } else {
      state.feedback.error = { code: 'HCI_PREVIEW_MISSING', message: '服务未返回修改预览（preview 字段）；请稍后重试或使用工程视图。' };
      setStatus('warn', state.feedback.error.message, state.feedback.error.code);
    }
  } else {
    state.feedback.error = state.lastError || { code: 'FEEDBACK_FAILED', message: '生成修改预览失败' };
  }
  state.feedback.running = false;
  render();
}

async function applyPreview() {
  const preview = state.feedback.preview ? asObject(state.feedback.preview) : null;
  if (!preview || preview.applyable !== true || state.feedback.applying) return;
  const generation = asObject(preview.generation);
  const routed = asObject(state.feedback.result);
  const proposal = asObject(routed.proposal) && Object.keys(asObject(routed.proposal)).length ? asObject(routed.proposal) : { route: preview.route, holeId: asObject(preview.target).id };
  const proposalHash = routed.proposalHash || preview.proposalHash || '';
  state.feedback.applying = true;
  render();
  const response = await postSpaceAction('apply-feedback', {
    proposal,
    proposalHash,
    baseWorkingRevision: generation.workingRevision,
    baseWorkingHash: generation.workingHash,
    note: '工作台修改预览应用',
  });
  const result = asObject(response && response.result);
  if (response) {
    state.feedback.applied = { route: result.route || preview.route, label: (asArray(preview.diff)[0] || {}).after || '', reopenPlan: result.reopenPlan || (state.view && state.view.reopenPlan) };
    state.feedback.preview = null;
    state.feedback.result = null;
    state.feedback.stale = false;
    setStatus('ok', '修改已应用：工作草稿前进，已接受基线保持不变；受影响的系统检查已重新排队。');
    await loadWorkbench({ silent: true });
  } else {
    const failure = state.lastError || { code: 'FEEDBACK_APPLY_FAILED', message: '应用修改失败' };
    state.feedback.error = failure;
    if (failure.code === 'CHANGE_WORKING_STALE') {
      state.feedback.stale = true;
      setStatus('warn', '规格已变化：预览基于旧工作版本，不能应用。请重新生成修改预览。', failure.code);
      await loadWorkbench({ silent: true });
    } else if (failure.status === 409 || failure.code === 'SPACE_REVISION_CONFLICT') {
      state.feedback.stale = true;
      setStatus('warn', '工作版本已前进：请刷新后重新生成修改预览再应用。', failure.code || 'SPACE_REVISION_CONFLICT');
      await loadWorkbench({ silent: true });
    } else {
      setStatus('error', failure.message, failure.code);
    }
  }
  state.feedback.applying = false;
  render();
}

/* ---------------- 启动 ---------------- */

function selectProject(project, {newProject = false} = {}) {
  const keepComposer = !state.projectId;
  state.projectId = project;
  state.projectContext++;
  state.loadingProject = Boolean(project) && !newProject;
  state.view = null;
  state.requirementsRelease = null;
  state.comparisonId = null;
  state.activeCapabilityId = '';
  state.trialOperationId = null;
  state.expandedRequirementId = '';
  state.highlightClauseId = '';
  state.highlightSourceIds = [];
  state.pendingFocusTestId = '';
  state.dsl = {loading: false, error: null, view: null, projectId: '', projectContext: -1};
  state.selectedOrderRow = null;
  state.selectedOrderRequirementId = '';
  if (newProject) state.activeView = 'trial';
  persistProject();
  const url = new URL(window.location.href);
  if (project) url.searchParams.set('project', project);
  else url.searchParams.delete('project');
  url.searchParams.delete('target');
  url.searchParams.delete('action');
  if (state.activeView && VIEWS.some(view => view.id === state.activeView)) url.searchParams.set('view', state.activeView);
  else url.searchParams.delete('view');
  history.replaceState(null, '', url);
  renderProjectSelect();
  refs.knowledgePanel?.destroy();
  refs.knowledgePanel = null;
  refs.conversation.resetProject({keepComposer});
  setStatus(project ? 'info' : 'warn', state.loadingProject ? '正在读取工作台视图…'
    : project ? '在需求对话中描述第一条业务流程。' : '请选择项目后打开工作台。');
  render();
}

async function registerNewProject(title) {
  const context = state.projectContext;
  const {project} = await apiJson('/api/projects', {method: 'POST', body: {title}});
  state.projects.push(project);
  if (context === state.projectContext) selectProject(project.id, {newProject: true});
  else renderProjectSelect();
  return project.id;
}

function bind() {
  refs.layout = document.querySelector('.requirements-layout');
  refs.chat = document.getElementById('hci-conversation');
  refs.conversation = mountRequirementsConversation({root: refs.chat, getProject: () => state.projectId,
    getWorkingHash: sessionWorkingHash, getWorking: () => state.view?.workingDraft, createProject: () => registerNewProject('需求项目'), refreshWorkbench: loadWorkbench, api: apiJson});
  refs.chat.addEventListener('requirements-candidate', event => {
    state.comparisonId = event.detail.result?.comparisonId ?? null;
    state.activeView = 'trial';
    render();
  });
  document.getElementById('hci-chat-toggle').addEventListener('click', event => {
    const target = event.currentTarget;
    refs.chat.hidden = !refs.chat.hidden;
    refs.layout.classList.toggle('conversation-closed', refs.chat.hidden);
    target.setAttribute('aria-expanded', String(!refs.chat.hidden));
    target.textContent = refs.chat.hidden ? '展开对话' : '收起对话';
  });
  document.getElementById('hci-new-project').addEventListener('click', async () => {
    const title = window.prompt('项目名称', '需求项目');
    if (title === null) return;
    try {
      const project = await registerNewProject(title.trim() || '需求项目');
      if (project === state.projectId) refs.chat.querySelector('textarea').focus();
    } catch (error) { setStatus('error', error.message, error.code); }
  });
  refs.projectSelect = document.querySelector('[data-testid="hci-project-select"]');
  refs.workingChip = document.querySelector('[data-testid="hci-working-chip"]');
  refs.releaseChip = document.querySelector('[data-testid="hci-release-chip"]');
  refs.baselineChip = document.querySelector('[data-testid="hci-baseline-chip"]');
  refs.primaryBtn = document.querySelector('[data-testid="hci-primary-action"]');
  refs.refreshBtn = document.querySelector('[data-testid="hci-refresh"]');
  refs.engineeringLink = document.querySelector('[data-testid="hci-open-engineering"]');
  refs.status = document.querySelector('[data-testid="hci-status-live"]');
  refs.main = document.querySelector('[data-testid="hci-main"]');
  refs.side = document.getElementById('hci-side');
  refs.capabilityList = document.getElementById('hci-capability-list');
  refs.capCount = document.getElementById('hci-cap-count');
  refs.viewButtons = new Map();
  for (const view of VIEWS) {
    const button = document.querySelector(`[data-testid="${view.testid}"]`);
    if (!button) continue;
    refs.viewButtons.set(view.id, button);
    button.addEventListener('click', () => {
      state.activeView = view.id;
      state.pendingFocusTestId = 'hci-main';
      persistView(view.id);
      render();
      if (state.projectId) void refreshWorkbenchHeader();
    });
  }
  refs.projectSelect.addEventListener('change', () => {
    selectProject(refs.projectSelect.value);
    void refs.conversation.load().catch(error => setStatus('error', error.message, error.code));
    if (state.projectId) void loadWorkbench();
  });
  refs.refreshBtn.addEventListener('click', () => {
    void loadWorkbench();
    if (state.activeView === 'dsl') void loadDsl({force: true});
  });
  refs.primaryBtn.addEventListener('click', () => primaryDispatch());
  window.addEventListener('storage', (event) => {
    if (!event || !event.key || event.key === THEME_KEY) applyTheme();
  });
  applyTheme();
}

function applyTheme() {
  let saved = 'light';
  try {
    saved = localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    saved = 'light';
  }
  document.documentElement.dataset.theme = saved;
  document.documentElement.style.colorScheme = saved;
}

function boot() {
  bind();
  const initial = readStoredProject();
  setStatus('info', '正在读取项目与 HCI 工作台视图…');
  render();
  void (async () => {
    const context = state.projectContext;
    const presentationRequest = apiJson('/ui/space/presentation-reference.json');
    await loadProjects(initial);
    try {
      const presentation = await presentationRequest;
      state.presentation = presentation;
      const deepLink = explicitView();
      if (context === state.projectContext && deepLink) state.activeView = deepLink;
      else if (context === state.projectContext && VIEWS.some(view => view.id === presentation.defaultView)) state.activeView = presentation.defaultView;
      refs.layout.dataset.presentation = `${presentation.id}@${presentation.version}`;
      refs.layout.style.setProperty('--requirements-chat-width', `${Number(presentation.workspace.conversationWidthRem)}rem`);
    } catch (error) {
      if (context === state.projectContext) setStatus('error', error.message, error.code);
    }
    if (context !== state.projectContext) return;
    if (state.projectId) {
      await Promise.all([loadWorkbench({locateTarget: true}), refs.conversation.load().catch(error => setStatus('error', error.message, error.code))]);
      if (context !== state.projectContext) return;
      const pendingKey = `aisep.requirements.inbox.${state.projectId}`;
      const pending = sessionStorage.getItem(pendingKey);
      if (pending) {
        const resumed = await refs.conversation.resumePending();
        if (resumed || await refs.conversation.submit({requestId: `initial.${state.projectId}`, text: pending, intent: 'requirements', topic: '项目总览'})) sessionStorage.removeItem(pendingKey);
      } else await refs.conversation.resumePending();
    }
    else {
      setStatus('info', '发送第一条需求可直接创建项目。');
      render();
    }
  })();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
