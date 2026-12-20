import {openOrchestrationDialog} from './orchestration-dialog.js';
import {agentStatus, cell, compressionSource, EVENTS, ROLES, STAGES, STATUS} from './orchestration-labels.js';
import {buildAgentTree, eventContextSamples, orderEvents, semanticLabel, stringIds} from './orchestration-model.js';

const UI = {
  title: ['Agent activity', '智能体轨迹'],
  openView: ['Open orchestration view', '打开协同全景'],
  loading: ['Loading Agent activity…', '正在读取智能体轨迹…'],
  empty: ['No Agent events were recorded for this message.', '这条消息没有记录智能体事件。'],
  error: ['Could not load Agent activity.', '无法读取智能体轨迹。'],
  retry: ['Retry loading', '重试读取'],
  agents: ['Agent assignments', '智能体分工'],
  events: ['Event timeline', '事件时间线'],
  input: ['Input revision', '输入版本'],
  output: ['Installed revision', '已安装版本'],
  attempt: ['Attempt', '尝试'],
  notes: ['Notes', '笔记'],
  call: ['Model call', '模型调用'],
  time: ['Elapsed time', '经过时间'],
};
function renderStage(run, make, language) {
  const text = key => UI[key][language];
  const role = key => cell(ROLES, key, language);
  const status = key => cell(STATUS, key, language);
  const label = make('div', '', 'studio-agent-trace-stage-label');
  const stage = make('section', '', 'studio-agent-trace-stage');
  const title = cell(STAGES, run.stage, language);
  stage.setAttribute('aria-label', title);
  label.append(make('strong', title));
  const badge = (value) => {
    const chip = make('span', status(value), 'studio-agent-trace-status');
    if (Object.hasOwn(STATUS, value)) chip.dataset.tone = STATUS[value][2];
    return chip;
  };
  if (run.status) label.append(badge(run.status));
  if (run.attempt > 0) label.append(make('span', `${text('attempt')} ${run.attempt + 1}`, 'studio-agent-trace-meta'));
  stage.append(label);
  const versions = make('div', '', 'studio-agent-trace-meta studio-agent-trace-versions');
  for (const [name, version] of [['input', run.inputWorking], ['output', run.outputWorking]]) {
    if (Number.isSafeInteger(version?.revision)) {
      const revision = make('span', `${text(name)} ${version.revision}`);
      if (version.hash) revision.title = version.hash;
      versions.append(revision);
    }
  }
  if (versions.children.length) stage.append(versions);

  const events = orderEvents(run.events);
  const {roots} = buildAgentTree(events);
  const tree = make('ul', '', 'studio-agent-trace-tree');
  tree.setAttribute('aria-label', text('agents'));
  function appendAgent(parent, agent) {
    const item = make('li');
    item.dataset.agentId = agent.id;
    const row = make('div', '', 'studio-agent-trace-agent');
    const agentRole = role(agent.role);
    row.append(make('strong', agent.label || agentRole || agent.id));
    if (agent.label && agentRole && agent.label !== agentRole) row.append(make('span', agentRole, 'studio-agent-trace-status'));
    row.append(badge(agentStatus(agent)));
    if (agent.goal) row.append(make('span', agent.goal, 'studio-agent-trace-agent-goal'));
    item.append(row);
    if (agent.children.length) {
      const branches = make('ul');
      for (const child of agent.children) appendAgent(branches, child);
      if (branches.children.length) item.append(branches);
    }
    parent.append(item);
  }
  for (const agent of roots) appendAgent(tree, agent);
  if (tree.children.length) stage.append(tree);

  const firstTime = Date.parse(events[0]?.time);
  const number = new Intl.NumberFormat(language ? 'zh-CN' : 'en', {maximumFractionDigits: 1});
  const timeline = make('ol', '', 'studio-agent-trace-events');
  timeline.setAttribute('aria-label', text('events'));
  for (const event of events) {
    const row = make('li');
    row.dataset.eventType = event.type;
    const eventTime = Date.parse(event.time);
    if (Number.isFinite(firstTime) && Number.isFinite(eventTime)) {
      const seconds = Math.max(0, eventTime - firstTime) / 1000;
      const time = make('time', `+${seconds.toFixed(seconds < 10 ? 1 : 0)}s`, 'studio-agent-trace-time');
      time.dateTime = event.time;
      time.title = event.time;
      time.setAttribute('aria-label', `${text('time')} ${seconds} s`);
      row.append(time);
    }
    const item = make('div', '', 'studio-agent-trace-event-body');
    const heading = make('div', '', 'studio-agent-trace-event-heading');
    heading.append(make('strong', cell(EVENTS, event.type, language)));
    const actor = semanticLabel(event.label, event.role) || role(event.role) || event.agentId;
    if (actor) heading.append(make('span', `${actor}${event.agentId ? ` · ${event.agentId}` : ''}`, 'studio-agent-trace-meta'));
    item.append(heading);
    const activityStatus = event.status ?? (typeof event.ok === 'boolean' ? event.ok ? 'ok' : 'failed' : null);
    const notes = stringIds(event.type === 'agent.delegated' ? event.noteIds : event.ids);
    const change = Number.isSafeInteger(event.beforeChars) && Number.isSafeInteger(event.afterChars)
      ? `${event.beforeChars} → ${event.afterChars} ${language ? '字符' : 'chars'}` : null;
    const watermarks = eventContextSamples(event).map(sample => `${number.format(sample.utilizationPct)}%`).join(' → ');
    const details = [semanticLabel(event.childLabel, event.childRole) || role(event.childRole), event.tool, event.call && String(event.call),
      activityStatus && status(activityStatus), (notes.length || event.noteId) && `${text('notes')} ${notes.length ? notes.join(', ') : event.noteId}`,
      event.type === 'context.compacted' && compressionSource(event.trigger, language), change,
      watermarks, event.errorCode].filter(Boolean);
    if (details.length) item.append(make('p', details.join(' · '), 'studio-agent-trace-meta'));
    const narrative = event.summary ?? event.result ?? event.goal;
    if (typeof narrative === 'string' && narrative.trim()) item.append(make('p', narrative, 'studio-agent-trace-narrative'));
    row.append(item);
    timeline.append(row);
  }
  const history = make('details', '', 'studio-agent-trace-history');
  history.append(make('summary', `${text('events')} (${events.length})`), timeline);
  stage.append(history);
  return stage;
}

export function createAgentTracePanel({api, url, projectId, requestId, make, isCurrent}) {
  const panel = make('details', '', 'studio-agent-trace');
  const heading = make('summary');
  const content = make('div', '', 'studio-agent-trace-content');
  const toolbar = make('div', '', 'studio-agent-trace-launch');
  const launcher = make('button', '', 'se-button se-button--small');
  launcher.type = 'button';
  launcher.setAttribute('aria-haspopup', 'dialog');
  toolbar.append(launcher);
  panel.append(heading, content);
  let language = 0;
  let version;
  let runs;
  let failure;
  let loading = null;
  let dialog;

  launcher.addEventListener('click', () => {
    if (!runs?.length || !isCurrent() || dialog?.open) return;
    const opened = openOrchestrationDialog({runs, requestId, language, trigger: launcher,
      restoreFocus: () => isCurrent() && panel.open && launcher.isConnected});
    dialog = opened;
    opened.addEventListener('close', () => { if (dialog === opened) dialog = null; }, {once: true});
  });

  function render() {
    const text = key => UI[key][language];
    heading.textContent = text('title');
    if (runs?.length) {
      launcher.textContent = text('openView');
      content.replaceChildren(toolbar, ...runs.map(run => renderStage(run, make, language)));
      return;
    }
    const message = make('p', runs ? text('empty') : failure ? text('error') : text('loading'), 'studio-agent-trace-meta');
    message.setAttribute('role', 'status');
    content.replaceChildren(message);
    if (failure) {
      if (failure.message) content.append(make('p', failure.message, 'studio-agent-trace-meta'));
      const retry = make('button', text('retry'), 'btn small');
      retry.type = 'button';
      retry.addEventListener('click', load);
      content.append(retry);
    }
  }

  async function load() {
    if (loading || runs || !isCurrent()) return;
    const ticket = {};
    loading = ticket;
    failure = null;
    render();
    try {
      const data = await api(url);
      if (loading !== ticket || !isCurrent()) return;
      if (data?.schema !== 'aisep-conversation-orchestration/1' || data.projectId !== projectId || data.requestId !== requestId
        || !Array.isArray(data.runs) || data.runs.some(run => typeof run?.stage !== 'string' || !Array.isArray(run.events))) {
        throw new Error();
      }
      runs = data.runs;
    } catch (error) {
      if (loading === ticket && isCurrent()) failure = error;
    } finally {
      if (loading === ticket) {
        loading = null;
        if (isCurrent()) render();
      }
    }
  }

  panel.addEventListener('toggle', () => panel.open && !failure && load());
  return {element: panel, dispose() { dialog?.close(); }, update(turn, locale) {
    const previousLanguage = language;
    language = locale === 'zh-CN' ? 1 : 0;
    const nextVersion = `${turn.status}:${turn.retryCount ?? 0}:${turn.finishedAt ?? ''}`;
    if (version !== nextVersion) {
      dialog?.close();
      version = nextVersion;
      loading = null;
      runs = null;
      failure = null;
      if (panel.open) void load();
      else render();
    } else if (language !== previousLanguage) render();
  }};
}
