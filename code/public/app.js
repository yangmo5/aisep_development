const STATUS = {
  running: ['运行中', 'accent'],
  candidate: ['待人工确认', 'warning'],
  confirmed: ['已确认', 'success'],
  needs_clarification: ['待澄清', 'warning'],
  blocked: ['已中止', 'warning'],
  failed: ['运行失败', 'danger'],
  interrupted: ['运行中断', 'danger'],
  completed: ['已完成', 'success'],
  ok: ['成功', 'success'],
  timed_out: ['已超时', 'warning'],
};

const ACTION = {
  delegate: '计划委派',
  compact: '计划压缩',
  restore: '计划恢复',
  complete: '准备返回结果',
  propose: '提出候选',
  clarify: '提出澄清问题',
};

const EVENT_TITLE = {
  'run.started': '开始运行',
  'run.finished': '运行结束',
  'agent.started': 'Agent 开始任务',
  'agent.delegated': '委派任务',
  'agent.finished': 'Agent 结束任务',
  'model.started': '调用模型',
  'model.finished': '模型响应',
  'context.compacted': '上下文已压缩',
  'context.restored': '上下文已恢复',
  'candidate.confirmed': '人工确认候选',
};

const PIN_TYPES = new Set([
  'agent.delegated', 'agent.finished', 'decision.made',
  'context.compacted', 'context.restored', 'candidate.validated',
]);
const HASH_PATTERN = /^[a-f0-9]{64}$/i;
const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' });
const NUMBER_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const elapsed = (event) => event?.elapsedMs ?? 0;
const isActive = (run) => run?.status === 'running';
const runProgress = (status) => status === 'confirmed' ? 2 : status === 'running' ? 0 : 1;
const statusLabel = (status) => STATUS[status]?.[0] ?? status ?? '未知状态';
const roleLabel = (role) => role === 'Coordinator' ? '需求协调 Agent' : role;
const sortEvents = (events) => [...events].sort((a, b) => a.seq - b.seq);

function mergeHistory(current, incoming) {
  const runs = new Map(current.map((run) => [run.id, run]));
  for (const run of incoming) {
    const previous = runs.get(run.id);
    if (!previous || runProgress(run.status) >= runProgress(previous.status)) runs.set(run.id, run);
  }
  return [...runs.values()].sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt)).slice(0, 30);
}

export function buildTimeline(events, scaleEvents = events) {
  const ordered = sortEvents(events);
  const scale = scaleEvents === events ? ordered : sortEvents(scaleEvents);
  const executionEvent = (event) => event.type !== 'candidate.confirmed'
    && !(event.type === 'run.finished' && event.data?.status === 'interrupted');
  const executionEnd = scale.findLast(executionEvent);
  const visibleEnd = scaleEvents === events ? executionEnd : ordered.findLast(executionEvent);
  const endMs = Math.max(0, elapsed(executionEnd));
  const byId = new Map();

  function getAgent(id, parentId, role) {
    if (!byId.has(id)) {
      byId.set(id, { id, parentId: parentId ?? null, role, events: [], calls: [], children: [] });
    }
    const agent = byId.get(id);
    agent.parentId ??= parentId ?? null;
    agent.role ??= role;
    return agent;
  }

  for (const event of ordered) {
    if (!event.agentId) continue;
    const agent = getAgent(event.agentId, event.parentId, event.role);
    const data = event.data ?? {};
    agent.events.push(event);
    switch (event.type) {
      case 'agent.delegated':
        if (data.childId) getAgent(data.childId, agent.id, data.childRole).delegation = event;
        break;
      case 'agent.started':
        agent.start = event;
        break;
      case 'agent.finished':
        agent.end = event;
        break;
      case 'model.started':
        agent.calls.push({ call: data.call, start: event });
        break;
      case 'model.finished': {
        const call = agent.calls.findLast((record) => !record.end && record.call === data.call);
        if (call) call.end = event;
        break;
      }
    }
  }

  const roots = [];
  for (const agent of byId.values()) {
    const parent = byId.get(agent.parentId);
    if (parent) parent.children.push(agent);
    else roots.push(agent);
  }

  const agents = [];
  const visited = new Set();
  function appendBranch(agent, depth) {
    if (visited.has(agent.id)) return;
    visited.add(agent.id);
    agents.push({ ...agent, depth });
    for (const child of agent.children) appendBranch(child, depth + 1);
  }
  for (const agent of roots) appendBranch(agent, 0);
  for (const agent of byId.values()) appendBranch(agent, 0);

  return { agents, byId, endMs, observedMs: Math.min(endMs, elapsed(visibleEnd)) };
}

export function projectRun(run, cursor) {
  if (!run || cursor === null) return run;
  const events = run.events.filter((event) => event.seq <= cursor);
  const finished = events.findLast((event) => event.type === 'run.finished');
  const confirmed = events.findLast((event) => event.type === 'candidate.confirmed');
  const status = confirmed ? 'confirmed' : finished?.data?.status ?? 'running';
  const showCandidate = status === 'candidate' || status === 'confirmed';
  return {
    ...run, events, status,
    endedAt: finished?.at,
    candidate: showCandidate ? run.candidate : undefined,
    candidateHash: showCandidate ? run.candidateHash : undefined,
    confirmation: confirmed ? run.confirmation : undefined,
    questions: finished ? run.questions : undefined,
    message: finished ? run.message : undefined,
  };
}

function validationEvent(run) {
  return run?.events.findLast((event) => event.type === 'candidate.validated');
}

export function canConfirm(run, cursor) {
  return cursor === null && run?.status === 'candidate' && Boolean(run.candidate)
    && typeof run.candidateHash === 'string' && HASH_PATTERN.test(run.candidateHash)
    && validationEvent(run)?.data?.ok === true;
}

function formatDuration(ms) {
  if (ms > 0 && ms < 0.01) return '<0.01 ms';
  if (ms < 1000) return `${NUMBER_FORMAT.format(ms)} ms`;
  if (ms < 60_000) return `${NUMBER_FORMAT.format(ms / 1000)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  return `${minutes} 分 ${seconds} 秒`;
}

function formatDate(iso) {
  return Number.isFinite(Date.parse(iso)) ? TIME_FORMAT.format(new Date(iso)) : '';
}

function eventTitle(event, mode) {
  if (mode === 'demo' && event.type === 'model.started') return '执行示例决策';
  if (mode === 'demo' && event.type === 'model.finished') return '示例决策返回';
  if (event.type === 'decision.made') return ACTION[event.data?.action] ?? '记录决策';
  if (event.type === 'candidate.validated') return event.data?.ok ? '候选校验通过' : '候选校验失败';
  return EVENT_TITLE[event.type] ?? event.type;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function setBadge(node, label, tone = '') {
  node.textContent = label;
  node.dataset.tone = tone;
  return node;
}

function statusBadge(node, status) {
  return setBadge(node, statusLabel(status), STATUS[status]?.[1]);
}

function button(label, className = 'button button-small') {
  const node = element('button', className, label);
  node.type = 'button';
  return node;
}

function timeNode(iso, className) {
  const node = element('time', className, formatDate(iso));
  node.dateTime = iso;
  node.title = iso;
  return node;
}

function fieldList(entries) {
  const list = element('dl', 'inspect-fields');
  for (const [label, value] of entries) {
    if (value === null || value === undefined || value === '') continue;
    const row = element('div');
    const content = element('dd');
    if (value instanceof Node) content.append(value);
    else content.textContent = value;
    row.append(element('dt', '', label), content);
    list.append(row);
  }
  return list;
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function api(path, { body, signal } = {}) {
  const options = { signal, cache: 'no-store' };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new ApiError(result?.error ?? `请求失败（HTTP ${response.status}）`, response.status);
  return result;
}

const runPath = (id) => `/api/runs/${encodeURIComponent(id)}`;
const errorText = (error, fallback) => error instanceof ApiError ? error.message : fallback;

function init() {
  const get = (id) => document.getElementById(id);
  const prompt = get('prompt');
  const sampleSelect = get('sample-select');
  const form = get('requirement-form');
  const start = get('start-run');
  const historyDialog = get('history-dialog');
  const historyList = get('history-list');
  const seek = get('replay-seek');
  const eventList = get('event-list');
  const eventFilter = get('event-filter');
  const state = {
    config: null, configError: '', configLoading: true,
    mode: 'demo', forms: { demo: { sample: '', draft: '' }, live: { sample: '', draft: '' } },
    launching: false, formError: '',
    history: [], historyLoading: false, historyError: '', historyRevision: 0,
    selectedId: null, viewRevision: 0, run: null, runError: '', poll: null, reading: null,
    cursor: null, eventSeq: null, eventFilter: 'all', replayTimer: null, playing: false,
    confirmationLocks: new Set(), confirmationError: '', reviewKey: null,
  };

  function modeLabel(mode) {
    return state.config?.modes.find((entry) => entry.id === mode)?.label
      ?? ({ demo: '本地示例', live: '真实模型' })[mode] ?? mode;
  }

  function announce(text) {
    get('announcement').textContent = text;
  }

  function modeConfig() {
    return state.config?.modes.find((entry) => entry.id === state.mode);
  }

  function requestText() {
    const current = state.forms[state.mode];
    if (state.mode === 'live') return current.draft;
    return state.config?.samples.find((sample) => sample.id === current.sample)?.prompt ?? '';
  }

  function renderForm() {
    const demo = state.mode === 'demo';
    const config = modeConfig();
    const current = state.forms[state.mode];
    sampleSelect.value = current.sample;
    sampleSelect.disabled = !state.config?.samples.length;
    prompt.readOnly = demo;
    const text = requestText().replace(/\r\n?/g, '\n');
    if (prompt.value !== text) prompt.value = text;
    const modeNote = get('mode-note');
    let note = '服务端尚未配置 DeepSeek API Key。';
    if (state.configLoading) note = '正在读取运行配置…';
    else if (state.configError) note = '加载配置后可以开始运行。';
    else if (demo) note = '使用内置需求和预设决策，自定义需求可切换到真实模型。';
    else if (config?.available) note = `当前模型 ${config.model}。所填需求将发给模型。`;
    if (modeNote.textContent !== note) modeNote.textContent = note;
    get('config-error').hidden = !state.configError;
    get('config-message').textContent = state.configError;
    const error = get('form-error');
    error.hidden = !state.formError;
    error.textContent = state.formError;
    prompt.setAttribute('aria-invalid', String(Boolean(state.formError)));
    start.disabled = state.launching || !config?.available || !text.trim();
    get('start-run-label').textContent = state.launching ? '正在提交…' : '开始运行';
  }

  async function loadConfig() {
    state.configLoading = true;
    state.configError = '';
    renderForm();
    try {
      const config = await api('/api/config');
      state.config = config;
      const selected = config.samples.find((sample) => sample.id === 'complex') ?? config.samples[0];
      if (!state.forms.demo.sample && selected) state.forms.demo.sample = selected.id;
      sampleSelect.replaceChildren(new Option('选择内置需求', ''));
      for (const sample of config.samples) {
        const type = ({ simple: '简单', complex: '复合' })[sample.id];
        sampleSelect.append(new Option(type ? type + ' · ' + sample.title : sample.title, sample.id));
      }
    } catch (error) {
      state.configError = errorText(error, '暂时无法读取运行配置。');
    } finally {
      state.configLoading = false;
      renderForm();
      renderHistory();
    }
  }

  function switchMode(mode) {
    state.mode = mode;
    form.elements.mode.value = mode;
    state.formError = '';
    renderForm();
  }

  async function startRun() {
    if (start.disabled) return;
    const mode = state.mode;
    const revision = state.viewRevision;
    state.launching = true;
    state.formError = '';
    renderForm();
    try {
      const created = await api('/api/runs', { body: { prompt: requestText(), mode } });
      if (revision === state.viewRevision) {
        selectRun(created.id, created);
        if (matchMedia('(max-width: 750px)').matches) get('execution-title').focus();
        announce('已提交需求，运行已开始。');
      } else {
        addToHistory(created);
        announce('新运行已加入运行记录。');
      }
    } catch (error) {
      if (state.mode === mode) state.formError = errorText(error, '无法提交需求，请重试。');
    } finally {
      state.launching = false;
      renderForm();
    }
  }

  function renderHistory() {
    if (!historyDialog.open) return;
    const focusedId = document.activeElement?.dataset.runId;
    const rows = state.history.map((run) => {
      const row = element('li');
      const control = button('', 'history-item');
      const sample = state.config?.samples.find((entry) => entry.prompt === run.prompt);
      const name = sample?.title ?? (run.prompt.length > 96 ? `${run.prompt.slice(0, 96)}…` : run.prompt);
      control.dataset.runId = run.id;
      if (state.selectedId === run.id) control.setAttribute('aria-current', 'true');
      const badges = element('span', 'badge-group');
      badges.append(setBadge(element('span', 'badge'), modeLabel(run.mode)), statusBadge(element('span', 'badge badge-status'), run.status));
      const metadata = element('span', 'history-item-meta');
      if (run.startedAt) metadata.append(timeNode(run.startedAt));
      control.append(element('span', 'history-item-title', name), badges, metadata);
      row.append(control);
      return row;
    });
    historyList.replaceChildren(...rows);
    const historyState = get('history-state');
    historyState.hidden = rows.length > 0 || Boolean(state.historyError);
    historyState.textContent = state.historyLoading ? '正在读取运行记录…' : '还没有运行记录。';
    get('history-error').hidden = !state.historyError;
    get('history-message').textContent = state.historyError;
    if (focusedId) {
      [...historyList.querySelectorAll('button')].find((item) => item.dataset.runId === focusedId)?.focus({ preventScroll: true });
    }
  }

  async function refreshHistory() {
    const revision = ++state.historyRevision;
    state.historyLoading = true;
    state.historyError = '';
    renderHistory();
    try {
      const previous = state.history;
      const { runs } = await api('/api/runs');
      if (revision === state.historyRevision) {
        const newer = state.history.filter((entry) => !previous.includes(entry));
        state.history = mergeHistory(runs, newer);
      }
    } catch (error) {
      if (revision === state.historyRevision) state.historyError = errorText(error, '无法读取运行记录。');
    } finally {
      if (revision === state.historyRevision) {
        state.historyLoading = false;
        renderHistory();
      }
    }
  }

  function addToHistory(run) {
    const current = state.history.find((entry) => entry.id === run.id);
    if (current?.status === run.status) return;
    const { id, status, mode, model, prompt: savedPrompt, startedAt } = run;
    state.history = mergeHistory(state.history, [{ id, status, mode, model, prompt: savedPrompt, startedAt }]);
    renderHistory();
  }

  function selectRun(id, preview) {
    clearTimeout(state.poll);
    state.reading?.abort();
    state.reading = null;
    stopPlaying();
    state.selectedId = id;
    state.viewRevision += 1;
    state.run = null;
    state.runError = '';
    state.cursor = null;
    state.eventSeq = null;
    state.confirmationError = '';
    state.eventFilter = 'all';
    eventFilter.value = 'all';
    get('timeline-scroll').scrollLeft = 0;
    eventList.scrollTop = 0;
    delete get('event-content').dataset.event;
    if (preview) acceptRun(preview);
    else renderRun();
    readRun();
  }

  function acceptRun(run) {
    if (run.id !== state.selectedId) return;
    const previous = state.run;
    const events = sortEvents(run.events);
    const sequence = events.at(-1)?.seq ?? 0;
    const previousSequence = previous?.events.at(-1)?.seq ?? 0;
    if (sequence < previousSequence) return;
    const recovered = Boolean(state.runError);
    state.runError = '';
    const update = !previous || sequence !== previousSequence || run.status !== previous.status
      || run.candidateHash !== previous.candidateHash;
    if (update) {
      state.run = { ...run, events };
      addToHistory(run);
      if (isActive(previous) && !isActive(run)) announce(`运行状态：${statusLabel(run.status)}。`);
    }
    if (update || recovered) renderRun();
  }

  async function readRun() {
    const id = state.selectedId;
    const revision = state.viewRevision;
    if (!id || state.reading) return;
    clearTimeout(state.poll);
    const controller = new AbortController();
    state.reading = controller;
    let retry = true;
    try {
      const run = await api(runPath(id), { signal: controller.signal });
      if (revision === state.viewRevision) acceptRun(run);
    } catch (error) {
      if (revision !== state.viewRevision || controller.signal.aborted) return;
      retry = !(error instanceof ApiError) || error.status >= 500 || error.status === 429;
      state.runError = errorText(error, '暂时无法刷新运行。');
      renderRun();
    } finally {
      if (state.reading === controller) state.reading = null;
      if (revision === state.viewRevision && retry && isActive(state.run)) {
        state.poll = setTimeout(readRun, state.runError ? 1800 : 450);
      }
    }
  }

  function stopPlaying() {
    clearTimeout(state.replayTimer);
    state.playing = false;
  }

  function moveCursor(seq) {
    state.cursor = seq;
    state.eventSeq = null;
  }

  function replayNext() {
    const events = state.run.events;
    const index = events.findIndex((event) => event.seq === state.cursor);
    const current = events[index];
    const next = events[index + 1];
    if (!next) {
      stopPlaying();
      moveCursor(null);
      renderRun();
      return;
    }
    const delay = Math.min(1500, Math.max(100, elapsed(next) - elapsed(current)));
    state.replayTimer = setTimeout(() => {
      moveCursor(next.seq);
      renderRun();
      replayNext();
    }, delay);
  }

  function togglePlay() {
    if (state.playing) {
      stopPlaying();
      renderRun();
      return;
    }
    const events = state.run?.events ?? [];
    if (events.length < 2) return;
    if (state.cursor === null || state.cursor === events.at(-1).seq) moveCursor(events[0].seq);
    state.playing = true;
    renderRun();
    replayNext();
  }

  function renderRun() {
    const view = projectRun(state.run, state.cursor);
    const stage = ['candidate', 'confirmed', 'needs_clarification'].includes(view?.status) ? 'review'
      : state.selectedId ? 'execution' : 'requirement';
    for (const link of document.querySelectorAll('[data-stage]')) {
      if (link.dataset.stage === stage) link.setAttribute('aria-current', 'step');
      else link.removeAttribute('aria-current');
    }
    renderTrace(view);
    renderReview(view);
  }

  function renderTrace(view) {
    const active = get('trace-active');
    const traceEmpty = get('trace-empty');
    const notice = get('trace-notice');
    const badgeGroup = get('trace-badges');
    notice.hidden = !state.runError;
    notice.dataset.tone = view ? 'warning' : 'danger';
    get('trace-message').textContent = state.runError;
    get('retry-run').hidden = !state.runError;
    active.hidden = !view;
    badgeGroup.hidden = !view;
    traceEmpty.hidden = Boolean(view);
    traceEmpty.querySelector('#trace-empty-title').textContent = state.selectedId ? (state.runError ? '无法打开运行' : '正在读取运行…') : '尚未开始运行';
    traceEmpty.querySelector('#trace-empty-note').textContent = state.selectedId ? '' : '运行后可查看 Agent 任务、调用时序和结果。';
    if (!view) return;

    const timeline = buildTimeline(view.events, state.run.events);
    const focused = document.activeElement?.dataset.focusKey;
    const visibleEvents = view.events.filter((event) => state.eventFilter === 'all' || event.type.startsWith(`${state.eventFilter}.`));
    const pinned = visibleEvents.find((event) => event.seq === state.eventSeq);
    const selected = pinned ?? visibleEvents.at(-1);
    const eventsTop = eventList.scrollTop;
    setBadge(get('trace-mode'), modeLabel(view.mode));
    const status = get('trace-status');
    if (state.cursor !== null && view.status === 'running') setBadge(status, '执行阶段', 'accent');
    else statusBadge(status, view.status);
    const calls = timeline.agents.reduce((sum, agent) => sum + agent.calls.length, 0);
    const callLabel = view.mode === 'demo' ? '示例决策' : '模型调用';
    get('legend-call-text').textContent = callLabel;
    get('event-model-option').textContent = callLabel;
    get('trace-metrics').replaceChildren(
      element('span', '', `${timeline.agents.length} 个 Agent`),
      element('span', '', `${calls} 次${callLabel}`),
      element('span', '', `${view.status === 'interrupted' ? '记录至' : '用时'} ${formatDuration(timeline.observedMs)}`),
    );
    get('timeline-legend').hidden = timeline.agents.length === 0;
    renderRunContext(view);
    renderTimeline(timeline, selected?.seq, view.mode, view.status, callLabel);
    renderReplay();
    get('trace-details').hidden = !view.events.length;
    get('event-list-empty').hidden = Boolean(visibleEvents.length);
    renderEvents(visibleEvents, selected?.seq, view.mode);
    renderInspector(selected, timeline, view.mode);
    eventList.scrollTop = pinned ? eventsTop : eventList.scrollHeight;
    if (focused) {
      [...active.querySelectorAll('[data-focus-key]')].find((item) => item.dataset.focusKey === focused)?.focus({ preventScroll: true });
    }
  }

  function renderRunContext(run) {
    const host = get('run-context');
    if (host.dataset.runId === run.id) return;
    const details = element('details', 'run-context');
    details.append(element('summary', '', '查看原始请求'), element('p', '', run.prompt));
    host.dataset.runId = run.id;
    host.replaceChildren(details);
  }

  function setPercentage(node, key, ms, endMs) {
    node.style.setProperty(key, `${endMs ? (100 * Math.min(endMs, Math.max(0, ms))) / endMs : 0}%`);
  }

  function plotInterval(node, startMs, stopMs, endMs) {
    setPercentage(node, '--start', startMs, endMs);
    setPercentage(node, '--span', stopMs - startMs, endMs);
    node.classList.toggle('is-instant', stopMs <= startMs);
  }

  function tagEvent(control, event, key, selectedSeq) {
    control.dataset.eventSeq = event.seq;
    control.dataset.focusKey = key;
    control.classList.toggle('is-selected', event.seq === selectedSeq);
    control.setAttribute('aria-pressed', String(event.seq === selectedSeq));
  }

  function renderTimeline(timeline, selectedSeq, mode, runStatus, callLabel) {
    const { agents, byId, endMs, observedMs } = timeline;
    const host = get('timeline');
    if (!agents.length) {
      const note = runStatus === 'running' ? '等待第一个 Agent 开始任务。' : '该运行没有 Agent 记录。';
      host.replaceChildren(element('p', 'timeline-empty', note));
      host.classList.add('timeline-is-empty');
      return;
    }
    host.classList.remove('timeline-is-empty');
    const ticks = endMs === 0 ? [0] : [0, .25, .5, .75, 1].map((fraction) => fraction * endMs);
    const axis = element('div', 'axis');
    const axisTrack = element('div', 'axis-track');
    for (const ms of ticks) {
      const tick = element('span', 'axis-tick', formatDuration(ms));
      setPercentage(tick, '--position', ms, endMs);
      axisTrack.append(tick);
    }
    axis.append(element('span', 'axis-label', 'Agent 委派'), axisTrack);
    const lanes = agents.map((agent) => {
      const lane = element('div', 'lane');
      const parent = byId.get(agent.parentId);
      const origin = agent.start ?? agent.delegation;
      const label = origin ? button('', 'lane-label') : element('div', 'lane-label');
      label.style.setProperty('--depth', Math.min(agent.depth, 4));
      label.classList.toggle('has-parent', Boolean(parent));
      const role = roleLabel(agent.role) ?? agent.id;
      const startMs = elapsed(agent.start);
      const stopMs = agent.end ? elapsed(agent.end) : observedMs;
      const timing = agent.start ? `${formatDuration(startMs)} 至 ${formatDuration(stopMs)}` : '等待开始';
      const parentRole = roleLabel(parent?.role) ?? agent.parentId;
      const relationship = parentRole ? `，由${parentRole}委派` : '';
      const agentStatus = agent.end?.data?.status;
      let progress = '等待开始';
      if (agentStatus) progress = agentStatus === 'candidate' ? '已生成候选' : statusLabel(agentStatus);
      else if (runStatus !== 'running') progress = agent.start ? '无结束记录' : '未开始';
      else if (agent.start) progress = '进行中';
      const description = `${role}${relationship}，${timing}，${progress}`;
      label.title = description;
      label.setAttribute('aria-label', description);
      const identity = element('span', 'lane-identity');
      identity.append(element('span', agent.start ? 'lane-role' : 'lane-role lane-pending', role), element('span', 'lane-state', progress));
      label.append(identity);
      if (origin) tagEvent(label, origin, `lane-${agent.id}`, selectedSeq);
      const track = element('div', 'lane-track');
      for (const ms of ticks) {
        const line = element('span', 'lane-gridline');
        line.setAttribute('aria-hidden', 'true');
        setPercentage(line, '--position', ms, endMs);
        track.append(line);
      }
      if (agent.start) {
        const span = element('span', 'agent-span');
        span.classList.toggle('is-open', !agent.end && runStatus === 'running');
        span.setAttribute('aria-hidden', 'true');
        plotInterval(span, startMs, stopMs, endMs);
        track.append(span);
      }
      for (const call of agent.calls) {
        const control = button('', 'model-segment');
        const callStart = elapsed(call.start);
        const callEnd = call.end ? elapsed(call.end) : stopMs;
        const callStatus = call.end?.data?.status;
        const label = `${role} · ${callLabel} ${call.call ?? ''} · ${formatDuration(callStart)}–${formatDuration(callEnd)} · ${statusLabel(callStatus ?? (agent.end || runStatus !== 'running' ? 'interrupted' : 'running'))}`;
        if (callStatus === 'failed' || callStatus === 'timed_out') control.dataset.tone = 'danger';
        control.classList.toggle('is-open', !call.end && runStatus === 'running');
        control.title = label;
        control.setAttribute('aria-label', label);
        plotInterval(control, callStart, callEnd, endMs);
        tagEvent(control, call.end ?? call.start, `model-${call.start.seq}`, selectedSeq);
        track.append(control);
      }
      const pins = new Map();
      for (const event of agent.events.filter((entry) => PIN_TYPES.has(entry.type))) {
        const ms = elapsed(event);
        if (!pins.has(ms)) pins.set(ms, []);
        pins.get(ms).push(event);
      }
      for (const [ms, group] of pins) {
        const event = group.find((entry) => entry.seq === selectedSeq) ?? group.at(-1);
        const control = button('', 'event-pin');
        const label = group.length > 1 ? `${role} · ${group.length} 条事件 · ${formatDuration(ms)}` : `${role} · ${eventTitle(event, mode)} · ${formatDuration(ms)}`;
        control.title = label;
        control.setAttribute('aria-label', label);
        setPercentage(control, '--position', ms, endMs);
        tagEvent(control, event, `pin-${group[0].seq}`, selectedSeq);
        track.append(control);
      }
      lane.append(label, track);
      return lane;
    });
    host.replaceChildren(axis, ...lanes);
  }

  function renderReplay() {
    const events = state.run.events;
    const play = get('replay-play');
    const index = state.cursor === null ? events.length - 1 : events.findIndex((event) => event.seq === state.cursor);
    get('replay-controls').hidden = !events.length;
    play.disabled = events.length < 2;
    play.classList.toggle('is-playing', state.playing);
    get('replay-play-label').textContent = state.playing ? '暂停' : '播放';
    get('replay-latest').disabled = state.cursor === null;
    seek.disabled = events.length < 2;
    seek.max = String(Math.max(0, events.length - 1));
    seek.value = String(Math.max(0, index));
    seek.setAttribute('aria-valuetext', `第 ${index + 1} 条，共 ${events.length} 条事件`);
    get('replay-count').textContent = `事件 ${index + 1} / ${events.length}`;
  }

  function renderEvents(events, selectedSeq, mode) {
    const rows = events.map((event) => {
      const row = element('li');
      const control = button('', 'event-button');
      tagEvent(control, event, `event-${event.seq}`, selectedSeq);
      const label = element('span', 'event-title', eventTitle(event, mode));
      const time = element('span', 'event-time', `+${formatDuration(elapsed(event))}`);
      if (event.at) time.title = `${formatDate(event.at)} · ${event.at}`;
      control.append(label, time);
      row.append(control);
      return row;
    });
    eventList.replaceChildren(...rows);
  }

  function renderInspector(event, timeline, mode) {
    const host = get('event-content');
    if (!event) {
      delete host.dataset.event;
      host.replaceChildren(element('p', 'event-empty', '选择一条事件查看详情。'));
      return;
    }
    const data = event.data ?? {};
    const agent = timeline.byId.get(event.agentId);
    const parent = timeline.byId.get(event.parentId);
    const relatedCall = agent?.calls.find((call) => call.start.seq === event.seq || call.end?.seq === event.seq);
    const eventSignature = `${state.selectedId}:${event.seq}:${relatedCall?.end?.seq ?? ''}`;
    if (host.dataset.event === eventSignature) return;
    host.dataset.event = eventSignature;
    const relatedMode = data.mode ? modeLabel(data.mode) : undefined;
    const when = event.at ? timeNode(event.at) : undefined;
    const callDuration = relatedCall?.end ? formatDuration(elapsed(relatedCall.end) - elapsed(relatedCall.start)) : undefined;
    const title = element('div', 'event-overview');
    title.append(element('p', '', eventTitle(event, mode)), element('span', 'event-time', `+${formatDuration(elapsed(event))}`));
    const list = fieldList([
      ['记录时间', when],
      ['Agent', roleLabel(event.role) ?? event.agentId],
      ['上级 Agent', roleLabel(parent?.role) ?? event.parentId],
      ['委派给', data.childRole ?? data.childId],
      ['任务目标', data.goal],
      ['交接笔记 ID', event.type === 'agent.delegated' && Array.isArray(data.noteIds) ? data.noteIds.join('、') || '无' : undefined],
      ['决策依据', data.reason],
      ['返回结果', data.result],
      ['摘要', data.summary],
      ['新摘要 ID', event.type === 'context.compacted' ? data.summaryId : undefined],
      ['记录 ID', Array.isArray(data.ids) ? data.ids.join('、') : undefined],
      ['上下文变化', data.beforeChars === undefined ? undefined : `${data.beforeChars} → ${data.afterChars} 字符`],
      ['压缩触发', ({ model: mode === 'demo' ? '预设决策' : '模型决定', budget: '上下文预算' })[data.trigger] ?? data.trigger],
      ['调用编号', data.call],
      ['调用用时', callDuration],
      ['校验问题', Array.isArray(data.violations) ? data.violations.join('\n') : undefined],
      ['状态', data.status ? statusLabel(data.status) : undefined],
      ['说明', data.message],
      ['执行模式', relatedMode],
      ['模型', relatedMode && data.mode === 'live' ? data.model : undefined],
      ['确认 SHA-256', data.candidateHash],
    ]);
    const raw = element('details', 'inspect-raw');
    raw.append(element('summary', '', '原始事件'), element('pre', '', JSON.stringify(event, null, 2)));
    host.replaceChildren(title, list, raw);
  }

  function selectEvent(seq, fromTimeline) {
    const view = projectRun(state.run, state.cursor);
    const selected = view?.events.find((event) => event.seq === seq);
    if (!selected) return;
    if (fromTimeline && state.eventFilter !== 'all' && !selected.type.startsWith(`${state.eventFilter}.`)) {
      state.eventFilter = 'all';
      eventFilter.value = 'all';
    }
    state.eventSeq = seq;
    renderRun();
    if (fromTimeline) {
      const event = [...eventList.querySelectorAll('[data-event-seq]')].find((item) => Number(item.dataset.eventSeq) === seq);
      if (event) {
        eventList.scrollTop += event.getBoundingClientRect().top - eventList.getBoundingClientRect().top - eventList.clientHeight / 2;
      }
    }
  }

  function candidateRule(requirement, index) {
    const rule = element('details', 'rule');
    rule.open = index === 0;
    const heading = element('summary');
    heading.append(element('span', 'rule-id', requirement.id), element('span', 'rule-text', requirement.rule));
    const detail = element('div', 'rule-detail');
    const scenario = element('dl', 'scenario');
    for (const [label, key] of [['Given', 'given'], ['When', 'when'], ['Then', 'then']]) {
      scenario.append(element('dt', '', label), element('dd', '', requirement.scenario?.[key]));
    }
    detail.append(
      element('h4', '', '原文依据'), element('blockquote', 'rule-source', requirement.quote),
      element('h4', '', '验收场景'), scenario,
    );
    rule.append(heading, detail);
    return rule;
  }

  function renderCandidate(view) {
    const { candidate, candidateHash, confirmation } = view;
    const badgeGroup = get('review-badges');
    const content = get('review-body');
    if (validationEvent(view)?.data?.ok) {
      badgeGroup.append(setBadge(element('span', 'badge badge-status'), '程序校验通过', 'success'));
    }
    if (view.status === 'confirmed') badgeGroup.append(statusBadge(element('span', 'badge badge-status'), view.status));
    const requirements = candidate.requirements ?? [];
    const rules = element('div', 'rule-list');
    rules.append(...requirements.map(candidateRule));
    const footer = element('div', 'review-footer');
    const basis = element('details', 'review-basis');
    basis.append(element('summary', '', '候选版本与校验记录'), fieldList([
      ['候选 SHA-256', candidateHash],
      ['校验范围', '数据格式、规则 ID、原文摘录和验收场景'],
      ['人工确认时间', confirmation?.at ? timeNode(confirmation.at) : undefined],
      ['确认 SHA-256', confirmation?.candidateHash],
    ]));
    footer.append(basis);
    if (view.status === 'candidate') {
      const confirm = button('确认候选', 'button button-primary');
      confirm.id = 'confirm-candidate';
      confirm.addEventListener('click', confirmCandidate);
      footer.append(confirm);
    }
    if (view.status === 'confirmed' && confirmation?.at) {
      const note = element('p', 'confirmation-note', '确认于 ');
      note.id = 'confirmation-receipt';
      note.tabIndex = -1;
      note.append(timeNode(confirmation.at));
      footer.append(note);
    }
    const error = element('p', 'inline-notice confirmation-error');
    error.id = 'confirmation-error';
    error.dataset.tone = 'danger';
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const replayNote = element('p', 'review-count');
    replayNote.id = 'confirmation-replay-note';
    replayNote.hidden = true;
    content.append(
      element('h3', 'review-title', candidate.title),
      element('p', 'review-count', `${requirements.length} 条规则`),
      rules, footer, replayNote, error,
    );
  }

  function renderReview(view) {
    const key = JSON.stringify([view?.id, view?.status, view?.candidateHash, validationEvent(view)?.data?.ok, view?.confirmation?.at]);
    if (state.reviewKey !== key) {
      state.reviewKey = key;
      const content = get('review-body');
      get('review-badges').replaceChildren();
      content.replaceChildren();
      if (view?.candidate) renderCandidate(view);
      else if (view?.status === 'needs_clarification') {
        const list = element('ul', 'clarification-list');
        for (const question of view.questions ?? []) list.append(element('li', '', question));
        content.append(element('h3', 'review-title', '需要补充的信息'), list);
      } else if (['failed', 'blocked', 'interrupted'].includes(view?.status)) {
        const reason = element('p', 'inline-notice', view.message ?? statusLabel(view.status));
        reason.dataset.tone = STATUS[view.status][1];
        content.append(reason);
      } else {
        content.append(element('p', 'review-empty', '运行校验通过后，可查看规则的原文依据与验收场景。'));
      }
    }
    const confirm = get('confirm-candidate');
    if (confirm) {
      const pending = state.confirmationLocks.has(state.selectedId);
      confirm.textContent = pending ? '正在确认…' : '确认候选';
      confirm.disabled = pending || !canConfirm(view, state.cursor);
      const replayNote = get('confirmation-replay-note');
      const replaying = state.cursor !== null;
      replayNote.hidden = !replaying;
      replayNote.textContent = replaying ? '当前正在回放。回到最新事件后可处理待确认的候选。' : '';
    }
    const error = get('confirmation-error');
    if (error) {
      error.hidden = !state.confirmationError;
      error.textContent = state.confirmationError;
    }
  }

  async function confirmCandidate() {
    const run = state.run;
    if (!canConfirm(run, state.cursor) || state.confirmationLocks.has(run.id)) return;
    const { id, candidateHash } = run;
    const revision = state.viewRevision;
    state.confirmationLocks.add(id);
    state.confirmationError = '';
    renderReview(run);
    try {
      const confirmed = await api(`${runPath(id)}/confirm`, { body: { candidateHash } });
      if (confirmed.id !== id || confirmed.confirmation?.candidateHash !== candidateHash) {
        throw new ApiError('无法核对确认记录。请从运行记录重新打开该候选。');
      }
      if (revision === state.viewRevision) {
        const restoreFocus = document.activeElement?.id === 'confirm-candidate';
        acceptRun(confirmed);
        if (restoreFocus) get('confirmation-receipt')?.focus({ preventScroll: true });
        announce('候选已确认。');
      } else {
        addToHistory(confirmed);
        if (state.selectedId === id) readRun();
      }
    } catch (error) {
      if (revision === state.viewRevision) state.confirmationError = errorText(error, '暂时无法确认候选，请重试。');
    } finally {
      state.confirmationLocks.delete(id);
      if (state.selectedId === id) renderReview(projectRun(state.run, state.cursor));
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    startRun();
  });
  form.addEventListener('change', (event) => {
    if (event.target.name === 'mode') switchMode(event.target.value);
  });
  prompt.addEventListener('input', () => {
    if (state.mode === 'live') {
      state.forms.live.draft = prompt.value;
      state.forms.live.sample = '';
    }
    state.formError = '';
    renderForm();
  });
  prompt.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      startRun();
    }
  });
  sampleSelect.addEventListener('change', () => {
    const current = state.forms[state.mode];
    current.sample = sampleSelect.value;
    if (state.mode === 'live' && current.sample) {
      current.draft = state.config.samples.find((entry) => entry.id === current.sample)?.prompt ?? current.draft;
    }
    state.formError = '';
    renderForm();
  });
  get('retry-config').addEventListener('click', loadConfig);
  get('retry-run').addEventListener('click', readRun);
  get('retry-history').addEventListener('click', refreshHistory);
  get('open-history').addEventListener('click', () => {
    historyDialog.showModal();
    refreshHistory();
  });
  historyList.addEventListener('click', (event) => {
    const control = event.target.closest('[data-run-id]');
    if (control) {
      selectRun(control.dataset.runId);
      historyDialog.close();
      get('execution-title').focus();
    }
  });
  get('replay-play').addEventListener('click', togglePlay);
  get('replay-latest').addEventListener('click', () => {
    stopPlaying();
    moveCursor(null);
    renderRun();
  });
  seek.addEventListener('input', () => {
    const event = state.run.events[Number(seek.value)];
    if (!event) return;
    stopPlaying();
    moveCursor(event.seq);
    renderRun();
  });
  get('timeline').addEventListener('click', (event) => {
    const control = event.target.closest('[data-event-seq]');
    if (control) selectEvent(Number(control.dataset.eventSeq), true);
  });
  eventFilter.addEventListener('change', () => {
    state.eventFilter = eventFilter.value;
    state.eventSeq = null;
    renderRun();
  });
  eventList.addEventListener('click', (event) => {
    const control = event.target.closest('[data-event-seq]');
    if (control) selectEvent(Number(control.dataset.eventSeq), false);
  });
  renderRun();
  loadConfig();
}

if (typeof document !== 'undefined') init();
