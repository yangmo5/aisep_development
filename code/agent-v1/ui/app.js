/* AISEP P1 工作台入口：三栏外壳、项目切换、SSE、对话/预览联动。
   纯浏览器 ESM + 原生 DOM；无构建、无第三方依赖、无外部资源。 */

import { el, clear, icon, timeAgo, prettyJson, openModal, closeModal, toast } from './dom.js';
import { api, ApiError, EventStream } from './api.js';
import { ConversationView } from './conversation.js';
import { ExpenseConversationView } from './expense-conversation.js';
import { RightPane, runStatusLabel } from './panels.js';

const STORAGE_KEY = 'aisep.p1.project';
// 深链参数必须在任何 replaceState 之前捕获：否则等到 mountDemoMode 读取时，
// selectProject 已经把 URL 改写成 ?project=...，深链就静默失效（会打开本机上一次的会话）。
const INITIAL_QUERY = (() => {
  try { return new URLSearchParams(window.location.search); } catch { return new URLSearchParams(); }
})();
const INITIAL_DEMO_SESSION = INITIAL_QUERY.get('demoSession');
const DEMO_SESSION_KEY = 'aisep.rdl.demo.session';
const DEMO_LAST_READY_KEY = 'aisep.rdl.demo.ready';
const SSE_RETRY_LIMIT = 12;

const state = {
  engine: 'v1',
  modelCatalog: null,
  health: null,
  projects: [],
  projectId: '',
  details: null,
  run: null,
  pending: null,
  revisions: [],
  latestCompile: null,
  lastSeq: 0,
  eventsSeen: 0,
  stream: null,
  conn: 'idle',
  reconnectTimer: null,
  reconnectAttempts: 0,
  metaTimer: null,
  sending: false,
  newBelow: 0,
  atBottom: true,
  booted: false,
  demoMounted: false,
  demoView: null,
  previewReady: false,
  previewOpen: false,
  engineeringOpen: false,
};

const refs = {};
const composerDrafts = new Map();
const pendingSends = new Map();
const THEME_KEY = 'aisep.workbench.theme';

function readTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch { /* localStorage 不可用 */ }
  return 'light';
}

function applyTheme(theme, { persist = true } = {}) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;
  if (persist) {
    try { localStorage.setItem(THEME_KEY, next); } catch { /* 忽略 */ }
  }
  if (refs.themeBtn) {
    clear(refs.themeBtn);
    refs.themeBtn.append(icon(next === 'dark' ? 'sun' : 'moon'), document.createTextNode(next === 'dark' ? '浅色主题' : '深色主题'));
    refs.themeBtn.title = next === 'dark' ? '切换到浅色' : '切换到深色';
    refs.themeBtn.setAttribute('aria-label', refs.themeBtn.title);
  }
}

/**
 * 离线演示入口：`/api/health` 声明 demo.enabled 时，把六阶段演示挂到主区域。
 * 普通服务永远不会走到这里，工作台行为不变。
 */
async function mountDemoMode() {
  if (state.demoMounted) return;
  const layout = document.querySelector('.layout');
  if (!layout) return;
  state.demoMounted = true;
  document.body.dataset.demo = '1';
  const host = el('div', { id: 'rdl-demo-root', class: 'rdl-demo-host' });
  layout.append(host);
  try {
    const module = await import('./requirements-demo.js');
    const persist = (session) => {
      try {
        localStorage.setItem(DEMO_SESSION_KEY, session.sessionId);
      } catch { /* 忽略本地存储失败 */ }
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('demoSession', session.sessionId);
        window.history.replaceState(null, '', url);
      } catch { /* 忽略 URL 写入失败 */ }
    };
    const showSession = (session) => {
      // 用户主动开始/继续：新页面挂载后把焦点交给任务标题（一次性）。
      state.demoFocusOnStart = true;
      persist(session);
      if (state.demoView && typeof state.demoView.destroy === 'function') state.demoView.destroy();
      clear(host);
      state.demoView = module.renderRequirementsDemo(host, {
        api, toast, session, onSessionChanged: persist,
        // 从入口点进来（开始/继续）才抢焦点；直接打开深链不抢。
        focusOnStart: state.demoFocusOnStart === true,
      });
      state.demoFocusOnStart = false;
    };
    let stored = null;
    try {
      stored = INITIAL_DEMO_SESSION || localStorage.getItem(DEMO_SESSION_KEY);
    } catch { stored = null; }
    if (stored) {
      try {
        showSession(await api.getJson(`/api/rdl-demo/sessions/${encodeURIComponent(stored)}`));
        return;
      } catch (error) {
        // 不静默清除后假装恢复：明确告诉用户原会话找不到，并给出历史/新会话两条出路。
        module.renderDemoEntry(host, { api, toast, onStarted: showSession });
        host.prepend(el('div', { class: 'rdl-demo-status is-error', role: 'alert', dataset: { demoSessionMissing: stored } },
          el('p', { text: `原会话在此服务找不到（${error.message}）。可能是换了服务实例或数据目录；本次试用数据不在这个服务里。` }),
          el('p', { text: '你可以在下面继续一个历史试用，或开始新的试用；旧的浏览器地址已不会自动恢复。' }),
        ));
        try { localStorage.removeItem(DEMO_SESSION_KEY); } catch { /* 忽略 */ }
        return;
      }
    }
    module.renderDemoEntry(host, { api, toast, onStarted: showSession });
  } catch (error) {
    host.append(el('p', { class: 'rdl-demo-status is-error', text: `演示视图加载失败：${error.message}` }));
  }
}

function boot() {
  buildShell();
  refs.expense = new ExpenseConversationView({root: refs.expensePane, layout: refs.layout, toggle: refs.expenseToggle,
    onReference: addKnowledgeReference, onLayoutChange: syncProjectPreview, toast});
  refs.conversation = new ConversationView({
    root: refs.chatInner,
    scrollContainer: refs.chatScroll,
    getProjectId: () => state.projectId,
    onAnswer: answerQuestion,
    onOpenSnapshot: openSnapshot,
    onStreamChanged: handleStreamChanged,
    onToast: toast,
    onOpenPreview: anchor => openProjectPane('preview', {restoreTo: anchor}),
    onKnowledgeCard: card => refs.expense.renderCard(card),
    onOpenKnowledge: (ref, anchor) => void refs.expense.open(ref.cardId, {anchor, side: ref.side, objectId: ref.objectId}),
  });
  refs.pane = new RightPane({ root: refs.right, toast });
  const openVerification = () => openProjectPane(state.engine === 'v2' && refs.engine2 ? 'status' : 'verification', {engineering: true});
  document.addEventListener('aisep:open-status', openVerification);
  document.addEventListener('aisep:engine2-show-status', openVerification);
  document.addEventListener('aisep:project-updated', () => {
    if (state.projectId) scheduleMetaRefresh();
  });
  refs.conversation.reset();
  bindComposer();
  bindGlobal();
  renderAll();
  loadHealth();
  loadProjects({ restore: true });
  void loadModelCatalog();
  refs.modelTrigger.addEventListener('click', () => toggleModelPanel());
  document.addEventListener('click', (event) => { if (refs.modelPanel && !refs.modelPanel.hidden && !refs.modelPanel.contains(event.target) && !refs.modelTrigger.contains(event.target)) closeModelPanel(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeModelPanel(); });
  window.setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    loadHealth({ silent: true });
  }, 60000);
}

/* ---------------- 外壳 ---------------- */

function setSidebarOpen(open) {
  document.body.classList.toggle('sidebar-open', Boolean(open));
  if (refs.sidebarScrim) refs.sidebarScrim.hidden = !open;
  if (refs.sidebar) refs.sidebar.inert = window.innerWidth <= 980 && !open;
  if (refs.menuBtn) {
    const expanded = window.innerWidth <= 980 ? open : !refs.layout.classList.contains('projects-collapsed');
    refs.menuBtn.setAttribute('aria-expanded', String(expanded));
    refs.menuBtn.title = expanded ? '收起项目列表' : '打开项目列表';
    refs.menuBtn.setAttribute('aria-label', refs.menuBtn.title);
  }
}

function toggleProjectList() {
  if (window.innerWidth <= 980) setSidebarOpen(!document.body.classList.contains('sidebar-open'));
  else {
    refs.layout.classList.toggle('projects-collapsed');
    setSidebarOpen(false);
  }
}

function syncProjectPreview() {
  const expense = refs.layout.classList.contains('expense-project');
  const expenseOpen = refs.layout.classList.contains('expense-open');
  if (expenseOpen) state.engineeringOpen = false;
  const open = !expenseOpen && (expense ? state.engineeringOpen : state.previewOpen);
  refs.layout.classList.toggle('project-pane-open', open);
  refs.right.classList.toggle('project-engineering', state.engineeringOpen);
  refs.right.classList.toggle('has-project-prototype', state.previewReady);
  refs.standardToggle.hidden = expense || !state.previewReady || open;
  refs.right.hidden = !open;
  refs.chat.inert = window.innerWidth <= 980 && (open || expenseOpen) &&
    !document.body.classList.contains('new-session-mode');
  updateBanner();
}

function openProjectPane(tab, {engineering = false, restoreTo = document.activeElement} = {}) {
  if (!state.projectId) return;
  if (refs.layout.classList.contains('expense-project')) refs.expense.closePreview(false);
  state.previewOpen = true;
  state.engineeringOpen = engineering;
  refs.previewAnchor = restoreTo;
  const panel = state.engine === 'v2' && refs.engine2 ? refs.engine2 : refs.pane;
  panel.setActiveTab(tab);
  syncProjectPreview();
  refs.rightClose.focus({preventScroll: true});
}

function openSpecification() {
  const anchor = refs.projectOptions.querySelector('summary');
  if (refs.layout.classList.contains('expense-project')) {
    void refs.expense.open(refs.expense.overview?.currentCardId, {tab: 'spec', anchor});
  } else openProjectPane('specification', {restoreTo: anchor});
}

function closeProjectPane() {
  state.previewOpen = false;
  state.engineeringOpen = false;
  syncProjectPreview();
  const anchor = refs.previewAnchor;
  const target = anchor?.isConnected && anchor.getClientRects().length ? anchor
    : refs.standardToggle.hidden ? refs.projectOptions?.querySelector('summary') : refs.standardToggle;
  target?.focus();
}

const PANEL_LAYOUT_KEY = 'aisep.layout.v1';

function readPanelWidths() {
  try { return JSON.parse(window.localStorage.getItem(PANEL_LAYOUT_KEY) || 'null'); } catch { return null; }
}

function writePanelWidths(widths) {
  try { window.localStorage.setItem(PANEL_LAYOUT_KEY, JSON.stringify(widths)); } catch { /* ignore */ }
}

function setPanelWidths(sidebar, right, { persist = true } = {}) {
  if (!refs.layout || !refs.sidebar || !refs.right) return;
  refs.layout.style.setProperty('--sidebar-width', `${Math.round(sidebar)}px`);
  refs.layout.style.setProperty('--right-width', `${Math.round(right)}px`);
  if (persist) writePanelWidths({ sidebar: Math.round(sidebar), right: Math.round(right) });
}

function currentPanelWidths() {
  const sidebar = refs.sidebar?.getBoundingClientRect().width || Number.parseInt(refs.layout?.style.getPropertyValue('--sidebar-width'), 10) || 224;
  const visiblePane = refs.expensePane && !refs.expensePane.hidden ? refs.expensePane : refs.right;
  const right = visiblePane?.getBoundingClientRect().width || Number.parseInt(refs.layout?.style.getPropertyValue('--right-width'), 10) || 520;
  return { sidebar, right };
}

function resetPanelWidths() {
  if (!refs.layout) return;
  const width = refs.layout.getBoundingClientRect().width;
  const right = Math.max(380, Math.min(620, Math.round(width * 0.42)));
  refs.layout.style.setProperty('--sidebar-width', '224px');
  refs.layout.style.setProperty('--right-width', `${right}px`);
  writePanelWidths({ sidebar: 224, right });
}

function setupSplitter(element, side) {
  if (!element) return;
  let drag = null;
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const widths = currentPanelWidths();
    drag = { startX: event.clientX, sidebar: widths.sidebar, right: widths.right };
    element.setPointerCapture?.(event.pointerId);
    document.body.classList.add('is-resizing');
  });
  element.addEventListener('pointermove', (event) => {
    if (!drag || !refs.layout) return;
    const layoutWidth = refs.layout.getBoundingClientRect().width;
    const dx = event.clientX - drag.startX;
    if (side === 'left') {
      const max = Math.min(420, layoutWidth - drag.right - 440);
      const next = Math.max(180, Math.min(max, drag.sidebar + dx));
      setPanelWidths(next, drag.right);
    } else {
      const max = Math.max(360, Math.min(900, layoutWidth - drag.sidebar - 420));
      const next = Math.max(360, Math.min(max, drag.right - dx));
      setPanelWidths(drag.sidebar, next);
    }
  });
  const stop = () => {
    if (!drag) return;
    drag = null;
    document.body.classList.remove('is-resizing');
  };
  element.addEventListener('pointerup', stop);
  element.addEventListener('pointercancel', stop);
  element.addEventListener('dblclick', resetPanelWidths);
}

function initPanelResizing() {
  if (!refs.layout) return;
  const saved = readPanelWidths();
  if (saved && Number.isFinite(saved.sidebar) && Number.isFinite(saved.right)) {
    setPanelWidths(saved.sidebar, saved.right, { persist: false });
  } else {
    requestAnimationFrame(() => {
      if (!refs.layout) return;
      const widths = currentPanelWidths();
      const layoutWidth = refs.layout.getBoundingClientRect().width;
      const right = layoutWidth > 0 ? Math.max(380, Math.min(620, Math.round(layoutWidth * 0.42))) : widths.right;
      refs.layout.style.setProperty('--sidebar-width', '224px');
      refs.layout.style.setProperty('--right-width', `${right}px`);
    });
  }
  setupSplitter(refs.sidebarSplitter, 'left');
  setupSplitter(refs.rightSplitter, 'right');
  window.addEventListener('resize', () => {
    if (!refs.layout) return;
    const widths = currentPanelWidths();
    const layoutWidth = refs.layout.getBoundingClientRect().width;
    if (layoutWidth <= 980) return;
    const maxRight = Math.max(360, Math.min(900, layoutWidth - widths.sidebar - 420));
    if (widths.right > maxRight) setPanelWidths(widths.sidebar, maxRight, { persist: false });
  });
}

function buildShell() {
  const root = document.getElementById('app');
  clear(root);
  root.className = 'app';

  refs.healthChip = el('span', { class: 'chip health-chip', title: '服务健康状态' }, el('span', { class: 'dot' }), el('span', { text: '连接检查中…' }));
  refs.modelChip = el('span', { class: 'chip model-chip', title: '模型配置状态' }, el('span', { class: 'dot' }), el('span', { text: '模型状态未知' }));
  refs.connChip = el('span', { class: 'chip conn-chip', title: '事件流连接状态' }, el('span', { class: 'dot' }), el('span', { text: '未连接' }));

  refs.menuBtn = el('button', { class: 'btn ghost small menu-btn', type: 'button', 'aria-controls': 'project-list-pane',
    on: { click: toggleProjectList } }, icon('menu'));
  refs.libraryLink = el('a', { class: 'workspace-option', href: '/ui/knowledge/index.html?view=library', target: '_blank', rel: 'noopener' }, '工程模板库');
  refs.themeBtn = el('button', { class: 'workspace-option theme-btn', type: 'button', on: { click: () => applyTheme(readTheme() === 'dark' ? 'light' : 'dark') } });
  refs.settings = el('details', { class: 'workspace-menu' },
    el('summary', { class: 'btn ghost small', text: '设置' }),
    el('div', { class: 'workspace-menu-panel' },
      refs.libraryLink,
      el('button', { class: 'workspace-option', type: 'button', on: { click: openModelConfig } }, '模型配置'),
      refs.themeBtn,
      el('button', { class: 'workspace-option', type: 'button', on: { click: () => void loadProjects() } }, '刷新项目列表'),
      el('button', { class: 'workspace-option', type: 'button', dataset: { trialHelp: 'open' }, on: { click: openTrialHelp } }, '图书馆离线试用'),
      el('details', { class: 'workspace-diagnostics' }, el('summary', { text: '服务状态' }),
        refs.connChip, refs.healthChip, refs.modelChip,
        el('button', { class: 'workspace-option', type: 'button', on: { click: () => void loadHealth() } }, '重新检查连接'))));
  const topbar = el('header', { class: 'topbar workspace-topbar' },
    refs.menuBtn,
    el('div', { class: 'brand' }, el('span', { class: 'brand-name', text: 'AISEP' })),
    el('span', { class: 'topbar-spacer' }),
    refs.settings,
  );
  refs.settings.addEventListener('click', event => {
    if (event.target.closest('.workspace-option') && !event.target.closest('.workspace-diagnostics')) {
      refs.settings.open = false;
      if (refs.settings.contains(document.activeElement)) refs.settings.querySelector('summary').focus();
    }
  });

  refs.bannerText = el('div', { class: 'banner-text' });
  refs.bannerAction = el('button', { class: 'btn ghost small', type: 'button', hidden: true }, '处理');
  refs.banner = el('div', { class: 'banner', hidden: true }, icon('warn'), refs.bannerText, refs.bannerAction);

  /* 左侧：项目列表 */
  refs.newSessionRow = el('div', { class: 'project-item draft-item', hidden: true, title: '新会话', on: { click: () => { if (refs.newSessionIdea) refs.newSessionIdea.focus(); } } },
    el('span', { class: 'p-title', text: '新会话' }),
  );
  refs.projectList = el('div', { class: 'sidebar-list' });
  refs.projectEmpty = el('div', { class: 'sidebar-hint', text: '还没有项目' });
  const sidebar = el('aside', { class: 'sidebar', id: 'project-list-pane', 'aria-label': '项目列表' },
    el('div', { class: 'sidebar-head' },
      el('span', { class: 'sidebar-title', text: '项目' }),
      el('button', { class: 'btn small', type: 'button', title: '新建项目', on: { click: () => openNewSession() } }, icon('plus'), '新建'),
    ),
    refs.newSessionRow,
    refs.projectList,
    refs.projectEmpty,
  );
  refs.sidebar = sidebar;

  /* 中间：对话 */
  refs.chatTitle = el('h1', { class: 'chat-title', text: '项目对话' });
  refs.renameTitleBtn = el('button', { class: 'workspace-option', type: 'button', on: renameCurrentProject }, '重命名项目');
  refs.stageChip = el('span', { class: 'chip stage-chip', hidden: true });
  refs.runChip = el('span', { class: 'chip', hidden: true });
  refs.runId = el('span', { class: 'run-id', text: '' });
  refs.stopBtn = el('button', { class: 'btn danger small', type: 'button', hidden: true, on: { click: () => stopRun() } }, icon('stop'), '停止');
  refs.refreshBtn = el('button', { class: 'workspace-option', type: 'button', on: { click: () => void refreshProjectMeta({ force: true }) } }, '刷新项目状态');

  refs.chatScroll = el('div', { class: 'chat-scroll' });
  refs.chatInner = el('div', { class: 'chat-inner' });
  refs.jumpBtn = el('button', { type: 'button', hidden: true }, '有新内容 ↓');
  refs.jumpBtn.addEventListener('click', () => scrollToBottom(true));
  refs.jumpWrap = el('div', { class: 'jump-bottom', hidden: true }, refs.jumpBtn);
  refs.chatScroll.append(refs.chatInner, refs.jumpWrap);
  refs.chatScroll.addEventListener('scroll', updateAtBottom, { passive: true });

  refs.textarea = el('textarea', { rows: '2', 'aria-label': '项目消息', placeholder: '描述业务需求，或继续提出修改…' });
  refs.pendingImages = [];
  refs.attachments = el('div', { class: 'composer-attachments', hidden: true });
  refs.knowledgeRefHost = el('div', { class: 'expense-composer-ref', hidden: true });
  refs.fileInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true });
  refs.attachBtn = el('button', { class: 'btn ghost small', type: 'button', title: '上传截图并圈注', on: { click: () => refs.fileInput.click() } }, icon('image'));
  refs.fileInput.addEventListener('change', () => {
    const file = refs.fileInput.files && refs.fileInput.files[0];
    refs.fileInput.value = '';
    if (file) void openAnnotationEditor(file);
  });
  refs.modelTrigger = el('button', { class: 'model-trigger', type: 'button', title: '选择模型与思考强度' });
  refs.modelTrigger.append(el('span', { class: 'model-trigger-label', text: '选择模型' }), el('span', { class: 'model-trigger-caret', text: '▾' }));
  refs.modelPanel = el('div', { class: 'model-panel', hidden: true });
  refs.modelPanel.addEventListener('click', (event) => event.stopPropagation());
  document.body.appendChild(refs.modelPanel);
  refs.modelControls = el('div', { class: 'composer-model' }, refs.modelTrigger);
  refs.sendBtn = el('button', { class: 'btn primary', type: 'submit' }, icon('send'), '发送');
  refs.composerHint = el('span', { class: 'hint-strong', text: '未选择项目' });
  // 需求台账「引用」：把 REQ/页面引用插入输入框，保留用户已有草稿。
  document.addEventListener('aisep:change-continue', () => {
  syncChangeCard();
  refs.conversation.setChangeConfirmation(null);
  refs.textarea.focus();
});
document.addEventListener('aisep:change-close', async () => {
  if (!state.projectId) return;
  try {
    await api.postJson(`/api/projects/${encodeURIComponent(state.projectId)}/change-close`, {});
    toast('已结束本轮变更', 'success', 3200);
    await selectProject(state.projectId);
  } catch (cause) {
    toast((cause && cause.message) || '结束变更失败', 'danger');
  }
});

document.addEventListener('aisep:quote', (event) => {
    const quote = event && event.detail ? event.detail.text : '';
    if (typeof quote !== 'string' || !quote.trim()) return;
    const current = refs.textarea.value.trimEnd();
    refs.textarea.value = current ? `${current}\n\n${quote}` : quote;
    refs.textarea.focus();
    refs.textarea.setSelectionRange(refs.textarea.value.length, refs.textarea.value.length);
    toast('已引用到输入框，可补充修改意见后发送', 'info', 2500);
  });
  const composer = el('form', { class: 'composer', on: { submit: (event) => { event.preventDefault(); sendMessage(); } } },
    refs.attachments,
    refs.knowledgeRefHost,
    el('div', { class: 'composer-entry' }, refs.textarea,
      el('div', { class: 'composer-actions' }, refs.modelControls, refs.attachBtn, refs.fileInput, refs.sendBtn)),
  );
  const composerWrap = el('div', { class: 'composer-wrap' },
    composer,
    el('div', { class: 'composer-hint' },
      refs.composerHint,
      el('span', { text: 'Enter 发送 · Shift+Enter 换行' }),
    ),
  );

  refs.newSessionIdea = el('textarea', {
    class: 'ns-composer-input',
    rows: '2',
    'aria-label': '描述第一条业务流程',
    placeholder: '在这里说说，哪个角色要完成什么业务？',
  });
  refs.newSessionStart = el('button', { class: 'btn primary ns-start', type: 'button', on: { click: () => void createProjectFromNewSession() } }, '发送');
  refs.newSessionBack = el('button', { class: 'btn ghost small', type: 'button', hidden: true, on: { click: () => closeNewSession() } }, '返回');
  refs.newSessionMode = el('select', { class: 'ns-mode-select', 'aria-label': '交付模式' },
    el('option', { value: 'requirements', text: '需求工作台' }),
    el('option', { value: 'strict', text: '严格交付（旧版入口）' }),
    el('option', { value: 'fast', text: '快速草稿（跳过重复评审，更快）' }),
  );
  refs.newSessionMode.value = 'requirements';

  const nsSuggestions = el('div', { class: 'ns-suggestions' });
  for (const template of [
    { title: '差旅报销', idea: '做一个员工报销工具' },
    { title: '采购入库', idea: '为华东公司做采购入库流程：采购员下单，仓库按到货数量收货，财务核对订单、入库单和发票。' },
  ]) {
    nsSuggestions.appendChild(el('button', {
      class: 'ns-suggestion',
      type: 'button',
      on: {
        click: () => {
          if (template.idea) refs.newSessionIdea.value = template.idea;
          refs.newSessionIdea.focus();
        },
      },
    }, template.title));
  }
  refs.newSessionIdea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void createProjectFromNewSession();
    }
  });

  refs.newSession = el('section', { class: 'new-session', hidden: true },
    el('div', { class: 'new-session-inner' },
      el('div', { class: 'ns-top' }, refs.newSessionBack),
      el('h1', { class: 'ns-title', text: '从一条业务流程开始' }),
      el('p', { class: 'ns-desc', text: '例如，先用一张差旅报销单跑通员工提交、审批和付款。' }),
      el('form', {
        class: 'ns-composer',
        on: { submit: (event) => { event.preventDefault(); void createProjectFromNewSession(); } },
      },
        refs.newSessionIdea,
        el('div', { class: 'ns-actions' },
          el('span', { class: 'ns-hint', text: 'Enter 发送 · Shift+Enter 换行' }),
          refs.newSessionStart,
        ),
      ),
      nsSuggestions,
      el('details', { class: 'ns-options' }, el('summary', { text: '生成设置' }), refs.newSessionMode),
    ),
  );

  refs.expenseToggle = el('button', { class: 'btn ghost small', type: 'button', hidden: true, 'aria-controls': 'expense-preview' }, '打开原型');
  refs.standardToggle = el('button', { class: 'btn ghost small', type: 'button', hidden: true, 'aria-controls': 'project-preview',
    on: { click: () => openProjectPane('preview') } }, '打开原型');
  refs.spaceLink = el('a', { class: 'workspace-option', href: '/ui/space/workbench.html', target: '_blank', rel: 'noopener' }, '需求空间');
  refs.dslLink = el('a', { class: 'workspace-option', href: '/ui/space/workbench.html?view=dsl', target: '_blank', rel: 'noopener' }, 'DSL 语义视图');
  refs.projectOptions = el('details', { class: 'workspace-menu', hidden: true },
    el('summary', { class: 'btn ghost small', text: '项目详情' }),
    el('div', { class: 'workspace-menu-panel' },
      el('button', { class: 'workspace-option', type: 'button', on: { click: openSpecification } }, '打开规格'),
      refs.spaceLink,
      refs.dslLink,
      el('button', { class: 'workspace-option', type: 'button', on: { click: () => openProjectPane('trajectory', {engineering: true, restoreTo: refs.projectOptions.querySelector('summary')}) } }, '工程记录'),
      refs.renameTitleBtn,
      refs.refreshBtn,
      el('div', { class: 'workspace-project-meta' }, refs.stageChip, refs.runId)));
  refs.projectOptions.addEventListener('click', event => {
    if (event.target.closest('.workspace-option')) {
      refs.projectOptions.open = false;
      if (refs.projectOptions.contains(document.activeElement)) refs.projectOptions.querySelector('summary').focus();
    }
  });
  const chat = el('section', { class: 'chat' },
    el('header', { class: 'chat-head' },
      refs.chatTitle,
      refs.runChip,
      el('span', { class: 'spacer' }),
      refs.stopBtn,
      refs.expenseToggle,
      refs.standardToggle,
      refs.projectOptions,
    ),
    refs.chatScroll,
    composerWrap,
    refs.newSession,
  );

  refs.chat = chat;
  refs.rightClose = el('button', { class: 'btn ghost small', type: 'button', on: {click: closeProjectPane} }, '收起');
  refs.right = el('section', { class: 'right', id: 'project-preview', 'aria-label': '项目预览' },
    el('div', { class: 'workspace-pane-head' }, el('span', { text: '项目预览' }), refs.rightClose));
  refs.expensePane = el('aside', { class: 'expense-preview', id: 'expense-preview', 'aria-label': '报销项目预览', hidden: true });
  refs.sidebarScrim = el('div', { class: 'sidebar-scrim', hidden: true, on: { click: () => setSidebarOpen(false) } });
  refs.sidebarSplitter = el('div', { class: 'splitter splitter-left', title: '拖动调整项目栏宽度，双击重置', role: 'separator', 'aria-orientation': 'vertical' });
  refs.rightSplitter = el('div', { class: 'splitter splitter-right', title: '拖动调整预览面板宽度，双击重置', role: 'separator', 'aria-orientation': 'vertical' });
  const layout = el('main', { class: 'layout workspace-layout' }, sidebar, chat, refs.right, refs.expensePane, refs.sidebarSplitter, refs.rightSplitter);
  refs.layout = layout;
  syncProjectPreview();
  root.append(topbar, refs.banner, refs.sidebarScrim, layout);
  initPanelResizing();
  setSidebarOpen(false);
  window.addEventListener('resize', () => {
    setSidebarOpen(window.innerWidth <= 980 && document.body.classList.contains('sidebar-open'));
    syncProjectPreview();
  });
  applyTheme(readTheme(), { persist: false });
  renderConnection();
  renderHealth();
}

window.addEventListener('aisep:insert-composer', (event) => {
  const text = event && event.detail ? String(event.detail.text || '') : '';
  if (!text || !refs.textarea) return;
  const current = refs.textarea.value.trimEnd();
  refs.textarea.value = current ? `${current}\n\n${text}` : text;
  refs.textarea.focus();
  refs.textarea.setSelectionRange(refs.textarea.value.length, refs.textarea.value.length);
});

function bindComposer() {
  refs.textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });
  refs.textarea.addEventListener('input', () => autosizeTextarea());
}

function autosizeTextarea() {
  refs.textarea.style.height = 'auto';
  refs.textarea.style.height = `${Math.min(refs.textarea.scrollHeight, 150)}px`;
}

function bindGlobal() {
  document.addEventListener('click', event => {
    for (const menu of [refs.settings, refs.projectOptions]) {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    for (const menu of [refs.settings, refs.projectOptions]) {
      if (menu.open && menu.contains(document.activeElement)) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    }
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    if (reason instanceof ApiError) return;
    const message = reason && reason.message ? reason.message : '发生未处理错误';
    toast(message, 'danger');
  });
  window.addEventListener('online', () => loadHealth({ silent: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadHealth({ silent: true });
  });
}

/* ---------------- 状态渲染 ---------------- */

function renderAll() {
  renderProjects();
  renderChatHeader();
  renderHealth();
  renderConnection();
  renderComposerState();
}

function renderHealth() {
  const health = state.health;
  if (!health) {
    setChip(refs.healthChip, '', '服务状态未知');
    setChip(refs.modelChip, '', '模型状态未知');
    return;
  }
  if (health.ok) {
    setChip(refs.healthChip, 'ok', `服务正常${health.version ? ` · v${health.version}` : ''}`);
  } else {
    setChip(refs.healthChip, 'bad', '服务异常');
  }
  if (health.modelConfigured) {
    const where = health.baseUrlHost ? ` · ${health.baseUrlHost}` : '';
    setChip(refs.modelChip, 'ok', `模型 ${health.model || '已配置'}${where}`);
    refs.modelChip.title = `模型：${health.model || '已配置'}\n端点：${health.baseUrlHost || '未提供'}`;
  } else {
    setChip(refs.modelChip, state.health.demo?.enabled ? '' : 'bad', state.health.demo?.enabled ? '离线示例（不调用模型）' : '未配置模型');
  }
  updateBanner();
  if (health.demo?.enabled) void mountDemoMode();
}

function openTrialHelp() {
  openModal({
    title: '图书馆离线试用',
    body: el('div', { class: 'trial-help' },
      el('p', { text: '试用是一个独立的离线小程序，使用自己的本机数据目录；它不读生产配置，也不会调用模型。' }),
      el('ol', { class: 'trial-help-steps' },
        el('li', { text: '在桌面（或开始菜单）找到名为“AISEP 图书馆试用”的快捷方式——图标是这个示例的专用入口。' }),
        el('li', { text: '双击它。会打开一个新的浏览器窗口，地址仅在本机 127.0.0.1 上，端口是固定的，所以刷新和重启后还能恢复上次的试用。' }),
        el('li', { text: '如果你没有这个快捷方式，请让维护者运行 agent-v1/scripts/install-rdl-trial-shortcut.ps1 安装它；不要自己改端口。' }),
      ),
      el('p', { class: 'trial-help-note', text: '为什么这里不能直接启动：浏览器不能运行本机命令；给一个点了没反应的“启动”按钮会误导你，所以这里只给真实入口。' }),
    ),
    actions: [{ label: '知道了', primary: true, onClick: () => closeModal() }],
  });
}

function setChip(chip, tone, text) {
  chip.classList.remove('is-ok', 'is-warn', 'is-bad');
  if (tone) chip.classList.add(`is-${tone}`);
  const label = chip.querySelector('span:last-child');
  if (label) label.textContent = text;
}

function renderConnection() {
  const conn = state.conn;
  const tones = { connected: 'ok', connecting: 'warn', reconnecting: 'warn', offline: 'bad', idle: '' };
  const labels = { connected: '事件流已连接', connecting: '正在连接事件流…', reconnecting: '事件流重连中…', offline: '事件流已断开', idle: '未连接事件流' };
  setChip(refs.connChip, tones[conn] || '', labels[conn] || '未连接事件流');
  updateBanner();
}

function updateBanner() {
  const problems = [];
  // 离线演示模式：中性说明代替“缺模型所以不能用”的阻断式横幅。
  if (state.health && state.health.demo && state.health.demo.enabled) {
    if (state.conn === 'offline' || state.conn === 'reconnecting') {
      problems.push({ tone: 'warn', text: '事件流未连接；演示动作仍可通过 HTTP 完成，刷新可恢复。' });
    }
    const first = problems[0];
    if (!first) {
      refs.banner.hidden = true;
      return;
    }
    refs.banner.hidden = false;
    refs.banner.classList.toggle('is-danger', first.tone === 'danger');
    refs.bannerText.textContent = problems.map((item) => item.text).join('  ');
    refs.bannerAction.hidden = true;
    return;
  }
  const modelMissing = state.health && !state.health.modelConfigured && !refs.layout.classList.contains('expense-project');
  const connBad = state.conn === 'offline' || state.conn === 'reconnecting';
  if (modelMissing) {
    problems.push({
      tone: 'warn',
      text: '通用原型生成需要配置模型。差旅报销可从项目对话直接试用。',
    });
  }
  if (connBad) {
    problems.push({
      tone: 'info',
      text: state.conn === 'reconnecting'
        ? '事件流连接中断，正在自动重连并从轨迹补齐错过的历史事件…'
        : '事件流已断开。可以手动刷新项目状态；恢复连接后会自动补齐轨迹。',
    });
  }
  if (!state.health && state.conn === 'idle' && state.booted) {
    problems.push({ tone: 'info', text: '尚未连上本地服务。请确认 server 正在 127.0.0.1:5185 运行。' });
  }
  if (!problems.length) {
    refs.banner.hidden = true;
    return;
  }
  const first = problems[0];
  refs.banner.hidden = false;
  refs.banner.classList.toggle('is-danger', first.tone === 'danger');
  refs.bannerText.textContent = problems.map((item) => item.text).join('  ');
  refs.bannerAction.hidden = true;
}

function renderProjects() {
  clear(refs.projectList);
  const projects = state.projects;
  refs.projectEmpty.hidden = projects.length > 0;
  for (const project of projects) {
    const active = project.id === state.projectId;
    const meta = el('span', { class: 'p-meta' },
      el('span', { text: timeAgo(project.updatedAt) || '—' }),
    );
    const item = el('button', {
      class: `project-item${active ? ' is-active' : ''}`,
      type: 'button',
      title: project.title || project.id,
      dataset: { projectId: project.id },
      'aria-current': active ? 'true' : 'false',
    },
      el('span', { class: 'p-title', text: project.title || project.id }),
      meta,
    );
    item.addEventListener('click', () => {
      if (document.body.classList.contains('new-session-mode') && refs.newSessionIdea && refs.newSessionIdea.value.trim()) {
        if (!window.confirm('放弃当前新会话内容？')) return;
      }
      selectProject(project.id);
    });
    refs.projectList.appendChild(item);
  }
}

function renderChatHeader() {
  const details = state.details;
  const project = details && details.project ? details.project : null;
  refs.chatTitle.textContent = project ? (project.title || project.id) : '项目对话';
  refs.projectOptions.hidden = !project;
  const query = new URLSearchParams(project ? {project: project.id} : {});
  refs.spaceLink.href = `/ui/space/workbench.html${project ? `?${query}` : ''}`;
  refs.dslLink.href = `/ui/space/workbench.html?${project ? new URLSearchParams({project: project.id, view: 'dsl'}) : new URLSearchParams({view: 'dsl'})}`;
  refs.libraryLink.href = `/ui/knowledge/index.html?${new URLSearchParams({view: 'library', ...(project && {pid: project.id})})}`;
  if (refs.stageChip) {
    const stage = project && project.stage ? `Iter ${project.iteration || 1} · ${project.stage}${project.stageName ? ` ${project.stageName}` : ''}` : '';
    refs.stageChip.hidden = !stage;
    refs.stageChip.textContent = stage;
  }
  const run = state.run;
  if (run && run.id) {
    const status = run.status || 'running';
    const tone = status === 'running' || status === 'waiting_user' ? 'warn' : status === 'completed' ? 'ok' : 'bad';
    refs.runChip.hidden = status === 'completed';
    setChip(refs.runChip, tone, runStatusLabel(status));
    refs.runId.textContent = run.id;
    refs.stopBtn.hidden = !(status === 'running' || status === 'waiting_user');
  } else {
    refs.runChip.hidden = true;
    refs.runId.textContent = '';
    refs.stopBtn.hidden = true;
  }
  renderComposerState();
}

function renameCurrentProject() {
  const project = (state.details && state.details.project) || state.projects.find((item) => item.id === state.projectId);
  if (!project) return;
  const input = el('input', { class: 'title-input', type: 'text', maxlength: '120', value: project.title || '' });
  const error = el('div', { class: 'ir-result is-bad' });
  const modal = openModal({
    title: '重命名会话',
    body: el('div', { class: 'title-form' },
      el('label', { class: 'title-form-label', text: '标题' }),
      input,
      error,
    ),
    actions: [
      { label: '取消', onClick: () => modal.close() },
      {
        label: '保存',
        primary: true,
        onClick: async () => {
          const title = input.value.replace(/\s+/g, ' ').trim();
          if (!title) {
            error.textContent = '标题不能为空';
            return;
          }
          try {
            const data = await api.putJson(`/api/projects/${encodeURIComponent(project.id)}/title`, { title });
            if (state.details && state.details.project) state.details.project.title = data.project.title;
            const item = state.projects.find((row) => row.id === project.id);
            if (item) item.title = data.project.title;
            renderProjects();
            renderChatHeader();
            modal.close();
            toast('会话已重命名', 'success');
          } catch (cause) {
            error.textContent = (cause && cause.message) || '重命名失败';
          }
        },
      },
    ],
  });
  window.requestAnimationFrame(() => { input.focus(); input.select(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      modal.modal.querySelector('.modal-foot .btn.primary')?.click();
    }
  });
}

function renderComposerState() {
  const hasProject = Boolean(state.projectId);
  const run = state.run;
  const blocked = run?.status === 'blocked';
  refs.textarea.disabled = !hasProject;
  refs.sendBtn.disabled = !hasProject || state.sending || blocked;
  if (refs.attachBtn) refs.attachBtn.disabled = !hasProject || state.sending;
  if (!hasProject) refs.composerHint.textContent = '';
  else if (blocked) refs.composerHint.textContent = run.error || 'Execution state must be reconciled before another writer can start.';
  else if (run && (run.status === 'running' || run.status === 'waiting_user')) {
    refs.composerHint.textContent = run.status === 'waiting_user' ? '等待你回答上方问题，或停止本轮' : '本轮运行中，新消息会在结束后发送';
  } else {
    refs.composerHint.textContent = '';
  }
}

/* ---------------- 健康 & 项目列表 ---------------- */

async function loadHealth({ silent = false } = {}) {
  try {
    const health = await api.getJson('/api/health');
    state.health = health;
    state.booted = true;
    if (health && health.engine === 'v2') void applyEngine('v2');
    renderHealth();
  } catch (cause) {
    state.health = null;
    state.booted = true;
    if (!silent) toast((cause && cause.message) || '健康检查失败', 'danger');
    renderHealth();
    updateBanner();
  }
}

/**
 * AISEP 2.0：health.engine === 'v2' 时切换 v2 工作台。
 * - body[data-engine="v2"] 由 CSS 隐藏 legacy 右侧 tabs（不删 DOM）；
 * - 动态 import engine2.js 并 mount，对话流同步切换 v2 卡片渲染；
 * - 加载失败回退 v1 界面，不影响既有行为。
 */
async function applyEngine(engine) {
  if (engine !== 'v2' || state.engine === 'v2') return;
  state.engine = 'v2';
  document.body.dataset.engine = 'v2';
  if (refs.conversation && typeof refs.conversation.setEngine === 'function') refs.conversation.setEngine('v2');
  try {
    const module = await import('./engine2.js');
    if (state.engine !== 'v2') return;
    refs.engine2 = module.mountEngine2({
      root: refs.right,
      toast,
      getProjectId: () => state.projectId,
      getDetails: () => state.details,
    });
    if (state.details) refs.engine2.setProject(state.details);
  } catch (error) {
    console.warn('engine2 mount failed', error);
    state.engine = 'v1';
    refs.engine2 = null;
    delete document.body.dataset.engine;
    if (refs.conversation && typeof refs.conversation.setEngine === 'function') refs.conversation.setEngine('v1');
    toast('v2 面板加载失败，已回退为 v1 界面', 'danger', 5200);
  }
}

async function loadProjects({ restore = false } = {}) {
  try {
    const data = await api.getJson('/api/projects');
    state.projects = Array.isArray(data.projects) ? data.projects.slice() : [];
    if (state.projectId && !state.projects.some((project) => project.id === state.projectId)) {
      closeStream();
      state.projectId = '';
      state.details = null;
      state.run = null;
      state.pending = null;
      state.previewReady = false;
      state.previewOpen = false;
      state.engineeringOpen = false;
      refs.expense.reset('');
      updateEmptyChat();
      renderChatHeader();
    }
    renderProjects();
    if (restore && !state.projectId) {
      const fromUrl = new URLSearchParams(window.location.search).get('project');
      const stored = window.localStorage.getItem(STORAGE_KEY);
      const target = (fromUrl && state.projects.some((item) => item.id === fromUrl)) ? fromUrl
        : (stored && state.projects.some((item) => item.id === stored)) ? stored
          : (state.projects[0] ? state.projects[0].id : '');
      if (target) await selectProject(target);
      else openNewSession();
    } else if (restore) {
      renderProjects();
    }
  } catch (cause) {
    state.projects = [];
    renderProjects();
    toast((cause && cause.message) || '读取项目列表失败', 'danger');
    updateEmptyChat();
  }
}

function updateEmptyChat() {
  refs.conversation.reset();
  refs.chatTitle.textContent = '项目对话';
  const heading = refs.chatInner.querySelector('.empty-state h3');
  if (heading) heading.textContent = '还没有选择项目';
}

/* ---------------- 项目选择 ---------------- */

function closeStream() {
  if (state.stream) {
    state.stream.close();
    state.stream = null;
  }
  if (state.reconnectTimer) {
    window.clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
}

async function loadModelCatalog(report = false) {
  try { state.modelCatalog = await api.getJson('/api/models'); } catch (error) { state.modelCatalog = null; if (report) toast((error && error.message) || '获取模型列表失败', 'danger'); }
  renderModelControls();
  if (report) { toast('模型列表已刷新', 'success'); if (refs.modelPanel && !refs.modelPanel.hidden) { renderModelPanel(); positionModelPanel(); } }
}

function flattenModels() {
  const providers = state.modelCatalog && Array.isArray(state.modelCatalog.providers) ? state.modelCatalog.providers : [];
  return providers.flatMap((provider) => (provider.models || []).map((model) => ({ provider, model })));
}

function currentModelEntry() {
  const selected = state.modelSelection || (state.modelCatalog && state.modelCatalog.defaultSelection);
  return flattenModels().find(({ provider, model }) => selected && provider.id === selected.provider && model.id === selected.model) || flattenModels()[0] || null;
}

function effortLabel(entry, effortId) {
  const effort = entry && entry.model.reasoning && entry.model.reasoning.efforts.find((item) => item.id === effortId);
  return effort ? (effort.name || effort.id) : '';
}

function closeModelPanel() {
  if (refs.modelPanel) refs.modelPanel.hidden = true;
  if (refs.modelTrigger) refs.modelTrigger.setAttribute('aria-expanded', 'false');
}

function positionModelPanel() {
  if (!refs.modelPanel || !refs.modelTrigger) return;
  const rect = refs.modelTrigger.getBoundingClientRect();
  const width = Math.min(380, window.innerWidth - 24);
  refs.modelPanel.style.width = `${width}px`;
  refs.modelPanel.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
  refs.modelPanel.style.bottom = `${Math.max(12, window.innerHeight - rect.top + 8)}px`;
}

function renderModelPanel() {
  const panel = refs.modelPanel;
  if (!panel) return;
  panel.replaceChildren();
  const head = el('div', { class: 'model-panel-head' },
    el('div', {},
      el('div', { class: 'model-panel-eyebrow', text: '模型 / 思考强度' }),
      el('h3', { class: 'model-panel-title', text: '选择当前会话模型' }),
    ),
    el('button', { class: 'model-refresh', type: 'button', title: '获取当前模型列表', on: { click: () => { void loadModelCatalog(true); } } }, '刷新'),
  );
  panel.appendChild(head);
  const body = el('div', { class: 'model-panel-body' });
  const providers = state.modelCatalog && Array.isArray(state.modelCatalog.providers) ? state.modelCatalog.providers : [];
  const selection = state.modelSelection || (state.modelCatalog && state.modelCatalog.defaultSelection) || null;
  const visibleProviders = providers.filter((provider) => provider.configured);
  if (!visibleProviders.length) {
    body.appendChild(el('div', { class: 'model-empty', text: '还没有已配置的模型；点下方「新增模型 / API Key」添加。' }));
  }
  for (const provider of visibleProviders) {
    const group = el('section', { class: 'model-group' },
      el('div', { class: 'model-group-head' },
        el('span', { class: 'model-group-name', text: provider.name }),
        el('span', { class: `model-group-badge ${provider.configured ? 'is-ok' : 'is-muted'}`, text: provider.configured ? '已配置' : '未配置 Key' }),
      ),
    );
    for (const model of provider.models || []) {
      const active = selection && selection.provider === provider.id && selection.model === model.id;
      const capability = model.capabilities && model.capabilities.images ? '多模态' : '文本';
      group.appendChild(el('button', {
        class: `model-row ${active ? 'is-active' : ''}`,
        type: 'button',
        on: { click: () => void chooseModel(provider.id, model.id) },
      },
        el('span', { class: `model-row-dot ${active ? 'is-active' : ''}` }),
        el('span', { class: 'model-row-main' },
          el('span', { class: 'model-row-name', text: model.name || model.id }),
          el('span', { class: 'model-row-meta', text: `${capability}${provider.configured ? '' : ' · 未配置 Key'}` }),
        ),
        active ? el('span', { class: 'model-row-check', text: '✓' }) : null,
      ));
    }
    body.appendChild(group);
  }
  const entry = currentModelEntry();
  if (entry && entry.model.reasoning && entry.model.reasoning.efforts.length) {
    const effortSection = el('section', { class: 'model-effort' },
      el('div', { class: 'model-group-head' }, el('span', { class: 'model-group-name', text: '思考强度' })),
    );
    const row = el('div', { class: 'model-effort-row' });
    for (const effort of entry.model.reasoning.efforts) {
      const active = selection && selection.reasoningEffort === effort.id;
      row.appendChild(el('button', {
        class: `effort-chip ${active ? 'is-active' : ''}`,
        type: 'button',
        on: { click: () => void chooseEffort(effort.id) },
      }, effort.name || effort.id));
    }
    effortSection.appendChild(row);
    body.appendChild(effortSection);
  } else if (entry) {
    body.appendChild(el('div', { class: 'model-effort-empty', text: '该模型没有可调思考强度' }));
  }
  panel.appendChild(body);
  const foot = el('div', { class: 'model-panel-foot' },
    el('button', { class: 'model-config-toggle', type: 'button', on: { click: () => openModelConfig() } }, '+ 新增模型 / API Key'),
  );
  panel.appendChild(foot);
}

function renderModelControls() {
  if (!refs.modelTrigger) return;
  const entry = currentModelEntry();
  const selection = state.modelSelection || (state.modelCatalog && state.modelCatalog.defaultSelection) || null;
  const label = entry ? `${entry.model.name || entry.model.id}${selection && selection.reasoningEffort ? ` · ${effortLabel(entry, selection.reasoningEffort)}` : ''}` : '选择模型';
  refs.modelTrigger.querySelector('.model-trigger-label').textContent = label;
  refs.modelTrigger.disabled = !state.projectId || state.sending || !flattenModels().length;
  if (refs.modelPanel && !refs.modelPanel.hidden) { renderModelPanel(); positionModelPanel(); }
}

function toggleModelPanel() {
  if (!refs.modelPanel || !refs.modelTrigger || refs.modelTrigger.disabled) return;
  if (!refs.modelPanel.hidden) { closeModelPanel(); return; }
  renderModelPanel();
  refs.modelPanel.hidden = false;
  refs.modelTrigger.setAttribute('aria-expanded', 'true');
  positionModelPanel();
}

async function refreshModelCatalog() {
  try {
    state.modelCatalog = await api.getJson('/api/models');
  } catch (error) {
    toast((error && error.message) || '获取模型列表失败', 'danger');
    return;
  }
  renderModelControls();
  if (refs.modelPanel && !refs.modelPanel.hidden) { renderModelPanel(); positionModelPanel(); }
}

async function chooseModel(providerId, modelId) {
  if (!state.projectId) return;
  const entry = flattenModels().find(({ provider, model }) => provider.id === providerId && model.id === modelId);
  const efforts = entry && entry.model.reasoning ? entry.model.reasoning.efforts : [];
  const requested = state.modelSelection && state.modelSelection.reasoningEffort;
  const effort = efforts.some((item) => item.id === requested) ? requested : (efforts[0] ? efforts[0].id : '');
  await saveSelection({ provider: providerId, model: modelId, reasoningEffort: effort });
  closeModelPanel();
}

async function chooseEffort(effortId) {
  const entry = currentModelEntry();
  if (!entry) return;
  await saveSelection({ provider: entry.provider.id, model: entry.model.id, reasoningEffort: effortId });
  if (refs.modelPanel && !refs.modelPanel.hidden) { renderModelPanel(); positionModelPanel(); }
}

async function saveSelection(selection) {
  if (!state.projectId) return;
  try {
    await api.putJson(`/api/projects/${encodeURIComponent(state.projectId)}/model-selection`, selection);
    const result = await api.getJson(`/api/projects/${encodeURIComponent(state.projectId)}`);
    state.modelSelection = result.modelSelection || selection;
    applyDetails(result);
    toast(`模型已切换：${selection.model}${selection.reasoningEffort ? ` · ${selection.reasoningEffort}` : ''}`, 'success');
  } catch (error) {
    toast((error && error.message) || '切换模型失败', 'danger');
    renderModelControls();
  }
}

function openModelConfig() {
  const panel = refs.modelPanel;
  if (!panel) return;
  panel.replaceChildren();
  const entry = currentModelEntry();
  const provider = entry ? entry.provider : null;
  const fields = {};
  const field = (key, label, value = '', type = 'text', placeholder = '') => {
    const input = el('input', { class: 'model-config-input', type, placeholder, value });
    fields[key] = input;
    return el('label', { class: 'model-config-field' }, el('span', { text: label }), input);
  };
  const images = el('input', { type: 'checkbox' });
  const status = el('div', { class: 'model-config-status', hidden: true });
  const discovered = el('div', { class: 'model-discovered', hidden: true });
  const form = el('div', { class: 'model-config' },
    el('div', { class: 'model-config-head' },
      el('button', { class: 'model-config-back', type: 'button', on: { click: () => { renderModelPanel(); positionModelPanel(); } } }, '← 返回'),
      el('h3', { text: '新增模型 / 配置 API Key' }),
    ),
    field('provider', 'Provider ID', provider ? provider.id : 'custom', 'text', '例如 my-gateway'),
    field('name', 'Provider 名称', provider ? provider.name : '自定义 Provider', 'text', '例如 My Gateway'),
    field('baseUrl', 'Base URL', provider ? provider.baseUrl : 'https://api.example.com/v1'),
    field('apiKey', 'API Key', '', 'password', '本地保存，不回显'),
    field('model', '模型 ID', entry ? entry.model.id : '', 'text', '例如 gpt-4o'),
    field('modelName', '模型显示名', entry ? entry.model.name : '', 'text', '可选'),
    field('efforts', '思考分级（逗号分隔，可空）', entry && entry.model.reasoning ? entry.model.reasoning.efforts.map((effort) => effort.id).join(',') : '', 'text', '例如 low,high,max'),
    field('defaultEffort', '默认思考分级', entry && entry.model.reasoning ? entry.model.reasoning.defaultEffort : '', 'text', '例如 high'),
    (() => {
      const select = el('select', { class: 'model-config-input' },
        el('option', { value: 'effort', text: 'effort：reasoning_effort' }),
        el('option', { value: 'toggle', text: 'toggle：thinking 开关' }),
      );
      if (entry && entry.model.reasoning && entry.model.reasoning.mode === 'toggle') select.value = 'toggle';
      fields.reasoningMode = select;
      return el('label', { class: 'model-config-field' }, el('span', { text: '思考参数模式' }), select);
    })(),
    el('label', { class: 'model-config-check' }, images, el('span', { text: '多模态（支持图片输入）' })),
    el('div', { class: 'model-config-actions' },
      el('button', { class: 'btn small', type: 'button', on: { click: () => void discoverModels(fields, discovered, status) } }, '获取模型列表'),
      el('button', { class: 'btn primary small', type: 'button', on: { click: () => void saveModelConfig(fields, images, status) } }, '保存配置'),
    ),
    status,
    discovered,
  );
  panel.appendChild(form);
  const presetProviders = (state.modelCatalog && Array.isArray(state.modelCatalog.providers) ? state.modelCatalog.providers : []).filter((provider) => !provider.configured);
  if (presetProviders.length) {
    const presetBox = el('div', { class: 'model-presets' });
    const presetHead = el('div', { class: 'model-presets-head', text: '未配置的 Provider（点击填入）' });
    presetBox.appendChild(presetHead);
    const list = el('div', { class: 'model-preset-list' });
    for (const provider of presetProviders) {
      list.appendChild(el('button', {
        class: 'model-preset-row', type: 'button',
        on: { click: () => {
          fields.provider.value = provider.id;
          fields.name.value = provider.name;
          fields.baseUrl.value = provider.baseUrl || '';
          fields.apiKey.value = '';
          fields.model.value = '';
          fields.modelName.value = '';
          fields.efforts.value = '';
          fields.defaultEffort.value = '';
          fields.reasoningMode.value = 'effort';
          images.checked = false;
          status.hidden = false;
          status.className = 'model-config-status';
          status.textContent = `已填入 ${provider.name}，填写 API Key 后点「获取模型列表」`;
        } },
      }, el('span', { text: provider.name }), el('span', { class: 'model-preset-count', text: `${(provider.models || []).length} 个模型` })));
    }
    presetBox.appendChild(list);
    form.insertBefore(presetBox, form.querySelector('.model-config-field'));
  }
  positionModelPanel();
}

async function discoverModels(fields, container, status) {
  status.hidden = false;
  status.className = 'model-config-status';
  status.textContent = '正在获取模型列表…';
  try {
    const result = await api.postJson('/api/models/discover', {
      baseUrl: fields.baseUrl.value.trim(),
      apiKey: fields.apiKey.value.trim(),
      provider: fields.provider.value.trim(),
    });
    const models = Array.isArray(result.models) ? result.models : [];
    container.hidden = false;
    container.replaceChildren(el('div', { class: 'model-config-hint', text: `找到 ${models.length} 个模型，点击填入：` }));
    for (const model of models.slice(0, 80)) {
      container.appendChild(el('button', {
        class: 'model-discovered-row', type: 'button',
        on: { click: () => {
          fields.model.value = model.id;
          fields.modelName.value = model.name || model.id;
          const text = model.id.toLowerCase();
          if (/(vision|vl|4o|gemini|pixtral|claude|grok-2-vision|minimax-vl)/.test(text)) images.checked = true;
          status.textContent = `已选择：${model.id}`;
        } },
      }, el('span', { text: model.id }), el('span', { class: 'model-discovered-owner', text: model.ownedBy || '' })));
    }
    status.textContent = `获取成功：${models.length} 个模型`;
  } catch (error) {
    status.className = 'model-config-status is-bad';
    status.textContent = (error && error.message) || '获取模型列表失败';
  }
}

async function saveModelConfig(fields, images, status) {
  const providerId = fields.provider.value.trim();
  const modelId = fields.model.value.trim();
  if (!providerId || !fields.baseUrl.value.trim()) {
    status.hidden = false;
    status.className = 'model-config-status is-bad';
    status.textContent = 'Provider ID 和 Base URL 必填';
    return;
  }
  const existing = flattenModels().find(({ provider }) => provider.id === providerId);
  const currentModels = existing && existing.models ? existing.models.map((model) => ({
    id: model.id, name: model.name, supportsImages: model.capabilities && model.capabilities.images,
    efforts: model.reasoning ? model.reasoning.efforts.map((effort) => ({ id: effort.id, name: effort.name || effort.id })) : [],
    defaultEffort: model.reasoning ? model.reasoning.defaultEffort : '',
    mode: model.reasoning && model.reasoning.mode === 'toggle' ? 'toggle' : 'effort',
  })) : [];
  const effortIds = String(fields.efforts.value || '').split(',').map((item) => item.trim()).filter(Boolean);
  const effortList = effortIds.map((id) => ({ id, name: id }));
  const nextModels = modelId ? [...currentModels.filter((model) => model.id !== modelId), {
    id: modelId,
    name: fields.modelName.value.trim() || modelId,
    supportsImages: images.checked,
    efforts: effortList,
    defaultEffort: fields.defaultEffort.value.trim() || (effortIds[0] || ''),
    mode: fields.reasoningMode.value === 'toggle' ? 'toggle' : 'effort',
  }] : currentModels;
  try {
    await api.postJson('/api/models/config', {
      id: providerId,
      name: fields.name.value.trim() || providerId,
      baseUrl: fields.baseUrl.value.trim(),
      apiKey: fields.apiKey.value.trim(),
      models: nextModels,
    });
    await refreshModelCatalog();
    status.hidden = false;
    status.className = 'model-config-status is-ok';
    status.textContent = '已保存配置';
    toast('模型配置已保存', 'success');
    setTimeout(() => { if (refs.modelPanel && !refs.modelPanel.hidden) { renderModelPanel(); positionModelPanel(); } }, 500);
  } catch (error) {
    status.hidden = false;
    status.className = 'model-config-status is-bad';
    status.textContent = (error && error.message) || '保存失败';
  }
}

async function selectProject(projectId) {
  if (!projectId) return;
  if (projectId === state.projectId && state.details) {
    refreshProjectMeta({ force: true });
    return;
  }
  closeStream();
  setSidebarOpen(false);
  closeNewSession();
  if (state.projectId) composerDrafts.set(state.projectId, composerDraft());
  state.projectId = projectId;
  state.previewReady = false;
  state.previewOpen = false;
  state.engineeringOpen = false;
  refs.previewAnchor = null;
  refs.expense.reset(projectId);
  syncProjectPreview();
  const draft = composerDrafts.get(projectId);
  restoreComposerDraft(draft);
  state.details = null;
  state.run = null;
  state.pending = null;
  state.revisions = [];
  state.latestCompile = null;
  state.lastSeq = 0;
  state.eventsSeen = 0;
  state.conn = 'idle';
  state.reconnectAttempts = 0;
  state.details = null;
  window.localStorage.setItem(STORAGE_KEY, projectId);
  try {
    const next = new URL(window.location.href);
    if (next.searchParams.get('project') !== projectId) next.searchParams.delete('knowledgeCard');
    next.searchParams.set('project', projectId);
    window.history.replaceState(null, '', next);
  } catch { /* 忽略 */ }
  refs.projectList.querySelectorAll('.project-item').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.projectId === projectId);
  });
  refs.conversation.reset();
  refs.pane.reset();
  refs.pane.setProjectId(projectId);
  if (refs.engine2) refs.engine2.reset();
  refs.chatTitle.textContent = '加载中…';
  renderConnection();
  renderComposerState();

  let details;
  let events = [];
  try {
    const [detailsResult, eventResult] = await Promise.all([
      api.getJson(`/api/projects/${encodeURIComponent(projectId)}`),
      loadAllEvents(projectId),
    ]);
    details = detailsResult;
    events = eventResult;
  } catch (cause) {
    if (state.projectId !== projectId) return;
    toast((cause && cause.message) || '读取项目失败', 'danger');
    state.projectId = '';
    refs.chatTitle.textContent = '项目对话';
    updateEmptyChat();
    return;
  }

  if (state.projectId !== projectId) return;
  state.details = details;
  applyDetails(details);
  refs.conversation.reset();
  let maxSeq = 0;
  for (const event of events) {
    if (typeof event.seq === 'number') maxSeq = Math.max(maxSeq, event.seq);
    refs.conversation.applyEvent(event);
    applyEventToProjectState(event);
  }
  state.lastSeq = maxSeq;
  state.eventsSeen = events.length;
  if (events.length === 0) {
    const heading = refs.chatInner.querySelector('.empty-state h3');
    if (heading) heading.textContent = '这个项目还没有对话';
    const desc = refs.chatInner.querySelector('.empty-state p');
    if (desc) desc.textContent = '说说当前业务目标，开始第一轮原型试用。';
  }
  if (state.pending) refs.conversation.setPendingQuestion(state.pending);
  if (state.run) refs.conversation.setRunState(state.run);
  syncChangeCard();
  renderProjects();
  renderChatHeader();
  connectStream();
  if (typeof draft?.scrollTop === 'number') {
    requestAnimationFrame(() => {
      if (state.projectId !== projectId) return;
      refs.chatScroll.scrollTop = draft.scrollTop;
      updateAtBottom();
    });
  } else scrollToBottom(true);
  const deepLink = INITIAL_QUERY.get('project') === projectId ? INITIAL_QUERY.get('knowledgeCard') : null;
  void refs.expense.refresh({autoOpen: true, deepLink});
}

function syncChangeCard() {
  const project = state.details && state.details.project;
  window.__cardDebug = { called: true, hasConversation: Boolean(refs.conversation), hasMethod: Boolean(refs.conversation && typeof refs.conversation.setChangeConfirmation === 'function'), changeState: project ? project.changeState : null, revision: project ? project.previewRevision : null };
  if (!refs.conversation || typeof refs.conversation.setChangeConfirmation !== 'function') return;
  try {
    refs.conversation.setChangeConfirmation(project ? { changeState: project.changeState || '', revision: project.previewRevision || '', rounds: Array.isArray(project.changeRounds) ? project.changeRounds.length : 0 } : null);
    window.__cardDebug.after = Boolean(document.querySelector('.change-card'));
  } catch { /* 非关键 UI：失败不阻断 */ }
}

function applyDetails(details) {
  if (!details) return;
  state.details = details;
  if (details.project) {
    const index = state.projects.findIndex((item) => item.id === details.project.id);
    if (index >= 0) state.projects[index] = { ...state.projects[index], ...details.project };
  }
  if (details.run) state.run = details.run.executor === 'deepseek' && details.run.terminationConfirmed === false
    ? {...details.run, status: 'blocked', endedAt: null} : details.run;
  state.pending = details.pendingQuestion || null;
  state.revisions = Array.isArray(details.revisions) ? details.revisions : [];
  const previewReady = Boolean(details.livePreviewAvailable || details.project?.previewRevision || state.revisions.length);
  if (previewReady && !state.previewReady && window.innerWidth > 980) state.previewOpen = true;
  state.previewReady = previewReady;
  syncProjectPreview();
  state.latestCompile = details.latestCompile || null;
  state.modelSelection = details.modelSelection || state.modelSelection;
  renderModelControls();
  refs.pane.setProjectId(state.projectId);
  if (state.engine === 'v2') {
    if (refs.engine2) refs.engine2.setProject(details);
  } else {
    refs.pane.applyDetails(details);
  }
  syncChangeCard();
  renderChatHeader();
  renderProjects();
}

async function loadAllEvents(projectId) {
  const events = [];
  let after = 0;
  for (let page = 0; page < 20; page += 1) {
    const data = await api.getJson(`/api/projects/${encodeURIComponent(projectId)}/trajectory?after=${encodeURIComponent(after)}&limit=500`);
    const batch = Array.isArray(data.events) ? data.events : [];
    events.push(...batch);
    if (batch.length < 500) break;
    const last = batch[batch.length - 1] || {};
    if (typeof last.seq !== 'number') break;
    after = last.seq;
  }
  return events;
}

async function refreshProjectMeta({ force = false } = {}) {
  const projectId = state.projectId;
  if (!projectId) return;
  if (state.metaTimer && !force) return;
  if (state.metaTimer) {
    window.clearTimeout(state.metaTimer);
    state.metaTimer = null;
  }
  try {
    const details = await api.getJson(`/api/projects/${encodeURIComponent(projectId)}`);
    if (state.projectId !== projectId) return;
    applyDetails(details);
    if (state.pending) refs.conversation.setPendingQuestion(state.pending);
    if (state.run) refs.conversation.setRunState(state.run);
    renderChatHeader();
  } catch (cause) {
    if (force) toast((cause && cause.message) || '刷新项目状态失败', 'danger');
  }
}

function scheduleMetaRefresh() {
  if (state.metaTimer) return;
  state.metaTimer = window.setTimeout(() => {
    state.metaTimer = null;
    refreshProjectMeta();
  }, 300);
}

/* ---------------- SSE ---------------- */

function connectStream() {
  closeStream();
  if (!state.projectId) return;
  state.conn = 'connecting';
  renderConnection();
  let stream;
  const url = `/api/projects/${encodeURIComponent(state.projectId)}/events?after=${encodeURIComponent(state.lastSeq)}`;
  stream = new EventStream({
    url,
    onOpen: () => {
      state.conn = 'connected';
      state.reconnectAttempts = 0;
      renderConnection();
    },
    onError: () => {
      if (state.stream !== stream) return;
      stream.close();
      state.stream = null;
      state.conn = 'reconnecting';
      renderConnection();
      scheduleReconnect();
    },
    onEvent: (event) => handleIncomingEvent(event),
  });
  state.stream = stream;
  stream.open();
}

function scheduleReconnect() {
  if (state.reconnectTimer || !state.projectId) return;
  if (state.reconnectAttempts >= SSE_RETRY_LIMIT) {
    state.conn = 'offline';
    renderConnection();
    return;
  }
  state.reconnectAttempts += 1;
  const delay = Math.min(10000, 700 * (2 ** (state.reconnectAttempts - 1)));
  state.reconnectTimer = window.setTimeout(async () => {
    state.reconnectTimer = null;
    if (!state.projectId) return;
    await backfillEvents();
    connectStream();
  }, delay);
}

async function backfillEvents() {
  if (!state.projectId) return;
  try {
    const data = await api.getJson(`/api/projects/${encodeURIComponent(state.projectId)}/trajectory?after=${encodeURIComponent(state.lastSeq)}&limit=500`);
    const events = Array.isArray(data.events) ? data.events : [];
    for (const event of events) {
      if (typeof event.seq === 'number' && event.seq <= state.lastSeq) continue;
      handleIncomingEvent(event, { dedupe: false });
    }
  } catch {
    /* 补发失败时由 SSE 重连继续尝试 */
  }
}

function handleIncomingEvent(event, { dedupe = true } = {}) {
  if (!event || typeof event !== 'object') return;
  const eventProject = event.projectId || event.project_id;
  if (eventProject && eventProject !== state.projectId) return;
  if (typeof event.seq === 'number') {
    if (dedupe && event.seq <= state.lastSeq) return;
    state.lastSeq = Math.max(state.lastSeq, event.seq);
  }
  state.eventsSeen += 1;
  refs.conversation.applyEvent(event);
  applyEventToProjectState(event);
  if (['run_started', 'run_finished', 'harness_termination_unknown', 'question_asked', 'question_answered', 'question_cancelled', 'question_answer_resumed', 'preview_published', 'project_title_updated'].includes(event.type)) {
    scheduleMetaRefresh();
  }
  if (event.type === 'project_title_updated') loadProjects();
  if (state.engine === 'v2' && event.type === 'tool_result' && event.payload?.ok &&
      ['write_file', 'write_files', 'edit_file', 'delete_file'].includes(event.payload.name)) scheduleMetaRefresh();
  if (event.payload?.knowledgeEventId && event.type !== 'knowledge_card') refs.expense.queueRefresh();
  if (refs.pane && state.engine !== 'v2') refs.pane.handleEvent(event);
  if (refs.engine2) refs.engine2.handleEvent(event);
}

function applyEventToProjectState(event) {
  const type = event.type || event.eventType;
  const payload = event.payload || {};
  if (type === 'run_started') {
    state.run = { id: event.runId || payload.runId, status: 'running', startedAt: event.time, model: payload.model };
    renderChatHeader();
  } else if (type === 'harness_termination_unknown') {
    const id = event.runId || payload.runId;
    if (!state.run || state.run.id === id) {
      state.run = {...state.run, id, status: 'blocked', endedAt: null, executor: 'deepseek', terminationConfirmed: false,
        error: payload.message || 'Execution state must be reconciled before another writer can start.'};
      renderChatHeader();
    }
  } else if (type === 'run_finished') {
    state.run = {
      id: (state.run && state.run.id) || event.runId,
      status: payload.status || 'completed',
      startedAt: state.run && state.run.startedAt,
      endedAt: event.time,
      error: payload.error || '',
    };
    renderChatHeader();
  } else if (type === 'question_asked') {
    state.pending = payload;
    if (state.run && !state.run.endedAt && state.run.status !== 'blocked') {
      state.run.status = 'waiting_user';
      renderChatHeader();
    }
  } else if (type === 'question_cancelled') {
    if (state.pending?.questionId === payload.questionId) {
      state.pending = null;
      if (state.run && !state.run.endedAt && state.run.status !== 'blocked' && (!event.runId || state.run.id === event.runId)) {
        state.run.status = 'running';
        renderChatHeader();
      }
    }
  } else if (type === 'question_answer_resumed' || (type === 'question_answered' && !payload.interaction)) {
    if(!state.pending || state.pending.questionId===payload.questionId) state.pending = null;
    if (state.run && !state.run.endedAt && state.run.status !== 'blocked') {
      state.run.status = 'running';
      renderChatHeader();
    }
  } else if (type === 'preview_published') {
    if (payload.revision) {
      const exists = state.revisions.some((item) => item.revision === payload.revision);
      if (!exists) {
        state.revisions = [...state.revisions, { revision: payload.revision, buildHash: payload.buildHash, url: payload.url, createdAt: event.time }];
      }
    }
  } else if (type === 'project_title_updated') {
    const project = state.projects.find((item) => item.id === state.projectId);
    if (project) { project.title = payload.title || project.title; project.titleSource = payload.source || project.titleSource; }
    if (state.details && state.details.project) {
      state.details.project.title = payload.title || state.details.project.title;
      state.details.project.titleSource = payload.source || state.details.project.titleSource;
    }
    renderProjects();
    renderChatHeader();
  } else if (type === 'compile_result') {
    state.latestCompile = payload;
  } else if (type === 'error') {
    if (!state.run) renderComposerState();
  }
  scrollAfterEvent(event);
}

/* ---------------- 流式滚动 ---------------- */

function handleStreamChanged() {
  window.requestAnimationFrame(() => {
    if (state.atBottom) {
      scrollToBottom(false);
    } else {
      state.newBelow += 1;
      refs.jumpWrap.hidden = false;
      refs.jumpBtn.textContent = `有新内容 ↓${state.newBelow > 1 ? ` (${state.newBelow})` : ''}`;
    }
  });
}

function scrollAfterEvent(event) {
  const type = event.type || event.eventType;
  if (type === 'question_asked' || type === 'user_message' || type === 'assistant_message') {
    if (type !== 'assistant_message') scrollToBottom(true);
  }
}

function updateAtBottom() {
  const container = refs.chatScroll;
  const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
  state.atBottom = distance < 70;
  if (state.atBottom) {
    state.newBelow = 0;
    refs.jumpWrap.hidden = true;
  }
}

function scrollToBottom(force) {
  const container = refs.chatScroll;
  if (!force && !state.atBottom) return;
  state.atBottom = true;
  state.newBelow = 0;
  refs.jumpWrap.hidden = true;
  window.requestAnimationFrame(() => {
    container.scrollTop = container.scrollHeight;
  });
}

/* ---------------- 动作 ---------------- */

/* ---------------- 截图圈注 ---------------- */

function loadImageElement(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片加载失败'));
    image.src = dataUrl;
  });
}

function renderPendingImages() {
  if (!refs.attachments) return;
  clear(refs.attachments);
  const list = Array.isArray(refs.pendingImages) ? refs.pendingImages : [];
  refs.attachments.hidden = list.length === 0;
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    const thumb = el('div', { class: 'composer-attachment' },
      el('img', { src: item.dataUrl, alt: item.name || '截图' }),
      el('span', { class: 'composer-attachment-name', text: item.note ? `截图 · ${item.note}` : (item.name || '截图') }),
      el('button', {
        class: 'composer-attachment-remove',
        type: 'button',
        title: '移除截图',
        on: { click: () => { refs.pendingImages.splice(index, 1); renderPendingImages(); } },
      }, '×'),
    );
    refs.attachments.appendChild(thumb);
  }
}

async function openAnnotationEditor(file) {
  if (!refs.pendingImages) return;
  const projectId = state.projectId;
  if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    toast('只支持 PNG / JPEG / WebP / GIF 截图', 'danger');
    return;
  }
  if (file.size > 12 * 1024 * 1024) {
    toast('图片太大（最大 12MB）', 'danger');
    return;
  }
  if (refs.pendingImages.length >= 4) {
    toast('最多附加 4 张截图', 'info');
    return;
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  }).catch((error) => { toast(error.message, 'danger'); return null; });
  if (!dataUrl) return;
  let image;
  try { image = await loadImageElement(dataUrl); } catch (error) { toast(error.message, 'danger'); return; }
  if (state.projectId !== projectId) return;
  const maxW = 1400;
  const maxH = 1000;
  const scale = Math.min(1, maxW / image.naturalWidth, maxH / image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = el('canvas', { class: 'annotation-canvas', width: String(width), height: String(height) });
  const ctx = canvas.getContext('2d');
  const shapes = [];
  let tool = 'circle';
  let draft = null;
  let drawing = false;

  const redraw = () => {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    for (const shape of shapes) drawShape(ctx, shape);
    if (draft) drawShape(ctx, draft);
  };
  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (width / rect.width),
      y: (event.clientY - rect.top) * (height / rect.height),
    };
  };
  const onDown = (event) => {
    event.preventDefault();
    const p = point(event);
    draft = { type: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    drawing = true;
    redraw();
  };
  const onMove = (event) => {
    if (!drawing || !draft) return;
    const p = point(event);
    draft.x2 = p.x;
    draft.y2 = p.y;
    redraw();
  };
  const onUp = () => {
    if (!drawing || !draft) return;
    drawing = false;
    if (Math.abs(draft.x2 - draft.x1) > 3 || Math.abs(draft.y2 - draft.y1) > 3) shapes.push(draft);
    draft = null;
    redraw();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);

  const toolButtons = [];
  const setTool = (next) => {
    tool = next;
    for (const button of toolButtons) button.classList.toggle('is-active', button.dataset.tool === next);
  };
  const toolbar = el('div', { class: 'annotation-toolbar' });
  for (const [key, label] of [['circle', '圈选'], ['arrow', '箭头'], ['rect', '框选']]) {
    const button = el('button', { class: `btn small ${key === 'circle' ? 'primary' : ''}`, type: 'button', dataset: { tool: key }, on: { click: () => setTool(key) } }, label);
    toolButtons.push(button);
    toolbar.appendChild(button);
  }
  toolbar.appendChild(el('button', { class: 'btn ghost small', type: 'button', on: { click: () => { shapes.pop(); redraw(); } } }, '撤销'));
  toolbar.appendChild(el('button', { class: 'btn ghost small', type: 'button', on: { click: () => { shapes.length = 0; redraw(); } } }, '清空'));
  const note = el('input', { class: 'annotation-note', type: 'text', placeholder: '圈注说明（可选）：例如“把这里换成蓝色卡片”' });
  const body = el('div', { class: 'annotation-editor' },
    el('p', { class: 'annotation-hint', text: '在截图上圈选、画框或画箭头，再添加说明。圈注会随消息一起保存。' }),
    toolbar,
    canvas,
    note,
  );
  redraw();
  openModal({
    title: '截图圈注',
    body,
    wide: true,
    onClose: () => window.removeEventListener('pointerup', onUp),
    actions: [
      { label: '取消', onClick: () => closeModal() },
      {
        label: '添加到消息',
        primary: true,
        onClick: () => {
          let output = canvas.toDataURL('image/png');
          if (output.length > 6 * 1024 * 1024) output = canvas.toDataURL('image/jpeg', 0.9);
          const attachment = {dataUrl: output, name: file.name, note: note.value.trim()};
          if (state.projectId === projectId) {
            refs.pendingImages.push(attachment);
            renderPendingImages();
          } else {
            const draft = composerDrafts.get(projectId);
            composerDrafts.set(projectId, {...draft, images: [...(draft?.images ?? []), attachment]});
          }
          closeModal();
          toast('截图已添加，可继续描述或直接发送', 'success');
        },
      },
    ],
  });
}

function drawShape(ctx, shape) {
  ctx.save();
  ctx.strokeStyle = '#e11d48';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (shape.type === 'rect') {
    ctx.strokeRect(shape.x1, shape.y1, shape.x2 - shape.x1, shape.y2 - shape.y1);
  } else if (shape.type === 'circle') {
    const cx = (shape.x1 + shape.x2) / 2;
    const cy = (shape.y1 + shape.y2) / 2;
    const rx = Math.abs(shape.x2 - shape.x1) / 2;
    const ry = Math.abs(shape.y2 - shape.y1) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(rx, 4), Math.max(ry, 4), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (shape.type === 'arrow') {
    const angle = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1);
    const head = 16;
    ctx.beginPath();
    ctx.moveTo(shape.x1, shape.y1);
    ctx.lineTo(shape.x2, shape.y2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(shape.x2, shape.y2);
    ctx.lineTo(shape.x2 - head * Math.cos(angle - Math.PI / 6), shape.y2 - head * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(shape.x2 - head * Math.cos(angle + Math.PI / 6), shape.y2 - head * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fillStyle = '#e11d48';
    ctx.fill();
  }
  ctx.restore();
}

function renderKnowledgeReference() {
  const host = refs.knowledgeRefHost;
  const reference = refs.knowledgeReference;
  host.hidden = !reference;
  host.replaceChildren();
  if (!reference) return;
  host.append(el('button', {class: 'btn ghost small', type: 'button', on: {click: event =>
    void refs.expense.open(reference.ref.cardId, {anchor: event.currentTarget, side: reference.ref.side, objectId: reference.ref.objectId})}}, reference.label), el('button', {class: 'btn ghost small', type: 'button',
    'aria-label': '移除报销引用', on: {click: () => { refs.knowledgeReference = null; renderKnowledgeReference(); refs.textarea.focus(); }}}, '×'));
  if (reference.confirmation) host.append(el('span', {class: 'expense-reference-hint', text: `发送「${reference.confirmation}」以确认`}));
}

function addKnowledgeReference(ref, label, expectedRevision, confirmation) {
  refs.knowledgeReference = {ref, label, expectedRevision, confirmation};
  renderKnowledgeReference();
  autosizeTextarea();
  refs.textarea.focus();
}

function composerDraft() {
  return {text: refs.textarea.value, images: refs.pendingImages, reference: refs.knowledgeReference, scrollTop: refs.chatScroll.scrollTop};
}

function restoreComposerDraft(draft) {
  refs.textarea.value = draft?.text ?? '';
  refs.pendingImages = draft?.images ?? [];
  refs.knowledgeReference = draft?.reference ?? null;
  renderPendingImages();
  renderKnowledgeReference();
  autosizeTextarea();
}

async function sendMessage() {
  if (state.run?.status === 'blocked') { renderComposerState(); return; }
  const projectId = state.projectId;
  const draft = composerDraft();
  let text = draft.text.trim();
  const images = draft.images.map(item => ({dataUrl: item.dataUrl, name: item.name, note: item.note}));
  if ((!text && images.length === 0) || state.sending) return;
  if (!projectId) {
    toast('先选择或新建一个项目', 'info');
    return;
  }
  const notes = images.map(item => item.note).filter(Boolean);
  if (notes.length) text = `${text ? `${text}\n\n` : ''}圈注说明：${notes.join('；')}`;
  const payload = {text, images, ...(draft.reference && {knowledgeRef: draft.reference.ref, expectedRevision: draft.reference.expectedRevision})};
  let request = pendingSends.get(projectId);
  const signature = JSON.stringify(payload);
  if (request?.signature !== signature) {
    request = {signature, id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`};
    pendingSends.set(projectId, request);
  }
  state.sending = true;
  renderComposerState();
  try {
    const result = await api.postJson(`/api/projects/${encodeURIComponent(projectId)}/messages`, {...payload, messageId: request.id});
    pendingSends.delete(projectId);
    if (state.projectId !== projectId) {
      if (composerDrafts.get(projectId)?.text === draft.text) composerDrafts.delete(projectId);
      return;
    }
    if (refs.textarea.value === draft.text && refs.knowledgeReference === draft.reference &&
        JSON.stringify(refs.pendingImages.map(item => ({dataUrl: item.dataUrl, name: item.name, note: item.note}))) === JSON.stringify(images)) restoreComposerDraft();
    state.atBottom = true;
    scrollToBottom(true);
    if (result.mode === 'expense') {
      void backfillEvents();
      void refs.expense.refresh({autoOpen: true});
    }
    scheduleMetaRefresh();
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 409 && cause.payload?.error === 'busy') {
      toast('上一轮仍在进行，草稿已保留。', 'info', 5000);
    } else {
      toast(cause.payload?.message || cause.message || '发送失败', 'danger');
    }
  } finally {
    state.sending = false;
    renderComposerState();
  }
}

async function stopRun() {
  if (!state.projectId) return;
  refs.stopBtn.disabled = true;
  try {
    await api.postJson(`/api/projects/${encodeURIComponent(state.projectId)}/stop`, {});
    toast('已请求停止当前运行', 'info');
    scheduleMetaRefresh();
  } catch (cause) {
    toast((cause && cause.message) || '停止失败', 'danger');
  } finally {
    refs.stopBtn.disabled = false;
  }
}

async function answerQuestion(questionId, payload) {
  if (!state.projectId) throw new ApiError('未选择项目', 0, null);
  const result = await api.postJson(`/api/projects/${encodeURIComponent(state.projectId)}/questions/${encodeURIComponent(questionId)}/answer`, payload);
  state.pending = null;
  scheduleMetaRefresh();
  return result;
}

async function openSnapshot(kind, n, title) {
  if (!state.projectId) return;
  const url = `/api/projects/${encodeURIComponent(state.projectId)}/${kind}/${encodeURIComponent(String(n))}`;
  const modal = openModal({
    title: `${title || kind} · 快照 #${n}`,
    body: el('div', { class: 'pane-loading' }, el('span', { class: 'spinner' }), ' 正在读取…'),
    wide: true,
  });
  try {
    const [json, raw] = await Promise.all([api.getJson(url), api.getText(url)]);
    const pretty = el('pre', { text: prettyJson(json) });
    const rawPre = el('pre', { text: raw });
    const prettyBtn = el('button', { class: 'btn small primary', type: 'button' }, '美化 JSON');
    const rawBtn = el('button', { class: 'btn small', type: 'button' }, '原始文本');
    const tabs = el('div', { class: 'modal-tabs' }, prettyBtn, rawBtn);
    const holder = el('div');
    const show = (which) => {
      clear(holder);
      holder.appendChild(which === 'pretty' ? pretty : rawPre);
      prettyBtn.classList.toggle('primary', which === 'pretty');
      rawBtn.classList.toggle('primary', which === 'raw');
    };
    prettyBtn.addEventListener('click', () => show('pretty'));
    rawBtn.addEventListener('click', () => show('raw'));
    clear(modal.body);
    modal.body.append(tabs, holder);
    show('pretty');
  } catch (cause) {
    clear(modal.body);
    modal.body.appendChild(el('div', { class: 'pane-error', text: (cause && cause.message) || '读取快照失败' }));
  }
}

function openNewSession() {
  if (refs.newSessionIdea) refs.newSessionIdea.value = '';
  if (refs.newSessionBack) refs.newSessionBack.hidden = !state.projectId;
  if (refs.newSessionRow) refs.newSessionRow.hidden = false;
  setSidebarOpen(false);
  document.body.classList.add('new-session-mode');
  syncProjectPreview();
  if (refs.newSession) refs.newSession.hidden = false;
  window.setTimeout(() => { if (refs.newSessionIdea) refs.newSessionIdea.focus(); }, 30);
}

function closeNewSession() {
  document.body.classList.remove('new-session-mode');
  syncProjectPreview();
  if (refs.newSession) refs.newSession.hidden = true;
  if (refs.newSessionRow) refs.newSessionRow.hidden = true;
}

async function createProjectFromNewSession() {
  if (!refs.newSessionStart || refs.newSessionStart.disabled) return;
  const idea = refs.newSessionIdea ? refs.newSessionIdea.value.trim() : '';
  if (!idea) {
    refs.newSessionIdea.focus();
    toast('先描述你想做的系统', 'info', 2200);
    return;
  }
  refs.newSessionStart.disabled = true;
  refs.newSessionStart.textContent = '创建中…';
  try {
    // 4A：先建项目（项目编排域），再由首条消息进入 P1.1 需求获取。
    const data = await api.postJson('/api/projects', { mode: refs.newSessionMode ? refs.newSessionMode.value : 'strict' });
    const project = data && data.project;
    if (!project || !project.id) throw new Error('创建项目失败');
    if (refs.newSessionMode?.value === 'requirements') {
      sessionStorage.setItem(`aisep.requirements.inbox.${project.id}`, idea);
      window.location.assign(`/ui/space/workbench.html?project=${encodeURIComponent(project.id)}`);
      return;
    }
    await loadProjects();
    await selectProject(project.id);
    closeNewSession();
    const result = await api.postJson(`/api/projects/${encodeURIComponent(project.id)}/messages`, {text: idea});
    if (result.mode === 'expense') {
      void backfillEvents();
      void refs.expense.refresh({autoOpen: true});
    }
    toast(result.mode === 'expense' ? '报销原型已就绪' : '项目已创建，已开始整理需求', 'ok');
  } catch (cause) {
    toast((cause && cause.message) || '创建项目失败', 'danger');
  } finally {
    refs.newSessionStart.disabled = false;
    refs.newSessionStart.textContent = '发送';
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.body.classList.contains('new-session-mode')) {
    event.preventDefault();
    closeNewSession();
  }
});

boot();

