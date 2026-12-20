import {buildReplayState, defaultOrchestrationStage, orchestrationStageStats, contextPressureAxis, eventContextSamples, eventTime, findContextEventSteps, layoutAgentTree, orderEvents, projectTopology, stringIds} from './orchestration-model.js';
import {agentStatus, cell, compressionSource, DISPATCH_TIERS, EVENTS, ROLES, STAGES, STATUS} from './orchestration-labels.js';

const UI = {
  title: ['Orchestration view', '协同全景'],
  close: ['Close', '关闭'],
  stage: ['Stage', '阶段'],
  attempt: ['Attempt', '尝试'],
  reset: ['Reset', '重置'],
  previous: ['Previous step', '上一步'],
  play: ['Play', '播放'],
  pause: ['Pause', '暂停'],
  next: ['Next step', '下一步'],
  replay: ['Replay step', '回放步'],
  beforeStart: ['Before the first event', '首个事件之前'],
  speed: ['Speed', '倍速'],
  levels: ['Levels / Agents', '层级数 / 智能体数'],
  dispatchTier: ['Adaptive dispatch tier', '自适应调度档位'],
  peak: ['Peak parallel Agents', '并行智能体峰值'],
  peakMethod: ['Counts distinct Agents across overlapping model and tool execution.', '按实际重叠的模型和工具执行区间统计不同智能体。'],
  noMeasuredWork: ['No timed execution recorded.', '此步暂无可测的执行区间。'],
  modelTime: ['Model calls / Total time', '模型调用 / 总耗时'],
  completedTime: ['Sum of completed model-call durations.', '已结束模型调用的耗时总和。'],
  rootContext: ['Coordinator context', '主协调器上下文'],
  topology: ['Agent topology', '智能体拓扑'],
  zoom: ['Topology zoom', '拓扑缩放'],
  zoomOut: ['Zoom out', '缩小'],
  zoomReset: ['Reset zoom', '重置缩放'],
  zoomIn: ['Zoom in', '放大'],
  topologyView: ['Topology view', '拓扑视图'],
  groupedView: ['Grouped view', '分组视图'],
  rawView: ['Raw view', '原始视图'],
  fit: ['Fit', '适配'],
  fitToView: ['Fit to view', '适配视口'],
  collapse: ['Collapse subtree', '折叠子树'],
  expand: ['Expand subtree', '展开子树'],
  hiddenAgents: ['hidden Agents', '个隐藏智能体'],
  attempts: ['attempts', '次尝试'],
  fitLimited: ['Scroll the topology or collapse branches to fit more agents.', '滚动查看完整拓扑，或折叠子树以容纳更多节点。'],
  noAgents: ['No Agent activity at this step.', '此步暂无智能体活动。'],
  depth: ['Depth', '深度'],
  compacted: ['Compacted', '已压缩'],
  calls: ['Model calls', '模型调用'],
  delegatedNotes: ['Notes handed off', '交接笔记'],
  timeline: ['Execution timeline', '执行时间轴'],
  elapsed: ['Time from stage start', '距阶段开始时间'],
  agentSpan: ['Agent lifetime', '智能体生命周期'],
  modelSpan: ['Model call', '模型调用'],
  toolSpan: ['Tool call', '工具调用'],
  compression: ['Compaction', '压缩'],
  restoration: ['Restoration', '恢复'],
  validation: ['Validation / submission', '校验 / 提交'],
  noTimes: ['Timestamps unavailable.', '缺少时间戳。'],
  context: ['Context pressure', '上下文水位'],
  contextChart: ['Context utilization over time', '上下文占用率随时间变化'],
  elevatedLimit: ['Elevated', '压力升高'],
  softLimit: ['Soft limit', '软阈值'],
  hardLimit: ['Hard limit', '硬阈值'],
  beforeCompaction: ['Before compaction', '压缩前'],
  afterCompaction: ['After compaction', '压缩后'],
  compactionDiff: ['Before → After compaction', '压缩前后内容对照'],
  activeNoteChars: ['active note chars', '活跃笔记字符'],
  beforeOriginals: ['Before · Archived originals', '压缩前 · 被归档原文'],
  afterSummary: ['After · Summary & anchors', '压缩后 · 结构化摘要与锚点'],
  restoredOriginals: ['Restored exact originals', '按 ID 恢复的精确原文'],
  compactionHistory: ['Compaction transitions', '上下文压缩对照记录'],
  jumpCompaction: ['Jump to compaction', '跳到压缩'],
  jumpRestore: ['Jump to restore', '跳到恢复'],
  jumpStep: ['View step', '跳到该步'],
  textUnavailable: ['Original text not persisted for this legacy trace.', '该历史轨迹未保留笔记原文。'],
  contextChange: ['Full context', '完整上下文'],
  noteChange: ['Active notes', '活跃笔记'],
  noContext: ['No timestamped context samples at this step.', '此步暂无带时间戳的上下文采样。'],
  inspector: ['Inspector', '检查器'],
  currentEvent: ['Current event', '当前事件'],
  goal: ['Goal', '目标'],
  role: ['Role', '角色'],
  caller: ['Parent Agent', '父智能体'],
  duration: ['Elapsed time', '经过时间'],
  incomplete: ['Through the latest event', '截至最新事件'],
  callDetails: ['Model and tool calls', '模型和工具调用明细'],
  noCalls: ['No calls recorded at this step.', '此步暂无调用记录。'],
  activeNotes: ['Active notes', '活跃笔记'],
  budgetSummary: ['Budget summary', '预算兜底摘要'],
  archivedNotes: ['Archived notes', '已归档笔记'],
  anchors: ['Anchors', '结构化锚点'],
  conclusions: ['Conclusions', '结论'],
  retainedIds: ['Retained IDs', '保留标识'],
  openIssues: ['Open issues', '未解决问题'],
  chars: ['chars', '字符'],
};
const SVG_NS = 'http://www.w3.org/2000/svg';
const DASH = '—';
const TOPOLOGY_CARD = {width: 184, height: 104};
const TOPOLOGY_GRID = {width: 216, height: 148, gutter: 12};
const COMPACT_FIT = {minimumWidth: 64, cardHeight: 100, columnGap: 4, rowGap: 24, top: 24, bottom: 8, solitaryCardWidth: 128};
const FIT_MIN = 0.25;
const FIT_READABLE_SCALE = 0.8;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 1.5;

function createView(document, language) {
  function make(tag, content, className) {
    const element = document.createElement(tag);
    if (content != null) element.textContent = content;
    if (className) element.className = className;
    return element;
  }
  function svg(tag, attributes = {}, content) {
    const element = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    if (content != null) element.textContent = content;
    return element;
  }
  const text = key => UI[key][language];
  const role = key => cell(ROLES, key, language);
  const name = agent => agent.label || role(agent.role) || agent.id;
  const eventLabel = event => {
    const title = cell(EVENTS, event.type, language);
    const tier = event.type === 'orchestration.tier_evaluated' && cell(DISPATCH_TIERS, event.dispatchTier, language);
    return tier ? `${title} · ${tier}` : title;
  };
  const number = new Intl.NumberFormat(language ? 'zh-CN' : 'en', {maximumFractionDigits: 1});
  const duration = value => !Number.isFinite(value) ? DASH : value < 1000 ? `${number.format(value)} ms` : `${number.format(value / 1000)} s`;
  function badge(status) {
    const tone = Object.hasOwn(STATUS, status) ? STATUS[status][2] : null;
    return make('span', cell(STATUS, status, language), `se-status${tone ? ` se-status--${tone}` : ''}`);
  }
  function button(label, action) {
    const control = make('button', label, 'se-button se-button--small');
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }
  function muted(content) {
    return make('p', content, 'orchestration-meta');
  }
  return {make, svg, text, role, name, eventLabel, number, duration, badge, button, muted, language};
}

export function sizeTopology(layout, viewportWidth, viewportHeight, fitMode) {
  const {columns, rows} = layout;
  const width = columns * TOPOLOGY_GRID.width;
  const height = (rows - 1) * TOPOLOGY_GRID.height + TOPOLOGY_CARD.height + 2 * TOPOLOGY_GRID.gutter;
  const fitScale = width && viewportWidth ? Math.min(1, viewportWidth / width, viewportHeight / height) : 1;
  const regular = {width, height, fitScale, card: TOPOLOGY_CARD, grid: TOPOLOGY_GRID, overflowed: fitScale < FIT_MIN};
  if (!fitMode || fitScale >= FIT_READABLE_SCALE || !columns || !viewportWidth) return regular;

  // Keep dense diagrams readable in both directions by allowing local scrolling.
  const screenColumn = viewportWidth / columns;
  const dense = COMPACT_FIT;
  const effectiveColumn = Math.max(dense.minimumWidth, screenColumn);
  const screenHeight = dense.top + rows * dense.cardHeight + (rows - 1) * dense.rowGap + dense.bottom;

  const scale = Math.min(1, effectiveColumn / TOPOLOGY_GRID.width);
  return {width, height: screenHeight / scale, fitScale: scale, compact: true,
    overflowed: effectiveColumn > screenColumn || screenHeight > viewportHeight,
    card: {width: (effectiveColumn - dense.columnGap) / scale, height: dense.cardHeight / scale},
    grid: {width: TOPOLOGY_GRID.width, height: (dense.cardHeight + dense.rowGap) / scale, gutter: dense.top / scale}};
}

function renderTopology(view, tree, {viewport, currentEvent, agentButton, zoom, layout, toggleBranch}) {
  const {make, svg, name, role, badge, text} = view;
  if (!tree.ordered.length) {
    viewport.replaceChildren(view.muted(text('noAgents')));
    return 0;
  }
  const {positions, width, height, card, grid, compact, rows} = layout;
  const surface = make('div', null, 'orchestration-topology-surface');
  const board = make('div', null, 'orchestration-topology-board');
  const edges = svg('svg', {'aria-hidden': 'true', class: 'orchestration-edges'});
  const xFor = column => (column + 0.5) * grid.width;
  surface.style.width = `${width * zoom}px`;
  board.style.width = `${width}px`;
  board.style.transform = `scale(${zoom})`;
  if (compact) {
    board.dataset.compact = 'true';
    board.style.setProperty('--orchestration-scale', zoom);
  }
  board.append(edges);
  const currentAgent = tree.visibleByAgent.get(currentEvent?.agentId);
  const currentChild = tree.visibleByAgent.get(currentEvent?.childId);
  const rowCounts = new Map();
  if (compact) {
    for (const {row} of positions.values()) rowCounts.set(row, (rowCounts.get(row) ?? 0) + 1);
  }
  const slots = new Map();
  const cards = [];
  for (const agent of tree.ordered) {
    const {row, column} = positions.get(agent.id);
    const x = xFor(column);
    const slot = make('div', null, 'orchestration-node-slot');
    const room = 2 * Math.min(x, width - x);
    const cardWidth = rowCounts.get(agent.level) === 1
      ? Math.min(room - COMPACT_FIT.columnGap / zoom, COMPACT_FIT.solitaryCardWidth / zoom)
      : card.width;
    slot.style.left = `${x - cardWidth / 2}px`;
    slot.style.width = `${cardWidth}px`;
    const node = agentButton(agent, 'topology');
    node.dataset.current = String(currentAgent === agent.id || currentChild === agent.id);
    const labelText = name(agent);
    const label = make('strong', null, 'orchestration-node-name');
    const splitWorkList = compact && labelText.includes(', ');
    const labelBreaks = splitWorkList ? /(?<=[._:/])(?=\S)|(?<=[a-z0-9])(?=[A-Z])/u : /(?<=[._:/])(?=\S)/u;
    labelText.split(labelBreaks).forEach((part, index) => {
      if (index) label.append(make('wbr'));
      label.append(part);
    });
    label.title = labelText;
    node.style.blockSize = 'auto';
    cards.push({node, row});
    const identity = [agent.label && role(agent.role), `${text('depth')} ${agent.depth}`].filter(Boolean);
    const grouped = agent.attempts.length > 1;
    const status = make('span', null, 'orchestration-node-status');
    status.append(badge(agentStatus(agent)));
    if (grouped) status.append(make('span', `×${agent.attempts.length} ${text('attempts')}`, 'orchestration-attempt-count'));
    const calls = agent.attempts.flatMap(attempt => attempt.calls).filter(call => call.kind === 'model' && call.begin).length;
    const compacted = agent.markers.some(mark => mark.code === 'C');
    node.append(label, make('span', identity.join(' · '), 'orchestration-meta'), status,
      make('span', `${text('calls')} ${calls}${compacted ? ` · ${text('compacted')}` : ''}`, 'orchestration-meta orchestration-node-calls'));
    slot.append(node);
    if (agent.children.length || agent.hiddenCount) {
      const folded = agent.hiddenCount > 0;
      const verb = text(folded ? 'expand' : 'collapse');
      const description = `${verb} · ${name(agent)}${folded ? ` · ${agent.hiddenCount} ${text('hiddenAgents')}` : ''}`;
      const fold = view.button(folded ? `+${agent.hiddenCount}` : '−', () => toggleBranch(agent.id));
      fold.classList.add('orchestration-fold');
      fold.dataset.branchId = agent.id;
      fold.setAttribute('aria-label', description);
      fold.setAttribute('aria-expanded', String(!folded));
      fold.title = description;
      slot.dataset.branch = 'true';
      slot.append(fold);
    }
    slots.set(agent.id, slot);
    board.append(slot);
  }
  surface.append(board);
  viewport.replaceChildren(surface);

  // Fit each row to its tallest wrapped card before placing the edges.
  const rowHeights = Array(rows).fill(card.height);
  for (const {node, row} of cards) {
    const naturalHeight = Math.ceil(node.getBoundingClientRect().height / zoom);
    rowHeights[row] = Math.max(rowHeights[row], naturalHeight);
  }
  for (const {node} of cards) node.style.removeProperty('block-size');
  let extraHeight = 0;
  const rowTops = rowHeights.map((rowHeight, index) => {
    const top = index * grid.height + grid.gutter + extraHeight;
    extraHeight += rowHeight - card.height;
    return top;
  });
  const boardHeight = height + extraHeight;
  surface.style.height = `${boardHeight * zoom}px`;
  board.style.height = `${boardHeight}px`;
  edges.setAttribute('viewBox', `0 0 ${width} ${boardHeight}`);
  for (const agent of tree.ordered) {
    const {row, column} = positions.get(agent.id);
    const x = xFor(column);
    const y = rowTops[row];
    const slot = slots.get(agent.id);
    slot.style.top = `${y}px`;
    slot.style.height = `${rowHeights[row]}px`;
    if (agent.level > 0) {
      const parent = positions.get(agent.parentId);
      const parentX = xFor(parent.column);
      const start = rowTops[parent.row] + rowHeights[parent.row];
      const mid = (start + y) / 2;
      const active = agent.delegation && ((agent.started && !agent.finished) || currentEvent === agent.delegation);
      const path = svg('path', {d: `M${parentX} ${start} C${parentX} ${mid} ${x} ${mid} ${x} ${y}`,
        class: 'orchestration-edge', 'data-active': Boolean(active)});
      edges.append(path);
      const notes = stringIds(agent.delegation?.noteIds);
      if (notes.length) {
        const annotation = notes.length > 2 ? `${notes[0]}, ${notes[1]} +${notes.length - 2}` : notes.join(', ');
        const edgeLabel = svg('text', {x, y: y - 9, 'text-anchor': 'middle', class: 'orchestration-edge-label'}, annotation);
        edgeLabel.append(svg('title', {}, `${text('delegatedNotes')} ${notes.join(', ')}`));
        edges.append(edgeLabel);
      }
    }
  }
  return boardHeight * zoom;
}

function timeline(view, state, agentButton) {
  const {make, text, name, duration, eventLabel} = view;
  const {timeline: axis, currentEvent, tree} = state;
  if (!tree.ordered.length) return view.muted(text('noAgents'));
  const body = make('div', null, 'orchestration-lanes');
  const ruler = make('div', null, 'orchestration-ruler');
  const ticks = make('div', null, 'orchestration-ticks');
  if (axis.duration !== null) {
    const points = axis.duration > 0 ? [0, 25, 50, 75, 100] : [0];
    for (const position of points) {
      const tick = make('span', duration(Math.round(axis.duration * position / 100)));
      tick.style.left = `${position}%`;
      ticks.append(tick);
    }
  } else {
    ticks.textContent = text('noTimes');
  }
  ruler.append(make('span', text('elapsed')), ticks);
  body.append(ruler);
  function span(track, kind, interval, label) {
    if (!Number.isFinite(interval?.start)) return;
    const left = axis.position(interval.start);
    const right = axis.position(interval.end);
    const bar = make('span', null, 'orchestration-span');
    bar.dataset.kind = kind;
    bar.dataset.instant = String(right === left);
    bar.dataset.open = String(interval.open);
    bar.style.left = `${left}%`;
    bar.style.width = `${right - left}%`;
    bar.title = `${label} · ${duration(interval.end - interval.start)}`;
    track.append(bar);
  }
  for (const agent of tree.ordered) {
    const lane = agentButton(agent, 'timeline');
    lane.dataset.current = String(currentEvent?.agentId === agent.id);
    const label = make('span', name(agent), 'orchestration-lane-name');
    label.style.setProperty('--orchestration-indent', String(Math.min(agent.level, 12)));
    label.title = name(agent);
    const track = make('span', null, 'orchestration-track');
    span(track, 'agent', agent.interval, text('agentSpan'));
    for (const call of agent.calls) span(track, call.kind, call, call.tool || `${text(`${call.kind}Span`)} ${call.id ?? ''}`.trim());
    const marks = new Map();
    for (const {code, event} of agent.markers) {
      const left = axis.position(eventTime(event));
      if (left === null) continue;
      const key = `${code}:${left}`;
      const label = [eventLabel(event), event.tool].filter(Boolean).join(' · ');
      if (marks.has(key)) {
        const mark = marks.get(key);
        mark.title = `${mark.title}\n${label}`;
      } else {
        const mark = make('span', code, 'orchestration-marker');
        mark.dataset.code = code;
        mark.title = label;
        mark.style.left = `${left}%`;
        marks.set(key, mark);
      }
    }
    track.append(...marks.values());
    const cursor = axis.position(axis.cursor);
    if (cursor !== null) {
      const line = make('span', null, 'orchestration-cursor');
      line.style.left = `${cursor}%`;
      track.append(line);
    }
    const elapsed = agent.interval ? duration(agent.interval.end - agent.interval.start) : text('noTimes');
    lane.setAttribute('aria-label', `${name(agent)} · ${elapsed}`);
    lane.append(label, track);
    body.append(lane);
  }
  return body;
}

function contextChart(view, state) {
  const {svg, text, number, duration, eventLabel} = view;
  const samples = state.context.filter(sample => sample.time !== null);
  if (!samples.length) return view.muted(text('noContext'));
  const axis = contextPressureAxis(samples);
  const references = [{kind: 'baseline', percent: 0}, ...axis.references];
  if (axis.ceiling > references.at(-1).percent) references.push({kind: 'ceiling', percent: axis.ceiling});
  const labelFor = ({kind, percent}) => {
    const value = `${number.format(percent)}%`;
    const key = {elevated: 'elevatedLimit', soft: 'softLimit', hard: 'hardLimit'}[kind];
    return key ? `${text(key)} · ${value}` : value;
  };
  const chart = svg('svg', {viewBox: '0 0 680 196', role: 'img', class: 'orchestration-context-chart',
    'aria-label': [text('contextChart'), `${number.format(samples.at(-1).utilizationPct)}%`,
      ...axis.references.map(labelFor)].join(' · ')});
  const plot = {left: 142, right: 650, top: 16, bottom: 162};
  const x = time => plot.left + (plot.right - plot.left) * state.timeline.position(time) / 100;
  const y = percent => plot.bottom - (plot.bottom - plot.top) * axis.position(percent);
  const spacing = 16;
  if (references.at(-1).kind === 'ceiling' && y(references.at(-2).percent) - plot.top < spacing) references.pop();
  let lastLabel = plot.top - spacing;
  for (const [index, reference] of references.reverse().entries()) {
    const {kind, percent} = reference;
    const lineY = y(percent);
    const lastAvailable = plot.bottom - (references.length - 1 - index) * spacing;
    const labelY = Math.max(lastLabel + spacing, Math.min(lineY, lastAvailable));
    chart.append(svg('line', {x1: plot.left, x2: plot.right, y1: lineY, y2: lineY, class: 'orchestration-reference',
      'data-limit': kind, 'data-percent': percent}),
    svg('text', {x: plot.left - 8, y: labelY, 'text-anchor': 'end', 'dominant-baseline': 'middle',
      class: 'orchestration-reference-label', 'data-limit': kind}, labelFor(reference)));
    if (labelY !== lineY) {
      chart.append(svg('line', {x1: plot.left - 6, x2: plot.left, y1: labelY, y2: lineY, class: 'orchestration-reference', 'data-connector': kind}));
    }
    lastLabel = labelY;
  }
  chart.append(svg('text', {x: plot.left, y: 186}, duration(0)));
  if (state.timeline.duration > 0) {
    chart.append(svg('text', {x: plot.right, y: 186, 'text-anchor': 'end'}, duration(state.timeline.duration)));
  }
  const points = samples.map(sample => ({x: x(sample.time), y: y(sample.utilizationPct), sample}));
  chart.append(svg('path', {d: points.map((point, index) => index === 0 ? `M${point.x} ${point.y}` : `H${point.x} V${point.y}`).join(' '),
    class: 'orchestration-context-curve'}));
  for (const point of points) {
    const dot = svg('circle', {cx: point.x, cy: point.y, r: 3, class: 'orchestration-context-dot'});
    const {sample} = point;
    const label = sample.phase === 'before' ? text('beforeCompaction') : sample.phase === 'after' ? text('afterCompaction') : eventLabel(sample.event);
    const chars = sample.contextChars == null ? '' : ` · ${number.format(sample.contextChars)} ${text('chars')}`;
    dot.append(svg('title', {}, `${label} · ${number.format(sample.utilizationPct)}%${chars}`));
    chart.append(dot);
  }
  return chart;
}

function inspect(view, state, agent, attempts, onAttemptToggle, attemptsOpen, onSeekStep) {
  const {make, text, name, role, number, duration, eventLabel, badge, muted, button, language} = view;
  const section = make('div', null, 'orchestration-inspector-content');
  function addNotePreview(item, note, {openAnchors = false} = {}) {
    if (typeof note.text === 'string' && note.text.length) {
      item.append(make('pre', note.text, 'orchestration-note-verbatim'));
    }
    addAnchors(item, note.anchors, openAnchors);
  }
  function addAnchors(item, data, openByDefault = false) {
    const anchors = make('dl');
    for (const group of ['conclusions', 'retainedIds', 'openIssues']) {
      const values = stringIds(data?.[group]);
      if (values.length) anchors.append(make('dt', text(group)), make('dd', values.join(' · ')));
    }
    if (anchors.children.length) {
      const details = make('details');
      if (openByDefault) details.open = true;
      details.append(make('summary', text('anchors')), anchors);
      item.append(details);
    }
  }
  function renderCompactionDiff(record, {showJump = false} = {}) {
    const wrap = make('div', null, 'orchestration-compaction-diff');
    const heading = make('div', null, 'orchestration-diff-heading');
    const reduction = Number.isFinite(record.beforeChars) && Number.isFinite(record.afterChars) && record.beforeChars > 0
      ? ` · -${number.format((1 - record.afterChars / record.beforeChars) * 100)}%` : '';
    const titleParts = [compressionSource(record.trigger, language),
      Number.isFinite(record.beforeChars) && Number.isFinite(record.afterChars)
        && `${number.format(record.beforeChars)} → ${number.format(record.afterChars)} ${text('activeNoteChars')}${reduction}`].filter(Boolean);
    heading.append(make('strong', titleParts.join(' · ') || text('compactionDiff')));
    if (showJump && typeof onSeekStep === 'function') {
      heading.append(button(`${text('jumpStep')} #${record.seq}`, () => onSeekStep(record.stepIndex, record.agentId)));
    }
    wrap.append(heading);

    const beforeBlock = make('div', null, 'orchestration-diff-block');
    beforeBlock.dataset.side = 'before';
    const originals = make('div', null, 'orchestration-diff-originals');
    originals.tabIndex = 0;
    originals.setAttribute('role', 'region');
    originals.setAttribute('aria-label', text('beforeOriginals'));
    beforeBlock.append(make('div', text('beforeOriginals'), 'orchestration-diff-label'), originals);
    for (const note of record.beforeNotes) {
      const entry = make('div', null, 'orchestration-diff-note');
      const noteHead = make('div', null, 'orchestration-diff-note-head');
      noteHead.append(make('strong', note.id));
      const originalChars = typeof note.text === 'string' ? note.text.length : note.chars;
      const noteMeta = [note.noteRole, Number.isFinite(originalChars) && `${number.format(originalChars)} ${text('chars')}`].filter(Boolean);
      if (noteMeta.length) noteHead.append(make('span', noteMeta.join(' · '), 'orchestration-meta'));
      entry.append(noteHead);
      if (typeof note.text === 'string' && note.text.length) {
        entry.append(make('pre', note.text, 'orchestration-note-verbatim'));
      } else {
        entry.append(muted(text('textUnavailable')));
      }
      originals.append(entry);
    }

    const afterBlock = make('div', null, 'orchestration-diff-block');
    afterBlock.dataset.side = 'after';
    const afterLabel = record.summaryId ? `${text('afterSummary')} · ${record.summaryId}` : text('afterSummary');
    afterBlock.append(make('div', afterLabel, 'orchestration-diff-label'));
    if (record.summary) afterBlock.append(make('pre', record.summary, 'orchestration-note-verbatim'));
    if (record.anchors) addAnchors(afterBlock, record.anchors, true);

    wrap.append(beforeBlock, afterBlock);
    return wrap;
  }
  const current = state.currentEvent;
  if (current) {
    const actor = state.tree.agents.get(current.agentId);
    const event = make('div', null, 'orchestration-inspected-event');
    event.append(make('h3', text('currentEvent')), make('strong', eventLabel(current)));
    const timestamp = eventTime(current);
    const meta = [current.seq != null && `${text('replay')} ${current.seq}`, actor && name(actor),
      timestamp !== null && duration(timestamp - state.timeline.start), current.tool, current.call, current.errorCode].filter(Boolean);
    if (meta.length) event.append(muted(meta.join(' · ')));
    const notes = stringIds(current.type === 'agent.delegated' ? current.noteIds : current.ids);
    const watermarks = eventContextSamples(current).map(sample => `${number.format(sample.utilizationPct)}%`).join(' → ');
    const details = [current.type === 'context.compacted' && compressionSource(current.trigger, language),
      Number.isFinite(current.beforeChars) && Number.isFinite(current.afterChars)
        && `${text('noteChange')} ${number.format(current.beforeChars)} → ${number.format(current.afterChars)} ${text('chars')}`,
      watermarks && `${text('contextChange')} ${watermarks}`,
      notes.length && notes.join(', ')].filter(Boolean);
    if (details.length) event.append(muted(details.join(' · ')));
    if (current.type === 'context.compacted' && actor?.compactions?.length) {
      const record = actor.compactions.findLast(item => item.seq === current.seq) ?? actor.compactions.at(-1);
      event.append(renderCompactionDiff(record));
    } else if (current.type === 'context.restored' && actor?.restorations?.length) {
      const record = actor.restorations.findLast(item => item.seq === current.seq) ?? actor.restorations.at(-1);
      const restoredBlock = make('div', null, 'orchestration-diff-block');
      restoredBlock.dataset.side = 'restored';
      restoredBlock.append(make('div', text('restoredOriginals'), 'orchestration-diff-label'));
      for (const note of record.restoredNotes) {
        const entry = make('div', null, 'orchestration-diff-note');
        const noteHead = make('div', null, 'orchestration-diff-note-head');
        noteHead.append(make('strong', note.id));
        if (Number.isFinite(note.chars)) noteHead.append(make('span', `${number.format(note.chars)} ${text('chars')}`, 'orchestration-meta'));
        entry.append(noteHead);
        if (typeof note.text === 'string' && note.text.length) entry.append(make('pre', note.text, 'orchestration-note-verbatim'));
        else entry.append(muted(text('textUnavailable')));
        restoredBlock.append(entry);
      }
      event.append(restoredBlock);
    } else {
      const narrative = current.summary ?? current.result ?? current.goal;
      if (typeof narrative === 'string' && narrative.trim()) event.append(make('p', narrative));
      if (current.type === 'context.compacted' && current.anchors) addAnchors(event, current.anchors, true);
    }
    section.append(event);
  }
  if (!agent) {
    section.append(muted(text('noAgents')));
    return section;
  }
  const identity = make('div', null, 'orchestration-inspector-identity');
  identity.append(make('h3', name(agent)), badge(agentStatus(agent)), muted(agent.id));
  section.append(identity);
  if (attempts.length > 1) {
    const history = make('details', null, 'orchestration-attempts');
    history.open = attemptsOpen;
    history.addEventListener('toggle', () => onAttemptToggle(history.open));
    history.append(make('summary', `×${attempts.length} ${text('attempts')}`));
    const list = make('ol', null, 'orchestration-evidence-list');
    for (const attempt of attempts) {
      const row = make('li');
      const heading = make('div', null, 'orchestration-attempt-heading');
      heading.append(make('strong', attempt.id), badge(agentStatus(attempt)));
      const interval = attempt.interval;
      const meta = [interval && duration(interval.end - interval.start), attempt.finished?.errorCode].filter(Boolean);
      if (meta.length) heading.append(make('span', meta.join(' · '), 'orchestration-meta'));
      row.append(heading, callEvidence(view, attempt.calls));
      list.append(row);
    }
    history.append(list);
    section.append(history);
  }
  const definitions = make('dl');
  const parent = state.tree.agents.get(agent.parentId);
  const elapsed = agent.interval ? [duration(agent.interval.end - agent.interval.start), agent.interval.open && text('incomplete')].filter(Boolean).join(' · ') : DASH;
  const fields = [['goal', agent.goal], ['role', agent.role ? [role(agent.role), agent.role].filter((value, index, values) => values.indexOf(value) === index).join(' · ') : null],
    ['caller', parent && name(parent)], ['duration', elapsed], ['delegatedNotes', stringIds(agent.delegation?.noteIds).join(', ')]];
  for (const [key, value] of fields) if (value) definitions.append(make('dt', text(key)), make('dd', value));
  section.append(definitions, make('h3', text('callDetails')), callEvidence(view, agent.calls));
  if (agent.compactions?.length) {
    section.append(make('h3', `${text('compactionHistory')} (${agent.compactions.length})`));
    for (const record of agent.compactions) {
      section.append(renderCompactionDiff(record, {showJump: true}));
    }
  }
  for (const [key, archived] of [['activeNotes', false], ['archivedNotes', true]]) {
    const notes = [...agent.notes.values()].filter(note => note.archived === archived);
    section.append(make('h3', `${text(key)} (${notes.length})`));
    if (!archived && agent.budgetSummary) {
      const summary = make('div', null, 'orchestration-note-preview');
      summary.append(make('strong', text('budgetSummary')));
      addNotePreview(summary, agent.budgetSummary);
      section.append(summary);
    }
    if (!notes.length) continue;
    const list = make('ul', null, 'orchestration-evidence-list');
    for (const note of notes) {
      const item = make('li', null, 'orchestration-note-preview');
      const identity = make('strong', note.id);
      if (typeof note.hash === 'string') identity.title = note.hash;
      item.append(identity);
      if (Number.isFinite(note.chars)) item.append(muted(`${number.format(note.chars)} ${text('chars')}`));
      addNotePreview(item, note);
      list.append(item);
    }
    section.append(list);
  }
  return section;
}

function callEvidence(view, calls) {
  const {make, text, badge, muted, duration} = view;
  if (!calls.length) return muted(text('noCalls'));
  const list = make('ul', null, 'orchestration-evidence-list');
  for (const call of calls) {
    const item = make('li');
    item.append(make('strong', call.tool || text(`${call.kind}Span`)));
    const status = call.finish?.status ?? (typeof call.finish?.ok === 'boolean' ? call.finish.ok ? 'ok' : 'failed' : call.begin && !call.finish ? 'running' : null);
    if (status) item.append(badge(status));
    const meta = [call.id, Number.isFinite(call.end) && duration(call.end - call.start), call.finish?.errorCode].filter(Boolean);
    if (meta.length) item.append(muted(meta.join(' · ')));
    list.append(item);
  }
  return list;
}

export function openOrchestrationDialog({runs, requestId, language, title, trigger, restoreFocus}) {
  const document = trigger.ownerDocument;
  const view = createView(document, language);
  const {make, text, button, number, duration, eventLabel} = view;
  const dialog = make('dialog', null, 'orchestration-dialog');
  dialog.dataset.requestId = requestId;
  const heading = make('h2', title || text('title'));
  heading.id = 'orchestration-dialog-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = button(text('close'), () => dialog.close());
  close.autofocus = true;
  const header = make('header', null, 'orchestration-titlebar');
  header.append(heading, close);
  const shell = make('div', null, 'orchestration-shell');
  shell.append(header);
  dialog.append(shell);

  const stages = runs.map(run => ({...run, events: orderEvents(run.events)}));
  const initialStage = defaultOrchestrationStage(stages);
  let active = stages[initialStage];
  let step = active.events.length;
  let state;
  let zoom = 1;
  let fitMode = false;
  let topologyTree;
  const collapsed = new Set();
  const expandedAttempts = new Set();
  let selected;
  let timer;
  let selectors = [];

  const toolbar = make('div', null, 'orchestration-toolbar');
  const controls = make('div', null, 'orchestration-controls');
  const stage = make('select', null, 'se-select');
  stage.setAttribute('aria-label', text('stage'));
  const stageLabel = make('label', text('stage'), 'orchestration-control-label');
  stageLabel.append(stage);
  const stageCounts = new Map();
  for (const run of stages) stageCounts.set(run.stage, (stageCounts.get(run.stage) ?? 0) + 1);
  stages.forEach((run, index) => {
    const stageName = cell(STAGES, run.stage, language);
    const attempt = stageCounts.get(run.stage) > 1 ? ` · ${text('attempt')} ${(run.attempt ?? 0) + 1} · ${cell(STATUS, run.status ?? DASH, language)}` : '';
    const {agents, compactions} = orchestrationStageStats(run.events);
    const counts = [language === 'zh' ? `${agents} 个智能体` : `${agents} ${agents === 1 ? 'Agent' : 'Agents'}`];
    if (compactions) counts.push(language === 'zh' ? `${compactions} 次压缩` : `${compactions} ${compactions === 1 ? 'compaction' : 'compactions'}`);
    const option = make('option', `${stageName}${attempt} (${counts.join(' · ')})`);
    option.value = String(index);
    stage.append(option);
  });
  stage.value = String(initialStage);
  stage.addEventListener('change', () => {
    stop();
    active = stages[Number(stage.value)];
    selected = null;
    collapsed.clear();
    expandedAttempts.clear();
    step = active.events.length;
    topologyViewport.scrollTo(0, 0);
    laneViewport.scrollTo(0, 0);
    refresh();
  });
  const reset = button(text('reset'), () => seek(0));
  const previous = button(text('previous'), () => seek(step - 1));
  const playback = button(text('play'), togglePlayback);
  const next = button(text('next'), () => seek(step + 1));
  const jumpCompaction = button(text('jumpCompaction'), () => jumpToContextEvent('compactions'));
  const jumpRestore = button(text('jumpRestore'), () => jumpToContextEvent('restorations'));
  const speed = make('select', null, 'se-select');
  speed.setAttribute('aria-label', text('speed'));
  const speedLabel = make('label', text('speed'), 'orchestration-control-label');
  for (const multiplier of [1, 2, 4]) {
    const option = make('option', `${multiplier}×`);
    option.value = String(multiplier);
    speed.append(option);
  }
  speed.addEventListener('change', () => { if (timer != null) startTimer(); });
  speedLabel.append(speed);
  const commands = make('div', null, 'orchestration-commands');
  commands.append(reset, previous, playback, next, jumpCompaction, jumpRestore);
  const progress = make('input');
  progress.type = 'range';
  progress.min = '0';
  progress.step = '1';
  progress.setAttribute('aria-label', text('replay'));
  progress.addEventListener('input', () => seek(Number(progress.value)));
  const progressReadout = make('span', null, 'orchestration-progress-readout');
  const scrubber = make('div', null, 'orchestration-scrubber');
  scrubber.append(progress, progressReadout);
  controls.append(stageLabel, commands, speedLabel, scrubber);
  const stats = make('dl', null, 'orchestration-stats');
  const peakNote = view.muted(text('noMeasuredWork'));
  const values = ['levels', 'peak', 'modelTime', 'rootContext'].map(key => {
    const card = make('div');
    const description = make('dd');
    const value = make('div', null, 'orchestration-stat-value');
    description.append(value);
    card.append(make('dt', text(key)), description);
    if (key === 'peak') description.append(peakNote);
    if (key === 'modelTime') description.append(view.muted(text('completedTime')));
    stats.append(card);
    return value;
  });
  toolbar.append(controls, stats);
  shell.append(toolbar);

  const scrolling = make('div', null, 'orchestration-workspace');
  const content = make('div', null, 'orchestration-charts');
  const inspector = make('aside', null, 'orchestration-panel orchestration-inspector');
  inspector.append(make('h2', text('inspector')));
  const inspected = make('div');
  inspector.append(inspected);
  const graph = make('section', null, 'orchestration-panel');
  const graphHeading = make('div', null, 'orchestration-panel-heading');
  const zoomControls = make('div', null, 'orchestration-zoom');
  zoomControls.setAttribute('role', 'group');
  zoomControls.setAttribute('aria-label', text('zoom'));
  const viewMode = make('select', null, 'se-select');
  viewMode.setAttribute('aria-label', text('topologyView'));
  for (const mode of ['grouped', 'raw']) {
    const option = make('option', text(`${mode}View`));
    option.value = mode;
    viewMode.append(option);
  }
  viewMode.addEventListener('change', refresh);
  const fit = button(text('fit'), () => {
    fitMode = true;
    topologyViewport.scrollTo(0, 0);
    refresh();
  });
  fit.title = text('fitToView');
  fit.setAttribute('aria-label', text('fitToView'));
  const zoomOut = button('−', () => changeZoom(zoom - 0.125));
  const zoomReadout = button('100%', () => changeZoom(1));
  const zoomIn = button('+', () => changeZoom(zoom + 0.125));
  zoomOut.setAttribute('aria-label', text('zoomOut'));
  zoomIn.setAttribute('aria-label', text('zoomIn'));
  zoomControls.append(viewMode, fit, zoomOut, zoomReadout, zoomIn);
  graphHeading.append(make('h2', text('topology')), zoomControls);
  const topologyViewport = make('div', null, 'orchestration-topology-viewport');
  const fitNote = view.muted(text('fitLimited'));
  fitNote.hidden = true;
  graph.append(graphHeading, topologyViewport, fitNote);
  const lanes = make('section', null, 'orchestration-panel');
  lanes.append(make('h2', text('timeline')));
  const legend = make('ul', null, 'orchestration-legend');
  for (const [kind, label, code] of [['agent', 'agentSpan'], ['model', 'modelSpan'], ['tool', 'toolSpan'],
    ['compression', 'compression', 'C'], ['restoration', 'restoration', 'R'], ['validation', 'validation', 'V']]) {
    const item = make('li');
    const key = make('span', code, 'orchestration-legend-key');
    key.dataset.kind = kind;
    key.setAttribute('aria-hidden', 'true');
    item.append(key, make('span', text(label)));
    legend.append(item);
  }
  const laneViewport = make('div', null, 'orchestration-lane-viewport');
  lanes.append(legend, laneViewport);
  const contextPanel = make('section', null, 'orchestration-panel');
  const context = make('div', null, 'orchestration-context');
  contextPanel.append(make('h2', text('context')), context);
  content.append(graph, contextPanel, lanes);
  scrolling.append(content, inspector);
  shell.append(scrolling);

  function stop() {
    clearInterval(timer);
    timer = null;
    playback.textContent = text('play');
  }
  function seek(value, focusAgentId = null) {
    stop();
    step = Math.min(active.events.length, Math.max(0, value));
    if (focusAgentId) selected = focusAgentId;
    refresh();
  }
  function jumpToContextEvent(kind) {
    const entries = findContextEventSteps(active.events)[kind];
    if (!entries.length) return;
    const preferred = kind === 'compactions' ? entries.find(item => item.trigger === 'model') : null;
    const nextEntry = entries.find(item => item.stepIndex > step) ?? preferred ?? entries[0];
    seek(nextEntry.stepIndex, nextEntry.agentId);
  }
  function startTimer() {
    clearInterval(timer);
    playback.textContent = text('pause');
    timer = setInterval(() => {
      step++;
      if (step >= active.events.length) stop();
      refresh();
    }, 650 / Number(speed.value));
  }
  function togglePlayback() {
    if (timer != null) { stop(); return; }
    if (step === active.events.length) {
      step = 0;
      refresh();
    }
    startTimer();
  }
  function changeZoom(value) {
    fitMode = false;
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
    refresh();
  }
  function flipBranch(id) {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    refresh();
  }
  function agentButton(agent, group) {
    const control = make('button', null, `orchestration-${group === 'topology' ? 'node' : 'lane'}`);
    control.type = 'button';
    control.dataset.agentId = agent.id;
    control.dataset.group = group;
    control.addEventListener('click', () => {
      const latest = agent.attempts?.at(-1);
      selected = latest?.id ?? agent.id;
      updateInspector();
    });
    selectors.push(control);
    return control;
  }
  function updateInspector() {
    const topologySelection = topologyTree.visibleByAgent.get(selected);
    for (const control of selectors) {
      const target = control.dataset.group === 'topology' ? topologySelection : selected;
      control.setAttribute('aria-pressed', String(control.dataset.agentId === target));
    }
    const node = topologyTree.ordered.find(agent => agent.id === topologySelection);
    const attempts = node?.attempts.some(agent => agent.id === selected) ? node.attempts : [];
    const attemptKey = node?.id;
    inspected.replaceChildren(inspect(view, state, state.tree.agents.get(selected), attempts, open => {
      if (open) expandedAttempts.add(attemptKey);
      else expandedAttempts.delete(attemptKey);
    }, expandedAttempts.has(attemptKey), (targetStep, targetAgentId) => seek(targetStep, targetAgentId)));
  }
  function refresh() {
    state = buildReplayState(active.events, step, {noteContents: active.noteContents});
    const contextSteps = findContextEventSteps(active.events);
    jumpCompaction.hidden = !contextSteps.compactions.length;
    jumpCompaction.textContent = `${text('jumpCompaction')} (${contextSteps.compactions.length})`;
    jumpRestore.hidden = !contextSteps.restorations.length;
    jumpRestore.textContent = `${text('jumpRestore')} (${contextSteps.restorations.length})`;
    if (!state.tree.agents.has(selected)) selected = state.root?.id;
    const focusedElement = document.activeElement;
    const focused = selectors.includes(focusedElement) ? focusedElement.dataset : null;
    const focusedBranch = focusedElement?.dataset.branchId;
    selectors = [];
    topologyTree = projectTopology(state.tree, {mode: viewMode.value, collapsed});
    const treeLayout = layoutAgentTree(topologyTree);
    const heightLimit = parseFloat(getComputedStyle(topologyViewport).maxBlockSize);
    const availableHeight = Number.isFinite(heightLimit) ? heightLimit - 2 : Infinity;
    const size = sizeTopology(treeLayout, Math.max(0, topologyViewport.clientWidth - 1), availableHeight, fitMode);
    const layout = {...treeLayout, ...size};
    if (fitMode) zoom = Math.max(FIT_MIN, size.fitScale);
    content.dataset.fit = String(fitMode);
    const paintedHeight = renderTopology(view, topologyTree, {viewport: topologyViewport, currentEvent: state.currentEvent,
      agentButton, zoom, layout, toggleBranch: flipBranch});
    fitNote.hidden = !fitMode || (!size.overflowed && paintedHeight <= availableHeight);
    laneViewport.replaceChildren(timeline(view, state, agentButton));
    context.replaceChildren(contextChart(view, state));
    updateInspector();
    if (focused) {
      const id = focused.group === 'topology' ? topologyTree.visibleByAgent.get(focused.agentId) : focused.agentId;
      selectors.find(control => control.dataset.agentId === id && control.dataset.group === focused.group)?.focus({preventScroll: true});
    } else if (focusedBranch) {
      [...topologyViewport.querySelectorAll('.orchestration-fold')].find(control => control.dataset.branchId === focusedBranch)
        ?.focus({preventScroll: true});
    }
    const total = active.events.length;
    const seq = state.currentEvent?.seq ?? step;
    const stepLabel = step ? `${text('replay')} ${seq} · ${eventLabel(state.currentEvent)}` : text('beforeStart');
    progress.max = String(total);
    progress.value = String(step);
    progress.disabled = !total;
    progress.setAttribute('aria-valuetext', stepLabel);
    progressReadout.textContent = `${step} / ${total} · ${stepLabel}`;
    reset.disabled = !total;
    previous.disabled = step === 0;
    next.disabled = step === total;
    playback.disabled = !total;
    zoomOut.disabled = zoom <= ZOOM_MIN || !state.tree.ordered.length;
    zoomIn.disabled = zoom >= ZOOM_MAX || !state.tree.ordered.length;
    fit.disabled = !state.tree.ordered.length;
    fit.setAttribute('aria-pressed', String(fitMode));
    const zoomLabel = `${number.format(zoom * 100)}%`;
    zoomReadout.textContent = zoomLabel;
    zoomReadout.setAttribute('aria-label', `${text('zoomReset')} · ${zoomLabel}`);
    zoomReadout.disabled = zoom === 1 || !state.tree.ordered.length;
    const latest = state.context.at(-1);
    values[0].textContent = `${state.levels} / ${state.tree.ordered.length}`;
    if (state.dispatchTier) {
      const tier = make('span', cell(DISPATCH_TIERS, state.dispatchTier, language), 'se-status se-status--accent');
      tier.title = text('dispatchTier');
      values[0].append(tier);
    }
    values[1].textContent = state.parallelPeak ?? DASH;
    peakNote.textContent = text(state.parallelPeak === null ? 'noMeasuredWork' : 'peakMethod');
    values[2].textContent = `${state.modelCalls} / ${duration(state.modelDuration)}`;
    values[3].textContent = latest ? `${number.format(latest.utilizationPct)}%` : DASH;
    if (latest?.contextChars != null && latest.softLimitChars != null) {
      const chars = `${number.format(latest.contextChars)} / ${number.format(latest.softLimitChars)} ${text('chars')}`;
      values[3].append(make('span', chars, 'orchestration-meta'));
    }
  }
  const window = document.defaultView;
  const resize = () => { if (fitMode) refresh(); };
  window.addEventListener('resize', resize);
  dialog.addEventListener('close', () => {
    stop();
    window.removeEventListener('resize', resize);
    dialog.remove();
    if (restoreFocus?.() ?? trigger.isConnected) trigger.focus({preventScroll: true});
  });
  document.body.append(dialog);
  dialog.showModal();
  refresh();
  close.focus({preventScroll: true});
  return dialog;
}
